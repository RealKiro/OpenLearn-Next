import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, waitFor, cleanup, fireEvent } from '@testing-library/react';
import {
  CoursewareScoresOverlay,
  computeAttemptRanks,
  type CoursewareScoreRow,
} from '../../courseware/CoursewareScoresOverlay';
import { setSocketInstance } from '../../../services/socket-service';
import { appStore } from '../../../store/appStore';

const socketHandlers: Record<string, Set<(...args: any[]) => void>> = {};
const mockSocket = {
  on: vi.fn((event: string, handler: any) => {
    if (!socketHandlers[event]) socketHandlers[event] = new Set();
    socketHandlers[event].add(handler);
  }),
  off: vi.fn((event: string, handler: any) => {
    socketHandlers[event]?.delete(handler);
  }),
  emit: vi.fn(),
};

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  mockSocket.on.mockClear();
  mockSocket.off.mockClear();
  for (const k of Object.keys(socketHandlers)) {
    socketHandlers[k].clear();
  }
  global.fetch = fetchMock as any;
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: true, data: [] }) });
  setSocketInstance(mockSocket as any);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const emitSocket = (event: string, ...args: any[]) => {
  for (const h of socketHandlers[event] ?? []) h(...args);
};

// 浮层只请求统一成绩视图；按 URL 过滤避免其它请求干扰精确计数断言。
const scoreViewCalls = () => fetchMock.mock.calls.filter(([u]) => String(u).includes('/scores/view?'));

const row = (overrides: Partial<CoursewareScoreRow> = {}): CoursewareScoreRow => ({
  coursewareUuid: 'abc-123',
  coursewareName: '示例课件',
  studentId: 's-x',
  studentName: '某同学',
  lessonId: 'lesson-1',
  score: 60 as number | null,
  completion: 1 as number | null,
  maxScore: 100,
  status: 'completed',
  source: 'courseware-attempt' as const,
  hasSurfaceAttempt: false,
  updatedAt: 1,
  ...overrides,
});

const twoRows = () => [
  row({ studentId: 's-1', studentName: '小明', score: 88, completion: 1 }),
  row({ studentId: 's-2', studentName: '小红', score: 45, completion: 0.6 }),
];

describe('CoursewareScoresOverlay', () => {
  it('does not render score toggle when there are no scores', async () => {
    render(<CoursewareScoresOverlay coursewareUuid="abc-123" />);
    await waitFor(() => {
      expect(screen.queryByTestId('courseware-scores-toggle')).toBeNull();
    });
  });

  it('does not render score toggle when coursewareUuid is missing', async () => {
    render(<CoursewareScoresOverlay coursewareUuid="" />);
    expect(screen.queryByTestId('courseware-scores-toggle')).toBeNull();
  });

  it('fetches unified score view on mount, then toggles panel via button', async () => {
    fetchMock.mockImplementation(() => {
      return Promise.resolve({ ok: true, json: async () => ({ success: true, data: twoRows() }) });
    });

    render(<CoursewareScoresOverlay coursewareUuid="abc-123" />);

    await waitFor(() => {
      expect(scoreViewCalls()).toHaveLength(1);
    });
    expect(String(scoreViewCalls()[0][0])).toBe('/api/courseware/scores/view?coursewareUuid=abc-123&pageSize=all');
    expect(mockSocket.on).toHaveBeenCalledWith('courseware-attempt-updated', expect.any(Function));

    const toggle = await screen.findByTestId('courseware-scores-toggle');
    expect(toggle.textContent).toBe('查看成绩 (2)');
    expect(screen.queryByTestId('courseware-scores-panel')).toBeNull();

    fireEvent.click(toggle);
    const panel = await screen.findByTestId('courseware-scores-panel');
    expect(panel).toBeDefined();
    expect(screen.getByTestId('courseware-attempt-row-s-1').textContent).toContain('小明');
    expect(screen.getByTestId('courseware-attempt-row-s-1').textContent).toContain('88');
    expect(screen.getByTestId('courseware-attempt-row-s-2').textContent).toContain('小红');
    expect(screen.getByTestId('courseware-attempt-row-s-2').textContent).toContain('45');
    expect(panel.textContent).toContain('2 人已提交');
    expect(panel.textContent).toContain('均分 66.5');

    fireEvent.click(toggle);
    expect(screen.queryByTestId('courseware-scores-panel')).toBeNull();
    expect(toggle.textContent).toBe('查看成绩 (2)');
  });

  it('Surface 来源的成绩也进入榜单', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve({
        ok: true,
        json: async () => ({
          success: true,
          data: [
            row({
              studentId: 's-3',
              studentName: '小强',
              score: 90,
              source: 'learning-surface',
              hasSurfaceAttempt: true,
            }),
          ],
        }),
      }),
    );

    render(<CoursewareScoresOverlay coursewareUuid="abc-123" />);
    fireEvent.click(await screen.findByTestId('courseware-scores-toggle'));

    expect((await screen.findByTestId('courseware-attempt-row-s-3')).textContent).toContain('90');
  });

  it('榜单分批渲染，点击加载更多后展示剩余行', async () => {
    const many = Array.from({ length: 60 }, (_, i) =>
      row({ studentId: `s-${i}`, studentName: `学生${i}`, score: 60 + (i % 20) }),
    );
    fetchMock.mockImplementation(() =>
      Promise.resolve({
        ok: true,
        json: async () => ({ success: true, data: many, total: 60, page: 1, pageSize: 60 }),
      }),
    );

    render(<CoursewareScoresOverlay coursewareUuid="abc-123" />);
    fireEvent.click(await screen.findByTestId('courseware-scores-toggle'));

    expect(screen.getByTestId('courseware-attempt-row-s-19')).toBeTruthy();
    expect(screen.queryByTestId('courseware-attempt-row-s-0')).toBeNull();
    const more = screen.getByTestId('courseware-scores-load-more');
    expect(more.textContent).toContain('剩余 10 人');

    fireEvent.click(more);
    expect(screen.getByTestId('courseware-attempt-row-s-0')).toBeTruthy();
    expect(screen.queryByTestId('courseware-scores-load-more')).toBeNull();
  });

  it('refetches unified view on courseware-attempt-updated socket event', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve({ ok: true, json: async () => ({ success: true, data: twoRows() }) }),
    );
    render(<CoursewareScoresOverlay coursewareUuid="abc-456" />);

    await waitFor(() => {
      expect(scoreViewCalls()).toHaveLength(1);
    });

    emitSocket('courseware-attempt-updated', { attemptId: 'att-1', type: 'submit' });
    await waitFor(() => {
      expect(scoreViewCalls()).toHaveLength(2);
    });
    expect(String(scoreViewCalls()[1][0])).toBe('/api/courseware/scores/view?coursewareUuid=abc-456&pageSize=all');
  });

  it('unsubscribes on unmount to avoid memory leak', async () => {
    const { unmount } = render(<CoursewareScoresOverlay coursewareUuid="abc-789" />);
    await waitFor(() => {
      expect(mockSocket.on).toHaveBeenCalled();
    });
    unmount();
    expect(mockSocket.off).toHaveBeenCalledWith('courseware-attempt-updated', expect.any(Function));
  });
});

