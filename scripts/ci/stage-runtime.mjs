#!/usr/bin/env node
/**
 * 生成平台自包含运行目录（发布包的中间产物）。
 *
 * 为什么用 `pnpm deploy` 而不是手工拷 node_modules：
 *   - pnpm 的 node_modules 是指向 .pnpm 虚拟Store的符号链接森林；直接 cp 会把断链带进
 *     交付包，用户那边表现为 MODULE_NOT_FOUND / ERR_DLOPEN_FAILED。
 *   - `pnpm --filter=openlearn-next --prod deploy --legacy <dir>` 会重新解析出一份
 *     扁平、可整体搬走的 node_modules，并把 workspace 依赖（@openlearn/plugin-sdk）
 *     一并物化进去。这正是 pnpm 官方给「拷贝到服务器直接运行」推荐的路径。
 *
 * 为什么不 `--ignore-scripts`：better-sqlite3 是原生模块，.node 二进制由安装期脚本
 * 生成/下载。跳过脚本会得到「文件齐全但一开库就炸」的包。部署目标与当前 runner 同
 * 架构（每个 matrix job 都是原生 runner），因此脚本产出就是目标平台需要的二进制。
 *
 * 内置 Node 而不是要求用户预装：
 *   - 客户端 Node ABI 漂移是本项目反复出现的事故（见 assert-node-runtime.mjs）；
 *   - 运行包把「已验证过的 Node 24 + 该 ABI 下编译好的 better-sqlite3」绑在一起，
 *     用户不再需要自己拼版本。
 *
 * 用法：
 *   node scripts/ci/stage-runtime.mjs --target=linux-x64 --out=dist/release/stage-linux-x64
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const TARGETS = {
  'windows-x64': { platform: 'win32', arch: 'x64' },
  'linux-x64': { platform: 'linux', arch: 'x64' },
  'linux-arm64': { platform: 'linux', arch: 'arm64' },
  'linux-loong64': { platform: 'linux', arch: 'loong64' },
  'macos-x64': { platform: 'darwin', arch: 'x64' },
  'macos-arm64': { platform: 'darwin', arch: 'arm64' },
};

function getArg(name) {
  const prefix = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
}

function requireArg(name) {
  const value = getArg(name);
  if (!value) throw new Error(`缺少必填参数 --${name}=<value>`);
  return value;
}

function normalizeArch(arch) {
  // Node 在龙芯上报告 loong64，部分发行版/工具链写作 loongarch64。
  return arch === 'loongarch64' ? 'loong64' : arch;
}

function copyIfExists(relPath, outDir) {
  const src = join(ROOT, relPath);
  if (!existsSync(src)) return false;
  const dst = join(outDir, relPath);
  mkdirSync(dirname(dst), { recursive: true });
  copyFileSync(src, dst);
  return true;
}

function gitSha() {
  const fromEnv = process.env.GITHUB_SHA || process.env.GITEE_COMMIT;
  if (fromEnv) return fromEnv;
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

function nodeLicenseText() {
  const binDir = dirname(process.execPath);
  const candidates = [
    join(binDir, 'LICENSE'),
    join(binDir, '..', 'LICENSE'),
    join(binDir, '..', 'share', 'doc', 'node', 'LICENSE'),
    join(binDir, '..', 'share', 'licenses', 'node', 'LICENSE'),
  ];
  for (const candidate of candidates) {
    try {
      if (statSync(candidate).isFile()) return readFileSync(candidate, 'utf8');
    } catch {
      /* 继续找下一个候选路径 */
    }
  }
  return [
    'This bundle contains the Node.js runtime.',
    'Node.js is licensed under the MIT License.',
    'Full license text: https://github.com/nodejs/node/blob/main/LICENSE',
    '',
  ].join('\n');
}

const target = requireArg('target');
const spec = TARGETS[target];
if (!spec) {
  throw new Error(`未知 target "${target}"；可选：${Object.keys(TARGETS).join(', ')}`);
}

