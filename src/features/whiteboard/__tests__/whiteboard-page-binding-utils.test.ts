/**
 * 页面环节绑定控件与删除确认文案（PR-B）。
 *
 * 绑定控件必须与画布可见性同源：缺省全挂、显式多绑、未分配三种形态
 * 在勾选状态下都不能「看起来可见、实际不可见」。
 */
import { describe, it, expect } from 'vitest';
import {
  buildPageDeleteDialog,
  isSharedPage,
  isUnassignedPage,
  planDeleteSegmentPage,
  resolveEditableSegmentIds,
  togglePageSegmentBinding,
  type WhiteboardPageItem,
  type WhiteboardSegmentOption,
} from '../utils/pagination-utils';

const SEGMENTS: WhiteboardSegmentOption[] = [
  { id: 'seg-a', title: '引入导入' },
  { id: 'seg-b', title: '核心讲解' },
  { id: 'seg-c', title: '互动练习' },
];
const ALL_IDS = SEGMENTS.map((seg) => seg.id);

const page = (overrides: Partial<WhiteboardPageItem> = {}): WhiteboardPageItem => ({
  id: 'p1',
  title: 'P1',
  order: 0,
  ...overrides,
});

describe('resolveEditableSegmentIds', () => {
  it('缺省全挂按全部环节展示，并扣除历史隐藏环节', () => {
    expect(resolveEditableSegmentIds(page(), ALL_IDS)).toEqual(ALL_IDS);
    expect(resolveEditableSegmentIds(page({ excludedSegmentIds: ['seg-b'] }), ALL_IDS)).toEqual(['seg-a', 'seg-c']);
  });

  it('显式绑定与未分配各自返回勾选状态', () => {
    expect(resolveEditableSegmentIds(page({ segmentIds: ['seg-a', 'seg-c'] }), ALL_IDS)).toEqual(['seg-a', 'seg-c']);
    expect(resolveEditableSegmentIds(page({ segmentIds: [] }), ALL_IDS)).toEqual([]);
    expect(resolveEditableSegmentIds(page({ segmentId: 'seg-b' }), ALL_IDS)).toEqual(['seg-b']);
  });
});

describe('togglePageSegmentBinding', () => {
  it('缺省全挂页取消一个环节会物化为显式绑定，且不写 legacy 镜像', () => {
    const next = togglePageSegmentBinding(page(), 'seg-b', ALL_IDS);
    expect(next.segmentIds).toEqual(['seg-a', 'seg-c']);
    expect(next.segmentId).toBeUndefined();
    expect(next.excludedSegmentIds).toBeUndefined();
  });

  it('未分配页勾选一个环节后成为单绑页并双写 legacy segmentId', () => {
    const next = togglePageSegmentBinding(page({ segmentIds: [] }), 'seg-a', ALL_IDS);
    expect(next.segmentIds).toEqual(['seg-a']);
    expect(next.segmentId).toBe('seg-a');
  });

  it('多绑页取消到空集合时保留未分配状态', () => {
    const next = togglePageSegmentBinding(page({ segmentIds: ['seg-b'] }), 'seg-b', ALL_IDS);
    expect(next.segmentIds).toEqual([]);
    expect(next.segmentId).toBeUndefined();
    expect(isUnassignedPage(next)).toBe(true);
    expect(isSharedPage(next)).toBe(false);
  });

  it('历史隐藏环节可以在绑定控件里重新勾选，并清除 excludedSegmentIds', () => {
    const next = togglePageSegmentBinding(page({ excludedSegmentIds: ['seg-b'] }), 'seg-b', ALL_IDS);
    expect(next.segmentIds).toEqual(['seg-a', 'seg-b', 'seg-c']);
    expect(next.excludedSegmentIds).toBeUndefined();
  });

  it('未知环节不改变页面', () => {
    const source = page({ segmentIds: ['seg-a'] });
    expect(togglePageSegmentBinding(source, 'seg-x', ALL_IDS)).toBe(source);
  });
});

describe('planDeleteSegmentPage 对未分配页', () => {
  it('当前环节上下文下删除未分配页是整条记录移除，而不是「属于其它环节」拒绝', () => {
    const pages = [page({ segmentIds: [] }), page({ id: 'p2', title: 'P2', order: 1 })];
    const plan = planDeleteSegmentPage(pages, 0, 'seg-a');
    expect(plan.action).toBe('remove');
    expect(plan.nextPages.map((item) => item.id)).toEqual(['p2']);
  });
});

describe('buildPageDeleteDialog', () => {
  const pages = [
    page({ id: 'multi', title: '共用页', segmentIds: ['seg-a', 'seg-b'] }),
    page({ id: 'tail', title: '尾页', order: 1 }),
  ];

  it('detach 列出仍保留的环节标题', () => {
    const plan = planDeleteSegmentPage(pages, 0, 'seg-a');
    const dialog = buildPageDeleteDialog(plan, pages[0], SEGMENTS, 'seg-a', 0);
    expect(dialog.title).toContain('移除');
    expect(dialog.message).toContain('只从环节「引入导入」移除');
    expect(dialog.message).toContain('仍保留在环节「核心讲解」');
    expect(dialog.message).toContain('不会被删除');
  });

  it('全局删除多绑页时列出全部受影响环节标题', () => {
    const plan = planDeleteSegmentPage(pages, 0, null);
    const dialog = buildPageDeleteDialog(plan, pages[0], SEGMENTS, null, 3);
    expect(dialog.message).toContain('引入导入');
    expect(dialog.message).toContain('核心讲解');
    expect(dialog.message).toContain('3 个组件');
  });

  it('缺省全挂页删除时按可见环节列出影响面', () => {
    const target = page({ id: 'shared', title: '共享页' });
    const plan = planDeleteSegmentPage([target, pages[1]], 0, null);
    const dialog = buildPageDeleteDialog(plan, target, SEGMENTS, null, 0);
    for (const seg of SEGMENTS) expect(dialog.message).toContain(seg.title);
  });

  it('拒绝删除最后一页时给出可读原因', () => {
    const only = page({ segmentIds: ['seg-a'] });
    const plan = planDeleteSegmentPage([only], 0, 'seg-a');
    expect(plan.action).toBe('refuse');
    const dialog = buildPageDeleteDialog(plan, only, SEGMENTS, 'seg-a', 0);
    expect(dialog.title).toBe('无法删除');
    expect(dialog.message).toContain('至少需要保留一个');
  });
});
