use tauri::{Manager, WebviewWindowBuilder};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::process::Child;

mod proxy;

// 应用宝协议服务子进程（随主程序生命周期管理）
static YYB_CHILD: Mutex<Option<Child>> = Mutex::new(None);

// 全局状态: 是否正在阻止休眠
static PREVENTING_SLEEP: AtomicBool = AtomicBool::new(false);

// 本地代理是否就绪（端口绑定成功）。未就绪时不注入 XHR/fetch/WS Hook，
// 否则请求会被改写到一个未知进程，游戏将完全连不上。
static PROXY_READY: AtomicBool = AtomicBool::new(false);

// 游戏窗口 UA：必须与 tauri.conf.json → app.windows[0].userAgent 同值，
// 且与 proxy.rs 的 WX_UA 同值（同一台"设备"身份）。
const GAME_WINDOW_UA: &str = proxy::WX_UA;

/// XHR / fetch / WebSocket → 本地代理 的注入脚本模板（`{port}` 在运行时替换）
///
/// 为什么必须走代理：User-Agent / Origin / Referer 属于浏览器 forbidden header，
/// JS 侧 setRequestHeader 会被静默忽略，只能在本地代理侧补齐后转发。
const WX_PROXY_SCRIPT_TEMPLATE: &str = r#"(function () {
  'use strict';
  if (window.__WX_PROXY_INJECTED__) return;
  window.__WX_PROXY_INJECTED__ = true;

  var PROXY_HTTP = 'http://127.0.0.1:{port}/proxy';
  var PROXY_WS = 'ws://127.0.0.1:{port}/ws';

  // 静态资源不代理：
  // 1) CDN 贴图由游戏侧自己缓存（main.2a00e.js 的 cdnImgCache，存 IndexedDB），
  //    走代理会绕过浏览器 HTTP 缓存，且大流量挤占单条 ureq 连接；
  // 2) 代理统一带上的伪造 Referer 可能触发 CDN 防盗链；
  // 3) 贴图是二进制，代理转发若不做二进制安全处理会直接损坏贴图。
  // 资源请求不需要 Origin/Referer —— UA 已由窗口全局设置覆盖。
  var STATIC_RE = /\.(?:png|jpe?g|webp|gif|bmp|ico|svg|mp3|ogg|wav|mp4|woff2?|ttf|otf|atlas|plist|jsc|pvr|pkm|zip|bin)(?:[?#]|$)/i;

  function isGameDomain(url) {
    if (!url) return false;
    var s = String(url);
    if (s.indexOf('hortorgames.com') === -1 && s.indexOf('servicewechat.com') === -1) return false;
    if (STATIC_RE.test(s)) return false;
    return true;
  }

  // ── Hook XMLHttpRequest ──
  var OrigXHR = window.XMLHttpRequest;
  function PatchedXHR() {
    var xhr = new OrigXHR();
    var origOpen = xhr.open;
    xhr.open = function (method, url, async, user, password) {
      this.__wx_url = url;
      this.__wx_method = method;
      this.__wx_is_game = isGameDomain(url);
      return origOpen.call(this, method, this.__wx_is_game ? PROXY_HTTP : url, async, user, password);
    };
    var origSetHeader = xhr.setRequestHeader;
    xhr.setRequestHeader = function (name, value) {
      var lower = String(name).toLowerCase();
      // 这些头交给 Rust 代理补齐，浏览器侧一律不设
      if (lower === 'origin' || lower === 'referer' || lower === 'user-agent' ||
          lower === 'xweb_xhr' || lower === 'x-requested-with') return;
      return origSetHeader.apply(this, arguments);
    };
    var origSend = xhr.send;
    xhr.send = function (body) {
      if (this.__wx_is_game) {
        try {
          origSetHeader.call(this, 'X-Target-Url', this.__wx_url);
          origSetHeader.call(this, 'X-Target-Method', String(this.__wx_method || 'GET').toUpperCase());
        } catch (e) {}
      }
      return origSend.apply(this, arguments);
    };
    return xhr;
  }
  PatchedXHR.prototype = OrigXHR.prototype;
  ['UNSENT','OPENED','HEADERS_RECEIVED','LOADING','DONE'].forEach(function (k) {
    try { PatchedXHR[k] = OrigXHR[k]; } catch (e) {}
  });
  window.XMLHttpRequest = PatchedXHR;

  // ── Hook fetch ──
  var origFetch = window.fetch;
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url);
    if (isGameDomain(url)) {
      init = init || {};
      var method = init.method || (input && input.method) || 'GET';
      var h;
      try {
        h = new Headers(init.headers || (input && input.headers) || undefined);
      } catch (e) {
        h = new Headers();
      }
      h.set('X-Target-Url', String(url));
      h.set('X-Target-Method', String(method).toUpperCase());
      h.delete('Origin');
      h.delete('Referer');
      h.delete('User-Agent');
      init.headers = h;
      init.method = method;
      input = PROXY_HTTP;
    }
    return origFetch.call(window, input, init);
  };

  // ── Hook WebSocket（握手 Origin/UA 由 Rust 代理补齐）──
  var OrigWS = window.WebSocket;
  function PatchedWS(url, protocols) {
    if (isGameDomain(url)) {
      var target = PROXY_WS + '?target=' + encodeURIComponent(String(url));
      return protocols === undefined ? new OrigWS(target) : new OrigWS(target, protocols);
    }
    return protocols === undefined ? new OrigWS(url) : new OrigWS(url, protocols);
  }
  PatchedWS.prototype = OrigWS.prototype;
  ['CONNECTING','OPEN','CLOSING','CLOSED'].forEach(function (k) {
    try { PatchedWS[k] = OrigWS[k]; } catch (e) {}
  });
  window.WebSocket = PatchedWS;

  console.log('[wx_proxy] XHR/fetch/WS 已重定向到本地代理 :{port}');
})();"#;