const hostPlatform = process.platform;
const hostArch = normalizeArch(process.arch);
if (hostPlatform !== spec.platform || hostArch !== spec.arch) {
  throw new Error(
    `目标 ${target} 需要 ${spec.platform}/${spec.arch}，当前 runner 是 ${hostPlatform}/${hostArch}。` +
      '原生模块（better-sqlite3）不能跨架构复用，请在对应架构的 runner 上构建。',
  );
}

const outDir = resolve(requireArg('out'));
if (
  outDir === ROOT ||
  (!outDir.startsWith(join(ROOT, 'dist') + '/') && !outDir.startsWith(join(ROOT, 'dist') + '\\'))
) {
  // 防止误把整棵工作区清空：只允许写到 dist/ 下。
  throw new Error(`--out 必须位于仓库 dist/ 目录下，实际收到：${outDir}`);
}
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

console.log(`[stage] pnpm deploy（prod 依赖 + workspace SDK）→ ${outDir}`);
execFileSync('pnpm', ['--filter=openlearn-next', '--prod', 'deploy', '--legacy', outDir], {
  cwd: ROOT,
  stdio: 'inherit',
  env: { ...process.env, CI: 'true' },
});

for (const required of ['dist/server.cjs', 'dist/index.html', 'dist/env-validation.cjs', 'cli.mjs']) {
  if (!existsSync(join(outDir, required))) {
    throw new Error(`pnpm deploy 后缺少 ${required}；请先执行 pnpm build。`);
  }
}

// deploy 只复制 package.json#files 列出的内容。下面这些是运行/运维需要的额外文件。
const extras = [
  '.env.example',
  'LICENSE',
  'scripts/docker-entrypoint.sh',
  'scripts/site-backup.mjs',
  'scripts/site-restore.mjs',
  'scripts/backfill-class-owners.mjs',
];
for (const item of extras) copyIfExists(item, outDir);

const runtimeDir = join(outDir, 'runtime');
mkdirSync(runtimeDir, { recursive: true });
const nodeName = hostPlatform === 'win32' ? 'node.exe' : 'node';
const bundledNode = join(runtimeDir, nodeName);
copyFileSync(process.execPath, bundledNode);
if (hostPlatform !== 'win32') chmodSync(bundledNode, 0o755);
writeFileSync(join(runtimeDir, 'LICENSE'), nodeLicenseText(), 'utf8');

const shLauncher = `#!/bin/sh
set -eu
DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
export OPENLEARN_DATA_DIR="\${OPENLEARN_DATA_DIR:-$DIR/data}"
export OPENLEARN_DB_PATH="\${OPENLEARN_DB_PATH:-$OPENLEARN_DATA_DIR/educational_os.db}"
export OPENLEARN_PLUGINS_DIR="\${OPENLEARN_PLUGINS_DIR:-$OPENLEARN_DATA_DIR/plugins}"
export OPENLEARN_UPLOADS_DIR="\${OPENLEARN_UPLOADS_DIR:-$OPENLEARN_DATA_DIR/uploads}"
mkdir -p "$OPENLEARN_DATA_DIR" "$OPENLEARN_PLUGINS_DIR" "$OPENLEARN_UPLOADS_DIR"
exec "$DIR/runtime/node" "$DIR/dist/server.cjs" "$@"
`;

const cmdLauncher = `@echo off
setlocal
set "DIR=%~dp0"
if "%OPENLEARN_DATA_DIR%"=="" set "OPENLEARN_DATA_DIR=%DIR%data"
if "%OPENLEARN_DB_PATH%"=="" set "OPENLEARN_DB_PATH=%OPENLEARN_DATA_DIR%\\educational_os.db"
if "%OPENLEARN_PLUGINS_DIR%"=="" set "OPENLEARN_PLUGINS_DIR=%OPENLEARN_DATA_DIR%\\plugins"
if "%OPENLEARN_UPLOADS_DIR%"=="" set "OPENLEARN_UPLOADS_DIR=%OPENLEARN_DATA_DIR%\\uploads"
if not exist "%OPENLEARN_DATA_DIR%" mkdir "%OPENLEARN_DATA_DIR%"
if not exist "%OPENLEARN_PLUGINS_DIR%" mkdir "%OPENLEARN_PLUGINS_DIR%"
if not exist "%OPENLEARN_UPLOADS_DIR%" mkdir "%OPENLEARN_UPLOADS_DIR%"
"%DIR%runtime\\node.exe" "%DIR%dist\\server.cjs" %*
endlocal
`;

