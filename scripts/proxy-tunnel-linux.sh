#!/usr/bin/env bash
# ==============================================================================
#  XYZW 本地隧道服务 —— Linux 教程 / 一键部署脚本
# ------------------------------------------------------------------------------
#  作用：编译并常驻运行 proxy-tunnel-go（默认监听 127.0.0.1:1810），
#        供网页版 / 桌面版前端通过 ws://127.0.0.1:1810/tunnel 走代理连游戏服。
#
#  用法：
#    ./scripts/proxy-tunnel-linux.sh            # 默认：交互式教程（边讲边做）
#    ./scripts/proxy-tunnel-linux.sh guide      # 同上
#    ./scripts/proxy-tunnel-linux.sh install    # 编译 + 安装 + 开机自启 + 启动（非交互需 -y）
#    ./scripts/proxy-tunnel-linux.sh build      # 只编译，产物输出到仓库根目录
#    ./scripts/proxy-tunnel-linux.sh run        # 前台直接运行（当前终端，Ctrl+C 停止）
#    ./scripts/proxy-tunnel-linux.sh start|stop|restart|status|logs|uninstall
#
#  可选参数：
#    -y, --yes            非交互，所有确认默认 Yes
#    --port <端口>        指定监听端口，默认 1810
#    --host <地址>        指定监听地址，默认 127.0.0.1（不建议改，前端硬编码 127.0.0.1）
#
#  环境变量：
#    TUNNEL_PORT          同 --port
#    TUNNEL_HOST          同 --host
# ==============================================================================

set -euo pipefail

# ─────────────────────────── 基础配置 ───────────────────────────

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
SRC_DIR="${REPO_ROOT}/proxy-tunnel-go"
BIN_NAME="xyzw-proxy-tunnel"
SERVICE_NAME="xyzw-proxy-tunnel"

TUNNEL_HOST="${TUNNEL_HOST:-127.0.0.1}"
TUNNEL_PORT="${TUNNEL_PORT:-1810}"
ASSUME_YES=0

IS_ROOT=0
[ "$(id -u)" -eq 0 ] && IS_ROOT=1

# 安装位置：root 走系统级，普通用户走用户级
if [ "${IS_ROOT}" -eq 1 ]; then
  BIN_DIR="/usr/local/bin"
  UNIT_DIR="/etc/systemd/system"
  SYSTEMD_MODE="system"
else
  BIN_DIR="${HOME}/.local/bin"
  UNIT_DIR="${HOME}/.config/systemd/user"
  SYSTEMD_MODE="user"
fi
BIN_PATH="${BIN_DIR}/${BIN_NAME}"
UNIT_PATH="${UNIT_DIR}/${SERVICE_NAME}.service"
FALLBACK_LOG="${HOME}/.cache/${SERVICE_NAME}.log"
FALLBACK_PID="${HOME}/.cache/${SERVICE_NAME}.pid"

# ─────────────────────────── 输出辅助 ───────────────────────────

if [ -t 1 ]; then
  C_RESET=$'\033[0m'; C_RED=$'\033[31m'; C_GREEN=$'\033[32m'
  C_YELLOW=$'\033[33m'; C_BLUE=$'\033[34m'; C_CYAN=$'\033[36m'; C_BOLD=$'\033[1m'
else
  C_RESET=""; C_RED=""; C_GREEN=""; C_YELLOW=""; C_BLUE=""; C_CYAN=""; C_BOLD=""
fi

info()  { printf '%s[信息]%s %s\n' "${C_CYAN}" "${C_RESET}" "$*"; }
ok()    { printf '%s[完成]%s %s\n' "${C_GREEN}" "${C_RESET}" "$*"; }
warn()  { printf '%s[提示]%s %s\n' "${C_YELLOW}" "${C_RESET}" "$*"; }
err()   { printf '%s[错误]%s %s\n' "${C_RED}" "${C_RESET}" "$*" >&2; }
title() { printf '\n%s%s%s\n' "${C_BOLD}${C_BLUE}" "$*" "${C_RESET}"; }
rule()  { printf '%s\n' "${C_BLUE}────────────────────────────────────────────────────────${C_RESET}"; }

