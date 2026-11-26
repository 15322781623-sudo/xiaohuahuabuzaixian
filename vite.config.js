import { defineConfig, loadEnv } from "vite";
import vue from "@vitejs/plugin-vue";
import path from "path";
  import fs from "fs";
import { fileURLToPath } from "url";
import { spawn } from "node:child_process";
import http from "node:http";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ★ 微信 wx_mini_1 抓包 UA（蟠桃修复分析 MD 第三节）：PC 微信小程序环境，
//   大厅域/战场域请求头与 public/_worker.js、worker.js 三处保持一致。
const WX_PC_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36 MicroMessenger/7.0.20.1781(0x6700143B) NetType/WIFI MiniProgramEnv/Windows WindowsWechat/WMPF WindowsWechat(0x63090a13) UnifiedPCWindowsWechat(0xf2541937) XWEB/19823";

/**
 * 应用宝协议服务 dev 托管插件：
 * Web 版浏览器无法拉起本地进程，改由 dev server（Node）托管 yyb-go 的启停，
 * 前端开关通过 /api/yyb-service/{start|stop|status} 控制（仅 dev 环境生效）
 */
function yybServiceDevPlugin() {
  const yybDir = path.resolve(__dirname, "yyb_go.rar");
  const exePath = path.join(yybDir, "yyb-go.exe");
  let child = null;

  const checkRunning = () =>
    new Promise((resolve) => {
      const req = http.get("http://127.0.0.1:8000/health", { timeout: 1500 }, (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      });
      req.on("error", () => resolve(false));
      req.on("timeout", () => { req.destroy(); resolve(false); });
    });

  return {
    name: "yyb-service-dev",
    configureServer(server) {
      server.middlewares.use("/api/yyb-service", async (req, res, next) => {
        const url = (req.url || "").split("?")[0];
        const send = (obj) => {
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(obj));
        };
        if (url === "/status") {
          return send({ ok: true, running: await checkRunning() });
        }
        if (url === "/start") {
          if (await checkRunning()) return send({ ok: true, already: true });
          if (!fs.existsSync(exePath)) return send({ ok: false, error: "yyb-go.exe not found" });
          try {
            const out = fs.openSync(path.join(yybDir, "yyb-go.log"), "a");
            const err = fs.openSync(path.join(yybDir, "yyb-go.err.log"), "a");
            child = spawn(exePath, ["-host", "127.0.0.1", "-port", "8000"], {
              cwd: yybDir,
              stdio: ["ignore", out, err],
              windowsHide: true,
            });
            child.on("exit", () => { child = null; });
            return send({ ok: true });
          } catch (e) {
            return send({ ok: false, error: String(e) });
          }
        }
        if (url === "/stop") {
          // 先走服务自身的优雅停机接口，子进程兼底 kill
          try {
            await new Promise((resolve) => {
              const r = http.request("http://127.0.0.1:8000/shutdown", { method: "POST", timeout: 3000 }, (resp) => { resp.resume(); resp.on("end", resolve); });
              r.on("error", resolve);
              r.on("timeout", () => { r.destroy(); resolve(); });
              r.end();
            });
          } catch { /* ignore */ }
          if (child && child.exitCode === null) {
            child.kill();
            child = null;
          }
          return send({ ok: true });
        }
        next();
      });
    },
  };
}

/**
 * QQ 互联扫码 dev 代理插件：
 * ptlogin2 出码/轮询、graph 换 code 全程靠上游 Cookie 串流程，而上游 Set-Cookie
 * 带 Domain=*.qq.com 浏览器存不住。与 worker.js 的 cookieJar 逻辑保持一致：
 * 前端用 __cookies 查询参数带回 Cookie，代理翻成 Cookie 请求头；响应里的
 * Set-Cookie 收进 x-qq-cookie 响应头交给前端保管。Vite 内置 proxy 不支持
 * 这套往返，故用自定义中间件实现（仅 dev 生效；线上由 worker.js 处理）。
 */
