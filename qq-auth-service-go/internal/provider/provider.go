// Package provider 定义「QQ 原生扫码」协议层的边界。
//
// HTTP 层（main.go）只认 Provider 接口，不关心底下是纯 Go 的 msfwifi 实现，
// 还是别的桥接实现；错误枚举也必须与前端 src/utils/qqScanService.ts 的
// ERROR_MESSAGES 逐字对应，否则前端只能显示兜底文案。
package provider

import (
	"context"
	"fmt"
)

// Status 与前端 QqScanStatus 一一对应。
type Status string

const (
	StatusWaitingScan Status = "waiting_scan"
	StatusScanned     Status = "scanned"
	StatusConfirmed   Status = "confirmed"
	StatusFailed      Status = "failed"
	StatusExpired     Status = "expired"
	StatusCancelled   Status = "cancelled"
)

// Task 是会话对外可见的全部状态。ExpiresAt 是毫秒时间戳。
type Task struct {
	ID        string `json:"id"`
	Status    Status `json:"status"`
	ExpiresAt int64  `json:"expiresAt"`
	QRImage   string `json:"qrImage,omitempty"`
}

// Provider 是一次扫码会话的协议实现。
//
// 生命周期约定：
//   - 同一时刻只允许一个会话（上游 QQ 会话本身也有此限制）。
//   - Start 成功返回的 Task.Status 必须是 waiting_scan 且 QRImage 非空。
//   - Code 只取一次，取完 code 即被消费。
//   - Cancel 必须幂等，且要在下一次 Start 之前把上游 TCP 会话释放掉。
type Provider interface {
	Configured() bool
	Start(ctx context.Context) (Task, error)
	Status(ctx context.Context, id string) (Task, error)
	Code(ctx context.Context, id, appID string) (string, error)
	Cancel(ctx context.Context, id string) error
	Close() error
}

// Code 是响应里的错误枚举（前端认识的值）。
type Code string

const (
	CodeWorkflowBusy     Code = "WORKFLOW_BUSY"
	CodeWorkflowRequired Code = "WORKFLOW_REQUIRED"
	CodeLogoutRequired   Code = "LOGOUT_REQUIRED"
	CodeTaskExpired      Code = "TASK_EXPIRED"
	CodeLogoutFailed     Code = "LOGOUT_FAILED"
	CodeMiniappFailed    Code = "MINIAPP_FAILED"
	CodeLoginRequired    Code = "LOGIN_REQUIRED"
	CodeSignerNotReady   Code = "SIGNER_NOT_READY"
	CodeProviderError    Code = "PROVIDER_ERROR"
)

// Error 把内部错误收敛成「前端能显示的枚举 + 只写日志的细节」。
type Error struct {
	Code Code
	Msg  string
}

func (e *Error) Error() string {
	if e.Msg == "" {
		return string(e.Code)
	}
	return fmt.Sprintf("%s: %s", e.Code, e.Msg)
}

// E 构造一个协议层错误。
func E(code Code, format string, args ...any) *Error {
	return &Error{Code: code, Msg: fmt.Sprintf(format, args...)}
}

// From 取出 *Error，非本包错误一律兜成 PROVIDER_ERROR，
// 保证不会有内部文本泄漏到响应里。
func From(err error) *Error {
	if err == nil {
		return nil
	}
	if e, ok := err.(*Error); ok {
		return e
	}
	return &Error{Code: CodeProviderError, Msg: err.Error()}
}
