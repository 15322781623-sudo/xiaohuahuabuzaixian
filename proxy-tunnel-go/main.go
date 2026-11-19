// xyzw-proxy-tunnel —— XYZW 本地代理隧道服务（Go 单文件版）
//
// 作用：浏览器 / Tauri WebView 的 WebSocket 无法指定代理，本服务在本地
// (默认 127.0.0.1:1810) 提供一个「透明 WS 隧道」：
//
//	前端 ws://127.0.0.1:1810/tunnel?target=<wss目标>&proxy=<代理URL>
//	  └─> 本服务按 proxy 建立上游连接（HTTP CONNECT / SOCKS5）
//	       └─> TLS 连到游戏 wss 目标 ── WebSocket 帧字节级透传
//
// 关键点：
//  1. TLS 连上 wss 后必须由本服务代完成 WebSocket 握手（HTTP Upgrade），
//     否则上游收到的是二进制帧而不是 Upgrade 请求 → 回 400。
//  2. 上游是网宿 ESA 边缘节点，强制启用 permessage-deflate，
//     必须把浏览器的 Sec-WebSocket-Extensions 透传给上游、
//     并把上游协商结果透传回浏览器，否则浏览器会报
//     1002 unexpected reserved bits 0x40。
//  3. 握手完成后本地 socket 与上游 TLS socket 互为纯字节管道，协议零损耗。
//
// REST：
//	GET  /health         健康检查
//	GET  /api/tunnel-error?tk=xxx  查询该 token 最近一次隧道建连失败原因（供淘汰坏代理）
//	POST /api/verify     经指定代理对游戏域名发 HTTPS 请求，验证代理可用性
//	POST /api/subscribe  抓取代理订阅地址（明文 / base64），解析成代理列表
//
// 网页版（HTTPS 部署）要访问本地服务，需通过浏览器的
// Private Network Access 检查，故所有响应带
// Access-Control-Allow-Private-Network: true。

package main

import (
	"context"
	"crypto/rand"
	"crypto/sha1"
	"crypto/tls"
	"encoding/base64"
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
	"os/signal"
	"regexp"
	"syscall"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	wsGUID          = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
	verifyHost      = "xxz-xyzw.hortorgames.com"
	verifyPath      = "/login/manifest"
	verifyTimeoutD  = 8 * time.Second
	upstreamDialTO  = 6 * time.Second
	upstreamWsTO    = 12 * time.Second
	maxHeaderBytes  = 64 * 1024
	verifyConcurren = 8

	// 坏代理快速失败：同一代理连续失败达到阈值后，在冷却期内不再真正去 dial，
	// 直接返回 502。否则每个账号都要等满 upstreamDialTO（如 i/o timeout），
	// 批量开启代理时会被坏 IP 拖到极慢。
	// 阈值不能是 1：慢代理偶发一次 dial/握手超时很正常，一次就拉黑 60 秒
	// 会导致大量可用 IP 被误杀（日志刷屏"冷却中…跳过不再连接"）。
	proxyFailLimit    = 3
	proxyFailCooldown = 30 * time.Second
)

var (
	listenHost string
	listenPort int
)

// ────────────────────────── Android DNS 修复 ──────────────────────────
//
// Android 上没有 /etc/resolv.conf，CGO_ENABLED=0 交叉编译的 Go 程序使用
// 纯 Go resolver 时读不到系统 DNS 配置，会退化成查询本机 [::1]:53，
// 所有域名解析直接 i/o timeout：
//
//	dial tcp: lookup raw.githubusercontent.com on [::1]:53: read udp [::1]:53: i/o timeout
//
// 表现：订阅抓取 502、直连游戏域名失败（net.DialTimeout 隐式解析同样受害）。
// 此处在 Android 环境下把默认解析器替换为「显式公共 DNS 上游」，
// 订阅抓取与游戏 WS 直连一并修复；桌面环境保持系统 resolver 不变（兼容内网域名）。
var publicDNS = []string{"223.5.5.5:53", "119.29.29.29:53", "8.8.8.8:53"}

func setupAndroidResolver() {
	if runtime.GOOS != "android" {
		return
	}
	net.DefaultResolver = &net.Resolver{
		PreferGo: true,
		Dial: func(ctx context.Context, network, _ string) (net.Conn, error) {
			d := net.Dialer{Timeout: 4 * time.Second}
			var lastErr error
			for _, dns := range publicDNS {
				c, err := d.DialContext(ctx, network, dns)
				if err == nil {
					return c, nil
				}
				lastErr = err
			}
			return nil, lastErr
		},
	}
	log.Printf("[proxy-tunnel] Android 环境：DNS 解析已切换到公共上游 %v", publicDNS)
}

// ────────────────────────── 数据结构 ──────────────────────────

type Proxy struct {
	Type string // http / socks5
	Host string
	Port int
	User string
	Pass string
	Raw  string
}

func (p *Proxy) hasAuth() bool { return p != nil && (p.User != "" || p.Pass != "") }

type Target struct {
	Host   string
	Port   int
	Secure bool
	Path   string // path + query（游戏 WS 的 token 在 query 里）
}

type VerifyResult struct {
	Proxy   string `json:"proxy"`
	OK      bool   `json:"ok"`
	Latency int    `json:"latency"`
	Error   string `json:"error,omitempty"`
}

// ────────────────────────── URL 解析 ──────────────────────────

