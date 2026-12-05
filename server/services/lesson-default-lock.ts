/**
 * 课节级「学生进入默认锁定」（Issue IL0P8P）。
 *
 * 教师可在课前/课中功能区设置本节课学生进入时的默认锁定状态：
 * - `none`：不锁定（默认，等同升级前行为）
 * - `full`：专注锁定（学生停留在本课节、白板只读跟随）
 * - `navigation`：仅导航锁定（不能切走页面，但可以正常作答交互）
 *
 * 该值只作用于课节自身，不写 students 表；学生在课中进入课节时
 * 由服务端按该值落一次学生级锁定（与 `POST /api/classes/:classId/lock_lesson`
 * 写的是同一组列），随后定向下发 `class-lock-status-changed` 让学生端即时生效。
 * 教师手动的 lock/unlock 仍是课中最高优先级：解锁只放开在场学生，
 * 学生离开后重新进入会再次按课节默认值锁定。
 */

import { loadInProgressSessionClass } from './classroom-class-lock.js';

export const LESSON_DEFAULT_LOCK_MODES = ['none', 'full', 'navigation'] as const;

export type LessonDefaultLockMode = (typeof LESSON_DEFAULT_LOCK_MODES)[number];

/** 会真正把学生锁住的模式（`none` 表示放行）。 */
export type ActiveLessonLockMode = Exclude<LessonDefaultLockMode, 'none'>;

/** 归一化外部输入：非法值返回 null，由调用方决定是 400 还是回退默认值。 */
export function normalizeLessonDefaultLockMode(value: unknown): LessonDefaultLockMode | null {
  return typeof value === 'string' && (LESSON_DEFAULT_LOCK_MODES as readonly string[]).includes(value)
    ? (value as LessonDefaultLockMode)
    : null;
}

type DbLike = { prepare: (sql: string) => unknown };

/** 只读查询：把 better-sqlite3 的 Statement 窄化成本模块需要的最小接口。 */
function readRow(db: DbLike, sql: string, ...params: unknown[]): unknown {
  const stmt = db.prepare(sql) as { get: (...args: unknown[]) => unknown };
  return stmt.get(...params);
}

/** 写入：同上，避免把 better-sqlite3 的 BindParameters 泛型泄漏到调用方。 */
function runSql(db: DbLike, sql: string, ...params: unknown[]): void {
  const stmt = db.prepare(sql) as { run: (...args: unknown[]) => unknown };
  stmt.run(...params);
}

/** 读取课节默认锁定值；课节不存在、查询失败或存量脏值一律按 `none` 处理。 */
export function loadLessonDefaultLockMode(db: DbLike, lessonId: string): LessonDefaultLockMode {
  try {
    const row = readRow(db, 'SELECT default_lock_mode FROM lessons WHERE id = ?', lessonId) as
      { default_lock_mode?: string | null } | undefined;
    return normalizeLessonDefaultLockMode(row?.default_lock_mode) ?? 'none';
  } catch {
    return 'none';
  }
}

/** 把某个学生按课节默认值写入锁定态（与 lock_lesson 同一组列，target 置空）。 */
export function applyStudentLessonLock(
  db: DbLike,
  studentId: string,
  lessonId: string,
  mode: ActiveLessonLockMode,
): void {
  runSql(
    db,
    'UPDATE students SET locked_lesson_id = ?, lock_mode = ?, lock_target = NULL WHERE id = ?',
    lessonId,
    mode,
    studentId,
  );
}

/**
 * 学生进入课节时应用默认锁定。
 *
 * 只在「本课有进行中的课堂会话」时生效，避免学生课前预习被锁死；
 * 返回实际应用的锁定模式，`null` 表示未应用（默认不锁 / 未开课 / 查询失败）。
 */
export function applyLessonDefaultLockOnEnter(
  db: DbLike,
  params: { studentId: string; lessonId: string; mode?: LessonDefaultLockMode },
): ActiveLessonLockMode | null {
  const mode = params.mode ?? loadLessonDefaultLockMode(db, params.lessonId);
  if (mode === 'none') return null;
  const loadSessionClass = loadInProgressSessionClass as (db: DbLike, lessonId: string) => string | null;
  if (!loadSessionClass(db, params.lessonId)) return null;
  applyStudentLessonLock(db, params.studentId, params.lessonId, mode);
  return mode;
}
