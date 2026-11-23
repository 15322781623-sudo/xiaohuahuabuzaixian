/**
 * 抖音页面注入脚本。
 *
 * 只在「被其它页面 open 出来」的窗口里工作（window.opener 存在），
 * 这样用户平时自己浏览抖音时不会有任何行为。
 *
 * 登录成功后 sessionid 会写进 www.douyin.com 的 Cookie，这里每 1.5 秒问一次
 * 后台（background.js），拿到就通过 window.opener.postMessage 回传给打开它的
 * 页面（XYZW），网页侧见 src/utils/douyinBrowserExtension.ts。
 */
(() => {
  if (!window.opener) return;

  /**
   * 只把登录态交给白名单页面。
   * 恶意站点也能 window.open 抖音并监听 postMessage，不校验的话等于把 sessionid 白送。
   * 本地开发默认放行 localhost / 127.0.0.1；部署到线上后把域名加进这个数组
   * （例如 "xyzw.example.com"），否则线上收不到回传。
   */
  const ALLOWED_REFERRER_HOSTS = ["localhost", "127.0.0.1"];

  const referrerHost = () => {
    try {
      return new URL(document.referrer).hostname;
    } catch {
      return "";
    }
  };

  const host = referrerHost();
  if (!host) return;
  const allowed = ALLOWED_REFERRER_HOSTS.some(
    (item) => host === item || host.endsWith("." + item),
  );
  if (!allowed) return;

  const MESSAGE_TYPE = "xyzw-douyin-sessionid";
  const POLL_INTERVAL = 1500;
  const TIMEOUT_MS = 10 * 60 * 1000;

  const startedAt = Date.now();
  let done = false;
  let timer = null;

  const stop = () => {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  };

  const report = (sessionid) => {
    if (done) return;
    done = true;
    stop();
    try {
      // targetOrigin 用 *：无法预知 XYZW 部署在哪个域名；
      // 网页侧会校验 event.origin === "https://www.douyin.com" 再取用。
      window.opener.postMessage({ type: MESSAGE_TYPE, sessionid }, "*");
    } catch {
      // opener 已关闭，忽略
    }
  };

  const tick = () => {
    if (done) return;
    if (Date.now() - startedAt > TIMEOUT_MS) {
      stop();
      return;
    }

    chrome.runtime.sendMessage({ type: "xyzw-dy-get-sessionid" }, (res) => {
      if (chrome.runtime.lastError || done) return;
      const sessionid = String((res && res.sessionid) || "").trim();
      if (sessionid) report(sessionid);
    });
  };

  timer = setInterval(tick, POLL_INTERVAL);
  tick();
})();
