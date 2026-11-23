//! 抖音 Edge 通道：用本机 Edge（真实 Chromium）+ CDP 取代坏掉的 WebView2 窗口。
//!
//! 为什么不用 Tauri 的 WebviewWindow：wry 在 Windows 上创建的 `WebviewUrl::External`
//! 窗口（douyin-net-* / douyin-login）在本机会出现 page_load 一次都不回调、
//! `url()`/`cookies()` 持续返回 `failed to receive message from webview` 的情况，
//! 扫码与登录两条链路都会卡到超时。独立 Edge 进程不受 wry 影响：
//! 实测 douyin.com 2 秒内加载完成、Cookie 罐完整可读、页面内 fetch 正常返回。
//!
//! 两个用途：
//!   - 登录窗口（`douyin_edge_login`）：`--app=` 打开可见窗口，用户扫码后轮询读 sessionid。
//!   - 请求通道（`douyin_edge_fetch`）：屏幕外窗口内的页面执行 fetch，等价于原 WebView2 方案。
//!
//! 关键点：必须带 `--disable-blink-features=AutomationControlled`，否则
//! `navigator.webdriver === true`，抖音会走风控分支。

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tauri::Manager;
use tokio::sync::{mpsc, oneshot, Mutex};
use tokio_tungstenite::tungstenite::Message;

use crate::diag_log;

const LOG_TAG: &str = "douyin-edge";

/// 判定「已登录」的 Cookie（与 lib.rs 里 WebView2 登录窗口保持一致）
const SESSION_COOKIES: [&str; 3] = ["sessionid", "sessionid_ss", "sid_tt"];

/// CDP 单次调用超时
const CDP_TIMEOUT: Duration = Duration::from_secs(30);
/// Edge 启动后等待 DevToolsActivePort 的上限
const BOOT_TIMEOUT: Duration = Duration::from_secs(25);
/// 页面首次导航到目标域的上限
const NAV_TIMEOUT: Duration = Duration::from_secs(25);

// ---------------------------------------------------------------------------
// CDP 客户端
// ---------------------------------------------------------------------------

type Pending = Arc<Mutex<HashMap<u64, oneshot::Sender<Result<Value, String>>>>>;

struct Cdp {
  tx: mpsc::UnboundedSender<String>,
  pending: Pending,
  next_id: AtomicU64,
}

