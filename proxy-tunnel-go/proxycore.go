package main

// ────────────────────────── 代理内核（sing-box）管理器 ──────────────────────────
//
// 本隧道自身只认 http / socks5 上游，而订阅里大量节点是 ss / vmess / vless /
// trojan / hysteria2 / tuic 等「加密隧道协议」，它们不能直接当 SOCKS5 用。
//
// 解决办法：借一个成熟的代理内核 sing-box，把每个这类节点转成本地 SOCKS5
// 监听（127.0.0.1:<port>），本隧道后续像使用普通 SOCKS5 一样复用它即可。
//
//   ss://xxx  ─┐
//   vmess://  ─┤  生成 sing-box 配置 → 启动 sing-box（本地 SOCKS5） → socks5://127.0.0.1:port
//   trojan:// ─┘  （按节点 URL 缓存复用，空闲回收）
//
// 前置：需要 sing-box 二进制（v1.8+）。可通过以下方式之一提供：
//   1. 环境变量 SING_BOX_BIN 指向可执行文件；
//   2. 与隧道 exe 同目录放置 sing-box（Windows 为 sing-box.exe）；
//   3. 在系统 PATH 中能 which/where 到 sing-box。
// 缺省未找到时，resolveProxy 会返回明确错误，其余 http/socks5 代理不受影响。

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"log"
)

// coreSchemes 是「需要 sing-box 转换」的协议（订阅里常见、sing-box 支持）。
var coreSchemes = map[string]bool{
	"ss":         true,
	"vmess":      true,
	"vless":      true,
	"trojan":     true,
	"hysteria2":  true,
	"hy2":        true,
	"hysteria":   true,
	"hy":         true,
	"tuic":       true,
	"wireguard":  true,
}

// ── 管理器状态 ──

type coreInstance struct {
	mu      sync.Mutex
	raw     string
	port    int
	cmd     *exec.Cmd
	cfgFile string
	logFile *os.File
	exitCh  chan struct{}
	ready   bool
	err     error
	lastUse time.Time
}

var (
	coreMu   sync.Mutex
	coreMap  = map[string]*coreInstance{}
	coreBin  string
	coreMax  = 64              // 同时保留的节点内核实例上限
	coreIdle = 30 * time.Minute // 空闲超过此时长则回收
)

func isCoreScheme(t string) bool { return coreSchemes[strings.ToLower(t)] }

func schemeOf(raw string) string {
	if i := strings.Index(raw, "://"); i > 0 {
		return strings.ToLower(raw[:i])
	}
	return ""
}

// initCore 在 main 启动时调用：定位 sing-box 二进制并启动回收协程。
func initCore() {
	if v := os.Getenv("SING_BOX_BIN"); v != "" {
		coreBin = v
	}
	if coreBin == "" {
		if exe, err := os.Executable(); err == nil {
			cand := filepath.Join(filepath.Dir(exe), "sing-box"+exeExt())
			if fileExists(cand) {
				coreBin = cand
			}
		}
	}
	if coreBin == "" {
		if p, err := exec.LookPath("sing-box"); err == nil {
			coreBin = p
		}
	}
	if coreBin != "" {
		log.Printf("[proxy-core] 使用 sing-box 内核: %s", coreBin)
	} else {
		log.Printf("[proxy-core] 未找到 sing-box 内核：ss/vmess/vless/trojan 等协议将不可用（请设置 SING_BOX_BIN 或将 sing-box 放到程序目录）")
	}
	go coreReaper()
}

func exeExt() string {
	if runtime.GOOS == "windows" {
		return ".exe"
	}
	return ""
}

func fileExists(p string) bool {
	info, err := os.Stat(p)
	return err == nil && !info.IsDir()
}

