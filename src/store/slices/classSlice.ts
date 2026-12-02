import type { StateCreator } from 'zustand/vanilla';
import type { ClassType, StudentType, ScheduleType } from '../../types/app';
import { getClasses, getStudents } from '../../services/rosterService.js';
import { listFromEnvelope } from '../../utils/listEnvelope.js';
import { contentEqual } from '../../utils/contentEqual.js';

export interface ClassSlice {
  classes: ClassType[];
  students: StudentType[];
  classStudentsMap: Record<string, StudentType[]>;
  classDashboardMap: Record<string, any>;
  studentProgressMap: Record<string, any[]>;
  classSchedulesMap: Record<string, ScheduleType[]>;
  scheduleAttendanceMap: Record<string, any[]>;
  assignmentSubmissionsMap: Record<string, any[]>;
  classAssignmentsMap: Record<string, any[]>;
  classProgressMap: Record<string, any>;
  classSeats: { lab_id: string | null; seats: any[] };
  /**
   * 班级/学生数据刷新计数器。
   *
   * `loadClasses` / `loadStudents` **仅在内容实际变化时**自增 1（内容未变则整份
   * state 引用保持不变，不触发任何订阅者重渲染）。设计上供 `useLessonsSlice`
   * 这类聚合 hook 订阅 —— 数组浅比较抑制重渲染时，自增能强制消费方重渲染。
   *
   * 历史上这里「每次拉取都自增」，配合全局 2s 轮询会让整个应用每 2 秒重渲染
   * 一次，任何以 `classes` / `students` 为依赖的 effect 也随之每 2 秒重跑
   * （课堂「学生提交数据」列表周期性闪动即由此链路放大）。
   */
  dataVersion: number;

  setClasses: (classes: ClassType[]) => void;
  setStudents: (students: StudentType[]) => void;
  setClassStudents: (classId: string, students: StudentType[]) => void;
  setClassDashboard: (classId: string, dashboard: any) => void;
  setStudentProgress: (studentId: string, progress: any[]) => void;
  setClassSchedules: (classId: string, schedules: ScheduleType[]) => void;
  setScheduleAttendance: (scheduleId: string, attendance: any[]) => void;
  setAssignmentSubmissions: (assignmentId: string, submissions: any[]) => void;
  setClassAssignments: (classId: string, assignments: any[]) => void;
  setClassProgress: (classId: string, progress: any) => void;
  setClassSeats: (seats: { lab_id: string | null; seats: any[] }) => void;
  loadClasses: () => Promise<void>;
  loadStudents: () => Promise<void>;
}

export const createClassSlice: StateCreator<ClassSlice, [], [], ClassSlice> = (set) => ({
  classes: [],
  students: [],
  classStudentsMap: {},
  classDashboardMap: {},
  studentProgressMap: {},
  classSchedulesMap: {},
  scheduleAttendanceMap: {},
  assignmentSubmissionsMap: {},
  classAssignmentsMap: {},
  classProgressMap: {},
  classSeats: { lab_id: null, seats: [] },
  dataVersion: 0,

  setClasses: (classes) => set({ classes }),
  setStudents: (students) => set({ students }),
  setClassStudents: (classId, students) =>
    set((s) => ({ classStudentsMap: { ...s.classStudentsMap, [classId]: students } })),
  setClassDashboard: (classId, dashboard) =>
    set((s) => ({ classDashboardMap: { ...s.classDashboardMap, [classId]: dashboard } })),
  setStudentProgress: (studentId, progress) =>
    set((s) => ({ studentProgressMap: { ...s.studentProgressMap, [studentId]: progress } })),
  setClassSchedules: (classId, schedules) =>
    set((s) => ({ classSchedulesMap: { ...s.classSchedulesMap, [classId]: schedules } })),
  setScheduleAttendance: (scheduleId, attendance) =>
    set((s) => ({ scheduleAttendanceMap: { ...s.scheduleAttendanceMap, [scheduleId]: attendance } })),
  setAssignmentSubmissions: (assignmentId, submissions) =>
    set((s) => ({ assignmentSubmissionsMap: { ...s.assignmentSubmissionsMap, [assignmentId]: submissions } })),
  setClassAssignments: (classId, assignments) =>
    set((s) => ({ classAssignmentsMap: { ...s.classAssignmentsMap, [classId]: assignments } })),
  setClassProgress: (classId, progress) =>
    set((s) => ({ classProgressMap: { ...s.classProgressMap, [classId]: progress } })),
  setClassSeats: (classSeats) => set({ classSeats }),

  loadClasses: async () => {
    try {
      const { ok, data } = await getClasses();
      if (ok) {
        const classes = listFromEnvelope<ClassType>(data);
        set((s) => {
          // 2s 轮询会反复拉到同一份班级列表：内容没变就保留原引用，
          // 避免所有以 `classes` 为依赖的 effect 每 2 秒重跑。
          if (contentEqual(s.classes, classes)) return s;
          return { classes, dataVersion: s.dataVersion + 1 };
        });
      }
    } catch (e) {
      console.warn('Failed to fetch classes', e);
    }
  },

  loadStudents: async () => {
    try {
      const { ok, data } = await getStudents();
      if (ok) {
        const students = listFromEnvelope<StudentType>(data);
        set((s) => {
          // 同 loadClasses：名册没变就保留原引用（历史上这里是各类
          // 「每 2 秒重跑一次 effect」的源头）。
          if (contentEqual(s.students, students)) return s;
          return { students, dataVersion: s.dataVersion + 1 };
        });
      }
    } catch (e) {
      console.warn('Failed to fetch students', e);
    }
  },
});
