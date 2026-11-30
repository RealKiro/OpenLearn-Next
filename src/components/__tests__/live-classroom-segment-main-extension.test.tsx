import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { LiveClassroomView } from '../LiveClassroomView';
import { AppDataProvider, type AppDataValue } from '../../context/AppDataContext';
import { appStore } from '../../store/appStore';
import { PluginHostProvider } from '../../plugin-host/plugin-host-context';
import { FrontendPluginHost } from '../../plugin-host/plugin-host';
import { usePluginHostStore } from '../../plugin-host/plugin-host-store';
import { setModePacksEnabledForTests } from '../../features/classroom/mode-pack/flags';

vi.mock('../LazyWhiteboard', () => ({
  LazyWhiteboard: () => <div data-testid="lazy-whiteboard">Whiteboard</div>,
}));

vi.mock('../TeacherAssignmentGradePanel', () => ({
  TeacherAssignmentGradePanel: () => <div data-testid="grade-panel">GradePanel</div>,
}));

vi.mock('../../features/classroom/PreClassReadyView', () => ({
  PreClassReadyView: () => <div data-testid="pre-class-ready-view" />,
}));

vi.mock('../../features/classroom/ClassroomInteractiveCockpit', () => ({
  ClassroomInteractiveCockpit: () => null,
}));

vi.mock('socket.io-client', () => ({
  io: () => ({
    on: vi.fn(),
    emit: vi.fn(),
    disconnect: vi.fn(),
  }),
}));

function createLazyComponent(Component: React.ComponentType<any>) {
  const factory = () => Promise.resolve({ default: Component });
  (factory as unknown as { __isLazyFactory?: boolean }).__isLazyFactory = true;
  return factory;
}

