import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { resolveDeferredInitialPage, resolveInitialPageIndex } from '../core/view-model';
import { parseElementData } from '../utils/element-cache';
import { contentEqual } from '../../../utils/contentEqual';
import {
  belongsToPage,
  filterCurrentPageElements,
  createPageItem,
  renamePageItem,
  duplicatePageItem,
  movePageItem,
  planDeleteSegmentPage,
  selectElementsOnPage,
  planElementPageRemap,
  isPageVisibleInSegment,
  togglePageSegmentBinding,
  buildPageDeleteDialog,
  type WhiteboardPageItem,
  type WhiteboardSegmentOption,
  DEFAULT_WHITEBOARD_PAGES,
} from '../utils/pagination-utils';

export interface WhiteboardElementLike {
  id: string;
  type: string;
  data: string;
}

export interface UseWhiteboardPagesOptions<T extends WhiteboardElementLike> {
  elements: T[];
  safeElements: T[];
  initialPage?: number;
  activeSegmentId?: string | null;
  /** 课节环节清单：绑定控件与删除确认文案解析环节标题用（缺省时不暴露绑定操作）。 */
  segments?: readonly WhiteboardSegmentOption[];
  lessonId: string;
  userRole?: 'teacher' | 'student';
  /**
   * 页面大纲只读（学生端）：页面清单由教师设定，学生只跟随、不改结构。
   * 翻页/看缩略图仍然可用；新建、重命名、复制、移动、删除、环节绑定一律短路，
   * 避免本地改完被下一次广播覆盖（也避免误以为自己的改动生效）。
   */
  pagesReadOnly?: boolean;
  socketRef: React.MutableRefObject<{ emit?: (event: string, ...args: unknown[]) => void } | null | undefined>;
  onElementAdd?: (type: string, data: Record<string, unknown>) => Promise<unknown> | void;
  onElementUpdate?: (elementId: string, data: Record<string, unknown>) => Promise<unknown> | void;
  onElementDelete?: (elementId: string) => Promise<unknown> | void;
  onPagesStateChange?: (state: { pages: WhiteboardPageItem[]; currentPage: number }) => void;
  setDialog: (
    dialog: {
      title: string;
      message: string;
      type: 'alert' | 'confirm';
      onConfirm: () => void;
    } | null,
  ) => void;
}