impl Cdp {
  async fn call(&self, method: &str, params: Value, session: Option<&str>) -> Result<Value, String> {
    let id = self.next_id.fetch_add(1, Ordering::SeqCst);
    let (tx, rx) = oneshot::channel();
    self.pending.lock().await.insert(id, tx);

    let mut msg = json!({ "id": id, "method": method, "params": params });
    if let Some(session_id) = session {
      msg["sessionId"] = json!(session_id);
    }
    if self.tx.send(msg.to_string()).is_err() {
      self.pending.lock().await.remove(&id);
      return Err("Edge 通道已关闭".to_string());
    }

    match tokio::time::timeout(CDP_TIMEOUT, rx).await {
      Ok(Ok(Ok(value))) => Ok(value),
      Ok(Ok(Err(err))) => Err(err),
      Ok(Err(_)) => Err("Edge 通道已关闭".to_string()),
      Err(_) => {
        self.pending.lock().await.remove(&id);
        Err(format!("{method} 超时（{}s）", CDP_TIMEOUT.as_secs()))
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Edge 进程
// ---------------------------------------------------------------------------

struct Edge {
  /// Edge 的 launcher 进程会立刻退出（真正跑浏览器的是别的 PID），
  /// 所以这个句柄只能用来「尽力 kill」，不能用来判断存活。
  child: std::sync::Mutex<Option<Child>>,
  cdp: Arc<Cdp>,
  /// channel -> CDP sessionId
  sessions: Mutex<HashMap<String, String>>,
  /// 本次使用的 profile 目录
  dir: PathBuf,
  /// 登录窗口的 profile 必须保留：删掉就等于换了台新设备，抖音会无限要求身份验证
  keep_dir: bool,
}

impl Edge {
  fn kill(&self) {
    if let Ok(mut slot) = self.child.lock() {
      if let Some(child) = slot.as_mut() {
        let _ = child.kill();
      }
      *slot = None;
    }
  }
}

/// 清掉历史遗留的 profile 目录（崩溃时可能没删掉）。
/// 只删 30 分钟前的，避免误删正在使用的。
fn cleanup_stale_dirs(base: &Path) {
  let Ok(entries) = std::fs::read_dir(base) else {
    return;
  };
  for entry in entries.flatten() {
    let name = entry.file_name().to_string_lossy().to_string();
    // 只清临时目录（带时间戳后缀）；登录窗口的 edge-dy-login 是持久设备身份，不能删
    if !name.starts_with("edge-dy-net-") && !name.starts_with("edge-dy-login-") {
      continue;
    }
    let stale = entry
      .metadata()
      .ok()
      .and_then(|meta| meta.modified().ok())
      .and_then(|time| time.elapsed().ok())
      .map(|elapsed| elapsed.as_secs() > 1800)
      .unwrap_or(false);
    if stale {
      let _ = std::fs::remove_dir_all(entry.path());
    }
  }
}

fn net_slot() -> &'static Mutex<Option<Arc<Edge>>> {
  static SLOT: OnceLock<Mutex<Option<Arc<Edge>>>> = OnceLock::new();
  SLOT.get_or_init(|| Mutex::new(None))
}

fn login_slot() -> &'static Mutex<Option<Arc<Edge>>> {
  static SLOT: OnceLock<Mutex<Option<Arc<Edge>>>> = OnceLock::new();
  SLOT.get_or_init(|| Mutex::new(None))
}

fn find_edge() -> Result<PathBuf, String> {
  const CANDIDATES: [&str; 4] = [
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
  ];
  for path in CANDIDATES {
    let candidate = PathBuf::from(path);
    if candidate.exists() {
      return Ok(candidate);
    }
  }
  Err("没有找到 Edge/Chrome，无法建立抖音浏览器通道".to_string())
}

/// 启动一个独立 profile 的 Edge 并连上 CDP。`app_mode` 为真时用 `--app=` 打开可见窗口。
///
/// `keep_dir` 决定 profile 是否持久：
///   - 请求通道用临时目录（避免崩溃遗留的实例占住固定目录导致端口文件不更新）；
///   - 登录窗口必须持久（换目录等于换了台新设备，抖音会无限要求身份验证）。
async fn launch(
  app: &tauri::AppHandle,
  profile: &str,
  app_mode: bool,
  keep_dir: bool,
) -> Result<Arc<Edge>, String> {
  let exe = find_edge()?;
  let base = app
    .path()
    .app_data_dir()
    .map_err(|e| format!("取应用数据目录失败: {e}"))?;
  cleanup_stale_dirs(&base);

  let dir = if keep_dir {
    base.join(profile)
  } else {
    let stamp = std::time::SystemTime::now()
      .duration_since(std::time::UNIX_EPOCH)
      .map(|d| d.as_millis())
      .unwrap_or(0);
    base.join(format!("{profile}-{stamp}"))
  };
  std::fs::create_dir_all(&dir).map_err(|e| format!("创建 Edge 配置目录失败: {e}"))?;

  let port_file = dir.join("DevToolsActivePort");

  // 持久 profile：上次启动的实例可能还活着（应用崩溃/异常退出），先尝试复用它的端口，
  // 否则新进程会把启动请求转交给已有实例而不写端口文件，25 秒后误报超时。
  if keep_dir {
    if let Ok(text) = std::fs::read_to_string(&port_file) {
      let mut lines = text.lines();
      let port = lines
        .next()
        .and_then(|v| v.trim().parse::<u16>().ok())
        .unwrap_or(0);
      let ws_path = lines.next().unwrap_or("").trim().to_string();
      if port != 0 {
        let url = format!("ws://127.0.0.1:{port}{ws_path}");
        if let Ok((stream, _)) = tokio_tungstenite::connect_async(url.as_str()).await {
          diag_log(
            app,
            LOG_TAG,
            &format!("复用已有 Edge（{}，端口 {port}）", dir.display()),
          );
          return Ok(wrap_stream(stream, None, dir, keep_dir));
        }
      }
    }
  }

  // 上次残留的端口文件必须先删，否则会读到已经关闭的旧端口
  let _ = std::fs::remove_file(&port_file);

  let mut args: Vec<String> = vec![
    format!("--user-data-dir={}", dir.display()),
    "--remote-debugging-port=0".to_string(),
    "--no-first-run".to_string(),
    "--no-default-browser-check".to_string(),
    // 不加这个，remote-debugging 会让 navigator.webdriver=true
    "--disable-blink-features=AutomationControlled".to_string(),
    "--disable-background-timer-throttling".to_string(),
    "--disable-backgrounding-occluded-windows".to_string(),
    "--disable-renderer-backgrounding".to_string(),
    "--disable-features=Translate".to_string(),
  ];
  if app_mode {
    args.push("--app=https://www.douyin.com/".to_string());
    args.push("--window-size=560,860".to_string());
  } else {
    args.push("--window-position=-32000,-32000".to_string());
    args.push("--window-size=900,700".to_string());
    args.push("about:blank".to_string());
  }

  diag_log(app, LOG_TAG, &format!("启动 Edge（{profile}）"));
  let child = Command::new(&exe)
    .args(&args)
    .stdout(Stdio::null())
    .stderr(Stdio::null())
    .spawn()
    .map_err(|e| format!("启动 Edge 失败: {e}"))?;

  let (port, ws_path) = wait_devtools_port(&port_file).await?;
  let url = format!("ws://127.0.0.1:{port}{ws_path}");
  let (stream, _) = tokio_tungstenite::connect_async(url.as_str())
    .await
    .map_err(|e| format!("连接 Edge 调试端口失败: {e}"))?;

  diag_log(
    app,
    LOG_TAG,
    &format!("Edge 已就绪（{}，端口 {port}）", dir.display()),
  );
  Ok(wrap_stream(stream, Some(child), dir, keep_dir))
}

type EdgeStream = tokio_tungstenite::WebSocketStream<
  tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>,
>;

/// 把已建立的 CDP WebSocket 包成客户端：写循环 + 读循环 + 未决请求表
fn wrap_stream(stream: EdgeStream, child: Option<Child>, dir: PathBuf, keep_dir: bool) -> Arc<Edge> {
  let (mut sink, mut source) = stream.split();
  let (tx, mut rx) = mpsc::unbounded_channel::<String>();
  tokio::spawn(async move {
    while let Some(text) = rx.recv().await {
      if sink.send(Message::Text(text.into())).await.is_err() {
        break;
      }
    }
  });

  let pending: Pending = Arc::new(Mutex::new(HashMap::new()));
  let pending_reader = pending.clone();
  tokio::spawn(async move {
    while let Some(incoming) = source.next().await {
      let text = match incoming {
        Ok(Message::Text(text)) => text,
        Ok(_) => continue, // ping/pong/binary 不消费
        Err(_) => break,
      };
      let Ok(value) = serde_json::from_str::<Value>(&text) else {
        continue;
      };
      let Some(id) = value.get("id").and_then(|v| v.as_u64()) else {
        continue; // 事件，暂不消费
      };
      let Some(sender) = pending_reader.lock().await.remove(&id) else {
        continue;
      };
      let payload = match value.get("error") {
        Some(err) => Err(
          err
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("CDP 调用失败")
            .to_string(),
        ),
        None => Ok(value.get("result").cloned().unwrap_or(Value::Null)),
      };
      let _ = sender.send(payload);
    }
    // 通道断开后让所有等待中的调用立刻失败，而不是干等超时
    let mut guard = pending_reader.lock().await;
    for (_, sender) in guard.drain() {
      let _ = sender.send(Err("Edge 通道已断开".to_string()));
    }
  });

  Arc::new(Edge {
    child: std::sync::Mutex::new(child),
    cdp: Arc::new(Cdp {
      tx,
      pending,
      next_id: AtomicU64::new(1),
    }),
    sessions: Mutex::new(HashMap::new()),
    dir,
    keep_dir,
  })
}

async fn wait_devtools_port(port_file: &Path) -> Result<(u16, String), String> {
  let started = Instant::now();
  while started.elapsed() < BOOT_TIMEOUT {
    if let Ok(text) = std::fs::read_to_string(port_file) {
      let mut lines = text.lines();
      let port = lines
        .next()
        .and_then(|v| v.trim().parse::<u16>().ok())
        .unwrap_or(0);
      let ws_path = lines.next().unwrap_or("").trim().to_string();
      if port != 0 {
        return Ok((port, ws_path));
      }
    }
    tokio::time::sleep(Duration::from_millis(150)).await;
  }
  Err("Edge 调试端口未在 25 秒内就绪（可能有残留进程占用了配置目录）".to_string())
}

async fn ensure_edge(
  app: &tauri::AppHandle,
  slot: &'static Mutex<Option<Arc<Edge>>>,
  profile: &str,
  app_mode: bool,
  keep_dir: bool,
) -> Result<Arc<Edge>, String> {
  let mut guard = slot.lock().await;
  if let Some(edge) = guard.as_ref() {
    // 用 CDP 探活，不能用子进程句柄：Edge 的 launcher 启动后立刻退出，
    // 拿它判断会误判死亡并重复拉起（新进程又被 profile 占用 → 25s 超时）
    if edge.cdp.call("Browser.getVersion", json!({}), None).await.is_ok() {
      return Ok(edge.clone());
    }
  }
  if let Some(stale) = guard.take() {
    stale.kill();
  }
  let edge = launch(app, profile, app_mode, keep_dir).await?;
  *guard = Some(edge.clone());
  Ok(edge)
}

async fn net_edge(app: &tauri::AppHandle) -> Result<Arc<Edge>, String> {
  ensure_edge(app, net_slot(), "edge-dy-net", false, false).await
}

async fn shutdown_edge(slot: &'static Mutex<Option<Arc<Edge>>>) {
  if let Some(edge) = slot.lock().await.take() {
    let _ = edge.cdp.call("Browser.close", json!({}), None).await;
    edge.kill();
    if !edge.keep_dir {
      // 给 Edge 一点时间收尾，再清掉本次的临时 profile 目录（删不掉就留给 30 分钟清理）
      tokio::time::sleep(Duration::from_millis(400)).await;
      let _ = std::fs::remove_dir_all(&edge.dir);
    }
  }
}

// ---------------------------------------------------------------------------
// 页面 / session
// ---------------------------------------------------------------------------

fn origin_of(channel: &str) -> &'static str {
  match channel {
    "login" => "https://login.douyin.com/",
    _ => "https://www.douyin.com/",
  }
}

/// 在指定 session 里求值，返回字符串结果（`returnByValue`）
async fn eval_str(cdp: &Cdp, session: &str, expression: &str) -> Result<String, String> {
  let result = cdp
    .call(
      "Runtime.evaluate",
      json!({
        "expression": expression,
        "returnByValue": true,
        "awaitPromise": true,
      }),
      Some(session),
    )
    .await?;
  if let Some(details) = result.get("exceptionDetails") {
    return Err(format!(
      "页面脚本异常: {}",
      details
        .get("exception")
        .and_then(|v| v.get("description"))
        .and_then(|v| v.as_str())
        .unwrap_or("unknown")
    ));
  }
  Ok(
    result
      .get("result")
      .and_then(|v| v.get("value"))
      .and_then(|v| v.as_str())
      .unwrap_or("")
      .to_string(),
  )
}

/// 复用已有页面；页面被关掉或还没落到目标域时重新建一个
async fn ensure_channel(edge: &Arc<Edge>, channel: &str) -> Result<String, String> {
  let origin = origin_of(channel);
  {
    let sessions = edge.sessions.lock().await;
    if let Some(session) = sessions.get(channel) {
      if let Ok(href) = eval_str(&edge.cdp, session, "String(location.href)").await {
        if href.starts_with("https://") && href.contains("douyin.com") {
          return Ok(session.clone());
        }
      }
    }
  }

  let created = edge
    .cdp
    .call(
      "Target.createTarget",
      json!({ "url": origin, "background": true }),
      None,
    )
    .await?;
  let target_id = created
    .get("targetId")
    .and_then(|v| v.as_str())
    .ok_or("Edge 没有返回 targetId")?
    .to_string();

  let attached = edge
    .cdp
    .call(
      "Target.attachToTarget",
      json!({ "targetId": target_id, "flatten": true }),
      None,
    )
    .await?;
  let session = attached
    .get("sessionId")
    .and_then(|v| v.as_str())
    .ok_or("Edge 没有返回 sessionId")?
    .to_string();

  let _ = edge.cdp.call("Network.enable", json!({}), Some(&session)).await;

  let started = Instant::now();
  while started.elapsed() < NAV_TIMEOUT {
    if let Ok(href) = eval_str(&edge.cdp, &session, "String(location.href)").await {
      if href.starts_with(origin) || (href.contains("douyin.com") && href.contains("https://")) {
        break;
      }
    }
    tokio::time::sleep(Duration::from_millis(400)).await;
  }

  edge
    .sessions
    .lock()
    .await
    .insert(channel.to_string(), session.clone());
  Ok(session)
}

/// 读浏览器 Cookie 罐（HttpOnly 也能拿到），拼成 `name=value; ...`
async fn read_cookie_header(edge: &Arc<Edge>, session: &str) -> Result<String, String> {
  let all = edge
    .cdp
    .call("Network.getAllCookies", json!({}), Some(session))
    .await?;
  let mut parts: Vec<String> = Vec::new();
  if let Some(list) = all.get("cookies").and_then(|v| v.as_array()) {
    for cookie in list {
      let domain = cookie.get("domain").and_then(|v| v.as_str()).unwrap_or("");
      if !domain.contains("douyin.com") && !domain.contains("bytedance.com") {
        continue;
      }
      let name = cookie.get("name").and_then(|v| v.as_str()).unwrap_or("");
      let value = cookie.get("value").and_then(|v| v.as_str()).unwrap_or("");
      if name.is_empty() {
        continue;
      }
      parts.push(format!("{name}={value}"));
    }
  }
  Ok(parts.join("; "))
}

// ---------------------------------------------------------------------------
// 命令：请求通道
// ---------------------------------------------------------------------------

fn build_fetch_expression(url: &str, method: &str, headers: &Value, body: Option<&str>) -> String {
  let mut init = json!({
    "method": method,
    "credentials": "include",
    "redirect": "follow",
  });
  if let Some(object) = headers.as_object() {
    // Origin / Referer / User-Agent 由浏览器自己决定，塞进去会被 fetch 拒绝
    let mut cleaned = serde_json::Map::new();
    for (key, value) in object {
      let lower = key.to_ascii_lowercase();
      if matches!(
        lower.as_str(),
        "origin" | "referer" | "user-agent" | "host" | "content-length"
      ) {
        continue;
      }
      cleaned.insert(key.clone(), value.clone());
    }
    init["headers"] = Value::Object(cleaned);
  }
  if let Some(text) = body {
    init["body"] = json!(text);
  }

  format!(
    r#"(async () => {{
      const url = {url};
      const init = {init};
      try {{
        const res = await fetch(url, init);
        const text = await res.text();
        return JSON.stringify({{ ok: true, status: res.status, url: res.url || url, text: text }});
      }} catch (err) {{
        // 跨域被 CORS 拦时退化成不透明请求：拿不到响应体，但请求确实发到了上游
        try {{
          const retry = Object.assign({{}}, init, {{
            mode: 'no-cors',
            headers: Object.assign({{}}, init.headers || {{}}, {{ 'Content-Type': 'text/plain;charset=UTF-8' }})
          }});
          await fetch(url, retry);
          return JSON.stringify({{ ok: true, status: 200, url: url, text: '', opaque: true }});
        }} catch (err2) {{
          return JSON.stringify({{ ok: false, error: String((err2 && err2.message) || err2) }});
        }}
      }}
    }})()"#,
    url = serde_json::to_string(url).unwrap_or_else(|_| "\"\"".to_string()),
    init = serde_json::to_string(&init).unwrap_or_else(|_| "{}".to_string()),
  )
}

