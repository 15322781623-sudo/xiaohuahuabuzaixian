/**
 * 营地任务 confId 1「挑战次数奖励」未达标 → 按已领取跳过的本地状态
 *
 * 背景：挑战次数奖励（confId 1）的达标门槛通常高于当日实际完成的挑战次数，
 * 领取时服务端返回 13000160/200020「未达标奖励无法领取」。由于当日无法再
 * 推进达标进度（次数已用尽 / 挑战已收场），若每次执行都重新请求，会反复
 * 空耗请求并重复输出「未达标」提示。
 *
 * 因此：当日首次确认 confId 1 未达标后，按「账号 + 自然日」本地记录，
 * 当日后续执行（营地奖励领取 / 营地挑战领奖）直接按已领取跳过，不再重复请求；
 * 营地挑战流程每次真正发起 club_attack 并收到响应后清除当日记录，
 * 以便挑战进度推进后（可能已达标）重新尝试领取。
 *
 * 次日日期变化自动失效，恢复正常尝试。
 */
const CAMP_CLAIM_SKIP_KEY = "camp-claim-not-met";

const dateKey = () => {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(
    d.getDate(),
  ).padStart(2, "0")}`;
};

const load = () => {
  try {
    return JSON.parse(localStorage.getItem(CAMP_CLAIM_SKIP_KEY)) || {};
  } catch {
    return {};
  }
};

const save = (obj) => {
  try {
    localStorage.setItem(CAMP_CLAIM_SKIP_KEY, JSON.stringify(obj));
  } catch {
    // 存储不可用时忽略：最多退回每日一次试探请求
  }
};

/**
 * 今日该账号挑战次数奖励（confId 1）是否已按已领取跳过
 */
export const isCampChallengeClaimedSkip = (tokenId) => {
  const o = load();
  const today = dateKey();
  return !!(o[tokenId] && o[tokenId][today] && o[tokenId][today].includes(1));
};

/**
 * 记录今日该账号挑战次数奖励（confId 1）未达标（此后当日按已领取跳过）
 */
export const markCampChallengeNotMet = (tokenId) => {
  const o = load();
  const today = dateKey();
  if (!o[tokenId]) o[tokenId] = {};
  if (!o[tokenId][today]) o[tokenId][today] = [];
  if (!o[tokenId][today].includes(1)) o[tokenId][today].push(1);
  save(o);
};

/**
 * 清除今日该账号挑战次数奖励（confId 1）的未达标记录（挑战进度推进后调用，恢复尝试领取）
 */
export const clearCampChallengeNotMet = (tokenId) => {
  const o = load();
  const today = dateKey();
  if (o[tokenId] && o[tokenId][today]) {
    delete o[tokenId][today];
    save(o);
  }
};
