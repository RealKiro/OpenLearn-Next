import { describe, it, expect, vi } from 'vitest';
import { broadcastTeacherNotice, TEACHER_BROADCAST_NOTICE_EVENT } from '../classroom-sync-channel';

describe('broadcastTeacherNotice (IL02M5)', () => {
  it('复用主 socket 发通知，并把服务端 ack 的真实送达人数交给调用方', async () => {
    const emitted: unknown[][] = [];
    const socket = {
      emit: (...args: unknown[]) => {
        emitted.push(args);
        const ack = args[2] as (r: unknown) => void;
        ack({ ok: true, id: 'notice-1', deliveredTo: 3 });
      },
    };

    const result = await broadcastTeacherNotice(socket, {
      lessonId: 'L1',
      classId: 'C1',
      message: '请打开课本',
      noticeType: 'preclass',
    });

    expect(emitted[0][0]).toBe(TEACHER_BROADCAST_NOTICE_EVENT);
    expect(emitted[0][1]).toEqual({
      lessonId: 'L1',
      classId: 'C1',
      message: '请打开课本',
      type: 'preclass',
    });
    expect(result).toEqual({ ok: true, deliveredTo: 3 });
  });

  it('socket 未就绪时不假装已推送', async () => {
    const result = await broadcastTeacherNotice(null, {
      lessonId: 'L1',
      classId: null,
      message: 'hi',
      noticeType: 'homework',
    });
    expect(result.ok).toBe(false);
    expect(result.deliveredTo).toBe(0);
  });

  it('ack 返回失败时如实透传错误', async () => {
    const socket = {
      emit: vi.fn((...args: unknown[]) => {
        (args[2] as (r: unknown) => void)({ ok: false, error: 'Forbidden' });
      }),
    };
    const result = await broadcastTeacherNotice(socket, {
      lessonId: 'L1',
      classId: null,
      message: 'hi',
      noticeType: 'homework',
    });
    expect(result).toEqual({ ok: false, deliveredTo: 0, error: 'Forbidden' });
  });
});
