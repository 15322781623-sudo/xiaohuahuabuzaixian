/**
 * 成员「今日篝火」推算（服务端不下发，靠按天快照差分自己算）
 * ============================================================================
 * 依据（Club_GetInfoResp 2026-09-16 抓包，数值可复核）：
 *   club.weekScore = 936 = Σ成员 score        ← 成员 score 是「本期(phase)累计」
 *   club.dayScore  = 344 = scoreMap[今天]     ← 俱乐部「今日」新增
 *   scoreMap = { 周二 592, 今天 344 }，592 + 344 = 936 = weekScore
 *
 * 由「weekScore = Σ成员累计」与「weekScore = Σ每日新增」可推出恒等式：
 *
 *     Σ(成员今日新增) === club.dayScore
 *
 * 也就是说：只要拿到「今天之前」的那份成员累计快照当基线，就能把服务端不发的
 * 成员今日值算出来：
 *
 *     成员今日 = 成员当前累计 − 基线累计
 *
 * 被掠夺/失守会掉分，所以结果允许为负（负值本身就是有效信息）。
 * ============================================================================
 * 基线取法（按优先级）：
 *   ① 今天之前、且与本响应同一 phase 的**最后一份**快照（日期新者优先；
 *      同一天时本账号优先，其次借用其它账号的同俱乐部快照——成员名单重合度
 *      ≥80% 才采信，避免串到别的俱乐部）
 *      · 同一天多次抓取只保留最后一份 → 昨天最后一份就是「昨天收盘值」，最准
 *   ② 若 weekScore === dayScore，说明本期到今天就一份累计（周期首个战斗日）
 *      → 基线按 0 处理，今日 = 当前累计
 *   ③ 其它情况（本地没有任何可用基线，如首次使用）→ 今日未知，返回 map = null
 *      UI 显示「—」，并在次日抓取后自动可算
 *
 * 自检：matched = (Σ今日 === club.dayScore)。不等说明基线不完整（例如基线是昨天
 * 中途抓的、或跳过了几天），此时数值会偏大，UI 应把 baselineSpanDays 一并提示。
 * ============================================================================
 * 落库策略：localStorage，key = camp_member_snap:{accountKey}，按日期存放，
 * 保留最近 SNAPSHOT_DAYS 天（同一天覆盖）。与项目既有「按 tokenId 存 localStorage」
 * 的约定一致（见 utils/batch/tasksStore.js）。
 */

import { clubDayScore } from "@/utils/campScore";

export const SNAPSHOT_PREFIX = "camp_member_snap:";
export const SNAPSHOT_DAYS = 14;

const pad2 = (n) => String(n).padStart(2, "0");

/** 本地日期键 YYYY-MM-DD（用本地时区，和服务端的「今天」对齐） */
export function campDateKey(date = new Date()) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** 两个日期键相差的天数（b 晚于 a 时为正） */
function daysBetween(aKey, bKey) {
  const toTs = (k) => {
    const [y, m, d] = String(k).split("-").map(Number);
    return new Date(y, (m || 1) - 1, d || 1).getTime();
  };
  return Math.round((toTs(bKey) - toTs(aKey)) / 86400000);
}

function loadStore(accountKey) {
  try {
    const raw = localStorage.getItem(SNAPSHOT_PREFIX + accountKey);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (error) {
    console.warn("[营地快照] 读取失败:", error);
    return {};
  }
}

function saveStore(accountKey, store) {
  try {
    localStorage.setItem(SNAPSHOT_PREFIX + accountKey, JSON.stringify(store));
  } catch (error) {
    console.warn("[营地快照] 写入失败:", error);
  }
}

/** 读取某账号的历史快照（调试/排查用） */
export function readCampSnapshots(accountKey) {
  return accountKey ? loadStore(accountKey) : {};
}

/** 枚举本地所有账号的快照仓库（借用其它账号的基线用），排除 excludeKey 自己 */
function allSnapshotStores(excludeKey) {
  const out = [];
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(SNAPSHOT_PREFIX)) continue;
      const owner = key.slice(SNAPSHOT_PREFIX.length);
      if (owner === excludeKey) continue;
      const parsed = (() => {
        try {
          const raw = localStorage.getItem(key);
          const v = raw ? JSON.parse(raw) : {};
          return v && typeof v === "object" ? v : {};
        } catch (e) {
          return {};
        }
      })();
      out.push({ owner, store: parsed });
    }
  } catch (error) {
    console.warn("[营地快照] 枚举账号快照失败:", error);
  }
  return out;
}

/**
 * 判断候选快照与本响应是否「同一俱乐部」：成员 roleId 名单重合度 ≥80%。
 * 同俱乐部不同账号抓到的成员名单几乎一致；不同俱乐部重合度趋近 0。
 */
