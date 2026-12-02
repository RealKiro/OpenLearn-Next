import { useState, useEffect, useRef, useCallback } from 'react';
import type { Lesson, TimelineSegment } from '../types/app';
import { toContentKey } from '../utils/contentEqual.js';

export interface UseLessonTimelineOptions {
  selectedLesson: string | null;
  lessons: Lesson[];
  setLessons: (updater: (prev: Lesson[]) => Lesson[]) => void;
}

export function useLessonTimeline(options: UseLessonTimelineOptions) {
  const { selectedLesson, lessons, setLessons } = options;

  const [timelineSegments, setTimelineSegments] = useState<any[]>([]);
  const [activeSegmentId, setActiveSegmentId] = useState<string | null>('seg-1');
  const [segmentToEdit, setSegmentToEdit] = useState<any | null>(null);
  const [draggedSegmentIdx, setDraggedSegmentIdx] = useState<number | null>(null);
  const [editorSaveStatus, setEditorSaveStatus] = useState<'none' | 'saving' | 'saved' | 'error'>('none');
  const [editorLastSavedTime, setEditorLastSavedTime] = useState<Date | null>(null);
  // 环节参数面板默认折叠：备课主视图是白板画布，收起后把纵向空间还给画布
  const [editorPanelsExpanded, setEditorPanelsExpanded] = useState(false);

  const lastSelectedLessonRef = useRef<string | null>(null);

  // 课节列表随全局轮询（2s）刷新；即便 store 已按内容去重，只要课节对象有任一字段
  // 变化，下面的 effect 就会把 timeline 重新 JSON.parse 成新数组。若内容没变仍
  // setState，所有以 timelineSegments 为依赖的 effect 都会被击穿（典型症状：课堂
  // 「学生提交数据」列表周期性闪动）。这里按序列化结果去重，内容不变保留原引用。
  const lastTimelineJsonRef = useRef<string | null>(null);
  const applyTimelineSegments = useCallback((next: any[]) => {
    const json = toContentKey(next);
    if (lastTimelineJsonRef.current === json) return;
    lastTimelineJsonRef.current = json;
    setTimelineSegments(next);
  }, []);

  const saveTimeline = async (lessonId: string, newSegments: any[]) => {
    setEditorSaveStatus('saving');
    try {
      const res = await fetch(`/api/lessons/${lessonId}/timeline`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timeline: newSegments }),
      });
      if (res.ok) {
        setLessons((prev) =>
          prev.map((l) => (l.id === lessonId ? { ...l, timeline: JSON.stringify(newSegments) } : l)),
        );
        setTimelineSegments(newSegments);
        // 与服务端落盘内容保持同一份序列化基准，避免下面的 effect 再重复 setState
        lastTimelineJsonRef.current = toContentKey(newSegments);
        setEditorSaveStatus('saved');
        setEditorLastSavedTime(new Date());
      } else {
        setEditorSaveStatus('error');
      }
    } catch (e) {
      console.error('Failed to save timeline:', e);
      setEditorSaveStatus('error');
    }
  };

  useEffect(() => {
    if (selectedLesson) {
      const lesson = lessons.find((l) => l.id === selectedLesson);
      if (lesson) {
        let segments: TimelineSegment[];
        if (lesson.timeline) {
          try {
            segments = typeof lesson.timeline === 'string' ? JSON.parse(lesson.timeline) : lesson.timeline;
          } catch (e) {
            segments = [
              {
                id: 'seg-1',
                title: '开场准备',
                type: 'intro',
                duration: '5m',
                color: 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100',
              },
              {
                id: 'seg-2',
                title: '讲授新课',
                type: 'lecture',
                duration: '20m',
                color: 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100',
              },
              {
                id: 'seg-3',
                title: '互动练习',
                type: 'practice',
                duration: '15m',
                color: 'bg-green-50 text-green-700 border-green-200 hover:bg-green-100',
              },
              {
                id: 'seg-4',
                title: '课堂总结',
                type: 'summary',
                duration: '5m',
                color: 'bg-purple-50 text-purple-700 border-purple-200 hover:bg-purple-100',
              },
            ];
          }
        } else {
          segments = [
            {
              id: 'seg-1',
              title: '开场准备',
              type: 'intro',
              duration: '5m',
              color: 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100',
            },
            {
              id: 'seg-2',
              title: '讲授新课',
              type: 'lecture',
              duration: '20m',
              color: 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100',
            },
            {
              id: 'seg-3',
              title: '互动练习',
              type: 'practice',
              duration: '15m',
              color: 'bg-green-50 text-green-700 border-green-200 hover:bg-green-100',
            },
            {
              id: 'seg-4',
              title: '课堂总结',
              type: 'summary',
              duration: '5m',
              color: 'bg-purple-50 text-purple-700 border-purple-200 hover:bg-purple-100',
            },
          ];
        }
        applyTimelineSegments(segments);

        const isNewLesson = lastSelectedLessonRef.current !== selectedLesson;
        lastSelectedLessonRef.current = selectedLesson;

        // activeSegmentId 是课堂会话的权威环节指针：服务端会把学生推进到备课
        // timeline 之外的新环节（如 mode pack 的 xuean:study 等自定义类型）。
        // lessons 每 2s 刷新一次，若在这里因「当前 id 不在本地 timeline」就回退，
        // 会与 2.5s 会话轮询互相回写，形成学生端课时内容反复闪动。
        // 仅当切换课时（或尚无环节）时才重置到第一段。
        if (segments.length > 0) {
          if (isNewLesson || activeSegmentId == null) {
            setActiveSegmentId(segments[0].id);
          }
        } else {
          setActiveSegmentId(null);
        }
      }
    }
  }, [selectedLesson, lessons, applyTimelineSegments]);

  return {
    timelineSegments,
    setTimelineSegments,
    activeSegmentId,
    setActiveSegmentId,
    segmentToEdit,
    setSegmentToEdit,
    draggedSegmentIdx,
    setDraggedSegmentIdx,
    editorSaveStatus,
    setEditorSaveStatus,
    editorLastSavedTime,
    setEditorLastSavedTime,
    editorPanelsExpanded,
    setEditorPanelsExpanded,
    saveTimeline,
  };
}
