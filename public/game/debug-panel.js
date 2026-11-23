/**
 * 游戏窗口轻量调试面板（无外部依赖）
 *
 * 开启方式（任一即可）：
 *   1. 设置页「游戏窗口调试」开关（写入 localStorage.__game_debug__，实时生效，无需刷新）
 *   2. URL 加 ?debug=1
 *   3. localStorage.__game_debug__ = '1'
 *
 * 开启后右下角出现半透明「调」圆点，点开可看：
 *   - SDK 自检信息（identity / relayBase / wsRelayBase / 原生桥）
 *   - 业务请求（wx.request：点击游戏按钮触发，含请求参数与响应数据，可点击展开）
 *   - 其它网络（fetch / XHR / WebSocket，贴图/图片资源已过滤，不刷屏）
 * 仅记录不改动任何请求行为，关闭后不再记录/显示。
 */
(function () {
  'use strict';
  var MAX = 300;        // 最大日志条数
  var MAX_BODY = 2000;  // 请求/响应体截断长度
  var logs = [];
  var seq = 0;
  var expanded = Object.create(null); // id -> true
  var panel = null, btn = null, listEl = null, selfEl = null, countEl = null;
  var collapsed = true;
  var uiBuilt = false;
  var pendingWx = false; // wx.request 内部同步 new XMLHttpRequest 时置位，用于 XHR 去重

  function isEnabled() {
    return /[?&]debug=1/.test(location.search) || localStorage.getItem('__game_debug__') === '1';
  }

  // 高亮：中继路径绿色、业务域直连红色、静态资源 CDN 灰色（资源服务器不校验微信头，直连属正常）
  function kindOf(u) {
    if (/(^|\/)(api\/(battle|xyzw|ucenter|hortor|manifest)|ws-(battle|salt|agent))($|\/|\?)/.test(u)) return 'relay';
    if (/^https?:\/\/(res\.hortorgames\.com|xxz-xyzw-res\.hortorgames\.com|xxz-xyzw-alires\.hortorgames\.com)/.test(u)) return 'other';
    if (/xxz-xyzw(-new|-service-battle)?\.hortorgames\.com|service-battle\.hortorgames\.com|ucenter-app-server\.hortorgames\.com|comb-platform\.hortorgames\.com/.test(u)) return 'direct';
    return 'other';
  }

  // 贴图/压缩贴图资源：不需要展示，过滤掉避免刷屏
  var IMG_URL_RE = /\.(?:png|jpe?g|webp|bmp|gif|ktx|astc|pvr|dds)(?:\?|#|$)/i;
  function isImageRequest(u) {
    return IMG_URL_RE.test(String(u || ''));
  }

  function truncate(s, n) {
    s = (s == null ? '' : String(s));
    if (s.length <= n) return s;
    return s.slice(0, n) + ' …(' + s.length + ' 字符)';
  }

  function bodyOf(v) {
    if (v == null) return '';
    if (typeof v === 'string') return v;
    try { return JSON.stringify(v); } catch (e) { return String(v); }
  }

  function addLog(entry) {
    if (!uiBuilt) return; // 面板关闭时不记录，避免无效开销
    entry.id = ++seq;
    entry.t = Date.now();
    entry.k = kindOf(entry.url || '');
    logs.unshift(entry);
    if (logs.length > MAX) logs.pop();
    render();
  }

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; });
  }

  function render() {
    if (!listEl || !countEl) return;
    countEl.textContent = logs.length;
    var html = '';
    for (var i = 0; i < logs.length; i++) {
      var it = logs[i];
      var color = it.k === 'relay' ? '#18a058' : (it.k === 'direct' ? '#d03050' : '#909399');
      var stat = (it.status === '' || it.status == null) ? '—' : it.status;
      var isErr = (typeof it.status === 'number' && it.status >= 400) || it.status === 'ERR' || it.status === 'THROW';
      var hasBody = !!(it.req || it.resp);
      html += '<div style="border-bottom:1px solid #f0f0f0;font-family:Consolas,monospace;font-size:11px;line-height:1.5;">'
        + '<div data-lid="' + it.id + '" style="padding:3px 0;cursor:pointer;word-break:break-all;">'
        + '<span style="color:#aaa;">' + new Date(it.t).toLocaleTimeString('zh-CN', { hour12: false }) + '</span> '
        + '<span style="color:#666;">' + esc(it.kind) + '</span> '
        + '<span style="color:#2080f0;">' + esc(it.method) + '</span> '
        + '<span style="color:' + color + ';">' + esc(it.url) + '</span> '
        + '<span style="color:' + (isErr ? '#d03050' : '#18a058') + ';">' + stat + '</span>'
        + (it.ms != null ? '<span style="color:#aaa;"> ' + it.ms + 'ms</span>' : '')
        + (hasBody ? '<span style="color:#2080f0;margin-left:6px;">' + (expanded[it.id] ? '▾' : '▸') + '</span>' : '')
        + '</div>';
      if (expanded[it.id]) {
        html += '<div style="padding:4px 6px 6px 14px;background:#fafbfc;font-size:11px;word-break:break-all;">';
        if (it.req) html += '<div style="color:#7a5c00;">请求参数: ' + esc(it.req) + '</div>';
        if (it.resp) html += '<div style="color:#0a5d1a;">响应数据: ' + esc(it.resp) + '</div>';
        html += '</div>';
      }
      html += '</div>';
    }
    listEl.innerHTML = html;
  }

  function refreshSelf() {
    if (!selfEl) return;
    try {
      var c = JSON.parse(localStorage.getItem('__game_sdk_selfcheck__') || '{}');
      var id = c.identity || {};
      selfEl.innerHTML =
        'identity: SDKVersion=' + (id.SDKVersion || '-') + ' version=' + (id.version || '-')
        + ' hortorSDK=' + (id.hortorSDKVersion || '-') + ' brand=' + (id.brand || '-') + '\n'
        + 'relayBase: ' + (c.relayBase || '-') + '\n'
        + 'wsRelayBase: ' + (c.wsRelayBase || '-') + '  wsRelayEnabled: ' + (c.wsRelayEnabled == null ? '-' : c.wsRelayEnabled) + '\n'
        + 'nativeShell: ' + (c.nativeShell || '-') + '  nativeWs: ' + (c.nativeWs || '-') + '\n'
        + 'url: ' + (c.url || '-');
    } catch (e) {
      selfEl.innerHTML = '读取自检信息失败';
    }
  }

  function buildUI() {
    if (uiBuilt) return;
    btn = document.createElement('div');
    btn.textContent = '调';
    btn.style.cssText = 'position:fixed;right:10px;bottom:10px;z-index:2147483000;width:34px;height:34px;'
      + 'border-radius:50%;background:rgba(32,128,240,0.75);color:#fff;font-size:14px;line-height:34px;'
      + 'text-align:center;cursor:pointer;user-select:none;box-shadow:0 1px 6px rgba(0,0,0,0.4);';

    panel = document.createElement('div');
    panel.style.cssText = 'position:fixed;right:10px;bottom:54px;z-index:2147483001;width:520px;max-width:94vw;'
      + 'max-height:70vh;background:#fff;border:1px solid #e0e0e0;border-radius:8px;box-shadow:0 4px 24px rgba(0,0,0,0.25);'
      + 'display:none;flex-direction:column;font-family:-apple-system,sans-serif;overflow:hidden;';

    panel.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;padding:8px 10px;background:#f5f6f8;border-bottom:1px solid #e0e0e0;">'
      + '<b style="font-size:13px;">游戏调试 <span id="gd-count" style="color:#999;font-weight:normal;">0</span></b>'
      + '<div style="display:flex;gap:8px;">'
      + '<span id="gd-clear" style="font-size:12px;color:#2080f0;cursor:pointer;">清空</span>'
      + '<span id="gd-copy" style="font-size:12px;color:#2080f0;cursor:pointer;">复制自检</span>'
      + '<span id="gd-close" style="font-size:12px;color:#d03050;cursor:pointer;">关闭</span>'
      + '</div></div>'
      + '<div style="padding:8px 10px;background:#fbfbfc;border-bottom:1px solid #eee;">'
      + '<div style="font-size:11px;color:#666;margin-bottom:4px;">SDK 自检</div>'
      + '<pre id="gd-self" style="margin:0;font-family:Consolas,monospace;font-size:11px;white-space:pre-wrap;word-break:break-all;">读取中…</pre>'
      + '</div>'
      + '<div style="flex:1;overflow-y:auto;padding:6px 10px;background:#fff;min-height:120px;max-height:44vh;" id="gd-list"></div>'
      + '<div style="padding:4px 10px;background:#fbfbfc;border-top:1px solid #eee;font-size:10px;color:#999;">'
      + '点击条目展开请求参数/响应数据；中继绿色 · 业务域红色 · 静态资源灰色（贴图已过滤）'
      + '</div>';

    document.body.appendChild(panel);
    document.body.appendChild(btn);

    countEl = panel.querySelector('#gd-count');
    selfEl = panel.querySelector('#gd-self');
    listEl = panel.querySelector('#gd-list');

    btn.onclick = function () {
      collapsed = !collapsed;
      panel.style.display = collapsed ? 'none' : 'flex';
      if (!collapsed) { refreshSelf(); render(); }
    };
    panel.querySelector('#gd-close').onclick = function () { panel.style.display = 'none'; collapsed = true; };
    panel.querySelector('#gd-clear').onclick = function () { logs = []; expanded = Object.create(null); render(); };
    panel.querySelector('#gd-copy').onclick = function () {
      refreshSelf();
      try {
        var c = localStorage.getItem('__game_sdk_selfcheck__') || '';
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(c).catch(function () {});
        alert('自检信息已复制：\n' + c);
      } catch (e) { alert('复制失败'); }
    };
    // 点击条目展开/收起请求参数与响应数据
    listEl.onclick = function (e) {
      var t = e.target;
      while (t && t !== listEl) {
        var lid = t.getAttribute && t.getAttribute('data-lid');
        if (lid) {
          expanded[lid] = !expanded[lid];
          render();
          return;
        }
        t = t.parentNode;
      }
    };

    uiBuilt = true;
    refreshSelf();
    render();
  }

  function destroyUI() {
    if (panel && panel.parentNode) panel.parentNode.removeChild(panel);
    if (btn && btn.parentNode) btn.parentNode.removeChild(btn);
    panel = btn = listEl = selfEl = countEl = null;
    logs = [];
    expanded = Object.create(null);
    uiBuilt = false;
  }

  function enable() { if (document.body) buildUI(); else document.addEventListener('DOMContentLoaded', buildUI); }
  function disable() { destroyUI(); }

  // 暴露给外部（游戏窗口内手动调用 / 设置页通过 storage 事件驱动）
  window.__gameDebug = {
    enable: enable,
    disable: disable,
    isEnabled: isEnabled,
    toggle: function () { if (uiBuilt) disable(); else enable(); },
  };

  // ── 记录网络（仅记录，不改行为；面板关闭时 addLog 直接跳过） ──
  // ① fetch：贴图走这里（cdn-texture-loader），按图片 URL 过滤
  var of = window.fetch;
  if (of) {
    window.fetch = function (input, init) {
      var u = typeof input === 'string' ? input : (input && input.url) || '';
      if (isImageRequest(u)) return of.apply(this, arguments); // 贴图跳过
      var t = Date.now();
      var m = (init && init.method) || (typeof input === 'string' ? 'GET' : (input && input.method)) || 'GET';
      var reqBody = (init && init.body != null) ? init.body : '';
      try {
        var p = of.apply(this, arguments);
        p.then(function (r) {
          var st = r && r.status;
          var finish = function (txt) {
            addLog({ kind: 'fetch', method: m, url: u, status: st, ms: Date.now() - t, req: truncate(bodyOf(reqBody), MAX_BODY), resp: truncate(txt, MAX_BODY) });
          };
          try { r.clone().text().then(finish, function () { finish(''); }); } catch (e) { finish(''); }
          return r;
        }, function (e) {
          addLog({ kind: 'fetch', method: m, url: u, status: 'ERR', ms: Date.now() - t, req: truncate(bodyOf(reqBody), MAX_BODY), resp: truncate(e && e.message, 300) });
          throw e;
        });
        return p;
      } catch (e) {
        addLog({ kind: 'fetch', method: m, url: u, status: 'THROW', ms: Date.now() - t, req: truncate(bodyOf(reqBody), MAX_BODY), resp: truncate(e && e.message, 300) });
        throw e;
      }
    };
  }

  // ② XMLHttpRequest：记录请求/响应体，跳过贴图与 wx.request 内部的请求（由 wx hook 记录）
  var OX = window.XMLHttpRequest;
  if (OX) {
    var wrapXHR = function () {
      var x = new OX();
      var m = 'GET', u = '', t = 0, body = '';
      var oo = x.open;
      x.open = function (method, url) { m = method; u = url; return oo.apply(x, arguments); };
      var os = x.send;
      x.send = function (data) {
        t = Date.now();
        body = (data == null ? '' : data);
        if (pendingWx) x.__fromWx = true; // wx.request 同步创建的 XHR，交由 wx hook 记录
        return os.apply(x, arguments);
      };
      x.addEventListener('loadend', function () {
        if (x.__fromWx) return;          // wx.request 已记录，避免重复
        if (isImageRequest(u)) return;   // 贴图跳过
        var resp = '';
        try { resp = (!x.responseType || x.responseType === 'text') ? x.responseText : '[二进制 ' + x.responseType + ']'; } catch (e) { resp = ''; }
        addLog({ kind: 'xhr', method: m, url: u, status: x.status, ms: Date.now() - (t || Date.now()), req: truncate(bodyOf(body), MAX_BODY), resp: truncate(resp, MAX_BODY) });
      });
      return x;
    };
    wrapXHR.prototype = OX.prototype;
    window.XMLHttpRequest = wrapXHR;
  }

  // ③ WebSocket：只记录连接/关闭，不记录消息（消息量过大）
  var OW = window.WebSocket;
  if (OW) {
    var wrapWS = function (url, protocols) {
      addLog({ kind: 'ws', method: 'OPEN', url: url, status: '', ms: null });
      var ws = protocols === undefined ? new OW(url) : new OW(url, protocols);
      try {
        ws.addEventListener('close', function (ev) {
          addLog({ kind: 'ws', method: 'CLOSE', url: url, status: ev && ev.code, ms: null, resp: truncate((ev && ev.reason) || '', 200) });
        });
        ws.addEventListener('error', function () {
          addLog({ kind: 'ws', method: 'ERROR', url: url, status: 'ERR', ms: null });
        });
      } catch (e) {}
      return ws;
    };
    wrapWS.prototype = OW.prototype;
    window.WebSocket = wrapWS;
  }

  // ④ wx.request：业务请求（点击游戏按钮触发）。记录原始 URL + 请求参数 + 响应数据。
  function hookWxRequest() {
    var wx = window.wx;
    if (!wx || typeof wx.request !== 'function' || wx.request.__dbgHooked) return;
    wx.request.__dbgHooked = true;
    var orig = wx.request;
    wx.request = function (opts) {
      opts = opts || {};
      var t = Date.now();
      var url = opts.url || '';
      var method = (opts.method || 'GET').toUpperCase();
      var reqBody = opts.data == null ? '' : opts.data;
      var logged = false;
      function record(res) {
        if (logged) return;
        logged = true;
        var status = res && res.statusCode;
        var resp = '';
        if (res) {
          if (res.data != null) resp = bodyOf(res.data);
          else if (res.errMsg) resp = res.errMsg;
        }
        addLog({ kind: 'wx', method: method, url: url, status: status, ms: Date.now() - t, req: truncate(bodyOf(reqBody), MAX_BODY), resp: truncate(resp, MAX_BODY) });
      }
      function wrap(cb) {
        if (typeof cb !== 'function') return cb;
        return function (res) { record(res); return cb.apply(this, arguments); };
      }
      var o2 = {};
      for (var k in opts) if (Object.prototype.hasOwnProperty.call(opts, k)) o2[k] = opts[k];
      if (opts.success) o2.success = wrap(opts.success);
      if (opts.fail) o2.fail = wrap(opts.fail);
      if (opts.complete) o2.complete = wrap(opts.complete);
      pendingWx = true;
      try { return orig.call(wx, o2); } finally { pendingWx = false; }
    };
  }

  // wx 可能在脚本加载后才注入，做有限次兜底轮询
  function tryHookWx() {
    if (window.wx && typeof window.wx.request === 'function') hookWxRequest();
  }
  tryHookWx();
  var wxRetry = 0;
  var wxTimer = setInterval(function () {
    wxRetry++;
    if (window.wx && typeof window.wx.request === 'function' && !window.wx.request.__dbgHooked) hookWxRequest();
    if (wxRetry >= 20 || (window.wx && window.wx.request && window.wx.request.__dbgHooked)) clearInterval(wxTimer);
  }, 300);

  // ── 初始状态 + 同源 storage 事件驱动（设置页开关切换时实时生效，无需刷新） ──
  if (isEnabled()) enable();

  window.addEventListener('storage', function (e) {
    if (e.key !== '__game_debug__') return;
    if (e.newValue === '1') enable();
    else disable();
  });

  console.log('[DebugPanel] 已加载。开启：设置页「游戏窗口调试」开关 / URL ?debug=1。');
})();
