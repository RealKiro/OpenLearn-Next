import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import express from 'express';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { v7 as uuidv7 } from 'uuid';
import { kernelContainer } from '../../packages/core/kernel/index.js';
import type { ServerContext } from '../context.js';
import { registerLessonsRoutes } from '../routes/lessons.js';
import { setupPresence, userRoom, type PresenceDeps } from '../presence.js';
import {
  applyLessonDefaultLockOnEnter,
  applyStudentLessonLock,
  loadLessonDefaultLockMode,
  normalizeLessonDefaultLockMode,
} from '../services/lesson-default-lock.js';

/**
 * Issue IL0P8P：课节级「学生进入默认锁定」。
 *
 * 覆盖三层：
 * 1) 服务层规范化 / 读取 / 写入；
 * 2) 学生 Socket `enter-lesson` 时按课节默认值落库并定向广播；
 * 3) 教师侧 `PUT /api/lessons/:id/default-lock-mode` 的所有权与参数校验。
 */

const ids = {
  teacher: `usr_dl_teacher_${uuidv7().slice(0, 8)}`,
  otherTeacher: `usr_dl_other_${uuidv7().slice(0, 8)}`,
  token: `tok_dl_${uuidv7().slice(0, 8)}`,
  student: `stu_dl_${uuidv7().slice(0, 8)}`,
  lesson: `les_dl_${uuidv7().slice(0, 8)}`,
  classId: `cls_dl_${uuidv7().slice(0, 8)}`,
  session: `cs_dl_${uuidv7().slice(0, 8)}`,
};

const now = Date.now();

