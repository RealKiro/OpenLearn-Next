import { useState, useCallback } from 'react';
import { useOptionalAcademicYear } from '../context/AcademicYearContext';
import type { ScheduleType, AttendanceType } from '../store/appStore';
import { formatLocalYMD } from '../utils/date';
import { contentEqual } from '../utils/contentEqual.js';

export function useLabAndSchedule() {
  const academicYearCtx = useOptionalAcademicYear();
  const academicYear = academicYearCtx?.academicYear === 'all' ? null : (academicYearCtx?.academicYear ?? null);
  const [computerLabs, setComputerLabs] = useState<any[]>([]);
  const [classSeats, setClassSeats] = useState<{ lab_id: string | null; seats: any[] }>({
    lab_id: null,
    seats: [],
  });
  const [savingSeats, setSavingSeats] = useState(false);

  const [todaySchedules, setTodaySchedules] = useState<any[]>([]);
  const [classSchedulesMap, setClassSchedulesMap] = useState<Record<string, ScheduleType[]>>({});
  const [scheduleAttendanceMap, setScheduleAttendanceMap] = useState<Record<string, AttendanceType[]>>({});
  const [expandedScheduleId, setExpandedScheduleId] = useState<string | null>(null);
  const [newScheduleDate, setNewScheduleDate] = useState<string>('');
  const [newScheduleLessonId, setNewScheduleLessonId] = useState<string>('');

  const fetchLabs = useCallback(async () => {
    try {
      const res = await fetch('/api/labs');
      if (res.ok) {
        const data = await res.json();
        setComputerLabs((prev) => (contentEqual(prev, data) ? prev : data));
      }
    } catch (e) {
      console.error(e);
    }
  }, []);

  const fetchClassSeats = useCallback(async (classId: string) => {
    try {
      const res = await fetch(`/api/classes/${classId}/seats`);
      if (res.ok) {
        const data = await res.json();
        setClassSeats(data);
      }
    } catch (e) {
      console.error(e);
    }
  }, []);

  const fetchTodaySchedules = useCallback(async () => {
    try {
      const todayStr = formatLocalYMD();
      const res = await fetch(`/api/schedules/today?date=${todayStr}`);
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.schedules) {
          setTodaySchedules((prev) => (contentEqual(prev, data.schedules) ? prev : data.schedules));
        }
      }
    } catch (e) {
      console.warn('Failed to fetch today schedules', e);
    }
  }, []);

  const fetchClassSchedules = useCallback(
    async (id: string) => {
      try {
        const res = await fetch(
          `/api/classes/${id}/schedules${academicYear ? `?academicYear=${encodeURIComponent(academicYear)}` : ''}`,
        );
        if (res.ok) {
          const data = await res.json();
          setClassSchedulesMap((prev) => (contentEqual(prev[id], data) ? prev : { ...prev, [id]: data }));
        }
      } catch (e) {}
    },
    [academicYear],
  );

  const fetchScheduleAttendance = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/schedules/${id}/attendance`);
      if (res.ok) {
        const data = await res.json();
        setScheduleAttendanceMap((prev) => (contentEqual(prev[id], data) ? prev : { ...prev, [id]: data }));
      }
    } catch (e) {}
  }, []);

  return {
    computerLabs,
    setComputerLabs,
    fetchLabs,
    classSeats,
    setClassSeats,
    savingSeats,
    setSavingSeats,
    fetchClassSeats,
    todaySchedules,
    setTodaySchedules,
    fetchTodaySchedules,
    classSchedulesMap,
    setClassSchedulesMap,
    fetchClassSchedules,
    scheduleAttendanceMap,
    setScheduleAttendanceMap,
    fetchScheduleAttendance,
    expandedScheduleId,
    setExpandedScheduleId,
    newScheduleDate,
    setNewScheduleDate,
    newScheduleLessonId,
    setNewScheduleLessonId,
  };
}
