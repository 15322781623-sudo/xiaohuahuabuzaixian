/**
 * wx_mini_1（微信 PC 小程序）身份常量
 *
 * ★ 必须与以下位置保持完全一致，否则同一请求会出现两个不同的微信版本，
 *   在风控视角下比"不伪装"更可疑：
 *   - src-tauri/tauri.conf.json → app.windows[0].userAgent
 *   - src-tauri/src/lib.rs       → GAME_WINDOW_UA（桌面端新建游戏窗口时指定的 UA）
 *   - android/app/src/main/java/com/xyzw/webhelper/WxHeaders.java → WX_UA
 */

/** 微信 PC 小程序 User-Agent */
export const WX_MINI_1_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36 MicroMessenger/7.0.20.1781(0x6700143B) NetType/WIFI MiniProgramEnv/Windows WindowsWechat/WMPF WindowsWechat(0x63090a13) UnifiedPCWindowsWechat(0xf2541937) XWEB/19823";
