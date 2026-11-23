/**
 * Hortor 登录工具（code -> combUser -> bin）
 *
 * 从 wxqrcode.vue 中提取的可复用逻辑：
 * 1. 使用 encodePayload 加密登录 JSON
 * 2. POST 到 comb-platform.hortorgames.com 换取 combUser
 * 3. 通过游戏加密模块 __require("13") 生成 bin 数据
 *
 * 供应用宝扫码（yybqrcode.vue）等新的导入方式复用。
 */
import { isTauri as tauriIsTauri } from "@tauri-apps/api/core";
import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import { Capacitor } from "@capacitor/core";
import { HORTOR_HEADERS as SPOOFED_HORTOR_HEADERS } from "@/utils/spoofedHeaders";

// 检测运行环境
const isTauri = (() => {
  try {
    return tauriIsTauri();
  } catch {
    return false;
  }
})();

const isCapacitor = Capacitor.isNativePlatform();

// Tauri / APK 直连（原生 HTTP，无 CORS 限制），Web 走 /api/hortor 代理
const useDirectRequest = isTauri || isCapacitor;

const requestFetch: typeof window.fetch = isTauri ? tauriFetch : window.fetch.bind(window);

// hortor 直连伪装头（与 _worker.js /api/hortor 保持一致）
const HORTOR_HEADERS = SPOOFED_HORTOR_HEADERS;

/**
 * 将登录JSON文本编码成最终payload
 */
export const encodePayload = (text: string): string | null => {
  // 注意：这个超长字符串必须和原脚本里的一模一样！
  const cipherTable =
    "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";

  const xorShift = 1;
  const shuffleTimes = 6;
  const step = 3;

  const mid = codeBase64(text, cipherTable, shuffleTimes, step, xorShift);
  const final = mid ? encodeBase64(mid) : null;
  return final;
};

const codeBase64 = (text: string, cipherTable: string, shuffleTimes: number, step: number, xorShift: number): string | null => {
  const base64Text = encodeBase64(text);
  if (cipherTable) {
    const shuffled = transCode(cipherTable, shuffleTimes);
    const key = getCodeKey(shuffled, step);
    return dealWithString(base64Text, key, xorShift);
  }
  return null;
};

const encodeBase64 = (text: string): string | null => {
  if (!text) return null;
  return btoa(unescape(encodeURIComponent(text)));
};

const transCode = (str: string, times: number): string | null => {
  if (times <= 0) return str;
  if (str.length % 2 !== 0) return null;

  const right = rightSide(str);
  const left = leftSide(str);
  if (!right || !left) return null;
  const transRight = transCode(right, times - 1);
  const transLeft = transCode(left, times - 1);
  if (!transRight || !transLeft) return null;
  return transRight + transLeft;
};

const rightSide = (str: string): string | null => {
  if (str.length % 2 !== 0) return null;
  return str.substring(Math.floor(str.length / 2));
};

const leftSide = (str: string): string | null => {
  if (str.length % 2 !== 0) return null;
  return str.substring(0, Math.floor(str.length / 2));
};

const getCodeKey = (str: string | null, step: number): string => {
  if (!str) return "";
  const chars = str.split("");
  const result = [];
  const count = Math.floor(str.length / step);
  for (let i = 0; i < count; i++) {
    result.push(chars[i * step]);
  }
  return result.join("");
};

const dealWithString = (src: string | null, key: string, shift: number): string | null => {
  if (!src || !key) return null;

  const v = src.split("");
  const w = key.split("");
  const out = new Array(v.length);

  let idx = w.length >> shift;
  for (let i = 0; i < v.length; i++) {
    if (idx >= w.length) idx = 0;
    const vChar = v[i];
    const wChar = w[idx];
    if (vChar && wChar) {
      out[i] = String.fromCharCode(vChar.charCodeAt(0) ^ wChar.charCodeAt(0));
    }
    idx++;
  }
  return out.join("");
};

/**
 * 登录通道类型：
 * - app-we：微信开放平台 OAuth code（扫码登录，gameId xyzwapp）
 * - mini-we：小程序 wx.login code（应用宝免扫码登录，gameId xyzwprod）
 */
export type HortorLoginType = "app-we" | "mini-we";

