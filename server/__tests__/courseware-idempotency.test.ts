import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { registerCoursewareRoutes } from '../routes/courseware.js';
import type { ServerContext } from '../context.js';
import { kernelContainer } from '../../packages/core/kernel/index.js';
import {
  beginCoursewareRequest,
  cleanupCoursewareIdempotency,
  completeCoursewareRequest,
  hashCoursewareRequest,
} from '../services/courseware-idempotency.js';

/**
 * 迁移 086 的请求级幂等：
 * - 同 (attemptId, messageId) + 同请求 → 重放首次响应，不重复落库；
 * - 同 ID 不同请求 → 409，不能静默覆盖；
 * - 7 天 TTL 清理。
 */
describe('courseware request idempotency', () => {
  let app: express.Express;
  let server: Server;
  let baseUrl: string;

  const db = kernelContainer.db;
  const studentId = 'stu-idem-0001';
  const studentToken = 'tok-idem-0001';
  const coursewareId = 'cw-idem-0001';
  const coursewareUuid = 'cw-idem-uuid-0001';
  const logAttemptId = 'att-idem-log-0001';
  const submitAttemptId = 'att-idem-submit-0001';
  const cookie = { Cookie: `edu_os_token=${studentToken}` };

  beforeAll(async () => {
    const now = Date.now();
    db.prepare(
      'INSERT OR REPLACE INTO users (id, username, password_hash, role, name, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(studentId, 'idem_student', 'placeholder', 'student', '幂等学生', now);
    db.prepare(
      'INSERT OR REPLACE INTO students (id, student_number, name, email, created_at) VALUES (?, ?, ?, ?, ?)',
    ).run(studentId, 'stu-idem-0001-num', '幂等学生', 'idem@test', now);
    db.prepare(
      'INSERT OR REPLACE INTO courseware (id, uuid, name, type, entry, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(coursewareId, coursewareUuid, '幂等测试课件', 'html', 'index.html', now);
    const insertAttempt = db.prepare(
      'INSERT OR REPLACE INTO courseware_attempt (id, courseware_id, student_id, started_at, status) VALUES (?, ?, ?, ?, ?)',
    );
    insertAttempt.run(logAttemptId, coursewareId, studentId, now, 'active');
    insertAttempt.run(submitAttemptId, coursewareId, studentId, now, 'active');
    db.prepare(
      'INSERT OR REPLACE INTO client_sessions (id, session_data, updated_at, expires_at) VALUES (?, ?, ?, ?)',
    ).run(
      studentToken,
      JSON.stringify({ userId: studentId, studentId, role: 'student', username: 'idem_student' }),
      now,
      now + 60 * 60 * 1000,
    );

    app = express();
    app.use(express.json());
    registerCoursewareRoutes({ app, io: { emit: () => undefined } } as unknown as ServerContext);
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.prepare('DELETE FROM submission_raw WHERE attempt_id IN (?, ?)').run(logAttemptId, submitAttemptId);
    db.prepare('DELETE FROM submission_result WHERE attempt_id IN (?, ?)').run(logAttemptId, submitAttemptId);
    db.prepare('DELETE FROM courseware_idempotency WHERE attempt_id IN (?, ?)').run(logAttemptId, submitAttemptId);
    db.prepare('DELETE FROM courseware_attempt WHERE id IN (?, ?)').run(logAttemptId, submitAttemptId);
    db.prepare('DELETE FROM client_sessions WHERE id = ?').run(studentToken);
    db.prepare('DELETE FROM courseware WHERE id = ?').run(coursewareId);
    db.prepare('DELETE FROM students WHERE id = ?').run(studentId);
  });

  it('请求 hash 与对象键顺序无关', () => {
    expect(hashCoursewareRequest({ a: 1, b: { c: 2, d: 3 } })).toBe(hashCoursewareRequest({ b: { d: 3, c: 2 }, a: 1 }));
    expect(hashCoursewareRequest({ a: 1 })).not.toBe(hashCoursewareRequest({ a: 2 }));
  });

  it('begin/complete：首次 new → 完成后同 hash replay → 异 hash conflict', () => {
    const attemptId = 'att-idem-unit';
    const messageId = 'msg-idem-unit';
    const hash = hashCoursewareRequest({ score: 90 });
    expect(beginCoursewareRequest(db, attemptId, messageId, hash)).toEqual({ kind: 'new' });

    completeCoursewareRequest(db, attemptId, messageId, hash, 200, JSON.stringify({ ok: true }));
    const replay = beginCoursewareRequest(db, attemptId, messageId, hash);
    expect(replay).toMatchObject({ kind: 'replay', status: 200, body: '{"ok":true}' });

    const conflict = beginCoursewareRequest(db, attemptId, messageId, hashCoursewareRequest({ score: 10 }));
    expect(conflict.kind).toBe('conflict');

    db.prepare('DELETE FROM courseware_idempotency WHERE attempt_id = ?').run(attemptId);
  });

  it('同 messageId 的日志重试只落库一次，换 payload 复用 ID → 409', async () => {
    const payload = { messageId: 'msg-idem-log-1', step: 1, note: 'first' };
    const first = await fetch(`${baseUrl}/api/courseware/attempts/${logAttemptId}/log`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...cookie },
      body: JSON.stringify({ eventType: 'LMS_LOG', payload }),
    });
    expect(first.status, await first.text()).toBe(200);

    const replay = await fetch(`${baseUrl}/api/courseware/attempts/${logAttemptId}/log`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...cookie },
      body: JSON.stringify({ eventType: 'LMS_LOG', payload }),
    });
    expect(replay.status, await replay.text()).toBe(200);

    const raw = db.prepare('SELECT COUNT(*) AS c FROM submission_raw WHERE attempt_id = ?').get(logAttemptId) as {
      c: number;
    };
    expect(raw.c).toBe(1);

    const conflict = await fetch(`${baseUrl}/api/courseware/attempts/${logAttemptId}/log`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...cookie },
      body: JSON.stringify({ eventType: 'LMS_LOG', payload: { ...payload, step: 2 } }),
    });
    expect(conflict.status).toBe(409);
    expect(((await conflict.json()) as { code?: string }).code).toBe('idempotency_conflict');
  });

  it('提交重试重放首次响应，不重复执行；复用 ID 改分数 → 409', async () => {
    const body = {
      score: 88,
      completion: 1,
      status: 'completed',
      extra: { messageId: 'msg-idem-submit-1', protocol: 'html' },
    };
    const first = await fetch(`${baseUrl}/api/courseware/attempts/${submitAttemptId}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...cookie },
      body: JSON.stringify(body),
    });
    const firstBody = await first.json();
    expect(first.status, JSON.stringify(firstBody)).toBe(200);

    const replay = await fetch(`${baseUrl}/api/courseware/attempts/${submitAttemptId}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...cookie },
      body: JSON.stringify(body),
    });
    const replayBody = await replay.json();
    expect(replay.status).toBe(200);
    expect(replayBody).toEqual(firstBody);

    const raw = db.prepare('SELECT COUNT(*) AS c FROM submission_raw WHERE attempt_id = ?').get(submitAttemptId) as {
      c: number;
    };
    expect(raw.c).toBe(1);

    const conflict = await fetch(`${baseUrl}/api/courseware/attempts/${submitAttemptId}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...cookie },
      body: JSON.stringify({ ...body, score: 50 }),
    });
    expect(conflict.status).toBe(409);
  });

  it('清理只删除超过 TTL 的记录', () => {
    const attemptId = 'att-idem-cleanup';
    const insert = db.prepare(
      `INSERT OR REPLACE INTO courseware_idempotency
         (attempt_id, message_id, request_hash, response_status, response_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    const now = Date.now();
    insert.run(attemptId, 'old', 'h', 200, '{}', now - 8 * 24 * 60 * 60 * 1000);
    insert.run(attemptId, 'fresh', 'h', 200, '{}', now);
    expect(cleanupCoursewareIdempotency(db)).toBe(1);
    const left = db.prepare('SELECT message_id FROM courseware_idempotency WHERE attempt_id = ?').all(attemptId) as {
      message_id: string;
    }[];
    expect(left.map((row) => row.message_id)).toEqual(['fresh']);
    db.prepare('DELETE FROM courseware_idempotency WHERE attempt_id = ?').run(attemptId);
  });
});
