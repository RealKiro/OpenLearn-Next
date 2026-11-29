import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Archive,
  ArrowRight,
  BookOpen,
  CalendarDays,
  Check,
  CheckCircle2,
  Clock,
  Cpu,
  Edit3,
  FlaskConical,
  FolderKanban,
  GraduationCap,
  Layers,
  LayoutGrid,
  Loader2,
  Presentation,
  Rocket,
  Search,
  Server,
  Settings,
  ShieldCheck,
  Sparkles,
  Target,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { ExtensionPointRenderer } from '../../plugin-host/extension-point-renderer';
import { appStore } from '../../store/appStore';
import { useNetworkLatency } from '../../hooks/useNetworkLatency';
import AccessibleDialog, {
  DialogBody,
  DialogButton,
  DialogCloseButton,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/AccessibleDialog';
import { fetchTeachingModes, teachingModeColor, type TeachingMode } from './teaching-modes-client';
import { ComputerLabSeatingMap } from './ComputerLabSeatingMap';
import { DEFAULT_SEGMENT_SECONDS, formatSegmentDuration, resolveSegmentDuration } from '../../utils/timeline-duration';
import { classLockHint, isInProgressClassLocked } from './class-session-lock';

/**
 * ClassroomEntryPortal —— 互动课堂的起始门户（对应 Stitch「课程入口与班级选择门户」设计）。
 *
 * 教师进入互动课堂后先看到本页：确认课程 → 挑选班级（含席位矩阵）→ 选择教学模式
 * → 启动进入授课。布局：顶部「课前指挥条」（左：下一节语境；右：开课环境自检，
 * 进行中态就地切换为回到课堂/归档）+ 左主栏（STEP1/STEP2/启动区）+ 右辅栏（教案蓝图 / 课前洞察）。
 *
 * 实现约定：
 *  - 全部使用项目语义 token（bg-surface / text-main / border-theme / bg-primary-theme…），
 *    因此 light / dark / eyecare / chalkboard 四套主题自动一致，不硬编码 indigo/slate；
 *  - 图标统一 lucide-react（与项目其余 126 个文件一致，不引入第二套图标库）；
 *  - 字号遵循项目「全站不小于 12px」的强制规范，不使用 text-[10px] 这类会被改写的值；
 *  - 六个区域均通过扩展槽位渲染，插件可接入而不必改动本组件：
 *      classroom.portal.telemetry / course_badge / teaching_mode / insight /
 *      preflight / launch_action
 */

export interface ClassroomEntryPortalProps {
  lessons: any[];
  classes: any[];
  students: any[];
  selectedLesson: string | null;
  setSelectedLesson: (id: string | null) => void;
  liveClassSelectedClassId: string | null;
  setLiveClassSelectedClassId: (id: string | null) => void;
  timelineSegments: any[];
  onlineStudentIds: string[];
  lang: string;
  addToast?: (title: string, message: string, type: 'info' | 'success' | 'warning' | 'error') => void;
  /** 点击课程卡片上的「编辑」按钮进入课程编辑器 */
  onEditLesson?: (lessonId: string) => void;
  /** 点击「进入课堂」时回调，由父组件切换到授课阶段 */
  onEnterClassroom: (payload: {
    lessonId: string;
    classId: string;
    teachingModeId: string | null;
  }) => void | Promise<void>;
  /**
   * 课表设置跳转回调（由父组件注入 setTeacherTab('timetable')）。
   * 不传则隐藏「前往课表设置」入口。
   */
  onGoToTimetable?: () => void;
  /** 打开课堂会话与档案管理看板 */
  onOpenSessionManager?: () => void;
  /** 测试注入点；默认使用全局 fetch */
  fetcher?: typeof fetch;
}

/** 教学模式 icon 名（服务端常量的语义名）→ lucide 组件 */
const MODE_ICONS: Record<string, React.ComponentType<{ size?: number | string; className?: string }>> = {
  Presentation,
  FlaskConical,
  Users,
  Sparkles,
  Target,
  BookOpen,
  FolderKanban,
  Layers,
  Cpu,
  GraduationCap,
};

function greetingOf(hour: number, zh: boolean): string {
  if (hour < 6) return zh ? '凌晨好' : 'Good early morning';
  if (hour < 12) return zh ? '上午好' : 'Good morning';
  if (hour < 18) return zh ? '下午好' : 'Good afternoon';
  return zh ? '晚上好' : 'Good evening';
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** 本地 YYYY-MM-DD（避免 toISOString 受时区影响而错位） */
function localYMD(d: Date = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 在 N 天前的本地 YYYY-MM-DD（offset 0 = 今天，1 = 明天，-1 = 昨天） */
function localYMDOffset(daysFromToday: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysFromToday);
  return localYMD(d);
}

/**
 * 从 time_slot 文本（如 "10:30-11:15" / "10:30" / "第1节"）提取起始分钟数。
 * 与服务端 parseTimeSlot 行为一致；无法解析（如离散文本）时返回 null。
 */
function parseStartMinutes(timeSlot: string | null | undefined): number | null {
  if (!timeSlot || typeof timeSlot !== 'string') return null;
  const m = timeSlot.match(/(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

/** 当前时间距离给定 YYYY-MM-DD + HH:MM 还有多少分钟；负值表示已过。 */
function minutesUntil(scheduledDate: string, startMin: number | null, now: Date = new Date()): number | null {
  if (startMin === null) return null;
  const [y, mo, da] = scheduledDate.split('-').map((s) => parseInt(s, 10));
  if (!y || !mo || !da) return null;
  const targetMidnight = new Date(y, mo - 1, da, 0, 0, 0, 0).getTime();
  const nowMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime();
  const daysAhead = Math.round((targetMidnight - nowMidnight) / 86400000);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  return daysAhead * 1440 + startMin - nowMinutes;
}

/** 描述相对日期：今天 / 明天 / 后天 / MM-DD（中文）／ Today / Tomorrow / +N days（英文） */
function relativeDateLabel(scheduledDate: string, zh: boolean, today: string = localYMD()): string {
  if (scheduledDate === today) return zh ? '今天' : 'Today';
  const [y, mo, da] = today.split('-').map((s) => parseInt(s, 10));
  const [y2, mo2, da2] = scheduledDate.split('-').map((s) => parseInt(s, 10));
  const t1 = new Date(y, mo - 1, da).getTime();
  const t2 = new Date(y2, mo2 - 1, da2).getTime();
  const diff = Math.round((t2 - t1) / 86400000);
  if (diff === 1) return zh ? '明天' : 'Tomorrow';
  if (diff === 2) return zh ? '后天' : 'In 2 days';
  if (diff > 2 && diff < 7) return zh ? `${diff} 天后` : `In ${diff} days`;
  return `${pad(mo2)}-${pad(da2)}`;
}

// ── 顶部：开课环境自检 ─────────────────────────────────────────────────────

/**
 * 把原先的「四格遥测岛」与右栏「课前三项自检」合并成一条紧凑的环境清单。
 * 只保留会真实影响开课的三项：课程/班级是否就绪、学生端连接、平台网络；
 * 秒级时钟与「当前设备」属于无信息量指标，已移除（也避免每秒重渲染顶部）。
 */
function EnvironmentChecks({
  hasSelectedLesson,
  hasSelectedClass,
  seatCount,
  onlineCount,
  lang,
}: {
  hasSelectedLesson: boolean;
  hasSelectedClass: boolean;
  seatCount: number;
  onlineCount: number;
  lang: string;
}) {
  const zh = lang === 'zh';
  const { latencyMs, quality, isOnline, measuredAt } = useNetworkLatency();

  const qualityLabel =
    measuredAt === null
      ? zh
        ? '检测中'
        : 'Checking'
      : quality === 'offline'
        ? zh
          ? '离线'
          : 'Offline'
        : quality === 'smooth'
          ? zh
            ? '流畅'
            : 'Smooth'
          : quality === 'fair'
            ? zh
              ? '一般'
              : 'Fair'
            : zh
              ? '较差'
              : 'Poor';

  const networkValue =
    measuredAt === null
      ? qualityLabel
      : !isOnline
        ? qualityLabel
        : latencyMs === null
          ? qualityLabel
          : `${latencyMs} ms · ${qualityLabel}`;

  const items = [
    {
      icon: CheckCircle2,
      label: zh ? '课程与班级' : 'Course & class',
      value: hasSelectedLesson && hasSelectedClass ? (zh ? '已选择' : 'Selected') : zh ? '待选择' : 'Pending',
      ok: hasSelectedLesson && hasSelectedClass,
    },
    {
      icon: Server,
      label: zh ? '学生端在线连接' : 'Student connections',
      value: seatCount ? `${onlineCount}/${seatCount} ${zh ? '在线' : 'online'}` : zh ? '暂无学生名单' : 'No roster',
      ok: seatCount > 0 && onlineCount === seatCount,
    },
    {
      icon: measuredAt === null ? Activity : isOnline ? Wifi : WifiOff,
      label: zh ? '平台网络连接' : 'Platform network',
      value: networkValue,
      ok: measuredAt !== null && isOnline && quality !== 'poor',
    },
  ];
  const allOk = items.every((item) => item.ok);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-2xs font-bold text-subtle inline-flex items-center gap-1.5">
          <ShieldCheck size={12} className="text-primary-theme" />
          {zh ? '开课环境' : 'Launch environment'}
        </span>
        <span
          className={`text-2xs font-bold px-1.5 py-0.5 rounded border ${
            allOk
              ? 'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/70'
              : 'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/70'
          }`}
        >
          {allOk ? (zh ? '全部就绪' : 'All clear') : zh ? '需注意' : 'Attention'}
        </span>
      </div>
      <ul className="flex flex-col gap-1">
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <li key={item.label} className="flex items-center justify-between gap-2.5 text-2xs">
              <span className="flex items-center gap-1.5 min-w-0">
                <Icon size={11} className={item.ok ? 'text-emerald-500' : 'text-amber-500'} />
                <span className="text-main truncate">{item.label}</span>
              </span>
              <span className={`font-mono shrink-0 ${item.ok ? 'text-muted' : 'text-amber-700 dark:text-amber-400'}`}>
                {item.value}
              </span>
            </li>
          );
        })}
      </ul>
      {/* 插件仍可在同一区域追加遥测与自检项 */}
      <ExtensionPointRenderer slot="classroom.portal.telemetry" lang={lang} />
      <ExtensionPointRenderer slot="classroom.portal.preflight" lang={lang} />
    </div>
  );
}

