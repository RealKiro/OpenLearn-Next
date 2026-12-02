#!/usr/bin/env node
/**
 * 把 GitHub Release 的资产与正文拉到本地，供 Gitee Go 流水线镜像发布。
 *
 * 为什么 Gitee 侧不自己交叉编译 Windows / macOS 包：
 *   better-sqlite3 是按 Node ABI + 平台 + 架构编译的原生模块，Linux 容器里无法
 *   产出能用的 Windows/macOS 二进制。GitHub Actions 有 Windows x64、macOS x64/arm64、
 *   Linux arm64 runner，是这些产物的唯一事实源；Gitee Go 负责国内可达的 Release
 *   镜像与 Linux/信创自有构建。
 *
 * 发布存在竞态：tag push 会同时触发 GitHub 与 Gitee 流水线，GitHub Release 可能还没建好。
 * 因此这里对 404 做重试（默认 12 次 × 15 秒）。
 *
 * 用法：
 *   node scripts/ci/fetch-github-release.mjs --owner=aymwoo --repo=OpenLearn-Next-V2 \
 *     --tag=v0.8.0 --out=release-assets --token=<optional>
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function getArg(name, fallback) {
  const prefix = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
}

// Gitee Go 未配置的全局变量可能原样留下 "${VAR}" 字面量；这类值必须当作「未设置」。
function sanitize(value, fallback = '') {
  return !value || value.includes('${') ? fallback : value;
}

const owner = sanitize(getArg('owner', process.env.GITHUB_REPOSITORY_OWNER), 'aymwoo');
const repo = sanitize(getArg('repo', process.env.GITHUB_REPOSITORY?.split('/')[1]), 'OpenLearn-Next-V2');
const tag = sanitize(getArg('tag', process.env.GITEE_TAG || process.env.RELEASE_TAG || ''));
const outDir = resolve(sanitize(getArg('out'), join(ROOT, 'release-assets')));
const token = sanitize(getArg('token', process.env.GITHUB_TOKEN || process.env.GH_TOKEN || ''));
const attempts = Number(sanitize(getArg('attempts'), '12'));
const intervalMs = Number(sanitize(getArg('interval-ms'), '15000'));

if (!tag) throw new Error('缺少 --tag=<vX.Y.Z>（Gitee 全局变量里可用 VERSION 拼出）');

const headers = {
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'openlearn-next-gitee-mirror',
};
if (token) headers.Authorization = `Bearer ${token}`;

const api = `https://api.github.com/repos/${owner}/${repo}/releases/tags/${encodeURIComponent(tag)}`;
let release = null;
for (let attempt = 1; attempt <= attempts; attempt += 1) {
  const response = await fetch(api, { headers });
  if (response.ok) {
    release = await response.json();
    break;
  }
  if (response.status !== 404) {
    throw new Error(`GitHub API 返回 ${response.status}: ${(await response.text()).slice(0, 500)}`);
  }
  console.log(`[mirror] ${tag} 尚未出现（第 ${attempt}/${attempts} 次），等待 ${intervalMs / 1000}s ...`);
  await new Promise((resolvePromise) => setTimeout(resolvePromise, intervalMs));
}
if (!release) throw new Error(`等待 ${attempts} 次后仍未找到 GitHub Release ${tag}`);

mkdirSync(outDir, { recursive: true });
const notes = release.body || `_GitHub Release ${tag} 没有填写正文。_\n`;
writeFileSync(join(outDir, 'RELEASE_NOTES.md'), `${notes.replace(/\s+$/, '')}\n`, 'utf8');

for (const asset of release.assets || []) {
  const response = await fetch(asset.url, {
    headers: { ...headers, Accept: 'application/octet-stream' },
  });
  if (!response.ok) throw new Error(`下载 ${asset.name} 失败：HTTP ${response.status}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  writeFileSync(join(outDir, asset.name), buffer);
  console.log(`[mirror] ${asset.name} (${(buffer.length / 1024 / 1024).toFixed(1)} MiB)`);
}

console.log(`[mirror] 完成：${(release.assets || []).length} 个资产 → ${outDir}`);
