import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react';
import { ClassroomEntryPortal } from '../ClassroomEntryPortal';
import { classLockHint } from '../class-session-lock';

afterEach(cleanup);

const LESSONS = [
  { id: 'les-1', title: 'Python 进阶与图形化编程', timeline: [{ id: 's1', title: '导入', duration: 300 }] },
  { id: 'les-2', title: '人工智能与机器学习启蒙' },
];

const CLASSES = [
  { id: 'cls-1', name: '高一 (3) 班' },
  { id: 'cls-2', name: '初二 (1) 班' },
];

const STUDENTS = [
  { id: 'stu-1', name: '张子豪', student_number: '01' },
  { id: 'stu-2', name: '李晓彤', student_number: '02' },
  { id: 'stu-3', name: '王一诺', student_number: '03' },
  { id: 'stu-4', name: '赵梓涵', student_number: '04' },
];

const MODES = [
  {
    id: 'lecture',
    name: '讲授式',
    nameEn: 'Lecture',
    description: '教师主导讲解',
    descriptionEn: 'Teacher-led',
    icon: 'Presentation',
    color: 'indigo',
    isBuiltin: true,
    sortOrder: 10,
  },
  {
    id: 'inquiry',
    name: '探究式',
    nameEn: 'Inquiry',
    description: '问题驱动',
    descriptionEn: 'Question-driven',
    icon: 'FlaskConical',
    color: 'emerald',
    isBuiltin: true,
    sortOrder: 20,
  },
  {
    id: 'collaborative',
    name: '协作式',
    nameEn: 'Collaborative',
    description: '小组协作',
    descriptionEn: 'Group work',
    icon: 'Users',
    color: 'amber',
    isBuiltin: true,
    sortOrder: 30,
  },
];

/** 门户 API 与物理座位图 API 的成功响应。 */
const okFetcher = (students = STUDENTS) =>
  vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/seats')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          lab_id: 'lab-1',
          seats: students.map((student, index) => ({
            student_id: student.id,
            row_idx: 0,
            col_idx: index,
          })),
        }),
      };
    }
    if (url.endsWith('/api/labs')) {
      return {
        ok: true,
        status: 200,
        json: async () => [{ id: 'lab-1', room_number: 'A-101', rows: 1, cols: 4 }],
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ success: true, modes: MODES }),
    };
  }) as unknown as typeof fetch;

/** 教学模式接口失败响应（用于验证降级不阻塞开课） */
const failingFetcher = () =>
  vi.fn(async () => ({
    ok: false,
    status: 500,
    json: async () => ({ error: '内部错误' }),
  })) as unknown as typeof fetch;

function renderPortal(overrides: Partial<React.ComponentProps<typeof ClassroomEntryPortal>> = {}) {
  const onEnterClassroom = vi.fn().mockResolvedValue(undefined);
  const setSelectedLesson = vi.fn();
  const setLiveClassSelectedClassId = vi.fn();
  const onEditLesson = vi.fn();
  const utils = render(
    <ClassroomEntryPortal
      lessons={LESSONS}
      classes={CLASSES}
      students={STUDENTS}
      selectedLesson={null}
      setSelectedLesson={setSelectedLesson}
      liveClassSelectedClassId={null}
      setLiveClassSelectedClassId={setLiveClassSelectedClassId}
      timelineSegments={[{ id: 's1', title: '导入与热身', duration: 300 }]}
      onlineStudentIds={['stu-1', 'stu-2']}
      lang="zh"
      addToast={vi.fn()}
      onEnterClassroom={onEnterClassroom}
      onEditLesson={onEditLesson}
      fetcher={okFetcher()}
      {...overrides}
    />,
  );
  return { ...utils, onEnterClassroom, setSelectedLesson, setLiveClassSelectedClassId, onEditLesson };
}

