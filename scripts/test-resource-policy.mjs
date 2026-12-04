import fs from 'node:fs';
import os from 'node:os';

const GIB = 1024 ** 3;
/** JSDOM + Vite worker 的保守预算；vitest.config.ts 旧实现使用 0.6 GiB。 */
const MEMORY_PER_WORKER_BYTES = 0.75 * GIB;
const MAX_AUTO_WORKERS = 4;
const LOW_MEMORY_BYTES = 2 * GIB;
const HIGH_LOAD_FACTOR = 1.25;
const LOW_SWAP_FREE_RATIO = 0.1;

/** 读取 Linux 的 MemAvailable / Swap 数据；其他平台回退到 os.freemem。 */
export function getResourceSnapshot() {
  /** @type {Record<string, number>} */
  const memInfo = {};
  try {
    for (const line of fs.readFileSync('/proc/meminfo', 'utf8').split('\n')) {
      const match = /^([A-Za-z0-9_]+):\s+(\d+)\s+kB$/.exec(line);
      if (match) memInfo[match[1]] = Number(match[2]) * 1024;
    }
  } catch {
    // macOS / Windows 没有 /proc/meminfo，使用下面的可移植回退。
  }

  return {
    cpus: os.cpus().length,
    totalMemoryBytes: os.totalmem(),
    availableMemoryBytes: memInfo.MemAvailable ?? os.freemem(),
    swapTotalBytes: memInfo.SwapTotal ?? 0,
    swapFreeBytes: memInfo.SwapFree ?? 0,
    loadAverage1m: os.loadavg()[0] ?? 0,
  };
}

/**
 * 解析用户显式指定的 VITEST_MAX_FORKS。
 * @param {string | number | undefined | null} value
 */
export function parseWorkerCount(value) {
  if (value === undefined || value === null || value === '') return null;
  const count = Number(value);
  if (!Number.isInteger(count) || count < 1) {
    throw new Error(`VITEST_MAX_FORKS 必须是正整数，收到：${JSON.stringify(value)}`);
  }
  return count;
}

/**
 * 根据当前机器压力决定 worker 数。
 *
 * 每个 Vitest 进程只能看到自己的配置，因此这里的自动值只负责降低自身占用；
 * 跨 worktree 的全量串行由 test-gate-lock 负责。显式 VITEST_MAX_FORKS 永远优先，
 * 即使它高于推荐值，也只打印警告，不擅自改变调用方意图。
 *
 * @param {ReturnType<typeof getResourceSnapshot>} snapshot
 * @param {{ explicit?: number | null }} [options]
 */
export function resolveWorkerPlan(snapshot, options = {}) {
  const cpus = Math.max(1, snapshot.cpus);
  const availableMemoryBytes = Math.max(0, snapshot.availableMemoryBytes);
  const cpuCap = Math.max(1, Math.ceil(cpus / 2));
  const memoryCap = Math.max(1, Math.floor(availableMemoryBytes / MEMORY_PER_WORKER_BYTES));
  const recommended = Math.min(MAX_AUTO_WORKERS, cpuCap, memoryCap);
  const pressureReasons = [];

  if (availableMemoryBytes < LOW_MEMORY_BYTES) {
    pressureReasons.push(`可用内存低于 ${formatBytes(LOW_MEMORY_BYTES)}`);
  }

  if (snapshot.swapTotalBytes >= GIB && snapshot.swapFreeBytes / snapshot.swapTotalBytes < LOW_SWAP_FREE_RATIO) {
    pressureReasons.push('Swap 剩余不足 10%');
  }

  if (snapshot.loadAverage1m > cpus * HIGH_LOAD_FACTOR) {
    pressureReasons.push(`1 分钟负载 ${snapshot.loadAverage1m.toFixed(1)} 已超过 CPU 数的 1.25 倍`);
  }

  const explicit = options.explicit ?? null;
  if (explicit !== null) {
    return {
      workers: explicit,
      source: /** @type {const} */ ('explicit'),
      recommended,
      pressureReasons,
      warnings: explicit > recommended ? [`显式 worker 数 ${explicit} 高于当前推荐值 ${recommended}`] : [],
    };
  }

  const workers = pressureReasons.length > 0 ? 1 : recommended;
  return {
    workers,
    source: /** @type {const} */ ('auto'),
    recommended,
    pressureReasons,
    warnings: [],
  };
}

/** @param {number} bytes */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return 'unknown';
  if (bytes >= GIB) return `${(bytes / GIB).toFixed(1)} GiB`;
  return `${Math.max(0, Math.round(bytes / 1024 ** 2))} MiB`;
}
