import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import path from "path";
  import fs from "fs";
import { fileURLToPath } from "url";
import { spawn } from "node:child_process";
import http from "node:http";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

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

async function safeImport(moduleName, humanName) {
  try {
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
            importStyle: false,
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
      minify: 'terser',
      terserOptions: {
        compress: {
          // drop_console: true,   // 移除 console.log - ❌ 临时禁用以调试版本号注入
          drop_debugger: true,  // 移除 debugger
          // pure_funcs: ['console.log', 'console.info'], // 额外清除
          passes: 2,            // 多轮压缩优化
        },
        mangle: {
          toplevel: true,       // 混淆顶层变量名
          safari10: true,
        },
        output: {
          comments: false,      // 移除注释
        },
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
            if (/node_modules[\\/](vue|@vue|pinia|vue-router|@vueuse)[\\/]/.test(id)) return "vendor-vue";
            if (/node_modules[\\/](naive-ui|@css-render|seemly|treemate|css-render|evtd|vooks|vdirs|date-fns|date-fns-tz|async-validator|highlight\.js|vueuc|lodash-es|lodash)[\\/]/.test(id)) return "vendor-ui";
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
        // Hortor登录接口代理
        "/api/hortor": {
          target: "https://comb-platform.hortorgames.com",
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/hortor/, ""),
          secure: true,
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Linux; Android 12; 23117RK66C Build/V417IR; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/95.0.4638.74 Mobile Safari/537.36",
            Accept: "*/*",
            Host: "comb-platform.hortorgames.com",
            Connection: "keep-alive",
            "Content-Type": "text/plain; charset=utf-8",
            Origin: "https://open.weixin.qq.com",
            Referer: "https://open.weixin.qq.com/",
          },
        },
        // 游戏用户中心接口代理（与 _worker.js /api/ucenter 保持一致）
        "/api/ucenter": {
          target: "https://ucenter-app-server.hortorgames.com",
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/ucenter/, ""),
          secure: true,
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Linux; Android 12; 22081212C Build/SKQ1.220303.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/136.0.7103.60 Mobile Safari/537.36",
            Accept: "*/*",
            Host: "ucenter-app-server.hortorgames.com",
            Connection: "keep-alive",
            "Content-Type": "application/json; charset=utf-8",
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
        "/ws-salt": {
          target: "wss://xxz-xyzw-new.hortorgames.com",
          changeOrigin: true,
          ws: true,
          secure: true,
          rewrite: (path) => path.replace(/^\/ws-salt/, ""),
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36 MicroMessenger/7.0.20.1781(0x6700143B) NetType/WIFI MiniProgramEnv/Windows WindowsWechat/WMPF WindowsWechat(0x63090a13) UnifiedPCWindowsWechat(0xf2541937) XWEB/19823",
            Origin: "https://servicewechat.com",
            Referer: "https://servicewechat.com/",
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
