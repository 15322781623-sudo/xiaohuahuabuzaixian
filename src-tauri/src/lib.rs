use tauri::{Emitter, Manager, WebviewWindowBuilder, WindowEvent};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::menu::{Menu, MenuItem};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::collections::HashMap;
use std::process::Child;
use tokio::sync::{mpsc, Mutex as AsyncMutex};
use tokio_tungstenite::tungstenite::Message;
// ws_connect 用 into_client_request() 生成带 Sec-WebSocket-Key/Version 的合法握手请求，
// 该方法是 trait 方法，必须显式引入（否则 E0599: no method named `into_client_request`）
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use futures_util::{SinkExt, StreamExt};

// EXE 端抖音扫码：用隐藏的 WebView2 页面发请求（真 Chromium 网络栈），见模块注释
mod douyin_edge;
mod douyin_net;

// 应用宝协议服务子进程（随主程序生命周期管理）
static YYB_CHILD: Mutex<Option<Child>> = Mutex::new(None);

// 代理隧道服务子进程（xyzw-proxy-tunnel，监听 127.0.0.1:1810，随主程序生命周期管理）
static PROXY_TUNNEL_CHILD: Mutex<Option<Child>> = Mutex::new(None);

// 全局状态: 是否正在阻止休眠
static PREVENTING_SLEEP: AtomicBool = AtomicBool::new(false);

// 开发者模式（DevTools）运行时开关，默认关闭；开启后所有窗口（含后续新建的游戏窗口）自动弹出 DevTools
static DEVTOOLS_ENABLED: AtomicBool = AtomicBool::new(false);

// 关闭控制：是否放行本次退出。Rust 默认拦截窗口关闭（收进托盘），仅当用户选择「退出程序」时由前端经 request_exit 置位一次性放行
struct CloseConfig {
  force_exit: Mutex<bool>,
}

// 游戏窗口 UA：必须与以下位置同值（同一台"设备"身份，版本不一致反而更容易被风控命中）：
//   - tauri.conf.json → app.windows[0].userAgent
//   - src/utils/wxUserAgent.ts → WX_MINI_1_UA
// 注：WebView 自身会把该 UA 加到窗口内所有 XHR/fetch/WebSocket 上，
//     无需任何本地代理即可完成伪装（实测服务端不校验 Origin/Referer/UA）。
const GAME_WINDOW_UA: &str = concat!(
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ",
  "Chrome/132.0.0.0 Safari/537.36 ",
  "MicroMessenger/7.0.20.1781(0x6700143B) NetType/WIFI ",
  "MiniProgramEnv/Windows ",
  "WindowsWechat/WMPF WindowsWechat(0x63090a13) ",
  "UnifiedPCWindowsWechat(0xf2541937) XWEB/19823",
);

/// 游戏窗口诊断日志（写入 app_data/game-window.log）
///
/// EXE 下游戏窗口白屏且 DevTools 无任何输出时，用这份日志定位：
/// 页面导航是否发生、页内 console 输出、脚本错误等全部落盘。
pub(crate) fn diag_log(app: &tauri::AppHandle, label: &str, message: &str) {
  let secs = std::time::SystemTime::now()
    .duration_since(std::time::UNIX_EPOCH)
    .map(|d| d.as_secs())
    .unwrap_or(0);
  let line = format!("[{}s] [{}] {}\n", secs, label, message);
  print!("{}", line);
  if let Ok(dir) = app.path().app_data_dir() {
    if std::fs::create_dir_all(&dir).is_ok() {
      use std::io::Write as _;
      if let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("game-window.log"))
      {
        let _ = f.write_all(line.as_bytes());
      }
    }
  }
}

/// 前端诊断上报（初始化脚本里最早注入，先于页面所有脚本执行）
#[tauri::command]
fn game_window_diag(app: tauri::AppHandle, label: String, message: String) {
  diag_log(&app, &label, &message);
}

// ────────────────────────── WebSocket 桥接（脚本网络权限） ──────────────────────────
// 游戏内自定义脚本连接非官方域名（如 wss://al.yuanxing.icu）时，受页面 CSP connect-src
// 拦截（原生 new WebSocket 会被浏览器在握手前拒绝）。本桥接改为由 Rust 侧用
// tokio-tungstenite 建立真实 wss 连接，完全不受页面 CSP 约束；连接经 Tauri 事件回传，
// 受下方 ALLOWED_WS_HOSTS 域名白名单约束（即“脚本网络权限默认放行列表”）。游戏自身域
// （hortor*）在 game.html 桥接脚本层就被判为非桥接域名，走原生 WebSocket，不受影响。

/// 脚本网络权限默认放行域名（精确匹配或子域）。新增默认放行请改这里（与
/// src-tauri/capabilities/default.json 中 http:default 的 wss 条目保持一致）。
/// 注：填入裸域名 "yuanxing.icu" 即可经下方 ends_with(".yuanxing.icu") 逻辑放行
/// al/tx 等所有子域，覆盖全部俱乐部（不再按俱乐部 ID 单独加白）。
///
/// "hortorgames.com" 是游戏自身域名：game.html 的 wx.connectSocket 走本命令直连
/// （握手头由这里注入微信 Origin/Referer/UA），从而 EXE 不必再绕 Worker 中继。
const ALLOWED_WS_HOSTS: &[&str] = &[
  "al.yuanxing.icu",
  "tx.yuanxing.icu",
  "yuanxing.icu",
  "hortorgames.com",
];

static WS_CONN_ID: AtomicU64 = AtomicU64::new(1);
static WS_CONNS: OnceLock<AsyncMutex<HashMap<String, mpsc::UnboundedSender<Message>>>> =
  OnceLock::new();

fn ws_conns() -> &'static AsyncMutex<HashMap<String, mpsc::UnboundedSender<Message>>> {
  WS_CONNS.get_or_init(|| AsyncMutex::new(HashMap::new()))
}

