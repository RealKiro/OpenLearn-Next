import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Blocks,
  Search,
  X,
  Star,
  Clock,
  ChevronDown,
  ChevronRight,
  Sparkles,
  PanelLeftClose,
  PanelLeftOpen,
  LayoutGrid,
  Plus,
  Trash2,
  Edit3,
  Link2,
  AlertTriangle,
} from 'lucide-react';
import { PaletteCard } from './PaletteCard';
import { PALETTE_GROUPS, PALETTE_ITEMS, COLOR_THEME } from './paletteConfig';
import { usePluginPaletteItems } from './palette-item-registry';
import { ExtensionPointRenderer } from '../../../plugin-host/extension-point-renderer';
import { QuickInsertMenu, globalQuickInsertRegistry } from '../../quick-insert/quick-insert-menu';
import { registerBuiltinQuickInsertItems } from '../../quick-insert/builtin-items';
import type { WhiteboardPageItem, WhiteboardDragState } from '../../whiteboard/InteractiveWhiteboard';
import {
  isPageVisibleInSegment,
  isSharedPage,
  isUnassignedPage,
  resolveEditableSegmentIds,
  resolvePageScope,
  type WhiteboardSegmentOption,
} from '../../whiteboard/utils/pagination-utils';
import { isPlainEnterSubmit } from '../../../utils/keyboard';

export interface LessonPaletteProps {
  lang: 'zh' | 'en';
  onActivate: (type: string) => void;
  readOnly?: boolean;
  collapsed?: boolean;
  onToggleCollapse?: (collapsed: boolean) => void;
  pages?: WhiteboardPageItem[];
  currentPage?: number;
  activeSegmentId?: string | null;
  /** 课节环节清单（`{ id, title }` 投影）：展示环节绑定控件与「共用」徽标。 */
  segments?: WhiteboardSegmentOption[];
  onSwitchPage?: (idx: number) => void;
  onAddPage?: (customTitle?: string) => void;
  onDeletePage?: (idx: number) => void;
  /** 从全部环节删除页面；多绑页需要这个入口才能「彻底删除」。 */
  onDeletePageGlobally?: (idx: number) => void;
  /** 勾选 / 取消页面在某个环节的归属；勾选多个环节即为共用页。 */
  onTogglePageSegment?: (idx: number, segmentId: string) => void;
  onRenamePage?: (idx: number, newTitle: string) => void;
  dragState?: WhiteboardDragState | null;
  onHoverDropTarget?: (target: { type: 'page'; pageIndex: number } | null) => void;
}

