/**
 * localStorage 容量诊断与自动清理
 *
 * 背景：浏览器 localStorage 配额约 5MB，本项目把 token、每日设置、任务执行记录、
 * 各类活动缓存都放这里，账号一多很容易写满。写满后 `setItem` 抛
 * QuotaExceededError，而「定时任务依赖验证」曾把它当成「localStorage 不可用」
 * 直接取消任务——实际上任务本体并不依赖存储写入，属于误判。
 *
 * 本模块只做两件事：
 *   1) listStorageUsage / getStorageUsageTop：列出各 key 占用，用于定位元凶；
 *   2) autoFreeStorage：按「可重建缓存 → 可裁剪记录」的优先级释放空间，
 *      **绝不动用户数据**（gameTokens / daily-settings:* / scheduledTasks /
 *      batchSettings / task-templates 等一律不碰）。
 */

/** 可安全重建的缓存键（删掉后功能会自行重新生成） */
const REBUILDABLE_KEYS = [
  "test", // 可用性探测残留
  "__game_sdk_selfcheck__", // 游戏窗口 SDK 自检上报
  "skinChallenge_activityCache", // 换皮挑战活动 ID 缓存
  "skinChallenge_negativeCache", // 换皮挑战负缓存
  "newSkinChallenge_negativeCache", // 新换皮挑战负缓存
  "xuanwu_act_prefix_cache", // 凤仪活动前缀缓存（下一次领取会重新推导）
  "summerWarOrder_actCache", // 暑期战令换皮活动周期缓存（换期或缺失时会重新探测）
];

/** 任务执行记录：只裁剪条数，不整体删除（用户仍能看到最近记录） */
const TRIM_TARGET_KEY = "taskExecutionRecords";
const TRIM_KEEP_RECORDS = 100;

/** localStorage 按 UTF-16 计费，每字符约 2 字节 */
export const storageBytes = (str) => (str ? str.length * 2 : 0);

/** 各 key 占用（降序） */
export const listStorageUsage = () => {
  const out = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;
      let val = "";
      try {
        val = localStorage.getItem(key) || "";
      } catch (e) {
        val = "";
      }
      out.push({ key, bytes: storageBytes(key) + storageBytes(val) });
    }
  } catch (e) {
    /* 存储完全不可访问时返回空列表 */
  }
  return out.sort((a, b) => b.bytes - a.bytes);
};

/** 占用最大的前 n 个 key，用于日志诊断 */
export const getStorageUsageTop = (n = 5) => listStorageUsage().slice(0, n);

/**
 * 释放空间：先删可重建缓存，再裁剪任务执行记录条数。
 * @returns {{ removed: string[], freedBytes: number }}
 */
export const autoFreeStorage = () => {
  const removed = [];
  let freedBytes = 0;

  // ① 可重建缓存：直接删除
  for (const key of REBUILDABLE_KEYS) {
    try {
      const val = localStorage.getItem(key);
      if (val === null) continue;
      freedBytes += storageBytes(key) + storageBytes(val);
      localStorage.removeItem(key);
      removed.push(key);
    } catch (e) {
      /* ignore */
    }
  }

  // ② 任务执行记录：只保留最近 N 条
  try {
    const raw = localStorage.getItem(TRIM_TARGET_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const records = Array.isArray(parsed)
        ? parsed
        : parsed && Array.isArray(parsed.records)
          ? parsed.records
          : null;
      if (records && records.length > TRIM_KEEP_RECORDS) {
        const before = storageBytes(raw);
        const kept = records.slice(-TRIM_KEEP_RECORDS);
        const next = Array.isArray(parsed)
          ? kept
          : { ...parsed, records: kept, totalRecords: kept.length };
        const json = JSON.stringify(next);
        localStorage.setItem(TRIM_TARGET_KEY, json);
        freedBytes += Math.max(0, before - storageBytes(json));
        removed.push(`${TRIM_TARGET_KEY}(裁剪至${TRIM_KEEP_RECORDS}条)`);
      }
    }
  } catch (e) {
    /* 裁剪失败不影响主流程 */
  }

  return { removed, freedBytes };
};

/** 字节数可读化 */
export const formatBytes = (bytes) => {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)}KB`;
  return `${(n / 1024 / 1024).toFixed(2)}MB`;
};

/** 是否为配额溢出（各浏览器 name / message 不一致，统一判断） */
export const isQuotaError = (err) => {
  if (!err) return false;
  const name = err.name || "";
  const msg = String(err.message || err);
  return (
    name === "QuotaExceededError" ||
    name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    /quota/i.test(msg) ||
    /exceeded/i.test(msg)
  );
};