function sameClubMembers(currentScores, snapMembers) {
  const curKeys = Object.keys(currentScores || {});
  const snapKeys = Object.keys(snapMembers || {});
  if (!curKeys.length || !snapKeys.length) return false;
  const cur = new Set(curKeys);
  let inter = 0;
  snapKeys.forEach((k) => {
    if (cur.has(k)) inter += 1;
  });
  return inter / Math.max(curKeys.length, snapKeys.length) >= 0.8;
}

/**
 * 记录本次快照并推算成员「今日篝火」。
 * @param {object} club 响应中的 club 节点（含 members / weekScore / dayScore / scoreMap / phase）
 * @param {string|number} accountKey 账号标识（一般传 tokenId）
 * @returns {{
 *   map: Object<string, number>|null,   // roleId → 今日篝火（可为负）；null = 未知
 *   sumToday: number|null,              // Σ成员今日
 *   clubDay: number,                    // 俱乐部今日（club.dayScore）
 *   matched: boolean|null,              // Σ今日 是否等于 club.dayScore
 *   source: 'snapshot'|'phase-first-day'|'none',
 *   baselineDate: string|null,          // 基线快照日期；source=phase-first-day 时为 null
 *   baselineFrom: string|null,          // 基线所属账号（借用其它账号时 ≠ accountKey）
 *   baselineSpanDays: number|null       // 基线距今天数（>1 表示跨了多天，数值含多日）
 * }}
 */
export function resolveMemberToday(club, accountKey) {
  const day = clubDayScore(club);
  const week = Number(club?.weekScore) || 0;
  const phase = club?.phase === undefined || club?.phase === null ? "" : String(club.phase);

  const current = {};
  Object.values(club?.members || {}).forEach((m) => {
    if (!m) return;
    const key = String(m.roleId ?? "");
    if (key) current[key] = Number(m.score) || 0;
  });

  const result = {
    map: null,
    sumToday: null,
    clubDay: day,
    matched: null,
    source: "none",
    baselineDate: null,
    baselineFrom: null,
    baselineSpanDays: null,
  };

  // 没有成员数据（异常响应/非我方俱乐部）→ 不落库、不推算
  if (!Object.keys(current).length) return result;

  const today = campDateKey();

  // ---- 选基线 ----
  // 本账号与其它账号（同俱乐部）的过往快照一起成为候选：日期新者优先，
  // 同一天本账号优先；其它账号的快照须通过「同一俱乐部」成员名单校验。
  let baseline = null;
  if (week === day) {
    // 本期到今天为止只有一份累计，说明今天之前本期没有得分 → 基线为 0
    baseline = {};
    result.source = "phase-first-day";
  } else if (accountKey) {
    const candidates = [];
    const own = loadStore(accountKey);
    Object.keys(own).forEach((d) => {
      if (d < today) candidates.push({ date: d, snap: own[d], own: true });
    });
    allSnapshotStores(accountKey).forEach(({ owner, store }) => {
      Object.keys(store).forEach((d) => {
        if (d < today) candidates.push({ date: d, snap: store[d], own: false, owner });
      });
    });
    candidates.sort((x, y) =>
      x.date === y.date ? (y.own ? 1 : -1) - (x.own ? 1 : -1) : y.date.localeCompare(x.date),
    );
    for (const c of candidates) {
      const snap = c.snap;
      if (!snap || !snap.members || typeof snap.members !== "object") continue;
      // 跨周期（phase 变了）不沿用上一期的累计
      if (phase && snap.phase && String(snap.phase) !== phase) continue;
      // 借用其它账号的快照时，须确认是同一家俱乐部（成员名单重合度 ≥80%）
      if (!c.own && !sameClubMembers(current, snap.members)) continue;
      baseline = snap.members;
      result.baselineDate = c.date;
      result.baselineFrom = c.own ? accountKey : c.owner;
      result.baselineSpanDays = daysBetween(c.date, today);
      result.source = "snapshot";
      break;
    }
  }

  // ---- 落库：无论这次能否算出今日，都要记录，供之后的日子当基线 ----
  if (accountKey) {
    const store = loadStore(accountKey);
    store[today] = {
      phase,
      weekScore: week,
      dayScore: day,
      at: Date.now(),
      members: current,
    };
    Object.keys(store)
      .sort()
      .reverse()
      .slice(SNAPSHOT_DAYS)
      .forEach((d) => delete store[d]);
    saveStore(accountKey, store);
  }

  if (!baseline) return result; // source: 'none' → 今日未知

  const map = {};
  let sum = 0;
  Object.keys(current).forEach((roleId) => {
    const value = current[roleId] - (Number(baseline[roleId]) || 0);
    map[roleId] = value;
    sum += value;
  });
  result.map = map;
  result.sumToday = sum;
  result.matched = sum === day;
  return result;
}
