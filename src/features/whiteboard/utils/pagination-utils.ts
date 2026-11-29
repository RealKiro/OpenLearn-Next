/**
 * 白板分页与元素过滤纯逻辑工具函数
 *
 * 从 InteractiveWhiteboard.tsx 抽取，提供可测试、无副作用的纯计算逻辑，
 * 消除测试体自证式重复代码，确保环节（segment）隔离与切页逻辑被严格覆盖。
 */

import { isVisibleElementType } from '../core/element-capabilities';

/**
 * 页面与教学环节的绑定字段（读取兼容三种历史形态）。
 *
 * 判定优先级：`segmentIds`（含 `[]`）> `segmentId` > `excludedSegmentIds` > 缺省可见。
 */
export interface PageSegmentBinding {
  /**
   * 显式绑定环节（新模型，权威）。
   * - `['a', 'b']`：只在这两个环节可见；
   * - `[]`：未分配，任何环节都不可见（与字段缺省区分）；
   * - 缺省：所有环节可见（缺省即全挂，新环节自动继承）。
   */
  segmentIds?: readonly string[] | null;
  /** @deprecated 单环节绑定（!44），读取兼容；单绑写入时作为镜像字段保留。 */
  segmentId?: string | null;
  /**
   * @deprecated 共享页在这些环节的大纲中隐藏（#557），读取兼容。
   * 教师在某一环节删除共享页时只写入当前环节，不从 page_meta 摘掉这条记录，
   * 避免其它环节因共用全局下标而一起丢页。
   */
  excludedSegmentIds?: readonly string[] | null;
}

export interface WhiteboardPageItem extends PageSegmentBinding {
  id: string;
  title: string;
  order: number;
  segmentIds?: string[];
  excludedSegmentIds?: string[];
}

/** 环节选项：大纲绑定控件与删除确认文案共用的最小投影。 */
export interface WhiteboardSegmentOption {
  id: string;
  title: string;
}

export const DEFAULT_WHITEBOARD_PAGES: WhiteboardPageItem[] = [
  { id: 'page-0', title: 'P1 · 引入导入', order: 0 },
  { id: 'page-1', title: 'P2 · 核心讲解', order: 1 },
  { id: 'page-2', title: 'P3 · 互动练习', order: 2 },
];

export interface WhiteboardElementLike {
  id: string;
  type: string;
  data: string;
}

/**
 * 判断元素是否属于指定页面
 */
export function belongsToPage(el: WhiteboardElementLike, targetPage: number, pages: WhiteboardPageItem[]): boolean {
  if (!isVisibleElementType(el.type)) return false;
  try {
    const data = JSON.parse(el.data);
    const elPage = data.page ?? 0;
    const currentObj = pages[targetPage];
    return data.pageId && currentObj?.id ? data.pageId === currentObj.id : elPage === targetPage;
  } catch {
    return targetPage === 0;
  }
}

/** 页作用域：不改变存储形态，只把三种历史绑定收敛成统一语义。 */
export type PageScope = { kind: 'all' } | { kind: 'none' } | { kind: 'segments'; ids: string[] };

function normalizeSegmentIds(ids: readonly string[]): string[] {
  return [...new Set(ids.filter((id) => typeof id === 'string' && id.length > 0))];
}

/**
 * 解析页面的环节作用域。
 * `all` 表示缺省全挂（含被 `excludedSegmentIds` 部分隐藏的旧共享页）。
 */
export function resolvePageScope(page: PageSegmentBinding): PageScope {
  if (page.segmentIds != null) {
    const ids = normalizeSegmentIds(page.segmentIds);
    return ids.length > 0 ? { kind: 'segments', ids } : { kind: 'none' };
  }
  if (page.segmentId) return { kind: 'segments', ids: [page.segmentId] };
  return { kind: 'all' };
}

/** 显式多绑页：页内容在多个环节共享（元素级 segmentId 不再参与可见性过滤）。 */
export function isSharedPage(page: PageSegmentBinding): boolean {
  const scope = resolvePageScope(page);
  return scope.kind === 'segments' && scope.ids.length > 1;
}

/** 写入页面时使用的绑定字段（与 `WhiteboardPageItem` 的结构兼容）。 */
export type PageBindingFields = {
  segmentIds?: string[];
  segmentId?: string;
  excludedSegmentIds?: string[];
};

