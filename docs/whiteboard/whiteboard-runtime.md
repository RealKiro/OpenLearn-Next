# Whiteboard Runtime 白板画布引擎

实现位于 `src/features/whiteboard/`，核心入口为 `InteractiveWhiteboard.tsx`。

> 📌 本文为白板**运行时架构**唯一真源。相关文档：[Canvas 对象模型](canvas-object-model.md)、
> [白板子系统机制（渲染器注册、html-applet、防抖自动保存、公平抽问）](../architecture/whiteboard-subsystems.md)。

## 架构概述

```
InteractiveWhiteboard.tsx (主组件)
├── core/                            # 纯决策层（不依赖 React / DOM）
│   ├── view-model.ts                # 分页 / 全屏 / 只读优先级
│   └── element-capabilities.ts      # 内置元素元数据单一真源
├── host/whiteboard-host-contract.ts # 宿主接线契约（必需 props）
├── components/
│   ├── WhiteboardToolbar.tsx        # 顶部工具栏（画笔、图形、组件面板）
│   ├── WhiteboardPageBar.tsx        # 底部页面切换 & 缩略图抽屉
│   ├── WhiteboardDialog.tsx         # 通用弹窗
│   ├── WhiteboardPropertiesSidebar.tsx  # 右侧属性编辑器
│   └── WhiteboardFullscreenOverlay.tsx  # 白板 / 铺满白板 / 浏览器全屏覆盖层
├── widgets/
│   ├── WidgetFrame.tsx              # 统一窗口框架（标题栏 / 最小化 / 全屏 / 删除）
│   ├── PluginCardRenderer.tsx       # 插件白板组件渲染器
│   ├── RollCallWrapper.tsx          # 随机点名
│   ├── CodeSandboxWrapper.tsx       # 代码沙箱
│   ├── MathGraphWrapper.tsx         # 数学函数图形
│   ├── HelloWorldWrapper.tsx        # 示例组件
│   └── RevealPresentationWrapper.tsx # Slide 演示文稿
├── hooks/                           # 分页、拖放、自动平铺、答题采集
├── courseware/                      # 课件内容源注册与 iframe 并发限制
├── fullscreen/
│   ├── FullscreenRendererRegistry.tsx  # 全屏渲染器注册表
│   └── index.ts                        # Barrel export
├── properties/
│   ├── PropertyEditorRegistry.tsx      # 属性编辑器注册表
│   └── index.ts                        # Barrel export
├── utils/                           # 自动平铺、分页、画布边界、bridge 等纯工具
└── theme.ts                         # 主题令牌与 ThemeManager
```

> **课件宿主**：`learning_surface` 经 `LearningSurfaceHost` 分发到
> `features/courseware/CoursewareHost`；存量 `html-applet` 直接复用同一个
> `CoursewareHost`（`HtmlAppletFrame` 已删除）。

> **Phase 0 变更（2026-11）**：此前的 `canvas-model/`、`interaction-engine/`、
> `rendering-engine/`、`teaching-object/`、`tool-system/` 五个目录已整体删除
> （61 文件 / 4,042 行）。它们声明了 6 个「引擎」，但 `InteractiveWhiteboard.tsx`
> 只把符号 import 进来、从未调用，构建产物中也不存在对应代码（这些模块的专有
> 字符串在 `dist/` 里 0 命中）。唯一真正被使用的 `theme-manager` 已就地提升为
> `theme.ts`；原先一并提升的 `HtmlAppletPayload` 随后随 html-applet 废弃而移除。

## 渲染器扩展

### Konva 图元渲染（`renderElement`，**非**注册制）

> **Phase 0 变更（2026-11）**：本节曾记录 `rendering-engine` 与 `canvas-model` 下
> **两套同名 `rendererRegistry`**（前者单参数 `IRenderer<T>`、后者两参数 React 组件），
> 并声称「平台实际使用的是 rendering-engine 那份」。该说法与代码不符：两份实现都
> 只被 import、从未被调用，构建产物中均不存在，现已随目录删除。
>
> 结论：**白板图元渲染没有可用的注册表机制**。新增图元不要恢复上述 registry。