func parseProxyUrl(raw string) (*Proxy, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return nil, errors.New("代理地址为空")
	}
	if !strings.Contains(s, "://") {
		s = "http://" + s
	}
	u, err := url.Parse(s)
	if err != nil {
		return nil, errors.New("代理地址无法解析")
	}
	typ := strings.ToLower(u.Scheme)
	if typ == "socks" {
		typ = "socks5"
	}
	if typ == "http" || typ == "socks5" {
		// 走下方常规解析
	} else if isCoreScheme(typ) {
		// ss / vmess / vless / trojan 等：不在此解析 host/port，
		// 使用时代由 sing-box 内核转成本地 SOCKS5（见 resolveProxy）。
		return &Proxy{Type: typ, Raw: raw}, nil
	} else {
		return nil, errors.New("不支持的代理类型: " + u.Scheme)
	}
	hostName := u.Hostname()
	if hostName == "" {
		return nil, errors.New("代理地址缺少主机")
	}
	port := 80
	if typ == "socks5" {
		port = 1080
	}
	if u.Port() != "" {
		if n, e := strconv.Atoi(u.Port()); e == nil && n > 0 && n <= 65535 {
			port = n
		}
	}
	p := &Proxy{Type: typ, Host: hostName, Port: port, Raw: raw}
	if u.User != nil {
		p.User = u.User.Username()
		p.Pass, _ = u.User.Password()
	}
	return p, nil
}

func parseTargetUrl(raw string) (*Target, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return nil, errors.New("目标地址无法解析")
	}
	secure := u.Scheme == "wss" || u.Scheme == "https"
	if !secure && u.Scheme != "ws" && u.Scheme != "http" {
		return nil, errors.New("不支持的目标协议: " + u.Scheme)
	}
	port := 80
	if secure {
		port = 443
	}
	if u.Port() != "" {
		if n, e := strconv.Atoi(u.Port()); e == nil && n > 0 && n <= 65535 {
			port = n
		}
	}
	if u.Hostname() == "" {
		return nil, errors.New("目标地址缺少主机")
	}
	path := u.EscapedPath()
	if path == "" {
		path = "/"
	}
	if u.RawQuery != "" {
		path += "?" + u.RawQuery
	}
	return &Target{Host: u.Hostname(), Port: port, Secure: secure, Path: path}, nil
}

// ────────────────────────── SOCKS5 ──────────────────────────

// socks5Connect 完成 SOCKS5 握手并回连到 addr。
// ★ 每个阶段都按「精确字节数」读取，绝不缓存多余字节，
//   否则残留的握手字节会污染后续 TLS 流。
func socks5Connect(p *Proxy, addrHost string, addrPort int, timeout time.Duration) (net.Conn, error) {
	conn, err := net.DialTimeout("tcp", net.JoinHostPort(p.Host, strconv.Itoa(p.Port)), timeout)
	if err != nil {
		return nil, err
	}
	conn.SetDeadline(time.Now().Add(timeout))
	defer conn.SetDeadline(time.Time{})

	fail := func(e error) (net.Conn, error) {
		conn.Close()
		return nil, e
	}

	// ① 方法协商
	if p.hasAuth() {
		if _, err := conn.Write([]byte{0x05, 0x02, 0x00, 0x02}); err != nil {
			return fail(err)
		}
	} else {
		if _, err := conn.Write([]byte{0x05, 0x01, 0x00}); err != nil {
			return fail(err)
		}
	}
	m := make([]byte, 2)
	if _, err := io.ReadFull(conn, m); err != nil {
		return fail(err)
	}
	if m[0] != 0x05 {
		return fail(errors.New("SOCKS5 协议错误"))
	}
	switch m[1] {
	case 0x00:
		// 无需认证
	case 0x02:
		if !p.hasAuth() {
			return fail(errors.New("SOCKS5 需要认证但未提供账号密码"))
		}
		ub := []byte(p.User)
		pb := []byte(p.Pass)
		auth := []byte{0x01, byte(len(ub))}
		auth = append(auth, ub...)
		auth = append(auth, byte(len(pb)))
		auth = append(auth, pb...)
		if _, err := conn.Write(auth); err != nil {
			return fail(err)
		}
		ar := make([]byte, 2)
		if _, err := io.ReadFull(conn, ar); err != nil {
			return fail(err)
		}
		if ar[1] != 0x00 {
			return fail(errors.New("SOCKS5 认证失败"))
		}
	default:
		return fail(fmt.Errorf("SOCKS5 认证方式不受支持 (method=%d)", m[1]))
	}

	// ② CONNECT 请求（域名类型 0x03）
	hb := []byte(addrHost)
	req := []byte{0x05, 0x01, 0x00, 0x03, byte(len(hb))}
	req = append(req, hb...)
	req = append(req, byte(addrPort>>8), byte(addrPort&0xff))
	if _, err := conn.Write(req); err != nil {
		return fail(err)
	}

	// ③ 回复：VER REP RSV ATYP + BND.ADDR + BND.PORT
	hdr := make([]byte, 4)
	if _, err := io.ReadFull(conn, hdr); err != nil {
		return fail(err)
	}
	if hdr[0] != 0x05 {
		return fail(errors.New("SOCKS5 回复协议错误"))
	}
	if hdr[1] != 0x00 {
		return fail(fmt.Errorf("SOCKS5 CONNECT 失败 (rep=%d)", hdr[1]))
	}
	var addrLen int
	switch hdr[3] {
	case 0x01:
		addrLen = 4
	case 0x04:
		addrLen = 16
	case 0x03:
		lb := make([]byte, 1)
		if _, err := io.ReadFull(conn, lb); err != nil {
			return fail(err)
		}
		addrLen = int(lb[0])
	default:
		return fail(fmt.Errorf("SOCKS5 ATYP 不支持: %d", hdr[3]))
	}
	tail := make([]byte, addrLen+2)
	if _, err := io.ReadFull(conn, tail); err != nil {
		return fail(err)
	}
	return conn, nil
}

