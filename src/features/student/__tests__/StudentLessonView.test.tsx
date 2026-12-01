import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { Suspense } from 'react';
import { createPortal } from 'react-dom';
import type { StudentType, Lesson } from '../../../types/app';
import { StudentLessonView, type StudentLessonViewProps } from '../StudentLessonView';
import { PluginHostProvider } from '../../../plugin-host/plugin-host-context';
import type { FrontendPluginHost } from '../../../plugin-host/plugin-host';
import { useWhiteboardPageBarPortalTarget } from '../../whiteboard/page-bar-portal';

const allProps: StudentLessonViewProps = {
  students: [{ id: 's1', name: 'Alice', locked_lesson_id: null }] as unknown as StudentType[],
  activeStudentId: 's1',
  setStudentViewStatus: vi.fn(),
  setSelectedLesson: vi.fn(),
  lessons: [{ id: 'l1', title: 'Math', content: '# Hi' }] as unknown as Lesson[],
  selectedLesson: 'l1',
  studentFullscreenPanel: 'none',
  setStudentFullscreenPanel: vi.fn(),
  timelineSegments: [],
  lang: 'zh',
  activeSegmentId: null,
  setActiveSegmentId: vi.fn(),
  localProgressPercent: 0,
  setLocalProgressPercent: vi.fn(),
  updateStudentProgress: vi.fn(),
  isStudentLessonContentCollapsed: false,
  setIsStudentLessonContentCollapsed: vi.fn(),
  studentLessonTab: 'whiteboard',
  setStudentLessonTab: vi.fn(),
  elements: [],
  activeRole: 'student',
  fetchElements: vi.fn(),
  currentVfsParent: null,
  setCurrentVfsParent: vi.fn(),
  vfsNodes: [],
  studentSelectedCourseware: null,
  setStudentSelectedCourseware: vi.fn(),
  addToast: vi.fn(),
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('StudentLessonView', () => {
  it('renders the back-to-dashboard control from StudentLessonHeader', () => {
    render(
      <Suspense fallback={null}>
        <StudentLessonView {...allProps} />
      </Suspense>,
    );
    expect(screen.getByText('Back to Dashboard')).toBeTruthy();
  });

  it('renders the whiteboard classroom instead of the old tab bar', () => {
    render(
      <Suspense fallback={null}>
        <StudentLessonView {...allProps} />
      </Suspense>,
    );
    expect(screen.getByTestId('student-whiteboard-classroom')).toBeTruthy();
    expect(screen.getByTestId('student-learning-topic').textContent).toBe('Math');
    expect(screen.queryByText('Interactive Whiteboard')).toBeNull();
  });

  it('收到「跟随课堂当前环节」时把本地指针对齐到全班环节，且不显示锁定横幅', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (String(url).includes('segment-access')) {
          return {
            ok: false,
            json: async () => ({
              allowed: false,
              reason: '请跟随课堂当前环节',
              followedClassSegment: true,
              visibleSegmentId: 'seg-2',
              gates: [],
            }),
          };
        }
        return { ok: false, json: async () => ({}) };
      }),
    );
    const setActiveSegmentId = vi.fn();

    render(
      <Suspense fallback={null}>
        <StudentLessonView
          {...allProps}
          activeSegmentId="seg-1"
          setActiveSegmentId={setActiveSegmentId}
          timelineSegments={[
            { id: 'seg-1', title: '导入', type: 'intro' },
            { id: 'seg-2', title: '讲解', type: 'lecture' },
          ]}
        />
      </Suspense>,
    );

    await waitFor(() => expect(setActiveSegmentId).toHaveBeenCalledWith('seg-2'));
    expect(screen.queryByTestId('segment-gate-lock')).toBeNull();
  });

  it('keeps the native whiteboard canvas when a non-primary student workspace is registered', () => {
    const host = {
      getExtensions: (slot: string) =>
        slot === 'classroom.active_segment.student_main'
          ? [
              {
                id: 'xuean',
                pluginId: 'ext-xuean',
                targetType: 'xuean:task',
                slotProps: {},
                component: () => null,
              },
            ]
          : [],
    } as unknown as FrontendPluginHost;
    render(
      <PluginHostProvider host={host}>
        <StudentLessonView
          {...allProps}
          activeSegmentId="seg-wb"
          timelineSegments={[{ id: 'seg-wb', type: 'whiteboard', title: '板书' }]}
        />
      </PluginHostProvider>,
    );
    expect(screen.getByTestId('student-whiteboard-classroom')).toBeTruthy();
    expect(screen.queryByText('Interactive Whiteboard')).toBeNull();
  });

  it('IKZ588: 白板分页条槽位落在顶栏「返回看板」那一行（标题之后、环节计数之前）', () => {
    // 用 primary 学员工作区当探针：它和白板处在同一棵子树里，能拿到宿主槽位时
    // 就把分页条 portal 进去 —— 等价于 InteractiveWhiteboard 的 `pageBarHosted` 分支。
    // 外层刻意不直接用 hook：ExtensionPointRenderer 会无参调用一次注册函数做
    // lazy-factory 探针，直接用 hook 会触发一次无害但吵人的 invalid-hook 告警。
    function PageBarProbeInner() {
      const target = useWhiteboardPageBarPortalTarget();
      if (!target) return <span data-testid="pagebar-no-target" />;
      return <>{createPortal(<span data-testid="pagebar-portaled" />, target)}</>;
    }
    function PageBarProbe() {
      return <PageBarProbeInner />;
    }
    const host = {
      getExtensions: (slot: string) =>
        slot === 'classroom.active_segment.student_main'
          ? [
              {
                id: 'wb',
                pluginId: 'builtin',
                targetType: 'whiteboard',
                slotProps: { primary: true },
                component: PageBarProbe,
              },
            ]
          : [],
    } as unknown as FrontendPluginHost;

    render(
      <PluginHostProvider host={host}>
        <StudentLessonView
          {...allProps}
          activeSegmentId="seg-wb"
          timelineSegments={[{ id: 'seg-wb', type: 'whiteboard', title: '板书' }]}
        />
      </PluginHostProvider>,
    );

    const slot = document.querySelector('[data-wb-pagebar-host]') as HTMLElement;
    expect(slot).toBeTruthy();
    // 与「Back to Dashboard」同一行：槽位必须挂在顶栏 header 内
    expect(slot.closest('header')).toBeTruthy();

    const back = screen.getByText('Back to Dashboard');
    expect(back.compareDocumentPosition(slot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const topic = screen.getByTestId('student-learning-topic');
    expect(topic.compareDocumentPosition(slot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // 槽位真的能收到 portal 内容，而不是一个空占位
    expect(slot.contains(screen.getByTestId('pagebar-portaled'))).toBe(true);
    expect(screen.queryByTestId('pagebar-no-target')).toBeNull();
  });
});
