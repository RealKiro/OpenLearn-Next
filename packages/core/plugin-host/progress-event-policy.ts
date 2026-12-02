/**
 * 进度/成绩类事件的订阅策略（契约 §4.4 / §8）。
 *
 * 背景：`wrapEventBus` 此前对订阅**不做任何校验** —— 任何插件都能订阅
 * `student.progress_updated` 这类含逐生明细的事件，能力声明形同虚设。
 * 这里补上两道闸：
 *
 * 1. **白名单**：进度类事件必须同时在 manifest 里声明 `subscribes` 与 `progress:read`，
 *    否则 `PROGRESS_SUBSCRIPTION_DENIED`。只收紧进度/成绩类，其它事件保持历史行为，
 *    避免一次收紧打掉存量插件。
 * 2. **回调配额**：单插件对进度事件的回调 ≤ 50 次/秒（契约 §4.6），超限丢弃并告警，
 *    不影响宿主写路径（写库与 socket 投递都不经过这里）。
 */
import type { Manifest } from '../esm-loader/manifest-schema.js';

/** 受白名单约束的事件类型。新增进度/成绩类事件时同步这里。 */
export const PROGRESS_EVENT_TYPES: readonly string[] = ['activity.progress_updated', 'student.progress_updated'];

/** 订阅进度事件所需的能力（与只读服务同一颗原子能力，见 catalog.ts）。 */
export const PROGRESS_READ_CAPABILITY = 'progress:read';

/** 单插件每秒允许的进度事件回调次数（契约 §4.6）。 */
export const MAX_PROGRESS_CALLBACKS_PER_SECOND = 50;

/** 单条进度事件载荷上限：8 KB（契约 §4.6）。 */
export const MAX_PROGRESS_EVENT_BYTES = 8 * 1024;

export type ProgressSubscriptionDeniedReason = 'missing-capability' | 'not-declared';

/**
 * 订阅被拒。
 *
 * `code` 固定为 `PROGRESS_SUBSCRIPTION_DENIED`，与契约 §8 的约定一致 ——
 * 插件作者据此给出可操作的报错文案，而不是笼统的 "subscribe failed"。
 */
export class ProgressSubscriptionDeniedError extends Error {
  readonly code = 'PROGRESS_SUBSCRIPTION_DENIED';

  constructor(
    readonly pluginId: string,
    readonly eventType: string,
    readonly reason: ProgressSubscriptionDeniedReason,
  ) {
    super(
      reason === 'missing-capability'
        ? `插件 "${pluginId}" 订阅 "${eventType}" 需要 manifest.capabilitiesProposed 声明 "${PROGRESS_READ_CAPABILITY}"`
        : `插件 "${pluginId}" 订阅 "${eventType}" 需要 manifest.subscribes 显式声明该事件`,
    );
    this.name = 'ProgressSubscriptionDeniedError';
  }
}

export function isProgressEventType(eventType: string): boolean {
  return PROGRESS_EVENT_TYPES.includes(eventType);
}

/**
 * 校验一次进度事件订阅。
 *
 * 非进度事件直接放行；进度事件要求「能力 + 白名单」同时满足 —— 只声明能力不声明
 * 订阅、或只声明订阅没有能力，都不放行。
 */
export function assertProgressSubscription(
  pluginId: string,
  manifest: Pick<Manifest, 'capabilitiesProposed' | 'subscribes'> | null | undefined,
  eventType: string,
): void {
  if (!isProgressEventType(eventType)) return;
  const capabilities = manifest?.capabilitiesProposed ?? [];
  if (!capabilities.includes(PROGRESS_READ_CAPABILITY)) {
    throw new ProgressSubscriptionDeniedError(pluginId, eventType, 'missing-capability');
  }
  const subscribes = manifest?.subscribes ?? [];
  if (!subscribes.includes(eventType)) {
    throw new ProgressSubscriptionDeniedError(pluginId, eventType, 'not-declared');
  }
}

/**
 * 进度事件回调的滑动窗口限流（单插件维度）。
 *
 * 返回 `true` 表示放行。超限时按秒打一条告警（不是每丢弃一条打一条，避免日志风暴）。
 */
export function createProgressCallbackRateLimiter(
  pluginId: string,
  limitPerSecond: number = MAX_PROGRESS_CALLBACKS_PER_SECOND,
  now: () => number = Date.now,
): (eventType: string) => boolean {
  let windowStartedAt = 0;
  let countInWindow = 0;
  let warnedAt = -Infinity;

  return (eventType: string): boolean => {
    const current = now();
    if (current - windowStartedAt >= 1000) {
      windowStartedAt = current;
      countInWindow = 0;
    }
    countInWindow += 1;
    if (countInWindow <= limitPerSecond) return true;
    if (current - warnedAt >= 1000) {
      warnedAt = current;
      console.warn(
        `[Plugin:${pluginId}] 进度事件回调超过 ${limitPerSecond} 次/秒，后续事件已丢弃（${eventType}）。` +
          '请合并处理或改用 IProgressReadService 按 revision 对账。',
      );
    }
    return false;
  };
}
