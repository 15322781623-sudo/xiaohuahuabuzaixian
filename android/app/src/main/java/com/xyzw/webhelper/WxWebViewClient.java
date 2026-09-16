package com.xyzw.webhelper;

import android.os.Build;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayInputStream;
import java.util.Map;

/**
 * 装饰 Capacitor 原有的 WebViewClient：
 * 在保留 Capacitor 本地资源拦截能力的前提下，把游戏域名的 GET 请求
 * 转由 {@link NativeHttpBridge} 发出，从而补齐 wx_mini_1 请求头。
 *
 * <p>为什么必须装饰而不是直接 setWebViewClient：
 * Capacitor 通过 shouldInterceptRequest 提供 assets 里的本地页面，
 * 直接覆盖会导致应用白屏。因此这里先让原 client 处理，未命中才自己接管。</p>
 *
 * <p>能力边界（Android WebView 的硬限制）：
 * shouldInterceptRequest 拿不到请求体，所以只能伪装 GET。
 * POST 请求会放行直连 —— 它们的 Origin / Referer 仍需另想办法
 * （把业务请求显式改走 NativeHttpBridge.proxyPost）。
 * User-Agent 不受此限，由 WebView 全局设置，对 POST / WebSocket 同样生效。</p>
 */
public class WxWebViewClient extends WebViewClient {

    private final WebViewClient delegate;
    private final NativeHttpBridge bridge;

    public WxWebViewClient(WebViewClient delegate, NativeHttpBridge bridge) {
        this.delegate = delegate;
        this.bridge = bridge;
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP) {
            return super.shouldInterceptRequest(view, request);
        }

        // 1) Capacitor 优先：本地页面 / capacitor:// 等由原 client 提供
        if (delegate != null) {
            try {
                WebResourceResponse fromDelegate = delegate.shouldInterceptRequest(view, request);
                if (fromDelegate != null) return fromDelegate;
            } catch (Throwable ignored) {
                // 原 client 抛错时继续走自己的逻辑，不阻断
            }
        }

        // 2) 只接管游戏域名的 GET（拿不到 body，POST 不能拦）
        try {
            String url = request.getUrl() != null ? request.getUrl().toString() : null;
            String method = request.getMethod();
            if (url != null && WxHeaders.isGameUrl(url) && "GET".equalsIgnoreCase(method)) {
                Map<String, String> headers = request.getRequestHeaders();
                NativeHttpBridge.RawResponse resp = bridge.executeRaw("GET", url, headers);
                if (resp != null && resp.statusCode > 0) {
                    return new WebResourceResponse(
                            resp.mimeType,
                            resp.encoding,
                            resp.statusCode,
                            resp.reasonPhrase,
                            resp.headers,
                            new ByteArrayInputStream(resp.body));
                }
            }
        } catch (Throwable t) {
            android.util.Log.e("WxWebViewClient", "拦截失败: " + request.getUrl(), t);
        }

        return null; // 交给系统正常加载
    }

    // ── 以下全部委托给 Capacitor 原 client，避免破坏插件与页面生命周期 ──

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, String url) {
        if (delegate != null) {
            try {
                return delegate.shouldInterceptRequest(view, url);
            } catch (Throwable ignored) {
                // fallthrough
            }
        }
        return super.shouldInterceptRequest(view, url);
    }

    @Override
    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        if (delegate != null) {
            try {
                return delegate.shouldOverrideUrlLoading(view, request);
            } catch (Throwable ignored) {
                // fallthrough
            }
        }
        return super.shouldOverrideUrlLoading(view, request);
    }

    @Override
    public boolean shouldOverrideUrlLoading(WebView view, String url) {
        if (delegate != null) {
            try {
                return delegate.shouldOverrideUrlLoading(view, url);
            } catch (Throwable ignored) {
                // fallthrough
            }
        }
        return super.shouldOverrideUrlLoading(view, url);
    }

    @Override
    public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
        if (delegate != null) {
            try {
                delegate.onPageStarted(view, url, favicon);
                return;
            } catch (Throwable ignored) {
                // fallthrough
            }
        }
        super.onPageStarted(view, url, favicon);
    }

    @Override
    public void onPageFinished(WebView view, String url) {
        if (delegate != null) {
            try {
                delegate.onPageFinished(view, url);
                return;
            } catch (Throwable ignored) {
                // fallthrough
            }
        }
        super.onPageFinished(view, url);
    }

    @Override
    public void onLoadResource(WebView view, String url) {
        if (delegate != null) {
            try {
                delegate.onLoadResource(view, url);
                return;
            } catch (Throwable ignored) {
                // fallthrough
            }
        }
        super.onLoadResource(view, url);
    }

    @Override
    public void onReceivedError(WebView view, int errorCode, String description, String failingUrl) {
        if (delegate != null) {
            try {
                delegate.onReceivedError(view, errorCode, description, failingUrl);
                return;
            } catch (Throwable ignored) {
                // fallthrough
            }
        }
        super.onReceivedError(view, errorCode, description, failingUrl);
    }

    @Override
    public void onReceivedError(WebView view, WebResourceRequest request,
                                android.webkit.WebResourceError error) {
        if (delegate != null) {
            try {
                delegate.onReceivedError(view, request, error);
                return;
            } catch (Throwable ignored) {
                // fallthrough
            }
        }
        super.onReceivedError(view, request, error);
    }

    @Override
    public void onReceivedHttpError(WebView view, WebResourceRequest request,
                                    WebResourceResponse errorResponse) {
        if (delegate != null) {
            try {
                delegate.onReceivedHttpError(view, request, errorResponse);
                return;
            } catch (Throwable ignored) {
                // fallthrough
            }
        }
        super.onReceivedHttpError(view, request, errorResponse);
    }

    @Override
    public void onReceivedSslError(WebView view,
                                   android.webkit.SslErrorHandler handler,
                                   android.net.http.SslError error) {
        if (delegate != null) {
            try {
                delegate.onReceivedSslError(view, handler, error);
                return;
            } catch (Throwable ignored) {
                // fallthrough
            }
        }
        super.onReceivedSslError(view, handler, error);
    }

    @Override
    public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
        if (delegate != null) {
            try {
                delegate.doUpdateVisitedHistory(view, url, isReload);
                return;
            } catch (Throwable ignored) {
                // fallthrough
            }
        }
        super.doUpdateVisitedHistory(view, url, isReload);
    }

    @Override
    public void onPageCommitVisible(WebView view, String url) {
        if (delegate != null) {
            try {
                delegate.onPageCommitVisible(view, url);
                return;
            } catch (Throwable ignored) {
                // fallthrough
            }
        }
        super.onPageCommitVisible(view, url);
    }
}