confirm() {
  # $1 = 提示语；ASSUME_YES=1 时直接返回 0
  local prompt="${1:-继续?}"
  if [ "${ASSUME_YES}" -eq 1 ]; then return 0; fi
  read -r -p "$(printf '%s%s [Y/n]: %s' "${C_YELLOW}" "${prompt}" "${C_RESET}")" ans
  case "${ans}" in
    [nN]*) return 1 ;;
    *) return 0 ;;
  esac
}

pause() {
  if [ "${ASSUME_YES}" -eq 1 ]; then return 0; fi
  printf '%s按回车继续...%s' "${C_YELLOW}" "${C_RESET}"
  read -r _
}

# ─────────────────────────── 环境检测 ───────────────────────────

detect_arch() {
  case "$(uname -m)" in
    x86_64|amd64) echo "amd64" ;;
    aarch64|arm64) echo "arm64" ;;
    armv7l|armv6l) echo "arm" ;;
    *) echo "amd64" ;;
  esac
}

go_version_num() {
  # 输出 go 版本号的数字形式，如 1.21.13 -> 1021013；不存在返回空
  command -v go >/dev/null 2>&1 || return 0
  local v
  v="$(go version 2>/dev/null | awk '{print $3}' | sed 's/^go//')" || return 0
  [ -n "${v}" ] || return 0
  # 只比较主次版本：取前两段
  local major minor
  major="$(echo "${v}" | cut -d. -f1)"
  minor="$(echo "${v}" | cut -d. -f2)"
  printf '%d%03d' "${major}" "${minor}"
}

need_go() { # 返回 0 表示已有满足要求的 go
  local n
  n="$(go_version_num)"
  [ -n "${n}" ] && [ "${n}" -ge 1021 ]
}

install_go() {
  title "安装 Go 工具链"
  local arch ver tarball url dest
  arch="$(detect_arch)"
  ver="$(curl -fsSL --max-time 15 'https://go.dev/VERSION?m=text' 2>/dev/null | head -n1 | tr -d '\r')" || ver=""
  [ -n "${ver}" ] || ver="go1.22.5"
  tarball="${ver}.linux-${arch}.tar.gz"
  url="https://dl.google.com/go/${tarball}"

  if [ "${IS_ROOT}" -eq 1 ]; then
    dest="/usr/local"
  else
    dest="${HOME}/.local"
    mkdir -p "${dest}"
  fi

  info "准备下载 ${tarball} → ${dest}/go"
  if ! confirm "现在下载安装 Go？（需要联网，约 70MB）"; then
    err "已取消。请手动安装 Go >= 1.21 后重跑本脚本：https://go.dev/dl/"
    return 1
  fi

  local tmp="${TMPDIR:-/tmp}/go-dl-$$"
  mkdir -p "${tmp}"
  if ! curl -fsSL --max-time 300 -o "${tmp}/${tarball}" "${url}"; then
    err "下载失败，请手动安装：https://go.dev/dl/ 或 apt install golang-go（需 >= 1.21）"
    rm -rf "${tmp}"
    return 1
  fi
  rm -rf "${dest}/go"
  tar -C "${dest}" -xzf "${tmp}/${tarball}"
  rm -rf "${tmp}"

  export PATH="${dest}/go/bin:${PATH}"
  if ! need_go; then
    err "Go 安装后仍不可用，请手动安装 Go >= 1.21 后重跑本脚本：https://go.dev/dl/"
    return 1
  fi
  if [ "${IS_ROOT}" -eq 1 ]; then
    echo 'export PATH=/usr/local/go/bin:$PATH' > /etc/profile.d/go.sh
    chmod +x /etc/profile.d/go.sh
  else
    if ! grep -q '/.local/go/bin' "${HOME}/.bashrc" 2>/dev/null; then
      printf '\n# added by proxy-tunnel-linux.sh\nexport PATH="%s/.local/go/bin:$PATH"\n' "${HOME}" >> "${HOME}/.bashrc"
    fi
    warn "已写入 ~/.bashrc，当前会话请执行：export PATH=\"${HOME}/.local/go/bin:\$PATH\""
  fi
  ok "Go 安装完成：$(go version 2>/dev/null || echo "${ver}")"
}

