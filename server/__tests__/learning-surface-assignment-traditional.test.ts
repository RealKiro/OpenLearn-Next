/**
 * IL0ASA：课后「一键下发」通过统一写入口创建真实班级作业。
 *
 * 学生仪表盘（/api/students/:id/dashboard）与通知铃铛读的是传统 `assignments` 表，
 * 传统提交链也只认 locator.origin === 'traditional'。因此 POST
 * /api/learning-surface-assignments 的 kind=traditional 分支必须：
 *   1. 落 `assignments`（不是只写教师本地态、也不是只写 plugin_assignments）；
 *   2. 学生端可见且可提交；
 *   3. 缺 classId / title 时明确 400；
 *   4. 默认的 hub 创建行为不受影响。
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { registerLearningSurfaceAssignmentRoutes } from '../routes/learning-surface-assignments.js';
import { kernelContainer } from '../../packages/core/kernel/index.js';

const teacherId = 'usr-il0asa-teacher';
const studentId = 'stu-il0asa-student';
const teacherToken = 'tok-il0asa-teacher';
const studentToken = 'tok-il0asa-student';
const classId = 'class-il0asa';
const lessonId = 'lesson-il0asa';
const cookie = (token: string) => ({ Cookie: `edu_os_token=${token}` });
const createdIds: string[] = [];

let app: express.Express;
let server: Server;
let baseUrl: string;

describe('统一作业写入口：kind=traditional（IL0ASA）', () => {
  beforeAll(async () => {
    const db = kernelContainer.db;
    const now = Date.now();
    db.prepare(
      'INSERT OR REPLACE INTO users (id, username, password_hash, role, name, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(teacherId, 'il0asa_teacher', 'placeholder', 'teacher', 'IL0ASA 教师', now);
    db.prepare(
      'INSERT OR REPLACE INTO users (id, username, password_hash, role, name, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(studentId, 'il0asa_student', 'placeholder', 'student', 'IL0ASA 学生', now);
    db.prepare('INSERT OR REPLACE INTO students (id, student_number, name, created_at) VALUES (?, ?, ?, ?)').run(
      studentId,
      'il0asa-001',
      'IL0ASA 学生',
      now,
    );
    const insertSession = db.prepare(
      'INSERT OR REPLACE INTO client_sessions (id, session_data, updated_at, expires_at) VALUES (?, ?, ?, ?)',
    );
    const expires = now + 3600_000;
    insertSession.run(
      teacherToken,
      JSON.stringify({ userId: teacherId, role: 'teacher', username: 'il0asa_teacher' }),
      now,
      expires,
    );
    insertSession.run(
      studentToken,
      JSON.stringify({ userId: studentId, role: 'student', username: 'il0asa_student' }),
      now,
      expires,
    );
    db.prepare('INSERT OR REPLACE INTO classes (id, name, owner_user_id, created_at) VALUES (?, ?, ?, ?)').run(
      classId,
      'IL0ASA 班级',
      teacherId,
      now,
    );
    db.prepare('INSERT OR REPLACE INTO class_students (class_id, student_id, joined_at) VALUES (?, ?, ?)').run(
      classId,
      studentId,
      now,
    );

    app = express();
    app.use(express.json());
    registerLearningSurfaceAssignmentRoutes({ app, io: { emit: () => undefined } } as unknown as Parameters<
      typeof registerLearningSurfaceAssignmentRoutes
    >[0]);
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    const db = kernelContainer.db;
    for (const id of createdIds) {
      db.prepare('DELETE FROM assignment_submissions WHERE assignment_id = ?').run(id);
      db.prepare(
        'DELETE FROM learning_surface_attempts WHERE surface_id IN (SELECT id FROM learning_surfaces WHERE owner_id = ?)',
      ).run(id);
      db.prepare('DELETE FROM learning_surfaces WHERE owner_id = ?').run(id);
      db.prepare('DELETE FROM assignments WHERE id = ?').run(id);
    }
    db.prepare('DELETE FROM class_students WHERE class_id = ?').run(classId);
    db.prepare('DELETE FROM classes WHERE id = ?').run(classId);
    db.prepare('DELETE FROM students WHERE id = ?').run(studentId);
    db.prepare('DELETE FROM users WHERE id IN (?, ?)').run(teacherId, studentId);
    db.prepare('DELETE FROM client_sessions WHERE id IN (?, ?)').run(teacherToken, studentToken);
    if (server) await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  });

  const create = (body: Record<string, unknown>) =>
    fetch(`${baseUrl}/api/learning-surface-assignments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...cookie(teacherToken) },
      body: JSON.stringify(body),
    });

  it('创建后落传统作业表，学生可在看板查询到并提交', async () => {
    const res = await create({
      kind: 'traditional',
      classId,
      lessonId,
      title: '课后巩固微练习',
      description: '完成 P42 思考题',
      content: '请在今晚 20:00 前完成并上传简答。',
      status: 'published',
    });
    const body = (await res.json()) as { assignmentId?: string; success?: boolean; kind?: string; lessonId?: string };
    expect(res.status, JSON.stringify(body)).toBe(201);
    expect(body).toMatchObject({ success: true, kind: 'traditional', lessonId });
    const assignmentId = String(body.assignmentId);
    expect(assignmentId).toBeTruthy();
    createdIds.push(assignmentId);

    const legacy = kernelContainer.db
      .prepare('SELECT class_id, lesson_id, title, description, content FROM assignments WHERE id = ?')
      .get(assignmentId) as {
      class_id: string;
      lesson_id: string;
      title: string;
      description: string;
      content: string;
    };
    expect(legacy).toMatchObject({
      class_id: classId,
      lesson_id: lessonId,
      title: '课后巩固微练习',
      description: '完成 P42 思考题',
      content: '请在今晚 20:00 前完成并上传简答。',
    });
    // 传统作业不应在 hub 表再生成一份实体
    const hub = kernelContainer.db.prepare('SELECT 1 FROM plugin_assignments WHERE id = ?').get(assignmentId);
    expect(hub).toBeUndefined();

    // 学生看板查询与 useStudentNotifications 同口径（无 submission_status → 新作业通知）
    const studentRows = kernelContainer.db
      .prepare(
        `SELECT a.id, a.title, sub.status AS submission_status
           FROM assignments a
           JOIN class_students cs ON a.class_id = cs.class_id
           LEFT JOIN assignment_submissions sub ON a.id = sub.assignment_id AND sub.student_id = ?
          WHERE cs.student_id = ? AND a.id = ?`,
      )
      .all(studentId, studentId, assignmentId) as Array<{
      id: string;
      title: string;
      submission_status: string | null;
    }>;
    expect(studentRows).toHaveLength(1);
    expect(studentRows[0].submission_status).toBeNull();

    const submitRes = await fetch(`${baseUrl}/api/learning-surface-assignments/${assignmentId}/submissions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...cookie(studentToken) },
      body: JSON.stringify({ studentId, content: 'Submitted via Whiteboard' }),
    });
    expect(submitRes.status).toBe(200);
  });

  it('缺少 classId / title 时明确 400，不产生作业', async () => {
    const noClass = await create({ kind: 'traditional', title: '无班级', lessonId });
    expect(noClass.status).toBe(400);
    expect(((await noClass.json()) as { error?: string }).error).toMatch(/classId/);

    const noTitle = await create({ kind: 'traditional', classId, lessonId, title: '   ' });
    expect(noTitle.status).toBe(400);
    expect(((await noTitle.json()) as { error?: string }).error).toMatch(/title/);

    const count = (
      kernelContainer.db
        .prepare('SELECT COUNT(*) AS n FROM assignments WHERE class_id = ? AND title = ?')
        .get(classId, '无班级') as { n: number }
    ).n;
    expect(count).toBe(0);
  });

  it('默认创建行为仍是作业中心实体（plugin_assignments）', async () => {
    const res = await create({ title: '白板绑定作业', description: 'hub default', lessonId, status: 'published' });
    const body = (await res.json()) as { assignmentId?: string };
    expect(res.status, JSON.stringify(body)).toBe(201);
    const assignmentId = String(body.assignmentId);
    expect(assignmentId).toBeTruthy();
    createdIds.push(assignmentId);
    const hub = kernelContainer.db.prepare('SELECT 1 FROM plugin_assignments WHERE id = ?').get(assignmentId);
    expect(hub).toBeTruthy();
    const legacy = kernelContainer.db.prepare('SELECT 1 FROM assignments WHERE id = ?').get(assignmentId);
    expect(legacy).toBeUndefined();
  });
});