export function useWhiteboardPages<T extends WhiteboardElementLike>({
  elements,
  safeElements,
  initialPage,
  activeSegmentId,
  segments,
  lessonId,
  userRole,
  pagesReadOnly = false,
  socketRef,
  onElementAdd,
  onElementUpdate,
  onElementDelete,
  onPagesStateChange,
  setDialog,
}: UseWhiteboardPagesOptions<T>) {
  const [pages, setPages] = useState<WhiteboardPageItem[]>(() => {
    const metaEl = (Array.isArray(elements) ? elements : []).find((el) => el.type === 'page_meta');
    if (metaEl) {
      const parsed = parseElementData(metaEl);
      if (Array.isArray(parsed?.pages) && parsed.pages.length > 0) {
        return parsed.pages;
      }
    }
    return DEFAULT_WHITEBOARD_PAGES;
  });

  const [currentPage, setCurrentPage] = useState<number>(() =>
    resolveInitialPageIndex({ initialPage, activeSegmentId, pages }),
  );

  const [showPageDrawer, setShowPageDrawer] = useState(false);
  const [editingPageIdx, setEditingPageIdx] = useState<number | null>(null);
  const [editingPageTitle, setEditingPageTitle] = useState('');
  const [activeMenuPageIdx, setActiveMenuPageIdx] = useState<number | null>(null);

  // 同步给外部监听者（如备课组件边栏的大纲）
  const lastReportedPagesStateRef = useRef<{ pages: WhiteboardPageItem[]; currentPage: number } | null>(null);
  useEffect(() => {
    const lastReported = lastReportedPagesStateRef.current;
    if (lastReported?.currentPage === currentPage && contentEqual(lastReported.pages, pages)) {
      return;
    }
    lastReportedPagesStateRef.current = { pages, currentPage };
    onPagesStateChange?.({ pages, currentPage });
  }, [pages, currentPage, onPagesStateChange]);

  // Sync pages config from safeElements (type === 'page_meta')
  useEffect(() => {
    const metaEl = safeElements.find((el) => el.type === 'page_meta');
    if (metaEl) {
      const parsed = parseElementData(metaEl);
      if (Array.isArray(parsed?.pages) && parsed.pages.length > 0) {
        // 内容未变时保持 pages 引用：否则 safeElements 每次换新引用都会
        // 触发一轮白板重渲染，再沿 onPagesStateChange 回推父级形成级联。
        setPages((prev) => (contentEqual(prev, parsed.pages) ? prev : parsed.pages));
      }
    }
  }, [safeElements]);

  // 会话恢复：若 initialPage 为异步拉取（初始为 undefined），在恢复值到达后只跳转一次
  const initialPageAppliedRef = useRef(Number.isFinite(Number(initialPage)) && Number(initialPage) >= 0);
  useEffect(() => {
    if (initialPageAppliedRef.current) return;
    const resolution = resolveDeferredInitialPage({ initialPage, pages });
    if (!resolution.applied) return;
    if (resolution.targetPage !== null) {
      setCurrentPage(resolution.targetPage);
    }
    initialPageAppliedRef.current = true;
  }, [pages, initialPage]);

  const belongsToCurrentPage = useCallback(
    (el: WhiteboardElementLike): boolean => belongsToPage(el, currentPage, pages),
    [pages, currentPage],
  );

  /** 当前页 + 当前环节下应渲染的元素（画布渲染用） */
  const currentPageElements = useMemo(
    (): T[] => filterCurrentPageElements(safeElements, currentPage, pages, activeSegmentId) as T[],
    [safeElements, currentPage, pages, activeSegmentId],
  );
  const getCurrentPageElements = useCallback((): T[] => currentPageElements, [currentPageElements]);

  // 会话保存：教师切页时防抖回写（课堂会话恢复用）。学生端不发（视图跟随广播）。
  const viewStateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPersistedPageRef = useRef<number | null>(null);

  useEffect(() => {
    lastPersistedPageRef.current = null;
    return () => {
      if (viewStateTimerRef.current) {
        clearTimeout(viewStateTimerRef.current);
        viewStateTimerRef.current = null;
      }
    };
  }, [lessonId]);

  const persistPageChange = useCallback(
    (page: number) => {
      if (userRole !== 'teacher' || !lessonId) return;
      if (lastPersistedPageRef.current === page) return;
      if (viewStateTimerRef.current) clearTimeout(viewStateTimerRef.current);
      viewStateTimerRef.current = setTimeout(() => {
        fetch(`/api/classroom/sessions/${encodeURIComponent(lessonId)}/view-state`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ currentPage: page }),
        })
          .then((res) => {
            if (res.ok) {
              lastPersistedPageRef.current = page;
            } else if (res.status === 429) {
              console.warn('[InteractiveWhiteboard] view-state rate-limited (HTTP 429), skipping transient update.');
            }
          })
          .catch(() => {});
      }, 500);
    },
    [userRole, lessonId],
  );

  const savePagesConfig = useCallback(
    (newPages: WhiteboardPageItem[]) => {
      // 只读大纲：学生端不得回写页面结构（HTTP 与 socket 都会被服务端拒绝，本地也不改）
      if (pagesReadOnly) return;
      const metaEl = safeElements.find((el) => el.type === 'page_meta');
      if (metaEl && onElementUpdate) {
        onElementUpdate(metaEl.id, { pages: newPages });
      } else if (onElementAdd) {
        onElementAdd('page_meta', { pages: newPages });
      }
      if (socketRef.current?.emit) {
        socketRef.current.emit('whiteboard-update', {
          roomId: lessonId,
          type: 'page-meta-update',
          payload: { pages: newPages },
        });
      }
    },
    [pagesReadOnly, safeElements, onElementUpdate, onElementAdd, socketRef, lessonId],
  );

  const programmaticPageSwitchRef = useRef(false);
  const handleSwitchPage = useCallback(
    (idx: number) => {
      programmaticPageSwitchRef.current = true;
      setCurrentPage(idx);
      setActiveMenuPageIdx(null);
      // 只读大纲（学生端）：本地翻页可以，但不得把全班的页指针拽到自己这里
      if (!pagesReadOnly && socketRef.current?.emit) {
        socketRef.current.emit('whiteboard-update', {
          roomId: lessonId,
          type: 'page-change',
          payload: { page: idx },
        });
      }
      // 会话保存：防抖回写当前页（教师离开后重进可恢复）
      persistPageChange(idx);
    },
    [pagesReadOnly, socketRef, lessonId, persistPageChange],
  );

  const handleAddPage = useCallback(
    (customTitle?: string) => {
      if (pagesReadOnly) return;
      const { newPages, newIndex } = createPageItem(pages, customTitle, Date.now(), activeSegmentId);
      setPages(newPages);
      setCurrentPage(newIndex);
      savePagesConfig(newPages);
      if (socketRef.current?.emit) {
        socketRef.current.emit('whiteboard-update', {
          roomId: lessonId,
          type: 'page-change',
          payload: { page: newIndex },
        });
      }
    },
    [pagesReadOnly, pages, activeSegmentId, savePagesConfig, socketRef, lessonId],
  );

  const handleRenamePage = useCallback(
    (idx: number, newTitle: string) => {
      if (pagesReadOnly) {
        setEditingPageIdx(null);
        return;
      }
      if (!newTitle.trim()) {
        setEditingPageIdx(null);
        return;
      }
      const nextPages = renamePageItem(pages, idx, newTitle);
      setPages(nextPages);
      savePagesConfig(nextPages);
      setEditingPageIdx(null);
      setEditingPageTitle('');
    },
    [pagesReadOnly, pages, savePagesConfig],
  );

  const handleDuplicatePage = useCallback(
    (idx: number) => {
      if (pagesReadOnly) return;
      const targetPage = pages[idx];
      if (!targetPage) return;
      const dupResult = duplicatePageItem(pages, idx);
      if (!dupResult) return;
      const { newPages, newIndex, newPage } = dupResult;

      setPages(newPages);
      setCurrentPage(newIndex);
      savePagesConfig(newPages);

      // 整页复制：元素按页身份选取，元素级 segmentId 只是溯源
      const pageElements = selectElementsOnPage(safeElements, targetPage, idx);

      // 复制页会把新页插到 idx+1，插入点之后缺 pageId 的存量元素下标需要整体后移（IKW19P ①）
      const insertRemaps = planElementPageRemap(safeElements, { type: 'insert', atIndex: newIndex }, newPages);

      insertRemaps.forEach(({ element, nextPage, nextPageId }) => {
        onElementUpdate?.(element.id, { page: nextPage, pageId: nextPageId });
      });

      pageElements.forEach((el) => {
        try {
          const d = JSON.parse(el.data);
          if (onElementAdd) {
            onElementAdd(el.type, {
              ...d,
              page: newIndex,
              pageId: newPage.id,
              x: (d.x ?? 100) + 20,
              y: (d.y ?? 100) + 20,
            });
          }
        } catch (e) {
          console.error('Failed duplicating page element:', e);
        }
      });
    },
    [pagesReadOnly, pages, savePagesConfig, safeElements, onElementAdd, onElementUpdate],
  );

  /**
   * 删除页面（`segmentId` 为 null 表示从全部环节删除）。
   * 动作规划统一走 `planDeleteSegmentPage`，确认文案统一由 `buildPageDeleteDialog` 生成，
   * 共享页 / 多绑页会列出真正受影响的环节标题。
   */
  const applyPageDelete = useCallback(
    (idx: number, segmentId: string | null) => {
      if (pagesReadOnly) return;
      const pageToDelete = pages[idx];
      if (!pageToDelete) return;
      const plan = planDeleteSegmentPage(
        pages,
        idx,
        segmentId,
        (segments ?? []).map((seg) => seg.id),
      );
      if (plan.action === 'refuse' || !plan.targetPage) {
        const dialog = buildPageDeleteDialog(plan, pageToDelete, segments ?? [], segmentId, 0);
        setDialog({ ...dialog, type: 'alert', onConfirm: () => {} });
        return;
      }

      // 只有全局删除（remove）才清理元素；exclude / detach 只改 page_meta，
      // 内容仍属于该页，会随页面保留在其它环节。
      const isRemoval = plan.action === 'remove';
      const pageElements = isRemoval ? selectElementsOnPage(safeElements, plan.targetPage, plan.targetIndex) : [];

      const performDelete = () => {
        if (isRemoval && onElementDelete) {
          pageElements.forEach((el) => onElementDelete(el.id));
        }
        // remove 会挪动后续页的全局下标：把缺 pageId 的存量元素一并重映射，
        // 否则其它环节「第 N 页」的笔迹会串页或成为孤儿（IKW19P ①）
        const remaps = isRemoval
          ? planElementPageRemap(safeElements, { type: 'remove', removedIndex: plan.targetIndex }, plan.nextPages)
          : [];
        remaps.forEach(({ element, nextPage, nextPageId }) => {
          onElementUpdate?.(element.id, { page: nextPage, pageId: nextPageId });
        });
        setPages(plan.nextPages);
        if (isRemoval) {
          setCurrentPage(Math.min(currentPage, Math.max(plan.nextPages.length - 1, 0)));
        } else if (currentPage === plan.targetIndex) {
          const fallback = plan.nextPages.findIndex((page) => isPageVisibleInSegment(page, segmentId));
          if (fallback !== -1) setCurrentPage(fallback);
        }
        savePagesConfig(plan.nextPages);
      };

      const dialog = buildPageDeleteDialog(plan, plan.targetPage, segments ?? [], segmentId, pageElements.length);
      setDialog({ ...dialog, type: 'confirm', onConfirm: performDelete });
    },
    [
      pagesReadOnly,
      pages,
      segments,
      safeElements,
      onElementDelete,
      onElementUpdate,
      currentPage,
      savePagesConfig,
      setDialog,
    ],
  );

  const handleDeletePage = useCallback(
    (idx: number) => applyPageDelete(idx, activeSegmentId ?? null),
    [applyPageDelete, activeSegmentId],
  );

  /** 从全部环节删除这一页（多绑 / 共享页的「彻底删除」入口）。 */
  const handleDeletePageGlobally = useCallback((idx: number) => applyPageDelete(idx, null), [applyPageDelete]);

  /**
   * 勾选 / 取消页面在大纲中的环节绑定。
   * 绑定字段的收敛规则在 `togglePageSegmentBinding`，这里只负责落盘与当前页跟随。
   */
  const handleTogglePageSegment = useCallback(
    (idx: number, segmentId: string) => {
      if (pagesReadOnly) return;
      const page = pages[idx];
      if (!page) return;
      const nextPage = togglePageSegmentBinding(
        page,
        segmentId,
        (segments ?? []).map((seg) => seg.id),
      );
      if (nextPage === page) return;
      const nextPages = pages.map((item, i) => (i === idx ? nextPage : item));
      setPages(nextPages);
      // 取消绑定后当前页可能已不属于当前环节：跟到本环节的第一个可见页，避免画布停在空页
      if (currentPage === idx && !isPageVisibleInSegment(nextPage, activeSegmentId)) {
        const fallback = nextPages.findIndex((item) => isPageVisibleInSegment(item, activeSegmentId));
        if (fallback !== -1) setCurrentPage(fallback);
      }
      savePagesConfig(nextPages);
    },
    [pagesReadOnly, pages, segments, currentPage, activeSegmentId, savePagesConfig],
  );

  const handleMovePage = useCallback(
    (idx: number, direction: 'left' | 'right') => {
      if (pagesReadOnly) return;
      const moveResult = movePageItem(pages, idx, direction);
      if (!moveResult) return;
      const { newPages, targetIndex } = moveResult;
      setPages(newPages);

      // 移页只交换了页签位置：两页上缺 pageId 的存量元素要跟着交换归属，否则互相串页（IKW19P ①）
      planElementPageRemap(safeElements, { type: 'swap', from: idx, to: targetIndex }, newPages).forEach(
        ({ element, nextPage, nextPageId }) => {
          onElementUpdate?.(element.id, { page: nextPage, pageId: nextPageId });
        },
      );

      if (currentPage === idx) {
        setCurrentPage(targetIndex);
      } else if (currentPage === targetIndex) {
        setCurrentPage(idx);
      }
      savePagesConfig(newPages);
    },
    [pagesReadOnly, pages, currentPage, savePagesConfig, safeElements, onElementUpdate],
  );

  return {
    pages,
    setPages,
    currentPage,
    setCurrentPage,
    showPageDrawer,
    setShowPageDrawer,
    editingPageIdx,
    setEditingPageIdx,
    editingPageTitle,
    setEditingPageTitle,
    activeMenuPageIdx,
    setActiveMenuPageIdx,
    belongsToCurrentPage,
    currentPageElements,
    getCurrentPageElements,
    persistPageChange,
    savePagesConfig,
    handleSwitchPage,
    handleAddPage,
    handleRenamePage,
    handleDuplicatePage,
    handleDeletePage,
    handleDeletePageGlobally,
    handleTogglePageSegment,
    handleMovePage,
    programmaticPageSwitchRef,
  };
}