// resolveProxy 把任意代理 URL 解析成本隧道能直连的 *Proxy：
//   - 空 → 直连（nil）
//   - http/socks5 → 原样
//   - ss/vmess/... → 经 sing-box 转成的本地 socks5
func resolveProxy(raw string) (*Proxy, error) {
	if strings.TrimSpace(raw) == "" {
		return nil, nil
	}
	p, err := parseProxyUrl(raw)
	if err != nil {
		return nil, err
	}
	if isCoreScheme(p.Type) {
		local, err := coreResolve(raw)
		if err != nil {
			return nil, err
		}
		return parseProxyUrl(local)
	}
	return p, nil
}

// coreResolve 启动（或复用）对应节点的 sing-box，返回本地 socks5 URL。
func coreResolve(raw string) (string, error) {
	if coreBin == "" {
		return "", fmt.Errorf("未找到 sing-box 内核，无法使用 %s 协议代理（请设置 SING_BOX_BIN 或将 sing-box 放到程序目录）", schemeOf(raw))
	}
	coreMu.Lock()
	inst := coreMap[raw]
	if inst == nil {
		if len(coreMap) >= coreMax {
			evictIdleLocked()
		}
		inst = &coreInstance{raw: raw, lastUse: time.Now()}
		coreMap[raw] = inst
	}
	inst.lastUse = time.Now()
	coreMu.Unlock()

	if err := inst.ensure(); err != nil {
		// 启动失败：移除缓存，允许下次重试
		coreMu.Lock()
		if coreMap[raw] == inst {
			delete(coreMap, raw)
		}
		coreMu.Unlock()
		return "", err
	}
	return fmt.Sprintf("socks5://127.0.0.1:%d", inst.port), nil
}

// ensure 幂等地启动该实例的 sing-box，直到就绪或出错。
func (ci *coreInstance) ensure() error {
	ci.mu.Lock()
	defer ci.mu.Unlock()
	if ci.ready {
		return ci.err
	}

	port, err := freePort()
	if err != nil {
		ci.ready, ci.err = true, err
		return err
	}
	ci.port = port

	cfg, err := buildSingboxConfig(ci.raw, port)
	if err != nil {
		ci.ready, ci.err = true, err
		return err
	}

	f, err := os.CreateTemp("", "sb-*.json")
	if err != nil {
		ci.ready, ci.err = true, err
		return err
	}
	if _, err = f.Write(cfg); err != nil {
		f.Close()
		ci.ready, ci.err = true, err
		return err
	}
	f.Close()
	ci.cfgFile = f.Name()

	lf, _ := os.CreateTemp("", "sb-*.log")
	if lf != nil {
		ci.logFile = lf
	}

	cmd := exec.Command(coreBin, "run", "-c", ci.cfgFile)
	if ci.logFile != nil {
		cmd.Stdout = ci.logFile
		cmd.Stderr = ci.logFile
	} else {
		cmd.Stdout = os.Stderr
		cmd.Stderr = os.Stderr
	}
	if err = cmd.Start(); err != nil {
		ci.ready, ci.err = true, err
		return err
	}
	ci.cmd = cmd
	ci.exitCh = make(chan struct{})
	go func() {
		if werr := cmd.Wait(); werr != nil {
			log.Printf("[proxy-core] sing-box(pid 端口 %d) 退出: %v", ci.port, werr)
		}
		close(ci.exitCh)
	}()

	if err = ci.waitReady(); err != nil {
		ci.ready, ci.err = true, err
		return err
	}
	ci.ready = true
	ci.err = nil
	return nil
}

func (ci *coreInstance) kill() {
	ci.mu.Lock()
	defer ci.mu.Unlock()
	if ci.cmd != nil && ci.cmd.Process != nil {
		_ = ci.cmd.Process.Kill()
		ci.cmd = nil
	}
	if ci.logFile != nil {
		ci.logFile.Close()
		ci.logFile = nil
	}
	if ci.cfgFile != "" {
		_ = os.Remove(ci.cfgFile)
		ci.cfgFile = ""
	}
}

// evictIdleLocked 在持锁状态下回收空闲实例（调用方需已持 coreMu）。
func evictIdleLocked() {
	now := time.Now()
	for k, inst := range coreMap {
		if now.Sub(inst.lastUse) > coreIdle {
			inst.kill()
			delete(coreMap, k)
		}
	}
}

