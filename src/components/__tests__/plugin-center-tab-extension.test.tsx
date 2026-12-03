import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { PluginCenter } from '../PluginCenter';
import type { PluginCenterProps } from '../plugin-center/types';
import { PluginHostProvider } from '../../plugin-host/plugin-host-context';
import { FrontendPluginHost } from '../../plugin-host/plugin-host';
import { usePluginHostStore } from '../../plugin-host/plugin-host-store';
import type { PluginCenterTabSlotProps } from '../../plugin-host/types';

function createLazyComponent<P>(Component: React.ComponentType<P>) {
  const factory = () => Promise.resolve({ default: Component });
  (factory as unknown as { __isLazyFactory?: boolean }).__isLazyFactory = true;
  return factory;
}

function buildProps(overrides: Record<string, unknown> = {}): PluginCenterProps {
  const noop = vi.fn();
  return {
    plugins: [],
    lang: 'zh',
    isAdmin: true,
    storeTab: 'store',
    setStoreTab: noop,
    pluginCode: '',
    setPluginCode: noop,
    installingPlugin: false,
    onInstall: noop,
    onZipUpload: noop,
    onToggle: noop,
    onDelete: noop,
    ...overrides,
  } as unknown as PluginCenterProps;
}

describe('插件中心自定义子标签页（plugin.center.tab）', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    usePluginHostStore.setState({ extensionPoints: new Map(), activePlugins: [] });
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, market: [], plugins: [] }),
    } as unknown as Response);
  });

  afterEach(() => {
    cleanup();
    global.fetch = originalFetch;
  });

  it('贡献 tab 出现在标签栏，激活后只渲染当前 tab 并下发 activeTab', async () => {
    const captured: PluginCenterTabSlotProps[] = [];
    const MarketPlugin = (props: PluginCenterTabSlotProps) => {
      captured.push(props);
      return <div data-testid="private-market-panel">私有源：{props.activeTab}</div>;
    };
    usePluginHostStore.getState().registerExtensionPoint('plugin.center.tab', {
      id: 'private-market',
      label: '私有源',
      pluginId: 'ext-market',
      component: createLazyComponent(MarketPlugin),
    });

    const setStoreTab = vi.fn();
    const { rerender } = render(
      <PluginHostProvider host={new FrontendPluginHost()}>
        <PluginCenter {...buildProps({ setStoreTab })} />
      </PluginHostProvider>,
    );

    const tabButton = await screen.findByTestId('plugin-center-tab-private-market');
    expect(tabButton.textContent).toContain('私有源');

    fireEvent.click(tabButton);
    expect(setStoreTab).toHaveBeenCalledWith('private-market');

    // 模拟上层把 storeTab 切到贡献 tab
    rerender(
      <PluginHostProvider host={new FrontendPluginHost()}>
        <PluginCenter {...buildProps({ storeTab: 'private-market', setStoreTab })} />
      </PluginHostProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('private-market-panel')).toBeTruthy());
    expect(captured[0].activeTab).toBe('private-market');
    expect(captured[0].lang).toBe('zh');
  });
});
