import { describe, expect, it } from 'vitest';
import { ADMIN_MODULE_IDS } from '../admin-module-ids';
import {
  DEFAULT_LAYOUTS,
  ThemeValidationError,
  resolveSafeLayouts,
  validateThemeManifest,
  type ThemePackageManifest,
} from '../theme-spec';

const baseManifest: ThemePackageManifest = {
  schemaVersion: 1,
  id: 'admin-layout-theme',
  name: 'Admin Layout Theme',
  version: '1.0.0',
  tokens: { '--color-primary': '#0f766e' },
};

describe('管理后台声明式结构布局（Phase 3）', () => {
  it('缺省布局包含完整模块顺序、空隐藏列表与两种视角', () => {
    expect(DEFAULT_LAYOUTS.admin.moduleOrder).toEqual(ADMIN_MODULE_IDS);
    expect(DEFAULT_LAYOUTS.admin.hiddenModules).toEqual([]);
    expect(resolveSafeLayouts(null).byView.administrator.admin).toEqual(DEFAULT_LAYOUTS.byView.administrator.admin);
    expect(resolveSafeLayouts({}).byView.teacher.admin).toEqual(DEFAULT_LAYOUTS.byView.teacher.admin);
  });

  it('moduleOrder 接受旧 section id 别名，过滤未知 id，并强制保留受保护模块', () => {
    const resolved = resolveSafeLayouts({
      admin: { moduleOrder: ['users', 'site-settings', 'not-a-module', 'ai_providers'] },
    });
    expect(resolved.admin.moduleOrder.slice(0, 3)).toEqual(['directory', 'site_settings', 'ai_providers']);
    expect(resolved.admin.moduleOrder).toContain('themes');
    expect(resolved.admin.moduleOrder).not.toContain('not-a-module');
  });

  it('hiddenModules / hiddenNavItems 忽略受保护项，groupLabels 按语言解析', () => {
    const resolved = resolveSafeLayouts({
      admin: {
        hiddenModules: ['sqlite', 'directory', 'site_settings', 'themes'],
        hiddenNavItems: ['timetable', 'help', 'admin_directory'],
        groupLabels: { system: { zh: '管理平台', en: 'ADMIN' }, unknown: { zh: 'x' } } as any,
      },
    });
    expect(resolved.admin.hiddenModules).toEqual(['sqlite']);
    expect(resolved.admin.hiddenNavItems).toEqual(['timetable']);
    expect(resolved.admin.groupLabels.system).toEqual({ zh: '管理平台', en: 'ADMIN' });
    expect(resolved.admin.groupLabels).not.toHaveProperty('unknown');
  });

  it('layoutsByView 按视角覆盖 admin，未声明视角回落到基础布局', () => {
    const resolved = resolveSafeLayouts({
      admin: { navStyle: 'tabs', hiddenNavItems: ['courses'] },
      layoutsByView: {
        administrator: { admin: { navStyle: 'sidebar-left', hiddenNavItems: ['timetable'] } },
      },
    });
    expect(resolved.admin.hiddenNavItems).toEqual(['courses']);
    expect(resolved.byView.teacher.admin.hiddenNavItems).toEqual(['courses']);
    expect(resolved.byView.administrator.admin.navStyle).toBe('sidebar-left');
    expect(resolved.byView.administrator.admin.hiddenNavItems).toEqual(['timetable']);
  });

  it('旧主题 sectionOrder 仍逐项生效，新字段缺省', () => {
    const resolved = resolveSafeLayouts({ admin: { sectionOrder: ['users', 'site-settings', 'themes'] } });
    expect(resolved.admin.sectionOrder).toEqual(['users', 'site-settings', 'themes', 'overview', 'diagnostics']);
    expect(resolved.admin.moduleOrder).toEqual(ADMIN_MODULE_IDS);
  });

  it('安装期拒绝未知模块、隐藏受保护模块与隐藏受保护出口', () => {
    const withLayouts = (admin: Record<string, unknown>) => ({ ...baseManifest, layouts: { admin } });
    expect(() =>
      validateThemeManifest(withLayouts({ moduleOrder: ['nope', 'directory', 'site_settings', 'themes'] })),
    ).toThrow(ThemeValidationError);
    expect(() => validateThemeManifest(withLayouts({ hiddenModules: ['directory'] }))).toThrow(/受保护模块/);
    expect(() => validateThemeManifest(withLayouts({ hiddenNavItems: ['help'] }))).toThrow(/受保护出口/);
  });

  it('安装期接受合法的按视角覆盖', () => {
    expect(() =>
      validateThemeManifest({
        ...baseManifest,
        layouts: {
          admin: { moduleOrder: ['directory', 'site_settings', 'themes'] },
          layoutsByView: { administrator: { admin: { hiddenNavItems: ['timetable'] } } },
        },
      }),
    ).not.toThrow();
  });
});
