/**
 * 换皮闯关 actId 解析工具（批量任务与活动卡片共用）
 *
 * 背景：服务端活动 ID = yymmdd(6 位) 字符串拼接 + 当天槽位（1~2 位）；activity_get 里**只能拿到部分
 * 子活动的 key**（2026-10-16 抓包：commonActivityInfo = 2610161/2610165/2610166/2610167/26101610/26101611），
 * 闯关（多重塔）的 actId 取不到（不再下发 actEGameInfo，固定偏移 actEGameInfo.actId-1 /
 * commonActivityInfo 最高 key-2 都会失配，表现为「活动已开启却取不到活动ID」）。
 *
 * ★ 权威来源（2026-10-16《5 周年活动》逆向文档 §2「活动总表」ActFestivalConf 11 行）：
 *   槽位固定，actId = 日期前缀 + 槽位：
 *     2610161 福卡 / 2610162 全局签到 / **2610163 多重塔（= 换皮闯关，towers_*）** / 2610164 抽奖 /
 *     2610165 兑换「金吉他换购季」 / **2610166 商品「周年五载 购礼尽兴」（免费福袋 key，goodsId 26101661）** /
 *     **2610167 累计充值（common_claimtotalreward）** / 2610168 拍照拼图 / 2610169 任务 /
 *     26101610 兑换商店·皮肤页 / 26101611 兑换商店·道具页
 *   即：闯关 actId = 前缀 + 3（2610163），免费礼包 key = 前缀 + 6（2610166），充值礼包 key = 前缀 + 7（2610167）。
 *   与旧「免费礼包 key - 3」结论同值，但不再依赖偏移，直接用槽位表更稳。
 *
 * 做法：候选顺序为「★槽位表权威推导(前缀+3) → 主推导 → 当日缓存 → actEGameInfo 相邻 →
 * 同批 key 往前推(-3/-2) → 日期前缀兜底」，逐个用只读的 towers_getinfo 验证，命中即用。
 */

/** 五周年槽位表（ActFestivalConf：actId = 日期前缀 + 槽位） */
export const ANNIV_ACT_SLOTS = {
  fuka: 1, // 福卡（common_claimcardreward）
  sign: 2, // 全局签到（celebrate_*）
  tower: 3, // 多重塔 = 换皮闯关（towers_getinfo/towers_start/towers_fight）
  gacha: 4, // 抽奖（activity_getlotteryinfo/activity_lottery）
  exchange: 5, // 兑换「金吉他换购季」（activity_exchange，itemId 5292）
  merchandise: 6, // 商品「周年五载 购礼尽兴」= 免费福袋 key（activity_commonbuygoods，goodsId 26101661）
  charge: 7, // 累计充值（common_claimtotalreward）
  photo: 8, // 拍照拼图（activity_photo/activity_claimphotoreward，itemId 5290）
  mission: 9, // 任务（activity_warorderget/activity_warordertaskclaim）
  shopSkin: 10, // 兑换商店·皮肤页（itemId 5291）
  shopItem: 11, // 兑换商店·道具页（itemId 5293）
};

/**
 * 按槽位表生成五周年各子活动 actId（actId = 字符串前缀 + 槽位）
 * @param {number|string|null} prefix 6 位日期前缀（如 261016）
 * @returns {{tower:number,giftKey:number,chargeKey:number,photo:number,mission:number,shopSkin:number,shopItem:number}|null}
 */
export function buildAnnivActIds(prefix) {
  const p = Number(prefix);
  if (!Number.isFinite(p) || String(p).length !== 6) return null;
  const mk = (slot) => Number(`${p}${ANNIV_ACT_SLOTS[slot]}`);
  return {
    tower: mk('tower'),
    gacha: mk('gacha'),
    giftKey: mk('merchandise'),
    chargeKey: mk('charge'),
    photo: mk('photo'),
    mission: mk('mission'),
    shopSkin: mk('shopSkin'),
    shopItem: mk('shopItem'),
  };
}

/**
 * 从 activity_get 的 commonActivityInfo 反推日期前缀（前 6 位 = yymmdd，余下 1~2 位 = 槽位且 ≤ 11）
 * @param {Object|null} activityRes activity_get 响应（完整 body 或 activity 子对象均可）
 * @returns {number|null}
 */
