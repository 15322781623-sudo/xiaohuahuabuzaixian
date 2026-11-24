/**
 * 灵贝（鱼珠）自动洗练工具
 *
 * 逻辑参考「自动灵贝洗练」用户脚本：
 *  - 通过 role_getroleinfo 读取 role.heroes（英雄槽：artifactId 鱼灵、pearlId 灵贝）与 role.pearlMap（珍珠孔位/待选词条）；
 *  - pearl_quench 洗练随机词条，pearl_replace 装配命中的目标词条，pearl_confirm 确认放弃橙/红非目标待选；
 *  - 孔位上已有词条时沿用该词条继续洗（例：橙暴击 → 洗到红暴击），只有待选更优才装配，避免低品质覆盖；
 *  - 三个孔位全部命中目标词条（且颜色/数值达标）即完成；受轮次上限 200 与灵贝数量限制。
 */

export const PEARL_ATTRS = {
  1: { name: '破甲', attr: 51, maxValue: 0.2, aliases: ['破甲'] },
  2: { name: '破甲抵抗', attr: 52, maxValue: 0.35, aliases: ['破甲抵抗', '破抵'] },
  3: { name: '精准', attr: 53, maxValue: 0.2, aliases: ['精准'] },
  4: { name: '格挡', attr: 54, maxValue: 0.2, aliases: ['格挡'] },
  5: { name: '暴击', attr: 57, maxValue: 0.2, aliases: ['暴击'] },
  6: { name: '暴击抵抗', attr: 58, maxValue: 0.2, aliases: ['暴击抵抗', '暴抵'] },
  7: { name: '爆伤', attr: 59, maxValue: 0.2, aliases: ['爆伤', '暴伤'] },
  8: { name: '爆伤抵抗', attr: 60, maxValue: 0.2, aliases: ['爆伤抵抗', '暴伤抵抗', '爆抵'] },
  9: { name: '技能伤害', attr: 61, maxValue: 0.2, aliases: ['技能伤害', '技伤'] },
  10: { name: '技能减伤', attr: 62, maxValue: 0.35, aliases: ['技能减伤', '技减'] },
  11: { name: '治疗增强', attr: 71, maxValue: 0.3, aliases: ['治疗增强', '治疗'] },
  12: { name: '怒气速率', attr: 301, maxValue: 0.2, aliases: ['怒气速率', '怒气'] },
  13: { name: '控制命中', attr: 64, maxValue: 0.2, aliases: ['控制命中', '控命'] },
  14: { name: '免控', attr: 63, maxValue: 0.2, aliases: ['免控'] },
  15: { name: '流血命中', attr: 78, maxValue: 0.4, aliases: ['流血命中'] },
  16: { name: '中毒命中', attr: 79, maxValue: 0.4, aliases: ['中毒命中'] },
  17: { name: '灼烧命中', attr: 80, maxValue: 0.4, aliases: ['灼烧命中'] },
  18: { name: '流血免疫', attr: 68, maxValue: 0.4, aliases: ['流血免疫'] },
  19: { name: '中毒免疫', attr: 69, maxValue: 0.4, aliases: ['中毒免疫'] },
  20: { name: '灼烧免疫', attr: 70, maxValue: 0.4, aliases: ['灼烧免疫'] },
  21: { name: '减伤', attr: 56, maxValue: 0.15, aliases: ['减伤'] },
};

export const PEARL_COLOR_OPTIONS = [
  { label: '任意颜色', value: 0 },
  { label: '白', value: 1 },
  { label: '绿', value: 2 },
  { label: '蓝', value: 3 },
  { label: '紫', value: 4 },
  { label: '橙', value: 5 },
  { label: '红', value: 6 },
];

// 只保留真实词条：不再提供「不设置」占位选项（目标词条要么选词条，要么用「跟随全局 / 跟随孔位词条」）
export const PEARL_ATTR_OPTIONS = Object.entries(PEARL_ATTRS).map(([id, conf]) => ({
  label: conf.name,
  value: Number(id),
}));

export const PEARL_COLOR_NAMES = { 0: '任意', 1: '白', 2: '绿', 3: '蓝', 4: '紫', 5: '橙', 6: '红' };
export const PEARL_COLOR_HEX = { 0: '#94a3b8', 1: '#e2e8f0', 2: '#4ade80', 3: '#60a5fa', 4: '#a78bfa', 5: '#fb923c', 6: '#f87171' };

const SHELL_ITEM_ID = 1033; // 灵贝
export const PEARL_ROUND_LIMIT = 200; // 灵贝活动每轮洗练上限（活动可有多轮，每轮 200）
const ROUND_LIMIT = PEARL_ROUND_LIMIT;
const ORANGE_COLOR_ID = 5; // 橙及以上待选需确认放弃

const FISH_NAME_MAP = {
  1201: '龙鱼·幽影', 1202: '龙鱼·青龙', 1203: '龙鱼·火镰', 1204: '龙鱼·无双',
  1205: '龙鱼·永霜', 1206: '龙鱼·八卦', 1207: '龙鱼·紫电', 1208: '龙鱼·青囊',
  1209: '龙鱼·洛神', 1210: '龙鱼·机神', 1211: '龙鱼·霸王', 1212: '龙鱼·蚀骨',
  1213: '龙鱼·坚盾', 1214: '龙鱼·麒麟', 1215: '龙鱼·古锭', 1216: '龙鱼·义从',
  1217: '龙鱼·恶来', 1218: '龙鱼·龙胆', 1219: '龙鱼·国色', 1220: '龙鱼·天公',
  1221: '龙鱼·远见',
  1301: '月尾', 1302: '焰神', 1303: '红蝶', 1304: '赤羽', 1305: '千年笛',
  1401: '四带胡椒', 1402: '鬼狮子鱼', 1403: '黑斑雀鲷', 1404: '诅咒花鳅',
  1405: '九斑刺豚', 1406: '魔鬼刺镰', 1407: '黄背刺鲷', 1408: '黑鳍刺鲷',
  1409: '长棘刺鲷', 1410: '粒突箱豚', 1411: '大跳跳鱼', 1412: '蓝心胖头',
  1501: '钱胡椒', 1502: '狮子鱼', 1503: '塔雀鲷', 1504: '紫斑鳅',
  1505: '密刺豚', 1506: '长鳍镰', 1601: '胖头鱼', 1602: '青刺鲷',
  1603: '跳跳鱼', 1604: '箱豚鱼', 1101: '黄金锦鲤', 1102: '利刃',
  1103: '惊涛', 1104: '骇浪', 1105: '星驰', 1106: '同心♂',
  1107: '同心♀', 1108: '协力♂', 1109: '协力♀', 1110: '月光',
  1111: '铁血♂', 1112: '铁血♀', 1113: '丹心♂', 1114: '丹心♀',
  1115: '巨灵', 1116: '剑胆♂', 1117: '剑胆♀', 1118: '璇玑',
  1119: '琴心♂', 1120: '琴心♀', 1121: '回响', 1122: '惊雷', 1123: '月华',
};

const toNum = (value, fallback = 0) => {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
};

/** 兼容普通对象 / Map / 游戏内自制 Map */
export const toPlain = (value) => {
  if (!value) return {};
  if (value instanceof Map) return Object.fromEntries(value.entries());
  if (Array.isArray(value)) return value;
  if (typeof value === 'object') {
    // 游戏内 Map（带 forEach/get/has）
    if (typeof value.forEach === 'function' && typeof value.get === 'function') {
      const out = {};
      try {
        value.forEach((v, k) => {
          out[k] = v;
        });
        return out;
      } catch (e) {
        return value;
      }
    }
    return value;
  }
  return {};
};

const normalizeSlot = (slot) => {
  if (!slot || typeof slot !== 'object') return null;
  const colorId = toNum(slot.colorId, 0);
  const attrId = toNum(slot.attrId, 0);
  const attrNum = toNum(slot.attrNum, 0);
  if (colorId <= 0 && attrId <= 0 && attrNum <= 0) return null;
  return { colorId, attrId, attrNum };
};

/**
 * 合并服务端返回的 pearlMap「增量补丁」。
 *
 * 关键：Pearl_QuenchResp / Pearl_ConfirmResp / Pearl_ReplaceResp 里的 `role.pearlMap[id]`
 * 往往只带**发生变化的字段**（实测常见 `{ tmpSlot: { attrId, attrNum } }`：没有 colorId、没有 seed、
 * 没有 slotMap）。之前用 `{...旧, ...新}` 整条覆盖，会把 colorId / seed / slotMap 全部冲掉，表现为：
 *   - 待选变成 `{attrId:4, attrNum:2}` → 日志「待选字段不全 / 洗出空词条」；
 *   - `seed` 变 undefined → 橙/红待选洗练用错 seed；
 *   - `slotMap` 丢失 → 界面三个孔位全显示「空孔位」（洗练中孔位莫名变空）。
 * 游戏客户端是生成类（GDPearl），补丁是**逐字段合并**进现有对象，所以这里也逐字段合并：
 * 灵贝条目一层、`tmpSlot` 一层、`slotMap` 每个孔位再一层。
 */
