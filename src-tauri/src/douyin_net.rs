//! EXE 端抖音扫码：让请求真正由 Chromium（WebView2）发出。
//!
//! 背景：抖音 passport 会对「非浏览器发起」的请求做环境判定，服务端代理（Node / Go / Rust）
//! 的 TLS 指纹与浏览器差异明显，扫码确认时会返回
//! `2046 为保障你的账号安全，请前往抖音APP完成验证`。APK 用 OkHttp（系统 BoringSSL）解决；
//! EXE 这里用等价手段：隐藏若干 WebView2 页面，在页面上下文里执行 fetch ——
//! TLS / UA / Client Hints / Origin / Referer 全部来自真实 Chromium，
//! Cookie 也由 WebView2 的 Cookie 罐负责（同站自动携带，不需要手工拼 Cookie 头）。
//!
//! 为什么要两个通道：
//!   - `www`   → https://www.douyin.com （check_qrconnect 的真实 Origin）
//!   - `login` → https://login.douyin.com （get_qrcode / csrf 页面的真实 Origin）
//! 抖音两个接口对 Origin 的 CORS 白名单不一定一致，某侧被拦时前端会自动换另一侧重试
//! （见 src/utils/douyinWebviewTransport.ts），所以这里按通道分别维护窗口。
//!
//! 结果通过 `window.chrome.webview.postMessage` 回到 Rust，再 emit 给前端。
//! 就绪判定优先用「当前 URL 是否已经落在 douyin.com」；`url()` 读不出来时退回
//! `on_page_load` 标记（导航已提交即可，不强求资源全部加载完）。
//!
//! 注意：不要靠前端反复调 `douyin_net_start` 来「踢」导航 —— 每 5 秒重导一次会
//! 让 douyin.com 首页永远加载不完，反而把自己卡死在未就绪状态。

use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Mutex;

use tauri::{Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

use crate::diag_log;

/// 与前端 DOUYIN_UA（src/utils/douyinOAuth.ts）/ 代理层保持一致的桌面 Chrome UA。
/// WebView2 默认 UA 带 `WebView2/...` 标记，抖音会据此走受限分支。
const DOUYIN_NET_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 \
     (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

/// 页面自报脚本。
///
/// 就绪判定不能只依赖 `on_page_load` 和 `url()`：实测外部页面（WebviewUrl::External）
/// 的窗口上这两个通路都可能整个失效 —— page_load 一次都不回调、`url()` 持续返回
/// `failed to receive message from webview`，于是页面其实已经打开了，前端却只能等到超时。
/// 这里在文档创建时注入一段脚本，让页面自己把 `location.href` / UA 报回来，
/// 由 Rust 侧直接落状态（见 WebMessageReceived 处理），绕开上面两条不可靠的通路。
const HELLO_SCRIPT: &str = r#"(function () {
  if (window.__xyzwDyHello) return;
  window.__xyzwDyHello = 1;
  function report() {
    try {
      window.chrome.webview.postMessage({
        type: "hello",
        href: String(window.location.href || ""),
        ua: String(navigator.userAgent || "")
      });
    } catch (e) {}
  }
  report();
  setInterval(report, 1500);
})();"#;

/// 通道 → 页面地址。地址写死在 Rust 侧，前端只能按名字选通道，不能传任意 URL
const CHANNELS: &[(&str, &str)] = &[
  ("www", "https://www.douyin.com"),
  ("login", "https://login.douyin.com"),
];

pub const EVT_MESSAGE: &str = "douyin-net://message";

/// 只在第一次就绪时写日志，避免 300ms 轮询刷屏
static READY_LOGGED_WWW: AtomicBool = AtomicBool::new(false);
static READY_LOGGED_LOGIN: AtomicBool = AtomicBool::new(false);

/// 页面已经触发过 page_load（Started 即置位）。
/// `url()` 走消息往返，窗口刚建时可能失败；这个标记由 runtime 直接回调，不受影响。
static LOADED_WWW: AtomicBool = AtomicBool::new(false);
static LOADED_LOGIN: AtomicBool = AtomicBool::new(false);

/// `url()` 读取失败的日志只记一次，避免轮询刷屏
static URL_ERR_LOGGED: AtomicBool = AtomicBool::new(false);

