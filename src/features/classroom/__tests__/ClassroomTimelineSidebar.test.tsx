import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { ClassroomTimelineSidebar, stripHtml, type TimelineSegmentItem } from '../ClassroomTimelineSidebar';
import type { WhiteboardPageItem } from '../../whiteboard/InteractiveWhiteboard';
import type { StudentProgressType } from '../../../types/app';
import { setModePacksEnabledForTests } from '../mode-pack/flags';

// Mock ExtensionPointRenderer to avoid complex plugin-host dependencies
vi.mock('../../../plugin-host/extension-point-renderer', () => ({
  ExtensionPointRenderer: (props: {
    slot: string;
    slotProps?: { segmentProgress?: { completed: number; total: number; percent: number } | null };
  }) => (
    <div
      data-testid="extension-point-renderer"
      data-slot={props.slot}
      data-segment-progress={
        props.slotProps?.segmentProgress
          ? `${props.slotProps.segmentProgress.completed}/${props.slotProps.segmentProgress.total}`
          : ''
      }
    />
  ),
}));

const { mockGetLessonActivities } = vi.hoisted(() => ({ mockGetLessonActivities: vi.fn() }));

vi.mock('../../../services/lessonActivitiesService.js', () => ({
  getLessonActivities: mockGetLessonActivities,
}));

