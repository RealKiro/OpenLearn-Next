/**
 * 白板元素级的撤销历史（IKZ57Y）。
 *
 * 此前白板**没有任何元素级撤销**：属性侧栏里那个 `propertyUndoStack` 只覆盖
 * 「改属性」这一条路径，删除走的还是弹窗确认，并且弹窗里明写着「该操作不可撤销」。
 * 于是「误删」与「误移」都只能靠用户自己小心 —— 这正是 issue 里
 * 「不可控 + 不可恢复」的根因。
 *
 * 本模块只描述「发生了什么」以及「怎么翻回去」，具体的 IO（调用 REST / 命令总线）
 * 留给白板组件。这样历史栈可以纯函数单测，UI 层也不会被持久化细节绑死。
 */

/** 撤销栈条目。 */
export type ElementHistoryEntry =
  | {
      kind: 'delete';
      /** 被删除的元素 id。 */
      elementId: string;
      /** 元素类型（重新落库时需要）。 */
      elementType: string;
      /** 元素原始数据（JSON 字符串，原样回填即可恢复内容与位置）。 */
      elementData: string;
      /** 展示给用户的动作描述。 */
      label: string;
    }
  | {
      kind: 'move';
      /** 被移动的元素 id。 */
      elementId: string;
      /** 移动前的画布坐标。 */
      from: { x: number; y: number };
      /** 移动后的画布坐标。 */
      to: { x: number; y: number };
      /** 移动来源：拖拽或方向键微调（连续微调会合并成一步撤销）。 */
      source?: 'drag' | 'nudge';
      /** 展示给用户的动作描述。 */
      label: string;
    };

/** 撤销栈默认容量。 */
export const ELEMENT_HISTORY_LIMIT = 50;

/** 新建一个空的历史栈。 */
export function createElementHistory(): ElementHistoryEntry[] {
  return [];
}

/**
 * 压入一条历史。
 *
 * 栈顶是「最近一次」——撤销时先弹栈顶。
 */
export function pushElementHistory(
  entries: ElementHistoryEntry[],
  entry: ElementHistoryEntry,
  limit = ELEMENT_HISTORY_LIMIT,
): ElementHistoryEntry[] {
  const next = [...entries, entry];
  return next.length > limit ? next.slice(next.length - limit) : next;
}

/**
 * 弹出栈顶条目（撤销）。
 *
 * 返回新的栈与被弹出的条目；栈空时 `entry` 为 `null`。
 */
export function popElementHistory(entries: ElementHistoryEntry[]): {
  entries: ElementHistoryEntry[];
  entry: ElementHistoryEntry | null;
} {
  if (entries.length === 0) return { entries, entry: null };
  return { entries: entries.slice(0, -1), entry: entries[entries.length - 1] };
}

/** 是否还有可撤销的操作。 */
export function canUndoElementHistory(entries: ElementHistoryEntry[]): boolean {
  return entries.length > 0;
}

/**
 * 生成一条「移动」历史。
 *
 * 位置没变（亚像素抖动）时不产生历史，避免栈里堆满无意义的撤销步骤。
 */
export function createMoveHistoryEntry(params: {
  elementId: string;
  from: { x: number; y: number };
  to: { x: number; y: number };
  source?: 'drag' | 'nudge';
  label?: string;
}): ElementHistoryEntry | null {
  const { elementId, from, to } = params;
  if (!Number.isFinite(from?.x) || !Number.isFinite(from?.y)) return null;
  if (!Number.isFinite(to?.x) || !Number.isFinite(to?.y)) return null;
  if (Math.abs(from.x - to.x) < 0.5 && Math.abs(from.y - to.y) < 0.5) return null;
  return {
    kind: 'move',
    elementId,
    from: { x: from.x, y: from.y },
    to: { x: to.x, y: to.y },
    source: params.source,
    label: params.label ?? '移动',
  };
}

/**
 * 压入一条「移动」历史。
 *
 * 连续的方向键微调会合并成一步撤销（保留最初的 from，只更新 to）——
 * 否则按五次方向键就要按五次撤销才能回到原位。
 */
export function pushMoveHistory(
  entries: ElementHistoryEntry[],
  entry: ElementHistoryEntry,
  limit = ELEMENT_HISTORY_LIMIT,
): ElementHistoryEntry[] {
  if (entry.kind !== 'move') return pushElementHistory(entries, entry, limit);
  const last = entries[entries.length - 1];
  if (
    last &&
    last.kind === 'move' &&
    last.elementId === entry.elementId &&
    last.source === 'nudge' &&
    entry.source === 'nudge'
  ) {
    const merged: ElementHistoryEntry = { ...last, to: entry.to };
    return [...entries.slice(0, -1), merged];
  }
  return pushElementHistory(entries, entry, limit);
}

/**
 * 生成一条「删除」历史。
 *
 * `elementData` 必须是元素的原始 JSON 字符串 —— 撤销时原样回填，
 * 才能完整恢复内容与位置（issue 验收标准：「误删后一次撤销可完整恢复文字对象及其内容」）。
 */
export function createDeleteHistoryEntry(params: {
  elementId: string;
  elementType: string;
  elementData: string;
  label?: string;
}): ElementHistoryEntry {
  return {
    kind: 'delete',
    elementId: params.elementId,
    elementType: params.elementType,
    elementData: params.elementData,
    label: params.label ?? '删除',
  };
}
