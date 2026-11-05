package com.xyzw.webhelper;

/**
 * wx_mini_1（微信 PC 小程序）身份常量与域名判定。
 *
 * ★ WX_UA 必须与以下位置保持完全一致（同一台"设备"身份，版本不一致更易被风控命中）：
 *   - src-tauri/tauri.conf.json → app.windows[0].userAgent
 *   - src-tauri/src/lib.rs      → GAME_WINDOW_UA
 *   - src/utils/wxUserAgent.ts  → WX_MINI_1_UA
 */
public final class WxHeaders {

    private WxHeaders() {}

    public static final String WX_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
            + "Chrome/132.0.0.0 Safari/537.36 "
            + "MicroMessenger/7.0.20.1781(0x6700143B) NetType/WIFI "
            + "MiniProgramEnv/Windows "
            + "WindowsWechat/WMPF WindowsWechat(0x63090a13) "
            + "UnifiedPCWindowsWechat(0xf2541937) XWEB/19823";

    /** 需要伪装请求头的游戏域名 */
    private static final String[] GAME_HOST_SUFFIXES = {
            "hortorgames.com",
            "servicewechat.com"
    };

    /**
     * 静态资源不接管，原因与 exe 侧一致：
     * 1) CDN 贴图由游戏侧 cdnImgCache 自行缓存到 IndexedDB，走原生转发会绕过 HTTP 缓存；
     * 2) 我们统一加的伪造 Referer 可能触发 CDN 防盗链；
     * 3) 贴图二进制量大，没必要经原生层多绕一圈。
     */
    private static final java.util.regex.Pattern STATIC_RES = java.util.regex.Pattern.compile(
            "\\.(?:png|jpe?g|webp|gif|bmp|ico|svg|mp3|ogg|wav|mp4|woff2?|ttf|otf|atlas|plist|jsc|pvr|pkm|zip|bin)(?:[?#]|$)",
            java.util.regex.Pattern.CASE_INSENSITIVE);

    /**
     * 是否为需要走原生伪装转发的游戏请求。
     * 注意：只应命中游戏域名，本地资源（Capacitor 的 http://localhost / capacitor://）必须放行，
     * 否则应用自身加载会被破坏。
     *
     * <p>判定基于 URL 的 host，而不是整串字符串 contains：
     * 否则 {@code http://localhost/api/x?u=https://a.hortorgames.com} 这类地址会被误接管，
     * 把本地页面请求打到线上服务器。</p>
     */
    public static boolean isGameUrl(String url) {
        if (url == null || url.isEmpty()) return false;
        String host;
        String path;
        try {
            java.net.URL parsed = new java.net.URL(url);
            host = parsed.getHost();
            path = parsed.getPath();
        } catch (Throwable t) {
            return false;
        }
        if (host == null) return false;

        host = host.toLowerCase();
        boolean matched = false;
        for (String suffix : GAME_HOST_SUFFIXES) {
            if (host.equals(suffix) || host.endsWith("." + suffix)) {
                matched = true;
                break;
            }
        }
        if (!matched) return false;

        // 静态资源只按 path 判定，避免 query 里带 ".png" 之类的参数被误放行
        String target = path != null ? path.toLowerCase() : "";
        return !STATIC_RES.matcher(target).find();
    }
}