describe('LiveClassroomView - classroom.active_segment.main extension slot', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
    usePluginHostStore.setState({
      extensionPoints: new Map(),
      activePlugins: [],
    });
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (typeof url === 'string' && url.includes('/api/classroom/sessions/')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            hasActiveSession: true,
            stage: 'IN_CLASS_TEACHING',
            session: {
              class_id: 'class-g1',
              current_segment_id: 'seg-2',
              started_at: Date.now() - 60000,
            },
          }),
        } as any);
      }
      return Promise.resolve({
        ok: true,
        json: async () => ({ success: true }),
      } as any);
    });

    appStore.setState({
      selectedLesson: 'lesson-101',
      liveClassSelectedClassId: 'class-g1',
      plugins: [{ id: 'prov-physics-lab', name: '物理虚拟实验室', status: 'active' } as any],
    });
  });

  afterEach(() => {
    cleanup();
    global.fetch = originalFetch;
    setModePacksEnabledForTests(null);
  });

  const baseProps: Record<string, any> = {
    classStudentsMap: {
      'class-g1': [{ id: 's101', name: '张小明', class_id: 'class-g1' }],
    },
    fetchClassStudents: vi.fn().mockResolvedValue(undefined),
    selectedLesson: 'lesson-101',
    setSelectedLesson: vi.fn(),
    lessons: [{ id: 'lesson-101', title: '物理探究实验课' }],
    classes: [{ id: 'class-g1', name: '高一1班' }],
    students: [{ id: 's101', name: '张小明', class_id: 'class-g1' }],
    plugins: [{ id: 'prov-physics-lab', name: '物理虚拟实验室', status: 'active' }],
    lang: 'zh',
    timelineSegments: [
      { id: 'seg-1', title: '导入环节', duration: '5m' },
      { id: 'seg-2', title: '虚拟实验探究', duration: '15m' },
    ],
    activeSegmentId: 'seg-2',
    setActiveSegmentId: vi.fn(),
    liveClassSelectedClassId: 'class-g1',
    setLiveClassSelectedClassId: vi.fn(),
    liveClassIsActive: true,
    setLiveClassIsActive: vi.fn(),
    initialPortalOpen: false,
    liveClassTimeRemaining: 900,
    setLiveClassTimeRemaining: vi.fn(),
    liveClassFeed: [],
    setLiveClassFeed: vi.fn(),
    liveClassAcknowledgedMap: new Map(),
    setLiveClassAcknowledgedMap: vi.fn(),
    elements: [],
    fetchElements: vi.fn().mockResolvedValue(undefined),
    fetchStudents: vi.fn().mockResolvedValue(undefined),
    addToast: vi.fn(),
    onlineStudentIds: ['s101'],
    activeStudentLessons: { s101: 'lesson-101' },
    liveClassStudentProgress: [],
    setTeacherTab: vi.fn(),
    isLeftSidebarCollapsed: false,
    setIsLeftSidebarCollapsed: vi.fn(),
    isRightSidebarCollapsed: false,
    setIsRightSidebarCollapsed: vi.fn(),
  };

  it('does not render segment_main tab button when no extension is registered', async () => {
    const host = new FrontendPluginHost();
    render(
      <PluginHostProvider host={host}>
        <AppDataProvider value={baseProps as any}>
          <LiveClassroomView initialPortalOpen={false} />
        </AppDataProvider>
      </PluginHostProvider>,
    );

    // 等待授课主视图挂载
    await waitFor(() => {
      expect(screen.getByTestId('lazy-whiteboard')).toBeTruthy();
    });

    expect(screen.queryByTestId('teacher-active-segment-main-tab-btn')).toBeNull();
    expect(screen.queryByTestId('classroom-active-segment-main-hint')).toBeNull();
  });

  it('renders tab button, hint banner, and segment main workspace when extension is registered', async () => {
    let capturedProps: any = null;

    const MockVirtualLabWorkspace: React.FC<any> = (props) => {
      capturedProps = props;
      return (
        <div data-testid="mock-virtual-lab-workspace">
          <h3>虚拟实验台：{props.segment?.title}</h3>
          <p>Lesson: {props.lessonId}</p>
        </div>
      );
    };

    usePluginHostStore.getState().registerExtensionPoint('classroom.active_segment.main', {
      id: 'physics-lab-main',
      label: '物理虚拟实验主工作区',
      pluginId: 'prov-physics-lab',
      component: createLazyComponent(MockVirtualLabWorkspace),
    });

    const host = new FrontendPluginHost();

    render(
      <PluginHostProvider host={host}>
        <AppDataProvider value={baseProps as any}>
          <LiveClassroomView initialPortalOpen={false} />
        </AppDataProvider>
      </PluginHostProvider>,
    );

    // 白板课把环节工作区收进「课堂面板」，不再在画布上钉提示条。
    expect(screen.queryByTestId('classroom-active-segment-main-hint')).toBeNull();
    fireEvent.click(await screen.findByTestId('teacher-whiteboard-panels'));
    const tabBtn = await screen.findByTestId('teacher-active-segment-main-tab-btn');
    fireEvent.click(tabBtn);

    // 4. Extension component rendered
    await waitFor(() => {
      expect(screen.getByTestId('mock-virtual-lab-workspace')).toBeTruthy();
    });

    expect(screen.getByText('虚拟实验台：虚拟实验探究')).toBeTruthy();
    expect(capturedProps).not.toBeNull();
    expect(capturedProps.segment?.id).toBe('seg-2');
    expect(capturedProps.lessonId).toBe('lesson-101');
    expect(capturedProps.classId).toBe('class-g1');
    expect(capturedProps.lang).toBe('zh');
  });

  it('未声明交付模式但环节是学案的旧课，首屏直接落在环节工作区', async () => {
    usePluginHostStore.getState().registerExtensionPoint('classroom.active_segment.main', {
      id: 'physics-lab-main',
      label: '物理虚拟实验主工作区',
      pluginId: 'prov-physics-lab',
      component: createLazyComponent(() => <div data-testid="mock-xuean-workspace" />),
    });
    setModePacksEnabledForTests(true);

    const host = new FrontendPluginHost();

    render(
      <PluginHostProvider host={host}>
        <AppDataProvider
          value={
            {
              ...baseProps,
              lessons: [
                {
                  id: 'lesson-101',
                  title: '物理探究实验课',
                  timeline: JSON.stringify([
                    { id: 'seg-1', title: '预习', type: 'xuean:preview' },
                    { id: 'seg-2', title: '虚拟实验探究', type: 'xuean' },
                  ]),
                },
              ],
              timelineSegments: [
                { id: 'seg-1', title: '预习', type: 'xuean:preview' },
                { id: 'seg-2', title: '虚拟实验探究', type: 'xuean' },
              ],
            } as unknown as AppDataValue
          }
        >
          <LiveClassroomView initialPortalOpen={false} />
        </AppDataProvider>
      </PluginHostProvider>,
    );

    // 首屏即环节工作区：不再需要点「课堂面板 → 环节工作区」两个按钮。
    expect(await screen.findByTestId('classroom-active-segment-main-container')).toBeTruthy();
    expect(screen.queryByTestId('classroom-toolbar-setup-dialog')).toBeNull();
  });

  it('学案课手动切到提交/成绩/榜单页后，依赖刷新不会闪退回环节工作区', async () => {
    usePluginHostStore.getState().registerExtensionPoint('classroom.active_segment.main', {
      id: 'xuean-primary-main',
      label: '学案主工作区',
      pluginId: 'prov-physics-lab',
      component: createLazyComponent(() => <div data-testid="mock-xuean-preview-workspace" />),
      slotProps: { primary: true, targetType: 'xuean' },
    });
    setModePacksEnabledForTests(true);

    const host = new FrontendPluginHost();
    const xueanValue = {
      ...baseProps,
      lessons: [
        {
          id: 'lesson-101',
          title: '学案课',
          timeline: JSON.stringify([{ id: 'seg-1', title: '预习', type: 'xuean:preview' }]),
        },
      ],
      timelineSegments: [{ id: 'seg-1', title: '预习', type: 'xuean:preview' }],
      activeSegmentId: 'seg-1',
    } as unknown as AppDataValue;

    const { rerender } = render(
      <PluginHostProvider host={host}>
        <AppDataProvider value={xueanValue}>
          <LiveClassroomView initialPortalOpen={false} />
        </AppDataProvider>
      </PluginHostProvider>,
    );

    // 首屏落在学案「预习」环节工作区（primary 扩展自动接管）。
    expect(await screen.findByTestId('mock-xuean-preview-workspace')).toBeTruthy();

    // 教师手动点开「学生提交数据」页。
    fireEvent.click(screen.getByText(/学生提交数据/));
    await waitFor(() => {
      expect(screen.queryAllByText(/提交数据|录入成绩|正在加载学生提交数据/).length).toBeGreaterThan(0);
    });
    expect(screen.queryByTestId('mock-xuean-preview-workspace')).toBeNull();

    // 模拟轮询/广播带来的依赖刷新（新数组引用，内容不变）——不得闪退回预习工作区。
    rerender(
      <PluginHostProvider host={host}>
        <AppDataProvider
          value={
            { ...xueanValue, timelineSegments: [{ id: 'seg-1', title: '预习', type: 'xuean:preview' }] } as AppDataValue
          }
        >
          <LiveClassroomView initialPortalOpen={false} />
        </AppDataProvider>
      </PluginHostProvider>,
    );
    await waitFor(() => {
      expect(screen.queryByTestId('mock-xuean-preview-workspace')).toBeNull();
    });
    expect(screen.queryAllByText(/提交数据|录入成绩|正在加载学生提交数据/).length).toBeGreaterThan(0);
  });
});
