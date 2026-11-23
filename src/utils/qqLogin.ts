/**
 * QQ 登录协议层 —— QQ 小游戏 js_code → encryptUserInfo → 登录 BIN → 角色列表。
 *
 * 这一版按「已在生产验证」的 QQ 小游戏链路重写（参考实现：肝王 b24dfb3 的
 * `qqMiniappGameLoginService.js`）。三条关键事实，与旧实现的猜测版完全不同：
 *
 * 1. **不走 comb-platform**。QQ 渠道有独立上游
 *    `platform-qq.hortorgames.com/ucenter-qq-server/api/v1/login`，
 *    请求体是**明文 JSON**（不需要 `encodePayload`），`gameId` 是 `xyzw-qq`。
 * 2. **BIN 的 platformExt 是 `qq`**（不是 `mix`），且必须多带一个 `oriPlatform: ""`；
 *    `info` 是 `encryptUserInfo` 三件套的 **JSON 字符串**（`userInfo` / `sign` / `timestamp`）。
 *    字段名写错 ⇒ serverlist 恒回 -10001。
 * 3. **code 是 QQ 小游戏的 js_code**（appid 1112173744），一次性、几十秒过期；
 *    上游拿它做 jscode2session。浏览器的 QQ 互联 OAuth code 不通用。
 */

import { g_utils } from "@/utils/bonProtocol";
import { getServerList } from "@/utils/token";

/** 咸鱼之王 QQ 小游戏的 AppID（js_code 的 appid），与出码服务必须一致 */
export const QQ_MINIAPP_ID = "1112173744";
/** QQ 渠道的 gameId（App 版是 xyzwapp，两个都在用） */
export const QQ_GAME_ID = "xyzw-qq";
/** hortor SDK 版本，上游逐字校验 */
export const QQ_SDK_VERSION = "1.0.15";
/** QQ 渠道登录上游（CORS 开放，浏览器可直连） */
export const QQ_UCENTER_LOGIN_URL
  = "https://platform-qq.hortorgames.com/ucenter-qq-server/api/v1/login";

/** QQ 小游戏登录凭据三件套 */
export interface QqEncryptUserInfo {
  userInfo: string;
  sign: string;
  timestamp: number;
}

/** 登录 BIN 的明文业务对象（首次登录 serverId 为 null） */
export interface QqBaseData {
  platform: "hortor";
  oriPlatform: "";
  platformExt: "qq";
  info: string;
  serverId: number | null;
  scene: number;
  referrerInfo: string;
}

export class QqLoginError extends Error {
  errCode?: number;
  errMsg?: string;

  constructor(message: string, errCode?: number, errMsg?: string) {
    super(message);
    this.name = "QqLoginError";
    this.errCode = errCode;
    this.errMsg = errMsg;
  }
}

/** 上游 errCode → 人话。10023 是 js_code 无效，最常见 */
function explain(errCode: number, errMsg: string): string {
  if (errCode === 10023) {
    return "QQ 授权 code 无效或已过期（js_code 一次性且仅几十秒有效期），请重新获取";
  }
  if (/code to session|js_code/i.test(errMsg)) {
    return "QQ 授权 code 无法换取用户信息，请确认拿的是 QQ 小游戏登录 code";
  }
  return errMsg || `上游返回 errCode=${errCode}`;
}

/** `ucenter-qq-server` 的请求体；字段与线上小游戏 SDK 完全一致，顺序不要动 */
export function buildQqLoginBody(code: string): Record<string, unknown> {
  const launch = { scene: 1001, query: {}, custom: {} };
  return {
    version: QQ_SDK_VERSION,
    gameId: QQ_GAME_ID,
    code,
    isWeak: false,
    forceAuth: false,
    scene: launch.scene,
    queryRaw: "{}",
    rawData: JSON.stringify(launch),
    sysInfo: JSON.stringify({
      brand: "PC",
      model: "PC",
      system: "Windows",
      version: "9.9.36",
      hortorSDKVersion: QQ_SDK_VERSION,
    }),
    origGameId: "",
    origUniqueId: "",
  };
}

/** js_code 形状校验：16~512 位，且不能是纯数字（纯数字是 QQ 号，不是 code） */
export function isQqCodeShape(code: string): boolean {
  const value = String(code || "").trim();
  return /^[\w-]{16,512}$/.test(value) && !/^\d+$/.test(value);
}

/**
 * js_code → encryptUserInfo。code 只能用一次，不要重复调用或并发调用。
 */
export async function loginByQqCode(code: string): Promise<QqEncryptUserInfo> {
  const value = String(code || "").trim();
  if (!isQqCodeShape(value)) {
    throw new QqLoginError("code 格式不对：应为 16~512 位的字母数字串（不是 QQ 号）");
  }

  const res = await fetch(QQ_UCENTER_LOGIN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(buildQqLoginBody(value)),
  });
  const text = await res.text();

  if (res.status !== 200) {
    throw new QqLoginError(`QQ 登录上游返回 HTTP ${res.status}`, undefined, text.slice(0, 160));
  }

  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    throw new QqLoginError("QQ 登录响应不是 JSON", undefined, text.slice(0, 160));
  }

  const errCode = Number(json?.meta?.errCode);
  if (errCode !== 0) {
    const errMsg = String(json?.meta?.errMsg || "");
    throw new QqLoginError(explain(errCode, errMsg), errCode, errMsg);
  }

  const info = normalizeQqUserInfo(json?.data?.encryptUserInfo);
  const userGameId = json?.data?.userSdk?.gameId;
  if (userGameId !== undefined && userGameId !== QQ_GAME_ID) {
    throw new QqLoginError(`登录响应不是 QQ 渠道（gameId=${userGameId}）`);
  }
  return info;
}

