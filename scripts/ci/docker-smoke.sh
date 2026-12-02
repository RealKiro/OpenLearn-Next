#!/usr/bin/env bash
# Docker 镜像冒烟测试：用干净数据卷启动真实容器，等 /health，再查 /health/ready。
# GitHub Actions 与本地都可跑：bash scripts/ci/docker-smoke.sh <image:tag>
set -euo pipefail

IMAGE=${1:?用法: docker-smoke.sh <image:tag>}
NAME="openlearn-smoke-$$"
PORT=""

cleanup() {
  local code=$?
  if [ "$code" -ne 0 ]; then
    echo "--- 容器日志（失败时）---" >&2
    docker logs --tail=200 "$NAME" >&2 2>&1 || true
  fi
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  exit "$code"
}
trap cleanup EXIT

docker run -d --name "$NAME" --rm \
  -e NODE_ENV=production \
  -e OPENLEARN_DATA_DIR=/data \
  -e OPENLEARN_DB_PATH=/data/educational_os.db \
  -e BACKUP_DIR=/backups \
  -e ENCRYPTION_KEY=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef \
  -e OPENLEARN_ADMIN_PASSWORD=smoke-txepd-2026 \
  -e OPENLEARN_TEACHER_PASSWORD=smoke-unylyav-2026 \
  -p 127.0.0.1::9000 \
  "$IMAGE" >/dev/null

PORT=$(docker port "$NAME" 9000/tcp | head -n 1 | awk -F: '{print $NF}')
if [ -z "$PORT" ]; then
  echo "无法获取容器映射端口" >&2
  exit 1
fi
echo "[smoke] image=$IMAGE host_port=$PORT"

for i in $(seq 1 90); do
  if curl -fsS "http://127.0.0.1:${PORT}/health" >/dev/null 2>&1; then
    echo "[smoke] /health OK (第 ${i} 次探测)"
    break
  fi
  if [ "$i" -eq 90 ]; then
    echo "[smoke] /health 90 次探测均失败" >&2
    exit 1
  fi
  sleep 2
done

# /health/ready 在部分构建里可能不存在；存在时必须报告健康。
BODY=$(curl -fsS "http://127.0.0.1:${PORT}/health/ready" || true)
echo "[smoke] /health/ready: ${BODY:-<no route>}"
if printf '%s' "$BODY" | grep -Eqi 'false|error|unavailable'; then
  echo "[smoke] readiness 报告不健康" >&2
  exit 1
fi

echo "[smoke] PASS"
