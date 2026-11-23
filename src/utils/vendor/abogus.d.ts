/**
 * `abogus.js`（vendored abogus@2.1.1）的最小类型声明。
 * 只声明项目实际用到的入口，避免把上游 30KB 的类型全量翻译一遍。
 */

export interface AbogusEnvOverride {
  aid?: number;
  pageId?: number;
  userAgent?: string;
  platform?: string;
  /** 环境探针位掩码 */
  probe?: number;
  /** 风控档位 */
  track?: number;
}

export interface AbogusOptions {
  env?: AbogusEnvOverride;
  /** 签名时刻，默认 Date.now() */
  now?: number;
  /** 会话初始化时刻，默认与 now 相同 */
  initAt?: number;
  /** 会话内第几次签名，默认 1 */
  counter?: number;
  rng?: () => number;
}

/**
 * 生成 a_bogus。
 *
 * @param params 参与签名的查询串；传字符串时原样使用（不会重新编码）
 * @param body 请求体，GET 传空串
 */
export function abogus(
  params: string | URLSearchParams | Record<string, string>,
  body?: string,
  options?: AbogusOptions,
): string;

/** verifyFp / s_v_web_id 指纹 */
export function getVerifyFp(suffix?: string): string;
