#!/usr/bin/env bash
# 构建并推送多架构镜像到 GHCR / Docker Hub。GitHub Actions 的 docker 发布 job 调用本脚本。
#
# 环境变量：
#   VERSION             必填，形如 0.8.0（不带 v）
#   RELEASE_MODE        tag | main（决定打语义化版本标签还是 edge/main 标签）
#   GITHUB_REPOSITORY   用于推导 GHCR 镜像名（自动转小写）
#   GHCR_USER / GHCR_TOKEN          GHCR 凭据（CI 里是 github.actor / GITHUB_TOKEN）
#   DOCKERHUB_USERNAME / DOCKERHUB_TOKEN  Docker Hub 凭据（可选，缺失则只推 GHCR）
#   PLATFORMS           默认 linux/amd64,linux/arm64
#   CACHE_SCOPE         buildx GHA 缓存作用域
set -euo pipefail

: "${VERSION:?VERSION is required}"
RELEASE_MODE=${RELEASE_MODE:-main}
PLATFORMS=${PLATFORMS:-linux/amd64,linux/arm64}
CACHE_SCOPE=${CACHE_SCOPE:-openlearn-next-docker}
SHA=$(git rev-parse --short HEAD 2>/dev/null || printf '%s' "${GITHUB_SHA:-unknown}" | cut -c1-7)

if [ -n "${GHCR_TOKEN:-}" ] && [ -n "${GHCR_USER:-}" ]; then
  GHCR_IMAGE=$(printf '%s' "${GHCR_IMAGE:-ghcr.io/${GITHUB_REPOSITORY:-aymwoo/OpenLearn-Next-V2}}" | tr '[:upper:]' '[:lower:]')
else
  GHCR_IMAGE=""
fi
if [ -n "${DOCKERHUB_USERNAME:-}" ] && [ -n "${DOCKERHUB_TOKEN:-}" ]; then
  DOCKERHUB_IMAGE="${DOCKERHUB_IMAGE:-${DOCKERHUB_USERNAME}/openlearn-next}"
else
  DOCKERHUB_IMAGE=""
fi

if [ -z "$GHCR_IMAGE" ] && [ -z "$DOCKERHUB_IMAGE" ]; then
  echo "没有可用的镜像仓库凭据：GHCR_TOKEN/GHCR_USER 或 DOCKERHUB_USERNAME/DOCKERHUB_TOKEN 至少配置一组" >&2
  exit 1
fi

if [ -n "$GHCR_IMAGE" ]; then
  printf '%s' "$GHCR_TOKEN" | docker login ghcr.io -u "$GHCR_USER" --password-stdin
fi
if [ -n "$DOCKERHUB_IMAGE" ]; then
  printf '%s' "$DOCKERHUB_TOKEN" | docker login docker.io -u "$DOCKERHUB_USERNAME" --password-stdin
fi

TAGS=()
for image in "$GHCR_IMAGE" "$DOCKERHUB_IMAGE"; do
  [ -z "$image" ] && continue
  if [ "$RELEASE_MODE" = "tag" ]; then
    TAGS+=("-t" "${image}:${VERSION}")
    TAGS+=("-t" "${image}:${VERSION%.*}")
    TAGS+=("-t" "${image}:${VERSION%%.*}")
    TAGS+=("-t" "${image}:latest")
  else
    TAGS+=("-t" "${image}:main")
    TAGS+=("-t" "${image}:sha-${SHA}")
    TAGS+=("-t" "${image}:edge")
  fi
done

METADATA_FILE=$(mktemp)
echo "[docker] platforms=${PLATFORMS}"
printf '[docker] tags=%s\n' "${TAGS[*]}"

docker buildx build \
  --platform "$PLATFORMS" \
  "${TAGS[@]}" \
  --push \
  --cache-from "type=gha,scope=${CACHE_SCOPE}" \
  --cache-to "type=gha,mode=max,scope=${CACHE_SCOPE}" \
  --metadata-file "$METADATA_FILE" \
  --provenance=false \
  --sbom=false \
  .

echo "[docker] metadata:"
cat "$METADATA_FILE"
rm -f "$METADATA_FILE"

if [ "$RELEASE_MODE" = "tag" ]; then
  INSPECT_TAG=$VERSION
else
  INSPECT_TAG=main
fi
for image in "$GHCR_IMAGE" "$DOCKERHUB_IMAGE"; do
  [ -z "$image" ] && continue
  docker buildx imagetools inspect "${image}:${INSPECT_TAG}" >/dev/null 2>&1 || true
done
echo "[docker] PASS"
