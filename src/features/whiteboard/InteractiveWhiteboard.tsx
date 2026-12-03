import React, {
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  useCallback,
  useMemo,
  forwardRef,
  useImperativeHandle,
  lazy,
  Suspense,
} from 'react';
import { createPortal } from 'react-dom';
import { Stage, Layer, Rect, Circle, Line, Text as KonvaText, Group } from 'react-konva';
import {
  MousePointer2,
  Square,
  Circle as CircleIcon,
  PenTool,
  Type,
  Presentation,
  Trash2,
  Plus,
  FileText,
  Highlighter,
  Sparkles,
  HelpCircle,
  Upload,
  Blocks,
  Globe,
  Layers,
  SlidersHorizontal,
} from 'lucide-react';
import { Html } from 'react-konva-utils';
import { v7 as uuidv7 } from 'uuid';
import { getSocketInstance } from '../../services/socket-service';
import { frontendEventBus } from '../../services/event-bus';
import { useThemeStore } from '../../store/themeStore';
import { useFontSizeStore } from '../../store/fontSizeStore';
import {
  toTileCandidate,
  isTileableType,
  extractGeometry,
  sameGeometry,
  findNeighborInDirection,
  findTileUnderPoint,
  detectDropZoneAction,
  type TileCandidate,
  type BoxWithId,
  type TilingDirection,
  type TilingSplitter,
  type DropZoneAction,
  type DropZoneActionType,
  type StackDirection,
} from './utils/auto-tiling';
import { parseElementData } from './utils/element-cache';
import { resolveCanvasReadOnlyPolicy, resolveSegmentFollow } from './core/view-model';
import type { TilingBroadcastState } from './core/tiling-protocol';
import { useFullscreenPresenter } from './hooks/useFullscreenPresenter';
import {
  filterCurrentPageElements,
  isElementDataVisibleOnPage,
  isElementVisibleOnPage,
  type WhiteboardPageItem,
  type WhiteboardSegmentOption,
} from './utils/pagination-utils';
import {
  isVisibleElementType,
  getDefaultElementSize,
  resolveElementTitle,
  resolveElementText,
} from './core/element-capabilities';
import {
  createDeleteHistoryEntry,
  createElementHistory,
  createMoveHistoryEntry,
  popElementHistory,
  pushElementHistory,
  pushMoveHistory,
  type ElementHistoryEntry,
} from './core/element-history';
import {
  createTextDraft,
  isBlankText,
  measureTextWidth,
  TEXT_DEFAULT_FONT_SIZE,
  toTextElementData,
  type TextDraft,
} from './core/text-object';
import { WhiteboardTextEditor } from './components/WhiteboardTextEditor';
import { computeContentBounds, resolveCanvasLayout, toCanvasPoint } from './utils/canvas-bounds';
import { clampOverlayPosition, runScopedTransition } from './utils/modern-web-utils';
import { measurePaddingBox, measureScrollbarThickness } from './utils/scrollbar-thickness';
import { whiteboardViewStore, useWhiteboardViewStore } from '../../store/whiteboardViewStore';
import { usePluginHostStore } from '../../plugin-host/plugin-host-store';
import { ExtensionPointRenderer } from '../../plugin-host/extension-point-renderer';
import { themeManager } from './theme';

import { WidgetTitleBar } from './widgets/WidgetTitleBar';
import { WidgetFrame } from './widgets/WidgetFrame';
import { useBrowserFullscreen } from './widgets/useBrowserFullscreen';
import { BrowserFullscreenHost } from './widgets/BrowserFullscreenHost';
import { PluginCardRenderer } from './widgets/PluginCardRenderer';
import { RollCallWrapper } from './widgets/RollCallWrapper';
import { CodeSandboxWrapper } from './widgets/CodeSandboxWrapper';
import { MathGraphWrapper } from './widgets/MathGraphWrapper';
import { HelloWorldWrapper } from './widgets/HelloWorldWrapper';
import { LearningSurfaceHost } from '../learning-surface/LearningSurfaceHost';
import { CoursewareHost } from '../courseware/CoursewareHost';
import { CoursewareScoresOverlay } from '../courseware/CoursewareScoresOverlay';
import { isTypingTarget } from '../learning-surface/keyboard';
import { WhiteboardToolbar } from './components/WhiteboardToolbar';
import { DeferredMountWhenVisible } from './components/DeferredMountWhenVisible';
import { WhiteboardPageBar, WhiteboardPageDrawer } from './components/WhiteboardPageBar';
import { useWhiteboardPageBarPortalTarget } from './page-bar-portal';
import { WhiteboardDialog } from './components/WhiteboardDialog';
import { AssignmentSubmitDialog } from './components/AssignmentSubmitDialog';
import { WhiteboardPropertiesSidebar, type ElementUpdateResult } from './components/WhiteboardPropertiesSidebar';
import { WhiteboardEmptyState } from './components/WhiteboardEmptyState';
import { WhiteboardFullscreenOverlay } from './components/WhiteboardFullscreenOverlay';
import { WhiteboardTilingOverlay } from './components/WhiteboardTilingOverlay';
import { useAutoTilingState } from './hooks/useAutoTilingState';
import { useRemoteTilingLayout } from './hooks/useRemoteTilingLayout';
import { useQuizIngest } from './hooks/useQuizIngest';
import { useWhiteboardPages } from './hooks/useWhiteboardPages';
import { useWhiteboardDrop } from './hooks/useWhiteboardDrop';
import { fullscreenRendererRegistry } from './fullscreen/FullscreenRendererRegistry';
import { QuizFullscreenView } from './fullscreen/QuizFullscreenView';
import { WhiteboardEventPanel, useWhiteboardEventListener } from './events';
import { resolveWhiteboardThemeLayout } from './core/view-model';
import { paletteItemRegistry } from '../teacher/lesson-editor/palette-item-registry';

/**
 * PPTX 演示图元按需加载。
 *
 * `pptx-react-viewer` 及其依赖在生产构建中约 8.4 MB，是白板依赖闭包里最大的单项，
 * 但它只服务 `presentation` 一种图元。静态引入意味着**任何打开白板的课堂都会下载它**。
 * 改为 lazy 后，只有画布上真正出现演示图元时才加载这部分体积。
 */
const RevealPresentationWrapper = lazy(() =>
  import('./widgets/RevealPresentationWrapper').then((m) => ({ default: m.RevealPresentationWrapper })),
);

// ── 自定义全屏渲染器注册 ─────────────────────────────────────────────────

/**
 * 只有 quiz 保留宿主注册的专用渲染器。
 *
 * 其余类型（assignment / rollcall / timer / html-applet）原先也各注册了一个，
 * 但那批是**逐类型手写的第二套实现**，与画布内的真实组件必然漂移：
 * assignment 的全屏版渲染出一个「Upload File」假按钮 —— 没有任何 onClick，
 * 而画布内的真实组件是「提交作业」且绑定提交逻辑；rollcall / timer 则丢掉了
 * 全部操作能力。它们现已被宿主的 renderContent（真实组件）取代。
 *
 * quiz 保留是因为 QuizFullscreenView 并非简化版，而是带提交、评分与成绩表格的
 * 完整实现，且有独立单测覆盖。
 */
// quiz 的渲染器是宿主注册的完整实现（提交 + 评分 + 成绩表格，有独立单测覆盖），
// 走「宿主保留」通道而非插件通道
fullscreenRendererRegistry.registerHostBuiltin('quiz', QuizFullscreenView);

/**
 * 画布内容底部的留白（像素）。
 *
 * 画布逻辑高度 = max(容器可视高, 内容底边 + 该留白)。留白让最下方的图元
 * 不会紧贴画布边缘 —— 否则它的缩放手柄/标签会被画布边界切掉。
 */
const CANVAS_CONTENT_PADDING = 80;

const ReadOnlyLockCover: React.FC<{ title?: string }> = ({ title = '教师已开启全班专注锁定，当前为只读演示视图' }) => (
  <div
    data-testid="whiteboard-readonly-lock-cover"
    className="absolute inset-0 z-50 bg-transparent cursor-not-allowed select-none"
    style={{ pointerEvents: 'auto' }}
    onClick={(e) => {
      e.stopPropagation();
      e.preventDefault();
    }}
    onPointerDown={(e) => {
      e.stopPropagation();
      e.preventDefault();
    }}
    onMouseDown={(e) => {
      e.stopPropagation();
      e.preventDefault();
    }}
    onTouchStart={(e) => {
      e.stopPropagation();
      e.preventDefault();
    }}
    title={title}
  />
);

interface WhiteboardElement {
  id: string;
  type: string;
  data: string;
}

/**
 * 可以用方向键微调的元素类型。
 *
 * 只包含「纯图元」：演示文稿、测验、点名等插件组件自己接管方向键
 * （如 RevealPresentationWrapper 用左右键翻页），白板不应再去改它们的位置。
 */
const NUDGEABLE_ELEMENT_TYPES = new Set(['text', 'pen', 'highlighter', 'rectangle', 'circle', 'shape']);

/**
 * Konva 节点位置的最小结构。
 *
 * Konva 的 `x()` / `y()` 是 getter/setter 合一（读回坐标 / 写入坐标），
 * 拖拽事件里我们只需要这两件事。
 */
interface KonvaNodeLike {
  x(): number;
  x(value: number): void;
  y(): number;
  y(value: number): void;
}

/** Konva 拖拽事件的最小结构（只要节点坐标就够）。 */
interface KonvaNodeEvent {
  target: KonvaNodeLike;
}

/**
 * 给元素一个人类可读的短标签（用于删除提示与撤销播报）。
 *
 * 优先用标题，其次用文字内容，最后回落到类型兜底名 —— 提示条里写
 * 「已删除「函数图像」」远比「已删除元素」有用。
 */
function describeElementLabel(type: string, data: Record<string, unknown> | null): string {
  const title = data && typeof data.title === 'string' ? data.title.trim() : '';
  if (title) return title.slice(0, 24);
  const text = data && typeof data.text === 'string' ? data.text.trim() : '';
  if (text) return text.slice(0, 24);
  if (type === 'text') return '文字对象';
  if (type === 'pen' || type === 'highlighter') return '笔迹';
  if (type === 'rectangle' || type === 'shape') return '矩形';
  if (type === 'circle') return '圆形';
  return '白板元素';
}

export interface InteractiveWhiteboardProps {
  lessonId: string;
  elements: WhiteboardElement[];
  /**
   * 新增白板元素。
   *
   * `options.elementId` 让调用方自带元素 id（IKZ57Y）：文字对象新建后需要**立刻**
   * 选中并进入编辑态，而服务端回包要等一个往返；客户端生成 id 后可以立即反馈，
   * 撤销删除时也能用同一个 id 原样恢复。
   * 返回值允许是新建元素的 id（宿主可选实现），未实现时以 `options.elementId` 为准。
   */
  onElementAdd: (type: string, data: any, options?: { elementId?: string }) => Promise<string | void>;
  onElementUpdate?: (elementId: string, data: any) => Promise<void>;
  onElementDelete?: (elementId: string) => Promise<void>;
  onClearBoard?: () => Promise<void>;
  onRefresh?: () => void;
  enableAutoAI?: boolean;
  activeSegmentId?: string | null;
  onSegmentSync?: (segmentId: string) => void;
  /** 清单声明的课堂插件工具（原底部「互动工具」面板数据源，现移至工具栏插件区） */
  classroomTools?: any[];
  /** 执行一个插件工具（下发 commandType） */
  onExecuteTool?: (tool: any) => void | Promise<void>;
  /** 会话恢复：教师重进课堂时恢复到的白板页（只应用一次） */
  initialPage?: number;
  userRole?: 'teacher' | 'student';
  isEditMode?: boolean;
  /**
   * 只读跟随模式（全班专注锁定）：隐藏工具栏与页面栏、禁止绘制/删除/右键菜单，
   * 但保留插件组件本体（测验、点名、演示文稿等）的交互能力。
   */
  readOnly?: boolean;
  /**
   * 当前课堂所属班级 ID（用于白板作业卡自动绑定所属班级）
   */
  classId?: string | null;
  /**
   * 学生端查看者身份（供白板内的插件挂件在共享数据中标注作者）。
   * 教师端不传。
   */
  studentId?: string | null;
  studentName?: string | null;
  /**
   * 教师端（互动课堂实时授课）：最大化 / 退出最大化组件时广播给同课节的学生端，
   * 让学生的屏幕与教师保持一致。
   */
  broadcastFullscreen?: boolean;
  /**
   * 教师端（专注锁定下）：铺满白板时把视图广播给同课节学生端，
   * 学生跟随且不可本地退出。非专注锁定时保持铺满白板为纯本地视图。
   */
  broadcastFillToStudents?: boolean;
  /**
   * 教师端：广播的班级 id（`class-<id>` 房间）。带上后即使学生处于
   * 作业工作区（已 leave-lesson）或从学习面板直接打开作业也能收到同步。
   */
  fullscreenBroadcastClassId?: string | null;
  /**
   * 学生端：跟随教师广播的最大化视图，且不可在本地关闭
   * （关闭按钮隐藏、ESC 不生效，仅教师退出最大化时退出）。
   */
  followRemoteFullscreen?: boolean;
  /**
   * 教师端（互动课堂实时授课）：把白板**平铺状态**广播给同课节学生端。
   *
   * Issue IL043R：平铺结果是以教师画布的绝对像素写进元素数据的，
   * 学生端照搬像素在尺寸不同的屏幕上必然错位。这里只广播**状态**，
   * 学生端拿��后用自己的画布尺寸重算同一套平铺算法。
   */
  broadcastTiling?: boolean;
  /**
   * 学生端：跟随教师的平铺状态，在自己的屏幕上实现平铺效果。
   *
   * 关闭时学生端按服务端数据渲染（即教师同步过来的绝对像素）。
   */
  followRemoteTiling?: boolean;
  /**
   * 白板全屏/最大化状态变化回调（通知外层容器，如 LiveClassroomView 跨窗口信道广播）
   */
  onFullscreenSync?: (elementId: string | null, mode?: 'board' | 'browser' | 'fill') => void;
  /** 是否隐藏画布内的白板分页大纲栏（例如已在外层备课边栏中独立渲染大纲） */
  hidePageBar?: boolean;
  /**
   * 页面大纲只读（学生端）：允许翻页与浏览大纲，但禁止新建/重命名/复制/移动/删除页面。
   * 学生端页面清单由教师设定并随广播同步，本地编辑会被下一次 `page-meta-update` 覆盖，
   * 因此直接关掉入口（配合 useWhiteboardPages 的写入守卫双重保险）。
   */
  pagesReadOnly?: boolean;
  /** 宿主注入到工具栏右侧的附加内容（如课堂倒计时）。 */
  toolbarExtras?: React.ReactNode;
  /** 页面列表与当前页状态回调，供外层边栏渲染大纲 */
  onPagesStateChange?: (state: { pages: WhiteboardPageItem[]; currentPage: number }) => void;
  /**
   * 课节环节清单（`{ id, title }[]`）。
   * 供页面绑定控件与删除确认文案解析环节标题；未提供时不暴露环节绑定修改。
   */
  segments?: readonly WhiteboardSegmentOption[];
  /** 组件拖拽状态变化通知（支持外部大纲与环节等区域感知与高亮） */
  onElementDragChange?: (state: WhiteboardDragState | null) => void;
  /** 检查指针释放是否由外部 Drop Target（大纲/环节）接管。若返回 true，内部跳过画布重绘与平铺 */
  onElementDropCheck?: (e: PointerEvent, elementId: string) => boolean;
}

export interface WhiteboardDragState {
  elementId: string;
  elementType: string;
  elementData: Record<string, any>;
  clientX: number;
  clientY: number;
  initialPage: number;
  initialSegmentId?: string | null;
}

export type { WhiteboardPageItem } from './utils/pagination-utils';
export { DEFAULT_WHITEBOARD_PAGES } from './utils/pagination-utils';

/**
 * 元素类型的缺省尺寸表 —— 渲染与自动平铺共用同一份，避免两处尺寸规则漂移。
 * plugin 类型允许 data 覆盖，其余类型以本表为准。
 */

/**
 * 判定「这是一次真正的拖拽」所需的最小指针位移（px）。
 *
 * 指针未越过该阈值时，释放不触发拖放到页/环节 —— 否则组件恰好覆盖在环节栏上方时，
 * 双击标题栏（两轮零位移 pointerdown/up）会被误判成「把组件丢进了那个环节」，
 * 组件的 page/segmentId 被改写后从当前视图消失。取值与浏览器判定拖拽的常见阈值一致。
 */
export const DRAG_ACTIVATION_THRESHOLD_PX = 4;

// 命令式接口：供外部（如备课画板点击添加）在画板中央插入元素，以及操作页面
export interface WhiteboardHandle {
  addElementAtCenter: (type: string, contentData: Record<string, any>) => Promise<void>;
  switchPage?: (idx: number) => void;
  addPage?: (customTitle?: string) => void;
  deletePage?: (idx: number) => void;
  renamePage?: (idx: number, newTitle: string) => void;
  duplicatePage?: (idx: number) => void;
  deletePageGlobally?: (idx: number) => void;
  togglePageSegment?: (idx: number, segmentId: string) => void;
  movePage?: (idx: number, direction: 'left' | 'right') => void;
  moveElementToPage?: (elementId: string, targetPageIndex: number) => Promise<void>;
  moveElementToSegment?: (elementId: string, targetSegmentId: string) => Promise<void>;
}

