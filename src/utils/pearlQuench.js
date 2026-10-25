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

export const PEARL_ATTR_OPTIONS = Object.entries(PEARL_ATTRS).map(([id, conf]) => ({
  label: conf.name,
  value: Number(id),
}));

export const PEARL_COLOR_NAMES = { 0: '任意', 1: '白', 2: '绿', 3: '蓝', 4: '紫', 5: '橙', 6: '红' };
export const PEARL_COLOR_HEX = { 0: '#94a3b8', 1: '#e2e8f0', 2: '#4ade80', 3: '#60a5fa', 4: '#a78bfa', 5: '#fb923c', 6: '#f87171' };

const SHELL_ITEM_ID = 1033; // 灵贝
const ROUND_LIMIT = 200; // 每轮洗练上限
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

const getFishBaseId = (artifactId) => {
  const raw = String(artifactId || '');
  if (!raw || raw === '-1' || raw === '0') return '';
  if (FISH_NAME_MAP[raw]) return raw;
  if (/^\d{5}$/.test(raw)) return raw.slice(0, 4);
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
  list.sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    return a.heroId - b.heroId;
  });
  return list;
}

export const getPearlProgress = (role) => toNum(toPlain(role?.statistics)?.['wa:pearl'], 0);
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
  return getPearlSlots(pearl).map((slot) => (slot
    ? { text: formatSlot(slot), color: PEARL_COLOR_HEX[slot.colorId] || '#94a3b8' }
    : { text: '空孔位', color: '#475569' }));
}

/** 提取孔位上已有的词条 attrId（去重），用于「按已有孔位定向洗练」 */
export function getExistingAttrIds(pearl) {
  return [...new Set(getPearlSlots(pearl).map((slot) => slot?.attrId).filter((id) => id > 0))];
}

/**
 * 生成洗练目标词条：
 *  - 孔位上已有词条 → 只洗这些已有词条（例：丹心孔位已是橙暴击/紫减伤/橙破甲，就把这三条洗到红），
 *    此时忽略界面所选目标词条；
 *  - 完全没有孔位信息（空灵贝/未洗过的金鱼）→ 才使用界面选择的目标词条。
 */
