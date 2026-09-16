/**
 * 营地篝火口径（依据 Club_GetInfoResp 真实响应确认，2026-09-16 抓包）
 * ============================================================================
 * 抓包实测字段（咸鱼监控_Club_GetInfoResp_响应_2026-09-16_11-19-43.json）：
 *
 *   club.weekScore = 936                  ← 本周俱乐部篝火
 *   club.dayScore  = 344                  ← 今日俱乐部篝火（= scoreMap[今天]）
 *   club.scoreMap  = { "2": 592, "3": 344 }  ← 按星期几拆分的每日俱乐部篝火
 *                                              （2=周二、3=周三；936 = 592 + 344）
 *   club.oppoMap   = { "2":…, "3":…, "4":… } ← 按星期几给出三天（周二~周四）的对阵营地
 *   members[x]     = { roleId, name, headImg, score, lordSkinId, petId, petEvo,
 *                      defeated, failCnt, challengeCnt, mirror }
 *   30 名成员 score 之和 = 936 = club.weekScore   ← 成员 score 是「周累计」
 *
 * ⚠️ 关键结论：**成员级没有「今日篝火」字段**（成员只有周累计 score）。
 *    今日维度只存在于俱乐部级（dayScore / scoreMap）。因此：
 *      · 成员行展示「周篝火」= member.score
 *      · 「今日篝火」只用于俱乐部总览 = club.dayScore
 *    曾按「成员应与俱乐部级同构、也有 dayScore」推断过一次，已被抓包证伪并纠正。
 * ============================================================================
 * 「营地战报」与「烽火进攻统计」共用本文件，避免两处口径漂移。
 */

/** 营地战当天判定用的星期键（与服务端 scoreMap / oppoMap 的键一致：0=周日…6=周六） */
export const campDayKey = (date = new Date()) => String(date.getDay());

/**
 * 成员周篝火（周累计；全体成员之和 = club.weekScore）
 * @param {object} member club.members[x] / oppoMap.*.defenders[x]
 * @returns {number}
 */
export function memberWeekScore(member) {
  return Number(member?.score) || 0;
}

/**
 * 俱乐部今日篝火：优先 club.dayScore；缺失时回退 scoreMap[今天]
 * @param {object} club reportData.club
 * @returns {number}
 */
export function clubDayScore(club) {
  if (!club) return 0;
  if (club.dayScore !== undefined && club.dayScore !== null) {
    return Number(club.dayScore) || 0;
  }
  return clubScoreOfDay(club, campDayKey()) ?? 0;
}

/**
 * 俱乐部某一天的篝火（scoreMap[星期几]）
 * @param {object} club
 * @param {string} dayKey 星期键，如 "3"
 * @returns {number|null} 该日无记录时返回 null（区别于 0）
 */
export function clubScoreOfDay(club, dayKey) {
  const map = club?.scoreMap;
  if (!map || typeof map !== "object") return null;
  const v = map[dayKey];
  return v === undefined || v === null ? null : Number(v) || 0;
}

/**
 * 今日的对阵营地条目（oppoMap[今天]）
 * oppoMap 会一次性给出整个营地战周期（周二~周四）三天的对手，只有今天的才是当日对打目标；
 * 展示「今日战报」必须只取这一条，否则会把其它天的对手混进来。取不到时返回 null。
 * @param {object} club
 * @returns {object|null}
 */
export function todayOppo(club) {
  const map = club?.oppoMap;
  if (!map || typeof map !== "object") return null;
  return map[campDayKey()] || null;
}
