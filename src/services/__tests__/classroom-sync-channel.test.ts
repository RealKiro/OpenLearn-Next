import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ClassroomSyncChannel } from '../classroom-sync-channel';

describe('ClassroomSyncChannel', () => {
  let listeners: ((event: any) => void)[] = [];
  let postMessageMock: any;
  let closeMock: any;

  beforeEach(() => {
    listeners = [];
    postMessageMock = vi.fn();
    closeMock = vi.fn();

    // Mock global BroadcastChannel
    vi.stubGlobal(
      'BroadcastChannel',
      vi.fn().mockImplementation(function (name: string) {
        return {
          name,
          set onmessage(fn: (event: any) => void) {
            listeners.push(fn);
          },
          postMessage: (data: any) => {
            postMessageMock(data);
            // Simulate dispatch to all listeners
            listeners.forEach((l) => l({ data }));
          },
          close: closeMock,
        };
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('initializes and posts teacher lesson change', () => {
    const channel = new ClassroomSyncChannel();
    const received: any[] = [];
    channel.onMessage((msg) => received.push(msg));

    channel.broadcastChangeLesson('L1');

    expect(postMessageMock).toHaveBeenCalledWith({
      type: 'TEACHER_CHANGE_LESSON',
      payload: expect.objectContaining({ lessonId: 'L1' }),
    });
    expect(received).toHaveLength(1);
    expect(received[0].type).toBe('TEACHER_CHANGE_LESSON');

    channel.destroy();
    expect(closeMock).toHaveBeenCalled();
  });

  it('supports lesson, segment, and tab change broadcasts', () => {
    const channel = new ClassroomSyncChannel();
    const received: any[] = [];
    channel.onMessage((msg) => received.push(msg));

    channel.broadcastChangeLesson('L2');
    channel.broadcastChangeSegment('seg-2');
    channel.broadcastChangeTab('courseware');
    channel.broadcastLockClass(true);
    channel.broadcastPickStudent('s101', 'Alice');
    channel.broadcastSyncTimer(120, true);

    expect(received.map((r) => r.type)).toEqual([
      'TEACHER_CHANGE_LESSON',
      'TEACHER_CHANGE_SEGMENT',
      'TEACHER_CHANGE_TAB',
      'TEACHER_LOCK_CLASS',
      'TEACHER_PICK_STUDENT',
      'TEACHER_SYNC_TIMER',
    ]);

    channel.destroy();
  });

  it('supports student acknowledge and heartbeat (dead handshake protocol removed, v0.6.1 审计 N-2)', () => {
    const channel = new ClassroomSyncChannel();
    const received: any[] = [];
    channel.onMessage((msg) => received.push(msg));

    channel.acknowledgePick('s101');
    channel.sendHeartbeat('s101');

    expect(received.map((r) => r.type)).toEqual(['STUDENT_ACKNOWLEDGE_PICK', 'STUDENT_HEARTBEAT']);

    channel.destroy();
  });

  it('unsubscribes listeners cleanly', () => {
    const channel = new ClassroomSyncChannel();
    const received: any[] = [];
    const unsubscribe = channel.onMessage((msg) => received.push(msg));

    channel.broadcastChangeLesson('L1');
    expect(received).toHaveLength(1);

    unsubscribe();
    channel.broadcastChangeLesson('L2');
    expect(received).toHaveLength(1);

    channel.destroy();
  });

  it('broadcasts and receives fullscreen synchronization messages', () => {
    const channel = new ClassroomSyncChannel();
    const received: any[] = [];
    channel.onMessage((msg) => received.push(msg));

    // 1. Fullscreen broadcast
    channel.broadcastFullscreen('el-quiz-1', 'L1');
    expect(received).toHaveLength(1);
    expect(received[0]).toEqual({
      type: 'TEACHER_BROADCAST_FULLSCREEN',
      payload: { elementId: 'el-quiz-1', lessonId: 'L1', mode: 'board' },
    });

    // 2. Exit fullscreen broadcast
    channel.broadcastFullscreen(null, 'L1');
    expect(received).toHaveLength(2);
    expect(received[1]).toEqual({
      type: 'TEACHER_BROADCAST_FULLSCREEN',
      payload: { elementId: null, lessonId: 'L1', mode: 'board' },
    });

    // 3. Fullscreen broadcast carrying elementId
    channel.broadcastFullscreen('el-quiz-1', 'L1');
    expect(received).toHaveLength(3);
    expect(received[2].type).toBe('TEACHER_BROADCAST_FULLSCREEN');
    expect(received[2].payload.elementId).toBe('el-quiz-1');

    // 4. 显式 mode（fill）不被 presence 默认归为 board
    channel.broadcastFullscreen('el-quiz-1', 'L1', 'fill');
    expect(received[3].payload.mode).toBe('fill');

    channel.destroy();
  });

  it('emits socket events on broadcastPickStudent and acknowledgePick when socket is available', async () => {
    const { setSocketInstance } = await import('../socket-service');
    const mockEmit = vi.fn();
    const mockSocket: any = { emit: mockEmit, on: vi.fn(), off: vi.fn() };
    setSocketInstance(mockSocket);

    const channel = new ClassroomSyncChannel('test_sync', 'L1', 'C1');
    channel.broadcastPickStudent('s101', 'Alice');
    expect(mockEmit).toHaveBeenCalledWith('teacher-pick-student', {
      studentId: 's101',
      studentName: 'Alice',
      lessonId: 'L1',
      classId: 'C1',
    });

    channel.acknowledgePick('s101');
    expect(mockEmit).toHaveBeenCalledWith('student-acknowledge-pick', {
      studentId: 's101',
      lessonId: 'L1',
    });

    channel.destroy();
    setSocketInstance(null as any);
  });
});
