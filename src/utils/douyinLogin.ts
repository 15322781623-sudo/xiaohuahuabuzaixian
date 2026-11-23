/**
 * 抖音登录协议层 —— 小游戏 `code` + `anonymousCode` → combUser → BIN。
 *
 * 抖音侧走小游戏通道（`gameTp=douyin-minigame`），与 QQ / 微信的 App 通道
 * 只有渠道参数不同，comb-login 上游与请求体加密（`encodePayload`）完全一致。
 *
 * 三条不能动的契约（对应维护红线，改了就断链）：
 *   1. `gameId=xyzwdouyin`、`gameTp=douyin-minigame`（必须带 `douyin-` 前缀）、
 *      `version=2.55.2-220bf374b69fe7b5-bytedance` 三个值逐字一致，否则 10105 / 20002。
 *   2. body 里 `code` 与 `anonymousCode` 必须**成对**出现，缺一个 ⇒ 10001 参数错误。
 *   3. `bin.info` 的字段名是 **`encryptCombUser`**（不是 `userInfo`），
 *      写成 `userInfo` ⇒ serverlist 恒回 -10001 登陆信息填写错误。
 */

import { Capacitor } from "@capacitor/core";
import { isTauri as tauriIsTauri } from "@tauri-apps/api/core";
import { fetch as tauriFetch } from "@tauri-apps/plugin-http";

import { g_utils } from "@/utils/bonProtocol";
import { DOUYIN_DEVICE_ID, DOUYIN_GAME_ID, DOUYIN_GAME_TP, DOUYIN_SDK_VERSION, DOUYIN_SYS_INFO } from "@/utils/douyinOAuth";
import { encodePayload } from "@/utils/hortorLogin";

/** comb-login 与微信/QQ 同一个上游（Web 走 /api/hortor 代理） */
export const HORTOR_LOGIN_PATH = "/api/hortor/comb-login-server/api/v1/login";

const PROXY_BASE = (import.meta as unknown as { env?: { VITE_API_PROXY_URL?: string } }).env
  ?.VITE_API_PROXY_URL || "";
function resolveProxyUrl(path: string): string {
  return PROXY_BASE ? PROXY_BASE + path : path;
}

/**
 * Tauri(EXE) / Capacitor(APK) 没有 /api 代理，必须直连上游：
 * EXE 走 Tauri http 插件（Rust 侧发请求），APK 的 window.fetch 已被 CapacitorHttp
 * 接管为原生请求。Web 才走 /api/hortor 代理。
 */
const IS_TAURI = (() => {
  try {
    return tauriIsTauri();
  } catch {
    return false;
  }
})();
const IS_NATIVE = Capacitor.isNativePlatform();
const USE_DIRECT_LOGIN = IS_TAURI || IS_NATIVE;

const loginFetch: typeof fetch =
  IS_TAURI ? (tauriFetch as unknown as typeof fetch) : fetch;

/** 直连上游地址（去掉 /api/hortor 代理前缀） */
const HORTOR_LOGIN_DIRECT = "https://comb-platform.hortorgames.com/comb-login-server/api/v1/login";

/** 抖音 combUser 三件套（也是 bin.info 的全部内容） */
export interface DouyinCombUser {
  encryptCombUser: string;
  timestamp: number;
  sign: string;
}

export class DouyinLoginError extends Error {
  errCode?: number;
  errMsg?: string;

  constructor(message: string, errCode?: number, errMsg?: string) {
    super(message);
    this.name = "DouyinLoginError";
    this.errCode = errCode;
    this.errMsg = errMsg;
  }
}

/**
 * comb-login 的 query。顺序与线上小游戏 SDK 一致，**不要为了「缓存刷新」加时间戳**：
 * 抖音小游戏通道的参数是逐字校验的，多一个参数就可能走不到对应配置。
 */
export function buildDouyinCombLoginQuery(deviceUniqueId: string): string {
  return [
    `gameId=${DOUYIN_GAME_ID}`,
    `gameTp=${DOUYIN_GAME_TP}`,
    "system=windows",
    `version=${DOUYIN_SDK_VERSION}`,
    `deviceUniqueId=${encodeURIComponent(deviceUniqueId)}`,
    "loginTag=code",
    "cryptVersion=1.1.0",
  ].join("&");
}

/** comb-login 请求体（字段顺序即线上小游戏 SDK 的字段顺序） */
export function buildDouyinCombLoginPayload(
  code: string,
  anonymousCode: string,
): Record<string, unknown> {
  return {
    anonymousCode,
    isLogin: true,
    code,
    gameId: DOUYIN_GAME_ID,
    channel: "dyhortor",
    origChannel: "hortor",
    shareConfigId: "",
    activityId: "",
    h_shareCode: "",
    boxCode: "",
    isWeak: true,
    forceAuth: false,
    version: DOUYIN_SDK_VERSION,
    query: "",
    queryRaw: "{}",
    sysInfo: DOUYIN_SYS_INFO,
    gameTp: DOUYIN_GAME_TP,
    path: "",
  };
}