/**
 * 请求Hortor登录接口（微信code -> combUser），并用游戏加密模块生成bin
 * @param code 微信登录 code（扫码授权或 wx.login 获取）
 * @param loginType 登录通道，默认 app-we；应用宝账号必须传 mini-we
 * @returns bin 二进制数据（Uint8Array）
 */
export const hortorLoginWithCode = async (
  code: string,
  loginType: HortorLoginType = "app-we",
): Promise<Uint8Array> => {
  const isMini = loginType === "mini-we";

  // mini-we（微信小游戏）与 app-we（APP 微信登录）的报文参数完全不同：
  // mini-we 必须用 gameId=xyzwprod/gameTp=minigame/channel=hortor，
  // 且 body 必须携带 version 字段，否则 hortor 重定向校验报「参数错误」
  const payload = isMini
    ? {
        gameId: "xyzwprod",
        code,
        gameTp: "minigame",
        version: "2.44.2-wx",
        sysInfo:
          '{"system":"Android","hortorSDKVersion":"4.0.6-cn","model":"22081212C","brand":"Redmi"}',
        channel: "hortor",
        appFrom: "com.tencent.mm",
        noLogin: "2",
        distinctId: "DID-a38175b7-14ce-4b36-aa89-3e092ea03ea6",
        state: "hortor",
        packageName: "com.hortor.games.xyzw",
        tp: "mini-we",
        signPrint: "E6:F7:FE:A9:EC:8E:24:D0:4F:2A:32:50:28:78:E1:C5:5E:70:81:13",
      }
    : {
        gameId: "xyzwapp",
        code,
        gameTp: "app",
        sysInfo:
          '{"system":"Android","hortorSDKVersion":"4.0.6-cn","model":"22081212C","brand":"Redmi"}',
        channel: "android",
        appFrom: "com.tencent.mm",
        noLogin: "2",
        distinctId: "DID-a38175b7-14ce-4b36-aa89-3e092ea03ea6",
        state: "hortor",
        packageName: "com.hortor.games.xyzw",
        tp: "app-we",
        signPrint: "E6:F7:FE:A9:EC:8E:24:D0:4F:2A:32:50:28:78:E1:C5:5E:70:81:13",
      };

  const rawJson = JSON.stringify(payload);
  const encoded = encodePayload(rawJson);

  if (!encoded) {
    throw new Error("编码失败，无法生成登录请求");
  }

  const loginPath = isMini
    ? "/comb-login-server/api/v1/login" +
      "?gameId=xyzwprod&gameTp=minigame&system=android" +
      "&version=2.43.3-wx&deviceUniqueId=ck42mn8i&loginTag=code&cryptVersion=1.1.0"
    : "/comb-login-server/api/v1/login" +
      "?gameId=xyzwapp" +
      "&timestamp=" +
      Date.now() +
      "&version=android-4.2.1-cn-release" +
      "&cryptVersion=1.1.0" +
      "&gameTp=app&system=android" +
      "&deviceUniqueId=DID-0e782e88-2f3b-4f5b-9020-47f5e5a5a026" +
      "&packageName=com.hortorgames.xyzw";

  const directLoginUrl = "https://comb-platform.hortorgames.com" + loginPath;
  const loginUrl = useDirectRequest
    ? directLoginUrl
    : "/api/hortor" + loginPath;

  let json: any;
  if (useDirectRequest) {
    // Tauri / Capacitor(APK)：原生 HTTP 直连
    const response = await requestFetch(loginUrl, {
      method: "POST",
      headers: HORTOR_HEADERS,
      body: encoded,
    });

    if (!response.ok) {
      throw new Error("HTTP 状态码：" + response.status);
    }

    json = await response.json();
  } else {
    // Web 浏览器：通过 /api/hortor 代理
    const res = await new Promise<any>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", loginUrl, true);
      xhr.timeout = 15000;
      xhr.setRequestHeader("Accept", "*/*");
      xhr.setRequestHeader("Content-Type", "text/plain; charset=utf-8");
      xhr.onload = () => resolve(xhr);
      xhr.onerror = () => reject(new Error("登录失败"));
      xhr.ontimeout = () => reject(new Error("登录超时"));
      xhr.send(encoded);
    });

    if (res.status !== 200) {
      throw new Error("HTTP 状态码：" + res.status);
    }

    json = JSON.parse(res.responseText);
  }

  if (json.meta?.errCode !== 0) {
    throw new Error("登录失败：" + (json.meta?.errMsg || "未知错误"));
  }

  const combUser = json.data?.combUser;
  if (!combUser) {
    throw new Error("登录响应结构异常");
  }

  // 优先取三件套（timestamp/sign 缺失时 serverlist 只能返回降级数据），
  // 找不到时回退旧行为（info 直接放 combUser 字符串）
  const cred = findCredentialHolder(json);
  return await generateBinFromCombUser(cred ?? combUser);
};