当前实际实现是宿主内的**硬编码分支**：`InteractiveWhiteboard.tsx` 的 `renderElement()`
按 `el.type` 分派内置图元 ——
`pen` / `highlighter` / `rectangle` / `circle` / `text` / `shape` / `quiz` /
`assignment` / `rollcall` / `presentation` / `code-sandbox` / `math-graph` /
`learning_surface` / `plugin` / `hello-world` / `whiteboard.renderer`，
以及仅用于存量数据的 `html-applet`。

这些类型的元数据（默认尺寸、是否可平铺、是否可见、全屏只读是否可交互、
属性侧栏的尺寸形态）统一登记在 `core/element-capabilities.ts`。新增类型必须
**同时**补渲染分支与能力表，否则会出现「元素存在但画布空白」或「全屏被误锁」
这类静默回归。

新增图元的正确入口是**已存在的插件贡献点** `whiteboard.renderer`
（宿主侧由 `<ExtensionPointRenderer slot="whiteboard.renderer" />` 消费）；
把 9 个 LMS 图元从 `renderElement` 迁到该贡献点是 Phase 1 的计划项。

### 文字对象生命周期与元素级撤销（Issue IKZ57Y）

白板的**文字对象**（`el.type === 'text'`）有一套独立于其它图元的交互约定，
实现集中在三处：

| 位置                                  | 职责                                                   |
| ------------------------------------- | ------------------------------------------------------ |
| `core/text-object.ts`                 | 文字草稿的纯逻辑（默认值、归一化、落库数据、文本度量） |
| `core/element-history.ts`             | 元素级撤销栈（删除 / 移动）的纯逻辑                    |
| `components/WhiteboardTextEditor.tsx` | 内联编辑器（原生 `<textarea>`）                        |

**新增**：文本工具点击画布 → 打开内联编辑器（**不落库**）→ 输入内容回车 →
带客户端自生成的 `elementId` 落库并立即选中。空内容提交直接丢弃，
因此不会残留「空文字对象」；工具在进入编辑态时切回选择态，
一次手势只产生一个对象。

**编辑**：双击已有文字对象进入同一套编辑器；画布上那份同时 `visible=false`，
避免与编辑器文字重叠。提交内容为空时视为删除该对象。

**移动**：Konva 拖拽期间节点坐标被就地改写成**绝对坐标**。位移量必须按
「终点 − 起点」计算（在 `dragstart` 记录起点），直接把 `node.x()` 当位移量
会让落点翻倍。松手时**不要**把节点拨回 `0` —— 让它停在松手位置，
由乐观几何覆盖层（`localGeometryRef`）接管同一坐标，避免中间帧回弹。
矩形 / 圆形 / 文字共用 `beginShapeDrag` / `endShapeDrag` 这套实现。

**删除与撤销**：删除是**直接生效**的（不再弹「不可撤销」的确认框），
删除动作进 `elementHistory` 撤销栈，画布底部出现「已删除 · 撤销」提示条，
工具栏有常驻撤销按钮，`Ctrl/Cmd+Z` 亦可撤销。撤销删除时用**原 id** 原样回填
（服务端 `POST /api/lessons/:id/whiteboard` 接受可选 `elementId`），
内容与位置完整恢复。

**快捷键**：`Delete`/`Backspace` 删除选中元素，`Esc` 取消选中，
方向键微调 1px（`Shift` 为 10px，连续微调合并成一步撤销）。方向键微调只对
纯图元生效 —— 演示文稿等插件组件自己接管方向键（翻页），白板不去抢。

> ⚠️ 命中区：Konva Text 不设 `width` 时命中框就是字形紧包围盒，点边缘常点不中。
> 渲染时补 `width`（按 `measureTextWidth` 量）+ `wrap="none"`，视觉排版不变，
> 命中框左右各留余量。

### 全屏渲染器 (`fullscreenRendererRegistry`)

**文件**：`src/features/whiteboard/fullscreen/FullscreenRendererRegistry.tsx`

为白板组件类型注册自定义全屏视图。当用户点击组件标题栏的最大化按钮时，系统先查表（`getEffectiveRenderer`）；若无匹配，回落到 `FullscreenOverlay` 的 `renderContent` 宿主注入路径或 `DefaultFullscreenRenderer` 智能默认渲染器（按字段优先级检测 `data` 内容）。

**API**：

```typescript
import { fullscreenRendererRegistry } from '@/features/whiteboard/fullscreen';

fullscreenRendererRegistry.register(type, (props) => <JSX />, pluginId);
// props: { elementType, data, onClose, containerSize, lessonId }
```

