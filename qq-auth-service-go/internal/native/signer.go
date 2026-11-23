package native

import (
	"bufio"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sync"
	"time"
)

// signerClient 是 qq-sign-worker 的常驻子进程客户端。
//
// worker 是有状态的有界 JSONL 服务：启动后先吐一行 ready，之后每行请求对应
// 一行 signature。计数器与 PRNG 状态都在进程里，所以必须常驻、不能一次一进程。
type signerClient struct {
	bin      string
	bundle   string
	stateDir string

	mu       sync.Mutex
	cmd      *exec.Cmd
	stdin    io.WriteCloser
	pending  map[uint64]chan signReply
	nextID   uint64
	started  bool
	failed   error
	disposed bool
}

type signReply struct {
	sign  []byte
	token []byte
	extra []byte
	err   error
}

const (
	signerVersion        = "linux-53644"
	signerStartupTime    = 60 * time.Second
	signerRequestTime    = 10 * time.Second
	signerImplementation = "independent"
)

func newSignerClient(bin, runtimeDir, stateDir string) *signerClient {
	if stateDir == "" {
		stateDir = filepath.Join(runtimeDir, "state")
	}
	return &signerClient{
		bin:      bin,
		bundle:   filepath.Join(runtimeDir, "programs.json"),
		stateDir: stateDir,
		pending:  make(map[uint64]chan signReply),
	}
}

// configured 只做静态探测，不启动进程。
func (c *signerClient) configured() bool {
	if runtime.GOOS != "linux" || runtime.GOARCH != "amd64" {
		return false
	}
	if c.bin == "" {
		return false
	}
	for _, path := range []string{c.bin, c.bundle} {
		info, err := os.Stat(path)
		if err != nil || info.IsDir() {
			return false
		}
	}
	if err := os.MkdirAll(c.stateDir, 0o700); err != nil {
		return false
	}
	return true
}

func (c *signerClient) ensure() error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.disposed {
		return errors.New("QQ_NATIVE_CLOSED")
	}
	if c.failed != nil {
		return c.failed
	}
	if c.started && c.cmd != nil && c.cmd.Process != nil {
		return nil
	}
	return c.startLocked()
}

func (c *signerClient) startLocked() error {
	cmd := exec.Command(c.bin, "--bundle", c.bundle, "--state", c.stateDir)
	cmd.Dir = filepath.Dir(c.bundle)
	cmd.Env = []string{"PATH=/usr/bin:/bin", "HOME=" + cmd.Dir, "LANG=C.UTF-8", "TZ=UTC"}
	cmd.Stderr = io.Discard

	stdin, err := cmd.StdinPipe()
	if err != nil {
		c.failed = errors.New("QQ_NATIVE_SIGN_FAILED")
		return c.failed
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		c.failed = errors.New("QQ_NATIVE_SIGN_FAILED")
		return c.failed
	}
	if err := cmd.Start(); err != nil {
		c.failed = errors.New("QQ_NATIVE_SIGNER_REQUIRED")
		return c.failed
	}
	c.cmd = cmd
	c.stdin = stdin
	c.started = true

	ready := make(chan error, 1)
	go c.readLoop(stdout, ready)

	select {
	case err := <-ready:
		if err != nil {
			c.stopLocked()
			c.failed = err
			return err
		}
		return nil
	case <-time.After(signerStartupTime):
		c.stopLocked()
		c.failed = errors.New("QQ_NATIVE_SIGNER_TIMEOUT")
		return c.failed
	}
}