#[tauri::command]
async fn ws_connect(app: tauri::AppHandle, url: String) -> Result<String, String> {
  // ── 域名白名单校验（脚本网络权限）──
  let parsed = url::Url::parse(&url).map_err(|e| format!("URL 解析失败: {}", e))?;
  let host = parsed
    .host_str()
    .ok_or_else(|| "WebSocket 地址缺少 host".to_string())?;
  let allowed = ALLOWED_WS_HOSTS
    .iter()
    .any(|h| host == *h || host.ends_with(&format!(".{}", h)));
  if !allowed {
    return Err(format!("脚本网络权限不允许连接该域名: {}", host));
  }

  // ── 建立真实 wss 连接 ──
  // 上游中继（al.yuanxing.icu 等）会校验 Origin/Referer/UA，裸 tokio-tungstenite
  // 默认不带/带错这些头，握手会被上游以「校验不通过」拒绝（域名白名单放行了但连不上）。
  // 这里与 vite.config.js 的 /ws-yuanxing dev 代理保持一致，补上微信小游戏身份头。
  // 注意：必须用 into_client_request() 生成带 Sec-WebSocket-Key/Version 的合法握手请求，
  // 再插入自定义头；直接 Request::builder() 不会自动补这两个头，会被上游判为非法握手。
  let mut request = url
    .as_str()
    .into_client_request()
    .map_err(|e| format!("WebSocket 请求构造失败: {}", e))?;
  {
    let h = request.headers_mut();
    h.insert(
      http::header::ORIGIN,
      http::HeaderValue::from_static("https://xxz-xyzw.hortorgames.com"),
    );
    h.insert(
      http::header::REFERER,
      http::HeaderValue::from_static("https://xxz-xyzw.hortorgames.com/"),
    );
    h.insert(
      http::header::USER_AGENT,
      http::HeaderValue::from_str(GAME_WINDOW_UA)
        .unwrap_or_else(|_| http::HeaderValue::from_static(GAME_WINDOW_UA)),
    );
  }
  let (ws_stream, _resp) =
    tokio_tungstenite::connect_async(request).await.map_err(|e| format!("连接失败: {}", e))?;

  let id = WS_CONN_ID
    .fetch_add(1, Ordering::SeqCst)
    .to_string();
  let (mut write, mut read) = ws_stream.split();
  let (tx, mut rx) = mpsc::unbounded_channel::<Message>();
  ws_conns().lock().await.insert(id.clone(), tx);

  let state_event = format!("ws-state-{}", id);
  let msg_event = format!("ws-msg-{}", id);
  // 连接已建立
  let _ = app.emit(&state_event, serde_json::json!({ "t": "open" }));

  let app2 = app.clone();
  let conn_id = id.clone();
  tokio::spawn(async move {
    let id = conn_id;
    loop {
      tokio::select! {
        incoming = read.next() => {
          match incoming {
            Some(Ok(Message::Text(t))) => {
              let _ = app2.emit(&msg_event, serde_json::json!({ "kind": "text", "data": t.to_string() }));
            }
            Some(Ok(Message::Binary(b))) => {
              let _ = app2.emit(&msg_event, serde_json::json!({ "kind": "binary", "data": b }));
            }
            Some(Ok(Message::Close(_))) | None => {
              let _ = app2.emit(&state_event, serde_json::json!({ "t": "close" }));
              break;
            }
            Some(Ok(_)) => { /* Ping/Pong/Frame 忽略 */ }
            Some(Err(e)) => {
              let _ = app2.emit(&state_event, serde_json::json!({ "t": "error", "message": e.to_string() }));
              let _ = app2.emit(&state_event, serde_json::json!({ "t": "close" }));
              break;
            }
          }
        }
        outgoing = rx.recv() => {
          match outgoing {
            Some(msg) => {
              if write.send(msg).await.is_err() {
                let _ = app2.emit(&state_event, serde_json::json!({ "t": "close" }));
                break;
              }
            }
            None => {
              // 发送端被丢弃（ws_close 移除）-> 主动关闭写半边
              let _ = write.close().await;
              let _ = app2.emit(&state_event, serde_json::json!({ "t": "close" }));
              break;
            }
          }
        }
      }
    }
    ws_conns().lock().await.remove(&id);
  });

  Ok(id)
}

#[tauri::command]
async fn ws_send(id: String, kind: String, data: String) -> Result<(), String> {
  let msg = if kind == "binary" {
    let bytes: Vec<u8> = serde_json::from_str::<Vec<u8>>(&data)
      .map_err(|e| format!("binary 数据解析失败: {}", e))?;
    Message::Binary(bytes)
  } else {
    Message::Text(data.into())
  };
  let tx = ws_conns().lock().await.get(&id).cloned();
  match tx {
    Some(tx) => {
      let _ = tx.send(msg);
      Ok(())
    }
    None => Err("WebSocket 连接不存在或已关闭".to_string()),
  }
}

#[tauri::command]
async fn ws_close(id: String) -> Result<(), String> {
  // 移除发送端 -> 连接任务 rx.recv() 返回 None -> 自然关闭写半边
  ws_conns().lock().await.remove(&id);
  Ok(())
}

/// 游戏窗口注入的早期诊断脚本（initialization_script，先于页面 HTML 解析执行）
///
/// 捕获并落盘：console 全部输出、window error/unhandledrejection、
/// DOMContentLoaded / load 时的关键状态（location.href、cc/boot 是否定义）。
fn game_diag_script(label: &str) -> String {
  format!(
    r#"(function() {{
  var L = '{label}';
  var buf = [];
  var send = function(msg) {{
    try {{
      var inv = window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke;
      if (inv) {{ inv('game_window_diag', {{ label: L, message: String(msg) }}); return; }}
    }} catch (e) {{}}
    buf.push(String(msg));
  }};
  var fmt = function(args) {{
    try {{
      return Array.prototype.map.call(args, function(a) {{
        try {{ return typeof a === 'object' ? JSON.stringify(a) : String(a); }}
        catch (e) {{ return String(a); }}
      }}).join(' ');
    }} catch (e) {{ return ''; }}
  }};
  ['log', 'info', 'warn', 'error'].forEach(function(k) {{
    var orig = console[k];
    console[k] = function() {{ send('[console.' + k + '] ' + fmt(arguments)); try {{ orig.apply(console, arguments); }} catch (e) {{}} }};
  }});
  window.addEventListener('error', function(e) {{
    send('[PAGE_ERROR] ' + e.message + ' @ ' + (e.filename || '') + ':' + (e.lineno || 0) + ':' + (e.colno || 0));
  }});
  window.addEventListener('unhandledrejection', function(e) {{
    send('[UNHANDLED_REJECTION] ' + ((e.reason && e.reason.message) || e.reason));
  }});
  document.addEventListener('DOMContentLoaded', function() {{
    send('[DOM_READY] url=' + location.href + ' scripts=' + document.scripts.length);
  }});
  window.addEventListener('load', function() {{
    send('[WINDOW_LOAD] url=' + location.href
      + ' cc=' + (typeof cc)
      + ' boot=' + (typeof window.boot)
      + ' gameCanvas=' + !!document.getElementById('GameCanvas'));
  }});
  setInterval(function() {{
    try {{
      var inv = window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke;
      if (inv && buf.length) {{ while (buf.length) {{ inv('game_window_diag', {{ label: L, message: buf.shift() }}); }} }}
    }} catch (e) {{}}
  }}, 200);
}})();"#,
    label = label
  )
}

