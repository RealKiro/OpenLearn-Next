/**
 * 课件桥接诊断事件（迁移 086 的 `courseware_bridge_events`）。
 *
 * 只记录白名单事件名与极小的诊断详情；**绝不落作答内容/答案/原始 payload**。
 * 事件用于回答两个问题：还有多少旧课件没迁移（legacy_fallback），以及
 * 提交/回执链路在哪一步失败。诊断页读取见 routes/courseware.ts 的 GET。
 */
import crypto from 'crypto';
import type Database from 'better-sqlite3';

export const COURSEWARE_BRIDGE_EVENT_TYPES = [
  'legacy_fallback',
  'submit_failed',
  'ack_timeout',
  'host_command_timeout',
  'idempotency_conflict',
] as const;

export type CoursewareBridgeEventType = (typeof COURSEWARE_BRIDGE_EVENT_TYPES)[number];

export type CoursewareBridgeEventTypeInput = CoursewareBridgeEventType | string;

const EVENT_TYPE_SET = new Set<string>(COURSEWARE_BRIDGE_EVENT_TYPES);
/** 详情键白名单：只允许链路诊断字段，从结构上杜绝作答内容混入。 */
const DETAIL_ALLOWED_KEYS = new Set(['action', 'event', 'status', 'protocol', 'phase', 'reason', 'httpStatus']);
const DETAIL_STRING_MAX = 128;
const DETAIL_JSON_MAX = 1024;

export function isCoursewareBridgeEventType(value: string): value is CoursewareBridgeEventType {
  return EVENT_TYPE_SET.has(value);
}

/** 详情只留白名单键的一层标量字段，且长度受限 —— 从结构上防止作答内容混入。 */
export function sanitizeBridgeEventDetail(detail: unknown): string | null {
  if (!detail || typeof detail !== 'object' || Array.isArray(detail)) return null;
  const source = detail as Record<string, unknown>;
  const clean: Record<string, string | number | boolean | null> = {};
  let count = 0;
  for (const [key, value] of Object.entries(source)) {
    if (count >= 20) break;
    if (!DETAIL_ALLOWED_KEYS.has(key)) continue;
    if (value === null || typeof value === 'boolean' || typeof value === 'number') {
      clean[key] = value;
    } else if (typeof value === 'string') {
      clean[key] = value.slice(0, DETAIL_STRING_MAX);
    } else {
      continue;
    }
    count += 1;
  }
  if (count === 0) return null;
  const json = JSON.stringify(clean);
  return json.length > DETAIL_JSON_MAX ? json.slice(0, DETAIL_JSON_MAX) : json;
}

export interface RecordBridgeEventInput {
  eventType: CoursewareBridgeEventTypeInput;
  coursewareId?: string | null;
  attemptId?: string | null;
  studentId?: string | null;
  lessonId?: string | null;
  classId?: string | null;
  errorCode?: string | null;
  detail?: unknown;
}

export interface CoursewareBridgeEventRow {
  id: string;
  courseware_id: string | null;
  attempt_id: string | null;
  student_id: string | null;
  lesson_id: string | null;
  class_id: string | null;
  event_type: string;
  error_code: string | null;
  detail_json: string | null;
  created_at: number;
}

function cleanId(value: string | null | undefined): string | null {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return trimmed ? trimmed.slice(0, 128) : null;
}

/** 记录一条白名单事件；事件名不在白名单时返回 null（调用方按 400 处理）。 */
export function recordCoursewareBridgeEvent(
  db: Database.Database,
  input: RecordBridgeEventInput,
): { id: string } | null {
  const eventType = typeof input.eventType === 'string' ? input.eventType.trim() : '';
  if (!isCoursewareBridgeEventType(eventType)) return null;

  let coursewareId = cleanId(input.coursewareId);
  const attemptId = cleanId(input.attemptId);
  // 上报方只给 attempt 时补齐课件维度（提交失败/回执超时都发生在具体 attempt 上）。
  if (!coursewareId && attemptId) {
    const row = db.prepare('SELECT courseware_id FROM courseware_attempt WHERE id = ?').get(attemptId) as
      { courseware_id?: string } | undefined;
    coursewareId = cleanId(row?.courseware_id);
  }

  const id = 'cbe_' + crypto.randomBytes(8).toString('hex');
  const errorCode = typeof input.errorCode === 'string' ? input.errorCode.trim().slice(0, 64) || null : null;
  db.prepare(
    `INSERT INTO courseware_bridge_events
       (id, courseware_id, attempt_id, student_id, lesson_id, class_id, event_type, error_code, detail_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    coursewareId,
    attemptId,
    cleanId(input.studentId),
    cleanId(input.lessonId),
    cleanId(input.classId),
    eventType,
    errorCode,
    sanitizeBridgeEventDetail(input.detail),
    Date.now(),
  );
  return { id };
}

/** 事件保留 7 天，与幂等账本同一窗口（诊断页只展示一周）。 */
export const COURSEWARE_BRIDGE_EVENT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function cleanupCoursewareBridgeEvents(
  db: Database.Database,
  options: { now?: number; ttlMs?: number } = {},
): number {
  const now = options.now ?? Date.now();
  const ttlMs = options.ttlMs ?? COURSEWARE_BRIDGE_EVENT_TTL_MS;
  return db.prepare('DELETE FROM courseware_bridge_events WHERE created_at < ?').run(now - ttlMs).changes;
}
