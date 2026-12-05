// @vitest-environment jsdom
/**
 * Issue IL0HAI：已安装插件卡片展示「适配平台版本」并在超范围时给醒目警告。
 *
 * 判定结论由服务端下发（`platformCompat`），前端只负责呈现 ——
 * 所以夹具直接构造 verdict，不模拟 semver。
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import { PluginStorePanel } from '../plugin-center/sub-views/PluginStorePanel';

afterEach(() => cleanup());

function renderPanel(plugin: Record<string, unknown>) {
  return render(
    <PluginStorePanel
      plugins={[plugin as never]}
      lang="zh"
      marketMap={new Map()}
      checkingUpdateId={null}
      oneClickUpdatingId={null}
      handleCheckUpdate={vi.fn()}
      handleOneClickUpdate={vi.fn()}
      setChangelogModalPlugin={vi.fn()}
      setSettingsPlugin={vi.fn()}
      setUpdateTargetPluginId={vi.fn()}
      updateFileInputRef={{ current: null }}
      onToggle={vi.fn()}
      onDelete={vi.fn()}
    />,
  );
}

const basePlugin = {
  id: 'ext-compat',
  name: '兼容性示例',
  status: 'active',
  created_at: Date.now(),
  manifest: JSON.stringify({
    id: 'ext-compat',
    name: '兼容性示例',
    version: '1.0.0',
    description: '演示适配范围展示',
  }),
};

describe('PluginStorePanel · 平台版本适配', () => {
  it('兼容时在徽标行展示声明的区间', () => {
    renderPanel({
      ...basePlugin,
      platformCompat: {
        declared: true,
        range: '>=0.8.0',
        platformVersion: '0.8.1',
        compatible: true,
      },
    });

    const badge = screen.getByTestId('platform-compat-badge');
    expect(badge.getAttribute('data-compat-state')).toBe('ok');
    expect(badge.textContent).toContain('>=0.8.0');
    // 兼容时不出现警告横幅
    expect(screen.queryByTestId('platform-compat-banner')).toBeNull();
  });

  it('超范围时徽标为 error 且出现 role="alert" 横幅', () => {
    renderPanel({
      ...basePlugin,
      platformCompat: {
        declared: true,
        range: '>=99.0.0',
        platformVersion: '0.8.1',
        compatible: false,
        reason: 'incompatible',
      },
    });

    expect(screen.getByTestId('platform-compat-badge').getAttribute('data-compat-state')).toBe('error');
    const banner = screen.getByRole('alert');
    expect(banner.textContent).toContain('>=99.0.0');
    expect(banner.textContent).toContain('0.8.1');
  });

  it('未声明时给出中性提示，不误报为不兼容', () => {
    renderPanel({
      ...basePlugin,
      platformCompat: {
        declared: false,
        range: null,
        platformVersion: '0.8.1',
        compatible: null,
        reason: 'undeclared',
      },
    });

    const badge = screen.getByTestId('platform-compat-badge');
    expect(badge.getAttribute('data-compat-state')).toBe('warn');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('服务端没给结论时不渲染任何兼容性元素（不猜测）', () => {
    renderPanel(basePlugin);
    expect(screen.queryByTestId('platform-compat-badge')).toBeNull();
    expect(screen.queryByTestId('platform-compat-banner')).toBeNull();
  });
});
