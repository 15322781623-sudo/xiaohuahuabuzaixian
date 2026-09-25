#!/usr/bin/env node

/**
 * 本地代理隧道服务（proxy-tunnel）dev 模式自动拉起
 * - 服务已在运行：直接跳过
 * - 否则后台静默启动（日志写入 scripts/proxy-tunnel.log）
 */

const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const http = require('http');

const PORT = 1810;
const logPath = path.join(__dirname, 'proxy-tunnel.log');
const servicePath = path.join(__dirname, 'proxy-tunnel.cjs');

function healthOk() {
  return new Promise((resolve) => {
    const req = http.get(
      { host: '127.0.0.1', port: PORT, path: '/health', timeout: 1200 },
      (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      }
    );
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.on('error', () => resolve(false));
  });
}

(async () => {
  if (await healthOk()) {
    console.log(`[proxy-tunnel] 隧道服务已在运行 (127.0.0.1:${PORT})`);
    return;
  }

  try {
    // 端口被其他程序占用时 spawn 会失败，快速探测一次
    const probe = spawnSync(
      'node',
      ['-e', `net.createServer().once('error',()=>process.exit(1)).once('listening',()=>{process.exit(0)}).listen(${PORT},'127.0.0.1')`],
      { timeout: 3000 }
    );
    if (probe.status !== 0) {
      console.log(`[proxy-tunnel] 端口 ${PORT} 被非本服务程序占用，跳过自动启动`);
      return;
    }

    const out = fs.openSync(logPath, 'a');
    const child = spawn(process.execPath, [servicePath], {
      cwd: path.dirname(servicePath),
      detached: true,
      stdio: ['ignore', out, out],
      windowsHide: true,
    });
    child.unref();

    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 400));
      if (await healthOk()) {
        console.log(`[proxy-tunnel] 隧道服务已自动启动 (127.0.0.1:${PORT})`);
        return;
      }
    }
    console.log('[proxy-tunnel] 隧道服务启动中，日志: ' + logPath);
  } catch (e) {
    console.log('[proxy-tunnel] 隧道服务启动失败: ' + (e && e.message));
  }
})();