func (c *signerClient) readLoop(stdout io.Reader, ready chan error) {
	reader := bufio.NewReaderSize(stdout, 16384)
	announced := false
	for {
		line, err := reader.ReadBytes('\n')
		if len(line) > 0 {
			var head struct {
				Type           string `json:"type"`
				Version        string `json:"version"`
				Implementation string `json:"implementation"`
				ID             uint64 `json:"id"`
				Sign           string `json:"sign"`
				Token          string `json:"token"`
				Extra          string `json:"extra"`
			}
			if jsonErr := json.Unmarshal(line, &head); jsonErr != nil {
				if !announced {
					ready <- errors.New("QQ_NATIVE_SIGN_FAILED")
					announced = true
				}
				c.stopAll(errors.New("QQ_NATIVE_SIGN_FAILED"))
				return
			}
			if !announced {
				if head.Type != "ready" || head.Version != signerVersion || head.Implementation != signerImplementation {
					ready <- errors.New("QQ_NATIVE_SIGN_FAILED")
					announced = true
					c.stopAll(errors.New("QQ_NATIVE_SIGN_FAILED"))
					return
				}
				announced = true
				ready <- nil
				continue
			}
			if head.Type != "signature" {
				c.stopAll(errors.New("QQ_NATIVE_SIGN_FAILED"))
				return
			}
			sign, err1 := decodeExact(head.Sign, 48)
			token, err2 := decodeExact(head.Token, 0)
			extra, err3 := decodeExact(head.Extra, 35)
			if err1 != nil || err2 != nil || err3 != nil {
				c.stopAll(errors.New("QQ_NATIVE_SIGN_FAILED"))
				return
			}
			c.mu.Lock()
			ch, ok := c.pending[head.ID]
			delete(c.pending, head.ID)
			c.mu.Unlock()
			if ok {
				ch <- signReply{sign: sign, token: token, extra: extra}
			}
		}
		if err != nil {
			c.stopAll(errors.New("QQ_NATIVE_SIGN_FAILED"))
			return
		}
	}
}

func decodeExact(value string, size int) ([]byte, error) {
	if size == 0 {
		if value != "" {
			return nil, errors.New("QQ_NATIVE_SIGN_INVALID")
		}
		return []byte{}, nil
	}
	raw, err := base64.StdEncoding.Strict().DecodeString(value)
	if err != nil || len(raw) != size {
		return nil, errors.New("QQ_NATIVE_SIGN_INVALID")
	}
	return raw, nil
}

// stopAll 结算所有挂起请求并杀掉进程（readLoop 退出路径）。
func (c *signerClient) stopAll(cause error) {
	c.mu.Lock()
	pending := c.pending
	c.pending = make(map[uint64]chan signReply)
	cmd := c.cmd
	c.cmd = nil
	c.started = false
	if c.failed == nil {
		c.failed = cause
	}
	c.mu.Unlock()

	for _, ch := range pending {
		select {
		case ch <- signReply{err: cause}:
		default:
		}
	}
	if cmd != nil && cmd.Process != nil {
		_ = cmd.Process.Kill()
	}
}

func (c *signerClient) stopLocked() {
	if c.stdin != nil {
		_ = c.stdin.Close()
		c.stdin = nil
	}
	if c.cmd != nil && c.cmd.Process != nil {
		_ = c.cmd.Process.Kill()
	}
	c.cmd = nil
	c.started = false
}

func (c *signerClient) sign(command string, body []byte, sequence uint32) (*security, error) {
	if err := c.ensure(); err != nil {
		return nil, err
	}

	c.mu.Lock()
	if c.stdin == nil {
		c.mu.Unlock()
		return nil, errors.New("QQ_NATIVE_SIGN_FAILED")
	}
	c.nextID++
	id := c.nextID
	ch := make(chan signReply, 1)
	c.pending[id] = ch
	stdin := c.stdin
	c.mu.Unlock()

	payload, err := json.Marshal(map[string]any{
		"type":     "sign",
		"id":       id,
		"command":  command,
		"body":     base64.StdEncoding.EncodeToString(body),
		"sequence": sequence,
	})
	if err != nil {
		return nil, errors.New("QQ_NATIVE_SIGN_INVALID")
	}
	payload = append(payload, '\n')
	if _, err := stdin.Write(payload); err != nil {
		c.stopAll(errors.New("QQ_NATIVE_SIGN_FAILED"))
		return nil, errors.New("QQ_NATIVE_SIGN_FAILED")
	}

	select {
	case reply := <-ch:
		if reply.err != nil {
			return nil, reply.err
		}
		return &security{Sign: reply.sign, Token: reply.token, Extra: reply.extra}, nil
	case <-time.After(signerRequestTime):
		c.mu.Lock()
		delete(c.pending, id)
		c.mu.Unlock()
		c.stopAll(errors.New("QQ_NATIVE_SIGNER_TIMEOUT"))
		return nil, errors.New("QQ_NATIVE_SIGNER_TIMEOUT")
	}
}

func (c *signerClient) close() {
	c.mu.Lock()
	c.disposed = true
	c.stopLocked()
	c.mu.Unlock()
}

func (c *signerClient) description() string {
	if runtime.GOOS != "linux" || runtime.GOARCH != "amd64" {
		return fmt.Sprintf("签名器只支持 linux/amd64，当前 %s/%s", runtime.GOOS, runtime.GOARCH)
	}
	return ""
}