> `getEffectiveRenderer` 只接受**带 `pluginId` 的插件注册**或 `registerHostBuiltin` 标记的条目；无 `pluginId` 的 `register` 调用**不生效**（`InteractiveWhiteboard.tsx` 目前只用 `registerHostBuiltin('quiz', QuizFullscreenView)` 标记了一个宿主内置渲染器）。这是为避免「逐类型手写的第二套实现」与画布内真实组件漂移而设。

全屏 overlay 通过 `createPortal` 渲染到 `document.body`，`fixed` 定位覆盖整个浏览器视口。默认渲染器按 `PRIORITY_FIELDS` 优先级自动识别：`text → markdown → code → question（需同时有 options）→ equation → url → src → coursewareUuid`，全部未命中则回落 JSON 预览。

组件标题栏提供三种全屏，优先级由 `core/view-model.ts` 的 `resolveFullscreenView` 统一决定（`browser > board > fill`）：

| 模式                  | 呈现范围                                                                   | 原生全屏       | 教师广播     | 入口                  |
| --------------------- | -------------------------------------------------------------------------- | -------------- | ------------ | --------------------- |
| 白板全屏（board）     | 浏览器视口（半透明遮罩 + 居中面板）                                        | 否             | 是           | `onMaximize`          |
| 铺满白板（fill）      | 画布视口矩形（`WhiteboardFullscreenOverlay` 实测 `getBoundingClientRect`） | 否             | 否（纯本地） | `onFillWhiteboard`    |
| 浏览器全屏（browser） | 整个浏览器视口                                                             | 是（仅控制端） | 是           | `onBrowserFullscreen` |

`FullscreenOverlay` 的 `bounds` 属性用于 fill：传入画布视口矩形后覆盖层贴合该矩形且不加内边距；省略时保持 board 的既有外观。

`updateData(partial)` 立即触发布局态更新 + 持久化到后端。通用属性（x/y/宽/高）和删除按钮由平台统一管理，插件编辑器接管剩余区域。

## 插件扩展点

### 注册表型扩展点

| 扩展槽位                     | 用途                          | 映射文件                                     |
| ---------------------------- | ----------------------------- | -------------------------------------------- |
| `classroom.tool`             | 工具栏按钮 & 备课画板组件卡片 | `WhiteboardToolbar.tsx`, `LessonPalette.tsx` |
| `fullscreenRendererRegistry` | 全屏渲染覆盖                  | `FullscreenRendererRegistry.tsx`             |
| `propertyEditorRegistry`     | 属性面板编辑                  | `PropertyEditorRegistry.tsx`                 |

### UI 扩展槽位（`ExtensionSlot`）

| 扩展槽位                        | 挂载位置 / 职责                                                             | 对应文件                                     |
| ------------------------------- | --------------------------------------------------------------------------- | -------------------------------------------- |
| `whiteboard.renderer`           | 画布自定义图元一等公民渲染（支持 React / DOM / 沙箱 `view`）                | `InteractiveWhiteboard.tsx`                  |
| `whiteboard.selection.toolbar`  | 选中图元上方浮动快捷栏（支持 `targetType` 过滤与声明式 `commandType` 按钮） | `InteractiveWhiteboard.tsx`                  |
| `whiteboard.context_menu`       | 画布与组件右键菜单扩展区（支持 `target` 与 `targetType` 过滤）              | `InteractiveWhiteboard.tsx`                  |
| `whiteboard.dock.plugin`        | 画板左下角活跃插件悬浮坞                                                    | `InteractiveWhiteboard.tsx`                  |
| `whiteboard.canvas.widget`      | 画布浮层可拖拽任务卡片                                                      | `InteractiveWhiteboard.tsx`                  |
| `whiteboard.pagebar.action`     | 分页条右侧动作扩展（位置由宿主/主题决定）                                   | `components/WhiteboardPageBar.tsx`           |
| `whiteboard.page_drawer.action` | 页面大纲与缩略图抽屉右上角动作扩展                                          | `components/WhiteboardPageBar.tsx`           |
| `whiteboard.properties.addon`   | 属性编辑侧边栏附加配置区块                                                  | `components/WhiteboardPropertiesSidebar.tsx` |
| `anchor:whiteboard-toolbar:*`   | 顶部工具栏锚点扩展（`cursor` / `pen` / `quiz` / `presentation` 等）         | `components/WhiteboardToolbar.tsx`           |