/// 打开游戏窗口（Rust 侧创建）
///
/// 为什么不让前端直接 new WebviewWindow()：
/// 1. tauri.conf.json 的 userAgent 只作用于初始 main 窗口，新建窗口需显式指定；
/// 2. 需要 UA 在页面第一条请求发出前生效，前端 eval 注入则为时已晚。
///
/// ★ 必须是 async command：Tauri 已知问题——Windows 上在同步 command 里
///   WebviewWindowBuilder::build() 会死锁，窗口建出来后 WebView 永远不开始
///   加载页面（白屏、无 page_load、页内脚本一行不执行）。async command 会在
///   异步运行时上执行，避开主线程死锁。诊断日志见 diag_log / game-window.log。
#[tauri::command]
async fn open_game_window(
  app: tauri::AppHandle,
  label: String,
  url: String,
  title: String,
  width: f64,
  height: f64,
) -> Result<(), String> {
  // 已存在则聚焦，避免重复开窗口
  if let Some(existing) = app.get_webview_window(&label) {
    let _ = existing.set_focus();
    return Ok(());
  }

  let parsed: tauri::Url = url
    .parse()
    .map_err(|_| format!("非法的窗口 URL: {}", url))?;

  // ★ 指向应用自身时（tauri://localhost/... 或 http(s)://tauri.localhost/...）
  //   改用 WebviewUrl::App。External 在部分平台（Linux webkit2gtk）会为外部窗口
  //   单独创建 WebContext，导致 localStorage / IndexedDB 与 main 窗口不共享，
  //   CDN 贴图缓存（xyzw-cdn-img）与统计回传（__cdn_img_report__）随之失效。
  let is_app_origin = parsed.scheme() == "tauri"
    || parsed.host_str().map_or(false, |h| h == "tauri.localhost");

  let win_url = if is_app_origin {
    let mut path = parsed.path().trim_start_matches('/').to_string();
    if let Some(q) = parsed.query() {
      path.push('?');
      path.push_str(q);
    }
    tauri::WebviewUrl::App(std::path::PathBuf::from(path))
  } else {
    tauri::WebviewUrl::External(parsed)
  };

  diag_log(
    &app,
    &label,
    &format!(
      "创建窗口: url={} app_origin={} win_url={:?}",
      url, is_app_origin, win_url
    ),
  );

  let diag_app = app.clone();
  let diag_label = label.clone();
  let loaded_flag = std::sync::Arc::new(AtomicBool::new(false));
  let loaded_flag_cb = loaded_flag.clone();
  let builder = WebviewWindowBuilder::new(&app, &label, win_url)
    .title(title)
    .inner_size(width, height)
    .resizable(true)
    .center()
    .user_agent(GAME_WINDOW_UA)
    .initialization_script(game_diag_script(&label))
    .on_page_load(move |_wv, payload| {
      loaded_flag_cb.store(true, Ordering::SeqCst);
      diag_log(
        &diag_app,
        &diag_label,
        &format!("page_load: {:?} {}", payload.event(), payload.url()),
      );
    });

  // ★ build() 失败时窗口不会出现、也不会触发 on_page_load；此前错误只经 IPC
  //   回传前端，生产 EXE 关闭 DevTools，用户只看到「点了没反应」。这里同步落盘。
  let build_err_app = app.clone();
  let build_err_label = label.clone();
  let win = builder.build().map_err(|e| {
    let msg = format!("创建游戏窗口失败: {}", e);
    diag_log(&build_err_app, &build_err_label, &msg);
    msg
  })?;

  // ★ 诊断：窗口建出来但 3 秒内没有 page_load，说明 WebView 未开始导航（白屏）。
  //   与「build 失败」区分开落盘，下次排查不必再靠猜。
  {
    let check_flag = loaded_flag.clone();
    let check_app = app.clone();
    let check_label = label.clone();
    tauri::async_runtime::spawn(async move {
      tokio::time::sleep(std::time::Duration::from_secs(3)).await;
      if !check_flag.load(Ordering::SeqCst) {
        diag_log(
          &check_app,
          &check_label,
          "窗口已创建但 3 秒内没有 page_load（WebView 未开始导航/白屏）",
        );
      }
    });
  }

  // 开发者模式已开启时，新窗口同步打开 DevTools（对此前已存在的窗口无效，
  // 一次性批量开关由 set_devtools_enabled 统一处理）
  if DEVTOOLS_ENABLED.load(Ordering::SeqCst) {
    win.open_devtools();
  }

  Ok(())
}

