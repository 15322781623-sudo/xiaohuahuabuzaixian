// QQ 扫码授权服务（纯 Go 版）。
//
// 对外契约与 qq-auth-service/server.mjs 完全一致，worker.js 的 proxyQqAuth
// 与前端 src/utils/qqScanService.ts 不需要任何改动，只要把 QQ_SCAN_API_URL
// 指向本服务即可：
//
//	POST /api/qq/login/qrcode   {}                      → {ok:true, task}
//	POST /api/qq/login/status   {taskId}                → {ok:true, task}
//	POST /api/qq/miniapp/code   {taskId, appId}         → {ok:true, code}
//	POST /api/qq/logout         {taskId}                → {ok:true}
//	GET  /health                                        → {ok:true, configured, ...}
//
// 鉴权：请求头 X-API-Signature 必须等于 QQ_SCAN_API_SECRET（常量时间比较）。
//
// 环境变量：
//
//	QQ_SCAN_API_SECRET   必填，与 worker 端保持一致
//	QQ_SIGN_WORKER_BIN   qq-sign-worker 绝对路径（linux/amd64）
//	QQ_SIGN_RUNTIME_DIR  含 programs.json 的目录，默认 ./runtime
//	PORT                 默认 8787
package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"os"
	"os/signal"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"

	"xyzw/qq-auth-service/internal/native"
	"xyzw/qq-auth-service/internal/provider"
	"xyzw/qq-auth-service/internal/session"
)

const maxBody = 8192

type server struct {
	secret string
	mgr    *session.Manager
	boot   string
}

func main() {
	secret := strings.TrimSpace(os.Getenv("QQ_SCAN_API_SECRET"))
	runtimeDir := strings.TrimSpace(os.Getenv("QQ_SIGN_RUNTIME_DIR"))
	if runtimeDir == "" {
		runtimeDir = "./runtime"
	}

	prov := native.New(native.Options{
		RuntimeDir: runtimeDir,
		WorkerBin:  strings.TrimSpace(os.Getenv("QQ_SIGN_WORKER_BIN")),
		StateDir:   strings.TrimSpace(os.Getenv("QQ_SIGN_STATE_DIR")),
	})
	mgr := session.New(prov, time.Duration(envInt("QQ_TASK_TTL_SECONDS", 115))*time.Second)

	s := &server{secret: secret, mgr: mgr}
	if secret == "" {
		s.boot = "未配置 QQ_SCAN_API_SECRET，所有 /api/qq/* 都会返回 401"
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", s.health)
	mux.HandleFunc("POST /api/qq/login/qrcode", s.wrap("login/qrcode", s.loginQRCode))
	mux.HandleFunc("POST /api/qq/login/status", s.wrap("login/status", s.loginStatus))
	mux.HandleFunc("POST /api/qq/miniapp/code", s.wrap("miniapp/code", s.miniappCode))
	mux.HandleFunc("POST /api/qq/logout", s.wrap("logout", s.logout))

	port := envInt("PORT", 8787)
	srv := &http.Server{
		Addr:              ":" + strconv.Itoa(port),
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
		// 中继只等 20s，服务端自己必须更早放弃
		WriteTimeout: 25 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	go func() {
		log.Printf("listening on :%d（签名密钥 %s）", port, yesNo(secret != ""))
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("监听失败：%v", err)
		}
	}()

	<-ctx.Done()
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = srv.Shutdown(shutdownCtx)
	mgr.Close()
	log.Print("已退出")
}

// ===== 路由 =====

func (s *server) health(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":               true,
		"configured":       s.mgr.Configured(),
		"platform":         runtime.GOOS,
		"arch":             runtime.GOARCH,
		"secretConfigured": s.secret != "",
		"bootError":        s.boot,
	})
}

func (s *server) loginQRCode(ctx context.Context, _ map[string]any) (any, error) {
	task, err := s.mgr.Start(ctx)
	if err != nil {
		return nil, err
	}
	return map[string]any{"ok": true, "task": task}, nil
}

func (s *server) loginStatus(ctx context.Context, body map[string]any) (any, error) {
	taskID, err := needString(body, "taskId")
	if err != nil {
		return nil, err
	}
	task, err := s.mgr.Status(ctx, taskID)
	if err != nil {
		return nil, err
	}
	return map[string]any{"ok": true, "task": task}, nil
}