/**
 * 写入显式绑定。单绑同时保留 legacy `segmentId` 镜像，
 * 让旧客户端与回滚后的旧代码仍能按环节正确展示。
 */
export function writePageBinding(page: WhiteboardPageItem, segmentIds: readonly string[]): WhiteboardPageItem {
  const ids = normalizeSegmentIds(segmentIds);
  const next: WhiteboardPageItem = { ...page, segmentIds: ids };
  delete next.segmentId;
  delete next.excludedSegmentIds;
  if (ids.length === 1) next.segmentId = ids[0];
  return next;
}

/** 复制页面时的绑定字段（原样继承，含历史形态）。 */
export function copyPageBinding(source: PageSegmentBinding): PageBindingFields {
  const fields: PageBindingFields = {};
  if (source.segmentIds != null) fields.segmentIds = [...source.segmentIds];
  if (source.segmentId) fields.segmentId = source.segmentId;
  if (source.excludedSegmentIds?.length) fields.excludedSegmentIds = [...source.excludedSegmentIds];
  return fields;
}

/** 显式 `segmentIds: []`：页面存在，但未分配到任何环节（大纲里置顶提示）。 */
export function isUnassignedPage(page: PageSegmentBinding): boolean {
  return resolvePageScope(page).kind === 'none';
}

/**
 * 绑定控件里「当前生效的环节集合」。
 *
 * 缺省全挂的页面按全部环节展示（扣除历史 `excludedSegmentIds`），
 * 让教师看到的勾选状态与画布实际可见性一致；显式绑定直接返回 `segmentIds`。
 */
export function resolveEditableSegmentIds(page: PageSegmentBinding, allSegmentIds: readonly string[]): string[] {
  const all = normalizeSegmentIds(allSegmentIds);
  const scope = resolvePageScope(page);
  if (scope.kind === 'segments') return all.filter((id) => scope.ids.includes(id));
  if (scope.kind === 'none') return [];
  const excluded = new Set(page.excludedSegmentIds ?? []);
  return all.filter((id) => !excluded.has(id));
}

/**
 * 在大纲里勾选 / 取消一个环节的页面归属。
 *
 * - 缺省全挂页：首次变更会物化为显式 `segmentIds`（之后新增环节不再自动继承）；
 * - 取消到空集合时保留 `segmentIds: []`（未分配），页面与内容都不删除；
 * - 单绑仍由 `writePageBinding` 双写 legacy `segmentId`。
 */
export function togglePageSegmentBinding(
  page: WhiteboardPageItem,
  segmentId: string,
  allSegmentIds: readonly string[],
): WhiteboardPageItem {
  const all = normalizeSegmentIds(allSegmentIds);
  if (!all.includes(segmentId)) return page;
  const current = resolveEditableSegmentIds(page, all);
  const next = current.includes(segmentId) ? current.filter((id) => id !== segmentId) : [...current, segmentId];
  return writePageBinding(
    page,
    all.filter((id) => next.includes(id)),
  );
}

export interface PageDeleteDialog {
  title: string;
  message: string;
}

/**
 * 删除页面的确认文案（按 `planDeleteSegmentPage` 的动作生成）。
 *
 * 共享页 / 多绑页最容易误删：确认框必须列出真正受影响的环节标题，
 * 让教师看到「只从本环节移除」与「从全部环节删除」的区别。
 */
