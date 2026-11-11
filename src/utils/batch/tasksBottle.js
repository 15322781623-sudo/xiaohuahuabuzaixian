/**
 * 罐子类任务
 * 包含: resetBottles, batchlingguanzi
 */

import { getModuleDelayCompat } from "@/utils/batch/delayManager";
import { isProxied } from "@/utils/proxyPool";

/**
 * 创建罐子类任务执行器
 * @param {object} deps - 依赖项
 * @returns {object} 任务函数集合
 */
export function createTasksBottle(deps) {
  const {
    selectedTokens,
    tokens,
    tokenStatus,
    isRunning,
    shouldStop,
    ensureConnection,
    releaseConnectionSlot,
    runStreaming,
    connectionQueue,
    batchSettings,
    tokenStore,
    addLog,
    message,
    currentRunningTokenId,
    getModuleDelay,
  } = deps;

  // 使用集中式延迟管理器（兼容新旧API）
  const _getModuleDelay = (moduleName) => {
    if (getModuleDelay) return getModuleDelay(moduleName);
    return getModuleDelayCompat(moduleName, batchSettings);
  };

  /**
   * 经代理时「建连后的第一条命令」容易被代理链路丢弃或服务器会话尚未就绪，
   * 表现为首个 bottlehelper_stop/start 10s 无响应、要等 1.5s 重试才成功。
   * 这里先用一条无害的 role_getroleinfo 做暖场（既是会话初始化，也让可能被
   * 丢弃的首帧落在这条请求上），失败无所谓——随后的罐子命令就是第二帧，稳定得多。
   * 仅代理链路需要；直连不做额外请求，避免无谓调用。
   */
  const warmupBottleConnection = async (tokenId) => {
    if (shouldStop.value) return;
    let proxied = false;
    try { proxied = isProxied(tokenId); } catch { proxied = false; }
    if (!proxied) return;
    try {
      await tokenStore.sendMessageWithPromise(tokenId, "role_getroleinfo", {}, 5000);
    } catch { /* 暖场失败不影响后续，罐子命令自身仍有重试 */ }
  };

  /**
   * 罐子专用：发送命令并对「请求超时」类瞬时错误自动重试。
   * 业务错误（如已重置过 / 状态不对）原样抛出；只对网络超时（WS 包未回 / 服务器慢）
   * 做最多 N 次退避重试，避免大批量账号因偶发抖动被整体判失败。
   * @param {string} tokenId
   * @param {string} command  命令名（如 bottlehelper_stop / start / claim）
   * @param {object} params   命令参数
   * @param {number} timeoutMs 单次超时
   * @param {number} maxRetries 重试次数（不含首次），默认 2
   * @param {string} [tokenName] 仅用于日志展示
   */
  const callBottleWithRetry = async (
    tokenId,
    command,
    params,
    timeoutMs,
    maxRetries = 2,
    tokenName = "",
  ) => {
    const RETRYABLE = /超时|超時|timeout|10000ms|3000ms|not received|未收到|无响应/i;
    let lastErr = null;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (shouldStop.value) throw new Error('任务已停止');
      try {
        return await tokenStore.sendMessageWithPromise(
          tokenId,
          command,
          params,
          timeoutMs,
        );
      } catch (err) {
        lastErr = err;
        const msg = err?.message || '';
        const isLast = attempt === maxRetries;
        // 仅对「请求超时」类瞬时错误重试；业务错误立刻终止（重试也是同样的业务结果）
        if (!RETRYABLE.test(msg) || isLast) throw err;
        const delayMs = 1500 + attempt * 700; // 1.5s → 2.2s → 2.9s
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `⏳ ${command} 请求超时${tokenName ? `(${tokenName})` : ""}，${(delayMs / 1000).toFixed(1)}s 后重试 (${attempt + 1}/${maxRetries})`,
          type: 'warning',
        });
        // 分段睡眠以便及时响应 shouldStop
        const step = 200;
        for (let waited = 0; waited < delayMs && !shouldStop.value; waited += step) {
          await new Promise((r) => setTimeout(r, step));
        }
      }
    }
    throw lastErr;
  };

  /**
   * 重置罐子
   */
  const resetBottles = async () => {
    if (selectedTokens.value.length === 0)
      return;

    isRunning.value = true;
    shouldStop.value = false;

    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    await runStreaming(selectedTokens.value, async (tokenId) => {
      if (shouldStop.value)
        return;

      tokenStatus.value[tokenId] = "running";

      const token = tokens.value.find((t) => t.id === tokenId);

      try {
        await ensureConnection(tokenId);
        // 代理链路：建连后先暖场一次，避免第一条 bottlehelper_stop 因首帧丢失而必超时
        await warmupBottleConnection(tokenId);

        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== 开始重置罐子: ${token.name} ===`,
          type: "info",
        });

        // Execute commands
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 停止计时...`,
          type: "info",
        });
        // ✅ 超时自动重试：免费代理或偶发抖动导致 WS 包未回时，不再整账号判失败
        await callBottleWithRetry(
          tokenId,
          "bottlehelper_stop",
          {},
          10000,
          2,
          token.name,
        );

        await new Promise((r) => setTimeout(r, _getModuleDelay('bottle')));

        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 开始计时...`,
          type: "info",
        });
        await callBottleWithRetry(
          tokenId,
          "bottlehelper_start",
          {},
          10000,
          2,
          token.name,
        );

        tokenStatus.value[tokenId] = "completed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== ${token.name} 重置完成 ===`,
          type: "success",
        });
      } catch (error) {
        console.error(error);
        tokenStatus.value[tokenId] = "failed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 重置失败: ${error.message}`,
          type: "error",
        });
      } finally {
        tokenStore.closeWebSocketConnection(tokenId);
        releaseConnectionSlot();
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 连接已关闭  (队列: ${connectionQueue.active}/${batchSettings.maxActive})`,
          type: "info",
        });
      }
    });

    isRunning.value = false;
    currentRunningTokenId.value = null;
    message.success("批量重置罐子结束");
  };

  /**
   * 一键领取盐罐
   */
  const batchlingguanzi = async () => {
    if (selectedTokens.value.length === 0)
      return;
    isRunning.value = true;
    shouldStop.value = false;

    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    await runStreaming(selectedTokens.value, async (tokenId) => {
      if (shouldStop.value)
        return;
      tokenStatus.value[tokenId] = "running";
      const token = tokens.value.find((t) => t.id === tokenId);
      try {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== 开始一键领取盐罐: ${token.name} ===`,
          type: "info",
        });
        await ensureConnection(tokenId);
        if (shouldStop.value)
          return;
        // 代理链路：建连后先暖场一次，避免第一条 bottlehelper_claim 因首帧丢失而必超时
        await warmupBottleConnection(tokenId);
        // ✅ claim 接口 3000ms 较短，免费代理场景更容易超时，同样加重试
        await callBottleWithRetry(
          tokenId,
          "bottlehelper_claim",
          {},
          3000,
          2,
          token.name,
        );
        await new Promise((r) => setTimeout(r, _getModuleDelay('bottle')));
        tokenStatus.value[tokenId] = "completed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== ${token.name} 领取盐罐已完成 ===`,
          type: "success",
        });
      } catch (error) {
        console.error(error);
        tokenStatus.value[tokenId] = "failed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 领取盐罐失败: ${error.message || "未知错误"}`,
          type: "error",
        });
      } finally {
        tokenStore.closeWebSocketConnection(tokenId);
        releaseConnectionSlot();
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 连接已关闭  (队列: ${connectionQueue.active}/${batchSettings.maxActive})`,
          type: "info",
        });
      }
    });
    isRunning.value = false;
    currentRunningTokenId.value = null;
    message.success("批量领取盐罐结束");
  };

  return {
    resetBottles,
    batchlingguanzi,
  };
}
