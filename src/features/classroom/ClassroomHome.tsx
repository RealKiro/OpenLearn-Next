import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowRight,
  CalendarDays,
  Clock,
  ExternalLink,
  GraduationCap,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Trash2,
  Users,
} from 'lucide-react';
import { useOptionalAcademicYear } from '../../context/AcademicYearContext';
import { onSocketInstance } from '../../services/socket-service';
import { fetchTeachingModes, type TeachingMode } from './teaching-modes-client';
import { ClassroomSessionDeleteModal } from './ClassroomSessionDeleteModal';
import type { ClassroomSessionItem } from './ClassroomSessionManager';
import { ExtensionPointRenderer } from '../../plugin-host/extension-point-renderer';

/**
 * ClassroomHome —— 教师「上课」首页。
 *
 * 结构：标题 → 今日教学排期 → 快速上课（班级/课程/模式 + 开始上课 + 课前检查）
 * → 未结束 / 已归档 两个 Tab 的会话列表。旧的三步向导不再出现在界面。
 *
 * 设计约定见 docs 中的最终共识：快速上课直达课中授课；课前检查是次要入口；
 * Tab 列表复用 GET /api/classroom/sessions 的分页与 status 过滤。
 */

export interface ClassroomHomeProps {
  lessons: Array<{ id: string; title?: string }>;
  classes: Array<{ id: string; name?: string }>;
  lang: 'zh' | 'en';
  addToast?: (title: string, message: string, type: 'info' | 'success' | 'warning' | 'error') => void;
  selectedLesson: string | null;
  setSelectedLesson: (id: string) => void;
  liveClassSelectedClassId: string | null;
  setLiveClassSelectedClassId: (id: string) => void;
  /** 开始上课 / 课前检查。target 决定最终落到 IN_CLASS_TEACHING 还是 PRE_CLASS_READY。 */
  onLaunch: (payload: {
    lessonId: string;
    classId: string;
    teachingModeId: string | null;
    target: 'teaching' | 'pre-class';
  }) => Promise<void>;
  onResumeSession: (session: ClassroomSessionItem) => void;
  onViewReport: (session: ClassroomSessionItem) => void;
  onReopenSession: (session: ClassroomSessionItem) => Promise<void>;
  /** 归档/删除后的状态通知（由宿主清理正在授课的本地状态）。 */
  onSessionArchived?: (session: ClassroomSessionItem) => void;
  onSessionDeleted?: (session: ClassroomSessionItem) => void;
  onGoToTimetable?: () => void;
  /** 排期里的班级不存在时，引导教师去创建班级。 */
  onGoToClasses?: () => void;
  /** 测试注入点；默认使用全局 fetch。 */
  fetcher?: typeof fetch;
}

interface ScheduleItem {
  id: string;
  lesson_id: string | null;
  lesson_title: string;
  class_id: string | null;
  class_name: string;
  time_slot: string | null;
  startMinutes: number | null;
}

const PAGE_SIZE = 10;
const POLL_MS = 15_000;

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function localYMD(d: Date = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 从 time_slot 文本（如 "10:30-11:15"）提取起始分钟数。 */
function parseStartMinutes(timeSlot: string | null | undefined): number | null {
  if (!timeSlot || typeof timeSlot !== 'string') return null;
  const m = timeSlot.match(/(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

function formatDateTime(ts: number | null | undefined): string {
  if (!ts) return '—';
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatDuration(session: ClassroomSessionItem, zh: boolean): string {
  if (!session.startedAt) return zh ? '未开课' : 'Not started';
  const end = session.endedAt || Date.now();
  const mins = Math.max(0, Math.floor((end - session.startedAt) / 60000));
  if (session.stage !== 'ARCHIVED_REPORT') return zh ? `已进行 ${mins} 分钟` : `${mins}m elapsed`;
  return zh ? `${mins} 分钟` : `${mins} mins`;
}

function StageBadge({ stage, zh }: { stage: string; zh: boolean }) {
  if (stage === 'IN_CLASS_TEACHING') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-2xs font-bold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800/60">
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
        {zh ? '授课中' : 'In class'}
      </span>
    );
  }
  if (stage === 'WRAP_UP_EXIT_TICKET') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-2xs font-bold bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-400 border border-amber-200 dark:border-amber-800/60">
        {zh ? '结课中' : 'Wrap-up'}
      </span>
    );
  }
  if (stage === 'PRE_CLASS_READY') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-2xs font-bold bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-400 border border-blue-200 dark:border-blue-800/60">
        {zh ? '课前准备' : 'Pre-class'}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-2xs font-medium bg-surface-secondary text-muted border border-theme">
      <Archive size={10} />
      {zh ? '已归档' : 'Archived'}
    </span>
  );
}

