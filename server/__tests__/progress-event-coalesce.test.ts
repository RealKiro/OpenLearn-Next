import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { kernelContainer } from '../../packages/core/kernel/index.js';
import { MAX_PROGRESS_EVENT_BYTES } from '../../packages/core/plugin-host/progress-event-policy.js';
import type { PlatformEvent } from '../../packages/core/event-bus/index.js';
import { ProgressEventCoalescer } from '../progress-event-coalescer.js';
import { CLASSROOM_EVENTS, flushClassroomProgressEvents, publishClassroomEvent } from '../classroom-events.js';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('ProgressEventCoalescer', () => {
  it('同一 dedupeKey 在窗口内合并为一条，revision 取最大者', async () => {
    const sink = vi.fn();
    const coalescer = new ProgressEventCoalescer(sink, 20);

    for (let i = 1; i <= 10; i += 1) {
      coalescer.submit('student.progress_updated', {
        studentId: 's1',
        lessonId: 'L1',
        progressPercent: i * 10,
        revision: 100 + i,
        dedupeKey: 'L1:s1:lesson:L1',
      });
    }
    expect(sink).not.toHaveBeenCalled();
    expect(coalescer.pendingCount()).toBe(1);

    await sleep(40);
    expect(sink).toHaveBeenCalledTimes(1);
    expect(sink.mock.calls[0][1]).toMatchObject({ progressPercent: 100, revision: 110 });
  });

  it('乱序到达时保留版本号更大的载荷（不让旧状态挂上新 revision）', async () => {
    const sink = vi.fn();
    const coalescer = new ProgressEventCoalescer(sink, 20);

    coalescer.submit('student.progress_updated', {
      progressPercent: 90,
      revision: 200,
      dedupeKey: 'L1:s1:lesson:L1',
    });
    coalescer.submit('student.progress_updated', {
      progressPercent: 10,
      revision: 150,
      dedupeKey: 'L1:s1:lesson:L1',
    });

    await sleep(40);
    expect(sink.mock.calls[0][1]).toMatchObject({ progressPercent: 90, revision: 200 });
  });

  it('不同 dedupeKey 各自占一个窗口，flushAll 可立即投递', () => {
    const sink = vi.fn();
    const coalescer = new ProgressEventCoalescer(sink, 1000);

    coalescer.submit('activity.progress_updated', { revision: 1, dedupeKey: 'k-1' });
    coalescer.submit('activity.progress_updated', { revision: 2, dedupeKey: 'k-2' });
    expect(coalescer.pendingCount()).toBe(2);

    coalescer.flushAll();
    expect(coalescer.pendingCount()).toBe(0);
    expect(sink).toHaveBeenCalledTimes(2);
  });

  it('没有 dedupeKey 的事件不合并，直接投递', () => {
    const sink = vi.fn();
    const coalescer = new ProgressEventCoalescer(sink, 1000);
    coalescer.submit('activity.progress_updated', { revision: 1 });
    coalescer.submit('activity.progress_updated', { revision: 2 });
    expect(sink).toHaveBeenCalledTimes(2);
    expect(coalescer.pendingCount()).toBe(0);
  });
});

describe('publishClassroomEvent 的进度事件通道', () => {
  const received: PlatformEvent[] = [];
  let unsubscribe: (() => void) | undefined;
  const dedupeKey = 'coalesce-test:l1:s1:lesson';

  beforeEach(() => {
    received.length = 0;
    unsubscribe = kernelContainer.eventBus.subscribe(CLASSROOM_EVENTS.STUDENT_PROGRESS_UPDATED, (event) => {
      received.push(event);
    });
  });

  afterEach(() => {
    flushClassroomProgressEvents();
    received.length = 0;
    unsubscribe?.();
    unsubscribe = undefined;
  });

  it('连续 10 次上报只落地一条事件，且 revision 为窗口内最大', async () => {
    for (let i = 1; i <= 10; i += 1) {
      await publishClassroomEvent(CLASSROOM_EVENTS.STUDENT_PROGRESS_UPDATED, {
        lessonId: 'L1',
        studentId: 's1',
        progressPercent: i * 10,
        revision: 500 + i,
        dedupeKey,
      });
    }
    flushClassroomProgressEvents();
    expect(received).toHaveLength(1);
    expect(received[0].payload).toMatchObject({ progressPercent: 100, revision: 510, dedupeKey });
  });

  it('超过 8 KB 的进度载荷被拒绝并告警，不进入总线', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await publishClassroomEvent(CLASSROOM_EVENTS.STUDENT_PROGRESS_UPDATED, {
        lessonId: 'L1',
        studentId: 's1',
        revision: 900,
        dedupeKey: `${dedupeKey}:big`,
        // 撑爆 8 KB 上限
        blob: 'x'.repeat(MAX_PROGRESS_EVENT_BYTES + 1),
      });
      flushClassroomProgressEvents();
      expect(received).toHaveLength(0);
      expect(warn.mock.calls.some((call) => String(call[0]).includes('超过'))).toBe(true);
    } finally {
      warn.mockRestore();
    }
  });
});