export const mergePearlPatch = (prevMap, patchMap) => {
  const prev = toPlain(prevMap);
  const patch = toPlain(patchMap);
  const out = { ...(prev && typeof prev === 'object' ? prev : {}) };
  for (const [key, rawValue] of Object.entries(patch || {})) {
    if (!rawValue || typeof rawValue !== 'object' || Array.isArray(rawValue)) {
      out[key] = rawValue;
      continue;
    }
    const value = toPlain(rawValue);
    const oldRaw = out[key];
    const old = oldRaw && typeof oldRaw === 'object' ? toPlain(oldRaw) : {};
    const merged = { ...old, ...value };
    // tmpSlot 也是增量：只带 attrId/attrNum 时保留上次的 colorId（服务端省略 = 未变化）
    const oldTmp = old.tmpSlot && typeof old.tmpSlot === 'object' ? toPlain(old.tmpSlot) : null;
    const newTmp = value.tmpSlot && typeof value.tmpSlot === 'object' ? toPlain(value.tmpSlot) : null;
    if (oldTmp && newTmp) merged.tmpSlot = { ...oldTmp, ...newTmp };
    // slotMap 每个孔位同样是增量
    const oldSlots = old.slotMap && typeof old.slotMap === 'object' ? toPlain(old.slotMap) : null;
    const newSlots = value.slotMap && typeof value.slotMap === 'object' ? toPlain(value.slotMap) : null;
    if (oldSlots && newSlots) {
      const mergedSlots = { ...oldSlots };
      for (const [slotKey, rawSlot] of Object.entries(newSlots)) {
        if (!rawSlot || typeof rawSlot !== 'object') {
          mergedSlots[slotKey] = rawSlot;
          continue;
        }
        const oldSlot = oldSlots[slotKey] && typeof oldSlots[slotKey] === 'object'
          ? toPlain(oldSlots[slotKey])
          : {};
        mergedSlots[slotKey] = { ...oldSlot, ...toPlain(rawSlot) };
      }
      merged.slotMap = mergedSlots;
    }
    out[key] = merged;
  }
  return out;
};

const getFishBaseId = (artifactId) => {
  const raw = String(artifactId ?? '').trim();
  if (!raw || raw === '-1' || raw === '0') return '';
  if (FISH_NAME_MAP[raw]) return raw;
  // 鱼灵实例 id 形如 1113 / 11135 / 1113501：前 4 位是本体 id（11xx 金鱼）
  if (/^\d{5,}$/.test(raw)) return raw.slice(0, 4);
  return raw;
};

const getFishName = (artifactId) => {
  const raw = String(artifactId || '');
  const base = getFishBaseId(raw);
  return FISH_NAME_MAP[raw] || FISH_NAME_MAP[base] || (base ? `鱼灵${base}` : '鱼灵');
};

/** 金色鱼灵（灵贝只能装在 11xx 金色鱼灵上，例：1101 黄金锦鲤、1113 丹心），其它龙鱼/月尾等一律不算 */
export const isGoldFish = (artifactId) => /^11\d{2}$/.test(getFishBaseId(artifactId));

const extractRole = (res) => res?.role || res?.data?.role || res?.body?.role || null;

/** 拉取角色信息（含 heroes / pearlMap） */
export async function fetchRoleInfo(tokenStore, tokenId, timeout = 8000) {
  const res = await tokenStore.sendMessageWithPromise(tokenId, 'role_getroleinfo', {}, timeout);
  return extractRole(res) || {};
}

/**
 * 激活灵贝（鱼珠）：对未激活的金色鱼灵发一次 pearl_quench（pearlId = 0），消耗 1 个灵贝。
 * 依据抓包「金鱼使用1个灵贝激活」：首次洗练即激活，
 * 响应 Pearl_QuenchResp 中 role.heroes[heroId].pearlId 变为新珠 id，并在 role.pearlMap 新建该珠。
 * @returns {Promise<{pearlId:number, role:object}>} pearlId 为激活后的灵贝 id（0 表示没能从响应里读到）
 */
export async function activatePearlForFish(tokenStore, tokenId, fish, timeout = 12000) {
  const heroId = toNum(fish?.heroId, 0);
  const artifactId = toNum(fish?.artifactId, 0);
  if (!heroId || !artifactId) throw new Error('缺少英雄或鱼灵信息，无法激活');
  const res = await tokenStore.sendMessageWithPromise(tokenId, 'pearl_quench', {
    heroId,
    artifactId,
    pearlId: 0,
    tmpSlot: { colorId: 0, attrId: 0, attrNum: 0 },
    seed: 0,
  }, timeout);
  const role = extractRole(res) || {};
  const hero = toPlain(role?.heroes)?.[String(heroId)] || null;
  return { pearlId: toNum(hero?.pearlId, 0), role };
}

/** 从 role 构建金鱼（英雄槽）列表，只包含金色鱼灵（含未激活灵贝的账号） */
export function buildPearlFishList(role) {
  const heroes = toPlain(role?.heroes);
  const pearlMap = toPlain(role?.pearlMap);
  const pearlByArtifact = {};
  const pearlByHero = {};
  for (const [pid, pearl] of Object.entries(pearlMap || {})) {
    if (!pearl || typeof pearl !== 'object') continue;
    const normalized = { ...pearl, pearlId: toNum(pearl.pearlId ?? pid, toNum(pid, 0)) };
    if (normalized.artifactId) pearlByArtifact[String(normalized.artifactId)] = normalized;
    if (normalized.heroId) pearlByHero[String(normalized.heroId)] = normalized;
  }
  const list = [];
  for (const [heroId, hero] of Object.entries(heroes || {})) {
    if (!hero || typeof hero !== 'object') continue;
    const artifactId = toNum(hero.artifactId, 0);
    if (artifactId <= 0) continue;
    // 只要金色鱼灵（灵贝只适用于 11xx 金鱼），龙鱼/月尾等普通鱼灵一律忽略
    if (!isGoldFish(artifactId)) continue;
    const pearl = pearlByArtifact[String(artifactId)] || pearlByHero[String(heroId)] || null;
    const pearlId = toNum(hero.pearlId ?? pearl?.pearlId, 0);
    // 放宽「已激活」判定：不同账号 pearlId 字段可能缺失，只要有灵贝孔位/待选数据也视为已激活，
    // 避免全部被过滤导致界面显示 No Data。
    const hasPearlData = !!pearl && (
      Object.keys(toPlain(pearl.slotMap)).length > 0
      || !!normalizeSlot(pearl.tmpSlot)
    );
    list.push({
      key: `${heroId}:${artifactId}:${pearlId || 0}`,
      heroId: toNum(heroId, 0),
      heroName: hero.realName || hero.name || hero.heroName || `咸将${heroId}`,
      artifactId,
      fishId: getFishBaseId(artifactId),
      fishName: getFishName(artifactId),
      pearlId,
      pearlData: pearl,
      active: pearlId > 0 || hasPearlData,
    });
  }
  // ② 灵贝在「背包」里的鱼：pearlMap 有数据，但没挂到任何咸将身上（heroId 为空/0）
  for (const [pid, pearl] of Object.entries(pearlMap || {})) {
    if (!pearl || typeof pearl !== 'object') continue;
    const artifactId = toNum(pearl.artifactId, 0);
    if (artifactId <= 0 || !isGoldFish(artifactId)) continue;
    if (list.some((fish) => fish.artifactId === artifactId)) continue; // 已随咸将列出
    const heroId = toNum(pearl.heroId, 0);
    if (heroId > 0 && heroes?.[String(heroId)]) continue;
    const pearlId = toNum(pearl.pearlId ?? pid, toNum(pid, 0));
    list.push({
      key: `${heroId || 'bag'}:${artifactId}:${pearlId}`,
      heroId: heroId || -1,
      heroName: heroId > 0 ? `咸将${heroId}` : '未装备',
      artifactId,
      fishId: getFishBaseId(artifactId),
      fishName: getFishName(artifactId),
      pearlId,
      pearlData: pearl,
      active: true,
    });
  }
  // ③ 背包里还没装灵贝的金鱼鱼灵（role.items 里 11xx 的鱼灵道具，未激活 → 不显示成空列表）
  // 不同响应/账号的背包结构不一致：可能是 { id: {itemId,quantity} }、{ id: 数量 }、
  // 也可能是数组，或挂在 role.bag.items / role.itemMap 下，这里统一兜底，避免「未激活的金鱼」整批丢失
  const bagRoot = role?.items || role?.bag?.items || role?.itemMap || role?.bag || {};
  const bagEntries = Array.isArray(bagRoot)
    ? bagRoot.map((entry, index) => [String(entry?.itemId ?? entry?.id ?? index), entry])
    : Object.entries(toPlain(bagRoot) || {});
  for (const [itemKey, item] of bagEntries) {
    const itemId = toNum(
      item && typeof item === 'object' ? (item.itemId ?? item.id ?? itemKey) : itemKey,
      0,
    );
    if (!isGoldFish(itemId)) continue;
    const quantity = typeof item === 'number'
      ? item
      : toNum(item?.quantity ?? item?.count ?? item?.num, 0);
    if (quantity <= 0) continue;
    const fishId = getFishBaseId(itemId);
    // 同一种鱼已经列过（已装备/已激活/已有未激活）就不再重复占位
    if (list.some((fish) => fish.fishId === fishId)) continue;
    list.push({
      key: `bag:${itemId}:0`,
      heroId: -1, // 背包里的鱼灵在游戏内以 heroId=-1 发起请求
      heroName: `背包x${quantity}`,
      artifactId: itemId,
      fishId,
      fishName: getFishName(itemId),
      pearlId: 0,
      pearlData: null,
      active: false,
      fromBag: true,
    });
  }
  list.sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    return a.heroId - b.heroId;
  });
  return list;
}

