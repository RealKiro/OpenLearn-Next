/**
 * 进度事件的单调版本号。
 *
 * 契约见 `docs/architecture/progress-plugin-extension-contract.md` §4.2：
 * `revision` 是服务端单调递增的版本号，订阅方按它丢弃乱序旧值。
 * 采用「毫秒时间戳 × 1000 + 同毫秒序号」，既能跨进程重启保持大致有序，
 * 也保证同一毫秒内连续上报不会得到相同版本号。
 */

let lastRevision = 0;

/** 取下一个单调递增版本号。 */
export function nextProgressRevision(nowMs: number = Date.now()): number {
  const candidate = Math.max(Math.floor(nowMs) * 1000, lastRevision + 1);
  lastRevision = candidate;
  return candidate;
}