/**
 * 登录凭据三件套：sign 是对 encryptCombUser+timestamp 的签名，必须整体保存。
 * 缺少 timestamp/sign 时服务端无法完整解析账号，serverlist 会返回降级数据
 * （areaList、角色名称/战力全空）。
 */
type CombCredential = { encryptCombUser: string; timestamp: number; sign: string };

/**
 * 深度查找登录响应里带三件套的对象（对应 Kotlin 的 findCredentialHolder）。
 *
 * 服务端把它放在 data 下，但层级随版本变过；combUser 也可能直接是那段
 * base64 字符串，此时三件套散在同层。找不到时返回 null。
 */
const findCredentialHolder = (root: any, depth = 0): CombCredential | null => {
  if (!root || typeof root !== "object" || depth > 4) return null;
  if (typeof root.encryptCombUser === "string" && root.encryptCombUser) {
    return {
      encryptCombUser: root.encryptCombUser,
      timestamp: Number(root.timestamp) || 0,
      sign: typeof root.sign === "string" ? root.sign : "",
    };
  }
  const direct = typeof root.combUser === "string" ? root.combUser : "";
  if (direct.length > 64 && typeof root.sign === "string" && root.sign) {
    return {
      encryptCombUser: direct,
      timestamp: Number(root.timestamp) || 0,
      sign: root.sign,
    };
  }
  // combUser 自身是含三件套的 JSON 字符串的情况
  if (direct.startsWith("{")) {
    try {
      const inner = JSON.parse(direct);
      if (typeof inner?.encryptCombUser === "string" && inner.encryptCombUser) {
        return {
          encryptCombUser: inner.encryptCombUser,
          timestamp: Number(inner.timestamp) || 0,
          sign: typeof inner.sign === "string" ? inner.sign : "",
        };
      }
    } catch {
      /* 不是 JSON，忽略 */
    }
  }
  for (const k of Object.keys(root)) {
    const child = root[k];
    if (child && typeof child === "object") {
      const found = findCredentialHolder(child, depth + 1);
      if (found) return found;
    }
  }
  return null;
};

/**
 * 通过凭据生成 bin（游戏加密模块 __require("13")）。
 * 微信扫码与手机号登录共用。
 *
 * info 必须是 {encryptCombUser, timestamp, sign} 三件套嵌套对象
 * （对应 Kotlin BinBuilder.credentialFromCombUser）；传旧式字符串时
 * 保持原行为兼容（此时凭据不完整，serverlist 可能拿不到角色详情）。
 */
const generateBinFromCombUser = async (cred: CombCredential | string): Promise<Uint8Array> => {
  // 确保游戏加密模块（window.__require，来自 xyzw/index.js）已加载：
  // 引擎已改按需加载（首屏后后台预载），此处 await 以保证极端情况下登录也不缺模块。
  const { ensureXyzwEngine } = await import("@/utils/xyzwEngineLoader");
  await ensureXyzwEngine();
  const dm = (window as any).__require?.("13");
  if (!dm?.encMsg || !dm?.lz4XorEncode) {
    throw new Error("游戏加密模块未加载，不能生成bin");
  }

  const info: any =
    typeof cred === "string"
      ? cred
      : {
          encryptCombUser: cred.encryptCombUser,
          timestamp: cred.timestamp,
          sign: cred.sign,
        };

  const encryptedBuffer = dm.encMsg(
    {
      platform: "hortor",
      platformExt: "mix",
      info,
      serverId: null,
      scene: 0,
      referrerInfo: "",
    },
    { decrypt: dm.lz4XorDecode, encrypt: dm.lz4XorEncode },
  );

  return new Uint8Array(encryptedBuffer);
};