export function ClassroomHome({
  lessons,
  classes,
  lang,
  addToast,
  selectedLesson,
  setSelectedLesson,
  liveClassSelectedClassId,
  setLiveClassSelectedClassId,
  onLaunch,
  onResumeSession,
  onViewReport,
  onReopenSession,
  onSessionArchived,
  onSessionDeleted,
  onGoToTimetable,
  onGoToClasses,
  fetcher,
}: ClassroomHomeProps) {
  const zh = lang === 'zh';
  const doFetch = fetcher ?? fetch;
  const academicYearCtx = useOptionalAcademicYear();
  const academicYear = academicYearCtx?.apiAcademicYear ?? null;

  const [schedules, setSchedules] = useState<ScheduleItem[]>([]);
  const [schedulesLoading, setSchedulesLoading] = useState(true);
  const [schedulesError, setSchedulesError] = useState(false);

  const [modes, setModes] = useState<TeachingMode[]>([]);
  const [modeId, setModeId] = useState('');

  const [tab, setTab] = useState<'active' | 'archived'>('active');
  const [activeItems, setActiveItems] = useState<ClassroomSessionItem[]>([]);
  const [activeTotal, setActiveTotal] = useState(0);
  const [activePage, setActivePage] = useState(1);
  const [activeLoading, setActiveLoading] = useState(true);
  const [archivedItems, setArchivedItems] = useState<ClassroomSessionItem[]>([]);
  const [archivedTotal, setArchivedTotal] = useState(0);
  const [archivedPage, setArchivedPage] = useState(1);
  const [archivedLoading, setArchivedLoading] = useState(true);

  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const [hintAction, setHintAction] = useState<'none' | 'create-class'>('none');
  const [archivingId, setArchivingId] = useState<string | null>(null);
  const [sessionToDelete, setSessionToDelete] = useState<ClassroomSessionItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const activePageRef = useRef(1);
  activePageRef.current = activePage;
  const requestSeq = useRef({ active: 0, archived: 0 });

  // ── 今日教学排期（只取今天，不顺延） ──
  const loadSchedules = useCallback(async () => {
    setSchedulesLoading(true);
    setSchedulesError(false);
    try {
      const res = await doFetch(`/api/schedules/today?date=${encodeURIComponent(localYMD())}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { success?: boolean; schedules?: any[] };
      const list = data?.success && Array.isArray(data.schedules) ? data.schedules : [];
      const mapped: ScheduleItem[] = list.map((s: any) => ({
        id: String(s.id ?? ''),
        lesson_id: s.lesson_id ?? null,
        lesson_title: s.lesson_title || (zh ? '未设定内容' : 'Unspecified lesson'),
        class_id: s.class_id ?? null,
        class_name: s.class_name || (zh ? '未指定班级' : 'Unspecified class'),
        time_slot: s.time_slot ?? null,
        startMinutes: parseStartMinutes(s.time_slot),
      }));
      mapped.sort((a, b) => {
        if (a.startMinutes === null && b.startMinutes === null) return 0;
        if (a.startMinutes === null) return 1;
        if (b.startMinutes === null) return -1;
        return a.startMinutes - b.startMinutes;
      });
      setSchedules(mapped);
    } catch {
      setSchedulesError(true);
      setSchedules([]);
    } finally {
      setSchedulesLoading(false);
    }
  }, [doFetch, zh]);

  useEffect(() => {
    void loadSchedules();
  }, [loadSchedules]);

  // ── 教学模式（失败不阻塞开课） ──
  useEffect(() => {
    let cancelled = false;
    fetchTeachingModes(fetcher)
      .then((list) => {
        if (cancelled) return;
        setModes(list);
        setModeId((prev) => prev || list[0]?.id || '');
      })
      .catch(() => {
        if (!cancelled) setModes([]);
      });
    return () => {
      cancelled = true;
    };
  }, [fetcher]);

  // ── 会话列表 ──
  const loadSessions = useCallback(
    async (status: 'active' | 'archived', page: number, append: boolean) => {
      const seq = ++requestSeq.current[status];
      const setItems = status === 'active' ? setActiveItems : setArchivedItems;
      const setTotal = status === 'active' ? setActiveTotal : setArchivedTotal;
      const setLoading = status === 'active' ? setActiveLoading : setArchivedLoading;
      // 非追加刷新（轮询 / 归档 / 删除后）要同步页码，避免「加载更多」从旧页码继续。
      if (!append) (status === 'active' ? setActivePage : setArchivedPage)(page);
      setLoading(true);
      try {
        const params = new URLSearchParams({ status, page: String(page), pageSize: String(PAGE_SIZE) });
        if (academicYear) params.set('academicYear', academicYear);
        const res = await doFetch(`/api/classroom/sessions?${params.toString()}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (seq !== requestSeq.current[status]) return;
        const items: ClassroomSessionItem[] = Array.isArray(data?.items) ? data.items : [];
        setItems((prev) => (append ? [...prev, ...items] : items));
        setTotal(Number(data?.total) || 0);
      } catch {
        if (seq !== requestSeq.current[status]) return;
        if (!append) setItems([]);
      } finally {
        if (seq === requestSeq.current[status]) setLoading(false);
      }
    },
    [academicYear, doFetch],
  );

  useEffect(() => {
    void loadSessions('active', 1, false);
    void loadSessions('archived', 1, false);
  }, [loadSessions]);

  // 未结束列表每 15 秒轮询；已归档不轮询。仅在首页停留时生效。
  useEffect(() => {
    const timer = setInterval(() => {
      if (activePageRef.current === 1) void loadSessions('active', 1, false);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [loadSessions]);

  // 外部归档/删除时局部刷新。
  useEffect(() => {
    return onSocketInstance((socket) => {
      const refreshActive = () => {
        void loadSessions('active', 1, false);
      };
      const refreshBoth = () => {
        void loadSessions('active', 1, false);
        void loadSessions('archived', 1, false);
      };
      socket.on('classroom:stage_changed', refreshActive);
      socket.on('classroom:session_deleted', refreshBoth);
      return () => {
        socket.off?.('classroom:stage_changed', refreshActive);
        socket.off?.('classroom:session_deleted', refreshBoth);
      };
    });
  }, [loadSessions]);

  const activeConflict = useMemo(() => {
    if (!selectedLesson) return null;
    return activeItems.find((s) => s.lessonId === selectedLesson) ?? null;
  }, [activeItems, selectedLesson]);

  const sameClassConflict = Boolean(
    activeConflict && liveClassSelectedClassId && activeConflict.classId === liveClassSelectedClassId,
  );
  const primaryLabel = !sameClassConflict
    ? zh
      ? '开始上课'
      : 'Start class'
    : activeConflict?.stage === 'PRE_CLASS_READY'
      ? zh
        ? '继续准备'
        : 'Continue prep'
      : zh
        ? '回到课堂'
        : 'Resume';

  const reportHint = (message: string) => {
    setHint(message);
    setHintAction('none');
  };

  const handlePrimary = async () => {
    if (!liveClassSelectedClassId) return reportHint(zh ? '请先选择班级。' : 'Select a class first.');
    if (!selectedLesson) return reportHint(zh ? '请先选择课程。' : 'Select a course first.');
    if (primaryLabel === (zh ? '回到课堂' : 'Resume') && activeConflict) {
      onResumeSession(activeConflict);
      return;
    }
    setBusy(true);
    setHint(null);
    setHintAction('none');
    try {
      await onLaunch({
        lessonId: selectedLesson,
        classId: liveClassSelectedClassId,
        teachingModeId: modeId || null,
        target: 'teaching',
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e || '');
      setHint(message || (zh ? '开始上课失败' : 'Failed to start class'));
      setHintAction('none');
    } finally {
      setBusy(false);
    }
  };

  const handlePreClass = async () => {
    if (!liveClassSelectedClassId || !selectedLesson) {
      reportHint(zh ? '请先选择班级与课程。' : 'Select a class and a course first.');
      return;
    }
    setBusy(true);
    setHint(null);
    setHintAction('none');
    try {
      await onLaunch({
        lessonId: selectedLesson,
        classId: liveClassSelectedClassId,
        teachingModeId: modeId || null,
        target: 'pre-class',
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e || '');
      setHint(message || (zh ? '进入课前检查失败' : 'Failed to open pre-class check'));
      setHintAction('none');
    } finally {
      setBusy(false);
    }
  };

  const handleArchive = async (session: ClassroomSessionItem) => {
    setArchivingId(session.id);
    try {
      const res = await doFetch(`/api/classroom/sessions/${session.id}/archive`, { method: 'POST' });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error || `HTTP ${res.status}`);
      }
      addToast?.(zh ? '归档成功' : 'Archived', zh ? '会话已移入已归档' : 'Session archived', 'success');
      onSessionArchived?.(session);
      await Promise.all([loadSessions('active', 1, false), loadSessions('archived', 1, false)]);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e || '');
      addToast?.(zh ? '归档失败' : 'Archive failed', message, 'error');
    } finally {
      setArchivingId(null);
    }
  };

  const confirmDelete = async () => {
    if (!sessionToDelete) return;
    const target = sessionToDelete;
    setIsDeleting(true);
    try {
      const res = await doFetch(`/api/classroom/sessions/${target.id}`, { method: 'DELETE' });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error || `HTTP ${res.status}`);
      }
      addToast?.(zh ? '删除成功' : 'Deleted', zh ? '会话及其关联数据已清理' : 'Session removed', 'success');
      setSessionToDelete(null);
      onSessionDeleted?.(target);
      await Promise.all([loadSessions('active', 1, false), loadSessions('archived', 1, false)]);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e || '');
      addToast?.(zh ? '删除失败' : 'Delete failed', message, 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  const handleReopen = async (session: ClassroomSessionItem) => {
    setBusy(true);
    try {
      await onReopenSession(session);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e || '');
      addToast?.(zh ? '重新开课失败' : 'Reopen failed', message, 'error');
    } finally {
      setBusy(false);
    }
  };

  /** 点击排期里的班级：只把该班级填入快速上课；班级不存在时提示创建。 */
  const selectScheduleClass = (item: ScheduleItem) => {
    if (!item.class_id) return;
    const exists = classes.some((c) => c.id === item.class_id);
    if (!exists) {
      setHint(
        zh
          ? `班级「${item.class_name || item.class_id}」不存在，请先创建该班级。`
          : `Class "${item.class_name || item.class_id}" does not exist. Create it first.`,
      );
      setHintAction('create-class');
      return;
    }
    setLiveClassSelectedClassId(item.class_id);
    setHint(null);
    setHintAction('none');
  };

  const applySchedule = (item: ScheduleItem) => {
    selectScheduleClass(item);
    if (item.lesson_id) setSelectedLesson(item.lesson_id);
  };

  const now = new Date();
  const dateLabel = zh
    ? `今天 ${now.getMonth() + 1}月${now.getDate()}日 周${'日一二三四五六'[now.getDay()]}`
    : now.toLocaleDateString();
  const lessonTitleOf = (id: string | null) => lessons.find((l) => l.id === id)?.title || '';
  const classNameOf = (id: string | null) => classes.find((c) => c.id === id)?.name || '';

  const currentItems = tab === 'active' ? activeItems : archivedItems;
  const currentTotal = tab === 'active' ? activeTotal : archivedTotal;
  const currentLoading = tab === 'active' ? activeLoading : archivedLoading;
  const currentPage = tab === 'active' ? activePage : archivedPage;
  const hasMore = currentItems.length < currentTotal;

  const loadMore = () => {
    const next = currentPage + 1;
    if (tab === 'active') {
      setActivePage(next);
      void loadSessions('active', next, true);
    } else {
      setArchivedPage(next);
      void loadSessions('archived', next, true);
    }
  };

  return (
    <div data-testid="classroom-home" className="flex-1 min-h-0 flex flex-col bg-app text-main">
      <div className="flex-1 min-h-0 overflow-y-auto">
        <div className="mx-auto w-full max-w-[1180px] px-4 md:px-6 py-5 flex flex-col gap-5">
          {/* 标题 */}
          <header className="flex items-end justify-between gap-3">
            <div>
              <h1 className="text-lg font-black tracking-tight">{zh ? '上课' : 'Class'}</h1>
              <p className="text-xs text-muted mt-0.5">{dateLabel}</p>
            </div>
            {/* 门户扩展：顶部遥测岛（网络 / 设备 / 考勤等指标） */}
            <ExtensionPointRenderer slot="classroom.portal.telemetry" lang={lang} slotProps={{ lang, dateLabel }} />
            {onGoToTimetable && (
              <button
                type="button"
                onClick={onGoToTimetable}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-theme bg-surface text-xs font-semibold text-muted hover:text-main hover:border-primary-theme/40 transition-colors cursor-pointer"
              >
                <CalendarDays size={13} />
                <span>{zh ? '课表' : 'Timetable'}</span>
              </button>
            )}
          </header>

          {/* 今日教学排期 */}
          <section aria-labelledby="home-today-heading" className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <h2 id="home-today-heading" className="text-sm font-black text-main">
                {zh ? '今日教学排期' : "Today's schedule"}
              </h2>
              {schedules.length > 0 && (
                <span className="text-2xs text-muted">
                  {schedules.length} {zh ? '节' : 'classes'}
                </span>
              )}
            </div>
            <div className="bg-surface border border-theme rounded-2xl shadow-3xs p-3">
              {schedulesLoading ? (
                <div className="h-16 flex items-center justify-center text-muted gap-2 text-xs">
                  <Loader2 size={15} className="animate-spin" />
                  {zh ? '加载今日排期…' : 'Loading schedule…'}
                </div>
              ) : schedulesError ? (
                <div className="h-16 flex items-center justify-between gap-3 text-xs text-muted px-1">
                  <span>{zh ? '今日排期加载失败' : 'Failed to load schedule'}</span>
                  <button
                    type="button"
                    onClick={() => void loadSchedules()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-theme hover:bg-surface-secondary"
                  >
                    <RefreshCw size={12} />
                    {zh ? '重试' : 'Retry'}
                  </button>
                </div>
              ) : schedules.length === 0 ? (
                <div className="h-16 flex items-center justify-center text-xs text-muted">
                  {zh ? '今天没有排课' : 'No classes scheduled today'}
                </div>
              ) : (
                <div className="max-h-[210px] overflow-y-auto flex flex-col gap-1.5">
                  {schedules.map((item) => {
                    const classExists = Boolean(item.class_id && classes.some((c) => c.id === item.class_id));
                    const classSelected = Boolean(item.class_id && liveClassSelectedClassId === item.class_id);
                    return (
                      <div
                        key={item.id}
                        className="w-full flex items-center gap-2 px-3 py-2 rounded-xl border border-transparent hover:border-primary-theme/30 hover:bg-surface-secondary/60 transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => applySchedule(item)}
                          className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                          title={zh ? '填入课程与班级' : 'Fill course and class'}
                        >
                          {item.time_slot && (
                            <span className="inline-flex items-center gap-1 text-2xs font-mono font-bold text-primary-theme bg-primary-theme-light border border-primary-theme/30 rounded-lg px-2 py-1 shrink-0 whitespace-nowrap">
                              <Clock size={11} aria-hidden="true" />
                              <span>{zh ? '上课时间' : 'Class time'}</span>
                              <span>{item.time_slot}</span>
                            </span>
                          )}
                          <span className="min-w-0 flex-1 text-xs font-bold text-main truncate">
                            {item.lesson_title}
                          </span>
                        </button>
                        {item.class_id && (
                          <button
                            type="button"
                            onClick={() => selectScheduleClass(item)}
                            data-testid={`schedule-class-${item.id}`}
                            title={
                              classExists
                                ? zh
                                  ? '选择该班级'
                                  : 'Select this class'
                                : zh
                                  ? '班级不存在，点击创建'
                                  : 'Class missing, click to create'
                            }
                            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-2xs font-bold border transition-colors cursor-pointer max-w-[46%] shrink-0 ${
                              !classExists
                                ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/30 dark:text-rose-300 dark:border-rose-900/50'
                                : classSelected
                                  ? 'bg-primary-theme-light text-primary-theme border-primary-theme'
                                  : 'bg-surface-secondary text-muted border-theme hover:text-main hover:border-primary-theme/40'
                            }`}
                          >
                            {!classExists && <AlertTriangle size={11} />}
                            <span className="truncate">{item.class_name || (zh ? '未知班级' : 'Unknown class')}</span>
                          </button>
                        )}
                        <ArrowRight size={13} className="text-muted shrink-0" />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          {/* 快速上课 */}
          <section
            aria-labelledby="home-quick-heading"
            className="sticky top-0 z-20 bg-surface border border-theme rounded-2xl shadow-sm p-4 flex flex-col gap-3"
          >
            <h2 id="home-quick-heading" className="text-sm font-black text-main">
              {zh ? '快速上课' : 'Quick start'}
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-[1fr_1fr_0.9fr_auto] gap-2.5 items-end">
              <label className="flex flex-col gap-1 min-w-0">
                <span className="text-2xs font-bold text-muted">{zh ? '班级' : 'Class'}</span>
                <select
                  data-testid="quick-class-select"
                  value={liveClassSelectedClassId ?? ''}
                  onChange={(e) => {
                    setLiveClassSelectedClassId(e.target.value);
                    setHint(null);
                    setHintAction('none');
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-theme bg-surface text-xs font-semibold text-main outline-none focus:border-primary-theme"
                >
                  <option value="">{zh ? '选择班级' : 'Select class'}</option>
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name || c.id}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 min-w-0">
                <span className="text-2xs font-bold text-muted">{zh ? '课程' : 'Course'}</span>
                <select
                  data-testid="quick-lesson-select"
                  value={selectedLesson ?? ''}
                  onChange={(e) => {
                    setSelectedLesson(e.target.value);
                    setHint(null);
                    setHintAction('none');
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-theme bg-surface text-xs font-semibold text-main outline-none focus:border-primary-theme"
                >
                  <option value="">{zh ? '选择课程' : 'Select course'}</option>
                  {lessons.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.title || l.id}
                    </option>
                  ))}
                </select>
                {/* 门户扩展：课程徽章与补充信息 */}
                <ExtensionPointRenderer
                  slot="classroom.portal.course_badge"
                  slotProps={{ lessonId: selectedLesson, classId: liveClassSelectedClassId, lang }}
                />
              </label>
              <label className="flex flex-col gap-1 min-w-0">
                <span className="text-2xs font-bold text-muted">{zh ? '模式' : 'Mode'}</span>
                <select
                  data-testid="quick-mode-select"
                  value={modeId}
                  onChange={(e) => setModeId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-theme bg-surface text-xs font-semibold text-main outline-none focus:border-primary-theme"
                >
                  {modes.length === 0 && <option value="">{zh ? '默认模式' : 'Default'}</option>}
                  {modes.map((m) => (
                    <option key={m.id} value={m.id}>
                      {zh ? m.name : m.nameEn || m.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex items-center gap-2">
                {/* 门户扩展：课前检查项 */}
                <ExtensionPointRenderer
                  slot="classroom.portal.preflight"
                  lang={lang}
                  slotProps={{
                    lessonId: selectedLesson,
                    classId: liveClassSelectedClassId,
                    teachingModeId: modeId || null,
                    lang,
                  }}
                />
                <button
                  type="button"
                  onClick={() => void handlePreClass()}
                  disabled={busy}
                  data-testid="quick-preclass"
                  className="px-3 py-2 rounded-xl border border-theme bg-surface text-xs font-bold text-primary-theme hover:bg-surface-secondary transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  {zh ? '课前检查' : 'Pre-check'}
                </button>
                <button
                  type="button"
                  onClick={() => void handlePrimary()}
                  disabled={busy}
                  data-testid="quick-start"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-primary-theme text-white text-xs font-bold shadow-sm hover:bg-primary-theme-hover transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  {busy ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
                  <span>{primaryLabel}</span>
                </button>
                {/* 门户扩展：启动区附加操作 */}
                <ExtensionPointRenderer
                  slot="classroom.portal.launch_action"
                  slotProps={{
                    lessonId: selectedLesson,
                    classId: liveClassSelectedClassId,
                    teachingModeId: modeId || null,
                    lang,
                  }}
                />
              </div>
            </div>
            {/* 门户扩展：自定义教学模式（与内置模式选择并列展示） */}
            <ExtensionPointRenderer
              slot="classroom.portal.teaching_mode"
              slotProps={{
                selectedModeId: modeId,
                modes,
                registerHint: (message: string) => {
                  setHint(message);
                  setHintAction('none');
                },
                lang,
              }}
            />
            {/* 门户扩展：课前学情洞察卡 */}
            <ExtensionPointRenderer
              slot="classroom.portal.insight"
              slotProps={{ lessonId: selectedLesson, classId: liveClassSelectedClassId, lang }}
            />
            {hint && (
              <div
                role="status"
                aria-live="polite"
                className="flex items-center gap-2 flex-wrap text-xs font-semibold text-amber-700 dark:text-amber-300"
              >
                <span>{hint}</span>
                {hintAction === 'create-class' && onGoToClasses && (
                  <button
                    type="button"
                    onClick={onGoToClasses}
                    className="underline underline-offset-2 hover:opacity-80 cursor-pointer"
                  >
                    {zh ? '去创建班级' : 'Create class'}
                  </button>
                )}
              </div>
            )}
          </section>

          {/* 未结束 / 已归档 */}
          <section className="flex flex-col gap-2.5">
            <div
              role="tablist"
              aria-label={zh ? '课堂会话' : 'Class sessions'}
              className="flex items-center gap-1 border-b border-theme"
            >
              {(
                [
                  { id: 'active' as const, label: zh ? '未结束' : 'Open', total: activeTotal, icon: Users },
                  { id: 'archived' as const, label: zh ? '已归档' : 'Archived', total: archivedTotal, icon: Archive },
                ] as const
              ).map((t) => {
                const Icon = t.icon;
                const selected = tab === t.id;
                return (
                  <button
                    key={t.id}
                    role="tab"
                    aria-selected={selected}
                    data-testid={`home-tab-${t.id}`}
                    onClick={() => setTab(t.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold border-b-2 -mb-px transition-colors cursor-pointer ${
                      selected
                        ? 'border-primary-theme text-primary-theme'
                        : 'border-transparent text-muted hover:text-main'
                    }`}
                  >
                    <Icon size={13} />
                    <span>{t.label}</span>
                    <span className="px-1.5 py-0.5 rounded-full text-2xs bg-surface-secondary border border-theme">
                      {t.total}
                    </span>
                  </button>
                );
              })}
            </div>

            <div role="tabpanel" className="flex flex-col gap-2.5">
              {currentLoading && currentItems.length === 0 ? (
                <div className="h-32 flex items-center justify-center text-muted gap-2 text-xs">
                  <Loader2 size={15} className="animate-spin" />
                  {zh ? '加载会话…' : 'Loading sessions…'}
                </div>
              ) : currentItems.length === 0 ? (
                <div className="h-32 border border-dashed border-theme rounded-2xl flex flex-col items-center justify-center text-muted gap-1.5 text-center p-4">
                  <span className="text-sm font-bold text-main">
                    {tab === 'active'
                      ? zh
                        ? '还没有未结束的课堂'
                        : 'No open sessions'
                      : zh
                        ? '还没有已归档的课堂'
                        : 'No archived sessions'}
                  </span>
                  <span className="text-xs">
                    {tab === 'active'
                      ? zh
                        ? '选好班级与课程后点击「开始上课」即可。'
                        : 'Pick a class and course, then start.'
                      : zh
                        ? '结束并归档的课堂会出现在这里。'
                        : 'Archived classes appear here.'}
                  </span>
                </div>
              ) : (
                <>
                  {currentItems.map((session) => {
                    const isArchived = session.stage === 'ARCHIVED_REPORT';
                    return (
                      <div
                        key={session.id}
                        className="bg-surface border border-theme rounded-2xl px-4 py-3 shadow-3xs flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-bold text-main truncate">{session.lessonTitle}</span>
                            <StageBadge stage={session.stage} zh={zh} />
                          </div>
                          <div className="flex items-center gap-3 text-2xs text-muted mt-1 flex-wrap">
                            <span className="inline-flex items-center gap-1">
                              <GraduationCap size={11} />
                              {session.className}
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <Clock size={11} />
                              {formatDuration(session, zh)}
                            </span>
                            {!isArchived && session.presentCount != null && (
                              <span className="inline-flex items-center gap-1">
                                <Users size={11} />
                                {zh ? `${session.presentCount} 人在线` : `${session.presentCount} online`}
                              </span>
                            )}
                            <span>
                              {formatDateTime(isArchived ? session.endedAt : session.startedAt || session.createdAt)}
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
                          {!isArchived ? (
                            <>
                              <button
                                type="button"
                                onClick={() => onResumeSession(session)}
                                data-testid={`session-resume-${session.id}`}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs transition-colors cursor-pointer"
                              >
                                <Play size={12} />
                                <span>
                                  {session.stage === 'PRE_CLASS_READY'
                                    ? zh
                                      ? '继续准备'
                                      : 'Continue prep'
                                    : zh
                                      ? '回到课堂'
                                      : 'Resume'}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleArchive(session)}
                                data-testid={`session-archive-${session.id}`}
                                disabled={archivingId === session.id}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-amber-300 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/30 hover:bg-amber-100 text-amber-700 dark:text-amber-300 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
                              >
                                {archivingId === session.id ? (
                                  <Loader2 size={12} className="animate-spin" />
                                ) : (
                                  <Archive size={12} />
                                )}
                                <span>{zh ? '归档' : 'Archive'}</span>
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => onViewReport(session)}
                                data-testid={`session-report-${session.id}`}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-theme bg-surface hover:bg-surface-secondary text-primary-theme text-xs font-bold transition-colors cursor-pointer"
                              >
                                <ExternalLink size={12} />
                                <span>{zh ? '查看简报' : 'Report'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleReopen(session)}
                                data-testid={`session-reopen-${session.id}`}
                                disabled={busy}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-theme bg-surface hover:bg-surface-secondary text-main text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
                              >
                                <RotateCcw size={12} />
                                <span>{zh ? '重新开课' : 'Reopen'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setSessionToDelete(session)}
                                data-testid={`session-delete-${session.id}`}
                                className="p-1.5 rounded-xl border border-theme hover:border-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-muted hover:text-rose-600 transition-colors cursor-pointer"
                                title={zh ? '删除此会话' : 'Delete session'}
                              >
                                <Trash2 size={13} />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  {hasMore && (
                    <button
                      type="button"
                      onClick={loadMore}
                      disabled={currentLoading}
                      className="self-center mt-1 px-4 py-1.5 rounded-xl border border-theme bg-surface hover:bg-surface-secondary text-xs font-semibold text-main transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      {currentLoading ? (zh ? '加载中…' : 'Loading…') : zh ? '加载更多' : 'Load more'}
                    </button>
                  )}
                </>
              )}
            </div>
          </section>
        </div>
      </div>

      <ClassroomSessionDeleteModal
        isOpen={Boolean(sessionToDelete)}
        onClose={() => setSessionToDelete(null)}
        onConfirm={confirmDelete}
        sessionTitle={sessionToDelete?.lessonTitle || ''}
        className={sessionToDelete?.className}
        stageLabel={sessionToDelete ? (zh ? '已归档' : 'Archived') : undefined}
        isDeleting={isDeleting}
        lang={lang}
        warning={
          zh
            ? '⚠️ 删除该节课的课堂会话与课堂记录（作答、战报、签到），不影响作业成绩。此操作不可撤销。'
            : '⚠️ Deletes this session and its classroom records (answers, reports, attendance). Homework grades are not affected. This cannot be undone.'
        }
      />
    </div>
  );
}

export default ClassroomHome;