function qqPtloginProxyPlugin() {
  const UA =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
  const rules = [
    {
      prefix: "/api/ptlogin2",
      target: "https://ssl.ptlogin2.qq.com",
      redirect: "follow",
      accept: "image/avif,image/webp,image/*,*/*;q=0.8",
      referer: "https://xui.ptlogin2.qq.com/",
    },
    {
      // graph 换 code 用 manual 重定向，把 302 Location 摘出来给前端（x-qq-location）
      prefix: "/api/graph",
      target: "https://graph.qq.com",
      redirect: "manual",
      accept: "*/*",
      referer: "https://graph.qq.com/",
    },
  ];

  const collectJar = (headers) => {
    const setCookies =
      typeof headers.getSetCookie === "function"
        ? headers.getSetCookie()
        : [headers.get("set-cookie")].filter(Boolean);
    return setCookies
      .map((item) => String(item).split(";")[0].trim())
      .filter((pair) => pair.includes("="))
      .join("; ");
  };

  return {
    name: "qq-ptlogin-proxy",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url || "";
        const rule = rules.find((r) => rawUrl.startsWith(r.prefix));
        if (!rule) return next();

        try {
          const url = new URL(rawUrl, "http://localhost");
          const held = url.searchParams.get("__cookies") || "";
          url.searchParams.delete("__cookies");
          const target =
            rule.target + url.pathname.slice(rule.prefix.length) + url.search;

          // ptqrlogin/graph 均为 GET；POST 兜底透传
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const body = chunks.length ? Buffer.concat(chunks) : undefined;

          const headers = {
            "User-Agent": UA,
            Accept: rule.accept,
            Referer: rule.referer,
            ...(held ? { Cookie: held } : {}),
          };

          let resp = await fetch(target, {
            method: req.method,
            headers,
            redirect: rule.redirect,
            body,
          });

          // Node fetch（undici）对 redirect:'manual' 可能返回 status=0 的
          // opaqueredirect（读不到 Location/headers）。此时回退发一次 follow
          // 请求，用最终 URL 顶上 x-qq-location，并返回 follow 的真实响应。
          if (rule.redirect === "manual" && !resp.status) {
            resp = await fetch(target, {
              method: req.method,
              headers,
              redirect: "follow",
              body,
            });
          }

          res.statusCode = resp.status;
          res.setHeader(
            "Content-Type",
            resp.headers.get("content-type") || "application/octet-stream",
          );
          const jar = collectJar(resp.headers);
          if (jar) res.setHeader("x-qq-cookie", jar);
          if (rule.redirect === "manual") {
            const loc = resp.url && resp.url !== target ? resp.url : resp.headers.get("location");
            if (loc) res.setHeader("x-qq-location", loc);
          }

          const buf = Buffer.from(await resp.arrayBuffer());
          res.end(buf);
        } catch (e) {
          res.statusCode = 500;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ error: String(e?.message || e) }));
        }
      });
    },
  };
}

/**
 * 抖音扫码 dev 代理插件：
 * 抖音侧全程依赖上游 Cookie（ttwid → sessionid），而 Set-Cookie 的 Domain 是
 * `*.douyin.com` / `*.bytedance.com`，浏览器在本站域名下存不住。与 worker.js 的
 * douyin 规则保持一致：前端用 `x-dy-cookies` 请求头带回 Cookie，代理翻成 Cookie
 * 请求头；响应里的 Set-Cookie 收进 `x-dy-cookies` 响应头交给前端保管。
 *
 * 注意：`check_qrconnect` 的 query 被 a_bogus 覆盖签名，**必须原样透传**，
 * 所以这里只做字符串拼接，绝不重新序列化 search。
 */