/// 在真实 Chromium 页面里发请求。返回 `{ok,status,url,text/cookies}`。
#[tauri::command]
pub async fn douyin_edge_fetch(
  app: tauri::AppHandle,
  channel: String,
  url: String,
  method: String,
  headers: Value,
  body: Option<String>,
  timeout_ms: Option<u64>,
) -> Result<Value, String> {
  let edge = net_edge(&app).await?;
  let session = ensure_channel(&edge, &channel).await?;

  let expression = build_fetch_expression(&url, &method, &headers, body.as_deref());
  let timeout = Duration::from_millis(timeout_ms.unwrap_or(20000).clamp(3000, 60000));

  let raw = tokio::time::timeout(timeout, eval_str(&edge.cdp, &session, &expression))
    .await
    .map_err(|_| format!("请求超时（{}ms）", timeout.as_millis()))??;

  let mut parsed: Value = serde_json::from_str(&raw).map_err(|e| format!("响应解析失败: {e}"))?;
  if parsed.get("ok").and_then(|v| v.as_bool()) != Some(true) {
    return Err(parsed
      .get("error")
      .and_then(|v| v.as_str())
      .unwrap_or("页面内请求失败")
      .to_string());
  }

  // 上层沿用「x-dy-cookies 头」的约定，这里把浏览器 Cookie 罐回填进去
  let cookie_header = read_cookie_header(&edge, &session).await.unwrap_or_default();
  parsed["cookies"] = json!(cookie_header);
  Ok(parsed)
}

