import { describe, it, expect } from 'vitest';
import { CoursewareAdapterRegistry } from '../courseware-adapter-registry.js';

/**
 * 课件协议适配器注册表（Issue IL07DM · P3）。
 *
 * 协议适配器会**替代**平台内置适配器注入课件 iframe —— 成绩与完成态都经由它上报，
 * 所以这里的归属与优先级语义必须钉死。
 */
describe('CoursewareAdapterRegistry', () => {
  const adapter = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    protocol: 'scorm-2004' as const,
    position: 'head' as const,
    source: `/* ${id} */`,
    ...extra,
  });

  it('注册 / 按协议列出 / 按 owner 清理', () => {
    const registry = new CoursewareAdapterRegistry();
    registry.register('ext-lti', adapter('lti', { protocol: 'xapi' }));
    registry.register('ext-aicc', adapter('aicc', { protocol: 'scorm-12' }));

    expect(registry.list()).toHaveLength(2);
    expect(registry.list('xapi').map((a) => a.id)).toEqual(['lti']);
    expect(registry.list('h5p')).toEqual([]);
    expect(registry.hasProtocol('xapi')).toBe(true);
    expect(registry.hasProtocol('h5p')).toBe(false);

    registry.clear('ext-lti');
    expect(registry.list().map((a) => a.id)).toEqual(['aicc']);
    expect(registry.listOwners()).toEqual(['ext-aicc']);
  });

  it('同一协议多插件按 priority 升序（顺序稳定，不随注册顺序波动）', () => {
    const registry = new CoursewareAdapterRegistry();
    registry.register('ext-b', adapter('b', { priority: 300 }));
    registry.register('ext-a', adapter('a', { priority: 100 }));
    registry.register('ext-c', adapter('c', { priority: 200 }));

    expect(registry.list('scorm-2004').map((a) => a.id)).toEqual(['a', 'c', 'b']);
  });

  it('get 按 owner + id 精确命中，跨 owner 同名 id 不串', () => {
    const registry = new CoursewareAdapterRegistry();
    registry.register('ext-a', adapter('probe'));
    registry.register('ext-b', adapter('probe'));

    expect(registry.get('ext-a', 'probe')?.owner).toBe('ext-a');
    expect(registry.get('ext-b', 'probe')?.owner).toBe('ext-b');
    expect(registry.get('ext-c', 'probe')).toBeNull();
    expect(registry.get('', 'probe')).toBeNull();
  });

  it('同一 owner 相同 id 视为覆盖（重装不产生重复）', () => {
    const registry = new CoursewareAdapterRegistry();
    registry.register('ext-a', adapter('same', { priority: 100 }));
    registry.register('ext-a', adapter('same', { priority: 500 }));

    const listed = registry.list('scorm-2004');
    expect(listed).toHaveLength(1);
    expect(listed[0].priority).toBe(500);
  });

  it('position 缺省为 head（适配器必须先于课件自身脚本安装 window.API）', () => {
    const registry = new CoursewareAdapterRegistry();
    registry.register('ext-a', { id: 'x', protocol: 'scorm-12', source: '/* x */' });
    expect(registry.list('scorm-12')[0].position).toBe('head');
  });

  it('拒绝缺 owner / id / source / protocol 的注册', () => {
    const registry = new CoursewareAdapterRegistry();
    expect(() => registry.register('', adapter('x'))).toThrow(/owner/);
    expect(() => registry.register('ext-a', { ...adapter(''), id: '' })).toThrow(/id/);
    expect(() => registry.register('ext-a', { ...adapter('x'), source: '  ' })).toThrow(/source/);
    expect(() =>
      registry.register('ext-a', { ...adapter('x'), protocol: undefined as unknown as 'scorm-2004' }),
    ).toThrow(/protocol/);
  });

  it('unregister 只能注销自己名下的适配器', () => {
    const registry = new CoursewareAdapterRegistry();
    registry.register('ext-a', adapter('x'));

    expect(registry.unregister('ext-b', 'x')).toBe(false);
    expect(registry.unregister('ext-a', 'x')).toBe(true);
    expect(registry.list()).toEqual([]);
  });
});
