# QQ 扫码授权服务（Go）。签名器只支持 linux/amd64，所以构建与运行都必须在这个平台。
#
# 构建：
#   docker build --platform linux/amd64 -t qq-auth-go ./qq-auth-service-go
#
# 运行（把协议层需要的敏感资产挂进来，不要打进镜像）：
#   docker run -d --name qq-auth-go -p 8787:8787 \
#     -e QQ_SCAN_API_SECRET=<与 worker 一致的密钥> \
#     -v /path/to/qq-sign-worker:/opt/qq-sign-go/qq-sign-worker:ro \
#     -v /path/to/programs.json:/opt/qq-runtime/programs.json:ro \
#     -v /path/to/qq-state:/opt/qq-state \
#     qq-auth-go
#
#   /opt/qq-sign-go/qq-sign-worker   需 chmod +x（linux/amd64）
#   /opt/qq-runtime/programs.json    签名字节码（只读挂载即可）
#   /opt/qq-state                    签名器状态目录，必须可写

FROM --platform=linux/amd64 golang:1.22-bookworm AS build

WORKDIR /src
COPY go.mod ./
COPY . .
RUN CGO_ENABLED=0 GOOS=linux GOARCH=amd64 \
    go build -trimpath -ldflags "-s -w" -o /out/qq-auth-service .

FROM --platform=linux/amd64 debian:bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=build /out/qq-auth-service /app/qq-auth-service

ENV PORT=8787 \
    QQ_SIGN_RUNTIME_DIR=/opt/qq-runtime \
    QQ_SIGN_WORKER_BIN=/opt/qq-sign-go/qq-sign-worker \
    QQ_SIGN_STATE_DIR=/opt/qq-state

EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s \
    CMD curl -fsS "http://127.0.0.1:${PORT}/health" || exit 1

ENTRYPOINT ["/app/qq-auth-service"]
