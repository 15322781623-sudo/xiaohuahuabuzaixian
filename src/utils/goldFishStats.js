// 金鱼达标账号统计 - 计算工具
// 判定规则（与账号卡片 TokenCard.vue 中金鱼达标标签完全一致）：
//   金砖 ≥ 24万、招募令 ≥ 3400、宝箱积分 ≥ 32000、金鱼竿 ≥ 750
//   联动减免：金砖超出 24 万的部分每满 10 万，金鱼竿要求降低 50，最低 250。

const getItemCount = (items, id) => {
  if (!items) return 0;
  if (Array.isArray(items)) {
    const found = items.find(it => Number(it.id ?? it.itemId) === id);
    return found ? Number(found.num ?? found.count ?? found.quantity ?? 0) : 0;
  }
  const node = items[String(id)] ?? items[id];
  if (node == null) return 0;
  if (typeof node === 'number') return node;
  if (typeof node === 'object') return Number(node.num ?? node.count ?? node.quantity ?? 0);
  return Number(node) || 0;
};

// 根据 roleInfo 计算金鱼达标状态
// roleInfo 兼容两种数据路径：{ role: {...} } 或直接是 role 对象
export const calcGoldFishStatus = (roleInfo) => {
  const empty = {
    gold: 0, recruitTickets: 0, boxScore: 0, bronzeCount: 0, goldChestCount: 0, platinumCount: 0, goldRods: 0,
    goldTarget: 240000, recruitTarget: 3400, boxesTarget: 32000, rodsTarget: 750,
    goldMet: false, recruitMet: false, boxesMet: false, rodsMet: false, allMet: false,
    hasData: false,
  };
  const role = roleInfo?.role || roleInfo;
  if (!role) return { ...empty };

  const items = role?.items || role?.itemList || role?.bag?.items || role?.inventory || null;
  // 金砖：role.diamond（注意 role.gold 是金币）
  const gold = Number(role?.diamond) || 0;
  // 招募令：itemId 1001
  const recruitTickets = getItemCount(items, 1001);
  // 宝箱积分：青铜(2002)10分、黄金(2003)20分、铂金(2004)50分
  const bronzeCount = getItemCount(items, 2002);
  const goldChestCount = getItemCount(items, 2003);
  const platinumCount = getItemCount(items, 2004);
  const boxScore = bronzeCount * 10 + goldChestCount * 20 + platinumCount * 50;
  // 金鱼竿：itemId 1012
  const goldRods = getItemCount(items, 1012);

  const goldTarget = 240000;
  const recruitTarget = 3400;
  const boxesTarget = 32000;
  const goldExcessSteps = Math.floor(Math.max(0, gold - goldTarget) / 100000);
  const rodsTarget = Math.max(250, 750 - goldExcessSteps * 50);

  const goldMet = gold >= goldTarget;
  const recruitMet = recruitTickets >= recruitTarget;
  const boxesMet = boxScore >= boxesTarget;
  const rodsMet = goldRods >= rodsTarget;
  const allMet = goldMet && recruitMet && boxesMet && rodsMet;

  return {
    gold, recruitTickets, boxScore, bronzeCount, goldChestCount, platinumCount, goldRods,
    goldTarget, recruitTarget, boxesTarget, rodsTarget,
    goldMet, recruitMet, boxesMet, rodsMet, allMet,
    hasData: true,
  };
};

// 缺项名称列表（未达标的项，用于界面提示）
export const calcGoldFishShortage = (status) => {
  const shortage = [];
  if (!status) return shortage;
  if (!status.goldMet) shortage.push('金砖');
  if (!status.recruitMet) shortage.push('招募令');
  if (!status.boxesMet) shortage.push('宝箱积分');
  if (!status.rodsMet) shortage.push('金鱼竿');
  return shortage;
};

// 数字格式化（万）
export const formatWan = (n) => {
  if (n == null) return '0';
  return n >= 10000 ? (Math.floor(n / 1000) / 10).toFixed(1) + '万' : String(n);
};

// 达标条件说明文案
export const GOLD_FISH_RULE_TEXT = '金砖24万+ / 招募令3400+ / 宝箱积分32000+ / 金鱼竿750+（金砖每超10万鱼竿减免50，最低250）';
