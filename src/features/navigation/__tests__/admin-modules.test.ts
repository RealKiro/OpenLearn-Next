import { describe, it, expect } from 'vitest';
import { BUILTIN_ADMIN_MODULES, resolveAdminModules } from '../admin-modules';
import type { NavItemContribution } from '../navigation-registry';

const adminEntry = (overrides: Partial<NavItemContribution> = {}): NavItemContribution => ({
  id: 'ext_reports',
  label: '报表中心',
  labelEn: 'Reports',
  group: 'admin',
  tab: 'ignored',
  pluginId: 'ext-demo',
  ...overrides,
});

describe('管理后台模块注册表（Phase 2）', () => {
  it('内置模块来自 Phase 0 契约账本', () => {
    expect(BUILTIN_ADMIN_MODULES.map((m) => m.id)).toEqual([
      'directory',
      'ai_providers',
      'sqlite',
      'site_settings',
      'courseware_policy',
      'courseware_diagnostics',
      'themes',
    ]);
    expect(BUILTIN_ADMIN_MODULES.find((m) => m.id === 'themes')?.kind).toBe('action');
    expect(resolveAdminModules()).toEqual(BUILTIN_ADMIN_MODULES);
  });

  it('插件 admin 组贡献追加为插件模块，tab 与 admin.tab 面板通道对齐', () => {
    const modules = resolveAdminModules([adminEntry({ position: 5 })]);
    expect(modules.find((m) => m.id === 'ext_reports')).toMatchObject({
      kind: 'plugin',
      tab: 'plugin:ext-demo/ext_reports',
      label: { zh: '报表中心', en: 'Reports' },
      pluginIcon: undefined,
    });
  });

  it('非 admin 组贡献不进入管理后台', () => {
    expect(resolveAdminModules([adminEntry({ group: 'extensions' })])).toEqual(BUILTIN_ADMIN_MODULES);
  });

  it('hide / replaces 生效但保护清单不可越界', () => {
    const hidden = resolveAdminModules([adminEntry({ hide: ['ai_providers', 'site_settings', 'themes'] })]);
    expect(hidden.some((m) => m.id === 'ai_providers')).toBe(false);
    expect(hidden.some((m) => m.id === 'site_settings')).toBe(true);
    expect(hidden.some((m) => m.id === 'themes')).toBe(true);

    const replaced = resolveAdminModules([adminEntry({ replaces: 'ai_providers', group: 'admin' })]);
    expect(replaced.some((m) => m.id === 'ai_providers')).toBe(false);
    expect(replaced.some((m) => m.id === 'ext_reports')).toBe(true);
  });

  it('多个插件模块按 position 排序且同 id 先到先得', () => {
    const modules = resolveAdminModules([
      adminEntry({ id: 'late', position: 50 }),
      adminEntry({ id: 'early', position: 1 }),
      adminEntry({ id: 'early', label: '重复', position: 2 }),
    ]);
    const pluginIds = modules.filter((m) => m.kind === 'plugin').map((m) => m.id);
    expect(pluginIds).toEqual(['early', 'late']);
  });
});