/** `code` + `anonymousCode` → combUser。code 一次性，拿到就立刻用掉 */
export async function loginByDouyinCode(
  code: string,
  anonymousCode: string,
): Promise<DouyinCombUser> {
  if (!code || !anonymousCode) {
    throw new DouyinLoginError("缺少 code / anonymousCode（两者必须成对）");
  }

  const body = encodePayload(
    JSON.stringify(buildDouyinCombLoginPayload(code, anonymousCode)),
  );
  if (!body) throw new DouyinLoginError("登录请求编码失败");

  const query = buildDouyinCombLoginQuery(DOUYIN_DEVICE_ID);
  const url = USE_DIRECT_LOGIN
    ? `${HORTOR_LOGIN_DIRECT}?${query}`
    : resolveProxyUrl(`${HORTOR_LOGIN_PATH}?${query}`);

  const res = await loginFetch(url, {
    method: "POST",
    headers: { Accept: "*/*", "Content-Type": "text/plain; charset=utf-8" },
    body,
  });
  const text = await res.text();

  if (res.status !== 200) {
    throw new DouyinLoginError(
      `登录请求失败（HTTP ${res.status}）`,
      undefined,
      text.slice(0, 160),
    );
  }

  let json: {
    meta?: { errCode?: unknown; errMsg?: unknown };
    data?: { combUser?: DouyinCombUser };
  };
  try {
    json = JSON.parse(text);
  } catch {
    throw new DouyinLoginError("登录响应不是 JSON", undefined, text.slice(0, 160));
  }

  const errCode = Number(json.meta?.errCode);
  if (errCode !== 0) {
    const errMsg = String(json.meta?.errMsg || "未知原因");
    throw new DouyinLoginError(`渠道校验未通过：${errMsg}`, errCode, errMsg);
  }

  const combUser = json.data?.combUser;
  if (!combUser) throw new DouyinLoginError("登录响应缺少 combUser");
  return combUser;
}

/** 把 combUser 归一成 BIN 需要的三件套，字段缺失时给出明确提示 */
export function normalizeCombUser(combUser: unknown): DouyinCombUser {
  if (!combUser || typeof combUser !== "object" || Array.isArray(combUser)) {
    throw new DouyinLoginError("combUser 应为一个 JSON 对象");
  }
  const source = combUser as Record<string, unknown>;
  const encryptCombUser = String(source.encryptCombUser ?? "");
  const sign = String(source.sign ?? "");
  const timestamp = Number(source.timestamp);

  if (!encryptCombUser || !sign || !Number.isFinite(timestamp)) {
    throw new DouyinLoginError(
      "combUser 缺少 encryptCombUser / timestamp / sign，请确认复制的是抖音小游戏的登录响应",
    );
  }
  return { encryptCombUser, timestamp, sign };
}

/**
 * 从用户粘贴的内容里取出 combUser。
 *
 * 抓包时不同的复制方式会得到三种形态，都要能认：
 *   1. comb-login 的完整响应 → { meta, data: { combUser } }
 *   2. 只拷了外层           → { combUser }
 *   3. 直接拷了 combUser 本体 → { ... }
 * 也容忍前后带了请求体之类的杂字符（截取最外层花括号）。
 */
export function extractDouyinCombUser(raw: unknown): Record<string, unknown> {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text) throw new DouyinLoginError("请先粘贴 combUser");

  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  const sliced = start >= 0 && end > start ? text.slice(start, end + 1) : text;

  let parsed: unknown;
  try {
    parsed = JSON.parse(sliced);
  } catch {
    throw new DouyinLoginError("不是合法的 JSON，请检查是否复制完整");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new DouyinLoginError("combUser 应为一个 JSON 对象");
  }

  const source = parsed as Record<string, any>;
  const candidate = source.data?.combUser ?? source.combUser ?? source.data ?? source;
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    throw new DouyinLoginError("没找到 combUser 字段，请确认复制的是登录响应");
  }
  if (Object.keys(candidate).length === 0) {
    throw new DouyinLoginError("combUser 是空对象，请确认登录成功后再复制");
  }
  return candidate as Record<string, unknown>;
}

/**
 * combUser → 登录 BIN。
 *
 * `info` 必须是 **JSON 字符串**（不是对象），字段名 `encryptCombUser`；
 * 首次登录 `serverId` 传 0（传 null 会走 200020），选好角色后再按真实 serverId 重编。
 *
 * 加密用 BON + LZ4-XOR（`lx`），与游戏客户端上传的格式一致；`g_utils.encode`
 * 内部返回独立 buffer，不会带尾部 0 字节（否则服务端回 200020）。
 */
export function combUserToDouyinBin(combUser: unknown, serverId = 0): Uint8Array {
  const { encryptCombUser, timestamp, sign } = normalizeCombUser(combUser);

  const buffer = g_utils.encode(
    {
      platform: "hortor",
      platformExt: "mix",
      info: JSON.stringify({ encryptCombUser, timestamp, sign }),
      serverId,
      scene: 0,
      referrerInfo: "",
      deviceUniqueId: "",
    },
    "lx",
  ) as ArrayBuffer;

  return new Uint8Array(buffer);
}
