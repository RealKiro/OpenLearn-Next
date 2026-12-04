import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sanitizeTestRunId } from './packages/core/db/test-run-paths.js';

/**
 * 整轮 Vitest 结束后清理本次 run 的 data/plugins 目录。
 *
 * worker 常被 SIGTERM 结束，进程自身的 `exit` 监听器不保证执行；放在 globalSetup
 * teardown 可以在所有 worker 关闭后统一回收。SQLite 文件仍由 test-db-files 的
 * 死进程回收机制处理，这里不删除数据库目录。
 */
export default function setup() {
  const runId = process.env.VITEST_RUN_ID;
  return () => {
    if (!runId) return;
    const runDir = path.join(os.tmpdir(), 'openlearn-test-runs', sanitizeTestRunId(runId));
    try {
      fs.rmSync(runDir, { recursive: true, force: true });
    } catch (error) {
      console.warn(`[vitest.global-setup] 清理临时测试目录失败（不影响测试结果）：${String(error)}`);
    }
  };
}