/// 抖音登录窗口 UA：桌面 Chrome，与 src/utils/douyinOAuth.ts 的 DOUYIN_UA 一致。
/// 移动 UA 打开 www.douyin.com 不一定有扫码入口，桌面版登录页才有二维码。
const DOUYIN_LOGIN_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 \
     (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

/// 打开内嵌抖音登录窗口，等 Cookie 里出现 sessionid 后返回。
///
/// 为什么不在前端直接发扫码请求：抖音 web 扫码接口会对「非浏览器发起」的请求做
/// 环境判定，代理转发时表现为 `2046 为保障你的账号安全，请前往抖音APP完成验证`。
/// 参数、签名、Cookie 对齐都没用，差异在 TLS 与运行时指纹上。所以扫码必须交给
/// 真实浏览器内核（WebView2）完成，这里只负责等登录态并取走 sessionid。
///
/// 返回 `"cancelled"` 表示用户关掉了窗口。
///
/// # 为什么要自己维护「窗口已关闭」标记
///
/// Tauri 的 `get_webview` 依赖 manager 的 `webviews` 表，而该表只在
/// `RunEvent::WindowEvent { Destroyed }` 时清理；一旦这条事件没到（窗口被
/// `close()` 收掉、WebView2 提前销毁等），`get_webview` 会一直返回 `Some`，
/// 而 runtime 侧的 `windows` 表里 `inner` 已是 `None` —— 此时任何
/// `cookies()/url()` 都会返回 `failed to receive message from webview`。
/// 旧实现因此在用户关窗后继续每秒读 5 分钟、并把日志刷到几 MB。
/// 这里改用 `on_window_event` 回调（事件由 runtime 直接派发，不经过消息往返）
/// 来判断关闭。
#[tauri::command]
async fn douyin_cookie_login(app: tauri::AppHandle) -> Result<String, String> {
  const LABEL: &str = "douyin-login";
  /// 抖音主站登录态。`sessionid_ss` 是 secure 版本，两者取到任意一个都能换 code
  const SESSION_COOKIES: [&str; 2] = ["sessionid", "sessionid_ss"];

  if let Some(existing) = app.get_webview_window(LABEL) {
    let _ = existing.close();
    // close() 只是投递关闭请求：同 label 立刻重建会撞「label 已存在」，
    // 这里等它从管理器里消失（最多 3 秒）
    for _ in 0..30u32 {
      if app.get_webview_window(LABEL).is_none() {
        break;
      }
      tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
  }

  let url: tauri::Url = "https://www.douyin.com"
    .parse()
    .map_err(|_| "抖音登录地址非法".to_string())?;

  let closed = std::sync::Arc::new(AtomicBool::new(false));
  let loaded = std::sync::Arc::new(AtomicBool::new(false));

  let load_cb = loaded.clone();
  let load_app = app.clone();

  let win = WebviewWindowBuilder::new(&app, LABEL, tauri::WebviewUrl::External(url))
    .title("抖音登录：点右上角「登录」后扫码")
    .inner_size(480.0, 760.0)
    .min_inner_size(360.0, 560.0)
    .center()
    .user_agent(DOUYIN_LOGIN_UA)
    // 页面是否真的开始/完成导航，只用于诊断落盘（getter 不可靠时靠它判断）
    .on_page_load(move |_wv, payload| {
      load_cb.store(true, Ordering::SeqCst);
      diag_log(
        &load_app,
        LABEL,
        &format!("page_load: {:?} {}", payload.event(), payload.url()),
      );
    })
    .build()
    .map_err(|e| {
      diag_log(&app, LABEL, &format!("创建抖音登录窗口失败: {}", e));
      format!("创建抖音登录窗口失败: {}", e)
    })?;

  // ★ 窗口关闭必须靠这里的事件回调判断：Tauri 的 get_webview 在窗口销毁后
  //   仍可能返回 Some，而那时 `cookies()/url()` 会持续返回
  //   `failed to receive message from webview`（旧实现因此空转到 5 分钟超时）。
  {
    let closed_cb = closed.clone();
    let event_app = app.clone();
    win.on_window_event(move |event| {
      if matches!(
        event,
        WindowEvent::CloseRequested { .. } | WindowEvent::Destroyed
      ) {
        closed_cb.store(true, Ordering::SeqCst);
        diag_log(&event_app, LABEL, "登录窗口收到关闭事件");
      }
    });
  }

  let started = std::time::Instant::now();
  let mut consecutive_failures = 0u32;
  let mut read_ok = false;
  // 宽限期后失败日志的节流（秒）：首次必记，之后每 15 秒一条
  let mut last_fail_log_at: Option<u64> = None;

  // 最多等 5 分钟；每秒读一次 CookieManager（不是 document.cookie，HttpOnly 也能读到）
  for _ in 0..300u32 {
    if closed.load(Ordering::SeqCst) {
      let _ = win.close();
      diag_log(&app, LABEL, "用户关闭了登录窗口");
      return Ok("cancelled".to_string());
    }

    // 本窗口的 Cookie 通道不可用时退回主窗口：Tauri 桌面端所有窗口共用同一个
    // WebView2 用户数据目录，Cookie 罐是同一份 —— 登录窗口写入的 sessionid
    // 对主窗口同样可见，所以 getter 只在登录窗口上失效时这里依然能拿到登录态。
    let cookies_result: Result<Vec<_>, String> = match win.cookies() {
      Ok(cookies) => Ok(cookies),
      Err(err) => {
        let primary = err.to_string();
        match app.get_webview_window("main") {
          Some(main) => match main.cookies() {
            Ok(cookies) => {
              if !read_ok {
                diag_log(
                  &app,
                  LABEL,
                  &format!(
                    "登录窗口 Cookie 通道不可用（{primary}），改从主窗口读取成功（{} 条）",
                    cookies.len()
                  ),
                );
              }
              Ok(cookies)
            }
            Err(main_err) => Err(format!("{primary}; 主窗口: {main_err}")),
          },
          None => Err(primary),
        }
      }
    };

    match cookies_result {
      Ok(cookies) => {
        consecutive_failures = 0;

        if !read_ok {
          read_ok = true;
          // 只记名字不记值：既能确认通道可用，又不会把凭据写进日志
          let names: Vec<&str> = cookies.iter().map(|c| c.name()).collect();
          diag_log(
            &app,
            LABEL,
            &format!("Cookie 读取正常（{} 条：{}）", names.len(), names.join(",")),
          );
        }

        if let Some(cookie) = cookies.iter().find(|cookie| {
          SESSION_COOKIES.contains(&cookie.name()) && !cookie.value().trim().is_empty()
        }) {
          let value = cookie.value().trim().to_string();
          let _ = win.close();
          diag_log(&app, LABEL, "已从 CookieManager 读到登录态");
          return Ok(value);
        }
      }
      Err(e) => {
        consecutive_failures += 1;
        let elapsed = started.elapsed().as_secs();

        // 页面刚打开时 CookieManager 偶尔还没就绪，前 12 秒只记首次失败
        let should_log = if elapsed < 12 {
          consecutive_failures == 1
        } else {
          last_fail_log_at
            .map(|last| elapsed.saturating_sub(last) >= 15)
            .unwrap_or(true)
        };
        if should_log {
          last_fail_log_at = Some(elapsed);
          // url() 同样是消息往返；它失败说明整条 webview 通道不可用，一并落盘
          let current_url = win
            .url()
            .map(|u| u.to_string())
            .unwrap_or_else(|err| format!("<url 读取失败: {err}>"));
          diag_log(
            &app,
            LABEL,
            &format!(
              "读取抖音 Cookie 失败（连续 {} 次，{}s）: {}; 当前地址={}; 已触发 page_load={}",
              consecutive_failures,
              elapsed,
              e,
              current_url,
              loaded.load(Ordering::SeqCst)
            ),
          );
        }

        // 45 秒（足够用户点登录 + 扫码确认）之后仍连续失败：这条通道确定坏了，
        // 与其让用户干等 5 分钟，不如立刻给出可读错误
        if elapsed >= 45 && consecutive_failures >= 6 {
          let _ = win.close();
          return Err(format!(
            "读取抖音 Cookie 失败（登录窗口已打开但 WebView2 无响应）：{}。请检查网络能否访问 douyin.com 后重试",
            e
          ));
        }
      }
    }

    tokio::time::sleep(std::time::Duration::from_millis(1000)).await;
  }

  let _ = win.close();
  Err("抖音登录超时（5 分钟），请重试".to_string())
}

/// 游戏 manifest 代理（EXE 专用）
///
/// 三端里已有两条通路：网页版由 Vite dev proxy / Cloudflare Worker 提供同源
/// `/api/manifest`，APK 由 NativeHttpBridge 在 WebViewClient 层拦截。
/// EXE 里两者都没有 —— Tauri 会把 `/api/manifest` 当静态资源（404 / 回退 index.html），
/// 直连 `https://xxz-xyzw.hortorgames.com/login/manifest` 又会被 CORS 拦下；
/// 而 public/game/main.2a00e.js 的 window.boot() 在 manifest 失败时会直接抛错中止启动，
/// 表现就是游戏窗口卡在 0% 的 splash（白屏）。
/// 这里改由 Rust 侧发请求（服务端到服务端，无 CORS），前端 shim 见 public/game.html。
#[tauri::command]
async fn fetch_game_manifest(query: String) -> Result<String, String> {
  let url = format!(
    "https://xxz-xyzw.hortorgames.com/login/manifest?{}",
    query
  );

  let client = tauri_plugin_http::reqwest::Client::builder()
    .timeout(std::time::Duration::from_secs(10))
    .build()
    .map_err(|e| format!("创建 HTTP 客户端失败: {}", e))?;

  // 服务器只认「空 JSON 对象 body + 可识别的客户端版本号」，body 为空会返回
  // code:-1「指令解析错误」
  let res = client
    .post(&url)
    .header("Accept", "application/json,text/plain,*/*")
    .header("Content-Type", "application/json;charset=UTF-8")
    .body("{}")
    .send()
    .await
    .map_err(|e| format!("manifest 请求失败: {}", e))?;

  let status = res.status();
  let text = res
    .text()
    .await
    .map_err(|e| format!("manifest 响应读取失败: {}", e))?;

  if !status.is_success() {
    return Err(format!("manifest HTTP {}", status));
  }

  Ok(text)
}

/// 阻止系统休眠
#[tauri::command]
fn prevent_sleep() -> Result<(), String> {
  #[cfg(windows)]
  {
    use winapi::um::winbase::SetThreadExecutionState;
    
    // ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED
    const ES_CONTINUOUS: u32 = 0x80000000;
    const ES_SYSTEM_REQUIRED: u32 = 0x00000001;
    const ES_DISPLAY_REQUIRED: u32 = 0x00000002;
    
    let result = unsafe {
      SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED)
    };
    
    if result == 0 {
      return Err("Failed to prevent sleep".to_string());
    }
    
    PREVENTING_SLEEP.store(true, Ordering::SeqCst);
    log::info!("Windows: 防休眠已启用");
    Ok(())
  }
  
  #[cfg(not(windows))]
  {
    PREVENTING_SLEEP.store(true, Ordering::SeqCst);
    log::info!("非Windows平台: 防休眠标记已设置");
    Ok(())
  }
}

/// 允许系统休眠
#[tauri::command]
fn allow_sleep() -> Result<(), String> {
  #[cfg(windows)]
  {
    use winapi::um::winbase::SetThreadExecutionState;
    
    // ES_CONTINUOUS
    const ES_CONTINUOUS: u32 = 0x80000000;
    
    let result = unsafe {
      SetThreadExecutionState(ES_CONTINUOUS)
    };
    
    if result == 0 {
      return Err("Failed to allow sleep".to_string());
    }
    
    PREVENTING_SLEEP.store(false, Ordering::SeqCst);
    log::info!("Windows: 防休眠已关闭");
    Ok(())
  }
  
  #[cfg(not(windows))]
  {
    PREVENTING_SLEEP.store(false, Ordering::SeqCst);
    log::info!("非Windows平台: 防休眠标记已清除");
    Ok(())
  }
}

/// 检测应用宝服务端口是否已被占用（服务已运行）
fn yyb_port_in_use() -> bool {
  use std::net::TcpStream;
  use std::time::Duration;
  "127.0.0.1:8000"
    .parse()
    .ok()
    .map(|addr| TcpStream::connect_timeout(&addr, Duration::from_millis(500)).is_ok())
    .unwrap_or(false)
}

/// 自启动标记文件路径（%APPDATA%/<identifier>/yyb-autostart）：内容 "1" 自启动 / "0" 不自启动，缺失默认自启动
fn yyb_autostart_path<M: tauri::Manager<tauri::Wry>>(mgr: &M) -> Option<std::path::PathBuf> {
  mgr
    .path()
    .app_data_dir()
    .ok()
    .map(|d| d.join("yyb-autostart"))
}

fn yyb_autostart_enabled<M: tauri::Manager<tauri::Wry>>(mgr: &M) -> bool {
  yyb_autostart_path(mgr)
    .and_then(|p| std::fs::read_to_string(p).ok())
    .map(|s| s.trim() != "0")
    .unwrap_or(true) // 首次运行无标记文件，保持原有默认自启动行为
}

/// 应用宝服务子进程是否存活（仅本程序拉起的服务）
fn yyb_child_alive() -> bool {
  if let Ok(mut guard) = YYB_CHILD.lock() {
    if let Some(child) = guard.as_mut() {
      return matches!(child.try_wait(), Ok(None));
    }
  }
  false
}

/// 启动应用宝协议服务（yyb-go）：
/// 优先使用主程序同目录的 yyb-go.exe（安装包分发），数据目录放在 app_data 下保证可写。
/// 返回 "started" / "already-running" / "not-found" / "error"
fn do_start_yyb_service<M: tauri::Manager<tauri::Wry>>(mgr: &M) -> &'static str {
  if yyb_port_in_use() {
    log::info!("应用宝服务已在运行 (127.0.0.1:8000)，跳过启动");
    return "already-running";
  }

  let exe_dir = match std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.to_path_buf())) {
    Some(d) => d,
    None => {
      log::warn!("无法获取主程序目录，无法启动应用宝服务");
      return "error";
    }
  };

  let mut exe_path = exe_dir.join("yyb-go.exe");
  if !exe_path.exists() {
    // 兼容不同打包布局：安装目录平铺/子目录、Tauri resource_dir 平铺/子目录
    let mut candidates: Vec<std::path::PathBuf> = vec![exe_dir.join("yyb_go.rar").join("yyb-go.exe")];
    if let Ok(rd) = mgr.path().resource_dir() {
      candidates.push(rd.join("yyb-go.exe"));
      candidates.push(rd.join("yyb_go.rar").join("yyb-go.exe"));
    }
    for c in candidates {
      if c.exists() {
        exe_path = c;
        break;
      }
    }
  }
  if !exe_path.exists() {
    // 开发调试可用环境变量指定路径
    if let Ok(custom) = std::env::var("YYB_GO_EXE") {
      let p = std::path::PathBuf::from(custom);
      if p.exists() {
        exe_path = p;
      }
    }
  }
  if !exe_path.exists() {
    log::info!("未找到 yyb-go.exe，应用宝服务未随包分发，无法启动");
    return "not-found";
  }

  // 数据目录必须可写（安装目录通常只读）：%APPDATA%/com.xyzw.tokenmanager/yyb-resource
  let res_dir = mgr
    .path()
    .app_data_dir()
    .map(|d| d.join("yyb-resource"))
    .unwrap_or_else(|_| exe_dir.join("yyb-resource"));
  if let Err(e) = std::fs::create_dir_all(&res_dir) {
    log::warn!("创建应用宝服务数据目录失败: {}", e);
    return "error";
  }

  let mut cmd = std::process::Command::new(&exe_path);
  cmd
    .arg("-host").arg("127.0.0.1")
    .arg("-port").arg("8000")
    .arg("-resource-root").arg(&res_dir)
    .current_dir(&res_dir)
    .stdin(std::process::Stdio::null())
    .stdout(std::process::Stdio::null())
    .stderr(std::process::Stdio::null());
  #[cfg(windows)]
  {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW);
  }

  match cmd.spawn() {
    Ok(child) => {
      log::info!("应用宝服务已启动 (pid {}): {}", child.id(), exe_path.display());
      if let Ok(mut guard) = YYB_CHILD.lock() {
        *guard = Some(child);
      }
      "started"
    }
    Err(e) => {
      log::warn!("应用宝服务启动失败: {}", e);
      "error"
    }
  }
}

