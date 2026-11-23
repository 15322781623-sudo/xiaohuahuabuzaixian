/**
 * 抖音登录态读取（Service Worker）。
 *
 * 用 chrome.cookies 而不是 document.cookie：抖音的 sessionid 可能是 HttpOnly，
 * 页面里读不到，但扩展的 cookies API 能读到。
 * 只声明了 cookies 权限与 *.douyin.com 的 host_permissions，读不到别的站点。
 */

const DOUYIN_URL = "https://www.douyin.com";

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.type !== "xyzw-dy-get-sessionid") return undefined;

  chrome.cookies.get({ url: DOUYIN_URL, name: "sessionid" }, (cookie) => {
    if (chrome.runtime.lastError) {
      sendResponse({ sessionid: "" });
      return;
    }
    sendResponse({ sessionid: cookie ? cookie.value : "" });
  });

  // 异步响应
  return true;
});