const cliSh = `#!/bin/sh
set -eu
DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
exec "$DIR/runtime/node" "$DIR/cli.mjs" "$@"
`;

const cliCmd = `@echo off
setlocal
set "DIR=%~dp0"
"%DIR%runtime\\node.exe" "%DIR%cli.mjs" %*
endlocal
`;

if (hostPlatform === 'win32') {
  writeFileSync(join(outDir, 'start.cmd'), cmdLauncher, 'utf8');
  writeFileSync(join(outDir, 'openlearn-next.cmd'), cliCmd, 'utf8');
} else {
  writeFileSync(join(outDir, 'start.sh'), shLauncher, { encoding: 'utf8', mode: 0o755 });
  writeFileSync(join(outDir, 'openlearn-next'), cliSh, { encoding: 'utf8', mode: 0o755 });
  chmodSync(join(outDir, 'start.sh'), 0o755);
  chmodSync(join(outDir, 'openlearn-next'), 0o755);
}

const pkg = JSON.parse(readFileSync(join(outDir, 'package.json'), 'utf8'));
const buildInfo = {
  product: 'openlearn-next',
  version: pkg.version,
  target,
  platform: hostPlatform,
  arch: hostArch,
  node: process.version,
  nodeAbi: process.versions.modules,
  gitSha: gitSha(),
  builtAt: new Date().toISOString(),
  bundledNode: nodeName,
};
writeFileSync(join(outDir, 'build-info.json'), `${JSON.stringify(buildInfo, null, 2)}\n`, 'utf8');

writeFileSync(
  join(outDir, 'DEPLOYMENT.txt'),
  [
    'OpenLearn Next - runtime bundle',
    '',
    `Target: ${target}`,
    `Version: ${pkg.version}`,
    `Bundled Node: ${process.version} (ABI ${process.versions.modules})`,
    '',
    'Start the server:',
    hostPlatform === 'win32' ? '  start.cmd' : '  ./start.sh',
    '',
    'Run CLI commands:',
    hostPlatform === 'win32' ? '  openlearn-next.cmd --help' : '  ./openlearn-next --help',
    '',
    'Required environment variables in production:',
    '  ENCRYPTION_KEY                 32+ byte hex key for encrypted fields',
    '  OPENLEARN_ADMIN_PASSWORD      admin bootstrap password',
    '  OPENLEARN_TEACHER_PASSWORD    teacher bootstrap password',
    '',
    'Optional environment variables:',
    '  PORT (default 9000), OPENLEARN_DATA_DIR, OPENLEARN_DB_PATH,',
    '  OPENLEARN_PLUGINS_DIR, OPENLEARN_UPLOADS_DIR, LOG_DIR, BACKUP_DIR, TRUST_PROXY',
    '',
    'Do not set TRUST_PROXY unless the service is behind a trusted reverse proxy.',
    '',
  ].join('\n'),
  'utf8',
);

console.log(`[stage] verifying bundled runtime: ${bundledNode}`);
execFileSync(bundledNode, ['--version'], { stdio: 'inherit' });
execFileSync(bundledNode, [join(outDir, 'cli.mjs'), '--version'], { cwd: outDir, stdio: 'inherit' });
// better-sqlite3 v12 懒加载原生绑定：require 不算数，必须真的打开一个库。
execFileSync(
  bundledNode,
  [
    '-e',
    "const D = require('better-sqlite3'); const db = new D(':memory:'); db.close(); console.log('better-sqlite3 OK');",
  ],
  { cwd: outDir, stdio: 'inherit' },
);

console.log(`[stage] OK ${basename(outDir)}`);
