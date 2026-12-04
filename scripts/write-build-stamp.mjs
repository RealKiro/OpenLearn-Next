#!/usr/bin/env node
/**
 * 构建期写入 `dist/build-stamp.json`：固化本次 `dist/server.cjs` 对应的源码版本与 commit。
 *
 * 背景（Issue IL06ZQ）：dist/ 被 .gitignore 忽略，旧产物会长期留在开发/部署目录里。
 * 此前服务端的 `PLATFORM_COMMIT` 在**运行时**从当前 HEAD 读取，于是「拿旧 dist 跑新源码」
 * 时启动横幅反而显示新 commit，把真正的问题（新增路由 404）掩盖起来。
 * 本 stamp 在构建时固化 commit，`server/security/build-freshness.ts` 在启动时与当前 HEAD
 * 对照，陈旧产物会立刻给出明确告警。
 *
 * 非 Git 环境（例如从 npm 包安装的部署）commit 为空字符串，构建照常继续，
 * 启动侧跳过校验 —— 那里 dist/ 本身就是唯一真源，没有可比对的源码仓库。
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(SCRIPT_DIR, '..');
const STAMP_PATH = resolve(ROOT_DIR, 'dist', 'build-stamp.json');

/** 统一裁成 7 位短哈希；非法值返回空串。 */
export function normalizeCommit(raw) {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  return /^[0-9a-f]{7,40}$/i.test(trimmed) ? trimmed.slice(0, 7).toLowerCase() : '';
}

function defaultRunGit(rootDir) {
  return execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], {
    cwd: rootDir,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

/** 从仓库根读取当前 HEAD；非 Git 环境返回空串。 */
export function readCurrentCommit(rootDir = ROOT_DIR, runGit = defaultRunGit) {
  try {
    return normalizeCommit(runGit(rootDir));
  } catch {
    return '';
  }
}

/** 读取根 package.json 的 version；失败回退空串（不阻断构建）。 */
export function readPlatformVersion(rootDir = ROOT_DIR) {
  try {
    const pkg = JSON.parse(readFileSync(resolve(rootDir, 'package.json'), 'utf-8'));
    return typeof pkg.version === 'string' ? pkg.version : '';
  } catch {
    return '';
  }
}

/** 纯函数：组装要落盘的 stamp 对象。 */
export function makeBuildStamp({ version, commit, builtAt }) {
  return { version, commit: normalizeCommit(commit), builtAt };
}

/** 写入 stamp 文件（自动创建 dist/），返回实际路径。 */
export function writeBuildStamp(stampPath = STAMP_PATH, stamp) {
  mkdirSync(dirname(stampPath), { recursive: true });
  writeFileSync(stampPath, `${JSON.stringify(stamp, null, 2)}\n`, 'utf-8');
  return stampPath;
}

export function main() {
  const stamp = makeBuildStamp({
    version: readPlatformVersion(),
    commit: readCurrentCommit(),
    builtAt: new Date().toISOString(),
  });
  const target = writeBuildStamp(STAMP_PATH, stamp);
  console.log(`[build-stamp] ${target} ← version=${stamp.version || '(unknown)'} commit=${stamp.commit || '(no git)'}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
