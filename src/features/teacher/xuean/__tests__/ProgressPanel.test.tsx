import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

/**
 * ProgressPanel：活动展开后应给插件留出教师端实时视图位（`xuean.activity.teacher`）。
 */
const getActivityProgressPanel = vi.hoisted(() => vi.fn());

const socketMock = vi.hoisted(() => {
  type MockHandler = (payload: unknown) => void;
  const handlers = new Map<string, MockHandler>();
  const emitted: Array<{ event: string; payload: unknown }> = [];
  return {
    handlers,
    emitted,
    socket: {
      emit: (event: string, payload: unknown) => {
        emitted.push({ event, payload });
      },
      on: (event: string, handler: MockHandler) => {
        handlers.set(event, handler);
      },
      off: (event: string) => {
        handlers.delete(event);
      },
    },
  };
});

vi.mock('../../../../services/socket-service', () => ({
  onSocketInstance: (listener: (socket: unknown) => void) => {
    listener(socketMock.socket);
    return () => {};
  },
}));

vi.mock('../../../../services/lessonActivitiesService.js', () => ({
  getActivityProgressPanel,
  verifyActivityProgress: vi.fn(),
  nudgeActivity: vi.fn(),
  syncActivityGrades: vi.fn(),
  syncLessonActivityGrades: vi.fn(),
}));

vi.mock('../../../../context/AppDataContext.js', () => ({
  useOptionalAppData: () => ({ selectedLesson: 'lesson-1', students: [], liveClassSelectedClassId: 'class-1' }),
}));

vi.mock('../../../../plugin-host/extension-point-renderer', () => ({
  ExtensionPointRenderer: (props: { slot: string; slotProps?: { activityType?: string } }) => (
    <div data-testid="progress-panel-slot" data-slot={props.slot} data-activity-type={props.slotProps?.activityType} />
  ),
}));

import { ProgressPanel } from '../ProgressPanel';

describe('ProgressPanel — 插件活动实时视图', () => {
  beforeEach(() => {
    getActivityProgressPanel.mockResolvedValue({
      ok: true,
      data: {
        lessonId: 'lesson-1',
        totalStudents: 2,
        activities: [
          {
            id: 'a1',
            lesson_id: 'lesson-1',
            order_index: 0,
            type: '@acme/lab:experiment',
            title: '虚拟实验',
            students: [],
            summary: { total: 2, done: 1, pending: 1 },
          },
        ],
      },
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    socketMock.handlers.clear();
    socketMock.emitted.length = 0;
  });

  it('展开活动后渲染 xuean.activity.teacher 槽位', async () => {
    render(<ProgressPanel />);

    const row = await screen.findByText('虚拟实验');
    fireEvent.click(row);

    await waitFor(() => {
      const slot = screen
        .getAllByTestId('progress-panel-slot')
        .find((el) => el.getAttribute('data-slot') === 'xuean.activity.teacher');
      expect(slot).toBeTruthy();
      expect(slot?.getAttribute('data-activity-type')).toBe('@acme/lab:experiment');
    });
  });

  it('挂载即订阅课节教师房间并监听进度事件', async () => {
    render(<ProgressPanel />);
    await screen.findByText('虚拟实验');

    expect(socketMock.emitted).toContainEqual({ event: 'join-room', payload: 'lesson-staff-lesson-1' });
    expect(socketMock.handlers.has('activity-progress-updated')).toBe(true);
  });

  it('收到本课节的进度事件后静默重拉（不切 loading 态）', async () => {
    render(<ProgressPanel />);
    await screen.findByText('虚拟实验');
    expect(getActivityProgressPanel).toHaveBeenCalledTimes(1);

    socketMock.handlers.get('activity-progress-updated')!({ lessonId: 'lesson-1', studentId: 'stu-1' });

    await waitFor(() => expect(getActivityProgressPanel).toHaveBeenCalledTimes(2));
    // 静默刷新不该把面板切回「加载进度…」
    expect(screen.queryByText('加载进度…')).toBeNull();
  });

  it('别的课节的进度事件不触发重拉', async () => {
    render(<ProgressPanel />);
    await screen.findByText('虚拟实验');
    expect(getActivityProgressPanel).toHaveBeenCalledTimes(1);

    socketMock.handlers.get('activity-progress-updated')!({ lessonId: 'lesson-2' });
    await new Promise((resolve) => setTimeout(resolve, 400));

    expect(getActivityProgressPanel).toHaveBeenCalledTimes(1);
  });
});
