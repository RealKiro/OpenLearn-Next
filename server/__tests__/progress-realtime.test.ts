/**
 * @vitest-environment node
 *
 * P1 回归：学案活动进度的实时通路「只对教师可见」。
 *
 * - `activity.progress_updated` 含某个学生的状态/百分比，绝不能投课节或班级房间
 *   （同班学生能在 WebSocket 帧里读到同学的进度）；只投「课节教师房间 + 班主任房间」。
 * - `activity.nudged` 是指向个人的课堂动作，只投被催办学生本人的用户房间。
 * - `joinStaffSocketRooms` 负责「开课/切课之后」补齐教师 socket 的房间归属。
 *
 * 用真实 Socket.IO + 真实 EventBus；房间归属按生产拓扑手动放置
 * （生产由 presence 的连接解析与 joinStaffSocketRooms 完成）。
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { Server as SocketServer } from 'socket.io';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';

import { setupRealtimeBridge } from '../realtime-bridge.js';
import { joinStaffSocketRooms, lessonStaffRoom, userRoom } from '../presence.js';
import { CLASSROOM_EVENTS, flushClassroomProgressEvents, publishClassroomEvent } from '../classroom-events.js';
import { kernelContainer } from '../../packages/core/kernel/index.js';
import { ensureTestSchema } from './helpers/test-schema.js';

const LESSON_A = 'lesson-progress-a';
const LESSON_B = 'lesson-progress-b';
const CLASS_A = 'class-progress-a';
const STUDENT_A = 'stu-progress-a';
const STUDENT_B = 'stu-progress-b';
const TEACHER_A = 'teach-progress-a';
const TEACHER_B = 'teach-progress-b';
const HOMEROOM = 'teach-progress-homeroom';

const WATCHED_EVENTS = ['activity-progress-updated', 'activity-nudged'] as const;

interface Packet {
  event: string;
  payload: any;
}

interface Probe {
  socket: ClientSocket;
  packets: Packet[];
}

const eventsOf = (probe: Probe, event: string) => probe.packets.filter((p) => p.event === event);
const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

/**
 * 进度事件走 1 秒窗口合并（契约 §4.5），`await publishClassroomEvent` 只代表
 * 「调度完成」。测试里显式落地，免得每个用例都真等 1 秒。
 */
const publishProgressNow = async (type: typeof CLASSROOM_EVENTS.ACTIVITY_PROGRESS_UPDATED, payload: unknown) => {
  await publishClassroomEvent(type, payload);
  flushClassroomProgressEvents();
};

