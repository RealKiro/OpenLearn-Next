/**
 * Vitest 临时目录命名（Issue：多 worktree 并行测试互相干扰）。
 *
 * SQLite 文件名早已带 worker PID，但 OPENLEARN_DATA_DIR / OPENLEARN_PLUGINS_DIR
 * 曾经只使用 VITEST_POOL_ID。不同 worktree 的同号 pool 会共用 /tmp 下的目录，
 * 残留插件、上传文件和 storage 状态可能跨分支污染。这里统一按
 * 「测试运行 ID + pool + 当前进程 PID」隔离。
 */

import path from 'node:path';

const TEST_RUN_ROOT = 'openlearn-test-runs';

/** 将外部传入的 run id 收敛为单一路径段，禁止 `../` 逃逸测试根目录。 */
export function sanitizeTestRunId(value: string): string {
  const sanitized = value.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  if (!sanitized || /^\.+$/.test(sanitized)) return 'invalid-run-id';
  return sanitized;
}

export interface TestWorkerDirOptions {
  tmpDir: string;
  runId: string;
  poolId: string | number;
  pid: number;
}

/** 返回某个测试 worker 的专属目录；data / plugins 是其子目录。 */
export function getTestWorkerDir(options: TestWorkerDirOptions): string {
  const pool = String(options.poolId).replace(/[^a-zA-Z0-9_-]/g, '_') || 'unknown';
  return path.join(options.tmpDir, TEST_RUN_ROOT, sanitizeTestRunId(options.runId), `worker-${pool}-${options.pid}`);
}

export function getTestDataDir(options: TestWorkerDirOptions): string {
  return path.join(getTestWorkerDir(options), 'data');
}

export function getTestPluginsDir(options: TestWorkerDirOptions): string {
  return path.join(getTestWorkerDir(options), 'plugins');
}