/// 生成已替换端口的注入脚本
fn proxy_inject_script() -> String {
  WX_PROXY_SCRIPT_TEMPLATE.replace("{port}", &proxy::PROXY_PORT.to_string())
}

/// 打开游戏窗口（Rust 侧创建）
///
/// 为什么不让前端直接 new WebviewWindow()：
/// 1. tauri.conf.json 的 userAgent 只作用于初始 main 窗口，新建窗口需显式指定；
/// 2. initialization_script 只能在 Rust 侧构建窗口时设置，页面脚本执行前生效，
///    可在游戏第一条请求发出前完成 Hook（前端 eval 注入则为时已晚）。
#[tauri::command]
fn open_game_window(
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

  let mut builder = WebviewWindowBuilder::new(&app, &label, win_url)
    .title(title)
    .inner_size(width, height)
    .resizable(true)
    .center()
    .user_agent(GAME_WINDOW_UA);

  if PROXY_READY.load(Ordering::SeqCst) {
    builder = builder.initialization_script(&proxy_inject_script());
  } else {
    log::warn!("[wx_proxy] 代理未就绪，游戏窗口不注入请求头 Hook");
  }

  builder
    .build()
    .map_err(|e| format!("创建游戏窗口失败: {}", e))?;
  Ok(())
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

      // 只在调试模式下打开开发者工具
      #[cfg(debug_assertions)]
      if let Some(window) = app.get_webview_window("main") {
        window.open_devtools();
      }

      // 应用宝协议服务：按自启动开关决定是否随主程序拉起（开关由前端 set_yyb_autostart 持久化）
      if yyb_autostart_enabled(app.handle()) {
        do_start_yyb_service(app.handle());
      } else {
        log::info!("应用宝服务自启动已关闭，跳过自动启动");
      }

      // ★ wx_mini_1: 启动 Rust 本地代理，补齐 Origin/Referer/UA
      //   代理未就绪（端口被占用）时不注入 Hook，避免请求被改写进未知进程
      let proxy_ready = proxy::start_proxy_server();
      PROXY_READY.store(proxy_ready, Ordering::SeqCst);

      if proxy_ready {
        if let Some(window) = app.get_webview_window("main") {
          let script = proxy_inject_script();
          let _ = window.eval(&script);
        }
      } else {
        log::error!("[wx_proxy] 代理未启动，跳过注入（游戏请求将直连，请求头不伪装）");
      }

      Ok(())
    })
    .invoke_handler(tauri::generate_handler![
      prevent_sleep,
      allow_sleep,
      start_yyb_service_cmd,
      stop_yyb_service_cmd,
      yyb_service_status,
      set_yyb_autostart,
      get_yyb_autostart,
      open_game_window
    ])
    .build(tauri::generate_context!())
    .expect("error while building tauri application");

  app.run(|_app_handle, event| {
    if let tauri::RunEvent::Exit = event {
      stop_yyb_service();
    }
  });
}