ensure_go() {
  if need_go; then
    ok "检测到 Go：$(go version)"
    return 0
  fi
  if command -v go >/dev/null 2>&1; then
    warn "检测到 Go 版本过低：$(go version | awk '{print $3}')，本项目要求 >= 1.21"
  else
    warn "未检测到 Go 环境"
  fi
  install_go
}

# ─────────────────────────── 构建 ───────────────────────────

do_build() {
  local out="$1"
  ensure_go
  [ -d "${SRC_DIR}" ] || { err "找不到源码目录：${SRC_DIR}"; exit 1; }
  info "编译中：CGO_ENABLED=0 GOOS=linux GOARCH=$(detect_arch)"
  (
    cd "${SRC_DIR}"
    CGO_ENABLED=0 GOOS=linux GOARCH="$(detect_arch)" \
      go build -trimpath -ldflags "-s -w" -o "${out}" .
  )
  chmod +x "${out}"
  ok "编译完成：${out}（$(du -h "${out}" | cut -f1)）"
}

# ─────────────────────────── 服务管理 ───────────────────────────

have_systemd() { command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; }

ctl() { # systemctl 包装，自动带 --user
  if [ "${SYSTEMD_MODE}" = "user" ]; then
    systemctl --user "$@"
  else
    systemctl "$@"
  fi
}

write_unit() {
  mkdir -p "${UNIT_DIR}"
  local extra=""
  if [ "${SYSTEMD_MODE}" = "system" ]; then
    extra=$'NoNewPrivileges=true\nProtectSystem=full\nPrivateTmp=true'
  fi
  cat > "${UNIT_PATH}" <<EOF
[Unit]
Description=XYZW 本地隧道服务 (proxy-tunnel : ${TUNNEL_PORT})
After=network.target

[Service]
Type=simple
ExecStart=${BIN_PATH} -host ${TUNNEL_HOST} -port ${TUNNEL_PORT}
Restart=always
RestartSec=3
WorkingDirectory=${BIN_DIR}
${extra}

[Install]
WantedBy=default.target
EOF
  if [ "${SYSTEMD_MODE}" = "user" ]; then
    systemctl --user daemon-reload
  else
    systemctl daemon-reload
  fi
  ok "已写入服务单元：${UNIT_PATH}"
}

svc_start()   { ctl start "${SERVICE_NAME}"; }
svc_stop()    { ctl stop "${SERVICE_NAME}" 2>/dev/null || true; }
svc_enable()  { ctl enable "${SERVICE_NAME}" >/dev/null 2>&1 || true; }
svc_status()  { ctl is-active "${SERVICE_NAME}" 2>/dev/null || echo "inactive"; }

fallback_start() {
  mkdir -p "$(dirname "${FALLBACK_LOG}")"
  if [ -f "${FALLBACK_PID}" ] && kill -0 "$(cat "${FALLBACK_PID}")" 2>/dev/null; then
    info "后台进程已在运行（PID $(cat "${FALLBACK_PID}")）"
    return 0
  fi
  nohup "${BIN_PATH}" -host "${TUNNEL_HOST}" -port "${TUNNEL_PORT}" >> "${FALLBACK_LOG}" 2>&1 &
  echo $! > "${FALLBACK_PID}"
  ok "已后台启动（无 systemd 模式），PID $(cat "${FALLBACK_PID}")，日志：${FALLBACK_LOG}"
}

fallback_stop() {
  if [ -f "${FALLBACK_PID}" ]; then
    kill "$(cat "${FALLBACK_PID}")" 2>/dev/null || true
    rm -f "${FALLBACK_PID}"
    ok "已停止后台进程"
  else
    warn "未找到后台进程 PID 文件"
  fi
}

