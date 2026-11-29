/**
 * 页面归属模型双向兼容矩阵（PR-A / C5）。
 *
 * 两类断言：
 * 1. 旧数据：新实现必须与 PR-A 之前的实现逐条一致（含无环节上下文的边界）；
 * 2. 新数据：旧读端读新数据只会退化为「全环节可见」，不崩溃、不丢页。
 */
import { describe, it, expect } from 'vitest';
import {
  copyPageBinding,
  filterCurrentPageElements,
  getSegmentVisiblePages,
  isElementVisibleOnPage,
  isPageVisibleInSegment,
  planDeleteSegmentPage,
  writePageBinding,
  type WhiteboardElementLike,
  type WhiteboardPageItem,
} from '../utils/pagination-utils';
import { getPagesForSegment } from '../../classroom/get-pages-for-segment';
import { isVisibleElementType } from '../core/element-capabilities';
import { resolveInitialPageIndex } from '../core/view-model';

/** PR-A 之前的页面可见性实现，作为兼容基线。 */
function legacyPageVisible(
  page: { segmentId?: string | null; excludedSegmentIds?: readonly string[] | null },
  activeSegmentId?: string | null,
): boolean {
  if (!activeSegmentId) return true;
  if (page.excludedSegmentIds?.includes(activeSegmentId)) return false;
  return !page.segmentId || page.segmentId === activeSegmentId;
}

/** PR-A 之前的元素可见性实现，作为兼容基线。 */
function legacyElementVisible(
  el: WhiteboardElementLike,
  page: WhiteboardPageItem | undefined,
  pageIndex: number,
  activeSegmentId?: string | null,
): boolean {
  if (!isVisibleElementType(el.type)) return false;
  try {
    const data = JSON.parse(el.data);
    const elPage = data.page ?? 0;
    const pageMatches = data.pageId && page?.id ? data.pageId === page.id : elPage === pageIndex;
    if (!pageMatches) return false;
    if (activeSegmentId && data.segmentId && data.segmentId !== activeSegmentId) return false;
    return true;
  } catch {
    return pageIndex === 0;
  }
}

const OLD_SHAPES: WhiteboardPageItem[] = [
  { id: 'bound-a', title: 'A 单绑页', order: 0, segmentId: 'a' },
  { id: 'bound-b', title: 'B 单绑页', order: 1, segmentId: 'b' },
  { id: 'shared', title: '旧共享页', order: 2 },
  { id: 'excluded-a', title: 'A 隐藏页', order: 3, excludedSegmentIds: ['a'] },
];

const CONTEXTS: Array<string | null | undefined> = [undefined, null, 'a', 'b', 'c'];

const el = (data: Record<string, unknown>, type = 'pen'): WhiteboardElementLike => ({
  id: `el-${JSON.stringify(data)}`,
  type,
  data: JSON.stringify(data),
});

