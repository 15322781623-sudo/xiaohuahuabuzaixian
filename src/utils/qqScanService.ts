/**
 * QQ 扫码授权服务客户端（走本站中继）。
 *
 * 为什么需要外部授权服务：咸鱼之王 QQ 小游戏的登录 `code` 是 **QQ 原生 SSO** 里
 * `LightAppSvc.mini_program_auth.GetCode`（appid `1112173744`）的产物，需要
 * msfwifi TCP + QQ 的签名 VM 才能拿到。浏览器里没有这条路，QQ 互联的 OAuth code
 * 又不通用（上游 jscode2session 直接回 10023）。
 *
 * 为什么走中继：上游地址与签名密钥只放在服务端环境变量里
 * （Worker: `QQ_SCAN_API_URL` / `QQ_SCAN_API_SECRET`，dev 走 `.env`），
 * 浏览器只调同源的 `/api/qqauth/*`，既看不到密钥也绕开了跨域。
 * 中继协议（见 worker.js `proxyQqAuth`）：
 *
 *   /api/qqauth/login/qrcode   创建会话 → { ok:true, task:{ id, status, expiresAt, qrImage } }
 *   /api/qqauth/login/status   轮询状态 → { ok:true, task:{ id, status, expiresAt, qrImage? } }
 *   /api/qqauth/miniapp/code   取 js_code → { ok:true, code }
 *   /api/qqauth/logout         释放会话 → { ok:true }
 */

import { QQ_MINIAPP_ID } from "@/utils/qqLogin";

const RELAY_BASE = "/api/qqauth";
const REQUEST_TIMEOUT = 25_000;

/** 与其它模块一致：APK/EXE 指向远程 Worker 时用 VITE_API_PROXY_URL */
const PROXY_BASE = (import.meta as unknown as { env?: { VITE_API_PROXY_URL?: string } }).env
  ?.VITE_API_PROXY_URL || "";
function resolveRelayUrl(path: string): string {
  return PROXY_BASE ? PROXY_BASE + path : path;
}

export type QqScanStatus
  = | "waiting_scan"
    | "scanned"
    | "confirmed"
    | "failed"
    | "expired"
    | "cancelled";

export interface QqScanTask {
  id: string;
  status: QqScanStatus;
  /** 毫秒时间戳 */
  expiresAt: number;
  /** data:image/png;base64,... ，仅在未确认时下发 */
  qrImage?: string;
}

export class QqScanServiceError extends Error {
  code?: string;

  constructor(message: string, code?: string) {
    super(message);
    this.name = "QqScanServiceError";
    this.code = code;
  }
}

/**
 * 错误码 → 人话。
 * 前半段是上游 provider 的枚举，后半段是中继自己产生的。
 */
const ERROR_MESSAGES: Record<string, string> = {
  // provider
  WORKFLOW_BUSY: "授权服务正在使用中（同一时间只允许一个扫码会话），请稍后重试",
  WORKFLOW_REQUIRED: "授权服务还没有开始扫码会话，请重新获取二维码",
  LOGOUT_REQUIRED: "授权服务正在释放上一个会话，请稍后重试",
  TASK_EXPIRED: "二维码已过期，请重新获取",
  LOGOUT_FAILED: "QQ 授权会话释放失败，请稍后重新扫码",
  MINIAPP_FAILED: "QQ 取码失败，请重新扫码",
  LOGIN_REQUIRED: "QQ 尚未登录，请先扫码确认",
  SIGNATURE_REQUIRED: "授权服务未配置签名密钥",
  INVALID_SIGNATURE: "授权服务签名校验失败，请检查两端 QQ_SCAN_API_SECRET 是否一致",
  SIGNER_NOT_READY:
    "QQ 签名组件未就绪：授权服务需运行在 linux/x64，并准备 programs.json 与 qq-sign-worker",
  PROVIDER_ERROR: "QQ 授权服务内部错误，请查看授权服务日志",
  // 中继
  SERVICE_NOT_CONFIGURED:
    "本站还没有配置 QQ 授权服务（需在服务端设置 QQ_SCAN_API_URL / QQ_SCAN_API_SECRET），"
    + "请改用「粘贴 code」或「粘贴登录响应」",
  SERVICE_CONFIG_INVALID: "QQ 授权服务地址配置不合法（需 http/https 绝对地址）",
  SERVICE_UNREACHABLE: "QQ 授权服务不可达（服务未启动或地址错误）",
  SERVICE_BAD_RESPONSE: "QQ 授权服务返回了非 JSON 响应",
  UNKNOWN_ACTION: "中继接口不存在",
  METHOD_NOT_ALLOWED: "请求方式错误",
  PAYLOAD_TOO_LARGE: "请求体过大",
};