// ────────────────────────── HTTP CONNECT ──────────────────────────

func httpProxyConnect(p *Proxy, addr string, timeout time.Duration) (net.Conn, error) {
	conn, err := net.DialTimeout("tcp", net.JoinHostPort(p.Host, strconv.Itoa(p.Port)), timeout)
	if err != nil {
		return nil, err
	}
	conn.SetDeadline(time.Now().Add(timeout))
	defer conn.SetDeadline(time.Time{})

	var b strings.Builder
	fmt.Fprintf(&b, "CONNECT %s HTTP/1.1\r\nHost: %s\r\nProxy-Connection: keep-alive\r\n", addr, addr)
	if p.hasAuth() {
		cred := base64.StdEncoding.EncodeToString([]byte(p.User + ":" + p.Pass))
		fmt.Fprintf(&b, "Proxy-Authorization: Basic %s\r\n", cred)
	}
	b.WriteString("\r\n")
	if _, err := conn.Write([]byte(b.String())); err != nil {
		conn.Close()
		return nil, err
	}
	head, err := readHead(conn)
	if err != nil {
		conn.Close()
		return nil, err
	}
	re := regexp.MustCompile(`^HTTP/[\d.]+\s+(\d{3})`)
	m := re.FindStringSubmatch(head)
	if m == nil || m[1] != "200" {
		status := "?"
		if m != nil {
			status = m[1]
		}
		conn.Close()
		return nil, errors.New("CONNECT 失败: HTTP " + status)
	}
	return conn, nil
}

// ────────────────────────── 上游连接 ──────────────────────────

func connectUpstream(p *Proxy, host string, port int, timeout time.Duration) (net.Conn, error) {
	addr := net.JoinHostPort(host, strconv.Itoa(port))
	if p == nil {
		return net.DialTimeout("tcp", addr, timeout)
	}
	switch p.Type {
	case "http":
		return httpProxyConnect(p, addr, timeout)
	case "socks5":
		return socks5Connect(p, host, port, timeout)
	}
	return nil, errors.New("不支持的代理类型: " + p.Type)
}

func connectTLS(p *Proxy, host string, port int, timeout time.Duration) (*tls.Conn, net.Conn, error) {
	raw, err := connectUpstream(p, host, port, timeout)
	if err != nil {
		return nil, nil, err
	}
	tc := tls.Client(raw, &tls.Config{
		ServerName: host,
		// ✅ 默认校验游戏服务器 TLS 证书：InsecureSkipVerify=true 会让恶意代理节点
		//    （公共免费代理/被入侵节点/恶意机场）MITM——假冒游戏服务器完成握手，
		//    直接拿走 WS 握手 URL 里的登录 token（与 BIN 等价）和全部会话明文。
		//    仅当目标环境确有自签证书需求时，可用环境变量 PROXY_TUNNEL_INSECURE=1 显式降级
		InsecureSkipVerify: os.Getenv("PROXY_TUNNEL_INSECURE") == "1",
	})
	tc.SetDeadline(time.Now().Add(timeout))
	if err := tc.Handshake(); err != nil {
		raw.Close()
		return nil, nil, err
	}
	tc.SetDeadline(time.Time{})
	return tc, raw, nil
}

// ────────────────────────── 上游 WS 握手 ──────────────────────────

// readHead 逐字节读到 "\r\n\r\n" 为止，绝不超读（剩余字节留在 socket 缓冲里，
// 后续 io.Copy 会自然读到，无需手工补发）。
func readHead(conn net.Conn) (string, error) {
	var buf []byte
	one := make([]byte, 1)
	for {
		if len(buf) > maxHeaderBytes {
			return "", errors.New("响应头过大")
		}
		if _, err := io.ReadFull(conn, one); err != nil {
			if len(buf) == 0 {
				return "", err
			}
			return "", errors.New("响应未完成: " + err.Error())
		}
		buf = append(buf, one[0])
		if len(buf) >= 4 && string(buf[len(buf)-4:]) == "\r\n\r\n" {
			return string(buf[:len(buf)-4]), nil
		}
	}
}

func headerValue(head, name string) string {
	for _, line := range strings.Split(head, "\r\n") {
		idx := strings.Index(line, ":")
		if idx < 0 {
			continue
		}
		if strings.EqualFold(strings.TrimSpace(line[:idx]), name) {
			return strings.TrimSpace(line[idx+1:])
		}
	}
	return ""
}

// upstreamHTTPError：上游对 WS 握手返回了非 101 的 HTTP 应答（status 为三位状态码）
type upstreamHTTPError struct {
	status string
}

func (e *upstreamHTTPError) Error() string {
	return "上游 WS 握手失败: HTTP " + e.status
}