// coreReaper 周期回收长时间空闲的内核实例，防止内存/端口泄漏。
func coreReaper() {
	t := time.NewTicker(time.Minute)
	for range t.C {
		coreMu.Lock()
		evictIdleLocked()
		coreMu.Unlock()
	}
}

// coreShutdown 进程退出时清理所有 sing-box 子进程。
func coreShutdown() {
	coreMu.Lock()
	defer coreMu.Unlock()
	for k, inst := range coreMap {
		inst.kill()
		delete(coreMap, k)
	}
}

func freePort() (int, error) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0, err
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port, nil
}

func (ci *coreInstance) waitReady() error {
	addr := fmt.Sprintf("127.0.0.1:%d", ci.port)
	deadline := time.Now().Add(6 * time.Second)
	for {
		select {
		case <-ci.exitCh:
			return fmt.Errorf("sing-box 启动后立即退出（配置可能不被该版本支持）")
		default:
		}
		c, err := net.DialTimeout("tcp", addr, 300*time.Millisecond)
		if err == nil {
			c.Close()
			return nil
		}
		if time.Now().After(deadline) {
			return fmt.Errorf("sing-box 在超时内未就绪（端口 %d）", ci.port)
		}
		time.Sleep(150 * time.Millisecond)
	}
}

// ── sing-box 配置生成 ──

func buildSingboxConfig(raw string, port int) ([]byte, error) {
	out, err := buildOutbound(raw)
	if err != nil {
		return nil, err
	}
	cfg := map[string]any{
		"log": map[string]any{"disabled": false, "level": "info"},
		"inbounds": []map[string]any{{
			"type":       "socks",
			"tag":        "in",
			"listen":     "127.0.0.1",
			"listen_port": port,
		}},
		"outbounds": []any{out},
	}
	return json.MarshalIndent(cfg, "", "  ")
}

// buildOutbound 根据节点链接生成 sing-box outbound。
func buildOutbound(raw string) (map[string]any, error) {
	raw = strings.TrimSpace(raw)
	i := strings.Index(raw, "://")
	if i <= 0 {
		return nil, fmt.Errorf("非法节点链接（缺少协议）: %s", raw)
	}
	scheme := strings.ToLower(raw[:i])
	rest := raw[i+3:]
	switch scheme {
	case "ss":
		return buildSS(rest)
	case "trojan":
		return buildTrojan(rest)
	case "vless":
		return buildVless(rest)
	case "vmess":
		return buildVmess(rest)
	case "hysteria2", "hy2", "hysteria", "hy":
		return buildHysteria2(rest)
	case "tuic":
		return buildTuic(rest)
	case "wireguard":
		return nil, fmt.Errorf("wireguard 节点需在 UI 单独配置（暂未实现自动转换）")
	default:
		return nil, fmt.Errorf("暂不支持的协议: %s", scheme)
	}
}

// ── 各协议解析 ──

func stripTag(s string) string {
	if i := strings.IndexByte(s, '#'); i >= 0 {
		s = s[:i]
	}
	return s
}

func tryB64(s string) (string, bool) {
	s = strings.TrimSpace(s)
	if len(s) < 4 {
		return "", false
	}
	pad := s
	if m := len(s) % 4; m != 0 {
		pad += strings.Repeat("=", 4-m)
	}
	for _, enc := range []*base64.Encoding{base64.StdEncoding, base64.URLEncoding} {
		if b, err := enc.DecodeString(pad); err == nil {
			t := strings.TrimSpace(string(b))
			if t != "" && isPrintableASCII(t) {
				return t, true
			}
		}
	}
	return "", false
}

// isPrintableASCII 判断字符串是否全为可见 ASCII（不含控制字符/非 ASCII 字节）。
// 用于区分「真正的 base64 编码节点信息」与「明文被误当 base64 解出的乱码」。
func isPrintableASCII(s string) bool {
	if len(s) == 0 {
		return false
	}
	for _, r := range s {
		if r < 0x20 || r > 0x7e {
			return false
		}
	}
	return true
}