// ── 区块外壳 ───────────────────────────────────────────────────────────────

function Deck({
  step,
  title,
  subtitle,
  aside,
  children,
  className,
}: {
  step?: string;
  title: string;
  subtitle?: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`bg-surface border border-theme rounded-2xl shadow-3xs p-4 ${className ?? ''}`}>
      <header className="flex items-start justify-between gap-3 mb-3.5">
        <div className="flex items-center gap-2.5 min-w-0">
          {step && (
            <span className="w-6 h-6 rounded-lg bg-primary-theme-light text-primary-theme border border-primary-theme font-bold text-2xs flex items-center justify-center shrink-0">
              {step}
            </span>
          )}
          <div className="min-w-0">
            <h3 className="font-bold text-sm text-main truncate">{title}</h3>
            {subtitle && <p className="text-2xs text-muted truncate">{subtitle}</p>}
          </div>
        </div>
        {aside && <div className="shrink-0">{aside}</div>}
      </header>
      {children}
    </section>
  );
}

// ── STEP1 课程选择 ─────────────────────────────────────────────────────────

function CourseDeck({
  lessons,
  selectedLesson,
  onSelect,
  onEditLesson,
  lang,
}: {
  lessons: any[];
  selectedLesson: string | null;
  onSelect: (id: string) => void;
  onEditLesson?: (id: string) => void;
  lang: string;
}) {
  const zh = lang === 'zh';
  const [query, setQuery] = useState('');
  const visibleLessons = lessons.filter((lesson) =>
    String(lesson.title ?? '')
      .toLocaleLowerCase()
      .includes(query.trim().toLocaleLowerCase()),
  );
  return (
    <Deck
      step="01"
      title={zh ? '选择授课课程' : 'Select Course'}
      subtitle={zh ? `共 ${lessons.length} 门关联课` : `${lessons.length} courses available`}
    >
      {lessons.length === 0 ? (
        <p className="text-xs text-muted italic py-6 text-center">
          {zh ? '暂无可用课程，请先在「课程管理」中创建课节' : 'No courses yet — create a lesson first'}
        </p>
      ) : (
        <>
          <label className="relative block mb-3">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
            <input
              type="search"
              aria-label={zh ? '搜索课程' : 'Search courses'}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={zh ? '搜索全部课程...' : 'Search all courses...'}
              className="w-full pl-8 pr-3 py-2 bg-surface-secondary border border-theme rounded-xl text-xs text-main placeholder-muted outline-none focus:border-primary-theme focus:ring-1 focus:ring-primary-theme"
            />
          </label>
          {visibleLessons.length === 0 ? (
            <p className="text-xs text-muted italic py-6 text-center">
              {zh ? '没有匹配的课程' : 'No matching courses'}
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 max-h-[28rem] overflow-y-auto">
              {visibleLessons.map((lesson) => {
                const active = lesson.id === selectedLesson;
                return (
                  <div
                    key={lesson.id}
                    className={`rounded-xl border transition-all flex flex-col justify-between overflow-hidden ${
                      active
                        ? 'border-primary-theme bg-primary-theme-light shadow-3xs'
                        : 'border-theme bg-surface hover:border-primary-theme/60 hover:bg-surface-secondary/60'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelect(lesson.id)}
                      aria-pressed={active}
                      className="text-left p-3.5 pb-2 transition-all cursor-pointer flex flex-col gap-2 w-full focus:outline-none"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-2xs font-mono font-bold text-muted">
                          <Layers size={11} />
                          {zh ? '课节' : 'Lesson'}
                        </span>
                        {active ? (
                          <span className="inline-flex items-center gap-1 text-2xs font-bold text-primary-theme">
                            <CheckCircle2 size={12} />
                            {zh ? '已选' : 'Selected'}
                          </span>
                        ) : (
                          <span className="w-3.5 h-3.5 rounded-full border border-theme" />
                        )}
                      </div>
                      <div className="font-bold text-xs text-main line-clamp-2 leading-relaxed">{lesson.title}</div>
                    </button>

                    <div className="px-3.5 pb-3 pt-1 flex items-center justify-between gap-2 text-2xs text-muted border-t border-theme/30 mt-auto">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <BookOpen size={11} className="shrink-0" />
                        <span className="truncate">
                          {Array.isArray(lesson.timeline)
                            ? zh
                              ? `${lesson.timeline.length} 个环节`
                              : `${lesson.timeline.length} segments`
                            : zh
                              ? '按默认时长授课'
                              : 'Default pacing'}
                        </span>
                      </div>
                      {onEditLesson && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onEditLesson(lesson.id);
                          }}
                          title={zh ? '进入课程编辑器' : 'Edit course in Lesson Editor'}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-2xs font-medium text-primary-theme hover:bg-primary-theme/15 active:scale-95 border border-primary-theme/30 transition-all cursor-pointer shrink-0"
                        >
                          <Edit3 size={11} />
                          <span>{zh ? '编辑' : 'Edit'}</span>
                        </button>
                      )}
                    </div>
                    {/* 插件可在课程卡片上追加徽章/标签 */}
                    <ExtensionPointRenderer
                      slot="classroom.portal.course_badge"
                      lang={lang}
                      slotProps={{ lessonId: lesson.id, lesson, isSelected: active }}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </Deck>
  );
}

// ── 座位矩阵 ───────────────────────────────────────────────────────────────

function SeatMatrix({
  students,
  onlineStudentIds,
  lang,
}: {
  students: any[];
  onlineStudentIds: string[];
  lang: string;
}) {
  const zh = lang === 'zh';
  const seats = useMemo(() => {
    const sorted = [...students].sort((a, b) =>
      String(a.student_number ?? a.name ?? '').localeCompare(String(b.student_number ?? b.name ?? ''), 'zh-Hans-CN', {
        numeric: true,
      }),
    );
    return sorted;
  }, [students]);

  const groups = useMemo(() => {
    if (seats.length === 0) return [] as { title: string; members: any[] }[];
    const per = Math.ceil(seats.length / 4);
    const out: { title: string; members: any[] }[] = [];
    for (let i = 0; i < seats.length; i += per) {
      out.push({
        title: zh ? `第 ${out.length + 1} 组` : `Group ${out.length + 1}`,
        members: seats.slice(i, i + per),
      });
    }
    return out;
  }, [seats, zh]);

  if (seats.length === 0) {
    return (
      <p className="text-xs text-muted italic py-6 text-center">
        {zh ? '该班级暂无学生，请先在「班级管理」中导入名单' : 'No students in this class yet'}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {groups.map((group) => (
        <div key={group.title} className="flex flex-col gap-1.5">
          <div className="text-2xs font-bold text-subtle flex items-center gap-1.5">
            <Users size={11} />
            {group.title}
            <span className="font-mono font-normal">
              · {group.members.length} {zh ? '席' : 'seats'}
            </span>
          </div>
          <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
            {group.members.map((student, idx) => {
              const online = onlineStudentIds.includes(student.id);
              const seatNo = String(student.student_number ?? idx + 1).slice(-2);
              return (
                <div
                  key={student.id}
                  title={`${student.name ?? ''}${online ? (zh ? '（在线）' : ' (online)') : zh ? '（未连接）' : ' (offline)'}`}
                  className={`rounded-lg border px-1.5 py-1.5 flex flex-col items-center gap-0.5 transition-colors ${
                    online
                      ? 'bg-emerald-50 border-emerald-200/80 dark:bg-emerald-950/40 dark:border-emerald-800/70'
                      : 'bg-surface-secondary border-theme-subtle'
                  }`}
                >
                  <span className="font-mono text-2xs font-bold text-muted leading-none">{seatNo}</span>
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${online ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'}`}
                  />
                  <span className="text-2xs text-main truncate w-full text-center leading-tight">
                    {(student.name ?? '').slice(0, 2)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

// ── 教学模式选择器 ─────────────────────────────────────────────────────────

function TeachingModeSelector({
  modes,
  selectedId,
  onSelect,
  loading,
  lang,
}: {
  modes: TeachingMode[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  loading: boolean;
  lang: string;
}) {
  const zh = lang === 'zh';
  const ordered = modes.slice(0, 3);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-2xs font-semibold text-muted flex items-center gap-1.5">
          <Target size={13} className="text-primary-theme" />
          {zh ? '开课默认授课模式：' : 'Default teaching mode:'}
        </span>

        {loading ? (
          <span className="inline-flex items-center gap-1.5 text-2xs text-muted">
            <Loader2 size={12} className="animate-spin" />
            {zh ? '加载中…' : 'Loading…'}
          </span>
        ) : ordered.length === 0 ? (
          <span className="text-2xs text-subtle italic">{zh ? '暂无可用模式' : 'No modes available'}</span>
        ) : (
          <div
            role="radiogroup"
            aria-label={zh ? '教学模式' : 'Teaching mode'}
            className="grid grid-cols-3 p-1 rounded-xl bg-surface-secondary border border-theme gap-1 min-w-[260px]"
          >
            {ordered.map((mode) => {
              const active = mode.id === selectedId;
              const Icon = MODE_ICONS[mode.icon] ?? BookOpen;
              const tone = teachingModeColor(mode.color);
              return (
                <button
                  key={mode.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => onSelect(mode.id)}
                  title={zh ? mode.description : (mode.descriptionEn ?? mode.description)}
                  className={`px-2.5 py-1.5 rounded-lg text-2xs font-semibold transition-all cursor-pointer flex items-center justify-center gap-1.5 truncate ${
                    active
                      ? `bg-surface border shadow-3xs ${tone.chipActive}`
                      : 'text-muted hover:text-main hover:bg-surface/60 border border-transparent'
                  }`}
                >
                  <Icon size={12} className={active ? tone.iconActive : ''} />
                  <span className="truncate">{zh ? mode.name : (mode.nameEn ?? mode.name)}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* 插件可注册自定义教学模式 */}
      <ExtensionPointRenderer
        slot="classroom.portal.teaching_mode"
        lang={lang}
        slotProps={{
          modes,
          selectedModeId: selectedId,
          onSelect,
          registerHint: zh
            ? '插件可通过 classroom.portal.teaching_mode 槽位注册自定义教学模式'
            : 'Plugins can add modes via the classroom.portal.teaching_mode slot',
        }}
      />
    </div>
  );
}

// ── STEP2 班级与分配 ───────────────────────────────────────────────────────

function ClassroomDeck({
  classes,
  students,
  selectedClassId,
  onSelectClass,
  classLocked = false,
  onlineStudentIds,
  modes,
  selectedModeId,
  onSelectMode,
  modesLoading,
  fetcher,
  lang,
}: {
  classes: any[];
  students: any[];
  selectedClassId: string | null;
  onSelectClass: (id: string) => void;
  /** 进行中会话：班级卡片不可改，需先结束本节课。 */
  classLocked?: boolean;
  onlineStudentIds: string[];
  modes: TeachingMode[];
  selectedModeId: string | null;
  onSelectMode: (id: string) => void;
  modesLoading: boolean;
  fetcher?: typeof fetch;
  lang: 'zh' | 'en';
}) {
  const zh = lang === 'zh';
  const [query, setQuery] = useState('');
  const visibleClasses = classes.filter((klass) =>
    String(klass.name ?? '')
      .toLocaleLowerCase()
      .includes(query.trim().toLocaleLowerCase()),
  );
  const onlineCount = students.filter((s) => onlineStudentIds.includes(s.id)).length;
  const readiness = students.length ? Math.round((onlineCount / students.length) * 100) : 0;
  const { latencyMs } = useNetworkLatency();

  return (
    <Deck
      step="02"
      title={zh ? '挑选授课班级' : 'Pick Class'}
      subtitle={classLocked ? classLockHint(lang) : zh ? '选择本节课面向的班级' : 'Choose the class for this session'}
      aside={
        <span className="text-2xs font-semibold text-muted inline-flex items-center gap-1.5">
          <Activity size={11} className="text-emerald-500" />
          {zh ? `${onlineCount} 节点在线` : `${onlineCount} nodes online`}
        </span>
      }
    >
      <div className="flex flex-col gap-2.5">
        {classLocked && (
          <p
            data-testid="portal-class-lock-hint"
            role="status"
            className="text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2"
          >
            {classLockHint(lang)}
          </p>
        )}
        {classes.length === 0 ? (
          <p className="text-xs text-muted italic py-3 text-center">
            {zh ? '暂无班级，请先在「班级管理」中创建' : 'No classes yet'}
          </p>
        ) : (
          <>
            {/* 紧凑工具栏：统计与快速检索 */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs text-muted">
                <Users size={13} className="text-primary-theme shrink-0" />
                <span>
                  {zh ? `共 ${classes.length} 个班级` : `${classes.length} classes total`}
                  {query.trim() &&
                    (zh ? ` · 筛选出 ${visibleClasses.length} 个` : ` · ${visibleClasses.length} matched`)}
                </span>
              </div>
              {classes.length > 2 && (
                <label className="relative block w-44 sm:w-52 shrink-0">
                  <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
                  <input
                    type="search"
                    aria-label={zh ? '搜索班级' : 'Search classes'}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder={zh ? '筛选班级...' : 'Filter classes...'}
                    className="w-full pl-7 pr-2.5 py-1 bg-surface-secondary border border-theme rounded-lg text-xs text-main placeholder-muted outline-none focus:border-primary-theme focus:ring-1 focus:ring-primary-theme transition-all"
                  />
                </label>
              )}
            </div>

            {visibleClasses.length === 0 ? (
              <p className="text-xs text-muted italic py-3 text-center">
                {zh ? '没有匹配的班级' : 'No matching classes'}
              </p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 max-h-48 overflow-y-auto">
                {visibleClasses.map((klass) => {
                  const active = klass.id === selectedClassId;
                  return (
                    <button
                      key={klass.id}
                      type="button"
                      onClick={() => {
                        if (classLocked) return;
                        onSelectClass(klass.id);
                      }}
                      disabled={classLocked}
                      aria-pressed={active}
                      title={classLocked ? classLockHint(lang) : undefined}
                      className={`group text-left rounded-xl border px-3 py-2 transition-all flex items-center justify-between gap-2 min-w-0 ${
                        classLocked ? 'cursor-not-allowed opacity-80' : 'cursor-pointer'
                      } ${
                        active
                          ? 'border-primary-theme bg-primary-theme-light shadow-3xs ring-1 ring-primary-theme/30'
                          : 'border-theme bg-surface hover:border-primary-theme hover:bg-surface-secondary'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            active ? 'bg-primary-theme' : 'bg-muted/40 group-hover:bg-primary-theme/60'
                          }`}
                        />
                        <span className="font-bold text-xs text-main truncate">{klass.name}</span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {klass.student_count !== undefined && (
                          <span className="text-2xs font-mono text-muted">
                            {klass.student_count}
                            {zh ? '人' : ''}
                          </span>
                        )}
                        {active && (
                          <span className="inline-flex items-center gap-0.5 text-2xs font-bold text-primary-theme">
                            <Check size={12} className="stroke-[3]" />
                            <span>{zh ? '已选' : 'Selected'}</span>
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </>
        )}

        {selectedClassId && (
          <ComputerLabSeatingMap
            classId={selectedClassId}
            students={students}
            onlineStudentIds={onlineStudentIds}
            lang={lang}
            fetcher={fetcher}
          />
        )}

        <TeachingModeSelector
          modes={modes}
          selectedId={selectedModeId}
          onSelect={onSelectMode}
          loading={modesLoading}
          lang={lang}
        />
      </div>
    </Deck>
  );
}

// ── 底部启动区 ─────────────────────────────────────────────────────────────

function LaunchDeck({
  lessonTitle,
  className,
  seatCount,
  canLaunch,
  launching,
  onLaunch,
  lang,
}: {
  lessonTitle: string;
  className: string;
  seatCount: number;
  canLaunch: boolean;
  launching: boolean;
  onLaunch: () => void;
  lang: string;
}) {
  const zh = lang === 'zh';
  return (
    <div className="sticky bottom-4 z-20 bg-surface border border-theme rounded-2xl shadow-3xs px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2 min-w-0 text-xs">
        <span
          aria-hidden="true"
          className={`w-1.5 h-1.5 rounded-full shrink-0 ${canLaunch ? 'bg-emerald-500' : 'bg-amber-500'}`}
        />
        <span className="font-bold text-main truncate">
          {lessonTitle || (zh ? '未选择课程' : 'No course selected')}
        </span>
        <span className="text-2xs text-muted truncate">
          {className ? `· ${className}` : ''}
          {seatCount ? ` · ${seatCount}${zh ? '席' : ' seats'}` : ''}
        </span>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {/* 插件可在启动区附加操作（如“预览教案与沙箱”） */}
        <ExtensionPointRenderer slot="classroom.portal.launch_action" lang={lang} slotProps={{ canLaunch }} />
        <button
          type="button"
          onClick={onLaunch}
          disabled={!canLaunch || launching}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-primary-theme text-white hover:bg-primary-theme-hover transition-colors shadow-3xs disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
        >
          {launching ? <Loader2 size={13} className="animate-spin" /> : <Rocket size={13} />}
          <span>{zh ? '开始上课' : 'Start Class'}</span>
          <ArrowRight size={13} />
        </button>
      </div>
    </div>
  );
}

// ── 右栏：教案蓝图 + 节奏管道 ──────────────────────────────────────────────

function LessonBlueprint({
  lessonTitle,
  timelineSegments,
  lang,
}: {
  lessonTitle: string;
  timelineSegments: any[];
  lang: string;
}) {
  const zh = lang === 'zh';
  const locale = zh ? 'zh' : 'en';
  const segments = timelineSegments ?? [];
  const resolved = segments.map((seg) => resolveSegmentDuration(seg, { fallbackSeconds: DEFAULT_SEGMENT_SECONDS }));
  const totalSeconds = resolved.reduce((acc, item) => {
    const seconds = item.seconds;
    return seconds != null && Number.isFinite(seconds) ? acc + seconds : acc;
  }, 0);
  const hasDuration = resolved.some((item) => item.seconds != null && Number.isFinite(item.seconds));
  const totalMinutes = hasDuration ? Math.round(totalSeconds / 60) : null;
  const pacingLabel =
    totalMinutes == null
      ? zh
        ? '课堂节拍节奏设计（未设置）'
        : 'Pacing (unset)'
      : zh
        ? `课堂节拍节奏设计（${totalMinutes} 分钟）`
        : `Pacing (${totalMinutes} min)`;

  return (
    <Deck
      title={zh ? '本节课教学蓝图' : 'Lesson Blueprint'}
      subtitle={lessonTitle || (zh ? '未选择课程' : 'No course selected')}
    >
      <div className="flex flex-col gap-3">
        <div>
          <div className="text-2xs font-bold text-subtle mb-1.5 flex items-center gap-1.5">
            <BookOpen size={11} />
            {pacingLabel}
          </div>
          {segments.length === 0 ? (
            <p className="text-2xs text-muted italic">
              {zh ? '暂未配置环节大纲，将在课中按默认时长授课' : 'No segments configured yet'}
            </p>
          ) : (
            <ol className="flex flex-col gap-1.5">
              {segments.slice(0, 6).map((seg, idx) => {
                const seconds = resolved[idx]?.seconds ?? null;
                const label = formatSegmentDuration(seconds, locale);
                const width =
                  seconds != null && totalSeconds > 0 ? Math.max(8, Math.round((seconds / totalSeconds) * 100)) : 0;
                return (
                  <li key={seg.id || idx} className="flex flex-col gap-1">
                    <div className="flex items-center justify-between gap-2 text-2xs">
                      <span className="flex items-center gap-1.5 min-w-0">
                        <span className="w-4 h-4 rounded bg-primary-theme-light text-primary-theme font-bold flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                        <span className="font-semibold text-main truncate">{seg.title}</span>
                      </span>
                      <span className="font-mono text-muted shrink-0">{label.compact}</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-surface-secondary overflow-hidden">
                      <div className="h-full rounded-full bg-primary-theme" style={{ width: `${width}%` }} />
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      </div>
    </Deck>
  );
}

// ── 右栏：课前洞察（扩展点 + 内置兜底） ────────────────────────────────────

function InsightDeck({
  students,
  onlineStudentIds,
  lang,
}: {
  students: any[];
  onlineStudentIds: string[];
  lang: string;
}) {
  const zh = lang === 'zh';
  // 内置简化实现：把尚未连接的席位列为「需关注」，作为插件不可用时的兜底。
  // 真正的 AI 学情诊断可由插件通过 classroom.portal.insight 槽位替换。
  const offline = students.filter((s) => !onlineStudentIds.includes(s.id)).slice(0, 2);

  return (
    <Deck
      title={zh ? '课前学生状态' : 'Pre-class Student Status'}
      subtitle={zh ? '依据当前在线连接提示' : 'Based on current online connections'}
      aside={<Sparkles size={13} className="text-primary-theme" />}
    >
      <div className="flex flex-col gap-2">
        {students.length === 0 ? (
          <p className="text-2xs text-muted py-3 text-center">
            {zh ? '当前班级没有学生名单，暂时无法判断在线状态' : 'No student roster is available to assess connections'}
          </p>
        ) : offline.length === 0 ? (
          <p className="text-2xs text-muted py-3 text-center inline-flex items-center justify-center gap-1.5">
            <ShieldCheck size={12} className="text-emerald-500" />
            {zh ? '全员席位已连接，暂无需要关注的学生' : 'All seats connected — nothing needs attention'}
          </p>
        ) : (
          offline.map((student) => (
            <div
              key={student.id}
              className="rounded-xl border border-amber-200/80 bg-amber-50/70 dark:bg-amber-950/30 dark:border-amber-800/70 p-2.5 flex gap-2.5"
            >
              <div className="w-7 h-7 rounded-lg bg-surface border border-amber-200/80 dark:border-amber-800/70 flex items-center justify-center font-bold text-2xs text-amber-700 dark:text-amber-300 shrink-0">
                {(student.name ?? '?').slice(0, 1)}
              </div>
              <div className="min-w-0">
                <div className="text-2xs font-bold text-main truncate">
                  {student.name}
                  {student.student_number ? (
                    <span className="font-mono font-normal text-muted"> · {student.student_number}</span>
                  ) : null}
                </div>
                <p className="text-2xs text-muted leading-relaxed">
                  {zh
                    ? '学生端尚未连接，建议课前确认设备或网络状态。'
                    : 'Student端 not connected yet — check device or network.'}
                </p>
              </div>
              <AlertTriangle size={12} className="text-amber-500 shrink-0 mt-0.5" />
            </div>
          ))
        )}
        {/* 插件可注册自定义课前洞察卡（如基于历史成绩的 AI 诊断） */}
        <ExtensionPointRenderer
          slot="classroom.portal.insight"
          lang={lang}
          slotProps={{ students, onlineStudentIds }}
        />
      </div>
    </Deck>
  );
}

// ── 右栏：课堂工具 ─────────────────────────────────────────────────────────

/**
 * 右栏的第三个信息块：把「档案入口」和「调整本节课程」放在这里，
 * 既恢复低频入口的可发现性，也让右栏高度更接近左栏，减少大面积留白。
 */
function ClassToolsDeck({
  lessonId,
  onOpenSessionManager,
  onEditLesson,
  lang,
}: {
  lessonId?: string;
  onOpenSessionManager?: () => void;
  onEditLesson?: (id: string) => void;
  lang: string;
}) {
  const zh = lang === 'zh';
  const actions: {
    key: string;
    icon: typeof FolderKanban;
    title: string;
    desc: string;
    onClick: () => void;
  }[] = [];

  if (onOpenSessionManager) {
    actions.push({
      key: 'archive',
      icon: FolderKanban,
      title: zh ? '课堂会话与档案' : 'Sessions & archive',
      desc: zh ? '历史与归档' : 'Past classes & archive',
      onClick: onOpenSessionManager,
    });
  }
  if (lessonId && onEditLesson) {
    actions.push({
      key: 'edit',
      icon: Edit3,
      title: zh ? '调整本节课程' : 'Adjust this lesson',
      desc: zh ? '环节与节奏' : 'Segments & pacing',
      onClick: () => onEditLesson(lessonId),
    });
  }

  if (actions.length === 0) return null;

  return (
    <section className="bg-surface border border-theme rounded-2xl shadow-3xs p-3">
      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="text-2xs font-bold text-subtle">{zh ? '课堂工具' : 'Class tools'}</span>
        <span className="text-2xs text-muted">{zh ? '档案与课程' : 'Archive & lesson'}</span>
      </div>
      <div className={`grid gap-2 ${actions.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>
        {actions.map((action) => {
          const Icon = action.icon;
          return (
            <button
              key={action.key}
              type="button"
              onClick={action.onClick}
              className="group h-12 w-full min-w-0 rounded-xl border border-theme bg-surface px-2.5 flex items-center gap-2 hover:border-primary-theme hover:bg-surface-secondary transition-all cursor-pointer"
            >
              <span className="w-6 h-6 rounded-lg bg-primary-theme-light border border-primary-theme/40 text-primary-theme flex items-center justify-center shrink-0">
                <Icon size={13} />
              </span>
              <span className="min-w-0 flex-1 text-left">
                <span className="block text-2xs font-bold text-main truncate">{action.title}</span>
                <span className="block text-2xs text-muted truncate">{action.desc}</span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

// ── 主组件 ─────────────────────────────────────────────────────────────────

export function ClassroomEntryPortal({
  lessons,
  classes,
  students,
  selectedLesson,
  setSelectedLesson,
  liveClassSelectedClassId,
  setLiveClassSelectedClassId,
  timelineSegments,
  onlineStudentIds,
  lang,
  addToast,
  onEditLesson,
  onEnterClassroom,
  onGoToTimetable,
  onOpenSessionManager,
  fetcher,
}: ClassroomEntryPortalProps) {
  const zh = lang === 'zh';
  const [modes, setModes] = useState<TeachingMode[]>([]);
  const [selectedModeId, setSelectedModeId] = useState<string | null>(null);
  const [modesLoading, setModesLoading] = useState(true);
  const [launching, setLaunching] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // 加载教学模式（服务端已合并内置与自定义；失败时静默降级，不阻塞开课）
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await fetchTeachingModes(fetcher);
        if (cancelled || !mountedRef.current) return;
        setModes(list);
        setSelectedModeId((prev) => prev ?? list[0]?.id ?? null);
      } catch {
        if (!cancelled && mountedRef.current) setModes([]);
      } finally {
        if (!cancelled && mountedRef.current) setModesLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [fetcher]);

  // ── 下一节课探针：拉取今日课表；空则顺延到明日，最多看 7 天 ──
  // 失败 / 未配置时静默降级，不阻塞开课门户主流程。
  interface NextSchedule {
    id: string;
    lesson_id: string | null;
    lesson_title: string;
    class_id: string;
    class_name: string;
    scheduled_date: string;
    time_slot: string | null;
    startMinutes: number | null;
  }
  const [nextSchedule, setNextSchedule] = useState<NextSchedule | null>(null);
  const [nextScheduleLoaded, setNextScheduleLoaded] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const doFetch = fetcher ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
    const today = localYMD();
    const probeOneDay = async (date: string): Promise<NextSchedule | null> => {
      try {
        const res = await doFetch(`/api/schedules/today?date=${encodeURIComponent(date)}`);
        if (!res || !res.ok) return null;
        const data = (await res.json()) as { success?: boolean; schedules?: any[] };
        const list = (data?.success && Array.isArray(data.schedules) ? data.schedules : []) as any[];
        // 同一天内按 time_slot 起始时间升序
        const sorted = [...list].sort((a, b) => {
          const sa = parseStartMinutes(a?.time_slot);
          const sb = parseStartMinutes(b?.time_slot);
          if (sa === null && sb === null) return 0;
          if (sa === null) return 1;
          if (sb === null) return -1;
          return sa - sb;
        });
        for (const s of sorted) {
          const startMin = parseStartMinutes(s?.time_slot);
          if (date === today) {
            // 今日只保留还未开始的课；若整点不可解析则视为未来
            if (startMin === null) {
              return toNext(s, date, null);
            }
            const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
            if (startMin > nowMin) return toNext(s, date, startMin);
          } else {
            // 未来天：直接取第一项
            return toNext(s, date, startMin);
          }
        }
        return null;
      } catch {
        return null;
      }
    };
    const toNext = (s: any, date: string, startMin: number | null): NextSchedule | null => {
      if (!s) return null;
      return {
        id: String(s.id ?? ''),
        lesson_id: s.lesson_id ?? null,
        lesson_title: s.lesson_title || (zh ? '未设定内容' : 'Unspecified lesson'),
        class_id: String(s.class_id ?? ''),
        class_name: s.class_name || (zh ? '未指定班级' : 'Unspecified class'),
        scheduled_date: String(s.scheduled_date ?? date),
        time_slot: s.time_slot ?? null,
        startMinutes: startMin,
      };
    };
    (async () => {
      let found: NextSchedule | null = null;
      for (let offset = 0; offset < 7 && !found; offset++) {
        const date = localYMDOffset(offset);
        // 跳过今天零点之前（已不可能进入未来）
        if (offset === 0) {
          found = await probeOneDay(date);
        } else {
          found = await probeOneDay(date);
        }
        if (cancelled) return;
      }
      if (!cancelled) {
        setNextSchedule(found);
        setNextScheduleLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetcher]);

  // ── 课堂会话恢复：探测所选课程是否有进行中的会话 ──
  const [activeSession, setActiveSession] = useState<{
    lessonId: string;
    /** 服务端会话 id，用于「一键归档结束课程」直接调用归档接口 */
    sessionId: string | null;
    stage: string;
    classId: string | null;
    classLocked: boolean;
  } | null>(null);
  const classLockRef = useRef<{ lessonId: string; classId: string } | null>(null);
  const [resuming, setResuming] = useState(false);
  const isSelectedLessonAccessible = Boolean(
    selectedLesson && (lessons.length === 0 || lessons.some((l) => l.id === selectedLesson)),
  );
  useEffect(() => {
    let cancelled = false;
    setActiveSession(null);
    classLockRef.current = null;
    if (!selectedLesson || !isSelectedLessonAccessible) return;
    const doFetch = fetcher ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
    doFetch(`/api/classroom/sessions/${encodeURIComponent(selectedLesson)}`)
      .then((res) => (res && res.ok ? res.json() : null))
      .then((data: any) => {
        if (cancelled || !data?.hasActiveSession) return;
        const classLocked = isInProgressClassLocked(data.stage);
        const classId = data.session?.class_id ? String(data.session.class_id) : null;
        if (!classLocked) return;
        // classId 取自会话行（开课时已确定）。进行中时本地选择不能覆盖它。
        setActiveSession({
          lessonId: selectedLesson,
          sessionId: data.session?.id ? String(data.session.id) : null,
          stage: data.stage,
          classId,
          classLocked: true,
        });
        if (classId) {
          classLockRef.current = { lessonId: selectedLesson, classId };
          setLiveClassSelectedClassId(classId);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [selectedLesson, isSelectedLessonAccessible, fetcher, setLiveClassSelectedClassId]);

  const currentLesson = useMemo(() => lessons.find((l) => l.id === selectedLesson) ?? null, [lessons, selectedLesson]);
  const currentClass = useMemo(
    () => classes.find((c) => c.id === liveClassSelectedClassId) ?? null,
    [classes, liveClassSelectedClassId],
  );

  const onlineCount = students.filter((s) => onlineStudentIds.includes(s.id)).length;
  const canLaunch = Boolean(currentLesson) && Boolean(currentClass);

  const startClock = new Date();
  const zhGreeting = greetingOf(startClock.getHours(), true);
  const enGreeting = greetingOf(startClock.getHours(), false);

  /** P4: 回到进行中的课堂 —— 走同一 onEnterClassroom，LiveClassroomView 端会按恢复协议还原现场 */
  const handleResume = useCallback(async () => {
    if (!currentLesson) return;
    // 进行中会话以服务端绑定的班级为准，本地下拉 / 下一节课改过的班级不能带进去。
    const sessionForLesson = activeSession?.lessonId === currentLesson.id ? activeSession : null;
    const resumeClassId =
      (sessionForLesson?.classLocked ? sessionForLesson.classId : null) ??
      currentClass?.id ??
      sessionForLesson?.classId ??
      null;
    if (!resumeClassId) return;
    setResuming(true);
    try {
      await onEnterClassroom({
        lessonId: currentLesson.id,
        classId: resumeClassId,
        teachingModeId: selectedModeId,
      });
    } catch (e) {
      addToast?.(
        zh ? '回到课堂失败' : 'Failed to resume classroom',
        e instanceof Error ? e.message : String(e),
        'error',
      );
    } finally {
      if (mountedRef.current) setResuming(false);
    }
  }, [activeSession, addToast, currentClass, currentLesson, onEnterClassroom, selectedModeId, zh]);

  // ── 「一键归档结束课程」：在「课堂进行中」横幅（回到课堂处）就地结束课节 ──
  //
  // 此前教师想结束横幅里的课节，只能「回到课堂 → 结课通票 → 学情简报 → 归档并结束课堂」
  // 四步；现在直接复用既有幂等接口 POST /api/classroom/sessions/:sessionId/archive
  // （与学情简报页 / 会话管理页 / 进行中列表三个入口同一链路），一次确认即封存会话、
  // 广播 classroom:stage_changed，班级锁定随之解除。
  const [archiveConfirmOpen, setArchiveConfirmOpen] = useState(false);
  const [archiving, setArchiving] = useState(false);

  /** 归档成功后清理本门户的会话恢复与班级锁定状态，让横幅消失、班级可重选 */
  const releaseActiveSessionLock = useCallback(() => {
    setActiveSession(null);
    classLockRef.current = null;
  }, []);

  const handleArchiveActiveSession = useCallback(async () => {
    const sessionId = activeSession?.sessionId;
    if (!sessionId) {
      addToast?.(
        zh ? '暂时无法归档' : 'Cannot Archive Yet',
        zh ? '未获取到课堂会话 id，请刷新门户后重试。' : 'Session id unavailable. Refresh the portal and retry.',
        'warning',
      );
      setArchiveConfirmOpen(false);
      return;
    }
    setArchiving(true);
    const doFetch = fetcher ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
    try {
      const res = await doFetch(`/api/classroom/sessions/${encodeURIComponent(sessionId)}/archive`, {
        method: 'POST',
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body?.error || `HTTP ${res.status}`);
      }
      releaseActiveSessionLock();
      // 归档即结束授课：清掉倒计时等运行时状态，避免全局「正在授课」悬浮胶囊继续常驻。
      appStore.getState().endLiveClassSession();
      setArchiveConfirmOpen(false);
      addToast?.(
        zh ? '归档成功' : 'Archived successfully',
        zh
          ? '课堂会话已封存并移入「已归档战报」库，本节课程已结束。'
          : 'Session sealed into the archived reports. The class is now closed.',
        'success',
      );
    } catch (err) {
      addToast?.(
        zh ? '归档失败' : 'Failed to archive',
        err instanceof Error ? err.message : zh ? '未知错误' : 'Unknown error',
        'error',
      );
    } finally {
      if (mountedRef.current) setArchiving(false);
    }
  }, [activeSession, addToast, fetcher, releaseActiveSessionLock, zh]);

  const applyNextSchedule = useCallback(() => {
    if (!nextSchedule) return;
    const targetLessonId = nextSchedule.lesson_id || null;
    const lock = classLockRef.current;
    // 「下一节课」不能把进行中会话的班级改成课表上的另一个班。
    if (lock && targetLessonId === lock.lessonId && nextSchedule.class_id !== lock.classId) {
      if (targetLessonId) setSelectedLesson(targetLessonId);
      setLiveClassSelectedClassId(lock.classId);
      addToast?.(zh ? '不能更换班级' : 'Class is locked', classLockHint(lang), 'warning');
      return;
    }
    if (targetLessonId) setSelectedLesson(targetLessonId);
    setLiveClassSelectedClassId(nextSchedule.class_id);
  }, [addToast, lang, nextSchedule, setLiveClassSelectedClassId, setSelectedLesson, zh]);

  const handleLaunch = useCallback(async () => {
    if (!currentLesson || !currentClass) {
      addToast?.(
        zh ? '无法开课' : 'Cannot start',
        zh ? '请先选择课程与班级' : 'Select a course and a class first',
        'warning',
      );
      return;
    }
    const sessionForLesson = activeSession?.lessonId === currentLesson.id ? activeSession : null;
    const lockedClassId = sessionForLesson?.classLocked ? sessionForLesson.classId : null;
    if (lockedClassId && currentClass.id !== lockedClassId) {
      setLiveClassSelectedClassId(lockedClassId);
      addToast?.(zh ? '不能更换班级' : 'Class is locked', classLockHint(lang), 'warning');
    }
    const launchClassId = lockedClassId || currentClass.id;
    setLaunching(true);
    try {
      await onEnterClassroom({
        lessonId: currentLesson.id,
        classId: launchClassId,
        teachingModeId: selectedModeId,
      });
    } catch (e) {
      addToast?.(
        zh ? '进入课堂失败' : 'Failed to enter classroom',
        e instanceof Error ? e.message : String(e),
        'error',
      );
    } finally {
      if (mountedRef.current) setLaunching(false);
    }
  }, [
    activeSession,
    addToast,
    currentClass,
    currentLesson,
    lang,
    onEnterClassroom,
    selectedModeId,
    setLiveClassSelectedClassId,
    zh,
  ]);

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-app text-main">
      <div className="p-4 md:p-6 flex flex-col gap-4 max-w-[1800px] mx-auto">
        {/* 顶部指挥条：左侧「下一节」语境，右侧开课环境；进行中态就地切换为回到课堂/归档 */}
        <section
          data-testid={activeSession && currentLesson ? 'active-session-banner' : undefined}
          className="bg-surface border border-theme rounded-2xl shadow-3xs px-5 py-4"
        >
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(260px,320px)] lg:items-center lg:gap-6">
            <div className="min-w-0">
              <div className="flex items-center gap-2 mb-1.5">
                <span className="text-2xs font-mono font-semibold px-2 py-0.5 rounded bg-surface-secondary border border-theme text-muted inline-flex items-center gap-1">
                  <Clock size={10} />
                  {zh ? `${zhGreeting} · 今日教学排期` : `${enGreeting} · Today's schedule`}
                </span>
                {activeSession && currentLesson && (
                  <span className="text-2xs font-bold px-2 py-0.5 rounded border border-emerald-200/80 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/70 inline-flex items-center gap-1">
                    <span className="relative flex h-1.5 w-1.5 shrink-0">
                      <span className="motion-safe:animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                      <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-500" />
                    </span>
                    {zh ? '课堂进行中' : 'In class'}
                  </span>
                )}
                {onOpenSessionManager && (
                  <button
                    type="button"
                    id="classroom-portal-open-session-manager"
                    onClick={onOpenSessionManager}
                    title={zh ? '课堂会话与档案管理' : 'Session management'}
                    aria-label={zh ? '课堂会话与档案管理' : 'Session management'}
                    className="ml-auto inline-flex items-center justify-center w-7 h-7 rounded-lg bg-surface border border-theme text-muted hover:text-primary-theme hover:bg-surface-secondary hover:border-primary-theme/40 transition-colors cursor-pointer shrink-0"
                  >
                    <FolderKanban size={13} />
                  </button>
                )}
              </div>

              {nextSchedule ? (
                <>
                  <h1
                    className="text-base font-black tracking-tight text-main cursor-pointer hover:text-primary-theme transition-colors truncate"
                    role="button"
                    tabIndex={0}
                    title={
                      zh
                        ? '点击预选该课并聚焦到该班级。进行中的本节课不能因此换班。'
                        : 'Pre-select this lesson and class. An in-progress lesson keeps its class.'
                    }
                    onClick={() => applyNextSchedule()}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter' && e.key !== ' ') return;
                      e.preventDefault();
                      applyNextSchedule();
                    }}
                  >
                    {zh ? `下一节 · ${nextSchedule.lesson_title}` : `Next up · ${nextSchedule.lesson_title}`}
                  </h1>
                  <p className="text-xs text-muted mt-1 leading-relaxed inline-flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="inline-flex items-center gap-1 font-mono">
                      <CalendarDays size={12} className="text-primary-theme" />
                      {relativeDateLabel(nextSchedule.scheduled_date, zh)}
                    </span>
                    {nextSchedule.time_slot && (
                      <span className="inline-flex items-center gap-1 font-mono">
                        <Clock size={12} className="text-muted" />
                        {nextSchedule.time_slot}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1">
                      <GraduationCap size={12} className="text-muted" />
                      {nextSchedule.class_name}
                    </span>
                    {timelineSegments.length > 0 && (
                      <span className="inline-flex items-center gap-1">
                        <Layers size={12} className="text-muted" />
                        {zh ? `${timelineSegments.length} 个环节` : `${timelineSegments.length} segments`}
                      </span>
                    )}
                  </p>
                </>
              ) : nextScheduleLoaded ? (
                <>
                  <h1 className="text-base font-black tracking-tight text-main truncate">
                    {zh ? `${zhGreeting}！今日课堂待开启` : `${enGreeting}! Ready to start`}
                  </h1>
                  <p className="text-xs text-muted mt-1 leading-relaxed inline-flex flex-wrap items-center gap-2">
                    <span>{zh ? '今日课表尚未设置，先去安排本节内容吧。' : 'No schedule set for today yet.'}</span>
                    {onGoToTimetable && (
                      <button
                        type="button"
                        onClick={onGoToTimetable}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-primary-theme hover:text-primary-theme/80 transition-colors underline underline-offset-2"
                      >
                        <Settings size={12} />
                        {zh ? '前往课表设置' : 'Open timetable settings'}
                        <ArrowRight size={12} />
                      </button>
                    )}
                  </p>
                </>
              ) : (
                <>
                  <h1 className="text-base font-black tracking-tight text-main truncate">
                    {zh ? `${zhGreeting}！今日课堂待开启` : `${enGreeting}! Ready to start`}
                  </h1>
                  <p className="text-xs text-muted mt-1 leading-relaxed">
                    {zh
                      ? '确认课程、班级与教学模式后，即可进入数字赋能课堂。'
                      : 'Confirm the course, class and mode to launch the classroom.'}
                  </p>
                </>
              )}
            </div>

            <div className="min-w-0 border-t border-theme pt-3 lg:border-t-0 lg:border-l lg:border-theme lg:pt-0 lg:pl-6">
              {activeSession && currentLesson ? (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <span className="text-2xs font-bold text-emerald-700 dark:text-emerald-300 inline-flex items-center gap-1.5 shrink-0">
                      <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                      {zh ? '当前课堂' : 'Current class'}
                    </span>
                    <span className="text-2xs text-muted truncate">
                      {currentLesson.title}
                      {currentClass ? ` · ${currentClass.name}` : ''}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleResume()}
                      disabled={resuming || !(currentClass || activeSession?.classId)}
                      className="flex-1 inline-flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50 transition-colors cursor-pointer disabled:cursor-not-allowed"
                    >
                      {resuming ? (
                        <>
                          <Loader2 size={13} className="animate-spin" />
                          {zh ? '恢复中…' : 'Resuming…'}
                        </>
                      ) : (
                        <>
                          {zh ? '回到课堂' : 'Resume'}
                          <ArrowRight size={13} />
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      id="portal-active-session-archive-btn"
                      data-testid="portal-active-session-archive-btn"
                      onClick={() => setArchiveConfirmOpen(true)}
                      disabled={archiving || !activeSession?.sessionId}
                      title={zh ? '一键归档并结束当前课堂会话' : 'Archive and end the current classroom session'}
                      aria-label={zh ? '一键归档结束课程' : 'End and archive the class'}
                      className="inline-flex items-center justify-center gap-1.5 px-3 h-8 rounded-xl bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 transition-colors cursor-pointer disabled:cursor-not-allowed"
                    >
                      {archiving ? <Loader2 size={13} className="animate-spin" /> : <Archive size={13} />}
                      <span className="text-2xs font-bold">{zh ? '归档' : 'Archive'}</span>
                    </button>
                  </div>
                  <p className="text-2xs text-emerald-600 dark:text-emerald-300 leading-relaxed">
                    {zh
                      ? '学生数据与课堂动态均已保存，可回到课堂继续，或归档结束本节课程。'
                      : 'Student data and feed are saved. Resume, or archive to end the class.'}
                  </p>
                </div>
              ) : (
                <EnvironmentChecks
                  hasSelectedLesson={Boolean(currentLesson)}
                  hasSelectedClass={Boolean(currentClass)}
                  seatCount={students.length}
                  onlineCount={onlineCount}
                  lang={lang}
                />
              )}
            </div>
          </div>
        </section>

        {/* 「一键归档结束课程」二次确认：原生 dialog 模态（AccessibleDialog 封装），autofocus 落在安全的取消键 */}
        <AccessibleDialog
          open={archiveConfirmOpen}
          onClose={() => {
            if (!archiving) setArchiveConfirmOpen(false);
          }}
          ariaLabelledBy="portal-archive-confirm-title"
          variant="danger"
        >
          <DialogHeader>
            <DialogTitle
              id="portal-archive-confirm-title"
              icon={<AlertTriangle size={18} />}
              iconVariant="danger"
              description={
                zh
                  ? '归档后本次课堂会话将立即封存并移入「已归档战报」，学生端将退出本节课堂，班级锁定解除，操作不可撤销。'
                  : 'The session will be sealed into the archived reports immediately. Students will leave the class and the class lock is released. This cannot be undone.'
              }
            >
              {zh ? '一键归档结束课程？' : 'Archive and end this class?'}
            </DialogTitle>
            <DialogCloseButton
              label={zh ? '取消' : 'Cancel'}
              onClick={() => {
                if (!archiving) setArchiveConfirmOpen(false);
              }}
            />
          </DialogHeader>

          <DialogBody>
            <p className="text-xs text-secondary">
              {zh
                ? '学生数据、作业与课堂动态均已保存，归档后仍可在「课堂会话与档案管理」中查看本次会话记录。'
                : 'Student data, assignments and the class feed are saved. The session stays viewable under Session Management after archiving.'}
            </p>
          </DialogBody>

          <DialogFooter>
            <DialogButton
              variant="secondary"
              autoFocus
              onClick={() => setArchiveConfirmOpen(false)}
              disabled={archiving}
            >
              {zh ? '取消' : 'Cancel'}
            </DialogButton>
            <DialogButton variant="danger" onClick={() => void handleArchiveActiveSession()} disabled={archiving}>
              {archiving ? (
                <>
                  <Loader2 size={13} className="animate-spin mr-1" />
                  {zh ? '归档中…' : 'Archiving…'}
                </>
              ) : (
                <>
                  <Archive size={13} className="mr-1" />
                  {zh ? '确认归档并结束' : 'Archive & End'}
                </>
              )}
            </DialogButton>
          </DialogFooter>
        </AccessibleDialog>

        {/* 主工作区：左 8 / 右 4 */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <div className="xl:col-span-8 flex flex-col gap-4 min-w-0">
            <CourseDeck
              lessons={lessons}
              selectedLesson={selectedLesson}
              onSelect={(id) => setSelectedLesson(id)}
              onEditLesson={onEditLesson}
              lang={lang}
            />
            <ClassroomDeck
              classes={classes}
              students={students}
              selectedClassId={liveClassSelectedClassId}
              onSelectClass={(id) => {
                if (activeSession?.classLocked) return;
                setLiveClassSelectedClassId(id);
              }}
              classLocked={Boolean(activeSession?.classLocked && activeSession.lessonId === selectedLesson)}
              onlineStudentIds={onlineStudentIds}
              modes={modes}
              selectedModeId={selectedModeId}
              onSelectMode={setSelectedModeId}
              modesLoading={modesLoading}
              fetcher={fetcher}
              lang={lang as 'zh' | 'en'}
            />
            {/* 进行中时顶部已提供「回到课堂」，底部不再出现第二个主按钮 */}
            {!(activeSession && currentLesson) && (
              <LaunchDeck
                lessonTitle={currentLesson?.title ?? ''}
                className={currentClass?.name ?? ''}
                seatCount={students.length}
                canLaunch={canLaunch}
                launching={launching}
                onLaunch={() => void handleLaunch()}
                lang={lang}
              />
            )}
          </div>

          <div className="xl:col-span-4 flex flex-col gap-4 min-w-0">
            <LessonBlueprint lessonTitle={currentLesson?.title ?? ''} timelineSegments={timelineSegments} lang={lang} />
            <InsightDeck students={students} onlineStudentIds={onlineStudentIds} lang={lang} />
            <ClassToolsDeck
              lessonId={currentLesson?.id}
              onOpenSessionManager={onOpenSessionManager}
              onEditLesson={onEditLesson}
              lang={lang}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

export default ClassroomEntryPortal;
