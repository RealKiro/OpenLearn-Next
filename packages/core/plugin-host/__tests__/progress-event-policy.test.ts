import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assertProgressSubscription,
  createProgressCallbackRateLimiter,
  isProgressEventType,
  MAX_PROGRESS_CALLBACKS_PER_SECOND,
  PROGRESS_EVENT_TYPES,
  ProgressSubscriptionDeniedError,
} from '../progress-event-policy.js';

const manifestWith = (extra: { capabilitiesProposed?: string[]; subscribes?: string[] }) => ({
  id: 'ext-demo',
  ...extra,
});

describe('progress-event-policy', () => {
  afterEach(() => vi.restoreAllMocks());

  it('只把进度事件当作受控类型，其它事件不进入白名单', () => {
    expect(PROGRESS_EVENT_TYPES).toEqual(['activity.progress_updated', 'student.progress_updated']);
    expect(isProgressEventType('lesson.created')).toBe(false);
    expect(isProgressEventType('quiz.answered')).toBe(false);
  });

  it('非进度事件一律放行（存量插件行为不变）', () => {
    expect(() => assertProgressSubscription('ext-demo', undefined, 'lesson.created')).not.toThrow();
    expect(() => assertProgressSubscription('ext-demo', null, 'quiz.answered')).not.toThrow();
  });

  it('缺 progress:read 能力 → missing-capability', () => {
    expect(() =>
      assertProgressSubscription(
        'ext-demo',
        manifestWith({ subscribes: ['student.progress_updated'] }),
        'student.progress_updated',
      ),
    ).toThrowError(ProgressSubscriptionDeniedError);

    try {
      assertProgressSubscription(
        'ext-demo',
        manifestWith({ subscribes: ['student.progress_updated'] }),
        'student.progress_updated',
      );
    } catch (error) {
      expect(error).toMatchObject({ code: 'PROGRESS_SUBSCRIPTION_DENIED', reason: 'missing-capability' });
    }
  });

  it('有能力但未在 subscribes 声明 → not-declared', () => {
    try {
      assertProgressSubscription(
        'ext-demo',
        manifestWith({ capabilitiesProposed: ['progress:read'] }),
        'activity.progress_updated',
      );
    } catch (error) {
      expect(error).toMatchObject({ code: 'PROGRESS_SUBSCRIPTION_DENIED', reason: 'not-declared' });
    }
  });

  it('能力 + 白名单同时满足才放行', () => {
    expect(() =>
      assertProgressSubscription(
        'ext-demo',
        manifestWith({
          capabilitiesProposed: ['progress:read'],
          subscribes: ['activity.progress_updated', 'student.progress_updated'],
        }),
        'activity.progress_updated',
      ),
    ).not.toThrow();
  });

  it('回调限流：每秒 50 次放行，第 51 次丢弃且每秒只告警一次', () => {
    let now = 1_000_000;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const allow = createProgressCallbackRateLimiter('ext-demo', MAX_PROGRESS_CALLBACKS_PER_SECOND, () => now);

    for (let i = 0; i < MAX_PROGRESS_CALLBACKS_PER_SECOND; i += 1) {
      expect(allow('student.progress_updated')).toBe(true);
    }
    expect(allow('student.progress_updated')).toBe(false);
    expect(allow('student.progress_updated')).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('50 次/秒');

    // 下一个窗口恢复
    now += 1000;
    expect(allow('student.progress_updated')).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