func splitHostPort(s string) (string, int) {
	s = strings.TrimSpace(s)
	if strings.HasPrefix(s, "[") {
		if end := strings.IndexByte(s, ']'); end > 0 {
			host := s[1:end]
			rest := s[end+1:]
			port := 0
			if strings.HasPrefix(rest, ":") {
				port, _ = strconvAtoi(rest[1:])
			}
			return host, port
		}
	}
	if i := strings.LastIndexByte(s, ':'); i >= 0 {
		port, _ := strconvAtoi(s[i+1:])
		return s[:i], port
	}
	return s, 0
}

func strconvAtoi(s string) (int, error) {
	n := 0
	for _, c := range s {
		if c < '0' || c > '9' {
			return 0, fmt.Errorf("not a number")
		}
		n = n*10 + int(c-'0')
	}
	if s == "" {
		return 0, fmt.Errorf("empty")
	}
	return n, nil
}

func parseQ(query string) url.Values {
	if query == "" {
		return url.Values{}
	}
	v, err := url.ParseQuery(query)
	if err != nil {
		return url.Values{}
	}
	return v
}

// addTransport 根据节点参数补充 sing-box transport（ws/grpc/http）。
func addTransport(out map[string]any, q url.Values) {
	t := q.Get("type")
	if t == "" {
		t = q.Get("net")
	}
	switch strings.ToLower(t) {
	case "ws", "websocket":
		tr := map[string]any{"type": "ws"}
		if p := q.Get("path"); p != "" {
			tr["path"] = p
		}
		if h := q.Get("host"); h != "" {
			tr["headers"] = map[string]any{"Host": h}
		}
		out["transport"] = tr
	case "grpc":
		tr := map[string]any{"type": "grpc"}
		svc := q.Get("serviceName")
		if svc == "" {
			svc = q.Get("path")
		}
		if svc != "" {
			tr["service_name"] = svc
		}
		out["transport"] = tr
	case "http", "h2", "http/2":
		tr := map[string]any{"type": "http"}
		if p := q.Get("path"); p != "" {
			tr["path"] = p
		}
		if h := q.Get("host"); h != "" {
			tr["headers"] = map[string]any{"Host": h}
		}
		out["transport"] = tr
	}
}

func tlsFromQuery(q url.Values) map[string]any {
	sni := q.Get("sni")
	if sni == "" {
		sni = q.Get("peer")
	}
	insecure := q.Get("allowInsecure") != "0" && q.Get("allow_insecure") != "0"
	if q.Get("allowInsecure") == "1" || q.Get("allow_insecure") == "1" || q.Get("insecure") == "1" {
		insecure = true
	}
	if q.Get("allowInsecure") == "0" {
		insecure = false
	}
	tls := map[string]any{"enabled": true, "insecure": insecure}
	if sni != "" {
		tls["server_name"] = sni
	}
	return tls
}

func buildSS(rest string) (map[string]any, error) {
	rest = stripTag(rest)
	var method, password, host string
	var port int
	if i := strings.LastIndexByte(rest, '@'); i >= 0 {
		userinfo := rest[:i]
		server := rest[i+1:]
		host, port = splitHostPort(server)
		if decoded, ok := tryB64(userinfo); ok {
			if up := strings.SplitN(decoded, ":", 2); len(up) == 2 {
				method, password = up[0], up[1]
			} else {
				method = decoded
			}
		} else {
			userinfo, _ = url.QueryUnescape(userinfo)
			if up := strings.SplitN(userinfo, ":", 2); len(up) == 2 {
				method, password = up[0], up[1]
			} else {
				method = userinfo
			}
		}
	} else {
		// 旧式整段 base64(method:password@host:port)
		decoded, ok := tryB64(rest)
		if !ok {
			return nil, fmt.Errorf("无法解析 ss 节点: %s", rest)
		}
		if i := strings.LastIndexByte(decoded, '@'); i >= 0 {
			if up := strings.SplitN(decoded[:i], ":", 2); len(up) == 2 {
				method, password = up[0], up[1]
			}
			host, port = splitHostPort(decoded[i+1:])
		} else {
			return nil, fmt.Errorf("无法解析 ss 节点: %s", rest)
		}
	}
	if host == "" || port == 0 || method == "" {
		return nil, fmt.Errorf("ss 节点字段缺失: %s", rest)
	}
	return map[string]any{
		"type":       "shadowsocks",
		"tag":        "out",
		"server":     host,
		"server_port": port,
		"method":     method,
		"password":   password,
	}, nil
}

