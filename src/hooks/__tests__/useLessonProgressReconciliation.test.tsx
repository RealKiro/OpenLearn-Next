import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { LESSON_PROGRESS_RECONCILE_MS, useLessonProgressReconciliation } from '../useLessonProgressReconciliation';

/** jsdom 的 visibilityState 是 getter，只能通过 defineProperty 覆写。 */
function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('useLessonProgressReconciliation', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setVisibility('visible');
  });

  afterEach(() => {
    vi.useRealTimers();
    setVisibility('visible');
  });

  it('按 15 秒间隔整表对账，且不会因回调换引用而重置定时器', () => {
    const reconcile = vi.fn();
    const { rerender } = renderHook(() =>
      useLessonProgressReconciliation({ classId: 'c1', lessonId: 'l1', reconcile }),
    );

    // 父组件重渲染：每次传入新的函数引用（真实调用方的常态）
    rerender();
    rerender();

    act(() => {
      vi.advanceTimersByTime(LESSON_PROGRESS_RECONCILE_MS);
    });
    expect(reconcile).toHaveBeenCalledTimes(1);
    expect(reconcile).toHaveBeenCalledWith('c1', 'l1');
  });

  it('页面隐藏时跳过对账', () => {
    const reconcile = vi.fn();
    renderHook(() => useLessonProgressReconciliation({ classId: 'c1', lessonId: 'l1', reconcile }));

    act(() => {
      setVisibility('hidden');
      vi.advanceTimersByTime(LESSON_PROGRESS_RECONCILE_MS * 2);
    });
    expect(reconcile).not.toHaveBeenCalled();
  });

  it('回到前台立即补拉一次', () => {
    const reconcile = vi.fn();
    renderHook(() => useLessonProgressReconciliation({ classId: 'c1', lessonId: 'l1', reconcile }));

    act(() => {
      setVisibility('hidden');
    });
    act(() => {
      setVisibility('visible');
    });
    expect(reconcile).toHaveBeenCalledTimes(1);
  });

  it('未选班级或课节时不计时', () => {
    const reconcile = vi.fn();
    renderHook(() => useLessonProgressReconciliation({ classId: null, lessonId: 'l1', reconcile }));
    act(() => {
      vi.advanceTimersByTime(LESSON_PROGRESS_RECONCILE_MS * 2);
    });
    expect(reconcile).not.toHaveBeenCalled();
  });
});