/**
 * 加密规则（码本）：iOS 手机登录通过 crypt/mix 动态下发，与 Android 写死的码本不同。
 */
export type CryptRule = {
  codeBook: string;
  swapTimes: number;
  keySkip: number;
  keyOffset: number;
};

/**
 * 用指定的码本规则加密登录 JSON（与 encodePayload 同源，但码本来自服务端下发）。
 */
const encodePayloadWithRule = (text: string, rule: CryptRule): string | null => {
  const mid = codeBase64(text, rule.codeBook, rule.swapTimes, rule.keySkip, rule.keyOffset);
  return mid ? encodeBase64(mid) : null;
};

// ---------- 设备指纹（iOS 模板，供手机号登录使用） ----------
const hex = (n: number): string => {
  const cs = "0123456789abcdef";
  let s = "";
  for (let i = 0; i < n; i++) s += cs[Math.floor(Math.random() * 16)];
  return s;
};
const uuidUpper = (): string => (crypto as any).randomUUID().toUpperCase();

const makeIosDevice = () => {
  const uid = uuidUpper();
  return {
    distinctId: uid,
    deviceUniqueId: uid,
    idfv: uuidUpper(),
    androidId: hex(16),
    activeLoginMatchId: `${Date.now()}_${uid}`,
    iosVer: "26.4.2",
    iosModel: "iPhone15,3",
    hwModel: "D74AP",
  };
};

// 同一次导入流程内复用：保证「发短信」与「登录」是同一台设备
// （对应 Kotlin 的 DeviceInfo.cached / newSession() 与 session()）
let cachedDevice: ReturnType<typeof makeIosDevice> | null = null;
const getDeviceSession = (fresh = false): ReturnType<typeof makeIosDevice> => {
  if (fresh || !cachedDevice) cachedDevice = makeIosDevice();
  return cachedDevice;
};

/** iOS 端 sysInfo：登录明文与抓包一致，服务端按字符串字段接收（对应 Kotlin iosSysInfo() 的 .toString()） */
const iosSysInfo = (d: ReturnType<typeof makeIosDevice>): string =>
  JSON.stringify({
    system: `iOS ${d.iosVer}`,
    model: d.iosModel,
    brand: "Apple",
    hortorSDKVersion: "1.9.3",
  });

/**
 * iOS 端 caidInfo：服务端按对象（dto.CaidReq）接收，必须传对象而非字符串！
 * 对应 Kotlin 的 caidInfo(): JSONObject（注意它返回的是 JSONObject，不是 .toString()）。
 * 之前的实现误用 JSON.stringify 包成字符串，导致服务端报
 * "cannot unmarshal string into Go struct field LoginReq.caidInfo of type dto.CaidReq"。
 */
const iosCaidInfo = (d: ReturnType<typeof makeIosDevice>): Record<string, unknown> => ({
  carrierInfo: "unknown",
  machine: d.iosModel,
  mntId: `${hex(64).toUpperCase()}@/dev/disk1s1`,
  sysFileTime: (Date.now() / 1000).toFixed(6),
  countryCode: "CN",
  deviceInitTime: "1679115838.749221083",
  deviceName: hex(32),
  systemVersion: d.iosVer,
  language: "zh-Hans-CN",
  memory: "5909987328",
  disk: "255866785792",
  bootTimeInSec: String(Math.floor(Date.now() / 1000) - 86400),
  timeZone: "28800",
  model: d.hwModel,
});

/** 安卓端 sysInfo：发短信验证码用，对应 Kotlin 的 sysInfo()（android 模板，字符串） */
const androidSysInfo = (): string =>
  JSON.stringify({
    system: "Android 10",
    hortorSDKVersion: "4.2.1-cn-release",
    model: "23116PN5BC",
    brand: "Xiaomi",
  });

const COMB_GAME_ID = "xyzwapp";
const BUNDLE_ID = "com.hortor.games.xyzw";
const SIGN_PRINT = "E6:F7:FE:A9:EC:8E:24:D0:4F:2A:32:50:28:78:E1:C5:5E:70:81:13";
const IOS_VERSION = "0.33.0";
const CRYPT_VERSION = "1.1.0";

