import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { StudentDashboardPanel } from '../StudentDashboardPanel';
import { PluginHostProvider } from '../../../plugin-host/plugin-host-context';
import { FrontendPluginHost } from '../../../plugin-host/plugin-host';

// Mock recharts responsive container for JSDOM
vi.mock('recharts', async () => {
  const original = await vi.importActual<any>('recharts');
  return {
    ...original,
    ResponsiveContainer: ({ children }: any) => (
      <div className="recharts-responsive-container" style={{ width: 800, height: 300 }}>
        {children}
      </div>
    ),
  };
});

describe('学生首页固定默认布局', () => {
  const mockAssignments = [
    {
      id: 'a1',
      title: 'Physics Mechanics Quiz',
      class_name: 'Physics 101',
      content: 'Mechanics test',
      submission_status: 'graded',
      score: 92,
      submitted_at: Date.now() - 86400000,
      graded_at: Date.now() - 43200000,
    },
  ];

  const defaultProps = {
    students: [{ id: 's1', name: 'Bob' }] as any,
    activeStudentId: 's1',
    studentDashboardData: {
      progress: [{ lesson_id: 'l1', lesson_title: 'Mechanics', progress: 80 }],
      assignments: mockAssignments,
      schedules: [
        {
          id: 'sch-1',
          lesson_id: 'l1',
          lesson_title: 'Mechanics',
          class_name: 'Physics 101',
          scheduled_date: '2026-09-25',
          attendance_status: 'present',
        },
      ],
      rollcalls: [],
      classes: [],
    },
    readNotifications: new Set<string>(),
    setReadNotifications: vi.fn(),
    addToast: vi.fn(),
    lang: 'zh' as const,
    setSelectedLesson: vi.fn(),
    setStudentViewStatus: vi.fn(),
    setSelectedAssignment: vi.fn(),
    setQuizStudentAnswers: vi.fn(),
    setSubAssignmentTab: vi.fn(),
  };

  function renderPanel() {
    return render(
      <PluginHostProvider host={new FrontendPluginHost()}>
        <StudentDashboardPanel {...defaultProps} />
      </PluginHostProvider>,
    );
  }

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('渲染左右两栏容器，组件按分组顺序排列', () => {
    const { container } = renderPanel();

    const grid = container.querySelector('#student-dashboard-grid');
    expect(grid).toBeTruthy();
    expect(grid?.className).toContain('md:grid-cols-3');

    const ids = Array.from(container.querySelectorAll('#student-dashboard-panel-overview [data-widget-id]')).map((el) =>
      el.getAttribute('data-widget-id'),
    );
    expect(ids).toEqual([
      // 左栏（main，2/3）
      'upcoming-assignments',
      'course-progress',
      'assessments',
      'progress-trends',
      'extension-views',
      // 右栏（side，1/3）
      'quick-stats',
      'resource-library',
    ]);
  });

  it('跨学期 / 跨学年记录只出现在「历史记录」tab，概览 tab 不含这两张卡', () => {
    const { container } = renderPanel();

    const historyPanel = container.querySelector('#student-dashboard-panel-history');
    expect(historyPanel?.hasAttribute('hidden')).toBe(true);

    const historyIds = Array.from(historyPanel?.querySelectorAll('[data-widget-id]') ?? []).map((el) =>
      el.getAttribute('data-widget-id'),
    );
    expect(historyIds).toEqual(['academic-trajectory', 'academic-comparison']);

    const overviewIds = Array.from(
      container.querySelectorAll('#student-dashboard-panel-overview [data-widget-id]') ?? [],
    ).map((el) => el.getAttribute('data-widget-id'));
    expect(overviewIds).not.toContain('academic-trajectory');
    expect(overviewIds).not.toContain('academic-comparison');
  });

  it('点击与方向键都能切换「历史记录」tab，并同步 aria-selected 与面板可见性', () => {
    const { container } = renderPanel();

    const overviewTab = screen.getByRole('tab', { name: '概览' });
    const historyTab = screen.getByRole('tab', { name: '历史记录' });
    const overviewPanel = container.querySelector('#student-dashboard-panel-overview');
    const historyPanel = container.querySelector('#student-dashboard-panel-history');

    expect(overviewTab.getAttribute('aria-selected')).toBe('true');
    expect(overviewPanel?.hasAttribute('hidden')).toBe(false);
    expect(historyPanel?.hasAttribute('hidden')).toBe(true);

    fireEvent.click(historyTab);
    expect(historyTab.getAttribute('aria-selected')).toBe('true');
    expect(historyTab.getAttribute('tabindex')).toBe('0');
    expect(overviewTab.getAttribute('tabindex')).toBe('-1');
    expect(historyPanel?.hasAttribute('hidden')).toBe(false);
    expect(overviewPanel?.hasAttribute('hidden')).toBe(true);

    fireEvent.keyDown(historyTab, { key: 'ArrowLeft' });
    expect(overviewTab.getAttribute('aria-selected')).toBe('true');
    expect(overviewPanel?.hasAttribute('hidden')).toBe(false);
  });

  it('列宽由栏容器决定，不再有 1/3、1/2 等尺寸调节按钮', () => {
    const { container } = renderPanel();

    const columns = container.querySelector('[data-testid="student-dashboard-columns"]');
    expect(columns?.querySelector('section')?.className).toContain('md:col-span-2');
    expect(columns?.querySelector('aside')?.className).toContain('md:col-span-1');

    // 左栏同行两卡等高：grid 默认 stretch，卡片由 wrapper 撑满行高
    const mainGrid = columns?.querySelector('section > div');
    expect(mainGrid?.className).not.toContain('items-start');
    expect(mainGrid?.className).toContain('xl:grid-cols-2');
    expect(mainGrid?.firstElementChild?.className).toContain('[&>*]:h-full');

    const assignments = container.querySelector('#widget-upcoming-assignments');
    expect(assignments?.getAttribute('data-widget-column')).toBe('main');
    expect(assignments?.getAttribute('data-widget-span')).toBe('1');

    const trajectory = container.querySelector('#widget-academic-trajectory');
    expect(trajectory?.getAttribute('data-widget-span')).toBe('2');

    const progress = container.querySelector('#widget-progress-trends');
    expect(progress?.getAttribute('data-widget-column')).toBe('main');
    expect(progress?.getAttribute('data-widget-span')).toBe('2');
    expect(progress?.parentElement?.className).toContain('xl:col-span-2');

    for (const label of ['1/3', '1/2', '2/3', 'Full']) {
      expect(screen.queryByRole('button', { name: label })).toBeNull();
    }
  });

  it('数据为空的卡片整张不渲染，避免留下占位空壳', () => {
    render(
      <PluginHostProvider host={new FrontendPluginHost()}>
        <StudentDashboardPanel
          {...defaultProps}
          studentDashboardData={{ assignments: [], schedules: [], progress: [], classes: [], rollcalls: [] }}
        />
      </PluginHostProvider>,
    );

    for (const id of ['upcoming-assignments', 'course-progress', 'academic-trajectory', 'progress-trends']) {
      expect(document.querySelector(`#widget-${id}`)).toBeNull();
    }
    expect(document.querySelector('#widget-quick-stats')).toBeTruthy();
  });

  it('不再有移动、折叠与拖拽控件', () => {
    const { container } = renderPanel();

    expect(screen.queryByTitle('向前移动卡片')).toBeNull();
    expect(screen.queryByTitle('向后移动卡片')).toBeNull();
    expect(screen.queryByTitle('收起卡片')).toBeNull();
    expect(screen.queryByTitle('展开卡片')).toBeNull();

    const firstWidget = container.querySelector('#widget-upcoming-assignments');
    expect(firstWidget?.getAttribute('draggable')).toBeNull();
  });

  it('不再渲染「模块化自适应栅格工作台」工具条与预设', () => {
    renderPanel();

    expect(screen.queryByText('模块化自适应栅格工作台')).toBeNull();
    expect(screen.queryByText('作业攻坚模式')).toBeNull();
    expect(screen.queryByTitle('恢复默认布局')).toBeNull();
    expect(screen.queryByText('自定义布局')).toBeNull();
  });

  it('不读写本地布局存储', () => {
    renderPanel();
    expect(Object.keys(localStorage).filter((k) => k.startsWith('student_dashboard_layout'))).toEqual([]);
  });
});
