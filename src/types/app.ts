import type { PlatformCompat } from './platform-compat';

/**
 * Shared type definitions for the OpenLearnV2 application.
 *
 * Consolidates all type aliases previously scattered across App.tsx and appStore.ts.
 * Import from this file instead of redefining types locally.
 */

// ── Core entities ──────────────────────────────────────────────────────────

export type Lesson = {
  id: string;
  title: string;
  content: string;
  timeline?: string;
  created_at?: number;
  enrollment_count?: number;
  creator_id?: string | null;
  creator_name?: string | null;
  /** 课程交付模式。空值是升级前的旧课，按白板处理。 */
  delivery_mode?: string | null;
  /** 课时绑定的模式包 id（第三方插件可扩展）；优先于 delivery_mode。 */
  mode_pack_id?: string | null;
  /** 本节课学生进入时的默认锁定（IL0P8P）：none / full / navigation。 */
  default_lock_mode?: string | null;
};

export type TimelineSegment = {
  id: string;
  title: string;
  type?: string;
  /** 教案编辑器存 "5m"；部分课堂数据用秒数（300）。缺失时界面按 5 分钟或「未设置」降级。 */
  duration?: string | number | null;
  color?: string;
  elementIds?: string[];
  assignmentIds?: string[];
  /** 本环节对应的白板页下标（课程大纲/AI 生成教案写入）；有则课中大纲按此分组。 */
  targetPages?: number[] | null;
  [key: string]: unknown;
};

export type WhiteboardElement = {
  id: string;
  type: string;
  data: string;
};

export type PluginType = {
  id: string;
  name: string;
  status: string;
  created_at: number;
  manifest: string;
  execution_mode?: string;
  version?: string;
  has_frontend?: boolean;
  /**
   * 平台版本适配结论（Issue IL0HAI）。
   *
   * 由服务端判定后下发 —— 前端不自行 semver，避免出现第二份判定实现。
   */
  platformCompat?: PlatformCompat | null;
};

export type VFSNode = {
  id: string;
  parent_id: string | null;
  type: 'file' | 'dir';
  name: string;
  content?: string;
};

export type ProcessType = {
  id: string;
  name: string;
  status: string;
  created_at: number;
  updated_at: number;
};

// ── Class & student ────────────────────────────────────────────────────────

export type ClassType = {
  id: string;
  name: string;
  description: string;
  class_passcode?: string | null;
  class_passcode_expires_at?: number | null;
  created_at: number;
  /** 班级学生数（来自 class_students） */
  student_count?: number;
  /** 班级课程数（来自 schedules，按 lesson 排课） */
  course_count?: number;
  /** 班级作业数（来自 assignments） */
  assignment_count?: number;
};

export type LockMode = 'full' | 'navigation';

export interface LockTarget {
  tab?: 'whiteboard' | 'courseware' | 'assignment' | 'xuean';
  assignmentId?: string;
  elementId?: string;
}

export type StudentType = {
  id: string;
  student_number?: string;
  name: string;
  email: string;
  password?: string;
  /** 性别（迁移 044）：课堂专注力监控头像据此渲染，未设置为 null */
  gender?: 'male' | 'female' | null;
  /** 头像 URL（/uploads/avatars/...），未设置时为 undefined */
  avatar?: string | null;
  locked_lesson_id?: string | null;
  lock_mode?: LockMode | null;
  lock_target?: string | null;
  private_notes?: string | null;
  created_at: number;
};

// ── Assignments & submissions ──────────────────────────────────────────────

export type AssignmentType = {
  id: string;
  class_id: string;
  title: string;
  description: string;
  content: string;
  created_at: number;
};

export type SubmissionType = {
  assignment_id: string;
  student_id: string;
  student_name?: string;
  content: string;
  score: number | null;
  feedback: string | null;
  status: string;
};

// ── Schedules & attendance ─────────────────────────────────────────────────

export type ScheduleType = {
  id: string;
  class_id: string;
  lesson_id: string;
  lesson_title: string;
  scheduled_date: string;
  created_at: number;
  status?: string;
  time_slot?: string;
  class_name?: string;
  classroom?: string;
  teacher_name?: string;
  notes?: string;
};

export type AttendanceType = {
  schedule_id: string;
  student_id: string;
  student_name: string;
  status: string;
  recorded_at: number;
};

// ── Progress ───────────────────────────────────────────────────────────────

export type StudentProgressType = {
  student_id: string;
  lesson_id: string;
  lesson_title: string;
  completed: number;
  progress_percent: number;
  /** 1 = 教师/课件/受信插件已验证，计入成绩；0 = 学生自报，仅作展示 */
  verified?: number;
  verified_progress_percent?: number | null;
  completed_segments?: string | null;
  assigned_at: number;
};

// ── AI ─────────────────────────────────────────────────────────────────────

export type AIProvider = {
  id: string;
  name: string;
  api_url: string;
  api_key: string;
  model_name: string;
  owner_id?: string | null;
  is_shared?: boolean | number;
  created_at: number;
  updated_at: number;
};

// ── Session ────────────────────────────────────────────────────────────────

export interface SessionType {
  id?: string;
  role: 'teacher' | 'student';
  userId?: string;
  username?: string;
  subRole?: 'administrator' | 'teacher';
  name: string;
  studentId?: string;
  email?: string;
  /** 头像 URL（/uploads/avatars/...），未设置时为 undefined */
  avatar?: string;
  /** SEC-AUTH-06: 仍在使用种子默认密码（admin/admin、teacher/teacher），须强制改密 */
  mustChangePassword?: boolean;
  /** Issue #94: 学生仍在使用初始默认口令 123456 —— 不阻塞使用，仅提示建议修改 */
  usedDefaultPassword?: boolean;
  /** Issue #530: 新手引导向导状态（按账号持久化） */
  tourStatus?: 'pending' | 'completed' | 'skipped';
}

// ── Toast ──────────────────────────────────────────────────────────────────

export interface Toast {
  id: string;
  title: string;
  message: string;
  type: 'info' | 'success' | 'warning' | 'error';
  action?: {
    label: string;
    onClick: () => void;
  };
}
