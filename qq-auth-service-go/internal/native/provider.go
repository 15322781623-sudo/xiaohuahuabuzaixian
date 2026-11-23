package native

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"sync"
	"time"

	"xyzw/qq-auth-service/internal/provider"
)

const (
	// 咸鱼之王 QQ 小游戏的 appid（GetCode 只认这个）
	miniAppID = "1112173744"
	taskTTL   = 115 * time.Second
)

// Options 是协议层运行时依赖。
type Options struct {
	// RuntimeDir 含 programs.json（以及自动创建的 state 目录）。
	RuntimeDir string
	// WorkerBin 是 qq-sign-worker 的绝对路径（linux/amd64 预编译二进制）。
	WorkerBin string
	// StateDir 存签名器的计数器/PRNG 状态，默认 <RuntimeDir>/state，需要可写。
	StateDir string
}

// Native 实现 provider.Provider。
type Native struct {
	signer   *signerClient
	notReady string

	mu   sync.Mutex
	task *task
}

type task struct {
	id        string
	sess      *session
	status    provider.Status
	expiresAt int64
	qrImage   string
}

var _ provider.Provider = (*Native)(nil)

// New 只做资源探测；进程在第一次 Start 时才拉起。
func New(opts Options) *Native {
	signer := newSignerClient(opts.WorkerBin, opts.RuntimeDir, opts.StateDir)
	n := &Native{signer: signer}
	if !signer.configured() {
		n.notReady = signer.description()
		if n.notReady == "" {
			n.notReady = "缺少 qq-sign-worker 或 programs.json"
		}
	}
	return n
}

func (n *Native) Configured() bool { return n.notReady == "" }

func (n *Native) unavailable() error {
	if n.notReady != "" {
		return provider.E(provider.CodeSignerNotReady, "%s", n.notReady)
	}
	return nil
}

func (n *Native) Start(ctx context.Context) (provider.Task, error) {
	if err := n.unavailable(); err != nil {
		return provider.Task{}, err
	}

	n.mu.Lock()
	defer n.mu.Unlock()

	now := time.Now().UnixMilli()
	if n.task != nil {
		if now < n.task.expiresAt {
			return provider.Task{}, provider.E(provider.CodeWorkflowBusy, "已有进行中的扫码会话")
		}
		n.closeTaskLocked()
	}

	sess, err := newSession(n.signer.sign)
	if err != nil {
		return provider.Task{}, provider.E(provider.CodeProviderError, "初始化会话失败：%v", err)
	}

	if err := sess.connect(ctx); err != nil {
		sess.close()
		return provider.Task{}, mapError(err)
	}
	png, err := sess.createQR()
	if err != nil {
		sess.close()
		return provider.Task{}, mapError(err)
	}

	id, err := newTaskID()
	if err != nil {
		sess.close()
		return provider.Task{}, provider.E(provider.CodeProviderError, "生成会话 id 失败")
	}

	n.task = &task{
		id:        id,
		sess:      sess,
		status:    provider.StatusWaitingScan,
		expiresAt: time.Now().Add(taskTTL).UnixMilli(),
		qrImage:   "data:image/png;base64," + base64.StdEncoding.EncodeToString(png),
	}
	return n.publicTask(n.task), nil
}

func (n *Native) Status(ctx context.Context, id string) (provider.Task, error) {
	n.mu.Lock()
	defer n.mu.Unlock()

	if n.task == nil || n.task.id != id {
		return provider.Task{}, provider.E(provider.CodeTaskExpired, "二维码已过期，请重新获取")
	}
	if time.Now().UnixMilli() >= n.task.expiresAt {
		expired := n.publicTask(n.task)
		expired.Status = provider.StatusExpired
		n.closeTaskLocked()
		return expired, provider.E(provider.CodeTaskExpired, "二维码已过期，请重新获取")
	}

	if n.task.status == provider.StatusWaitingScan || n.task.status == provider.StatusScanned {
		state, err := n.task.sess.pollQR()
		if err != nil {
			n.closeTaskLocked()
			return provider.Task{}, mapError(err)
		}
		n.task.status = stateName(state)
		if n.task.status == provider.StatusConfirmed {
			n.task.qrImage = ""
		}
		if n.task.status == provider.StatusExpired ||
			n.task.status == provider.StatusCancelled ||
			n.task.status == provider.StatusFailed {
			out := n.publicTask(n.task)
			n.closeTaskLocked()
			return out, nil
		}
	}
	return n.publicTask(n.task), nil
}

func (n *Native) Code(ctx context.Context, id, appID string) (string, error) {
	if appID != miniAppID {
		return "", provider.E(provider.CodeMiniappFailed, "appId 不是咸鱼之王的小游戏")
	}

	n.mu.Lock()
	defer n.mu.Unlock()

	if n.task == nil || n.task.id != id {
		return "", provider.E(provider.CodeTaskExpired, "扫码会话已结束，请重新获取")
	}
	if n.task.status != provider.StatusConfirmed || time.Now().UnixMilli() >= n.task.expiresAt {
		n.closeTaskLocked()
		return "", provider.E(provider.CodeTaskExpired, "扫码会话已结束，请重新获取")
	}

	// 取 code 之后会话即作废：无论成功与否都要释放
	defer n.closeTaskLocked()

	if err := n.task.sess.login(); err != nil {
		return "", mapError(err)
	}
	body, err := n.task.sess.buildGetCodeBody(miniAppID)
	if err != nil {
		return "", mapError(err)
	}
	reply, err := n.task.sess.send("LightAppSvc.mini_program_auth.GetCode", body, true)
	if err != nil {
		return "", mapError(err)
	}
	code, err := parseGetCode(reply)
	if err != nil {
		return "", mapError(err)
	}
	return code, nil
}