export function buildPearlTargetIds(pearl, fallbackIds = []) {
  const slotAttrIds = getPearlSlots(pearl)
    .map((slot) => (slot && slot.attrId > 0 ? slot.attrId : 0))
    .filter((id) => id > 0);
  if (slotAttrIds.length > 0) return slotAttrIds;
  return fallbackIds.filter((id) => id > 0);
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
 * 对单个金鱼执行洗练，直到三孔达标 / 次数用尽 / 轮次满 / 灵贝不足。
 * @returns {{quenchTimes:number, done:boolean, reason:string}}
 */
export async function runPearlQuenchForFish(tokenStore, tokenId, fish, options = {}) {
  const {
    targetIds = [],
    minColor = 0,
    minAttrNum = 0,
    maxTimes = 200,
    delayMs = 400,
    mailRefillLimit = 5,
    onLog = () => {},
    onShellChange = () => {},
    onProgress = () => {},
    shouldStop = () => false,
  } = options;

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const send = (cmd, params, timeout = 10000) => tokenStore.sendMessageWithPromise(tokenId, cmd, params, timeout);

  if (targetIds.length === 0) {
    onLog('没有可用目标词条（孔位无词条且未选目标），跳过', 'warn');
    return { quenchTimes: 0, done: false, reason: '未设置目标词条' };
  }
  // 已有孔位词条时只需把这些词条洗到目标品质；无孔位信息时按所选目标凑满 3 条
  const requiredCount = Math.min(3, targetIds.length);

  let role = await fetchRoleInfo(tokenStore, tokenId);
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

  let quenchTimes = 0;
  let lastGiveUpKey = '';
  let giveUpMissCount = 0;
  let staleQuenchCount = 0;
  let mailRefillTimes = 0; // 本次洗练中领取邮件补灵贝的次数
  while (quenchTimes < maxTimes) {
    if (shouldStop()) return { quenchTimes, done: false, reason: '已停止' };

    const entry = findPearlEntry();
    if (!entry) return { quenchTimes, done: false, reason: '未找到该金鱼的灵贝数据' };
    const pearl = entry.pearl;
    const ids = resolvePearlIds(entry);
    // 灵贝被锁定（游戏内 locked）时服务端不接受洗练/放弃
    if (pearl?.locked) {
      onLog('该灵贝已锁定，无法洗练，请先在游戏内解锁', 'warn');
      return { quenchTimes, done: false, reason: '灵贝已锁定' };
    }

    const progress = getSlotProgress(pearl, targetIds, minColor, minAttrNum);
    if (progress.targetCount >= requiredCount && progress.valueCount >= requiredCount) {
      onLog(`目标词条达标（${progress.valueCount}/${requiredCount}）：${formatSlotSummary(pearl)}`, 'success');
      return { quenchTimes, done: true, reason: '已完成' };
    }

    const slots = getPearlSlots(pearl);
    const hasEmptySlot = slots.some((slot) => !slot || slot.attrId <= 0);
    const rawTmpSlot = pearl?.tmpSlot;
    const tmpSlot = normalizeSlot(rawTmpSlot);
    const candidateKey = tmpSlot ? `${tmpSlot.attrId}:${tmpSlot.colorId}:${tmpSlot.attrNum}` : '';
    if (candidateKey !== lastGiveUpKey) giveUpMissCount = 0;
    // 上报当前孔位与灵贝数量，界面实时显示
    onProgress({
      quenchTimes,
      tmpSlot,
      shell: getShellCount(role),
      slots: getSlotSummary(pearl),
    });

    if (tmpSlot) {
      const isTarget = targetIds.includes(tmpSlot.attrId);
      const meetsColor = !minColor || tmpSlot.colorId >= minColor;
      const meetsNum = !minAttrNum || tmpSlot.attrNum >= minAttrNum;
      // 已有同词条孔位（例：孔位上已是橙暴击）→ 只有待选更优才值得覆盖，避免用低品质覆盖已有目标
      const sameSlot = slots.find((slot) => slot && slot.attrId === tmpSlot.attrId) || null;
      const betterThanSame = !sameSlot
        || tmpSlot.colorId > sameSlot.colorId
        || (tmpSlot.colorId === sameSlot.colorId && tmpSlot.attrNum > sameSlot.attrNum);

      // ① 命中目标 + 颜色/数值达标 + 优于已有同词条 → 装配（把已有橙/紫目标词条洗成红）
      if (isTarget && meetsColor && meetsNum && betterThanSame && (sameSlot || hasEmptySlot)) {
        const action = sameSlot ? `替换 ${formatSlot(sameSlot)}` : '新增孔位';
        onLog(`装配：${formatSlot(tmpSlot)}（${action}）`, 'success');
        try {
          await send('pearl_replace', { pearlId: ids.pearlId });
        } catch (e) {
          onLog(`装配请求失败：${(e.message || '').substring(0, 60)}`, 'error');
        }
        lastGiveUpKey = '';
        giveUpMissCount = 0;
        role = await fetchRoleInfo(tokenStore, tokenId);
        await sleep(delayMs);
        continue;
      }

      // ② 橙及以上待选（游戏需确认放弃）：非目标 / 颜色或数值未达标 / 不如已有同词条 → 放弃，继续洗到红
      if (tmpSlot.colorId >= ORANGE_COLOR_ID) {
        const giveUpStuck = candidateKey === lastGiveUpKey && giveUpMissCount > 0;
        if (!giveUpStuck) {
          const why = !isTarget ? '非目标' : (!betterThanSame ? '不如已有同词条' : '未达标');
          onLog(`放弃：${formatSlot(tmpSlot)}（${why}）`, 'warn');
          try {
            await send('pearl_confirm', {
              artifactId: ids.artifactId,
              pearlId: ids.pearlId,
              tmpSlot: rawTmpSlot || tmpSlot,
            });
          } catch (e) {
            onLog(`放弃请求失败：${(e.message || '').substring(0, 60)}`, 'error');
          }
          role = await fetchRoleInfo(tokenStore, tokenId);
          // 校验放弃是否真的生效：待选没变化说明服务端没接受，下一轮改为直接洗练覆盖，避免死循环刷屏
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
        onLog(`放弃未生效（待选仍为 ${formatSlot(tmpSlot)}），改为直接洗练覆盖`, 'warn');
        lastGiveUpKey = '';
        giveUpMissCount = 0;
      }
    }

    // ③ 轮次上限
    if (getPearlProgress(role) >= ROUND_LIMIT) {
      onLog(`当前轮灵贝进度已到 ${ROUND_LIMIT}，停止`, 'warn');
      return { quenchTimes, done: false, reason: '轮次已满' };
    }

    // ④ 灵贝用完 → 领邮件补充，刷新灵贝数量后继续洗；邮件可能分批到达，允许多次补充
    if (getShellCount(role) <= 0) {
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
      role = await fetchRoleInfo(tokenStore, tokenId);
      const shellAfterRefill = getShellCount(role);
      onShellChange(shellAfterRefill);
      if (shellAfterRefill <= 0) {
        onLog('邮件领取后灵贝仍为 0，停止洗练', 'warn');
        return { quenchTimes, done: false, reason: '灵贝不足' };
      }
      onLog(`灵贝补充到 ${shellAfterRefill}，继续洗练`, 'success');
    }

    // ⑤ 洗练一次（有残留待选时把它原样回传，服务端会直接用新词条覆盖）
    const seed = tmpSlot && tmpSlot.colorId < ORANGE_COLOR_ID ? 0 : toNum(pearl?.seed, 0);
    try {
      await send('pearl_quench', {
        heroId: ids.heroId,
        artifactId: ids.artifactId,
        pearlId: ids.pearlId,
        tmpSlot: rawTmpSlot || tmpSlot,
        seed,
      });
    } catch (e) {
      onLog(`洗练请求失败：${(e.message || '').substring(0, 60)}`, 'error');
      // 刷新角色数据：若灵贝已用尽则交给 ④ 领邮件补充后继续，其余错误直接停止
      try {
        role = await fetchRoleInfo(tokenStore, tokenId);
      } catch (_e) { /* 保持旧数据 */ }
      if (getShellCount(role) <= 0) {
        await sleep(delayMs);
        continue;
      }
      return { quenchTimes, done: false, reason: '请求失败' };
    }
    quenchTimes++;
    role = await fetchRoleInfo(tokenStore, tokenId);
    // 洗练后待选必然变化，重置「放弃无效」判定
    const afterQuench = normalizeSlot(findPearlEntry()?.pearl?.tmpSlot);
    const afterQuenchKey = afterQuench ? `${afterQuench.attrId}:${afterQuench.colorId}:${afterQuench.attrNum}` : '';
    // 记录本次洗出的词条，方便对照每一手的洗练结果
    if (afterQuench) {
      onLog(`第 ${quenchTimes} 次洗出：${formatSlot(afterQuench)}`, 'info');
    }
    // 上报实时进度，供账号卡片展示洗练进度、孔位与灵贝
    onProgress({
      quenchTimes,
      tmpSlot: afterQuench,
      shell: getShellCount(role),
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

  return { quenchTimes, done: false, reason: '达到洗练次数上限' };
}