/**
 * 获取 iOS 登录加密码本（crypt/mix）。免鉴权 GET。
 * 与 Android 写死的码本不同，iOS 登录必须动态下发，否则服务端按另一套规则解密失败。
 */
export const fetchCryptRule = async (deviceId: string): Promise<CryptRule> => {
  const path =
    "/comb-login-server/api/v1/login/crypt/mix" +
    "?combGameId=xyzw_mix&deviceUniqueId=" + deviceId +
    "&gameTp=app&packageName=" + BUNDLE_ID +
    "&system=ios&version=" + IOS_VERSION;
  const url = useDirectRequest
    ? "https://comb-platform.hortorgames.com" + path
    : "/api/hortor" + path;
  const res = await requestFetch(url, { method: "GET", headers: HORTOR_HEADERS });
  if (!res.ok) throw new Error("获取加密规则失败 (HTTP " + res.status + ")");
  const json = await res.json();
  const rule = json?.data?.cryptRule;
  if (!rule?.codeBook) throw new Error("加密规则响应异常");
  return {
    codeBook: rule.codeBook,
    swapTimes: Number(rule.swapTimes ?? 6),
    keySkip: Number(rule.keySkip ?? 3),
    keyOffset: Number(rule.keyOffset ?? 1),
  };
};

/**
 * 发送短信验证码（ucenter-app-server）。
 * @param mobile 11 位手机号
 */
export const sendSmsCode = async (mobile: string): Promise<void> => {
  if (!/^1[3-9]\d{9}$/.test(mobile)) throw new Error("手机号格式不正确");
  const device = getDeviceSession(true);
  const payload = {
    gameId: COMB_GAME_ID,
    gameTp: "app",
    accountNum: mobile,
    sysInfo: androidSysInfo(),
    activeLoginMatchId: device.activeLoginMatchId,
    channel: "android",
    verifyCodeTp: "login",
    distinctId: device.distinctId,
    oaidThirdSdk: "",
    ipv6: "",
    limit: true,
    packageName: BUNDLE_ID,
    signPrint: SIGN_PRINT,
    androidId: device.androidId,
    oaId: "",
    oaid: "",
  };
  const path = "/ucenter-app-server/api/v1/login/verify/code";
  const url = useDirectRequest
    ? "https://ucenter-app-server.hortorgames.com" + path
    : "/api/ucenter" + path;
  const headers: Record<string, string> = { "Content-Type": "application/json; charset=utf-8" };
  if (useDirectRequest) {
    headers["Host"] = "ucenter-app-server.hortorgames.com";
    headers["User-Agent"] =
      "Mozilla/5.0 (Linux; Android 10; 23116PN5BC Build/HUAWEIJNY-AL10; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/74.0.3729.186 Mobile Safari/537.36";
  }
  const res = await requestFetch(url, { method: "POST", headers, body: JSON.stringify(payload) });
  if (!res.ok) throw new Error("发送失败 (HTTP " + res.status + ")");
  const json = await res.json();
  const meta = json?.meta;
  const err = (meta?.errCode ?? json?.errCode ?? 0) as number;
  if (err !== 0) {
    throw new Error("发送失败: " + (meta?.errMsg ?? json?.errMsg ?? err));
  }
};

/**
 * 用短信验证码换取登录态，并生成 bin。
 * 与微信登录共用 generateBinFromCombUser。
 * @returns bin 二进制数据（Uint8Array）
 */