function seedBase() {
  const db = kernelContainer.db;
  db.prepare(
    'INSERT OR REPLACE INTO users (id, username, password_hash, role, name, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(ids.teacher, 'dl_teacher', 'hash', 'teacher', '锁定测试教师', now);
  db.prepare(
    'INSERT OR REPLACE INTO users (id, username, password_hash, role, name, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(ids.otherTeacher, 'dl_other_teacher', 'hash', 'teacher', '另一位教师', now);
  db.prepare(
    'INSERT OR REPLACE INTO client_sessions (id, session_data, updated_at, expires_at) VALUES (?, ?, ?, ?)',
  ).run(
    ids.token,
    JSON.stringify({ userId: ids.teacher, role: 'teacher', username: 'dl_teacher' }),
    now,
    now + 3600_000,
  );
  db.prepare('INSERT OR REPLACE INTO classes (id, name, created_at) VALUES (?, ?, ?)').run(
    ids.classId,
    '锁定测试班',
    now,
  );
  db.prepare('INSERT OR REPLACE INTO students (id, name, created_at) VALUES (?, ?, ?)').run(
    ids.student,
    '锁定测试学生',
    now,
  );
}

function seedLesson(defaultLockMode: string) {
  const db = kernelContainer.db;
  db.prepare(
    `INSERT OR REPLACE INTO lessons (id, title, content, timeline, default_lock_mode, creator_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(ids.lesson, '默认锁定测试课', 'content', '[]', defaultLockMode, ids.teacher, now, now);
}

function seedInProgressSession() {
  kernelContainer.db
    .prepare(
      `INSERT OR REPLACE INTO classroom_sessions (id, lesson_id, class_id, teacher_id, stage, created_at)
       VALUES (?, ?, ?, ?, 'IN_CLASS_TEACHING', ?)`,
    )
    .run(ids.session, ids.lesson, ids.classId, ids.teacher, now);
}

function cleanup() {
  const db = kernelContainer.db;
  db.prepare('DELETE FROM classroom_sessions WHERE id = ?').run(ids.session);
  db.prepare('DELETE FROM lessons WHERE id = ?').run(ids.lesson);
  db.prepare('DELETE FROM students WHERE id = ?').run(ids.student);
  db.prepare('DELETE FROM classes WHERE id = ?').run(ids.classId);
  db.prepare('DELETE FROM client_sessions WHERE id = ?').run(ids.token);
  db.prepare('DELETE FROM users WHERE id = ?').run(ids.teacher);
  db.prepare('DELETE FROM users WHERE id = ?').run(ids.otherTeacher);
}

function studentLockRow() {
  return kernelContainer.db
    .prepare('SELECT locked_lesson_id, lock_mode FROM students WHERE id = ?')
    .get(ids.student) as { locked_lesson_id: string | null; lock_mode: string | null };
}

describe('lesson-default-lock（服务层）', () => {
  beforeEach(() => {
    seedBase();
    seedLesson('none');
  });
  afterEach(() => cleanup());

  it('只接受 none / full / navigation，其余返回 null 由调用方决定降级', () => {
    expect(normalizeLessonDefaultLockMode('full')).toBe('full');
    expect(normalizeLessonDefaultLockMode('navigation')).toBe('navigation');
    expect(normalizeLessonDefaultLockMode('none')).toBe('none');
    expect(normalizeLessonDefaultLockMode('locked')).toBeNull();
    expect(normalizeLessonDefaultLockMode(null)).toBeNull();
  });

  it('读取课节默认值；课节不存在时回退 none', () => {
    expect(loadLessonDefaultLockMode(kernelContainer.db, ids.lesson)).toBe('none');
    expect(loadLessonDefaultLockMode(kernelContainer.db, 'lesson-not-exist')).toBe('none');
  });

  it('没有进行中的课堂会话时，进入课节不锁定（课前预习不锁）', () => {
    seedLesson('full');
    const applied = applyLessonDefaultLockOnEnter(kernelContainer.db, {
      studentId: ids.student,
      lessonId: ids.lesson,
    });
    expect(applied).toBeNull();
    expect(studentLockRow().locked_lesson_id).toBeNull();
  });

  it('默认不锁时即使课中也不写学生锁定', () => {
    seedInProgressSession();
    const applied = applyLessonDefaultLockOnEnter(kernelContainer.db, {
      studentId: ids.student,
      lessonId: ids.lesson,
    });
    expect(applied).toBeNull();
    expect(studentLockRow().locked_lesson_id).toBeNull();
  });

  it('课中按课节默认值落一次学生锁定（与 lock_lesson 同一组列）', () => {
    seedLesson('navigation');
    seedInProgressSession();
    applyStudentLessonLock(kernelContainer.db, ids.student, ids.lesson, 'navigation');

    expect(studentLockRow()).toMatchObject({ locked_lesson_id: ids.lesson, lock_mode: 'navigation' });

    const applied = applyLessonDefaultLockOnEnter(kernelContainer.db, {
      studentId: ids.student,
      lessonId: ids.lesson,
    });
    expect(applied).toBe('navigation');
  });
});

describe('presence.enter-lesson 应用课节默认锁定', () => {
  type Emitted = { room?: string; event: string; payload: unknown };

  function setupPresenceMock() {
    const emitted: Emitted[] = [];
    let connectionHandler: ((socket: unknown) => void) | null = null;

    const io = {
      on: (event: string, cb: (socket: unknown) => void) => {
        if (event === 'connection') connectionHandler = cb;
      },
      emit: () => {},
      in: () => ({ socketsJoin: () => {} }),
      to: (room: string | string[]) => ({
        emit: (event: string, payload: unknown) => {
          for (const r of Array.isArray(room) ? room : [room]) emitted.push({ room: r, event, payload });
        },
      }),
    };

    setupPresence({
      io: io as unknown as PresenceDeps['io'],
      eventBus: { publish: async () => {}, subscribe: () => {} } as unknown as PresenceDeps['eventBus'],
      lookupStudentClassIds: (studentId: string) => (studentId === ids.student ? [ids.classId] : []),
      lookupLessonClassId: (lessonId: string) => (lessonId === ids.lesson ? ids.classId : null),
      lookupTeacherClassIds: () => [],
      lookupTeacherLessonIds: () => [],
      lookupStudentActiveLessonIds: () => [],
    });

    const handlers = new Map<string, (data: unknown) => void>();
    const socket = {
      id: 'sock-dl-1',
      data: { session: { userId: ids.student, role: 'student', studentId: ids.student } },
      on: (event: string, cb: (data: unknown) => void) => handlers.set(event, cb),
      emit: () => {},
      join: () => {},
      leave: () => {},
      to: () => ({ emit: () => {} }),
      trigger: (event: string, data: unknown) => handlers.get(event)?.(data),
    };

    connectionHandler!(socket);
    return { emitted, socket };
  }

  beforeEach(() => {
    seedBase();
    seedLesson('full');
    seedInProgressSession();
  });
  afterEach(() => cleanup());

  it('学生课中进入课节 → 写库并按用户房间定向下发 class-lock-status-changed', () => {
    const { emitted, socket } = setupPresenceMock();
    socket.trigger('register-student', { studentId: ids.student, name: '锁定测试学生' });
    socket.trigger('enter-lesson', { studentId: ids.student, lessonId: ids.lesson });

    const lockEvents = emitted.filter((e) => e.event === 'class-lock-status-changed');
    expect(lockEvents).toHaveLength(1);
    expect(lockEvents[0].room).toBe(userRoom(ids.student));
    expect(lockEvents[0].payload).toMatchObject({
      lessonId: ids.lesson,
      classId: ids.classId,
      locked: true,
      mode: 'full',
      target: null,
    });
    expect(studentLockRow()).toMatchObject({ locked_lesson_id: ids.lesson, lock_mode: 'full' });
  });
});

describe('PUT /api/lessons/:id/default-lock-mode', () => {
  let app: express.Express;
  let server: Server;
  let baseUrl: string;

  beforeEach(async () => {
    seedBase();
    seedLesson('none');

    app = express();
    app.use(express.json());
    registerLessonsRoutes({ app } as unknown as ServerContext);

    await new Promise<void>((resolve) => {
      server = createServer(app).listen(0, () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    cleanup();
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  const put = (lessonId: string, body: unknown) =>
    fetch(`${baseUrl}/api/lessons/${lessonId}/default-lock-mode`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: `edu_os_token=${ids.token}` },
      body: JSON.stringify(body),
    });

  it('教师可把本节课默认锁定设为 navigation 并立即生效', async () => {
    const res = await put(ids.lesson, { defaultLockMode: 'navigation' });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, defaultLockMode: 'navigation' });
    expect(loadLessonDefaultLockMode(kernelContainer.db, ids.lesson)).toBe('navigation');
  });

  it('非法模式返回 400，且不写库', async () => {
    const res = await put(ids.lesson, { defaultLockMode: 'hard-lock' });
    expect(res.status).toBe(400);
    expect(loadLessonDefaultLockMode(kernelContainer.db, ids.lesson)).toBe('none');
  });

  it('非课程创建教师不能改（403），未登录 401', async () => {
    const otherToken = `tok_dl_other_${uuidv7().slice(0, 8)}`;
    kernelContainer.db
      .prepare('INSERT OR REPLACE INTO client_sessions (id, session_data, updated_at, expires_at) VALUES (?, ?, ?, ?)')
      .run(
        otherToken,
        JSON.stringify({ userId: ids.otherTeacher, role: 'teacher', username: 'dl_other_teacher' }),
        now,
        now + 3600_000,
      );
    try {
      const forbidden = await fetch(`${baseUrl}/api/lessons/${ids.lesson}/default-lock-mode`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: `edu_os_token=${otherToken}` },
        body: JSON.stringify({ defaultLockMode: 'full' }),
      });
      expect(forbidden.status).toBe(403);

      const anonymous = await fetch(`${baseUrl}/api/lessons/${ids.lesson}/default-lock-mode`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ defaultLockMode: 'full' }),
      });
      expect(anonymous.status).toBe(401);
      expect(loadLessonDefaultLockMode(kernelContainer.db, ids.lesson)).toBe('none');
    } finally {
      kernelContainer.db.prepare('DELETE FROM client_sessions WHERE id = ?').run(otherToken);
    }
  });
});
