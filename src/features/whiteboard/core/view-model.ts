/**
 * 白板视图决策层（纯函数）。
 *
 * 目的：把「当前该显示哪一页 / 哪个全屏 / 哪些交互被锁」从组件的
 * effect 执行顺序里抽出来，变成可枚举、可表驱动测试的优先级规则。
 *
 * 约束：本文件不依赖 React、DOM、socket 或 store，只做纯计算。
 * 组件与 hook 负责把状态喂进来，并按返回值执行副作用。
 */
import type { WhiteboardPageItem } from '../utils/pagination-utils';
import { getSegmentVisiblePages, isPageVisibleInSegment } from '../utils/pagination-utils';
import { FULLSCREEN_READONLY_INTERACTIVE_ELEMENT_TYPES } from './element-capabilities';
import { DEFAULT_LAYOUTS } from '../../../../packages/core/themes/theme-spec';
import type { ResolvedThemeLayouts } from '../../../../packages/core/themes/theme-spec';

// ── 页面 ──────────────────────────────────────────────────────────────────

export interface InitialPageInput {
  /** 会话恢复页；异步拉取时可能先到 undefined */
  initialPage?: number | null;
  activeSegmentId?: string | null;
  pages: WhiteboardPageItem[];
}

/**
 * 首帧应落在哪一页。
 *
 * 优先级：显式恢复页 > 当前环节绑定的首页 > 第 0 页。
 * 注意 `Number(null) === 0`：历史行为把 null 当作「第 0 页」而非「未指定」，
 * 这里保持同一口径，避免改变恢复逻辑。
 */
export function resolveInitialPageIndex({ initialPage, activeSegmentId, pages }: InitialPageInput): number {
  const target = Number(initialPage);
  if (Number.isFinite(target) && target >= 0) {
    return target;
  }
  if (activeSegmentId) {
    const segmentIndex = pages.findIndex(
      (page) => page.segmentIds?.includes(activeSegmentId) || page.segmentId === activeSegmentId,
    );
    if (segmentIndex !== -1) {
      return segmentIndex;
    }
  }
  return 0;
}

export interface DeferredInitialPageResult {
  /** 是否应把「恢复页已处理」标记为 true（与历史 effect 的 early-return 口径一致） */
  applied: boolean;
  /** 真正需要跳转的页；null 表示不需要跳转 */
  targetPage: number | null;
}

/**
 * 异步到达的会话恢复页只应用一次。
 *
 * 历史行为：第 0 页不触发二次跳转（首帧已经是 0），越界页也不跳转，
 * 但一旦 pages 就绪且 initialPage 有值就标记为已处理。
 */
export function resolveDeferredInitialPage({
  initialPage,
  pages,
}: Pick<InitialPageInput, 'initialPage' | 'pages'>): DeferredInitialPageResult {
  if (!Array.isArray(pages) || pages.length === 0) {
    return { applied: false, targetPage: null };
  }
  if (initialPage === undefined || initialPage === null) {
    return { applied: false, targetPage: null };
  }
  const target = Number(initialPage);
  const targetPage = Number.isFinite(target) && target > 0 && target < pages.length ? target : null;
  return { applied: true, targetPage };
}

export interface SegmentFollowInput {
  activeSegmentId?: string | null;
  previousSegmentId?: string | null;
  currentPage: number;
  pages: WhiteboardPageItem[];
  /** 本次翻页由组件自身发起（手动切页），不应再被环节联动拉走 */
  programmaticPageSwitch?: boolean;
}

export interface SegmentFollowResult {
  targetPage: number | null;
  nextPreviousSegmentId: string | null;
  consumeProgrammaticSwitch: boolean;
  /**
   * 目标环节没有任何可见页（IKW19P ②）：教师端应为其创建首个页面，
   * 而不是停在一张被环节过滤成空数组的页上（表现为白屏画布）。
   */
  createSegmentPage: boolean;
}

/**
 * 教学环节切换时的自动跟随翻页。
 *
 * 优先级与守卫：
 * 1. 程序化翻页标记优先消费，不跟随；
 * 2. 无环节、环节未变化、页面列表为空时不动；
 * 3. 当前页在新环节可见（本环节专属页或未对其隐藏的共享页）时不动；
 * 4. 当前页不可见时，跳到大纲里该环节的首个可见页（与课中
 *    `getPagesForSegment` 的「跳环节首页」口径一致）；
 * 5. 该环节连一个可见页都没有时给出 createSegmentPage 信号，
 *    由调用方决定是否创建（教师端），不再原地停留成白屏。
 */