describe('ClassroomTimelineSidebar', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    setModePacksEnabledForTests(null);
  });

  const mockSegments: TimelineSegmentItem[] = [
    { id: 'seg-1', title: '环节一：热身导入', duration: '5m', notes: '<p>热身练习</p>' },
    { id: 'seg-2', title: '环节二：算法实战', duration: '15m', notes: '实战演练' },
  ];

  const mockPages: WhiteboardPageItem[] = [
    { id: 'page-1', title: '导入页', segmentId: 'seg-1', order: 0 },
    { id: 'page-2', title: '实战页', segmentId: 'seg-2', order: 1 },
  ];

  const defaultProps = {
    timelineSegments: mockSegments,
    activeSegmentId: 'seg-1',
    whiteboardPages: mockPages,
    currentWhiteboardPage: 0,
    expandedSegmentMap: { 'seg-1': true, 'seg-2': false },
    elements: [{ id: 'el-1', data: JSON.stringify({ page: 0 }) }],
    selectedLesson: 'lesson-101',
    lang: 'zh',
    onToggleAllSegments: vi.fn(),
    onToggleSegmentExpand: vi.fn(),
    onAddPage: vi.fn(),
    onCollapse: vi.fn(),
    onSelectPage: vi.fn(),
    onStartSegment: vi.fn(),
    getPagesForSegment: vi.fn((seg: TimelineSegmentItem) => {
      if (seg.id === 'seg-1') return [{ page: mockPages[0], globalIdx: 0 }];
      if (seg.id === 'seg-2') return [{ page: mockPages[1], globalIdx: 1 }];
      return [];
    }),
  };

  it('正确渲染环节与白板页面信息', () => {
    render(<ClassroomTimelineSidebar {...defaultProps} />);
    expect(screen.getByText('教学环节进度表')).toBeTruthy();
    expect(screen.getByText(/2 环节/)).toBeTruthy();
    expect(screen.getByText(/2 页面/)).toBeTruthy();
    expect(screen.getByText('环节一：热身导入')).toBeTruthy();
    expect(screen.getByText('环节二：算法实战')).toBeTruthy();
    // 激活的环节显示“演示中”
    expect(screen.getByText('演示中')).toBeTruthy();
  });

  it('点击展开/折叠与全部折叠按钮触发对应回调', () => {
    const onToggleAllSegments = vi.fn();
    const onToggleSegmentExpand = vi.fn();
    render(
      <ClassroomTimelineSidebar
        {...defaultProps}
        onToggleAllSegments={onToggleAllSegments}
        onToggleSegmentExpand={onToggleSegmentExpand}
      />,
    );

    const toggleAllBtn = screen.getByTitle('全部展开/折叠抽屉');
    fireEvent.click(toggleAllBtn);
    expect(onToggleAllSegments).toHaveBeenCalledTimes(1);

    // 点击环节二卡片
    const seg2Title = screen.getByText('环节二：算法实战');
    fireEvent.click(seg2Title);
    expect(onToggleSegmentExpand).toHaveBeenCalledWith('seg-2');
  });

  it('点击加页与收起边栏触发相应回调', () => {
    const onAddPage = vi.fn();
    const onCollapse = vi.fn();
    render(<ClassroomTimelineSidebar {...defaultProps} onAddPage={onAddPage} onCollapse={onCollapse} />);

    const addPageBtn = screen.getByTitle('新建白板页面');
    fireEvent.click(addPageBtn);
    expect(onAddPage).toHaveBeenCalledTimes(1);

    const collapseBtn = screen.getByTitle('收起边栏以扩大白板视野');
    fireEvent.click(collapseBtn);
    expect(onCollapse).toHaveBeenCalledTimes(1);
  });

  it('点击白板页面大纲中的页面切换页面', () => {
    const onSelectPage = vi.fn();
    render(<ClassroomTimelineSidebar {...defaultProps} onSelectPage={onSelectPage} />);

    // seg-1 是展开的，大纲中包含导入页 (P1)
    const pageItem = screen.getByText('导入页');
    fireEvent.click(pageItem);
    expect(onSelectPage).toHaveBeenCalledWith(0, 'seg-1');
  });

  it('点击非激活环节的广播按钮触发 onStartSegment', () => {
    const onStartSegment = vi.fn();
    render(<ClassroomTimelineSidebar {...defaultProps} onStartSegment={onStartSegment} />);

    // seg-2 未激活，应该有广播按钮
    const broadcastBtn = screen.getByTitle('广播此环节');
    fireEvent.click(broadcastBtn);
    expect(onStartSegment).toHaveBeenCalledWith(mockSegments[1]);
  });

  it('共享页只会在正在演示的环节上标记「当前」', () => {
    const sharedPages: WhiteboardPageItem[] = [{ id: 'page-shared', title: '共享页', order: 0 }];
    render(
      <ClassroomTimelineSidebar
        {...defaultProps}
        whiteboardPages={sharedPages}
        expandedSegmentMap={{ 'seg-1': true, 'seg-2': true }}
        getPagesForSegment={() => [{ page: sharedPages[0], globalIdx: 0 }]}
      />,
    );

    // 共享页在每个环节的大纲里都出现，但「当前」只属于激活的环节一。
    expect(screen.getAllByText('共享页')).toHaveLength(2);
    expect(screen.getAllByText('当前')).toHaveLength(1);
  });

  it('页面组件计数只统计本环节可见的组件', () => {
    const elements = [
      { id: 'el-a', type: 'pen', data: JSON.stringify({ page: 0, segmentId: 'seg-1' }) },
      { id: 'el-b', type: 'pen', data: JSON.stringify({ page: 0, segmentId: 'seg-2' }) },
      { id: 'el-c', type: 'pen', data: JSON.stringify({ page: 0, segmentId: 'seg-1' }) },
      // page_meta 不参与页内组件计数
      { id: 'meta', type: 'page_meta', data: JSON.stringify({ pages: [] }) },
    ];
    render(
      <ClassroomTimelineSidebar
        {...defaultProps}
        elements={elements}
        expandedSegmentMap={{ 'seg-1': true, 'seg-2': true }}
        getPagesForSegment={(seg) => [{ page: mockPages[seg.id === 'seg-1' ? 0 : 1], globalIdx: 0 }]}
      />,
    );

    expect(screen.getByText('2 组件')).toBeTruthy();
    expect(screen.getByText('1 组件')).toBeTruthy();
  });

  it('未选择课节时展示引导文案', () => {
    render(<ClassroomTimelineSidebar {...defaultProps} selectedLesson={null} />);
    expect(screen.getByText('请选择一个课节加载流程表')).toBeTruthy();
  });

  it('内置白板页面大纲也渲染 classroom.outline，供插件追加条目', () => {
    render(<ClassroomTimelineSidebar {...defaultProps} />);

    // 内置页列表仍在
    expect(screen.getByText('白板页面大纲')).toBeTruthy();
    // 追加区走的是同一个槽位，插件无需依赖第三方 Mode Pack 才能插入条目
    const outlineSlots = screen
      .getAllByTestId('extension-point-renderer')
      .filter((el) => el.getAttribute('data-slot') === 'classroom.outline');
    expect(outlineSlots.length).toBeGreaterThan(0);
  });

  it('每个白板页行都渲染 classroom.outline.page_action，且点击不切页', () => {
    const onSelectPage = vi.fn();
    render(<ClassroomTimelineSidebar {...defaultProps} onSelectPage={onSelectPage} />);

    const pageActionSlots = screen
      .getAllByTestId('extension-point-renderer')
      .filter((el) => el.getAttribute('data-slot') === 'classroom.outline.page_action');
    // defaultProps 里 seg-1 展开且只有一页
    expect(pageActionSlots).toHaveLength(1);

    fireEvent.click(pageActionSlots[0]);
    expect(onSelectPage).not.toHaveBeenCalled();
  });

  it('页行按所在环节注入班级完成度（segmentProgress）', () => {
    const progress = [
      { student_id: 's1', lesson_id: 'lesson-101', completed_segments: '["seg-1"]' },
      { student_id: 's2', lesson_id: 'lesson-101', completed_segments: '["seg-1","seg-2"]' },
      { student_id: 's3', lesson_id: 'lesson-101', completed_segments: '[]' },
      // 脏数据不应把整块面板炸掉
      { student_id: 's4', lesson_id: 'lesson-101', completed_segments: 'not-json' },
    ] as unknown as StudentProgressType[];

    render(<ClassroomTimelineSidebar {...defaultProps} liveClassStudentProgress={progress} />);

    const pageActionSlots = screen
      .getAllByTestId('extension-point-renderer')
      .filter((el) => el.getAttribute('data-slot') === 'classroom.outline.page_action');
    // seg-1 展开且只有一页：4 人里 2 人已完成该环节
    expect(pageActionSlots).toHaveLength(1);
    expect(pageActionSlots[0].getAttribute('data-segment-progress')).toBe('2/4');
  });

  it('学案环节展开时列出课时活动，并为每行渲染 classroom.outline.activity_action', async () => {
    setModePacksEnabledForTests(true);
    mockGetLessonActivities.mockResolvedValue({
      ok: true,
      data: [
        { id: 'a1', title: '阅读材料', type: 'reading', order_index: 0 },
        { id: 'a2', title: '随堂测验', type: 'quiz', order_index: 1 },
      ],
    });
    const xueanSegments: TimelineSegmentItem[] = [{ id: 'seg-x', title: '研读环节', type: 'xuean' }];

    render(
      <ClassroomTimelineSidebar
        {...defaultProps}
        timelineSegments={xueanSegments}
        activeSegmentId="seg-x"
        expandedSegmentMap={{ 'seg-x': true }}
        getPagesForSegment={() => []}
      />,
    );

    expect(await screen.findByText('阅读材料')).toBeTruthy();
    expect(screen.getByText('随堂测验')).toBeTruthy();
    expect(mockGetLessonActivities).toHaveBeenCalledWith('lesson-101');

    const actionSlots = screen
      .getAllByTestId('extension-point-renderer')
      .filter((el) => el.getAttribute('data-slot') === 'classroom.outline.activity_action');
    expect(actionSlots).toHaveLength(2);
  });

  it('非当前学案环节只提示进入后可查看，不重复列出课时活动', async () => {
    setModePacksEnabledForTests(true);
    mockGetLessonActivities.mockResolvedValue({
      ok: true,
      data: [{ id: 'a1', title: '阅读材料', type: 'reading', order_index: 0 }],
    });
    const xueanSegments: TimelineSegmentItem[] = [
      { id: 'seg-x', title: '研读环节', type: 'xuean' },
      { id: 'seg-y', title: '练习环节', type: 'xuean' },
    ];

    render(
      <ClassroomTimelineSidebar
        {...defaultProps}
        timelineSegments={xueanSegments}
        activeSegmentId="seg-y"
        expandedSegmentMap={{ 'seg-x': true, 'seg-y': false }}
        getPagesForSegment={() => []}
      />,
    );

    expect(await screen.findByText(/进入本环节后可查看课时活动大纲/)).toBeTruthy();
    expect(screen.queryByText('阅读材料')).toBeNull();
  });

  describe('stripHtml 工具函数', () => {
    it('清除 HTML 标签并格式化空白', () => {
      expect(stripHtml('<p>Hello <b>World</b>&nbsp;!</p>')).toBe('Hello World !');
      expect(stripHtml('&lt;script&gt;alert(1)&lt;/script&gt;')).toBe('<script>alert(1)</script>');
      expect(stripHtml('')).toBe('');
      expect(stripHtml(undefined)).toBe('');
    });
  });
});