/**
 * 诊断用：统计金鱼列表依赖的数据来源规模。
 * 列表里「未激活的金鱼」缺失时，可用它区分是「接口没返回数据」还是「构建列表时被过滤」。
 */
export function describePearlSources(role) {
  const heroes = toPlain(role?.heroes) || {};
  const pearlMap = toPlain(role?.pearlMap) || {};
  const bagRoot = role?.items || role?.bag?.items || role?.itemMap || role?.bag || {};
  const bagEntries = Array.isArray(bagRoot) ? bagRoot : Object.values(toPlain(bagRoot) || {});
  let heroGold = 0;
  for (const hero of Object.values(heroes)) {
    if (!hero || typeof hero !== 'object') continue;
    if (isGoldFish(toNum(hero.artifactId, 0))) heroGold++;
  }
  let bagGold = 0;
  for (const item of bagEntries) {
    const itemId = toNum(item && typeof item === 'object' ? (item.itemId ?? item.id) : item, 0);
    if (isGoldFish(itemId)) bagGold++;
  }
  return {
    heroSlots: Object.keys(heroes).length,
    heroGold,
    pearls: Object.keys(pearlMap).length,
    bagGold,
  };
}

/**
 * 灵贝活动「本轮」已洗次数（0~200）。
 *
 * ⚠️ `role.statistics['wa:pearl']` 是**整个活动累计消耗**（活动可有多轮，每轮 200），
 * 直接 clamp 到 200 会在第 2 轮把进度显示成 200/200（剩 0）而导致完全洗不动。
 * 这里对累计值按轮取余换算出本轮进度；精确值请用 readPearlActivityProgress()/fetchPearlActivity()。
 */
export const getPearlProgress = (role) => {
  const num = toNum(toPlain(role?.statistics)?.['wa:pearl'], 0);
  if (num <= PEARL_ROUND_LIMIT) return Math.max(0, num);
  // 多轮活动：累计值 → 本轮进度（200 的整数倍即新一轮开始，进度 0）
  return Math.max(0, Math.min(PEARL_ROUND_LIMIT, num % PEARL_ROUND_LIMIT));
};

/** 灵贝达标（月度）活动 id：activity_get 的 myTotalInfo 用它作 key */
export const PEARL_ACTIVITY_ID = 12;

/**
 * 从 activity_get / role_getroleinfo 的返回里读灵贝活动的**本轮**进度。
 * 游戏内进度条取的是 myMonthInfo/myTotalInfo 里的 `num`（本轮消耗），`rounds` 是当前奖励轮数。
 * @returns {{progress:number, rounds:number, complete:object}|null}
 */
export function readPearlActivityProgress(source) {
  if (!source) return null;
  const root = source?.activity || source?.body?.activity || source?.data?.activity || source;
  const totalInfo = toPlain(root?.myTotalInfo);
  const monthInfo = toPlain(root?.myMonthInfo);
  const usable = (value) => value && typeof value === 'object'
    && (value.num !== undefined || value.rounds !== undefined);
  let info = null;
  // ① 灵贝总活动（id 12，与游戏内「灵贝达标」弹窗数据同源）
  const totalEntry = totalInfo?.[String(PEARL_ACTIVITY_ID)];
  if (usable(totalEntry)) info = toPlain(totalEntry);
  // ② 月度任务表（3 = 灵贝消耗达标）
  if (!info && usable(monthInfo?.['3'])) info = toPlain(monthInfo['3']);
  // ③ 兜底：表里唯一一条带 num/rounds 的记录（排除钓鱼的 1/2）
  if (!info) {
    const rest = Object.entries(monthInfo || {})
      .filter(([key, value]) => !['1', '2'].includes(String(key)) && usable(value));
    if (rest.length === 1) info = toPlain(rest[0][1]);
  }
  if (!info) {
    const rest = Object.entries(totalInfo || {}).filter(([, value]) => usable(value));
    if (rest.length === 1) info = toPlain(rest[0][1]);
  }
  const keys = {
    total: Object.keys(totalInfo || {}),
    month: Object.keys(monthInfo || {}),
  };
  if (!info) {
    // 返回 null 进度 + 实际字段名清单，方便调用方提示「活动数据里没有灵贝这一项」
    return { progress: null, rounds: null, complete: {}, keys };
  }
  const num = toNum(info.num, NaN);
  return {
    progress: Number.isFinite(num) ? Math.max(0, Math.min(PEARL_ROUND_LIMIT, num)) : null,
    rounds: toNum(info.rounds, 1),
    complete: toPlain(info.complete),
    keys,
  };
}

/** 拉一次活动数据，取灵贝活动的本轮进度（失败返回 null，由调用方回退到 statistics） */
export async function fetchPearlActivity(tokenStore, tokenId, timeout = 8000) {
  const res = await tokenStore.sendMessageWithPromise(tokenId, 'activity_get', {}, timeout);
  return readPearlActivityProgress(res);
}
export const getShellCount = (role) => toNum(toPlain(role?.items)?.[String(SHELL_ITEM_ID)]?.quantity, 0);

/** 单个金鱼的孔位进度：三孔命中目标词条数 / 数值达标数 */
export function getSlotProgress(pearl, targetIds, minColor = 0, minAttrNum = 0) {
  const slotMap = toPlain(pearl?.slotMap);
  const remaining = new Map();
  for (const id of targetIds) remaining.set(id, (remaining.get(id) || 0) + 1);
  let targetCount = 0;
  let valueCount = 0;
  for (let index = 1; index <= 3; index++) {
    const slot = normalizeSlot(slotMap[String(index)] || slotMap[index]);
    const attrId = slot?.attrId || 0;
    const left = remaining.get(attrId) || 0;
    const isTarget = attrId > 0 && left > 0;
    if (isTarget) {
      remaining.set(attrId, left - 1);
      targetCount++;
    }
    const meetsColor = !minColor || (slot && slot.colorId >= minColor);
    const meetsNum = !minAttrNum || (slot && slot.attrNum >= minAttrNum);
    if (isTarget && meetsColor && meetsNum) valueCount++;
  }
  return { targetCount, valueCount, allTarget: targetCount >= 3, allValue: targetCount >= 3 && valueCount >= 3 };
}

export function getPearlSlots(pearl) {
  const slotMap = toPlain(pearl?.slotMap);
  return [1, 2, 3].map((index) => normalizeSlot(slotMap[String(index)] || slotMap[index]));
}

/** 3 个孔位的展示信息（用于界面实时显示）：[{ text, color }] */
export function getSlotSummary(pearl) {
  // colorId=0（「任意」）或 attrId=0 视为空孔位，避免界面显示「任意…0.0%」的假词条
  // 空孔位用浅灰（#94a3b8）：孔位 chip 是深色底，深灰在深底上同样看不清
  return getPearlSlots(pearl).map((slot) => (slot && slot.attrId > 0 && slot.colorId > 0
    ? { text: formatSlot(slot), color: PEARL_COLOR_HEX[slot.colorId] || '#94a3b8' }
    : { text: '空孔位', color: '#94a3b8' }));
}

/** 提取孔位上已有的词条 attrId（去重），用于「按已有孔位定向洗练」 */
export function getExistingAttrIds(pearl) {
  return [...new Set(getPearlSlots(pearl).map((slot) => slot?.attrId).filter((id) => id > 0))];
}

/**
 * 生成洗练目标词条（目标设置优先）：
 *  - 设置了目标词条（界面/账号级）→ 就按这些目标洗，**忽略孔位上已有的其它词条**
 *    （例：金鱼孔位是橙暴击/紫减伤，但目标是破甲+暴击+爆伤 → 只认这三条）；
 *  - 没有设置目标（目标下拉全部为空）→ 退化为按当前金鱼孔位上已有的词条定向洗
 *    （例：孔位已是橙暴击/紫减伤/橙破甲，就把这三条继续洗到更高品质）。
 */