export function resolveSegmentFollow({
  activeSegmentId,
  previousSegmentId,
  currentPage,
  pages,
  programmaticPageSwitch = false,
}: SegmentFollowInput): SegmentFollowResult {
  const active = activeSegmentId ?? null;

  if (programmaticPageSwitch) {
    return {
      targetPage: null,
      nextPreviousSegmentId: active,
      consumeProgrammaticSwitch: true,
      createSegmentPage: false,
    };
  }

  const previous = previousSegmentId ?? null;
  if (!active || previous === active || !Array.isArray(pages) || pages.length === 0) {
    return {
      targetPage: null,
      nextPreviousSegmentId: active,
      consumeProgrammaticSwitch: false,
      createSegmentPage: false,
    };
  }

  const currentPageItem = pages[currentPage];
  if (currentPageItem && isPageVisibleInSegment(currentPageItem, active)) {
    return {
      targetPage: null,
      nextPreviousSegmentId: active,
      consumeProgrammaticSwitch: false,
      createSegmentPage: false,
    };
  }

  // 当前页越界或不可见（绑定到其它环节 / 已从本环节隐藏）：优先落到大纲首页
  const firstVisible = getSegmentVisiblePages(pages, active)[0];
  if (firstVisible) {
    const targetIndex = pages.findIndex((page) => page.id === firstVisible.id);
    if (targetIndex !== -1) {
      return {
        targetPage: targetIndex,
        nextPreviousSegmentId: active,
        consumeProgrammaticSwitch: false,
        createSegmentPage: false,
      };
    }
  }

  return { targetPage: null, nextPreviousSegmentId: active, consumeProgrammaticSwitch: false, createSegmentPage: true };
}

// ── 全屏 ──────────────────────────────────────────────────────────────────

export interface FullscreenResolutionInput {
  /** 学生端是否跟随教师广播（教师端为 false） */
  followRemoteFullscreen?: boolean;
  remoteBoardElementId?: string | null;
  localBoardElementId?: string | null;
  remoteBrowserElementId?: string | null;
  localBrowserElementId?: string | null;
  /**
   * 铺满白板可见区域（第三种全屏）：只在本地把组件铺到画布视口上，
   * 既不脱离白板，也不进入浏览器原生全屏。
   * 专注锁定下教师会广播该视图，学生端按 remoteFillElementId 跟随。
   */
  localFillElementId?: string | null;
  /** 教师广播的铺满白板组件 id（仅学生在跟随模式下生效） */
  remoteFillElementId?: string | null;
}

export interface FullscreenSurface {
  elementId: string | null;
  isRemote: boolean;
  /** 远程同步视图不可本地退出 */
  dismissible: boolean;
}

export interface FullscreenResolution {
  active: boolean;
  /** 实际呈现的层：browser > board > fill */
  surface: 'browser' | 'board' | 'fill' | null;
  board: FullscreenSurface;
  browser: FullscreenSurface;
  /** 铺满白板可见区域（专注锁定下可远程同步） */
  fill: FullscreenSurface;
  /** 原生浏览器全屏只由本机控制端发起，学生端只跟随占满视口 */
  nativeBrowserFullscreenEnabled: boolean;
}

const normalizeElementId = (elementId: string | null | undefined): string | null =>
  typeof elementId === 'string' && elementId.length > 0 ? elementId : null;

/**
 * 全屏视图优先级。
 *
 * - 同级内：远程 > 本地（教师正在展示时，学生本地最大化不能覆盖）；
 * - 跨级：browser > board > fill（与 WhiteboardFullscreenOverlay 的分支顺序一致）。
 *   fill 只铺满白板可见区域，视觉上被 board / browser 完全覆盖，因此优先级最低。
 */
export function resolveFullscreenView({
  followRemoteFullscreen = false,
  remoteBoardElementId,
  localBoardElementId,
  remoteBrowserElementId,
  localBrowserElementId,
  localFillElementId,
  remoteFillElementId,
}: FullscreenResolutionInput): FullscreenResolution {
  const followRemote = Boolean(followRemoteFullscreen);

  const remoteBoardId = followRemote ? normalizeElementId(remoteBoardElementId) : null;
  const boardId = remoteBoardId ?? normalizeElementId(localBoardElementId);
  const remoteBrowserId = followRemote ? normalizeElementId(remoteBrowserElementId) : null;
  const browserId = remoteBrowserId ?? normalizeElementId(localBrowserElementId);
  // 铺满白板：专注锁定下教师广播的远程视图优先于学生本地 fill。
  const remoteFillId = followRemote ? normalizeElementId(remoteFillElementId) : null;
  const fillId = remoteFillId ?? normalizeElementId(localFillElementId);

  const surface = browserId ? 'browser' : boardId ? 'board' : fillId ? 'fill' : null;

  return {
    active: surface !== null,
    surface,
    board: {
      elementId: boardId,
      isRemote: remoteBoardId !== null,
      dismissible: remoteBoardId === null,
    },
    browser: {
      elementId: browserId,
      isRemote: remoteBrowserId !== null,
      dismissible: remoteBrowserId === null,
    },
    fill: {
      elementId: fillId,
      isRemote: remoteFillId !== null,
      dismissible: remoteFillId === null,
    },
    nativeBrowserFullscreenEnabled: remoteBrowserId === null,
  };
}

