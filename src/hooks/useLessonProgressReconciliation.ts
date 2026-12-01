/**
 * 课节级进度的低频对账（教师课堂）。
 *
 * 教师端的逐生课节进度有两条通路：
 * 1. Socket 增量：`student-progress-updated` 即时改写 store 里的百分比；
 * 2. 本 hook 的 15 秒对账：整表重拉一次，修正一切丢包/乱序/学生端直接改库造成的偏差。
 *
 * 之所以是「低频」而不是像随堂作答那样 3 秒：课节进度是状态而非消息，
 * 慢几秒不影响教学判断，但 50 人课堂的高频整表请求会实打实抬高服务端负载。
 * 页面隐藏时暂停（后台标签页不该继续占用请求），回到前台立刻补拉一次。
 */
import { useEffect, useRef } from 'react';

/** 对账间隔（毫秒）。 */
export const LESSON_PROGRESS_RECONCILE_MS = 15000;

export function useLessonProgressReconciliation(options: {
  classId: string | null | undefined;
  lessonId: string | null | undefined;
  reconcile: (classId: string, lessonId: string) => void | Promise<void>;
}): void {
  const { classId, lessonId, reconcile } = options;
  // 回调用 ref 承接：调用方通常传入每次渲染新建的函数，放进依赖会把定时器
  // 一直重置，15 秒的对账永远等不到触发。
  const reconcileRef = useRef(reconcile);
  useEffect(() => {
    reconcileRef.current = reconcile;
  }, [reconcile]);

  useEffect(() => {
    if (!classId || !lessonId) return;
    const run = () => {
      void reconcileRef.current(classId, lessonId);
    };
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      run();
    }, LESSON_PROGRESS_RECONCILE_MS);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') run();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [classId, lessonId]);
}