export function buildPearlTargetIds(pearl, fallbackIds = []) {
  const selected = (fallbackIds || [])
    .map((id) => Number(id) || 0)
    .filter((id) => id > 0);
  if (selected.length > 0) return [...new Set(selected)];
  const slotAttrIds = getPearlSlots(pearl)
    .map((slot) => (slot && slot.attrId > 0 ? slot.attrId : 0))
    .filter((id) => id > 0);
  return [...new Set(slotAttrIds)];
}

export function formatSlot(slot) {
  const normalized = normalizeSlot(slot);
  if (!normalized || !normalized.attrId) return '空';
  const attr = PEARL_ATTRS[normalized.attrId];
  const color = PEARL_COLOR_NAMES[normalized.colorId] || '?';
  const name = attr?.name || `词条${normalized.attrId}`;
  // 与游戏客户端一致：attrNum 是相对 maxValue 的档位整数，实际百分比 = attrNum * maxValue
  const value = attr ? `${(attr.maxValue * normalized.attrNum).toFixed(1)}%` : `${normalized.attrNum}`;
  return `${color}${name}+${value}`;
}

export function formatSlotSummary(pearl) {
  const slotMap = toPlain(pearl?.slotMap);
  return [1, 2, 3]
    .map((i) => `${i}:${formatSlot(slotMap[String(i)] || slotMap[i])}`)
    .join('  ');
}

export function formatTargetNames(targetIds) {
  return targetIds.map((id) => PEARL_ATTRS[id]?.name || `词条${id}`).join('、');
}

/**
 * 对单个金鱼执行洗练，直到三孔达标 / 本轮活动进度洗满 / 轮数用尽 / 灵贝不足。
 * 洗练次数完全由「灵贝进度活动」决定：每轮按活动进度洗满 200 次为止，不再设人为「每轮次数」上限。
 * @param {number} [options.rounds=1] 允许洗练的轮数（每轮上限 200 次）。默认 1 轮：
 *   洗满 200 次就结束，**不会**自动进入下一轮；只有显式设置 >1 轮、且还有灵贝时才续轮。
 * @param {number} [options.maxTimes] 兼容旧调用方的参数，已忽略（次数由活动进度决定）。
 * @returns {{quenchTimes:number, rounds:number, done:boolean, reason:string}}
 */