health_check() {
  local i code
  for i in $(seq 1 20); do
    code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 \
            "http://${TUNNEL_HOST}:${TUNNEL_PORT}/health" 2>/dev/null || true)"
    [ -n "${code}" ] || code="000"
    if [ "${code}" = "200" ]; then
      ok "健康检查通过：http://${TUNNEL_HOST}:${TUNNEL_PORT}/health"
      echo "    $(curl -s --max-time 3 "http://${TUNNEL_HOST}:${TUNNEL_PORT}/health")"
      return 0
    fi
    sleep 0.5
  done
  err "健康检查失败（HTTP ${code}）。查看日志：本脚本 logs 命令"
  return 1
}

# ─────────────────────────── 子命令 ───────────────────────────

cmd_build() {
  title "步骤：编译"
  do_build "${REPO_ROOT}/${BIN_NAME}"
  echo
  info "可直接前台运行：${REPO_ROOT}/${BIN_NAME} -host ${TUNNEL_HOST} -port ${TUNNEL_PORT}"
}

cmd_install() {
  title "步骤：安装并常驻"
  do_build "${BIN_PATH}"
  mkdir -p "${BIN_DIR}"

  if have_systemd; then
    write_unit
    svc_stop
    svc_start
    svc_enable
    if [ "${SYSTEMD_MODE}" = "user" ]; then
      warn "当前为用户级服务。若要开机自启（未登录也运行），请执行："
      echo "    sudo loginctl enable-linger ${USER}"
    fi
  else
    warn "未检测到 systemd，使用 nohup 后台方式启动"
    fallback_start
  fi

  health_check

  title "安装信息"
  echo "  二进制    : ${BIN_PATH}"
  echo "  监听地址  : http://${TUNNEL_HOST}:${TUNNEL_PORT}"
  echo "  服务单元  : ${UNIT_PATH:-（无，nohup 模式）}"
  echo "  停止      : ${SCRIPT_DIR}/$(basename "${BASH_SOURCE[0]}") stop"
  echo "  日志      : ${SCRIPT_DIR}/$(basename "${BASH_SOURCE[0]}") logs"
}

cmd_start() {
  if [ ! -x "${BIN_PATH}" ]; then
    warn "未找到已安装的二进制 ${BIN_PATH}，先执行安装"
    cmd_install
    return
  fi
  if have_systemd && [ -f "${UNIT_PATH}" ]; then
    svc_start
  else
    fallback_start
  fi
  health_check
}

cmd_stop() {
  if have_systemd && [ -f "${UNIT_PATH}" ]; then
    svc_stop
  else
    fallback_stop
  fi
  ok "已停止"
}

cmd_restart() {
  cmd_stop
  sleep 1
  cmd_start
}

cmd_status() {
  rule
  if have_systemd && [ -f "${UNIT_PATH}" ]; then
    echo "管理模式：systemd (${SYSTEMD_MODE})"
    ctl status "${SERVICE_NAME}" --no-pager 2>/dev/null | head -n 12 || true
  else
    echo "管理模式：nohup"
    if [ -f "${FALLBACK_PID}" ] && kill -0 "$(cat "${FALLBACK_PID}")" 2>/dev/null; then
      echo "进程状态：运行中（PID $(cat "${FALLBACK_PID}")）"
    else
      echo "进程状态：未运行"
    fi
  fi
  echo
  local code
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 \
          "http://${TUNNEL_HOST}:${TUNNEL_PORT}/health" 2>/dev/null || true)"
  [ -n "${code}" ] || code="000"
  if [ "${code}" = "200" ]; then
    ok "健康检查：OK (200)"
  else
    warn "健康检查：失败（HTTP ${code}）"
  fi
  rule
}

cmd_logs() {
  if have_systemd && [ -f "${UNIT_PATH}" ]; then
    if [ "${SYSTEMD_MODE}" = "user" ]; then
      journalctl --user -u "${SERVICE_NAME}" -n 100 --no-pager
    else
      journalctl -u "${SERVICE_NAME}" -n 100 --no-pager
    fi
  else
    tail -n 100 "${FALLBACK_LOG}" 2>/dev/null || warn "无日志文件"
  fi
}

