import React, { lazy, Suspense, useState, useEffect } from 'react';
import type { ClassTabKey } from './classes/ClassTabs';
import type { Dispatch, SetStateAction, MutableRefObject } from 'react';
import { Loader2 } from 'lucide-react';
import type {
  Lesson,
  ClassType,
  StudentType,
  ScheduleType,
  StudentProgressType,
  AttendanceType,
  AIProvider,
  SessionType,
  ProcessType,
} from '../../types/app';
import { NavigationSidebar } from '../shared/NavigationSidebar';
import { PluginTabPanel } from '../../components/PluginTabPanel';
import { ActiveClassFloatingPill } from '../classroom/ActiveClassFloatingPill';

const Dashboard = lazy(() => import('./Dashboard').then((m) => ({ default: m.Dashboard })));
const LessonEditorView = lazy(() => import('./LessonEditorView').then((m) => ({ default: m.LessonEditorView })));
const LiveClassroomView = lazy(() =>
  import('../../components/LiveClassroomView').then((m) => ({ default: m.LiveClassroomView })),
);
const PluginView = lazy(() => import('./PluginView').then((m) => ({ default: m.PluginView })));
const CourseManagement = lazy(() => import('./CourseManagement').then((m) => ({ default: m.CourseManagement })));
const ClassesView = lazy(() => import('./classes/ClassesView').then((m) => ({ default: m.ClassesView })));
const TimetableView = lazy(() => import('./TimetableView').then((m) => ({ default: m.TimetableView })));
const AdminDirectoryView = lazy(() => import('./AdminDirectoryView').then((m) => ({ default: m.AdminDirectoryView })));
const ComputerLabView = lazy(() => import('./ComputerLabView').then((m) => ({ default: m.ComputerLabView })));
const HelpView = lazy(() => import('./HelpView').then((m) => ({ default: m.HelpView })));
const AssessmentCenter = lazy(() =>
  import('../assessment/AssessmentCenter').then((m) => ({ default: m.AssessmentCenter })),
);
const XueanEditor = lazy(() => import('./xuean/XueanEditor').then((m) => ({ default: m.XueanEditor })));
const ModePackPrepShell = lazy(() =>
  import('../classroom/mode-pack/ModePackPrepShell').then((m) => ({ default: m.ModePackPrepShell })),
);

import { useOptionalAppData } from '../../context/AppDataContext';
import { useThemeStore } from '../../store/themeStore';
import { isModePacksEnabled } from '../classroom/mode-pack/flags';
import { ModePackSegmentTypeBridge } from '../classroom/mode-pack/ModePackSegmentTypeBridge';

/**
 * TeacherView is the single routing wrapper for the entire `teacher` branch of App.tsx.
 * C1-R3j: 全部 tab 组件与 NavigationSidebar 均已改经 AppDataContext 取数。
 * TeacherView 自身成为 0 props 的纯路由与布局分发容器。
 */
export interface TeacherViewProps {
  [key: string]: any;
}