> **画布现代 Web 能力契约**：插件卡片容器外层统一挂载 `.wb-widget-container`（`container-type: inline-size`），视口容器暴露 `data-wb-readonly`、`data-wb-layout` 与 `--wb-readonly` / `--wb-layout` / `--wb-density` 令牌，并在页码切换与平铺切换时通过作用域过渡（`runScopedTransition`）与全屏态 `inert` 保证交互隔离；工具栏「互动工具」面板优先使用原生 `popover="auto"` + CSS Anchor Positioning 并自动降级至 portal。详细信息见 [plugin-ui-extension-slots.md](../reference/plugin-ui-extension-slots.md)。

### 分页身份与按环节删除

页面列表存在唯一的 `page_meta` 元素里（`data.pages`）。每一页的身份是 `id`，绑定字段按优先级判定：`segmentIds` > `segmentId` > `excludedSegmentIds` > 缺省可见（统一由 `isPageVisibleInSegment` 实现，课中 `getPagesForSegment` 也复用同一谓词）。

- `segmentIds: ['a', 'b']`：只在这两个环节可见（多绑 / 共用页）。
- `segmentIds: []`：未分配，任何环节都不可见；与字段缺省区分。
- `segmentId: 'b'`（!44 旧单绑）：只在本环节可见；写入时与 `segmentIds: ['b']` 双写，保留旧客户端 / 回滚版本的读取正确性。
- 字段缺省：所有环节可见（含之后新增的环节，不在写路径上做快照物化）。
- `excludedSegmentIds`：旧共享页的按环节隐藏，**仅读取兼容**；新写入不再产生该字段（见下方「读写兼容」）。

删除走 `planDeleteSegmentPage`（`src/features/whiteboard/utils/pagination-utils.ts`），不按「第 N 页」这个全局下标去删所有环节：

- 显式多绑页：只从 `segmentIds` 摘下当前环节（`detach`），页面与内容保留在其它环节；仅绑定当前环节时按记录删除。
- 当前环节自己的页：只移除这一条，并用 `selectElementsOnPage` 按页身份清理整页元素（有 `pageId` 只认页面 `id`，否则回退全局下标；元素级 `segmentId` 不参与选择）。
- 旧共享页：传入环节清单时物化为「全部环节扣除当前环节（及历史 `excludedSegmentIds`）」的显式 `segmentIds`，**不删除任何元素**；宿主未提供环节清单时保留旧写入兜底（内置备课 / 课堂宿主均已传 `segments`）。
- 下标落到其它环节已绑定的页上时拒绝删除。

元素级 `segmentId` 仍是溯源信息：显式多绑页（`isSharedPage`）上不再参与可见性过滤，其余页面保持旧的隔离规则（旧课程无需迁移即可维持原样）。

### 大纲里的环节绑定（PR-B）

备课编辑器左侧「页面大纲」是绑定关系的唯一编辑入口（`src/features/teacher/lesson-editor/LessonPalette.tsx`），宿主通过类型化契约把 `{ id, title }[]` 传入白板与大纲，禁止透传整条 timeline 记录或 `any`：

- **未分配置顶**：显式 `segmentIds: []` 的页面不属于任何环节，固定置顶在「未分配」分组里（不随当前环节切换消失），可一键「分配到当前环节」，也可展开绑定编辑器勾选环节。删除入口走全局删除（`deletePageGlobally`），不会再被「属于其它环节」静默拒绝。
- **「共用」徽标**：只对显式多绑页（`segmentIds.length > 1`）展示；字段缺省的「全部环节可见」页不展示徽标 —— 否则所有历史页都会亮起，反而无法区分真正被共用的页面。课中侧栏（`ClassroomTimelineSidebar`）同样只对显式多绑页展示徽标。
- **绑定编辑器**：每个页面行可展开环节勾选控件。缺省全挂页按「全部环节（扣除历史 `excludedSegmentIds`）」展示勾选态并提示「默认可用于全部环节」；任意一次勾选变更会物化为显式 `segmentIds`，之后新增环节不再自动继承。勾选多个环节即创建共用页；全部取消即回到「未分配」，页面与内容都保留。
- **删除确认按环节列出影响面**：确认文案由 `buildPageDeleteDialog` 生成，多绑页「从本环节移除」会列出仍保留的环节标题，「彻底删除」则列出全部受影响环节；共享页按环节隐藏时明确提示其它环节不受影响。大纲行内的删除按钮不再弹 `window.confirm`，统一交给白板的环节感知确认框，避免双重确认与文案漂移。
- **限制**：页面顺序仍是全局 `order`，暂不支持「同一页在不同环节排序不同」；跨环节顺序差异不在课程包 v4 范围内，留待后续评估。