// upstreamWsHandshake 由本服务代浏览器与上游完成 WS 握手，成功后返回上游 101 头
func upstreamWsHandshake(conn net.Conn, t *Target, proto, ext, origin, ua string, timeout time.Duration) (string, error) {
	keyBytes := make([]byte, 16)
	if _, err := rand.Read(keyBytes); err != nil {
		return "", err
	}
	key := base64.StdEncoding.EncodeToString(keyBytes)

	hostPort := t.Host
	if t.Port != 443 {
		hostPort = net.JoinHostPort(t.Host, strconv.Itoa(t.Port))
	}
	var b strings.Builder
	fmt.Fprintf(&b, "GET %s HTTP/1.1\r\n", t.Path)
	fmt.Fprintf(&b, "Host: %s\r\n", hostPort)
	b.WriteString("Upgrade: websocket\r\nConnection: Upgrade\r\n")
	fmt.Fprintf(&b, "Sec-WebSocket-Key: %s\r\nSec-WebSocket-Version: 13\r\n", key)
	if proto != "" {
		fmt.Fprintf(&b, "Sec-WebSocket-Protocol: %s\r\n", proto)
	}
	// ★ 透传浏览器的扩展协商（Chrome 默认带 permessage-deflate）
	if ext != "" {
		fmt.Fprintf(&b, "Sec-WebSocket-Extensions: %s\r\n", ext)
	}
	if origin != "" {
		fmt.Fprintf(&b, "Origin: %s\r\n", origin)
	}
	if ua == "" {
		ua = "Mozilla/5.0 (proxy-tunnel)"
	}
	fmt.Fprintf(&b, "User-Agent: %s\r\n\r\n", ua)

	conn.SetDeadline(time.Now().Add(timeout))
	_, err := conn.Write([]byte(b.String()))
	if err != nil {
		conn.SetDeadline(time.Time{})
		return "", err
	}
	head, err := readHead(conn)
	conn.SetDeadline(time.Time{})
	if err != nil {
		return "", err
	}
	re := regexp.MustCompile(`^HTTP/[\d.]+\s+(\d{3})`)
	m := re.FindStringSubmatch(head)
	if m == nil {
		return "", errors.New("上游响应无状态行")
	}
	if m[1] != "101" {
		return "", &upstreamHTTPError{status: m[1]}
	}
	h := sha1.New()
	h.Write([]byte(key + wsGUID))
	expect := base64.StdEncoding.EncodeToString(h.Sum(nil))
	if !strings.Contains(strings.ToLower(head), strings.ToLower(expect)) {
		return "", errors.New("上游 WS 握手 Accept 校验失败")
	}
	return head, nil
}

// ────────────────────────── HTTP 服务 ──────────────────────────

func setCORS(w http.ResponseWriter) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
	// ★ 网页版是公网 HTTPS 页面，访问 127.0.0.1 属于 Private Network 请求，
	//   Chrome 要求预检响应带此头才放行
	w.Header().Set("Access-Control-Allow-Private-Network", "true")
}

func handleHealth(w http.ResponseWriter, r *http.Request) {
	setCORS(w)
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{"ok": true, "ts": time.Now().UnixMilli()})
}