export const hortorLoginWithPhone = async (
  mobile: string,
  smsCode: string,
): Promise<Uint8Array> => {
  if (!/^1[3-9]\d{9}$/.test(mobile)) throw new Error("手机号格式不正确");
  if (!/^\d{4,6}$/.test(smsCode)) throw new Error("验证码格式不正确");

  const device = getDeviceSession(false);
  const rule = await fetchCryptRule(device.deviceUniqueId);

  const payload = {
    smsCode,
    mac: "02:00:00:00:00:00",
    tp: "app-mobile",
    mobile,
    gameId: COMB_GAME_ID,
    channel: "AppStore",
    idfa: "00000000-0000-0000-0000-000000000000",
    version: IOS_VERSION,
    distinctId: device.distinctId,
    activeLoginMatchId: device.distinctId,
    gameTp: "app",
    packageName: BUNDLE_ID,
    sysInfo: iosSysInfo(device),
    caidInfo: iosCaidInfo(device),
    idfv: device.idfv,
    deviceUniqueId: device.deviceUniqueId,
  };

  const encoded = encodePayloadWithRule(JSON.stringify(payload), rule);
  if (!encoded) throw new Error("编码失败，无法生成登录请求");

  const loginPath =
    "/comb-login-server/api/v1/login" +
    "?gameId=" + COMB_GAME_ID +
    "&gameTp=app&system=ios&cryptVersion=" + CRYPT_VERSION +
    "&version=" + IOS_VERSION +
    "&deviceUniqueId=" + device.deviceUniqueId +
    "&timestamp=" + Date.now();
  const url = useDirectRequest
    ? "https://comb-platform.hortorgames.com" + loginPath
    : "/api/hortor" + loginPath;

  let json: any;
  if (useDirectRequest) {
    const response = await requestFetch(url, { method: "POST", headers: HORTOR_HEADERS, body: encoded });
    if (!response.ok) throw new Error("HTTP 状态码：" + response.status);
    json = await response.json();
  } else {
    const res = await new Promise<any>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", url, true);
      xhr.timeout = 15000;
      xhr.setRequestHeader("Accept", "*/*");
      xhr.setRequestHeader("Content-Type", "text/plain; charset=utf-8");
      xhr.onload = () => resolve(xhr);
      xhr.onerror = () => reject(new Error("登录失败"));
      xhr.ontimeout = () => reject(new Error("登录超时"));
      xhr.send(encoded);
    });
    if (res.status !== 200) throw new Error("HTTP 状态码：" + res.status);
    json = JSON.parse(res.responseText);
  }

  if (json.meta?.errCode !== 0) {
    throw new Error("登录失败：" + (json.meta?.errMsg || "未知错误"));
  }
  const combUser = json.data?.combUser;
  if (!combUser) throw new Error("登录响应结构异常");

  // 手机号登录响应里三件套散在 data 同层，必须整体带入 bin，
  // 否则 serverlist 无法解析账号（对应 Kotlin credentialFromCombUser）
  const cred = findCredentialHolder(json);
  return await generateBinFromCombUser(cred ?? combUser);
};

// ============================================================================
// 应用宝扫码：`yyb-go` 引擎经 MMTLS 铸造的 wx.login code → combUser → BIN
//
// 接入自生产实现「肝王」：
//   client/assets/www/yyb-scan.html  L1283-1343（yybLoginMini / encodeLoginMini / yybMakeInput）
//   client/assets/www/yyb-scan.html  L1667-1675（BIN 载荷）
//   server/game.cjs                 L18-37（makeInput / loginFromCode）
//
// 关键：这类 code 属于「微信小程序 appid」，必须走 crypt/mix 动态码本 + minigame
// 通道 + loginTag=code；旧的 xyzwapp/app-we 固定码本只认应用宝 OAuth code，
// 会把 code 拒成 10001 / combUser 降级，最终 serverlist 返回 -10001、
// 「无法获取到任何角色数据」。这正是本项目应用宝对接拿不到数据的根因。
// ============================================================================

const MINI_LOGIN_VERSION = "2.38.3-83b1da64559f8c96-wx";

/** 生产实现同款 PC 微信小游戏 UA / 小程序 Origin（原生直连时生效） */
const MINI_HORTOR_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 MicroMessenger/3.7.6 MiniProgramEnv/Windows",
  Accept: "*/*",
  "Content-Type": "text/plain; charset=utf-8",
  Origin: "https://servicewechat.com",
  Referer: "https://servicewechat.com/wx0840558555a454ed/331/page-frame.html",
  "X-Requested-With": "XMLHttpRequest",
  xweb_xhr: "1",
};

/** GET（crypt/mix）不带 Content-Type：部分原生 HTTP 实现会给无 body 的 GET 附加空 body 或直接拒绝 */
const MINI_GET_HEADERS: Record<string, string> = (() => {
  const h = { ...MINI_HORTOR_HEADERS };
  delete h["Content-Type"];
  return h;
})();

