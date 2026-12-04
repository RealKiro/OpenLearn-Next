#!/usr/bin/env node
/**
 * 全量 Vitest 统一入口：
 * 1. 用 /tmp 下的全局 flock 串行化不同 worktree 的全量测试；
 * 2. 按当前内存 / 负载给出保守 worker 数，避免多个 Agent 同时把机器压到 Swap；
 * 3. 打印排队与实际执行耗时，避免把 Agent 总任务计时误认为测试耗时。
 *
 * 日常单文件测试仍直接使用 `pnpm vitest run <file>`，不经过这把锁。
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { formatBytes, getResourceSnapshot, parseWorkerCount, resolveWorkerPlan } from './test-resource-policy.mjs';
import { hasExplicitTestTargets, normalizeVitestArgs } from './test-gate-args.mjs';
import { withPnpmHoistedNodePath } from './test-gate-node-path.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const ENTRY = fileURLToPath(import.meta.url);
const LOCK_HELD_FLAG = '--__openlearn-lock-held';
const LOCK_TIMEOUT_EXIT_CODE = 75;
const require = createRequire(import.meta.url);

function defaultLockFile() {
  const uid = typeof process.getuid === 'function' ? process.getuid() : 'shared';
  return path.join(os.tmpdir(), `openlearn-vitest-${uid}.lock`);
}

function lockFile() {
  return path.resolve(process.env.OPENLEARN_TEST_LOCK_FILE || defaultLockFile());
}

function lockOwnerFile(file) {
  return `${file}.owner.json`;
}

function createRunId() {
  return `${Date.now().toString(36)}-${process.pid}-${crypto.randomBytes(3).toString('hex')}`;
}

function formatDuration(ms) {
  return ms >= 60_000 ? `${(ms / 60_000).toFixed(1)} 分钟` : `${(ms / 1000).toFixed(1)} 秒`;
}

function readOwner(file) {
  try {
    const owner = JSON.parse(fs.readFileSync(lockOwnerFile(file), 'utf8'));
    if (!Number.isInteger(owner.pid)) return null;
    let alive = true;
    try {
      process.kill(owner.pid, 0);
    } catch (error) {
      alive = error?.code === 'EPERM';
    }
    return { ...owner, alive };
  } catch {
    return null;
  }
}

function printOwner(file) {
  const owner = readOwner(file);
  if (!owner) {
    console.log('[test-gate] 暂时读不到持锁进程信息；若刚结束，可能是残留的 owner 文件。');
    return;
  }
  const elapsed = Number.isFinite(Date.now() - Date.parse(owner.startedAt))
    ? `，已运行 ${formatDuration(Date.now() - Date.parse(owner.startedAt))}`
    : '';
  console.log(`[test-gate] 当前持锁进程 PID=${owner.pid}${owner.alive ? '' : '（已退出，等待 OS 释放锁）'}${elapsed}`);
  if (owner.cwd) console.log(`[test-gate] worktree: ${owner.cwd}`);
}

function vitestCli() {
  const packageJsonPath = require.resolve('vitest/package.json');
  const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
  const bin = typeof packageJson.bin === 'string' ? packageJson.bin : packageJson.bin?.vitest;
  if (!bin) throw new Error('无法从 vitest/package.json 找到 CLI 入口');
  return path.resolve(path.dirname(packageJsonPath), bin);
}

function runVitest(args) {
  const startedAt = Date.now();
  // 直接启动 vitest.mjs 会跳过 pnpm 的 .bin shim。shim 负责把
  // node_modules/.pnpm/node_modules 放进 NODE_PATH，传递依赖才能被 require 到。
  const child = spawn(process.execPath, [vitestCli(), ...args], {
    cwd: ROOT,
    env: withPnpmHoistedNodePath(process.env, ROOT),
    stdio: 'inherit',
  });

  const forwardSignal = (signal) => {
    if (!child.killed) child.kill(signal);
  };
  process.on('SIGINT', () => forwardSignal('SIGINT'));
  process.on('SIGTERM', () => forwardSignal('SIGTERM'));

  child.on('error', (error) => {
    console.error('[test-gate] 无法启动 Vitest：', error);
    process.exitCode = 1;
  });

  child.on('exit', (code, signal) => {
    const elapsed = Date.now() - startedAt;
    if (signal) {
      console.error(`[test-gate] Vitest 被 ${signal} 终止，实际执行 ${formatDuration(elapsed)}。`);
      process.exitCode = 1;
    } else {
      console.log(
        `[test-gate] Vitest 退出码 ${code ?? 1}，实际执行 ${formatDuration(elapsed)}（不含等待全局锁的时间）。`,
      );
      process.exitCode = code ?? 1;
    }
  });
}

function configureWorkers() {
  const snapshot = getResourceSnapshot();
  const explicit = parseWorkerCount(process.env.VITEST_MAX_FORKS);
  const plan = resolveWorkerPlan(snapshot, { explicit });
  process.env.VITEST_MAX_FORKS = String(plan.workers);

  console.log(
    `[test-gate] workers=${plan.workers}（${plan.source}，当前推荐 ${plan.recommended}）；` +
      `可用内存 ${formatBytes(snapshot.availableMemoryBytes)}；1 分钟负载 ${snapshot.loadAverage1m.toFixed(1)}/${snapshot.cpus} CPU。`,
  );
  for (const reason of plan.pressureReasons) console.warn(`[test-gate] 资源压力：${reason}`);
  for (const warning of plan.warnings) console.warn(`[test-gate] ${warning}`);
  if (plan.workers <= 1) {
    console.log('[test-gate] 已收敛为单 worker；这是为了避免 Swap / worker 响应超时，不是测试用例卡死。');
  }
}

function runInsideLock(args) {
  const ownerPath = lockOwnerFile(lockFile());
  const owner = {
    pid: process.pid,
    cwd: ROOT,
    startedAt: new Date().toISOString(),
    argv: args,
  };
  try {
    fs.writeFileSync(ownerPath, `${JSON.stringify(owner, null, 2)}\n`);
  } catch (error) {
    console.warn('[test-gate] 无法写入锁持有信息（不影响测试）：', error.message);
  }

  configureWorkers();
  process.env.VITEST_RUN_ID ||= createRunId();

  const cleanupOwner = () => {
    try {
      const current = JSON.parse(fs.readFileSync(ownerPath, 'utf8'));
      if (current.pid === process.pid) fs.rmSync(ownerPath, { force: true });
    } catch {
      // owner 文件只是诊断信息，清理失败不影响锁与测试结果。
    }
  };
  process.on('exit', cleanupOwner);
  runVitest(args);
}

function acquireLockAndRun(args) {
  const file = lockFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });

  if (process.env.OPENLEARN_TEST_NO_LOCK === '1') {
    console.warn('[test-gate] OPENLEARN_TEST_NO_LOCK=1：已显式跳过跨 worktree 全局锁。');
    runInsideLock(args);
    return;
  }

  if (process.platform === 'win32') {
    console.warn('[test-gate] Windows 当前使用进程内文件锁回退，不会与其他 worktree 串行；请避免同时跑多组全量测试。');
    runInsideLock(args);
    return;
  }

  const timeoutSeconds = Number(process.env.OPENLEARN_TEST_LOCK_TIMEOUT_SECONDS ?? 1800);
  if (!Number.isFinite(timeoutSeconds) || timeoutSeconds < 0) {
    throw new Error('OPENLEARN_TEST_LOCK_TIMEOUT_SECONDS 必须是非负数字');
  }

  const startedAt = Date.now();
  console.log(`[test-gate] 等待全局测试锁：${file}`);
  printOwner(file);
  const waitingTimer = setInterval(() => {
    // owner 文件只由真正拿到锁的内部进程写入。看到它说明本任务已经获锁，
    // 不能再把当前正在执行的测试误报成“其他 worktree 仍在持锁”。
    const owner = readOwner(file);
    if (owner) {
      clearInterval(waitingTimer);
      console.log(
        `[test-gate] 已获得全局锁（等待 ${formatDuration(Date.now() - startedAt)}），持锁 PID=${owner.pid}。`,
      );
      return;
    }
    console.log(`[test-gate] 已等待 ${formatDuration(Date.now() - startedAt)}，等待其他全量测试释放锁。`);
  }, 30_000);
  waitingTimer.unref();

  const child = spawn(
    'flock',
    [
      '-w',
      String(Math.ceil(timeoutSeconds)),
      '-E',
      String(LOCK_TIMEOUT_EXIT_CODE),
      file,
      process.execPath,
      ENTRY,
      LOCK_HELD_FLAG,
      ...args,
    ],
    { cwd: ROOT, env: process.env, stdio: 'inherit' },
  );

  const forwardSignal = (signal) => {
    if (!child.killed) child.kill(signal);
  };
  process.on('SIGINT', () => forwardSignal('SIGINT'));
  process.on('SIGTERM', () => forwardSignal('SIGTERM'));

  child.on('error', (error) => {
    clearInterval(waitingTimer);
    if (error.code === 'ENOENT') {
      console.error(
        '[test-gate] 找不到 flock。请安装 util-linux（Linux）或在确认没有其他全量测试后设置 OPENLEARN_TEST_NO_LOCK=1。',
      );
    } else {
      console.error('[test-gate] 全局锁启动失败：', error);
    }
    process.exitCode = 1;
  });

  child.on('exit', (code, signal) => {
    clearInterval(waitingTimer);
    if (code === LOCK_TIMEOUT_EXIT_CODE) {
      console.error(
        `[test-gate] 等待全局测试锁超过 ${formatDuration(timeoutSeconds * 1000)}，未启动 Vitest。` +
          '请先结束其他 worktree 的全量测试，或调大 OPENLEARN_TEST_LOCK_TIMEOUT_SECONDS。',
      );
      printOwner(file);
    } else if (!signal) {
      console.log(`[test-gate] 锁与测试总耗时 ${formatDuration(Date.now() - startedAt)}，退出码 ${code ?? 1}。`);
    }
    process.exitCode = code ?? 1;
  });
}

const argv = normalizeVitestArgs(process.argv.slice(2));
if (argv[0] === LOCK_HELD_FLAG) {
  runInsideLock(argv.slice(1));
} else {
  process.env.VITEST_RUN_ID ||= createRunId();
  if (hasExplicitTestTargets(argv)) {
    configureWorkers();
    runVitest(argv);
  } else {
    acquireLockAndRun(argv);
  }
}
