import { afterEach, describe, expect, it, vi } from 'vitest';
import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ClassroomHome, type ClassroomHomeProps } from '../ClassroomHome';
import type { ClassroomSessionItem } from '../ClassroomSessionManager';

vi.mock('../../../plugin-host/extension-point-renderer', () => ({
  ExtensionPointRenderer: ({ slot, slotProps }: { slot: string; slotProps?: Record<string, unknown> }) => (
    <div data-testid={`ext-slot-${slot}`} data-slot-props={JSON.stringify(slotProps ?? {})} />
  ),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const LESSONS = [
  { id: 'les-1', title: 'Python 进阶' },
  { id: 'les-2', title: 'AI 启蒙' },
];
const CLASSES = [
  { id: 'cls-1', name: '高一 (3) 班' },
  { id: 'cls-2', name: '初二 (1) 班' },
];
const MODES = [
  {
    id: 'lecture',
    name: '讲授式',
    nameEn: 'Lecture',
    description: '',
    descriptionEn: null,
    icon: 'Presentation',
    color: 'indigo',
    isBuiltin: true,
    sortOrder: 10,
  },
];

const SCHEDULES = [
  {
    id: 'sch-1',
    lesson_id: 'les-1',
    lesson_title: 'Python 进阶',
    class_id: 'cls-1',
    class_name: '高一 (3) 班',
    time_slot: '10:30-11:15',
    status: 'scheduled',
  },
];

function session(overrides: Partial<ClassroomSessionItem> = {}): ClassroomSessionItem {
  return {
    id: 'cs-1',
    lessonId: 'les-1',
    lessonTitle: '数据结构复习',
    classId: 'cls-1',
    className: '高一 (3) 班',
    teacherId: 't1',
    stage: 'IN_CLASS_TEACHING',
    teachingModeId: 'lecture',
    teachingModeName: '讲授式',
    checkinCode: '1234',
    focusMode: false,
    startedAt: Date.now() - 60_000,
    endedAt: null,
    createdAt: Date.now() - 120_000,
    stats: { pollCount: 0, exitTicketCount: 0, feedCount: 0 },
    presentCount: 2,
    ...overrides,
  };
}

function json(payload: unknown) {
  return { ok: true, status: 200, json: async () => payload };
}

function makeFetcher(
  opts: { active?: ClassroomSessionItem[]; archived?: ClassroomSessionItem[]; schedules?: any[] } = {},
) {
  const active = opts.active ?? [session()];
  const archived = opts.archived ?? [
    session({
      id: 'cs-arch',
      lessonId: 'les-9',
      lessonTitle: '学期项目答辩',
      className: '高二 (1) 班',
      stage: 'ARCHIVED_REPORT',
      endedAt: Date.now(),
    }),
  ];
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith('/api/schedules/today')) return json({ success: true, schedules: opts.schedules ?? SCHEDULES });
    if (url.includes('/api/classroom/teaching-modes')) return json({ success: true, modes: MODES });
    if (url.includes('/api/classroom/sessions?')) {
      const params = new URL(url, 'http://x').searchParams;
      return params.get('status') === 'archived'
        ? json({ items: archived, total: archived.length })
        : json({ items: active, total: active.length });
    }
    return json({ success: true });
  }) as unknown as typeof fetch;
}

function Harness({
  fetcher,
  active,
  archived,
  initialLesson = null,
  initialClass = null,
  onLaunch = vi.fn(async () => {}),
  onResumeSession = vi.fn(),
  onViewReport = vi.fn(),
  onReopenSession = vi.fn(async () => {}),
  onSessionArchived = vi.fn(),
  onSessionDeleted = vi.fn(),
  onGoToClasses,
  classes = CLASSES,
  schedules,
}: {
  fetcher?: typeof fetch;
  active?: ClassroomSessionItem[];
  archived?: ClassroomSessionItem[];
  initialLesson?: string | null;
  initialClass?: string | null;
  onLaunch?: ClassroomHomeProps['onLaunch'];
  onResumeSession?: ClassroomHomeProps['onResumeSession'];
  onViewReport?: ClassroomHomeProps['onViewReport'];
  onReopenSession?: ClassroomHomeProps['onReopenSession'];
  onSessionArchived?: ClassroomHomeProps['onSessionArchived'];
  onSessionDeleted?: ClassroomHomeProps['onSessionDeleted'];
  onGoToClasses?: () => void;
  classes?: Array<{ id: string; name: string }>;
  schedules?: any[];
}) {
  const [lesson, setLesson] = useState<string | null>(initialLesson);
  const [klass, setKlass] = useState<string | null>(initialClass);
  // 固定 fetcher 引用，避免每次渲染都创建新函数导致教学模式 effect 反复取消。
  const fetcherRef = React.useRef<typeof fetch | null>(null);
  if (!fetcherRef.current) fetcherRef.current = fetcher ?? makeFetcher({ active, archived, schedules });
  return (
    <ClassroomHome
      lessons={LESSONS}
      classes={classes}
      lang="zh"
      addToast={vi.fn()}
      selectedLesson={lesson}
      setSelectedLesson={setLesson}
      liveClassSelectedClassId={klass}
      setLiveClassSelectedClassId={setKlass}
      onLaunch={onLaunch}
      onResumeSession={onResumeSession}
      onViewReport={onViewReport}
      onReopenSession={onReopenSession}
      onSessionArchived={onSessionArchived}
      onSessionDeleted={onSessionDeleted}
      onGoToTimetable={vi.fn()}
      onGoToClasses={onGoToClasses}
      fetcher={fetcherRef.current}
    />
  );
}