export async function runPearlQuenchForFish(tokenStore, tokenId, fish, options = {}) {
  const {
    targetIds = [],
    minColor = 0,
    minAttrNum = 0,
    maxTimes = 200, // 兼容旧参数，已忽略
    rounds = 1,
    delayMs = 500,
    mailRefillLimit = 5,
    initialProgress = null, // 调用方（连上后）已核对过的本轮进度，避免这里再查一次
    onLog = () => {},
    onShellChange = () => {},
    onProgress = () => {},
    shouldStop = () => false,
  } = options;

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  if (targetIds.length === 0) {
    onLog('没有可用目标词条（孔位无词条且未选目标），跳过', 'warn');
    return { quenchTimes: 0, done: false, reason: '未设置目标词条' };
  }
  // 已有孔位词条时只需把这些词条洗到目标品质；无孔位信息时按所选目标凑满 3 条
  const requiredCount = Math.min(3, targetIds.length);

  // 首次拉取放宽超时：刚连上的账号 role_getroleinfo 经常慢（默认 8s 容易判超时）
  let role = await fetchRoleInfo(tokenStore, tokenId, 15000);

  // ✅ 本轮进度：优先活动数据（activity_get → myTotalInfo[12].num = 本轮消耗），
  //    取不到再回退 statistics['wa:pearl']（活动累计值 → 按轮取余换算）。
  //    调用方若刚核对过（initialProgress），直接复用，不重复请求。
  let activityProgress = initialProgress != null && Number.isFinite(Number(initialProgress))
    ? Math.max(0, Math.min(PEARL_ROUND_LIMIT, Number(initialProgress)))
    : null;
  if (activityProgress == null) {
    try {
      activityProgress = (await fetchPearlActivity(tokenStore, tokenId))?.progress ?? null;
    } catch (_e) { /* 活动数据取不到就回退到 role.statistics */ }
  }
  let roundProgress = Math.min(PEARL_ROUND_LIMIT, Math.max(0, activityProgress ?? getPearlProgress(role)));
  /** 当前本轮已洗次数（0~200） */
  const currentProgress = () => Math.min(PEARL_ROUND_LIMIT, Math.max(0, roundProgress));
  // ✅ 不再有界面「每轮次数」人为上限：每轮额度完全由活动进度决定（每轮游戏硬上限 200）。
  //    maxTimes 仅保留兼容旧调用方，不再限制洗练次数。
  // 界面「轮数」= 允许洗的最大轮数；默认 1 轮：洗完 200 次就结束，不自动进下一轮
  const maxRounds = Math.max(1, Math.min(50, Number(rounds) || 1));
  let roundIndex = 1; // 当前第几轮（1 起）
  let roundWashed = 0; // 本轮本次已洗次数（仅用于统计/日志）
  // 本轮最多还能洗几次：仅用于日志提示，实际额度在循环顶部按实时进度重算
  let roundAllowance = Math.max(0, ROUND_LIMIT - roundProgress);
  // 本地维护的灵贝数量：服务端响应没带背包增量时本地预扣 1，
  // 避免卡片上的灵贝数量停在洗练开始时的旧值（进度在涨、灵贝不动 = 「对不上」）
  let shellCount = getShellCount(role);
  // 距上次向服务端校准进度的洗练次数（每 3 手校准一次，与游戏内官方脚本一致）
  let commandsSinceSync = 0;
  // 兜底总次数（每轮 200），正常流程不会走到这里
  const MAX_TOTAL_TIMES = (maxRounds + 2) * ROUND_LIMIT;

  /** 刷新角色数据；同样识别 200400，等待 5~10 秒后重试（最多 2 次） */
  const refreshRole = async (rateLimitRetry = 0) => {
    try {
      return await fetchRoleInfo(tokenStore, tokenId);
    } catch (e) {
      const msg = String(e?.message || e || '');
      const tooFast = msg.includes('200400') || msg.includes('操作太快');
      if (!tooFast || rateLimitRetry >= 2) throw e;
      const waitMs = 5000 + Math.floor(Math.random() * 5000);
      onLog(
        `刷新数据提示操作太快（200400），等待 ${(waitMs / 1000).toFixed(1)} 秒后重试（第 ${rateLimitRetry + 1}/2 次）`,
        'warn',
      );
      await sleep(waitMs);
      return refreshRole(rateLimitRetry + 1);
    }
  };

  /**
   * 会话失效恢复：200760 的原文是「请重新登录需要刷新重新获取」——服务端要的是**重新登录**（新会话），
   * 单纯用同一个 token 重连（同会话）通常救不回来，所以这里先尝试刷新 Token（真正的重新登录），
   * 刷新失败再退化为仅重连同一 token。
   * @returns {Promise<boolean>} 是否恢复成功
   */
  const ensureReconnected = async () => {
    try {
      const statusConnected = () => tokenStore.getWebSocketStatus(tokenId) === 'connected';
      // ① 刷新 Token（重新登录），成功后 tokenStore 内部会自动重连
      if (typeof tokenStore.attemptTokenRefresh === 'function') {
        onLog('会话失效，正在重新登录账号（刷新 Token）…', 'warn');
        let refreshed = false;
        try {
          refreshed = await tokenStore.attemptTokenRefresh(tokenId, true);
        } catch (_e) {
          refreshed = false;
        }
        if (refreshed) {
          for (let i = 0; i < 40; i++) {
            if (statusConnected()) {
              onLog('重新登录成功，继续洗练', 'success');
              return true;
            }
            await sleep(500);
          }
          if (statusConnected()) {
            onLog('重新登录成功，继续洗练', 'success');
            return true;
          }
        }
        onLog('刷新 Token 未成功，改用同 Token 重连…', 'warn');
      }
      // ② 退化为同 token 重连
      const t = (tokenStore.gameTokens || []).find((x) => x.id === tokenId);
      if (!t?.token) {
        onLog('重连失败：找不到该账号的 Token 信息', 'error');
        return false;
      }
      try {
        // ✅ tokenStore 并未导出 closeWebSocketConnectionAsync，可选调用在打包混淆后会抛错；
        //    这里用同步版强制断开（内部重建连接属于强制场景）
        tokenStore.closeWebSocketConnection(tokenId, { force: true });
      } catch (_e) { /* 忽略关闭异常 */ }
      await sleep(1200);
      await tokenStore.createWebSocketConnection(tokenId, t.token, t.wsUrl);
      for (let i = 0; i < 24; i++) {
        if (statusConnected()) {
          onLog('重连成功，继续洗练', 'success');
          return true;
        }
        await sleep(500);
      }
      return statusConnected();
    } catch (e) {
      onLog(`重连失败：${String(e?.message || e).substring(0, 60)}`, 'error');
      return false;
    }
  };

  /**
   * 发送洗练相关命令。两类服务端「可恢复」错误自动重试：
   *  - 200400「操作太快」：等待 5~10 秒 → 重新拉取角色数据 → 重发同一条命令（最多 3 次）；
   *  - 200760「界面已发生变化，请重新登录需要刷新重新获取」：服务端视图失同步，**同一会话内刷新数据
   *    （role_getroleinfo）根本压不下去**（3 次刷新重试全在同一会话里空转），必须**先重连账号**
   *    （必要时刷新 Token 重新登录）→ 再获取孔位数据 → 用最新数据重发（最多 2 次）。
   * params 允许传函数：每次重发前重新求值，重连/刷新后自动用最新的孔位与待选，而不是死磕旧载荷。
   */
  const send = async (cmd, params, timeout = 10000, retryTimes = 0) => {
    const resolveParams = () => (typeof params === 'function' ? params() : params);
    try {
      return await tokenStore.sendMessageWithPromise(tokenId, cmd, resolveParams(), timeout);
    } catch (e) {
      const msg = String(e?.message || e || '');
      const tooFast = msg.includes('200400') || msg.includes('操作太快');
      const viewChanged = msg.includes('200760') || msg.includes('界面已发生变化')
        || msg.includes('重新登录') || msg.includes('刷新重新获取');
      if (!tooFast && !viewChanged) throw e;
      if (tooFast) {
        if (retryTimes >= 3) throw e;
        const waitMs = 5000 + Math.floor(Math.random() * 5000); // 5~10 秒随机，避免多账号同时重试再次撞限流
        onLog(
          `服务器提示操作太快（200400），等待 ${(waitMs / 1000).toFixed(1)} 秒后刷新数据并重试（第 ${retryTimes + 1}/3 次）`,
          'warn',
        );
        await sleep(waitMs);
        try {
          role = await refreshRole();
        } catch (_e) { /* 取不到就沿用旧数据继续重试 */ }
        return send(cmd, params, timeout, retryTimes + 1);
      }
      // 200760：不再「原地刷新 3 次」，直接重连（刷新 Token 重新登录）后再拉孔位数据
      if (retryTimes >= 2) throw e;
      onLog(`会话界面已变化（200760），重连账号并重新获取孔位数据后重试（第 ${retryTimes + 1}/2 次）`, 'warn');
      const reconnected = await ensureReconnected();
      if (!reconnected) {
        onLog('重连失败，已停止洗练', 'error');
        throw e;
      }
      try {
        role = await refreshRole();
      } catch (_e) { /* 取不到就沿用旧数据 */ }
      await sleep(600);
      return send(cmd, params, timeout, retryTimes + 1);
    }
  };

  // 灵贝数据可能以 artifactId 或 pearlId 作为 key，统一按 entry 返回，便于推断真实 id
  const findPearlEntry = () => {
    const pearlMap = toPlain(role?.pearlMap);
    const byArtifact = pearlMap[String(fish.artifactId)];
    if (byArtifact && typeof byArtifact === 'object') return { key: String(fish.artifactId), pearl: byArtifact };
    const byPearl = pearlMap[String(fish.pearlId)];
    if (byPearl && typeof byPearl === 'object') return { key: String(fish.pearlId), pearl: byPearl };
    for (const [key, value] of Object.entries(pearlMap || {})) {
      if (!value || typeof value !== 'object') continue;
      if (toNum(value.artifactId, 0) === toNum(fish.artifactId, 0)) return { key, pearl: value };
      if (toNum(value.heroId, 0) === toNum(fish.heroId, 0)) return { key, pearl: value };
    }
    return null;
  };
  // 服务端返回的灵贝字段优先（heroId/artifactId/pearlId 才是协议要的值），其次用英雄槽上的
  const resolvePearlIds = (entry) => {
    const pearl = entry?.pearl || {};
    const keyNum = toNum(entry?.key, 0);
    const artifactId = toNum(pearl.artifactId, fish.artifactId);
    const pearlId = toNum(pearl.pearlId, 0)
      || (keyNum > 0 && String(keyNum) !== String(artifactId) ? keyNum : toNum(fish.pearlId, 0));
    return { heroId: toNum(pearl.heroId, fish.heroId), artifactId, pearlId };
  };

  if (roundAllowance <= 0) {
    onLog(`当前轮已洗满 ${ROUND_LIMIT} 次（界面进度 200/200），按设置轮数 ${maxRounds} 判断是否进入下一轮…`, 'warn');
  }

  let quenchTimes = 0;
  let lastGiveUpKey = '';
  let giveUpMissCount = 0;
  let staleQuenchCount = 0;
  let fullSlotWarnKey = ''; // 「目标词条达标但孔位已满」的提示去重，避免每轮刷屏
  let emptyRollWarnKey = ''; // 「洗出空词条」的提示去重
  let emptyRollResyncTimes = 0; // 洗出空待选后重新拉取角色数据的次数（限次，防空转）
  let mailRefillTimes = 0; // 本次洗练中领取邮件补灵贝的次数
  let preferredQuenchVariant = 0; // 上次成功的洗练载荷变体（0=原样回传待选 1=精简待选 2=tmpSlot null）
  let viewDesyncRecoverTimes = 0; // 界面状态异常(200020/200760)重连恢复次数
  // ✅ 终止完全由「本次会话洗练次数」控制，不再依赖活动进度 num ——
  //    活动从第 1 轮跨到第 2 轮时 num 会归零，若用 roundProgress>=200 判断轮次就永远触发不了，
  //    会一路洗进活动第 2 轮（轮数=1 却洗了两次活动进度）。
  //    sessionTarget = 从当前进度起，洗满 maxRounds 轮所需的次数。
  const sessionStartProgress = roundProgress;
  const sessionTarget = Math.max(0, maxRounds * ROUND_LIMIT - sessionStartProgress);
  if (sessionTarget === 0) {
    onLog(`本轮活动进度已满 ${ROUND_LIMIT}/${ROUND_LIMIT}，轮数 ${maxRounds}，无需洗练`, 'success');
    return { quenchTimes: 0, rounds: 1, done: false, reason: `已完成 ${maxRounds} 轮洗练` };
  }

  while (quenchTimes < sessionTarget && quenchTimes < MAX_TOTAL_TIMES) {
    if (shouldStop()) return { quenchTimes, done: false, reason: '已停止' };

    // 轮次推进按「会话累计次数」算，与活动 num 无关（活动跨轮归零不影响）
    const expectedRound = Math.min(
      maxRounds,
      Math.floor((sessionStartProgress + quenchTimes) / ROUND_LIMIT) + 1,
    );
    if (expectedRound > roundIndex) {
      const shellNow = shellCount;
      if (shellNow <= 0) {
        onLog(`第 ${roundIndex} 轮已洗满，但灵贝已用完（${shellNow}），不进入第 ${expectedRound} 轮`, 'warn');
        return {
          quenchTimes,
          rounds: roundIndex,
          done: false,
          reason: `灵贝不足（${shellNow}），未进入第 ${expectedRound} 轮`,
        };
      }
      roundIndex = expectedRound;
      onLog(`第 ${roundIndex - 1} 轮已洗满，灵贝剩余 ${shellNow}，进入第 ${roundIndex}/${maxRounds} 轮`, 'success');
      roundWashed = 0;
      roundAllowance = ROUND_LIMIT;
      onProgress({ quenchTimes, progress: 0, shell: shellNow, rounds: roundIndex });
    }
    // 进度/额度只用于界面提示，不参与终止判断
    const liveAllowance = Math.max(0, ROUND_LIMIT - currentProgress());
    roundAllowance = liveAllowance;

    let justGaveUp = false; // 本轮刚「确认放弃」过：洗练载荷优先沿用该待选，失败再退到 null
    const entry = findPearlEntry();
    if (!entry) return { quenchTimes, done: false, reason: '未找到该金鱼的灵贝数据' };
    const pearl = entry.pearl;
    const ids = resolvePearlIds(entry);
    // 灵贝被锁定（游戏内 locked）时服务端不接受洗练/放弃
    if (pearl?.locked) {
      onLog('该灵贝已锁定，无法洗练，请先在游戏内解锁', 'warn');
      return { quenchTimes, done: false, reason: '灵贝已锁定' };
    }
    if (!ids.heroId || !ids.artifactId) {
      onLog(`缺少英雄/鱼灵信息（heroId=${ids.heroId}, artifactId=${ids.artifactId}），无法洗练`, 'error');
      return { quenchTimes, done: false, reason: '缺少英雄/鱼灵信息' };
    }
    // pearlId 为 0 说明该鱼灵的灵贝还没激活：pearl_quench 用 pearlId=0 就是「激活」语义，
    // 对已激活的珠子发 pearlId=0 会被服务端判为无效请求（200020「出了点小问题」）。
    if (!ids.pearlId) {
      try {
        const act = await activatePearlForFish(tokenStore, tokenId, fish, 12000);
        onLog(`灵贝未激活，已自动激活（pearlId=${act.pearlId || '?'}）`, 'success');
        role = await refreshRole();
      } catch (e) {
        onLog(`激活灵贝失败：${String(e?.message || e).substring(0, 60)}`, 'error');
        return { quenchTimes, done: false, reason: '灵贝激活失败' };
      }
      continue;
    }

    const progress = getSlotProgress(pearl, targetIds, minColor, minAttrNum);
    if (progress.targetCount >= requiredCount && progress.valueCount >= requiredCount) {
      onLog(`目标词条达标（${progress.valueCount}/${requiredCount}）：${formatSlotSummary(pearl)}`, 'success');
      return { quenchTimes, done: true, reason: '已完成' };
    }

    const slots = getPearlSlots(pearl);
    // 空孔位：无词条 或 colorId=0（显示为「任意」）都算空；否则会把 0 值空词条当成已占用
    const isEmptySlot = (slot) => !slot || slot.attrId <= 0 || slot.colorId <= 0;
    const hasEmptySlot = slots.some(isEmptySlot);
    const rawTmpSlot = pearl?.tmpSlot;
    const tmpSlot = normalizeSlot(rawTmpSlot);
    const candidateKey = tmpSlot ? `${tmpSlot.attrId}:${tmpSlot.colorId}:${tmpSlot.attrNum}` : '';
    if (candidateKey !== lastGiveUpKey) giveUpMissCount = 0;
    // 上报当前孔位与灵贝数量，界面实时显示
    onProgress({
      quenchTimes,
      tmpSlot,
      progress: currentProgress(),
      shell: shellCount,
      slots: getSlotSummary(pearl),
    });

    if (tmpSlot) {
      // 完整词条：colorId/attrId/attrNum 都 >0 才能判断「装配 / 放弃」。
      // 服务端确实会下发半空待选（典型：colorId=0 的 Blank、attrNum=0），这种待选**仍然挂在服务端**，
      // 只是我们拿到的字段不全（增量补丁里没带上色/数值）；此时不能装配（不知道颜色），
      // 但也不能把它当「没有待选」——回传 null 会让服务端视图对不上直接 200760。
      const isValidRoll = tmpSlot.attrId >= 1 && tmpSlot.colorId >= 1 && tmpSlot.attrNum >= 1;
      if (!isValidRoll) {
        if (candidateKey !== emptyRollWarnKey) {
          emptyRollWarnKey = candidateKey;
          onLog(`待选字段不全（${formatSlot(tmpSlot)}），先重新拉取孔位数据核对`, 'warn');
        }
        // 拉一次真实角色数据，尽量补齐 colorId/attrNum（最多 2 次，避免空转）
        if (emptyRollResyncTimes < 2) {
          emptyRollResyncTimes += 1;
          try {
            role = await refreshRole();
            onLog(`已重新拉取角色数据核对（第 ${emptyRollResyncTimes}/2 次）`, 'info');
          } catch (_e) { /* 保持旧数据 */ }
          await sleep(delayMs);
          continue; // 用最新数据重新判断这一手
        }
        // 补齐不了也照常洗下一手：待选仍原样回传，不做装配
        onLog(`待选字段仍不全，跳过装配直接洗下一手（${formatSlot(tmpSlot)}）`, 'warn');
      } else {
      const isTarget = targetIds.includes(tmpSlot.attrId);
      const meetsColor = !minColor || tmpSlot.colorId >= minColor;
      const meetsNum = !minAttrNum || tmpSlot.attrNum >= minAttrNum;
      // 已有同词条孔位（例：孔位上已是橙暴击）→ 只有待选更优才值得覆盖，避免用低品质覆盖已有目标
      const sameSlot = slots.find((slot) => slot && slot.colorId > 0 && slot.attrId === tmpSlot.attrId) || null;
      const betterThanSame = !sameSlot
        || tmpSlot.colorId > sameSlot.colorId
        || (tmpSlot.colorId === sameSlot.colorId && tmpSlot.attrNum > sameSlot.attrNum);

      // ① 命中目标词条就装配（官方脚本 shouldEquipTmpSlot 同规则：只看 attrId 是否属于目标）。
      //    关键：目标待选必须先用 pearl_replace 处置掉，否则它会一直挂着，下一手 pearl_quench
      //    会被服务端判 200020；颜色/数值仅用于判断三孔是否达标，不影响是否装配。
      // ①-2 与「当前孔位同词条」的橙/红待选也不能放弃：实测服务端对这类待选会拒绝确认放弃
      //    （日志表现为反复「放弃：红技能减伤+32.5%（非目标）」却始终放弃不掉）。
      //    正确做法是先嵌入（覆盖同名孔位）把待选消费掉，继续洗，等真正刷到目标词条再替换。
      const sameAsOrangeSlot = !!sameSlot && tmpSlot.colorId >= ORANGE_COLOR_ID;
      if (isTarget || sameAsOrangeSlot) {
        const action = isTarget
          ? (sameSlot ? `替换 ${formatSlot(sameSlot)}` : '新增孔位')
          : `覆盖同词条孔位 ${formatSlot(sameSlot)}；低于原孔位数值时按服务端规则只能嵌入`;
        onLog(
          isTarget
            ? `装配：${formatSlot(tmpSlot)}（${action}）`
            : `装配：${formatSlot(tmpSlot)}（与当前孔位同名，无法放弃，直接嵌入）`,
          isTarget ? 'success' : 'warn',
        );
        let replaceResp = null;
        try {
          replaceResp = await send('pearl_replace', { pearlId: ids.pearlId });
        } catch (e) {
          const emsg = String(e?.message || '');
          const desync = emsg.includes('200020') || emsg.includes('200760') || emsg.includes('界面已发生变化');
          if (desync && viewDesyncRecoverTimes < 2) {
            viewDesyncRecoverTimes += 1;
            onLog(`装配返回 ${emsg.includes('200760') ? '200760' : '200020'}（界面状态异常），重连账号后重试（第 ${viewDesyncRecoverTimes}/2 次）`, 'warn');
            const reconnected = await ensureReconnected();
            if (reconnected) {
              try { role = await refreshRole(); } catch (_e) { /* 保持旧数据 */ }
              await sleep(delayMs);
              continue;
            }
          }
          onLog(`装配请求失败：${emsg.substring(0, 60)}`, 'error');
          return { quenchTimes, done: false, reason: '装配失败' };
        }
        lastGiveUpKey = '';
        giveUpMissCount = 0;
        // 优先用装配响应同步数据，拿不到再拉一次角色
        const rr = replaceResp?.role ? toPlain(replaceResp.role) : null;
        if (rr?.pearlMap) {
          role = {
            ...(role || {}),
            ...(rr.items ? { items: { ...toPlain(role?.items), ...toPlain(rr.items) } } : {}),
            ...(rr.statistics ? { statistics: { ...toPlain(role?.statistics), ...toPlain(rr.statistics) } } : {}),
            pearlMap: mergePearlPatch(role?.pearlMap, rr.pearlMap),
          };
        } else {
          role = await refreshRole();
        }
        // 装配后回显孔位，便于核对是否真的装上（排查「丢失/洗出空」）
        onLog(`装配后孔位：${formatSlotSummary(findPearlEntry()?.pearl)}`, 'info');
        await sleep(delayMs);
        continue;
      }

      // ② 橙及以上「非目标」待选才需要确认放弃；目标词条一律走上面的装配分支，绝不放弃
      if (tmpSlot.colorId >= ORANGE_COLOR_ID && !targetIds.includes(tmpSlot.attrId)) {
        // 同一待选连续放弃失败 3 次才判定「卡住」，单次失败（偶发限流/界面抖动）会刷新数据后重试
        const giveUpStuck = candidateKey === lastGiveUpKey && giveUpMissCount >= 3;
        if (!giveUpStuck) {
          const why = '非目标';
          onLog(`放弃：${formatSlot(tmpSlot)}（${why}）`, 'warn');
          // 放弃前记录孔位：若放弃后这个原本不存在的词条突然出现在孔位里，
          // 说明服务端把「放弃」当成了「装配」，必须立刻停下（这就是「放弃不了反而嵌进去」）
          const hadAttrBefore = getPearlSlots(findPearlEntry()?.pearl)
            .some((slot) => slot && slot.attrId === tmpSlot.attrId);
          // ✅ 放弃请求（抓包协议）：tmpSlot 必须「原样回传」服务端下发的完整待选对象。
          //    精简成 {colorId,attrId,attrNum} 会被服务端判为无效请求（静默不处理），
          //    表现就是「放弃点了没反应、橙/红待选一直挂着」，这是曾经修过又被改回去的回归坑。
          //    注意 ConfirmResp 是「增量」数据：通常只回写 pearlMap[pearlId].seed，不携带 tmpSlot——
          //    不能用「响应里没 tmpSlot」来判定已清空，也不能指望紧随其后的 role_getroleinfo
          //    立刻反映清空（快照滞后），否则会反复读到旧待选、重复放弃甚至误报「放弃无效」。
          // 每次发送前重新求值：send() 内部重连后会重新拉取孔位数据，这里跟着用最新的待选/灵贝 id
          const buildConfirmPayload = () => {
            const live = findPearlEntry() || entry;
            const liveIds = resolvePearlIds(live);
            const rawNow = live?.pearl?.tmpSlot;
            const slot = (rawNow && typeof rawNow === 'object')
              ? toPlain(rawNow)
              : (normalizeSlot(rawNow) || normalizeSlot(rawTmpSlot) || tmpSlot || null);
            return { artifactId: liveIds.artifactId, pearlId: liveIds.pearlId, tmpSlot: slot };
          };
          let giveUpOk = false;
          let confirmSeed = null; // ConfirmResp 回写的 seed（当前词条响应的动态值，非固定）
          try {
            const resp = await send('pearl_confirm', buildConfirmPayload);
            const pm = resp?.role?.pearlMap ? toPlain(resp.role.pearlMap) : null;
            const respEntry = pm ? (pm[String(ids.pearlId)] || pm[Object.keys(pm)[0]]) : null;
            confirmSeed = toNum(respEntry?.seed, 0) || null;
            // 增量合并（别整条覆盖，否则会丢掉 colorId / seed / slotMap）
            if (pm) {
              role = { ...(role || {}), pearlMap: mergePearlPatch(role?.pearlMap, pm) };
            }
            // 注意：确认响应里若仍带着同一条待选是**正常**的——服务端只回写新 seed，
            // 待选要等下一手 pearl_quench 才丢弃，不能据此判「放弃未生效」。
            giveUpOk = true;
          } catch (e) {
            onLog(`放弃请求失败：${(e.message || '').substring(0, 60)}`, 'warn');
          }
          if (giveUpOk) {
            // ✅ 放弃成功后**不要本地清空 tmpSlot**：抓包/官方脚本（sendConfirmQuench → 立刻 quenchOnce）表明
            //    pearl_confirm 只是「确认放弃这条待选」（服务端回写一个新 seed），待选本身要等下一手
            //    pearl_quench 才真正被丢弃。若在这里把 tmpSlot 清成 null 再洗练，服务端视图对不上，
            //    会一直返回 200760「您当前看到的界面已发生变化」，重连也无济于事。
            //    所以这里只同步 seed，然后**不停留**、直接把这条待选（原样）+ 新 seed 交给下面的洗练。
            const pmLocal = toPlain(role?.pearlMap);
            const localKey = String(entry.key);
            if (pmLocal[localKey] && typeof pmLocal[localKey] === 'object' && confirmSeed != null) {
              pmLocal[localKey] = { ...pmLocal[localKey], seed: confirmSeed };
              role = { ...(role || {}), pearlMap: pmLocal };
            }
            lastGiveUpKey = '';
            giveUpMissCount = 0;
            justGaveUp = true;
            await sleep(delayMs);
            // 不 continue：落到下方 ⑤ 用「当前待选 + 新 seed」开新一手
          } else {
            // 放弃没成功：先拉一次真实角色数据，避免被本地滞后快照误导（误判成「一直没清空」）
            try {
              role = await refreshRole();
            } catch (_e) { /* 保持旧数据 */ }
            // ✅ 误装配检测：放弃后本不该出现的词条却进了孔位
            if (!hadAttrBefore) {
              const wronglyEquipped = getPearlSlots(findPearlEntry()?.pearl)
                .some((slot) => slot && slot.attrId === tmpSlot.attrId && slot.colorId === tmpSlot.colorId);
              if (wronglyEquipped) {
                onLog(`放弃被服务端当作装配：${formatSlot(tmpSlot)} 已写入孔位，立即停止以免继续误装`, 'error');
                return { quenchTimes, done: false, reason: '放弃被误装配' };
              }
            }
            // 校验放弃是否真的生效
            const after = normalizeSlot(findPearlEntry()?.pearl?.tmpSlot);
            const afterKey = after ? `${after.attrId}:${after.colorId}:${after.attrNum}` : '';
            if (afterKey === candidateKey) {
              lastGiveUpKey = candidateKey;
              giveUpMissCount++;
            } else {
              lastGiveUpKey = '';
              giveUpMissCount = 0;
            }
            await sleep(delayMs);
            continue;
          }
        } else {
          // ✅ 连续放弃无效时不再「直接洗练覆盖」：带着残留的橙/红待选继续洗练，
          //    服务端很容易把它当成要保留的词条写进孔位（表现为「放弃不了，反而嵌进去了」）。
          //    这里直接停下并把原因抛给界面，比误装配安全。
          onLog(`连续 ${giveUpMissCount} 次放弃无效（待选仍为 ${formatSlot(tmpSlot)}），已停止洗练避免误装配，请检查网络或账号是否被顶`, 'error');
          return { quenchTimes, done: false, reason: '放弃失败（待选未清空）' };
        }
      }
      }
    }

    // ③ 轮次上限已由循环顶部处理（本轮满 200 自动续轮），这里不再因「轮次已满」结束任务

    // ④ 灵贝用完 → 领邮件补充，刷新灵贝数量后继续洗；邮件可能分批到达，允许多次补充
    //    用本地预扣后的 shellCount 判断：服务端增量里常常不带背包数量，
    //    只看 getShellCount(role) 会一直认为灵贝充足，越洗越「用超」。
    if (shellCount <= 0) {
      if (mailRefillTimes >= mailRefillLimit) {
        onLog(`已领取邮件 ${mailRefillTimes} 次灵贝仍不足，停止洗练（已洗 ${quenchTimes} 次）`, 'warn');
        return { quenchTimes, done: false, reason: '灵贝不足' };
      }
      mailRefillTimes++;
      onLog(`灵贝已用完（已洗 ${quenchTimes} 次），第 ${mailRefillTimes} 次领取邮件补充…`, 'warn');
      try {
        await send('mail_claimallattachment', { category: 0 }, 10000);
      } catch (e) {
        /* ignore */
      }
      role = await refreshRole();
      const shellAfterRefill = getShellCount(role);
      shellCount = shellAfterRefill;
      onShellChange(shellAfterRefill);
      if (shellAfterRefill <= 0) {
        onLog('邮件领取后灵贝仍为 0，停止洗练', 'warn');
        return { quenchTimes, done: false, reason: '灵贝不足' };
      }
      onLog(`灵贝补充到 ${shellAfterRefill}，继续洗练`, 'success');
    }

    // ⑤ 洗练一次：
    //    tmpSlot = 「服务端下发的原始待选对象」原样回传（切勿精简字段，服务端会校验完整结构，
    //              精简成 {colorId,attrId,attrNum} 会被判 200020）；无待选时传 null，代表开新一手。
    //              ⚠️ 「确认放弃」之后必须把这条待选原样回传（服务端只是记账 + 换新 seed），
    //              传 null 会因视图不一致被拒（200760）。
    //    seed = 当前待选非橙色时发 0，否则发灵贝自身 seed（放弃后即 ConfirmResp 回写的新 seed）。
    const freshPearl = findPearlEntry()?.pearl || pearl;
    const rawCurrent = freshPearl?.tmpSlot;            // 原始待选（保留服务端所有字段）
    const currentTmp = normalizeSlot(rawCurrent);      // 仅用于判断颜色/是否为空
    // 载荷变体：优先原样回传原始待选；200020 时退回「精简待选」→「null」。成功的那种会被记住。
    // ⚠️ 每次发送前都从**当前** role 重新取待选/seed：send() 内部重连+刷新后会用到最新孔位数据，
    //    避免重连成功却仍拿旧待选去撞 200760。
    const buildQuenchPayload = (variant) => {
      const live = findPearlEntry() || entry;
      const livePearl = live?.pearl || pearl;
      const liveIds = resolvePearlIds(live);
      const base = { heroId: liveIds.heroId, artifactId: liveIds.artifactId, pearlId: liveIds.pearlId };
      const rawNow = livePearl?.tmpSlot;
      // ⚠️ 与服务端一致的「有没有待选」判定（游戏客户端 _getTmpSlot）：三字段**全** ≤0 才算没有，
      //    否则必须原样回传。服务端确实会下发 colorId=0（Blank）/attrNum=0 的半空待选，
      //    这种待选仍挂在服务端，若这里当成 null 发出去就会 200760（此前「洗出空」后必报错的原因）。
      const pendingNow = normalizeSlot(rawNow);
      // seed 规则与游戏客户端（_onClickConfirm）一致：
      //   无待选 → 0；待选非橙/红 → 0；橙/红（含刚确认放弃、服务端已回写新 seed）→ 灵贝自身 seed
      const seedNow = pendingNow
        ? (pendingNow.colorId < ORANGE_COLOR_ID ? 0 : toNum(livePearl?.seed, 0))
        : (justGaveUp ? toNum(livePearl?.seed, 0) : 0);
      if (variant === 0) return { ...base, tmpSlot: pendingNow ? (rawNow || pendingNow) : null, seed: seedNow }; // 原样回传
      if (variant === 1) return { ...base, tmpSlot: pendingNow, seed: seedNow };                                // 精简待选
      return { ...base, tmpSlot: null, seed: seedNow };                                                          // 无待选
    };
    // 原始待选若没有额外字段，variant0/1 等价，避免重复发一次
    const rawHasExtra = !!(rawCurrent && currentTmp && typeof rawCurrent === 'object'
      && Object.keys(rawCurrent).length > 3);
    // 刚放弃过：先用「待选原样回传」洗练（与服务端视图一致），不行再退到 null
    const variantOrder = justGaveUp
      ? (currentTmp ? [0, 2] : [0])
      : (currentTmp ? (rawHasExtra ? [0, 1, 2] : [0, 2]) : [0]);
    // 把上次成功的变体排到最前，避免每次都要多试一次
    if (preferredQuenchVariant > 0) {
      const idx = variantOrder.indexOf(preferredQuenchVariant);
      if (idx > 0) { variantOrder.splice(idx, 1); variantOrder.unshift(preferredQuenchVariant); }
    }
    let qResp = null;
    let lastQuenchErr = null;
    for (let vi = 0; vi < variantOrder.length; vi++) {
      try {
        qResp = await send('pearl_quench', () => buildQuenchPayload(variantOrder[vi]));
        if (variantOrder[vi] !== 0) {
          preferredQuenchVariant = variantOrder[vi];
          onLog(`洗练改用载荷变体 ${variantOrder[vi] + 1} 成功（tmpSlot=${variantOrder[vi] === 1 ? 'null' : '省略'}）`, 'success');
        }
        lastQuenchErr = null;
        break;
      } catch (e) {
        lastQuenchErr = e;
        const emsg = String(e?.message || '');
        // 200020 = 载荷结构不被接受；刚放弃过时的 200760 = 待选回传与服务端视图不一致，两者都值得换载荷再试。
        // 其他错误（限流/会话）交给统一处理。
        const tryNext = emsg.includes('200020')
          || (justGaveUp && (emsg.includes('200760') || emsg.includes('界面已发生变化')));
        if (!tryNext || vi >= variantOrder.length - 1) break;
        onLog(
          `洗练返回 ${emsg.includes('200760') ? '200760' : '200020'}，改用载荷变体 ${variantOrder[vi + 1] + 1}/${variantOrder.length} 重试…`,
          'warn',
        );
      }
    }
    if (lastQuenchErr) {
      const emsg = String(lastQuenchErr?.message || '');
      // 200020（载荷/界面状态异常）再重连一次仍可能恢复；
      // 200760 已由 send() 内部「重连 + 重新获取孔位数据」处理过，走到这里说明会话真的救不回来。
      const desync200020 = emsg.includes('200020');
      const viewDesync = desync200020 || emsg.includes('200760')
        || emsg.includes('界面已发生变化') || emsg.includes('刷新重新获取');
      if (desync200020 && viewDesyncRecoverTimes < 2) {
        viewDesyncRecoverTimes += 1;
        onLog(`洗练返回 200020（界面状态异常），重连账号后重试（第 ${viewDesyncRecoverTimes}/2 次）`, 'warn');
        const reconnected = await ensureReconnected();
        if (reconnected) {
          try {
            role = await refreshRole();
          } catch (_e) { /* 保持旧数据 */ }
          await sleep(delayMs);
          continue;
        }
        onLog('重连失败，停止洗练', 'error');
        return { quenchTimes, done: false, reason: '连接失效，重连失败' };
      }
      if (viewDesync) {
        onLog(`洗练请求失败：界面状态异常（${emsg.includes('200760') ? '200760' : '200020'}），已重连并重新获取孔位数据仍失败，请刷新页面或重新登录游戏后再试`, 'error');
        return { quenchTimes, done: false, reason: '界面状态异常，请刷新或重新登录' };
      }
      onLog(`洗练请求失败：${emsg.substring(0, 60)}`, 'error');
      // 刷新角色数据：若灵贝已用尽则交给 ④ 领邮件补充后继续，其余错误直接停止
      try {
        role = await refreshRole();
      } catch (_e) { /* 保持旧数据 */ }
      shellCount = getShellCount(role);
      if (shellCount <= 0) {
        await sleep(delayMs);
        continue;
      }
      return { quenchTimes, done: false, reason: '请求失败' };
    }
    quenchTimes++;
    commandsSinceSync++;
    viewDesyncRecoverTimes = 0; // 本次洗练成功，重置界面异常恢复计数
    // ✅ 直接以 QuenchResp 的 role 合并本地数据（items/statistics/pearlMap），
    //    不再每洗一次额外发 role_getroleinfo——多次穿插查询会打乱服务端界面状态，反而触发 200760。
    const shellBeforeThis = shellCount;
    if (qResp?.role) {
      const r = toPlain(qResp.role);
      role = {
        ...(role || {}),
        ...(r.items ? { items: { ...toPlain(role?.items), ...toPlain(r.items) } } : {}),
        ...(r.statistics ? { statistics: { ...toPlain(role?.statistics), ...toPlain(r.statistics) } } : {}),
        ...(r.pearlMap ? { pearlMap: mergePearlPatch(role?.pearlMap, r.pearlMap) } : {}),
      };
    }
    // 灵贝：响应带了背包新值就采用；没带就本地预扣 1（官方脚本 applyLocalQuenchFallback 同款）。
    // 否则服务端增量不含 items 时，卡片上的灵贝会一直停在洗练开始时的数字，和进度完全对不上。
    const shellFromRole = getShellCount(role);
    shellCount = shellFromRole === shellBeforeThis
      ? Math.max(0, shellBeforeThis - 1)
      : shellFromRole;
    // 本轮进度推进：role.statistics['wa:pearl'] 每手都会增量更新（累计值 → 按 200 取余换算本轮），
    // 先与它取较大值对齐，再用响应里的活动数据覆盖（与游戏内进度条同源）。
    // 只靠本地 +1，一旦服务端计数节奏不同（放弃/装配、跨轮清零）就会持续漂移，最后把灵贝用超。
    roundWashed += 1;
    roundProgress = Math.min(ROUND_LIMIT, Math.max(roundProgress + 1, getPearlProgress(role)));
    const activityNow = readPearlActivityProgress(qResp);
    if (activityNow && Number.isFinite(activityNow.progress)) {
      roundProgress = Math.min(ROUND_LIMIT, Math.max(0, activityNow.progress));
    }
    // 洗练后待选必然变化，重置「放弃无效」判定
    const afterQuench = normalizeSlot(findPearlEntry()?.pearl?.tmpSlot);
    const afterQuenchKey = afterQuench ? `${afterQuench.attrId}:${afterQuench.colorId}:${afterQuench.attrNum}` : '';
    // 记录本次洗出的词条，方便对照每一手的洗练结果
    if (afterQuench) {
      const validAfter = afterQuench.attrId >= 1 && afterQuench.colorId >= 1 && afterQuench.attrNum >= 1;
      if (validAfter) emptyRollResyncTimes = 0;
      onLog(`第 ${quenchTimes} 次洗出：${formatSlot(afterQuench)}`, validAfter ? 'info' : 'warn');
    }
    // 每 3 手向服务端核对一次活动进度（与游戏内官方脚本同频）。洗练响应多数情况下不带活动数据，
    // 只靠本地推算时间一长就会与游戏内进度脱节 —— 表现就是「进度对不上、次数/灵贝用超」。
    if (commandsSinceSync >= 3) {
      commandsSinceSync = 0;
      try {
        const act = await fetchPearlActivity(tokenStore, tokenId, 8000);
        if (act && Number.isFinite(act.progress) && act.progress !== currentProgress()) {
          onLog(`进度按活动数据校准：${currentProgress()}/${ROUND_LIMIT} → ${act.progress}/${ROUND_LIMIT}`, 'info');
          roundProgress = Math.min(ROUND_LIMIT, Math.max(0, act.progress));
        }
      } catch (_e) { /* 校准失败不打断洗练 */ }
    }
    // 上报实时进度，供账号卡片展示洗练进度、孔位与灵贝
    onProgress({
      quenchTimes,
      tmpSlot: afterQuench,
      progress: currentProgress(),
      shell: shellCount,
      slots: getSlotSummary(findPearlEntry()?.pearl),
    });
    if (afterQuenchKey !== lastGiveUpKey) {
      lastGiveUpKey = '';
      giveUpMissCount = 0;
    }
    // 洗练成功时待选一般会换成新词条；连续多次没变化说明请求未被服务端接受，及时停止避免空转
    if (afterQuenchKey && afterQuenchKey === candidateKey) {
      staleQuenchCount++;
      if (staleQuenchCount >= 3) {
        onLog(`连续 ${staleQuenchCount} 次洗练后待选未变化（${formatSlot(afterQuench)}），停止`, 'error');
        return { quenchTimes, done: false, reason: '洗练未生效' };
      }
    } else {
      staleQuenchCount = 0;
    }
    await sleep(delayMs);
  }

  return { quenchTimes, rounds: roundIndex, done: false, reason: `已完成 ${maxRounds} 轮洗练` };
}