/**
 * 授权服务的中继调用封装。一个实例对应一次扫码会话，
 * 用完记得 `cancel()` 释放上游会话（上游同时只允许一个会话）。
 */
export class QqScanService {
  private async call<T>(path: string, body: Record<string, unknown> = {}): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);

    let res: Response;
    try {
      res = await fetch(resolveRelayUrl(`${RELAY_BASE}/${path}`), {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (error) {
      const aborted = (error as Error)?.name === "AbortError";
      throw new QqScanServiceError(
        aborted ? "扫码中继响应超时" : "无法访问扫码中继（本地未启动 dev server 或站点未部署）",
      );
    } finally {
      clearTimeout(timer);
    }

    const text = await res.text();
    let payload: any;
    try {
      payload = JSON.parse(text);
    } catch {
      throw new QqScanServiceError(`扫码中继返回了非 JSON 响应（HTTP ${res.status}）`);
    }

    if (payload?.ok !== true) {
      const code = String(payload?.code || "");
      const detail = String(payload?.message || "").trim();
      // 已知枚举用固定文案，但上游若给了中文详情（如缺少哪个组件、当前平台是什么）
      // 就附在后头，否则用户只能看到笼统的“组件未就绪”；英文错误码不透出。
      const known = ERROR_MESSAGES[code];
      const hasDetail = /[\u4e00-\u9fff]/.test(detail) && !known?.includes(detail);
      const message = known
        ? (hasDetail ? `${known}（${detail}）` : known)
        : (detail || "QQ 授权服务请求失败，请重新扫码");
      throw new QqScanServiceError(message, code || undefined);
    }
    return payload as T;
  }

  private static toTask(raw: any): QqScanTask {
    const task = raw?.task;
    if (!task || typeof task.id !== "string" || !task.id) {
      throw new QqScanServiceError("授权服务没有返回任务 id");
    }
    return {
      id: task.id,
      status: String(task.status || "waiting_scan") as QqScanStatus,
      expiresAt: Number(task.expiresAt) || Date.now() + 115_000,
      qrImage: typeof task.qrImage === "string" && task.qrImage ? task.qrImage : undefined,
    };
  }

  /** 创建扫码会话（上游会先释放之前的会话） */
  async start(): Promise<QqScanTask> {
    const payload = await this.call<any>("login/qrcode");
    const task = QqScanService.toTask(payload);
    if (task.status !== "waiting_scan" || !task.qrImage) {
      throw new QqScanServiceError(
        "授权服务没有给出新的二维码（可能复用了已登录的会话），请稍后重试",
      );
    }
    return task;
  }

  /** 轮询扫码状态 */
  async status(taskId: string): Promise<QqScanTask> {
    const payload = await this.call<any>("login/status", { taskId });
    return QqScanService.toTask(payload);
  }

  /** 扫码确认后取 QQ 小游戏 js_code（一次性） */
  async code(taskId: string): Promise<string> {
    const payload = await this.call<any>("miniapp/code", {
      taskId,
      appId: QQ_MINIAPP_ID,
    });
    const code = String(payload?.code || "");
    if (!/^[\w-]{16,512}$/.test(code)) {
      throw new QqScanServiceError("授权服务没有返回有效的 js_code");
    }
    return code;
  }

  /** 释放会话；失败不阻塞 UI */
  async cancel(taskId: string): Promise<void> {
    try {
      await this.call("logout", { taskId });
    } catch {
      // 上游另有 TTL，取消失败只影响下一次开码的时间，不抛出
    }
  }
}
