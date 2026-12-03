import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { registerLearningSurfaceRoutes } from '../routes/learning-surfaces.js';
import { kernelContainer } from '../../packages/core/kernel/index.js';

/**
 * Surface 逐事件流水（迁移 088）路由回归。
 *
 * 覆盖：progress / 自定义事件 / 提交事件落库、seq 单调、越权与只读拒绝、
 * afterSeq 断点续读、载荷上限。
 */
let server: Server;
let baseUrl: string;

const studentA = 'stu-lse-a';
const studentB = 'stu-lse-b';
const teacherId = 'usr-lse-teacher';
const tokenA = 'tok-lse-a';
const tokenB = 'tok-lse-b';
const teacherToken = 'tok-lse-teacher';
const lessonId = 'les-lse-0001';
const surfaceOwner = 'wb-lse-0001';

const cookie = (token: string) => ({ Cookie: `edu_os_token=${token}` });

interface EventRow {
  seq: number;
  event_type: string;
  payload_json: string;
}

interface ApiBody {
  id?: string;
  seq?: number;
  event_type?: string;
  total?: number;
  status?: string;
  data?: EventRow[];
}

interface ApiResult {
  status: number;
  body: ApiBody;
}

async function api(path: string, init: RequestInit = {}): Promise<ApiResult> {
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const body = await response.json().catch(() => null);
  return { status: response.status, body };
}