**读写兼容与回滚**：写路径只规范化本次被操作的页面，不做批量物化；改名、移页、重排不触碰绑定字段，缺省共享页因此继续被之后新增的环节继承。单绑页写入 `segmentIds` 时同时保留 `segmentId` 镜像；显式多绑与 `[]` 只存在于新字段，旧客户端读到会退化为「全环节可见」，但不会丢页。`excludedSegmentIds` 已下线写路径：按环节移除旧共享页改为物化显式 `segmentIds`（仅未提供环节清单的兼容宿主保留旧写法）；课程包 v4 导出也不再携带该字段。

**元素的页面归属同样以 `pageId` 为准**（IKW19P）：元素 `data.pageId` 存在时只认页面 `id`，`data.page` 只是兼容历史数据的回退。新建元素（画布笔迹/高亮/图形/文本、工具栏组件、拖放创建、复制页副本）统一写入 `pageId`；对缺 `pageId` 的存量元素，删页（remove）/移页（swap）/复制页（insert）会让全局下标位移，`planElementPageRemap` 规划受影响元素的新下标并回填目标页 `id`，由调用方经 `onElementUpdate` 增量写回（服务端 `whiteboard.update` 为顶层键合并语义，笔迹其余字段不受影响）。已带 `pageId` 的元素身份稳定，不参与重映射。

环节切换时的画布跟随由 `resolveSegmentFollow`（`src/features/whiteboard/core/view-model.ts`）决策：当前页在新环节可见（专属页或未对其隐藏的共享页）时停留；不可见时跳到该环节大纲首页，与课中 `getPagesForSegment` 的「跳环节首页」口径一致（含共享页）；该环节一个可见页都没有时，教师端自动为其创建首个绑定页（`createSegmentPage` 信号），避免画布被环节过滤成空数组后白屏，学生端等待 `page_meta` 同步即可。

### 学生端的页面大纲是只读的（`pagesReadOnly`）

页面清单（顺序、标题、绑定）属于教师设定的课程结构，学生端只跟随：学生课堂的分页条与大纲抽屉只保留**翻页 + 缩略图浏览**，不提供新建 / 重命名 / 复制 / 移动 / 删除入口。落地分三层：

- **宿主契约**：`buildStudentWhiteboardHostProps` 固定输出 `pagesReadOnly: true`；`findWhiteboardHostContractViolations('student-classroom', …)` 会对放开该开关报错，避免任一学生宿主漏传后退回可编辑。
- **组件层**：`WhiteboardPageBar` / `WhiteboardPageDrawer` 的 `canEditPages` 为 `false` 时隐藏页面结构编辑入口（页签双击不再进入改名、无「页面选项」菜单、抽屉隐藏新建与行内操作），并显示「只读」标识；`InteractiveWhiteboard` 用 `pagesReadOnly` 统一派生该值。
- **动作层**：`useWhiteboardPages({ pagesReadOnly: true })` 对 `handleAddPage` / `handleRenamePage` / `handleDuplicatePage` / `handleMovePage` / `handleDeletePage` / `handleTogglePageSegment` 直接短路（不落库、不弹删除确认），`handleSwitchPage` 仍可本地翻页但不广播 `page-change`——学生本就不是页面归属方。

学生端的个人白板（作业工作区的伪课节，`lessonId` 为空）不走这个契约，仍可自由建页。

课程包字段见 [course-package-spec.md](../reference/course-package-spec.md) 的 `page_meta.data.pages[]`。

## 白板事件槽 (`WhiteboardEventSlot`)

**文件**：`src/features/whiteboard/events/`

白板内所有组件事件（iframe postMessage、widget 提交、手动录入、quiz/canvas）的统一采集 + 队列 + 分发中心。

### 设计动机

之前白板内的 HTML 课件（`learning_surface` 的 `html_courseware` 渲染器与存量 `html-applet`）通过 iframe 嵌入，课件内调 `LMS.submit` 走的是 `postMessage` 协议，但**白板容器（当时的 `HtmlAppletFrame`，现为 `CoursewareHost`）没有监听 message 事件**——成绩事件被静默丢弃。`WhiteboardEventSlot` 解决了三个痛点：

