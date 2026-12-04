/** @vitest-environment node */
import { describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../run-vitest.mjs', import.meta.url));

/**
 * 用 `node -e` 占住同一把 flock，再启动测试入口的 --version。
 * --version 不会执行测试，但会经过全局锁，足以验证排队行为。
 */
describe.skipIf(process.platform === 'win32')('全量测试全局锁', () => {
  it('锁被占用时等待，释放后执行并透传 --version 退出码', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openlearn-test-lock-'));
    const lockFile = path.join(dir, 'vitest.lock');
    let holder: ChildProcess | undefined;

    try {
      holder = spawn('flock', [lockFile, process.execPath, '-e', 'setTimeout(() => process.exit(0), 700)'], {
        stdio: 'ignore',
      });
      const holderExit = new Promise<number | null>((resolve, reject) => {
        holder!.once('error', reject);
        holder!.once('exit', resolve);
      });

      await new Promise<void>((resolve, reject) => {
        holder!.once('spawn', () => resolve());
        holder!.once('error', reject);
      });
      // 给 holder 一点时间完成加锁，避免两个进程同时争抢时测试意图不稳定。
      await new Promise((resolve) => setTimeout(resolve, 150));

      const startedAt = Date.now();
      const result = await new Promise<{ code: number | null; output: string }>((resolve, reject) => {
        const child = spawn(process.execPath, [script, '--version'], {
          env: {
            ...process.env,
            OPENLEARN_TEST_LOCK_FILE: lockFile,
            OPENLEARN_TEST_LOCK_TIMEOUT_SECONDS: '10',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let output = '';
        child.stdout.on('data', (chunk) => (output += String(chunk)));
        child.stderr.on('data', (chunk) => (output += String(chunk)));
        child.on('error', reject);
        child.on('exit', (code) => resolve({ code, output }));
      });

      expect(result.code, result.output).toBe(0);
      expect(Date.now() - startedAt).toBeGreaterThanOrEqual(500);
      expect(result.output).toContain('等待全局测试锁');
      expect(result.output).toMatch(/vitest\/\d+\.\d+\.\d+/);
      expect(fs.existsSync(`${lockFile}.owner.json`)).toBe(false);

      await holderExit;
    } finally {
      if (holder && holder.exitCode === null && holder.signalCode === null) holder.kill('SIGKILL');
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 20_000);
});
