import React, { useState } from 'react';
import { TrendingUp, ClipboardList, BarChart2, BookOpen, CalendarClock, Award, Sparkles, Globe } from 'lucide-react';
import { StudentDashboardHeader } from './StudentDashboardHeader';
import { StudentRollCallAlarms } from './StudentRollCallAlarms';
import { StudentCourseProgressList } from './StudentCourseProgressList';
import { StudentQuickStats } from './StudentQuickStats';
import { StudentResourceLibraryCard } from './StudentResourceLibraryCard';
import { StudentPerformanceCharts } from './StudentPerformanceCharts';
import { StudentAcademicYearComparison } from './StudentAcademicYearComparison';
import { pickNextLesson, formatScheduleDate } from './StudentLearningFocus';

import { StudentAssignmentsPanel } from './StudentAssignmentsPanel';
import { WeeklyProgressTrendChart } from '../../components/WeeklyProgressTrendChart';
import { DashboardWidgetCard } from './components/DashboardWidgetCard';
import { StudentQuickActionsFloatingMenu } from './components/StudentQuickActionsFloatingMenu';
import { ExtensionPointRenderer } from '../../plugin-host/extension-point-renderer';
import { useOptionalPluginHost } from '../../plugin-host/plugin-host-context';
import { usePluginHostStore } from '../../plugin-host/plugin-host-store';
import { useStudentActiveSession } from './useStudentActiveSession';
import { StudentActiveClassBanner } from './StudentActiveClassBanner';
import { StudentAssessmentsWidget } from '../assessment/student/StudentAssessmentsWidget';
import type { StudentType } from '../../types/app';
import type { DashboardWidgetId, WidgetLayoutConfig } from './types/dashboardLayout';
import { DEFAULT_WIDGET_LAYOUT, WIDGET_DATA_KEY } from './types/dashboardLayout';
import {
  isPluginHiddenByPolicy,
  widgetFeatureId,
  type EffectiveStudentUiPolicy,
  type StudentUiFeatureId,
} from '../../../packages/core/student-ui-policy/index';

export interface StudentDashboardPanelProps {
  students: StudentType[];
  activeStudentId: string | null;
  studentDashboardData: any;
  readNotifications: Set<string>;
  setReadNotifications: (updater: (prev: Set<string>) => Set<string>) => void;
  addToast: (title: string, description: string, type: string) => void;
  lang: 'zh' | 'en';
  setSelectedLesson: (lessonId: string) => void;
  setStudentViewStatus: (status: 'dashboard' | 'lesson' | 'assignment') => void;
  setSelectedAssignment: (ast: any) => void;
  setQuizStudentAnswers: (answers: any) => void;
  setSubAssignmentTab: (tab: string) => void;
  /** Issue #122：打开「我的测评」全屏视图（缺省时挂件只显示摘要） */
  onOpenAssessments?: () => void;
  /** 打开系统资源库弹窗（学生端顶部入口已隐藏，改由本页卡片进入）。 */
  onOpenResourceLibrary?: () => void;
  /** Gitee Issue IKW5KV：教师配置的生效策略；缺省表示不限制。 */
  studentUiPolicy?: EffectiveStudentUiPolicy | null;
}

const EMPTY_STRING_ARRAY: string[] = [];