func (n *Native) Cancel(ctx context.Context, id string) error {
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.task != nil && (id == "" || n.task.id == id) {
		n.closeTaskLocked()
	}
	return nil
}

func (n *Native) Close() error {
	n.mu.Lock()
	n.closeTaskLocked()
	n.mu.Unlock()
	n.signer.close()
	return nil
}

func (n *Native) closeTaskLocked() {
	if n.task != nil {
		n.task.sess.close()
		n.task = nil
	}
}

func (n *Native) publicTask(t *task) provider.Task {
	out := provider.Task{
		ID:        t.id,
		Status:    t.status,
		ExpiresAt: t.expiresAt,
	}
	if t.qrImage != "" {
		out.QRImage = t.qrImage
	}
	return out
}

func newTaskID() (string, error) {
	buf := make([]byte, 16)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	// UUID v4 形态，与参考实现的 crypto.randomUUID() 一致
	buf[6] = (buf[6] & 0x0f) | 0x40
	buf[8] = (buf[8] & 0x3f) | 0x80
	h := hex.EncodeToString(buf)
	return fmt.Sprintf("%s-%s-%s-%s-%s", h[0:8], h[8:12], h[12:16], h[16:20], h[20:32]), nil
}

// stateName 对应参考实现：48 waiting / 53 scanned / 0 confirmed / 17 expired / 54 cancelled
func stateName(state byte) provider.Status {
	switch state {
	case 48:
		return provider.StatusWaitingScan
	case 53:
		return provider.StatusScanned
	case 0:
		return provider.StatusConfirmed
	case 17:
		return provider.StatusExpired
	case 54:
		return provider.StatusCancelled
	default:
		return provider.StatusFailed
	}
}

// buildGetCodeBody 对齐参考实现 getCodeBody()（linux 分支）。
func (s *session) buildGetCodeBody(appID string) ([]byte, error) {
	if s.uin == 0 {
		return nil, errors.New("QQ_NATIVE_SESSION_INVALID")
	}
	account := cat(
		pbBytes(1, []byte(fmt.Sprintf("%d", s.uin))),
		pbBytes(2, s.a2),
		pbBytes(3, []byte("5")),
		[]byte{0x20, 0x08},
		pbBytes(5, []byte("1600001615")),
	)
	return cat(
		pbBytes(2, []byte("V1_PC_MINISDK_99.99.99_1_APP_A")),
		pbBytes(4, pbBytes(1, []byte(appID))),
		pbBytes(8, account),
	), nil
}

var codePattern = regexp.MustCompile(`^[A-Za-z0-9_-]{16,512}$`)

// parseGetCode 对齐参考实现 getCode()。
func parseGetCode(reply []byte) (string, error) {
	fields, err := pbFields(reply)
	if err != nil {
		return "", errors.New("QQ_NATIVE_CODE_INVALID")
	}
	if code, ok := pbOneInt(fields, 2); ok && code != 0 {
		return "", fmt.Errorf("QQ_NATIVE_CODE_FAILED (business code=%d)", code)
	}
	resultRaw, ok := pbOneBytes(fields, 4)
	if !ok {
		return "", errors.New("QQ_NATIVE_CODE_INVALID")
	}
	result, err := pbFields(resultRaw)
	if err != nil {
		return "", errors.New("QQ_NATIVE_CODE_INVALID")
	}
	codeBytes, ok := pbOneBytes(result, 2)
	if !ok {
		return "", errors.New("QQ_NATIVE_CODE_INVALID")
	}
	code := string(codeBytes)
	if !codePattern.MatchString(code) || allDigits(code) {
		return "", errors.New("QQ_NATIVE_CODE_INVALID")
	}
	return code, nil
}

func allDigits(s string) bool {
	for _, ch := range s {
		if ch < '0' || ch > '9' {
			return false
		}
	}
	return len(s) > 0
}

// mapError 把协议层错误码收敛成前端认识的枚举。
func mapError(err error) error {
	if err == nil {
		return nil
	}
	var pe *provider.Error
	if errors.As(err, &pe) {
		return pe
	}
	msg := err.Error()
	switch {
	case strings.Contains(msg, "SIGNER_REQUIRED"), strings.Contains(msg, "SIGNER_TIMEOUT"),
		strings.Contains(msg, "SIGN_INVALID"), strings.Contains(msg, "SIGN_FAILED"):
		return provider.E(provider.CodeSignerNotReady, "%s", msg)
	case strings.Contains(msg, "APP_ID_INVALID"):
		return provider.E(provider.CodeMiniappFailed, "%s", msg)
	case strings.Contains(msg, "CODE_FAILED"), strings.Contains(msg, "CODE_INVALID"),
		strings.Contains(msg, "CLOSED"):
		return provider.E(provider.CodeMiniappFailed, "%s", msg)
	default:
		return provider.E(provider.CodeProviderError, "%s", msg)
	}
}
