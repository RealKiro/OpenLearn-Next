import React, { useMemo } from 'react';
import {
  LayoutGrid,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Edit3,
  Copy,
  Trash2,
  Plus,
  X,
  FileText,
  Lock,
} from 'lucide-react';
import type { WhiteboardPageItem } from '../InteractiveWhiteboard';
import { isElementVisibleOnPage, isPageVisibleInSegment } from '../utils/pagination-utils';
import { isPlainEnterSubmit } from '../../../utils/keyboard';
import { ExtensionPointRenderer } from '../../../plugin-host/extension-point-renderer';

export interface WhiteboardPageBarProps {
  pages: WhiteboardPageItem[];
  currentPage: number;
  activeSegmentId?: string | null;
  showPageDrawer: boolean;
  setShowPageDrawer: (show: boolean) => void;
  editingPageIdx: number | null;
  setEditingPageIdx: (idx: number | null) => void;
  editingPageTitle: string;
  setEditingPageTitle: (title: string) => void;
  activeMenuPageIdx: number | null;
  setActiveMenuPageIdx: (idx: number | null) => void;
  safeElements: any[];
  handleSwitchPage: (idx: number) => void;
  handleRenamePage: (idx: number, newTitle: string) => void;
  handleDuplicatePage: (idx: number) => void;
  handleMovePage: (idx: number, direction: 'left' | 'right') => void;
  handleDeletePage: (idx: number) => void;
  handleAddPage: () => void;
  /** 主题声明的分页条位置；`hidden` 只保留最小翻页控件，保证翻页始终可用 */
  position?: 'top' | 'bottom' | 'hidden';
  /** 悬浮工具栏与底部分页条同时启用时上移避让 */
  avoidFloatingToolbar?: boolean;
  /** 大纲形态：底部浮层（现有）或左侧无遮罩面板（按大纲按钮开合） */
  drawerMode?: 'overlay' | 'docked';
  /** 是否在大纲里展示缩略图预览块 */
  showMinimap?: boolean;
  /**
   * 分页条排布方式：
   * - `overlay`（默认）：绝对定位悬浮在画布上（兼容旧用法，会遮挡画布内容）；
   * - `inline`：由宿主放进画布外的独立条带，不再与画布内容重叠（Issue IKZ588）。
   */
  dock?: 'overlay' | 'inline';
  /** 是否在本组件内渲染大纲抽屉；宿主可拆到画布容器内单独渲染以保持遮罩锚点 */
  renderDrawer?: boolean;
  /**
   * 是否允许编辑页面大纲（新建/重命名/复制/移动/删除）。
   * 学生端恒为 `false`：只读教师设定好的页面，仅保留翻页与大纲浏览。
   */
  canEditPages?: boolean;
}