export function buildPageDeleteDialog(
  plan: SegmentPageDeletePlan,
  page: WhiteboardPageItem,
  segments: readonly WhiteboardSegmentOption[],
  activeSegmentId: string | null | undefined,
  elementCount: number,
): PageDeleteDialog {
  const titleOf = (id: string) => segments.find((seg) => seg.id === id)?.title || id;
  const activeTitle = activeSegmentId ? titleOf(activeSegmentId) : '';
  const contentSuffix = elementCount > 0 ? `，页面内的 ${elementCount} 个组件/笔画也会一并清理` : '';

  if (plan.action === 'refuse') {
    if (plan.reason === 'last-page') return { title: '无法删除', message: '至少需要保留一个白板页面。' };
    if (plan.reason === 'already-excluded') {
      return { title: '无需重复操作', message: `页面「${page.title}」已在环节「${activeTitle}」隐藏。` };
    }
    return {
      title: '无法删除',
      message: `页面「${page.title}」属于其它环节，请在对应环节的大纲中删除。`,
    };
  }

  if (plan.action === 'detach') {
    // 旧共享页被物化时 `page.segmentIds` 尚未写入磁盘，按「全部环节扣除当前环节」列出保留面
    const remaining = resolveEditableSegmentIds(
      page,
      segments.map((seg) => seg.id),
    )
      .filter((id) => id !== activeSegmentId)
      .map(titleOf)
      .join('、');
    return {
      title: '从本环节移除此页',
      message: `页面「${page.title}」将只从环节「${activeTitle}」移除，仍保留在环节「${remaining || '（无其它环节）'}」；页面内容不会被删除。`,
    };
  }

  if (plan.action === 'exclude') {
    return {
      title: '从本环节隐藏此页',
      message: `页面「${page.title}」将在环节「${activeTitle}」隐藏，其它环节与该页内容不受影响。`,
    };
  }

  const explicit = page.segmentIds != null ? normalizeSegmentIds(page.segmentIds) : null;
  const affected = explicit
    ? explicit.map(titleOf)
    : page.segmentId
      ? [titleOf(page.segmentId)]
      : segments.filter((seg) => !(page.excludedSegmentIds ?? []).includes(seg.id)).map((seg) => seg.title);
  const scopeText = affected.length > 0 ? `（${affected.join('、')}）` : '';
  return {
    title: '确认删除白板页面',
    message: `页面「${page.title}」将从全部可见环节${scopeText}删除${contentSuffix}。确定删除吗？`,
  };
}

/**
 * 当前环节是否应展示这一页。
 * 未指定环节时展示全部；指定环节时以 `segmentIds` 为权威，
 * 否则按旧的单绑 / 共享页隐藏规则判定。
 */
export function isPageVisibleInSegment(page: PageSegmentBinding, activeSegmentId?: string | null): boolean {
  if (!activeSegmentId) return true;
  if (page.segmentIds != null) return page.segmentIds.includes(activeSegmentId);
  if (page.excludedSegmentIds?.includes(activeSegmentId)) return false;
  return !page.segmentId || page.segmentId === activeSegmentId;
}

/**
 * 过滤出当前活跃教学环节 (activeSegmentId) 应展示的页面列表
 * 若未指定 activeSegmentId，返回全量 pages；
 * 若指定 activeSegmentId，返回未绑定环节（通用页）或 segmentId 等于 activeSegmentId 的页面。
 */
export function getSegmentVisiblePages(
  pages: WhiteboardPageItem[],
  activeSegmentId?: string | null,
): WhiteboardPageItem[] {
  if (!activeSegmentId) return pages;
  return pages.filter((p) => isPageVisibleInSegment(p, activeSegmentId));
}

/** 元素已解析出的页面归属字段（画布进行中的笔迹也复用同一判定）。 */
export interface ElementPageFields {
  page?: number;
  pageId?: string | null;
  segmentId?: string | null;
}

/**
 * 已解析元素数据在当前页 + 当前环节下是否可见（单一事实源）。
 *
 * - 页面身份：有 `pageId` 时只认页面 `id`，否则回退全局下标；
 * - 环节隔离：显式多绑页（共用页）不再按元素级 `segmentId` 过滤，
 *   元素级 `segmentId` 降级为溯源；其余页面保持旧规则；
 * - 元素无 `segmentId`（历史通用内容）在任何页面形态下都可见。
 */
export function isElementDataVisibleOnPage(
  data: ElementPageFields,
  page: WhiteboardPageItem | undefined,
  pageIndex: number,
  activeSegmentId?: string | null,
): boolean {
  const elPage = typeof data.page === 'number' ? data.page : 0;
  if (data.pageId && page?.id) {
    if (data.pageId !== page.id) return false;
  } else if (elPage !== pageIndex) {
    return false;
  }
  if (activeSegmentId && data.segmentId && data.segmentId !== activeSegmentId) {
    return page ? isSharedPage(page) : false;
  }
  return true;
}

/**
 * 元素在当前页 + 当前环节下是否可见。
 * data 损坏时与历史行为一致：仅第 0 页可见。
 */