/// 每个通道最多重导航次数：首次 + 1 次补救，再多就是雪崩
static NAVIGATE_COUNT_WWW: AtomicU32 = AtomicU32::new(0);
static NAVIGATE_COUNT_LOGIN: AtomicU32 = AtomicU32::new(0);

/// 各通道 WebView2 的真实 UA。a_bogus 的指纹里混入了 UA，签名必须用真正发请求的那个
static UA_WWW: Mutex<String> = Mutex::new(String::new());
static UA_LOGIN: Mutex<String> = Mutex::new(String::new());

/// 各通道最近一次 page_load 上报的地址。
///
/// `url()` 在 Windows 上是「发消息到事件循环再等回包」的同步 getter，窗口刚建好、
/// webview 还没 attach 完成时会直接失败（`failed to receive message from webview`），
/// 就绪判定如果只看它，会把一个正在正常导航的页面一直判成未就绪。
/// 这里由 runtime 的 page_load 回调直接写入，不经过 IPC，可靠性更高。
static LAST_URL_WWW: Mutex<String> = Mutex::new(String::new());
static LAST_URL_LOGIN: Mutex<String> = Mutex::new(String::new());

fn channel_url(channel: &str) -> Result<&'static str, String> {
  CHANNELS
    .iter()
    .find(|(name, _)| *name == channel)
    .map(|(_, url)| *url)
    .ok_or_else(|| format!("未知的抖音通道: {channel}"))
}

fn window_label(channel: &str) -> String {
  format!("douyin-net-{channel}")
}

fn ready_logged_flag(channel: &str) -> Option<&'static AtomicBool> {
  match channel {
    "www" => Some(&READY_LOGGED_WWW),
    "login" => Some(&READY_LOGGED_LOGIN),
    _ => None,
  }
}

fn loaded_flag(channel: &str) -> Option<&'static AtomicBool> {
  match channel {
    "www" => Some(&LOADED_WWW),
    "login" => Some(&LOADED_LOGIN),
    _ => None,
  }
}

fn navigate_count(channel: &str) -> Option<&'static AtomicU32> {
  match channel {
    "www" => Some(&NAVIGATE_COUNT_WWW),
    "login" => Some(&NAVIGATE_COUNT_LOGIN),
    _ => None,
  }
}

fn ua_slot(channel: &str) -> Option<&'static Mutex<String>> {
  match channel {
    "www" => Some(&UA_WWW),
    "login" => Some(&UA_LOGIN),
    _ => None,
  }
}

fn last_url_slot(channel: &str) -> Option<&'static Mutex<String>> {
  match channel {
    "www" => Some(&LAST_URL_WWW),
    "login" => Some(&LAST_URL_LOGIN),
    _ => None,
  }
}

fn is_douyin_url(url: &tauri::Url) -> bool {
  url
    .host_str()
    .map(|host| host == "douyin.com" || host.ends_with(".douyin.com"))
    .unwrap_or(false)
}

/// 通道最近一次 page_load 上报的地址（空串表示还没收到任何导航回调）
fn recorded_load_url(channel: &str) -> String {
  last_url_slot(channel)
    .and_then(|slot| slot.lock().ok().map(|value| value.clone()))
    .unwrap_or_default()
}

/// 页面是否已经落在 douyin.com 上（导航已提交，eval 才会在正确 Origin 执行）
fn is_ready(app: &tauri::AppHandle, channel: &str) -> bool {
  if app.get_webview_window(&window_label(channel)).is_none() {
    return false;
  }

  // 1) 首选 page_load 上报的地址：由 runtime 直接回调写入，不依赖 IPC 往返
  let recorded = recorded_load_url(channel);
  if !recorded.is_empty() {
    if let Ok(url) = recorded.parse::<tauri::Url>() {
      return is_douyin_url(&url);
    }
  }

  // 2) 退回 url() getter：窗口刚建好、webview 还没 attach 完成时它会直接失败
  let Some(win) = app.get_webview_window(&window_label(channel)) else {
    return false;
  };
  match win.url() {
    Ok(url) => is_douyin_url(&url),
    Err(e) => {
      // getter 不可用时退回 page_load 标记：Started 时导航 URL 已经是目标地址
      let loaded = loaded_flag(channel)
        .map(|flag| flag.load(Ordering::SeqCst))
        .unwrap_or(false);
      if !URL_ERR_LOGGED.swap(true, Ordering::SeqCst) {
        diag_log(
          &app,
          "douyin-net",
          &format!("{channel} url() 读取失败（{e}），改用 page_load 标记={loaded}"),
        );
      }
      loaded
    }
  }
}