/// 停止应用宝服务（仅能停止本程序拉起的子进程；退出时也会调用）
fn stop_yyb_service() {
  if let Ok(mut guard) = YYB_CHILD.lock() {
    if let Some(mut child) = guard.take() {
      let _ = child.kill();
      let _ = child.wait();
      log::info!("应用宝服务已停止");
    }
  }
}

// ────────────────────────── 代理隧道服务 (xyzw-proxy-tunnel) ──────────────────────────
// 与 yyb-go 完全同构：EXE 随包分发 xyzw-proxy-tunnel.exe，由本侧拉起并管理生命周期。
// 服务监听 127.0.0.1:1810，前端 proxyPool.js 的代理验证 / 订阅抓取 / WS 隧道透传都依赖它。
// 网页版需要用户另跑一个进程；EXE 内置后用户无需任何额外操作。

/// 检测代理隧道服务端口（1810）是否已被占用（服务已运行）
fn proxy_tunnel_port_in_use() -> bool {
  use std::net::TcpStream;
  use std::time::Duration;
  "127.0.0.1:1810"
    .parse()
    .ok()
    .map(|addr| TcpStream::connect_timeout(&addr, Duration::from_millis(500)).is_ok())
    .unwrap_or(false)
}

/// 代理隧道服务子进程是否存活（仅本程序拉起的服务）
fn proxy_tunnel_child_alive() -> bool {
  if let Ok(mut guard) = PROXY_TUNNEL_CHILD.lock() {
    if let Some(child) = guard.as_mut() {
      return matches!(child.try_wait(), Ok(None));
    }
  }
  false
}