describe('ClassroomEntryPortal（互动课堂起始门户）', () => {
  describe('三栏结构渲染', () => {
    it('渲染 STEP1 课程、STEP2 班级、启动区与右栏蓝图', async () => {
      renderPortal();

      expect(await screen.findByText('选择授课课程')).toBeTruthy();
      expect(screen.getByText('挑选授课班级')).toBeTruthy();
      expect(screen.getByText('本节课教学蓝图')).toBeTruthy();
      expect(screen.getByText('开课环境')).toBeTruthy();
      expect(screen.getByRole('button', { name: /开始上课/ })).toBeTruthy();
    });

    it('列出全部课程与班级', async () => {
      renderPortal();
      await screen.findByText('选择授课课程');

      expect(screen.getByText('Python 进阶与图形化编程')).toBeTruthy();
      expect(screen.getByText('人工智能与机器学习启蒙')).toBeTruthy();
      expect(screen.getByText('高一 (3) 班')).toBeTruthy();
      expect(screen.getByText('初二 (1) 班')).toBeTruthy();
    });

    it('can find courses and classes beyond the first six entries', async () => {
      const lessons = [
        ...LESSONS,
        ...Array.from({ length: 6 }, (_, index) => ({ id: `les-extra-${index}`, title: `扩展课程 ${index + 1}` })),
      ];
      const classes = [
        ...CLASSES,
        ...Array.from({ length: 6 }, (_, index) => ({ id: `cls-extra-${index}`, name: `扩展班级 ${index + 1}` })),
      ];
      renderPortal({ lessons, classes });

      expect(await screen.findByText('扩展课程 6')).toBeTruthy();
      expect(screen.getByText('扩展班级 6')).toBeTruthy();
    });

    it('空课节列表时给出引导文案而不是空白', async () => {
      renderPortal({ lessons: [] });
      expect(await screen.findByText(/暂无可用课程/)).toBeTruthy();
    });
  });

  describe('课程与班级选择', () => {
    it('点击课程触发选择并标记选中态', async () => {
      const { setSelectedLesson } = renderPortal();
      await screen.findByText('选择授课课程');

      const card = screen.getByText('Python 进阶与图形化编程').closest('button')!;
      fireEvent.click(card);

      expect(setSelectedLesson).toHaveBeenCalledWith('les-1');
    });

    it('选中课程后卡片呈现已选标记', async () => {
      renderPortal({ selectedLesson: 'les-1' });
      await screen.findByText('选择授课课程');

      // 课程名同时出现在顶部横幅的状态胶囊中，故按 button 过滤出卡片本身
      const card = screen
        .getAllByText('Python 进阶与图形化编程')
        .map((el) => el.closest('button'))
        .find(Boolean) as HTMLElement;
      expect(card.getAttribute('aria-pressed')).toBe('true');
      expect(within(card).getByText('已选')).toBeTruthy();
    });

    it('课程卡片渲染编辑按钮，点击后触发 onEditLesson 且不误触卡片选择', async () => {
      const { onEditLesson, setSelectedLesson } = renderPortal();
      await screen.findByText('选择授课课程');

      const editButtons = screen.getAllByRole('button', { name: /编辑/ });
      expect(editButtons.length).toBe(LESSONS.length);

      // 点击第一个课程卡片的编辑按钮
      fireEvent.click(editButtons[0]);

      expect(onEditLesson).toHaveBeenCalledWith('les-1');
      expect(setSelectedLesson).not.toHaveBeenCalled();
    });

    it('选择班级后展示席位矩阵', async () => {
      const { setLiveClassSelectedClassId } = renderPortal();
      await screen.findByText('挑选授课班级');

      fireEvent.click(screen.getByText('高一 (3) 班'));

      expect(setLiveClassSelectedClassId).toHaveBeenCalledWith('cls-1');
    });

    it('已选班级时渲染席位矩阵与在线状态', async () => {
      renderPortal({ liveClassSelectedClassId: 'cls-1' });
      await screen.findByText('机房座位图');

      expect(screen.getByTitle(/张子豪.*在线/)).toBeTruthy();
      expect(screen.getByTitle(/王一诺.*离线/)).toBeTruthy();
    });

    it('empty roster displays an unassigned physical seating map', async () => {
      renderPortal({ liveClassSelectedClassId: 'cls-1', students: [], fetcher: okFetcher([]) });
      await screen.findByText('机房座位图');

      expect(screen.getByText('空位 (4)')).toBeTruthy();
    });

    it('does not report an empty class roster as preflight-ready', async () => {
      renderPortal({ students: [] });

      expect(await screen.findByText('暂无学生名单')).toBeTruthy();
      expect(screen.getByText('需注意')).toBeTruthy();
    });
  });

  describe('教学模式', () => {
    it('从接口加载并渲染前三项模式', async () => {
      renderPortal();

      expect(await screen.findByText('讲授式')).toBeTruthy();
      expect(screen.getByText('探究式')).toBeTruthy();
      expect(screen.getByText('协作式')).toBeTruthy();
      expect(screen.getByRole('radiogroup', { name: '教学模式' })).toBeTruthy();
    });

    it('默认选中第一项模式，点击可切换', async () => {
      renderPortal();

      const lecture = await screen.findByRole('radio', { name: /讲授式/ });
      const inquiry = screen.getByRole('radio', { name: /探究式/ });
      expect(lecture.getAttribute('aria-checked')).toBe('true');

      fireEvent.click(inquiry);
      await waitFor(() => expect(inquiry.getAttribute('aria-checked')).toBe('true'));
      expect(lecture.getAttribute('aria-checked')).toBe('false');
    });

    it('接口失败时降级为空模式，页面其余部分仍可用', async () => {
      renderPortal({ fetcher: failingFetcher() });

      expect(await screen.findByText('暂无可用模式')).toBeTruthy();
      // 关键：教学模式失效不应连累课程选择与启动按钮
      expect(screen.getByText('Python 进阶与图形化编程')).toBeTruthy();
      expect(screen.getByRole('button', { name: /开始上课/ })).toBeTruthy();
    });
  });

  describe('启动课堂', () => {
    it('未选课程或班级时按钮禁用', async () => {
      renderPortal();
      await screen.findByText('选择授课课程');

      expect(screen.getByRole('button', { name: /开始上课/ })).toHaveProperty('disabled', true);
    });

    it('条件齐备时按钮可用', async () => {
      renderPortal({ selectedLesson: 'les-1', liveClassSelectedClassId: 'cls-1' });
      await screen.findByText('选择授课课程');

      expect(screen.getByRole('button', { name: /开始上课/ })).toHaveProperty('disabled', false);
    });

    it('disables launch when stored course or class selections are stale', async () => {
      renderPortal({ selectedLesson: 'lesson-deleted', liveClassSelectedClassId: 'class-deleted' });
      await screen.findByText('选择授课课程');

      expect(screen.getByRole('button', { name: /开始上课/ })).toHaveProperty('disabled', true);
    });

    it('点击后回调携带课程、班级与所选教学模式', async () => {
      const { onEnterClassroom } = renderPortal({
        selectedLesson: 'les-1',
        liveClassSelectedClassId: 'cls-1',
      });

      const launch = await screen.findByRole('button', { name: /开始上课/ });
      fireEvent.click(launch);

      await waitFor(() =>
        expect(onEnterClassroom).toHaveBeenCalledWith({
          lessonId: 'les-1',
          classId: 'cls-1',
          teachingModeId: 'lecture',
        }),
      );
    });

    it('切换教学模式后回调携带新模式 id', async () => {
      const { onEnterClassroom } = renderPortal({
        selectedLesson: 'les-1',
        liveClassSelectedClassId: 'cls-1',
      });

      fireEvent.click(await screen.findByRole('radio', { name: /协作式/ }));
      fireEvent.click(screen.getByRole('button', { name: /开始上课/ }));

      await waitFor(() =>
        expect(onEnterClassroom).toHaveBeenCalledWith(expect.objectContaining({ teachingModeId: 'collaborative' })),
      );
    });

    it('初始化失败时提示且不抛出未捕获异常', async () => {
      const addToast = vi.fn();
      const onEnterClassroom = vi.fn().mockRejectedValue(new Error('初始化课堂会话失败'));
      renderPortal({
        selectedLesson: 'les-1',
        liveClassSelectedClassId: 'cls-1',
        addToast,
        onEnterClassroom,
      });

      fireEvent.click(await screen.findByRole('button', { name: /开始上课/ }));

      await waitFor(() => expect(addToast).toHaveBeenCalled());
      expect(addToast.mock.calls[0][2]).toBe('error');
    });
  });

  describe('右栏', () => {
    it('按环节时长渲染节奏管道占比', async () => {
      renderPortal({
        timelineSegments: [
          { id: 'a', title: '就绪', duration: 300 },
          { id: 'b', title: '讲授', duration: 1200 },
        ],
      });

      expect(await screen.findByText('课堂节拍节奏设计（25 分钟）')).toBeTruthy();
      expect(screen.getByText('就绪')).toBeTruthy();
      expect(screen.getByText('讲授')).toBeTruthy();
      expect(screen.getByText('5m')).toBeTruthy();
      expect(screen.getByText('20m')).toBeTruthy();
      expect(document.body.textContent).not.toContain('NaN');
    });

    it('教案字符串时长（5m）显示分钟和总时长，进度条按占比铺开', async () => {
      renderPortal({
        timelineSegments: [
          { id: 'seg-1', title: '开场准备', duration: '5m' },
          { id: 'seg-2', title: '讲授新课', duration: '20m' },
          { id: 'seg-3', title: '互动练习', duration: '15m' },
          { id: 'seg-4', title: '课堂总结', duration: '5m' },
        ],
      });

      expect(await screen.findByText('课堂节拍节奏设计（45 分钟）')).toBeTruthy();
      const lecture = screen.getByText('讲授新课').closest('li') as HTMLElement;
      expect(within(lecture).getByText('20m')).toBeTruthy();
      expect((lecture.querySelector('div[style]') as HTMLElement).style.width).toBe('44%');
      const practice = screen.getByText('互动练习').closest('li') as HTMLElement;
      expect(within(practice).getByText('15m')).toBeTruthy();
      expect((practice.querySelector('div[style]') as HTMLElement).style.width).toBe('33%');
      expect(screen.getAllByText('5m').length).toBe(2);
      expect(document.body.textContent).not.toContain('NaN');
    });

    it('旧字段名和混合单位仍汇总成分钟', async () => {
      renderPortal({
        timelineSegments: [
          { id: 'l1', title: '导入', durationMinutes: 8 },
          { id: 'l2', title: '新授', estimatedDurationSeconds: 600 },
          { id: 'l3', title: '小时环节', duration: '1h' },
          { id: 'l4', title: '秒环节', duration: '90s' },
        ],
      });

      expect(await screen.findByText('课堂节拍节奏设计（80 分钟）')).toBeTruthy();
      expect(screen.getByText('8m')).toBeTruthy();
      expect(screen.getByText('10m')).toBeTruthy();
      expect(screen.getByText('60m')).toBeTruthy();
      expect(screen.getByText('2m')).toBeTruthy();
      expect(document.body.textContent).not.toContain('NaN');
    });

    it('时长缺失按默认 5 分钟，无法解析时显示未设置', async () => {
      renderPortal({
        timelineSegments: [
          { id: 'b1', title: '缺时长', duration: null },
          { id: 'b2', title: '乱码时长', duration: 'not-a-time' },
          { id: 'b3', title: '空字符串', duration: '' },
        ],
      });

      expect(await screen.findByText('课堂节拍节奏设计（10 分钟）')).toBeTruthy();
      expect(screen.getAllByText('5m').length).toBe(2);
      const broken = screen.getByText('乱码时长').closest('li') as HTMLElement;
      expect(within(broken).getByText('未设置')).toBeTruthy();
      expect((broken.querySelector('div[style]') as HTMLElement).style.width).toBe('0%');
      expect(document.body.textContent).not.toContain('NaN');
    });

    it('全部时长都无法解析时总时长显示未设置', async () => {
      renderPortal({
        lang: 'en',
        timelineSegments: [{ id: 'x', title: 'Broken', duration: 'nope' }],
      });

      expect(await screen.findByText('Pacing (unset)')).toBeTruthy();
      expect(screen.getByText('Unset')).toBeTruthy();
      expect(document.body.textContent).not.toContain('NaN');
    });

    it('无环节大纲时给出默认授课提示', async () => {
      renderPortal({ timelineSegments: [] });
      expect(await screen.findByText(/暂未配置环节大纲/)).toBeTruthy();
    });

    it('未连接席位被列入课前关注提示', async () => {
      renderPortal();
      expect(await screen.findByText(/王一诺/)).toBeTruthy();
      // 两名学生未连接，各自一条关注提示
      expect(screen.getAllByText(/学生端尚未连接/).length).toBeGreaterThanOrEqual(1);
    });

    it('全员在线时提示无需关注', async () => {
      renderPortal({ onlineStudentIds: STUDENTS.map((s) => s.id) });
      expect(await screen.findByText(/全员席位已连接/)).toBeTruthy();
    });
  });

  describe('下一节课探针与课表入口', () => {
    /**
     * 本组测试不依赖文件顶部共享的 LESSONS / CLASSES fixture，而是为每个用例在内部
     * 拼接一份合成（synthetic）的 schedule 数据。这样：
     *   1. 断言都以本地定义为唯一事实源，避免与其他描述块中的fixture联。
     *   2. 课表接口的返回结构（id / lesson_id / lesson_title / class_id / class_name /
     *      time_slot / scheduled_date）是唯一与后端不变的合约点；其值不需要“看起来像
     *      真实课程名”。
     */
    type ScheduleRow = {
      id: string;
      lesson_id: string;
      lesson_title: string;
      class_id: string;
      class_name: string;
      time_slot: string;
      scheduled_date: string;
    };
    type CourseRef = { lessonId: string; lessonTitle: string; classId: string; className: string };
    const makeSchedule = (course: CourseRef, timeSlot: string, scheduledDate: string): ScheduleRow => ({
      id: `sch-${course.lessonId}-${course.classId}-${timeSlot.replace(':', '')}`,
      lesson_id: course.lessonId,
      lesson_title: course.lessonTitle,
      class_id: course.classId,
      class_name: course.className,
      time_slot: timeSlot,
      scheduled_date: scheduledDate,
    });

    /** 仅拦截 /api/schedules/today；其他调用走默认 okFetcher。 */
    const buildScheduleFetcher = (scheduleMap: Record<string, ScheduleRow[]>) =>
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/schedules/today')) {
          const date = new URL(url, 'http://localhost').searchParams.get('date') || '';
          return {
            ok: true,
            status: 200,
            json: async () => ({ success: true, schedules: scheduleMap[date] || [] }),
          };
        }
        return okFetcher();
      }) as unknown as typeof fetch;

    const ymd = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

    /**
     * 锁定当前“今日”为指定时间点。仅 fake Date，不动 setInterval，
     * 以免 TelemetryIsland 的 1s 计时被冻结、造成测试无法退出。
     * 用 function 声明以免 .tsx 解析 `<T>` 为 JSX。
     */
    function withFrozenNow<T>(d: Date, fn: () => Promise<T>): () => Promise<T> {
      return async () => {
        const RealDate = Date;
        const fixed = d.getTime();
        class FakeDate extends RealDate {
          constructor(...args: any[]) {
            if (args.length === 0) {
              super(fixed);
            } else {
              // @ts-expect-error spread to base ctor
              super(...args);
            }
          }
          static now() {
            return fixed;
          }
        }
        // @ts-expect-error override global Date
        globalThis.Date = FakeDate;
        try {
          return await fn();
        } finally {
          globalThis.Date = RealDate;
        }
      };
    }

    it(
      '今日有未来课时，在顶部 h1 显示「下一节」与时间、班级',
      withFrozenNow(new Date('2026-03-15T10:00:00'), async () => {
        const today = ymd(new Date('2026-03-15T10:00:00'));
        const timeSlot = '11:00-11:45';
        const course: CourseRef = {
          lessonId: 'fixture-lesson-A',
          lessonTitle: 'fixture-lesson-A.title',
          classId: 'fixture-class-X',
          className: 'fixture-class-X.name',
        };
        const fetcher = buildScheduleFetcher({
          [today]: [makeSchedule(course, timeSlot, today)],
        });

        renderPortal({ fetcher });

        // h1 同时打了 role="button"（键盘 / 点击预选），所以走文本匹配最稳。
        const heading = await screen.findByText(/下一节/);
        expect(heading.tagName).toBe('H1');
        // 「今天」是组件内部使用与本项目一致的相对日描述，不以 fixture 表达。
        expect(screen.getByText('今天')).toBeTruthy();
        expect(screen.getByText(timeSlot)).toBeTruthy();
        expect(screen.getByText(course.className)).toBeTruthy();
      }),
    );

    it(
      '今日已全部过时，则顺延到明日的第一个课节',
      withFrozenNow(new Date('2026-03-15T22:00:00'), async () => {
        const today = ymd(new Date('2026-03-15T22:00:00'));
        const tomorrowDate = new Date(today);
        tomorrowDate.setDate(tomorrowDate.getDate() + 1);
        const tomorrow = ymd(tomorrowDate);
        const oldCourse: CourseRef = {
          lessonId: 'fixture-lesson-A',
          lessonTitle: 'fixture-lesson-A.title',
          classId: 'fixture-class-X',
          className: 'fixture-class-X.name',
        };
        const nextCourse: CourseRef = {
          lessonId: 'fixture-lesson-B',
          lessonTitle: 'fixture-lesson-B.title',
          classId: 'fixture-class-Y',
          className: 'fixture-class-Y.name',
        };
        const oldTimeSlot = '08:00-08:45';
        const nextTimeSlot = '09:30-10:15';
        const fetcher = buildScheduleFetcher({
          [today]: [makeSchedule(oldCourse, oldTimeSlot, today)],
          [tomorrow]: [makeSchedule(nextCourse, nextTimeSlot, tomorrow)],
        });

        renderPortal({ fetcher });

        const heading = await screen.findByText(/下一节/);
        expect(heading.tagName).toBe('H1');
        expect(screen.getByText('明天')).toBeTruthy();
        expect(screen.getByText(nextTimeSlot)).toBeTruthy();
      }),
    );

    it(
      '课表为空时显示「今日课表尚未设置」与「前往课表设置」入口',
      withFrozenNow(new Date('2026-03-15T10:00:00'), async () => {
        const onGoToTimetable = vi.fn();
        const fetcher = buildScheduleFetcher({}); // 7 天都空

        renderPortal({ fetcher, onGoToTimetable });

        expect(await screen.findByText(/今日课表尚未设置/)).toBeTruthy();
        const link = screen.getByRole('button', { name: /前往课表设置/ });
        fireEvent.click(link);
        expect(onGoToTimetable).toHaveBeenCalledTimes(1);
      }),
    );

    it(
      '未提供 onGoToTimetable 时不显示「前往课表设置」按钮',
      withFrozenNow(new Date('2026-03-15T10:00:00'), async () => {
        const fetcher = buildScheduleFetcher({});

        renderPortal({ fetcher }); // 未传 onGoToTimetable

        expect(await screen.findByText(/今日课表尚未设置/)).toBeTruthy();
        expect(screen.queryByRole('button', { name: /前往课表设置/ })).toBeNull();
      }),
    );

    it(
      '进行中的同一课节上，点击「下一节」不能改掉已绑定班级',
      withFrozenNow(new Date('2026-03-15T10:00:00'), async () => {
        const today = ymd(new Date('2026-03-15T10:00:00'));
        const course: CourseRef = {
          lessonId: 'les-1',
          lessonTitle: LESSONS[0].title,
          classId: 'cls-2',
          className: '初二 (1) 班',
        };
        const fallback = okFetcher();
        const fetcher = vi.fn(async (input: RequestInfo | URL) => {
          const url = String(input);
          if (url.includes('/api/schedules/today')) {
            return {
              ok: true,
              status: 200,
              json: async () => ({ success: true, schedules: [makeSchedule(course, '14:00-14:45', today)] }),
            };
          }
          if (url.includes('/api/classroom/sessions/')) {
            return {
              ok: true,
              status: 200,
              json: async () => ({
                hasActiveSession: true,
                stage: 'IN_CLASS_TEACHING',
                session: { class_id: 'cls-1' },
              }),
            };
          }
          return fallback(input);
        }) as unknown as typeof fetch;

        const addToast = vi.fn();
        const { setLiveClassSelectedClassId } = renderPortal({
          fetcher,
          addToast,
          selectedLesson: 'les-1',
          liveClassSelectedClassId: 'cls-1',
        });

        expect(await screen.findByTestId('portal-class-lock-hint')).toBeTruthy();
        expect(screen.getByTestId('portal-class-lock-hint').textContent).toContain(classLockHint('zh'));
        expect(screen.getByRole('button', { name: /初二 \(1\) 班/ })).toHaveProperty('disabled', true);

        fireEvent.click(await screen.findByText(/下一节/));

        expect(setLiveClassSelectedClassId).not.toHaveBeenCalledWith('cls-2');
        expect(setLiveClassSelectedClassId).toHaveBeenCalledWith('cls-1');
        expect(addToast).toHaveBeenCalledWith('不能更换班级', classLockHint('zh'), 'warning');
      }),
    );

    it('课前准备阶段回到门户后仍可重选班级', async () => {
      const fallback = okFetcher();
      const fetcher = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/classroom/sessions/')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              hasActiveSession: true,
              stage: 'PRE_CLASS_READY',
              session: { class_id: 'cls-1' },
            }),
          };
        }
        return fallback(input);
      }) as unknown as typeof fetch;

      const { setLiveClassSelectedClassId } = renderPortal({
        fetcher,
        selectedLesson: 'les-1',
        liveClassSelectedClassId: 'cls-1',
      });

      await screen.findByText('挑选授课班级');
      expect(screen.queryByTestId('portal-class-lock-hint')).toBeNull();
      const other = screen.getByRole('button', { name: /初二 \(1\) 班/ });
      expect(other).toHaveProperty('disabled', false);
      fireEvent.click(other);
      expect(setLiveClassSelectedClassId).toHaveBeenCalledWith('cls-2');
    });

    it(
      '点击「下一节」可预选该课的 lessonId 与 classId',
      withFrozenNow(new Date('2026-03-15T10:00:00'), async () => {
        const today = ymd(new Date('2026-03-15T10:00:00'));
        const timeSlot = '14:00-14:45';
        const course: CourseRef = {
          lessonId: 'fixture-lesson-B',
          lessonTitle: 'fixture-lesson-B.title',
          classId: 'fixture-class-Y',
          className: 'fixture-class-Y.name',
        };
        const fetcher = buildScheduleFetcher({
          [today]: [makeSchedule(course, timeSlot, today)],
        });

        const { setSelectedLesson, setLiveClassSelectedClassId } = renderPortal({ fetcher });

        const heading = await screen.findByText(/下一节/);
        fireEvent.click(heading);

        expect(setSelectedLesson).toHaveBeenCalledWith(course.lessonId);
        expect(setLiveClassSelectedClassId).toHaveBeenCalledWith(course.classId);
      }),
    );

    it(
      '课表接口报错时静默降级，不影响开课门户其他功能',
      withFrozenNow(new Date('2026-03-15T10:00:00'), async () => {
        const brokenFetcher = vi.fn(async (input: RequestInfo | URL) => {
          const url = String(input);
          if (url.includes('/api/schedules/today')) {
            return { ok: false, status: 500, json: async () => ({ error: 'down' }) };
          }
          return okFetcher();
        }) as unknown as typeof fetch;

        renderPortal({ fetcher: brokenFetcher });

        // 接口错误 → 与「课表为空」等价的提示状态。
        expect(await screen.findByText(/今日课表尚未设置/)).toBeTruthy();
        // 课程选择与启动按钮依然可用；这些是组件内部可选列表的内容（来自 props
        // 传入的 LESSONS / CLASSES fixture），不是课表接口的返回值。
        expect(screen.getByText(LESSONS[0].title)).toBeTruthy();
        expect(screen.getByRole('button', { name: /开始上课/ })).toBeTruthy();
      }),
    );
  });

  describe('课堂进行中横幅 · 一键归档结束课程', () => {
    /**
     * 模拟「所选课节存在进行中会话（IN_CLASS_TEACHING）」的门户接口，
     * 并记录归档接口的调用（url + init），用于断言一键归档的请求行为。
     */
    const activeSessionFetcher = (options: { archiveOk?: boolean; archiveStatus?: number } = {}) => {
      const { archiveOk = true, archiveStatus = 200 } = options;
      const archiveCalls: { url: string; init?: RequestInit }[] = [];
      const fallback = okFetcher();
      const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/archive')) {
          archiveCalls.push({ url, init });
          if (!archiveOk) {
            return { ok: false, status: archiveStatus, json: async () => ({ error: 'boom' }) };
          }
          return { ok: true, status: 200, json: async () => ({ success: true }) };
        }
        if (url.includes('/api/classroom/sessions/')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              hasActiveSession: true,
              stage: 'IN_CLASS_TEACHING',
              session: { id: 'sess-live-1', class_id: 'cls-1' },
            }),
          };
        }
        return (fallback as unknown as (i: RequestInfo | URL, r?: RequestInit) => Promise<any>)(input, init);
      });
      return { fetcher: fetcher as unknown as typeof fetch, archiveCalls };
    };

    it('「课堂进行中」横幅同时提供「回到课堂」与「一键归档结束课程」入口', async () => {
      const { fetcher } = activeSessionFetcher();
      renderPortal({ fetcher, selectedLesson: 'les-1', liveClassSelectedClassId: 'cls-1' });

      expect(await screen.findByTestId('active-session-banner')).toBeTruthy();
      expect(screen.getByRole('button', { name: /回到课堂/ })).toBeTruthy();
      const archiveBtn = screen.getByTestId('portal-active-session-archive-btn');
      expect(archiveBtn).toBeTruthy();
      expect(archiveBtn).toHaveProperty('disabled', false);
    });

    it('会话缺少 id 时归档按钮禁用，避免误发无效归档请求', async () => {
      const fallback = okFetcher();
      const fetcher = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/classroom/sessions/')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              hasActiveSession: true,
              stage: 'IN_CLASS_TEACHING',
              session: { class_id: 'cls-1' },
            }),
          };
        }
        return fallback(input);
      }) as unknown as typeof fetch;

      renderPortal({ fetcher, selectedLesson: 'les-1', liveClassSelectedClassId: 'cls-1' });

      expect(await screen.findByTestId('active-session-banner')).toBeTruthy();
      expect(screen.getByTestId('portal-active-session-archive-btn')).toHaveProperty('disabled', true);
    });

    it('点击一键归档先弹确认框，取消则不发起归档请求', async () => {
      const { fetcher, archiveCalls } = activeSessionFetcher();
      renderPortal({ fetcher, selectedLesson: 'les-1', liveClassSelectedClassId: 'cls-1' });

      fireEvent.click(await screen.findByTestId('portal-active-session-archive-btn'));

      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText(/一键归档结束课程？/)).toBeTruthy();

      fireEvent.click(within(dialog).getByText('取消'));

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(archiveCalls).toHaveLength(0);
      expect(screen.getByTestId('active-session-banner')).toBeTruthy();
    });

    it('确认归档：POST 归档接口、成功提示、横幅消失且班级锁定解除', async () => {
      const { fetcher, archiveCalls } = activeSessionFetcher();
      const addToast = vi.fn();
      renderPortal({ fetcher, addToast, selectedLesson: 'les-1', liveClassSelectedClassId: 'cls-1' });

      expect(await screen.findByTestId('portal-class-lock-hint')).toBeTruthy();
      fireEvent.click(screen.getByTestId('portal-active-session-archive-btn'));

      const dialog = await screen.findByRole('dialog');
      fireEvent.click(within(dialog).getByRole('button', { name: /确认归档并结束/ }));

      await waitFor(() => expect(archiveCalls).toHaveLength(1));
      expect(archiveCalls[0].url).toBe('/api/classroom/sessions/sess-live-1/archive');
      expect(archiveCalls[0].init?.method).toBe('POST');

      await waitFor(() => expect(screen.queryByTestId('active-session-banner')).toBeNull());
      expect(addToast).toHaveBeenCalledWith('归档成功', expect.stringContaining('已封存'), 'success');
      // 班级锁定解除：锁定提示消失，其他班级卡片恢复可点
      await waitFor(() => expect(screen.queryByTestId('portal-class-lock-hint')).toBeNull());
      expect(screen.getByRole('button', { name: /初二 \(1\) 班/ })).toHaveProperty('disabled', false);
    });

    it('归档失败：错误提示且横幅保留，确认框可再次发起', async () => {
      const { fetcher, archiveCalls } = activeSessionFetcher({ archiveOk: false, archiveStatus: 500 });
      const addToast = vi.fn();
      renderPortal({ fetcher, addToast, selectedLesson: 'les-1', liveClassSelectedClassId: 'cls-1' });

      fireEvent.click(await screen.findByTestId('portal-active-session-archive-btn'));

      const dialog = await screen.findByRole('dialog');
      fireEvent.click(within(dialog).getByRole('button', { name: /确认归档并结束/ }));

      await waitFor(() => expect(archiveCalls).toHaveLength(1));
      await waitFor(() => expect(addToast).toHaveBeenCalledWith('归档失败', 'boom', 'error'));
      // 失败不关闭确认框：教师可直接重试或取消
      expect(screen.getByRole('dialog')).toBeTruthy();
      expect(screen.getByTestId('active-session-banner')).toBeTruthy();
    });
  });
});
