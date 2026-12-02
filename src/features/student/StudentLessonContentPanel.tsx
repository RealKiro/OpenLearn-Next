import { type Dispatch, type SetStateAction } from 'react';
import type { StudentType, Lesson } from '../../types/app';
import { Activity, BookOpen, Minimize2, Maximize2, Lock, CheckCircle2 } from 'lucide-react';
import Markdown from 'react-markdown';
import type { SegmentAccessState } from './useSegmentAccess';
import { ExtensionPointRenderer } from '../../plugin-host/extension-point-renderer';
import { resolveContentPanelClass, type StudentFullscreenPanel } from './studentFullscreenLayout';

export interface StudentLessonContentPanelProps {
  students: StudentType[];
  activeStudentId: string | null;
  /** 全班专注锁定中：学生端进入只读跟随模式 */
  isStudentLocked?: boolean;
  studentFullscreenPanel: StudentFullscreenPanel;
  setStudentFullscreenPanel: Dispatch<SetStateAction<StudentFullscreenPanel>>;
  timelineSegments: any[];
  lang: 'zh' | 'en';
  activeSegmentId: string | null;
  setActiveSegmentId: (id: string) => void;
  localProgressPercent: number;
  setLocalProgressPercent: (v: number) => void;
  updateStudentProgress: (percent: number) => void;
  selectedLesson: string | null;
  lessons: Lesson[];
  isStudentLessonContentCollapsed?: boolean;
  addToast?: (title: string, description: string, type: string) => void;
  segmentAccess?: SegmentAccessState;
  /** split：与交互区并排。drawer：放进可关闭侧栏，始终占满侧栏宽度。 */
  embed?: 'split' | 'drawer';
}