describe('ClassroomHome（教师上课首页）', () => {
  it('渲染今日教学排期，点击排期卡片把班级与课程填入快速上课', async () => {
    render(<Harness />);
    expect(await screen.findByText('10:30-11:15')).toBeTruthy();
    fireEvent.click(screen.getByText('10:30-11:15'));
    await waitFor(() => {
      expect((screen.getByTestId('quick-class-select') as HTMLSelectElement).value).toBe('cls-1');
      expect((screen.getByTestId('quick-lesson-select') as HTMLSelectElement).value).toBe('les-1');
    });
  });

  it('课表有时间时显示「上课时间」标签，没有时间时不显示', async () => {
    const { unmount } = render(<Harness />);
    expect(await screen.findByText('上课时间')).toBeTruthy();
    expect(screen.getByText('10:30-11:15')).toBeTruthy();
    unmount();

    render(<Harness schedules={[{ ...SCHEDULES[0], time_slot: null }]} />);
    await waitFor(() => expect(screen.getByText('Python 进阶')).toBeTruthy());
    expect(screen.queryByText('上课时间')).toBeNull();
    expect(screen.queryByText('未定')).toBeNull();
  });

  it('点击排期中的班级只选择该班级，不改变课程', async () => {
    render(<Harness active={[]} />);
    fireEvent.click(await screen.findByTestId('schedule-class-sch-1'));
    await waitFor(() => expect((screen.getByTestId('quick-class-select') as HTMLSelectElement).value).toBe('cls-1'));
    expect((screen.getByTestId('quick-lesson-select') as HTMLSelectElement).value).toBe('');
  });

  it('排期里的班级不存在时提示并引导去创建班级', async () => {
    const onGoToClasses = vi.fn();
    render(
      <Harness
        active={[]}
        schedules={[{ ...SCHEDULES[0], class_id: 'cls-missing', class_name: '已删除班' }]}
        onGoToClasses={onGoToClasses}
      />,
    );
    fireEvent.click(await screen.findByTestId('schedule-class-sch-1'));
    expect(await screen.findByText(/已删除班.*不存在，请先创建该班级/)).toBeTruthy();
    fireEvent.click(screen.getByText('去创建班级'));
    expect(onGoToClasses).toHaveBeenCalledTimes(1);
  });

  it('选好班级与课程后点击开始上课，携带教学模式与 teaching 目标', async () => {
    const onLaunch = vi.fn(async () => {});
    render(<Harness active={[]} initialLesson="les-1" initialClass="cls-1" onLaunch={onLaunch} />);
    await waitFor(() => expect((screen.getByTestId('quick-mode-select') as HTMLSelectElement).value).toBe('lecture'));
    fireEvent.click(screen.getByTestId('quick-start'));
    await waitFor(() =>
      expect(onLaunch).toHaveBeenCalledWith({
        lessonId: 'les-1',
        classId: 'cls-1',
        teachingModeId: 'lecture',
        target: 'teaching',
      }),
    );
  });

  it('未选班级时点击开始上课给出可读提示且不发起开课', async () => {
    const onLaunch = vi.fn(async () => {});
    render(<Harness onLaunch={onLaunch} />);
    fireEvent.click(screen.getByTestId('quick-start'));
    expect(await screen.findByText(/请先选择班级/)).toBeTruthy();
    expect(onLaunch).not.toHaveBeenCalled();
  });

  it('同课同班已有进行中会话时，主按钮变为「回到课堂」并直接恢复', async () => {
    const onResumeSession = vi.fn();
    render(
      <Harness
        active={[session({ lessonId: 'les-1', classId: 'cls-1' })]}
        initialLesson="les-1"
        initialClass="cls-1"
        onResumeSession={onResumeSession}
      />,
    );
    const btn = await screen.findByTestId('quick-start');
    await waitFor(() => expect(btn.textContent).toContain('回到课堂'));
    fireEvent.click(btn);
    await waitFor(() => expect(onResumeSession).toHaveBeenCalledTimes(1));
  });

  it('未结束与已归档在同一个 Tab 区域切换', async () => {
    render(<Harness />);
    expect(await screen.findByText('数据结构复习')).toBeTruthy();
    fireEvent.click(screen.getByTestId('home-tab-archived'));
    expect(await screen.findByText('学期项目答辩')).toBeTruthy();
    expect(screen.queryByText('数据结构复习')).toBeNull();
  });

  it('归档未结束会话会调用归档接口并通知宿主', async () => {
    const onSessionArchived = vi.fn();
    const fetcher = makeFetcher();
    render(<Harness fetcher={fetcher} onSessionArchived={onSessionArchived} />);
    await screen.findByText('数据结构复习');
    fireEvent.click(screen.getByText('归档'));
    await waitFor(() => expect(onSessionArchived).toHaveBeenCalledTimes(1));
    expect((fetcher as any).mock.calls.some(([u]: [string]) => String(u).endsWith('/cs-1/archive'))).toBe(true);
  });

  it('点击课前检查携带 pre-class 目标', async () => {
    const onLaunch = vi.fn(async () => {});
    render(<Harness active={[]} initialLesson="les-1" initialClass="cls-1" onLaunch={onLaunch} />);
    await waitFor(() => expect((screen.getByTestId('quick-mode-select') as HTMLSelectElement).value).toBe('lecture'));
    fireEvent.click(screen.getByTestId('quick-preclass'));
    await waitFor(() =>
      expect(onLaunch).toHaveBeenCalledWith({
        lessonId: 'les-1',
        classId: 'cls-1',
        teachingModeId: 'lecture',
        target: 'pre-class',
      }),
    );
  });

  it('未选齐时点击课前检查给出提示', async () => {
    const onLaunch = vi.fn(async () => {});
    render(<Harness active={[]} onLaunch={onLaunch} />);
    fireEvent.click(screen.getByTestId('quick-preclass'));
    expect(await screen.findByText(/请先选择班级与课程/)).toBeTruthy();
    expect(onLaunch).not.toHaveBeenCalled();
  });

  it('开始上课失败时显示错误提示且不崩溃', async () => {
    const onLaunch = vi.fn(async () => {
      throw new Error('服务端拒绝开课');
    });
    render(<Harness active={[]} initialLesson="les-1" initialClass="cls-1" onLaunch={onLaunch} />);
    await waitFor(() => expect((screen.getByTestId('quick-mode-select') as HTMLSelectElement).value).toBe('lecture'));
    fireEvent.click(screen.getByTestId('quick-start'));
    expect(await screen.findByText('服务端拒绝开课')).toBeTruthy();
  });

  it('同课同班处于课前准备时主按钮为「继续准备」并复用会话推进授课', async () => {
    const onLaunch = vi.fn(async () => {});
    const onResumeSession = vi.fn();
    render(
      <Harness
        active={[session({ stage: 'PRE_CLASS_READY' })]}
        initialLesson="les-1"
        initialClass="cls-1"
        onLaunch={onLaunch}
        onResumeSession={onResumeSession}
      />,
    );
    expect(await screen.findByText('课前准备')).toBeTruthy();
    const btn = screen.getByTestId('quick-start');
    await waitFor(() => expect(btn.textContent).toContain('继续准备'));
    fireEvent.click(btn);
    await waitFor(() => expect(onLaunch).toHaveBeenCalledWith(expect.objectContaining({ target: 'teaching' })));
    expect(onResumeSession).not.toHaveBeenCalled();
  });

  it('已归档会话可以查看简报', async () => {
    const onViewReport = vi.fn();
    render(<Harness active={[]} onViewReport={onViewReport} />);
    fireEvent.click(screen.getByTestId('home-tab-archived'));
    fireEvent.click(await screen.findByTestId('session-report-cs-arch'));
    expect(onViewReport).toHaveBeenCalledTimes(1);
  });

  it('已归档会话可以重新开课', async () => {
    const onReopenSession = vi.fn(async () => {});
    render(<Harness active={[]} onReopenSession={onReopenSession} />);
    fireEvent.click(screen.getByTestId('home-tab-archived'));
    fireEvent.click(await screen.findByTestId('session-reopen-cs-arch'));
    await waitFor(() => expect(onReopenSession).toHaveBeenCalledTimes(1));
  });

  it('删除已归档会话需要二次确认并调用删除接口', async () => {
    const onSessionDeleted = vi.fn();
    const fetcher = makeFetcher({ active: [] });
    render(<Harness fetcher={fetcher} active={[]} onSessionDeleted={onSessionDeleted} />);
    fireEvent.click(screen.getByTestId('home-tab-archived'));
    fireEvent.click(await screen.findByTestId('session-delete-cs-arch'));
    expect(await screen.findByText('删除课堂会话')).toBeTruthy();
    fireEvent.click(screen.getByText('确认删除'));
    await waitFor(() => expect(onSessionDeleted).toHaveBeenCalledTimes(1));
    expect(
      (fetcher as any).mock.calls.some(
        ([u, init]: [string, any]) => String(u).endsWith('/cs-arch') && init?.method === 'DELETE',
      ),
    ).toBe(true);
  });

  it('今日排期加载失败时显示重试入口', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/schedules/today')) return { ok: false, status: 500, json: async () => ({}) };
      if (url.includes('/api/classroom/teaching-modes'))
        return { ok: true, status: 200, json: async () => ({ success: true, modes: MODES }) };
      if (url.includes('/api/classroom/sessions?'))
        return { ok: true, status: 200, json: async () => ({ items: [], total: 0 }) };
      return { ok: true, status: 200, json: async () => ({}) };
    }) as unknown as typeof fetch;
    render(<Harness active={[]} fetcher={fetcher} />);
    expect(await screen.findByText('今日排期加载失败')).toBeTruthy();
    const before = (fetcher as any).mock.calls.filter(([u]: [string]) =>
      String(u).startsWith('/api/schedules/today'),
    ).length;
    fireEvent.click(screen.getByText('重试'));
    await waitFor(() =>
      expect(
        (fetcher as any).mock.calls.filter(([u]: [string]) => String(u).startsWith('/api/schedules/today')).length,
      ).toBeGreaterThan(before),
    );
  });

  it('今日没有排课时显示空态', async () => {
    render(<Harness active={[]} schedules={[]} />);
    expect(await screen.findByText('今天没有排课')).toBeTruthy();
  });

  it('教学模式接口失败时降级为默认模式且可开课', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/schedules/today'))
        return { ok: true, status: 200, json: async () => ({ success: true, schedules: [] }) };
      if (url.includes('/api/classroom/teaching-modes')) return { ok: false, status: 500, json: async () => ({}) };
      if (url.includes('/api/classroom/sessions?'))
        return { ok: true, status: 200, json: async () => ({ items: [], total: 0 }) };
      return { ok: true, status: 200, json: async () => ({}) };
    }) as unknown as typeof fetch;
    const onLaunch = vi.fn(async () => {});
    render(<Harness active={[]} fetcher={fetcher} initialLesson="les-1" initialClass="cls-1" onLaunch={onLaunch} />);
    expect(await screen.findByText('默认模式')).toBeTruthy();
    fireEvent.click(screen.getByTestId('quick-start'));
    await waitFor(() => expect(onLaunch).toHaveBeenCalledWith(expect.objectContaining({ teachingModeId: null })));
  });

  it('没有会话时两个 Tab 都展示空态', async () => {
    render(<Harness active={[]} archived={[]} />);
    expect(await screen.findByText('还没有未结束的课堂')).toBeTruthy();
    fireEvent.click(screen.getByTestId('home-tab-archived'));
    expect(await screen.findByText('还没有已归档的课堂')).toBeTruthy();
  });

  it('未结束列表可以分页加载更多并追加下一页', async () => {
    const page1 = Array.from({ length: 10 }, (_, i) =>
      session({
        id: `cs-a-${i}`,
        lessonId: `les-a-${i}`,
        lessonTitle: `第 ${i + 1} 节`,
        classId: 'cls-1',
        className: '高一 (3) 班',
      }),
    );
    const page2 = [session({ id: 'cs-a-10', lessonId: 'les-a-10', lessonTitle: '第十一节', classId: 'cls-1' })];
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/schedules/today')) return json({ success: true, schedules: [] });
      if (url.includes('/api/classroom/teaching-modes')) return json({ success: true, modes: MODES });
      if (url.includes('/api/classroom/sessions?')) {
        const params = new URL(url, 'http://x').searchParams;
        if (params.get('status') === 'archived') return json({ items: [], total: 0 });
        return Number(params.get('page') || 1) === 2
          ? json({ items: page2, total: 11 })
          : json({ items: page1, total: 11 });
      }
      return json({ success: true });
    }) as unknown as typeof fetch;

    render(<Harness active={page1} fetcher={fetcher} />);
    expect(await screen.findByText('第 1 节')).toBeTruthy();

    const sessionCalls = () =>
      (fetcher as any).mock.calls.filter(([u]: [string]) => String(u).includes('/api/classroom/sessions?'));
    const before = sessionCalls().length;

    fireEvent.click(screen.getByText('加载更多'));
    expect(await screen.findByText('第十一节')).toBeTruthy();
    await waitFor(() => {
      expect(sessionCalls().length).toBeGreaterThan(before);
      expect(
        sessionCalls().some(([u]: [string]) => new URL(String(u), 'http://x').searchParams.get('page') === '2'),
      ).toBe(true);
    });
    // 追加而非替换：第一页内容仍然保留
    expect(screen.getByText('第 1 节')).toBeTruthy();
    // 11/11 已全部加载，加载更多按钮消失
    expect(screen.queryByText('加载更多')).toBeNull();
  });

  it('已归档列表也可以分页加载更多并追加下一页', async () => {
    const archivedPage1 = Array.from({ length: 10 }, (_, i) =>
      session({
        id: `cs-arch-${i}`,
        lessonId: `les-arch-${i}`,
        lessonTitle: `归档第 ${i + 1} 节`,
        stage: 'ARCHIVED_REPORT',
        endedAt: Date.now(),
      }),
    );
    const archivedPage2 = [
      session({
        id: 'cs-arch-10',
        lessonId: 'les-arch-10',
        lessonTitle: '归档第十一节',
        stage: 'ARCHIVED_REPORT',
        endedAt: Date.now(),
      }),
    ];
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/schedules/today')) return json({ success: true, schedules: [] });
      if (url.includes('/api/classroom/teaching-modes')) return json({ success: true, modes: MODES });
      if (url.includes('/api/classroom/sessions?')) {
        const params = new URL(url, 'http://x').searchParams;
        if (params.get('status') === 'active') return json({ items: [], total: 0 });
        return Number(params.get('page') || 1) === 2
          ? json({ items: archivedPage2, total: 11 })
          : json({ items: archivedPage1, total: 11 });
      }
      return json({ success: true });
    }) as unknown as typeof fetch;

    render(<Harness fetcher={fetcher} />);
    fireEvent.click(screen.getByTestId('home-tab-archived'));
    expect(await screen.findByText('归档第 1 节')).toBeTruthy();

    const archivedCalls = () =>
      (fetcher as any).mock.calls.filter(
        ([u]: [string]) =>
          String(u).includes('/api/classroom/sessions?') &&
          new URL(String(u), 'http://x').searchParams.get('status') === 'archived',
      );
    const before = archivedCalls().length;

    fireEvent.click(screen.getByText('加载更多'));
    expect(await screen.findByText('归档第十一节')).toBeTruthy();
    await waitFor(() => {
      expect(archivedCalls().length).toBeGreaterThan(before);
      expect(
        archivedCalls().some(([u]: [string]) => new URL(String(u), 'http://x').searchParams.get('page') === '2'),
      ).toBe(true);
    });
    expect(screen.getByText('归档第 1 节')).toBeTruthy();
    expect(screen.queryByText('加载更多')).toBeNull();
  });

  it('渲染全部 6 个门户扩展槽并传递当前课程 / 班级 / 教学模式上下文', async () => {
    render(<Harness active={[]} initialLesson="les-1" initialClass="cls-1" />);
    const slots = [
      'classroom.portal.telemetry',
      'classroom.portal.course_badge',
      'classroom.portal.teaching_mode',
      'classroom.portal.insight',
      'classroom.portal.preflight',
      'classroom.portal.launch_action',
    ];
    for (const slot of slots) {
      expect(await screen.findByTestId(`ext-slot-${slot}`)).toBeTruthy();
    }
    expect(screen.getByTestId('ext-slot-classroom.portal.course_badge').getAttribute('data-slot-props')).toContain(
      '"lessonId":"les-1"',
    );
    await waitFor(() =>
      expect(screen.getByTestId('ext-slot-classroom.portal.teaching_mode').getAttribute('data-slot-props')).toContain(
        '"selectedModeId":"lecture"',
      ),
    );
    expect(screen.getByTestId('ext-slot-classroom.portal.launch_action').getAttribute('data-slot-props')).toContain(
      '"classId":"cls-1"',
    );
  });
});
