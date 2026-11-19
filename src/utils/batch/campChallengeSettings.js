/**
 * 营地挑战预设（每账号一份）：默认值、标准化与存取。
 *
 * 从 tasksClub.js 抽出：主页面（BatchDailyTasks）与各页签组件在打开配置弹窗时
 * 就要读取/保存该设置，而营地挑战任务逻辑本体已改为按需懒加载；为避免「读设置
 * 就必须静态引入整个 tasksClub.js」，独立成小模块。tasksClub.js 亦从本模块导入，
 * 保持单一数据源。
 */

// 上/中/下区显示名（区域索引 0=上 1=中 2=下）
export const CAMP_REGION_LABEL = ["上", "中", "下"];
// 「优先清空区域」配置值 → 区域索引；auto=自动（剩余最少）
export const CAMP_REGION_FIRST_INDEX = { auto: -1, top: 0, middle: 1, bottom: 2 };

export const CAMP_SETTINGS_KEY = "camp-challenge-settings";
export const DEFAULT_CAMP_CHALLENGE_SETTINGS = {
  strategy: "clearArea", // clearArea清空区域优先 | rewardFirst挑战奖励优先 | airdropOnly仅空投
  targetFilter: "none", // none无限制 | commanderGeneral仅统帅骁将 | hardHell仅困难炼狱 | both两者（仅挑战奖励优先策略生效）
  difficultyFilter: "none", // none无限制 | normal仅普通 | hard仅困难 | hell仅炼狱（清空区域优先策略按难度筛选守军）
  excludeLineups: [], // 排除阵容（LINEUP_RULES 的 name）
  cowardEnabled: true, // 畏首畏尾总开关：关闭后不因对手过强而退缩
  powerRatio: 2.5, // 对手战力是自己 N 倍时退缩（0.8~5.0，默认 2.5）
  quenchDiff: 30, // 对手总红淬炼比自己多 N 点时退缩（0~200，0=不按红淬退缩；默认 30）
  formation: "peach", // peach盐场蟠桃预设（账号"盐场蟠桃"配置的预设槽，0=跟随当前不切换）| arena竞技场阵容 | current不切换
  behavior: "airdrop", // 已统一为单一行为：真人无把握时收手，收尾空投补足击败数（字段保留仅为兼容旧配置）
  maxConsecutiveFail: 2, // 同一对手连续失败上限 1~10（默认2：失败2次就换打其他成员）
  regionFirst: "auto", // 清空区域优先时优先清空的区域: auto自动(剩余最少) | top上区 | middle中区 | bottom下区
};

const clampNum = (v, min, max, dft) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return dft;
  return Math.min(max, Math.max(min, n));
};
// 统一标准化：合并默认值 + 兼容旧默认组合 + 数值钳制 + 数组字段兜底
const normalizeCampSettings = (s) => {
  const out = { ...DEFAULT_CAMP_CHALLENGE_SETTINGS, ...(s || {}) };
  // 兼容旧版默认值：曾保存过旧默认（竞技场阵容+屡战屡败3，即未自定义的旧默认组合）时升级为新默认（盐场蟠桃预设+失败2次换人）
  if (out.formation === "arena" && out.maxConsecutiveFail === 3) {
    out.formation = "peach";
    out.maxConsecutiveFail = 2;
  }
  out.cowardEnabled = out.cowardEnabled !== false;
  out.powerRatio = clampNum(out.powerRatio, 0.8, 5.0, 2.5);
  // ✅ 红淬炼判定从「倍数」改为「绝对差值」：倍数语义在低红淬账号下失真
  // （自身红淬 4 时，2.5 倍阈值=10，红淬 10+ 的对手几乎全被跳过）。
  // quenchRatio 字段废弃，旧配置里的残留值直接清理
  out.quenchDiff = clampNum(out.quenchDiff, 0, 200, 30);
  delete out.quenchRatio;
  out.maxConsecutiveFail = Math.round(clampNum(out.maxConsecutiveFail, 1, 10, 2));
  if (!(out.regionFirst in CAMP_REGION_FIRST_INDEX)) out.regionFirst = "auto";
  if (!["none", "normal", "hard", "hell"].includes(out.difficultyFilter)) out.difficultyFilter = "none";
  if (!Array.isArray(out.excludeLineups)) out.excludeLineups = [];
  // ✅ 行为管理已简化为单一策略：旧配置的 pause / useAll 一律归一到 airdrop
  // （空投不占挑战次数且无道具消耗，pause 的「收手不空投」只会少拿击败数；
  //   useAll 的「连败后继续硬打」属于白送攻击次数），避免老配置读出无效值
  out.behavior = "airdrop";
  return out;
};
// 营地挑战预设支持"每账号一份"：camp-challenge-settings:{tokenId} 为账号独立预设。
// 账号未单独保存过时不再沿用可能已过时的全局旧版保存值，直接按应用默认执行（出战阵容默认=盐场蟠桃预设）。
// 不带 tokenId 读取全局 camp-challenge-settings，仅供旧调用方作为基线（兼容历史数据）。
const campAccountKey = (tokenId) =>
  tokenId ? `${CAMP_SETTINGS_KEY}:${tokenId}` : CAMP_SETTINGS_KEY;
// 账号是否已保存过独立营地挑战预设
const hasSavedCampSettings = (tokenId) => {
  if (!tokenId) return false;
  try {
    return !!localStorage.getItem(campAccountKey(tokenId));
  } catch (e) {
    return false;
  }
};
// 读取指定作用域下已保存的设置（无记录/解析失败时返回应用默认）
const loadCampSettings = (tokenId) => {
  try {
    const raw = localStorage.getItem(campAccountKey(tokenId));
    if (!raw) return normalizeCampSettings({});
    return normalizeCampSettings(JSON.parse(raw));
  } catch (e) {
    return normalizeCampSettings({});
  }
};
export const loadCampChallengeSettings = (tokenId) => {
  // 账号粒度（tokenId）：独立预设优先；未单独保存的新账号直接返回应用默认（出战阵容=盐场蟠桃预设）
  if (tokenId) {
    return hasSavedCampSettings(tokenId) ? loadCampSettings(tokenId) : normalizeCampSettings({});
  }
  // 全局粒度：读取全局保存值作为默认基线，兼容历史数据
  return loadCampSettings();
};
export const saveCampChallengeSettings = (settings, tokenId) => {
  const merged = normalizeCampSettings({
    ...loadCampChallengeSettings(tokenId),
    ...(settings || {}),
  });
  try {
    localStorage.setItem(campAccountKey(tokenId), JSON.stringify(merged));
  } catch (e) {
    // 存储失败（如空间不足）时忽略，仍返回内存中的标准化结果
  }
  return merged;
};