export function TeacherView(_props: TeacherViewProps = {}) {
  const appData = useOptionalAppData();
  const teacherTab = _props.teacherTab ?? appData?.teacherTab ?? 'dashboard';
  const teacherLayout = useThemeStore((s) => s.resolvedLayouts.teacher);

  // Keep-Alive 互动课堂保活状态：只要挂载过或正在上课，即便切到其他功能 Tab 也不卸载白板 DOM 与课件 iframe
  const [hasMountedLiveClass, setHasMountedLiveClass] = useState(
    teacherTab === 'live_class' || Boolean(appData?.liveClassIsActive),
  );

  const shouldRenderLiveClass =
    hasMountedLiveClass || teacherTab === 'live_class' || Boolean(appData?.liveClassIsActive);

  useEffect(() => {
    if (shouldRenderLiveClass && !hasMountedLiveClass) {
      setHasMountedLiveClass(true);
    }
  }, [shouldRenderLiveClass, hasMountedLiveClass]);

  const containerFlexClass =
    teacherLayout.navPosition === 'top'
      ? 'flex-col'
      : teacherLayout.navPosition === 'right'
        ? 'flex-row-reverse'
        : 'flex-row';

  const workspaceMaxWidthClass =
    teacherLayout.contentMaxWidth === 'focused'
      ? 'max-w-5xl mx-auto w-full'
      : teacherLayout.contentMaxWidth === 'wide'
        ? 'max-w-7xl mx-auto w-full'
        : 'w-full';

  return (
    <div
      data-teacher-nav-position={teacherLayout.navPosition}
      data-teacher-content-width={teacherLayout.contentMaxWidth}
      data-theme-bg-canvas="teacher"
      className={`flex-1 overflow-hidden flex ${containerFlexClass} bg-app text-main relative transition-colors duration-150`}
    >
      <NavigationSidebar navPosition={teacherLayout.navPosition} />

      <div className={`flex-1 p-6 overflow-hidden flex gap-6 relative ${workspaceMaxWidthClass}`}>
        {/* 全局授课中悬浮监控胶囊：老师切到其他页面时常驻显示倒计时与学情 */}
        <ActiveClassFloatingPill />

        {/* Phase 9: Dynamic plugin tab content — catch-all for non-hardcoded tabs */}
        {[
          'dashboard',
          'lesson_editor',
          'xuean_editor',
          'live_class',
          'plugins',
          'courses',
          'classes',
          'timetable',
          'admin_directory',
          'help',
          'computer_labs',
          'assessments',
        ].includes(teacherTab) || teacherTab.startsWith('admin_') ? null : (
          <PluginTabPanel activeNavPlugin={teacherTab.includes('/') ? teacherTab.split('/')[0] : null} />
        )}

        <ModePackSegmentTypeBridge />

        <Suspense
          fallback={
            <div className="flex-1 flex flex-col items-center justify-center min-h-[400px] text-slate-400 gap-3">
              <Loader2 className="w-8 h-8 animate-spin text-indigo-500" />
              <span className="text-sm font-medium">加载视图中...</span>
            </div>
          }
        >
          {/* Keep-Alive 互动白板常驻保活容器 */}
          {shouldRenderLiveClass && (
            <div
              id="live-class-keep-alive-wrapper"
              data-testid="live-class-keep-alive-wrapper"
              style={{ display: teacherTab === 'live_class' ? 'flex' : 'none' }}
              className={`flex-grow flex-1 flex flex-col min-h-0 min-w-0 ${
                teacherTab === 'live_class' ? '' : 'hidden'
              }`}
            >
              <LiveClassroomView />
            </div>
          )}

          {teacherTab === 'dashboard' ? (
            <Dashboard />
          ) : teacherTab === 'lesson_editor' || teacherTab === 'xuean_editor' ? (
            isModePacksEnabled() ? (
              <ModePackPrepShell requestedTab={teacherTab} />
            ) : teacherTab === 'lesson_editor' ? (
              <LessonEditorView />
            ) : (
              <XueanEditor />
            )
          ) : teacherTab === 'live_class' ? null : teacherTab === 'plugins' ? (
            <PluginView />
          ) : teacherTab === 'courses' ? (
            <CourseManagement />
          ) : teacherTab === 'classes' ? (
            <ClassesView />
          ) : teacherTab === 'timetable' ? (
            <TimetableView />
          ) : teacherTab.startsWith('admin_') ? (
            <AdminDirectoryView initialModule={teacherTab.slice('admin_'.length)} />
          ) : teacherTab === 'computer_labs' ? (
            <ComputerLabView />
          ) : teacherTab === 'assessments' ? (
            <AssessmentCenter />
          ) : teacherTab === 'help' ? (
            <HelpView />
          ) : null}
        </Suspense>
      </div>
    </div>
  );
}