/// 启动代理隧道服务：
/// 优先使用主程序同目录的 xyzw-proxy-tunnel.exe（安装包分发）。
/// 返回 "started" / "already-running" / "not-found" / "error"
fn do_start_proxy_tunnel<M: tauri::Manager<tauri::Wry>>(mgr: &M) -> &'static str {
  if proxy_tunnel_port_in_use() {
    log::info!("代理隧道服务已在运行 (127.0.0.1:1810)，跳过启动");
    return "already-running";
  }

  let exe_dir = match std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.to_path_buf())) {
    Some(d) => d,
    None => {
      log::warn!("无法获取主程序目录，无法启动代理隧道服务");
      return "error";
    }
  };

  let mut exe_path = exe_dir.join("xyzw-proxy-tunnel.exe");
  if !exe_path.exists() {
    // 兼容不同打包布局：安装目录平铺/子目录、Tauri resource_dir 平铺/子目录
    let mut candidates: Vec<std::path::PathBuf> = vec![exe_dir.join("proxy-tunnel-go").join("xyzw-proxy-tunnel.exe")];
    if let Ok(rd) = mgr.path().resource_dir() {
      candidates.push(rd.join("xyzw-proxy-tunnel.exe"));
      candidates.push(rd.join("proxy-tunnel-go").join("xyzw-proxy-tunnel.exe"));
    }
    for c in candidates {
      if c.exists() {
        exe_path = c;
        break;
      }
    }
  }
  if !exe_path.exists() {
    // 开发调试可用环境变量指定路径
    if let Ok(custom) = std::env::var("PROXY_TUNNEL_EXE") {
      let p = std::path::PathBuf::from(custom);
      if p.exists() {
        exe_path = p;
      }
    }
  }
  if !exe_path.exists() {
    log::info!("未找到 xyzw-proxy-tunnel.exe，代理隧道服务未随包分发，无法启动");
    return "not-found";
  }

  let mut cmd = std::process::Command::new(&exe_path);
  cmd
    .arg("-host").arg("127.0.0.1")
    .arg("-port").arg("1810")
    .current_dir(&exe_dir)
    .stdin(std::process::Stdio::null())
    .stdout(std::process::Stdio::null())
    .stderr(std::process::Stdio::null());
  #[cfg(windows)]
  {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW);
  }

  match cmd.spawn() {
    Ok(child) => {
      log::info!("代理隧道服务已启动 (pid {}): {}", child.id(), exe_path.display());
      if let Ok(mut guard) = PROXY_TUNNEL_CHILD.lock() {
        *guard = Some(child);
      }
      "started"
    }
    Err(e) => {
      log::warn!("代理隧道服务启动失败: {}", e);
      "error"
    }
  }
}

/// 停止代理隧道服务（仅能停止本程序拉起的子进程；退出时也会调用）
fn stop_proxy_tunnel_service() {
  if let Ok(mut guard) = PROXY_TUNNEL_CHILD.lock() {
    if let Some(mut child) = guard.take() {
      let _ = child.kill();
      let _ = child.wait();
      log::info!("代理隧道服务已停止");
    }
  }
}

/// 手动启动代理隧道服务（前端开关控制）
#[tauri::command]
fn start_proxy_tunnel_cmd(app: tauri::AppHandle) -> Result<String, String> {
  let r = do_start_proxy_tunnel(&app);
  if r == "error" {
    Err("代理隧道服务启动失败".to_string())
  } else {
    Ok(r.to_string())
  }
}

/// 停止代理隧道服务（仅本程序拉起的实例）
#[tauri::command]
fn stop_proxy_tunnel_cmd() -> Result<String, String> {
  let managed = proxy_tunnel_child_alive();
  stop_proxy_tunnel_service();
  Ok(if managed { "stopped".to_string() } else { "not-managed".to_string() })
}

/// 代理隧道服务状态：running=端口可达；managed=本程序拉起的子进程存活
#[tauri::command]
fn proxy_tunnel_status() -> std::collections::HashMap<String, bool> {
  let mut m = std::collections::HashMap::new();
  m.insert("running".to_string(), proxy_tunnel_port_in_use());
  m.insert("managed".to_string(), proxy_tunnel_child_alive());
  m
}

/// 手动启动应用宝协议服务（前端开关控制）
#[tauri::command]
fn start_yyb_service_cmd(app: tauri::AppHandle) -> Result<String, String> {
  let r = do_start_yyb_service(&app);
  if r == "error" {
    Err("应用宝服务启动失败".to_string())
  } else {
    Ok(r.to_string())
  }
}

/// 停止应用宝协议服务（仅本程序拉起的实例）
#[tauri::command]
fn stop_yyb_service_cmd() -> Result<String, String> {
  let managed = yyb_child_alive();
  stop_yyb_service();
  Ok(if managed { "stopped".to_string() } else { "not-managed".to_string() })
}

/// 应用宝服务状态：running=端口可达；managed=本程序拉起的子进程存活
#[tauri::command]
fn yyb_service_status() -> std::collections::HashMap<String, bool> {
  let mut m = std::collections::HashMap::new();
  m.insert("running".to_string(), yyb_port_in_use());
  m.insert("managed".to_string(), yyb_child_alive());
  m
}

/// 设置应用宝服务随主程序自启动（开关持久化到 app_data 标记文件）
#[tauri::command]
fn set_yyb_autostart(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
  let path = yyb_autostart_path(&app).ok_or("无法获取应用数据目录")?;
  if let Some(parent) = path.parent() {
    let _ = std::fs::create_dir_all(parent);
  }
  std::fs::write(&path, if enabled { "1" } else { "0" })
    .map_err(|e| format!("写入自启动标记失败: {}", e))
}

/// 读取应用宝服务自启动开关（缺失默认 true）
#[tauri::command]
fn get_yyb_autostart(app: tauri::AppHandle) -> bool {
  yyb_autostart_enabled(&app)
}

/// DevTools 开关标记文件路径（%APPDATA%/<identifier>/devtools-enabled）：内容 "1" 开启 / 其余关闭，缺失默认关闭
fn devtools_flag_path<M: tauri::Manager<tauri::Wry>>(mgr: &M) -> Option<std::path::PathBuf> {
  mgr
    .path()
    .app_data_dir()
    .ok()
    .map(|d| d.join("devtools-enabled"))
}

fn devtools_enabled_persisted<M: tauri::Manager<tauri::Wry>>(mgr: &M) -> bool {
  devtools_flag_path(mgr)
    .and_then(|p| std::fs::read_to_string(p).ok())
    .map(|s| s.trim() == "1")
    .unwrap_or(false) // 首次运行无标记文件 → 默认关闭
}

/// 对所有已存在的窗口统一应用 DevTools 开/关状态
fn apply_devtools_to_all_windows<R: tauri::Runtime, M: tauri::Manager<R>>(mgr: &M, enabled: bool) {
  for (_, win) in mgr.webview_windows() {
    if enabled {
      win.open_devtools();
    } else {
      win.close_devtools();
    }
  }
}

/// 设置开发者模式（DevTools）开关：持久化 + 对所有窗口立即生效，默认关闭
#[tauri::command]
fn set_devtools_enabled(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
  let path = devtools_flag_path(&app).ok_or("无法获取应用数据目录")?;
  if let Some(parent) = path.parent() {
    let _ = std::fs::create_dir_all(parent);
  }
  std::fs::write(&path, if enabled { "1" } else { "0" })
    .map_err(|e| format!("写入开发者模式开关标记失败: {}", e))?;

  DEVTOOLS_ENABLED.store(enabled, Ordering::SeqCst);
  apply_devtools_to_all_windows(&app, enabled);
  log::info!("[devtools] 开发者工具已{}", if enabled { "开启" } else { "关闭" });
  Ok(())
}

/// 读取开发者模式（DevTools）开关（缺失默认关闭）
#[tauri::command]
fn get_devtools_enabled(app: tauri::AppHandle) -> bool {
  devtools_enabled_persisted(&app)
}

// ────────────────────────── CDN 贴图磁盘缓存 ──────────────────────────
// 把 CDN 贴图缓存从 IndexedDB 迁到真实磁盘（app_data/cdn-img-cache/*.bin），
// 解决浏览器 IDB 配额/事务导致的「下载成功但写入失败」。
// 文件名用 key 的 FNV-1a 64 位哈希，避免 URL 含非法字符/超长；碰撞概率可忽略。
fn cdn_img_dir(app: &tauri::AppHandle) -> std::path::PathBuf {
  let base = app
    .path()
    .app_data_dir()
    .unwrap_or_else(|_| std::path::PathBuf::from("."));
  base.join("cdn-img-cache")
}