describe('学案活动进度的实时投递范围', () => {
  let app: express.Express;
  let server: Server;
  let io: SocketServer;
  let baseUrl: string;
  const sockets: ClientSocket[] = [];

  let teacherA: Probe;
  let teacherB: Probe;
  let homeroom: Probe;
  let studentA: Probe;
  let studentB: Probe;

  const db = kernelContainer.db as any;

  const watch = (socket: ClientSocket): Probe => {
    const packets: Packet[] = [];
    for (const event of WATCHED_EVENTS) {
      socket.on(event, (payload: unknown) => packets.push({ event, payload }));
    }
    return { socket, packets };
  };

  const connect = async (rooms: string[]): Promise<Probe> => {
    const socket = ioClient(baseUrl, { transports: ['websocket'], forceNew: true, reconnection: false });
    sockets.push(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', () => resolve());
      socket.once('connect_error', (err) => reject(err));
    });
    if (socket.id && rooms.length > 0) io.in(socket.id).socketsJoin(rooms);
    return watch(socket);
  };

  const reset = () => {
    for (const probe of [teacherA, teacherB, homeroom, studentA, studentB]) probe.packets.length = 0;
  };

  const activityPayload = (overrides: Record<string, unknown> = {}) => ({
    lessonId: LESSON_A,
    classId: CLASS_A,
    studentId: STUDENT_A,
    source: 'lesson-activity',
    revision: 1,
    dedupeKey: `${LESSON_A}:${STUDENT_A}:activity:xuean:act-1`,
    occurredAt: Date.now(),
    kind: 'activity',
    subjectId: 'xuean:act-1',
    status: 'submitted',
    progressPercent: 100,
    verified: false,
    actorRole: 'student',
    ...overrides,
  });

  beforeAll(async () => {
    ensureTestSchema();

    app = express();
    app.use(express.json());
    server = createServer(app);
    io = new SocketServer(server, { cors: { origin: '*' } });
    setupRealtimeBridge({ eventBus: kernelContainer.eventBus, io, db: kernelContainer.db as any });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const now = Date.now();
    // 班级 A 的班主任：用于「班主任房间」兜底接收
    db.prepare(
      'INSERT OR REPLACE INTO classes (id, name, class_passcode, owner_user_id, created_at) VALUES (?, ?, ?, ?, ?)',
    ).run(CLASS_A, '进度测试班', '9999', HOMEROOM, now);
    // 课节 → 班级解析依赖进行中的课堂会话
    db.prepare('DELETE FROM classroom_sessions WHERE lesson_id IN (?, ?)').run(LESSON_A, LESSON_B);
    db.prepare(
      `INSERT INTO classroom_sessions (id, lesson_id, class_id, teacher_id, stage, created_at)
       VALUES (?, ?, ?, ?, 'IN_CLASS_TEACHING', ?)`,
    ).run('cs-progress-a', LESSON_A, CLASS_A, TEACHER_A, now);

    teacherA = await connect([lessonStaffRoom(LESSON_A), userRoom(TEACHER_A)]);
    // 教师 B：只加入个人房间，模拟「连接之后才开课」——
    // 房间由 joinStaffSocketRooms 在开课时补挂
    teacherB = await connect([userRoom(TEACHER_B)]);
    homeroom = await connect([userRoom(HOMEROOM)]);
    studentA = await connect([LESSON_A, `class-${CLASS_A}`, userRoom(STUDENT_A)]);
    studentB = await connect([LESSON_B, userRoom(STUDENT_B)]);
  });

  afterAll(async () => {
    for (const socket of sockets) socket.disconnect();
    io?.close();
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    db.prepare('DELETE FROM classroom_sessions WHERE lesson_id IN (?, ?)').run(LESSON_A, LESSON_B);
    db.prepare('DELETE FROM classes WHERE id = ?').run(CLASS_A);
  });

  it('activity.progress_updated：只投课节教师房间 + 班主任房间，学生一律收不到', async () => {
    reset();
    await publishProgressNow(CLASSROOM_EVENTS.ACTIVITY_PROGRESS_UPDATED, activityPayload());
    await settle();

    expect(eventsOf(teacherA, 'activity-progress-updated')).toHaveLength(1);
    expect(eventsOf(homeroom, 'activity-progress-updated')).toHaveLength(1);
    // 关键：同课节学生（lesson 房间）、同班同学（class 房间）都收不到
    expect(eventsOf(studentA, 'activity-progress-updated')).toHaveLength(0);
    expect(eventsOf(studentB, 'activity-progress-updated')).toHaveLength(0);

    const payload = eventsOf(teacherA, 'activity-progress-updated')[0].payload;
    expect(payload.studentId).toBe(STUDENT_A);
    expect(payload.subjectId).toBe('xuean:act-1');
  });

  it('activity.progress_updated：未带 classId 时按课节反查班级，班主任仍能收到', async () => {
    reset();
    await publishProgressNow(CLASSROOM_EVENTS.ACTIVITY_PROGRESS_UPDATED, activityPayload({ classId: undefined }));
    await settle();

    expect(eventsOf(teacherA, 'activity-progress-updated')).toHaveLength(1);
    expect(eventsOf(homeroom, 'activity-progress-updated')).toHaveLength(1);
    expect(eventsOf(studentA, 'activity-progress-updated')).toHaveLength(0);
  });

  it('joinStaffSocketRooms：开课/切课后教师 socket 被补挂到课节房间', async () => {
    reset();
    // 补挂前：教师 B 只在个人房间，收不到
    await publishProgressNow(CLASSROOM_EVENTS.ACTIVITY_PROGRESS_UPDATED, activityPayload());
    await settle();
    expect(eventsOf(teacherB, 'activity-progress-updated')).toHaveLength(0);

    joinStaffSocketRooms(io, TEACHER_B, LESSON_A, CLASS_A);
    await settle();

    reset();
    await publishProgressNow(CLASSROOM_EVENTS.ACTIVITY_PROGRESS_UPDATED, activityPayload());
    await settle();
    expect(eventsOf(teacherB, 'activity-progress-updated')).toHaveLength(1);
    expect(eventsOf(studentB, 'activity-progress-updated')).toHaveLength(0);
  });

  it('activity.nudged：只投被催办学生本人，教师与同班同学都收不到', async () => {
    reset();
    await publishClassroomEvent(CLASSROOM_EVENTS.ACTIVITY_NUDGED, {
      lessonId: LESSON_A,
      classId: CLASS_A,
      activityId: 'xuean:act-1',
      studentId: STUDENT_A,
      nudgeCount: 2,
      occurredAt: Date.now(),
    });
    await settle();

    expect(eventsOf(studentA, 'activity-nudged')).toHaveLength(1);
    expect(eventsOf(studentA, 'activity-nudged')[0].payload.nudgeCount).toBe(2);
    expect(eventsOf(studentB, 'activity-nudged')).toHaveLength(0);
    expect(eventsOf(teacherA, 'activity-nudged')).toHaveLength(0);
    expect(eventsOf(homeroom, 'activity-nudged')).toHaveLength(0);
  });
});
