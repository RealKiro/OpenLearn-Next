import { useMemo } from 'react';
import { ArrowRight, BookOpen, CalendarClock, ClipboardList } from 'lucide-react';
import { formatLocalYMD } from '../../utils/date';

export interface StudentLearningFocusProps {
  studentDashboardData: any;
  lang: 'zh' | 'en';
  setSelectedLesson: (lessonId: string) => void;
  setStudentViewStatus: (status: 'dashboard' | 'lesson' | 'assignment') => void;
  setSelectedAssignment: (ast: any) => void;
  setQuizStudentAnswers: (answers: any) => void;
  setSubAssignmentTab: (tab: string) => void;
  /** Gitee Issue IKW5KV：教师收敛提示文案时不渲染引导说明。 */
  hideGuidance?: boolean;
}

export interface NextLessonPick {
  schedule: any;
  /** 展示用日期（YYYY-MM-DD），跨周时会提到下周对应日 */
  date: string;
  isToday: boolean;
  isNextWeek: boolean;
}

/** 解析 "HH:MM - HH:MM" 时间段；无法解析（如全天）返回 null */
export function parseTimeSlotRange(slot?: string | null): { start: string; end: string } | null {
  const m = /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/.exec((slot || '').trim());
  if (!m) return null;
  return {
    start: `${m[1].padStart(2, '0')}:${m[2]}`,
    end: `${m[3].padStart(2, '0')}:${m[4]}`,
  };
}

function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setDate(d.getDate() + days);
  return formatLocalYMD(d);
}

/**
 * 学习路径中的「最近课节」：优先今天还没结束的课 → 本周后续课 → 下周最早课。
 * 排课是每周重复投影（scheduled_date 已映射到本周），所以跨周时需要 +7 天展示。
 */
export function pickNextLesson(schedules: any[], now: Date = new Date()): NextLessonPick | null {
  const usable = (schedules || []).filter((s) => s?.status !== 'cancelled' && s?.status !== 'holiday');
  if (usable.length === 0) return null;

  const sorted = [...usable].sort((a, b) =>
    `${a.scheduled_date || ''} ${a.time_slot || ''}`.localeCompare(`${b.scheduled_date || ''} ${b.time_slot || ''}`),
  );

  const todayStr = formatLocalYMD(now);
  const nowHM = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  const todayUpcoming = sorted.find((s) => {
    if (s.scheduled_date !== todayStr) return false;
    const range = parseTimeSlotRange(s.time_slot);
    return !range || range.end >= nowHM;
  });
  if (todayUpcoming) return { schedule: todayUpcoming, date: todayStr, isToday: true, isNextWeek: false };

  const laterThisWeek = sorted.find((s) => s.scheduled_date > todayStr);
  if (laterThisWeek) {
    return { schedule: laterThisWeek, date: laterThisWeek.scheduled_date, isToday: false, isNextWeek: false };
  }

  const earliest = sorted[0];
  const nextWeekDate = addDays(earliest.scheduled_date, 7);
  return { schedule: earliest, date: nextWeekDate, isToday: false, isNextWeek: true };
}

/** 未提交作业（服务端已按创建时间倒序返回，保持原顺序即可） */
export function pickPendingAssignments(assignments: any[]): any[] {
  return (assignments || []).filter((a) => !a?.submission_status);
}

/** 需要续学的课程：未完成且进度最高的一门 */
export function pickContinueProgress(progress: any[]): any | null {
  const unfinished = (progress || []).filter(
    (p) => p?.lesson_id && p.completed !== 1 && Number(p.progress_percent) < 100,
  );
  if (unfinished.length === 0) return null;
  return [...unfinished].sort((a, b) => Number(b.progress_percent) - Number(a.progress_percent))[0];
}

export function formatScheduleDate(pick: NextLessonPick, lang: 'zh' | 'en'): string {
  const zh = lang === 'zh';
  const todayStr = formatLocalYMD();
  const tomorrowStr = addDays(todayStr, 1);
  if (pick.date === todayStr) return zh ? '今天' : 'Today';
  if (pick.date === tomorrowStr) return zh ? '明天' : 'Tomorrow';

  const weekday = new Date(`${pick.date}T00:00:00`).getDay();
  const zhNames = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const enNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const name = zh ? zhNames[weekday] : enNames[weekday];
  const prefix = pick.isNextWeek ? (zh ? '下周' : 'Next ') : '';
  return `${prefix}${name}`;
}

