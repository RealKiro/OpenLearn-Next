/**
 * 构建产物新鲜度校验（Issue IL06ZQ）。
 *
 * ## 问题
 *
 * `dist/` 被 .gitignore 忽略，旧产物会一直留在工作区里。`PLATFORM_COMMIT` 在运行时
 * 从当前 HEAD 读取，因此「拿旧 dist/server.cjs 跑新源码」时启动横幅显示的是**新**
 * commit —— 看不出产物已经过期。典型症状就是新提交里注册的 API 路由（如
 * `PATCH /api/courseware/:id/policy`）在生产模式下返回 404，而源码里明明有。
 *
 * ## 方案
 *
 * 构建时由 `scripts/write-build-stamp.mjs` 把 commit 固化进 `dist/build-stamp.json`；
 * 本模块在启动时把它与源码 HEAD 对照。只有从 `dist/server.cjs` 启动且 stamp 与 `.git`
 * 都存在时才会判定，其余场景（pnpm dev 直跑 TS、npm 包安装、旧产物无 stamp）一律跳过，
 * 不阻断启动。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const BUILD_STAMP_FILENAME = 'build-stamp.json';

export interface BuildStamp {
  version: string;
  commit: string;
  builtAt: string;
}

export type FreshnessStatus = 'fresh' | 'stale' | 'unknown';

export type FreshnessReason = 'not-bundled' | 'no-stamp' | 'no-git' | 'commit-mismatch';

export interface BuildFreshness {
  status: FreshnessStatus;
  /** 产物构建时的 commit（7 位，规范化后）；缺失为空串。 */
  buildCommit: string;
  /** 当前源码 HEAD（7 位，规范化后）；缺失为空串。 */
  sourceCommit: string;
  reason?: FreshnessReason;
}

const HEX_RE = /^[0-9a-f]{7,40}$/i;

/** 统一裁成 7 位短哈希；非法值返回空串。 */
export function normalizeCommit(raw: unknown): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  return HEX_RE.test(trimmed) ? trimmed.slice(0, 7).toLowerCase() : '';
}

/**
 * 纯判定：构建 commit 与源码 HEAD 是否一致。任一侧缺失都归为 unknown（跳过校验），
 * 不让「没有 git 目录的正式部署」或「构建时不在 git 仓库里」误报。
 */
export function assessBuildFreshness(
  buildCommitRaw: string | null | undefined,
  sourceCommitRaw: string | null | undefined,
): BuildFreshness {
  const buildCommit = normalizeCommit(buildCommitRaw);
  const sourceCommit = normalizeCommit(sourceCommitRaw);

  if (!buildCommit) return { status: 'unknown', buildCommit, sourceCommit, reason: 'no-stamp' };
  if (!sourceCommit) return { status: 'unknown', buildCommit, sourceCommit, reason: 'no-git' };
  if (buildCommit === sourceCommit) return { status: 'fresh', buildCommit, sourceCommit };
  return { status: 'stale', buildCommit, sourceCommit, reason: 'commit-mismatch' };
}

/** 读取 dist/build-stamp.json；缺失、损坏或字段不全都返回 null（旧产物无 stamp 时跳过校验）。 */
export function readBuildStamp(distDir: string): BuildStamp | null {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(distDir, BUILD_STAMP_FILENAME), 'utf-8'));
    if (!parsed || typeof parsed !== 'object') return null;
    const value = parsed as Record<string, unknown>;
    if (typeof value.version !== 'string' || typeof value.commit !== 'string' || typeof value.builtAt !== 'string') {
      return null;
    }
    return { version: value.version, commit: value.commit, builtAt: value.builtAt };
  } catch {
    return null;
  }
}

/** 从源码仓库根读取当前 HEAD；非 Git 环境返回空串。 */
export function readSourceCommit(rootDir: string, runGit?: (cwd: string) => string): string {
  const runner =
    runGit ??
    ((cwd: string) =>
      execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], {
        cwd,
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }));
  try {
    return normalizeCommit(runner(rootDir));
  } catch {
    return '';
  }
}

/**
 * 仅当进程入口是 `dist/server.cjs` 时才认为是「从构建产物启动」。
 * `pnpm dev` 走 tsx 直接加载 `server.ts`，入口不匹配，因此开发期不会被旧 stamp 误报。
 */
export function locateBundledDist(entry: string | undefined = process.argv[1]): string | null {
  if (!entry) return null;
  const normalized = entry.replace(/\\/g, '/');
  if (!/\/dist\/server\.cjs$/.test(normalized)) return null;
  // 保留原分隔符：跨平台都能由入口反推 dist 目录（Linux 上 path.dirname 不认反斜杠）。
  const cut = Math.max(entry.lastIndexOf('/'), entry.lastIndexOf('\\'));
  return entry.slice(0, cut);
}

export interface DetectOptions {
  /** 进程入口路径，缺省 `process.argv[1]`；测试可注入。 */
  entry?: string;
  /** 源码仓库根，缺省为 dist 的上级目录；测试可注入。 */
  rootDir?: string;
  /** git 读取器，缺省 `git rev-parse --short=7 HEAD`。 */
  runGit?: (cwd: string) => string;
}

export function detectBuildFreshness(options: DetectOptions = {}): BuildFreshness {
  const distDir = locateBundledDist(options.entry ?? process.argv[1]);
  if (!distDir) {
    return { status: 'unknown', buildCommit: '', sourceCommit: '', reason: 'not-bundled' };
  }

  const stamp = readBuildStamp(distDir);
  if (!stamp) {
    return { status: 'unknown', buildCommit: '', sourceCommit: '', reason: 'no-stamp' };
  }

  const rootDir = options.rootDir ?? path.dirname(distDir);
  const sourceCommit = readSourceCommit(rootDir, options.runGit);
  return assessBuildFreshness(stamp.commit, sourceCommit);
}

/** 陈旧产物在启动日志里给出醒目告警（不阻断启动）。 */
export function warnIfStaleBuild(options: DetectOptions = {}): BuildFreshness {
  const result = detectBuildFreshness(options);
  if (result.status !== 'stale') return result;

  const red = '\x1b[31m';
  const bold = '\x1b[1m';
  const reset = '\x1b[0m';
  console.warn(
    [
      '',
      `  ${bold}${red}[STALE BUILD] 检测到陈旧的构建产物${reset}`,
      `  当前 dist/server.cjs 构建于源码 ${result.buildCommit}，而工作区 HEAD 已到 ${result.sourceCommit}。`,
      '  运行中可能缺少新提交里的路由/接口（例如新增 API 返回 404），这不是服务端代码缺失。',
      `  修复：先执行 ${bold}pnpm build${reset} 重新生成 dist/，再执行 pnpm start。`,
      '',
    ].join('\n'),
  );
  return result;
}