func buildTrojan(rest string) (map[string]any, error) {
	rest = stripTag(rest)
	i := strings.LastIndexByte(rest, '@')
	if i < 0 {
		return nil, fmt.Errorf("trojan 节点缺少 @: %s", rest)
	}
	userinfo := rest[:i]
	serverpart := rest[i+1:]
	var query string
	if qi := strings.IndexByte(serverpart, '?'); qi >= 0 {
		query = serverpart[qi+1:]
		serverpart = serverpart[:qi]
	}
	host, port := splitHostPort(serverpart)
	password, _ := url.QueryUnescape(userinfo)
	if host == "" || port == 0 || password == "" {
		return nil, fmt.Errorf("trojan 节点字段缺失: %s", rest)
	}
	out := map[string]any{
		"type":       "trojan",
		"tag":        "out",
		"server":     host,
		"server_port": port,
		"password":   password,
	}
	q := parseQ(query)
	out["tls"] = tlsFromQuery(q)
	addTransport(out, q)
	return out, nil
}

func buildVless(rest string) (map[string]any, error) {
	rest = stripTag(rest)
	i := strings.LastIndexByte(rest, '@')
	if i < 0 {
		return nil, fmt.Errorf("vless 节点缺少 @: %s", rest)
	}
	userinfo := rest[:i]
	serverpart := rest[i+1:]
	var query string
	if qi := strings.IndexByte(serverpart, '?'); qi >= 0 {
		query = serverpart[qi+1:]
		serverpart = serverpart[:qi]
	}
	host, port := splitHostPort(serverpart)
	uuid, _ := url.QueryUnescape(userinfo)
	if host == "" || port == 0 || uuid == "" {
		return nil, fmt.Errorf("vless 节点字段缺失: %s", rest)
	}
	q := parseQ(query)
	security := strings.ToLower(q.Get("security"))
	if security == "" {
		security = "none"
	}
	flow := q.Get("flow")
	out := map[string]any{
		"type":       "vless",
		"tag":        "out",
		"server":     host,
		"server_port": port,
		"uuid":       uuid,
		"flow":       flow,
	}
	tls := map[string]any{"enabled": false}
	switch security {
	case "tls":
		t := tlsFromQuery(q)
		tls = t
	case "reality":
		t := map[string]any{"enabled": true}
		if sni := q.Get("sni"); sni != "" {
			t["server_name"] = sni
		}
		if pbk := q.Get("pbk"); pbk != "" {
			t["reality"] = map[string]any{"enabled": true, "public_key": pbk}
			if sid := q.Get("sid"); sid != "" {
				t["reality"].(map[string]any)["short_id"] = sid
			}
		}
		tls = t
	}
	out["tls"] = tls
	addTransport(out, q)
	return out, nil
}