// ── 只读（全班专注锁定）────────────────────────────────────────────────────

export interface CanvasReadOnlyPolicy {
  interactive: boolean;
  pointerEvents: 'auto' | 'none';
  toolbarVisible: boolean;
  pageBarVisible: boolean;
  selectionEnabled: boolean;
  contextMenuEnabled: boolean;
  dragEnabled: boolean;
}

/** 画布层：只读时整体关闭编辑能力（组件本体也不可交互）。 */
export function resolveCanvasReadOnlyPolicy(readOnly: boolean): CanvasReadOnlyPolicy {
  const interactive = !readOnly;
  return {
    interactive,
    pointerEvents: interactive ? 'auto' : 'none',
    toolbarVisible: interactive,
    pageBarVisible: interactive,
    selectionEnabled: interactive,
    contextMenuEnabled: interactive,
    dragEnabled: interactive,
  };
}

/**
 * 全屏层：只读时仍保留「学生需要作答」的组件交互，
 * 其余组件盖只读遮罩。口径来自能力表（当前为 quiz / assignment），
 * 不再在这里维护第二份白名单。
 */
export const FULLSCREEN_READONLY_INTERACTIVE_TYPES: ReadonlySet<string> = new Set(
  FULLSCREEN_READONLY_INTERACTIVE_ELEMENT_TYPES,
);

export interface FullscreenReadOnlyPolicy {
  contentInteractive: boolean;
  pointerEvents: 'auto' | 'none';
  showLockCover: boolean;
}

export function resolveFullscreenReadOnlyPolicy({
  readOnly,
  elementType,
  interactiveOverride,
}: {
  readOnly: boolean;
  elementType?: string | null;
  /** 按内容能力显式放行（如可提交的学习面）；未声明时沿用元素类型白名单。 */
  interactiveOverride?: boolean;
}): FullscreenReadOnlyPolicy {
  const typeInteractive = typeof elementType === 'string' && FULLSCREEN_READONLY_INTERACTIVE_TYPES.has(elementType);
  const contentInteractive = !readOnly || interactiveOverride === true || typeInteractive;
  return {
    contentInteractive,
    pointerEvents: contentInteractive ? 'auto' : 'none',
    showLockCover: !contentInteractive,
  };
}

// ── 主题声明式布局（容器层）────────────────────────────────────────────────

export type WhiteboardThemeLayout = ResolvedThemeLayouts['whiteboard'];

export interface WhiteboardThemeLayoutPlan {
  toolbar: {
    position: WhiteboardThemeLayout['toolbarPosition'];
    /** 左侧停靠时为纵向工具轨道；其余位置保持横向单行 */
    orientation: 'horizontal' | 'vertical';
  };
  pageBar: {
    position: WhiteboardThemeLayout['pageBarPosition'];
    /** 悬浮工具栏与底部分页条同时启用时，分页条上移避让 */
    avoidFloatingToolbar: boolean;
  };
  outlineDrawer: WhiteboardThemeLayout['outlineDrawer'];
  propertyPanel: WhiteboardThemeLayout['propertyPanel'];
  showGrid: boolean;
  showMinimap: boolean;
}

/**
 * 把主题白名单布局解析为白板可执行的容器层计划（纯函数）。
 *
 * 缺省（主题未声明 `layouts.whiteboard`）必须与新增该键之前完全一致：
 * 顶栏 + 顶部分页 + 浮层大纲 + 右侧属性栏 + 网格/缩略图开启。
 */
export function resolveWhiteboardThemeLayout(
  layout?: Partial<WhiteboardThemeLayout> | null,
): WhiteboardThemeLayoutPlan {
  // 缺省值统一取主题契约的单一事实源，避免与 resolveSafeLayouts 各写一份
  const defaults = DEFAULT_LAYOUTS.whiteboard;
  const toolbarPosition = layout?.toolbarPosition ?? defaults.toolbarPosition;
  const pageBarPosition = layout?.pageBarPosition ?? defaults.pageBarPosition;
  const outlineDrawer = layout?.outlineDrawer ?? defaults.outlineDrawer;
  const propertyPanel = layout?.propertyPanel ?? defaults.propertyPanel;

  return {
    toolbar: {
      position: toolbarPosition,
      orientation: toolbarPosition === 'left' ? 'vertical' : 'horizontal',
    },
    pageBar: {
      position: pageBarPosition,
      avoidFloatingToolbar: toolbarPosition === 'floating' && pageBarPosition === 'bottom',
    },
    outlineDrawer,
    propertyPanel,
    showGrid: layout?.showGrid ?? defaults.showGrid,
    showMinimap: layout?.showMinimap ?? defaults.showMinimap,
  };
}
