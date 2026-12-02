/**
 * 进度事件的 1 秒窗口合并（契约 §4.5）。
 *
 * 学生拖一次滑块可能在上报路径连发十几次，每次都发一条事件既浪费总线带宽，
 * 也让插件侧不得不在 handler 里自己做去抖。这里按 `dedupeKey` 在窗口内合并成一条，
 * 向订阅方承诺的是**最终一致**而不是逐次必达。
 *
 * 合并规则：
 * - 同键只保留**版本号最大**的那条载荷（不是「最后到达」）—— 乱序到达时如果留下
 *   旧状态却挂上新 revision，会破坏「revision ↔ 状态」的对应关系，插件按 revision
 *   丢弃旧值的策略就会把真值丢掉。
 * - `revision` 取窗口内最大值。
 * - 窗口从**第一条**到达时开始计时，不因后续提交而延长（否则持续上报会永不投递）。
 */

export interface CoalescedEventPayload {
  revision?: number;
  dedupeKey?: string;
  occurredAt?: number;
  [key: string]: unknown;
}

export interface CoalescedEventOptions {
  source?: string;
  correlationId?: string;
}

export type CoalescedEventSink = (type: string, payload: CoalescedEventPayload, options: CoalescedEventOptions) => void;

interface PendingEntry {
  type: string;
  payload: CoalescedEventPayload;
  options: CoalescedEventOptions;
  timer: ReturnType<typeof setTimeout>;
}

/** 默认合并窗口：1 秒（契约 §4.5）。 */
export const DEFAULT_PROGRESS_COALESCE_WINDOW_MS = 1000;

export class ProgressEventCoalescer {
  private readonly pending = new Map<string, PendingEntry>();

  constructor(
    private readonly sink: CoalescedEventSink,
    private readonly windowMs: number = DEFAULT_PROGRESS_COALESCE_WINDOW_MS,
  ) {}

  /**
   * 提交一条可合并事件。窗口内同键再次提交只覆盖载荷，不重开计时器。
   *
   * `dedupeKey` 为空时无法合并，直接投递（`flush` 语义等价于立即发布）。
   */
  submit(type: string, payload: CoalescedEventPayload, options: CoalescedEventOptions = {}): void {
    const key = typeof payload?.dedupeKey === 'string' ? payload.dedupeKey : '';
    if (!key) {
      this.sink(type, payload, options);
      return;
    }

    const existing = this.pending.get(key);
    if (existing) {
      // 只接受版本号不低于当前待发载荷的更新，避免旧值覆盖新值
      const incomingRevision = normalizeRevision(payload.revision);
      const pendingRevision = normalizeRevision(existing.payload.revision);
      if (incomingRevision >= pendingRevision) {
        existing.payload = { ...payload, revision: incomingRevision };
        existing.options = options;
        existing.type = type;
      }
      return;
    }

    const timer = setTimeout(() => this.flushKey(key), this.windowMs);
    // 不因为一个待合并事件而拖住进程退出
    (timer as { unref?: () => void }).unref?.();
    this.pending.set(key, {
      type,
      payload: { ...payload, revision: normalizeRevision(payload.revision) },
      options,
      timer,
    });
  }

  /** 立即投递所有待合并事件，用于测试与进程关停。 */
  flushAll(): void {
    for (const key of [...this.pending.keys()]) this.flushKey(key);
  }

  /** 当前待合并事件数（测试断言用）。 */
  pendingCount(): number {
    return this.pending.size;
  }

  private flushKey(key: string): void {
    const entry = this.pending.get(key);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pending.delete(key);
    try {
      this.sink(entry.type, entry.payload, entry.options);
    } catch (error) {
      console.error(`[progress-event-coalescer] Failed to publish ${entry.type}:`, error);
    }
  }
}

function normalizeRevision(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) && num > 0 ? num : 0;
}
