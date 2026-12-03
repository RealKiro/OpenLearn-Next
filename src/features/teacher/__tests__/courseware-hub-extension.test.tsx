import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { CoursewareHubPanel } from '../CoursewareHubPanel';
import { PluginHostProvider } from '../../../plugin-host/plugin-host-context';
import { FrontendPluginHost } from '../../../plugin-host/plugin-host';
import { usePluginHostStore } from '../../../plugin-host/plugin-host-store';
import type { CoursewareCardActionSlotProps, CoursewareHubToolbarSlotProps } from '../../../plugin-host/types';

function createLazyComponent<P>(Component: React.ComponentType<P>) {
  const factory = () => Promise.resolve({ default: Component });
  (factory as unknown as { __isLazyFactory?: boolean }).__isLazyFactory = true;
  return factory;
}

const COURSEWARE_ITEM = {
  id: 'cw_1',
  title: '函数图像探究',
  description: '拖拽式函数实验',
  version: '1.2.0',
  status: 'published',
  created_at: '2026-12-01',
  updated_at: '2026-12-02',
  stats: { submissions: 12, avg_score: 86 },
};

describe('课件库扩展槽（courseware.hub.* / courseware.card.action）', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    usePluginHostStore.setState({ extensionPoints: new Map(), activePlugins: [] });
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ result: { items: [COURSEWARE_ITEM] } }),
    } as unknown as Response);
  });

  afterEach(() => {
    cleanup();
    global.fetch = originalFetch;
  });

  it('渲染顶栏与卡片动作，并下发白名单投影', async () => {
    const toolbar: CoursewareHubToolbarSlotProps[] = [];
    const cards: CoursewareCardActionSlotProps[] = [];

    usePluginHostStore.getState().registerExtensionPoint('courseware.hub.toolbar', {
      id: 'copyright',
      label: '版权登记',
      pluginId: 'ext-copyright',
      component: createLazyComponent((props: CoursewareHubToolbarSlotProps) => {
        toolbar.push(props);
        return <button data-testid="courseware-hub-toolbar">版权登记</button>;
      }),
    });
    usePluginHostStore.getState().registerExtensionPoint('courseware.card.action', {
      id: 'transcode',
      label: '转码',
      pluginId: 'ext-transcoder',
      component: createLazyComponent((props: CoursewareCardActionSlotProps) => {
        cards.push(props);
        return <button data-testid="courseware-card-action">转码</button>;
      }),
    });

    render(
      <PluginHostProvider host={new FrontendPluginHost()}>
        <CoursewareHubPanel onClose={vi.fn()} lang="zh" />
      </PluginHostProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('courseware-hub-toolbar')).toBeTruthy());
    await waitFor(() => expect(screen.getByTestId('courseware-card-action')).toBeTruthy());

    expect(typeof toolbar[0].refresh).toBe('function');
    expect(cards[0].courseware).toEqual({
      id: 'cw_1',
      title: '函数图像探究',
      status: 'published',
      version: '1.2.0',
      description: '拖拽式函数实验',
    });
    expect(cards[0].lang).toBe('zh');
  });
});