describe('CoursewareScoresOverlay 全班成绩榜（学生可见）', () => {
  afterEach(() => {
    appStore.setState({ session: null });
  });

  it('学生视角：给出名次、我的成绩与「（我）」标记，并按名次排序', async () => {
    appStore.setState({
      session: { role: 'student', userId: 'u-2', studentId: 's-2', name: '小红' } as any,
    });
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: true, data: twoRows() }) });
    render(<CoursewareScoresOverlay coursewareUuid="abc-123" myStudentId="s-2" />);

    fireEvent.click(await screen.findByTestId('courseware-scores-toggle'));
    const panel = await screen.findByTestId('courseware-scores-panel');

    expect(screen.getByTestId('courseware-my-score').textContent).toBe('我的成绩 45 · 全班第 2/2 名');
    const selfRow = screen.getByTestId('courseware-attempt-row-s-2').textContent ?? '';
    expect(selfRow).toContain('（我）');
    expect(selfRow[0]).toBe('2');
    const otherRow = screen.getByTestId('courseware-attempt-row-s-1').textContent ?? '';
    expect(otherRow).not.toContain('（我）');
    expect(otherRow[0]).toBe('1');
    const text = panel.textContent ?? '';
    expect(text.indexOf('小明')).toBeLessThan(text.indexOf('小红'));
  });

  it('学生尚未提交时给出提示', async () => {
    appStore.setState({
      session: { role: 'student', userId: 'u-9', studentId: 's-9', name: '小刚' } as any,
    });
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: true, data: twoRows() }) });
    render(<CoursewareScoresOverlay coursewareUuid="abc-123" myStudentId="s-9" />);

    fireEvent.click(await screen.findByTestId('courseware-scores-toggle'));
    expect((await screen.findByTestId('courseware-my-score')).textContent).toBe('我还没有提交');
  });

  it('教师视角不显示「我的成绩」，也不高亮任何行', async () => {
    appStore.setState({ session: { role: 'teacher', userId: 'u-t', name: '王老师' } as any });
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: true, data: twoRows() }) });
    render(<CoursewareScoresOverlay coursewareUuid="abc-123" />);

    fireEvent.click(await screen.findByTestId('courseware-scores-toggle'));
    await screen.findByTestId('courseware-scores-panel');
    expect(screen.queryByTestId('courseware-my-score')).toBeNull();
    expect(screen.getByTestId('courseware-attempt-row-s-1').textContent).not.toContain('（我）');
  });

  it('访客 / 教师预览的占位 attempt 不计入榜单', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        data: [
          ...twoRows(),
          row({ studentId: 'guest', studentName: 'Guest Student', score: 99 }),
          row({ studentId: 'teacher_preview', studentName: 'Teacher', score: 99 }),
        ],
      }),
    });
    render(<CoursewareScoresOverlay coursewareUuid="abc-123" />);

    const toggle = await screen.findByTestId('courseware-scores-toggle');
    expect(toggle.textContent).toBe('查看成绩 (2)');
    fireEvent.click(toggle);
    expect(screen.queryByTestId('courseware-attempt-row-guest')).toBeNull();
    expect(screen.queryByTestId('courseware-attempt-row-teacher_preview')).toBeNull();
  });

  it('computeAttemptRanks：同分并列、未评分不参与排名', () => {
    const ranks = computeAttemptRanks([
      row({ studentId: 'x', score: 70 }),
      row({ studentId: 'y', score: 90 }),
      row({ studentId: 'z', score: 90 }),
      row({ studentId: 'w', score: null }),
    ]);
    expect(ranks.get('y')).toBe(1);
    expect(ranks.get('z')).toBe(1);
    expect(ranks.get('x')).toBe(3);
    expect(ranks.has('w')).toBe(false);
  });
});