func handleVerify(w http.ResponseWriter, r *http.Request) {
	setCORS(w)
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		json.NewEncoder(w).Encode(map[string]any{"error": "method not allowed"})
		return
	}
	var payload struct {
		Proxies   []string `json:"proxies"`
		TimeoutMs int      `json:"timeoutMs"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 512*1024)).Decode(&payload); err != nil {
		w.WriteHeader(http.StatusBadRequest)
		json.NewEncoder(w).Encode(map[string]any{"error": "invalid json"})
		return
	}
	timeout := time.Duration(payload.TimeoutMs) * time.Millisecond
	if timeout < 2*time.Second || timeout > 20*time.Second {
		timeout = verifyTimeoutD
	}

	results := make([]VerifyResult, len(payload.Proxies))
	var wg sync.WaitGroup
	sem := make(chan struct{}, verifyConcurren)
	for i, raw := range payload.Proxies {
		wg.Add(1)
		go func(i int, raw string) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			results[i] = verifyProxy(raw, timeout)
		}(i, raw)
	}
	wg.Wait()

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{"results": results})
}

// ────────────────────────── 订阅抓取 ──────────────────────────

type SubProxy struct {
	URL  string `json:"url"`
	Type string `json:"type"`
}

// 连 sing-box 内核都不支持的协议继续跳过（ss/vmess/vless/trojan/hysteria2/tuic
// 等已可由内核转换，见 proxycore.go 的 coreSchemes）。
var unsupportedSchemes = map[string]bool{
	"ssr": true, "snell": true, "juicity": true, "mieru": true,
	"anytls": true, "wireguard": true,
}

var ipPortRe = regexp.MustCompile(`^[\w\-.]+:\d{2,5}$`)
// host:port:user:pass —— 国内隧道代理订阅的常见明文格式
var ipPortAuthRe = regexp.MustCompile(`^[\w\-.]+:\d{2,5}:[^:]+:.+$`)

/** 订阅响应体 → 明文代理列表（支持 base64 / base64url，缺 padding 自动补） */
func decodeSubscribeBody(body []byte) string {
	s := strings.TrimSpace(string(body))
	if s == "" {
		return ""
	}
	compact := strings.Join(strings.Fields(s), "")
	if decoded, ok := decodeBase64Any(compact); ok && looksLikeProxyList(decoded) {
		return decoded
	}
	return s
}

/** 依次尝试 std / url 编码、原始 / 补 padding 四种组合 */
func decodeBase64Any(s string) (string, bool) {
	if len(s) < 8 {
		return "", false
	}
	pad := s
	if m := len(s) % 4; m != 0 {
		pad += strings.Repeat("=", 4-m)
	}
	for _, enc := range []*base64.Encoding{base64.StdEncoding, base64.URLEncoding} {
		for _, cand := range []string{s, pad} {
			if b, err := enc.DecodeString(cand); err == nil {
				if t := strings.TrimSpace(string(b)); t != "" {
					return t, true
				}
			}
		}
	}
	return "", false
}

/** 解码结果是否像代理列表（避免把 HTML / JSON 误当订阅） */
func looksLikeProxyList(text string) bool {
	n := 0
	for _, ln := range strings.Split(text, "\n") {
		ln = strings.TrimSpace(ln)
		if ln == "" {
			continue
		}
		if strings.Contains(ln, "://") || ipPortRe.MatchString(ln) ||
			ipPortAuthRe.MatchString(ln) || strings.Contains(ln, "@") {
			return true
		}
		if n++; n > 60 {
			break
		}
	}
	return false
}

/**
 * 去掉订阅行尾备注。
 * 订阅常见写法 "socks5://1.2.3.4:1080 #cn"、"http://u:p@h:port#美国01"、
 * "1.2.3.4:8080 备注"，# 与空白之后的内容都只是节点名，必须剔除，
 * 否则 url.Parse 会因空格 / 非法字符直接报错，整行被丢弃。
 */
func stripLineNote(s string) string {
	if i := strings.IndexByte(s, '#'); i >= 0 {
		s = s[:i]
	}
	if f := strings.Fields(s); len(f) > 0 {
		s = f[0]
	}
	return strings.TrimRight(s, " \t\r\n,;，；")
}

/**
 * 无协议前缀的订阅行归一化：
 *   host:port:user:pass → http://user:pass@host:port
 *   user:pass@host:port → http://user:pass@host:port
 *   host:port           → http://host:port
 */
func normalizeSubscribeEntry(s string) string {
	if strings.Contains(s, "://") {
		return s
	}
	if strings.Contains(s, "@") {
		return "http://" + s
	}
	parts := strings.Split(s, ":")
	if len(parts) >= 4 && ipPortAuthRe.MatchString(s) {
		user := parts[2]
		pass := strings.Join(parts[3:], ":")
		// 与 proxyUrlString 使用同一套编码，避免二次解析时密码变形
		return "http://" + url.UserPassword(user, pass).String() + "@" + parts[0] + ":" + parts[1]
	}
	return "http://" + s
}

/** 明文订阅 → 标准化代理列表；返回 (可用代理, 总行数, 不支持协议数) */
func parseSubscribeText(text string) ([]SubProxy, int, int) {
	out := make([]SubProxy, 0, 32)
	total := 0
	unsupported := 0
	seen := make(map[string]bool)
	for _, ln := range strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n") {
		s := strings.TrimSpace(ln)
		if s == "" || strings.HasPrefix(s, "#") {
			continue
		}
		total++
		s = stripLineNote(s)
		if s == "" {
			continue
		}
		s = normalizeSubscribeEntry(s)
		scheme := ""
		if i := strings.Index(s, "://"); i > 0 {
			scheme = strings.ToLower(s[:i])
		}
		if unsupportedSchemes[scheme] {
			unsupported++
			continue
		}
		// ss/vmess/vless/trojan/hysteria2/tuic：原样保留，使用时代由 sing-box 内核转换
		if isCoreScheme(scheme) {
			if seen[s] {
				continue
			}
			seen[s] = true
			out = append(out, SubProxy{URL: s, Type: scheme})
			continue
		}
		p, err := parseProxyUrl(s)
		if err != nil || p == nil {
			continue
		}
		u := proxyUrlString(p)
		if seen[u] {
			continue
		}
		seen[u] = true
		out = append(out, SubProxy{URL: u, Type: p.Type})
	}
	return out, total, unsupported
}

/** 还原成前端可直接使用的标准化 URL（与前端 parseProxyLine 输出一致） */
func proxyUrlString(p *Proxy) string {
	auth := ""
	if p.hasAuth() {
		auth = url.UserPassword(p.User, p.Pass).String() + "@"
	}
	return fmt.Sprintf("%s://%s%s:%d", p.Type, auth, p.Host, p.Port)
}

func handleSubscribe(w http.ResponseWriter, r *http.Request) {
	setCORS(w)
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		json.NewEncoder(w).Encode(map[string]any{"error": "method not allowed"})
		return
	}
	var payload struct {
		URL       string `json:"url"`
		TimeoutMs int    `json:"timeoutMs"`
		UserAgent string `json:"userAgent"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64*1024)).Decode(&payload); err != nil {
		w.WriteHeader(http.StatusBadRequest)
		json.NewEncoder(w).Encode(map[string]any{"error": "invalid json"})
		return
	}
	timeout := time.Duration(payload.TimeoutMs) * time.Millisecond
	if timeout < 5*time.Second || timeout > 60*time.Second {
		timeout = 20 * time.Second
	}
	subUrl, err := url.Parse(strings.TrimSpace(payload.URL))
	if err != nil || (subUrl.Scheme != "http" && subUrl.Scheme != "https") || subUrl.Host == "" {
		w.WriteHeader(http.StatusBadRequest)
		json.NewEncoder(w).Encode(map[string]any{"error": "订阅地址无效"})
		return
	}

	req, err := http.NewRequest(http.MethodGet, subUrl.String(), nil)
	if err != nil {
		w.WriteHeader(http.StatusBadRequest)
		json.NewEncoder(w).Encode(map[string]any{"error": "订阅地址无效: " + err.Error()})
		return
	}
	req.Header.Set("User-Agent", orDefault(payload.UserAgent, "Mozilla/5.0 (xyzw-proxy-tunnel)"))
	req.Header.Set("Accept", "*/*")

	client := &http.Client{Timeout: timeout}
	resp, err := client.Do(req)
	if err != nil {
		w.WriteHeader(http.StatusBadGateway)
		json.NewEncoder(w).Encode(map[string]any{"error": "订阅请求失败: " + err.Error()})
		return
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		w.WriteHeader(http.StatusBadGateway)
		json.NewEncoder(w).Encode(map[string]any{"error": "订阅读取失败: " + err.Error()})
		return
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		json.NewEncoder(w).Encode(map[string]any{
			"error": fmt.Sprintf("订阅返回 HTTP %d", resp.StatusCode),
		})
		return
	}

	proxies, total, unsupported := parseSubscribeText(decodeSubscribeBody(body))
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{
		"proxies":     proxies,
		"total":       total,
		"unsupported": unsupported,
		"userInfo":    resp.Header.Get("subscription-userinfo"),
	})
}