fn fnv1a64(s: &str) -> u64 {
  let mut h: u64 = 0xcbf2_9ce4_8422_2325;
  for b in s.as_bytes() {
    h ^= *b as u64;
    h = h.wrapping_mul(0x0000_0100_0000_01b3);
  }
  h
}

fn cdn_img_path(app: &tauri::AppHandle, key: &str) -> std::path::PathBuf {
  cdn_img_dir(app).join(format!("{:016x}.bin", fnv1a64(key)))
}

#[tauri::command]
fn cdn_img_put(app: tauri::AppHandle, key: String, data: Vec<u8>) -> Result<(), String> {
  let dir = cdn_img_dir(&app);
  std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
  std::fs::write(cdn_img_path(&app, &key), &data).map_err(|e| e.to_string())
}

#[tauri::command]
fn cdn_img_get(app: tauri::AppHandle, key: String) -> Result<Option<Vec<u8>>, String> {
  match std::fs::read(cdn_img_path(&app, &key)) {
    Ok(d) => Ok(Some(d)),
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
    Err(e) => Err(e.to_string()),
  }
}

#[tauri::command]
fn cdn_img_del(app: tauri::AppHandle, key: String) -> Result<(), String> {
  let _ = std::fs::remove_file(cdn_img_path(&app, &key));
  Ok(())
}

/// 返回 (条目数, 总字节数)
#[tauri::command]
fn cdn_img_stats(app: tauri::AppHandle) -> Result<(u64, u64), String> {
  let dir = cdn_img_dir(&app);
  let mut count = 0u64;
  let mut bytes = 0u64;
  if let Ok(rd) = std::fs::read_dir(&dir) {
    for e in rd.flatten() {
      if let Ok(m) = e.metadata() {
        if m.is_file() {
          count += 1;
          bytes += m.len();
        }
      }
    }
  }
  Ok((count, bytes))
}

#[tauri::command]
fn cdn_img_clear(app: tauri::AppHandle) -> Result<(), String> {
  let dir = cdn_img_dir(&app);
  if dir.exists() {
    std::fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
  }
  Ok(())
}

#[tauri::command]
fn cdn_img_dir_path(app: tauri::AppHandle) -> Result<String, String> {
  Ok(cdn_img_dir(&app).to_string_lossy().to_string())
}

// ────────────────────────── 主窗口几何记忆（EXE：恢复上次位置/大小/最大化） ──────────────────────────
// 用户关闭窗口后，下次启动恢复上次的位置/大小/最大化状态，避免每次都回到默认居中 800x600。
// 持久化到 app_data/main-window-state.json，不引入额外 crate（直接用已有的 serde_json）。
const MAIN_WINDOW_STATE_FILE: &str = "main-window-state.json";

fn main_window_state_path(app: &tauri::AppHandle) -> Option<std::path::PathBuf> {
  app
    .path()
    .app_data_dir()
    .ok()
    .map(|d| d.join(MAIN_WINDOW_STATE_FILE))
}

/// 保存主窗口当前几何到 app_data/main-window-state.json
fn save_main_window_state(win: &tauri::WebviewWindow) {
  let app = win.app_handle();
  let maximized = win.is_maximized().unwrap_or(false);
  let (x, y, width, height) = if maximized {
    (0i32, 0i32, 0u32, 0u32)
  } else {
    let scale = win.scale_factor().unwrap_or(1.0);
    let (px, py) = win
      .outer_position()
      .map(|p| {
        let lp = p.to_logical::<i32>(scale);
        (lp.x, lp.y)
      })
      .unwrap_or((0, 0));
    let (w, h) = win
      .outer_size()
      .map(|s| {
        let ls = s.to_logical::<i32>(scale);
        (ls.width.max(0) as u32, ls.height.max(0) as u32)
      })
      .unwrap_or((0, 0));
    (px, py, w, h)
  };
  let json = serde_json::json!({
    "x": x, "y": y, "width": width, "height": height, "maximized": maximized
  });
  if let Some(path) = main_window_state_path(&app) {
    if let Some(parent) = path.parent() {
      let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(s) = serde_json::to_string(&json) {
      let _ = std::fs::write(&path, s);
    }
  }
}

/// 启动时为已创建好的主窗口恢复上次几何
fn restore_main_window_state(app: &tauri::AppHandle) {
  let win = match app.get_webview_window("main") {
    Some(w) => w,
    None => return,
  };
  let path = match main_window_state_path(app) {
    Some(p) => p,
    None => return,
  };
  let data = match std::fs::read_to_string(&path) {
    Ok(d) => d,
    Err(_) => return,
  };
  let v: serde_json::Value = match serde_json::from_str(&data) {
    Ok(v) => v,
    Err(_) => return,
  };
  let maximized = v.get("maximized").and_then(|b| b.as_bool()).unwrap_or(false);
  if maximized {
    let _ = win.maximize();
    return;
  }
  let x = v.get("x").and_then(|n| n.as_i64()).unwrap_or(0) as i32;
  let y = v.get("y").and_then(|n| n.as_i64()).unwrap_or(0) as i32;
  let width = v.get("width").and_then(|n| n.as_u64()).unwrap_or(0) as u32;
  let height = v.get("height").and_then(|n| n.as_u64()).unwrap_or(0) as u32;
  // 简易合法性校验，防止越界坐标导致窗口不可见
  if width >= 320 && height >= 240 && x > -32768 && y > -32768 {
    let _ = win.set_position(tauri::LogicalPosition::new(x, y));
    let _ = win.set_size(tauri::LogicalSize::new(width, height));
  }
}

/// 显示并聚焦主窗口（从托盘恢复）
fn show_main(app: &tauri::AppHandle) {
  if let Some(win) = app.get_webview_window("main") {
    let _ = win.unminimize();
    let _ = win.show();
    let _ = win.set_focus();
  }
}

/// 左键点击托盘图标：窗口可见且未最小化则隐藏到托盘；否则（已隐藏 / 已最小化到任务栏）恢复并聚焦
fn toggle_main(app: &tauri::AppHandle) {
  if let Some(win) = app.get_webview_window("main") {
    let visible = win.is_visible().unwrap_or(false);
    let minimized = win.is_minimized().unwrap_or(false);
    if visible && !minimized {
      let _ = win.hide();
    } else {
      let _ = win.unminimize();
      let _ = win.show();
      let _ = win.set_focus();
    }
  }
}

// ── 本机稳定设备码（激活绑定用）──
// 存在 app_data/machine-id，与 WebView2 的 localStorage / Cookie 完全分离：
// 清浏览器数据、WebView2 profile 重建、前端重装都不会换码，避免「每次打开都要重新激活」。
// 首次调用优先沿用前端已有的设备码，保证老用户服务端绑定关系不变、无需重置卡密。

const MACHINE_ID_FILE: &str = "machine-id";

fn machine_id_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
  let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
  std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
  Ok(dir.join(MACHINE_ID_FILE))
}

fn generate_machine_id() -> String {
  let seed = format!(
    "{}|{}|{}|{}",
    std::time::SystemTime::now()
      .duration_since(std::time::UNIX_EPOCH)
      .map(|d| d.as_nanos())
      .unwrap_or(0),
    std::process::id(),
    std::env::var("COMPUTERNAME").unwrap_or_default(),
    std::env::var("USERNAME").unwrap_or_default(),
  );
  // FNV-1a，纯标准库，无需额外依赖
  let mut h: u64 = 0xcbf29ce484222325;
  for b in seed.as_bytes() {
    h ^= *b as u64;
    h = h.wrapping_mul(0x100000001b3);
  }
  format!("XYZW-{:016X}", h)
}