/// 启动（或复用）隐藏页面
#[tauri::command]
pub async fn douyin_net_start(app: tauri::AppHandle, channel: String) -> Result<(), String> {
  let url_text = channel_url(&channel)?;
  let label = window_label(&channel);

  if let Some(existing) = app.get_webview_window(&label) {
    // 旧版本建出来的窗口是真正隐藏的（webview 延迟 attach，导航不启动）；
    // 复用前先确保它处于「屏幕外可见」状态，否则无论怎么 navigate 都不会有 page_load。
    let _ = existing.set_position(tauri::LogicalPosition::new(-32000.0, -32000.0));
    let _ = existing.show();

    // 上次流程可能停在 about:blank（导航失败 / 被取消），重新导航一次。
    // 但绝不能无限重导：douyin.com 首页本身就慢，每 5 秒重来一次会让它永远加载不完。
    if !is_ready(&app, &channel) {
      let count = navigate_count(&channel).map(|c| c.fetch_add(1, Ordering::SeqCst) + 1);
      if count.map(|n| n <= 2).unwrap_or(false) {
        if let Ok(url) = url_text.parse::<tauri::Url>() {
          diag_log(
            &app,
            "douyin-net",
            &format!(
              "{channel} 未就绪，重新导航（第 {} 次）{url_text}",
              count.unwrap_or(0)
            ),
          );
          let _ = existing.navigate(url);
        }
      }
    }
    return Ok(());
  }

  let url: tauri::Url = url_text
    .parse()
    .map_err(|_| "抖音页面地址非法".to_string())?;

  diag_log(
    &app,
    "douyin-net",
    &format!("创建屏幕外窗口 {label} → {url_text}"),
  );

  if let Some(flag) = loaded_flag(&channel) {
    flag.store(false, Ordering::SeqCst);
  }
  // 清掉上一个窗口留下的地址，否则新窗口还没自报就会被判成「已就绪」
  if let Some(slot) = last_url_slot(&channel) {
    if let Ok(mut value) = slot.lock() {
      value.clear();
    }
  }

  let load_app = app.clone();
  let load_channel = channel.clone();

  let builder = WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(url))
    .title("douyin-net")
    // ★ 不能用 visible(false)：WebView2 挂在「从未显示过」的窗口上会延迟 attach，
    //   导航根本不启动 —— 实测 on_page_load 一次都不触发、url()/cookies() 持续返回
    //   `failed to receive message from webview`（旧实现就卡死在这里）。
    //   改成「屏幕外可见」：窗口技术上可见，webview 正常初始化与导航，用户看不到。
    .visible(true)
    .position(-32000.0, -32000.0)
    .focused(false)
    .skip_taskbar(true)
    .inner_size(480.0, 760.0)
    // 与前端 DOUYIN_UA 同值：a_bogus 指纹里含 UA，且 WebView2 默认 UA 带
    // `WebView2/...` 标记，抖音会走受限分支
    .user_agent(DOUYIN_NET_UA)
    .initialization_script(HELLO_SCRIPT)
    .on_page_load(move |_wv, payload| {
      // page_load 由 runtime 直接回调，不经过 WebviewMessage 往返，比 url() 可靠
      match load_channel.as_str() {
        "www" => LOADED_WWW.store(true, Ordering::SeqCst),
        "login" => LOADED_LOGIN.store(true, Ordering::SeqCst),
        _ => {}
      }
      if let Some(slot) = last_url_slot(&load_channel) {
        if let Ok(mut value) = slot.lock() {
          *value = payload.url().to_string();
        }
      }
      diag_log(
        &load_app,
        "douyin-net",
        &format!(
          "{} page_load: {:?} {}",
          load_channel,
          payload.event(),
          payload.url()
        ),
      );
    });

  let win = builder.build().map_err(|e| {
    diag_log(&app, "douyin-net", &format!("创建 {label} 失败: {e}"));
    format!("创建抖音网络窗口失败: {e}")
  })?;

  #[cfg(windows)]
  {
    let emit_app = app.clone();
    let ua_channel = channel.clone();
    let hello_channel = channel.clone();
    let hello_app = app.clone();
    win
      .with_webview(move |platform| {
        use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings2;
        use webview2_com::{take_pwstr, WebMessageReceivedEventHandler};
        use windows::core::{Interface, PWSTR};

        let Ok(core) = (unsafe { platform.controller().CoreWebView2() }) else {
          return;
        };

        // 记录真实 UA：ready 消息万一丢了，前端还能通过命令读回来。
        // UA 的 getter 在 ICoreWebView2Settings2 上（Settings 本体只有 setter 系列）
        if let Ok(settings) = unsafe { core.Settings() } {
          if let Ok(settings2) = settings.cast::<ICoreWebView2Settings2>() {
            let mut raw = PWSTR::null();
            if unsafe { settings2.UserAgent(&mut raw) }.is_ok() {
              if let Some(slot) = ua_slot(&ua_channel) {
                if let Ok(mut value) = slot.lock() {
                  *value = take_pwstr(raw);
                }
              }
            }
          }
        }

        let handler = WebMessageReceivedEventHandler::create(Box::new(move |_sender, args| {
          if let Some(args) = args {
            let mut raw = PWSTR::null();
            unsafe { args.WebMessageAsJson(&mut raw)? };
            let text = take_pwstr(raw);

            // 页面自报（HELLO_SCRIPT）：只更新就绪状态 / UA，不往前端抛
            if let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) {
              if value.get("type").and_then(|v| v.as_str()) == Some("hello") {
                if let Some(href) = value.get("href").and_then(|v| v.as_str()) {
                  if href.parse::<tauri::Url>().is_ok() {
                    if let Some(slot) = last_url_slot(&hello_channel) {
                      if let Ok(mut current) = slot.lock() {
                        if current.as_str() != href {
                          *current = href.to_string();
                          diag_log(
                            &hello_app,
                            "douyin-net",
                            &format!("{hello_channel} 页面自报地址: {href}"),
                          );
                        }
                      }
                    }
                  }
                }
                if let Some(ua) = value.get("ua").and_then(|v| v.as_str()) {
                  if !ua.is_empty() {
                    if let Some(slot) = ua_slot(&hello_channel) {
                      if let Ok(mut value) = slot.lock() {
                        *value = ua.to_string();
                      }
                    }
                  }
                }
                return Ok(());
              }
            }

            let _ = emit_app.emit(EVT_MESSAGE, text);
          }
          Ok(())
        }));

        let mut token = 0i64;
        let _ = unsafe { core.add_WebMessageReceived(&handler, &mut token) };
      })
      .map_err(|e| format!("绑定抖音网络窗口失败: {e}"))?;
  }

  diag_log(
    &app,
    "douyin-net",
    &format!("{label} 已创建（屏幕外显示），等待导航提交"),
  );

  // 诊断：5s 后仍未就绪就把「page_load 记录 vs url()」一起落盘，
  // 用来区分「导航没启动」和「导航启动了但没落在 douyin.com」。
  {
    let check_app = app.clone();
    let check_label = label.clone();
    let check_channel = channel.clone();
    tauri::async_runtime::spawn(async move {
      tokio::time::sleep(std::time::Duration::from_secs(5)).await;
      if is_ready(&check_app, &check_channel) {
        return;
      }
      let recorded = recorded_load_url(&check_channel);
      let real = check_app
        .get_webview_window(&check_label)
        .and_then(|w| w.url().ok())
        .map(|u| u.to_string())
        .unwrap_or_else(|| "<url() 不可用>".to_string());
      diag_log(
        &check_app,
        "douyin-net",
        &format!("{check_label} 5s 后仍未就绪：page_load 记录={recorded:?} url()={real}"),
      );
    });
  }

  Ok(())
}