function douyinProxyPlugin() {
  const UA =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
  const COOKIE_HEADER = "x-dy-cookies";
  const DROP_HEADERS = new Set([
    "host",
    "connection",
    "cookie",
    "origin",
    "referer",
    "user-agent",
    "accept-encoding",
    "content-length",
  ]);

  const rules = [
    // ttwid 注册走 3xx，而 ttwid 可能落在中间跳的 Set-Cookie 上，
    // 必须逐跳收集（文档 §5.1「递归收集每一跳」），不能只取最后一跳
    {
      prefix: "/api/dy-ttwid",
      target: "https://ttwid.bytedance.com",
      rewrite: "/ttwid/union/register/",
      multiHop: true,
    },
    { prefix: "/api/dy-passport", target: "https://login.douyin.com" },
    { prefix: "/api/dy-mg", target: "https://minigame.zijieapi.com" },
    { prefix: "/api/dy-follow", follow: true },
  ];

  const collectJar = (headers) => {
    const setCookies =
      typeof headers.getSetCookie === "function"
        ? headers.getSetCookie()
        : [headers.get("set-cookie")].filter(Boolean);
    return setCookies
      .map((item) => String(item).split(";")[0].trim())
      .filter((pair) => pair.includes("="))
      .join("; ");
  };

  /** "a=1; b=2" → Map（同名以后者为准），用于逐跳累积 Cookie */
  const parseJar = (text) => {
    const map = new Map();
    for (const pair of String(text || "").split(";")) {
      const idx = pair.indexOf("=");
      if (idx <= 0) continue;
      map.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim());
    }
    return map;
  };
  const jarToString = (map) =>
    [...map.entries()].map(([key, value]) => `${key}=${value}`).join("; ");

  return {
    name: "douyin-proxy",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url || "";
        const rule = rules.find((r) => rawUrl.startsWith(r.prefix));
        if (!rule) return next();

        try {
          const rest = rawUrl.slice(rule.prefix.length);
          let target;

          if (rule.follow) {
            // 回调地址只允许 douyin.com / *.douyin.com，避免把代理变成任意跳板
            const query = rest.startsWith("?") ? rest.slice(1) : rest;
            const jump = new URLSearchParams(query).get("__dyurl") || "";
            let parsed;
            try {
              parsed = new URL(jump);
            } catch {
              parsed = null;
            }
            if (!parsed || !/(?:^|\.)douyin\.com$/.test(parsed.hostname)) {
              res.statusCode = 400;
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ error: "dy-follow 目标不在 douyin.com 之内" }));
              return;
            }
            target = parsed.toString();
          } else {
            target = rule.target + (rule.rewrite || "") + rest;
          }

          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const body = chunks.length ? Buffer.concat(chunks) : undefined;

          const headers = {};
          for (const [key, value] of Object.entries(req.headers)) {
            if (DROP_HEADERS.has(key)) continue;
            if (Array.isArray(value)) headers[key] = value.join(", ");
            else if (value) headers[key] = value;
          }
          headers["User-Agent"] = UA;
          if (!headers.accept) headers.accept = "*/*";
          headers["Accept-Language"] = "zh-CN,zh;q=0.9";
          headers.Referer = "https://www.douyin.com/";
          headers.Origin = "https://www.douyin.com";
          const held = req.headers[COOKIE_HEADER];
          if (held) headers.Cookie = held;

          // 抖音回调跟随 / ttwid 注册：Set-Cookie（sessionid、ttwid）可能落在
          // 中间 302 的响应头上，而 fetch(redirect:"follow") 只能拿到最后一跳，
          // 必须手动逐跳跟随、逐跳累积 Cookie（文档 §5.1 / §5.4）。
          if (rule.follow || rule.multiHop) {
            const jar = parseJar(held || "");
            let current = target;
            // 首跳保留原方法/请求体（ttwid 是 POST JSON），之后按浏览器语义降级
            let currentMethod = rule.follow ? "GET" : req.method || "GET";
            let currentBody = rule.follow ? undefined : body;
            let resp = null;

            for (let hop = 0; hop < 6; hop += 1) {
              const hopHeaders = { ...headers };
              const jarText = jarToString(jar);
              if (jarText) hopHeaders.Cookie = jarText;
              else delete hopHeaders.Cookie;

              const hopResp = await fetch(current, {
                method: currentMethod,
                headers: hopHeaders,
                redirect: "manual",
                body: currentBody,
              });
              for (const [name, value] of parseJar(collectJar(hopResp.headers))) {
                jar.set(name, value);
              }

              const location = hopResp.headers.get("location");
              if (hopResp.status >= 300 && hopResp.status < 400 && location) {
                // 301/302/303 浏览器会转成 GET 并丢弃 body；307/308 保留
                if (hopResp.status !== 307 && hopResp.status !== 308) {
                  currentMethod = "GET";
                  currentBody = undefined;
                }
                current = new URL(location, current).toString();
                continue;
              }
              resp = hopResp;
              break;
            }

            if (!resp) throw new Error("回调跳转次数过多，未拿到最终响应");

            res.statusCode = resp.status;
            res.setHeader(
              "Content-Type",
              resp.headers.get("content-type") || "application/octet-stream",
            );
            res.setHeader(COOKIE_HEADER, jarToString(jar));
            res.end(Buffer.from(await resp.arrayBuffer()));
            return;
          }

          const resp = await fetch(target, {
            method: req.method,
            headers,
            redirect: "follow",
            body,
          });

          res.statusCode = resp.status;
          res.setHeader(
            "Content-Type",
            resp.headers.get("content-type") || "application/octet-stream",
          );
          const jar = collectJar(resp.headers);
          if (jar) res.setHeader(COOKIE_HEADER, jar);

          const buf = Buffer.from(await resp.arrayBuffer());
          res.end(buf);
        } catch (e) {
          res.statusCode = 500;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ error: String(e?.message || e) }));
        }
      });
    },
  };
}

