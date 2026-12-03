import React from 'react';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { NotificationsDropdown } from '../NotificationsDropdown';
import { PluginHostProvider } from '../../../plugin-host/plugin-host-context';
import { FrontendPluginHost } from '../../../plugin-host/plugin-host';
import { usePluginHostStore } from '../../../plugin-host/plugin-host-store';
import type { NotificationItemSlotProps } from '../../../plugin-host/types';

function createLazyComponent<P>(Component: React.ComponentType<P>) {
  const factory = () => Promise.resolve({ default: Component });
  (factory as unknown as { __isLazyFactory?: boolean }).__isLazyFactory = true;
  return factory;
}

describe('通知条目扩展槽（notification.item）', () => {
  beforeEach(() => {
    usePluginHostStore.setState({ extensionPoints: new Map(), activePlugins: [] });
  });

  afterEach(() => {
    cleanup();
  });

  it('逐条渲染并只下发白名单字段', async () => {
    const captured: NotificationItemSlotProps[] = [];
    const DeliveryStatusPlugin = (props: NotificationItemSlotProps) => {
      captured.push(props);
      return <span data-testid={`delivery-${props.notification.id}`}>已推送到家长端</span>;
    };
    usePluginHostStore.getState().registerExtensionPoint('notification.item', {
      id: 'delivery-status',
      label: '外发状态',
      pluginId: 'ext-parent-push',
      component: createLazyComponent(DeliveryStatusPlugin),
    });

    render(
      <PluginHostProvider host={new FrontendPluginHost()}>
        <NotificationsDropdown
          isOpen
          lang="zh"
          activeStudentId="stu_1"
          studentNotifications={[
            {
              id: 'n1',
              type: 'new_assignment',
              title: '新作业',
              message: '请完成练习',
              relatedId: 'asg_1',
              createdAt: 1712000000000,
              // 非白名单字段：不应透传给插件
              teacherId: 't_1',
            },
          ]}
          readNotifications={new Set()}
          setReadNotifications={() => {}}
          studentDashboardData={null}
          setIsNotificationsOpen={() => {}}
          setSelectedNotificationForModal={() => {}}
        />
      </PluginHostProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('delivery-n1')).toBeTruthy());
    expect(captured).toHaveLength(1);
    expect(captured[0].notification).toEqual({
      id: 'n1',
      type: 'new_assignment',
      title: '新作业',
      message: '请完成练习',
      relatedId: 'asg_1',
      createdAt: 1712000000000,
    });
    expect(Object.keys(captured[0].notification)).toHaveLength(6);
    expect(captured[0].lang).toBe('zh');
  });
});
