import { describe, expect, it } from 'vitest';
import { DEFAULT_LAYOUTS, ThemeValidationError, resolveSafeLayouts, validateThemeManifest } from '../theme-spec';

const baseManifest = {
  schemaVersion: 1,
  id: 'whiteboard-layout-theme',
  name: 'Whiteboard Layout Theme',
  version: '1.0.0',
  tokens: { '--color-primary': '#0f766e' },
};

function withLayouts(layouts: Record<string, unknown>) {
  return { ...baseManifest, layouts };
}

describe('layouts.whiteboard：声明式白板容器布局', () => {
  it('缺省值必须与新增该键之前完全一致（顶栏 / 顶部分页 / 浮层大纲 / 右侧属性栏 / 网格与缩略图开启）', () => {
    expect(DEFAULT_LAYOUTS.whiteboard).toEqual({
      toolbarPosition: 'top',
      pageBarPosition: 'top',
      outlineDrawer: 'overlay',
      propertyPanel: 'side',
      showGrid: true,
      showMinimap: true,
    });
    expect(resolveSafeLayouts(null).whiteboard).toEqual(DEFAULT_LAYOUTS.whiteboard);
    expect(resolveSafeLayouts({}).whiteboard).toEqual(DEFAULT_LAYOUTS.whiteboard);
  });

  it('接受白名单内的全部合法取值', () => {
    const resolved = resolveSafeLayouts({
      whiteboard: {
        toolbarPosition: 'floating',
        pageBarPosition: 'bottom',
        outlineDrawer: 'docked',
        propertyPanel: 'bottom',
        showGrid: false,
        showMinimap: false,
      },
    });

    expect(resolved.whiteboard).toEqual({
      toolbarPosition: 'floating',
      pageBarPosition: 'bottom',
      outlineDrawer: 'docked',
      propertyPanel: 'bottom',
      showGrid: false,
      showMinimap: false,
    });
    expect(resolveSafeLayouts({ whiteboard: { toolbarPosition: 'left' } }).whiteboard.toolbarPosition).toBe('left');
    expect(resolveSafeLayouts({ whiteboard: { pageBarPosition: 'hidden' } }).whiteboard.pageBarPosition).toBe('hidden');
    expect(resolveSafeLayouts({ whiteboard: { propertyPanel: 'hidden' } }).whiteboard.propertyPanel).toBe('hidden');
  });

  it('非法枚举与非布尔值回退到缺省值，不抛错（运行时防御）', () => {
    const resolved = resolveSafeLayouts({
      whiteboard: {
        toolbarPosition: 'right' as never,
        pageBarPosition: 'middle' as never,
        outlineDrawer: 'modal' as never,
        propertyPanel: 'left' as never,
        showGrid: 'false' as never,
        showMinimap: 0 as never,
      },
    });

    expect(resolved.whiteboard).toEqual(DEFAULT_LAYOUTS.whiteboard);
  });

  it('清单校验拒绝未知枚举与非布尔值', () => {
    expect(() => validateThemeManifest(withLayouts({ whiteboard: { toolbarPosition: 'right' } }))).toThrowError(
      ThemeValidationError,
    );
    expect(() => validateThemeManifest(withLayouts({ whiteboard: { toolbarPosition: 'right' } }))).toThrowError(
      /toolbarPosition/,
    );
    expect(() => validateThemeManifest(withLayouts({ whiteboard: { showGrid: 'yes' } }))).toThrowError(/showGrid/);
    expect(() => validateThemeManifest(withLayouts({ whiteboard: { showMinimap: 1 } }))).toThrowError(/showMinimap/);
  });

  it('清单校验拒绝非对象 whiteboard 与未知字段（拼写错误不得静默忽略）', () => {
    expect(() => validateThemeManifest(withLayouts({ whiteboard: 'left' }))).toThrowError(/必须是对象/);
    expect(() => validateThemeManifest(withLayouts({ whiteboard: ['left'] }))).toThrowError(/必须是对象/);
    expect(() => validateThemeManifest(withLayouts({ whiteboard: null }))).toThrowError(/必须是对象/);
    expect(() => validateThemeManifest(withLayouts({ whiteboard: { toolbarPostion: 'left' } }))).toThrowError(
      /未知字段 "toolbarPostion"/,
    );
  });

  it('缺省布局的全部字段都必须被校验器放行（字段清单随 DEFAULT_LAYOUTS 同步）', () => {
    expect(() => validateThemeManifest(withLayouts({ whiteboard: { ...DEFAULT_LAYOUTS.whiteboard } }))).not.toThrow();
  });

  it('合法白板布局通过校验并原样保留在清单中', () => {
    const manifest = validateThemeManifest(
      withLayouts({
        whiteboard: {
          toolbarPosition: 'left',
          pageBarPosition: 'hidden',
          outlineDrawer: 'docked',
          propertyPanel: 'hidden',
          showGrid: false,
          showMinimap: false,
        },
      }),
    );

    expect(manifest.layouts?.whiteboard).toEqual({
      toolbarPosition: 'left',
      pageBarPosition: 'hidden',
      outlineDrawer: 'docked',
      propertyPanel: 'hidden',
      showGrid: false,
      showMinimap: false,
    });
  });
});