export function deriveAnnivPrefix(activityRes) {
  const info = activityRes?.activity || activityRes || {};
  const keys = Object.keys(info.commonActivityInfo || {})
    .filter((k) => /^\d{7,9}$/.test(k))
    .map((k) => String(k))
    .sort((a, b) => Number(b) - Number(a)); // 槽位大的（尾号 10/11）优先，避免与日期位混淆
  // ★ 五周年布局特征：除了低槽位（1/5）外，一定同时存在高槽位 key（≥6：商品 6 / 累充 7 / 拍照 8 / 任务 9 /
  //   两个商店页 10、11）。只有命中这个特征才认「槽位表」——老赛季的「礼包 key 尾号 3」单键布局会被排除，
  //   从而继续走老的 maxKey-2 / actEGameInfo 口径，避免把老赛季的礼包 key 误当成闯关 actId 优先探测。
  const hasHighSlotKey = keys.some((k) => {
    const slot = Number(k.slice(6));
    return slot >= ANNIV_ACT_SLOTS.merchandise && slot <= ANNIV_ACT_SLOTS.shopItem;
  });
  if (!hasHighSlotKey) return null;
  for (const k of keys) {
    const prefix = k.slice(0, 6);
    const slot = Number(k.slice(6));
    if (/^\d{6}$/.test(prefix) && slot >= 1 && slot <= ANNIV_ACT_SLOTS.shopItem) return Number(prefix);
  }
  return null;
}

/** 服务端「该活动不存在或未开启」错误码：换皮闯关用 7900021 / 7900022 */
export function isTowerNotOpenError(error) {
  const msg = String(error?.message || error || '');
  return msg.includes('7900021') || msg.includes('7900022');
}

/**
 * 「该候选 actId 不成立」错误：除 7900021/7900022（活动不存在/未开启）外，
 * ★ actId 与当前活动族不匹配时服务端回通用错误 200020（「出了点小问题，请尝试重启游戏解决～」），
 * 探测阶段必须视为「候选不成立」继续试下一个，否则首个候选报错就会让整个任务失败。
 */
export function isTowerActIdMissError(error) {
  const msg = String(error?.message || error || '');
  return isTowerNotOpenError(error) || msg.includes('200020');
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

  // ① ★ 权威推导优先：五周年槽位表 —— 闯关（多重塔）actId = 日期前缀 + 3 = 2610163
  //    （不依赖 actEGameInfo / 最高 key 偏移，正常情况第一个候选即命中）
  const annivPrefix = deriveAnnivPrefix(activityRes);
  const annivActIds = buildAnnivActIds(annivPrefix);
  if (annivActIds?.tower) push(annivActIds.tower);

  // ② 主推导结果（老区 actEGameInfo.actId-1 / 新区最高 key-2）
  if (primaryActId) push(primaryActId);

  // ③ 当日缓存（同一天已成功解析过）——批量多账号时后续账号可零探测直接命中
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
 * 逐个验证候选 actId，返回第一个可用的
 * （7900021/7900022 = 该活动不存在/未开启，200020 = actId 不匹配时服务端的通用错误，均继续试下一个）
 * @param {Object} opts
 * @param {(actId: number) => Promise<any>} opts.probe 验证函数，通常是 towers_getinfo
 * @param {(actId: number, res: any, candidates: number[]) => void} [opts.onHit] 命中回调
 * @param {Object} [opts.candidateOptions] 传给 buildTowerActIdCandidates 的其余参数
 * @returns {Promise<{ actId: number|null, res: any, candidates: number[], lastError: string }>}
 */
export async function resolveTowerActId({ probe, onHit = null, candidateOptions = {} } = {}) {
  const candidates = buildTowerActIdCandidates(candidateOptions);
  let lastError = '';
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
      return { actId, res, candidates, lastError: '' };
    } catch (e) {
      if (isTowerActIdMissError(e)) {
        lastError = String(e?.message || e || '');
        continue;
      }
      throw e;
    }
  }
  return { actId: null, res: null, candidates, lastError };
}