func verifyProxy(raw string, timeout time.Duration) VerifyResult {
	p, err := resolveProxy(raw)
	if err != nil {
		return VerifyResult{Proxy: raw, OK: false, Error: err.Error()}
	}
	start := time.Now()
	tc, rawConn, err := connectTLS(p, verifyHost, 443, timeout)
	latency := int(time.Since(start).Milliseconds())
	if err != nil {
		return VerifyResult{Proxy: raw, OK: false, Latency: latency, Error: err.Error()}
	}
	defer tc.Close()
	if rawConn != nil {
		defer rawConn.Close()
	}
	req := fmt.Sprintf("GET %s HTTP/1.1\r\nHost: %s\r\nUser-Agent: Mozilla/5.0 (proxy-tunnel)\r\nConnection: close\r\n\r\n",
		verifyPath, verifyHost)
	tc.SetDeadline(time.Now().Add(timeout))
	if _, err := tc.Write([]byte(req)); err != nil {
		return VerifyResult{Proxy: raw, OK: false, Latency: latency, Error: err.Error()}
	}
	head, err := readHead(tc)
	if err != nil {
		return VerifyResult{Proxy: raw, OK: false, Latency: latency, Error: err.Error()}
	}
	m := regexp.MustCompile(`^HTTP/[\d.]+\s+(\d+)`).FindStringSubmatch(head)
	status := 0
	if m != nil {
		status, _ = strconv.Atoi(m[1])
	}
	// 2xx~4xx 都说明代理通道可用（4xx 也证明 TLS/代理链路正常）
	ok := status >= 200 && status < 500
	errMsg := ""
	if !ok {
		errMsg = fmt.Sprintf("HTTP %d", status)
	}
	return VerifyResult{Proxy: raw, OK: ok, Latency: latency, Error: errMsg}
}

// ────────────────────────── 隧道失败原因缓存 ──────────────────────────
// 浏览器拿不到 WS 握手失败的 HTTP 状态码（只能看到 close code 1006），
// 故在此按 tk（= tokenId）暂存最近一次失败原因，供前端查询后淘汰坏代理。

type tunnelFail struct {
	Reason string
	Proxy  string
	At     time.Time
}

var (
	failMu       sync.Mutex
	failCache    = map[string]tunnelFail{}
	failCacheTTL = 120 * time.Second
)

func recordTunnelFail(tk, proxy, reason string) {
	if tk == "" {
		return
	}
	failMu.Lock()
	defer failMu.Unlock()
	now := time.Now()
	for k, v := range failCache {
		if now.Sub(v.At) > failCacheTTL {
			delete(failCache, k)
		}
	}
	failCache[tk] = tunnelFail{Reason: reason, Proxy: proxy, At: now}
}

// ── 代理级失败冷却（坏 IP 快速失败）──────────────────────────
//
// 背景：坏代理（IP 不通 / 被风控）每次 dial 都要耗满超时才失败，批量开代理时
// 每个账号都重复付这个代价，表现为"开代理后连接极慢"。这里记住近期失败的代理，
// 冷却期内直接 502，让前端立刻换下一个代理（真正拯活由下一次成功清除）。

type proxyFailState struct {
	Fails int
	At    time.Time
}

var (
	proxyFailMu   sync.Mutex
	proxyFailMap  = map[string]proxyFailState{}
	proxyFailLast = time.Now()
)

func recordProxyFail(proxyRaw string) {
	if strings.TrimSpace(proxyRaw) == "" {
		return
	}
	proxyFailMu.Lock()
	defer proxyFailMu.Unlock()
	s := proxyFailMap[proxyRaw]
	s.Fails++
	s.At = time.Now()
	proxyFailMap[proxyRaw] = s
}

func clearProxyFail(proxyRaw string) {
	if strings.TrimSpace(proxyRaw) == "" {
		return
	}
	proxyFailMu.Lock()
	defer proxyFailMu.Unlock()
	delete(proxyFailMap, proxyRaw)
}