#[tauri::command]
pub async fn douyin_edge_ua(app: tauri::AppHandle, channel: Option<String>) -> Result<String, String> {
  let edge = net_edge(&app).await?;
  let session = ensure_channel(&edge, &channel.unwrap_or_else(|| "www".to_string())).await?;
  eval_str(&edge.cdp, &session, "String(navigator.userAgent)").await
}

#[tauri::command]
pub async fn douyin_edge_cookies(
  app: tauri::AppHandle,
  channel: Option<String>,
) -> Result<String, String> {
  let edge = net_edge(&app).await?;
  let session = ensure_channel(&edge, &channel.unwrap_or_else(|| "www".to_string())).await?;
  read_cookie_header(&edge, &session).await
}

// ---------------------------------------------------------------------------
// 命令：登录窗口
// ---------------------------------------------------------------------------

/// 打开可见的 Edge 窗口让用户扫码登录，登录成功后返回 sessionid；用户关闭窗口返回 "cancelled"。
#[tauri::command]
pub async fn douyin_edge_login(app: tauri::AppHandle) -> Result<String, String> {
  // 关掉上一轮可能残留的登录窗口；profile 保留（keep_dir），设备身份不变
  shutdown_edge(login_slot()).await;

  let edge = ensure_edge(&app, login_slot(), "edge-dy-login", true, true).await?;
  diag_log(&app, LOG_TAG, "登录窗口已打开，等待扫码");

  // 登录页对 CDP 接管很敏感：这里**不 attach 页面 target、不开 Runtime/Network 域**，
  // Cookie 改用 browser 级的 Storage.getCookies 读（与 getAllCookies 等价），
  // 页面侧零接管能明显降低「身份验证」反复弹出的概率。

  // 找到 --app 打开的那个页面
  // 前 20 秒不判「窗口被关」：此时页面可能还在 about:blank 往 douyin.com 跳
  const CLOSE_GRACE: Duration = Duration::from_secs(20);

  let started = Instant::now();
  let mut last_log = Instant::now();
  while started.elapsed() < Duration::from_secs(300) {
    // 窗口被关掉：target 从列表里消失
    let alive = edge
      .cdp
      .call("Target.getTargets", json!({}), None)
      .await
      .map(|targets| {
        targets
          .get("targetInfos")
          .and_then(|v| v.as_array())
          .map(|list| {
            list.iter().any(|item| {
              item.get("type").and_then(|v| v.as_str()) == Some("page")
                && item
                  .get("url")
                  .and_then(|v| v.as_str())
                  .map(|u| u.contains("douyin.com"))
                  .unwrap_or(false)
            })
          })
          .unwrap_or(false)
      })
      .unwrap_or(true);
    if !alive && started.elapsed() > CLOSE_GRACE {
      shutdown_edge(login_slot()).await;
      diag_log(&app, LOG_TAG, "用户关闭了登录窗口");
      return Ok("cancelled".to_string());
    }

    // browser 级读取：不需要 attach 页面，页面侧完全感知不到 CDP
    if let Ok(all) = edge.cdp.call("Storage.getCookies", json!({}), None).await {
      if let Some(list) = all.get("cookies").and_then(|v| v.as_array()) {
        for cookie in list {
          let name = cookie.get("name").and_then(|v| v.as_str()).unwrap_or("");
          let value = cookie.get("value").and_then(|v| v.as_str()).unwrap_or("").trim();
          if SESSION_COOKIES.contains(&name) && !value.is_empty() {
            let value = value.to_string();
            shutdown_edge(login_slot()).await;
            diag_log(&app, LOG_TAG, "已从 Edge Cookie 读到登录态");
            return Ok(value);
          }
        }
      }
    }

    if last_log.elapsed() >= Duration::from_secs(20) {
      last_log = Instant::now();
      diag_log(
        &app,
        LOG_TAG,
        &format!("登录窗口等待中（{}s）", started.elapsed().as_secs()),
      );
    }

    tokio::time::sleep(Duration::from_millis(1000)).await;
  }

  shutdown_edge(login_slot()).await;
  Err("抖音登录超时（5 分钟），请重试".to_string())
}

/// 关掉两个 Edge 实例（退出应用时调用，避免留下孤儿进程）
pub async fn shutdown_all() {
  shutdown_edge(net_slot()).await;
  shutdown_edge(login_slot()).await;
}

#[tauri::command]
pub async fn douyin_edge_stop() -> Result<(), String> {
  shutdown_all().await;
  Ok(())
}