/// 页面是否已就绪（URL 已落在 douyin.com）
#[tauri::command]
pub fn douyin_net_ready(app: tauri::AppHandle, channel: String) -> bool {
  let ready = is_ready(&app, &channel);
  if ready {
    if let Some(flag) = ready_logged_flag(&channel) {
      if !flag.swap(true, Ordering::SeqCst) {
        let mut url = recorded_load_url(&channel);
        if url.is_empty() {
          url = app
            .get_webview_window(&window_label(&channel))
            .and_then(|win| win.url().ok())
            .map(|url| url.to_string())
            .unwrap_or_default();
        }
        diag_log(&app, "douyin-net", &format!("{channel} 就绪: {url}"));
      }
    }
  }
  ready
}

/// 当前地址（诊断用：超时时能看出是 about:blank 还是卡在别的页面）
#[tauri::command]
pub fn douyin_net_url(app: tauri::AppHandle, channel: String) -> String {
  // 优先用 page_load 记录：窗口刚建好时 url() getter 会直接失败，
  // 此时把空串报给前端只会得到「当前地址：空」这种没法排查的提示
  let recorded = recorded_load_url(&channel);
  if !recorded.is_empty() {
    return recorded;
  }
  app
    .get_webview_window(&window_label(&channel))
    .and_then(|win| win.url().ok())
    .map(|url| url.to_string())
    .unwrap_or_default()
}