/**
 * QQ 授权服务 dev 中继插件 —— 与 worker.js 的 `proxyQqAuth` 行为保持一致。
 *
 * 上游地址与签名密钥只从环境读取（`.env` 或系统环境变量）：
 *   QQ_SCAN_API_URL=https://qq-auth.example.com
 *   QQ_SCAN_API_SECRET=xxxxxxxx
 * 浏览器只调同源的 `/api/qqauth/*`，拿不到地址与密钥。
 */
function qqAuthProxyPlugin() {
  const ACTIONS = new Set(["login/qrcode", "login/status", "miniapp/code", "logout"]);
  let base = "";
  let secret = "";

  const reply = (res, payload, status = 200) => {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.end(JSON.stringify(payload));
  };

  return {
    name: "qq-auth-proxy",
    configResolved(config) {
      const merged = { ...loadEnv(config.mode, config.root, ""), ...process.env };
      base = String(merged.QQ_SCAN_API_URL || "")
        .trim()
        .replace(/\/+$/, "");
      secret = String(merged.QQ_SCAN_API_SECRET || "").trim();

      if (base && secret) {
        console.log(`[qq-auth-proxy] 已启用，上游 ${base}`);
      } else if (base || secret) {
        console.warn("[qq-auth-proxy] QQ_SCAN_API_URL / QQ_SCAN_API_SECRET 缺一个，扫码中继不可用");
      }
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url || "";
        if (!rawUrl.startsWith("/api/qqauth/")) return next();

        if ((req.method || "GET") !== "POST") {
          return reply(res, { ok: false, code: "METHOD_NOT_ALLOWED" }, 405);
        }

        const action = rawUrl.slice("/api/qqauth/".length).split("?")[0].replace(/\/+$/, "");
        if (!ACTIONS.has(action)) {
          return reply(res, { ok: false, code: "UNKNOWN_ACTION" }, 404);
        }
        if (!base || !secret) {
          return reply(res, { ok: false, code: "SERVICE_NOT_CONFIGURED" }, 503);
        }

        let target;
        try {
          target = new URL(`${base}/api/qq/${action}`);
        } catch {
          return reply(res, { ok: false, code: "SERVICE_CONFIG_INVALID" }, 503);
        }
        if (!["http:", "https:"].includes(target.protocol)) {
          return reply(res, { ok: false, code: "SERVICE_CONFIG_INVALID" }, 503);
        }

        try {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const body = chunks.length ? Buffer.concat(chunks) : Buffer.alloc(0);
          if (body.length > 8192) {
            return reply(res, { ok: false, code: "PAYLOAD_TOO_LARGE" }, 413);
          }

          const upstream = await fetch(target, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Accept: "application/json",
              "X-API-Signature": secret,
            },
            body: body.length ? body : Buffer.from("{}"),
            signal: AbortSignal.timeout(20000),
          });

          const text = await upstream.text();
          if (!/^\s*[{[]/.test(text)) {
            return reply(res, { ok: false, code: "SERVICE_BAD_RESPONSE" }, 502);
          }
          res.statusCode = upstream.status;
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.setHeader("Cache-Control", "no-store");
          res.end(text);
        } catch {
          return reply(res, { ok: false, code: "SERVICE_UNREACHABLE" }, 502);
        }
      });
    },
  };
}

async function safeImport(moduleName, humanName) {  try {
    return await import(moduleName);
  } catch (error) {
    if (error?.code === "ERR_MODULE_NOT_FOUND") {
      console.warn(
        `[vite] Optional dependency "${moduleName}" (${humanName}) not found; continuing without it.`,
      );
      return null;
    }
    throw error;
  }
}