1. **统一事件入口**：iframe postMessage、widget 行为、手动录入都不需要知道谁会订阅它们
2. **可订阅 + 可重放**：教师面板 / AI 助手 / 调试面板能实时拿到事件，也能回放最近 N 条历史
3. **不依赖后端**：纯前端队列（实时）；`ingest()` 会同步推一份到进程内 `frontendEventBus`，但**不会跨端**（见下方「数据流」）

### 核心 API

```typescript
import { whiteboardEventSlot, useWhiteboardEvents, useWhiteboardEventListener } from '@/features/whiteboard/events';

// 主动发送事件（widget / 手动代码）
whiteboardEventSlot.ingest({
  source: 'widget.quiz',
  type: 'quiz.answered',
  lessonId,
  elementId: shapeId,
  payload: { questionId, answer },
});

// React Hook 订阅（带过滤 + 自动回放）
const events = useWhiteboardEvents({ types: ['courseware.submitted'], lessonId }, { replay: 10, maxItems: 50 });
// events: WhiteboardEvent[] 最新在前

// 副作用订阅（不需要 React state）
useWhiteboardEventListener({ coursewareUuid }, (e) => {
  if (e.type === 'courseware.submitted') {
    console.log('学生提交分数:', e.payload.score);
  }
});
```

### 事件类型 (`type`)

| 类型                         | 来源                                  | 触发时机                                     |
| ---------------------------- | ------------------------------------- | -------------------------------------------- |
| `courseware.submitted`       | `iframe.postMessage` / `applet.score` | 课件内调用 `LMS.submit` / `OpenLearn.submit` |
| `courseware.progress_saved`  | `iframe.postMessage`                  | 课件内调用 `LMS.saveProgress`                |
| `courseware.finished`        | `iframe.postMessage`                  | 课件内调用 `LMS.finish`                      |
| `courseware.unknown`         | `iframe.postMessage`                  | 其他 `LMS_*` 协议事件（便于调试）            |
| `courseware.event_logged`    | `iframe.bridge`                       | `lms-bridge.ts` 转发到后端前的本地镜像       |
| `courseware.config_reported` | `iframe.bridge`                       | iframe 上报 `LMS_CONFIG`                     |
| `quiz.answered`              | `widget.quiz`                         | 原生 quiz widget 提交                        |
| `whiteboard.*`               | `manual`                              | 白板自身的 UI 事件                           |

### 调试面板

白板右下角可展开 `WhiteboardEventPanel`（开发/调试用）：

```tsx
<WhiteboardEventPanel lessonId={lessonId} />
```

支持：暂停/清空、按类型/来源过滤、点击行展开原始 JSON。

### 数据流

```
iframe 内部 (LMS.submit / OpenLearn.submit)
   ↓ postMessage
CoursewareHost.messageHandler
   ↓ ingest({ source:'iframe.postMessage', type:'courseware.submitted', ... })
WhiteboardEventSlot
   ├─→ 本地订阅者 (TeacherPanel / AI / 调试面板)
   ├─→ frontendEventBus.publish (仅本进程内，不跨端)
   └─→ 可选 IndexedDB 持久化 (persist 默认 false)
```

> ⚠️ **不跨端**：`frontendEventBus`（`src/services/event-bus.ts` 的 `FrontendEventBus`）**只通知同浏览器进程内的订阅者**。该文件头部注释明确记载：曾有一个「把 `whiteboard.` / `courseware.` / `quiz.` / `rollcall.` 前缀转发到服务端」的 `setSocketBridge()` 注入点，但**全仓库零调用**，那段转发是死代码，已删除。因此事件槽产出的事件**不会**经 socket 到达服务端 EventBus。
>
> 需要真正跨端的信号走两条**已接线**的通路：
>
> - 状态变更 → REST/命令总线（`PUT /api/lessons/:id/whiteboard/:elementId` → `whiteboard.update` 命令 → 服务端 `eventBus` → `server/realtime-bridge.ts` 的 `setupRealtimeBridge` 广播）
> - 即时通知 → 直接用 socket（插件可用 `ctx.services.socketService`）

### 扩展：自定义事件源