cmd_uninstall() {
  confirm "确认卸载服务并删除 ${BIN_PATH}？" || { info "已取消"; return 0; }
  if have_systemd && [ -f "${UNIT_PATH}" ]; then
    svc_stop
    ctl disable "${SERVICE_NAME}" >/dev/null 2>&1 || true
    rm -f "${UNIT_PATH}"
    if [ "${SYSTEMD_MODE}" = "user" ]; then systemctl --user daemon-reload; else systemctl daemon-reload; fi
  else
    fallback_stop
  fi
  rm -f "${BIN_PATH}"
  ok "已卸载"
}

cmd_run() {
  [ -x "${BIN_PATH}" ] || do_build "${REPO_ROOT}/${BIN_NAME}"
  local bin="${BIN_PATH}"
  [ -x "${bin}" ] || bin="${REPO_ROOT}/${BIN_NAME}"
  info "前台启动 ${bin}（Ctrl+C 停止）"
  exec "${bin}" -host "${TUNNEL_HOST}" -port "${TUNNEL_PORT}"
}

# ─────────────────────────── 教程模式 ───────────────────────────

cmd_guide() {
  rule
  printf '%s  XYZW 本地隧道服务 · Linux 部署教程%s\n' "${C_BOLD}" "${C_RESET}"
  rule
  cat <<'TXT'

它是什么
  · 一个常驻在本机的小服务（Go 编写，源码在 proxy-tunnel-go/），默认监听 127.0.0.1:1810。
  · 前端（网页版 / 桌面版）本机会连 ws://127.0.0.1:1810/tunnel?target=<游戏服地址>&proxy=<代理>，
    由它把 WebSocket 流量经由你提供的 HTTP/SOCKS5 代理转发出去 —— 即"换 IP 多开"。

前置条件
  · 必须在"运行浏览器的那台机器"上运行（前端硬编码 127.0.0.1，不能放到远程服务器）。
  · 需要 Go >= 1.21 用于编译（本脚本可自动安装）。
  · 需要一个可用的代理来源：手填代理列表 或 订阅链接（HTTP 订阅）。

代理 / 订阅支持的格式
  · http://user:pass@1.2.3.4:8080
  · socks5://user:pass@1.2.3.4:1080
  · 1.2.3.4:8080            （自动补 http://）
  · user:pass@1.2.3.4:8080  （自动补 http://）
  · 1.2.3.4:8080:user:pass  （自动补 http://）
  · 行尾 "#备注" 会自动剔除；订阅支持明文或 base64（含 base64url、缺 padding）
  · 不支持：ss / ssr / vmess / vless / trojan / hysteria / tuic 等（会被自动跳过）

接下来的步骤（本脚本会带你一步步做）
  1. 检查并安装 Go 环境
  2. 编译 Linux 二进制
  3. 安装为常驻服务（systemd；无 systemd 时退化为 nohup 后台）
  4. 启动并做健康检查
  5. 教你导入代理 / 订阅，并在前端开启开关
  6. 给出常用运维命令与排错清单
TXT
  pause

  title "步骤 1/6  检查 Go 环境"
  ensure_go
  pause

  title "步骤 2/6  编译"
  read -r -p "$(printf '%s监听端口（回车用默认 %s）：%s ' "${C_YELLOW}" "${TUNNEL_PORT}" "${C_RESET}")" p || p=""
  if [ -n "${p}" ]; then TUNNEL_PORT="${p}"; fi
  do_build "${REPO_ROOT}/${BIN_NAME}"
  pause

  title "步骤 3/6  安装为常驻服务"
  if confirm "现在安装到 ${BIN_DIR} 并注册 systemd 服务（开机自启）？"; then
    cmd_install
  else
    info "跳过安装。你可以随时用 run 命令前台运行："
    echo "    ${REPO_ROOT}/${BIN_NAME} -host ${TUNNEL_HOST} -port ${TUNNEL_PORT}"
  fi
  pause

  title "步骤 4/6  健康检查"
  health_check || warn "若刚选择跳过安装，属正常现象"
  pause

  title "步骤 5/6  导入代理 / 订阅"
  cat <<TXT
方式 A：在前端界面操作（推荐）
  · 打开应用 → 「IP 代理」面板 → 顶部应显示"本地隧道服务已运行"
  · 在列表里粘贴代理（每行一条，格式见上文），点「验证」筛出可用节点
  · 有订阅链接的话填到「订阅」里，可设置自动更新间隔

方式 B：用命令行直接调接口验证服务是否正常工作
  # 验证代理连通性
  curl -s -X POST http://${TUNNEL_HOST}:${TUNNEL_PORT}/api/verify \\
    -H 'Content-Type: application/json' \\
    -d '{"proxies":["http://1.2.3.4:8080","http://user:pass@5.6.7.8:3128"],"timeoutMs":8000}'

  # 拉取订阅
  curl -s -X POST http://${TUNNEL_HOST}:${TUNNEL_PORT}/api/subscribe \\
    -H 'Content-Type: application/json' \\
    -d '{"url":"https://你的订阅地址","timeoutMs":20000}'

最后：在前端「IP 代理」面板打开「启用」开关，之后所有连接会自动走隧道。
TXT
  pause

  title "步骤 6/6  常用命令与排错"
  cat <<TXT
常用命令（SCRIPT = ${SCRIPT_DIR}/$(basename "${BASH_SOURCE[0]}")）
  SCRIPT status     查看运行状态与健康检查
  SCRIPT logs       查看最近 100 行日志
  SCRIPT restart    重启服务
  SCRIPT stop       停止服务
  SCRIPT uninstall  卸载服务与二进制
  SCRIPT run        前台运行（调试用，Ctrl+C 停止）

排错清单
  · 前端提示"本地隧道服务未运行" → 先跑 SCRIPT status；确认服务与浏览器在同一台机器
  · 端口被占用（address already in use）→ 换端口：SCRIPT install --port 1811
    （注意：换端口后前端仍连 1810，需同步改 src/utils/proxyPool.js 的 TUNNEL_BASE）
  · 公网 HTTPS 页面访问被浏览器拦截 → 必须使用本 Go 版服务（响应带
    Access-Control-Allow-Private-Network），Node 版脚本没有该响应头
  · 代理全部验证失败 → 检查代理协议是否为 http/https/socks5，ss/vmess 等不支持
  · 服务未运行时前端不会报错，会自动回退直连（可能就是你没换到 IP 的原因）
TXT
  rule
  ok "教程结束。祝你多开顺利。"
}

