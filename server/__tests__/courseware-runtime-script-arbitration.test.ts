import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { kernelContainer } from '../../packages/core/kernel/index.js';
import {
  ICoursewareAdapterRegistryToken,
  ICoursewareRuntimeScriptRegistryToken,
} from '../../packages/core/di/interfaces.js';
import type { CoursewareRuntimeScriptRegistry } from '../../packages/core/di/courseware-runtime-script-registry.js';
import { collectCoursewareAdapterScripts, collectCoursewareRuntimeScripts } from '../routes/shared.js';

/**
 * 采集器仲裁（Issue IL07DM）。
 *
 * 多个插件（或插件与平台原生探针）可能对同一课件都生效。若全部注入，同一份
 * 逐题明细会被重复上报 —— 因此按「作用域具体度」分层：精确课件 > 协议 > 全局，
 * 同层按 priority 升序，首个 `exclusive !== false` 的采集器生效。
 * 通用脚本（`kind: 'generic'`）不受此影响，保持历史行为全部注入。
 */
describe('collectCoursewareRuntimeScripts 采集器仲裁', () => {
  /** 注册表实例：Registry.resolve() 是 async，测试里用同步内省 API 取实例。 */
  const registry = (): CoursewareRuntimeScriptRegistry => {
    const serviceRegistry = kernelContainer.serviceRegistry as unknown as {
      list: () => Array<{ name: string; instance: unknown }>;
    };
    const entries = serviceRegistry.list();
    const hit = entries.find((entry) => entry.name === ICoursewareRuntimeScriptRegistryToken.name);
    return hit!.instance as CoursewareRuntimeScriptRegistry;
  };

  const cwInfo = { id: 'cw-arb', name: 'Arb', uuid: 'uuid-arb' };

  beforeEach(() => {
    registry().clear();
  });

  afterEach(() => {
    registry().clear();
  });

  function register(id: string, extra: Record<string, unknown>) {
    registry().register('test-owner', { id, source: `/* ${id} */`, ...extra });
  }

  it('无任何脚本时完全静默（不产生额外 HTML）', () => {
    expect(collectCoursewareRuntimeScripts(cwInfo)).toEqual({ head: '', bodyEnd: '' });
  });

  it('通用脚本全部注入（历史行为不变）', () => {
    register('monitor-a', { priority: 100 });
    register('monitor-b', { priority: 200 });

    const out = collectCoursewareRuntimeScripts(cwInfo);
    expect(out.bodyEnd).toContain('monitor-a');
    expect(out.bodyEnd).toContain('monitor-b');
  });

  it('同层采集器只保留首个 exclusive 者，其余被跳过', () => {
    register('builtin-probe', { kind: 'answer-probe', priority: 210 });
    register('plugin-probe', { kind: 'answer-probe', priority: 300 });

    const out = collectCoursewareRuntimeScripts(cwInfo);
    expect(out.bodyEnd).toContain('builtin-probe');
    expect(out.bodyEnd).not.toContain('plugin-probe');
  });

  it('更具体的采集器优先于全局兜底（插件可按协议/课件精确接管）', () => {
    register('global-probe', { kind: 'answer-probe', priority: 100 });
    register('protocol-probe', { kind: 'answer-probe', priority: 500, protocols: ['scorm-2004'] });

    // 协议命中：只有更具体的那个生效（即使全局的 priority 更小）
    const scorm = collectCoursewareRuntimeScripts(cwInfo, 'scorm-2004');
    expect(scorm.bodyEnd).toContain('protocol-probe');
    expect(scorm.bodyEnd).not.toContain('global-probe');

    // 协议不命中：退回全局兜底
    const html = collectCoursewareRuntimeScripts(cwInfo, 'html');
    expect(html.bodyEnd).toContain('global-probe');
    expect(html.bodyEnd).not.toContain('protocol-probe');
  });

  it('exclusive: false 的采集器与同层其他采集器共存', () => {
    register('probe-a', {
      kind: 'answer-probe',
      priority: 100,
      probe: { schema: 'openlearn.answer_detail.v1', exclusive: false },
    });
    register('probe-b', { kind: 'answer-probe', priority: 200 });

    const out = collectCoursewareRuntimeScripts(cwInfo);
    expect(out.bodyEnd).toContain('probe-a');
    expect(out.bodyEnd).toContain('probe-b');
  });

  it('includeProbes: false 时只注入通用脚本（白板 srcDoc 等非作答路径）', () => {
    register('monitor', { priority: 100 });
    register('probe', { kind: 'answer-probe', priority: 200 });

    const out = collectCoursewareRuntimeScripts(cwInfo, undefined, { includeProbes: false });
    expect(out.bodyEnd).toContain('monitor');
    expect(out.bodyEnd).not.toContain('probe');
  });

  it('head / body-end 位置被保留', () => {
    register('head-script', { position: 'head', kind: 'generic' });
    register('end-script', { position: 'body-end', kind: 'generic' });

    const out = collectCoursewareRuntimeScripts(cwInfo);
    expect(out.head).toContain('head-script');
    expect(out.bodyEnd).toContain('end-script');
  });
});

