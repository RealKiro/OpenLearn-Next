/**
 * Issue IL0HAI：插件平台版本适配范围的单一判定实现。
 *
 * 这些用例锁定「判定语义」本身 —— 安装、启用、热重载、重启恢复四条路径
 * 都委托到这里，所以这里的边界一旦漂移，四条路径会一起错。
 */
import { describe, it, expect } from 'vitest';
import {
  assertPlatformCompatibility,
  evaluateManifestPlatformCompatibility,
  evaluatePlatformCompatibility,
  extractEngineRange,
} from '../platform-compat.js';
import { PlatformIncompatibleError } from '../errors.js';

describe('evaluatePlatformCompatibility', () => {
  it('未声明区间时返回 undeclared 与 compatible=null（不等于兼容）', () => {
    for (const range of [null, undefined, '', '   ']) {
      const verdict = evaluatePlatformCompatibility(range, '0.8.1');
      expect(verdict.declared, String(range)).toBe(false);
      expect(verdict.compatible).toBeNull();
      expect(verdict.reason).toBe('undeclared');
      expect(verdict.range).toBeNull();
    }
  });

  it('声明的区间满足当前平台版本时判为兼容', () => {
    const verdict = evaluatePlatformCompatibility('>=0.2.5', '0.8.1');
    expect(verdict).toMatchObject({
      declared: true,
      range: '>=0.2.5',
      platformVersion: '0.8.1',
      compatible: true,
    });
    expect(verdict.reason).toBeUndefined();
  });

  it('声明的区间不满足当前平台版本时判为不兼容', () => {
    const verdict = evaluatePlatformCompatibility('>=99.0.0', '0.8.1');
    expect(verdict.compatible).toBe(false);
    expect(verdict.reason).toBe('incompatible');
    // 说明文本要同时带区间与平台版本，便于运维定位
    expect(verdict.message).toContain('>=99.0.0');
    expect(verdict.message).toContain('0.8.1');
  });

  it('零主版本语义不放宽：^0.2.9 在 0.3.0 上判为不兼容', () => {
    // SemVer 里 ^0.2.9 等价于 >=0.2.9 <0.3.0 —— 这正是文档提醒插件作者
    // 「别写 ^0.x」的原因，判定必须与 semver 一致，不能自行放宽。
    expect(evaluatePlatformCompatibility('^0.2.9', '0.2.9').compatible).toBe(true);
    expect(evaluatePlatformCompatibility('^0.2.9', '0.3.0').compatible).toBe(false);
  });

  it('非法区间 fail-closed，并标记为 invalid-range', () => {
    const verdict = evaluatePlatformCompatibility('not a range', '0.8.1');
    expect(verdict.declared).toBe(true);
    expect(verdict.compatible).toBe(false);
    expect(verdict.reason).toBe('invalid-range');
  });

  it('平台版本无法解析时 fail-closed，并标记为 invalid-platform-version', () => {
    const verdict = evaluatePlatformCompatibility('>=0.1.0', 'garbage!!');
    expect(verdict.compatible).toBe(false);
    expect(verdict.reason).toBe('invalid-platform-version');
  });

  it('平台版本带 v 前缀时按 semver 规范归一后再比较', () => {
    expect(evaluatePlatformCompatibility('>=0.8.0', 'v0.8.1').compatible).toBe(true);
  });

  it('区间首尾空白被裁剪后再判定', () => {
    const verdict = evaluatePlatformCompatibility('  >=0.8.0  ', '0.8.1');
    expect(verdict.range).toBe('>=0.8.0');
    expect(verdict.compatible).toBe(true);
  });
});

describe('evaluateManifestPlatformCompatibility', () => {
  it('manifest 没有 engines 时按未声明处理', () => {
    const verdict = evaluateManifestPlatformCompatibility({ id: 'x', version: '1.0.0' }, '0.8.1');
    expect(verdict.declared).toBe(false);
    expect(verdict.compatible).toBeNull();
  });

  it('engines 存在但没有 openlearn 键时按未声明处理', () => {
    const verdict = evaluateManifestPlatformCompatibility({ engines: { node: '>=18' } }, '0.8.1');
    expect(verdict.declared).toBe(false);
    expect(verdict.compatible).toBeNull();
  });

  it('openlearn 为非字符串时 fail-closed 为 invalid-range', () => {
    const verdict = evaluateManifestPlatformCompatibility({ engines: { openlearn: 42 } }, '0.8.1');
    expect(verdict.declared).toBe(true);
    expect(verdict.compatible).toBe(false);
    expect(verdict.reason).toBe('invalid-range');
  });

  it('manifest 为 null / undefined 时按未声明处理，不抛错', () => {
    expect(evaluateManifestPlatformCompatibility(null, '0.8.1').compatible).toBeNull();
    expect(evaluateManifestPlatformCompatibility(undefined, '0.8.1').compatible).toBeNull();
  });
});

describe('assertPlatformCompatibility', () => {
  it('未声明时不抛错（兼容存量第三方包）', () => {
    expect(() => assertPlatformCompatibility({ id: 'legacy' }, 'legacy', '0.8.1')).not.toThrow();
  });

  it('兼容时不抛错并返回判定结论', () => {
    const verdict = assertPlatformCompatibility({ engines: { openlearn: '>=0.2.5' } }, 'ok-plugin', '0.8.1');
    expect(verdict.compatible).toBe(true);
  });

  it('不兼容时抛 PlatformIncompatibleError，并携带错误码与上下文', () => {
    try {
      assertPlatformCompatibility({ engines: { openlearn: '>=99.0.0' } }, 'future-plugin', '0.8.1');
      expect.unreachable('应当抛错');
    } catch (err) {
      expect(err).toBeInstanceOf(PlatformIncompatibleError);
      const e = err as PlatformIncompatibleError;
      expect(e.code).toBe('PLUGIN_ENGINE_INCOMPATIBLE');
      // 4xx：sendSafeError 只对 4xx 透传 code，且这是「请求不满足前置条件」而非服务故障
      expect(e.status).toBe(400);
      expect(e.pluginId).toBe('future-plugin');
      expect(e.requiredRange).toBe('>=99.0.0');
      expect(e.actualVersion).toBe('0.8.1');
      // 消息文本保持与旧实现一致的措辞，既有断言与运维习惯不变
      expect(e.message).toContain('requires OpenLearn >=99.0.0');
      expect(e.message).toContain('but host is running 0.8.1');
    }
  });
});

describe('extractEngineRange', () => {
  it('取出声明的区间原文，未声明返回 null', () => {
    expect(extractEngineRange({ engines: { openlearn: '>=0.7.0' } })).toBe('>=0.7.0');
    expect(extractEngineRange({ engines: {} })).toBeNull();
    expect(extractEngineRange({})).toBeNull();
  });
});