usage() {
  sed -n '2,24p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

# ─────────────────────────── 参数解析 ───────────────────────────

CMD="guide"
while [ $# -gt 0 ]; do
  case "$1" in
    -y|--yes)      ASSUME_YES=1; shift ;;
    --port)        TUNNEL_PORT="${2:?--port 需要端口值}"; shift 2 ;;
    --host)        TUNNEL_HOST="${2:?--host 需要地址值}"; shift 2 ;;
    -h|--help)     usage; exit 0 ;;
    guide|build|install|run|start|stop|restart|status|logs|uninstall) CMD="$1"; shift ;;
    *) err "未知参数：$1"; usage; exit 1 ;;
  esac
done

if [ "$(uname -s)" != "Linux" ]; then
  err "本脚本仅用于 Linux（当前系统：$(uname -s)）。"
  err "Windows 请改用：powershell -ExecutionPolicy Bypass -File .tools/build-proxy-tunnel.ps1"
  exit 1
fi

case "${CMD}" in
  guide)     cmd_guide ;;
  build)     cmd_build ;;
  install)   cmd_install ;;
  run)       cmd_run ;;
  start)     cmd_start ;;
  stop)      cmd_stop ;;
  restart)   cmd_restart ;;
  status)    cmd_status ;;
  logs)      cmd_logs ;;
  uninstall) cmd_uninstall ;;
esac
