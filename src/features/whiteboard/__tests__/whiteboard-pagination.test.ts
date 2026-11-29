import { describe, it, expect } from 'vitest';
import {
  DEFAULT_WHITEBOARD_PAGES,
  WhiteboardPageItem,
  WhiteboardElementLike,
  createPageItem,
  renamePageItem,
  duplicatePageItem,
  movePageItem,
  belongsToPage,
  filterCurrentPageElements,
  getSegmentVisiblePages,
  isElementVisibleOnPage,
  isPageVisibleInSegment,
  isSharedPage,
  planDeleteSegmentPage,
  resolvePageScope,
  selectElementsOnPage,
  writePageBinding,
  planElementPageRemap,
} from '../utils/pagination-utils';

describe('Interactive Whiteboard Pagination System', () => {
  it('should provide standard default pages', () => {
    expect(DEFAULT_WHITEBOARD_PAGES).toBeDefined();
    expect(DEFAULT_WHITEBOARD_PAGES.length).toBe(3);
    expect(DEFAULT_WHITEBOARD_PAGES[0].title).toContain('P1');
    expect(DEFAULT_WHITEBOARD_PAGES[1].title).toContain('P2');
    expect(DEFAULT_WHITEBOARD_PAGES[2].title).toContain('P3');
  });

  describe('createPageItem (MUT-M1 回归锁)', () => {
    it('creates new page and returns correct next index for page jump', () => {
      const pages: WhiteboardPageItem[] = [...DEFAULT_WHITEBOARD_PAGES];
      const { newPages, newIndex, newPage } = createPageItem(pages, 'P4 · 自定义备课');

      expect(newPages.length).toBe(4);
      expect(newIndex).toBe(3); // MUT-M1: 必须跳转到新页面索引
      expect(newPage.title).toBe('P4 · 自定义备课');
      expect(newPage.order).toBe(3);
      expect(newPage.id).toMatch(/^page-\d+-3$/);
    });

    it('falls back to default title if custom title is omitted', () => {
      const { newPage, newIndex } = createPageItem(DEFAULT_WHITEBOARD_PAGES);
      expect(newIndex).toBe(3);
      expect(newPage.title).toBe('P4 · 备课页面');
      expect(newPage.segmentId).toBeUndefined();
    });

    it('attaches segmentId to newly created page when specified', () => {
      const { newPage } = createPageItem(DEFAULT_WHITEBOARD_PAGES, 'P4 · 探究活动', Date.now(), 'seg-explore');
      expect(newPage.segmentIds).toEqual(['seg-explore']);
      // 单绑双写：旧客户端 / 回滚版本仍按 segmentId 正确展示
      expect(newPage.segmentId).toBe('seg-explore');
      expect(newPage.title).toBe('P4 · 探究活动');
    });
  });

  describe('renamePageItem', () => {
    it('renames target page and trims whitespace', () => {
      const pages = renamePageItem(DEFAULT_WHITEBOARD_PAGES, 0, '  P1 · 课堂复习  ');
      expect(pages[0].title).toBe('P1 · 课堂复习');
      expect(pages[1].title).toBe('P2 · 核心讲解');
    });

    it('ignores empty new title and returns unmodified pages', () => {
      const pages = renamePageItem(DEFAULT_WHITEBOARD_PAGES, 0, '   ');
      expect(pages[0].title).toBe('P1 · 引入导入');
    });
  });

  describe('duplicatePageItem', () => {
    it('duplicates target page, appends 副本 and shifts following orders', () => {
      const pagesWithSegment: WhiteboardPageItem[] = [
        ...DEFAULT_WHITEBOARD_PAGES.slice(0, 1),
        { id: 'page-1', title: 'P2 · 核心讲解', order: 1, segmentId: 'seg-explore' },
        DEFAULT_WHITEBOARD_PAGES[2],
      ];
      const result = duplicatePageItem(pagesWithSegment, 1);
      expect(result).not.toBeNull();
      const { newPages, newIndex, newPage } = result!;

      expect(newPages.length).toBe(4);
      expect(newIndex).toBe(2);
      expect(newPage.title).toBe('P2 · 核心讲解 (副本)');
      expect(newPage.order).toBe(2);
      expect(newPage.segmentId).toBe('seg-explore');
      expect(newPages[3].title).toBe('P3 · 互动练习');
      expect(newPages[3].order).toBe(3);
    });

    it('copies explicit segmentIds when duplicating a shared page', () => {
      const pages: WhiteboardPageItem[] = [
        { id: 'shared', title: '共用页', order: 0, segmentIds: ['seg-a', 'seg-b'] },
        { id: 'tail', title: '尾页', order: 1 },
      ];
      const result = duplicatePageItem(pages, 0);
      expect(result).not.toBeNull();
      expect(result!.newPage.segmentIds).toEqual(['seg-a', 'seg-b']);
      // 多绑页不写 legacy 单绑镜像
      expect(result!.newPage.segmentId).toBeUndefined();
    });

    it('returns null if target index is invalid', () => {
      const result = duplicatePageItem(DEFAULT_WHITEBOARD_PAGES, 99);
      expect(result).toBeNull();
    });
  });

  describe('movePageItem', () => {
    it('swaps pages left and updates orders', () => {
      const result = movePageItem(DEFAULT_WHITEBOARD_PAGES, 1, 'left');
      expect(result).not.toBeNull();
      const { newPages, targetIndex } = result!;

      expect(targetIndex).toBe(0);
      expect(newPages[0].title).toContain('P2');
      expect(newPages[0].order).toBe(0);
      expect(newPages[1].title).toContain('P1');
      expect(newPages[1].order).toBe(1);
    });

    it('swaps pages right and updates orders', () => {
      const result = movePageItem(DEFAULT_WHITEBOARD_PAGES, 1, 'right');
      expect(result).not.toBeNull();
      const { newPages, targetIndex } = result!;

      expect(targetIndex).toBe(2);
      expect(newPages[1].title).toContain('P3');
      expect(newPages[2].title).toContain('P2');
    });

    it('returns null for out of boundary moves', () => {
      expect(movePageItem(DEFAULT_WHITEBOARD_PAGES, 0, 'left')).toBeNull();
      expect(movePageItem(DEFAULT_WHITEBOARD_PAGES, 2, 'right')).toBeNull();
    });
  });

  describe('belongsToPage & filterCurrentPageElements (MUT-M6 环节隔离回归锁)', () => {
    const testElements: WhiteboardElementLike[] = [
      { id: 'meta-1', type: 'page_meta', data: JSON.stringify({ pages: [] }) },
      { id: 'el-p0-seg1', type: 'quiz', data: JSON.stringify({ page: 0, segmentId: 'seg-1', question: 'Q1' }) },
      { id: 'el-p0-seg2', type: 'quiz', data: JSON.stringify({ page: 0, segmentId: 'seg-2', question: 'Q2' }) },
      { id: 'el-p0-noseg', type: 'pen', data: JSON.stringify({ page: 0, color: '#000000' }) },
      { id: 'el-p1-seg1', type: 'code-sandbox', data: JSON.stringify({ page: 1, segmentId: 'seg-1', code: 'x' }) },
      { id: 'el-pageId-match', type: 'quiz', data: JSON.stringify({ pageId: 'page-0', segmentId: 'seg-1' }) },
      { id: 'el-corrupt', type: 'pen', data: 'INVALID_JSON_DATA' },
    ];

    it('strictly isolates elements across segments when activeSegmentId is set (MUT-M6 防线)', () => {
      // 当前在第 0 页，且 activeSegmentId = 'seg-1'
      const visible = filterCurrentPageElements(testElements, 0, DEFAULT_WHITEBOARD_PAGES, 'seg-1');

      const visibleIds = visible.map((e) => e.id);
      // 必须包含：第 0 页且 seg-1 的元素，以及第 0 页无 segmentId 的通用元素，以及 pageId 匹配的元素
      expect(visibleIds).toContain('el-p0-seg1');
      expect(visibleIds).toContain('el-p0-noseg');
      expect(visibleIds).toContain('el-pageId-match');

      // 关键断言（MUT-M6）：第 0 页但属于 seg-2 的元素必须被严格隔离排除！
      expect(visibleIds).not.toContain('el-p0-seg2');

      // 其他页面的元素不得泄漏
      expect(visibleIds).not.toContain('el-p1-seg1');

      // page_meta 永远不可见
      expect(visibleIds).not.toContain('meta-1');
    });

    it('shows all elements of page when activeSegmentId is null or not provided', () => {
      const visible = filterCurrentPageElements(testElements, 0, DEFAULT_WHITEBOARD_PAGES, null);
      const visibleIds = visible.map((e) => e.id);

      expect(visibleIds).toContain('el-p0-seg1');
      expect(visibleIds).toContain('el-p0-seg2');
      expect(visibleIds).toContain('el-p0-noseg');
      expect(visibleIds).toContain('el-pageId-match');
      expect(visibleIds).not.toContain('el-p1-seg1');
    });

    it('safely handles corrupted JSON by falling back to page 0', () => {
      expect(belongsToPage({ id: 'bad', type: 'pen', data: '{bad' }, 0, DEFAULT_WHITEBOARD_PAGES)).toBe(true);
      expect(belongsToPage({ id: 'bad', type: 'pen', data: '{bad' }, 1, DEFAULT_WHITEBOARD_PAGES)).toBe(false);
    });
  });

  describe('getSegmentVisiblePages (Issue #402 大纲环节隔离)', () => {
    const multiSegmentPages: WhiteboardPageItem[] = [
      { id: 'page-intro', title: 'P1 · 课前导入', order: 0, segmentId: 'seg-intro' },
      { id: 'page-explore-1', title: 'P1 · 互动课件', order: 1, segmentId: 'seg-explore' },
      { id: 'page-explore-2', title: 'P2 · 作品提交', order: 2, segmentId: 'seg-explore' },
      { id: 'page-summary', title: 'P1 · 课后小结', order: 3, segmentId: 'seg-summary' },
      { id: 'page-global', title: '通用页面', order: 4 }, // 无 segmentId
    ];

    it('returns all pages when activeSegmentId is null or undefined', () => {
      expect(getSegmentVisiblePages(multiSegmentPages)).toHaveLength(5);
      expect(getSegmentVisiblePages(multiSegmentPages, null)).toHaveLength(5);
    });

    it('filters pages strictly matching activeSegmentId plus universal pages', () => {
      const explorePages = getSegmentVisiblePages(multiSegmentPages, 'seg-explore');
      const ids = explorePages.map((p) => p.id);
      expect(ids).toEqual(['page-explore-1', 'page-explore-2', 'page-global']);

      const introPages = getSegmentVisiblePages(multiSegmentPages, 'seg-intro');
      expect(introPages.map((p) => p.id)).toEqual(['page-intro', 'page-global']);

      const summaryPages = getSegmentVisiblePages(multiSegmentPages, 'seg-summary');
      expect(summaryPages.map((p) => p.id)).toEqual(['page-summary', 'page-global']);
    });

    it('returns only universal pages if a segment has no dedicated pages', () => {
      const emptySegPages = getSegmentVisiblePages(multiSegmentPages, 'seg-unknown');
      expect(emptySegPages.map((p) => p.id)).toEqual(['page-global']);
    });

    it('hides a shared page only from segments listed in excludedSegmentIds', () => {
      const pages: WhiteboardPageItem[] = [
        ...multiSegmentPages,
        { id: 'page-shared', title: '共享页', order: 5, excludedSegmentIds: ['seg-explore'] },
      ];
      expect(getSegmentVisiblePages(pages, 'seg-explore').map((p) => p.id)).not.toContain('page-shared');
      expect(getSegmentVisiblePages(pages, 'seg-intro').map((p) => p.id)).toContain('page-shared');
      expect(isPageVisibleInSegment(pages[pages.length - 1], 'seg-explore')).toBe(false);
    });

    it('finds initial segment page index correctly to prevent first-frame hopping', () => {
      const exploreIdx = multiSegmentPages.findIndex((p) => p.segmentId === 'seg-explore');
      expect(exploreIdx).toBe(1);

      const introIdx = multiSegmentPages.findIndex((p) => p.segmentId === 'seg-intro');
      expect(introIdx).toBe(0);

      const summaryIdx = multiSegmentPages.findIndex((p) => p.segmentId === 'seg-summary');
      expect(summaryIdx).toBe(3);
    });
  });

  describe('页面归属模型（segmentIds 权威，兼容三种历史形态）', () => {
    const pages: WhiteboardPageItem[] = [
      { id: 'multi', title: '多绑页', order: 0, segmentIds: ['seg-a', 'seg-b'] },
      { id: 'none', title: '未分配页', order: 1, segmentIds: [] },
      { id: 'legacy-bound', title: '旧单绑页', order: 2, segmentId: 'seg-b' },
      { id: 'legacy-shared', title: '旧共享页', order: 3 },
      { id: 'legacy-excluded', title: '旧隐藏页', order: 4, excludedSegmentIds: ['seg-a'] },
    ];

    it('segmentIds 决定可见性，优先级高于旧字段', () => {
      const multi = { ...pages[0], segmentId: 'seg-a', excludedSegmentIds: ['seg-b'] };
      expect(isPageVisibleInSegment(multi, 'seg-a')).toBe(true);
      expect(isPageVisibleInSegment(multi, 'seg-b')).toBe(true);
      expect(isPageVisibleInSegment(multi, 'seg-c')).toBe(false);
    });

    it('显式 [] 是未分配桶：任何环节都不可见，但无环节上下文可见', () => {
      expect(isPageVisibleInSegment(pages[1], 'seg-a')).toBe(false);
      expect(isPageVisibleInSegment(pages[1], 'seg-b')).toBe(false);
      expect(isPageVisibleInSegment(pages[1], null)).toBe(true);
      expect(getSegmentVisiblePages(pages, 'seg-a').map((p) => p.id)).toEqual(['multi', 'legacy-shared']);
    });

    it('旧共享页与旧隐藏页的语义保持不变', () => {
      expect(getSegmentVisiblePages(pages, 'seg-a').map((p) => p.id)).toEqual(['multi', 'legacy-shared']);
      expect(getSegmentVisiblePages(pages, 'seg-b').map((p) => p.id)).toEqual([
        'multi',
        'legacy-bound',
        'legacy-shared',
        'legacy-excluded',
      ]);
    });

    it('resolvePageScope 把三种形态收敛为 all / none / segments', () => {
      expect(resolvePageScope(pages[0])).toEqual({ kind: 'segments', ids: ['seg-a', 'seg-b'] });
      expect(resolvePageScope(pages[1])).toEqual({ kind: 'none' });
      expect(resolvePageScope(pages[2])).toEqual({ kind: 'segments', ids: ['seg-b'] });
      expect(resolvePageScope(pages[3])).toEqual({ kind: 'all' });
      expect(resolvePageScope(pages[4])).toEqual({ kind: 'all' });
    });

    it('isSharedPage 只认显式多绑，旧共享页不误判', () => {
      expect(isSharedPage(pages[0])).toBe(true);
      expect(isSharedPage(pages[1])).toBe(false);
      expect(isSharedPage(pages[2])).toBe(false);
      expect(isSharedPage(pages[3])).toBe(false);
    });

    it('writePageBinding 单绑双写、多绑只写新字段并清掉旧字段', () => {
      const single = writePageBinding(pages[3], ['seg-a']);
      expect(single.segmentIds).toEqual(['seg-a']);
      expect(single.segmentId).toBe('seg-a');

      const multi = writePageBinding(pages[4], ['seg-a', 'seg-b']);
      expect(multi.segmentIds).toEqual(['seg-a', 'seg-b']);
      expect(multi.segmentId).toBeUndefined();
      expect(multi.excludedSegmentIds).toBeUndefined();
    });
  });

  describe('isElementVisibleOnPage（元素可见性单一事实源）', () => {
    const singlePage: WhiteboardPageItem = { id: 'p-single', title: '单绑页', order: 0, segmentIds: ['seg-a'] };
    const sharedPage: WhiteboardPageItem = {
      id: 'p-shared',
      title: '共用页',
      order: 0,
      segmentIds: ['seg-a', 'seg-b'],
    };
    const el = (data: Record<string, unknown>, type = 'pen'): WhiteboardElementLike => ({
      id: `el-${JSON.stringify(data)}`,
      type,
      data: JSON.stringify(data),
    });

    it('单绑页保持旧规则：其它环节的元素被隔离', () => {
      const aEl = el({ page: 0, pageId: 'p-single', segmentId: 'seg-a' });
      const bEl = el({ page: 0, pageId: 'p-single', segmentId: 'seg-b' });
      expect(isElementVisibleOnPage(aEl, singlePage, 0, 'seg-a')).toBe(true);
      expect(isElementVisibleOnPage(bEl, singlePage, 0, 'seg-a')).toBe(false);
    });

    it('显式多绑页：元素级 segmentId 降级为溯源，A 的笔迹在 B 也可见', () => {
      const aEl = el({ page: 0, pageId: 'p-shared', segmentId: 'seg-a' });
      expect(isElementVisibleOnPage(aEl, sharedPage, 0, 'seg-a')).toBe(true);
      expect(isElementVisibleOnPage(aEl, sharedPage, 0, 'seg-b')).toBe(true);
      // 页本身不在该环节时，由 filterCurrentPageElements 的页级守卫整体隐藏
      expect(filterCurrentPageElements([aEl], 0, [sharedPage], 'seg-c')).toHaveLength(0);
    });

    it('旧共享页（缺省全挂）仍保持分层：A 的笔迹不在 B 显示', () => {
      const legacyShared: WhiteboardPageItem = { id: 'p-legacy', title: '旧共享页', order: 0 };
      const aEl = el({ page: 0, pageId: 'p-legacy', segmentId: 'seg-a' });
      expect(isElementVisibleOnPage(aEl, legacyShared, 0, 'seg-a')).toBe(true);
      expect(isElementVisibleOnPage(aEl, legacyShared, 0, 'seg-b')).toBe(false);
    });

    it('页面身份优先于下标，pageId 不匹配即不可见', () => {
      const otherPageEl = el({ page: 0, pageId: 'p-other', segmentId: 'seg-a' });
      expect(isElementVisibleOnPage(otherPageEl, singlePage, 0, 'seg-a')).toBe(false);
      const byIndex = el({ page: 0, segmentId: 'seg-a' });
      expect(isElementVisibleOnPage(byIndex, singlePage, 0, 'seg-a')).toBe(true);
      expect(isElementVisibleOnPage(byIndex, singlePage, 1, 'seg-a')).toBe(false);
    });

    it('非可见类型（page_meta）与损坏 data 的口径保持不变', () => {
      expect(isElementVisibleOnPage({ id: 'meta', type: 'page_meta', data: '{}' }, singlePage, 0, 'seg-a')).toBe(false);
      expect(isElementVisibleOnPage({ id: 'bad', type: 'pen', data: '{bad' }, singlePage, 0, 'seg-a')).toBe(true);
      expect(isElementVisibleOnPage({ id: 'bad', type: 'pen', data: '{bad' }, singlePage, 1, 'seg-a')).toBe(false);
    });

    it('filterCurrentPageElements 在多绑页上不再过滤元素 segmentId', () => {
      const elements = [
        el({ page: 0, pageId: 'p-shared', segmentId: 'seg-a' }),
        el({ page: 0, pageId: 'p-shared', segmentId: 'seg-b' }),
        el({ page: 1, pageId: 'p-other', segmentId: 'seg-a' }),
      ];
      expect(filterCurrentPageElements(elements, 0, [sharedPage], 'seg-b')).toHaveLength(2);
    });
  });

  describe('planDeleteSegmentPage (Issue #557 删除只作用于当前环节)', () => {
    const sharedPages: WhiteboardPageItem[] = [
      { id: 'page-n0', title: '第 1 页', order: 0 },
      { id: 'page-n1', title: '第 2 页', order: 1 },
    ];
    const sharedElements: WhiteboardElementLike[] = [
      { id: 'a-p1', type: 'text', data: JSON.stringify({ page: 1, segmentId: 'seg-a', text: 'A' }) },
      { id: 'b-p1', type: 'text', data: JSON.stringify({ page: 1, segmentId: 'seg-b', text: 'B' }) },
      { id: 'b-by-id', type: 'quiz', data: JSON.stringify({ page: 1, pageId: 'page-n1', segmentId: 'seg-b' }) },
      { id: 'shared-p1', type: 'pen', data: JSON.stringify({ page: 1, color: '#000' }) },
      { id: 'meta', type: 'page_meta', data: JSON.stringify({ pages: sharedPages }) },
    ];

    it('deleting page N in segment A keeps segment B outline pages and content', () => {
      const plan = planDeleteSegmentPage(sharedPages, 1, 'seg-a');
      expect(plan.action).toBe('exclude');
      expect(plan.nextPages.map((p) => p.id)).toEqual(['page-n0', 'page-n1']);
      expect(plan.nextPages[1].excludedSegmentIds).toEqual(['seg-a']);

      expect(getSegmentVisiblePages(plan.nextPages, 'seg-a').map((p) => p.id)).toEqual(['page-n0']);
      expect(getSegmentVisiblePages(plan.nextPages, 'seg-b').map((p) => p.id)).toEqual(['page-n0', 'page-n1']);

      // 隐藏共享页只改 page_meta，不删元素；全局删页才按页身份清理整页内容
      expect(selectElementsOnPage(sharedElements, plan.targetPage!, 1).map((el) => el.id)).toEqual([
        'a-p1',
        'b-p1',
        'b-by-id',
        'shared-p1',
      ]);
    });

    it('提供环节清单时，旧共享页物化为显式多绑而不是写 excludedSegmentIds', () => {
      const plan = planDeleteSegmentPage(sharedPages, 1, 'seg-a', ['seg-a', 'seg-b', 'seg-c']);
      expect(plan.action).toBe('detach');
      expect(plan.nextPages.map((p) => p.id)).toEqual(['page-n0', 'page-n1']);
      expect(plan.nextPages[1]).toMatchObject({ id: 'page-n1', segmentIds: ['seg-b', 'seg-c'] });
      expect(plan.nextPages[1]).not.toHaveProperty('excludedSegmentIds');
      expect(getSegmentVisiblePages(plan.nextPages, 'seg-a').map((p) => p.id)).toEqual(['page-n0']);
      expect(getSegmentVisiblePages(plan.nextPages, 'seg-c').map((p) => p.id)).toEqual(['page-n0', 'page-n1']);
    });

    it('物化时保留历史 excludedSegmentIds 的隐藏语义', () => {
      const pages: WhiteboardPageItem[] = [
        { id: 'p0', title: '共享页', order: 0, excludedSegmentIds: ['seg-b'] },
        { id: 'p1', title: '其它页', order: 1 },
      ];
      const plan = planDeleteSegmentPage(pages, 0, 'seg-a', ['seg-a', 'seg-b', 'seg-c']);
      expect(plan.action).toBe('detach');
      expect(plan.nextPages[0]).toMatchObject({ id: 'p0', segmentIds: ['seg-c'] });
      expect(plan.nextPages[0]).not.toHaveProperty('excludedSegmentIds');
    });

    it('物化后没有任何剩余环节时按整条记录删除', () => {
      const pages: WhiteboardPageItem[] = [
        { id: 'p0', title: '唯一环节页', order: 0 },
        { id: 'p1', title: '另一页', order: 1 },
      ];
      const plan = planDeleteSegmentPage(pages, 0, 'seg-a', ['seg-a']);
      expect(plan.action).toBe('remove');
      expect(plan.nextPages.map((p) => p.id)).toEqual(['p1']);
    });

    it('does not remove segment B pages when deleting a segment-owned page in segment A', () => {
      const pages: WhiteboardPageItem[] = [
        { id: 'a-0', title: 'A 第 1 页', order: 0, segmentId: 'seg-a' },
        { id: 'a-1', title: 'A 第 2 页', order: 1, segmentId: 'seg-a' },
        { id: 'b-0', title: 'B 第 1 页', order: 2, segmentId: 'seg-b' },
        { id: 'b-1', title: 'B 第 2 页', order: 3, segmentId: 'seg-b' },
      ];
      const elements: WhiteboardElementLike[] = [
        { id: 'a-body', type: 'text', data: JSON.stringify({ page: 0, pageId: 'a-0', segmentId: 'seg-a' }) },
        { id: 'b-same-index', type: 'text', data: JSON.stringify({ page: 0, pageId: 'b-0', segmentId: 'seg-b' }) },
        { id: 'b-page-number', type: 'quiz', data: JSON.stringify({ page: 0, segmentId: 'seg-b' }) },
      ];

      const plan = planDeleteSegmentPage(pages, 0, 'seg-a');
      expect(plan.action).toBe('remove');
      expect(plan.nextPages.map((p) => p.id)).toEqual(['a-1', 'b-0', 'b-1']);
      expect(getSegmentVisiblePages(plan.nextPages, 'seg-b').map((p) => p.id)).toEqual(['b-0', 'b-1']);

      const removed = selectElementsOnPage(elements, plan.targetPage!, 0).map((el) => el.id);
      // b-same-index 有 pageId 指向 b-0，不受影响；b-page-number 只落全局下标 0，
      // 属于被删的 a-0 这一页，随页删除（否则会变成孤儿元素）。
      expect(removed).toEqual(['a-body', 'b-page-number']);
    });

    it('refuses to delete a page bound to another segment', () => {
      const pages: WhiteboardPageItem[] = [
        { id: 'b-0', title: 'B', order: 0, segmentId: 'seg-b' },
        { id: 'a-0', title: 'A', order: 1, segmentId: 'seg-a' },
      ];
      const plan = planDeleteSegmentPage(pages, 0, 'seg-a');
      expect(plan.action).toBe('refuse');
      expect(plan.reason).toBe('other-segment');
      expect(plan.nextPages.map((p) => p.id)).toEqual(['b-0', 'a-0']);
    });

    it('多绑页删除只摘下当前环节，页与内容保留在其它环节', () => {
      const pages: WhiteboardPageItem[] = [
        { id: 'multi', title: '共用页', order: 0, segmentIds: ['seg-a', 'seg-b'] },
        { id: 'tail', title: '尾页', order: 1 },
      ];
      const plan = planDeleteSegmentPage(pages, 0, 'seg-a');
      expect(plan.action).toBe('detach');
      expect(plan.nextPages.map((p) => p.id)).toEqual(['multi', 'tail']);
      expect(plan.nextPages[0].segmentIds).toEqual(['seg-b']);
      // 只剩一个绑定时回填 legacy 镜像
      expect(plan.nextPages[0].segmentId).toBe('seg-b');
      expect(plan.nextPages[0].excludedSegmentIds).toBeUndefined();

      expect(getSegmentVisiblePages(plan.nextPages, 'seg-a').map((p) => p.id)).toEqual(['tail']);
      expect(getSegmentVisiblePages(plan.nextPages, 'seg-b').map((p) => p.id)).toEqual(['multi', 'tail']);
    });

    it('仅绑定当前环节的显式页按记录删除', () => {
      const pages: WhiteboardPageItem[] = [
        { id: 'own', title: '本环节页', order: 0, segmentIds: ['seg-a'] },
        { id: 'b', title: 'B 页', order: 1, segmentIds: ['seg-b'] },
      ];
      const plan = planDeleteSegmentPage(pages, 0, 'seg-a');
      expect(plan.action).toBe('remove');
      expect(plan.nextPages.map((p) => p.id)).toEqual(['b']);
    });

    it('未分配页（segmentIds: []）在指定环节下按记录删除，不会被误判为「属于其它环节」', () => {
      // PR-B：未分配页不属于任何环节，大纲里删除它就是删除这条记录；
      // 旧实现返回 refuse(other-segment)，让页面在「未分配」分组里永远删不掉。
      const pages: WhiteboardPageItem[] = [
        { id: 'none', title: '未分配', order: 0, segmentIds: [] },
        { id: 'tail', title: '尾页', order: 1 },
      ];
      const plan = planDeleteSegmentPage(pages, 0, 'seg-a');
      expect(plan.action).toBe('remove');
      expect(plan.nextPages.map((p) => p.id)).toEqual(['tail']);
      const globalPlan = planDeleteSegmentPage(pages, 0, null);
      expect(globalPlan.action).toBe('remove');
      expect(globalPlan.nextPages.map((p) => p.id)).toEqual(['tail']);
    });

    it('hides an excluded shared page from the current segment canvas only', () => {
      const pages: WhiteboardPageItem[] = [
        { id: 'page-n1', title: '第 2 页', order: 0, excludedSegmentIds: ['seg-a'] },
      ];
      const elements: WhiteboardElementLike[] = [
        { id: 'b-p1', type: 'text', data: JSON.stringify({ page: 0, segmentId: 'seg-b', text: 'B' }) },
      ];
      expect(filterCurrentPageElements(elements, 0, pages, 'seg-a')).toEqual([]);
      expect(filterCurrentPageElements(elements, 0, pages, 'seg-b').map((el) => el.id)).toEqual(['b-p1']);
    });
  });

  describe('planElementPageRemap (IKW19P ① 结构性页操作后的存量元素重映射)', () => {
    it('remove：删页后后续页缺 pageId 的元素下标整体前移并回填 pageId', () => {
      const nextPages: WhiteboardPageItem[] = [
        { id: 'b-0', title: 'B-1', order: 0, segmentId: 'seg-b' },
        { id: 'b-1', title: 'B-2', order: 1, segmentId: 'seg-b' },
      ];
      const elements: WhiteboardElementLike[] = [
        { id: 'pen-B1', type: 'pen', data: JSON.stringify({ page: 1, segmentId: 'seg-b' }) },
        { id: 'pen-B2', type: 'pen', data: JSON.stringify({ page: 2, segmentId: 'seg-b' }) },
      ];
      const remaps = planElementPageRemap(elements, { type: 'remove', removedIndex: 0 }, nextPages);
      expect(remaps).toEqual([
        { element: elements[0], nextPage: 0, nextPageId: 'b-0' },
        { element: elements[1], nextPage: 1, nextPageId: 'b-1' },
      ]);
    });

    it('remove：被删页上的元素与更前方的元素不参与重映射', () => {
      const pages: WhiteboardPageItem[] = [{ id: 'p1', title: 'P2', order: 0 }];
      const elements: WhiteboardElementLike[] = [
        { id: 'on-removed', type: 'pen', data: JSON.stringify({ page: 1 }) },
        { id: 'before', type: 'pen', data: JSON.stringify({ page: 0 }) },
      ];
      expect(planElementPageRemap(elements, { type: 'remove', removedIndex: 1 }, pages)).toEqual([]);
    });

    it('swap：被交换两页上的元素互换归属，其它页不动', () => {
      const pages: WhiteboardPageItem[] = [
        { id: 'b-1', title: 'B-2', order: 0, segmentId: 'seg-b' },
        { id: 'b-0', title: 'B-1', order: 1, segmentId: 'seg-b' },
      ];
      const elements: WhiteboardElementLike[] = [
        { id: 'pen-old-B1', type: 'pen', data: JSON.stringify({ page: 0 }) },
        { id: 'pen-old-B2', type: 'pen', data: JSON.stringify({ page: 1 }) },
        { id: 'pen-other', type: 'pen', data: JSON.stringify({ page: 2 }) },
      ];
      const remaps = planElementPageRemap(elements, { type: 'swap', from: 0, to: 1 }, pages);
      expect(remaps.map(({ element, nextPage }) => ({ id: element.id, nextPage }))).toEqual([
        { id: 'pen-old-B1', nextPage: 1 },
        { id: 'pen-old-B2', nextPage: 0 },
      ]);
    });

    it('insert：复制页插入点之后的元素下标整体后移，插入点之前不动', () => {
      const pages: WhiteboardPageItem[] = [
        { id: 'p0', title: 'P1', order: 0 },
        { id: 'p0-dup', title: 'P1 (副本)', order: 1 },
        { id: 'p1', title: 'P2', order: 2 },
      ];
      const elements: WhiteboardElementLike[] = [
        { id: 'on-source', type: 'pen', data: JSON.stringify({ page: 0 }) },
        { id: 'after-insert', type: 'pen', data: JSON.stringify({ page: 1 }) },
      ];
      const remaps = planElementPageRemap(elements, { type: 'insert', atIndex: 1 }, pages);
      expect(remaps).toEqual([{ element: elements[1], nextPage: 2, nextPageId: 'p1' }]);
    });

    it('已有 pageId 的元素身份稳定，不参与重映射', () => {
      const pages: WhiteboardPageItem[] = [
        { id: 'b-0', title: 'B-1', order: 0, segmentId: 'seg-b' },
        { id: 'b-1', title: 'B-2', order: 1, segmentId: 'seg-b' },
      ];
      const elements: WhiteboardElementLike[] = [
        { id: 'stable', type: 'pen', data: JSON.stringify({ page: 1, pageId: 'b-1' }) },
      ];
      expect(planElementPageRemap(elements, { type: 'remove', removedIndex: 0 }, pages)).toEqual([]);
    });

    it('data 损坏与 page_meta 元素跳过', () => {
      const pages: WhiteboardPageItem[] = [{ id: 'p0', title: 'P1', order: 0 }];
      const elements: WhiteboardElementLike[] = [
        { id: 'corrupt', type: 'pen', data: 'not-json{' },
        { id: 'meta', type: 'page_meta', data: JSON.stringify({ pages: [] }) },
      ];
      expect(planElementPageRemap(elements, { type: 'remove', removedIndex: 0 }, pages)).toEqual([]);
    });
  });
});
