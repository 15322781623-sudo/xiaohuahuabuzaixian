// xyzw-douyin-proxy —— APK 内置的抖音扫码本地代理（Go 单文件版）
//
// 为什么需要：抖音扫码的四个接口（ttwid 注册 / passport 取码与轮询 / mgplatform
// 换 code / 扫码确认后的回调跟随）全部跨域，且整条状态机依赖上游 Set-Cookie，
// 而 Set-Cookie 的 Domain 是 *.douyin.com / *.bytedance.com，浏览器在本站域名下
// 存不住。网页端因此由 vite 中间件或 Cloudflare Worker 代发；APK 里没有这些
// 服务，相对路径 /api/dy-* 会打到 WebView 本地服务并 404（表现为
// 「ttwid 注册响应里没有 ttwid」）。
//
// 本服务在 127.0.0.1:1820 复刻同一套语义：
//   - Cookie 罐：请求头 x-dy-cookies → Cookie，响应 Set-Cookie → x-dy-cookies
//   - query 原样透传（check_qrconnect 的 query 被 a_bogus 覆盖签名，不能重排）
//   - 手动逐跳跟随，逐跳累积 Cookie（sessionid / ttwid 可能落在中间 302 上）
//   - 固定桌面 UA / Referer / Origin，与前端 a_bogus 里混入的 UA 保持一致
//
// 相比走远程 Worker 的好处：出口是手机自己的网络，抖音风控（2046）概率低得多。
//
// 与 vite.config.js 的 douyinProxyPlugin、worker.js 的 dy 规则必须保持一致，
// 改协议记得三处同改。
package main

import (
	"bytes"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
)

// 必须与 src/utils/douyinOAuth.ts 的 DOUYIN_UA 逐字一致：
// a_bogus 的指纹里混入 UA，两处不一致会被风控拦成 4031。
const userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"

const (
	cookieHeader = "x-dy-cookies"
	maxHops      = 6
	maxBodyBytes = 1 << 20
)

type rule struct {
	prefix  string
	target  string // 为空表示 follow 模式（目标由 __dyurl 传入）
	rewrite string
	follow  bool
}

// 顺序敏感：更长/更具体的放前面
var rules = []rule{
	{prefix: "/api/dy-follow", follow: true},
	{prefix: "/api/dy-ttwid", target: "https://ttwid.bytedance.com", rewrite: "/ttwid/union/register/"},
	{prefix: "/api/dy-passport", target: "https://login.douyin.com"},
	{prefix: "/api/dy-mg", target: "https://minigame.zijieapi.com"},
}

// 这些头由本服务接管或不应透传
var dropHeaders = map[string]bool{
	"host":            true,
	"connection":      true,
	"cookie":          true,
	"origin":          true,
	"referer":         true,
	"user-agent":      true,
	"accept-encoding": true,
	"content-length":  true,
	"x-dy-cookies":    true,
}

var transport = &http.Transport{
	Proxy:               nil, // 不使用系统/环境代理，直连抖音
	MaxIdleConns:        16,
	MaxIdleConnsPerHost: 4,
	IdleConnTimeout:     60 * time.Second,
	TLSHandshakeTimeout: 10 * time.Second,
	TLSClientConfig:     &tls.Config{RootCAs: systemCertPool(), MinVersion: tls.VersionTLS12},
}

// systemCertPool 在系统证书池之外，额外加载 Android 的 CA 目录。
//
// armeabi-v7a / x86_64 两个 ABI 是用 GOOS=linux 编译的（见 build-apk.cjs），
// 在 Android 上 Go 不会走 android 专用的证书路径，/etc/ssl/certs 又不存在，
// 结果就是「x509: certificate signed by unknown authority」。手动读一遍系统 CA。
func systemCertPool() *x509.CertPool {
	pool, err := x509.SystemCertPool()
	if err != nil || pool == nil {
		pool = x509.NewCertPool()
	}
	for _, dir := range []string{
		"/apex/com.android.conscrypt/cacerts",
		"/system/etc/security/cacerts",
	} {
		entries, readErr := os.ReadDir(dir)
		if readErr != nil {
			continue
		}
		for _, entry := range entries {
			if entry.IsDir() {
				continue
			}
			pem, fileErr := os.ReadFile(filepath.Join(dir, entry.Name()))
			if fileErr != nil {
				continue
			}
			pool.AppendCertsFromPEM(pem)
		}
	}
	return pool
}