任何 widget / 自定义组件都可以直接调用 `whiteboardEventSlot.ingest(...)` 发布事件，订阅端通过 `useWhiteboardEvents({ types, sources, lessonId, ... })` 过滤。

## 白板组件类型

| 类型                      | Canvas 渲染                    | 全屏模式                  | 属性编辑器         |
| ------------------------- | ------------------------------ | ------------------------- | ------------------ |
| `text`                    | `Text`+`Html`                  | 智能默认（text 字段）     | 文本/字体/颜色     |
| `quiz`                    | `Html`（题目标题+选项）        | 注册表（quiz renderer）   | 问题/选项/正确答案 |
| `assignment`              | `Html`（作业卡片）             | 宿主注入真实组件          | 标题/描述          |
| `code-sandbox`            | `CodeSandboxWrapper`（IFrame） | 智能默认（code 字段）     | 代码编辑           |
| `learning_surface`        | `LearningSurfaceHost`          | 宿主注入真实组件          | 渲染器 / 资源绑定  |
| `html-applet`（存量兼容） | `CoursewareHost`               | 宿主注入真实组件          | 无（属性栏已移除） |
| `math-graph`              | `MathGraphWrapper`（Canvas）   | 智能默认（equation 字段） | 公式输入           |
| `presentation`            | `RevealPresentationWrapper`    | 智能默认（markdown 字段） | Markdown 编辑      |
| `rollcall`                | `RollCallWrapper`（点名面板）  | 宿主注入真实组件          | 点名按钮           |
| `plugin`                  | `PluginCardRenderer`           | 可注册/智能默认           | 可注册/通用属性    |

> `hello-world`（`HelloWorldWrapper`）为示例组件，无对应的全屏与属性编辑器注册。
>
> `html-applet` 已废弃：新建时服务端会把 `whiteboard.draw` 统一转换成
> `learning_surface`（写入 Surface 记录），客户端分支只用于历史课节 / 导入课程包
> 中的存量元素，避免它们渲染成空白卡片。
>
> **单一真源**：上表的默认尺寸、是否参与自动平铺、是否可见、全屏只读是否可交互、
> 属性侧栏的尺寸形态，统一由 `core/element-capabilities.ts` 提供；这里只描述
> 渲染通道，不重复登记这些数值。
>
> 全屏列的「宿主注入真实组件」指 `FullscreenOverlay` 的 `renderContent` 回调 —— 见 `FullscreenRendererRegistry.tsx` 的 `getEffectiveRenderer`：只有**插件注册**（带 `pluginId`）或显式 `registerHostBuiltin`（当前仅 `quiz`）的渲染器才从注册表生效，其余走宿主注入的真实组件路径。

## iframe postMessage 监听（`CoursewareHost`）

**问题**：之前白板内课件组件（`learning_surface` 的 `html_courseware` 渲染器，以及存量 `html-applet`）的 iframe 内调 `LMS.submit` / `OpenLearn.submit` 时，**白板容器没有监听 message 事件**，导致成绩上报静默丢失。

**修复**（`src/features/courseware/CoursewareHost.tsx`）：组件挂载后注册 `window.addEventListener('message')`，仅信任本组件的 iframe（通过 `event.source === iframe.contentWindow` 过滤）。识别以下协议：

| `event.data.type`                             | 归一化事件                                              |
| --------------------------------------------- | ------------------------------------------------------- |
| `LMS_SUBMIT`                                  | `courseware.submitted` (score/total/completion/comment) |
| `LMS_SAVE_PROGRESS`                           | `courseware.progress_saved` (score/completion)          |
| `LMS_FINISH`                                  | `courseware.finished`                                   |
| `courseware:score` / `openlearn-cw-sdk:score` | `courseware.submitted` (source: openlearn-cw-sdk)       |
| 其他 `LMS_*`                                  | `courseware.unknown`（保留 raw）                        |

父组件（`InteractiveWhiteboard.tsx` / `FullscreenOverlay`）必须传入 `elementId` 才能正确关联到白板元素：

```tsx
<CoursewareHost source={source} lessonId={lessonId} elementId={el.id} />
```

同时 `lms-bridge.ts` 的全局监听器（`useLmsBridge(session)`）处理 `LMS_SUBMIT` 时也会同步写入事件槽，source 标记为 `iframe.bridge`（与 `CoursewareHost` 局部监听互补，不冲突）。