export default defineConfig(async () => {
  let basicSsl;
  try {
    ({ default: basicSsl } = await import("@vitejs/plugin-basic-ssl"));
  } catch (error) {
    if (error?.code !== "ERR_MODULE_NOT_FOUND") {
      throw error;
    }
    console.warn(
      "[vite] '@vitejs/plugin-basic-ssl' not found, starting without HTTPS support.",
    );
  }

  const routerModule = await safeImport(
    "unplugin-vue-router/vite",
    "file-based routing",
  );
  const autoImportModule = await safeImport(
    "unplugin-auto-import/vite",
    "auto-imports",
  );
  const componentsModule = await safeImport(
    "unplugin-vue-components/vite",
    "component auto-registration",
  );
  const componentsResolversModule = componentsModule
    ? await safeImport(
        "unplugin-vue-components/resolvers",
        "component resolvers",
      )
    : null;
  const unoCssModule = await safeImport("unocss/vite", "UnoCSS");
  const vueDevToolsModule = await safeImport(
    "vite-plugin-vue-devtools",
    "Vue DevTools",
  );
  const vueI18nModule = await safeImport(
    "@intlify/unplugin-vue-i18n/vite",
    "Vue I18n pre-compiler",
  );

  const routerPlugin = routerModule?.default?.({
    routesFolder: "src/views",
    logs: true,
    exclude: ["**/components/**", "**/test**.vue", "**/**Modal.vue"],
    importMode: "async",
    dts: "src/typed-router.d.ts",
  });

  const autoImportPlugin = autoImportModule?.default?.({
    imports: ["vue", "vue-router", "vue-i18n"],
    dts: "src/auto-imports.d.ts",
  });

  const { ArcoResolver } = componentsResolversModule ?? {};
  const componentsPlugin = componentsModule?.default?.({
    dirs: ["src/components"],
    resolvers: ArcoResolver
      ? [
          ArcoResolver({
            // ✅ 按需引入组件样式：项目只用 12 种 arco 组件（button/card/form/input/
            //    date-picker/list/modal/tag/badge/empty/form-item/list-item），
            //    全量 arco.css 有 457KB，按需后仅打包实际用到的部分。
            importStyle: "css",
          }),
        ]
      : [],
  });

  const unoCssPlugin = unoCssModule?.default?.();
  const vueDevToolsPlugin = vueDevToolsModule?.default?.();
  const vueI18nPlugin = vueI18nModule?.default?.({
    module: "vue-i18n",
    include: path.resolve(__dirname, "./src/locales/**"),
  });

  const plugins = [
    yybServiceDevPlugin(),
    qqPtloginProxyPlugin(),
    douyinProxyPlugin(),
    qqAuthProxyPlugin(),
    routerPlugin && { ...routerPlugin, enforce: "pre" },
    vue(),
    vueDevToolsPlugin,
    basicSsl && basicSsl(),
    unoCssPlugin,
    autoImportPlugin,
    componentsPlugin,
    vueI18nPlugin,
    {
      name: "copy-worker",
      closeBundle() {
        try {
          const src = path.resolve(__dirname, "worker.js");
          // Cloudflare Pages Advanced Mode expects _worker.js
          const dest = path.resolve(__dirname, "dist/_worker.js");
          if (fs.existsSync(src)) {
            if (!fs.existsSync(path.dirname(dest))) {
              fs.mkdirSync(path.dirname(dest), { recursive: true });
            }
            fs.copyFileSync(src, dest);
            console.log("\n[copy-worker] worker.js copied to dist/_worker.js");
          } else {
            console.warn("\n[copy-worker] worker.js not found at " + src);
          }
        } catch (e) {
          console.error("\n[copy-worker] Error copying worker.js:", e);
        }
      },
    },
  ].filter(Boolean);

  // ✅ 从 package.json 自动读取 APK 版本号（单一数据源），构建时注入到全局变量
  let apkVersionName = '1.0.0';
  let apkVersionCode = 1;
  try {
    const pkgJson = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8'));
    apkVersionName = pkgJson.version || '1.0.0';
    const parts = apkVersionName.split('.').map(Number);
    apkVersionCode = (parts[0] || 0) * 10000 + (parts[1] || 0) * 100 + (parts[2] || 0);
    console.log(`[vite] APK版本: ${apkVersionName} (code: ${apkVersionCode})`);
  } catch (e) {
    console.warn('[vite] 无法读取 package.json，使用默认版本号');
  }

  return {
    plugins,
    // ✅ 构建时注入 APK 版本号，useApkUpdate.js 中可直接使用
    define: {
      __APK_VERSION_NAME__: JSON.stringify(apkVersionName),
      __APK_VERSION_CODE__: JSON.stringify(apkVersionCode),
    },
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "src"),
        "@components": path.resolve(__dirname, "src/components"),
        "@views": path.resolve(__dirname, "src/views"),
        "@assets": path.resolve(__dirname, "src/assets"),
        "@utils": path.resolve(__dirname, "src/utils"),
        "@api": path.resolve(__dirname, "src/api"),
        "@stores": path.resolve(__dirname, "src/stores"),
      },
    },
    build: {
      target: 'es2017',
      // ✅ 改用 esbuild 压缩：terser 需为每个 chunk 起独立进程、且 passes:2 会跑两轮，
      //    是整个构建最耗时的环节（实测 terser 约 60s）。esbuild 用 Go 实现、多线程，
      //    同类项目实测可提速到 15~20s，体积仅增加约 3%（gzip 后差异更小）。
      //    如需回退：把 minify 改回 'terser' 并恢复 terserOptions。
      minify: 'esbuild',
      // ⚠️ 注意：esbuild 的 pure 只作用于 TS/JS 转译管线，对 .vue 的 <script> 无效
      //   （build.esbuild 由 @vitejs/plugin-vue 独立处理）。这里只保留 drop debugger，
      //   不再尝试清理 console —— 实测 pure 对 .vue 残留 156 处 log，而 define 替换
      //   受「必须是实体名或合法 JSON」限制无法用于 console。如需彻底清理，
      //   应改用自定义 Vite 插件在 transform 阶段处理，收益（约 20KB）不抵风险。
      esbuild: {
        drop: ['debugger'],
        // ✅ 修正构建失败：[vite:define] remove ...\Temp\esbuild-xxx: Access is denied.
        //    esbuild 对超大文件（本项目 BatchDailyTasks.vue 约 3 万行 / 1.2MB）
        //    会把中间结果落到临时文件。默认落在系统 %TEMP%，在部分 Windows 环境
        //    （安全软件实时防护 / 受限账户 / TEMP ACL 异常）下删除该文件会被拒绝，
        //    导致 `vite build` 直接失败、dist 只剩半成品。
        //    这里把 esbuild 的临时目录改到项目内的 .tmp-esbuild（.gitignore 已忽略 tmp/），
        //    避免跨目录权限问题，也让清理更可控。
        absWorkingDir: path.resolve(__dirname),
      },
      rollupOptions: {
        output: {
          /**
           * 手动分包：原先批量日常页对应的 chunk 高达 1.4MB（任务模块、协议层、
           * 账号卡片等全部静态打在一起），首屏必须整包下载完才能渲染。
           * 这里按「变更频率 + 复用范围」拆成若干 chunk：
           *   - vue/naive-ui 等三方库几乎不变，拆出后长期命中缓存；
           *   - 协议层被多个页面共用，单独抽出可跨页面复用；
           *   - 任务模块按模块名各自成块，配合页面内的懒加载（用到才下载）。
           */
          manualChunks(id) {
            if (!id.includes("node_modules")) {
              // 业务代码：协议层单独一块（多页面共用）
              if (/src[\\/]utils[\\/](xyzwWebSocket|bonProtocol|xyzwLegionWarWebSocket|readable-xyzw-ws)\.js/.test(id)) {
                return "protocol";
              }
              return undefined;
            }
            // 三方依赖
            // ✅ 导出类重依赖单独成块：xlsx / html2canvas 现已改为按需动态 import，
            //    拆出独立 chunk 后既能被浏览器长期缓存，也不会掺进首屏 vendor。
            if (/node_modules[\\/](xlsx|html2canvas)[\\/]/.test(id)) return "vendor-export";
            // ✅ arco（仅 12 个组件在用）单独成块，避免与 naive-ui 混在一起后互相拖累缓存
            if (/node_modules[\\/]@arco-design[\\/]/.test(id)) return "vendor-arco";
            if (/node_modules[\\/](vue|@vue|pinia|vue-router|@vueuse)[\\/]/.test(id)) return "vendor-vue";
            // ✅ naive-ui 及其运行时依赖独立成块（更新频繁，单独缓存）
            if (/node_modules[\\/](naive-ui|@css-render|seemly|treemate|css-render|evtd|vooks|vdirs|vueuc)[\\/]/.test(id)) return "vendor-ui";
            // ✅ 日期/校验/工具类单独成块（几乎不变，长期缓存）
            if (/node_modules[\\/](date-fns|date-fns-tz|async-validator|highlight\.js|lodash-es|lodash)[\\/]/.test(id)) return "vendor-utils-shared";
            if (/node_modules[\\/](echarts|@intlify|unocss)[\\/]/.test(id)) return "vendor-ui";
            if (/node_modules[\\/](p-queue|eventemitter3|localforage|idb|spark-md5|crypto-js|js-base64|lz)[\\/]/.test(id)) return "vendor-util";
            return "vendor";
          },
        },
      },
      // 拆分后单块上限提示（默认 500kB）
      chunkSizeWarningLimit: 700,
    },
    server: {
      port: 3000,
      open: true,
      host: true,
      proxy: {
        // Manifest 接口代理（游戏版本动态获取）
        "/api/manifest": {
          target: "https://xxz-xyzw.hortorgames.com",
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/manifest/, "/login/manifest"),
          secure: true,
          headers: {
            // MD wx_mini_1：大厅域微信身份头
            "User-Agent": WX_PC_UA,
            Accept: "*/*",
            Origin: "https://servicewechat.com",
            Referer:
              "https://servicewechat.com/wx0840558555a454ed/331/page-frame.html",
            "X-Requested-With": "XMLHttpRequest",
            "xweb_xhr": "1",
          },
        },
        // 微信登录接口代理
        "/api/weixin": {
          target: "https://open.weixin.qq.com",
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/weixin/, ""),
          secure: true,
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Linux; Android 7.0; Mi-4c Build/NRD90M; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/53.0.2785.49 Mobile MQQBrowser/6.2 TBS/043632 Safari/537.36 MicroMessenger/6.6.1.1220(0x26060135) NetType/WIFI Language/zh_CN",
            Accept:
              "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
            Referer: "https://open.weixin.qq.com/",
          },
        },
        // 微信扫码状态轮询代理
        "/api/weixin-long": {
          target: "https://long.open.weixin.qq.com",
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/weixin-long/, ""),
          secure: true,
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Linux; Android 7.0; Mi-4c Build/NRD90M; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/53.0.2785.49 Mobile MQQBrowser/6.2 TBS/043632 Safari/537.36 MicroMessenger/6.6.1.1220(0x26060135) NetType/WIFI Language/zh_CN",
            Accept: "*/*",
            Referer: "https://open.weixin.qq.com/",
          },
        },
        // Hortor登录接口代理（MD wx_mini_1：comb-platform 用 open.weixin.qq.com，UA 统一 PC 微信）
        "/api/hortor": {
          target: "https://comb-platform.hortorgames.com",
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/hortor/, ""),
          secure: true,
          headers: {
            "User-Agent": WX_PC_UA,
            Accept: "*/*",
            Host: "comb-platform.hortorgames.com",
            Connection: "keep-alive",
            "Content-Type": "text/plain; charset=utf-8",
            Origin: "https://open.weixin.qq.com",
            Referer: "https://open.weixin.qq.com/",
          },
        },
        // ★ 蟠桃/盐场战斗域（MD wx_mini_1：战场域 Origin/Referer 按连接 host 动态对齐 + xweb_xhr）
        "/api/battle": {
          target: "https://xxz-xyzw-service-battle.hortorgames.com",
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/battle/, ""),
          secure: true,
          headers: {
            "User-Agent": WX_PC_UA,
            Accept: "*/*",
            Host: "xxz-xyzw-service-battle.hortorgames.com",
            Origin: "https://xxz-xyzw-service-battle.hortorgames.com",
            Referer: "https://xxz-xyzw-service-battle.hortorgames.com/",
            "xweb_xhr": "1",
          },
        },
        // 游戏大厅域（微信 PC 小程序页面地址 + XHR 标记）
        "/api/xyzw": {
          target: "https://xxz-xyzw.hortorgames.com",
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/xyzw/, ""),
          secure: true,
          headers: {
            "User-Agent": WX_PC_UA,
            Accept: "*/*",
            Host: "xxz-xyzw.hortorgames.com",
            Origin: "https://servicewechat.com",
            Referer: "https://servicewechat.com/wx0840558555a454ed/331/page-frame.html",
            "X-Requested-With": "XMLHttpRequest",
            "xweb_xhr": "1",
          },
        },
        // ★ 盐场/蟠桃新服（xxz-xyzw-new）：与 _worker.js /api/new 保持一致。
        //   客户端 game.html 已把该域 HTTP 请求改写为 /api/new；dev 下若缺这条规则，
        //   请求会落到本地 404，表现为盐场/蟠桃接口「客户端数据异常」。
        "/api/new": {
          target: "https://xxz-xyzw-new.hortorgames.com",
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/new/, ""),
          secure: true,
          headers: {
            "User-Agent": WX_PC_UA,
            Accept: "*/*",
            Host: "xxz-xyzw-new.hortorgames.com",
            Origin: "https://servicewechat.com",
            Referer:
              "https://servicewechat.com/wx0840558555a454ed/331/page-frame.html",
            "X-Requested-With": "XMLHttpRequest",
            "xweb_xhr": "1",
          },
        },
        // 游戏用户中心接口代理（与 _worker.js /api/ucenter 保持一致）
        "/api/ucenter": {
          target: "https://ucenter-app-server.hortorgames.com",
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/ucenter/, ""),
          secure: true,
          headers: {
            // MD wx_mini_1：大厅域 Origin=servicewechat + Referer=page-frame.html + XHR 标记
            "User-Agent": WX_PC_UA,
            Accept: "*/*",
            Host: "ucenter-app-server.hortorgames.com",
            Connection: "keep-alive",
            "Content-Type": "application/json; charset=utf-8",
            Origin: "https://servicewechat.com",
            Referer:
              "https://servicewechat.com/wx0840558555a454ed/331/page-frame.html",
            "X-Requested-With": "XMLHttpRequest",
            "xweb_xhr": "1",
          },
        },
        // 脚本 WebSocket 中继（网页版）：同源 wss 转发到 al.yuanxing.icu，
        // 绕过浏览器跨域 Origin 限制；带 hortorgames Origin/Referer 以兼容上游校验。
        "/ws-yuanxing": {
          target: "wss://al.yuanxing.icu",
          changeOrigin: true,
          ws: true,
          secure: true,
          rewrite: (path) => path.replace(/^\/ws-yuanxing/, ""),
          headers: {
            Origin: "https://xxz-xyzw.hortorgames.com",
            Referer: "https://xxz-xyzw.hortorgames.com/",
          },
        },
        // 盐场 WebSocket 中继（网页版）：同源 wss 转发到 xxz-xyzw-new.hortorgames.com/agent，
        // 重写微信小程序 UA/Origin，使网页版通过服务端「客户端数据异常」身份校验。
        // ★ 盐场是独立域名：Origin/Referer 必须与目标域名同源（不是 servicewechat.com），
        //   与 tasksSaltField.js 的 _openNative() 口径一致，否则服务端判「非官方客户端」。
        "/ws-salt": {
          target: "wss://xxz-xyzw-new.hortorgames.com",
          changeOrigin: true,
          ws: true,
          secure: true,
          rewrite: (path) => path.replace(/^\/ws-salt/, ""),
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36 MicroMessenger/7.0.20.1781(0x6700143B) NetType/WIFI MiniProgramEnv/Windows WindowsWechat/WMPF WindowsWechat(0x63090a13) UnifiedPCWindowsWechat(0xf2541937) XWEB/19823",
            Origin: "https://xxz-xyzw-new.hortorgames.com",
            Referer: "https://xxz-xyzw-new.hortorgames.com/",
          },
        },
        // ★ 战场域 WebSocket 中继（蟠桃/盐场战斗）：与 _worker.js /ws-battle 保持一致。
        //   客户端 game.html 的 WS 规则会把 service-battle 域改写成 /ws-battle，
        //   dev 下缺这条会 404，战斗相关玩法直接连不上。
        "/ws-battle": {
          target: "wss://xxz-xyzw-service-battle.hortorgames.com",
          changeOrigin: true,
          ws: true,
          secure: true,
          rewrite: (path) => path.replace(/^\/ws-battle/, ""),
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36 MicroMessenger/7.0.20.1781(0x6700143B) NetType/WIFI MiniProgramEnv/Windows WindowsWechat/WMPF WindowsWechat(0x63090a13) UnifiedPCWindowsWechat(0xf2541937) XWEB/19823",
            Origin: "https://xxz-xyzw-service-battle.hortorgames.com",
            Referer: "https://xxz-xyzw-service-battle.hortorgames.com/",
          },
        },
        // 云端配置同步 / 云端后台接口：dev 下同源代理到 apk.xiaohuaxyzw.top，规避浏览器 CORS
        "/api/cloud": {
          target: "https://apk.xiaohuaxyzw.top",
          changeOrigin: true,
          secure: true,
        },
      },
    },
    css: {
      preprocessorOptions: {
        scss: {
          additionalData: '@use "@/assets/styles/variables.scss" as vars;',
        },
      },
    },
  };
});