func buildVmess(rest string) (map[string]any, error) {
	rest = stripTag(rest)
	decoded, ok := tryB64(rest)
	if !ok {
		return nil, fmt.Errorf("vmess 节点 base64 解码失败: %s", rest)
	}
	var v map[string]any
	if err := json.Unmarshal([]byte(decoded), &v); err != nil {
		return nil, fmt.Errorf("vmess 节点 JSON 解析失败: %s", err)
	}
	add := strVal(v["add"])
	port := intVal(v["port"])
	id := strVal(v["id"])
	if add == "" || port == 0 || id == "" {
		return nil, fmt.Errorf("vmess 节点缺少 add/port/id")
	}
	scy := strVal(v["scy"])
	if scy == "" {
		scy = "auto"
	}
	aid := intVal(v["aid"])
	net := strVal(v["net"])
	if net == "" {
		net = "tcp"
	}
	host := strVal(v["host"])
	path := strVal(v["path"])
	tlsMode := strings.ToLower(strVal(v["tls"]))
	sni := strVal(v["sni"])
	tlsEnabled := tlsMode == "tls" || tlsMode == "reality"
	tls := map[string]any{"enabled": tlsEnabled}
	if sni != "" {
		tls["server_name"] = sni
	} else {
		tls["server_name"] = add
	}
	if tlsEnabled {
		tls["insecure"] = true // 订阅节点多为自签/省略校验，默认跳过证书校验以保证连通
	}
	out := map[string]any{
		"type":        "vmess",
		"tag":         "out",
		"server":      add,
		"server_port": port,
		"uuid":        id,
		"security":    scy,
		"alter_id":    aid,
		"tls":         tls,
	}
	q := url.Values{}
	q.Set("type", net)
	if path != "" {
		q.Set("path", path)
	}
	if host != "" {
		q.Set("host", host)
	}
	addTransport(out, q)
	return out, nil
}

func buildHysteria2(rest string) (map[string]any, error) {
	rest = stripTag(rest)
	i := strings.LastIndexByte(rest, '@')
	if i < 0 {
		return nil, fmt.Errorf("hysteria2 节点缺少 @: %s", rest)
	}
	userinfo := rest[:i]
	serverpart := rest[i+1:]
	var query string
	if qi := strings.IndexByte(serverpart, '?'); qi >= 0 {
		query = serverpart[qi+1:]
		serverpart = serverpart[:qi]
	}
	host, port := splitHostPort(serverpart)
	password, _ := url.QueryUnescape(userinfo)
	if host == "" || port == 0 {
		return nil, fmt.Errorf("hysteria2 节点字段缺失: %s", rest)
	}
	out := map[string]any{
		"type":       "hysteria2",
		"tag":        "out",
		"server":     host,
		"server_port": port,
		"password":   password,
	}
	out["tls"] = tlsFromQuery(parseQ(query))
	return out, nil
}

func buildTuic(rest string) (map[string]any, error) {
	rest = stripTag(rest)
	i := strings.LastIndexByte(rest, '@')
	if i < 0 {
		return nil, fmt.Errorf("tuic 节点缺少 @: %s", rest)
	}
	userinfo := rest[:i]
	serverpart := rest[i+1:]
	var query string
	if qi := strings.IndexByte(serverpart, '?'); qi >= 0 {
		query = serverpart[qi+1:]
		serverpart = serverpart[:qi]
	}
	host, port := splitHostPort(serverpart)
	uuid, pass := userinfo, ""
	if up := strings.SplitN(userinfo, ":", 2); len(up) == 2 {
		uuid, pass = up[0], up[1]
	}
	if host == "" || port == 0 || uuid == "" {
		return nil, fmt.Errorf("tuic 节点字段缺失: %s", rest)
	}
	out := map[string]any{
		"type":       "tuic",
		"tag":        "out",
		"server":     host,
		"server_port": port,
		"uuid":       uuid,
		"password":   pass,
	}
	out["tls"] = tlsFromQuery(parseQ(query))
	return out, nil
}

func strVal(v any) string {
	if s, ok := v.(string); ok {
		return s
	}
	if f, ok := v.(float64); ok {
		return fmt.Sprintf("%d", int(f))
	}
	return ""
}

func intVal(v any) int {
	switch n := v.(type) {
	case float64:
		return int(n)
	case int:
		return n
	case string:
		x, _ := strconvAtoi(n)
		return x
	}
	return 0
}
