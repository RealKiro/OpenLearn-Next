import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { getResourceSnapshot, parseWorkerCount, resolveWorkerPlan } from './scripts/test-resource-policy.mjs';

/**
 * Dynamically determine safe concurrency level based on memory and CPU limits.
 * Each worker in JSDOM + Vite environment consumes ~400-600MB. Capping maxForks
 * prevents memory thrashing, GC stalls, and worker IPC timeouts on machines with
 * high core count but constrained memory.
 */
// `pnpm test` 会经过 scripts/run-vitest.mjs，在获取全局锁后注入更保守的
// VITEST_MAX_FORKS。直接运行 `pnpm vitest run <file>` 时复用同一资源策略。
const workerPlan = resolveWorkerPlan(getResourceSnapshot(), {
  explicit: parseWorkerCount(process.env.VITEST_MAX_FORKS),
});
const safeForks = workerPlan.workers;

// 直接调用 Vitest（子集测试 / IDE）时也要保证不同 worktree 的临时目录不共用。
// 全量入口会提前注入 VITEST_RUN_ID；配置只在缺失时生成。
process.env.VITEST_RUN_ID ||= `${Date.now().toString(36)}-${process.pid}-${crypto.randomBytes(3).toString('hex')}`;

/**
 * Resolve an in-repo path relative to this config file (the repo root), so the
 * aliases work on any machine and on CI. Previously these were hard-coded to
 * `/home/wuxf/Develop/openlearnv2/...`, which broke `pnpm test` everywhere else.
 */
const fromRepoRoot = (relativePath: string): string => fileURLToPath(new URL(relativePath, import.meta.url));

export default defineConfig({
  test: {
    pool: 'forks',
    maxWorkers: process.env.VITEST_MAX_FORKS ? parseInt(process.env.VITEST_MAX_FORKS, 10) : safeForks,
    include: [
      // 广覆盖：任何 `__tests__` 下的 *.test.ts(x) 都应被执行。
      //
      // 此前这里是 20 条逐目录白名单，对**当时已存在**的目录覆盖是完整的
      // （实测两种配置都收集 324 个文件）。但它是"新增目录必须手动登记"的
      // 模式：把新测试放进未登记的目录（如 packages/core/ai-capability/__tests__/）
      // 时，测试文件会被静默跳过 —— 写在磁盘上、tsc 能过、CI 全绿，唯独它不跑。
      // 这类盲区没有任何报错，只能靠人发现。
      //
      // 改为通配后，新增子系统目录无需再改本文件。
      'packages/**/__tests__/**/*.test.{ts,tsx}',
      'server/**/__tests__/**/*.test.{ts,tsx}',
      'src/**/__tests__/**/*.test.{ts,tsx}',
      'scripts/**/__tests__/**/*.test.{ts,tsx}',
    ],

    // CHANGELOG[v0.3.21]：lti-provider-plugin.test.ts 引用 v2_plugins/*/*源码、
    // v2_plugins/ 被 .gitignore 排除，新克隆必红。这是预期的（v2 插件是独立仓库），
    // 跳过以避免 CI 失败。本地机器若有 v2_plugins 仓库仍可通过 `pnpm test:l2i` 单独跑。
    exclude: ['**/node_modules/**', 'packages/core/__tests__/lti-provider-plugin.test.ts'],

    environment: 'jsdom',
    setupFiles: ['./vitest.setup.ts'],
    globalSetup: ['./vitest.global-setup.ts'],
    alias: {
      '@openlearn/plugin-sdk': fromRepoRoot('./packages/plugin-sdk/index.ts'),
      '@openlearn/plugin-test-kit': fromRepoRoot('./packages/plugin-test-kit/index.ts'),
    },
    // Kernel integration tests include ZIP plugin seeding which can take >5s
    testTimeout: 60000,
    hookTimeout: 60000,
    fileParallelism: true,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary', 'html'],
      reportOnFailure: true,
      include: [
        'packages/*/src/**/*.{ts,tsx,js,mjs}',
        'packages/core/**/*.{ts,tsx,js,mjs}',
        'packages/plugin-sdk/**/*.{ts,tsx,js,mjs}',
        'packages/plugins/**/*.{ts,tsx,js,mjs}',
        'server/**/*.{ts,tsx,js,mjs}',
        'src/**/*.{ts,tsx,js,mjs}',
        // Issue #232：运维关键路径（备份/恢复/演示数据）纳入覆盖分母，不再 0 覆盖游离于门禁外
        'scripts/db/backup-db.ts',
        'scripts/db/restore-db.ts',
        'scripts/seed-demo-data.ts',
      ],
      exclude: [
        '**/node_modules/**',
        '**/__tests__/**',
        '**/__mocks__/**',
        'e2e/**',
        'dist/**',
        'v2_plugins/**',
        'scripts/**',
      ],
      // 覆盖率阈值：底线（实测水位 −5pp，Issue #232）。
      // 真正的棘轮在 scripts/coverage-ratchet.mjs + coverage-baseline.json ——
      // CI 中实际值低于基线即红；高于基线时应随手上调基线，只升不降。
      thresholds: {
        lines: 57,
        branches: 46,
        functions: 52,
        statements: 55,
      },
    },
  },
});
