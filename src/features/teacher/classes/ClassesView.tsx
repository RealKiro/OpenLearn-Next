import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import {
  Users,
  Check,
  Trash2,
  Download,
  Shield,
  Calendar as CalendarIcon,
  ChevronDown,
  Sparkles,
  Loader2,
  ChevronRight,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { translations, type Language } from '../../../i18n';
import { useAppData } from '../../../context/AppDataContext';
import type {
  ClassType,
  StudentType,
  Lesson,
  StudentProgressType,
  ScheduleType,
  AttendanceType,
} from '../../../types/app';
import { parseCSV } from '../../../utils/pluginParsers.js';
import {
  exportClassAllSchedulesAttendanceCSV,
  exportAllClassesAttendanceCSV,
} from '../../../services/attendanceExportService';
import { ClassRowHeader } from './ClassRowHeader.js';
import { ClassPasscodeController } from './ClassPasscodeController.js';
import { ClassTabs, type ClassTabKey } from './ClassTabs.js';
import { ExtensionPointRenderer } from '../../../plugin-host/extension-point-renderer';
import { useOptionalPluginHost } from '../../../plugin-host/plugin-host-context';
import type { HostNavigatePayload, HostNavigateResult } from '../../../plugin-host/types';
import { useAppStore } from '../../../store/appStore';
import { useOptionalAcademicYear } from '../../../context/AcademicYearContext';
import { AcademicYearFilter } from '../../../components/AcademicYearFilter';
import { getCurrentAcademicYear } from '../../../utils/academicYear';
import { ClassSchedulesCharts } from './ClassSchedulesCharts';
import { ClassAssignmentsPanel } from './ClassAssignmentsPanel.js';
import { ClassScheduleAttendance } from './ClassScheduleAttendance';
import { ClassStudentsPanel } from './ClassStudentsPanel.js';
import { ManualImportButton } from './ManualImportButton.js';
import { CreateClassButton } from './CreateClassButton.js';
import { toClassRosterSummary } from './rosterProjection';
import { SemesterGradeManager } from '../../../components/SemesterGradeManager';

type Translation = (typeof translations)['zh'];

export interface ClassesViewProps {
  t: Translation;
  lang: Language;
  classes: ClassType[];
  students: StudentType[];
  lessons: Lesson[];
  batchMode: boolean;
  selectedClassIds: Set<string>;
  setSelectedClassIds: Dispatch<SetStateAction<Set<string>>>;
  setSelectedStudentIds: Dispatch<SetStateAction<Set<string>>>;
  setBatchMode: Dispatch<SetStateAction<boolean>>;
  expandedClassId: string | null;
  setExpandedClassId: (id: string | null) => void;
  exportTooltipOpen: boolean;
  setExportTooltipOpen: Dispatch<SetStateAction<boolean>>;
  exportDropdownOpen: boolean;
  setExportDropdownOpen: Dispatch<SetStateAction<boolean>>;
  isExportingAllCombined: boolean;
  loadingExportClassId: string | null;
  classStudentsMap: Record<string, StudentType[]>;
  setClassStudentsMap: Dispatch<SetStateAction<Record<string, StudentType[]>>>;
  expandedStudentId: string | null;
  setExpandedStudentId: Dispatch<SetStateAction<string | null>>;
  selectedStudentIds: Set<string>;
  rosterViewMode: 'grid' | 'list';
  setRosterViewMode: Dispatch<SetStateAction<'grid' | 'list'>>;
  rosterSearchQuery: string;
  setRosterSearchQuery: Dispatch<SetStateAction<string>>;
  // IKYOXD：值域拓宽为开放字符串（插件自定义过滤维度 / 插件展开 Tab），内建取值不变。
  rosterTagFilter: string;
  setRosterTagFilter: Dispatch<SetStateAction<string>>;
  toggleSelectAllStudents: (list: StudentType[]) => void;
  handleBatchDeleteStudents: () => Promise<void>;
  handleBatchResetPassword: () => Promise<void>;
  handleBatchTransferStudents: () => void;
  handleBatchSetLockedLesson: () => void;
  toggleStudentSelection: (id: string) => void;
  get30DayAverageWarning: (studentId: string, classId: string) => number | null;
  studentProgressMap: Record<string, StudentProgressType[]>;
  studentActiveTabs: Record<string, string>;
  setStudentActiveTabs: Dispatch<SetStateAction<Record<string, string>>>;
  setStudents:
    | Dispatch<SetStateAction<StudentType[]>>
    | ((students: StudentType[] | ((prev: StudentType[]) => StudentType[])) => void);
  fetchClassStudents: (id: string) => Promise<void>;
  fetchStudents: () => Promise<void>;
  setImportError: Dispatch<SetStateAction<string | null>>;
  setImportSuccess: Dispatch<SetStateAction<string | null>>;
  setShowImportModal: Dispatch<SetStateAction<boolean>>;
  fetchClasses: () => Promise<void>;
  classSubmissionFilters: Record<string, 'all' | 'submitted' | 'graded' | 'pending'>;
  setClassSubmissionFilters: Dispatch<SetStateAction<Record<string, 'all' | 'submitted' | 'graded' | 'pending'>>>;
  classActiveTabs: Record<string, ClassTabKey>;
  setClassActiveTabs: Dispatch<SetStateAction<Record<string, ClassTabKey>>>;
  classProgressMap: Record<string, { lesson_id: string; lesson_title: string; average_progress: number }[]>;
  classSchedulesMap: Record<string, ScheduleType[]>;
  classDashboardMap: Record<string, any>;
  assignmentSortOrder: 'dueDate' | 'status' | 'avgScore';
  setAssignmentSortOrder: Dispatch<SetStateAction<'dueDate' | 'status' | 'avgScore'>>;
  isGeneratingPDFReport: Record<string, boolean>;
  handleGeneratePDFReport: (classId: string, className: string) => Promise<void>;
  setExportClassId: Dispatch<SetStateAction<string>>;
  setExportClassName: Dispatch<SetStateAction<string>>;
  setQuizzesWeight: Dispatch<SetStateAction<number>>;
  setAssignmentsWeight: Dispatch<SetStateAction<number>>;
  setCustomCategoryOverrides: Dispatch<SetStateAction<Record<string, 'quiz' | 'assignment'>>>;
  setIsExportWeightModalOpen: Dispatch<SetStateAction<boolean>>;
  isGeneratingAssignment: string | null;
  setQuizGeneratorClassId: Dispatch<SetStateAction<string | null>>;
  setQuizGenMode: Dispatch<SetStateAction<'scan_lesson' | 'topic'>>;
  setQuizGenSelectedLessonId: Dispatch<SetStateAction<string>>;
  setQuizGenTopic: Dispatch<SetStateAction<string>>;
  setSuggestedObjectives: Dispatch<SetStateAction<string[]>>;
  setSuggestedQuestions: Dispatch<SetStateAction<any[]>>;
  setIsQuizGeneratorOpen: Dispatch<SetStateAction<boolean>>;
  setActiveStudentId: Dispatch<SetStateAction<string | null>>;
  setSelectedAssignment: Dispatch<SetStateAction<any | null>>;
  setStudentViewStatus: Dispatch<SetStateAction<'dashboard' | 'lesson' | 'assignment'>>;
  setActiveRole: Dispatch<SetStateAction<'teacher' | 'student'>>;
  isGrading: Record<string, boolean>;
  setIsGrading: Dispatch<SetStateAction<Record<string, boolean>>>;
  fetchClassDashboard: (id: string) => Promise<void>;
  newScheduleDate: string;
  setNewScheduleDate: Dispatch<SetStateAction<string>>;
  newScheduleLessonId: string;
  setNewScheduleLessonId: Dispatch<SetStateAction<string>>;
  expandedScheduleId: string | null;
  setExpandedScheduleId: Dispatch<SetStateAction<string | null>>;
  fetchScheduleAttendance: (id: string) => Promise<void>;
  scheduleAttendanceMap: Record<string, AttendanceType[]>;
  toggleSelectAllClasses: () => void;
  handleBatchDeleteClasses: () => Promise<void>;
  handleBatchExportClasses: () => Promise<void>;
  handleBatchSetPasscode: () => Promise<void>;
  handleBatchScheduleClasses: () => void;
  handleExportAllClassesCombined: (...args: any[]) => Promise<void>;
  triggerExportForClass: (classId: string, className: string) => Promise<void>;
  fetchClassProgress: (id: string) => Promise<void>;
  fetchClassSchedules: (id: string) => Promise<void>;
  fetchStudentProgress: (id: string) => Promise<void>;
  toggleClassSelection: (id: string) => void;
}

export function ClassesView() {
  // C1-R3: 全部数据经 AppDataContext 取用；保留 ClassesViewProps 作为依赖契约类型
  const props = useAppData() as unknown as ClassesViewProps;
  const academicYearCtx = useOptionalAcademicYear();
  const currentAcademicYear = academicYearCtx?.currentAcademicYear || getCurrentAcademicYear();
  const academicYearValue = academicYearCtx?.academicYear ?? 'all';
  const [isExportingAttendance, setIsExportingAttendance] = useState(false);

  const handleExportCurrentClassAttendance = async () => {
    if (!props.expandedClassId) return;
    const currentClass = props.classes.find((c) => c.id === props.expandedClassId);
    if (!currentClass) return;
    const schedules = props.classSchedulesMap[currentClass.id] || [];
    const students = props.classStudentsMap[currentClass.id] || [];
    setIsExportingAttendance(true);
    try {
      await exportClassAllSchedulesAttendanceCSV({
        classInfo: currentClass,
        schedules,
        students,
        scheduleAttendanceMap: props.scheduleAttendanceMap,
        lang: props.lang,
        fetchScheduleAttendance: props.fetchScheduleAttendance,
      });
    } finally {
      setIsExportingAttendance(false);
    }
  };

  const handleExportAllAttendanceCombined = async () => {
    setIsExportingAttendance(true);
    try {
      await exportAllClassesAttendanceCSV({
        classes: props.classes,
        classSchedulesMap: props.classSchedulesMap,
        classStudentsMap: props.classStudentsMap,
        scheduleAttendanceMap: props.scheduleAttendanceMap,
        lang: props.lang,
        fetchScheduleAttendance: props.fetchScheduleAttendance,
      });
    } finally {
      setIsExportingAttendance(false);
    }
  };

  // ── host:navigate classes 域深链权威处理器（Issue IKYP37）──
  // 层级：tab='classes' → subTab（班级详情 Tab）→ params.classId（展开班级）
  //       → params.studentId（展开学生行）→ params.studentSubTab（学生子 Tab）。
  // 经 ref 委托读取最新 props：handler 只注册一次，避免 Set 累加重复触发。
  const pluginHost = useOptionalPluginHost();
  const locateRef = useRef<(payload: HostNavigatePayload) => HostNavigateResult | null>(null);
  // 同一份定位可能同时来自 host:navigate 处理器与 URL 回放；记录已应用的路由键避免重复 apply
  const appliedRouteLocateRef = useRef<string | null>(null);
  locateRef.current = (payload) => {
    const params = (payload.params ?? {}) as Record<string, unknown>;
    const classId = params.classId;
    if (payload?.tab !== 'classes' || typeof classId !== 'string' || !classId) {
      // 非 classes 域或无定位目标：不冒领导航结果（内置处理器已切 tab）
      return null;
    }
    const located: NonNullable<HostNavigateResult['located']> = { classId: false };
    let reason: string | undefined;
    if (!props.classes.some((c) => c.id === classId)) {
      return { navigated: true, reason: 'class-not-found', located };
    }
    props.setExpandedClassId(classId);
    located.classId = true;
    const subTab = payload.subTab;
    if (
      typeof subTab === 'string' &&
      (['students', 'assignments', 'schedules', 'grades'].includes(subTab) || subTab.startsWith('plugin:'))
    ) {
      props.setClassActiveTabs((prev) => ({ ...prev, [classId]: subTab }));
      located.subTab = true;
    }
    const studentId = params.studentId;
    if (typeof studentId === 'string' && studentId) {
      const roster = props.classStudentsMap[classId];
      // 花名册已加载且不含该学生：诚实失败（班级仍展开）
      if (Array.isArray(roster) && roster.length > 0 && !roster.some((s) => s.id === studentId)) {
        located.studentId = false;
        reason = 'student-not-found';
      } else {
        props.setExpandedStudentId(studentId);
        located.studentId = true;
        const studentSubTab = params.studentSubTab;
        if (typeof studentSubTab === 'string' && studentSubTab) {
          props.setStudentActiveTabs((prev) => ({ ...prev, [studentId]: studentSubTab }));
          located.studentSubTab = true;
        }
      }
    }
    return { navigated: true, ...(reason ? { reason } : {}), located };
  };
  useEffect(() => {
    if (!pluginHost) return;
    const dispatcher = pluginHost.getDispatcher?.();
    if (!dispatcher?.registerHandler) return;
    const disposable = dispatcher.registerHandler('host:navigate', async (envelope) => {
      const payload = envelope.action.payload as HostNavigatePayload;
      const result = locateRef.current?.(payload);
      if (result?.navigated && result.located?.classId) {
        const params = (payload.params ?? {}) as Record<string, unknown>;
        const applied: Record<string, string> = {};
        if (typeof params.classId === 'string') applied.classId = params.classId;
        if (typeof payload.subTab === 'string') applied.subTab = payload.subTab;
        if (typeof params.studentId === 'string') applied.studentId = params.studentId;
        if (typeof params.studentSubTab === 'string') applied.studentSubTab = params.studentSubTab;
        appliedRouteLocateRef.current = JSON.stringify(applied);
      }
      if (result) return result;
      // 非 classes 域或无定位目标：镜像内置处理器的诚实语义（本 handler 是
      // dispatch 聚合里的最后注册者，返回 undefined 会抹掉内置结果）。
      if (!payload || typeof payload.tab !== 'string' || payload.tab === '') {
        return { navigated: false, reason: 'tab-missing' } satisfies HostNavigateResult;
      }
      return { navigated: true } satisfies HostNavigateResult;
    });
    return () => {
      disposable.dispose();
    };
  }, [pluginHost]);

  // URL 路由回放：消费刷新后从 hash 恢复（或 host:navigate 写入）的定位状态，
  // 复用上面的权威处理器完成「展开班级 / 切子 Tab / 展开学生行」。
  // appliedRef 防止同一路由重复 apply 造成 setState 循环。
  const routeLocate = useAppStore((s) => s.teacherRouteLocate);
  const teacherTab = useAppStore((s) => s.teacherTab);
  useEffect(() => {
    if (teacherTab !== 'classes') return;
    if (!routeLocate || !props.classes.some((cls) => cls.id === routeLocate.classId)) return;
    const key = JSON.stringify(routeLocate);
    if (appliedRouteLocateRef.current === key) return;
    const payload: HostNavigatePayload = {
      tab: 'classes',
      ...(routeLocate.subTab ? { subTab: routeLocate.subTab } : {}),
      params: { ...routeLocate },
    };
    const result = locateRef.current?.(payload);
    if (result?.navigated) appliedRouteLocateRef.current = key;
  }, [routeLocate, teacherTab, props.classes]);

  return (
    <div className="flex-1 flex flex-col gap-6 h-full overflow-y-auto relative p-1 pr-3">
      {/* School Management Module */}
      <div className="flex-1 bg-white border border-gray-200 rounded-xl shadow-sm flex flex-col min-h-0">
        <div className="p-4 border-b border-gray-100 flex items-center justify-between shrink-0">
          <h3 className="font-medium text-gray-700 flex items-center gap-2">
            <Users size={16} className="text-gray-400" />
            {props.t.classes} & {props.t.students}
          </h3>
          {/* 批量管理模式开关 + 班级级操作栏 */}
          <div className="flex items-center gap-2 flex-wrap">
            <AcademicYearFilter
              value={academicYearValue}
              options={Array.from(
                new Set([
                  currentAcademicYear,
                  ...(currentAcademicYear
                    ? [`${Number(currentAcademicYear.split('-')[0]) - 1}-${currentAcademicYear.split('-')[0]}`]
                    : []),
                ]),
              )}
              lang={props.lang as 'zh' | 'en'}
              onChange={(value) => academicYearCtx?.setAcademicYear?.(value === 'all' ? null : value)}
            />
            <button
              onClick={() => {
                props.setBatchMode((b) => !b);
                props.setSelectedClassIds(new Set());
                props.setSelectedStudentIds(new Set());
              }}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg font-medium border transition-colors cursor-pointer ${props.batchMode ? 'bg-amber-500 text-white border-amber-500' : 'bg-gray-100 text-gray-600 border-gray-200 hover:bg-gray-200'}`}
            >
              <Check size={14} /> {props.lang === 'zh' ? '批量管理' : 'Batch Mode'}
            </button>
            {props.batchMode && (
              <>
                <label className="flex items-center gap-1 text-xs text-gray-500 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={props.classes.length > 0 && props.selectedClassIds.size === props.classes.length}
                    onChange={props.toggleSelectAllClasses}
                  />
                  {props.lang === 'zh' ? '全选' : 'Select All'}
                </label>
                <span className="text-xs text-gray-400">({props.selectedClassIds.size})</span>
                <button
                  onClick={props.handleBatchDeleteClasses}
                  disabled={props.selectedClassIds.size === 0}
                  className="flex items-center gap-1 px-2.5 py-1.5 text-xs bg-red-50 text-red-600 hover:bg-red-100 border border-red-200 rounded-lg font-medium transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Trash2 size={13} /> {props.lang === 'zh' ? '删除' : 'Delete'}
                </button>
                <button
                  onClick={props.handleBatchExportClasses}
                  disabled={props.selectedClassIds.size === 0}
                  className="flex items-center gap-1 px-2.5 py-1.5 text-xs bg-emerald-50 text-emerald-600 hover:bg-emerald-100 border border-emerald-200 rounded-lg font-medium transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Download size={13} /> {props.lang === 'zh' ? '导出' : 'Export'}
                </button>
                <button
                  onClick={props.handleBatchSetPasscode}
                  disabled={props.selectedClassIds.size === 0}
                  className="flex items-center gap-1 px-2.5 py-1.5 text-xs bg-indigo-50 text-indigo-600 hover:bg-indigo-100 border border-indigo-200 rounded-lg font-medium transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Shield size={13} /> {props.lang === 'zh' ? '设密码' : 'Passcode'}
                </button>
                <button
                  onClick={props.handleBatchScheduleClasses}
                  disabled={props.selectedClassIds.size === 0}
                  className="flex items-center gap-1 px-2.5 py-1.5 text-xs bg-violet-50 text-violet-600 hover:bg-violet-100 border border-violet-200 rounded-lg font-medium transition-colors cursor-pointer disabled:opacity-50"
                >
                  <CalendarIcon size={13} /> {props.lang === 'zh' ? '排课' : 'Schedule'}
                </button>
                {/* 插件班级批量操作扩展（批量归档 / 批量推送电子班牌）。
                    实体经白名单投影（Issue IKYOXD）：不含 class_passcode 等敏感字段。 */}
                <ExtensionPointRenderer
                  slot="class.list.batch.action"
                  slotProps={{
                    selectedClassIds: Array.from(props.selectedClassIds),
                    selectedClasses: props.classes
                      .filter((c) => props.selectedClassIds.has(c.id))
                      .map(toClassRosterSummary),
                    disabled: props.selectedClassIds.size === 0,
                    lang: props.lang,
                    onRefresh: props.fetchClasses,
                  }}
                />
              </>
            )}
          </div>
          <div className="flex items-center gap-2">
            {props.classes.length > 0 && (
              <button
                type="button"
                id="classroom-export-attendance-btn"
                onClick={props.expandedClassId ? handleExportCurrentClassAttendance : handleExportAllAttendanceCombined}
                disabled={isExportingAttendance}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs bg-linear-to-r from-teal-600 to-cyan-600 hover:from-teal-700 hover:to-cyan-700 text-white font-medium rounded-lg shadow-sm transition-all cursor-pointer select-none disabled:opacity-50"
                title={
                  props.lang === 'zh'
                    ? '导出学生排课考勤记录报表 (CSV)'
                    : 'Export student attendance records per scheduled class (CSV)'
                }
              >
                {isExportingAttendance ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
                <span>{props.lang === 'zh' ? '导出考勤报表' : 'Export Attendance'}</span>
              </button>
            )}
            {props.expandedClassId && (
              <div
                className="relative font-sans animate-in fade-in duration-200"
                onMouseEnter={() => props.setExportTooltipOpen(true)}
                onMouseLeave={() => props.setExportTooltipOpen(false)}
              >
                <AnimatePresence>
                  {props.exportTooltipOpen && !props.exportDropdownOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: 8, scale: 0.95 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 4, scale: 0.95 }}
                      transition={{ duration: 0.15, ease: 'easeOut' }}
                      className="absolute right-0 bottom-full mb-2.5 px-3 py-1.5 bg-slate-900 text-white text-xs font-semibold rounded-lg shadow-xl z-55 pointer-events-none border border-slate-800 flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <span>
                        {props.lang === 'zh' ? '导出所有班级的成绩数据' : 'Export grade data for all classes'}
                      </span>
                      <div className="absolute right-8 -translate-x-1/2 top-full w-2 h-2 bg-slate-900 rotate-45 -mt-1 border-r border-b border-slate-800"></div>
                    </motion.div>
                  )}
                </AnimatePresence>

                <motion.button
                  type="button"
                  id="floating-export-all-grades-btn"
                  onClick={() => props.setExportDropdownOpen(!props.exportDropdownOpen)}
                  whileHover={{
                    scale: 1.05,
                    y: -1,
                    boxShadow: '0 10px 15px -3px rgba(16, 185, 129, 0.3), 0 4px 6px -4px rgba(16, 185, 129, 0.3)',
                  }}
                  whileTap={{ scale: 0.95, y: 0 }}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs bg-linear-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-medium rounded-lg shadow-sm transition-all cursor-pointer select-none"
                >
                  <Download size={14} className="animate-pulse" />
                  <span>{props.lang === 'zh' ? '一键导出所有成绩' : 'Export All Grades'}</span>
                  <ChevronDown
                    size={12}
                    className={`transition-transform duration-200 ${props.exportDropdownOpen ? 'rotate-180' : ''}`}
                  />
                </motion.button>

                {props.exportDropdownOpen && (
                  <div className="absolute right-0 mt-2 w-80 bg-white border border-gray-150 rounded-2xl shadow-2xl z-50 p-4 font-sans text-gray-800 animate-in fade-in slide-in-from-top-3 duration-200">
                    <div className="flex items-center justify-between border-b border-gray-100 pb-2 mb-3">
                      <span className="text-xs font-black uppercase text-slate-400 tracking-wider">
                        {props.lang === 'zh' ? '成绩单导出工具' : 'Grade Export Tools'}
                      </span>
                      <button
                        type="button"
                        onClick={() => props.setExportDropdownOpen(false)}
                        className="text-gray-400 hover:text-gray-600 text-xs font-extrabold cursor-pointer"
                      >
                        ✕
                      </button>
                    </div>

                    {/* Combined Export option */}
                    <div className="mb-2">
                      <button
                        type="button"
                        onClick={props.handleExportAllClassesCombined}
                        disabled={props.isExportingAllCombined}
                        className="w-full flex items-center justify-between gap-2 p-3 bg-emerald-50 hover:bg-emerald-100/80 border border-emerald-100 text-emerald-950 rounded-xl font-bold text-xs cursor-pointer transition-all disabled:opacity-55"
                      >
                        <div className="flex items-center gap-2 text-left">
                          <Sparkles size={14} className="text-emerald-600 animate-pulse" />
                          <div>
                            <div className="font-extrabold">
                              {props.lang === 'zh' ? '全班级成绩汇总表' : 'All Classes Grade Sheet'}
                            </div>
                            <div className="text-xs text-emerald-600 font-medium">
                              {props.lang === 'zh'
                                ? '将所有学科班级合并至单张成绩CSV表'
                                : 'Consolidate all grades to a single CSV'}
                            </div>
                          </div>
                        </div>
                        {props.isExportingAllCombined ? (
                          <Loader2 size={14} className="animate-spin text-emerald-600" />
                        ) : (
                          <ChevronRight size={14} className="text-emerald-500" />
                        )}
                      </button>
                    </div>

                    {/* Attendance Export option */}
                    <div className="mb-4">
                      <button
                        type="button"
                        id="dropdown-export-attendance-csv-btn"
                        onClick={handleExportAllAttendanceCombined}
                        disabled={isExportingAttendance}
                        className="w-full flex items-center justify-between gap-2 p-3 bg-teal-50 hover:bg-teal-100/80 border border-teal-100 text-teal-950 rounded-xl font-bold text-xs cursor-pointer transition-all disabled:opacity-55"
                      >
                        <div className="flex items-center gap-2 text-left">
                          <CalendarIcon size={14} className="text-teal-600 animate-pulse" />
                          <div>
                            <div className="font-extrabold">
                              {props.lang === 'zh' ? '排课考勤汇总表 (CSV)' : 'Attendance Report (CSV)'}
                            </div>
                            <div className="text-xs text-teal-600 font-medium">
                              {props.lang === 'zh'
                                ? '按排课导出各学生考勤记录'
                                : 'Individual student attendance records per scheduled class'}
                            </div>
                          </div>
                        </div>
                        {isExportingAttendance ? (
                          <Loader2 size={14} className="animate-spin text-teal-600" />
                        ) : (
                          <ChevronRight size={14} className="text-teal-500" />
                        )}
                      </button>
                    </div>

                    <div className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-2 select-none">
                      {props.lang === 'zh' ? '选择特定学科导出' : 'Export Individual Subjects'}
                    </div>

                    {/* Classes roster */}
                    {props.classes.length === 0 ? (
                      <div className="text-center p-4 text-xs text-gray-400 italic">
                        {props.lang === 'zh' ? '暂无班级' : 'No classes available'}
                      </div>
                    ) : (
                      <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                        {props.classes.map((cls) => (
                          <button
                            key={cls.id}
                            type="button"
                            onClick={() => props.triggerExportForClass(cls.id, cls.name)}
                            disabled={props.loadingExportClassId === cls.id}
                            className="w-full text-left p-2.5 rounded-xl border border-gray-100 hover:border-indigo-200 hover:bg-indigo-50/20 flex items-center justify-between cursor-pointer transition-all text-xs"
                          >
                            <div className="min-w-0 pr-2">
                              <div className="font-bold text-slate-800 truncate">{cls.name}</div>
                              <div className="text-xs text-gray-400 mt-0.5">
                                {(props.classStudentsMap[cls.id] || []).length}{' '}
                                {props.lang === 'zh' ? '名学生已注册' : 'registered pupils'}
                              </div>
                            </div>
                            {props.loadingExportClassId === cls.id ? (
                              <Loader2 size={12} className="animate-spin text-indigo-500" />
                            ) : (
                              <Download className="text-gray-400 shrink-0 hover:text-indigo-600" size={12} />
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <ManualImportButton
              lang={props.lang}
              setImportError={props.setImportError}
              setImportSuccess={props.setImportSuccess}
              setShowImportModal={props.setShowImportModal}
            />
            <CreateClassButton lang={props.lang} fetchClasses={props.fetchClasses} />
            {/* 插件建班来源扩展（教务系统导入班级 / 年级模板建班，Issue IKYOXD）。 */}
            <ExtensionPointRenderer
              slot="class.create.source"
              slotProps={{ lang: props.lang, onRefresh: props.fetchClasses }}
            />
            {/* 插件班级列表工具栏扩展（学籍系统一键同步 / 年级模板批量建班）。
                classes 经白名单投影：不含 class_passcode 等敏感字段（Issue IKYMS2）。 */}
            <ExtensionPointRenderer
              slot="class.list.toolbar.action"
              slotProps={{
                classes: props.classes.map(toClassRosterSummary),
                selectedClassIds: Array.from(props.selectedClassIds),
                lang: props.lang,
                onRefresh: props.fetchClasses,
              }}
            />
          </div>
        </div>
        <div className="flex-1 overflow-y-auto p-2">
          {props.classes.length === 0 && props.students.length === 0 ? (
            <div className="text-center p-8 text-sm text-gray-500">
              {props.t.noClasses} & {props.t.noStudents}
            </div>
          ) : (
            <>
              {props.classes.map((cls) => {
                const isExpanded = props.expandedClassId === cls.id;
                const cStudents = props.classStudentsMap[cls.id] || [];
                const activeSubmissionFilter = props.classSubmissionFilters[cls.id] || 'all';
                const recentSubs = props.classDashboardMap[cls.id]?.recentSubmissions || [];
                const performanceData = props.classDashboardMap[cls.id]?.performance || [];

                const filteredSubmissions = (() => {
                  if (activeSubmissionFilter === 'all') {
                    return recentSubs;
                  } else if (activeSubmissionFilter === 'submitted') {
                    return recentSubs.filter((sub: any) => sub.status === 'submitted');
                  } else if (activeSubmissionFilter === 'graded') {
                    return recentSubs.filter((sub: any) => sub.status === 'graded');
                  } else if (activeSubmissionFilter === 'pending') {
                    const pendingGradingSubmissions = recentSubs.filter((sub: any) => sub.status === 'submitted');
                    const unsubmittedTasks = performanceData
                      .filter((p: any) => !p.submission_status || p.submission_status === null)
                      .map((p: any) => ({
                        assignment_id: p.assignment_id,
                        assignment_title: p.assignment_title,
                        student_id: p.student_id,
                        student_name: p.student_name,
                        content: props.lang === 'zh' ? '尚未提交此作业' : 'Has not submitted this assignment yet',
                        status: 'pending_student',
                      }));
                    return [...pendingGradingSubmissions, ...unsubmittedTasks];
                  }
                  return recentSubs;
                })();
                return (
                  <div key={cls.id} className="w-full mb-1 border-b border-gray-50 flex flex-col">
                    <ClassRowHeader
                      cls={cls}
                      lang={props.lang}
                      isExpanded={isExpanded}
                      batchMode={props.batchMode}
                      selectedClassIds={props.selectedClassIds}
                      setExpandedClassId={props.setExpandedClassId}
                      setSelectedStudentIds={props.setSelectedStudentIds}
                      toggleClassSelection={props.toggleClassSelection}
                      fetchClassStudents={props.fetchClassStudents}
                      fetchClassProgress={props.fetchClassProgress}
                      fetchClassDashboard={props.fetchClassDashboard}
                      fetchClassSchedules={props.fetchClassSchedules}
                    />
                    {isExpanded && (
                      <motion.div
                        initial={{ opacity: 0, y: -8 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.3, ease: 'easeOut' }}
                        className="pl-6 bg-gray-50 pb-2 pt-2 border-t border-gray-100 pr-2"
                      >
                        <ClassPasscodeController cls={cls} lang={props.lang} fetchClasses={props.fetchClasses} />
                        <ClassTabs
                          cls={cls}
                          lang={props.lang}
                          classActiveTabs={props.classActiveTabs}
                          setClassActiveTabs={props.setClassActiveTabs}
                        />
                        {(props.classActiveTabs[cls.id] || 'students') === 'schedules' && (
                          <ClassSchedulesCharts
                            cls={cls}
                            lang={props.lang}
                            cStudents={cStudents}
                            classProgressMap={props.classProgressMap}
                            classSchedulesMap={props.classSchedulesMap}
                            classDashboardMap={props.classDashboardMap}
                          />
                        )}

                        {(props.classActiveTabs[cls.id] || 'students') === 'assignments' && (
                          <ClassAssignmentsPanel
                            cls={cls}
                            lang={props.lang}
                            cStudents={cStudents}
                            activeSubmissionFilter={activeSubmissionFilter}
                            classDashboardMap={props.classDashboardMap}
                            assignmentSortOrder={props.assignmentSortOrder}
                            setAssignmentSortOrder={props.setAssignmentSortOrder}
                            lessons={props.lessons}
                            isGeneratingPDFReport={props.isGeneratingPDFReport}
                            handleGeneratePDFReport={props.handleGeneratePDFReport}
                            setExportClassId={props.setExportClassId}
                            setExportClassName={props.setExportClassName}
                            setQuizzesWeight={props.setQuizzesWeight}
                            setAssignmentsWeight={props.setAssignmentsWeight}
                            setCustomCategoryOverrides={props.setCustomCategoryOverrides}
                            setIsExportWeightModalOpen={props.setIsExportWeightModalOpen}
                            isGeneratingAssignment={props.isGeneratingAssignment}
                            setQuizGeneratorClassId={props.setQuizGeneratorClassId}
                            setQuizGenMode={props.setQuizGenMode}
                            setQuizGenSelectedLessonId={props.setQuizGenSelectedLessonId}
                            setQuizGenTopic={props.setQuizGenTopic}
                            setSuggestedObjectives={props.setSuggestedObjectives}
                            setSuggestedQuestions={props.setSuggestedQuestions}
                            setIsQuizGeneratorOpen={props.setIsQuizGeneratorOpen}
                            setClassSubmissionFilters={props.setClassSubmissionFilters}
                            setActiveStudentId={props.setActiveStudentId}
                            setSelectedAssignment={props.setSelectedAssignment}
                            setStudentViewStatus={props.setStudentViewStatus}
                            setActiveRole={props.setActiveRole}
                            isGrading={props.isGrading}
                            setIsGrading={props.setIsGrading}
                            fetchClassDashboard={props.fetchClassDashboard}
                            get30DayAverageWarning={props.get30DayAverageWarning}
                          />
                        )}

                        {(props.classActiveTabs[cls.id] || 'students') === 'schedules' && (
                          <ClassScheduleAttendance
                            cls={cls}
                            lang={props.lang}
                            cStudents={cStudents}
                            newScheduleDate={props.newScheduleDate}
                            setNewScheduleDate={props.setNewScheduleDate}
                            newScheduleLessonId={props.newScheduleLessonId}
                            setNewScheduleLessonId={props.setNewScheduleLessonId}
                            lessons={props.lessons}
                            fetchClassSchedules={props.fetchClassSchedules}
                            classSchedulesMap={props.classSchedulesMap}
                            expandedScheduleId={props.expandedScheduleId}
                            setExpandedScheduleId={props.setExpandedScheduleId}
                            fetchScheduleAttendance={props.fetchScheduleAttendance}
                            scheduleAttendanceMap={props.scheduleAttendanceMap}
                            get30DayAverageWarning={props.get30DayAverageWarning}
                          />
                        )}

                        <ClassStudentsPanel
                          cls={cls}
                          classStudentsMap={props.classStudentsMap}
                          students={props.students}
                          lang={props.lang}
                          selectedStudentIds={props.selectedStudentIds}
                          rosterViewMode={props.rosterViewMode}
                          setRosterViewMode={props.setRosterViewMode}
                          rosterSearchQuery={props.rosterSearchQuery}
                          setRosterSearchQuery={props.setRosterSearchQuery}
                          rosterTagFilter={props.rosterTagFilter}
                          setRosterTagFilter={props.setRosterTagFilter}
                          batchMode={props.batchMode}
                          toggleSelectAllStudents={props.toggleSelectAllStudents}
                          handleBatchDeleteStudents={props.handleBatchDeleteStudents}
                          handleBatchResetPassword={props.handleBatchResetPassword}
                          handleBatchTransferStudents={props.handleBatchTransferStudents}
                          handleBatchSetLockedLesson={props.handleBatchSetLockedLesson}
                          expandedStudentId={props.expandedStudentId}
                          setExpandedStudentId={props.setExpandedStudentId}
                          fetchStudentProgress={props.fetchStudentProgress}
                          studentProgressMap={props.studentProgressMap}
                          studentActiveTabs={props.studentActiveTabs}
                          setStudentActiveTabs={props.setStudentActiveTabs}
                          toggleStudentSelection={props.toggleStudentSelection}
                          get30DayAverageWarning={props.get30DayAverageWarning}
                          lessons={props.lessons}
                          setStudents={props.setStudents}
                          setClassStudentsMap={props.setClassStudentsMap}
                          fetchClassStudents={props.fetchClassStudents}
                          fetchStudents={props.fetchStudents}
                          parseCSV={parseCSV}
                        />

                        {(props.classActiveTabs[cls.id] || 'students').startsWith('plugin:') && (
                          <ExtensionPointRenderer
                            slot="class.tab"
                            slotProps={{
                              renderType: 'panel',
                              classId: cls.id,
                              students: cStudents,
                              lang: props.lang,
                              classActiveTab: props.classActiveTabs[cls.id],
                            }}
                          />
                        )}

                        {(props.classActiveTabs[cls.id] || 'students') === 'grades' && (
                          <SemesterGradeManager
                            classId={cls.id}
                            className={cls.name}
                            students={cStudents}
                            lang={props.lang}
                          />
                        )}
                      </motion.div>
                    )}
                  </div>
                );
              })}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