func (s *server) miniappCode(ctx context.Context, body map[string]any) (any, error) {
	taskID, err := needString(body, "taskId")
	if err != nil {
		return nil, err
	}
	appID, _ := body["appId"].(string)
	code, err := s.mgr.Code(ctx, taskID, appID)
	if err != nil {
		return nil, err
	}
	return map[string]any{"ok": true, "code": code}, nil
}

func (s *server) logout(ctx context.Context, body map[string]any) (any, error) {
	taskID, _ := body["taskId"].(string)
	if err := s.mgr.Logout(ctx, taskID); err != nil {
		return nil, err
	}
	return map[string]any{"ok": true}, nil
}

// ===== 通用中间件 =====

type actionFunc func(ctx context.Context, body map[string]any) (any, error)

// wrap 统一处理鉴权、请求体、超时、错误码映射与日志。
func (s *server) wrap(action string, fn actionFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !s.signatureOK(r.Header.Get("X-API-Signature")) {
			fail(w, http.StatusUnauthorized, "INVALID_SIGNATURE", "签名校验失败")
			return
		}

		body, err := readBody(w, r)
		if err != nil {
			code := "BAD_BODY"
			if errors.Is(err, errTooLarge) {
				code = "PAYLOAD_TOO_LARGE"
			}
			fail(w, http.StatusBadRequest, code, "请求体不合法")
			return
		}

		// 协议层不允许长时间挂住：中继 20s 就断
		ctx, cancel := context.WithTimeout(r.Context(), 18*time.Second)
		defer cancel()

		payload, callErr := fn(ctx, body)
		if callErr != nil {
			pe := provider.From(callErr)
			log.Printf("✗ %s: %v", action, pe)
			fail(w, http.StatusOK, string(pe.Code), publicMessage(pe))
			return
		}
		writeJSON(w, http.StatusOK, payload)
	}
}

func (s *server) signatureOK(header string) bool {
	given := strings.TrimSpace(header)
	if s.secret == "" || given == "" {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(given), []byte(s.secret)) == 1
}

// publicMessage 控制能吐给前端的文案：只有 SIGNER_NOT_READY 给固定提示，
// 其余一律不带内部细节（前端自己有枚举文案）。
func publicMessage(e *provider.Error) string {
	if e.Code == provider.CodeSignerNotReady {
		return "QQ 签名组件未就绪（仅支持 linux/amd64）"
	}
	return ""
}

var errTooLarge = errors.New("payload too large")

func readBody(w http.ResponseWriter, r *http.Request) (map[string]any, error) {
	limited := http.MaxBytesReader(w, r.Body, maxBody)
	raw, err := io.ReadAll(limited)
	if err != nil {
		if strings.Contains(err.Error(), "request body too large") {
			return nil, errTooLarge
		}
		return nil, err
	}
	text := strings.TrimSpace(string(raw))
	if text == "" {
		return map[string]any{}, nil
	}

	var body map[string]any
	if err := json.Unmarshal([]byte(text), &body); err != nil {
		return nil, err
	}
	if body == nil {
		return nil, errors.New("body must be object")
	}
	return body, nil
}

func needString(body map[string]any, key string) (string, error) {
	value, _ := body[key].(string)
	value = strings.TrimSpace(value)
	if value == "" {
		return "", provider.E(provider.CodeProviderError, "缺少 %s", key)
	}
	return value, nil
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	buf, err := json.Marshal(payload)
	if err != nil {
		buf = []byte(`{"ok":false,"code":"PROVIDER_ERROR"}`)
		status = http.StatusInternalServerError
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_, _ = w.Write(buf)
}

func fail(w http.ResponseWriter, status int, code, message string) {
	payload := map[string]any{"ok": false, "code": code}
	if message != "" {
		payload["message"] = message
	}
	writeJSON(w, status, payload)
}

func envInt(key string, def int) int {
	value, err := strconv.Atoi(strings.TrimSpace(os.Getenv(key)))
	if err != nil || value <= 0 {
		return def
	}
	return value
}

func yesNo(v bool) string {
	if v {
		return "已配置"
	}
	return "未配置，所有请求都会被 401"
}