describe('learning-surface events（逐事件流水）', () => {
  let attemptId = '';

  beforeAll(async () => {
    const now = Date.now();
    const db = kernelContainer.db;

    const insertUser = db.prepare(
      'INSERT OR REPLACE INTO users (id, username, password_hash, role, name, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    );
    insertUser.run(studentA, 'lse_student_a', 'placeholder', 'student', 'Events 学生 A', now);
    insertUser.run(studentB, 'lse_student_b', 'placeholder', 'student', 'Events 学生 B', now);
    insertUser.run(teacherId, 'lse_teacher', 'placeholder', 'teacher', 'Events 教师', now);

    const insertSession = db.prepare(
      'INSERT OR REPLACE INTO client_sessions (id, session_data, updated_at, expires_at) VALUES (?, ?, ?, ?)',
    );
    const expiresAt = now + 60 * 60 * 1000;
    insertSession.run(
      tokenA,
      JSON.stringify({ userId: studentA, role: 'student', username: 'lse_student_a' }),
      now,
      expiresAt,
    );
    insertSession.run(
      tokenB,
      JSON.stringify({ userId: studentB, role: 'student', username: 'lse_student_b' }),
      now,
      expiresAt,
    );
    insertSession.run(
      teacherToken,
      JSON.stringify({ userId: teacherId, role: 'teacher', username: 'lse_teacher' }),
      now,
      expiresAt,
    );

    db.prepare(
      'INSERT OR REPLACE INTO lessons (id, title, creator_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    ).run(lessonId, 'Events 测试课', teacherId, now, now);

    const app = express();
    app.use(express.json());
    registerLearningSurfaceRoutes({ app } as never);

    await new Promise<void>((resolve) => {
      server = createServer(app);
      server.listen(0, '127.0.0.1', () => resolve());
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const surface = await api('/api/learning-surfaces', {
      method: 'POST',
      headers: cookie(teacherToken),
      body: JSON.stringify({
        lessonId,
        kind: 'whiteboard_element',
        ownerId: surfaceOwner,
        contentRef: { rendererId: 'html_courseware', source: { kind: 'courseware', id: 'cw-lse-0001' } },
      }),
    });
    expect(surface.status).toBe(201);

    const attempt = await api('/api/learning-surface-attempts', {
      method: 'POST',
      headers: cookie(tokenA),
      body: JSON.stringify({ surfaceId: surface.body.id, lessonId }),
    });
    expect(attempt.status).toBe(201);
    attemptId = attempt.body.id!;
  });

  afterAll(async () => {
    const db = kernelContainer.db;
    db.prepare(
      'DELETE FROM learning_surface_events WHERE attempt_id IN (SELECT id FROM learning_surface_attempts WHERE lesson_id = ?)',
    ).run(lessonId);
    db.prepare('DELETE FROM learning_surface_attempts WHERE lesson_id = ?').run(lessonId);
    db.prepare('DELETE FROM learning_surfaces WHERE lesson_id = ?').run(lessonId);
    db.prepare('DELETE FROM lessons WHERE id = ?').run(lessonId);
    db.prepare('DELETE FROM client_sessions WHERE id IN (?, ?, ?)').run(tokenA, tokenB, teacherToken);
    db.prepare('DELETE FROM users WHERE id IN (?, ?, ?)').run(studentA, studentB, teacherId);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('进度更新写入 progress 事件，seq 从 1 开始单调递增', async () => {
    const progress = await api(`/api/learning-surface-attempts/${attemptId}`, {
      method: 'PATCH',
      headers: cookie(tokenA),
      body: JSON.stringify({ completion: 0.25, autoScore: 12, maxScore: 20 }),
    });
    expect(progress.status).toBe(200);

    const listed = await api(`/api/learning-surface-attempts/${attemptId}/events`, { headers: cookie(tokenA) });
    expect(listed.status).toBe(200);
    expect(listed.body.total).toBe(1);
    expect(listed.body.data![0].seq).toBe(1);
    expect(listed.body.data![0].event_type).toBe('progress');
    expect(JSON.parse(listed.body.data![0].payload_json)).toEqual({ completion: 0.25, score: 12, maxScore: 20 });

    const appended = await api(`/api/learning-surface-attempts/${attemptId}/events`, {
      method: 'POST',
      headers: cookie(tokenA),
      body: JSON.stringify({ eventType: 'LMS.log', payload: { message: 'checkpoint', score: 15 } }),
    });
    expect(appended.status).toBe(201);
    expect(appended.body.seq).toBe(2);
    expect(appended.body.event_type).toBe('LMS.log');
  });

  it('提交写入 submit 事件，重复提交不追加第二条', async () => {
    const submitted = await api(`/api/learning-surface-attempts/${attemptId}/submit`, {
      method: 'POST',
      headers: cookie(tokenA),
      body: JSON.stringify({ autoScore: 88, maxScore: 100, payload: { answers: ['A', 'B'] } }),
    });
    expect(submitted.status).toBe(200);

    const repeated = await api(`/api/learning-surface-attempts/${attemptId}/submit`, {
      method: 'POST',
      headers: cookie(tokenA),
      body: JSON.stringify({ autoScore: 5 }),
    });
    expect(repeated.status).toBe(200);

    const listed = await api(`/api/learning-surface-attempts/${attemptId}/events`, { headers: cookie(tokenA) });
    const submits = (listed.body.data ?? []).filter((event) => event.event_type === 'submit');
    expect(submits).toHaveLength(1);
    const payload = JSON.parse(submits[0].payload_json);
    expect(payload.score).toBe(88);
    expect(payload.completion).toBe(1);
    expect(payload.payload).toEqual({ answers: ['A', 'B'] });
  });

  it('提交后拒绝再追加事件；afterSeq 支持断点续读', async () => {
    const afterSubmit = await api(`/api/learning-surface-attempts/${attemptId}/events`, {
      method: 'POST',
      headers: cookie(tokenA),
      body: JSON.stringify({ eventType: 'progress', payload: { completion: 0.9 } }),
    });
    expect(afterSubmit.status).toBe(409);

    const listed = await api(`/api/learning-surface-attempts/${attemptId}/events?afterSeq=1`, {
      headers: cookie(tokenA),
    });
    expect(listed.status).toBe(200);
    expect(listed.body.data!.map((event) => event.seq)).toEqual([2, 3]);
  });

  it('越权与输入校验：他人学生不可读、教师不可代写、非法 eventType / 超限载荷被拒', async () => {
    const crossStudent = await api(`/api/learning-surface-attempts/${attemptId}/events`, { headers: cookie(tokenB) });
    expect(crossStudent.status).toBe(403);

    const staffRead = await api(`/api/learning-surface-attempts/${attemptId}/events`, {
      headers: cookie(teacherToken),
    });
    expect(staffRead.status).toBe(200);

    const staffWrite = await api(`/api/learning-surface-attempts/${attemptId}/events`, {
      method: 'POST',
      headers: cookie(teacherToken),
      body: JSON.stringify({ eventType: 'progress', payload: { completion: 0.5 } }),
    });
    expect(staffWrite.status).toBe(403);

    // 提交后的 attempt 先恢复成 in_progress 才能覆盖校验分支。
    kernelContainer.db
      .prepare("UPDATE learning_surface_attempts SET status = 'in_progress', submitted_at = NULL WHERE id = ?")
      .run(attemptId);

    const invalidType = await api(`/api/learning-surface-attempts/${attemptId}/events`, {
      method: 'POST',
      headers: cookie(tokenA),
      body: JSON.stringify({ eventType: 'bad type!', payload: {} }),
    });
    expect(invalidType.status).toBe(400);

    const tooLarge = await api(`/api/learning-surface-attempts/${attemptId}/events`, {
      method: 'POST',
      headers: cookie(tokenA),
      body: JSON.stringify({ eventType: 'progress', payload: { blob: 'x'.repeat(70 * 1024) } }),
    });
    expect(tooLarge.status).toBe(400);
  });
});