export function StudentDashboardPanel(props: StudentDashboardPanelProps) {
  const {
    students,
    activeStudentId,
    studentDashboardData,
    readNotifications,
    setReadNotifications,
    addToast,
    lang,
    setSelectedLesson,
    setStudentViewStatus,
    setSelectedAssignment,
    setQuizStudentAnswers,
    setSubAssignmentTab,
    onOpenAssessments,
    onOpenResourceLibrary,
    studentUiPolicy = null,
  } = props;

  const isFeatureVisible = (id: StudentUiFeatureId) =>
    studentUiPolicy === null || studentUiPolicy.features[id] !== false;
  const hideGuidance = studentUiPolicy?.hideGuidance === true;
  const hiddenPluginIds = studentUiPolicy?.hiddenPlugins ?? EMPTY_STRING_ARRAY;
  const hiddenExtensionIds = studentUiPolicy?.hiddenExtensions ?? EMPTY_STRING_ARRAY;

  // Issue #109: 真实进行中的课堂会话（轮询由 StudentView 顶层统一驱动）
  const activeSession = useStudentActiveSession((s) => s.activeSession);

  // 插件扩展卡片在「所有贡献都被隐藏」时自动收起，避免留下空卡片。
  const pluginHost = useOptionalPluginHost();
  const extensionPoints = usePluginHostStore((s) => s.extensionPoints);
  const visibleStudentViewCount = React.useMemo(() => {
    if (!pluginHost) return 1;
    // 直接读 store 的槽位表：extensionPoints 变化本身就会让本组件重渲染
    return (extensionPoints.get('student.view') ?? []).filter(
      (ext) => !isPluginHiddenByPolicy(studentUiPolicy, ext.pluginId, ext.id),
    ).length;
  }, [pluginHost, extensionPoints, studentUiPolicy]);

  const returnToActiveClass = () => {
    if (!activeSession) return;
    setSelectedLesson(activeSession.lessonId);
    setStudentViewStatus('lesson');
  };

  /** 原「现在该做什么」提醒条已移除，最近课节入口改放身份头右侧。 */
  const nextLesson = pickNextLesson(studentDashboardData?.schedules ?? []);
  const openNextLesson = (lessonId: string) => {
    setSelectedLesson(lessonId);
    setStudentViewStatus('lesson');
  };

  /**
   * 学生首页固定使用默认布局：不再读取本地保存的自定义顺序/尺寸/折叠状态，
   * 也不再提供预设、拖拽与宽度切换。教师策略与空数据只在渲染层过滤。
   */
  const isWidgetAllowed = (widgetId: DashboardWidgetId) =>
    isFeatureVisible(widgetFeatureId(widgetId)) &&
    (widgetId !== 'extension-views' || studentUiPolicy === null || visibleStudentViewCount > 0);

  const hasWidgetData = (widget: WidgetLayoutConfig) => {
    const key = WIDGET_DATA_KEY[widget.id];
    return !key || (studentDashboardData?.[key]?.length ?? 0) > 0;
  };

  type DashboardTab = 'overview' | 'history';
  const TAB_ORDER: DashboardTab[] = ['overview', 'history'];
  const HISTORY_WIDGET_IDS: DashboardWidgetId[] = ['academic-trajectory', 'academic-comparison'];
  const isHistoryWidget = (id: DashboardWidgetId) => HISTORY_WIDGET_IDS.includes(id);

  const [dashboardTab, setDashboardTab] = useState<DashboardTab>('overview');

  const onTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, current: DashboardTab) => {
    const index = TAB_ORDER.indexOf(current);
    let next: DashboardTab | undefined;
    if (event.key === 'ArrowRight') next = TAB_ORDER[(index + 1) % TAB_ORDER.length];
    if (event.key === 'ArrowLeft') next = TAB_ORDER[(index - 1 + TAB_ORDER.length) % TAB_ORDER.length];
    if (event.key === 'Home') next = TAB_ORDER[0];
    if (event.key === 'End') next = TAB_ORDER[TAB_ORDER.length - 1];
    if (!next) return;
    event.preventDefault();
    setDashboardTab(next);
    document.getElementById(`student-dashboard-tab-${next}`)?.focus();
  };

  const baseVisibleLayout: WidgetLayoutConfig[] = DEFAULT_WIDGET_LAYOUT.filter(
    (widget) => widget.visible && isWidgetAllowed(widget.id) && hasWidgetData(widget),
  );
  const overviewLayout = baseVisibleLayout.filter((widget) => !isHistoryWidget(widget.id));
  const historyLayout = baseVisibleLayout.filter((widget) => isHistoryWidget(widget.id));

  const hiddenQuickActionKeys: Array<'join-live-session' | 'view-assignments' | 'check-notifications'> = [
    ...(isFeatureVisible('quick-action.join-live-session') ? [] : (['join-live-session'] as const)),
    ...(isFeatureVisible('quick-action.view-assignments') ? [] : (['view-assignments'] as const)),
    ...(isFeatureVisible('quick-action.check-notifications') ? [] : (['check-notifications'] as const)),
  ];

  // Renderer helper for each widget by ID（顺序与尺寸由默认布局固定）
  const renderWidgetContent = (widget: WidgetLayoutConfig) => {
    switch (widget.id) {
      case 'quick-stats':
        return (
          <DashboardWidgetCard
            id="quick-stats"
            key={widget.id}
            title={lang === 'zh' ? '学情概览看板' : 'Learning Quick Stats'}
            subtitle={lang === 'zh' ? '总作业量、平均得分率与出勤概览' : 'Overview of assignments, score & attendance'}
            icon={<BarChart2 size={18} className="text-blue-600" />}
            column={widget.column}
            span={widget.span}
            lang={lang}
            hideSubtitle={true}
          >
            <StudentQuickStats studentDashboardData={studentDashboardData} />
          </DashboardWidgetCard>
        );

      case 'resource-library':
        return (
          <DashboardWidgetCard
            id="resource-library"
            key={widget.id}
            title={lang === 'zh' ? '系统资源库' : 'System Resource Library'}
            subtitle={lang === 'zh' ? '课件、素材与教学资源' : 'Courseware, materials & resources'}
            icon={<Globe size={18} className="text-emerald-600" />}
            column={widget.column}
            span={widget.span}
            lang={lang}
            hideSubtitle={true}
          >
            <StudentResourceLibraryCard lang={lang} onOpen={onOpenResourceLibrary} hideGuidance={hideGuidance} />
          </DashboardWidgetCard>
        );

      case 'progress-trends':
        return (
          <DashboardWidgetCard
            id="progress-trends"
            key={widget.id}
            title={lang === 'zh' ? '周度学习进度走势' : 'Progress Trends'}
            subtitle={lang === 'zh' ? '成绩走势、历史周均分与目标线' : 'Weekly score trends, targets & analytics'}
            icon={<TrendingUp size={18} className="text-teal-600" />}
            column={widget.column}
            span={widget.span}
            lang={lang}
            hideSubtitle={true}
          >
            <WeeklyProgressTrendChart assignments={studentDashboardData.assignments} lang={lang} compact />
          </DashboardWidgetCard>
        );

      case 'assessments':
        return (
          <DashboardWidgetCard
            id="assessments"
            key={widget.id}
            title={lang === 'zh' ? '我的测评' : 'My Assessments'}
            subtitle={lang === 'zh' ? '测试 / 考试 / 问卷：待完成与成绩' : 'Quizzes, exams & surveys'}
            icon={<ClipboardList size={18} className="text-indigo-600" />}
            column={widget.column}
            span={widget.span}
            lang={lang}
            hideSubtitle={true}
          >
            <StudentAssessmentsWidget lang={lang} onOpen={onOpenAssessments} />
          </DashboardWidgetCard>
        );

      case 'upcoming-assignments':
        return (
          <DashboardWidgetCard
            id="upcoming-assignments"
            key={widget.id}
            title={lang === 'zh' ? '待办与已交作业' : 'Upcoming Assignments'}
            subtitle={lang === 'zh' ? '包含未交作业提醒、待批改与成绩反馈' : 'Pending & graded assignments'}
            icon={<ClipboardList size={18} className="text-indigo-600" />}
            column={widget.column}
            span={widget.span}
            lang={lang}
            hideSubtitle={true}
          >
            <StudentAssignmentsPanel
              assignments={studentDashboardData.assignments}
              setSelectedAssignment={setSelectedAssignment}
              setStudentViewStatus={setStudentViewStatus}
              setQuizStudentAnswers={setQuizStudentAnswers}
              setSubAssignmentTab={setSubAssignmentTab}
              lang={lang}
            />
          </DashboardWidgetCard>
        );

      case 'course-progress':
        return (
          <DashboardWidgetCard
            id="course-progress"
            key={widget.id}
            title={lang === 'zh' ? '课程学习进度' : 'Course Progress'}
            subtitle={lang === 'zh' ? '正在进行的课程完成百分比与快捷进入' : 'Active courses progression'}
            icon={<BookOpen size={18} className="text-emerald-600" />}
            column={widget.column}
            span={widget.span}
            lang={lang}
            hideSubtitle={true}
          >
            <StudentCourseProgressList
              progress={studentDashboardData.progress}
              setSelectedLesson={setSelectedLesson}
              setStudentViewStatus={setStudentViewStatus}
            />
          </DashboardWidgetCard>
        );

      case 'academic-trajectory':
        return (
          <DashboardWidgetCard
            id="academic-trajectory"
            key={widget.id}
            title={lang === 'zh' ? '长期学业成长轨迹与评定历史' : 'Academic Growth Trajectory & History'}
            subtitle={
              lang === 'zh' ? '学期绩点走势、近3月表现与评分时间轴' : 'Semester grade trends & evaluation timeline'
            }
            icon={<Award size={18} className="text-purple-600" />}
            column={widget.column}
            span={widget.span}
            lang={lang}
            hideSubtitle={true}
          >
            <StudentPerformanceCharts
              assignments={studentDashboardData.assignments}
              lang={lang}
              hideWeeklyTrend={true}
            />
          </DashboardWidgetCard>
        );

      case 'academic-comparison':
        return (
          <DashboardWidgetCard
            id="academic-comparison"
            key={widget.id}
            title={lang === 'zh' ? '多学年综合学业对比' : 'Multi-Year Academic Comparison'}
            subtitle={
              lang === 'zh'
                ? '跨学年作业提交率、均分与课程参与横向对比'
                : 'Cross-year submission rates, grades and course progression'
            }
            icon={<TrendingUp size={18} className="text-teal-600" />}
            column={widget.column}
            span={widget.span}
            lang={lang}
            hideSubtitle={true}
          >
            <StudentAcademicYearComparison studentId={activeStudentId || ''} lang={lang} />
          </DashboardWidgetCard>
        );

      case 'extension-views':
        return (
          <DashboardWidgetCard
            id="extension-views"
            key={widget.id}
            title={lang === 'zh' ? '扩展应用视图' : 'Plugin Extensions'}
            subtitle={lang === 'zh' ? '由教育插件系统注册的自定义组件' : 'Custom components from plugin registry'}
            icon={<Sparkles size={18} className="text-amber-600" />}
            column={widget.column}
            span={widget.span}
            lang={lang}
            hideSubtitle={true}
          >
            <ExtensionPointRenderer
              slot="student.view"
              excludePluginIds={hiddenPluginIds}
              excludeExtensionIds={hiddenExtensionIds}
              slotProps={{
                studentId: activeStudentId,
                studentName: students.find((s) => s.id === activeStudentId)?.name ?? null,
              }}
            />
          </DashboardWidgetCard>
        );

      default:
        return null;
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* 0. Issue #109: 正在进行的课堂 → 醒目返回入口（不受组件布局影响） */}
      {activeSession && (
        <StudentActiveClassBanner activeSession={activeSession} lang={lang} onReturn={returnToActiveClass} />
      )}

      {/* 1. 身份头：左侧欢迎语，右侧「进入课节」+ 首页 tab */}
      <StudentDashboardHeader students={students} activeStudentId={activeStudentId} hideGuidance={hideGuidance}>
        {nextLesson && (
          <button
            type="button"
            disabled={!nextLesson.schedule.lesson_id}
            onClick={() => nextLesson.schedule.lesson_id && openNextLesson(nextLesson.schedule.lesson_id)}
            title={
              nextLesson.schedule.lesson_id
                ? lang === 'zh'
                  ? '进入该课节学习'
                  : 'Open this lesson'
                : lang === 'zh'
                  ? '该排课尚未关联课程'
                  : 'No lesson linked to this schedule'
            }
            className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 transition-colors hover:bg-indigo-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:pointer-events-none disabled:opacity-50"
          >
            <CalendarClock size={14} aria-hidden="true" />
            <span className="shrink-0">{lang === 'zh' ? '进入课节' : 'Open lesson'}</span>
            <span className="hidden min-w-0 max-w-[14rem] truncate text-slate-600 sm:inline">
              · {formatScheduleDate(nextLesson, lang)} {nextLesson.schedule.lesson_title}
            </span>
          </button>
        )}
        <div
          role="tablist"
          aria-label={lang === 'zh' ? '学生首页视图' : 'Student dashboard views'}
          className="flex items-center gap-1"
        >
          {TAB_ORDER.map((tab) => {
            const selected = dashboardTab === tab;
            const label =
              tab === 'overview' ? (lang === 'zh' ? '概览' : 'Overview') : lang === 'zh' ? '历史记录' : 'History';
            return (
              <button
                key={tab}
                type="button"
                role="tab"
                id={`student-dashboard-tab-${tab}`}
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                onClick={() => setDashboardTab(tab)}
                onKeyDown={(event) => onTabKeyDown(event, tab)}
                className="relative px-3 py-2 text-sm font-bold text-slate-500 transition-colors hover:text-indigo-600 aria-selected:text-indigo-700 after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:border-b-2 after:border-transparent aria-selected:after:border-indigo-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
              >
                {label}
              </button>
            );
          })}
        </div>
      </StudentDashboardHeader>

      {/* 第三方学生仪表盘顶部激励挂件扩展（每日学习打卡连胜榜 / 积分虚拟商城展位） */}
      {isFeatureVisible('section.hero-widget') && (
        <ExtensionPointRenderer
          slot="student.dashboard.hero_widget"
          excludePluginIds={hiddenPluginIds}
          excludeExtensionIds={hiddenExtensionIds}
          slotProps={{
            studentId: activeStudentId,
            students,
            studentDashboardData,
            lang,
          }}
        />
      )}

      {/* 2. Roll Call Alert / Alarm Notifications */}
      {isFeatureVisible('section.roll-call-alarms') && (
        <StudentRollCallAlarms
          studentDashboardData={studentDashboardData}
          readNotifications={readNotifications}
          setReadNotifications={setReadNotifications}
          activeStudentId={activeStudentId}
          addToast={addToast}
          lang={lang}
        />
      )}

      {/* 3. 原「现在该做什么」提醒条已移除；最近课节入口移到身份头右侧 */}
      {/* 4. 概览面板：左 2/3 主区 + 右 1/3 侧区 */}
      <div
        role="tabpanel"
        id="student-dashboard-panel-overview"
        aria-labelledby="student-dashboard-tab-overview"
        tabIndex={0}
        hidden={dashboardTab !== 'overview'}
      >
        {overviewLayout.length === 0 ? (
          <div
            data-testid="student-dashboard-empty"
            className="rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 px-6 py-10 text-center text-sm font-semibold text-slate-500"
          >
            {lang === 'zh'
              ? '老师已隐藏首屏组件，请等待新的课堂安排'
              : 'Your teacher has hidden the dashboard widgets.'}
          </div>
        ) : (
          <div
            id="student-dashboard-grid"
            data-testid="student-dashboard-columns"
            className="grid grid-cols-1 items-start gap-3 sm:gap-4 md:grid-cols-3"
          >
            <section
              aria-label={lang === 'zh' ? '学习主区' : 'Learning main area'}
              className="flex min-w-0 flex-col gap-3 sm:gap-4 md:col-span-2"
            >
              <div className="grid grid-cols-1 gap-3 sm:gap-4 xl:grid-cols-2">
                {overviewLayout
                  .filter((widget) => widget.column === 'main')
                  .map((widget) => (
                    <div key={widget.id} className={`min-w-0 [&>*]:h-full ${widget.span === 2 ? 'xl:col-span-2' : ''}`}>
                      {renderWidgetContent(widget)}
                    </div>
                  ))}
              </div>
            </section>
            <aside
              aria-label={lang === 'zh' ? '学情侧栏' : 'Learning sidebar'}
              className="flex min-w-0 flex-col gap-3 sm:gap-4 md:col-span-1"
            >
              {overviewLayout.filter((widget) => widget.column === 'side').map((widget) => renderWidgetContent(widget))}
            </aside>
          </div>
        )}
      </div>

      {/* 5. 历史记录面板：跨学期 / 跨学年记录单列全宽展示 */}
      <div
        role="tabpanel"
        id="student-dashboard-panel-history"
        aria-labelledby="student-dashboard-tab-history"
        tabIndex={0}
        hidden={dashboardTab !== 'history'}
      >
        {historyLayout.length === 0 ? (
          <div
            data-testid="student-dashboard-history-empty"
            className="rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 px-6 py-10 text-center text-sm font-semibold text-slate-500"
          >
            {lang === 'zh' ? '暂无跨学期或跨学年的学业记录' : 'No cross-term or cross-year academic records yet.'}
          </div>
        ) : (
          <div
            id="student-dashboard-history"
            data-testid="student-dashboard-history-grid"
            className="flex flex-col gap-3 sm:gap-4"
          >
            {historyLayout.map((widget) => (
              <div key={widget.id} className="min-w-0">
                {renderWidgetContent(widget)}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 6. Student Dashboard Quick Actions Floating Menu */}
      {isFeatureVisible('section.floating-quick-actions') && (
        <StudentQuickActionsFloatingMenu
          studentDashboardData={studentDashboardData}
          activeStudentId={activeStudentId}
          readNotifications={readNotifications}
          setReadNotifications={setReadNotifications}
          setSelectedLesson={setSelectedLesson}
          setStudentViewStatus={setStudentViewStatus}
          setSelectedAssignment={setSelectedAssignment}
          addToast={(title: string, description: string, type?: string) => addToast(title, description, type ?? 'info')}
          lang={lang}
          hideGuidance={hideGuidance}
          hiddenQuickActionKeys={hiddenQuickActionKeys}
          hiddenPluginIds={hiddenPluginIds}
          hiddenExtensionIds={hiddenExtensionIds}
        />
      )}
    </div>
  );
}
export default StudentDashboardPanel;