export const WhiteboardPageBar: React.FC<WhiteboardPageBarProps> = ({
  pages,
  currentPage,
  activeSegmentId,
  showPageDrawer,
  setShowPageDrawer,
  editingPageIdx,
  setEditingPageIdx,
  editingPageTitle,
  setEditingPageTitle,
  activeMenuPageIdx,
  setActiveMenuPageIdx,
  safeElements,
  handleSwitchPage,
  handleRenamePage,
  handleDuplicatePage,
  handleMovePage,
  handleDeletePage,
  handleAddPage,
  position = 'top',
  avoidFloatingToolbar = false,
  drawerMode = 'overlay',
  showMinimap = true,
  dock = 'overlay',
  renderDrawer = true,
  canEditPages = true,
}) => {
  const visiblePages = useMemo(() => {
    return pages
      .map((p, globalIdx) => ({ page: p, globalIdx }))
      .filter(({ page }) => isPageVisibleInSegment(page, activeSegmentId));
  }, [pages, activeSegmentId]);

  const currentVisibleIdx = visiblePages.findIndex(({ globalIdx }) => globalIdx === currentPage);
  const isHidden = position === 'hidden';
  const isInline = dock === 'inline';
  const fullBarPositionClass = isInline
    ? 'relative z-20 min-w-0 max-w-full'
    : position === 'bottom'
      ? `absolute ${avoidFloatingToolbar ? 'bottom-20' : 'bottom-3'} left-1/2 -translate-x-1/2 z-20`
      : 'absolute top-3 left-1/2 -translate-x-1/2 z-20';
  return (
    <>
      {/* 完整分页条：hidden 时收起，改由下方最小翻页控件兜底 */}
      {!isHidden && (
        <div
          className={`${fullBarPositionClass} flex items-center gap-1.5 whitespace-nowrap bg-surface/90 backdrop-blur-md px-3 py-1.5 rounded-full shadow-lg border border-theme font-sans select-none text-main`}
          data-wb-pagebar-position={position}
          data-wb-pagebar-dock={dock}
        >
          {/* Page Outline / Drawer Button */}
          <button
            onClick={() => setShowPageDrawer(!showPageDrawer)}
            className={`p-1.5 rounded-full transition-colors cursor-pointer flex items-center gap-1 text-xs font-medium ${
              showPageDrawer
                ? 'bg-primary-theme-light text-primary-theme'
                : 'text-muted hover:bg-surface-secondary hover:text-main'
            }`}
            title={canEditPages ? '页面大纲与预览 (Pages Outline)' : '页面大纲与预览（只读，由教师设定）'}
          >
            <LayoutGrid size={15} />
            <span className="hidden sm:inline text-xs font-semibold">大纲 ({visiblePages.length})</span>
            {!canEditPages && (
              <span
                data-wb-pagebar-readonly="true"
                className="hidden items-center gap-0.5 rounded-full bg-surface-secondary px-1.5 py-0.5 text-[10px] font-semibold text-muted sm:flex"
              >
                <Lock size={10} />
                只读
              </span>
            )}
          </button>

          <div className="h-4 w-px bg-border-theme mx-0.5" />

          {/* Previous Page */}
          <button
            onClick={() => {
              if (currentVisibleIdx > 0) {
                handleSwitchPage(visiblePages[currentVisibleIdx - 1].globalIdx);
              }
            }}
            className="p-1 hover:bg-surface-secondary rounded-full text-muted hover:text-main disabled:opacity-30 disabled:hover:bg-transparent transition-colors cursor-pointer"
            disabled={currentVisibleIdx <= 0}
            title="上一页"
          >
            <ChevronLeft size={16} />
          </button>

          {/* Page Tabs */}
          <div className="flex items-center gap-1 min-w-0 max-w-[500px] overflow-x-auto no-scrollbar py-0.5">
            {visiblePages.map(({ page: pageItem, globalIdx }, localIdx) => {
              const isActive = globalIdx === currentPage;
              const isEditing = editingPageIdx === globalIdx;
              return (
                <div key={pageItem.id || globalIdx} className="relative group flex items-center">
                  {isEditing ? (
                    <input
                      type="text"
                      autoFocus
                      value={editingPageTitle}
                      onChange={(e) => setEditingPageTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (isPlainEnterSubmit(e)) {
                          e.preventDefault();
                          handleRenamePage(globalIdx, editingPageTitle);
                        }
                        if (e.key === 'Escape') setEditingPageIdx(null);
                      }}
                      onBlur={() => handleRenamePage(globalIdx, editingPageTitle)}
                      className="px-2 py-0.5 text-xs font-bold bg-surface border border-primary-theme rounded-full outline-none w-28 text-main shadow-2xs"
                    />
                  ) : (
                    <button
                      onClick={() => handleSwitchPage(globalIdx)}
                      onDoubleClick={
                        canEditPages
                          ? () => {
                              setEditingPageIdx(globalIdx);
                              setEditingPageTitle(pageItem.title);
                            }
                          : undefined
                      }
                      className={`px-3 py-1 rounded-full text-xs font-bold transition-all cursor-pointer flex items-center gap-1 border ${
                        isActive
                          ? 'bg-primary-theme text-white border-primary-theme shadow-2xs'
                          : 'text-muted hover:bg-surface-secondary hover:text-main border-transparent'
                      }`}
                      title={canEditPages ? '双击重命名' : '页面由教师设定'}
                    >
                      <span className="truncate max-w-[120px]">{pageItem.title}</span>
                    </button>
                  )}

                  {/* Quick Menu Button（只读大纲下不提供页面结构编辑入口） */}
                  {canEditPages && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setActiveMenuPageIdx(activeMenuPageIdx === globalIdx ? null : globalIdx);
                      }}
                      className={`p-0.5 rounded-full hover:bg-black/10 transition-colors ml-[-4px] z-10 ${
                        isActive ? 'text-white/80 hover:text-white' : 'text-muted hover:text-main'
                      }`}
                      title="页面选项"
                    >
                      <ChevronDown size={12} />
                    </button>
                  )}

                  {/* Dropdown Options Menu */}
                  {canEditPages && activeMenuPageIdx === globalIdx && (
                    <div
                      className="absolute top-full mt-2 left-1/2 -translate-x-1/2 bg-surface rounded-xl shadow-xl border border-theme py-1 w-36 z-50 text-xs font-normal text-main"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        onClick={() => {
                          setEditingPageIdx(globalIdx);
                          setEditingPageTitle(pageItem.title);
                          setActiveMenuPageIdx(null);
                        }}
                        className="w-full px-3 py-1.5 text-left text-main hover:bg-primary-theme-light hover:text-primary-theme flex items-center gap-2 cursor-pointer"
                      >
                        <Edit3 size={13} /> 重命名
                      </button>
                      <button
                        onClick={() => {
                          handleDuplicatePage(globalIdx);
                          setActiveMenuPageIdx(null);
                        }}
                        className="w-full px-3 py-1.5 text-left text-main hover:bg-primary-theme-light hover:text-primary-theme flex items-center gap-2 cursor-pointer"
                      >
                        <Copy size={13} /> 复制页面
                      </button>

                      {localIdx > 0 && (
                        <button
                          onClick={() => {
                            handleMovePage(globalIdx, 'left');
                            setActiveMenuPageIdx(null);
                          }}
                          className="w-full px-3 py-1.5 text-left text-main hover:bg-primary-theme-light hover:text-primary-theme flex items-center gap-2 cursor-pointer"
                        >
                          <ChevronLeft size={13} /> 向左移动
                        </button>
                      )}

                      {localIdx < visiblePages.length - 1 && (
                        <button
                          onClick={() => {
                            handleMovePage(globalIdx, 'right');
                            setActiveMenuPageIdx(null);
                          }}
                          className="w-full px-3 py-1.5 text-left text-main hover:bg-primary-theme-light hover:text-primary-theme flex items-center gap-2 cursor-pointer"
                        >
                          <ChevronRight size={13} /> 向右移动
                        </button>
                      )}

                      <div className="my-1 border-t border-theme" />
                      <button
                        onClick={() => {
                          handleDeletePage(globalIdx);
                          setActiveMenuPageIdx(null);
                        }}
                        className="w-full px-3 py-1.5 text-left text-rose-500 hover:bg-rose-500/10 flex items-center gap-2 cursor-pointer disabled:opacity-30"
                        disabled={pages.length <= 1}
                      >
                        <Trash2 size={13} /> 删除页面
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Add Page Button（只读大纲下隐藏） */}
          {canEditPages && (
            <button
              onClick={() => handleAddPage()}
              className="p-1 hover:bg-primary-theme-light hover:text-primary-theme text-muted rounded-full transition-colors cursor-pointer ml-0.5"
              title="新建白板页面"
            >
              <Plus size={16} />
            </button>
          )}

          {/* Next Page */}
          <button
            onClick={() => {
              if (currentVisibleIdx >= 0 && currentVisibleIdx < visiblePages.length - 1) {
                handleSwitchPage(visiblePages[currentVisibleIdx + 1].globalIdx);
              }
            }}
            className="p-1 hover:bg-surface-secondary rounded-full text-muted hover:text-main disabled:opacity-30 disabled:hover:bg-transparent transition-colors cursor-pointer"
            disabled={currentVisibleIdx === -1 || currentVisibleIdx >= visiblePages.length - 1}
            title="下一页"
          >
            <ChevronRight size={16} />
          </button>

          {/* Plugin Pagebar Actions */}
          <div className="empty:hidden flex items-center gap-1 ml-0.5 pl-1 border-l border-theme">
            <ExtensionPointRenderer
              slot="whiteboard.pagebar.action"
              slotProps={{
                pages,
                currentPage,
                activeSegmentId,
                onSwitchPage: handleSwitchPage,
              }}
            />
          </div>
        </div>
      )}

      {/* 主题隐藏完整分页条时，仍保留最小翻页控件（必选控件：翻页） */}
      {isHidden && (
        <div
          className={`${
            isInline ? 'relative z-20 min-w-0 max-w-full' : 'absolute top-3 right-3 z-20'
          } flex items-center gap-1 bg-surface/90 backdrop-blur-md px-2 py-1 rounded-full shadow-lg border border-theme font-sans select-none text-main`}
          data-wb-pagebar-position="hidden"
          data-wb-pagebar-dock={dock}
        >
          {/* 大纲入口不能随完整分页条一起消失：docked/overlay 大纲仍需可开合 */}
          <button
            onClick={() => setShowPageDrawer(!showPageDrawer)}
            className="p-1 hover:bg-surface-secondary rounded-full text-muted hover:text-main transition-colors cursor-pointer"
            title={canEditPages ? '页面大纲与预览 (Pages Outline)' : '页面大纲与预览（只读，由教师设定）'}
          >
            <LayoutGrid size={15} />
          </button>

          <div className="h-4 w-px bg-border-theme mx-0.5" />

          <button
            onClick={() => {
              if (currentVisibleIdx > 0) handleSwitchPage(visiblePages[currentVisibleIdx - 1].globalIdx);
            }}
            className="p-1 hover:bg-surface-secondary rounded-full text-muted hover:text-main disabled:opacity-30 disabled:hover:bg-transparent transition-colors cursor-pointer"
            disabled={currentVisibleIdx <= 0}
            title="上一页"
          >
            <ChevronLeft size={16} />
          </button>
          <span className="px-1 text-xs font-bold text-main">
            {visiblePages.length === 0 ? '0 / 0' : `${currentVisibleIdx + 1} / ${visiblePages.length}`}
          </span>
          <button
            onClick={() => {
              if (currentVisibleIdx >= 0 && currentVisibleIdx < visiblePages.length - 1) {
                handleSwitchPage(visiblePages[currentVisibleIdx + 1].globalIdx);
              }
            }}
            className="p-1 hover:bg-surface-secondary rounded-full text-muted hover:text-main disabled:opacity-30 disabled:hover:bg-transparent transition-colors cursor-pointer"
            disabled={currentVisibleIdx === -1 || currentVisibleIdx >= visiblePages.length - 1}
            title="下一页"
          >
            <ChevronRight size={16} />
          </button>
        </div>
      )}

      {/* Page Outline & Thumbnail Drawer Overlay */}
      {renderDrawer && (
        <WhiteboardPageDrawer
          pages={pages}
          currentPage={currentPage}
          activeSegmentId={activeSegmentId}
          showPageDrawer={showPageDrawer}
          setShowPageDrawer={setShowPageDrawer}
          safeElements={safeElements}
          setEditingPageIdx={setEditingPageIdx}
          setEditingPageTitle={setEditingPageTitle}
          handleSwitchPage={handleSwitchPage}
          handleDuplicatePage={handleDuplicatePage}
          handleMovePage={handleMovePage}
          handleDeletePage={handleDeletePage}
          handleAddPage={handleAddPage}
          drawerMode={drawerMode}
          showMinimap={showMinimap}
          canEditPages={canEditPages}
        />
      )}
    </>
  );
};

export interface WhiteboardPageDrawerProps {
  pages: WhiteboardPageItem[];
  currentPage: number;
  activeSegmentId?: string | null;
  showPageDrawer: boolean;
  setShowPageDrawer: (show: boolean) => void;
  safeElements: any[];
  setEditingPageIdx: (idx: number | null) => void;
  setEditingPageTitle: (title: string) => void;
  handleSwitchPage: (idx: number) => void;
  handleDuplicatePage: (idx: number) => void;
  handleMovePage: (idx: number, direction: 'left' | 'right') => void;
  handleDeletePage: (idx: number) => void;
  handleAddPage: () => void;
  drawerMode?: 'overlay' | 'docked';
  showMinimap?: boolean;
  /** 只读大纲：仅浏览与翻页，不渲染新建/重命名/复制/移动/删除入口 */
  canEditPages?: boolean;
}

/**
 * 页面大纲与缩略图抽屉（独立组件）。
 *
 * 宿主可把它挂到画布容器内，保证遮罩/停靠面板的定位锚点仍是画布本身；
 * 分页条则可以单独放到画布外的条带里（Issue IKZ588）。
 */
export const WhiteboardPageDrawer: React.FC<WhiteboardPageDrawerProps> = ({
  pages,
  currentPage,
  activeSegmentId,
  showPageDrawer,
  setShowPageDrawer,
  safeElements,
  setEditingPageIdx,
  setEditingPageTitle,
  handleSwitchPage,
  handleDuplicatePage,
  handleMovePage,
  handleDeletePage,
  handleAddPage,
  drawerMode = 'overlay',
  showMinimap = true,
  canEditPages = true,
}) => {
  const visiblePages = useMemo(() => {
    return pages
      .map((p, globalIdx) => ({ page: p, globalIdx }))
      .filter(({ page }) => isPageVisibleInSegment(page, activeSegmentId));
  }, [pages, activeSegmentId]);

  if (!showPageDrawer) return null;

  return (
    <div
      className={
        drawerMode === 'docked'
          ? 'absolute left-3 top-3 bottom-3 z-30 flex flex-col justify-start pointer-events-auto font-sans w-80 max-w-[85%]'
          : 'absolute inset-0 bg-slate-950/40 backdrop-blur-xs z-30 flex items-center justify-center p-4 pointer-events-auto font-sans'
      }
      data-wb-outline-drawer={drawerMode}
      onClick={drawerMode === 'docked' ? undefined : () => setShowPageDrawer(false)}
    >
      <div
        className={
          drawerMode === 'docked'
            ? 'bg-surface/95 backdrop-blur-xl border border-theme rounded-xl shadow-2xl p-4 max-h-full flex flex-col w-full animate-in slide-in-from-left duration-200 text-main'
            : 'bg-surface/95 backdrop-blur-xl border border-theme rounded-2xl shadow-2xl p-4 max-h-full flex flex-col w-full max-w-5xl animate-in fade-in-0 zoom-in-95 duration-200 text-main'
        }
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-theme shrink-0">
          <div className="flex items-center gap-2">
            <LayoutGrid className="w-5 h-5 text-primary-theme" />
            <h3 className="font-bold text-main text-sm">白板页面大纲与预览</h3>
            <span className="px-2 py-0.5 bg-primary-theme-light text-primary-theme text-xs rounded-full font-semibold">
              共 {visiblePages.length} 页
            </span>
            {!canEditPages && (
              <span
                data-wb-outline-readonly="true"
                className="inline-flex items-center gap-1 px-2 py-0.5 bg-surface-secondary text-muted text-xs rounded-full font-semibold"
              >
                <Lock size={11} /> 只读
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <div className="empty:hidden flex items-center gap-1.5">
              <ExtensionPointRenderer
                slot="whiteboard.page_drawer.action"
                slotProps={{
                  pages,
                  currentPage,
                  activeSegmentId,
                  onCloseDrawer: () => setShowPageDrawer(false),
                }}
              />
            </div>
            {canEditPages && (
              <button
                onClick={() => handleAddPage()}
                className="px-3 py-1.5 bg-primary-theme hover:bg-primary-theme-hover text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
              >
                <Plus size={14} /> 新建页面
              </button>
            )}
            <button
              onClick={() => setShowPageDrawer(false)}
              className="p-1.5 hover:bg-surface-secondary rounded-full text-muted hover:text-main transition-colors cursor-pointer"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Pages Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 py-4 overflow-y-auto min-h-0">
          {visiblePages.map(({ page: p, globalIdx }, localIdx) => {
            const isActive = globalIdx === currentPage;
            const pageElementCount = safeElements.filter((el) =>
              isElementVisibleOnPage(el, p, globalIdx, activeSegmentId),
            ).length;

            return (
              <div
                key={p.id || globalIdx}
                onClick={() => {
                  handleSwitchPage(globalIdx);
                  setShowPageDrawer(false);
                }}
                className={`relative flex flex-col p-3 rounded-xl border-2 transition-all cursor-pointer group bg-surface ${
                  isActive
                    ? 'border-primary-theme bg-primary-theme-light/30 shadow-md ring-2 ring-[var(--color-primary)]/20'
                    : 'border-theme hover:border-primary-theme hover:shadow-sm'
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <span
                    className={`text-xs font-extrabold px-2 py-0.5 rounded-md ${
                      isActive ? 'bg-primary-theme text-white' : 'bg-surface-secondary text-muted'
                    }`}
                  >
                    P{localIdx + 1}
                  </span>
                  {isActive && (
                    <span className="text-xs font-bold text-primary-theme bg-primary-theme-light px-1.5 py-0.5 rounded">
                      当前激活
                    </span>
                  )}
                </div>

                {showMinimap && (
                  <div className="h-20 bg-surface-secondary border border-theme rounded-lg flex flex-col items-center justify-center mb-2 overflow-hidden relative">
                    <FileText size={24} className={isActive ? 'text-primary-theme' : 'text-subtle'} />
                    <span className="text-xs text-muted font-medium mt-1">{pageElementCount} 个组件/笔画</span>
                  </div>
                )}

                <div className="font-bold text-xs text-main truncate mb-1" title={p.title}>
                  {p.title}
                </div>

                {canEditPages && (
                  <div
                    className="flex items-center justify-between pt-2 border-t border-theme text-muted text-xs"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      onClick={() => {
                        setEditingPageIdx(globalIdx);
                        setEditingPageTitle(p.title);
                      }}
                      className="hover:text-primary-theme p-1 rounded hover:bg-surface-secondary transition-colors"
                      title="重命名"
                    >
                      <Edit3 size={13} />
                    </button>
                    <button
                      onClick={() => handleDuplicatePage(globalIdx)}
                      className="hover:text-primary-theme p-1 rounded hover:bg-surface-secondary transition-colors"
                      title="复制页面"
                    >
                      <Copy size={13} />
                    </button>
                    {localIdx > 0 && (
                      <button
                        onClick={() => handleMovePage(globalIdx, 'left')}
                        className="hover:text-primary-theme p-1 rounded hover:bg-surface-secondary transition-colors"
                        title="向左移"
                      >
                        <ChevronLeft size={13} />
                      </button>
                    )}
                    {localIdx < visiblePages.length - 1 && (
                      <button
                        onClick={() => handleMovePage(globalIdx, 'right')}
                        className="hover:text-primary-theme p-1 rounded hover:bg-surface-secondary transition-colors"
                        title="向右移"
                      >
                        <ChevronRight size={13} />
                      </button>
                    )}
                    <button
                      onClick={() => handleDeletePage(globalIdx)}
                      className="hover:text-rose-500 p-1 rounded hover:bg-rose-500/10 transition-colors disabled:opacity-30"
                      disabled={pages.length <= 1}
                      title="删除页面"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