export function isElementVisibleOnPage(
  el: WhiteboardElementLike,
  page: WhiteboardPageItem | undefined,
  pageIndex: number,
  activeSegmentId?: string | null,
): boolean {
  if (!isVisibleElementType(el.type)) return false;
  const fields = readElementPageFields(el.data);
  if (fields.corrupt) return pageIndex === 0;
  return isElementDataVisibleOnPage(fields, page, pageIndex, activeSegmentId);
}

/**
 * 过滤出当前页 + 当前环节 (activeSegmentId) 下应渲染的画布元素
 * 保证跨环节元素隔离（MUT-M6 的直接防线）
 */
export function filterCurrentPageElements<T extends WhiteboardElementLike>(
  elements: T[],
  currentPage: number,
  pages: WhiteboardPageItem[],
  activeSegmentId?: string | null,
): T[] {
  const currentPageObj = pages[currentPage];
  if (activeSegmentId && currentPageObj && !isPageVisibleInSegment(currentPageObj, activeSegmentId)) {
    return [];
  }
  return elements.filter((el) => isElementVisibleOnPage(el, currentPageObj, currentPage, activeSegmentId));
}

/**
 * 创建新页面数据并返回新页面列表和新页面索引
 * 确保新建后切页到末尾（MUT-M1 的直接防线）
 */
export function createPageItem(
  pages: WhiteboardPageItem[],
  customTitle?: string,
  now = Date.now(),
  segmentId?: string | null,
): { newPages: WhiteboardPageItem[]; newIndex: number; newPage: WhiteboardPageItem } {
  const nextIdx = pages.length;
  const basePage: WhiteboardPageItem = {
    id: `page-${now}-${nextIdx}`,
    title: customTitle || `P${nextIdx + 1} · 备课页面`,
    order: nextIdx,
  };
  // 无环节上下文时不写绑定，保持「缺省即全挂」的通用页语义
  const newPage = segmentId ? writePageBinding(basePage, [segmentId]) : basePage;
  const newPages = [...pages, newPage];
  return { newPages, newIndex: nextIdx, newPage };
}

/**
 * 重命名页面
 */
export function renamePageItem(pages: WhiteboardPageItem[], idx: number, newTitle: string): WhiteboardPageItem[] {
  const trimmed = newTitle.trim();
  if (!trimmed) return pages;
  return pages.map((p, i) => (i === idx ? { ...p, title: trimmed } : p));
}

/**
 * 复制指定页面
 */
export function duplicatePageItem(
  pages: WhiteboardPageItem[],
  idx: number,
  now = Date.now(),
): { newPages: WhiteboardPageItem[]; newIndex: number; newPage: WhiteboardPageItem } | null {
  const targetPage = pages[idx];
  if (!targetPage) return null;
  const newIdx = idx + 1;
  const newPage: WhiteboardPageItem = {
    ...copyPageBinding(targetPage),
    id: `page-${now}-${newIdx}`,
    title: `${targetPage.title} (副本)`,
    order: newIdx,
  };
  const newPages = [
    ...pages.slice(0, newIdx),
    newPage,
    ...pages.slice(newIdx).map((p) => ({ ...p, order: p.order + 1 })),
  ];
  return { newPages, newIndex: newIdx, newPage };
}

/**
 * 移动页面（向左或向右）
 */
export function movePageItem(
  pages: WhiteboardPageItem[],
  idx: number,
  direction: 'left' | 'right',
): { newPages: WhiteboardPageItem[]; targetIndex: number } | null {
  const targetIdx = direction === 'left' ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= pages.length) return null;

  const nextPages = [...pages];
  const item = nextPages[idx];
  nextPages[idx] = nextPages[targetIdx];
  nextPages[targetIdx] = item;

  nextPages.forEach((p, i) => {
    p.order = i;
  });

  return { newPages: nextPages, targetIndex: targetIdx };
}

export type SegmentPageDeleteAction = 'remove' | 'exclude' | 'detach' | 'refuse';

export interface SegmentPageDeletePlan {
  action: SegmentPageDeleteAction;
  nextPages: WhiteboardPageItem[];
  /** 被移除或从当前环节隐藏的那一页；拒绝时为 null */
  targetPage: WhiteboardPageItem | null;
  targetIndex: number;
  reason?: 'missing' | 'other-segment' | 'last-page' | 'already-excluded';
}