/**
 * 按 crypt/mix 下发的规则加密登录明文（精确对齐 yyb-scan.html 的 encodeLoginMini）。
 * 不能复用 encodePayloadWithRule：它最后一步 encodeBase64 走 UTF-8 包装，
 * XOR 结果落在 0x80-0xFF 时会变成双字节，与生产实现的单层 btoa 不一致，
 * 服务端会报 illegal base64。这里逐字节 & 0xff 后再 btoa。
 */
const encodeMiniLoginPayload = (payload: unknown, rule: CryptRule): string => {
  if (
    !rule?.codeBook ||
    !Number.isInteger(rule.keySkip) ||
    rule.keySkip < 1 ||
    rule.swapTimes < 0 ||
    rule.swapTimes > 12 ||
    rule.keyOffset < 0 ||
    rule.keyOffset > 30
  ) {
    throw new Error("游戏编码规则无效");
  }
  const book = transCode(rule.codeBook, rule.swapTimes);
  if (!book) throw new Error("编码规则长度不支持");
  // key 抽取必须 floor（与 Math.floor(book.length / keySkip) 一致），ceil 会错位
  const key = getCodeKey(book, rule.keySkip);
  const input = encodeBase64(JSON.stringify(payload));
  if (!input || !key) throw new Error("编码失败，无法生成登录请求");

  const w = key.split("");
  let idx = w.length >> rule.keyOffset;
  const bytes = new Uint8Array(input.length);
  for (let i = 0; i < input.length; i++) {
    if (idx >= w.length) idx = 0;
    bytes[i] = ((input.charCodeAt(i) || 0) ^ (w[idx].charCodeAt(0) || 0)) & 0xff;
    idx++;
  }
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
};

/** 小程序登录明文（对齐 yyb-scan.html 的 yybMakeInput，字段一个都不能少） */
const makeMiniLoginInput = (code: string, gameId: string) => {
  const query: Record<string, unknown> = {};
  const referrerInfo: Record<string, unknown> = {};
  // 客户端身份：品牌/系统保持微软 PC 微信小程序，版本号对齐奶蛙（naiwa-release）当前可用组合。
  // 旧组合（SDKVersion 3.10.3 / version 3.7.6）偏旧，盐场等玩法二次校验时会回
  // 「客户端数据异常，请使用官方最新客户端」。
  const sysInfo = {
    SDKVersion: "3.16.1",
    brand: "microsoft",
    model: "microsoft",
    system: "Windows 10 x64",
    version: "4.1.9.62",
    screenHeight: 736,
    screenWidth: 415,
    pixelRatio: 1,
    benchmarkLevel: -1,
    hortorSDKVersion: "1.10.15",
    scene: 1168,
    referrerInfo,
    query,
    shareTicket: "",
    custom: {
      channel: "hortor",
      origChannel: "",
      activityId: "",
      h_shareCode: "",
      pageQuery: "",
      boxCode: "",
    },
    hideDuration: 0,
    coldStart: true,
  };
  return {
    gameTp: "minigame",
    origGameId: "",
    origUniqueId: "",
    version: "1.10.15",
    gameId,
    channel: "hortor",
    origChannel: "",
    query: "",
    queryRaw: "{}",
    shareConfigId: "",
    activityId: "",
    h_shareCode: "",
    boxCode: "",
    isWeak: true,
    forceAuth: false,
    code,
    sysInfo: JSON.stringify(sysInfo),
    scene: 1168,
    rawData: JSON.stringify({ scene: 1168, referrerInfo, query, shareTicket: "" }),
  };
};

/**
 * 应用宝引擎铸造的 wx.login code 换取登录态并生成 BIN。
 * 与 hortorLoginWithCode 的区别：动态码本 + minigame + combUser 对象直放 info。
 */