/**
 * 协议适配器接管（IL07DM · P3）。
 *
 * 插件一旦为某协议注册适配器，内置适配器就不再注入 —— 两套适配器同时挂 `window.API`
 * 会互相覆盖，行为取决于注入顺序，是最难排查的一类漂移。
 */
describe('collectCoursewareRuntimeScripts / 协议适配器接管', () => {
  const adapterRegistry = () => {
    const serviceRegistry = kernelContainer.serviceRegistry as unknown as {
      list: () => Array<{ name: string; instance: unknown }>;
    };
    const hit = serviceRegistry.list().find((entry) => entry.name === ICoursewareAdapterRegistryToken.name);
    return hit!.instance as {
      register: (owner: string, adapter: unknown) => void;
      clear: (owner?: string) => void;
      list: (protocol?: string) => Array<{ id: string; source: string; owner: string }>;
    };
  };

  const scriptRegistry = () => {
    const serviceRegistry = kernelContainer.serviceRegistry as unknown as {
      list: () => Array<{ name: string; instance: unknown }>;
    };
    const hit = serviceRegistry.list().find((entry) => entry.name === ICoursewareRuntimeScriptRegistryToken.name);
    return hit!.instance as {
      register: (owner: string, script: unknown) => void;
      clear: (owner?: string) => void;
    };
  };

  afterEach(() => {
    adapterRegistry().clear();
    scriptRegistry().clear();
  });

  it('无插件接管时注入内置适配器（SCORM 2004 → API_1484_11）', () => {
    const scripts = collectCoursewareAdapterScripts('scorm-2004');
    expect(scripts).toHaveLength(1);
    expect(scripts[0].source).toContain('API_1484_11');
    expect(scripts[0].position).toBe('head');
  });

  it('插件接管某协议后，内置适配器不再注入（避免两套 API 互相覆盖）', () => {
    adapterRegistry().register('ext-lti', {
      id: 'lti-1p3',
      protocol: 'scorm-2004',
      position: 'head',
      source: '/* ext-lti adapter */',
    });

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const scripts = collectCoursewareAdapterScripts('scorm-2004');
    warn.mockRestore();

    expect(scripts.some((s) => s.source.includes('ext-lti adapter'))).toBe(true);
    expect(scripts.some((s) => s.source.includes('API_1484_11'))).toBe(false);
  });

  it('插件接管只影响它声明的协议（其他协议仍走内置）', () => {
    adapterRegistry().register('ext-lti', {
      id: 'lti-1p3',
      protocol: 'xapi',
      position: 'head',
      source: '/* ext-lti adapter */',
    });

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const scorm = collectCoursewareAdapterScripts('scorm-2004');
    const xapi = collectCoursewareAdapterScripts('xapi');
    warn.mockRestore();

    expect(scorm.some((s) => s.source.includes('API_1484_11'))).toBe(true);
    expect(xapi.some((s) => s.source.includes('ext-lti adapter'))).toBe(true);
  });
});