/**
 * 规划「删除当前环节的一页」。
 *
 * 页面身份是 `pages[].id`（以及绑定字段），不是全局下标。
 * - 显式 `segmentIds` 为权威：多绑页只摘下当前环节（detach），页仍在其它环节存活；
 *   仅绑定当前环节或显式 `[]` 时按这一条记录删除。
 * - 已绑定其它环节（旧 segmentId / 新 segmentIds）：拒绝，避免下标串页。
 * - 无绑定的旧共享页：传入 `allSegmentIds` 时物化为「全部环节扣除当前环节」的显式绑定，
 *   不再写 `excludedSegmentIds`（!44/#557 隐藏机制下线）；宿主未提供环节清单时保留旧写入兜底。
 *   直接 splice 会挪动后续下标，其它环节大纲里的「第 N 页」会跟着消失。
 * - 未指定环节：保持旧行为，按这一条记录从全局列表删除。
 */
export function planDeleteSegmentPage(
  pages: readonly WhiteboardPageItem[],
  pageIndex: number,
  activeSegmentId?: string | null,
  allSegmentIds?: readonly string[] | null,
): SegmentPageDeletePlan {
  const targetPage = pages[pageIndex];
  if (!targetPage) {
    return { action: 'refuse', nextPages: [...pages], targetPage: null, targetIndex: pageIndex, reason: 'missing' };
  }

  const removeRecord = (): SegmentPageDeletePlan => {
    if (pages.length <= 1) {
      return {
        action: 'refuse',
        nextPages: [...pages],
        targetPage: null,
        targetIndex: pageIndex,
        reason: 'last-page',
      };
    }
    const nextPages = pages
      .filter((page) => page.id !== targetPage.id)
      .map((page, index) => ({ ...page, order: index }));
    return { action: 'remove', nextPages, targetPage, targetIndex: pageIndex };
  };

  if (targetPage.segmentIds != null) {
    // 显式 `[]`（未分配）不属于任何环节，删除即整条记录移除，不能以「属于其它环节」拒绝
    if (!activeSegmentId || targetPage.segmentIds.length === 0) return removeRecord();
    if (!targetPage.segmentIds.includes(activeSegmentId)) {
      return {
        action: 'refuse',
        nextPages: [...pages],
        targetPage: null,
        targetIndex: pageIndex,
        reason: 'other-segment',
      };
    }
    const remaining = targetPage.segmentIds.filter((id) => id !== activeSegmentId);
    if (remaining.length === 0) return removeRecord();
    const nextPages = pages.map((page, index) => (index === pageIndex ? writePageBinding(page, remaining) : page));
    return { action: 'detach', nextPages, targetPage, targetIndex: pageIndex };
  }

  if (activeSegmentId && targetPage.segmentId && targetPage.segmentId !== activeSegmentId) {
    return {
      action: 'refuse',
      nextPages: [...pages],
      targetPage: null,
      targetIndex: pageIndex,
      reason: 'other-segment',
    };
  }

  const sharedPage = !targetPage.segmentId;
  if (activeSegmentId && sharedPage) {
    const legacyExcluded = [...(targetPage.excludedSegmentIds ?? [])];
    if (legacyExcluded.includes(activeSegmentId)) {
      return {
        action: 'refuse',
        nextPages: [...pages],
        targetPage: null,
        targetIndex: pageIndex,
        reason: 'already-excluded',
      };
    }

    // 新写入口径：物化为显式多绑，取代 excludedSegmentIds 隐藏机制
    const all = normalizeSegmentIds(allSegmentIds ?? []);
    if (all.includes(activeSegmentId)) {
      const excluded = new Set(legacyExcluded);
      const remaining = all.filter((id) => id !== activeSegmentId && !excluded.has(id));
      if (remaining.length === 0) return removeRecord();
      const nextPages = pages.map((page, index) => (index === pageIndex ? writePageBinding(page, remaining) : page));
      return { action: 'detach', nextPages, targetPage, targetIndex: pageIndex };
    }

    // 兼容兜底：宿主未提供环节清单时无法物化，保留旧写入（内置宿主均已传 segments）
    legacyExcluded.push(activeSegmentId);
    const nextPages = pages.map((page, index) =>
      index === pageIndex ? { ...page, excludedSegmentIds: legacyExcluded } : page,
    );
    return { action: 'exclude', nextPages, targetPage, targetIndex: pageIndex };
  }

  return removeRecord();
}