// proxyInCooldown 判断该代理是否处于快速失败冷却期，返回是否冷却 / 剩余秒数 / 已连续失败次数
func proxyInCooldown(proxyRaw string) (bool, int, int) {
	if strings.TrimSpace(proxyRaw) == "" {
		return false, 0, 0
	}
	proxyFailMu.Lock()
	defer proxyFailMu.Unlock()
	// 顺带清理过期条目，防止长期运行内存增长
	if time.Since(proxyFailLast) > proxyFailCooldown {
		for k, v := range proxyFailMap {
			if time.Since(v.At) > proxyFailCooldown {
				delete(proxyFailMap, k)
			}
		}
		proxyFailLast = time.Now()
	}
	s, ok := proxyFailMap[proxyRaw]
	if !ok || s.Fails < proxyFailLimit {
		return false, 0, 0
	}
	if time.Since(s.At) > proxyFailCooldown {
		delete(proxyFailMap, proxyRaw)
		return false, 0, 0
	}
	left := int((proxyFailCooldown - time.Since(s.At)) / time.Second)
	if left < 1 {
		left = 1
	}
	return true, left, s.Fails
}

func getTunnelFail(tk string) (tunnelFail, bool) {
	failMu.Lock()
	defer failMu.Unlock()
	v, ok := failCache[tk]
	if !ok {
		return tunnelFail{}, false
	}
	if time.Since(v.At) > failCacheTTL {
		delete(failCache, tk)
		return tunnelFail{}, false
	}
	return v, true
}

// GET /api/tunnel-error?tk=xxx —— 查询该 token 最近一次隧道建连失败原因
func handleTunnelError(w http.ResponseWriter, r *http.Request) {
	setCORS(w)
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	tk := r.URL.Query().Get("tk")
	w.Header().Set("Content-Type", "application/json")
	if tk == "" {
		json.NewEncoder(w).Encode(map[string]any{"found": false})
		return
	}
	v, ok := getTunnelFail(tk)
	if !ok {
		json.NewEncoder(w).Encode(map[string]any{"found": false})
		return
	}
	json.NewEncoder(w).Encode(map[string]any{
		"found":  true,
		"reason": v.Reason,
		"proxy":  v.Proxy,
		"ageMs":  int64(time.Since(v.At) / time.Millisecond),
	})
}

// ────────────────────────── WS 隧道 ──────────────────────────

func handleTunnel(w http.ResponseWriter, r *http.Request) {
	tag := randHex(3)
	lg := func(args ...any) {
		log.Printf("[tunnel #%s] %v", tag, fmt.Sprint(args...))
	}

	if !strings.EqualFold(r.Header.Get("Upgrade"), "websocket") {
		http.Error(w, "expected websocket upgrade", http.StatusBadRequest)
		return
	}
	key := r.Header.Get("Sec-WebSocket-Key")
	if key == "" {
		http.Error(w, "missing Sec-WebSocket-Key", http.StatusBadRequest)
		return
	}

	targetRaw := r.URL.Query().Get("target")
	proxyRaw := r.URL.Query().Get("proxy")
	target, err := parseTargetUrl(targetRaw)
	if err != nil || !target.Secure {
		http.Error(w, "invalid target", http.StatusBadRequest)
		return
	}
	var proxy *Proxy
	if strings.TrimSpace(proxyRaw) != "" {
		if proxy, err = resolveProxy(proxyRaw); err != nil {
			http.Error(w, "invalid proxy: "+err.Error(), http.StatusBadRequest)
			return
		}
	}

	hj, ok := w.(http.Hijacker)
	if !ok {
		http.Error(w, "hijack not supported", http.StatusInternalServerError)
		return
	}
	local, bufrw, err := hj.Hijack()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	tk := r.URL.Query().Get("tk")
	bail := func(msg string) {
		lg("失败: ", msg)
		recordTunnelFail(tk, proxyRaw, msg)
		var b strings.Builder
		fmt.Fprintf(&b, "HTTP/1.1 502 %s\r\n\r\n", strings.ReplaceAll(msg, "\r\n", " "))
		local.Write([]byte(b.String()))
		local.Close()
	}

	// 坏代理快速失败：冷却期内不再 dial，直接 502 让前端立刻换下一个代理
	if proxy != nil {
		if cooling, left, fails := proxyInCooldown(proxyRaw); cooling {
			bail(fmt.Sprintf("代理冷却中（连续失败 %d 次，约 %ds 后重试），跳过不再连接", fails, left))
			return
		}
		lg("开始 ", proxy.Type, "://", proxy.Host, ":", proxy.Port, " -> ", target.Host, ":", target.Port)
	} else {
		lg("开始 直连 -> ", target.Host, ":", target.Port)
	}

	up, rawConn, err := connectTLS(proxy, target.Host, target.Port, upstreamDialTO)
	if err != nil {
		recordProxyFail(proxyRaw)
		bail("上游连接失败 " + err.Error())
		return
	}

	head, err := upstreamWsHandshake(up, target,
		r.Header.Get("Sec-WebSocket-Protocol"),
		r.Header.Get("Sec-WebSocket-Extensions"),
		r.Header.Get("Origin"),
		r.Header.Get("User-Agent"),
		upstreamWsTO)
	if err != nil {
		up.Close()
		rawConn.Close()
		// 上游 5xx（如游戏服偶发 500）是服务器侧错误：代理已成功送达 Upgrade 请求，
		// 不累计代理失败/冷却，避免服务器抖动把整池代理逐个拉黑；其余握手错误仍按坏代理处理
		var uh *upstreamHTTPError
		if !errors.As(err, &uh) || !strings.HasPrefix(uh.status, "5") {
			recordProxyFail(proxyRaw)
		}
		// WS 握手阶段超时（TCP/TLS 已连上，但 12s 内没收到 101）视为代理不可达：
		// 返回与 Node 版一致的原因串，让前端 proxyPool.js 能即时拉黑该坏代理。
		if ne, ok := err.(net.Error); ok && ne.Timeout() {
			bail("上游 WS 握手超时")
			return
		}
		bail(err.Error())
		return
	}
	// 建连成功：清除该代理的失败记录（允许它继续被使用）
	clearProxyFail(proxyRaw)

	// 浏览器侧 101（Accept 用自己的 key 计算）
	h := sha1.New()
	h.Write([]byte(key + wsGUID))
	accept := base64.StdEncoding.EncodeToString(h.Sum(nil))
	proto := headerValue(head, "Sec-WebSocket-Protocol")
	ext := headerValue(head, "Sec-WebSocket-Extensions")
	lg("浏览器请求扩展: ", orDefault(r.Header.Get("Sec-WebSocket-Extensions"), "(无)"),
		" | 上游协商扩展: ", orDefault(ext, "(无)"))

	var resp strings.Builder
	resp.WriteString("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n")
	fmt.Fprintf(&resp, "Sec-WebSocket-Accept: %s\r\n", accept)
	if proto != "" {
		fmt.Fprintf(&resp, "Sec-WebSocket-Protocol: %s\r\n", proto)
	}
	// ★ 必须把上游协商的扩展回给浏览器，否则压缩帧会被当非法帧拒绝
	if ext != "" {
		fmt.Fprintf(&resp, "Sec-WebSocket-Extensions: %s\r\n", ext)
	}
	resp.WriteString("Access-Control-Allow-Origin: *\r\n")
	resp.WriteString("Access-Control-Allow-Private-Network: true\r\n")
	resp.WriteString("\r\n")
	if _, err := local.Write([]byte(resp.String())); err != nil {
		up.Close()
		rawConn.Close()
		local.Close()
		return
	}

	// hijack 后请求体里可能还有未读字节（GET 通常没有）
	if n := bufrw.Reader.Buffered(); n > 0 {
		rest := make([]byte, n)
		if _, err := io.ReadFull(bufrw, rest); err == nil && len(rest) > 0 {
			up.Write(rest)
		}
	}

	lg("上游 WS 握手完成，透传开始")

	done := make(chan error, 2)
	go func() {
		_, e := io.Copy(up, local) // 浏览器 → 上游（掩码帧原样透传）
		done <- e
	}()
	go func() {
		_, e := io.Copy(local, up) // 上游 → 浏览器（未掩码帧原样透传）
		done <- e
	}()
	<-done

	lg("关闭")
	local.Close()
	up.Close()
	rawConn.Close()
}

