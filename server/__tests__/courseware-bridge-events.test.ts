import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { registerCoursewareRoutes } from '../routes/courseware.js';
import type { ServerContext } from '../context.js';
import { kernelContainer } from '../../packages/core/kernel/index.js';
import {
  cleanupCoursewareBridgeEvents,
  recordCoursewareBridgeEvent,
  sanitizeBridgeEventDetail,
} from '../services/courseware-bridge-events.js';

/**
 * 迁移 086：诊断事件上报。
 * 核心约束：白名单事件名、服务端补学生/班级、detail 只留白名单键（不落作答内容）。
 */
describe('courseware bridge events ingest', () => {
  let server: Server;
  let baseUrl: string;
  const db = kernelContainer.db;
  const now = Date.now();

  const studentId = 'stu-cbe-0001';
  const studentToken = 'tok-cbe-0001';
  const teacherId = 'teacher-cbe-0001';
  const teacherToken = 'tok-cbe-t-0001';
  const adminId = 'admin-cbe-0001';
  const adminToken = 'tok-cbe-a-0001';
  const classId = 'cls-cbe-0001';
  const otherClassId = 'cls-cbe-other';
  const lessonId = 'lesson-cbe-0001';
  const coursewareId = 'cw-cbe-0001';
  const ownAttemptId = 'att-cbe-own-0001';
  const otherAttemptId = 'att-cbe-other-0001';
  const cookie = { Cookie: `edu_os_token=${studentToken}` };
  const teacherCookie = { Cookie: `edu_os_token=${teacherToken}` };
  const adminCookie = { Cookie: `edu_os_token=${adminToken}` };

  const postEvent = (body: unknown, headers: Record<string, string> = cookie) =>
    fetch(`${baseUrl}/api/courseware/bridge-events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });

  beforeAll(async () => {
    db.prepare(
      'INSERT OR REPLACE INTO users (id, username, password_hash, role, name, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(studentId, 'cbe_student', 'placeholder', 'student', '诊断学生', now);
    db.prepare(
      'INSERT OR REPLACE INTO users (id, username, password_hash, role, name, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(teacherId, 'cbe_teacher', 'placeholder', 'teacher', '诊断教师', now);
    db.prepare(
      'INSERT OR REPLACE INTO users (id, username, password_hash, role, name, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(adminId, 'cbe_admin', 'placeholder', 'administrator', '诊断管理员', now);
    db.prepare(
      'INSERT OR REPLACE INTO students (id, student_number, name, email, created_at) VALUES (?, ?, ?, ?, ?)',
    ).run(studentId, 'stu-cbe-0001-num', '诊断学生', 'cbe@test', now);
    db.prepare(
      'INSERT OR REPLACE INTO classes (id, name, class_passcode, owner_user_id, created_at) VALUES (?, ?, ?, ?, ?)',
    ).run(classId, '诊断班', 'pass-cbe', teacherId, now);
    db.prepare(
      'INSERT OR REPLACE INTO classes (id, name, class_passcode, owner_user_id, created_at) VALUES (?, ?, ?, ?, ?)',
    ).run(otherClassId, '别的班', 'pass-other', 'teacher-other', now);
    db.prepare('INSERT OR REPLACE INTO class_students (class_id, student_id, joined_at) VALUES (?, ?, ?)').run(
      classId,
      studentId,
      now,
    );
    db.prepare(
      'INSERT OR REPLACE INTO classroom_sessions (id, lesson_id, class_id, teacher_id, stage, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run('cs-cbe-0001', lessonId, classId, teacherId, 'IN_CLASS_TEACHING', now);
    db.prepare(
      'INSERT OR REPLACE INTO courseware (id, uuid, name, type, entry, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(coursewareId, coursewareId, '诊断课件', 'html', 'index.html', now);
    const insertAttempt = db.prepare(
      'INSERT OR REPLACE INTO courseware_attempt (id, courseware_id, student_id, started_at, status) VALUES (?, ?, ?, ?, ?)',
    );
    insertAttempt.run(ownAttemptId, coursewareId, studentId, now, 'active');
    insertAttempt.run(otherAttemptId, coursewareId, 'stu-cbe-other', now, 'active');
    db.prepare(
      'INSERT OR REPLACE INTO client_sessions (id, session_data, updated_at, expires_at) VALUES (?, ?, ?, ?)',
    ).run(
      studentToken,
      JSON.stringify({ userId: studentId, studentId, role: 'student', username: 'cbe_student' }),
      now,
      now + 60 * 60 * 1000,
    );
    const insertSession = db.prepare(
      'INSERT OR REPLACE INTO client_sessions (id, session_data, updated_at, expires_at) VALUES (?, ?, ?, ?)',
    );
    insertSession.run(
      teacherToken,
      JSON.stringify({ userId: teacherId, role: 'teacher', username: 'cbe_teacher' }),
      now,
      now + 60 * 60 * 1000,
    );
    insertSession.run(
      adminToken,
      JSON.stringify({ userId: adminId, role: 'administrator', username: 'cbe_admin' }),
      now,
      now + 60 * 60 * 1000,
    );

    const app = express();
    app.use(express.json());
    registerCoursewareRoutes({ app, io: { emit: () => undefined } } as unknown as ServerContext);
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.prepare('DELETE FROM courseware_bridge_events WHERE courseware_id IN (?, ?)').run(coursewareId, 'cw-cbe-other');
    db.prepare('DELETE FROM courseware_attempt WHERE id IN (?, ?)').run(ownAttemptId, otherAttemptId);
    db.prepare('DELETE FROM courseware WHERE id = ?').run(coursewareId);
    db.prepare('DELETE FROM classroom_sessions WHERE id = ?').run('cs-cbe-0001');
    db.prepare('DELETE FROM class_students WHERE class_id = ?').run(classId);
    db.prepare('DELETE FROM classes WHERE id IN (?, ?)').run(classId, otherClassId);
    db.prepare('DELETE FROM client_sessions WHERE id IN (?, ?, ?)').run(studentToken, teacherToken, adminToken);
    db.prepare('DELETE FROM students WHERE id = ?').run(studentId);
    db.prepare('DELETE FROM users WHERE id IN (?, ?, ?)').run(studentId, teacherId, adminId);
  });

  it('未登录上报 → 401', async () => {
    const res = await postEvent({ eventType: 'legacy_fallback' }, {});
    expect(res.status).toBe(401);
  });

  it('非白名单事件名 → 400 且不落库', async () => {
    const res = await postEvent({ eventType: 'answer_copied', attempt_id: ownAttemptId });
    expect(res.status).toBe(400);
    const count = db
      .prepare("SELECT COUNT(*) AS c FROM courseware_bridge_events WHERE event_type = 'answer_copied'")
      .get() as { c: number };
    expect(count.c).toBe(0);
  });

  it('学生上报：服务端补学生/课节/班级，detail 只留白名单键（不落作答内容）', async () => {
    const res = await postEvent({
      eventType: 'submit_failed',
      coursewareId,
      attemptId: ownAttemptId,
      errorCode: 'http_500',
      detail: { action: 'submit', status: 500, answer: 'A', studentAnswer: 'B', nested: { x: 1 } },
    });
    expect(res.status, await res.text()).toBe(202);

    const row = db
      .prepare(
        `SELECT courseware_id, attempt_id, student_id, lesson_id, class_id, event_type, error_code, detail_json
           FROM courseware_bridge_events
          WHERE attempt_id = ? AND event_type = 'submit_failed'
          ORDER BY created_at DESC LIMIT 1`,
      )
      .get(ownAttemptId) as Record<string, string | null>;
    expect(row).toMatchObject({
      courseware_id: coursewareId,
      attempt_id: ownAttemptId,
      student_id: studentId,
      lesson_id: lessonId,
      class_id: classId,
      event_type: 'submit_failed',
      error_code: 'http_500',
    });
    expect(row.detail_json).toContain('"action":"submit"');
    expect(row.detail_json).not.toContain('answer');
  });

  it('上报他人 attempt 时丢弃 attempt_id，仍按会话记录学生', async () => {
    const res = await postEvent({ eventType: 'ack_timeout', attemptId: otherAttemptId });
    expect(res.status).toBe(202);
    const row = db
      .prepare(
        `SELECT attempt_id, student_id FROM courseware_bridge_events
          WHERE event_type = 'ack_timeout' AND student_id = ? ORDER BY created_at DESC LIMIT 1`,
      )
      .get(studentId) as { attempt_id: string | null; student_id: string };
    expect(row.attempt_id).toBeNull();
    expect(row.student_id).toBe(studentId);
  });

  it('诊断查询：教师只看自己班级，管理员看全部，学生 403', async () => {
    recordCoursewareBridgeEvent(db, {
      eventType: 'legacy_fallback',
      coursewareId: 'cw-cbe-other',
      classId: otherClassId,
    });

    const teacherRes = await fetch(`${baseUrl}/api/courseware/bridge-events?days=7&pageSize=200`, {
      headers: teacherCookie,
    });
    const teacherBodyText = await teacherRes.text();
    expect(teacherRes.status, teacherBodyText).toBe(200);
    const teacherBody = JSON.parse(teacherBodyText);
    expect(teacherBody.data.length).toBeGreaterThan(0);
    expect(teacherBody.data.every((row: { class_id: string | null }) => row.class_id === classId)).toBe(true);

    const adminRes = await fetch(`${baseUrl}/api/courseware/bridge-events?days=7&pageSize=200`, {
      headers: adminCookie,
    });
    const adminBody = await adminRes.json();
    expect(adminBody.total).toBeGreaterThan(teacherBody.total);

    const studentRes = await fetch(`${baseUrl}/api/courseware/bridge-events`, { headers: cookie });
    expect(studentRes.status).toBe(403);
  });

  it('PATCH policy：仅管理员可改，非法值 400，落库后可读回', async () => {
    const patch = (headers: Record<string, string>, body: unknown) =>
      fetch(`${baseUrl}/api/courseware/${coursewareId}/policy`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
      });

    expect((await patch(cookie, { autoSubmit: 'on' })).status).toBe(403);
    expect((await patch(adminCookie, { network: 'all' })).status).toBe(400);
    expect((await patch(adminCookie, {})).status).toBe(400);

    const ok = await patch(adminCookie, { autoSubmit: 'on', network: 'https' });
    const okText = await ok.text();
    expect(ok.status, okText).toBe(200);
    const body = JSON.parse(okText);
    expect(body.data).toMatchObject({ coursewareId, autoSubmit: 'on', network: 'https' });

    const row = db
      .prepare('SELECT auto_submit_policy, network_policy FROM courseware WHERE id = ?')
      .get(coursewareId) as { auto_submit_policy: string; network_policy: string };
    expect(row).toEqual({ auto_submit_policy: 'on', network_policy: 'https' });
  });

  it('sanitize：只保留白名单键与标量，空详情返回 null', () => {
    expect(sanitizeBridgeEventDetail({ answer: 'A', nested: { a: 1 } })).toBeNull();
    expect(sanitizeBridgeEventDetail({ action: 'submit', answer: 'A' })).toBe('{"action":"submit"}');
    expect(sanitizeBridgeEventDetail('raw')).toBeNull();
  });

  it('未知事件在服务层也被拒绝，清理只删过期行', () => {
    expect(recordCoursewareBridgeEvent(db, { eventType: 'nope' })).toBeNull();
    const inserted = recordCoursewareBridgeEvent(db, { eventType: 'legacy_fallback', coursewareId });
    expect(inserted?.id).toBeTruthy();
    expect(cleanupCoursewareBridgeEvents(db, { ttlMs: -1 })).toBeGreaterThan(0);
  });
});