export const InteractiveWhiteboard = forwardRef<WhiteboardHandle, InteractiveWhiteboardProps>(
  (
    {
      lessonId,
      elements,
      onElementAdd,
      onElementUpdate,
      onElementDelete,
      onClearBoard,
      onRefresh,
      enableAutoAI,
      activeSegmentId,
      onSegmentSync,
      initialPage,
      classroomTools,
      onExecuteTool,
      userRole = 'teacher',
      isEditMode = true,
      readOnly = false,
      classId,
      studentId,
      studentName,
      broadcastFullscreen = false,
      broadcastFillToStudents = false,
      fullscreenBroadcastClassId = null,
      followRemoteFullscreen = false,
      broadcastTiling = false,
      followRemoteTiling = false,
      onFullscreenSync,
      hidePageBar = false,
      pagesReadOnly = false,
      toolbarExtras,
      onPagesStateChange,
      segments,
      onElementDragChange,
      onElementDropCheck,
    }: InteractiveWhiteboardProps,
    ref,
  ) => {
    // 防御：确保 elements 始终是数组，并使用 useMemo 稳定数组引用防击穿下游
    // 授课模式下支持临时课件属性覆盖（仅当前课堂会话生效，不持久化到后端课程设置）
    const [temporaryElementOverrides, setTemporaryElementOverrides] = useState<Record<string, WhiteboardElement>>({});
    const safeElements = useMemo(() => {
      const base = Array.isArray(elements) ? elements : [];
      if (Object.keys(temporaryElementOverrides).length === 0) return base;
      return base.map((el) => temporaryElementOverrides[el.id] || el);
    }, [elements, temporaryElementOverrides]);

    // 全局主题系统响应与白板引擎桥接
    const currentGlobalTheme = useThemeStore((s) => s.theme);
    const fontScale = useFontSizeStore((s) => s.scale) / 100;
    useEffect(() => {
      themeManager.setTheme(currentGlobalTheme);
    }, [currentGlobalTheme]);
    const themeTokens = themeManager.getTokens();
    const isDarkCanvas = currentGlobalTheme === 'dark' || currentGlobalTheme === 'chalkboard';
    // 主题声明式白板布局：容器层排布/显隐的唯一判定入口（纯函数）
    const themeWhiteboardLayout = useThemeStore((s) => s.resolvedLayouts.whiteboard);
    const layoutPlan = resolveWhiteboardThemeLayout(themeWhiteboardLayout);

    // 订阅插件系统注册的白板自定义图元渲染器扩展 (whiteboard.renderer)
    const whiteboardRenderers = usePluginHostStore((s) => s.extensionPoints.get('whiteboard.renderer'));

    const [tool, setTool] = useState<'cursor' | 'rect' | 'circle' | 'pen' | 'text' | 'presentation' | 'highlighter'>(
      'cursor',
    );
    const [highlighterColor, setHighlighterColor] = useState('#facc15');

    const containerRef = useRef<HTMLDivElement>(null);
    const [isSyncing, setIsSyncing] = useState(false);
    const socketRef = useRef<any>(null);

    const [dialog, setDialog] = useState<{
      type: 'confirm' | 'prompt' | 'alert';
      title: string;
      message: string;
      placeholder?: string;
      onConfirm?: (inputValue?: string) => void | Promise<void>;
    } | null>(null);
    const [dialogInput, setDialogInput] = useState('');

    const {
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
    } = useWhiteboardPages({
      elements,
      safeElements,
      initialPage,
      activeSegmentId,
      segments,
      lessonId,
      userRole,
      pagesReadOnly,
      socketRef,
      onElementAdd,
      onElementUpdate,
      onElementDelete,
      onPagesStateChange,
      setDialog,
    });

    // 主题仅提供网格默认值；用户手动切换后以本地覆盖为准（显式派生，不依赖 effect 顺序）
    const [gridOverride, setGridOverride] = useState<boolean | null>(null);
    const showGrid = gridOverride ?? layoutPlan.showGrid;
    const setShowGrid = useCallback<React.Dispatch<React.SetStateAction<boolean>>>(
      (value) => {
        setGridOverride((prev) => (typeof value === 'function' ? value(prev ?? layoutPlan.showGrid) : value));
      },
      [layoutPlan.showGrid],
    );
    /** 平铺拖拽互换目标组件 ID（用于视觉指示与松手交换） */
    const [dragOverTileId, setDragOverTileId] = useState<string | null>(null);
    const dragOverTileIdRef = useRef<string | null>(null);
    useEffect(() => {
      dragOverTileIdRef.current = dragOverTileId;
    }, [dragOverTileId]);
    const swapTileElementsRef = useRef<((idA: string, idB: string) => Promise<void>) | null>(null);

    /** 拖拽卡片边缘时的感应动作（上下左右切分或对调） */
    const [activeDropZoneAction, setActiveDropZoneAction] = useState<DropZoneAction | null>(null);
    const activeDropZoneActionRef = useRef<DropZoneAction | null>(null);
    useEffect(() => {
      activeDropZoneActionRef.current = activeDropZoneAction;
    }, [activeDropZoneAction]);
    const insertTileInDirectionRef = useRef<
      ((sourceId: string, targetId: string, actionType: DropZoneActionType) => Promise<void>) | null
    >(null);

    /** 当前切分排布偏好（如 'bottom-full' 表示下方全宽上下切分） */
    const [tileSplitPreference, setTileSplitPreference] = useState<StackDirection | undefined>(undefined);
    const tileSplitPreferenceRef = useRef(tileSplitPreference);
    useEffect(() => {
      tileSplitPreferenceRef.current = tileSplitPreference;
    }, [tileSplitPreference]);

    // 只读模式（全班专注锁定）：清除选中态与临时绘制，避免出现可编辑的浮动工具栏
    useEffect(() => {
      if (readOnly) {
        setSelectedShapeId(null);
        setContextMenu(null);
        setTool('cursor');
        setCurrentDrawing(null);
        setIsDrawing(false);
        setFullscreenElementId(null);
        setFillElementId(null);
      }
    }, [readOnly]);

    // currentDrawing holds the shape currently being drawn, so elements is source of truth for others.
    const [currentDrawing, setCurrentDrawing] = useState<any>(null);
    const [isDrawing, setIsDrawing] = useState(false);
    const stageRef = useRef<any>(null);
    const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });
    /** 画布承载容器的 padding box（扣边框、不含滚动条反馈）—— 画布逻辑尺寸的稳定基准。 */
    const [canvasBox, setCanvasBox] = useState({ width: 0, height: 0 });
    const [scrollbarThickness, setScrollbarThickness] = useState(0);
    const [remoteDrawings, setRemoteDrawings] = useState<Record<string, any>>({});
    const { quizCounts, setQuizCounts } = useQuizIngest({ lessonId });
    // Fullscreen: when set, only this element is rendered full-viewport
    const [fullscreenElementId, setFullscreenElementId] = useState<string | null>(null);
    // 整个浏览器全屏（脱离白板 + 原生全屏）的本地状态
    const [localBrowserFullscreenElementId, setLocalBrowserFullscreenElementId] = useState<string | null>(null);
    // 铺满白板可见区域（第三种全屏）：专注锁定下可广播同步，否则纯本地
    const [fillElementId, setFillElementId] = useState<string | null>(null);

    // ── 教师端主导视图 → 学生端同步 ──────────────────────────────────────
    // presenter 统一订阅三种远程状态并解析优先级（browser > board > fill，
    // 同级远程优先）；消费方只读 surface / elementId / isRemote / dismissible。
    const fullscreenView = useFullscreenPresenter({
      followRemoteFullscreen,
      localBoardElementId: fullscreenElementId,
      localBrowserElementId: localBrowserFullscreenElementId,
      localFillElementId: fillElementId,
    });
    // 远程视图优先：教师正在展示组件时，学生本地的最大化不能覆盖它
    const isRemoteFullscreen = fullscreenView.board.isRemote;
    const effectiveFullscreenElementId = fullscreenView.board.elementId;

    // 浏览器全屏：组件脱离白板占满视口，教师端同时进入原生全屏用于投屏
    const browserFullscreenElementId = fullscreenView.browser.elementId;

    // 铺满白板：专注锁定下教师广播该视图，学生端跟随且不可本地退出
    const filledElementId = fullscreenView.fill.elementId;

    /**
     * 铺满白板广播的单一出口。独立于 `onFullscreenSync`：
     * 后者服务于教师本地状态与跨窗口同步，学生端 fill 由这条通道单独下发，
     * 避免与 board/browser 的生命周期互相牵连。
     */
    const emitFillBroadcast = React.useCallback(
      (elementId: string | null) => {
        if (!broadcastFillToStudents || !socketRef.current) return;
        socketRef.current.emit('teacher-broadcast-fullscreen', {
          classId: fullscreenBroadcastClassId,
          lessonId,
          elementId,
          mode: 'fill',
        });
      },
      [broadcastFillToStudents, fullscreenBroadcastClassId, lessonId],
    );
    const setFill = React.useCallback(
      (elementId: string | null) => {
        setFillElementId(elementId);
        emitFillBroadcast(elementId);
      },
      [emitFillBroadcast],
    );

    // `onFullscreenSync` 多为调用方内联传入，每次渲染都是新引用；放进 effect
    // 依赖会导致父组件每次重渲染都拆解重跑、反复广播 null。只保留 ref 供回调读取。
    const onFullscreenSyncRef = useRef(onFullscreenSync);
    useEffect(() => {
      onFullscreenSyncRef.current = onFullscreenSync;
    }, [onFullscreenSync]);

    const browserFullscreen = useBrowserFullscreen({
      elementId: browserFullscreenElementId,
      // 只有本机控制端才发起原生全屏，学生端只跟随「占满视口」
      enableNativeFullscreen: fullscreenView.nativeBrowserFullscreenEnabled,
      onChange: (id) => {
        setLocalBrowserFullscreenElementId(id);
        // 跨窗口同步也带 mode，避免被 presence 默认归为 board
        onFullscreenSyncRef.current?.(id, 'browser');
        // 广播给其他客户端：他们跟随「占满视口」，但不代其打开原生全屏
        if (broadcastFullscreen && socketRef.current) {
          socketRef.current.emit('teacher-broadcast-fullscreen', {
            classId: fullscreenBroadcastClassId,
            lessonId,
            elementId: id,
            mode: 'browser',
          });
        }
      },
    });

    // 被删除 / 换课节后兜底退出浏览器全屏，避免残留在全屏黑屏状态
    useEffect(() => {
      if (browserFullscreenElementId && !safeElements.some((el) => el.id === browserFullscreenElementId)) {
        void browserFullscreen.exit();
      }
    }, [browserFullscreenElementId, safeElements, browserFullscreen]);

    /**
     * 教师端进入 / 退出组件最大化。广播会同时下发 elementId：
     * null 表示退出最大化，学生端据此收起同步视图并恢复被中断的视图。
     * 同时投递到课节房间与班级房间，保证学生在任意视图下都能收到。
     */
    const applyFullscreen = (elementId: string | null) => {
      // 进入白板全屏时收起「铺满白板」：两种视图互斥，教师端需广播 fill 退出
      if (elementId && fillElementId) setFill(null);
      setFullscreenElementId(elementId);
      onFullscreenSync?.(elementId, 'board');
      if (broadcastFullscreen && socketRef.current) {
        socketRef.current.emit('teacher-broadcast-fullscreen', {
          classId: fullscreenBroadcastClassId,
          lessonId,
          elementId,
          mode: 'board',
        });
      }
    };

    /**
     * 进入「铺满白板可见区域」。
     *
     * 与另外两种全屏互斥：先收起本地的白板全屏 / 浏览器全屏（教师端会一并广播退出），
     * 避免退出填充后旧视图又冒出来。专注锁定下广播给同课节学生端。
     */
    const openFill = (elementId: string) => {
      if (fullscreenElementId) applyFullscreen(null);
      if (localBrowserFullscreenElementId) void browserFullscreen.exit();
      setFill(elementId);
    };

    const closeFill = () => setFill(null);

    // 换页时退出铺满：铺满的是「某一页的单个元素」，翻页后继续铺满旧页内容
    // 会让教师/学生停留在上一页。本地换页与收到远程 page-change 都会改变
    // currentPage，因此统一在此收敛，并借 setFill 广播给专注锁定下的学生端。
    const fillPageRef = useRef(currentPage);
    useEffect(() => {
      if (fillPageRef.current === currentPage) return;
      fillPageRef.current = currentPage;
      if (fillElementId) setFill(null);
    }, [currentPage, fillElementId, setFill]);

    // 浏览器全屏入口：先收起「铺满白板」，避免两种视图状态互相残留。
    const enterBrowserFullscreen = (elementId: string) => {
      if (fillElementId) setFill(null);
      void browserFullscreen.enter(elementId);
    };

    // 铺满白板的元素被删除 / 切换课节后不存在：退出并广播，避免停留在空白视图。
    useEffect(() => {
      if (fillElementId && !safeElements.some((el) => el.id === fillElementId)) {
        setFill(null);
      }
    }, [fillElementId, safeElements, setFill]);

    // 被更高优先级视图覆盖（教师广播的白板/浏览器全屏、或远程 fill 到达）时
    // 丢弃本地 fill 状态，否则退出后学生本地会突然冒出一个没人再要求的铺满视图。
    useEffect(() => {
      if (!fillElementId) return;
      if (fullscreenView.surface === 'board' || fullscreenView.surface === 'browser' || fullscreenView.fill.isRemote) {
        setFill(null);
      }
    }, [fillElementId, fullscreenView.surface, fullscreenView.fill.isRemote, setFill]);

    // 教师端离开白板（切中控台 Tab / 换课节 / 卸载）时解除学生端的最大化，
    // 否则学生将卡在一个无法自行退出的全屏视图里。
    // 三种全屏分别广播：学生端状态独立，退出一种不应误清另一种。
    useEffect(() => {
      if (!broadcastFullscreen) return;
      return () => {
        const common = { classId: fullscreenBroadcastClassId, lessonId, elementId: null };
        onFullscreenSyncRef.current?.(null, 'board');
        onFullscreenSyncRef.current?.(null, 'browser');
        if (broadcastFillToStudents) onFullscreenSyncRef.current?.(null, 'fill');
        socketRef.current?.emit('teacher-broadcast-fullscreen', { ...common, mode: 'board' });
        socketRef.current?.emit('teacher-broadcast-fullscreen', { ...common, mode: 'browser' });
        // 专注锁定下的铺满白板也要收起；非锁定时本就没广播过，多一次 null 无害
        if (broadcastFillToStudents) {
          socketRef.current?.emit('teacher-broadcast-fullscreen', { ...common, mode: 'fill' });
        }
      };
    }, [broadcastFullscreen, broadcastFillToStudents, fullscreenBroadcastClassId, lessonId]);

    // 被最大化的元素从白板上消失了（被删除 / 切换课节后不存在）：
    // 收敛本地状态，并在教师端广播 null，避免学生被永久卡在不可退出的全屏里。
    // 学生端的远程元素可能只是尚未加载完毕，因此这里不处理远程状态。
    const fullscreenElementMissing =
      !!effectiveFullscreenElementId && !safeElements.some((el) => el.id === effectiveFullscreenElementId);

    // v0.6.1 审计 R-3：远程最大化元素缺失超过一个对账周期（2s 轮询 ×1.5）
    // 仍不出现 —— 说明教师在别处删除了该元素且不会再有「退出最大化」广播。
    // 本地自动退出远程全屏，避免全班被锁死在空白全屏（教师侧状态随其
    // 后续广播自然收敛；学生端自行恢复可操作视图是更小的恶）。
    const missingRemoteSinceRef = useRef<number | null>(null);
    useEffect(() => {
      if (!fullscreenElementMissing || !isRemoteFullscreen) {
        missingRemoteSinceRef.current = null;
        return;
      }
      if (missingRemoteSinceRef.current == null) {
        missingRemoteSinceRef.current = Date.now();
        return;
      }
      if (Date.now() - missingRemoteSinceRef.current >= 3000) {
        missingRemoteSinceRef.current = null;
        whiteboardViewStore.getState().clearRemoteFullscreen();
      }
    }, [fullscreenElementMissing, isRemoteFullscreen]);

    // 远程铺满白板的元素缺失超过一个对账周期仍不出现：教师可能已删组件或换课节，
    // 学生本地自动退出该视图（fill 不切换标签页，没有中断视图可恢复）。
    const remoteFillMissing =
      !!fullscreenView.fill.isRemote && !!filledElementId && !safeElements.some((el) => el.id === filledElementId);
    useEffect(() => {
      if (!remoteFillMissing || !filledElementId) return;
      const target = filledElementId;
      const timer = window.setTimeout(() => {
        if (whiteboardViewStore.getState().remoteFillElementId === target) {
          whiteboardViewStore.getState().setRemoteFillElementId(null);
        }
      }, 3000);
      return () => window.clearTimeout(timer);
    }, [remoteFillMissing, filledElementId]);

    useEffect(() => {
      if (!fullscreenElementMissing || isRemoteFullscreen) return;
      setFullscreenElementId(null);
      onFullscreenSync?.(null);
      if (broadcastFullscreen && socketRef.current) {
        socketRef.current.emit('teacher-broadcast-fullscreen', {
          classId: fullscreenBroadcastClassId,
          lessonId,
          elementId: null,
        });
      }
    }, [
      fullscreenElementMissing,
      isRemoteFullscreen,
      broadcastFullscreen,
      fullscreenBroadcastClassId,
      lessonId,
      onFullscreenSync,
    ]);

    const [activeDragElement, setActiveDragElement] = useState<{
      id: string;
      initialX: number;
      initialY: number;
      currentX: number;
      currentY: number;
      startPointerX: number;
      startPointerY: number;
      data: any;
    } | null>(null);

    /**
     * 乐观几何覆盖层。
     *
     * 课程编辑器的 onElementUpdate 只把变更入队（800ms 防抖自动保存），写完不会
     * 立刻回传新的 elements；而 onElementAdd / onElementDelete 都会 fetchElements()
     * 刷新。也就是说「更新」这条路径在服务端落库后，画布仍会继续渲染旧 prop——
     * 自动平铺因此表现为「已保存但布局没变」。
     *
     * 这里保存「最近一次程序化写入的几何」，渲染时优先于 data 取用；等服务端数据
     * 追上后自动移除对应条目，避免长期与真实数据脱节。
     */
    const localGeometryRef = useRef<Map<string, Record<string, number>>>(new Map());
    const [localGeometryVersion, setLocalGeometryVersion] = useState(0);

    const setLocalGeometry = useCallback((id: string, patch: Record<string, number>) => {
      localGeometryRef.current.set(id, patch);
      setLocalGeometryVersion((v) => v + 1);
    }, []);

    const clearLocalGeometry = useCallback((id: string) => {
      if (localGeometryRef.current.delete(id)) {
        setLocalGeometryVersion((v) => v + 1);
      }
    }, []);

    // 切换课程时整体作废
    useEffect(() => {
      localGeometryRef.current.clear();
      setLocalGeometryVersion((v) => v + 1);
    }, [lessonId]);

    // 服务端数据追上本地覆盖后，移除覆盖条目
    useEffect(() => {
      if (localGeometryRef.current.size === 0) return;
      for (const el of elements) {
        const overlay = localGeometryRef.current.get(el.id);
        if (!overlay) continue;
        const data = parseElementData<Record<string, any> | null>(el, null);
        if (!data) {
          localGeometryRef.current.delete(el.id);
          continue;
        }
        const keys = Object.keys(overlay);
        if (sameGeometry(data, overlay, keys)) {
          localGeometryRef.current.delete(el.id);
        }
      }
      setLocalGeometryVersion((v) => v + 1);
    }, [elements]);

    /**
     * 平铺状态广播（教师端）。
     *
     * Issue IL043R：平铺结果是以教师画布的绝对像素写进元素数据的，
     * 学生端照搬像素在尺寸不同的屏幕上必然错位。
     * 因此这里只广播**状态**（是否平铺 / 顺序 / 切分偏好 / 首切方向），
     * 学生端拿到后用自己的画布尺寸重算同一套平铺算法。
     */
    const handleTilingStateChange = useCallback(
      (state: TilingBroadcastState) => {
        if (!broadcastTiling) return;
        const socket = socketRef.current;
        if (!socket) return;
        socket.emit('teacher-broadcast-tiling', {
          lessonId,
          classId: fullscreenBroadcastClassId ?? classId ?? null,
          ...state,
        });
      },
      [broadcastTiling, lessonId, classId, fullscreenBroadcastClassId],
    );

    const applyAutoTilingForElementsRef =
      useRef<
        (
          targetElements: WhiteboardElement[],
          forcedStackDirection?: StackDirection,
          customIdsOrder?: string[],
        ) => Promise<void>
      >(undefined);

    const {
      autoTileEnabled,
      setAutoTileEnabled,
      handleToggleAutoTile,
      currentTilingBoxes,
      tilingSplitters,
      activeSplitterDrag,
      setActiveSplitterDrag,
      activeSplitterDragRef,
      handleSplitterPointerDown,
      applyAutoTiling,
      applyAutoTilingForElements,
      swapTileElements,
      restoreAutoTiling,
      insertTileInDirection,
    } = useAutoTilingState({
      containerSize,
      safeElements,
      getCurrentPageElements,
      onElementUpdate,
      lessonId,
      readOnly,
      setLocalGeometry,
      localGeometryRef,
      localGeometryVersion,
      currentPage,
      activeSegmentId,
      pages,
      tileSplitPreferenceRef,
      setIsSyncing,
      onTilingStateChange: handleTilingStateChange,
    });

    useEffect(() => {
      applyAutoTilingForElementsRef.current = applyAutoTilingForElements;
      swapTileElementsRef.current = swapTileElements;
      insertTileInDirectionRef.current = insertTileInDirection;
    }, [applyAutoTilingForElements, swapTileElements, insertTileInDirection]);

    /**
     * 学生端：跟随教师的平铺状态，在**自己的**屏幕上重算平铺布局。
     *
     * 教师端下发的元素数据里带的是教师画布的绝对像素，直接渲染会在尺寸不同的
     * 屏幕上错位；这里用自己容器的尺寸跑同一套 `computeTiling`，结果只写进
     * 本地几何覆盖层（不落库、不回传），关闭时清理掉。
     */
    const remoteTiling = useWhiteboardViewStore((state) => state.remoteTiling);
    useRemoteTilingLayout({
      enabled: followRemoteTiling,
      lessonId,
      remoteState: remoteTiling && remoteTiling.lessonId === lessonId ? remoteTiling.state : null,
      containerSize,
      currentPageElements,
      setLocalGeometry,
      clearLocalGeometry,
      localGeometryRef,
    });

    /**
     * 画布「逻辑尺寸」—— 与容器可视尺寸解耦。
     *
     * 修复前 konva Stage 的宽高**严格等于容器尺寸**，而从画布往上的每一级祖先
     * 都是 `min-h-0` + `overflow-hidden`：溢出被裁掉，整条链上没有一级可滚动。
     * 于是窗口一矮（实测 1440×520 视口下画布可视高只剩 124px），画在下部的组件
     * 就既看不见也拖不动，而且**没有任何办法**把它们拉回视口。
     *
     * 现在画布至少要装得下当前页全部组件；容器装不下时由**容器**出滚动条，
     * 画布本身保持逻辑尺寸不变。内容装得下时画布等于稳定的 padding box。
     *
     * 尺寸必须按 padding box 计算，并一次预留滚动条厚度：若用 clientWidth
     * （随滚动条显隐变化）当 viewport，会出现滚动条反复出现/消失的抖动。
     */
    const canvasContentBounds = useMemo(() => {
      // localGeometryVersion 仅用于让覆盖层的增删触发重算（与 renderElement 同口径）
      void localGeometryVersion;
      const boxes: { x: number; y: number; width: number; height: number }[] = [];
      for (const el of getCurrentPageElements()) {
        try {
          const data = parseElementData(el);
          const overlay = localGeometryRef.current.get(el.id);
          const fallback = getDefaultElementSize(el.type, data);
          boxes.push({
            x: overlay?.x ?? (Number.isFinite(data.x) ? data.x : 0),
            y: overlay?.y ?? (Number.isFinite(data.y) ? data.y : 0),
            width: overlay?.width ?? (Number.isFinite(data.width) ? data.width : fallback.width),
            height: overlay?.height ?? (Number.isFinite(data.height) ? data.height : fallback.height),
          });
        } catch {
          // 单个图元数据损坏不应影响其余图元的包围盒计算
        }
      }
      return computeContentBounds(boxes);
    }, [getCurrentPageElements, localGeometryVersion]);

    const canvasSize = useMemo(
      () => resolveCanvasLayout(canvasBox, canvasContentBounds, CANVAS_CONTENT_PADDING, scrollbarThickness).canvas,
      [canvasBox, canvasContentBounds, scrollbarThickness],
    );

    /**
     * viewport 坐标 → 画布坐标。
     *
     * 画布容器在内容装不下时是**滚动容器**，`getBoundingClientRect()` 给的是
     * 「可视框」位置，滚动后它随内容上移。必须把容器滚动偏移加回来，否则画布一滚动，
     * 鼠标位置与图元位置整体错位（拖拽看起来「跳」）。
     * 未滚动时 scrollLeft/scrollTop 恒为 0，与修复前逐像素等价。
     */
    const toCanvasPointFromEvent = useCallback((clientX: number, clientY: number) => {
      const el = containerRef.current;
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      return toCanvasPoint(clientX, clientY, rect, { scrollLeft: el.scrollLeft, scrollTop: el.scrollTop });
    }, []);

    const dragRef = useRef<{
      id: string;
      initialX: number;
      initialY: number;
      currentX: number;
      currentY: number;
      startPointerX: number;
      startPointerY: number;
      data: any;
    } | null>(null);

    const resizeRef = useRef<{
      id: string;
      corner: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
      startX: number;
      startY: number;
      initialX: number;
      initialY: number;
      initialWidth: number;
      initialHeight: number;
    } | null>(null);

    const resizingStateRef = useRef<{
      id: string;
      x: number;
      y: number;
      width: number;
      height: number;
    } | null>(null);
    const [selectedShapeId, _setSelectedShapeId] = useState<string | null>(null);
    const setSelectedShapeId = (id: string | null | ((prev: string | null) => string | null)) => {
      if (userRole === 'teacher') {
        if (typeof id === 'function') {
          _setSelectedShapeId(id);
        } else {
          _setSelectedShapeId(id);
        }
      }
    };

    const [contextMenu, _setContextMenu] = useState<{ x: number; y: number; elementId?: string } | null>(null);
    const setContextMenu = (val: { x: number; y: number; elementId?: string } | null) => {
      if (userRole === 'teacher') {
        _setContextMenu(val);
      }
    };

    /** 文字对象的内联编辑态（IKZ57Y）。 */
    const [textEditor, setTextEditor] = useState<{
      /** 已落库元素 id；null 表示新建草稿。 */
      elementId: string | null;
      /** 新建草稿预生成的元素 id（提交时使用）。 */
      pendingElementId: string;
      /** 是否为新建草稿。 */
      isNew: boolean;
      /** 编辑器内容。 */
      value: string;
      /** 编辑器左上角的画布坐标。 */
      x: number;
      y: number;
      /** 基准字号（未乘全局字体缩放）。 */
      fontSize: number;
      /** 文字颜色。 */
      color: string;
    } | null>(null);

    /**
     * 编辑态的同步镜像。
     *
     * 提交后编辑器会卸载，部分浏览器在卸载瞬间还会补一次 blur —— 若此时
     * 读到的是旧闭包里的 state，同一段文字会被提交两次（新建出两个对象）。
     * 提交 / 取消时先把镜像清空，重复提交自然短路。
     */
    const textEditorRef = useRef(textEditor);
    textEditorRef.current = textEditor;

    /** 元素级撤销栈（删除 / 移动）。 */
    const [elementHistory, setElementHistory] = useState<ElementHistoryEntry[]>(createElementHistory());
    /** 删除后的「撤销」提示条。 */
    const [undoNotice, setUndoNotice] = useState<{ label: string; entry: ElementHistoryEntry } | null>(null);
    /** 无障碍播报：把刚发生的动作念给屏幕阅读器用户。 */
    const [liveMessage, setLiveMessage] = useState('');

    // 撤销提示条自动消失（8s）：它是「刚刚发生过什么」的提醒，不是常驻控件。
    useEffect(() => {
      if (!undoNotice) return;
      const timer = setTimeout(() => setUndoNotice(null), 8000);
      return () => clearTimeout(timer);
    }, [undoNotice]);
    const [activeResizeElement, setActiveResizeElement] = useState<{
      id: string;
      corner: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
      startX: number;
      startY: number;
      initialX: number;
      initialY: number;
      initialWidth: number;
      initialHeight: number;
    } | null>(null);
    const [resizingState, setResizingState] = useState<{
      id: string;
      x: number;
      y: number;
      width: number;
      height: number;
    } | null>(null);

    const idleTimerRef = useRef<any>(null);
    /** 学生端「提交作业」弹窗当前打开的作业实体 id */
    const [assignmentDialogId, setAssignmentDialogId] = useState<string | null>(null);
    const [editingProperties, setEditingProperties] = useState<any>(null);
    const [activePropertiesElementId, setActivePropertiesElementId] = useState<string | null>(null);
    const [propertyUndoStack, setPropertyUndoStack] = useState<{ [elementId: string]: string[] }>({});
    const [propertyRedoStack, setPropertyRedoStack] = useState<{ [elementId: string]: string[] }>({});

    useEffect(() => {
      if (selectedShapeId) {
        const selectedEl = safeElements.find((e) => e.id === selectedShapeId);
        if (selectedEl) {
          setEditingProperties(parseElementData(selectedEl, {}));
        } else {
          setEditingProperties(null);
          setActivePropertiesElementId(null);
        }
      } else {
        setEditingProperties(null);
        setActivePropertiesElementId(null);
      }
    }, [selectedShapeId, elements]);

    const handleUpdateElementData = async (updatedFields: any): Promise<ElementUpdateResult> => {
      const selectedEl = safeElements.find((e) => e.id === selectedShapeId);
      if (!selectedEl) return 'noop';
      const parsedData = parseElementData(selectedEl, {});

      const updatedData = {
        ...parsedData,
        ...updatedFields,
      };

      const oldStr = selectedEl.data;
      const newStr = JSON.stringify(updatedData);

      if (oldStr !== newStr) {
        setPropertyUndoStack((prev) => {
          const stack = prev[selectedEl.id] ? [...prev[selectedEl.id]] : [];
          if (stack.length >= 30) stack.shift();
          stack.push(oldStr);
          return {
            ...prev,
            [selectedEl.id]: stack,
          };
        });
        setPropertyRedoStack((prev) => ({
          ...prev,
          [selectedEl.id]: [],
        }));
      }

      if (onElementUpdate) {
        setIsSyncing(true);
        try {
          await onElementUpdate(selectedEl.id, updatedData);
          frontendEventBus.publish({
            id: uuidv7(),
            type: 'whiteboard.element_updated',
            source: 'whiteboard',
            payload: { lessonId },
            timestamp: Date.now(),
            correlationId: lessonId,
          });
          if (onRefresh) onRefresh();
          return 'saved';
        } catch (e) {
          // 旧实现只 console.error：属性侧栏上完全看不出保存失败，老师会以为存住了。
          // 现在把结果返回给调用方，由侧栏在按钮下方显式提示。
          console.error('更新属性失败:', e);
          return 'failed';
        } finally {
          setIsSyncing(false);
        }
      }
      return 'noop';
    };

    const handleUndoProp = async () => {
      if (!selectedShapeId) return;
      const selectedEl = safeElements.find((e) => e.id === selectedShapeId);
      if (!selectedEl) return;

      const stack = propertyUndoStack[selectedShapeId] || [];
      if (stack.length === 0) return;

      const previousSnapshot = stack[stack.length - 1];
      const remainingUndo = stack.slice(0, stack.length - 1);

      const currentSnapshot = selectedEl.data;
      setPropertyRedoStack((prev) => {
        const rStack = prev[selectedShapeId] ? [...prev[selectedShapeId]] : [];
        rStack.push(currentSnapshot);
        return { ...prev, [selectedShapeId]: rStack };
      });

      setPropertyUndoStack((prev) => ({
        ...prev,
        [selectedShapeId]: remainingUndo,
      }));

      if (onElementUpdate) {
        setIsSyncing(true);
        try {
          const parsedPrev = JSON.parse(previousSnapshot);
          setEditingProperties(parsedPrev);
          await onElementUpdate(selectedShapeId, parsedPrev);
          frontendEventBus.publish({
            id: uuidv7(),
            type: 'whiteboard.element_updated',
            source: 'whiteboard',
            payload: { lessonId },
            timestamp: Date.now(),
            correlationId: lessonId,
          });
          if (onRefresh) onRefresh();
        } catch (e) {
          console.error('撤销修改失败:', e);
        } finally {
          setIsSyncing(false);
        }
      }
    };

    const handleRedoProp = async () => {
      if (!selectedShapeId) return;
      const selectedEl = safeElements.find((e) => e.id === selectedShapeId);
      if (!selectedEl) return;

      const rStack = propertyRedoStack[selectedShapeId] || [];
      if (rStack.length === 0) return;

      const nextSnapshot = rStack[rStack.length - 1];
      const remainingRedo = rStack.slice(0, rStack.length - 1);

      const currentSnapshot = selectedEl.data;
      setPropertyUndoStack((prev) => {
        const uStack = prev[selectedShapeId] ? [...prev[selectedShapeId]] : [];
        uStack.push(currentSnapshot);
        return { ...prev, [selectedShapeId]: uStack };
      });

      setPropertyRedoStack((prev) => ({
        ...prev,
        [selectedShapeId]: remainingRedo,
      }));

      if (onElementUpdate) {
        setIsSyncing(true);
        try {
          const parsedNext = JSON.parse(nextSnapshot);
          setEditingProperties(parsedNext);
          await onElementUpdate(selectedShapeId, parsedNext);
          frontendEventBus.publish({
            id: uuidv7(),
            type: 'whiteboard.element_updated',
            source: 'whiteboard',
            payload: { lessonId },
            timestamp: Date.now(),
            correlationId: lessonId,
          });
          if (onRefresh) onRefresh();
        } catch (e) {
          console.error('重做修改失败:', e);
        } finally {
          setIsSyncing(false);
        }
      }
    };

    const handleLocalPropChange = (key: string, value: any) => {
      setEditingProperties((prev: any) => {
        if (!prev) return prev;
        return {
          ...prev,
          [key]: value,
        };
      });
    };

    const handlePropBlur = (key: string, value: any) => {
      handleUpdateElementData({ [key]: value });
    };

    const handlePropsUpdate = (updates: Record<string, any>) => {
      setEditingProperties((prev: any) => {
        if (!prev) return prev;
        return {
          ...prev,
          ...updates,
        };
      });
      handleUpdateElementData(updates);
    };

    const handleNumericPropBlur = (key: string, value: string | number) => {
      const num = parseFloat(value as string);
      if (!isNaN(num)) {
        handleUpdateElementData({ [key]: num });
      }
    };

    const handleOptionChangeLocal = (index: number, value: string) => {
      setEditingProperties((prev: any) => {
        if (!prev) return prev;
        const newOpts = [...(prev.options || [])];
        newOpts[index] = value;
        return {
          ...prev,
          options: newOpts,
        };
      });
    };

    const handleOptionBlur = (index: number, value: string) => {
      if (!editingProperties) return;
      const newOpts = [...(editingProperties.options || [])];
      newOpts[index] = value;
      handleUpdateElementData({ options: newOpts });
    };

    const handleAddOption = () => {
      if (!editingProperties) return;
      const currentOpts = editingProperties.options || [];
      const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
      const nextLabel = alphabet[currentOpts.length] || `Option ${currentOpts.length + 1}`;
      const newOpts = [...currentOpts, `选项 ${nextLabel}`];

      setEditingProperties((prev: any) => {
        if (!prev) return prev;
        return { ...prev, options: newOpts };
      });
      handleUpdateElementData({ options: newOpts });
    };

    const handleRemoveOption = (index: number) => {
      if (!editingProperties) return;
      const newOpts = (editingProperties.options || []).filter((_: any, i: number) => i !== index);

      setEditingProperties((prev: any) => {
        if (!prev) return prev;
        return { ...prev, options: newOpts };
      });
      handleUpdateElementData({ options: newOpts });
    };

    useEffect(() => {
      const handleWindowClick = () => {
        setContextMenu(null);
      };
      window.addEventListener('click', handleWindowClick);
      return () => window.removeEventListener('click', handleWindowClick);
    }, []);

    const onElementDragChangeRef = useRef(onElementDragChange);
    useEffect(() => {
      onElementDragChangeRef.current = onElementDragChange;
    }, [onElementDragChange]);

    const onElementDropCheckRef = useRef(onElementDropCheck);
    useEffect(() => {
      onElementDropCheckRef.current = onElementDropCheck;
    }, [onElementDropCheck]);

    const handleElementDragStart = (e: React.PointerEvent, elementId: string, elementData: any) => {
      if (userRole !== 'teacher') return;
      e.preventDefault();
      // 优先从乐观覆盖层获取真实视觉位置，避免连续快速二次拖拽时从旧服务端坐标“起跳”
      const overlay = localGeometryRef.current.get(elementId);
      const initialX = overlay?.x ?? elementData.x ?? 0;
      const initialY = overlay?.y ?? elementData.y ?? 0;
      const dragInfo = {
        id: elementId,
        initialX,
        initialY,
        currentX: initialX,
        currentY: initialY,
        startPointerX: e.clientX,
        startPointerY: e.clientY,
        data: {
          ...elementData,
          ...(overlay ?? {}),
          x: initialX,
          y: initialY,
        },
      };
      dragRef.current = dragInfo;
      setActiveDragElement(dragInfo);

      const targetEl = safeElements.find((item) => item.id === elementId);
      onElementDragChangeRef.current?.({
        elementId,
        elementType: targetEl?.type || 'unknown',
        elementData: dragInfo.data,
        clientX: e.clientX,
        clientY: e.clientY,
        initialPage: currentPage,
        initialSegmentId: dragInfo.data.segmentId || activeSegmentId,
      });
    };

    const handleElementDragMove = (e: React.PointerEvent) => {
      // Handled by window event listener
    };

    const handleElementDragEnd = async (e: React.PointerEvent) => {
      // Handled by window event listener
    };

    const handleResizeStart = (
      e: React.PointerEvent,
      id: string,
      corner: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right',
      currentX: number,
      currentY: number,
      currentWidth: number,
      currentHeight: number,
    ) => {
      if (userRole !== 'teacher') return;
      e.preventDefault();
      e.stopPropagation();

      const resizeInfo = {
        id,
        corner,
        startX: e.clientX,
        startY: e.clientY,
        initialX: currentX,
        initialY: currentY,
        initialWidth: currentWidth,
        initialHeight: currentHeight,
      };
      const stateInfo = {
        id,
        x: currentX,
        y: currentY,
        width: currentWidth,
        height: currentHeight,
      };

      resizeRef.current = resizeInfo;
      resizingStateRef.current = stateInfo;
      setActiveResizeElement(resizeInfo);
      setResizingState(stateInfo);
    };

    const handleResizeMove = (e: React.PointerEvent) => {
      // Handled by window event listener
    };

    const handleResizeEnd = async (e: React.PointerEvent) => {
      // Handled by window event listener
    };

    // Window-level dragging event listeners
    useEffect(() => {
      if (!activeDragElement) return;

      const onPointerMove = (e: PointerEvent) => {
        if (!dragRef.current) return;
        const dx = e.clientX - dragRef.current.startPointerX;
        const dy = e.clientY - dragRef.current.startPointerY;
        const initialX = dragRef.current.initialX;
        const initialY = dragRef.current.initialY;

        dragRef.current.currentX = initialX + dx;
        dragRef.current.currentY = initialY + dy;

        setActiveDragElement({
          ...dragRef.current,
        });

        const targetEl = safeElements.find((item) => item.id === dragRef.current?.id);
        onElementDragChangeRef.current?.({
          elementId: dragRef.current.id,
          elementType: targetEl?.type || 'unknown',
          elementData: dragRef.current.data,
          clientX: e.clientX,
          clientY: e.clientY,
          initialPage: currentPage,
          initialSegmentId: dragRef.current.data?.segmentId || activeSegmentId,
        });

        // 平铺模式下的拖拽悬停碰撞检测（Drag to Swap）
        if (autoTileEnabled) {
          const pointer = toCanvasPointFromEvent(e.clientX, e.clientY);
          if (pointer) {
            const pointerCanvasX = pointer.x;
            const pointerCanvasY = pointer.y;

            const tileBoxes: BoxWithId[] = [];
            let totalTileCount = 0;
            for (const el of getCurrentPageElements()) {
              if (!isTileableType(el.type)) continue;
              totalTileCount += 1;
              if (el.id === dragRef.current.id) continue;
              try {
                const d = JSON.parse(el.data);
                const cand = toTileCandidate(el, d, getDefaultElementSize(el.type, d));
                if (!cand) continue;
                const local = localGeometryRef.current.get(el.id);
                tileBoxes.push({
                  id: el.id,
                  x: local?.x ?? cand.x,
                  y: local?.y ?? cand.y,
                  width: local?.width ?? cand.width,
                  height: local?.height ?? cand.height,
                });
              } catch {}
            }

            const hit = findTileUnderPoint({ x: pointerCanvasX, y: pointerCanvasY }, tileBoxes);
            if (hit) {
              const padding = 12;
              const activeContainerArea = {
                x: padding,
                y: padding,
                width: Math.max(0, containerSize.width - padding * 2),
                height: Math.max(0, containerSize.height - padding * 2),
              };
              const action = detectDropZoneAction(
                hit,
                { x: pointerCanvasX, y: pointerCanvasY },
                activeContainerArea,
                totalTileCount,
              );
              setActiveDropZoneAction(action);
              if (dragOverTileIdRef.current !== hit.id) {
                setDragOverTileId(hit.id);
              }
            } else {
              setActiveDropZoneAction(null);
              if (dragOverTileIdRef.current !== null) {
                setDragOverTileId(null);
              }
            }
          }
        }
      };

      const onPointerUp = async (e: PointerEvent) => {
        if (!dragRef.current) return;
        const finalX = dragRef.current.currentX;
        const finalY = dragRef.current.currentY;
        const elementId = dragRef.current.id;
        const elementData = dragRef.current.data;
        const startPointerX = dragRef.current.startPointerX;
        const startPointerY = dragRef.current.startPointerY;

        /**
         * 只有指针**实际移动过**才允许「拖放到页 / 环节」接管。
         *
         * 修复：双击组件标题栏会触发两轮完整的 pointerdown/up，而两轮位移都是 0。
         * 此前这里无条件调用 onElementDropCheck，于是当组件恰好覆盖在环节栏/页面栏
         * 上方时（鼠标正落在某个节点矩形内），双击会被判定为「把组件拖到了那个环节」，
         * 组件的 page/segmentId 被改写并持久化，随后从当前视图消失 —— 用户看到的就是
         * 「双击标题栏，组件不见了」。
         *
         * 单击同样可能命中，只因只触发一次、pointerup 后立刻清理，肉眼不易察觉；
         * 双击把它稳定复现成数据丢失。
         */
        const hasMoved =
          Math.abs(e.clientX - startPointerX) > DRAG_ACTIVATION_THRESHOLD_PX ||
          Math.abs(e.clientY - startPointerY) > DRAG_ACTIVATION_THRESHOLD_PX;

        const isExternalHandled = hasMoved ? onElementDropCheckRef.current?.(e, elementId) : false;
        onElementDragChangeRef.current?.(null);

        const dropAction = activeDropZoneActionRef.current;
        setActiveDropZoneAction(null);
        setDragOverTileId(null);

        if (!hasMoved || isExternalHandled) {
          dragRef.current = null;
          setActiveDragElement(null);
          return;
        }

        // 平铺模式下放开鼠标：若命中切分或对调动作则执行，否则弹回复位保持网格严密
        if (autoTileEnabled) {
          dragRef.current = null;
          setActiveDragElement(null);
          if (dropAction && dropAction.targetId && dropAction.targetId !== elementId) {
            if (dropAction.type === 'swap') {
              void swapTileElementsRef.current?.(elementId, dropAction.targetId);
            } else {
              void insertTileInDirectionRef.current?.(elementId, dropAction.targetId, dropAction.type);
            }
          } else {
            void applyAutoTiling();
          }
          return;
        }

        const prevOverlay = localGeometryRef.current.get(elementId);
        const nextGeo = {
          ...extractGeometry(elementData, elementData?.radius !== undefined ? 'circle' : 'rect'),
          ...(prevOverlay ?? {}),
          x: finalX,
          y: finalY,
        };

        // 1. 同步立即写入乐观几何覆盖层，确保在清空 activeDragElement 时，
        //    下一个渲染批次直接使用新坐标，消除因异步 await onElementUpdate
        //    导致的旧服务端坐标闪回与组件闪烁/短暂消失空窗。
        setLocalGeometry(elementId, nextGeo);

        // 2. 同步清空拖拽瞬态状态（React 会将 setLocalGeometry 与此处的 setState 批处理在同一帧内）
        dragRef.current = null;
        setActiveDragElement(null);

        if (onElementUpdate) {
          setIsSyncing(true);
          try {
            await onElementUpdate(elementId, { ...elementData, ...(prevOverlay ?? {}), x: finalX, y: finalY });
            frontendEventBus.publish({
              id: uuidv7(),
              type: 'whiteboard.element_updated',
              source: 'whiteboard',
              payload: { lessonId },
              timestamp: Date.now(),
              correlationId: lessonId,
            });
          } catch (err) {
            console.error('Drag end update error:', err);
            // 失败时安全回滚
            if (prevOverlay) {
              setLocalGeometry(elementId, prevOverlay);
            } else {
              clearLocalGeometry(elementId);
            }
          } finally {
            setIsSyncing(false);
          }
        }
      };

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      return () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
      };
    }, [activeDragElement, onElementUpdate, lessonId, setLocalGeometry, autoTileEnabled, getCurrentPageElements]);

    // Window-level resizing event listeners
    useEffect(() => {
      if (!activeResizeElement || !resizingState) return;

      const onPointerMove = (e: PointerEvent) => {
        if (!resizeRef.current || !resizingStateRef.current) return;
        const dx = e.clientX - resizeRef.current.startX;
        const dy = e.clientY - resizeRef.current.startY;

        let nextX = resizeRef.current.initialX;
        let nextY = resizeRef.current.initialY;
        let nextW = resizeRef.current.initialWidth;
        let nextH = resizeRef.current.initialHeight;

        const minWidth = 150;
        const minHeight = 100;

        const { corner } = resizeRef.current;

        if (corner === 'bottom-right') {
          nextW = Math.max(minWidth, resizeRef.current.initialWidth + dx);
          nextH = Math.max(minHeight, resizeRef.current.initialHeight + dy);
        } else if (corner === 'bottom-left') {
          const pW = resizeRef.current.initialWidth - dx;
          if (pW >= minWidth) {
            nextW = pW;
            nextX = resizeRef.current.initialX + dx;
          }
          nextH = Math.max(minHeight, resizeRef.current.initialHeight + dy);
        } else if (corner === 'top-right') {
          nextW = Math.max(minWidth, resizeRef.current.initialWidth + dx);
          const pH = resizeRef.current.initialHeight - dy;
          if (pH >= minHeight) {
            nextH = pH;
            nextY = resizeRef.current.initialY + dy;
          }
        } else if (corner === 'top-left') {
          const pW = resizeRef.current.initialWidth - dx;
          if (pW >= minWidth) {
            nextW = pW;
            nextX = resizeRef.current.initialX + dx;
          }
          const pH = resizeRef.current.initialHeight - dy;
          if (pH >= minHeight) {
            nextH = pH;
            nextY = resizeRef.current.initialY + dy;
          }
        }

        resizingStateRef.current = {
          id: resizeRef.current.id,
          x: nextX,
          y: nextY,
          width: nextW,
          height: nextH,
        };

        setResizingState({
          ...resizingStateRef.current,
        });
      };

      const onPointerUp = async (e: PointerEvent) => {
        if (!resizeRef.current || !resizingStateRef.current) return;
        const { id } = resizeRef.current;
        const { x, y, width, height } = resizingStateRef.current;

        const targetEl = safeElements.find((el) => el.id === id);
        let currentData: any = {};
        if (targetEl) {
          try {
            currentData = JSON.parse(targetEl.data);
          } catch {}
        }
        const prevOverlay = localGeometryRef.current.get(id);
        const nextGeo = {
          ...extractGeometry(currentData, currentData?.radius !== undefined ? 'circle' : 'rect'),
          ...(prevOverlay ?? {}),
          x,
          y,
          width,
          height,
        };

        // 1. 同步立即写入乐观几何覆盖层，消除缩放释放后的尺寸闪烁与空窗
        setLocalGeometry(id, nextGeo);

        // 2. 同步清空缩放瞬态状态
        resizeRef.current = null;
        resizingStateRef.current = null;
        setActiveResizeElement(null);
        setResizingState(null);

        if (targetEl && onElementUpdate) {
          try {
            setIsSyncing(true);
            await onElementUpdate(id, { ...currentData, ...(prevOverlay ?? {}), x, y, width, height });
            frontendEventBus.publish({
              id: uuidv7(),
              type: 'whiteboard.element_updated',
              source: 'whiteboard',
              payload: { lessonId },
              timestamp: Date.now(),
              correlationId: lessonId,
            });
          } catch (err) {
            console.error('Resize end update error:', err);
            // 失败时安全回滚
            if (prevOverlay) {
              setLocalGeometry(id, prevOverlay);
            } else {
              clearLocalGeometry(id);
            }
          } finally {
            setIsSyncing(false);
          }
        }
      };

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      return () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
      };
    }, [activeResizeElement, resizingState, elements, onElementUpdate, lessonId, setLocalGeometry]);

    /**
     * 删除一个白板元素（IKZ57Y）。
     *
     * 此处**不再弹确认框**：删除入口本身已经够明确（工具栏「删除选中图形」、
     * 属性侧栏「删除当前组件」、组件标题栏的删除按钮、键盘 Delete），
     * 弹窗只会把「一次按键 = 一次结果」变成三步，并且把高频操作拖慢。
     * 误删的兜底交给撤销栈：删除后画布底部立刻出现「已删除 · 撤销」提示条，
     * Ctrl/Cmd+Z 也能一次撤销，完整恢复对象及其内容。
     */
    const performElementDelete = async (elementId: string) => {
      // 只读跟随模式下禁止任何删除写入
      if (readOnly) return;
      const target = safeElements.find((el) => el.id === elementId);
      const label = target
        ? describeElementLabel(target.type, parseElementData<Record<string, unknown>>(target, {}))
        : '白板元素';

      setIsSyncing(true);
      try {
        localGeometryRef.current.delete(elementId);
        setLocalGeometryVersion((v) => v + 1);

        // 若在平铺状态下删除，当前页面剩余组件立即自动重新排布并填满空间
        if (autoTileEnabled) {
          const currentRemaining = getCurrentPageElements().filter(
            (el) => el.id !== elementId && isTileableType(el.type),
          );
          if (currentRemaining.length > 0) {
            await applyAutoTilingForElementsRef.current?.(currentRemaining);
          }
        }

        if (onElementDelete) {
          await onElementDelete(elementId);
        } else {
          await fetch(`/api/lessons/${lessonId}/whiteboard/${elementId}`, {
            method: 'DELETE',
          });
        }
        frontendEventBus.publish({
          id: uuidv7(),
          type: 'whiteboard.element_updated',
          source: 'whiteboard',
          payload: { lessonId },
          timestamp: Date.now(),
          correlationId: lessonId,
        });
        if (onRefresh) onRefresh();
        setSelectedShapeId(null);

        // 进撤销栈 + 提示条：误删可一次恢复。
        // 元素刚创建、服务端列表还没回来时，本地拿不到原始数据 —— 此时删除照常生效，
        // 只是没有可回滚的数据（不进撤销栈）。
        if (target) {
          const historyEntry = createDeleteHistoryEntry({
            elementId,
            elementType: target.type,
            elementData: target.data,
            label,
          });
          setElementHistory((prev) => pushElementHistory(prev, historyEntry));
          setUndoNotice({ label, entry: historyEntry });
        }
        setLiveMessage(`已删除${label ? `「${label}」` : '元素'}，可按 Ctrl+Z 撤销`);
      } catch (err) {
        console.error('Delete element failed:', err);
        setLiveMessage('删除失败');
      } finally {
        setIsSyncing(false);
      }
    };

    /** 撤销最近一次可撤销操作（删除 / 移动）。 */
    const undoLastAction = async () => {
      const { entries, entry } = popElementHistory(elementHistory);
      setElementHistory(entries);
      setUndoNotice(null);
      if (!entry) {
        setLiveMessage('没有可撤销的操作');
        return;
      }
      try {
        setIsSyncing(true);
        if (entry.kind === 'delete') {
          // 用**原 id** 原样回填，位置与内容完整恢复。
          await onElementAdd(entry.elementType, entry.elementData, { elementId: entry.elementId });
          setSelectedShapeId(entry.elementId);
          setLiveMessage(`已恢复${entry.label ? `「${entry.label}」` : '元素'}`);
        } else {
          const target = safeElements.find((el) => el.id === entry.elementId);
          if (!target) {
            setLiveMessage('该元素已不存在，无法撤销移动');
            return;
          }
          const parsed = parseElementData<Record<string, unknown>>(target, {});
          await onElementUpdate?.(entry.elementId, { ...parsed, x: entry.from.x, y: entry.from.y });
          setLocalGeometry(entry.elementId, { x: entry.from.x, y: entry.from.y });
          setLiveMessage(`已撤销移动${entry.label ? `「${entry.label}」` : ''}`);
        }
        frontendEventBus.publish({
          id: uuidv7(),
          type: 'whiteboard.element_updated',
          source: 'whiteboard',
          payload: { lessonId },
          timestamp: Date.now(),
          correlationId: lessonId,
        });
        if (onRefresh) onRefresh();
      } catch (err) {
        console.error('Undo failed:', err);
        setLiveMessage('撤销失败');
      } finally {
        setIsSyncing(false);
      }
    };

    const handleElementDelete = (elementId: string) => {
      void performElementDelete(elementId);
    };

    const handleClearBoard = () => {
      // 只读跟随模式下禁止清空白板
      if (readOnly) return;
      setDialog({
        type: 'confirm',
        title: '清空白板',
        message: '您确定要清空画布上的所有组件、图形和线条吗？此操作将永久清空白板且不可逆！',
        onConfirm: async () => {
          setIsSyncing(true);
          try {
            if (onClearBoard) {
              await onClearBoard();
            } else {
              await fetch(`/api/lessons/${lessonId}/whiteboard`, {
                method: 'DELETE',
              });
            }
            frontendEventBus.publish({
              id: uuidv7(),
              type: 'whiteboard.element_updated',
              source: 'whiteboard',
              payload: { lessonId },
              timestamp: Date.now(),
              correlationId: lessonId,
            });
            if (onRefresh) onRefresh();
            setSelectedShapeId(null);
          } catch (err) {
            console.error('Clear board failed:', err);
          } finally {
            setIsSyncing(false);
            setDialog(null);
          }
        },
      });
    };

    const handleResetBoard = () => {
      // 只读跟随模式下禁止重置白板
      if (readOnly) return;
      setDialog({
        type: 'confirm',
        title: '重置白板',
        message: '您确定要将白板重置为开始上课的状态吗？您在白板上做的所有临时修改都将被重置。',
        onConfirm: async () => {
          setIsSyncing(true);
          try {
            await fetch(`/api/lessons/${lessonId}/whiteboard/reset`, {
              method: 'POST',
            });
            frontendEventBus.publish({
              id: uuidv7(),
              type: 'whiteboard.element_updated',
              source: 'whiteboard',
              payload: { lessonId },
              timestamp: Date.now(),
              correlationId: lessonId,
            });
            if (onRefresh) onRefresh();
            setSelectedShapeId(null);
          } catch (err) {
            console.error('Reset board failed:', err);
          } finally {
            setIsSyncing(false);
            setDialog(null);
          }
        },
      });
    };

    /**
     * 方向键微调选中元素（IKZ57Y）。
     *
     * 拖拽是粗调，方向键是精调 —— 两者都作用于同一份乐观几何覆盖层，
     * 因此微调后的坐标与拖拽后的坐标语义一致，不会互相打架。
     */
    const nudgeSelectedElement = async (elementId: string, dx: number, dy: number) => {
      const target = safeElements.find((el) => el.id === elementId);
      if (!target) return;
      const parsed = parseElementData<Record<string, unknown>>(target, {});
      if (!parsed) return;
      const currentX = Number(parsed.x);
      const currentY = Number(parsed.y);
      if (!Number.isFinite(currentX) || !Number.isFinite(currentY)) return;
      const overlay = localGeometryRef.current.get(elementId);
      const baseX = overlay?.x ?? currentX;
      const baseY = overlay?.y ?? currentY;
      const nextX = baseX + dx;
      const nextY = baseY + dy;

      const moveEntry = createMoveHistoryEntry({
        elementId,
        from: { x: baseX, y: baseY },
        to: { x: nextX, y: nextY },
        source: 'nudge',
        label: describeElementLabel(target.type, parsed),
      });

      setLocalGeometry(elementId, { ...(overlay ?? {}), x: nextX, y: nextY });
      try {
        await onElementUpdate?.(elementId, { ...parsed, x: nextX, y: nextY });
        if (moveEntry) setElementHistory((prev) => pushMoveHistory(prev, moveEntry));
        frontendEventBus.publish({
          id: uuidv7(),
          type: 'whiteboard.element_updated',
          source: 'whiteboard',
          payload: { lessonId },
          timestamp: Date.now(),
          correlationId: lessonId,
        });
        if (onRefresh) onRefresh();
      } catch (err) {
        console.error('Nudge element failed:', err);
      }
    };

    // 撤销 / 微调都放在 ref 里：全局 keydown 监听器不应因为状态变化而反复重注册。
    const undoActionRef = useRef<() => void>(() => {});
    undoActionRef.current = () => {
      void undoLastAction();
    };
    const nudgeActionRef = useRef<(id: string, dx: number, dy: number) => void>(() => {});
    nudgeActionRef.current = (id, dx, dy) => {
      void nudgeSelectedElement(id, dx, dy);
    };

    useEffect(() => {
      const handleKeyDown = (e: KeyboardEvent) => {
        const target = e.target as HTMLElement;
        const isEditingText = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable;

        // Ctrl/Cmd + Z：撤销最近一次删除 / 移动（IKZ57Y「可恢复」）。
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === 'z' || e.key === 'Z') && !isEditingText) {
          e.preventDefault();
          undoActionRef.current();
          return;
        }

        if ((e.key === 'Delete' || e.key === 'Backspace') && selectedShapeId) {
          if (!isEditingText) {
            handleElementDelete(selectedShapeId);
            setSelectedShapeId(null);
          }
        }

        // Esc：取消选中（退出文字编辑由内联编辑器自己处理）。
        // 全屏展示态下 Esc 归全屏层处理（关闭全屏），这里不抢。
        if (e.key === 'Escape' && !isEditingText && selectedShapeId && !fullscreenView.surface) {
          e.preventDefault();
          setSelectedShapeId(null);
          return;
        }

        // 方向键微调选中元素（Shift 加速到 10px）。
        if (!isEditingText && selectedShapeId && !e.ctrlKey && !e.metaKey && !e.altKey && !isTypingTarget(e.target)) {
          const nudged = safeElements.find((el) => el.id === selectedShapeId);
          if (nudged && NUDGEABLE_ELEMENT_TYPES.has(nudged.type)) {
            const step = e.shiftKey ? 10 : 1;
            let dx = 0;
            let dy = 0;
            if (e.key === 'ArrowLeft') dx = -step;
            else if (e.key === 'ArrowRight') dx = step;
            else if (e.key === 'ArrowUp') dy = -step;
            else if (e.key === 'ArrowDown') dy = step;
            if (dx !== 0 || dy !== 0) {
              e.preventDefault();
              nudgeActionRef.current(selectedShapeId, dx, dy);
              return;
            }
          }
        }

        // i3 Autotiling 风格快捷键：
        // 1. Alt + Shift + 方向键 / HJKL: 物理方向对调平铺组件（Swap Window）
        // 2. Alt + 方向键 / HJKL: 物理方向转移聚焦组件（Focus Window）
        if (autoTileEnabled && selectedShapeId && !isEditingText && e.altKey && !isTypingTarget(e.target)) {
          let direction: TilingDirection | null = null;
          if (e.key === 'ArrowLeft' || e.key === 'h' || e.key === 'H') direction = 'left';
          else if (e.key === 'ArrowRight' || e.key === 'l' || e.key === 'L') direction = 'right';
          else if (e.key === 'ArrowUp' || e.key === 'k' || e.key === 'K') direction = 'up';
          else if (e.key === 'ArrowDown' || e.key === 'j' || e.key === 'J') direction = 'down';

          if (direction) {
            const currentTiles: BoxWithId[] = [];
            let currentBox: BoxWithId | null = null;
            for (const el of getCurrentPageElements()) {
              if (!isTileableType(el.type)) continue;
              try {
                const d = JSON.parse(el.data);
                const cand = toTileCandidate(el, d, getDefaultElementSize(el.type, d));
                if (!cand) continue;
                const local = localGeometryRef.current.get(el.id);
                const box: BoxWithId = {
                  id: el.id,
                  x: local?.x ?? cand.x,
                  y: local?.y ?? cand.y,
                  width: local?.width ?? cand.width,
                  height: local?.height ?? cand.height,
                };
                currentTiles.push(box);
                if (el.id === selectedShapeId) {
                  currentBox = box;
                }
              } catch {}
            }

            if (currentBox && currentTiles.length > 1) {
              const neighbor = findNeighborInDirection(currentBox, currentTiles, direction);
              if (neighbor) {
                e.preventDefault();
                e.stopPropagation();
                if (e.shiftKey) {
                  // Alt + Shift + 方向键: 对调位置，焦点保持在当前操作组件
                  void swapTileElementsRef.current?.(selectedShapeId, neighbor.id);
                } else {
                  // Alt + 方向键: 焦点转移
                  setSelectedShapeId(neighbor.id);
                }
              }
            }
          }
        }
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
    }, [selectedShapeId, autoTileEnabled, getCurrentPageElements, safeElements, fullscreenView.surface]);

    const resetIdleTimer = () => {
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
      if (!enableAutoAI) return;
      idleTimerRef.current = setTimeout(async () => {
        // 1 minute idle, auto-ask
        setIsSyncing(true);
        try {
          const res = await fetch(`/api/lessons/${lessonId}/ai-tutor`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ elements: safeElements.map((e) => ({ type: e.type, data: JSON.parse(e.data) })) }),
          });
          if (res.ok) {
            frontendEventBus.publish({
              id: uuidv7(),
              type: 'whiteboard.element_updated',
              source: 'whiteboard',
              payload: { lessonId },
              timestamp: Date.now(),
              correlationId: lessonId,
            });
            if (onRefresh) onRefresh();
          }
        } catch (e) {
          console.error(e);
        } finally {
          setIsSyncing(false);
        }
      }, 60000);
    };

    useEffect(() => {
      resetIdleTimer();
      return () => {
        if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
      };
    }, [elements]); // Reset timer on new external elements too, or just user interaction

    // Socket 连接：直接获取宿主 Socket 单例（替代 MfeContext DI）
    useEffect(() => {
      const socket = getSocketInstance();
      socketRef.current = socket;

      socket.emit('join-room', lessonId);

      const handleWhiteboardSync = (data: any) => {
        if (data.type === 'temp-draw') {
          setRemoteDrawings((prev) => ({ ...prev, [data.userId]: data.payload }));
        } else if (data.type === 'temp-end') {
          setRemoteDrawings((prev) => {
            const next = { ...prev };
            delete next[data.userId];
            return next;
          });
        } else if (data.type === 'refresh') {
          if (onRefresh) onRefresh();
        } else if (data.type === 'segment-change') {
          if (onSegmentSync && data.payload?.segmentId) {
            onSegmentSync(data.payload.segmentId);
          }
        } else if (data.type === 'page-change') {
          if (typeof data.payload?.page === 'number') {
            setCurrentPage(data.payload.page);
          }
        } else if (data.type === 'page-meta-update') {
          if (Array.isArray(data.payload?.pages)) {
            // 广播里的 pages 每次都是新引用；内容相同就别换，避免白板
            // 整轮重渲染把演示文稿组件的挂载链再抖一次。
            setPages((prev) =>
              JSON.stringify(prev) === JSON.stringify(data.payload.pages) ? prev : data.payload.pages,
            );
          }
        }
      };

      socketRef.current.on('whiteboard-sync', handleWhiteboardSync);

      return () => {
        socketRef.current?.off('whiteboard-sync', handleWhiteboardSync);
      };
    }, [lessonId, onRefresh, onSegmentSync]);

    useEffect(() => {
      if (!containerRef.current) return;
      const observer = new ResizeObserver((entries) => {
        for (let entry of entries) {
          // 两个尺寸概念，各司其职：
          //   containerSize —— 边框盒（offsetWidth/offsetHeight）。给「自动平铺」的铺排
          //     区域与全屏覆盖层用；不随滚动条显隐变化。
          //   canvasBox —— padding box（边框盒减边框）。给画布逻辑尺寸用：稳定、
          //     不受滚动条占位反馈。不能用 clientWidth —— 滚动条一出现它就变窄，
          //     画布跟着收缩，会再触发 ResizeObserver，形成显隐抖动。
          if (containerRef.current) {
            const paddingBox = measurePaddingBox(containerRef.current);
            const w = paddingBox.width;
            const h = paddingBox.height;
            // 避免在 keep-alive 隐藏（display: none 测出 0x0）时重置尺寸，导致切回白板时发生重排闪烁
            setContainerSize((prev) => {
              if (w === 0 && h === 0 && prev.width > 0 && prev.height > 0) return prev;
              const nextWidth = containerRef.current!.offsetWidth;
              const nextHeight = containerRef.current!.offsetHeight;
              if (prev.width === nextWidth && prev.height === nextHeight) return prev;
              return {
                width: nextWidth,
                height: nextHeight,
              };
            });
            setCanvasBox((prev) => {
              if (w === 0 && h === 0 && prev.width > 0 && prev.height > 0) return prev;
              if (prev.width === w && prev.height === h) return prev;
              return { width: w, height: h };
            });
          }
        }
      });
      observer.observe(containerRef.current);

      // Fallback: also run an initial resize and register window resize
      const handleWindowResize = () => {
        if (containerRef.current) {
          const paddingBox = measurePaddingBox(containerRef.current);
          const w = paddingBox.width;
          const h = paddingBox.height;
          setContainerSize((prev) => {
            if (w === 0 && h === 0 && prev.width > 0 && prev.height > 0) return prev;
            const nextWidth = containerRef.current!.offsetWidth;
            const nextHeight = containerRef.current!.offsetHeight;
            if (prev.width === nextWidth && prev.height === nextHeight) return prev;
            return {
              width: nextWidth,
              height: nextHeight,
            };
          });
          setCanvasBox((prev) => {
            if (w === 0 && h === 0 && prev.width > 0 && prev.height > 0) return prev;
            if (prev.width === w && prev.height === h) return prev;
            return { width: w, height: h };
          });
        }
      };
      const thickness = measureScrollbarThickness();
      setScrollbarThickness((prev) => (prev === thickness ? prev : thickness));
      handleWindowResize();
      window.addEventListener('resize', handleWindowResize);

      return () => {
        observer.disconnect();
        window.removeEventListener('resize', handleWindowResize);
      };
    }, []);

    /**
     * 打开一个**新建**的文字对象编辑器（IKZ57Y）。
     *
     * 一次手势只产生一个对象：点完画布即进入内联编辑，工具同时切回选择态，
     * 连点两下不会多出两个空对象；草稿在提交前不落库，空着按 Esc 直接丢弃。
     */
    const openNewTextEditor = (x: number, y: number) => {
      const defaultTextColor = isDarkCanvas ? '#f8fafc' : 'black';
      const draft: TextDraft = createTextDraft(x, y, defaultTextColor, TEXT_DEFAULT_FONT_SIZE);
      setTextEditor({
        elementId: null,
        pendingElementId: uuidv7(),
        isNew: true,
        value: '',
        x: draft.x,
        y: draft.y,
        fontSize: draft.fontSize,
        color: draft.color,
      });
      // 文本工具是一次性动作：用完即回到选择态，避免「连点建一串空对象」。
      setTool('cursor');
      setLiveMessage('已新建文字对象，正在编辑，请直接输入内容');
    };

    /** 打开一个**已存在**文字对象的编辑器（双击进入）。 */
    const openExistingTextEditor = (elementId: string, data: Record<string, unknown>) => {
      const num = (value: unknown, fallback: number) => (Number.isFinite(Number(value)) ? Number(value) : fallback);
      setTextEditor({
        elementId,
        pendingElementId: elementId,
        isNew: false,
        value: typeof data?.text === 'string' ? data.text : '',
        x: num(data?.x, 0),
        y: num(data?.y, 0),
        fontSize: num(data?.fontSize, TEXT_DEFAULT_FONT_SIZE),
        color: typeof data?.color === 'string' && data.color ? data.color : isDarkCanvas ? '#f8fafc' : 'black',
      });
      setSelectedShapeId(elementId);
      setLiveMessage('正在编辑文字内容');
    };

    /** 内联编辑器输入 → 同步草稿值。 */
    const handleTextEditorChange = (value: string) => {
      setTextEditor((prev) => (prev ? { ...prev, value } : prev));
    };

    /** 放弃编辑：新建草稿直接丢弃（不落库）；已有对象恢复原内容。 */
    const cancelTextEditor = () => {
      const editor = textEditorRef.current;
      textEditorRef.current = null;
      setTextEditor(null);
      if (!editor) return;
      if (editor.isNew) {
        setLiveMessage('已取消新增文字对象');
      } else {
        setLiveMessage('已退出文字编辑');
      }
    };

    /**
     * 提交内联编辑器。
     *
     * - 新建：内容为空 → 直接丢弃（不残留空白对象）；否则带预生成的 id 落库，
     *   落库后立刻选中，用户能马上接着拖动或再编辑。
     * - 已有对象：内容为空 → 视为删除该对象（同样进撤销栈），避免留下空壳；
     *   否则合并写回原数据。
     */
    const commitTextEditor = async (rawValue?: string) => {
      const editor = textEditorRef.current;
      if (!editor) return;
      const value = typeof rawValue === 'string' ? rawValue : editor.value;
      // 先清镜像再改 state：避免卸载瞬间的重复 blur 造成二次提交。
      textEditorRef.current = null;
      setTextEditor(null);

      if (editor.isNew) {
        if (isBlankText(value)) {
          setLiveMessage('已取消新增文字对象');
          return;
        }
        const elementId = editor.pendingElementId;
        const draft: TextDraft = {
          x: editor.x,
          y: editor.y,
          text: value,
          fontSize: editor.fontSize,
          color: editor.color,
        };
        const payload = {
          ...toTextElementData(draft),
          page: currentPage,
          pageId: pages[currentPage]?.id,
          segmentId: activeSegmentId,
        };
        try {
          setIsSyncing(true);
          await onElementAdd('text', payload, { elementId });
          // 立刻选中：新建后的落点、焦点与选中状态明确可预期。
          setSelectedShapeId(elementId);
          frontendEventBus.publish({
            id: uuidv7(),
            type: 'whiteboard.element_updated',
            source: 'whiteboard',
            payload: { lessonId },
            timestamp: Date.now(),
            correlationId: lessonId,
          });
          if (onRefresh) onRefresh();
          setLiveMessage('文字对象已创建');
        } catch (err) {
          console.error('Create text element failed:', err);
          setLiveMessage('文字对象创建失败');
        } finally {
          setIsSyncing(false);
        }
        return;
      }

      const elementId = editor.elementId;
      if (!elementId) return;
      const target = safeElements.find((el) => el.id === elementId);
      const parsed = parseElementData<Record<string, unknown>>(target ?? null, {});

      if (isBlankText(value)) {
        // 清空已有文字 → 删除该对象（进撤销栈，可一次撤销恢复）。
        await performElementDelete(elementId);
        return;
      }

      try {
        setIsSyncing(true);
        await onElementUpdate?.(elementId, { ...parsed, text: value });
        frontendEventBus.publish({
          id: uuidv7(),
          type: 'whiteboard.element_updated',
          source: 'whiteboard',
          payload: { lessonId },
          timestamp: Date.now(),
          correlationId: lessonId,
        });
        if (onRefresh) onRefresh();
        setLiveMessage('文字内容已保存');
      } catch (err) {
        console.error('Update text element failed:', err);
        setLiveMessage('文字内容保存失败');
      } finally {
        setIsSyncing(false);
      }
    };

    const handleMouseDown = (e: any) => {
      // 只读跟随模式：画布不接受任何绘制/选中操作
      if (readOnly) return;
      resetIdleTimer();
      setContextMenu(null);
      if (tool === 'cursor') {
        const clickedOnEmpty = e.target === e.target.getStage();
        if (clickedOnEmpty) {
          setSelectedShapeId(null);
        }
        return;
      }
      const pos = e.target.getStage().getPointerPosition();
      if (tool === 'text') {
        // 文本工具：一次点击 = 一个文字对象，并立即进入内联编辑。
        // 不受 isSyncing 限制 —— 编辑器是纯本地交互，不该被后台保存阻塞。
        //
        // `preventDefault()` 不是可选项：浏览器的 mousedown **默认行为**会在
        // 事件派发**之后**把焦点移到被点击的元素（这里是 canvas），而 React 在
        // 事件派发**期间**就把编辑器挂载并聚焦了 —— 默认行为随后把焦点抢走，
        // 编辑器瞬间失焦提交、刚打开就消失。阻止默认行为才能把焦点留在输入框。
        e.evt?.preventDefault?.();
        if (!pos) return;
        openNewTextEditor(pos.x, pos.y);
        return;
      }
      if (isSyncing) return;
      setIsDrawing(true);
      if (tool === 'pen') {
        const defaultPenColor = isDarkCanvas ? '#f8fafc' : 'black';
        setCurrentDrawing({ type: 'pen', points: [pos.x, pos.y], color: defaultPenColor });
      } else if (tool === 'highlighter') {
        setCurrentDrawing({ type: 'highlighter', points: [pos.x, pos.y], color: highlighterColor });
      } else if (tool === 'rect') {
        const defaultStroke = isDarkCanvas ? '#818cf8' : 'blue';
        setCurrentDrawing({ type: 'rectangle', x: pos.x, y: pos.y, width: 0, height: 0, stroke: defaultStroke });
      } else if (tool === 'circle') {
        const defaultStroke = isDarkCanvas ? '#4ade80' : 'green';
        setCurrentDrawing({ type: 'circle', x: pos.x, y: pos.y, radius: 0, stroke: defaultStroke });
      }
    };

    const handleMouseMove = (e: any) => {
      if (!isDrawing || !currentDrawing) return;
      const pos = e.target.getStage().getPointerPosition();

      if (currentDrawing.type === 'pen' || currentDrawing.type === 'highlighter') {
        setCurrentDrawing({
          ...currentDrawing,
          points: currentDrawing.points.concat([pos.x, pos.y]),
        });
      } else if (currentDrawing.type === 'rectangle') {
        setCurrentDrawing({
          ...currentDrawing,
          width: pos.x - currentDrawing.x,
          height: pos.y - currentDrawing.y,
        });
      } else if (currentDrawing.type === 'circle') {
        const radius = Math.sqrt(Math.pow(pos.x - currentDrawing.x, 2) + Math.pow(pos.y - currentDrawing.y, 2));
        setCurrentDrawing({
          ...currentDrawing,
          radius,
        });
      }
    };

    const handleMouseUp = async () => {
      if (!isDrawing || !currentDrawing) return;
      setIsDrawing(false);

      const drawingToSubmit = {
        ...currentDrawing,
        page: currentPage,
        // 页面身份落 pageId（IKW19P ④）：全局下标在删页/移页后会错位，id 稳定
        pageId: pages[currentPage]?.id,
        segmentId: activeSegmentId,
      };
      setCurrentDrawing(null); // Optimistically remove, the parent API fetch will restore it. Actually, wait. The user might see it disappear.
      // It's better to immediately call onElementAdd which is hopefully fast.

      setIsSyncing(true);
      try {
        await onElementAdd(drawingToSubmit.type, drawingToSubmit);
        frontendEventBus.publish({
          id: uuidv7(),
          type: 'whiteboard.element_updated',
          source: 'whiteboard',
          payload: { lessonId },
          timestamp: Date.now(),
          correlationId: lessonId,
        });
      } finally {
        setIsSyncing(false);
      }
    };

    useEffect(() => {
      if (!socketRef.current || !socketRef.current.id) return;
      if (currentDrawing) {
        socketRef.current.emit('whiteboard-update', {
          roomId: lessonId,
          type: 'temp-draw',
          userId: socketRef.current.id,
          payload: {
            ...currentDrawing,
            page: currentPage,
            pageId: pages[currentPage]?.id,
            segmentId: activeSegmentId,
          },
        });
      } else {
        socketRef.current.emit('whiteboard-update', {
          roomId: lessonId,
          type: 'temp-end',
          userId: socketRef.current.id,
        });
      }
    }, [currentDrawing, lessonId, currentPage, activeSegmentId]);

    useEffect(() => {
      if (activeSegmentId && socketRef.current) {
        socketRef.current.emit('whiteboard-update', {
          roomId: lessonId,
          type: 'segment-change',
          payload: { segmentId: activeSegmentId },
        });
      }
    }, [activeSegmentId, lessonId]);

    // 当 activeSegmentId 变更时（如授课时切换教学环节），当前页不属于该环节时自动跟随：
    // 优先落到该环节大纲首页；环节连一个可见页都没有时由教师端为其创建首个页面，
    // 避免画布被环节过滤成空数组后白屏（IKW19P ②，决策见 view-model.resolveSegmentFollow）
    const prevActiveSegmentIdRef = useRef<string | null | undefined>(activeSegmentId);
    useEffect(() => {
      const resolution = resolveSegmentFollow({
        activeSegmentId,
        previousSegmentId: prevActiveSegmentIdRef.current,
        currentPage,
        pages,
        programmaticPageSwitch: programmaticPageSwitchRef.current,
      });
      if (resolution.consumeProgrammaticSwitch) {
        programmaticPageSwitchRef.current = false;
      }
      prevActiveSegmentIdRef.current = resolution.nextPreviousSegmentId;
      if (resolution.targetPage !== null) {
        setCurrentPage(resolution.targetPage);
      } else if (resolution.createSegmentPage && userRole === 'teacher') {
        // handleAddPage 会绑定当前环节建页、切页并向学生广播；学生端只等同步
        handleAddPage();
      }
    }, [activeSegmentId, pages, currentPage, userRole, handleAddPage]);

    const renderDrawingRaw = (drawing: any) => {
      if (!drawing) return null;
      if (!isElementDataVisibleOnPage(drawing, pages[currentPage], currentPage, activeSegmentId)) return null;
      if (drawing.type === 'pen') {
        return (
          <Line
            points={drawing.points}
            stroke={drawing.color}
            strokeWidth={4}
            tension={0.5}
            lineCap="round"
            lineJoin="round"
          />
        );
      }
      if (drawing.type === 'highlighter') {
        return (
          <Line
            points={drawing.points}
            stroke={drawing.color || '#facc15'}
            strokeWidth={18}
            tension={0.5}
            lineCap="round"
            lineJoin="round"
            opacity={0.5}
          />
        );
      }
      if (drawing.type === 'rectangle') {
        return (
          <Rect x={drawing.x} y={drawing.y} width={drawing.width} height={drawing.height} stroke={drawing.stroke} />
        );
      }
      if (drawing.type === 'circle') {
        return <Circle x={drawing.x} y={drawing.y} radius={drawing.radius} stroke={drawing.stroke} />;
      }
      if (drawing.type === 'text') {
        return (
          <KonvaText
            x={drawing.x}
            y={drawing.y}
            text={drawing.text}
            fontSize={Math.round((drawing.fontSize || 16) * fontScale)}
            fill={drawing.color}
          />
        );
      }
      return null;
    };

    const renderActiveDrawing = () =>
      renderDrawingRaw(
        currentDrawing
          ? { ...currentDrawing, page: currentPage, pageId: pages[currentPage]?.id, segmentId: activeSegmentId }
          : null,
      );

    const renderRemoteDrawings = () => {
      return Object.values(remoteDrawings).map((drawing, i) => (
        <React.Fragment key={i}>{renderDrawingRaw(drawing)}</React.Fragment>
      ));
    };

    /**
     * 渲染单个白板元素。
     *
     * `opts.fullscreen` 用于「整个浏览器全屏」：此时元素脱离画布、铺满视口，
     * 且隐藏窗口 chrome（标题栏）—— 沉浸展示，退出由 BrowserFullscreenHost 的
     * 悬浮按钮与 Esc 负责。
     *
     * 之所以做成参数而不是另写一套渲染：所有元素类型共用同一套定位计算
     * （displayX/Y/Width/Height），在这里统一覆盖，9 个分支零改动即可获得全屏布局。
     */
    // 演示文稿的 onElementUpdate 必须保持稳定引用：课堂里 socket 同步、分页状态
    // 变化都会让白板重渲染，内联箭头函数会让 pptx-react-viewer 的回调 effect
    // 反复重注册并回报页码，形成「组件反复消失又出现」的闪动。
    const handlePresentationElementUpdate = useCallback(
      async (id: string, d: Record<string, unknown>) => {
        await onElementUpdate?.(id, d);
        frontendEventBus.publish({
          id: uuidv7(),
          type: 'whiteboard.element_updated',
          source: 'whiteboard',
          payload: { lessonId },
          timestamp: Date.now(),
          correlationId: lessonId,
        });
      },
      [onElementUpdate, lessonId],
    );

    /**
     * Konva 图元拖拽的共享实现（IKZ57Y）。
     *
     * ## 为什么要自己记起点
     *
     * Konva 拖拽期间会把节点坐标直接改成「起点 + 位移」，也就是**绝对坐标**。
     * 旧实现把 `node.x()` 当成「位移量」用，于是
     * `nextX = 原坐标 + node.x() = 原坐标 + (原坐标 + 位移)` ——
     * 位置被算了两遍，图形松手后直接飞到别处（issue 里的「位置容易跳变」）。
     * 这里在 `dragstart` 记下节点起点，位移量 = 终点 − 起点，口径才正确。
     *
     * ## 为什么不把节点拨回 0
     *
     * 旧实现松手时先 `node.x(0); node.y(0)`，等下一次 React 渲染再由 props 摆回新位置。
     * 中间那一帧图形停在画布原点 —— 这就是「松手后回弹」。
     * 现在改为：节点停在松手位置不动，同时把乐观几何覆盖层写成同一个坐标，
     * 下一帧 props 与节点坐标一致，视觉上完全无跳动。
     */
    const shapeDragStartRef = useRef<Map<string, { x: number; y: number }>>(new Map());

    const beginShapeDrag = (e: KonvaNodeEvent, elementId: string) => {
      const node = e.target;
      shapeDragStartRef.current.set(elementId, { x: node.x(), y: node.y() });
    };

    /** 取有限数值（Konva / 服务端数据可能带 NaN）。 */
    const toFiniteNumber = (value: unknown, fallback = 0): number => {
      const n = Number(value);
      return Number.isFinite(n) ? n : fallback;
    };

    /**
     * 结束拖拽：算出新坐标 → 写入乐观覆盖层 → 落库 → 记一条可撤销的移动历史。
     *
     * `absolutePosition` 为 true 时（矩形 / 圆形 / 文字）节点的 x/y 就是画布坐标；
     * 线条（笔迹）的 x/y 是叠加在绝对 points 上的偏移，需要另行处理。
     */
    const endShapeDrag = async (
      e: KonvaNodeEvent,
      el: WhiteboardElement,
      data: Record<string, unknown>,
      options?: { keepNodeOffset?: boolean },
    ) => {
      const node = e.target;
      const start = shapeDragStartRef.current.get(el.id) ?? { x: 0, y: 0 };
      shapeDragStartRef.current.delete(el.id);

      const overlay = localGeometryRef.current.get(el.id);
      const baseX = toFiniteNumber(overlay?.x ?? data.x, 0);
      const baseY = toFiniteNumber(overlay?.y ?? data.y, 0);
      const deltaX = node.x() - start.x;
      const deltaY = node.y() - start.y;

      // 笔迹线条：points 是绝对坐标，节点 x/y 只是叠加偏移 —— 偏移归零，位移并入 points。
      if (options?.keepNodeOffset) {
        node.x(0);
        node.y(0);
      }

      const nextX = baseX + deltaX;
      const nextY = baseY + deltaY;

      // 文字对象没有宽高，extractGeometry 会把缺失的 width/height 补成 0 ——
      // 那样乐观覆盖层会把文字的尺寸压成 0，平铺与包围盒计算随之失真。
      const geometryPatch: Record<string, number> =
        el.type === 'text'
          ? { ...(overlay ?? {}), x: nextX, y: nextY }
          : {
              ...extractGeometry(data, data?.radius !== undefined ? 'circle' : 'rect'),
              ...(overlay ?? {}),
              x: nextX,
              y: nextY,
            };

      if (Math.abs(deltaX) < 0.5 && Math.abs(deltaY) < 0.5) return;

      setLocalGeometry(el.id, geometryPatch);

      const moveEntry = createMoveHistoryEntry({
        elementId: el.id,
        from: { x: baseX, y: baseY },
        to: { x: nextX, y: nextY },
        source: 'drag',
        label: describeElementLabel(el.type, data),
      });

      if (onElementUpdate) {
        try {
          await onElementUpdate(el.id, { ...data, x: nextX, y: nextY });
          if (moveEntry) setElementHistory((prev) => pushMoveHistory(prev, moveEntry));
          frontendEventBus.publish({
            id: uuidv7(),
            type: 'whiteboard.element_updated',
            source: 'whiteboard',
            payload: { lessonId },
            timestamp: Date.now(),
            correlationId: lessonId,
          });
          if (onRefresh) onRefresh();
        } catch (err) {
          console.error('Drag end update error:', err);
          // 失败时安全回滚
          if (overlay) {
            setLocalGeometry(el.id, overlay);
          } else {
            clearLocalGeometry(el.id);
          }
        }
      }
    };

    const renderElement = (
      el: WhiteboardElement,
      opts?: { fullscreen?: { width: number; height: number; padding: number } },
    ) => {
      try {
        const data = parseElementData(el);
        // localGeometryVersion 仅用于让覆盖层的增删触发重渲染
        void localGeometryVersion;
        const overlay = localGeometryRef.current.get(el.id);
        const isDraggingThis = activeDragElement?.id === el.id;
        const isResizingThis = resizingState?.id === el.id;
        // 优先级：拖拽/缩放中的临时状态 > 乐观几何覆盖 > 服务端 data
        const baseX = overlay?.x ?? data.x ?? 0;
        const baseY = overlay?.y ?? data.y ?? 0;
        const dragX = isResizingThis ? resizingState.x : isDraggingThis ? activeDragElement.currentX : baseX;
        const dragY = isResizingThis ? resizingState.y : isDraggingThis ? activeDragElement.currentY : baseY;

        const getInitialWidth = (type: string) => getDefaultElementSize(type, data).width;
        const getInitialHeight = (type: string) => getDefaultElementSize(type, data).height;

        const rawDisplayWidth = isResizingThis
          ? resizingState.width
          : (overlay?.width ?? data.width ?? getInitialWidth(el.type));
        const rawDisplayHeight = isResizingThis
          ? resizingState.height
          : data.isMinimized
            ? 36
            : (overlay?.height ?? data.height ?? getInitialHeight(el.type));

        // 浏览器全屏：铺满可用视口（内缩 padding 留出呼吸位），并忽略最小化高度
        const fs = opts?.fullscreen;
        const inBrowserFullscreen = !!fs;
        const displayX = fs ? fs.padding : dragX;
        const displayY = fs ? fs.padding : dragY;
        const displayWidth = fs ? Math.max(240, fs.width - fs.padding * 2) : rawDisplayWidth;
        const displayHeight = fs ? Math.max(180, fs.height - fs.padding * 2) : rawDisplayHeight;
        const isThisSelected = selectedShapeId === el.id;
        const isSwapTarget = autoTileEnabled && dragOverTileId === el.id;
        const hoverCardClass =
          !readOnly && !isThisSelected
            ? 'group hover:ring-2 hover:ring-indigo-400/80 hover:shadow-2xl transition-all duration-150'
            : 'group transition-all duration-150';

        const renderResizeHandles = () => {
          if (isSwapTarget && activeDropZoneAction?.type === 'swap') {
            return (
              <div className="absolute -inset-1.5 z-50 rounded-xl border-2 border-dashed border-blue-500 bg-blue-500/20 pointer-events-none flex items-center justify-center backdrop-blur-[1px] animate-pulse shadow-xl">
                <div className="bg-blue-600 text-white text-xs font-semibold px-2.5 py-1 rounded-full shadow flex items-center gap-1.5 select-none">
                  <span>⇄ 松开对调位置</span>
                </div>
              </div>
            );
          }
          if (readOnly || data.isMinimized) return null;
          if (!isThisSelected) {
            return (
              <div className="absolute -inset-1 border-2 border-transparent group-hover:border-indigo-400/80 rounded-xl pointer-events-none transition-all duration-150 z-20" />
            );
          }
          return (
            <>
              {/* Outline highlight */}
              <div className="absolute -inset-1 border-2 border-indigo-500 rounded-lg pointer-events-none z-50 shadow-md animate-pulse duration-1000 animate-in fade-in" />
              {/* 平铺模式快捷键浮层提示 */}
              {autoTileEnabled && (
                <div className="absolute -top-7 left-0 z-50 bg-indigo-700/90 text-white text-[10px] font-mono px-2 py-0.5 rounded shadow pointer-events-none select-none flex items-center gap-1.5 backdrop-blur">
                  <span>Alt+Shift+方向键 对调</span>
                  <span className="text-indigo-300">|</span>
                  <span>Alt+方向键 换焦</span>
                </div>
              )}
              {/* Corner Resize Handles */}
              {!autoTileEnabled && (
                <>
                  <div
                    className="absolute -top-1.5 -left-1.5 w-3.5 h-3.5 bg-white border-2 border-indigo-600 rounded-full cursor-nwse-resize z-50 hover:bg-indigo-50 hover:scale-110 transition-transform shadow"
                    onPointerDown={(e) =>
                      handleResizeStart(e, el.id, 'top-left', displayX, displayY, displayWidth, displayHeight)
                    }
                    onPointerMove={handleResizeMove}
                    onPointerUp={handleResizeEnd}
                  />
                  <div
                    className="absolute -top-1.5 -right-1.5 w-3.5 h-3.5 bg-white border-2 border-indigo-600 rounded-full cursor-nesw-resize z-50 hover:bg-indigo-50 hover:scale-110 transition-transform shadow"
                    onPointerDown={(e) =>
                      handleResizeStart(e, el.id, 'top-right', displayX, displayY, displayWidth, displayHeight)
                    }
                    onPointerMove={handleResizeMove}
                    onPointerUp={handleResizeEnd}
                  />
                  <div
                    className="absolute -bottom-1.5 -left-1.5 w-3.5 h-3.5 bg-white border-2 border-indigo-600 rounded-full cursor-nesw-resize z-50 hover:bg-indigo-50 hover:scale-110 transition-transform shadow"
                    onPointerDown={(e) =>
                      handleResizeStart(e, el.id, 'bottom-left', displayX, displayY, displayWidth, displayHeight)
                    }
                    onPointerMove={handleResizeMove}
                    onPointerUp={handleResizeEnd}
                  />
                  <div
                    className="absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 bg-white border-2 border-indigo-600 rounded-full cursor-nwse-resize z-50 hover:bg-indigo-50 hover:scale-110 transition-transform shadow"
                    onPointerDown={(e) =>
                      handleResizeStart(e, el.id, 'bottom-right', displayX, displayY, displayWidth, displayHeight)
                    }
                    onPointerMove={handleResizeMove}
                    onPointerUp={handleResizeEnd}
                  />
                </>
              )}
            </>
          );
        };

        const getWidgetTitleBarProps = (
          defaultTitle: string,
          icon?: React.ReactNode,
          themeColor: 'indigo' | 'orange' | 'purple' | 'gray' | 'slate' | 'default' = 'default',
          extraActions?: React.ReactNode,
        ) => ({
          // data 来自数据库 JSON，title 可能是任意类型；对象直接进标题栏会让整块画布崩溃。
          title: resolveElementTitle(data.title, defaultTitle),
          icon,
          // 浏览器全屏时整条标题栏退场（沉浸展示）。在这里统一注入，
          // 9 个元素分支与第三方 widget 无需各自判断 —— 这也保证了新类型自动一致。
          hidden: inBrowserFullscreen,
          readOnly,
          isMinimized: !!data.isMinimized,
          isMaximized: effectiveFullscreenElementId === el.id,
          isPropertiesOpen: activePropertiesElementId === el.id,
          themeColor,
          extraActions,
          onPointerDown: (e: React.PointerEvent) => !readOnly && handleElementDragStart(e, el.id, data),
          onPointerMove: !readOnly ? handleElementDragMove : undefined,
          onPointerUp: !readOnly ? handleElementDragEnd : undefined,
          onOpenProperties: () => {
            setSelectedShapeId(el.id);
            setActivePropertiesElementId((prev) => (prev === el.id ? null : el.id));
          },
          onMinimize: async () => {
            if (onElementUpdate) {
              await onElementUpdate(el.id, { ...data, isMinimized: true });
              frontendEventBus.publish({
                id: uuidv7(),
                type: 'whiteboard.element_updated',
                source: 'whiteboard',
                payload: { lessonId },
                timestamp: Date.now(),
                correlationId: lessonId,
              });
            }
          },
          onRestore: async () => {
            if (effectiveFullscreenElementId === el.id) {
              applyFullscreen(null);
            }
            if (data.isMinimized && onElementUpdate) {
              await onElementUpdate(el.id, { ...data, isMinimized: false });
              frontendEventBus.publish({
                id: uuidv7(),
                type: 'whiteboard.element_updated',
                source: 'whiteboard',
                payload: { lessonId },
                timestamp: Date.now(),
                correlationId: lessonId,
              });
            }
          },
          onMaximize: () => applyFullscreen(el.id),
          // 铺满白板可见区域：宿主统一注入，组件内容无需任何实现
          onFillWhiteboard: () => openFill(el.id),
          // 整个浏览器全屏：宿主统一注入，组件内容无需任何实现
          onBrowserFullscreen: () => enterBrowserFullscreen(el.id),
          onDelete: () => handleElementDelete(el.id),
        });

        if (el.type === 'plugin') {
          const isTeacherView = userRole === 'teacher';
          // 双端 id 只声明一端时回退到另一端（Issue #370）：否则缺的一侧会拿到 undefined，
          // 卡片永远停在「正在加载」。两端都缺时由 PluginCardRenderer 渲染明确的错误态。
          const widgetId =
            (isTeacherView ? data.teacherWidgetId : data.studentWidgetId) ??
            (isTeacherView ? data.studentWidgetId : data.teacherWidgetId);
          const slot = isTeacherView ? 'teacher.dashboard.widget' : 'student.view';

          return (
            <Group key={el.id}>
              <Html
                divProps={{
                  style: {
                    position: 'absolute',
                    top: `${displayY}px`,
                    left: `${displayX}px`,
                    pointerEvents: 'none',
                    zIndex: isThisSelected ? 20 : 10,
                  },
                }}
              >
                <div
                  onPointerDown={(e) => {
                    if (readOnly) return;
                    setSelectedShapeId(el.id);
                    e.stopPropagation();
                  }}
                  onContextMenu={(e) => {
                    if (readOnly) {
                      e.preventDefault();
                      e.stopPropagation();
                      return;
                    }
                    const point = toCanvasPointFromEvent(e.clientX, e.clientY);
                    if (point) {
                      setContextMenu({
                        x: point.x,
                        y: point.y,
                        elementId: el.id,
                      });
                    }
                  }}
                  className={`bg-white border border-gray-300 rounded-lg shadow-xl overflow-hidden flex flex-col font-sans text-sm relative ${hoverCardClass}`}
                  style={{
                    pointerEvents: readOnly ? 'none' : 'auto',
                    userSelect: readOnly ? 'none' : 'auto',
                    width: `${displayWidth}px`,
                    height: `${displayHeight}px`,
                  }}
                >
                  {/*
                    第三方 widget 同样被宿主的统一窗口框架包住 ——
                    插件内容无需（也无法）自己实现标题栏、全屏、删除。
                  */}
                  <WidgetFrame
                    {...getWidgetTitleBarProps(
                      'Plugin Component',
                      <Blocks size={13} className="text-indigo-600" />,
                      'indigo',
                    )}
                    contentClassName="wb-widget-container flex-grow bg-white overflow-auto relative min-h-0 p-2"
                  >
                    <PluginCardRenderer
                      pluginId={data.pluginId}
                      slot={slot}
                      widgetId={widgetId}
                      elementId={el.id}
                      lessonId={lessonId}
                      classId={classId}
                      studentId={studentId}
                      studentName={studentName}
                    />
                  </WidgetFrame>
                  {readOnly && <ReadOnlyLockCover />}
                  {!data.isMinimized && renderResizeHandles()}
                </div>
              </Html>
            </Group>
          );
        }

        if (el.type === 'html-applet') {
          // 兼容存量数据：服务端已把新建的 html-applet 统一转换成 learning_surface，
          // 但历史课节 / 导入的课程包里仍可能存在未迁移的元素。缺少这个分支时
          // 它们会变成一张空白卡片（元素存在、内容不渲染），这里用 HtmlAppletFrame
          // 的继任者 CoursewareHost 兜底，保证旧内容仍然可见。
          const coursewareUuid = typeof data.coursewareUuid === 'string' ? data.coursewareUuid : undefined;
          const resourceId = typeof data.resourceId === 'string' ? data.resourceId : undefined;
          return (
            <Group key={el.id}>
              <Html
                divProps={{
                  style: {
                    position: 'absolute',
                    top: `${displayY}px`,
                    left: `${displayX}px`,
                    pointerEvents: 'none',
                    zIndex: isThisSelected ? 20 : 10,
                  },
                }}
              >
                <div
                  onPointerDown={(e) => {
                    if (readOnly) return;
                    setSelectedShapeId(el.id);
                    e.stopPropagation();
                  }}
                  onContextMenu={(e) => {
                    if (readOnly) {
                      e.preventDefault();
                      e.stopPropagation();
                      return;
                    }
                    const point = toCanvasPointFromEvent(e.clientX, e.clientY);
                    if (point) {
                      setContextMenu({
                        x: point.x,
                        y: point.y,
                        elementId: el.id,
                      });
                    }
                  }}
                  className={`bg-white border border-gray-300 rounded-lg shadow-xl overflow-hidden flex flex-col font-sans text-sm relative ${hoverCardClass}`}
                  style={{
                    pointerEvents: readOnly ? 'none' : 'auto',
                    userSelect: readOnly ? 'none' : 'auto',
                    width: `${displayWidth}px`,
                    height: `${displayHeight}px`,
                  }}
                >
                  <WidgetFrame
                    {...getWidgetTitleBarProps(
                      'Interactive Courseware',
                      <Globe size={13} className="text-primary-theme" />,
                      'default',
                    )}
                    contentClassName="wb-widget-container flex-1 bg-white overflow-hidden relative min-h-0"
                  >
                    <CoursewareHost
                      source={{
                        coursewareUuid,
                        resourceId,
                        code: typeof data.code === 'string' ? data.code : undefined,
                        title: typeof data.title === 'string' ? data.title : undefined,
                        sourceType: typeof data.sourceType === 'string' ? data.sourceType : undefined,
                        sourceId: typeof data.sourceId === 'string' ? data.sourceId : undefined,
                      }}
                      lessonId={lessonId}
                      elementId={el.id}
                      className="w-full h-full border-none"
                      overlay={coursewareUuid ? <CoursewareScoresOverlay coursewareUuid={coursewareUuid} /> : undefined}
                    />
                  </WidgetFrame>
                  {readOnly && <ReadOnlyLockCover />}
                  {!data.isMinimized && renderResizeHandles()}
                </div>
              </Html>
            </Group>
          );
        }

        if (el.type === 'learning_surface') {
          const surfaceId = typeof data.surfaceId === 'string' ? data.surfaceId : '';
          return (
            <Group key={el.id}>
              <Html
                divProps={{
                  style: {
                    position: 'absolute',
                    top: `${displayY}px`,
                    left: `${displayX}px`,
                    pointerEvents: 'none',
                    zIndex: isThisSelected ? 20 : 10,
                  },
                }}
              >
                <div
                  onPointerDown={(e) => {
                    if (readOnly) return;
                    setSelectedShapeId(el.id);
                    e.stopPropagation();
                  }}
                  onContextMenu={(e) => {
                    if (readOnly) {
                      e.preventDefault();
                      e.stopPropagation();
                      return;
                    }
                    const point = toCanvasPointFromEvent(e.clientX, e.clientY);
                    if (point) {
                      setContextMenu({
                        x: point.x,
                        y: point.y,
                        elementId: el.id,
                      });
                    }
                  }}
                  className={`bg-white border border-gray-300 rounded-lg shadow-xl overflow-hidden flex flex-col font-sans text-sm relative ${hoverCardClass}`}
                  style={{
                    pointerEvents: readOnly ? 'none' : 'auto',
                    userSelect: readOnly ? 'none' : 'auto',
                    width: `${displayWidth}px`,
                    height: `${displayHeight}px`,
                  }}
                >
                  <WidgetFrame
                    {...getWidgetTitleBarProps(
                      typeof data.title === 'string' && data.title.trim() ? data.title : '互动组件',
                      <Layers size={13} className="text-primary-theme" />,
                      'indigo',
                    )}
                    contentClassName="wb-widget-container flex-1 bg-white overflow-hidden relative min-h-0"
                  >
                    {surfaceId ? (
                      <LearningSurfaceHost
                        surfaceId={surfaceId}
                        lessonId={lessonId}
                        hostId={el.id}
                        title={typeof data.title === 'string' ? data.title : undefined}
                        preview={userRole === 'teacher'}
                        lazy={false}
                        className="w-full h-full"
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center gap-1 p-4 text-center bg-slate-50">
                        <p className="text-sm font-semibold text-gray-700">互动组件未绑定内容</p>
                        <p className="text-xs text-gray-400">在属性栏选择渲染器与资源后即可显示</p>
                      </div>
                    )}
                  </WidgetFrame>
                  {readOnly && <ReadOnlyLockCover />}
                  {!data.isMinimized && renderResizeHandles()}
                </div>
              </Html>
            </Group>
          );
        }

        if (el.type === 'hello-world') {
          return (
            <Group key={el.id}>
              <Html
                divProps={{
                  style: {
                    position: 'absolute',
                    top: `${displayY}px`,
                    left: `${displayX}px`,
                    pointerEvents: 'none',
                    zIndex: isThisSelected ? 20 : 10,
                  },
                }}
              >
                <div
                  onPointerDown={(e) => {
                    if (readOnly) return;
                    setSelectedShapeId(el.id);
                    e.stopPropagation();
                  }}
                  className={`bg-transparent relative rounded-lg ${hoverCardClass}`}
                  style={{
                    pointerEvents: readOnly ? 'none' : 'auto',
                    userSelect: readOnly ? 'none' : 'auto',
                    width: `${displayWidth}px`,
                    height: `${displayHeight}px`,
                  }}
                >
                  <HelloWorldWrapper
                    {...Object.assign(
                      { elementId: el.id, data, readOnly },
                      getWidgetTitleBarProps(
                        'Hello World 插件',
                        <Sparkles size={11} className="text-amber-500 animate-pulse" />,
                        'slate',
                      ),
                      { onElementUpdate, lessonId },
                    )}
                  />
                  {readOnly && <ReadOnlyLockCover />}
                  {!data.isMinimized && renderResizeHandles()}
                </div>
              </Html>
            </Group>
          );
        }

        if (el.type === 'rollcall') {
          return (
            <Group key={el.id}>
              <Html
                divProps={{
                  style: {
                    position: 'absolute',
                    top: `${displayY}px`,
                    left: `${displayX}px`,
                    pointerEvents: 'none',
                    zIndex: isThisSelected ? 20 : 10,
                  },
                }}
              >
                <div
                  onPointerDown={(e) => {
                    if (readOnly) return;
                    setSelectedShapeId(el.id);
                    e.stopPropagation();
                  }}
                  onContextMenu={(e) => {
                    if (readOnly) {
                      e.preventDefault();
                      e.stopPropagation();
                      return;
                    }
                    const point = toCanvasPointFromEvent(e.clientX, e.clientY);
                    if (point) {
                      setContextMenu({
                        x: point.x,
                        y: point.y,
                        elementId: el.id,
                      });
                    }
                  }}
                  className={`bg-transparent relative rounded-lg ${hoverCardClass}`}
                  style={{
                    pointerEvents: readOnly ? 'none' : 'auto',
                    userSelect: readOnly ? 'none' : 'auto',
                    width: `${displayWidth}px`,
                    height: `${displayHeight}px`,
                  }}
                >
                  <RollCallWrapper
                    {...Object.assign(
                      {
                        elementId: el.id,
                        data,
                        lessonId,
                        classId: fullscreenBroadcastClassId || (data && data.classId),
                        readOnly,
                        userRole,
                      },
                      getWidgetTitleBarProps(
                        '随机点名助手 (分层抽问 Fair Picker)',
                        <Sparkles size={13} className="animate-pulse text-amber-400" />,
                        'indigo',
                      ),
                      { onElementUpdate },
                    )}
                  />
                  {readOnly && <ReadOnlyLockCover />}
                  {renderResizeHandles()}
                </div>
              </Html>
            </Group>
          );
        }

        if (el.type === 'quiz') {
          const quizOptions = Array.isArray(data.options) ? data.options : [];
          // DATA-INT-02: 计数以 lesson_quiz_submissions 关系表为权威（quiz-counts 拉取
          // + quiz.answered 事件实时递增）；data.submissions 为存量历史数据兜底
          const submissionCount = quizCounts[el.id] ?? Object.keys(data.submissions || {}).length;
          return (
            <Group key={el.id}>
              <Html
                divProps={{
                  style: {
                    position: 'absolute',
                    top: `${displayY}px`,
                    left: `${displayX}px`,
                    pointerEvents: 'none',
                    zIndex: isThisSelected ? 20 : 10,
                  },
                }}
              >
                <div
                  onPointerDown={(e) => {
                    if (readOnly) return;
                    setSelectedShapeId(el.id);
                    e.stopPropagation();
                  }}
                  onContextMenu={(e) => {
                    if (readOnly) {
                      e.preventDefault();
                      e.stopPropagation();
                      return;
                    }
                    const point = toCanvasPointFromEvent(e.clientX, e.clientY);
                    if (point) {
                      setContextMenu({
                        x: point.x,
                        y: point.y,
                        elementId: el.id,
                      });
                    }
                  }}
                  data-testid={`whiteboard-quiz-${el.id}`}
                  className={`bg-white border border-gray-300 rounded-lg shadow-xl overflow-hidden flex flex-col font-sans text-sm relative select-none ${hoverCardClass}`}
                  style={{
                    pointerEvents: readOnly ? 'none' : 'auto',
                    userSelect: readOnly ? 'none' : 'auto',
                    width: `${displayWidth}px`,
                    height: `${displayHeight}px`,
                  }}
                >
                  <WidgetTitleBar
                    {...getWidgetTitleBarProps(
                      '随堂测验 (Interactive Quiz)',
                      <HelpCircle size={13} className="text-indigo-500" />,
                      'indigo',
                    )}
                    onMaximize={() => applyFullscreen(el.id)}
                    onFillWhiteboard={() => openFill(el.id)}
                    onBrowserFullscreen={() => enterBrowserFullscreen(el.id)}
                  />
                  {!data.isMinimized && (
                    <div className="p-4 text-center flex-1 overflow-y-auto flex flex-col justify-between min-h-0">
                      <div className="text-left space-y-2">
                        <p
                          className="font-semibold text-gray-800 text-xs line-clamp-2"
                          title={resolveElementText(data.question)}
                        >
                          {resolveElementTitle(data.question, '随堂测验题目')}
                        </p>
                        {quizOptions.length > 0 && (
                          <div className="space-y-1">
                            {quizOptions.slice(0, 4).map((opt: string, idx: number) => (
                              <div
                                key={idx}
                                className="text-[11px] text-gray-600 bg-gray-50 border border-gray-100 rounded px-2 py-0.5 truncate text-left"
                              >
                                <span className="font-bold text-indigo-500 mr-1.5">
                                  {String.fromCharCode(65 + idx)}.
                                </span>
                                {opt}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="pt-2">
                        <button
                          data-testid="quiz-open-fullscreen"
                          className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-medium py-1.5 rounded transition-colors text-xs shadow-sm cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1.5"
                          disabled={readOnly}
                          onClick={() => {
                            if (readOnly) return;
                            applyFullscreen(el.id);
                          }}
                        >
                          <span>
                            {submissionCount > 0 ? `进入测验 (${submissionCount} 人已交)` : '点击全屏答题 / 查看'}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}
                  {readOnly && <ReadOnlyLockCover />}
                  {!data.isMinimized && renderResizeHandles()}
                </div>
              </Html>
            </Group>
          );
        }
        if (el.type === 'assignment') {
          return (
            <Group key={el.id}>
              <Html
                divProps={{
                  style: {
                    position: 'absolute',
                    top: `${displayY}px`,
                    left: `${displayX}px`,
                    pointerEvents: 'none',
                    zIndex: isThisSelected ? 20 : 10,
                  },
                }}
              >
                <div
                  onPointerDown={(e) => {
                    if (readOnly) return;
                    setSelectedShapeId(el.id);
                    e.stopPropagation();
                  }}
                  onContextMenu={(e) => {
                    if (readOnly) {
                      e.preventDefault();
                      e.stopPropagation();
                      return;
                    }
                    const point = toCanvasPointFromEvent(e.clientX, e.clientY);
                    if (point) {
                      setContextMenu({
                        x: point.x,
                        y: point.y,
                        elementId: el.id,
                      });
                    }
                  }}
                  className={`bg-white border border-gray-300 rounded-lg shadow-xl overflow-hidden flex flex-col font-sans text-sm relative select-none ${hoverCardClass}`}
                  style={{
                    pointerEvents: readOnly ? 'none' : 'auto',
                    userSelect: readOnly ? 'none' : 'auto',
                    width: `${displayWidth}px`,
                    height: `${displayHeight}px`,
                  }}
                >
                  <WidgetTitleBar
                    {...getWidgetTitleBarProps(
                      'Assignment Upload Task',
                      <FileText size={13} className="text-orange-500" />,
                      'orange',
                    )}
                  />
                  {!data.isMinimized && (
                    <div className="p-4 text-center flex-1 overflow-y-auto flex flex-col justify-center min-h-0">
                      <p className="font-semibold text-gray-800 mb-1 text-xs">{resolveElementText(data.title)}</p>
                      <p className="text-xs text-gray-500 mb-3 line-clamp-3">{resolveElementText(data.description)}</p>
                      <button
                        data-testid="assignment-submit-button"
                        className="w-full bg-orange-600 hover:bg-orange-700 text-white font-medium py-1.5 rounded transition-colors text-xs shadow-sm cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                        disabled={readOnly}
                        onClick={() => {
                          if (readOnly) return;
                          // 白板对象已绑定作业中心时直接打开真实提交弹窗；否则按课时兜底查找已发布作业
                          const boundId = typeof data.assignmentId === 'string' ? data.assignmentId : '';
                          if (boundId) {
                            setAssignmentDialogId(boundId);
                            return;
                          }
                          void (async () => {
                            try {
                              const res = await fetch(
                                `/api/learning-surface-assignments?lessonId=${encodeURIComponent(lessonId || '')}`,
                              );
                              const payload = await res.json().catch(() => null);
                              const list: any[] = Array.isArray(payload?.assignments) ? payload.assignments : [];
                              const candidate = list.find((item) => item?.status === 'published') || list[0];
                              if (candidate?.id) {
                                setAssignmentDialogId(String(candidate.id));
                                return;
                              }
                              setDialog({
                                type: 'alert',
                                title: '尚未发布作业',
                                message: '教师还没有发布本课节的作业，请稍后再试。',
                                onConfirm: () => setDialog(null),
                              });
                            } catch (e: any) {
                              setDialog({
                                type: 'alert',
                                title: '无法加载作业',
                                message: e?.message ? String(e.message) : '请检查网络后重试。',
                                onConfirm: () => setDialog(null),
                              });
                            }
                          })();
                        }}
                      >
                        {data.assignmentId ? '提交作业' : 'Upload File'}
                      </button>
                    </div>
                  )}
                  {readOnly && <ReadOnlyLockCover />}
                  {!data.isMinimized && renderResizeHandles()}
                </div>
              </Html>
            </Group>
          );
        }
        if (el.type === 'pen') {
          const isSelected = selectedShapeId === el.id;
          return (
            <Line
              key={el.id}
              id={el.id}
              points={data.points}
              stroke={
                isSelected
                  ? themeTokens.selectionBorder || '#3b82f6'
                  : data.color && data.color !== 'black' && data.color !== '#000000'
                    ? data.color
                    : isDarkCanvas
                      ? '#f8fafc'
                      : data.color || 'black'
              }
              strokeWidth={isSelected ? 6 : 4}
              tension={0.5}
              lineCap="round"
              lineJoin="round"
              draggable={userRole === 'teacher' && tool === 'cursor'}
              onClick={(e) => {
                if (tool === 'cursor') {
                  e.cancelBubble = true;
                  setSelectedShapeId(isSelected ? null : el.id);
                }
              }}
              onTap={(e) => {
                if (tool === 'cursor') {
                  e.cancelBubble = true;
                  setSelectedShapeId(isSelected ? null : el.id);
                }
              }}
              onDragEnd={async (e) => {
                const node = e.target;
                const deltaX = node.x();
                const deltaY = node.y();
                node.x(0);
                node.y(0);
                const nextPoints = data.points.map((val: number, i: number) => {
                  return i % 2 === 0 ? val + deltaX : val + deltaY;
                });
                if (onElementUpdate) {
                  await onElementUpdate(el.id, { ...data, points: nextPoints });
                  frontendEventBus.publish({
                    id: uuidv7(),
                    type: 'whiteboard.element_updated',
                    source: 'whiteboard',
                    payload: { lessonId },
                    timestamp: Date.now(),
                    correlationId: lessonId,
                  });
                }
              }}
            />
          );
        }
        if (el.type === 'highlighter') {
          const isSelected = selectedShapeId === el.id;
          return (
            <Line
              key={el.id}
              id={el.id}
              points={data.points}
              stroke={isSelected ? '#3b82f6' : data.color || '#facc15'}
              strokeWidth={isSelected ? 24 : 18}
              tension={0.5}
              lineCap="round"
              lineJoin="round"
              opacity={0.5}
              draggable={userRole === 'teacher' && tool === 'cursor'}
              onClick={(e) => {
                if (tool === 'cursor') {
                  e.cancelBubble = true;
                  setSelectedShapeId(isSelected ? null : el.id);
                }
              }}
              onTap={(e) => {
                if (tool === 'cursor') {
                  e.cancelBubble = true;
                  setSelectedShapeId(isSelected ? null : el.id);
                }
              }}
              onDragEnd={async (e) => {
                const node = e.target;
                const deltaX = node.x();
                const deltaY = node.y();
                node.x(0);
                node.y(0);
                const nextPoints = data.points.map((val: number, i: number) => {
                  return i % 2 === 0 ? val + deltaX : val + deltaY;
                });
                if (onElementUpdate) {
                  await onElementUpdate(el.id, { ...data, points: nextPoints });
                  frontendEventBus.publish({
                    id: uuidv7(),
                    type: 'whiteboard.element_updated',
                    source: 'whiteboard',
                    payload: { lessonId },
                    timestamp: Date.now(),
                    correlationId: lessonId,
                  });
                }
              }}
            />
          );
        }
        if (el.type === 'rectangle' || (el.type === 'shape' && data.shape === 'rect')) {
          const isSelected = selectedShapeId === el.id;
          return (
            <Rect
              key={el.id}
              id={el.id}
              x={overlay?.x ?? data.x}
              y={overlay?.y ?? data.y}
              width={overlay?.width ?? data.width}
              height={overlay?.height ?? data.height}
              fill={data.fill || 'transparent'}
              stroke={isSelected ? '#3b82f6' : data.stroke || 'blue'}
              strokeWidth={isSelected ? 3 : 1}
              draggable={userRole === 'teacher' && tool === 'cursor'}
              onClick={(e) => {
                if (tool === 'cursor') {
                  e.cancelBubble = true;
                  setSelectedShapeId(isSelected ? null : el.id);
                }
              }}
              onTap={(e) => {
                if (tool === 'cursor') {
                  e.cancelBubble = true;
                  setSelectedShapeId(isSelected ? null : el.id);
                }
              }}
              onDragStart={(e) => beginShapeDrag(e, el.id)}
              onDragEnd={(e) => endShapeDrag(e, el, data)}
            />
          );
        }
        if (el.type === 'circle' || (el.type === 'shape' && data.shape === 'circle')) {
          const isSelected = selectedShapeId === el.id;
          return (
            <Circle
              key={el.id}
              id={el.id}
              x={overlay?.x ?? data.x}
              y={overlay?.y ?? data.y}
              radius={overlay?.radius ?? data.radius}
              fill={data.fill || 'transparent'}
              stroke={isSelected ? '#3b82f6' : data.stroke || 'green'}
              strokeWidth={isSelected ? 3 : 1}
              draggable={userRole === 'teacher' && tool === 'cursor'}
              onClick={(e) => {
                if (tool === 'cursor') {
                  e.cancelBubble = true;
                  setSelectedShapeId(isSelected ? null : el.id);
                }
              }}
              onTap={(e) => {
                if (tool === 'cursor') {
                  e.cancelBubble = true;
                  setSelectedShapeId(isSelected ? null : el.id);
                }
              }}
              onDragStart={(e) => beginShapeDrag(e, el.id)}
              onDragEnd={(e) => endShapeDrag(e, el, data)}
            />
          );
        }
        if (el.type === 'text') {
          const isSelected = selectedShapeId === el.id;
          // 正在内联编辑时隐藏画布上的那份，避免与编辑器文字重叠（IKZ57Y）。
          const isBeingEdited = textEditor?.elementId === el.id;
          const renderedFontSize = Math.round((data.fontSize || 16) * fontScale);
          // 命中区扩展：Konva Text 不设 width 时命中框就是字形本身的紧包围盒，
          // 点「字的边缘」经常点不中。给一个比文字略宽的 width + wrap="none"，
          // 视觉排版完全不变（不换行、不偏移），但命中框左右各留出余量。
          const textHitWidth = Math.max(24, measureTextWidth(String(data.text ?? ''), renderedFontSize) + 16);
          return (
            <KonvaText
              key={el.id}
              id={el.id}
              x={overlay?.x ?? data.x}
              y={overlay?.y ?? data.y}
              text={data.text}
              fontSize={renderedFontSize}
              width={textHitWidth}
              wrap="none"
              visible={!isBeingEdited}
              fill={
                isSelected
                  ? themeTokens.selectionBorder || '#3b82f6'
                  : data.color && data.color !== 'black' && data.color !== '#000000'
                    ? data.color
                    : isDarkCanvas
                      ? '#f8fafc'
                      : data.color || 'black'
              }
              fontStyle={isSelected ? 'bold' : 'normal'}
              draggable={userRole === 'teacher' && tool === 'cursor'}
              onClick={(e) => {
                if (tool === 'cursor') {
                  e.cancelBubble = true;
                  setSelectedShapeId(isSelected ? null : el.id);
                }
              }}
              onTap={(e) => {
                if (tool === 'cursor') {
                  e.cancelBubble = true;
                  setSelectedShapeId(isSelected ? null : el.id);
                }
              }}
              onDblClick={(e) => {
                if (tool !== 'cursor' || readOnly) return;
                e.cancelBubble = true;
                openExistingTextEditor(el.id, data);
              }}
              onDblTap={(e) => {
                if (tool !== 'cursor' || readOnly) return;
                e.cancelBubble = true;
                openExistingTextEditor(el.id, data);
              }}
              onDragStart={(e) => beginShapeDrag(e, el.id)}
              onDragEnd={(e) => endShapeDrag(e, el, data)}
            />
          );
        }
        if (el.type === 'code-sandbox') {
          return (
            <Group key={el.id}>
              <Html
                divProps={{
                  style: {
                    position: 'absolute',
                    top: `${displayY}px`,
                    left: `${displayX}px`,
                    pointerEvents: 'none',
                    zIndex: isThisSelected ? 20 : 10,
                  },
                }}
              >
                <div
                  onPointerDown={(e) => {
                    if (readOnly) return;
                    setSelectedShapeId(el.id);
                    e.stopPropagation();
                  }}
                  onContextMenu={(e) => {
                    if (readOnly) {
                      e.preventDefault();
                      e.stopPropagation();
                      return;
                    }
                    const point = toCanvasPointFromEvent(e.clientX, e.clientY);
                    if (point) {
                      setContextMenu({
                        x: point.x,
                        y: point.y,
                        elementId: el.id,
                      });
                    }
                  }}
                  className={`relative rounded-lg shadow-xl ${hoverCardClass}`}
                  style={{
                    pointerEvents: readOnly ? 'none' : 'auto',
                    userSelect: readOnly ? 'none' : 'auto',
                    width: `${displayWidth}px`,
                    height: `${displayHeight}px`,
                  }}
                >
                  <CodeSandboxWrapper
                    elementId={el.id}
                    data={data}
                    readOnly={readOnly}
                    isMinimized={!!data.isMinimized}
                    isMaximized={effectiveFullscreenElementId === el.id}
                    isPropertiesOpen={activePropertiesElementId === el.id}
                    onOpenProperties={() => {
                      setSelectedShapeId(el.id);
                      setActivePropertiesElementId((prev) => (prev === el.id ? null : el.id));
                    }}
                    onMinimize={async () => {
                      if (onElementUpdate) {
                        await onElementUpdate(el.id, { ...data, isMinimized: true });
                        frontendEventBus.publish({
                          id: uuidv7(),
                          type: 'whiteboard.element_updated',
                          source: 'whiteboard',
                          payload: { lessonId },
                          timestamp: Date.now(),
                          correlationId: lessonId,
                        });
                      }
                    }}
                    onRestore={async () => {
                      if (effectiveFullscreenElementId === el.id) {
                        applyFullscreen(null);
                      }
                      if (data.isMinimized && onElementUpdate) {
                        await onElementUpdate(el.id, { ...data, isMinimized: false });
                        frontendEventBus.publish({
                          id: uuidv7(),
                          type: 'whiteboard.element_updated',
                          source: 'whiteboard',
                          payload: { lessonId },
                          timestamp: Date.now(),
                          correlationId: lessonId,
                        });
                      }
                    }}
                    onMaximize={() => applyFullscreen(el.id)}
                    onFillWhiteboard={() => openFill(el.id)}
                    onBrowserFullscreen={() => enterBrowserFullscreen(el.id)}
                    onElementUpdate={
                      onElementUpdate
                        ? async (id, d) => {
                            await onElementUpdate(id, d);
                            frontendEventBus.publish({
                              id: uuidv7(),
                              type: 'whiteboard.element_updated',
                              source: 'whiteboard',
                              payload: { lessonId },
                              timestamp: Date.now(),
                              correlationId: lessonId,
                            });
                          }
                        : undefined
                    }
                    onPointerDown={(e) => !readOnly && handleElementDragStart(e, el.id, data)}
                    onPointerMove={!readOnly ? handleElementDragMove : undefined}
                    onPointerUp={!readOnly ? handleElementDragEnd : undefined}
                    onDelete={() => handleElementDelete(el.id)}
                  />
                  {readOnly && <ReadOnlyLockCover />}
                  {renderResizeHandles()}
                </div>
              </Html>
            </Group>
          );
        }
        if (el.type === 'math-graph') {
          return (
            <Group key={el.id}>
              <Html
                divProps={{
                  style: {
                    position: 'absolute',
                    top: `${displayY}px`,
                    left: `${displayX}px`,
                    pointerEvents: 'none',
                    zIndex: isThisSelected ? 20 : 10,
                  },
                }}
              >
                <div
                  onPointerDown={(e) => {
                    if (readOnly) return;
                    setSelectedShapeId(el.id);
                    e.stopPropagation();
                  }}
                  onContextMenu={(e) => {
                    if (readOnly) {
                      e.preventDefault();
                      e.stopPropagation();
                      return;
                    }
                    const point = toCanvasPointFromEvent(e.clientX, e.clientY);
                    if (point) {
                      setContextMenu({
                        x: point.x,
                        y: point.y,
                        elementId: el.id,
                      });
                    }
                  }}
                  className={`relative rounded-lg shadow-xl ${hoverCardClass}`}
                  style={{
                    pointerEvents: readOnly ? 'none' : 'auto',
                    userSelect: readOnly ? 'none' : 'auto',
                    width: `${displayWidth}px`,
                    height: `${displayHeight}px`,
                  }}
                >
                  <MathGraphWrapper
                    elementId={el.id}
                    data={data}
                    readOnly={readOnly}
                    isMinimized={!!data.isMinimized}
                    isMaximized={effectiveFullscreenElementId === el.id}
                    isPropertiesOpen={activePropertiesElementId === el.id}
                    onOpenProperties={() => {
                      setSelectedShapeId(el.id);
                      setActivePropertiesElementId((prev) => (prev === el.id ? null : el.id));
                    }}
                    onMinimize={async () => {
                      if (onElementUpdate) {
                        await onElementUpdate(el.id, { ...data, isMinimized: true });
                        frontendEventBus.publish({
                          id: uuidv7(),
                          type: 'whiteboard.element_updated',
                          source: 'whiteboard',
                          payload: { lessonId },
                          timestamp: Date.now(),
                          correlationId: lessonId,
                        });
                      }
                    }}
                    onRestore={async () => {
                      if (effectiveFullscreenElementId === el.id) {
                        applyFullscreen(null);
                      }
                      if (data.isMinimized && onElementUpdate) {
                        await onElementUpdate(el.id, { ...data, isMinimized: false });
                        frontendEventBus.publish({
                          id: uuidv7(),
                          type: 'whiteboard.element_updated',
                          source: 'whiteboard',
                          payload: { lessonId },
                          timestamp: Date.now(),
                          correlationId: lessonId,
                        });
                      }
                    }}
                    onMaximize={() => applyFullscreen(el.id)}
                    onFillWhiteboard={() => openFill(el.id)}
                    onBrowserFullscreen={() => enterBrowserFullscreen(el.id)}
                    onElementUpdate={
                      onElementUpdate
                        ? async (id, d) => {
                            await onElementUpdate(id, d);
                            frontendEventBus.publish({
                              id: uuidv7(),
                              type: 'whiteboard.element_updated',
                              source: 'whiteboard',
                              payload: { lessonId },
                              timestamp: Date.now(),
                              correlationId: lessonId,
                            });
                          }
                        : undefined
                    }
                    onPointerDown={(e) => !readOnly && handleElementDragStart(e, el.id, data)}
                    onPointerMove={!readOnly ? handleElementDragMove : undefined}
                    onPointerUp={!readOnly ? handleElementDragEnd : undefined}
                    onDelete={() => handleElementDelete(el.id)}
                  />
                  {readOnly && <ReadOnlyLockCover />}
                  {renderResizeHandles()}
                </div>
              </Html>
            </Group>
          );
        }
        if (el.type === 'presentation') {
          return (
            <Group key={el.id}>
              <Html
                divProps={{
                  style: {
                    position: 'absolute',
                    top: `${displayY}px`,
                    left: `${displayX}px`,
                    pointerEvents: 'none',
                    zIndex: isThisSelected ? 20 : 10,
                  },
                }}
              >
                <div
                  onPointerDown={(e) => {
                    if (readOnly) return;
                    setSelectedShapeId(el.id);
                    e.stopPropagation();
                  }}
                  onContextMenu={(e) => {
                    if (readOnly) {
                      e.preventDefault();
                      e.stopPropagation();
                      return;
                    }
                    const point = toCanvasPointFromEvent(e.clientX, e.clientY);
                    if (point) {
                      setContextMenu({
                        x: point.x,
                        y: point.y,
                        elementId: el.id,
                      });
                    }
                  }}
                  className={`bg-white border border-gray-305 rounded-lg shadow-xl overflow-hidden flex flex-col font-sans text-sm relative select-none ${hoverCardClass}`}
                  style={{
                    pointerEvents: readOnly ? 'none' : 'auto',
                    userSelect: readOnly ? 'none' : 'auto',
                    width: `${displayWidth}px`,
                    height: `${displayHeight}px`,
                  }}
                >
                  <WidgetTitleBar
                    {...getWidgetTitleBarProps(
                      'Interactive Presentation',
                      <Presentation size={13} className="text-purple-600" />,
                      'purple',
                    )}
                  />
                  {!data.isMinimized && (
                    <div
                      className="flex-1 min-h-0 relative bg-white"
                      style={{ pointerEvents: readOnly ? 'none' : 'auto' }}
                    >
                      <Suspense
                        fallback={
                          <div
                            className="absolute inset-0 flex items-center justify-center bg-white"
                            data-testid="presentation-loading"
                          >
                            <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-purple-500" />
                          </div>
                        }
                      >
                        <RevealPresentationWrapper
                          elementId={el.id}
                          data={data}
                          userRole={userRole}
                          onElementUpdate={onElementUpdate ? handlePresentationElementUpdate : undefined}
                        />
                      </Suspense>
                    </div>
                  )}
                  {readOnly && <ReadOnlyLockCover />}
                  {!data.isMinimized && renderResizeHandles()}
                </div>
              </Html>
            </Group>
          );
        }

        // ── 插件注册的自定义白板图元 (whiteboard.renderer) 一等公民渲染 ───────────
        const extTargetType =
          el.type === 'whiteboard.renderer' ? data.rendererType || data.type || 'whiteboard.renderer' : el.type;
        const matchingRenderer = whiteboardRenderers?.find((ext) => {
          const et = ext as any;
          return (
            et.targetType === extTargetType ||
            ext.id === extTargetType ||
            ext.route === extTargetType ||
            `${ext.pluginId}/${ext.id}` === extTargetType ||
            et.slotProps?.elementType === extTargetType ||
            et.slotProps?.targetType === extTargetType
          );
        });

        if (matchingRenderer) {
          const isFrameless = Boolean(data.frameless);
          const hideTitle = Boolean(data.hideTitleBar || isFrameless);
          return (
            <Group key={el.id}>
              <Html
                divProps={{
                  style: {
                    position: 'absolute',
                    top: `${displayY}px`,
                    left: `${displayX}px`,
                    pointerEvents: 'none',
                    zIndex: isThisSelected ? 20 : 10,
                  },
                }}
              >
                <div
                  onPointerDown={(e) => {
                    if (readOnly) return;
                    setSelectedShapeId(el.id);
                    e.stopPropagation();
                  }}
                  onContextMenu={(e) => {
                    if (readOnly) {
                      e.preventDefault();
                      e.stopPropagation();
                      return;
                    }
                    const point = toCanvasPointFromEvent(e.clientX, e.clientY);
                    if (point) {
                      setContextMenu({
                        x: point.x,
                        y: point.y,
                        elementId: el.id,
                      });
                    }
                  }}
                  className={
                    isFrameless
                      ? `overflow-hidden flex flex-col font-sans text-sm relative ${hoverCardClass}`
                      : `bg-white border border-gray-300 rounded-lg shadow-xl overflow-hidden flex flex-col font-sans text-sm relative ${hoverCardClass}`
                  }
                  style={{
                    pointerEvents: readOnly ? 'none' : 'auto',
                    userSelect: readOnly ? 'none' : 'auto',
                    width: `${displayWidth}px`,
                    height: `${displayHeight}px`,
                  }}
                >
                  {!hideTitle && (
                    <WidgetTitleBar
                      {...getWidgetTitleBarProps(
                        data.title || matchingRenderer.label || el.type,
                        <Blocks size={13} className="text-indigo-600" />,
                        'indigo',
                      )}
                    />
                  )}
                  {!data.isMinimized && (
                    <div
                      className={`wb-widget-container flex-1 overflow-hidden relative min-h-0 ${isFrameless ? '' : 'bg-white'}`}
                      style={{ pointerEvents: readOnly ? 'none' : 'auto' }}
                    >
                      {/* 可编辑态与只读演示态都「进视口再挂载」：画布上的图元多数不在视口内，
                          懒挂载可省下大量插件 iframe 实例；已在视口内的图元在首帧同步挂载，不闪空。 */}
                      <DeferredMountWhenVisible>
                        <ExtensionPointRenderer
                          slot="whiteboard.renderer"
                          slotProps={{
                            element: el,
                            elementId: el.id,
                            elementType: extTargetType,
                            data,
                            width: displayWidth,
                            height: displayHeight,
                            isSelected: isThisSelected,
                            readOnly,
                            userRole,
                            lessonId,
                            classId,
                            onElementUpdate: onElementUpdate
                              ? async (id: string, updatedData: any) => {
                                  await onElementUpdate(id, updatedData);
                                  frontendEventBus.publish({
                                    id: uuidv7(),
                                    type: 'whiteboard.element_updated',
                                    source: 'whiteboard',
                                    payload: { lessonId },
                                    timestamp: Date.now(),
                                    correlationId: lessonId,
                                  });
                                }
                              : undefined,
                          }}
                        />
                      </DeferredMountWhenVisible>
                    </div>
                  )}
                  {readOnly && <ReadOnlyLockCover />}
                  {!data.isMinimized && renderResizeHandles()}
                </div>
              </Html>
            </Group>
          );
        }

        // ── 插件注册的备课画板组件 (Palette Item) 渲染 ────────────────────
        const pluginPaletteItem = paletteItemRegistry.get(el.type);
        if (pluginPaletteItem) {
          const PluginComponent = pluginPaletteItem.component;
          const paletteTitle = resolveElementText(data.title);
          return (
            <Group key={el.id}>
              <Html
                divProps={{
                  style: {
                    position: 'absolute',
                    top: `${displayY}px`,
                    left: `${displayX}px`,
                    pointerEvents: 'none',
                    zIndex: isThisSelected ? 20 : 10,
                  },
                }}
              >
                <div
                  onPointerDown={(e) => {
                    if (readOnly) return;
                    setSelectedShapeId(el.id);
                    e.stopPropagation();
                  }}
                  onContextMenu={(e) => {
                    if (readOnly) {
                      e.preventDefault();
                      e.stopPropagation();
                      return;
                    }
                    const point = toCanvasPointFromEvent(e.clientX, e.clientY);
                    if (point) {
                      setContextMenu({
                        x: point.x,
                        y: point.y,
                        elementId: el.id,
                      });
                    }
                  }}
                  className={`bg-white border border-gray-300 rounded-lg shadow-xl overflow-hidden flex flex-col font-sans text-sm relative ${hoverCardClass}`}
                  style={{
                    pointerEvents: readOnly ? 'none' : 'auto',
                    userSelect: readOnly ? 'none' : 'auto',
                    width: `${displayWidth}px`,
                    height: `${displayHeight}px`,
                  }}
                >
                  <WidgetTitleBar
                    {...getWidgetTitleBarProps(
                      pluginPaletteItem.labelZh || el.type,
                      <Blocks size={13} className="text-indigo-600" />,
                      'indigo',
                    )}
                  />
                  {!data.isMinimized && (
                    <div
                      className="wb-widget-container flex-1 bg-white overflow-hidden relative min-h-0"
                      style={{ pointerEvents: readOnly ? 'none' : 'auto' }}
                    >
                      {PluginComponent ? (
                        <PluginComponent
                          elementId={el.id}
                          lessonId={lessonId}
                          data={data}
                          userRole={userRole}
                          onElementUpdate={
                            onElementUpdate
                              ? async (id, updatedData) => {
                                  await onElementUpdate(id, updatedData);
                                  frontendEventBus.publish({
                                    id: uuidv7(),
                                    type: 'whiteboard.element_updated',
                                    source: 'whiteboard',
                                    payload: { lessonId },
                                    timestamp: Date.now(),
                                    correlationId: lessonId,
                                  });
                                }
                              : undefined
                          }
                        />
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center text-gray-500 select-none">
                          <div className="font-semibold text-gray-700">{pluginPaletteItem.labelZh}</div>
                          <div className="text-xs mt-1 text-gray-400">{pluginPaletteItem.descriptionZh}</div>
                          {paletteTitle && (
                            <div className="mt-2 text-xs bg-gray-100 px-2 py-1 rounded">{paletteTitle}</div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                  {readOnly && <ReadOnlyLockCover />}
                  {!data.isMinimized && renderResizeHandles()}
                </div>
              </Html>
            </Group>
          );
        }
      } catch (e) {
        console.error(e);
      }
      return null;
    };

    const {
      isDragOverBoard,
      setIsDragOverBoard,
      handleWhiteboardDragOver,
      handleWhiteboardDragEnter,
      handleWhiteboardDragLeave,
      addElementAtCenter,
      handleWhiteboardDrop,
    } = useWhiteboardDrop({
      lessonId,
      currentPage,
      currentPageId: pages[currentPage]?.id,
      activeSegmentId,
      whiteboardRenderers,
      containerRef,
      setIsSyncing,
      onElementAdd,
      onRefresh,
    });

    const handleMoveElementToPage = useCallback(
      async (elementId: string, targetPageIndex: number) => {
        if (targetPageIndex < 0 || targetPageIndex >= pages.length) return;
        const el = safeElements.find((item) => item.id === elementId);
        if (!el) return;
        const targetPage = pages[targetPageIndex];
        try {
          const data = JSON.parse(el.data);
          const sourcePageIndex = typeof data.page === 'number' ? data.page : currentPage;
          const updated = {
            ...data,
            page: targetPageIndex,
            pageId: targetPage?.id,
          };
          delete updated.__tiled;
          delete updated.tileOrder;
          el.data = JSON.stringify(updated);
          localGeometryRef.current.delete(elementId);
          setLocalGeometryVersion((v) => v + 1);

          if (onElementUpdate) {
            await onElementUpdate(elementId, updated);
          }

          // 平铺状态下，若该组件被移走，源页面的剩余组件自动重新排列填满空间
          if (autoTileEnabled) {
            const sourceRemaining = safeElements.filter(
              (item) =>
                item.id !== elementId &&
                isTileableType(item.type) &&
                isElementVisibleOnPage(item, pages[sourcePageIndex], sourcePageIndex, activeSegmentId),
            );
            if (sourceRemaining.length > 0) {
              await applyAutoTilingForElements(sourceRemaining);
            }
          }

          setSelectedShapeId(null);
          frontendEventBus.publish({
            id: uuidv7(),
            type: 'whiteboard.element_updated',
            source: 'whiteboard',
            payload: { lessonId, elementId, targetPage: targetPageIndex },
            timestamp: Date.now(),
            correlationId: lessonId,
          });
        } catch (err) {
          console.error('Failed to move element to page:', err);
        }
      },
      [
        pages,
        safeElements,
        currentPage,
        activeSegmentId,
        autoTileEnabled,
        applyAutoTilingForElements,
        onElementUpdate,
        lessonId,
      ],
    );

    const handleMoveElementToSegment = useCallback(
      async (elementId: string, targetSegmentId: string) => {
        const el = safeElements.find((item) => item.id === elementId);
        if (!el) return;
        try {
          const data = JSON.parse(el.data);
          const sourceSegmentId = data.segmentId ?? activeSegmentId;
          const updated = {
            ...data,
            segmentId: targetSegmentId,
          };
          delete updated.__tiled;
          delete updated.tileOrder;
          el.data = JSON.stringify(updated);
          localGeometryRef.current.delete(elementId);
          setLocalGeometryVersion((v) => v + 1);

          if (onElementUpdate) {
            await onElementUpdate(elementId, updated);
          }

          // 平铺状态下，若该组件被移走，原教学环节的剩余组件自动重新排列填满空间
          if (autoTileEnabled) {
            const sourceRemaining = safeElements.filter((item) => {
              if (item.id === elementId) return false;
              if (!isTileableType(item.type)) return false;
              try {
                const d = JSON.parse(item.data);
                const s = d.segmentId ?? '';
                if (s !== (sourceSegmentId ?? '')) return false;
                if (!belongsToCurrentPage(item)) return false;
                return true;
              } catch {
                return false;
              }
            });
            if (sourceRemaining.length > 0) {
              await applyAutoTilingForElements(sourceRemaining);
            }
          }

          setSelectedShapeId(null);
          frontendEventBus.publish({
            id: uuidv7(),
            type: 'whiteboard.element_updated',
            source: 'whiteboard',
            payload: { lessonId, elementId, targetSegmentId },
            timestamp: Date.now(),
            correlationId: lessonId,
          });
        } catch (err) {
          console.error('Failed to move element to segment:', err);
        }
      },
      [
        safeElements,
        activeSegmentId,
        belongsToCurrentPage,
        autoTileEnabled,
        applyAutoTilingForElements,
        onElementUpdate,
        lessonId,
      ],
    );

    useImperativeHandle(ref, () => ({
      addElementAtCenter,
      applyAutoTiling,
      switchPage: handleSwitchPage,
      addPage: handleAddPage,
      deletePage: handleDeletePage,
      deletePageGlobally: handleDeletePageGlobally,
      togglePageSegment: handleTogglePageSegment,
      renamePage: handleRenamePage,
      duplicatePage: handleDuplicatePage,
      movePage: handleMovePage,
      moveElementToPage: handleMoveElementToPage,
      moveElementToSegment: handleMoveElementToSegment,
    }));

    const handleSwitchPageWithTransition = useCallback(
      (idx: number) => {
        runScopedTransition(containerRef.current, () => {
          handleSwitchPage(idx);
        });
      },
      [handleSwitchPage],
    );

    const handleToggleAutoTileWithTransition = useCallback(() => {
      runScopedTransition(containerRef.current, () => {
        void handleToggleAutoTile();
      });
    }, [handleToggleAutoTile]);

    const canvasReadOnlyPolicy = resolveCanvasReadOnlyPolicy(readOnly);
    const isFullscreenActive = fullscreenView.active;
    /** 宿主（学生课堂顶栏）预留的分页条槽位；有槽位时不再占用画布外条带。 */
    const pageBarPortalTarget = useWhiteboardPageBarPortalTarget();

    const selectedToolbarEl =
      canvasReadOnlyPolicy.selectionEnabled && selectedShapeId && !contextMenu && !isFullscreenActive
        ? safeElements.find((e) => e.id === selectedShapeId)
        : undefined;
    const selectedToolbarData = selectedToolbarEl ? parseElementData(selectedToolbarEl) : null;
    const selectedToolbarPos =
      selectedToolbarEl && selectedToolbarData
        ? clampOverlayPosition(
            Number(selectedToolbarData.x ?? 40),
            Number(selectedToolbarData.y ?? 40) > 52
              ? Number(selectedToolbarData.y ?? 40) - 44
              : Number(selectedToolbarData.y ?? 40) + Number(selectedToolbarData.height ?? 120) + 8,
            260,
            40,
            containerSize.width || 1000,
            containerSize.height || 800,
          )
        : null;

    const clampedContextMenuPos = contextMenu
      ? clampOverlayPosition(
          contextMenu.x,
          contextMenu.y,
          176,
          contextMenu.elementId ? 220 : 280,
          containerSize.width || 1000,
          containerSize.height || 800,
        )
      : null;

    const contextMenuElement = contextMenu?.elementId
      ? (safeElements.find((e) => e.id === contextMenu.elementId) ?? null)
      : null;
    const contextMenuData = contextMenuElement ? parseElementData(contextMenuElement) : null;

    type WhiteboardScopeStyle = React.CSSProperties & {
      '--wb-readonly'?: string;
      '--wb-layout'?: string;
      '--wb-density'?: string;
    };

    const toolbarNode = canvasReadOnlyPolicy.toolbarVisible ? (
      <WhiteboardToolbar
        tool={tool}
        setTool={setTool}
        setSelectedShapeId={setSelectedShapeId}
        highlighterColor={highlighterColor}
        setHighlighterColor={setHighlighterColor}
        onElementAdd={onElementAdd}
        currentPage={currentPage}
        currentPageId={pages[currentPage]?.id}
        activeSegmentId={activeSegmentId}
        lessonId={lessonId}
        safeElements={safeElements}
        selectedShapeId={selectedShapeId}
        showGrid={showGrid}
        setShowGrid={setShowGrid}
        autoTileEnabled={autoTileEnabled}
        onToggleAutoTile={handleToggleAutoTileWithTransition}
        readOnly={readOnly}
        userRole={userRole}
        isSyncing={isSyncing}
        setIsSyncing={setIsSyncing}
        handleClearBoard={handleClearBoard}
        handleResetBoard={handleResetBoard}
        handleElementDelete={handleElementDelete}
        setDialog={setDialog}
        setDialogInput={setDialogInput}
        onRefresh={onRefresh}
        classroomTools={classroomTools}
        onExecuteTool={onExecuteTool}
        onUndo={() => void undoLastAction()}
        canUndo={elementHistory.length > 0}
        toolbarExtras={toolbarExtras}
        position={layoutPlan.toolbar.position}
        orientation={layoutPlan.toolbar.orientation}
      />
    ) : null;

    /**
     * Issue IKZ588：分页条不再绝对定位压在画布上，而是放进画布外的独立条带
     * （顶部/底部由主题声明），画布视口只负责滚动与渲染内容。
     */
    const pageBarVisible = canvasReadOnlyPolicy.pageBarVisible && !hidePageBar;
    /**
     * `bottom` 主题保留下沿条带；`top` / `hidden` 在宿主提供槽位时并入宿主行
     * （学生课堂顶栏「环节 / 心情打卡」那一行），避免再占一条空白带。
     */
    const pageBarHosted = pageBarVisible && pageBarPortalTarget != null && layoutPlan.pageBar.position !== 'bottom';
    const pageBarNode = pageBarVisible ? (
      <WhiteboardPageBar
        pages={pages}
        currentPage={currentPage}
        activeSegmentId={activeSegmentId}
        showPageDrawer={showPageDrawer}
        setShowPageDrawer={setShowPageDrawer}
        editingPageIdx={editingPageIdx}
        setEditingPageIdx={setEditingPageIdx}
        editingPageTitle={editingPageTitle}
        setEditingPageTitle={setEditingPageTitle}
        activeMenuPageIdx={activeMenuPageIdx}
        setActiveMenuPageIdx={setActiveMenuPageIdx}
        safeElements={safeElements}
        handleSwitchPage={handleSwitchPageWithTransition}
        handleRenamePage={handleRenamePage}
        handleDuplicatePage={handleDuplicatePage}
        handleMovePage={handleMovePage}
        handleDeletePage={handleDeletePage}
        handleAddPage={handleAddPage}
        position={layoutPlan.pageBar.position}
        avoidFloatingToolbar={layoutPlan.pageBar.avoidFloatingToolbar}
        drawerMode={layoutPlan.outlineDrawer}
        showMinimap={layoutPlan.showMinimap}
        dock="inline"
        renderDrawer={false}
        canEditPages={!pagesReadOnly}
      />
    ) : null;

    const propertiesSidebarNode =
      layoutPlan.propertyPanel === 'hidden' ? null : (
        <WhiteboardPropertiesSidebar
          isEditMode={isEditMode}
          selectedShapeId={selectedShapeId}
          setSelectedShapeId={setSelectedShapeId}
          activePropertiesElementId={activePropertiesElementId}
          setActivePropertiesElementId={setActivePropertiesElementId}
          safeElements={safeElements}
          editingProperties={editingProperties}
          handleLocalPropChange={handleLocalPropChange}
          handlePropBlur={handlePropBlur}
          handleNumericPropBlur={handleNumericPropBlur}
          handlePropsUpdate={handlePropsUpdate}
          handleUpdateElementData={handleUpdateElementData}
          handleElementDelete={handleElementDelete}
          handleUndoProp={handleUndoProp}
          handleRedoProp={handleRedoProp}
          propertyUndoStack={propertyUndoStack}
          propertyRedoStack={propertyRedoStack}
          isSyncing={isSyncing}
          lessonId={lessonId}
          classId={classId}
          fullscreenBroadcastClassId={fullscreenBroadcastClassId}
          handleAddOption={handleAddOption}
          handleRemoveOption={handleRemoveOption}
          handleOptionChangeLocal={handleOptionChangeLocal}
          handleOptionBlur={handleOptionBlur}
          layout={layoutPlan.propertyPanel === 'bottom' ? 'bottom' : 'side'}
        />
      );

    return (
      <div
        className="flex-1 flex flex-col min-h-0 overflow-hidden bg-app"
        data-wb-theme-toolbar={layoutPlan.toolbar.position}
        data-wb-property-panel={layoutPlan.propertyPanel}
        data-wb-grid={showGrid ? 'on' : 'off'}
      >
        <div className="flex-1 flex flex-row min-h-0 min-w-0">
          {layoutPlan.toolbar.position === 'left' && toolbarNode}
          <div
            className="flex-1 flex flex-col min-h-0 bg-app relative min-w-0"
            onDragOver={handleWhiteboardDragOver}
            onDragEnter={handleWhiteboardDragEnter}
            onDrop={handleWhiteboardDrop}
          >
            {layoutPlan.toolbar.position !== 'left' && toolbarNode}

            {pageBarVisible && !pageBarHosted && layoutPlan.pageBar.position !== 'bottom' && (
              <div
                data-wb-pagebar-band="top"
                inert={isFullscreenActive ? true : undefined}
                className="shrink-0 flex items-center justify-end gap-2 px-1 pb-1 min-w-0"
              >
                {pageBarNode}
              </div>
            )}

            {pageBarHosted && pageBarPortalTarget ? createPortal(pageBarNode, pageBarPortalTarget) : null}

            <div
              ref={containerRef}
              data-testid="whiteboard-canvas-viewport"
              data-wb-readonly={readOnly ? 'true' : 'false'}
              data-wb-layout={autoTileEnabled ? 'tiled' : 'free'}
              // overflow-auto：画布逻辑高度大于容器可视高度时由**本容器**出滚动条 ——
              // 修复前这里是 overflow-hidden，溢出被裁掉且整条祖先链无可滚动容器，
              // 画在下部的组件因此永远够不着（见 canvas-bounds.ts 的说明）。
              className="wb-scoped-transition-root wb-canvas-scope flex-1 min-h-0 min-w-0 rounded-xl border border-theme/80 relative overflow-auto w-full shadow-inner transition-colors"
              style={
                {
                  backgroundImage: showGrid
                    ? `radial-gradient(${themeTokens.gridDot} 1.2px, transparent 1.2px)`
                    : 'none',
                  backgroundSize: '24px 24px',
                  backgroundColor: themeTokens.background,
                  '--wb-readonly': readOnly ? 'true' : 'false',
                  '--wb-layout': autoTileEnabled ? 'tiled' : 'free',
                  '--wb-density': readOnly ? 'compact' : 'comfortable',
                } as WhiteboardScopeStyle
              }
              onDragOver={handleWhiteboardDragOver}
              onDragEnter={handleWhiteboardDragEnter}
              onDragLeave={handleWhiteboardDragLeave}
              onDrop={async (e) => {
                setIsDragOverBoard(false);
                await handleWhiteboardDrop(e);
              }}
            >
              {/*
              流式占位：用画布逻辑尺寸撑开滚动范围。
              只靠 absolute inset-0 的 Stage 计算 overflow 时，flex 子项的
              min-height:auto 与滚动条占位会互相反馈，滚动条可能反复显隐。
            */}
              <div
                data-testid="whiteboard-stage-sizer"
                aria-hidden="true"
                className="pointer-events-none"
                style={{ width: canvasSize.width, height: canvasSize.height }}
              />
              {/* Drag dropzone hover hint */}
              {isDragOverBoard && (
                <div className="absolute inset-0 border-2 border-dashed border-indigo-500 bg-indigo-500/10 backdrop-blur-[2px] rounded-2xl flex flex-col items-center justify-center text-indigo-600 font-bold text-sm z-30 animate-in fade-in pointer-events-none">
                  <Plus size={32} className="mb-2 text-indigo-600 animate-bounce" />
                  <span>释放鼠标将组件放入当前白板页面</span>
                </div>
              )}

              {/* Empty state hint */}
              <WhiteboardEmptyState
                isVisible={
                  filterCurrentPageElements(safeElements, currentPage, pages, activeSegmentId).length === 0 &&
                  !effectiveFullscreenElementId &&
                  !browserFullscreenElementId &&
                  !filledElementId
                }
              />

              <div
                data-testid="whiteboard-stage-host"
                // 这层是画布内容的实际承载者。**不能带 overflow-hidden**：
                // 画布逻辑高度可能大于容器可视高度（见 canvas-bounds.ts），
                // 裁掉溢出就等于把画在下部的组件永久藏起来。裁剪交给外层画布容器
                // （overflow-auto）负责 —— 它才是滚动容器。
                className="absolute inset-0 w-full h-full"
                style={{ pointerEvents: isDragOverBoard ? 'none' : canvasReadOnlyPolicy.pointerEvents }}
              >
                <WhiteboardFullscreenOverlay
                  containerSize={containerSize}
                  presenter={fullscreenView}
                  browserFullscreen={browserFullscreen}
                  applyFullscreen={applyFullscreen}
                  onCloseFill={closeFill}
                  viewportRef={containerRef}
                  safeElements={safeElements}
                  lessonId={lessonId}
                  readOnly={readOnly}
                  renderElement={renderElement}
                >
                  <Stage
                    width={canvasSize.width}
                    height={canvasSize.height}
                    onMouseDown={handleMouseDown}
                    onMousemove={handleMouseMove}
                    onMouseup={handleMouseUp}
                    onContextMenu={(e) => {
                      e.evt.preventDefault();
                      const point = toCanvasPointFromEvent(e.evt.clientX, e.evt.clientY);
                      if (point) {
                        const { x, y } = point;

                        const node = e.target;
                        const targetId = node.id();

                        if (targetId) {
                          setSelectedShapeId(targetId);
                          setContextMenu({
                            x,
                            y,
                            elementId: targetId,
                          });
                        } else {
                          setContextMenu({
                            x,
                            y,
                          });
                        }
                      }
                    }}
                    ref={stageRef}
                    // konva 用**内联** width/height 决定画布尺寸（内联优先于这两个 class，
                    // 它们只在 konva 未写内联尺寸时兜底，避免画布塌成 0）
                    className="w-full h-full cursor-crosshair"
                  >
                    <Layer>
                      {getCurrentPageElements().map((el) => renderElement(el))}
                      {/* Show drawing in progress */}
                      {renderActiveDrawing()}
                      {/* Show remote drawings */}
                      {renderRemoteDrawings()}
                    </Layer>
                  </Stage>
                </WhiteboardFullscreenOverlay>

                {/* 文字对象的内联编辑器（IKZ57Y）。
                    画布坐标系与 DOM 坐标系在未滚动时一致，因此直接用画布坐标定位；
                    容器滚动时该层随画布一起滚动，编辑器始终贴在文字所在位置。 */}
                {textEditor && (
                  <WhiteboardTextEditor
                    x={textEditor.x}
                    y={textEditor.y}
                    value={textEditor.value}
                    fontSize={Math.round(textEditor.fontSize * fontScale)}
                    color={textEditor.color}
                    isNew={textEditor.isNew}
                    onChange={handleTextEditorChange}
                    onCommit={(value) => void commitTextEditor(value)}
                    onCancel={cancelTextEditor}
                  />
                )}

                {/* 删除后的「撤销」提示条：误删可以一次撤销（IKZ57Y）。 */}
                {undoNotice && (
                  <div
                    data-testid="whiteboard-undo-notice"
                    className="absolute bottom-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 rounded-full border border-theme bg-surface/95 px-4 py-2 text-xs text-main shadow-lg backdrop-blur"
                    role="status"
                  >
                    <span>已删除「{undoNotice.label}」</span>
                    <button
                      type="button"
                      className="rounded-full bg-primary-theme px-3 py-1 font-semibold text-white transition-transform hover:scale-105 active:scale-95"
                      onClick={() => void undoLastAction()}
                    >
                      撤销
                    </button>
                  </div>
                )}

                {/* 无障碍播报区：把画布上的动作结果念给屏幕阅读器用户。 */}
                <div className="sr-only" role="status" aria-live="polite" data-testid="whiteboard-live-region">
                  {liveMessage}
                </div>

                {/* 自动平铺分割条交互层与预览框 */}
                <WhiteboardTilingOverlay
                  autoTileEnabled={autoTileEnabled}
                  readOnly={readOnly}
                  tilingSplitters={tilingSplitters}
                  activeSplitterDrag={activeSplitterDrag}
                  activeDropZoneAction={activeDropZoneAction}
                  handleSplitterPointerDown={handleSplitterPointerDown}
                />

                {/* 原先此处会在选中组件上方浮出一层「类型 + 删除」的悬浮药丸，与组件
                  标题栏自带的删除按钮功能重复，已移除。删除入口保留在标题栏、右键
                  菜单与工具栏三处。 */}

                {/* 选中图元浮动操作栏扩展槽 (whiteboard.selection.toolbar) */}
                {selectedToolbarEl && selectedToolbarData && selectedToolbarPos && (
                  <div
                    data-testid="whiteboard-selection-toolbar"
                    style={{
                      left: `${selectedToolbarPos.left}px`,
                      top: `${selectedToolbarPos.top}px`,
                      pointerEvents: 'auto',
                    }}
                    className="empty:hidden absolute z-30 flex items-center gap-1 bg-surface/95 backdrop-blur-md border border-theme rounded-xl shadow-lg px-1.5 py-1 text-main"
                    onClick={(e) => e.stopPropagation()}
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <ExtensionPointRenderer
                      slot="whiteboard.selection.toolbar"
                      slotProps={{
                        element: selectedToolbarEl,
                        elementId: selectedToolbarEl.id,
                        elementType: selectedToolbarEl.type,
                        data: selectedToolbarData,
                        lessonId,
                        classId,
                        readOnly,
                        userRole,
                        onElementUpdate,
                        onOpenProperties: () => setActivePropertiesElementId(selectedToolbarEl.id),
                        onDelete: handleElementDelete,
                      }}
                    />
                  </div>
                )}

                {/* Elegant Right-Click Context Menu */}
                {canvasReadOnlyPolicy.contextMenuEnabled && contextMenu && clampedContextMenuPos && (
                  <div
                    style={{
                      left: `${clampedContextMenuPos.left}px`,
                      top: `${clampedContextMenuPos.top}px`,
                      pointerEvents: 'auto',
                    }}
                    className="absolute bg-surface rounded-lg shadow-2xl border border-theme py-1.5 w-44 z-40 font-sans text-sm animate-in fade-in zoom-in-95 duration-100 text-main"
                    onClick={(e) => e.stopPropagation()}
                    onContextMenu={(e) => e.preventDefault()}
                  >
                    {contextMenu.elementId ? (
                      <>
                        <div className="px-3 py-1 text-xs text-muted font-bold uppercase tracking-wider select-none">
                          组件选项
                        </div>
                        <button
                          onClick={() => {
                            const elId = contextMenu.elementId;
                            if (elId) {
                              setSelectedShapeId(elId);
                              setActivePropertiesElementId(elId);
                            }
                            setContextMenu(null);
                          }}
                          className="w-full px-3 py-1.5 flex items-center gap-2 text-left text-main hover:bg-surface-secondary transition-colors text-xs font-semibold cursor-pointer"
                        >
                          <SlidersHorizontal size={14} />
                          配置组件属性
                        </button>
                        <button
                          onClick={() => {
                            const elId = contextMenu.elementId;
                            if (elId) {
                              handleElementDelete(elId);
                              if (selectedShapeId === elId) {
                                setSelectedShapeId(null);
                              }
                            }
                            setContextMenu(null);
                          }}
                          className="w-full px-3 py-1.5 flex items-center gap-2 text-left text-rose-500 hover:bg-rose-500/10 transition-colors text-xs font-semibold cursor-pointer"
                        >
                          <Trash2 size={14} />
                          删除此组件
                        </button>
                      </>
                    ) : (
                      <>
                        <div className="px-3 py-1 text-xs text-muted font-bold uppercase tracking-wider select-none">
                          白板操作
                        </div>
                        <button
                          onClick={() => {
                            setTool('cursor');
                            setContextMenu(null);
                          }}
                          className={`w-full px-3 py-1.5 flex items-center gap-2 text-left text-xs font-medium hover:bg-surface-secondary transition-colors cursor-pointer ${tool === 'cursor' ? 'text-primary-theme' : 'text-main'}`}
                        >
                          <MousePointer2 size={14} />
                          选择工具 (Cursor)
                        </button>
                        <button
                          onClick={() => {
                            setTool('pen');
                            setContextMenu(null);
                          }}
                          className={`w-full px-3 py-1.5 flex items-center gap-2 text-left text-xs font-medium hover:bg-surface-secondary transition-colors cursor-pointer ${tool === 'pen' ? 'text-primary-theme' : 'text-main'}`}
                        >
                          <PenTool size={14} />
                          画笔工具 (Pen)
                        </button>
                        <button
                          onClick={() => {
                            setTool('highlighter');
                            setContextMenu(null);
                          }}
                          className={`w-full px-3 py-1.5 flex items-center gap-2 text-left text-xs font-medium hover:bg-surface-secondary transition-colors cursor-pointer ${tool === 'highlighter' ? 'text-primary-theme' : 'text-main'}`}
                        >
                          <Highlighter size={14} />
                          高亮荧光笔 (Highlighter)
                        </button>
                        <button
                          onClick={() => {
                            setTool('rect');
                            setContextMenu(null);
                          }}
                          className={`w-full px-3 py-1.5 flex items-center gap-2 text-left text-xs font-medium hover:bg-surface-secondary transition-colors cursor-pointer ${tool === 'rect' ? 'text-primary-theme' : 'text-main'}`}
                        >
                          <Square size={14} />
                          矩形工具 (Rectangle)
                        </button>
                        <button
                          onClick={() => {
                            setTool('circle');
                            setContextMenu(null);
                          }}
                          className={`w-full px-3 py-1.5 flex items-center gap-2 text-left text-xs font-medium hover:bg-surface-secondary transition-colors cursor-pointer ${tool === 'circle' ? 'text-primary-theme' : 'text-main'}`}
                        >
                          <CircleIcon size={14} />
                          圆形工具 (Circle)
                        </button>
                        <button
                          onClick={() => {
                            setTool('text');
                            setContextMenu(null);
                          }}
                          className={`w-full px-3 py-1.5 flex items-center gap-2 text-left text-xs font-medium hover:bg-surface-secondary transition-colors cursor-pointer ${tool === 'text' ? 'text-primary-theme' : 'text-main'}`}
                        >
                          <Type size={14} />
                          文本工具 (Text)
                        </button>
                      </>
                    )}
                    <div className="empty:hidden border-t border-theme mt-1 pt-1">
                      <ExtensionPointRenderer
                        slot="whiteboard.context_menu"
                        slotProps={{
                          target: contextMenu.elementId ? 'element' : 'canvas',
                          element: contextMenuElement,
                          elementId: contextMenu.elementId ?? null,
                          elementType: contextMenuElement?.type ?? null,
                          data: contextMenuData,
                          point: { x: contextMenu.x, y: contextMenu.y },
                          lessonId,
                          classId,
                          readOnly,
                          userRole,
                          onElementUpdate,
                          onClose: () => setContextMenu(null),
                        }}
                      />
                    </div>
                  </div>
                )}

                {/* 白板画布动态可拖拽任务卡片扩展 */}
                <div
                  className="absolute inset-0 pointer-events-none z-20 overflow-hidden"
                  inert={isFullscreenActive ? true : undefined}
                >
                  <ExtensionPointRenderer
                    slot="whiteboard.canvas.widget"
                    slotProps={{ lessonId, classId, userRole, readOnly }}
                  />
                </div>

                {/* 白板主画板左下角活跃插件悬浮坞扩展 */}
                <div
                  className="absolute bottom-4 left-4 z-30 pointer-events-auto flex items-center gap-2"
                  inert={isFullscreenActive ? true : undefined}
                >
                  <ExtensionPointRenderer
                    slot="whiteboard.dock.plugin"
                    slotProps={{ lessonId, classId, userRole, readOnly }}
                  />
                </div>
              </div>
              {pageBarVisible && (
                <WhiteboardPageDrawer
                  pages={pages}
                  currentPage={currentPage}
                  activeSegmentId={activeSegmentId}
                  showPageDrawer={showPageDrawer}
                  setShowPageDrawer={setShowPageDrawer}
                  safeElements={safeElements}
                  setEditingPageIdx={setEditingPageIdx}
                  setEditingPageTitle={setEditingPageTitle}
                  handleSwitchPage={handleSwitchPageWithTransition}
                  handleDuplicatePage={handleDuplicatePage}
                  handleMovePage={handleMovePage}
                  handleDeletePage={handleDeletePage}
                  handleAddPage={handleAddPage}
                  drawerMode={layoutPlan.outlineDrawer}
                  showMinimap={layoutPlan.showMinimap}
                  canEditPages={!pagesReadOnly}
                />
              )}
            </div>

            {pageBarVisible && !pageBarHosted && layoutPlan.pageBar.position === 'bottom' && (
              <div
                data-wb-pagebar-band="bottom"
                inert={isFullscreenActive ? true : undefined}
                className={`shrink-0 flex items-center justify-end gap-2 px-1 pt-1 min-w-0 ${
                  layoutPlan.pageBar.avoidFloatingToolbar ? 'pb-20' : ''
                }`}
              >
                {pageBarNode}
              </div>
            )}

            <WhiteboardDialog
              dialog={dialog}
              dialogInput={dialogInput}
              setDialogInput={setDialogInput}
              setDialog={setDialog}
            />

            {assignmentDialogId && (
              <AssignmentSubmitDialog
                assignmentId={assignmentDialogId}
                onClose={() => setAssignmentDialogId(null)}
                lang="zh"
              />
            )}
          </div>

          {/* Whiteboard event stream debug panel — only visible to teachers (and dev). */}
          {userRole === 'teacher' && lessonId && <WhiteboardEventPanel lessonId={lessonId} defaultCollapsed />}

          {/* 主题声明为右侧栏时，属性检查器与画布并排 */}
          {layoutPlan.propertyPanel === 'side' && propertiesSidebarNode}
        </div>

        {/* 主题声明为底部横栏时，属性检查器移到画布下方 */}
        {layoutPlan.propertyPanel === 'bottom' && propertiesSidebarNode}
      </div>
    );
  },
);
