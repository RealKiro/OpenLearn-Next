/**
 * 白板页 → 环节归属纯函数（课中大纲与备课共用）。
 *
 * 归属规则（与编辑器 `LessonPalette` 的页面大纲一致）：
 * 1. 环节声明了 `targetPages`（课程大纲 / AI 生成教案写入）时，按该下标列表取页；
 * 2. 页可见性统一走 `isPageVisibleInSegment`：`segmentIds` 为权威，
 *    其次 `segmentId` 单绑、`excludedSegmentIds` 隐藏，缺省则全环节可见。
 *
 * 旧实现在「页面无任何环节绑定」时会按索引 1:1 分给各环节（甚至在页数等于环节数时
 * 每环节只留一页），与编辑器里看到的所有页面不一致 —— 课中每个环节因此只剩一页。
 */
import { isPageVisibleInSegment } from '../whiteboard/utils/pagination-utils';

export type OutlinePageLike = {
  id?: string;
  title?: string;
  segmentIds?: readonly string[] | null;
  segmentId?: string | null;
  excludedSegmentIds?: readonly string[] | null;
};

export type OutlineSegmentLike = {
  id: string;
  /** 本环节对应的白板页下标；为空时按共享页 / segmentId 规则归属。 */
  targetPages?: readonly number[] | null;
};

export type SegmentPageMatch<T extends OutlinePageLike = OutlinePageLike> = {
  page: T;
  globalIdx: number;
};

export function getPagesForSegment<T extends OutlinePageLike>(
  seg: OutlineSegmentLike,
  _segIdx: number,
  whiteboardPages: readonly T[],
  _timelineSegments: readonly OutlineSegmentLike[],
): SegmentPageMatch<T>[] {
  const targetPages = Array.isArray(seg.targetPages) ? seg.targetPages : null;
  if (targetPages && targetPages.length > 0) {
    return targetPages.flatMap((globalIdx) => {
      const page = whiteboardPages[globalIdx];
      if (!page) return [];
      // 与画布渲染共用同一可见性谓词：segmentIds / segmentId / excludedSegmentIds 的优先级只维护一份。
      if (!isPageVisibleInSegment(page, seg.id)) return [];
      return [{ page, globalIdx }];
    });
  }

  return whiteboardPages
    .map((page, globalIdx) => ({ page, globalIdx }))
    .filter(({ page }) => isPageVisibleInSegment(page, seg.id));
}