func main() {
	host := flag.String("host", "127.0.0.1", "监听地址")
	port := flag.Int("port", 1820, "监听端口")
	flag.Parse()

	mux := http.NewServeMux()
	mux.HandleFunc("/health", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"ok":true,"service":"dy-proxy"}`))
	})
	mux.HandleFunc("/", handle)

	srv := &http.Server{
		Addr:              net.JoinHostPort(*host, strconv.Itoa(*port)),
		Handler:           mux,
		ReadHeaderTimeout: 10 * time.Second,
		WriteTimeout:      30 * time.Second,
	}
	log.Printf("dy-proxy 监听 %s", srv.Addr)
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatalf("监听失败：%v", err)
	}
}

func handle(w http.ResponseWriter, r *http.Request) {
	setCors(w)
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}

	matched := matchRule(r.URL.Path)
	if matched == nil {
		writeErr(w, http.StatusNotFound, "未知的抖音代理路径: %s", r.URL.Path)
		return
	}

	target, err := buildTarget(matched, r)
	if err != nil {
		writeErr(w, http.StatusBadRequest, "%v", err)
		return
	}

	body, err := io.ReadAll(io.LimitReader(r.Body, maxBodyBytes))
	if err != nil {
		writeErr(w, http.StatusBadRequest, "读取请求体失败: %v", err)
		return
	}
	_ = r.Body.Close()

	jar := parseJar(r.Header.Get(cookieHeader))

	client := &http.Client{
		Timeout:   25 * time.Second,
		Transport: transport,
		// 自己跟跳转，才能逐跳收 Set-Cookie
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}

	method := r.Method
	payload := body
	current := target

	var final *http.Response
	for hop := 0; hop < maxHops; hop++ {
		req, reqErr := http.NewRequest(method, current, bytes.NewReader(payload))
		if reqErr != nil {
			writeErr(w, http.StatusBadGateway, "构造上游请求失败: %v", reqErr)
			return
		}
		copyHeaders(req.Header, r.Header)
		req.Header.Set("User-Agent", userAgent)
		req.Header.Set("Accept-Language", "zh-CN,zh;q=0.9")
		req.Header.Set("Referer", "https://www.douyin.com/")
		req.Header.Set("Origin", "https://www.douyin.com")
		if req.Header.Get("Accept") == "" {
			req.Header.Set("Accept", "*/*")
		}
		if cookieText := jar.String(); cookieText != "" {
			req.Header.Set("Cookie", cookieText)
		}

		resp, doErr := client.Do(req)
		if doErr != nil {
			writeErr(w, http.StatusBadGateway, "上游请求失败: %v（目标 %s）", doErr, current)
			return
		}
		jar.absorb(resp.Header)

		location := resp.Header.Get("Location")
		if resp.StatusCode >= 300 && resp.StatusCode < 400 && location != "" {
			_ = resp.Body.Close()
			nextURL, parseErr := resp.Request.URL.Parse(location)
			if parseErr != nil {
				writeErr(w, http.StatusBadGateway, "上游跳转地址非法: %v", parseErr)
				return
			}
			// 303/301/302 转 GET；307/308 保留方法与 body（与浏览器一致）
			if resp.StatusCode != http.StatusTemporaryRedirect && resp.StatusCode != http.StatusPermanentRedirect {
				method = http.MethodGet
				payload = nil
			}
			current = nextURL.String()
			continue
		}

		final = resp
		break
	}

	if final == nil {
		writeErr(w, http.StatusBadGateway, "回调跳转次数过多，未拿到最终响应（起始 %s）", target)
		return
	}
	defer func() { _ = final.Body.Close() }()

	contentType := final.Header.Get("Content-Type")
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	w.Header().Set("Content-Type", contentType)
	if cookieText := jar.String(); cookieText != "" {
		w.Header().Set(cookieHeader, cookieText)
	}
	w.WriteHeader(final.StatusCode)
	_, _ = io.Copy(w, final.Body)
}

func matchRule(requestPath string) *rule {
	for i := range rules {
		if strings.HasPrefix(requestPath, rules[i].prefix) {
			return &rules[i]
		}
	}
	return nil
}

func buildTarget(rl *rule, r *http.Request) (string, error) {
	if rl.follow {
		raw := r.URL.Query().Get("__dyurl")
		parsed, err := url.Parse(raw)
		if err != nil || parsed.Scheme == "" || !isDouyinHost(parsed.Hostname()) {
			return "", errors.New("dy-follow 目标不在 douyin.com 之内")
		}
		return parsed.String(), nil
	}

	rest := strings.TrimPrefix(r.URL.Path, rl.prefix)
	if rest == "" {
		rest = "/"
	} else if !strings.HasPrefix(rest, "/") {
		rest = "/" + rest
	}
	target := strings.TrimRight(rl.target, "/") + rl.rewrite + rest
	// query 原样透传：a_bogus 覆盖整条 query，重排或重新编码都会失效
	if r.URL.RawQuery != "" {
		target += "?" + r.URL.RawQuery
	}
	return target, nil
}

func isDouyinHost(host string) bool {
	return host == "douyin.com" || strings.HasSuffix(host, ".douyin.com")
}

func copyHeaders(dst, src http.Header) {
	for key, values := range src {
		lower := strings.ToLower(key)
		if dropHeaders[lower] {
			continue
		}
		for _, value := range values {
			dst.Add(key, value)
		}
	}
}

// ===== Cookie 罐 =====

type cookieJar struct {
	values map[string]string
}

func parseJar(text string) *cookieJar {
	jar := &cookieJar{values: map[string]string{}}
	for _, pair := range strings.Split(text, ";") {
		item := strings.TrimSpace(pair)
		idx := strings.Index(item, "=")
		if idx <= 0 {
			continue
		}
		jar.values[item[:idx]] = item[idx+1:]
	}
	return jar
}

// absorb 收集响应里的全部 Set-Cookie（同名后者覆盖）
func (j *cookieJar) absorb(headers http.Header) {
	for _, setCookie := range headers.Values("Set-Cookie") {
		pair := setCookie
		if idx := strings.Index(pair, ";"); idx >= 0 {
			pair = pair[:idx]
		}
		pair = strings.TrimSpace(pair)
		idx := strings.Index(pair, "=")
		if idx <= 0 {
			continue
		}
		j.values[pair[:idx]] = pair[idx+1:]
	}
}

func (j *cookieJar) String() string {
	if len(j.values) == 0 {
		return ""
	}
	keys := make([]string, 0, len(j.values))
	for key := range j.values {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	parts := make([]string, 0, len(keys))
	for _, key := range keys {
		parts = append(parts, key+"="+j.values[key])
	}
	return strings.Join(parts, "; ")
}

// ===== 响应工具 =====

func setCors(w http.ResponseWriter) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Methods", "GET,POST,OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers",
		"Content-Type,Accept,web-sdk-version,priority,"+
			"sec-ch-ua,sec-ch-ua-mobile,sec-ch-ua-platform,"+
			"sec-fetch-dest,sec-fetch-mode,sec-fetch-site,"+
			"X-Dy-Cookies,X-Tt-Passport-Aid-Sign,X-Tt-Passport-Trace-Id,"+
			"X-Tt-Passport-Verify-Portrait,X-Tt-Passport-Csrf-Token,"+
			"X-Tma-Host-Sessionid,X-Tma-Host-Deviceid")
	w.Header().Set("Access-Control-Expose-Headers", "X-Dy-Cookies")
	w.Header().Set("Access-Control-Max-Age", "600")
	// 网页版 HTTPS 页面访问 127.0.0.1 需要 Private Network Access 许可
	w.Header().Set("Access-Control-Allow-Private-Network", "true")
}

func writeJSON(w http.ResponseWriter, status int, body string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_, _ = w.Write([]byte(body))
}

// writeErr 输出带具体原因的 JSON 错误。APK 上用户看不到服务日志，
// 只把「上游请求失败」抛到界面等于没法排查，必须把底层错误带出去。
func writeErr(w http.ResponseWriter, status int, format string, args ...any) {
	payload, _ := json.Marshal(map[string]string{"error": fmt.Sprintf(format, args...)})
	writeJSON(w, status, string(payload))
}