const FOCUS_ACTION_CLASS =
  'inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 disabled:pointer-events-none disabled:opacity-50';

/**
 * Issue IKVKVF / 两栏改造：学生首屏「现在该做什么」紧凑提醒条。
 *
 * 原先并排的三块大 tile 与栅格中的待办、课表、课程进度卡片重复展示同一批数据。
 * 这里只保留「数量 + 最近一项 + 一键入口」，详情交给下方栅格卡片，减少纵向空白。
 */
export function StudentLearningFocus(props: StudentLearningFocusProps) {
  const {
    studentDashboardData,
    lang,
    setSelectedLesson,
    setStudentViewStatus,
    setSelectedAssignment,
    setQuizStudentAnswers,
    setSubAssignmentTab,
  } = props;
  const zh = lang === 'zh';

  const pending = useMemo(() => pickPendingAssignments(studentDashboardData?.assignments), [studentDashboardData]);
  const nextLesson = useMemo(() => pickNextLesson(studentDashboardData?.schedules || []), [studentDashboardData]);
  const continueItem = useMemo(() => pickContinueProgress(studentDashboardData?.progress), [studentDashboardData]);

  if (pending.length === 0 && !nextLesson && !continueItem) return null;

  const openAssignment = (ast: any) => {
    setSelectedAssignment(ast);
    setStudentViewStatus('assignment');
    setQuizStudentAnswers({});
    setSubAssignmentTab('quiz');
  };

  const openLesson = (lessonId: string) => {
    setSelectedLesson(lessonId);
    setStudentViewStatus('lesson');
  };

  return (
    <section
      data-testid="student-learning-focus"
      aria-labelledby="student-learning-focus-heading"
      className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-indigo-100/80 bg-gradient-to-r from-indigo-50/70 via-white to-teal-50/60 px-3.5 py-2 sm:px-4"
    >
      <div className="flex shrink-0 items-center gap-2">
        <span className="h-2 w-2 rounded-full bg-indigo-500" aria-hidden="true" />
        <h2 id="student-learning-focus-heading" className="text-xs font-black tracking-tight text-slate-800">
          {zh ? '现在该做什么' : 'What to do now'}
        </h2>
      </div>

      {pending.length > 0 && (
        <button
          type="button"
          data-testid="focus-pending-assignments"
          onClick={() => openAssignment(pending[0])}
          className={`${FOCUS_ACTION_CLASS} border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100 focus-visible:outline-amber-600`}
        >
          <ClipboardList size={13} aria-hidden="true" />
          <span className="shrink-0">{zh ? `${pending.length} 项待提交` : `${pending.length} pending`}</span>
          <span aria-hidden="true" className="shrink-0 text-slate-300">
            ·
          </span>
          <span className="min-w-0 max-w-[14rem] truncate text-slate-600">{pending[0].title}</span>
          <span className="shrink-0">
            {zh ? '开始完成作业' : 'Start'}
            <ArrowRight size={12} className="inline" aria-hidden="true" />
          </span>
        </button>
      )}

      {nextLesson && (
        <button
          type="button"
          disabled={!nextLesson.schedule.lesson_id}
          onClick={() => nextLesson.schedule.lesson_id && openLesson(nextLesson.schedule.lesson_id)}
          title={
            nextLesson.schedule.lesson_id ? undefined : zh ? '该排课尚未关联课程' : 'No lesson linked to this schedule'
          }
          className={`${FOCUS_ACTION_CLASS} border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 focus-visible:outline-indigo-600`}
        >
          <CalendarClock size={13} aria-hidden="true" />
          <span className="shrink-0">{zh ? '进入课节' : 'Open lesson'}</span>
          <span className="min-w-0 max-w-[14rem] truncate">
            · {formatScheduleDate(nextLesson, lang)} {nextLesson.schedule.lesson_title}
          </span>
        </button>
      )}

      {continueItem && pending.length === 0 && !nextLesson && (
        <button
          type="button"
          onClick={() => openLesson(continueItem.lesson_id)}
          className={`${FOCUS_ACTION_CLASS} border-teal-200 bg-teal-50 text-teal-700 hover:bg-teal-100 focus-visible:outline-teal-600`}
        >
          <BookOpen size={13} aria-hidden="true" />
          <span className="shrink-0">{zh ? '继续学习' : 'Resume course'}</span>
          <span className="min-w-0 max-w-[14rem] truncate">· {continueItem.lesson_title}</span>
        </button>
      )}
    </section>
  );
}

export default StudentLearningFocus;
