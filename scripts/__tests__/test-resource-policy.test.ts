/** @vitest-environment node */
import { describe, expect, it } from 'vitest';
import { formatBytes, parseWorkerCount, resolveWorkerPlan } from '../test-resource-policy.mjs';
import { hasExplicitTestTargets, normalizeVitestArgs } from '../test-gate-args.mjs';

const healthy = {
  cpus: 20,
  totalMemoryBytes: 16 * 1024 ** 3,
  availableMemoryBytes: 8 * 1024 ** 3,
  swapTotalBytes: 0,
  swapFreeBytes: 0,
  loadAverage1m: 4,
};

describe('全量测试资源策略', () => {
  it('健康机器最多使用 4 个 worker，且不超过 CPU/内存预算', () => {
    expect(resolveWorkerPlan(healthy)).toMatchObject({ workers: 4, source: 'auto', pressureReasons: [] });
    expect(resolveWorkerPlan({ ...healthy, cpus: 4 })).toMatchObject({ workers: 2 });
    expect(resolveWorkerPlan({ ...healthy, availableMemoryBytes: 2.1 * 1024 ** 3 })).toMatchObject({
      workers: 2,
    });
  });

  it('内存不足、Swap 接近耗尽或负载过高时收敛为单 worker', () => {
    const lowMemory = resolveWorkerPlan({ ...healthy, availableMemoryBytes: 1.5 * 1024 ** 3 });
    expect(lowMemory.workers).toBe(1);
    expect(lowMemory.pressureReasons.join()).toContain('可用内存');

    const lowSwap = resolveWorkerPlan({
      ...healthy,
      swapTotalBytes: 11 * 1024 ** 3,
      swapFreeBytes: 0.5 * 1024 ** 3,
    });
    expect(lowSwap.workers).toBe(1);
    expect(lowSwap.pressureReasons.join()).toContain('Swap');

    const highLoad = resolveWorkerPlan({ ...healthy, loadAverage1m: 40 });
    expect(highLoad.workers).toBe(1);
    expect(highLoad.pressureReasons.join()).toContain('负载');
  });

  it('显式 worker 数优先，但高于推荐值时给出警告', () => {
    const plan = resolveWorkerPlan({ ...healthy, availableMemoryBytes: 1.5 * 1024 ** 3 }, { explicit: 3 });
    expect(plan.workers).toBe(3);
    expect(plan.source).toBe('explicit');
    expect(plan.warnings.join()).toContain('高于当前推荐值');
  });

  it('拒绝 0、负数、小数和非数字 worker 数', () => {
    expect(parseWorkerCount(undefined)).toBeNull();
    expect(parseWorkerCount('')).toBeNull();
    for (const value of ['0', '-1', '1.5', 'abc']) {
      expect(() => parseWorkerCount(value)).toThrow(/正整数/);
    }
    expect(parseWorkerCount('2')).toBe(2);
  });

  it('字节格式化输出可读单位', () => {
    expect(formatBytes(2 * 1024 ** 3)).toBe('2.0 GiB');
    expect(formatBytes(512 * 1024 ** 2)).toBe('512 MiB');
  });
});

describe('Vitest 文件过滤参数识别', () => {
  it('无位置参数、仅 --coverage 或 -t 时仍按全量运行加锁', () => {
    expect(hasExplicitTestTargets(['run'])).toBe(false);
    expect(hasExplicitTestTargets(['run', '--coverage'])).toBe(false);
    expect(hasExplicitTestTargets(['run', '-t', 'Kernel'])).toBe(false);
    expect(hasExplicitTestTargets(['run', '--testNamePattern=Kernel'])).toBe(false);
  });

  it('显式文件、目录或 -- 后的过滤参数跳过全量锁', () => {
    expect(hasExplicitTestTargets(['run', 'server/__tests__/x.test.ts'])).toBe(true);
    expect(hasExplicitTestTargets(['run', 'packages/core/db'])).toBe(true);
    expect(hasExplicitTestTargets(['run', '--', 'x.test.ts'])).toBe(true);
    expect(hasExplicitTestTargets(['run', '--reporter=verbose', 'x.test.ts'])).toBe(true);
    expect(normalizeVitestArgs(['run', '--', 'x.test.ts'])).toEqual(['run', 'x.test.ts']);
  });
});