describe('旧数据：新旧实现逐条对拍', () => {
  for (const ctx of CONTEXTS) {
    it(`context=${String(ctx)} 的页面可见性与旧实现一致`, () => {
      for (const page of OLD_SHAPES) {
        expect(isPageVisibleInSegment(page, ctx)).toBe(legacyPageVisible(page, ctx));
      }
      expect(getSegmentVisiblePages(OLD_SHAPES, ctx).map((page) => page.id)).toEqual(
        OLD_SHAPES.filter((page) => legacyPageVisible(page, ctx)).map((page) => page.id),
      );
    });
  }

  it('元素可见性与旧实现一致（单绑 / 旧共享页 / 隐藏页）', () => {
    const elements: WhiteboardElementLike[] = [
      el({ page: 0, segmentId: 'a' }),
      el({ page: 0, segmentId: 'b' }),
      el({ page: 0 }),
      el({ page: 1, pageId: 'bound-b', segmentId: 'b' }),
      { id: 'bad', type: 'pen', data: '{bad' },
      { id: 'meta', type: 'page_meta', data: '{}' },
    ];

    for (const [pageIndex, page] of OLD_SHAPES.entries()) {
      for (const ctx of CONTEXTS) {
        for (const element of elements) {
          expect(isElementVisibleOnPage(element, page, pageIndex, ctx)).toBe(
            legacyElementVisible(element, page, pageIndex, ctx),
          );
        }
      }
    }
  });

  it('filterCurrentPageElements 与旧实现一致', () => {
    const elements: WhiteboardElementLike[] = [
      el({ page: 2, segmentId: 'a' }),
      el({ page: 2, segmentId: 'b' }),
      el({ page: 2 }),
    ];
    for (const ctx of CONTEXTS) {
      expect(filterCurrentPageElements(elements, 2, OLD_SHAPES, ctx).map((item) => item.id)).toEqual(
        elements.filter((item) => legacyElementVisible(item, OLD_SHAPES[2], 2, ctx)).map((item) => item.id),
      );
    }
  });

  it('getPagesForSegment 的 targetPages 与默认分支在旧数据上结果不变', () => {
    const targeted = [{ id: 'a', targetPages: [0, 2, 3, 99] }];
    expect(getPagesForSegment(targeted[0], 0, OLD_SHAPES, targeted).map(({ globalIdx }) => globalIdx)).toEqual([0, 2]);

    const plain = [{ id: 'a' }, { id: 'b' }];
    expect(getPagesForSegment(plain[0], 0, OLD_SHAPES, plain).map(({ globalIdx }) => globalIdx)).toEqual([0, 2]);
    expect(getPagesForSegment(plain[1], 1, OLD_SHAPES, plain).map(({ globalIdx }) => globalIdx)).toEqual([1, 2, 3]);
  });

  it('resolveInitialPageIndex 在旧数据上结果不变', () => {
    expect(resolveInitialPageIndex({ pages: OLD_SHAPES, activeSegmentId: 'b' })).toBe(1);
    expect(resolveInitialPageIndex({ pages: OLD_SHAPES, activeSegmentId: 'c' })).toBe(0);
    expect(resolveInitialPageIndex({ pages: OLD_SHAPES, activeSegmentId: 'c', initialPage: 3 })).toBe(3);
  });
});

describe('新数据：旧读端降级与写入双写', () => {
  it('旧读端读显式多绑页：退化为全环节可见，不崩溃', () => {
    const multi: WhiteboardPageItem = { id: 'multi', title: '共用页', order: 0, segmentIds: ['a', 'b'] };
    for (const ctx of ['a', 'b', 'c']) {
      expect(legacyPageVisible(multi, ctx)).toBe(true);
    }
    expect(isPageVisibleInSegment(multi, 'c')).toBe(false);
  });

  it('单绑写入双写后，旧读端仍能按环节正确展示', () => {
    const page = writePageBinding({ id: 'p1', title: 'P1', order: 0 }, ['a']);
    expect(page.segmentId).toBe('a');
    expect(legacyPageVisible(page, 'a')).toBe(true);
    expect(legacyPageVisible(page, 'b')).toBe(false);
  });

  it('多绑与未分配写入不产生 legacy 镜像，避免旧读端误判为单绑', () => {
    const multi = writePageBinding({ id: 'p1', title: 'P1', order: 0 }, ['a', 'b']);
    expect(multi.segmentId).toBeUndefined();
    expect(legacyPageVisible(multi, 'c')).toBe(true);

    const none = writePageBinding({ id: 'p1', title: 'P1', order: 0 }, []);
    expect(none.segmentId).toBeUndefined();
    expect(isPageVisibleInSegment(none, 'a')).toBe(false);
  });

  it('复制绑定保持语义：单绑双写、多绑保持、未分配保持', () => {
    const source: WhiteboardPageItem = { id: 'p', title: 'P', order: 0, segmentIds: ['a', 'b'] };
    const copied = { ...copyPageBinding(source), id: 'copy', title: 'copy', order: 1 };
    expect(copied.segmentIds).toEqual(['a', 'b']);
    expect(getSegmentVisiblePages([copied], 'a').map((page) => page.id)).toEqual(['copy']);
    expect(getSegmentVisiblePages([copied], 'c')).toEqual([]);
  });

  it('多绑页 detach 后旧读端在保留环节仍可见', () => {
    const pages: WhiteboardPageItem[] = [
      { id: 'multi', title: '共用页', order: 0, segmentIds: ['a', 'b'] },
      { id: 'tail', title: '尾页', order: 1 },
    ];
    const plan = planDeleteSegmentPage(pages, 0, 'a');
    expect(plan.action).toBe('detach');
    const detached = plan.nextPages[0];
    expect(legacyPageVisible(detached, 'b')).toBe(true);
    expect(legacyPageVisible(detached, 'a')).toBe(false);
  });
});
