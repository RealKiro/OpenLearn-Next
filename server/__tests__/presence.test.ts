import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getPresentStudentIds, joinStaffSocketRooms, PRESENCE_STAFF_ROOM, setupPresence } from '../presence.js';
import { lessonActiveSegments, lessonTilingStates } from '../shared-state.js';
import { kernelContainer } from '../../packages/core/kernel/index.js';

type Emitted = {
  scope: 'global' | 'room' | 'socket' | 'socket-room';
  room?: string;
  event: string;
  payload: unknown;
};

/**
 * Characterization test for the presence / socket handlers extracted from
 * server.ts. Pins the exact Socket.IO events emitted today so a future
 * refactor cannot silently change realtime behavior.
 *
 * `lessonActiveSegments` is the shared singleton from `./shared-state.js`; we
 * clear it between tests so the enter-lesson / teacher-broadcast-segment paths
 * are isolated.
 */
function buildMocks(
  opts: {
    studentClassIds?: Record<string, string[]>;
    lookupThrows?: boolean;
    lessonClassIds?: Record<string, string | null>;
    teacherClassIds?: Record<string, string[]>;
    teacherLessonIds?: Record<string, string[]>;
    /** IL02M5：学生上线/重连补发通知时要查的活动课节 */
    studentActiveLessonIds?: Record<string, string[]>;
    /** IL02M5：学生重进课节时要补发的最近一条教师通知 */
    latestNotice?: {
      id: string;
      lessonId: string;
      classId: string | null;
      noticeType: 'preclass' | 'homework';
      message: string;
      createdAt: number;
    } | null;
  } = {},
) {
  const globalEmitted: Emitted[] = [];
  const connectionHandlers: ((socket: any) => void)[] = [];
  /** `io.in(room).socketsJoin(...)` 的调用记录（joinStaffSocketRooms 的补挂路径） */
  const roomJoins: { room: string; rooms: string[] }[] = [];

  const io = {
    on: (event: string, cb: (socket: any) => void) => {
      if (event === 'connection') connectionHandlers.push(cb);
    },
    emit: (event: string, payload: unknown) => {
      globalEmitted.push({ scope: 'global', event, payload });
    },
    in: (room: string) => ({
      socketsJoin: (rooms: string | string[]) => {
        roomJoins.push({ room, rooms: Array.isArray(rooms) ? rooms : [rooms] });
      },
    }),
    to: (rooms: string | string[]) => ({
      emit: (event: string, payload: unknown) => {
        for (const room of Array.isArray(rooms) ? rooms : [rooms]) {
          globalEmitted.push({ scope: 'room', room, event, payload });
        }
      },
    }),
  } as any;

  const eventBus = {
    publish: vi.fn(async () => {}),
    subscribe: vi.fn(),
  } as any;

  const deps = {
    io,
    eventBus,
    lookupStudentClassIds: (studentId: string) => {
      if (opts.lookupThrows) throw new Error('db unavailable');
      return opts.studentClassIds?.[studentId] ?? [];
    },
    lookupLessonClassId: (lessonId: string) => {
      const v = opts.lessonClassIds?.[lessonId];
      return v === undefined ? null : v;
    },
    lookupTeacherClassIds: (userId: string) => {
      if (opts.lookupThrows) throw new Error('db unavailable');
      return opts.teacherClassIds?.[userId] ?? [];
    },
    lookupTeacherLessonIds: (userId: string) => {
      if (opts.lookupThrows) throw new Error('db unavailable');
      return opts.teacherLessonIds?.[userId] ?? [];
    },
    lookupStudentActiveLessonIds: (studentId: string) => opts.studentActiveLessonIds?.[studentId] ?? [],
    ...(opts.latestNotice === undefined
      ? {}
      : { classroomFeedService: { getLatestNotice: () => opts.latestNotice ?? null } }),
  } as any;
  setupPresence(deps);

  function connect(customId = 'sock-1', session?: any) {
    const socketEmitted: Emitted[] = [];
    const joinedRooms: string[] = [];
    const socketHandlers = new Map<string, (data: any) => void>();
    const socket = {
      id: customId,
      data: { session },
      on: (event: string, cb: (data: any) => void) => socketHandlers.set(event, cb),
      emit: (event: string, payload: unknown) => socketEmitted.push({ scope: 'socket', event, payload }),
      to: (room: string) => ({
        emit: (event: string, payload: unknown) => socketEmitted.push({ scope: 'socket-room', room, event, payload }),
      }),
      join: (room: string) => joinedRooms.push(room),
      leave: () => {},
      trigger: (event: string, data: unknown) => {
        const h = socketHandlers.get(event);
        if (!h) throw new Error(`no socket handler for ${event}`);
        h(data);
      },
      _emitted: socketEmitted,
      _joinedRooms: joinedRooms,
      _handlers: socketHandlers,
    } as any;
    const cb = connectionHandlers[connectionHandlers.length - 1];
    cb(socket);
    return socket;
  }

  return { globalEmitted, roomJoins, io, eventBus, deps, connect };
}