/// 取本机稳定设备码；existing 为前端 localStorage 里已有的设备码（首次迁移用）
#[tauri::command]
fn get_machine_id(app: tauri::AppHandle, existing: Option<String>) -> Result<String, String> {
  use std::io::{Read, Write};
  let path = machine_id_path(&app)?;

  if let Ok(mut f) = std::fs::File::open(&path) {
    let mut saved = String::new();
    if f.read_to_string(&mut saved).is_ok() {
      let id = saved.trim().to_string();
      if !id.is_empty() {
        return Ok(id);
      }
    }
  }

  let inherited = existing
    .map(|s| s.trim().to_string())
    .filter(|s| !s.is_empty());
  let id = inherited.unwrap_or_else(generate_machine_id);

  let mut f = std::fs::File::create(&path).map_err(|e| e.to_string())?;
  f.write_all(id.as_bytes()).map_err(|e| e.to_string())?;
  Ok(id)
}

/// 用户主动「重新生成本机设备码」时调用：连 app_data 里的持久值一起换，
/// 否则下次 getDeviceId() 会把同一个码读回来，重新生成形同无效。
#[tauri::command]
fn reset_machine_id(app: tauri::AppHandle) -> Result<String, String> {
  let path = machine_id_path(&app)?;
  let id = generate_machine_id();
  std::fs::write(&path, id.as_bytes()).map_err(|e| e.to_string())?;
  Ok(id)
}

// 前端选择「退出程序」时调用：置位 force_exit，使下一次 CloseRequested 放行真正的退出
#[tauri::command]
fn request_exit(state: tauri::State<CloseConfig>) {
  *state.force_exit.lock().unwrap() = true;
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let app = tauri::Builder::default()
    .plugin(tauri_plugin_http::init())
    .setup(|app| {
      app.handle().plugin(
        tauri_plugin_log::Builder::default()
          .level(log::LevelFilter::Info)
          .build(),
      )?;

      // 开发者模式（DevTools）：默认关闭，仅在标记文件为 "1"（或调试构建）时打开所有窗口的 DevTools
      let devtools_on = devtools_enabled_persisted(app.handle()) || cfg!(debug_assertions);
      DEVTOOLS_ENABLED.store(devtools_on, Ordering::SeqCst);
      if devtools_on {
        apply_devtools_to_all_windows(app.handle(), true);
      }

      // 应用宝协议服务：按自启动开关决定是否随主程序拉起（开关由前端 set_yyb_autostart 持久化）
      if yyb_autostart_enabled(app.handle()) {
        do_start_yyb_service(app.handle());
      } else {
        log::info!("应用宝服务自启动已关闭，跳过自动启动");
      }

      // 代理隧道服务：✅ 已停用随主程序自动拉起（按需求仅使用用户手动运行的 xyzw-proxy-tunnel.exe）。
      // start_proxy_tunnel_cmd 手动命令仍保留，但启动流程不再自动执行。
      log::info!("代理隧道服务自动启动已停用，请用户手动运行 xyzw-proxy-tunnel.exe (127.0.0.1:1810)");

      // 关闭控制状态：默认 force_exit=false（Rust 拦截关闭、收进托盘）
      app.manage(CloseConfig { force_exit: Mutex::new(false) });

      // ── 主窗口几何记忆：恢复上次关闭时的位置/大小/最大化 ──
      restore_main_window_state(app.handle());
      if let Some(main_win) = app.get_webview_window("main") {
        let main_win_clone = main_win.clone();
        let main_app_handle = app.handle().clone();
        main_win.on_window_event(move |event| {
          match event {
            tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_) => {
              save_main_window_state(&main_win_clone);
            }
            // 关闭由 Rust 原生拦截（可靠）：默认阻止关闭、窗口收进托盘；仅当 force_exit 被 request_exit 置位时放行退出
            tauri::WindowEvent::CloseRequested { api, .. } => {
              save_main_window_state(&main_win_clone);
              let cfg = main_app_handle.state::<CloseConfig>();
              if *cfg.force_exit.lock().unwrap() {
                *cfg.force_exit.lock().unwrap() = false; // 一次性放行，复位
              } else {
                api.prevent_close(); // 默认阻止关闭，留在托盘
              }
            }
            _ => {}
          }
        });
      }

      // ── 系统托盘：始终显示托盘小图标；右键菜单含「显示窗口 / 最小化到托盘 / 退出」 ──
      if let Some(tray_icon) = app.default_window_icon().cloned() {
        let tray_menu = Menu::with_items(app, &[
          &MenuItem::with_id(app, "show", "显示窗口", true, None::<&str>).unwrap(),
          &MenuItem::with_id(app, "minimize", "最小化到托盘", true, None::<&str>).unwrap(),
          &MenuItem::with_id(app, "quit", "退出", true, None::<&str>).unwrap(),
        ])
        .unwrap();

        let _ = TrayIconBuilder::new()
          .icon(tray_icon)
          .tooltip("肝王之王")
          .menu(&tray_menu)
          .show_menu_on_left_click(false)
          .on_menu_event(|app, event| match event.id.as_ref() {
            "quit" => {
              app.exit(0);
            }
            "show" => {
              show_main(app);
            }
            "minimize" => {
              if let Some(w) = app.get_webview_window("main") {
                let _ = w.hide();
              }
            }
            _ => {}
          })
          .on_tray_icon_event(|tray, event| {
            // 仅左键「抬起」时切换窗口；右键由系统在 on_menu_event 弹出菜单，避免两者互相打架导致菜单打不开 / 窗口闪烁
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
              toggle_main(tray.app_handle());
            }
          })
          .build(app);
      }

      Ok(())
    })
    .invoke_handler(tauri::generate_handler![
      get_machine_id,
      reset_machine_id,
      request_exit,
      prevent_sleep,
      allow_sleep,
      start_yyb_service_cmd,
      stop_yyb_service_cmd,
      yyb_service_status,
      set_yyb_autostart,
      get_yyb_autostart,
      start_proxy_tunnel_cmd,
      stop_proxy_tunnel_cmd,
      proxy_tunnel_status,
      set_devtools_enabled,
      get_devtools_enabled,
      open_game_window,
      douyin_cookie_login,
      douyin_net::douyin_net_start,
      douyin_net::douyin_net_ready,
      douyin_net::douyin_net_url,
      douyin_net::douyin_net_ua,
      douyin_net::douyin_net_eval,
      douyin_net::douyin_net_cookies,
      douyin_net::douyin_net_stop,
      douyin_edge::douyin_edge_fetch,
      douyin_edge::douyin_edge_ua,
      douyin_edge::douyin_edge_cookies,
      douyin_edge::douyin_edge_login,
      douyin_edge::douyin_edge_stop,
      fetch_game_manifest,
      game_window_diag,
      ws_connect,
      ws_send,
      ws_close,
      cdn_img_put,
      cdn_img_get,
      cdn_img_del,
      cdn_img_stats,
      cdn_img_clear,
      cdn_img_dir_path
    ])
    .build(tauri::generate_context!())
    .expect("error while building tauri application");

  app.run(|_app_handle, event| {
    if let tauri::RunEvent::Exit = event {
      stop_yyb_service();
      stop_proxy_tunnel_service();
      // 抖音 Edge 通道是独立进程，退出时必须显式关掉，否则会留下孤儿 msedge
      tauri::async_runtime::block_on(douyin_edge::shutdown_all());
    }
  });
}