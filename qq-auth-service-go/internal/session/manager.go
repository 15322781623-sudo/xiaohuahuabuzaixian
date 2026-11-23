// Package session 是「同一时刻只允许一个扫码会话」的状态机。
//
// 上游 QQ 会话本身就有这个限制，所以这里必须串行：
// 新开码会把旧会话顶掉，logout 必须先释放再允许下一次 Start。
package session

import (
	"context"
	"sync"
	"time"

	"xyzw/qq-auth-service/internal/provider"
)

// DefaultTTL 与二维码有效期一致（前端兜底也是 115s）。
const DefaultTTL = 115 * time.Second

type Manager struct {
	mu     sync.Mutex
	prov   provider.Provider
	ttl    time.Duration
	active *provider.Task
}

func New(prov provider.Provider, ttl time.Duration) *Manager {
	if ttl <= 0 {
		ttl = DefaultTTL
	}
	return &Manager{prov: prov, ttl: ttl}
}

func (m *Manager) Configured() bool { return m.prov.Configured() }

// Start 开一个新的扫码会话；已有未过期会话时返回 WORKFLOW_BUSY。
func (m *Manager) Start(ctx context.Context) (provider.Task, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	if m.active != nil {
		if !expired(*m.active) {
			return provider.Task{}, provider.E(provider.CodeWorkflowBusy,
				"已有进行中的扫码会话 %s", m.active.ID)
		}
		// 过期的先释放，避免上游 TCP 会话泄漏
		if err := m.prov.Cancel(ctx, m.active.ID); err != nil {
			m.active = nil
			return provider.Task{}, provider.From(err)
		}
		m.active = nil
	}

	task, err := m.prov.Start(ctx)
	if err != nil {
		return provider.Task{}, provider.From(err)
	}
	if task.ExpiresAt == 0 {
		task.ExpiresAt = time.Now().Add(m.ttl).UnixMilli()
	}
	if task.Status == "" {
		task.Status = provider.StatusWaitingScan
	}
	m.active = &task
	return task, nil
}

func (m *Manager) Status(ctx context.Context, id string) (provider.Task, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	if err := m.requireLocked(id); err != nil {
		return provider.Task{}, err
	}
	if expired(*m.active) {
		task := *m.active
		task.Status = provider.StatusExpired
		_ = m.prov.Cancel(ctx, id)
		m.active = nil
		return task, provider.E(provider.CodeTaskExpired, "二维码已过期")
	}

	task, err := m.prov.Status(ctx, id)
	if err != nil {
		return provider.Task{}, provider.From(err)
	}
	if task.ID == "" {
		task.ID = id
	}
	if task.ExpiresAt == 0 {
		task.ExpiresAt = m.active.ExpiresAt
	}
	m.active = &task

	switch task.Status {
	case provider.StatusExpired, provider.StatusFailed, provider.StatusCancelled:
		_ = m.prov.Cancel(ctx, id)
		m.active = nil
	}
	return task, nil
}

// Code 取一次性 js_code；只有 confirmed 状态才允许取。
func (m *Manager) Code(ctx context.Context, id, appID string) (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	if err := m.requireLocked(id); err != nil {
		return "", err
	}
	if expired(*m.active) {
		_ = m.prov.Cancel(ctx, id)
		m.active = nil
		return "", provider.E(provider.CodeTaskExpired, "二维码已过期")
	}
	if m.active.Status != provider.StatusConfirmed {
		return "", provider.E(provider.CodeLoginRequired,
			"当前状态 %s，还未在手机上确认", m.active.Status)
	}

	code, err := m.prov.Code(ctx, id, appID)
	if err != nil {
		return "", provider.From(err)
	}
	return code, nil
}

// Logout 释放会话；幂等，失败不阻塞 UI。
func (m *Manager) Logout(ctx context.Context, id string) error {
	m.mu.Lock()
	defer m.mu.Unlock()

	if m.active == nil || m.active.ID != id {
		return nil
	}
	err := m.prov.Cancel(ctx, id)
	m.active = nil
	if err != nil {
		return provider.From(err)
	}
	return nil
}

func (m *Manager) Close() {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.active != nil {
		_ = m.prov.Cancel(context.Background(), m.active.ID)
		m.active = nil
	}
	_ = m.prov.Close()
}

func (m *Manager) requireLocked(id string) error {
	if m.active == nil {
		return provider.E(provider.CodeWorkflowRequired, "还没有开始扫码会话")
	}
	if id == "" || m.active.ID != id {
		return provider.E(provider.CodeWorkflowRequired, "taskId 与会话不匹配")
	}
	return nil
}

func expired(t provider.Task) bool {
	return t.ExpiresAt > 0 && time.Now().UnixMilli() >= t.ExpiresAt
}
