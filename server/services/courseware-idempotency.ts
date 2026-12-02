/**
 * 课件宿主请求级幂等账本（迁移 086 的 `courseware_idempotency`）。
 *
 * 背景：桥接 SDK 在超时/网络错误时会用同一个 messageId 重试（见 lms-bridge 的
 * requestWithRetry）。服务端必须保证：
 * - 同 `(attempt_id, message_id)` + 同请求 hash → 重放首次响应，不重复执行；
 * - 同 key + 不同 hash → 409，说明客户端把 ID 复用到了另一个请求，不能静默覆盖。
 *
 * 7 天 TTL：当堂重试窗口远小于它，保留一周只为覆盖跨天补交与事后排查；
 * 启动时清理一次 + 每 24h 一次（见 routes/courseware.ts 的调度）。
 */
import crypto from 'crypto';
import type Database from 'better-sqlite3';

export const COURSEWARE_IDEMPOTENCY_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface CoursewareIdempotencyRow {
  attempt_id: string;
  message_id: string;
  request_hash: string;
  response_status: number;
  response_json: string;
  created_at: number;
}

export type IdempotencyBeginResult =
  | { kind: 'new' }
  | { kind: 'replay'; status: number; body: string; createdAt: number }
  | { kind: 'conflict'; createdAt: number };

/** 稳定序列化：对象键排序后再 stringify，保证同一内容不同键序得到同一 hash。 */
function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) sorted[key] = stableValue(source[key]);
    return sorted;
  }
  return value;
}

export function hashCoursewareRequest(value: unknown): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(stableValue(value ?? null)))
    .digest('hex');
}

/** 判断该 (attempt, message) 是首次请求、可重放，还是 ID 复用冲突。 */
export function beginCoursewareRequest(
  db: Database.Database,
  attemptId: string,
  messageId: string,
  requestHash: string,
): IdempotencyBeginResult {
  const row = db
    .prepare(
      `SELECT request_hash, response_status, response_json, created_at
         FROM courseware_idempotency
        WHERE attempt_id = ? AND message_id = ?`,
    )
    .get(attemptId, messageId) as CoursewareIdempotencyRow | undefined;

  if (!row) return { kind: 'new' };
  if (row.request_hash !== requestHash) return { kind: 'conflict', createdAt: row.created_at };
  return { kind: 'replay', status: row.response_status, body: row.response_json, createdAt: row.created_at };
}

/**
 * 记录首次成功响应。并发重试时后到者不覆盖先到者（ON CONFLICT DO NOTHING），
 * 「先落库的那次结果」才是重放口径。
 */
export function completeCoursewareRequest(
  db: Database.Database,
  attemptId: string,
  messageId: string,
  requestHash: string,
  status: number,
  body: string,
): void {
  db.prepare(
    `INSERT INTO courseware_idempotency
       (attempt_id, message_id, request_hash, response_status, response_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(attempt_id, message_id) DO NOTHING`,
  ).run(attemptId, messageId, requestHash, status, body, Date.now());
}

/** 清理超过 TTL 的幂等记录，返回删除行数。 */
export function cleanupCoursewareIdempotency(
  db: Database.Database,
  options: { now?: number; ttlMs?: number } = {},
): number {
  const now = options.now ?? Date.now();
  const ttlMs = options.ttlMs ?? COURSEWARE_IDEMPOTENCY_TTL_MS;
  const result = db.prepare('DELETE FROM courseware_idempotency WHERE created_at < ?').run(now - ttlMs);
  return result.changes;
}