export function StudentLessonContentPanel(props: StudentLessonContentPanelProps) {
  const {
    students,
    activeStudentId,
    isStudentLocked = false,
    studentFullscreenPanel,
    setStudentFullscreenPanel,
    timelineSegments,
    lang,
    activeSegmentId,
    localProgressPercent,
    setLocalProgressPercent,
    updateStudentProgress,
    selectedLesson,
    lessons,
    isStudentLessonContentCollapsed,
    addToast,
    segmentAccess,
    embed = 'split',
  } = props;

  // 全班共用教师推进的环节。学生点其他环节只提示跟随，不改自己的指针。
  const handleSegmentClick = (seg: any) => {
    if (!seg?.id || activeSegmentId === seg.id) return;
    const reasonMsg = lang === 'zh' ? '请跟随课堂当前环节' : 'Please follow the current class segment';
    addToast?.(lang === 'zh' ? '请跟随课堂' : 'Follow the class', reasonMsg, 'warning');
  };
  return (
    <div
      data-testid="student-lesson-content-panel"
      className={
        embed === 'drawer'
          ? 'w-full min-h-0 overflow-y-auto'
          : `${resolveContentPanelClass(studentFullscreenPanel, isStudentLessonContentCollapsed)} border-gray-100 pr-4 overflow-y-auto transition-all duration-300`
      }
    >
      <div className="text-xs font-semibold uppercase tracking-wider text-gray-400 mb-4 flex items-center justify-between pointer-events-auto shrink-0 select-none border-b border-gray-100 pb-2">
        <span className="flex items-center gap-1">
          <BookOpen size={14} className="text-indigo-500" /> Lesson Content (课程内容)
        </span>
        {embed === 'split' ? (
          <button
            data-testid="student-content-fullscreen-toggle"
            onClick={() => setStudentFullscreenPanel((p) => (p === 'left' ? 'none' : 'left'))}
            className="p-1 hover:bg-gray-100 text-subtle hover:text-main rounded transition-colors cursor-pointer flex items-center gap-1"
            title={studentFullscreenPanel === 'left' ? '退出全屏' : '全屏'}
          >
            {studentFullscreenPanel === 'left' ? (
              <>
                <Minimize2 size={13} />
                <span className="text-xs font-medium">退出全屏</span>
              </>
            ) : (
              <>
                <Maximize2 size={13} />
                <span className="text-xs font-medium">全屏</span>
              </>
            )}
          </button>
        ) : null}
      </div>
      <div className="prose prose-sm prose-indigo max-w-none">
        {/* Timeline Segments (Only when student is unlocked) */}
        {!isStudentLocked &&
          !students.find((s) => s.id === activeStudentId)?.locked_lesson_id &&
          timelineSegments.length > 0 && (
            <div
              className="mb-4 flex flex-col gap-2 p-3 bg-slate-50/70 border border-slate-200/50 rounded-xl shadow-3xs text-left"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="text-xs font-bold text-gray-500 uppercase tracking-wider flex items-center gap-1.5 mb-1 select-none">
                <Activity size={12} className="text-indigo-500" />
                {lang === 'zh' ? '教学环节 (点击切换)' : 'Timeline Segments'}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {timelineSegments.map((seg, idx) => {
                  const isActive = activeSegmentId === seg.id;
                  const isLocked = isActive && segmentAccess?.status === 'locked';

                  return (
                    <button
                      key={seg.id || idx}
                      onClick={() => handleSegmentClick(seg)}
                      title={isLocked ? segmentAccess?.reason || '未满足进入条件' : undefined}
                      className={`px-2.5 py-1 text-xs font-semibold rounded-lg border transition-all cursor-pointer shadow-3xs flex items-center gap-1.5 ${
                        seg.color
                      } ${
                        isActive
                          ? 'ring-2 ring-indigo-500 scale-[1.02] shadow-sm border-indigo-400 font-bold'
                          : 'opacity-85 hover:opacity-100'
                      }`}
                    >
                      {isLocked && <Lock size={11} className="text-amber-600 shrink-0" />}
                      <span>
                        {seg.title} ({seg.duration})
                      </span>
                      <ExtensionPointRenderer
                        slot="student.segment.badge"
                        slotProps={{
                          segment: seg,
                          idx,
                          isActive,
                          isLocked: !!isLocked,
                          studentId: activeStudentId,
                          lessonId: selectedLesson,
                          progressPercent: localProgressPercent,
                          lang,
                        }}
                      />
                    </button>
                  );
                })}
              </div>
            </div>
          )}

        {/* Learning Progress Slider Feedback Widget */}
        <div className="mb-4 bg-slate-50 p-2.5 rounded-xl border border-slate-200/60 shadow-3xs flex flex-col gap-1.5 text-left select-none">
          <div className="flex justify-between items-center text-xs font-bold text-gray-500">
            <span className="flex items-center gap-1">
              <Activity size={12} className="text-indigo-500 animate-pulse" />
              {lang === 'zh'
                ? '自主学习进度（教师确认后计入成绩）'
                : 'Learning Progress (graded after teacher verification)'}
            </span>
            <span className="font-mono text-indigo-600 font-extrabold">{localProgressPercent}%</span>
          </div>
          <div className="flex items-center gap-3">
            <input
              type="range"
              min="0"
              max="100"
              value={localProgressPercent}
              onChange={(e) => {
                const val = parseInt(e.target.value);
                setLocalProgressPercent(val);
              }}
              onMouseUp={() => updateStudentProgress(localProgressPercent)}
              onTouchEnd={() => updateStudentProgress(localProgressPercent)}
              className="flex-grow h-1.5 bg-gray-200 rounded-lg appearance-none cursor-pointer accent-indigo-600"
            />
            <button
              onClick={() => {
                setLocalProgressPercent(100);
                updateStudentProgress(100);
              }}
              className={`text-xs font-bold rounded-lg px-2 py-1 transition-all ${
                localProgressPercent === 100
                  ? 'bg-emerald-100 text-emerald-700 border border-emerald-200'
                  : 'bg-white hover:bg-slate-50 text-slate-650 border border-slate-200 hover:border-indigo-200 shadow-3xs cursor-pointer'
              }`}
            >
              {lang === 'zh' ? '已完成' : 'Done'}
            </button>
          </div>
        </div>

        <Markdown>{lessons.find((l) => l.id === selectedLesson)?.content || ''}</Markdown>
      </div>
    </div>
  );
}