/** 收口 encryptUserInfo 的结构校验，粘贴模式也走这里 */
export function normalizeQqUserInfo(raw: unknown): QqEncryptUserInfo {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new QqLoginError("encryptUserInfo 应为一个 JSON 对象");
  }
  const source = raw as Record<string, unknown>;
  const userInfo = String(source.userInfo ?? "");
  const sign = String(source.sign ?? "");
  const timestamp = Number(source.timestamp);

  if (!userInfo.trim() || !sign.trim() || !Number.isSafeInteger(timestamp) || timestamp <= 0) {
    throw new QqLoginError(
      "encryptUserInfo 缺少 userInfo / sign / timestamp，请确认复制的是 QQ 小游戏登录响应",
    );
  }
  return { userInfo, sign, timestamp };
}

/** encryptUserInfo → 登录 BIN 业务对象 */
export function buildQqBaseData(info: QqEncryptUserInfo): QqBaseData {
  return {
    platform: "hortor",
    oriPlatform: "",
    platformExt: "qq",
    info: JSON.stringify(info),
    serverId: null,
    scene: 0,
    referrerInfo: "",
  };
}

/**
 * 业务对象 → BIN。
 * 服务器列表用 `lx`（与生产一致）；角色 BIN 用默认 `x`（authuser 同样接受）。
 */
export function qqBaseDataToBin(baseData: QqBaseData, serverId?: number): Uint8Array {
  const payload = serverId === undefined ? baseData : { ...baseData, serverId };
  const buffer = (serverId === undefined
    ? g_utils.encode(payload, "lx")
    : g_utils.encode(payload)) as ArrayBuffer;
  return new Uint8Array(buffer);
}

/** 角色行（只保留绑定用得到的字段） */
export interface QqRole {
  roleId: string;
  serverId: number;
  name: string;
  level?: number;
  power?: number;
}

/**
 * encryptUserInfo → 角色列表。
 * serverlist 与 authuser 用的是同一个 BIN，这里只发 serverlist 那一份。
 */
export async function fetchQqRoles(
  info: QqEncryptUserInfo,
): Promise<{ baseData: QqBaseData; roles: QqRole[] }> {
  const baseData = buildQqBaseData(info);
  const bin = qqBaseDataToBin(baseData);

  // 复用 token.ts 的 getServerList：它已处理空响应/过小响应/业务错误码
  // （-10001 会抛「服务器拒绝该登录凭证」），并且带 Tauri/Capacitor 的原生通道。
  let raw: string;
  try {
    raw = await getServerList(bin.buffer as ArrayBuffer);
  } catch (error) {
    const text = String((error as Error)?.message || error);
    if (text.includes("-10001")) {
      throw new QqLoginError(
        "登录凭据被服务器拒绝（-10001）：code 可能已过期，或不是 QQ 小游戏的登录 code",
        -10001,
      );
    }
    throw new QqLoginError(`读取角色列表失败：${text}`);
  }

  let rows: Record<string, any>;
  try {
    rows = JSON.parse(raw) as Record<string, any>;
  } catch {
    throw new QqLoginError("角色列表不是合法 JSON");
  }

  if (!rows || typeof rows !== "object" || Array.isArray(rows)) {
    throw new QqLoginError("角色列表结构异常");
  }

  const roles = Object.values(rows) as QqRole[];
  if (!roles.length) {
    throw new QqLoginError("此 QQ 号没有咸鱼之王角色，请确认扫码账号");
  }
  for (const role of roles) {
    if (
      !/^\d{6,12}$/.test(String(role?.roleId || ""))
      || !Number.isSafeInteger(Number(role?.serverId))
      || Number(role.serverId) <= 27
    ) {
      throw new QqLoginError("角色列表字段异常（roleId / serverId）");
    }
  }

  return {
    baseData,
    roles: roles
      .map(({ roleId, serverId, name, level, power }) => ({
        roleId: String(roleId),
        serverId: Number(serverId),
        name: String(name ?? ""),
        level: Number(level) || undefined,
        power: Number(power) || 0,
      }))
      .sort((a, b) => b.power - a.power),
  };
}

/**
 * 从用户粘贴的内容里取出 encryptUserInfo。
 *
 * 抓包时可能拷到四种形态，都要能认：
 *   1. `ucenter-qq-server` 完整响应 → { meta, data: { encryptUserInfo } }
 *   2. 只拷了 data                → { encryptUserInfo }
 *   3. 直接拷了三件套本体          → { userInfo, sign, timestamp }
 *   4. 前后带了杂字符
 */
export function extractQqUserInfo(raw: unknown): QqEncryptUserInfo {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text) throw new QqLoginError("请先粘贴登录响应");

  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  const sliced = start >= 0 && end > start ? text.slice(start, end + 1) : text;

  let parsed: unknown;
  try {
    parsed = JSON.parse(sliced);
  } catch {
    throw new QqLoginError("不是合法的 JSON，请检查是否复制完整");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new QqLoginError("登录响应应为一个 JSON 对象");
  }

  const source = parsed as Record<string, any>;
  const candidate = source.data?.encryptUserInfo
    ?? source.encryptUserInfo
    ?? source.data
    ?? source;
  return normalizeQqUserInfo(candidate);
}