function readElementPageFields(raw: string): {
  corrupt: boolean;
  segmentId: string | null;
  pageId?: string;
  page: number;
} {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { corrupt: true, segmentId: null, page: 0 };
    }
    const data = parsed as Record<string, unknown>;
    return {
      corrupt: false,
      segmentId: typeof data.segmentId === 'string' ? data.segmentId : null,
      pageId: typeof data.pageId === 'string' ? data.pageId : undefined,
      page: typeof data.page === 'number' ? data.page : 0,
    };
  } catch {
    return { corrupt: true, segmentId: null, page: 0 };
  }
}

/**
 * 选出真正属于这一页的元素（全局删除 / 整页复制）。
 *
 * 有 pageId 时只认页面 id，不再用全局下标把其它环节的「第 N 页」一起选中；
 * 元素级 segmentId 只是溯源，不再参与选择。取消挂载 / 隐藏共享页不删除元素。
 */
export function selectElementsOnPage<T extends WhiteboardElementLike>(
  elements: readonly T[],
  page: WhiteboardPageItem,
  pageIndex: number,
): T[] {
  return elements.filter((el) => {
    if (!isVisibleElementType(el.type)) return false;
    const fields = readElementPageFields(el.data);
    if (fields.corrupt) return pageIndex === 0;
    if (fields.pageId && page.id) return fields.pageId === page.id;
    return fields.page === pageIndex;
  });
}

/** 结构性页操作类型：删除某页 / 交换两页 / 在某下标插入新页 */
export type StructuralPageOp =
  | { type: 'remove'; removedIndex: number }
  | { type: 'swap'; from: number; to: number }
  | { type: 'insert'; atIndex: number };

export interface ElementPageRemap<T extends WhiteboardElementLike> {
  element: T;
  /** 元素新归属页的全局下标 */
  nextPage: number;
  /** 元素新归属页的 id（顺带回填 pageId，让存量元素获得稳定页面身份） */
  nextPageId: string;
}

/**
 * 规划结构性页操作之后，缺少 pageId 的存量元素的页下标重映射（IKW19P ①）。
 *
 * 页面身份的终局是 `pages[].id`（pageId），但历史笔迹/组件只落了全局下标 `data.page`：
 * 删页（remove）会让后续页整体前移、移页（swap）会让两页交换、复制页（insert）会让
 * 插入点之后的页整体后移——这些元素不跟随就会跨环节串页或成为孤儿。
 *
 * 规则：
 * - 已有 pageId 的元素身份稳定，跳过；
 * - data 损坏、或非可见图元的元素跳过（无法安全重映射）；
 * - 仅返回下标真正变化的元素，并顺带回填新页 id；
 * - 只做规划不落盘：由调用方经 onElementUpdate 增量写回（服务端为顶层键合并语义，
 *   笔迹 points 等其余字段不受影响）。
 */
export function planElementPageRemap<T extends WhiteboardElementLike>(
  elements: readonly T[],
  op: StructuralPageOp,
  pagesAfterOp: WhiteboardPageItem[],
): ElementPageRemap<T>[] {
  const remaps: ElementPageRemap<T>[] = [];
  for (const el of elements) {
    if (!isVisibleElementType(el.type)) continue;
    const fields = readElementPageFields(el.data);
    if (fields.corrupt || fields.pageId) continue;
    let nextPage: number;
    if (op.type === 'remove') {
      if (fields.page <= op.removedIndex) continue;
      nextPage = fields.page - 1;
    } else if (op.type === 'swap') {
      if (fields.page === op.from) nextPage = op.to;
      else if (fields.page === op.to) nextPage = op.from;
      else continue;
    } else {
      if (fields.page < op.atIndex) continue;
      nextPage = fields.page + 1;
    }
    const targetPage = pagesAfterOp[nextPage];
    if (!targetPage?.id) continue;
    remaps.push({ element: el, nextPage, nextPageId: targetPage.id });
  }
  return remaps;
}