func orDefault(s, d string) string {
	if strings.TrimSpace(s) == "" {
		return d
	}
	return s
}

func randHex(n int) string {
	b := make([]byte, n)
	rand.Read(b)
	return fmt.Sprintf("%x", b)
}

// ────────────────────────── 入口 ──────────────────────────

func main() {
	flag.StringVar(&listenHost, "host", "127.0.0.1", "监听地址")
	flag.IntVar(&listenPort, "port", envInt("PROXY_TUNNEL_PORT", 1810), "监听端口")
	flag.Parse()

	setupAndroidResolver()

	initCore() // 定位 sing-box 内核（ss/vmess/vless/trojan 等协议转换所需）

	if runtime.GOOS == "windows" {
		setConsoleUTF8()
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/health", handleHealth)
	mux.HandleFunc("/api/verify", handleVerify)
	mux.HandleFunc("/api/subscribe", handleSubscribe)
	mux.HandleFunc("/api/tunnel-error", handleTunnelError)
	mux.HandleFunc("/tunnel", handleTunnel)
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		setCORS(w)
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		w.WriteHeader(http.StatusNotFound)
		json.NewEncoder(w).Encode(map[string]any{"error": "not found"})
	})

	addr := net.JoinHostPort(listenHost, strconv.Itoa(listenPort))
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		log.Printf("[proxy-tunnel] 启动失败: %v", err)
		if strings.Contains(err.Error(), "address already in use") ||
			strings.Contains(err.Error(), "只允许使用一次") {
			log.Printf("[proxy-tunnel] 端口 %d 已被占用 —— 服务可能已在运行，或请在任务管理器结束旧的 xyzw-proxy-tunnel.exe", listenPort)
		}
		os.Exit(1)
	}

	log.SetFlags(log.LstdFlags)
	log.Printf("[proxy-tunnel] 隧道服务已启动: http://%s (WS: /tunnel)", addr)
	log.Printf("[proxy-tunnel] 网页版与桌面版均可使用代理池；本窗口保持开启即可，关闭窗口即停止服务。")

	// 退出时清理 sing-box 子进程
	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, os.Interrupt, syscall.SIGTERM)
	go func() {
		<-sigCh
		log.Printf("[proxy-tunnel] 收到退出信号，正在清理内核进程…")
		coreShutdown()
		os.Exit(0)
	}()

	if err := http.Serve(ln, mux); err != nil {
		log.Printf("[proxy-tunnel] 服务异常退出: %v", err)
		coreShutdown()
	}
}

func envInt(name string, def int) int {
	if v := os.Getenv(name); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 && n < 65536 {
			return n
		}
	}
	return def
}