describe('setupPresence', () => {
  beforeEach(() => {
    lessonActiveSegments.clear();
  });

  it('emits an initial empty presence-update to the socket on connection', () => {
    const m = buildMocks();
    const socket = m.connect();
    expect(socket._emitted).toEqual([
      { scope: 'socket', event: 'presence-update', payload: { onlineStudentIds: [], activeStudentLessons: {} } },
    ]);
  });

  it('register-student broadcasts presence-update to the staff room only', () => {
    const m = buildMocks();
    const socket = m.connect();
    socket._emitted.length = 0;
    socket.trigger('register-student', { studentId: 's1', name: 'Stu' });

    expect(m.globalEmitted).toEqual([
      {
        scope: 'room',
        room: PRESENCE_STAFF_ROOM,
        event: 'presence-update',
        payload: { onlineStudentIds: ['s1'], activeStudentLessons: {} },
      },
    ]);
  });

  it('enter-lesson broadcasts presence-update with the active lesson and no segment change when the map is empty', () => {
    const m = buildMocks();
    const socket = m.connect();
    socket.trigger('register-student', { studentId: 's1', name: 'Stu' });
    m.globalEmitted.length = 0;
    socket.trigger('enter-lesson', { studentId: 's1', lessonId: 'L1' });

    const updates = m.globalEmitted.filter((e: Emitted) => e.event === 'presence-update');
    expect(updates[updates.length - 1]).toMatchObject({
      payload: { onlineStudentIds: ['s1'], activeStudentLessons: { s1: 'L1' } },
    });
    // segment map empty → no student-active-segment-changed (neither socket nor global)
    expect(socket._emitted.find((e: Emitted) => e.event === 'student-active-segment-changed')).toBeUndefined();
    expect(m.globalEmitted.some((e: Emitted) => e.event === 'student-active-segment-changed')).toBe(false);
  });

  it('whiteboard-event publishes to the event bus and refreshes both the lesson room and the broadcast room', () => {
    const m = buildMocks();
    const socket = m.connect();
    socket._emitted.length = 0;
    socket.trigger('whiteboard-event', {
      type: 'whiteboard.element_drawn',
      payload: { lessonId: 'L1', elementId: 'e1' },
      id: 'x',
      timestamp: 123,
    });

    expect(m.eventBus.publish).toHaveBeenCalledTimes(1);
    const published = m.eventBus.publish.mock.calls[0][0];
    expect(published).toMatchObject({
      type: 'whiteboard.element_drawn',
      source: 'whiteboard',
      payload: { lessonId: 'L1', elementId: 'e1' },
      correlationId: 'L1',
      id: 'x',
      timestamp: 123,
    });

    // Emit goes to the raw lessonId ('L1'), NOT the `lesson-L1` roomName.
    // 广播房间一并投递：只投课节房间会漏掉没 join 课节房间的学生
    // （停在仪表盘 / 作业工作区 / 课件标签页）。
    // roomId 必带：`useClassroomSocket` 的处理函数是 `if (type === 'refresh' && roomId)`，
    // 缺 roomId 会静默丢弃这条刷新。
    expect(socket._emitted).toEqual([
      {
        scope: 'socket-room',
        room: 'L1',
        event: 'whiteboard-sync',
        payload: { type: 'refresh', roomId: 'L1', sourceEvent: 'whiteboard.element_drawn' },
      },
      {
        scope: 'socket-room',
        room: 'whiteboard-broadcast',
        event: 'whiteboard-sync',
        payload: { type: 'refresh', roomId: 'L1', sourceEvent: 'whiteboard.element_drawn' },
      },
    ]);
  });

  it('whiteboard-event without a lessonId publishes to the bus but refreshes nobody', () => {
    const m = buildMocks();
    const socket = m.connect();
    socket._emitted.length = 0;
    socket.trigger('whiteboard-event', {
      type: 'whiteboard.element_drawn',
      payload: { elementId: 'e1' },
      id: 'x',
      timestamp: 123,
    });

    expect(m.eventBus.publish).toHaveBeenCalledTimes(1);
    expect(socket._emitted).toEqual([]);
  });

  it('teacher-broadcast-segment updates the shared segment map and broadcasts the change', () => {
    const m = buildMocks();
    const socket = m.connect();
    socket.trigger('teacher-broadcast-segment', { lessonId: 'L1', activeSegmentId: 'seg1' });

    expect(lessonActiveSegments.get('L1')).toBe('seg1');
    expect(m.globalEmitted).toEqual([
      {
        scope: 'room',
        room: 'L1',
        event: 'student-active-segment-changed',
        payload: { lessonId: 'L1', activeSegmentId: 'seg1' },
      },
    ]);
  });

  it('teacher-ping-student emits student-pinged to the student socket room', () => {
    const m = buildMocks();
    const socket = m.connect();
    socket.trigger('register-student', { studentId: 's1', name: 'Stu' });
    m.globalEmitted.length = 0;
    socket.trigger('teacher-ping-student', { studentId: 's1', lessonId: 'L1' });

    expect(m.globalEmitted).toEqual([
      { scope: 'room', room: 'sock-1', event: 'student-pinged', payload: { lessonId: 'L1', message: undefined } },
    ]);
  });

  describe('IL02M5 教师→学生单向通知', () => {
    it('落库事件后投课节 + 班级房间，并按在场学生返回真实送达人数', async () => {
      const m = buildMocks();
      const teacher = m.connect('teacher-sock');
      // 模拟 Socket.IO adapter：教师 socket + 学生 socket 同在课节房，学生另在班级房
      const ioWithAdapter = m.io as unknown as {
        sockets: {
          adapter: { rooms: Map<string, Set<string>> };
          sockets: Map<string, { id: string; data: { registeredStudentId: string } }>;
        };
      };
      ioWithAdapter.sockets = {
        adapter: {
          rooms: new Map<string, Set<string>>([
            ['notice-L1', new Set(['teacher-sock', 'stu-sock'])],
            ['class-C1', new Set(['stu-sock'])],
          ]),
        },
        sockets: new Map([['stu-sock', { id: 'stu-sock', data: { registeredStudentId: 's1' } }]]),
      };
      m.globalEmitted.length = 0;
      const ack = vi.fn();
      const handler = teacher._handlers.get('teacher-broadcast-notice') as (
        d: { lessonId: string; classId: string; message: string; type: string },
        a: (result: { ok: boolean; deliveredTo?: number; error?: string }) => void,
      ) => Promise<void>;
      await handler({ lessonId: 'notice-L1', classId: 'C1', message: '  请打开课本  ', type: 'preclass' }, ack);

      expect(m.eventBus.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'classroom.notice_broadcast',
          source: 'server.classroom-notice',
          payload: expect.objectContaining({
            lessonId: 'notice-L1',
            classId: 'C1',
            message: '请打开课本',
            noticeType: 'preclass',
          }),
        }),
      );
      const events = m.globalEmitted.filter((e: Emitted) => e.event === 'classroom:notice_broadcast');
      expect(events.map((e) => e.room)).toEqual(['notice-L1', 'class-C1']);
      expect(ack).toHaveBeenCalledWith(expect.objectContaining({ ok: true, deliveredTo: 1 }));
    });

    it('学生不能广播通知', async () => {
      const m = buildMocks();
      const student = m.connect('student-sock', { role: 'student', userId: 's1' });
      const ack = vi.fn();
      const handler = student._handlers.get('teacher-broadcast-notice') as (
        d: { lessonId: string; message: string },
        a: (result: { ok: boolean }) => void,
      ) => Promise<void>;
      await handler({ lessonId: 'notice-L1', message: 'hi' }, ack);

      expect(ack).toHaveBeenCalledWith(expect.objectContaining({ ok: false }));
      expect(student._emitted.some((e: Emitted) => e.event === 'error')).toBe(true);
      expect(m.eventBus.publish).not.toHaveBeenCalled();
      expect(m.globalEmitted.filter((e: Emitted) => e.event === 'classroom:notice_broadcast')).toEqual([]);
    });

    it('课前无课节绑定时不能向非任教班级广播', async () => {
      const m = buildMocks({ teacherClassIds: { t1: ['C1'] } });
      const teacher = m.connect('teacher-sock', { role: 'teacher', userId: 't1' });
      const ack = vi.fn();
      const handler = teacher._handlers.get('teacher-broadcast-notice') as (
        d: { lessonId: string; classId: string; message: string; type: string },
        a: (result: { ok: boolean }) => void,
      ) => Promise<void>;
      await handler({ lessonId: 'notice-L1', classId: 'C2', message: '跨班通知', type: 'preclass' }, ack);

      expect(ack).toHaveBeenCalledWith(expect.objectContaining({ ok: false }));
      expect(m.eventBus.publish).not.toHaveBeenCalled();
      expect(m.globalEmitted.filter((e: Emitted) => e.event === 'classroom:notice_broadcast')).toEqual([]);
    });

    it('学生重进课节时定向补发最近一条通知', () => {
      const notice = {
        id: 'feed_notice_1',
        lessonId: 'notice-L1',
        classId: null,
        noticeType: 'homework' as const,
        message: '作业要求',
        createdAt: 1,
      };
      const m = buildMocks({ latestNotice: notice });
      const student = m.connect('student-sock', { role: 'student', userId: 's1' });
      student.trigger('register-student', { studentId: 's1', name: 'S' });
      student._emitted.length = 0;
      student.trigger('enter-lesson', { studentId: 's1', lessonId: 'notice-L1' });

      const replay = student._emitted.find((e: Emitted) => e.event === 'classroom:notice_broadcast');
      expect(replay?.payload).toMatchObject({ ...notice, replay: true });
    });

    it('待命屏学生上线时按活动课节补发最近一条通知，且不因随后进课节重复弹', () => {
      const notice = {
        id: 'feed_notice_2',
        lessonId: 'notice-L1',
        classId: null,
        noticeType: 'preclass' as const,
        message: '准备课本',
        createdAt: 2,
      };
      const m = buildMocks({
        latestNotice: notice,
        studentActiveLessonIds: { s1: ['notice-L1'] },
      });
      const student = m.connect('student-sock', { role: 'student', userId: 's1' });
      student.trigger('register-student', { studentId: 's1', name: 'S' });
      const replays = student._emitted.filter((e: Emitted) => e.event === 'classroom:notice_broadcast');
      expect(replays).toHaveLength(1);
      expect(replays[0].payload).toMatchObject({ ...notice, replay: true });

      student.trigger('enter-lesson', { studentId: 's1', lessonId: 'notice-L1' });
      const after = student._emitted.filter((e: Emitted) => e.event === 'classroom:notice_broadcast');
      expect(after).toHaveLength(1);
    });
  });

  it('teacher-pick-student 只投课节 + 班级 + 被点名学生，不再全局广播', () => {
    const m = buildMocks();
    const socket = m.connect();
    socket.trigger('teacher-pick-student', { studentId: 's1', studentName: 'Alice', lessonId: 'L1', classId: 'c1' });

    // 房间数组由 Socket.IO 去重：命中多个房间的客户端也只收一次。
    const pickedEvents = m.globalEmitted.filter((e: Emitted) => e.event === 'student-picked');
    expect(pickedEvents.map((e) => e.room)).toEqual(['L1', 'class-c1', 'user-s1']);
    expect(pickedEvents.every((e) => e.scope === 'room')).toBe(true);
    expect(pickedEvents[0].payload).toMatchObject({
      studentId: 's1',
      studentName: 'Alice',
      lessonId: 'L1',
      classId: 'c1',
    });
  });

  it('student-acknowledge-pick 只投课节 + 本人 + 教师房间', () => {
    const m = buildMocks();
    const socket = m.connect();
    socket.trigger('student-acknowledge-pick', { studentId: 's1', lessonId: 'L1' });

    const ackEvents = m.globalEmitted.filter((e: Emitted) => e.event === 'student-acknowledged');
    expect(ackEvents.map((e) => e.room)).toEqual(['L1', 'user-s1', PRESENCE_STAFF_ROOM]);
    expect(ackEvents[0].payload).toEqual({ studentId: 's1', lessonId: 'L1' });
  });

  it('present students are only those online and inside the requested lesson', () => {
    const m = buildMocks();
    const inClass = m.connect('sock-in');
    inClass.trigger('register-student', { studentId: 's-in', name: '在场' });
    inClass.trigger('enter-lesson', { studentId: 's-in', lessonId: 'L1' });

    const onlineOnly = m.connect('sock-online');
    onlineOnly.trigger('register-student', { studentId: 's-online', name: '仅在线' });

    const otherLesson = m.connect('sock-other');
    otherLesson.trigger('register-student', { studentId: 's-other', name: '别的课' });
    otherLesson.trigger('enter-lesson', { studentId: 's-other', lessonId: 'L-other' });

    expect(getPresentStudentIds('L1')).toEqual(['s-in']);

    inClass.trigger('leave-lesson', { studentId: 's-in' });
    expect(getPresentStudentIds('L1')).toEqual([]);

    inClass.trigger('enter-lesson', { studentId: 's-in', lessonId: 'L1' });
    expect(getPresentStudentIds('L1')).toEqual(['s-in']);

    inClass.trigger('disconnect', undefined);
    expect(getPresentStudentIds('L1')).toEqual([]);
    expect(getPresentStudentIds('')).toEqual([]);
  });

  it('disconnect removes the student and broadcasts an empty presence-update to the staff room', () => {
    const m = buildMocks();
    const socket = m.connect();
    socket.trigger('register-student', { studentId: 's1', name: 'Stu' });
    m.globalEmitted.length = 0;
    socket.trigger('disconnect', undefined);

    expect(m.globalEmitted).toEqual([
      {
        scope: 'room',
        room: PRESENCE_STAFF_ROOM,
        event: 'presence-update',
        payload: { onlineStudentIds: [], activeStudentLessons: {} },
      },
    ]);
  });

  it('stale disconnect does not remove student if replaced by newer socket (refresh/multi-tab protection)', () => {
    const m = buildMocks();
    const socket1 = m.connect('sock-1');
    socket1.trigger('register-student', { studentId: 's1', name: 'Stu' });

    // Student refreshes page: socket2 connects and registers before socket1 disconnects
    const socket2 = m.connect('sock-2');
    socket2.trigger('register-student', { studentId: 's1', name: 'Stu' });

    m.globalEmitted.length = 0;
    // Old socket1 finally disconnects
    socket1.trigger('disconnect', undefined);

    // Stale disconnect should NOT broadcast empty presence or remove student
    expect(m.globalEmitted).toEqual([]);

    // Now when active socket2 disconnects, presence is removed
    socket2.trigger('disconnect', undefined);
    expect(m.globalEmitted).toEqual([
      {
        scope: 'room',
        room: PRESENCE_STAFF_ROOM,
        event: 'presence-update',
        payload: { onlineStudentIds: [], activeStudentLessons: {} },
      },
    ]);
  });

  it('request-presence sends the current presence-update to the requesting socket', () => {
    const m = buildMocks();
    const socket1 = m.connect('sock-1');
    socket1.trigger('register-student', { studentId: 's1', name: 'Stu' });

    const socket2 = m.connect('sock-2');
    socket2._emitted.length = 0;
    socket2.trigger('request-presence', undefined);

    expect(socket2._emitted).toEqual([
      {
        scope: 'socket',
        event: 'presence-update',
        payload: { onlineStudentIds: ['s1'], activeStudentLessons: {} },
      },
    ]);
  });

  describe('班级房间（课堂广播不依赖学生当前视图）', () => {
    it('joins one class-<id> room per class the student belongs to on register-student', () => {
      const m = buildMocks({ studentClassIds: { s1: ['c1', 'c2'] } });
      const socket = m.connect();

      socket.trigger('register-student', { studentId: 's1', name: 'Stu' });

      // 无 session 的测试连接按特权处理，会先加入 presence-staff
      expect(socket._joinedRooms).toEqual([PRESENCE_STAFF_ROOM, 'class-c1', 'class-c2']);
    });

    it('教师连接即自动加入任教班级房间与名下活跃课节房间（Issue #242）', () => {
      const m = buildMocks({
        teacherClassIds: { 'usr-t1': ['cls-1', 'cls-2'] },
        teacherLessonIds: { 'usr-t1': ['les-live-1'] },
      });
      const socket = m.connect('sock-t', {
        userId: 'usr-t1',
        role: 'teacher',
        username: 't1',
        name: 't1',
      });

      expect(socket._joinedRooms).toEqual([
        PRESENCE_STAFF_ROOM,
        'class-cls-1',
        'class-cls-2',
        'les-live-1',
        // 课节教师房间：只给教师看的逐生进度事件投这里
        'lesson-staff-les-live-1',
        'user-usr-t1',
      ]);
    });

    it('开课前已连接的协同教师不在 lesson-staff 房间，开课/切课时由 joinStaffSocketRooms 补挂', () => {
      // 「只开监控页、没切课节」的典型时序：socket 先连上（那时课节还没开，查询返回空），
      // 之后由别人开课。教师自己没有触发 stage transition，房间只能靠服务端补挂
      // （routes/classroom.ts 的 stage 变更）或教师面板显式 `join-room` 拿到。
      const m = buildMocks({ teacherLessonIds: { 'usr-t2': [] } });
      const socket = m.connect('sock-t2', { userId: 'usr-t2', role: 'teacher', username: 't2', name: 't2' });
      expect(socket._joinedRooms).not.toContain('lesson-staff-les-live-1');

      joinStaffSocketRooms(m.io, 'usr-t2', 'les-live-1', 'cls-1');
      expect(m.roomJoins).toEqual([
        { room: 'user-usr-t2', rooms: ['lesson-staff-les-live-1', 'les-live-1', 'class-cls-1'] },
      ]);
    });

    it('开课之后才连接的教师在连接时就能拿到 lesson-staff 房间（无需切课节）', () => {
      const m = buildMocks({ teacherLessonIds: { 'usr-t3': ['les-live-1'] } });
      const socket = m.connect('sock-t3', { userId: 'usr-t3', role: 'teacher', username: 't3', name: 't3' });
      expect(socket._joinedRooms).toContain('lesson-staff-les-live-1');
    });

    it('作业工作区伪课节房间不参与教师自动加入', () => {
      const m = buildMocks({
        teacherClassIds: { 'usr-t1': ['cls-1'] },
        teacherLessonIds: { 'usr-t1': ['assignment-asg-1-student-s1'] },
      });
      const socket = m.connect('sock-t', {
        userId: 'usr-t1',
        role: 'teacher',
        username: 't1',
        name: 't1',
      });

      expect(socket._joinedRooms).toEqual([PRESENCE_STAFF_ROOM, 'class-cls-1', 'user-usr-t1']);
    });

    it('学生连接不自动加入教师房间归属清单', () => {
      const m = buildMocks({
        teacherClassIds: { 'usr-t1': ['cls-1'] },
        teacherLessonIds: { 'usr-t1': ['les-live-1'] },
      });
      const socket = m.connect('sock-s', {
        userId: 'stu-1',
        role: 'student',
        username: 'stu-1',
        name: 'stu-1',
      });

      // 学生不进 presence-staff，也不进教师归属房间；仅个人房间
      expect(socket._joinedRooms).toEqual(['user-stu-1']);
    });

    it('归属查询抛错不阻断连接', () => {
      const m = buildMocks({ lookupThrows: true });
      const socket = m.connect('sock-t', {
        userId: 'usr-t1',
        role: 'teacher',
        username: 't1',
        name: 't1',
      });

      expect(socket._joinedRooms).toEqual([PRESENCE_STAFF_ROOM, 'user-usr-t1']);
    });

    it('still registers presence when the class lookup fails', () => {
      const m = buildMocks({ lookupThrows: true });
      const socket = m.connect();
      socket._emitted.length = 0;

      socket.trigger('register-student', { studentId: 's1', name: 'Stu' });

      expect(m.globalEmitted).toEqual([
        {
          scope: 'room',
          room: PRESENCE_STAFF_ROOM,
          event: 'presence-update',
          payload: { onlineStudentIds: ['s1'], activeStudentLessons: {} },
        },
      ]);
    });

    it('teacher-broadcast-fullscreen reaches both the lesson room and the class room', () => {
      const m = buildMocks();
      const socket = m.connect();
      m.globalEmitted.length = 0;

      socket.trigger('teacher-broadcast-fullscreen', { classId: 'c1', lessonId: 'L1', elementId: 'el-1' });

      expect(m.globalEmitted).toEqual([
        {
          scope: 'room',
          room: 'L1',
          event: 'whiteboard-fullscreen-changed',
          payload: { lessonId: 'L1', elementId: 'el-1', mode: 'board' },
        },
        {
          scope: 'room',
          room: 'class-c1',
          event: 'whiteboard-fullscreen-changed',
          payload: { lessonId: 'L1', elementId: 'el-1', mode: 'board' },
        },
      ]);
    });

    it('teacher-broadcast-fullscreen forwards mode:fill to both rooms', () => {
      const m = buildMocks();
      const socket = m.connect();
      m.globalEmitted.length = 0;

      socket.trigger('teacher-broadcast-fullscreen', {
        classId: 'c1',
        lessonId: 'L1',
        elementId: 'el-1',
        mode: 'fill',
      });

      expect(m.globalEmitted).toEqual([
        {
          scope: 'room',
          room: 'L1',
          event: 'whiteboard-fullscreen-changed',
          payload: { lessonId: 'L1', elementId: 'el-1', mode: 'fill' },
        },
        {
          scope: 'room',
          room: 'class-c1',
          event: 'whiteboard-fullscreen-changed',
          payload: { lessonId: 'L1', elementId: 'el-1', mode: 'fill' },
        },
      ]);
    });

    it('teacher-broadcast-fullscreen falls back to the lesson room when no class is given', () => {
      const m = buildMocks();
      const socket = m.connect();
      m.globalEmitted.length = 0;

      socket.trigger('teacher-broadcast-fullscreen', { lessonId: 'L1', elementId: null });

      expect(m.globalEmitted).toEqual([
        {
          scope: 'room',
          room: 'L1',
          event: 'whiteboard-fullscreen-changed',
          payload: { lessonId: 'L1', elementId: null, mode: 'board' },
        },
      ]);
    });
  });

  describe('SEC-AUTH: join-room / 白板信令 / 答到归属校验', () => {
    const teacherSession = { userId: 'usr_t', role: 'teacher' };
    const studentSession = { userId: 's1', role: 'student' };

    it('常驻广播房间任何已连接客户端均可加入', () => {
      const m = buildMocks();
      const socket = m.connect('sock-1', studentSession);
      socket.trigger('join-room', 'whiteboard-broadcast');
      expect(socket._joinedRooms).toEqual(['user-s1', 'whiteboard-broadcast']);
    });

    it('个人房间只由服务端按会话加入，客户端主动 join 被拒', () => {
      const m = buildMocks();
      const socket = m.connect('sock-1', studentSession);
      socket._joinedRooms.length = 0;
      socket.trigger('join-room', 'user-s2');
      expect(socket._joinedRooms).toEqual([]);
      expect(socket._emitted.some((e: Emitted) => e.event === 'error')).toBe(true);
    });

    it('学生可加入自己所属的班级房间，跨班被拒', () => {
      const m = buildMocks({ studentClassIds: { s1: ['c1'] } });
      const socket = m.connect('sock-1', studentSession);
      socket.trigger('join-room', 'class-c1');
      socket.trigger('join-room', 'class-c2');
      expect(socket._joinedRooms).toEqual(['user-s1', 'class-c1']);
      expect(socket._emitted.some((e: Emitted) => e.event === 'error')).toBe(true);
    });

    it('教师可加入任意班级与课节房间', () => {
      const m = buildMocks({ studentClassIds: { s1: ['c1'] } });
      const socket = m.connect('sock-1', teacherSession);
      socket.trigger('join-room', 'class-c9');
      socket.trigger('join-room', 'L1');
      expect(socket._joinedRooms).toEqual([PRESENCE_STAFF_ROOM, 'user-usr_t', 'class-c9', 'L1']);
    });

    it('学生加入开课课节房间须属于开课班级；未开课课节不设限', () => {
      const m = buildMocks({
        studentClassIds: { s1: ['c1'] },
        lessonClassIds: { L_live: 'c9', L_self: null },
      });
      const socket = m.connect('sock-1', studentSession);
      socket.trigger('join-room', 'L_live'); // 开课班级 c9 ≠ 学生班级 c1 → 拒
      socket.trigger('join-room', 'L_self'); // 无课堂会话 → 允许（自学）
      expect(socket._joinedRooms).toEqual(['user-s1', 'L_self']);
    });

    it('学生可加入绑定自己的作业伪课节房间，他人的被拒', () => {
      const m = buildMocks();
      const socket = m.connect('sock-1', studentSession);
      socket.trigger('join-room', 'assignment-a1-student-s1');
      socket.trigger('join-room', 'assignment-a1-student-s2');
      expect(socket._joinedRooms).toEqual(['user-s1', 'assignment-a1-student-s1']);
    });

    it('无会话 socket（测试环境握手豁免口径）不设限', () => {
      const m = buildMocks();
      const socket = m.connect();
      socket.trigger('join-room', 'class-anything');
      expect(socket._joinedRooms).toEqual([PRESENCE_STAFF_ROOM, 'class-anything']);
    });

    it('enter-lesson 对开课课节做同样的班级归属校验', () => {
      const m = buildMocks({
        studentClassIds: { s1: ['c1'] },
        lessonClassIds: { L_live: 'c9' },
      });
      const socket = m.connect('sock-1', studentSession);
      socket.trigger('register-student', { studentId: 's1', name: 'Stu' });
      socket._joinedRooms.length = 0;
      socket.trigger('enter-lesson', { studentId: 's1', lessonId: 'L_live' });
      expect(socket._joinedRooms).toEqual([]); // 未 join 课节房间（register-student join 的班级房间已清空重计）
      expect(socket._emitted.some((e: Emitted) => e.event === 'error')).toBe(true);
    });

    it('whiteboard-update：教师放行，学生仅可写自己的伪课节房间', () => {
      const m = buildMocks();
      const teacher = m.connect('sock-t', teacherSession);
      teacher.trigger('whiteboard-update', { roomId: 'L1', type: 'temp-draw', payload: {} });
      expect(teacher._emitted.filter((e: Emitted) => e.scope === 'socket-room')).toHaveLength(1);

      const student = m.connect('sock-s', studentSession);
      student.trigger('whiteboard-update', { roomId: 'assignment-a1-student-s1', type: 'temp-draw', payload: {} });
      expect(student._emitted.filter((e: Emitted) => e.scope === 'socket-room')).toHaveLength(1);

      student.trigger('whiteboard-update', { roomId: 'L1', type: 'temp-draw', payload: {} });
      student.trigger('whiteboard-update', { roomId: 'assignment-a1-student-s2', type: 'temp-draw', payload: {} });
      expect(student._emitted.filter((e: Emitted) => e.scope === 'socket-room')).toHaveLength(1); // 仍只有自己房间那条
    });

    it('whiteboard-event：学生向课节房间注入 refresh 被拒（EventBus 也不写）', () => {
      const m = buildMocks();
      const socket = m.connect('sock-1', studentSession);
      socket._emitted.length = 0; // 清掉连接时的初始 presence-update
      socket.trigger('whiteboard-event', {
        type: 'whiteboard.element_drawn',
        payload: { lessonId: 'L1', elementId: 'e1' },
        id: 'x',
        timestamp: 1,
      });
      expect(m.eventBus.publish).not.toHaveBeenCalled();
      expect(socket._emitted).toEqual([]);
    });

    it('student-acknowledge-pick：学生只能以本人身份确认答到', () => {
      const m = buildMocks();
      const socket = m.connect('sock-1', studentSession);
      socket.trigger('student-acknowledge-pick', { studentId: 's2', lessonId: 'L1' });
      expect(m.globalEmitted.filter((e: Emitted) => e.event === 'student-acknowledged')).toHaveLength(0);

      socket.trigger('student-acknowledge-pick', { studentId: 's1', lessonId: 'L1' });
      expect(m.globalEmitted.filter((e: Emitted) => e.event === 'student-acknowledged').length).toBeGreaterThan(0);
      expect(m.globalEmitted.every((e: Emitted) => e.scope !== 'global')).toBe(true);
    });
  });

  describe('SEC-AUTH: presence 可见范围（Issue #133）', () => {
    const teacherSession = { userId: 'usr_t', role: 'teacher' };
    const adminSession = { userId: 'usr_a', role: 'administrator' };
    const studentSession = (studentId: string) => ({ userId: studentId, role: 'student' });

    it('学生手动 join-room presence-staff 被拒', () => {
      const m = buildMocks();
      const student = m.connect('sock-s', studentSession('s1'));
      student._joinedRooms.length = 0;
      student.trigger('join-room', PRESENCE_STAFF_ROOM);

      expect(student._joinedRooms).toEqual([]);
      expect(student._emitted.some((e: Emitted) => e.event === 'error')).toBe(true);
    });

    it('学生连接不会加入 presence-staff 房间，教师/管理员会加入', () => {
      const m = buildMocks();
      const student = m.connect('sock-s', studentSession('s1'));
      const teacher = m.connect('sock-t', teacherSession);
      const admin = m.connect('sock-a', adminSession);

      expect(student._joinedRooms).not.toContain(PRESENCE_STAFF_ROOM);
      expect(teacher._joinedRooms).toContain(PRESENCE_STAFF_ROOM);
      expect(admin._joinedRooms).toContain(PRESENCE_STAFF_ROOM);
    });

    it('在线状态变化只投递到 presence-staff，不再有全局广播', () => {
      const m = buildMocks();
      const s1 = m.connect('sock-1', studentSession('s1'));
      s1.trigger('register-student', { studentId: 's1', name: 'Stu1' });

      s1._emitted.length = 0;
      m.globalEmitted.length = 0;

      const s2 = m.connect('sock-2', studentSession('s2'));
      s2.trigger('register-student', { studentId: 's2', name: 'Stu2' });

      const presenceEvents = m.globalEmitted.filter((e: Emitted) => e.event === 'presence-update');
      expect(presenceEvents.length).toBe(1);
      expect(presenceEvents[0]).toMatchObject({ scope: 'room', room: PRESENCE_STAFF_ROOM });
      // 已在线的学生 socket 收不到这次全量广播
      expect(s1._emitted).toEqual([]);
    });

    it('学生 request-presence 只返回本人状态', () => {
      const m = buildMocks();
      const s1 = m.connect('sock-1', studentSession('s1'));
      s1.trigger('register-student', { studentId: 's1', name: 'Stu1' });
      s1.trigger('enter-lesson', { studentId: 's1', lessonId: 'L1' });

      const s2 = m.connect('sock-2', studentSession('s2'));
      s2.trigger('register-student', { studentId: 's2', name: 'Stu2' });
      s2.trigger('enter-lesson', { studentId: 's2', lessonId: 'L2' });

      s1._emitted.length = 0;
      s1.trigger('request-presence', undefined);

      expect(s1._emitted).toEqual([
        {
          scope: 'socket',
          event: 'presence-update',
          payload: { onlineStudentIds: ['s1'], activeStudentLessons: { s1: 'L1' } },
        },
      ]);
    });

    it('学生连接时的初始推送为空，不泄露当前在线名单', () => {
      const m = buildMocks();
      const s1 = m.connect('sock-1', studentSession('s1'));
      s1.trigger('register-student', { studentId: 's1', name: 'Stu1' });

      const s2 = m.connect('sock-2', studentSession('s2'));
      expect(s2._emitted).toEqual([
        { scope: 'socket', event: 'presence-update', payload: { onlineStudentIds: [], activeStudentLessons: {} } },
      ]);
    });

    it('教师/管理员 request-presence 仍返回全校全量', () => {
      const m = buildMocks();
      const s1 = m.connect('sock-1', studentSession('s1'));
      s1.trigger('register-student', { studentId: 's1', name: 'Stu1' });
      s1.trigger('enter-lesson', { studentId: 's1', lessonId: 'L1' });
      const s2 = m.connect('sock-2', studentSession('s2'));
      s2.trigger('register-student', { studentId: 's2', name: 'Stu2' });

      const teacher = m.connect('sock-t', teacherSession);
      teacher._emitted.length = 0;
      teacher.trigger('request-presence', undefined);

      expect(teacher._emitted).toEqual([
        {
          scope: 'socket',
          event: 'presence-update',
          payload: { onlineStudentIds: ['s1', 's2'], activeStudentLessons: { s1: 'L1' } },
        },
      ]);
    });
  });

  describe('student-client-error telemetry', () => {
    it('publishes error to eventBus and broadcasts student-error-alert to clients', async () => {
      const m = buildMocks();
      const socket = m.connect();
      m.globalEmitted.length = 0;

      const errorPayload = {
        id: 'err-123',
        type: 'runtime',
        title: 'Component Error',
        message: 'TypeError in Whiteboard',
        timestamp: 1774000000000,
      };

      socket.trigger('student-client-error', {
        studentId: 's1',
        studentName: 'Alice',
        lessonId: 'L1',
        classId: 'c1',
        error: errorPayload,
      });

      // 1. Verify EventBus publish was called with audit record
      expect(m.eventBus.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'student.client_error',
          source: 'student_client',
          correlationId: 'L1',
          payload: {
            studentId: 's1',
            studentName: 'Alice',
            lessonId: 'L1',
            classId: 'c1',
            error: errorPayload,
          },
        }),
      );

      // 2. Verify student-error-alert only reaches the staff room
      expect(m.globalEmitted).toContainEqual({
        scope: 'room',
        room: PRESENCE_STAFF_ROOM,
        event: 'student-error-alert',
        payload: {
          studentId: 's1',
          studentName: 'Alice',
          lessonId: 'L1',
          classId: 'c1',
          error: errorPayload,
        },
      });
      expect(m.globalEmitted.some((e: Emitted) => e.scope === 'global')).toBe(false);
    });

    it('rejects teacher-broadcast-lesson that retargets an in-progress session class', () => {
      const db = kernelContainer.db;
      const lessonId = 'les-presence-class-lock';
      db.prepare('DELETE FROM classroom_sessions WHERE lesson_id = ?').run(lessonId);
      db.prepare(
        `INSERT INTO classroom_sessions (id, lesson_id, class_id, teacher_id, stage, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run('cs-presence-class-lock', lessonId, 'class-a', 'teacher-1', 'IN_CLASS_TEACHING', Date.now());

      try {
        const m = buildMocks();
        const socket = m.connect('sock-class-lock', { role: 'teacher', userId: 'teacher-1' });
        socket.trigger('teacher-broadcast-lesson', { lessonId, classId: 'class-b' });

        expect(socket._emitted).toContainEqual(
          expect.objectContaining({
            event: 'error',
            payload: expect.objectContaining({ code: 'CLASS_LOCKED' }),
          }),
        );
        expect(m.globalEmitted.some((e) => e.event === 'teacher-switched-lesson')).toBe(false);

        m.globalEmitted.length = 0;
        socket._emitted.length = 0;
        socket.trigger('teacher-broadcast-lesson', { lessonId, classId: 'class-a' });
        expect(m.globalEmitted).toContainEqual(
          expect.objectContaining({ event: 'teacher-switched-lesson', room: 'class-class-a' }),
        );
      } finally {
        db.prepare('DELETE FROM classroom_sessions WHERE lesson_id = ?').run(lessonId);
      }
    });
  });

  /**
   * 白板平铺状态广播（Issue IL043R）。
   *
   * 教师开启平铺后，平铺结果是以**教师画布的绝对像素**写进元素数据的。
   * 学生端照搬像素在尺寸不同的屏幕上必然错位 —— 因此广播里只传**状态**，
   * 学生端拿��后用自己的画布尺寸重算同一套平铺算法。
   */
  describe('teacher-broadcast-tiling（平铺状态广播）', () => {
    beforeEach(() => {
      lessonTilingStates.clear();
    });

    it('广播到课节房间与班级房间，载荷只含状态不含几何', () => {
      const m = buildMocks();
      const socket = m.connect();
      m.globalEmitted.length = 0;

      socket.trigger('teacher-broadcast-tiling', {
        classId: 'c1',
        lessonId: 'L1',
        enabled: true,
        stackDirection: 'bottom-full',
        firstSplit: 'horizontal',
        tileOrder: ['e1', 'e2'],
      });

      expect(m.globalEmitted).toEqual([
        {
          scope: 'room',
          room: 'L1',
          event: 'whiteboard-tiling-changed',
          payload: {
            lessonId: 'L1',
            enabled: true,
            stackDirection: 'bottom-full',
            firstSplit: 'horizontal',
            tileOrder: ['e1', 'e2'],
            layout: undefined,
          },
        },
        {
          scope: 'room',
          room: 'class-c1',
          event: 'whiteboard-tiling-changed',
          payload: {
            lessonId: 'L1',
            enabled: true,
            stackDirection: 'bottom-full',
            firstSplit: 'horizontal',
            tileOrder: ['e1', 'e2'],
            layout: undefined,
          },
        },
      ]);
    });

    it('丢弃非法字段（非法 stackDirection / firstSplit / 非字符串 id）', () => {
      const m = buildMocks();
      const socket = m.connect();
      m.globalEmitted.length = 0;

      socket.trigger('teacher-broadcast-tiling', {
        lessonId: 'L1',
        enabled: true,
        stackDirection: 'diagonal',
        firstSplit: 'diagonal',
        tileOrder: ['e1', 42, 'e2'],
      });

      const payload = m.globalEmitted[0].payload as Record<string, unknown>;
      expect(payload.stackDirection).toBeUndefined();
      expect(payload.firstSplit).toBeUndefined();
      expect(payload.tileOrder).toEqual(['e1', 'e2']);
    });

    it('SEC-AUTH：学生不能广播平铺状态', () => {
      const m = buildMocks();
      const socket = m.connect('sock-student', { role: 'student', userId: 'stu-1' });
      m.globalEmitted.length = 0;
      socket._emitted.length = 0;

      socket.trigger('teacher-broadcast-tiling', { lessonId: 'L1', enabled: true });

      expect(socket._emitted).toContainEqual(
        expect.objectContaining({
          event: 'error',
          payload: expect.objectContaining({ message: expect.stringContaining('Forbidden') }),
        }),
      );
      expect(m.globalEmitted.some((e) => e.event === 'whiteboard-tiling-changed')).toBe(false);
    });

    it('学生进房时补发最近一次平铺状态（晚于广播进房）', () => {
      const m = buildMocks();
      const teacher = m.connect('sock-teacher');
      teacher.trigger('teacher-broadcast-tiling', {
        classId: 'c1',
        lessonId: 'L1',
        enabled: true,
        firstSplit: 'vertical',
        tileOrder: ['e1'],
      });

      const student = m.connect('sock-student-2', { role: 'student', userId: 'stu-1' });
      student._emitted.length = 0;
      student.trigger('enter-lesson', { studentId: 'stu-1', lessonId: 'L1' });

      expect(student._emitted).toContainEqual(
        expect.objectContaining({
          event: 'whiteboard-tiling-changed',
          payload: expect.objectContaining({ lessonId: 'L1', enabled: true, firstSplit: 'vertical' }),
        }),
      );
    });

    it('join-room 时补发平铺状态（白板组件自身也会 join-room）', () => {
      const m = buildMocks();
      const teacher = m.connect('sock-teacher');
      teacher.trigger('teacher-broadcast-tiling', { lessonId: 'L1', enabled: true, firstSplit: 'vertical' });

      const student = m.connect('sock-student-3', { role: 'student', userId: 'stu-2' });
      student._emitted.length = 0;
      student.trigger('join-room', 'L1');

      expect(student._emitted).toContainEqual(
        expect.objectContaining({
          event: 'whiteboard-tiling-changed',
          payload: expect.objectContaining({ lessonId: 'L1', enabled: true }),
        }),
      );
    });
  });
});