/// 页面真实 UA
#[tauri::command]
pub fn douyin_net_ua(channel: String) -> String {
  ua_slot(&channel)
    .and_then(|slot| slot.lock().ok().map(|value| value.clone()))
    .unwrap_or_default()
}

/// 在隐藏页面里执行脚本（请求本身由页面上下文发出）
#[tauri::command]
pub fn douyin_net_eval(app: tauri::AppHandle, channel: String, script: String) -> Result<(), String> {
  let label = window_label(&channel);
  let win = app
    .get_webview_window(&label)
    .ok_or_else(|| "抖音网络窗口未启动".to_string())?;
  win.eval(&script).map_err(|e| {
    diag_log(&app, "douyin-net", &format!("{channel} eval 失败: {e}"));
    e.to_string()
  })
}

/// 读出该通道 Cookie 罐里抖音相关域的 cookie（sessionid / ttwid 等）
///
/// 必须是 async：Tauri 文档明确写了 Windows 上 `cookies()` 在同步 command /
/// 事件处理器里会死锁（wry#583），同步写法会让整个 IPC 线程卡住。
#[tauri::command]
pub async fn douyin_net_cookies(app: tauri::AppHandle, channel: String) -> Result<String, String> {
  let label = window_label(&channel);
  let win = app
    .get_webview_window(&label)
    .ok_or_else(|| "抖音网络窗口未启动".to_string())?;

  let cookies = match win.cookies() {
    Ok(cookies) => cookies,
    Err(err) => {
      // 兜底：桌面端所有窗口共用同一个 WebView2 用户数据目录，Cookie 罐是同一份。
      // 隐藏窗口的 getter 通道失效时，从一直存活的主窗口读等价数据。
      let primary = err.to_string();
      let fallback = app
        .get_webview_window("main")
        .and_then(|main| main.cookies().ok());
      match fallback {
        Some(cookies) => {
          diag_log(
            &app,
            "douyin-net",
            &format!(
              "{channel} Cookie 通道不可用（{primary}），改从主窗口读取（{} 条）",
              cookies.len()
            ),
          );
          cookies
        }
        None => return Err(primary),
      }
    }
  };
  let parts: Vec<String> = cookies
    .iter()
    .filter(|cookie| {
      cookie
        .domain()
        .map(|domain| {
          domain.contains("douyin") || domain.contains("bytedance") || domain.contains("zijieapi")
        })
        .unwrap_or(false)
    })
    .map(|cookie| format!("{}={}", cookie.name(), cookie.value()))
    .collect();

  Ok(parts.join("; "))
}

/// 关闭隐藏窗口（换账号或退出前调用）
#[tauri::command]
pub fn douyin_net_stop(app: tauri::AppHandle, channel: String) {
  let label = window_label(&channel);
  if let Some(win) = app.get_webview_window(&label) {
    let _ = win.close();
  }
  if let Some(flag) = ready_logged_flag(&channel) {
    flag.store(false, Ordering::SeqCst);
  }
  if let Some(flag) = loaded_flag(&channel) {
    flag.store(false, Ordering::SeqCst);
  }
  if let Some(count) = navigate_count(&channel) {
    count.store(0, Ordering::SeqCst);
  }
  if let Some(slot) = last_url_slot(&channel) {
    if let Ok(mut value) = slot.lock() {
      value.clear();
    }
  }
}
