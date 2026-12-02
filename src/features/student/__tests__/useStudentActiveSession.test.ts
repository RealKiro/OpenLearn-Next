/**
 * 回归：学生端「正在进行的课堂会话」20s 轮询不能每轮都换引用。
 *
 * 横幅 / 快捷入口都以 `activeSession` 为 selector，引用一变就重渲染；
 * 内容相同的响应必须保持旧引用，否则横幅每 20s 抖动一次。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { studentActiveSessionStore } from '../useStudentActiveSession';

const SESSION = { sessionId: 'sess-1', lessonId: 'lesson-1', className: '高一(1)班' };

/** 每次 json() 都深拷贝，模拟「内容相同但引用全新的网络响应」。 */
function stubFetch(payload: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      json: async () => JSON.parse(JSON.stringify(payload)),
    })),
  );
}

const read = () => studentActiveSessionStore.getState().activeSession;

beforeEach(() => {
  studentActiveSessionStore.setState({ activeSession: null, loading: false, lastFetchAt: 0, studentKey: null });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('studentActiveSessionStore.refresh', () => {
  it('轮询拿到同一份会话时保留原引用', async () => {
    stubFetch({ activeSession: SESSION });

    await studentActiveSessionStore.getState().refresh('stu-1');
    const first = read();
    expect(first).toEqual(SESSION);

    await studentActiveSessionStore.getState().refresh('stu-1');
    expect(read()).toBe(first);
  });

  it('会话内容变化时更新引用', async () => {
    stubFetch({ activeSession: SESSION });
    await studentActiveSessionStore.getState().refresh('stu-1');
    const first = read();

    stubFetch({ activeSession: { ...SESSION, stage: 'WRAP_UP_EXIT_TICKET' } });
    await studentActiveSessionStore.getState().refresh('stu-1');

    expect(read()).not.toBe(first);
    expect(read()).toMatchObject({ stage: 'WRAP_UP_EXIT_TICKET' });
  });

  it('会话结束后回到 null，且不残留旧引用', async () => {
    stubFetch({ activeSession: SESSION });
    await studentActiveSessionStore.getState().refresh('stu-1');

    stubFetch({ activeSession: null });
    await studentActiveSessionStore.getState().refresh('stu-1');

    expect(read()).toBeNull();
  });
});