export const hortorLoginMiniWithCode = async (code: string): Promise<Uint8Array> => {
  if (!code || typeof code !== "string") {
    throw new Error("游戏登录 code 为空（应用宝服务未铸造出 code）");
  }

  let deviceId: string;
  try {
    deviceId = (crypto as any).randomUUID();
  } catch {
    deviceId = "DID-" + Date.now() + "-" + Math.floor(Math.random() * 1e9);
  }

  const query =
    `version=${MINI_LOGIN_VERSION}&cryptVersion=1.1.0&gameTp=minigame&system=wx` +
    `&deviceUniqueId=${encodeURIComponent(deviceId)}&packageName=`;
  const base = useDirectRequest
    ? "https://comb-platform.hortorgames.com"
    : "/api/hortor";
  // Web 端由 /api/hortor 代理覆盖请求头；原生直连才用生产实现同款伪装头
  const headers = useDirectRequest ? MINI_HORTOR_HEADERS : HORTOR_HEADERS;
  const getHeaders = useDirectRequest ? MINI_GET_HEADERS : HORTOR_HEADERS;

  // ① 动态下发加密码本（每次登录都取，服务端会轮换）
  const mixUrl =
    `${base}/comb-login-server/api/v1/login/crypt/mix` +
    `?combGameId=xyzw_mix&timestamp=${Date.now()}&${query}`;
  const mixRes = await requestFetch(mixUrl, { method: "GET", headers: getHeaders });
  if (!mixRes.ok) throw new Error("获取编码规则失败 (HTTP " + mixRes.status + ")");
  const mixJson: any = await mixRes.json();
  const rule = mixJson?.data?.cryptRule;
  const subGameId = mixJson?.data?.subGameId;
  if (Number(mixJson?.meta?.errCode) !== 0 || !rule?.codeBook || !subGameId) {
    throw new Error(
      "获取游戏编码规则失败：" + (mixJson?.meta?.errMsg || "响应不完整"),
    );
  }
  const cryptRule: CryptRule = {
    codeBook: String(rule.codeBook),
    swapTimes: Number(rule.swapTimes ?? 6),
    keySkip: Number(rule.keySkip ?? 3),
    keyOffset: Number(rule.keyOffset ?? 1),
  };

  // ② crypt/mix 规则加密登录明文，单层 base64 后 POST /login
  const body = encodeMiniLoginPayload(makeMiniLoginInput(code, subGameId), cryptRule);
  if (!body) throw new Error("编码失败，无法生成登录请求");

  const loginUrl =
    `${base}/comb-login-server/api/v1/login` +
    `?gameId=${encodeURIComponent(subGameId)}&${query}&loginTag=code`;
  const loginRes = await requestFetch(loginUrl, { method: "POST", headers, body });
  if (!loginRes.ok) throw new Error("HTTP 状态码：" + loginRes.status);
  const loginJson: any = await loginRes.json();
  if (Number(loginJson?.meta?.errCode) !== 0) {
    throw new Error(
      "游戏登录失败：" +
        (loginJson?.meta?.errMsg || "未知错误") +
        "（" + loginJson?.meta?.errCode + "）",
    );
  }

  // ③ combUser 必须是对象（BON tag 8）；字符串形态要先 JSON.parse，
  //    否则服务端按字符串解析 → -10001、角色列表全空
  let combUser = loginJson?.data?.combUser;
  if (!combUser) throw new Error("游戏登录未返回 combUser，不能生成 BIN");
  if (typeof combUser === "string") {
    try {
      combUser = JSON.parse(combUser);
    } catch {
      throw new Error("combUser 不是可解析的对象，不能生成 BIN");
    }
  }
  if (!combUser || typeof combUser !== "object") {
    throw new Error("combUser 格式异常，不能生成 BIN");
  }

  // ④ 生成 BIN：info 直接放 combUser 对象，serverId 必须是数字 0（null 会 200020），
  //    deviceUniqueId 必须存在；最后 copy 出独立 Uint8Array，避免带上尾部多余的 0 字节
  const { ensureXyzwEngine } = await import("@/utils/xyzwEngineLoader");
  await ensureXyzwEngine();
  const dm = (window as any).__require?.("13");
  if (!dm?.encMsg || !dm?.lz4XorEncode) {
    throw new Error("游戏加密模块未加载，不能生成bin");
  }
  const buf = dm.encMsg(
    {
      platform: "hortor",
      platformExt: "mix",
      info: combUser,
      serverId: 0,
      scene: 0,
      referrerInfo: "",
      deviceUniqueId: "",
    },
    { decrypt: dm.lz4XorDecode, encrypt: dm.lz4XorEncode },
  );
  return new Uint8Array(new Uint8Array(buf));
};
