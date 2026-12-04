import { describe, it, expect } from 'vitest';
import { CoursewareRuntimeScriptRegistry } from '../courseware-runtime-script-registry.js';

/**
 * 课件运行时脚本注册表（Issue IL07DM）：
 * 协议作用域匹配 + 采集器作用域具体度。
 *
 * 背景：课件 iframe 是 opaque origin，服务端拼接 HTML 是平台唯一能往课件内投递代码的位置。
 * 插件注册的脚本会跑在**每个命中课件的学生 iframe 里**，因此作用域必须精确可控。
 */

function script(id: string, extra: Record<string, unknown> = {}) {
  return { id, source: `/* ${id} */`, ...extra };
}

describe('CoursewareRuntimeScriptRegistry', () => {
  it('无任何作用域限定时是全局脚本，对所有课件生效', () => {
    const registry = new CoursewareRuntimeScriptRegistry();
    registry.register('ext-a', script('global'));

    expect(registry.list({ id: 'cw-1', uuid: 'uuid-1' })).toHaveLength(1);
    expect(registry.list({ id: 'cw-2', uuid: 'uuid-2', protocol: 'scorm-2004' })).toHaveLength(1);
    expect(registry.list()).toHaveLength(1);
  });

  it('protocols 作用域只在协议命中时生效', () => {
    const registry = new CoursewareRuntimeScriptRegistry();
    registry.register('ext-a', script('scorm-only', { protocols: ['scorm-12', 'scorm-2004'] }));

    expect(registry.list({ id: 'cw-1', uuid: 'u-1', protocol: 'scorm-2004' })).toHaveLength(1);
    expect(registry.list({ id: 'cw-1', uuid: 'u-1', protocol: 'scorm-12' })).toHaveLength(1);
    expect(registry.list({ id: 'cw-1', uuid: 'u-1', protocol: 'html' })).toHaveLength(0);
    // 协议未知（白板 srcDoc 等无协议上下文的路径）时带 protocols 的脚本不命中
    expect(registry.list({ id: 'cw-1', uuid: 'u-1' })).toHaveLength(0);
  });

  it('精确课件作用域与协议作用域是「命中任一即生效」', () => {
    const registry = new CoursewareRuntimeScriptRegistry();
    registry.register('ext-a', script('mixed', { coursewareId: 'cw-target', protocols: ['xapi'] }));

    // 命中 coursewareId
    expect(registry.list({ id: 'cw-target', uuid: 'u-1', protocol: 'html' })).toHaveLength(1);
    // 命中 protocol
    expect(registry.list({ id: 'cw-other', uuid: 'u-2', protocol: 'xapi' })).toHaveLength(1);
    // 都不命中
    expect(registry.list({ id: 'cw-other', uuid: 'u-2', protocol: 'html' })).toHaveLength(0);
  });

  it('kind / probe 被归一化，缺省为 generic', () => {
    const registry = new CoursewareRuntimeScriptRegistry();
    registry.register('ext-a', script('plain'));
    registry.register(
      'ext-b',
      script('probe', { kind: 'answer-probe', probe: { schema: 'openlearn.answer_detail.v1' } }),
    );

    const listed = registry.list();
    const plain = listed.find((s) => s.id === 'plain')!;
    const probe = listed.find((s) => s.id === 'probe')!;
    expect(plain.kind).toBe('generic');
    expect(probe.kind).toBe('answer-probe');
    expect(probe.probe?.schema).toBe('openlearn.answer_detail.v1');
  });

  it('probeSpecificity：精确课件 > 协议 > 全局', () => {
    const registry = new CoursewareRuntimeScriptRegistry();
    registry.register('ext-a', script('global', { kind: 'answer-probe' }));
    registry.register('ext-a', script('by-protocol', { kind: 'answer-probe', protocols: ['h5p'] }));
    registry.register('ext-a', script('by-id', { kind: 'answer-probe', coursewareId: 'cw-1' }));
    registry.register('ext-a', script('by-uuid', { kind: 'answer-probe', coursewareUuid: 'u-1' }));

    const scope = { id: 'cw-1', uuid: 'u-1', protocol: 'h5p' as const };
    const byId = (id: string) => registry.list(scope).find((s) => s.id === id)!;
    expect(CoursewareRuntimeScriptRegistry.probeSpecificity(byId('global'))).toBe(1);
    expect(CoursewareRuntimeScriptRegistry.probeSpecificity(byId('by-protocol'))).toBe(2);
    expect(CoursewareRuntimeScriptRegistry.probeSpecificity(byId('by-id'))).toBe(3);
    expect(CoursewareRuntimeScriptRegistry.probeSpecificity(byId('by-uuid'))).toBe(3);
  });

  it('按 owner 清理只影响该 owner（平台探针不会被插件清掉）', () => {
    const registry = new CoursewareRuntimeScriptRegistry();
    registry.register('@openlearn/plugin-builtin', script('answer-detail-probe'));
    registry.register('ext-a', script('ext-probe'));

    registry.clear('ext-a');

    const ids = registry.list().map((s) => s.id);
    expect(ids).toEqual(['answer-detail-probe']);
    expect(registry.listOwners()).toEqual(['@openlearn/plugin-builtin']);
  });

  it('同一 owner 下相同 id 视为覆盖（不产生重复）', () => {
    const registry = new CoursewareRuntimeScriptRegistry();
    registry.register('ext-a', script('same', { priority: 100 }));
    registry.register('ext-a', script('same', { priority: 300 }));

    const listed = registry.list();
    expect(listed).toHaveLength(1);
    expect(listed[0].priority).toBe(300);
  });

  it('不同 owner 可使用相同脚本 id（key 含 owner）', () => {
    const registry = new CoursewareRuntimeScriptRegistry();
    registry.register('ext-a', script('probe'));
    registry.register('ext-b', script('probe'));

    expect(registry.list()).toHaveLength(2);
  });

  it('list 按 priority 升序', () => {
    const registry = new CoursewareRuntimeScriptRegistry();
    registry.register('ext-a', script('late', { priority: 300 }));
    registry.register('ext-a', script('early', { priority: 100 }));
    registry.register('ext-a', script('mid', { priority: 200 }));

    expect(registry.list().map((s) => s.id)).toEqual(['early', 'mid', 'late']);
  });

  it('拒绝缺 owner / id / source 的注册', () => {
    const registry = new CoursewareRuntimeScriptRegistry();
    expect(() => registry.register('', script('x'))).toThrow(/owner/);
    expect(() => registry.register('ext-a', { id: '', source: 'x' })).toThrow(/id/);
    expect(() => registry.register('ext-a', { id: 'x', source: '   ' })).toThrow(/source/);
  });
});