export function LessonPalette({
  lang,
  onActivate,
  readOnly = false,
  collapsed: controlledCollapsed,
  onToggleCollapse,
  pages,
  currentPage = 0,
  activeSegmentId,
  segments,
  onSwitchPage,
  onAddPage,
  onDeletePage,
  onDeletePageGlobally,
  onTogglePageSegment,
  onRenamePage,
  dragState,
  onHoverDropTarget,
}: LessonPaletteProps) {
  const [internalCollapsed, setInternalCollapsed] = useState(false);
  const isCollapsed = controlledCollapsed !== undefined ? controlledCollapsed : internalCollapsed;

  const visiblePages = useMemo(() => {
    if (!pages) return [];
    return pages
      .map((p, globalIdx) => ({ page: p, globalIdx }))
      .filter(({ page }) => isPageVisibleInSegment(page, activeSegmentId));
  }, [pages, activeSegmentId]);

  // 折叠角标与大纲列表统一用「当前环节可见」口径计数（IKW19P ⑤）：
  // 当前页恰好不在可见列表里（瞬态）时退回全局下标，避免显示 P0/0 这类假值
  const currentVisibleIdx = visiblePages.findIndex(({ globalIdx }) => globalIdx === currentPage);
  const visiblePos = currentVisibleIdx >= 0 ? currentVisibleIdx + 1 : currentPage + 1;
  const visibleTotal = activeSegmentId ? visiblePages.length : (pages?.length ?? 0);

  // 显式 `segmentIds: []` 的页面不属于任何环节：置顶提示，避免页面「消失」后无从找回
  const unassignedPages = useMemo(() => {
    if (!pages) return [];
    return pages.map((page, globalIdx) => ({ page, globalIdx })).filter(({ page }) => isUnassignedPage(page));
  }, [pages]);

  const [bindingPageIdx, setBindingPageIdx] = useState<number | null>(null);
  const canBindPage = !!segments && segments.length > 0 && !!onTogglePageSegment;

  /** 页面绑定编辑器：勾选多个环节即创建共用页，全部取消即未分配（页面与内容保留）。 */
  const renderBindingEditor = (globalIdx: number) => {
    const target = pages?.[globalIdx];
    if (!target || !segments) return null;
    const checked = resolveEditableSegmentIds(
      target,
      segments.map((seg) => seg.id),
    );
    const inheritedAll = resolvePageScope(target).kind === 'all';
    return (
      <div
        data-testid="page-binding-editor"
        className="mt-1 ml-5 rounded-lg border border-theme/60 bg-surface-secondary/60 px-2 py-1.5 flex flex-col gap-1.5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between text-[10px] text-muted">
          <span className="font-bold">环节绑定</span>
          {inheritedAll && <span className="text-primary-ink">默认可用于全部环节</span>}
        </div>
        <div className="flex flex-wrap gap-1">
          {segments.map((seg) => {
            const checkedNow = checked.includes(seg.id);
            return (
              <button
                key={seg.id}
                type="button"
                aria-pressed={checkedNow}
                onClick={() => onTogglePageSegment?.(globalIdx, seg.id)}
                className={`px-1.5 py-0.5 rounded text-[10px] font-medium border transition-colors cursor-pointer ${
                  checkedNow
                    ? 'bg-primary-theme text-white border-primary-theme'
                    : 'bg-surface text-muted border-theme hover:text-main hover:border-primary-theme/50'
                }`}
                title={seg.title || seg.id}
              >
                {checkedNow ? '✓ ' : ''}
                {seg.title || seg.id}
              </button>
            );
          })}
        </div>
        <div className="flex items-center justify-between gap-2 text-[10px] text-muted">
          <span>勾选多个环节即为共用页；全部取消 = 未分配（内容保留）</span>
          {onDeletePageGlobally && (pages?.length ?? 0) > 1 && (
            <button
              type="button"
              onClick={() => {
                setBindingPageIdx(null);
                onDeletePageGlobally(globalIdx);
              }}
              className="text-rose-500 hover:text-rose-600 font-bold shrink-0 cursor-pointer"
            >
              彻底删除
            </button>
          )}
        </div>
      </div>
    );
  };

  const toggleCollapse = () => {
    const next = !isCollapsed;
    setInternalCollapsed(next);
    if (onToggleCollapse) onToggleCollapse(next);
  };

  const [searchQuery, setSearchQuery] = useState('');
  // 「/」进入命令式快速插入：浮层接管输入（组件面板保持浏览态）
  const [quickInsertOpen, setQuickInsertOpen] = useState(false);
  const [quickInsertQuery, setQuickInsertQuery] = useState('');
  const [isOutlineCollapsed, setIsOutlineCollapsed] = useState(false);
  const [editingPageIdx, setEditingPageIdx] = useState<number | null>(null);
  const [editingPageTitle, setEditingPageTitle] = useState('');
  const [activeTab, setActiveTab] = useState<'all' | 'favorites' | 'recent'>('all');
  const [favorites, setFavorites] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('openlearn_palette_favs');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [recent, setRecent] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('openlearn_palette_recent');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  const handleActivate = (type: string) => {
    if (readOnly) return;
    setRecent((prev) => {
      const next = [type, ...prev.filter((t) => t !== type)].slice(0, 6);
      try {
        localStorage.setItem('openlearn_palette_recent', JSON.stringify(next));
      } catch {}
      return next;
    });
    onActivate(type);
  };

  const handleToggleFavorite = (type: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setFavorites((prev) => {
      const isFav = prev.includes(type);
      const next = isFav ? prev.filter((t) => t !== type) : [...prev, type];
      try {
        localStorage.setItem('openlearn_palette_favs', JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const toggleGroupCollapse = (groupId: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  // 把可插入内容登记到快速插入注册表（语言变化时刷新文案；按 id 覆盖，幂等）
  //
  // handleActivate 每次渲染都是新函数，放进依赖数组会让登记在每次渲染时重跑；
  // 用 ref 持有最新实现，依赖数组只留真正需要触发重新登记的 lang / readOnly。
  const activateRef = useRef(handleActivate);
  activateRef.current = handleActivate;
  useEffect(() => {
    registerBuiltinQuickInsertItems(globalQuickInsertRegistry, {
      lang,
      onActivate: (type: string) => activateRef.current(type),
      readOnly,
    });
  }, [lang, readOnly]);

  const pluginItems = usePluginPaletteItems();
  const allItems = [...PALETTE_ITEMS, ...pluginItems];

  const filteredItems = allItems.filter((item) => {
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matchZh = item.labelZh.toLowerCase().includes(q) || item.descriptionZh.toLowerCase().includes(q);
      const matchEn = item.labelEn.toLowerCase().includes(q) || item.descriptionEn.toLowerCase().includes(q);
      if (!matchZh && !matchEn) return false;
    }
    if (activeTab === 'favorites') return favorites.includes(item.type);
    if (activeTab === 'recent') return recent.includes(item.type);
    return true;
  });

  const paletteContainerRef = React.useRef<HTMLDivElement | null>(null);
  const outlineCardRef = React.useRef<HTMLDivElement | null>(null);
  const paletteExpandTimerRef = React.useRef<NodeJS.Timeout | null>(null);
  const outlineExpandTimerRef = React.useRef<NodeJS.Timeout | null>(null);
  const [hoveredDropPageIdx, setHoveredDropPageIdx] = useState<number | null>(null);

  useEffect(() => {
    if (!dragState) {
      if (outlineExpandTimerRef.current) {
        clearTimeout(outlineExpandTimerRef.current);
        outlineExpandTimerRef.current = null;
      }
      if (paletteExpandTimerRef.current) {
        clearTimeout(paletteExpandTimerRef.current);
        paletteExpandTimerRef.current = null;
      }
      setHoveredDropPageIdx(null);
      onHoverDropTarget?.(null);
      return;
    }

    const { clientX, clientY } = dragState;

    // 1. 如果画板整体收起（collapsed），当拖动到画板上方时，250ms 自动展开
    if (paletteContainerRef.current) {
      const paletteRect = paletteContainerRef.current.getBoundingClientRect();
      const isInsidePalette =
        clientX >= paletteRect.left &&
        clientX <= paletteRect.right &&
        clientY >= paletteRect.top &&
        clientY <= paletteRect.bottom;

      if (isInsidePalette && isCollapsed) {
        if (!paletteExpandTimerRef.current) {
          paletteExpandTimerRef.current = setTimeout(() => {
            setInternalCollapsed(false);
            onToggleCollapse?.(false);
            paletteExpandTimerRef.current = null;
          }, 250);
        }
      } else if (!isInsidePalette && paletteExpandTimerRef.current) {
        clearTimeout(paletteExpandTimerRef.current);
        paletteExpandTimerRef.current = null;
      }
    }

    // 2. 如果页面大纲折叠（isOutlineCollapsed），当拖动到大纲上方时，250ms 自动展开
    if (outlineCardRef.current) {
      const outlineRect = outlineCardRef.current.getBoundingClientRect();
      const isInsideOutline =
        clientX >= outlineRect.left &&
        clientX <= outlineRect.right &&
        clientY >= outlineRect.top &&
        clientY <= outlineRect.bottom;

      if (isInsideOutline && isOutlineCollapsed) {
        if (!outlineExpandTimerRef.current) {
          outlineExpandTimerRef.current = setTimeout(() => {
            setIsOutlineCollapsed(false);
            outlineExpandTimerRef.current = null;
          }, 250);
        }
      } else if (!isInsideOutline && outlineExpandTimerRef.current) {
        clearTimeout(outlineExpandTimerRef.current);
        outlineExpandTimerRef.current = null;
      }

      // 3. 当大纲展开时，检测鼠标悬停在哪一个页面卡片上
      if (!isOutlineCollapsed && pages && pages.length > 0) {
        let matchedIdx: number | null = null;
        const pageEls = outlineCardRef.current.querySelectorAll('[data-page-index]');
        pageEls.forEach((el) => {
          const rect = el.getBoundingClientRect();
          if (clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom) {
            const idxAttr = el.getAttribute('data-page-index');
            if (idxAttr !== null) {
              matchedIdx = parseInt(idxAttr, 10);
            }
          }
        });

        if (matchedIdx !== null && matchedIdx !== dragState.initialPage) {
          setHoveredDropPageIdx(matchedIdx);
          onHoverDropTarget?.({ type: 'page', pageIndex: matchedIdx });
        } else {
          setHoveredDropPageIdx(null);
          onHoverDropTarget?.(null);
        }
      }
    }
  }, [dragState, isCollapsed, isOutlineCollapsed, pages, onToggleCollapse, onHoverDropTarget]);

  // ── Mini Dock 紧凑收起模式 ──
  if (isCollapsed) {
    return (
      <div
        ref={paletteContainerRef}
        className={`w-14 shrink-0 border-r border-theme bg-surface-secondary/40 backdrop-blur-md p-2 flex flex-col items-center gap-3 select-none transition-all duration-300 ${
          dragState ? 'ring-2 ring-primary-theme/50 bg-primary-theme/10' : ''
        }`}
      >
        <button
          type="button"
          onClick={toggleCollapse}
          className="w-10 h-10 rounded-xl bg-surface hover:bg-surface-secondary border border-theme text-muted hover:text-main flex items-center justify-center transition-all cursor-pointer shadow-2xs hover:scale-105"
          title={lang === 'zh' ? '展开备课组件库 (Ctrl+B)' : 'Expand Component Palette'}
        >
          <PanelLeftOpen size={16} />
        </button>

        <div className="w-8 h-px bg-border/60 my-0.5" />

        {/* 紧凑模式下的大纲快捷指示 */}
        {pages && pages.length > 0 && (
          <button
            type="button"
            onClick={toggleCollapse}
            className="w-10 h-10 rounded-xl bg-surface hover:bg-primary-theme/10 border border-theme text-primary-theme flex items-center justify-center transition-all cursor-pointer shadow-2xs group relative"
            title={`${lang === 'zh' ? '页面大纲' : 'Outline'} (P${visiblePos}/${visibleTotal}) - ${lang === 'zh' ? '点击展开' : 'Click to expand'}`}
          >
            <LayoutGrid size={16} />
            <span className="absolute -top-1 -right-1 text-[9px] bg-primary-theme text-white rounded-full w-4 h-4 flex items-center justify-center font-bold">
              {visiblePos}
            </span>
          </button>
        )}

        {/* 紧凑常用组件图标 */}
        <div className="flex flex-col gap-2 overflow-y-auto max-h-[calc(100vh-220px)] p-0.5">
          {allItems.slice(0, 8).map((item) => {
            const Icon = item.icon || Blocks;
            return (
              <button
                key={item.type}
                type="button"
                onClick={() => handleActivate(item.type)}
                disabled={readOnly}
                aria-disabled={readOnly}
                className={`w-10 h-10 rounded-xl bg-surface border border-theme text-main flex items-center justify-center transition-all shadow-2xs group relative ${readOnly ? 'opacity-50 cursor-not-allowed' : 'hover:bg-primary-theme/10 hover:border-primary-theme cursor-pointer'}`}
                title={`${lang === 'zh' ? item.labelZh : item.labelEn} - ${lang === 'zh' ? '点击配置' : 'Configure'}`}
              >
                <Icon size={16} className="text-primary-theme transition-transform group-hover:scale-110" />
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  // ── 展开完整模式 ──
  return (
    <div
      ref={paletteContainerRef}
      className={`w-[260px] shrink-0 border-r border-theme bg-surface-secondary/40 backdrop-blur-md p-3.5 overflow-y-auto flex flex-col gap-3.5 font-sans select-none text-main transition-all duration-300 ${
        dragState && hoveredDropPageIdx !== null ? 'ring-1 ring-primary-theme/30' : ''
      }`}
    >
      {/* 头部与折叠按钮 */}
      <div className="flex items-center justify-between border-b border-theme/60 pb-2.5">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-primary-theme/10 text-primary-theme flex items-center justify-center">
            <Blocks size={15} />
          </div>
          <div>
            <h3 className="text-xs font-black text-main uppercase tracking-wider">
              {lang === 'zh' ? '备课组件画板' : 'Palette'}
            </h3>
            <span className="text-[10px] text-muted">
              {filteredItems.length} {lang === 'zh' ? '个可用组件' : 'components'}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={toggleCollapse}
          className="p-1.5 rounded-lg text-muted hover:text-main hover:bg-surface border border-theme/50 transition-colors cursor-pointer"
          title={lang === 'zh' ? '收起组件面板以扩大画布' : 'Collapse Palette'}
        >
          <PanelLeftClose size={14} />
        </button>
      </div>

      {/* 页面大纲卡片（置顶且可折叠） */}
      {pages && pages.length > 0 && (
        <div
          ref={outlineCardRef}
          className={`bg-surface rounded-xl border border-theme p-2.5 flex flex-col gap-2 shadow-2xs transition-all duration-200 ${
            hoveredDropPageIdx !== null ? 'border-primary-theme shadow-md ring-1 ring-primary-theme/30' : ''
          }`}
        >
          {/* 大纲标题栏（可点击折叠/展开） */}
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setIsOutlineCollapsed((prev) => !prev)}
              className="flex items-center gap-1.5 text-xs font-bold text-main hover:text-primary-theme transition-colors cursor-pointer"
            >
              <LayoutGrid size={14} className="text-primary-theme" />
              <span>
                {lang === 'zh' ? '页面大纲' : 'Outline'} ({visiblePages.length})
              </span>
              <ChevronDown
                size={13}
                className={`text-muted transition-transform duration-200 ${isOutlineCollapsed ? '-rotate-90' : ''}`}
              />
            </button>
            {!readOnly && onAddPage && (
              <button
                type="button"
                onClick={() => onAddPage()}
                className="p-1 rounded-md text-muted hover:text-primary-theme hover:bg-primary-theme/10 transition-colors cursor-pointer"
                title={lang === 'zh' ? '新建白板页面' : 'Add page'}
              >
                <Plus size={13} />
              </button>
            )}
          </div>

          {/* 折叠简报 */}
          {isOutlineCollapsed ? (
            <div
              onClick={() => setIsOutlineCollapsed(false)}
              className={`flex items-center justify-between text-2xs px-2 py-1 bg-surface-secondary/70 rounded-lg text-muted hover:text-main cursor-pointer transition-colors ${
                dragState
                  ? 'border border-dashed border-primary-theme/60 bg-primary-theme/10 text-primary-theme font-medium animate-pulse'
                  : ''
              }`}
            >
              <span className="truncate max-w-[170px]">
                {dragState
                  ? lang === 'zh'
                    ? '🎯 悬停自动展开页面大纲'
                    : '🎯 Hover to expand outline'
                  : `${lang === 'zh' ? '当前' : 'Current'}: ${pages[currentPage]?.title || `P${currentPage + 1}`}`}
              </span>
              <span className="text-[10px] text-primary-theme font-medium">{lang === 'zh' ? '展开' : 'Expand'}</span>
            </div>
          ) : (
            /* 展开列表 */
            <div className="flex flex-col gap-1 max-h-64 overflow-y-auto pr-0.5 no-scrollbar">
              {/* 未分配页置顶：显式 segmentIds:[] 不属于任何环节，必须先让教师看见 */}
              {unassignedPages.length > 0 && (
                <div
                  data-testid="unassigned-pages"
                  className="rounded-lg border border-dashed border-amber-500/60 bg-amber-500/5 p-1.5 flex flex-col gap-1"
                >
                  <div className="flex items-center gap-1 text-[10px] font-bold text-amber-600">
                    <AlertTriangle size={11} />
                    <span>未分配 ({unassignedPages.length})</span>
                    <span className="font-normal text-muted">
                      {lang === 'zh' ? '任何环节都不可见' : 'Not in any segment'}
                    </span>
                  </div>
                  {unassignedPages.map(({ page: p, globalIdx }) => (
                    <div key={p.id || globalIdx} className="flex flex-col">
                      <div
                        data-testid="unassigned-page-row"
                        className="rounded-lg bg-surface border border-theme/40 px-2 py-1.5 text-xs flex items-center justify-between gap-1"
                      >
                        <span className="truncate min-w-0" title={p.title}>
                          {p.title}
                        </span>
                        <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                          {!readOnly && activeSegmentId && canBindPage && (
                            <button
                              type="button"
                              onClick={() => {
                                onTogglePageSegment?.(globalIdx, activeSegmentId);
                                onSwitchPage?.(globalIdx);
                              }}
                              className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-500 text-white hover:bg-amber-600 transition-colors cursor-pointer"
                              title={
                                lang === 'zh' ? '把这一页分配到当前教学环节' : 'Assign to the active teaching segment'
                              }
                            >
                              {lang === 'zh' ? '分配到当前环节' : 'Assign'}
                            </button>
                          )}
                          {canBindPage && (
                            <button
                              type="button"
                              aria-label={`管理「${p.title}」的环节绑定`}
                              onClick={() => setBindingPageIdx(bindingPageIdx === globalIdx ? null : globalIdx)}
                              className={`p-0.5 rounded hover:bg-primary-theme/10 text-muted hover:text-primary-theme cursor-pointer ${
                                bindingPageIdx === globalIdx ? 'text-primary-theme bg-primary-theme/10' : ''
                              }`}
                              title={lang === 'zh' ? '管理环节绑定' : 'Manage segment binding'}
                            >
                              <Link2 size={11} />
                            </button>
                          )}
                          {!readOnly && (pages?.length ?? 0) > 1 && (onDeletePageGlobally || onDeletePage) && (
                            <button
                              type="button"
                              aria-label={`删除「${p.title}」`}
                              onClick={() => {
                                setBindingPageIdx(null);
                                (onDeletePageGlobally ?? onDeletePage)?.(globalIdx);
                              }}
                              className="p-0.5 rounded hover:bg-rose-500/20 text-rose-500 cursor-pointer"
                              title={lang === 'zh' ? '删除此页' : 'Delete page'}
                            >
                              <Trash2 size={11} />
                            </button>
                          )}
                        </div>
                      </div>
                      {bindingPageIdx === globalIdx && renderBindingEditor(globalIdx)}
                    </div>
                  ))}
                </div>
              )}

              {visiblePages.length === 0 ? (
                <div className="text-2xs text-muted text-center py-2 bg-surface-secondary/50 rounded-lg border border-dashed border-theme">
                  {unassignedPages.length > 0
                    ? lang === 'zh'
                      ? '当前教学环节暂无页面，可从上方「未分配」中分配'
                      : 'No pages in this segment. Assign one from "Unassigned" above.'
                    : lang === 'zh'
                      ? '当前教学环节暂无独立页面'
                      : 'No pages for this segment'}
                </div>
              ) : (
                visiblePages.map(({ page: p, globalIdx }, localIdx) => {
                  const isActive = globalIdx === currentPage;
                  const isEditing = editingPageIdx === globalIdx;
                  const isDropTarget = hoveredDropPageIdx === globalIdx;
                  const shared = isSharedPage(p);
                  return (
                    <div key={p.id || globalIdx} className="flex flex-col">
                      <div
                        data-page-index={globalIdx}
                        onClick={() => {
                          if (!isEditing) onSwitchPage?.(globalIdx);
                        }}
                        className={`group flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs transition-all cursor-pointer ${
                          isDropTarget
                            ? 'ring-2 ring-primary-theme ring-offset-1 border-dashed border-2 border-primary-theme bg-primary-theme/15 animate-pulse'
                            : isActive
                              ? 'bg-primary-theme text-white font-semibold shadow-xs'
                              : 'bg-surface hover:bg-surface-secondary text-main border border-theme/40'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 truncate min-w-0 flex-1">
                          <span
                            className={`text-[10px] px-1 py-0.2 rounded font-mono shrink-0 ${
                              isDropTarget
                                ? 'bg-primary-theme text-white font-bold'
                                : isActive
                                  ? 'bg-white/20 text-white'
                                  : 'bg-surface-secondary text-muted'
                            }`}
                          >
                            P{localIdx + 1}
                          </span>
                          {isEditing ? (
                            <input
                              type="text"
                              autoFocus
                              value={editingPageTitle}
                              onChange={(e) => setEditingPageTitle(e.target.value)}
                              onKeyDown={(e) => {
                                if (isPlainEnterSubmit(e)) {
                                  e.preventDefault();
                                  if (editingPageTitle.trim()) onRenamePage?.(globalIdx, editingPageTitle.trim());
                                  setEditingPageIdx(null);
                                }
                                if (e.key === 'Escape') setEditingPageIdx(null);
                              }}
                              onBlur={() => {
                                if (editingPageTitle.trim()) onRenamePage?.(globalIdx, editingPageTitle.trim());
                                setEditingPageIdx(null);
                              }}
                              className="px-1.5 py-0.5 text-xs bg-surface border border-primary-theme rounded text-main outline-none w-full"
                              onClick={(e) => e.stopPropagation()}
                            />
                          ) : (
                            <span className="truncate">{p.title}</span>
                          )}
                          {shared && !isEditing && (
                            <span
                              data-testid="shared-page-badge"
                              className={`text-[9px] px-1 py-0.2 rounded font-bold shrink-0 ${
                                isActive
                                  ? 'bg-white/20 text-white'
                                  : 'bg-sky-500/10 text-sky-600 border border-sky-500/20'
                              }`}
                              title={
                                lang === 'zh'
                                  ? `共用页：${(p.segmentIds ?? []).length} 个环节共享`
                                  : `Shared across ${(p.segmentIds ?? []).length} segments`
                              }
                            >
                              {lang === 'zh' ? '共用' : 'Shared'}
                            </span>
                          )}
                        </div>

                        {isDropTarget && (
                          <span className="text-[10px] font-bold text-primary-theme animate-bounce shrink-0 flex items-center gap-1 pl-1">
                            <span>📥</span>
                            <span>{lang === 'zh' ? '松开移入' : 'Drop'}</span>
                          </span>
                        )}

                        {!readOnly && !isEditing && (
                          <div
                            className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity ml-1 shrink-0"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {canBindPage && (
                              <button
                                type="button"
                                aria-label={`管理「${p.title}」的环节绑定`}
                                onClick={() => setBindingPageIdx(bindingPageIdx === globalIdx ? null : globalIdx)}
                                className={`p-0.5 rounded hover:bg-black/10 cursor-pointer ${
                                  bindingPageIdx === globalIdx
                                    ? isActive
                                      ? 'text-white'
                                      : 'text-primary-theme'
                                    : isActive
                                      ? 'text-white'
                                      : 'text-muted hover:text-main'
                                }`}
                                title={lang === 'zh' ? '管理环节绑定' : 'Manage segment binding'}
                              >
                                <Link2 size={11} />
                              </button>
                            )}
                            {onRenamePage && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingPageIdx(globalIdx);
                                  setEditingPageTitle(p.title);
                                }}
                                className={`p-0.5 rounded hover:bg-black/10 cursor-pointer ${isActive ? 'text-white' : 'text-muted hover:text-main'}`}
                                title="重命名"
                              >
                                <Edit3 size={11} />
                              </button>
                            )}
                            {pages.length > 1 && onDeletePage && (
                              <button
                                type="button"
                                aria-label={`从当前环节移除「${p.title}」`}
                                onClick={() => {
                                  setBindingPageIdx(null);
                                  onDeletePage(globalIdx);
                                }}
                                className={`p-0.5 rounded hover:bg-rose-500/20 text-rose-500 cursor-pointer ${isActive ? 'text-white hover:bg-white/20' : ''}`}
                                title={lang === 'zh' ? '从当前环节移除此页' : 'Remove from this segment'}
                              >
                                <Trash2 size={11} />
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                      {bindingPageIdx === globalIdx && renderBindingEditor(globalIdx)}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      )}

      {/* 搜索框 */}
      <div className="relative">
        <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => {
            const value = e.target.value;
            // 以「/」开头 → 切到命令式快速插入（浮层接管输入，面板回到浏览态）
            if (value.startsWith('/')) {
              setQuickInsertQuery(value);
              setQuickInsertOpen(true);
              setSearchQuery('');
              return;
            }
            setSearchQuery(value);
          }}
          placeholder={
            lang === 'zh' ? '搜索画板组件...（输入 / 快速插入）' : 'Search components... (type / to quick insert)'
          }
          className="w-full pl-8 pr-7 py-1.5 bg-surface border border-theme rounded-xl text-xs text-main placeholder-muted outline-none focus:border-primary-theme focus:ring-1 focus:ring-primary-theme transition-all shadow-2xs"
        />
        {searchQuery && (
          <button
            onClick={() => setSearchQuery('')}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-main cursor-pointer"
          >
            <X size={12} />
          </button>
        )}
      </div>

      {/* 分类药丸 Tab */}
      <div className="flex items-center gap-1 bg-surface border border-theme p-1 rounded-xl shadow-2xs">
        <button
          type="button"
          onClick={() => setActiveTab('all')}
          className={`flex-1 py-1 text-xs rounded-lg transition-all cursor-pointer ${
            activeTab === 'all'
              ? 'bg-surface-secondary text-main font-bold shadow-2xs'
              : 'text-muted hover:text-main font-medium'
          }`}
        >
          {lang === 'zh' ? '全部' : 'All'}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('favorites')}
          className={`flex-1 py-1 text-xs rounded-lg transition-all flex items-center justify-center gap-1 cursor-pointer ${
            activeTab === 'favorites'
              ? 'bg-amber-500/10 text-amber-600 font-bold border border-amber-500/20 shadow-2xs'
              : 'text-muted hover:text-amber-500 font-medium'
          }`}
        >
          <Star size={11} className={activeTab === 'favorites' ? 'fill-amber-500' : ''} />
          <span>{lang === 'zh' ? '常用' : 'Favs'}</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('recent')}
          className={`flex-1 py-1 text-xs rounded-lg transition-all flex items-center justify-center gap-1 cursor-pointer ${
            activeTab === 'recent'
              ? 'bg-primary-theme/10 text-primary-theme font-bold border border-primary-theme/20 shadow-2xs'
              : 'text-muted hover:text-primary-theme font-medium'
          }`}
        >
          <Clock size={11} />
          <span>{lang === 'zh' ? '最近' : 'Recent'}</span>
        </button>
      </div>

      {/* 组件网格列表 */}
      <div className="flex-1 flex flex-col gap-3 overflow-y-auto pr-0.5">
        {filteredItems.length === 0 ? (
          <div className="text-center py-8 text-muted text-xs">
            <Sparkles size={24} className="mx-auto mb-2 opacity-30 text-primary-theme" />
            <p className="font-bold text-main">{lang === 'zh' ? '未找到相关组件' : 'No components found'}</p>
            <p className="text-[11px] mt-1 text-muted">
              {activeTab !== 'all'
                ? lang === 'zh'
                  ? '尝试切换回「全部」标签'
                  : 'Try switching to All tab'
                : lang === 'zh'
                  ? '请更换关键词重新搜索'
                  : 'Try a different keyword'}
            </p>
          </div>
        ) : activeTab !== 'all' || searchQuery.trim() ? (
          <div className="grid grid-cols-2 gap-2">
            {filteredItems.map((item) => (
              <PaletteCard
                key={item.type}
                config={item}
                lang={lang}
                onActivate={handleActivate}
                disabled={readOnly}
                isFavorite={favorites.includes(item.type)}
                onToggleFavorite={handleToggleFavorite}
              />
            ))}
          </div>
        ) : (
          (() => {
            const allGroups = [...PALETTE_GROUPS];
            filteredItems.forEach((item) => {
              if (!allGroups.some((g) => g.id === item.group)) {
                allGroups.push({
                  id: item.group,
                  labelZh: item.group,
                  labelEn: item.group,
                });
              }
            });

            return allGroups.map((group) => {
              const items = filteredItems.filter((i) => i.group === group.id);
              if (items.length === 0) return null;
              const accent = COLOR_THEME[items[0].color] || COLOR_THEME.indigo;
              const isCollapsedGrp = collapsedGroups[group.id];

              return (
                <div key={group.id} className="flex flex-col gap-1.5">
                  <button
                    type="button"
                    onClick={() => toggleGroupCollapse(group.id)}
                    className="flex items-center justify-between px-1.5 py-1 text-left rounded-lg transition-colors cursor-pointer hover:bg-surface-secondary/60"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className={`w-1.5 h-1.5 rounded-full ${accent.groupAccent}`} />
                      <span className={`text-[11px] font-black uppercase tracking-wider ${accent.groupText}`}>
                        {lang === 'zh' ? group.labelZh : group.labelEn}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 text-muted">
                      <span className="text-[10px] font-mono opacity-80">({items.length})</span>
                      {isCollapsedGrp ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                    </div>
                  </button>

                  {!isCollapsedGrp && (
                    <div className="grid grid-cols-2 gap-2">
                      {items.map((item) => (
                        <PaletteCard
                          key={item.type}
                          config={item}
                          lang={lang}
                          onActivate={handleActivate}
                          disabled={readOnly}
                          isFavorite={favorites.includes(item.type)}
                          onToggleFavorite={handleToggleFavorite}
                        />
                      ))}
                    </div>
                  )}
                </div>
              );
            });
          })()
        )}

        {/* 声明式图元卡片扩展 */}
        <ExtensionPointRenderer
          slot="editor.palette_item"
          slotProps={{
            lang,
            onActivate: handleActivate,
            readOnly,
          }}
        />
      </div>

      {/* 命令式快速插入：在组件面板搜索框输入「/」唤起 */}
      <QuickInsertMenu
        isOpen={quickInsertOpen}
        onClose={() => {
          setQuickInsertOpen(false);
          setQuickInsertQuery('');
        }}
        registry={globalQuickInsertRegistry}
        initialQuery={quickInsertQuery}
      />
    </div>
  );
}
