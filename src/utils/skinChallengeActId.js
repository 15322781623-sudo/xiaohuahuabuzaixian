/**
 * 换皮闯关 actId 解析工具（批量任务与活动卡片共用）
 *
 * 背景：服务端活动 ID = yymmdd*10 + 当天创建序号；activity_get 里**只能拿到免费礼包/充值礼包的 key**
 * （2026-10-16 抓包：commonActivityInfo = 2610161/2610165/2610166/2610167/26101610/26101611，
 * 其中 2610166 = 免费福袋「免费礼包」、2610167 = 充值免费领取「充值礼包」），
 * 闯关 / 寻宝的 actId 根本取不到（不再下发 actEGameInfo，固定偏移 actEGameInfo.actId-1 /
 * commonActivityInfo 最高 key-2 都会失配，表现为「活动已开启却取不到活动ID」）。
 *
 * 推断规律：闯关 actId = 免费礼包 key - 3，寻宝 actId = 免费礼包 key - 2
 * （2610166 - 3 = 2610163 闯关、2610166 - 2 = 2610164 寻宝）。
 *
 * 做法：候选顺序为「主推导 → 当日缓存 → actEGameInfo 相邻 → 同批礼包 key 往前推(-3/-2) → 日期前缀兜底」，
 * 逐个用只读的 towers_getinfo 验证，命中即用。
 */

/** 服务端「该活动不存在或未开启」错误码：换皮闯关用 7900021 / 7900022 */
export function isTowerNotOpenError(error) {
  const msg = String(error?.message || error || '');
  return msg.includes('7900021') || msg.includes('7900022');
}

/** 读取当日缓存的换皮闯关 actId（存储时按 actEGameInfo 语义 +1，读取处需 -1） */
export function readTodayCachedActId() {
  try {
    const cache = JSON.parse(localStorage.getItem('skinChallenge_activityCache') || 'null');
    if (cache?.actId && cache?.timestamp
      && new Date(cache.timestamp).toDateString() === new Date().toDateString()) {
      return Number(cache.actId) - 1;
    }
  } catch {
    // 忽略缓存解析失败
  }
  return null;
}

/** 写入当日缓存（+1 与 actEGameInfo 语义对齐） */
export function saveTodayCachedActId(actId) {
  try {
    localStorage.setItem('skinChallenge_activityCache', JSON.stringify({
      actId: Number(actId) + 1,
      timestamp: Date.now(),
    }));
    return true;
  } catch {
    return false;
  }
}

/**
 * 生成 actId 候选（按优先级去重）
 * @param {Object} [opts]
 * @param {Object|null} [opts.activityRes] activity_get 响应（完整 body 或 activity 子对象均可）
 * @param {number|null} [opts.primaryActId] 主推导结果（老区 actEGameInfo.actId-1 / 新区 maxKey-2）
 * @param {number} [opts.maxCandidates] 候选数量上限，默认 8
 * @param {boolean} [opts.useCache] 是否使用当日缓存，默认 true
 * @returns {number[]}
 */
export function buildTowerActIdCandidates({
  activityRes = null,
  primaryActId = null,
  maxCandidates = 8,
  useCache = true,
} = {}) {
  const list = [];
  const push = (v) => {
    const n = Number(v);
    if (Number.isFinite(n) && n > 1000000 && !list.includes(n)) list.push(n);
  };

  // ① 主推导结果优先，保持既有行为
  if (primaryActId) push(primaryActId);

  // ② 当日缓存（同一天已成功解析过）——批量多账号时后续账号可零探测直接命中
  if (useCache) push(readTodayCachedActId());

  const activityInfo = activityRes?.activity || activityRes || {};

  // ③ actEGameInfo（寻宝活动）与换皮闯关同批创建，ID 通常相邻
  const eGameActId = Number(activityInfo.actEGameInfo?.actId || 0);
  if (eGameActId) {
    push(eGameActId - 1);
    push(eGameActId);
  }

  // ④ commonActivityInfo 的 key 只当「同批相邻」线索，不写死偏移
  const commonActivityInfo = activityInfo.commonActivityInfo || {};
  const batchKeys = Object.keys(commonActivityInfo)
    .filter(k => /^\d{7,9}$/.test(k))
    .map(Number)
    .sort((a, b) => a - b);
  const hasActivityData = !!eGameActId || batchKeys.length > 0;

  if (hasActivityData) {
    // ⑤ 同批礼包 key 往前推（主推断）：抓包规律（2026-10-16）——
    //    activity_get 里只能拿到「免费礼包」和「充值礼包」的 key（2610166 / 2610167），
    //    闯关 / 寻宝的 actId 拿不到，只能按「免费礼包 key - 3 = 闯关、- 2 = 寻宝」推断：
    //    免费礼包 2610166 → 闯关 2610163、寻宝 2610164。
    //    这里不写死哪个 key 是免费礼包，对同批所有 key 按升序试 -3 / -2，交给 towers_getinfo 验证。
    batchKeys.forEach((k) => {
      push(k - 3);
      push(k - 2);
    });

    // ⑥ 日期前缀 + 当天序号（兜底：服务端活动 ID = yymmdd*10 + 当天序号）
    [new Date(), new Date(Date.now() - 86400000)].forEach((d) => {
      const prefix = Number(
        `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`,
      );
      [3, 1, 2].forEach((suffix) => push(prefix * 10 + suffix));
    });
  }

  return list.slice(0, maxCandidates);
}

/**
 * 逐个验证候选 actId，返回第一个可用的（7900021/7900022 视为该候选不存在，继续试下一个）
 * @param {Object} opts
 * @param {(actId: number) => Promise<any>} opts.probe 验证函数，通常是 towers_getinfo
 * @param {(actId: number, res: any, candidates: number[]) => void} [opts.onHit] 命中回调
 * @param {Object} [opts.candidateOptions] 传给 buildTowerActIdCandidates 的其余参数
 * @returns {Promise<{ actId: number|null, res: any, candidates: number[] }>}
 */
export async function resolveTowerActId({ probe, onHit = null, candidateOptions = {} } = {}) {
  const candidates = buildTowerActIdCandidates(candidateOptions);
  for (const actId of candidates) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const res = await probe(actId);
      if (onHit) {
        try {
          onHit(actId, res, candidates);
        } catch {
          // 回调异常不影响结果
        }
      }
      return { actId, res, candidates };
    } catch (e) {
      if (isTowerNotOpenError(e)) continue;
      throw e;
    }
  }
  return { actId: null, res: null, candidates };
}
