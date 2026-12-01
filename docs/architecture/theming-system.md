# 现代教育 OS 主题系统 (Theming System Engine)

OpenLearn V2 采用基于 **Tailwind CSS v4 CSS 变量第一公民** 的设计 Token 体系，为平台提供具备零运行时性能开销、针对课堂教学场景定制的多主题换肤引擎。

---

## 1. 架构总览 (Architecture Overview)

```mermaid
flowchart TD
    subgraph Tokens["设计 Token 层 (src/index.css)"]
        T1[":root / data-theme='light' (浅色日间)"]
        T2["data-theme='dark' (暗夜极客)"]
        T3["data-theme='eyecare' (教学护眼)"]
        T4["data-theme='chalkboard' (经典黑板)"]
    end

    subgraph Store["主题状态中枢 (src/store/themeStore.ts)"]
        S1["ThemeStore (Zustand)"]
        S2["localStorage 持久化"]
        S3["DOM data-theme 响应绑定"]
        S4["动态第三方主题注入 API"]
    end

    subgraph UI["界面消费层"]
        U1["AppHeader (ThemeSelector 切换器)"]
        U2["NavigationSidebar 侧边栏"]
        U3["AppShell & 课堂视图"]
    end

    Tokens --> Store
    Store --> UI
```

---

## 2. 内置四大教学主题预设

| 主题 ID      | 主题名称                  | 设计意图与采光场景                                 | 主色与背景规范                                  |
| ------------ | ------------------------- | -------------------------------------------------- | ----------------------------------------------- |
| `light`      | **浅色日间 (Light)**      | 明亮通透，适合白天自然采光充足的标准教室           | 极简灰白底 (`#f8fafc`) + 教学蓝调 (`#4f46e5`)   |
| `dark`       | **暗夜极客 (Dark)**       | 深邃抗暗光，适合计算机房、编程教学与夜间专注备课   | 深曜黑底 (`#0b0f19`) + 极客靛蓝 (`#6366f1`)     |
| `eyecare`    | **教学护眼 (EyeCare)**    | 柔和微暖绿，针对中小学电子白板与交互大屏防眩光设计 | 舒缓柔绿底 (`#f2f7f4`) + 森林墨绿 (`#2d6a4f`)   |
| `chalkboard` | **经典黑板 (Chalkboard)** | 沉浸式粉笔黑板质感，为教师提供熟悉的传统板书氛围   | 传统墨绿底 (`#0e1713`) + 清晰粉笔绿 (`#4caf50`) |

---

## 3. 设计 Token 与实用工具类

在 `src/index.css` 中暴露核心语义实用类，组件无需硬编码色值：

- **背景层级**: `bg-app`（应用底色）、`bg-surface`（主卡片/面板）、`bg-surface-secondary`（次级容器）、`bg-surface-elevated`（悬浮浮层）
- **文字层级**: `text-main`（主文本）、`text-muted`（次要文字）、`text-subtle`（弱化提示文字）
- **边框层级**: `border-theme`（标准边框）、`border-theme-subtle`（细弱分割线）
- **品牌交互**: `bg-primary-theme`（主色）、`bg-primary-theme-light`（浅色高亮背景）、`text-primary-theme`（主色文字）

---

## 4. 插件自定义主题扩展机制

平台支持插件或第三方学校机构动态注册专属主题：

```typescript
import { useThemeStore } from './store/themeStore';

useThemeStore.getState().registerTheme(
  {
    id: 'school-custom',
    label: '名校专属·墨蓝金',
    description: '校企定制主题',
    previewBg: '#0f172a',
    previewPrimary: '#f59e0b',
    category: 'plugin',
    pluginId: '@ext/custom-theme',
  },
  {
    '--bg-app': '#0f172a',
    '--bg-surface': '#1e293b',
    '--color-primary': '#f59e0b',
  },
);
```

当插件卸载时，调用 `unregisterTheme(id)`，系统自动清理动态注入的样式标签并安全回滚至默认主题。

---

## 5. 白板渲染引擎与教学工作区深度联动 (Whiteboard & Workspace Synergy)

在 Phase 2 中，主题系统深入连接交互白板渲染管线与教学工作流：

### 5.1 白板主题渲染令牌 (`theme-manager.ts`)

白板渲染引擎原生支持 `light`, `dark`, `eyecare`, `chalkboard` 四组专属 Tokens：

- **`background`**: 画布底色与容器背景联动（例如黑板模式呈现经典深墨绿 `#0e1713`）。
- **`gridDot`**: 极坐标与微网格参考点自适应变色（例如黑板模式下点阵呈现淡绿微光 `#2d5242`）。
- **`pen` / `text`**: 笔触与文本高对比度智能判断。针对暗黑模式与黑板模式，自动反转历史黑色墨迹为粉笔白（`#f8fafc`），杜绝黑底黑字视障问题。
- **自定义令牌订阅**: `themeManager.registerCustomTokens()` 与 `themeManager.subscribe()` 支持第三方白板插件自定义图形与笔迹高对比度滤镜。

### 5.2 白板控件与视图容器全面语义化

- **悬浮工具栏 (`WhiteboardToolbar`)**: 选取、画笔、几何图形、荧光笔色盘与网格开关接入 `--color-primary` 与 `--bg-surface`。
- **分页导航胶囊 (`WhiteboardPageBar`)**: 底部分页器、缩略图大纲抽屉与右键菜单统一遵循主题语义类名。
- **课堂主视图**:
  - `LiveClassroomView`: 步骤时间轴、互动反馈流、学生专注力监控环与课件轨迹分析模态框全面支持 4 套教学主题。
  - `LessonEditorView`: 课程编辑器、工具调色板 (`LessonPalette`) 与空状态均无缝换肤。
  - `StudentView`: 学生端工作台、白板交互面板与大纲面板完全统一视觉语言。

---

## 6. 第三方声明式主题包系统 (Third-Party Theme Packages)

在内置主题与 Token 体系之上，平台现已提供完整的第三方 `.zip` 主题包架构，涵盖清单与包体校验 (`packages/core/themes/theme-spec.ts`、`packages/core/themes/theme-package.ts`)、服务端共享目录与每账号隔离持久化 (`migrations/047_third_party_theme_system.sql`、`server/services/theme-service.ts`、`server/routes/themes.ts`) 以及前端主题中心与安全恢复栏 (`src/components/ThemeCenterModal.tsx`、`src/components/ThemeFailsafeRecoveryButton.tsx`)。

### 6.1 主题包目录结构与安全边界

标准示例见 `examples/themes/campus-atelier/`：

```text
campus-atelier/
├── theme.json          # 声明式主题清单（必填）
├── styles.css          # 可选作用域样式文件（仅允许 scoped CSS）
└── assets/
    ├── emblem.svg      # 预览缩略图
    └── backdrop.svg    # 本地图片 / SVG / WOFF2 字体等静态资源
```

安装入口 (`POST /api/themes/install`) 与浏览器导入均执行严格沙盒校验：

- **禁止执行脚本**：拒绝一切 `.js` / `.mjs` / `.html` / `.wasm` / `.sh` 文件，仅允许清单 JSON、CSS、常见图片及字体格式；
- **防路径穿越与体积限制**：单个 ZIP 上限 `10 MB`、解压后总量上限 `25 MB`、最多 `64` 个文件，禁止 `..` 与符号链接；
- **零外部网络请求**：禁止 CSS `@import`、`expression()`、`javascript:` 及任何 `http://` / `https://` 外链资源；所有字体、壁纸与徽标必须随 `.zip` 包本地携带；
- **SVG 安全扫描**：拦截 `<script>`、`<foreignObject>`、`on*=` 事件处理器及外链 URL，静态资源服务同时附带 `X-Content-Type-Options: nosniff` 与 SVG `Content-Security-Policy: sandbox`；
- **声明式布局安全白名单**：通过 `resolveSafeLayouts` 对登录页 (`LoginPage.tsx`)、教师端 (`TeacherView.tsx`)、学生端 (`StudentView.tsx`)、管理后台 (`AdminPanel.tsx`) 与互动白板（`InteractiveWhiteboard.tsx` 容器层）进行区域重排与列数/停靠位定制，并强制保留登录表单、导航项、管理权限、画布与翻页等必选控件。白板仅允许调整 DOM 外壳的停靠位置与显隐，画布内图元仍由宿主数据与 Konva 渲染负责。管理后台额外支持按注册模块 id 排序/隐藏（`moduleOrder` / `hiddenModules`）、按视角覆盖（`layoutsByView`）与分组标题（`groupLabels`）；受保护模块与导航出口（Phase 0 契约）不可隐藏。

### 6.2 清单示例 (`theme.json`)

```json
{
  "schemaVersion": 1,
  "id": "campus-atelier",
  "name": "Campus Atelier",
  "version": "1.0.0",
  "author": "OpenLearn Community",
  "defaultMode": "auto",
  "compatibility": { "minPlatformVersion": "0.7.0", "maxPlatformVersion": "1.99.0" },
  "tokens": { "--color-primary": "#0f766e" },
  "modes": {
    "light": { "tokens": { "--bg-app": "#f7f4ed", "--bg-surface": "#ffffff", "--text-main": "#1c1917" } },
    "dark": { "tokens": { "--bg-app": "#161917", "--bg-surface": "#1f2421", "--text-main": "#f5f5f4" } }
  },
  "layouts": {
    "login": { "arrangement": "split-left", "order": ["brand", "auth-form", "seed-hint"] },
    "teacher": { "navPosition": "right", "contentMaxWidth": "wide" },
    "student": { "headerPosition": "top", "cardColumns": 3 },
    "admin": {
      "navStyle": "sidebar-left",
      "moduleOrder": ["site_settings", "directory", "ai_providers"],
      "hiddenModules": ["sqlite"],
      "hiddenNavItems": ["computer_labs"],
      "groupLabels": { "system": { "zh": "管理平台", "en": "ADMIN" } }
    },
    "layoutsByView": {
      "administrator": { "admin": { "hiddenNavItems": ["timetable", "classes"] } }
    },
    "whiteboard": {
      "toolbarPosition": "left",
      "pageBarPosition": "bottom",
      "outlineDrawer": "docked",
      "propertyPanel": "side",
      "showGrid": true,
      "showMinimap": false
    }
  }
}
```

#### 6.2.0 管理后台声明式结构（`layouts.admin` / `layoutsByView`）

| 字段                                                                | 允许值                                                            | 作用                                                                              |
| ------------------------------------------------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `moduleOrder`                                                       | 已注册模块 id（或旧 section id 别名）数组                         | 管理后台页内模块顺序；未列出的模块保持注册表顺序追加在末尾；受保护模块强制保留    |
| `hiddenModules`                                                     | 模块 id 数组                                                      | 隐藏指定模块；受保护模块（`directory` / `site_settings` / `themes`）会被忽略      |
| `hiddenNavItems`                                                    | 导航项 id 数组                                                    | 在教师工作区侧边栏隐藏指定入口；`help` / `admin_directory` 等出口不可隐藏         |
| `groupLabels`                                                       | `teaching` / `system` / `extensions` / `support` → `{ zh?, en? }` | 覆盖侧边栏分组标题文案                                                            |
| `layoutsByView.teacher.admin` / `layoutsByView.administrator.admin` | 同上字段的 `admin` 子集                                           | 按现有 `teacher` / `administrator` 视角覆盖管理后台布局；不引入新角色，不授予权限 |

这些字段全部是纯数据：主题包仍禁脚本与外链，解析时未知 id 回退到缺省值，安装期 `validateThemeManifest` 对未知 id 直接拒绝。深链到被隐藏模块会安全回落到默认模块。

### 6.2.1 白板声明式布局（`layouts.whiteboard`）

| 字段              | 允许值                       | 缺省值（= 未声明时的现有布局） | 作用                                                                                                                                                                                                                                                                                             |
| ----------------- | ---------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `toolbarPosition` | `top` / `left` / `floating`  | `top`                          | 工具栏停靠：顶部横栏 / 左侧纵向轨道 / 画布底部居中悬浮胶囊                                                                                                                                                                                                                                       |
| `pageBarPosition` | `top` / `bottom` / `hidden`  | `top`                          | 分页条位置：`top` / `bottom` 默认位于画布外条带（画布上沿 / 下沿，悬浮工具栏模式预留底部间距）；宿主提供顶栏槽位时（学生课堂）`top` 与 `hidden` 并入顶栏中部空白区（「返回看板」同一行、标题与「环节 / 心情打卡」之间）；`hidden` 只收起完整分页条，仍保留「上一页 / 页码 / 下一页」最小翻页控件 |
| `outlineDrawer`   | `overlay` / `docked`         | `overlay`                      | 页面大纲形态：底部浮层（带遮罩、点外部关闭）或左侧无遮罩面板（按大纲按钮开合）                                                                                                                                                                                                                   |
| `propertyPanel`   | `side` / `bottom` / `hidden` | `side`                         | 属性检查器：右侧栏 / 画布下方横栏 / 不渲染                                                                                                                                                                                                                                                       |
| `showGrid`        | `boolean`                    | `true`                         | 画布网格点背景的默认显隐（用户仍可用工具栏按钮临时切换）                                                                                                                                                                                                                                         |
| `showMinimap`     | `boolean`                    | `true`                         | 页面大纲中的缩略图预览块是否显示                                                                                                                                                                                                                                                                 |

边界与安全约束：

- **只动容器层**：上述字段仅改变工具栏、分页器、大纲抽屉与属性栏的 DOM 排布/显隐；画布内图元的坐标、缩放、命中测试与 Konva 渲染不受影响，也不接受任何脚本或外链。
- **分页条不覆盖画布**：分页条（以及 `hidden` 下的最小翻页控件）不再以绝对定位压在画布元素上（Issue IKZ588）。学生课堂通过 `WhiteboardPageBarPortalProvider` 在顶栏中部预留槽位，`top` / `hidden` 的分页条 portal 进「返回看板」同一行、标题与「环节 / 心情打卡」之间的空白区，画布上方不再单起条带；无槽位的宿主（教师课堂、备课端）回退到画布外条带（`bottom` 在所有宿主都保留下沿条带）。页面大纲抽屉始终锚定画布视口，遮罩范围只覆盖画布区域。
- **必选控件兜底**：`pageBarPosition: "hidden"` 不会移除翻页能力（最小翻页控件常驻），也不会移除大纲入口（最小翻页控件内含大纲按钮，`docked` / `overlay` 大纲仍可开合）；工具栏无论停靠在哪里都保留撤销/重做、翻页与画布操作入口。
- **枚举与字段校验**：`validateThemeManifest` 要求 `layouts.whiteboard` 必须是对象，拒绝未知字段（拼写错误不会被静默忽略），并做取值枚举与布尔类型校验，非法值直接拒绝安装；运行时 `resolveSafeLayouts` 对旧包/脏数据再次回退到缺省值。
- **缺省值即平台默认布局**：未声明 `layouts.whiteboard` 的所有主题包（含内置主题）沿用上表缺省值；其中分页条位于画布外条带是平台层面的统一修正（Issue IKZ588），对所有主题一致生效，不构成主题差异，`schemaVersion` 不变。
- **用户覆盖优先**：`showGrid` 只提供默认值，教师手动切换网格后以本次会话的本地覆盖为准，不做 effect 反向同步。

### 6.3 多账号隔离、版本更新与管理员治理

- **共享安装，账号隔离生效**：所有已登录账号（学生、教师、管理员）均可上传 `.zip` 主题包至平台共享目录 (`themes`)，用户个人选择的主题、锁定版本、`light/dark/auto` 模式与基础外观覆盖（强调色、圆角、密度、字号比例、弹窗背景色/圆角）按 `principal_key` 严格隔离存储在 `user_theme_preferences`；
- **作者版本发布与非静默升级**：仅原上传者可向同一主题 ID 发布更高 SemVer 版本。新版进入共享目录后，**不会静默替换** 其他账号当前正在使用的旧版本，而是在主题中心提示「确认升级」并展示变更日志；
- **匿名登录前隐私保护**：未登录接口 `GET /api/themes/public` 仅返回平台默认主题与公开摘要，不包含任何账号 ID 或个人偏好；浏览器本地仅保存纯视觉快照键 `openlearn_browser_appearance`；
- **管理员治理与故障回退**：仅管理员可通过 `/api/themes/:id/disable`、`/api/themes/:id/enable`、`DELETE /api/themes/:id` 停用或删除主题，并在站点设置配置全站默认主题 (`default_theme_id`)。当主题被停用、删除、不兼容或样式异常时，系统自动回退至安全默认主题，并在全端左下角常驻独立内联样式的 **「一键恢复默认主题」** 按钮 (`ThemeFailsafeRecoveryButton.tsx`)，确保样式损坏时仍可一键自救。

### 6.4 第三方插件与沙箱课件适配 (`window.LMS` / Bridge SDK)

所有微前端插件（`PluginSandboxIframeView.tsx`）与教学课件 iframe 均可通过统一接口同步宿主主题、深浅模式、Token、圆角密度与字体栈：

```javascript
// 方式一：使用 Bridge SDK（window.LMS）
function applyHostTheme(themeMeta) {
  if (!themeMeta) return;
  document.documentElement.dataset.theme = themeMeta.theme;
  document.documentElement.dataset.colorScheme = themeMeta.colorScheme;
  Object.entries(themeMeta.tokens || {}).forEach(([k, v]) => {
    document.documentElement.style.setProperty(k, v);
  });
}

applyHostTheme(window.LMS?.getTheme?.());
window.LMS?.on?.('theme:changed', applyHostTheme);

// 方式二：直接监听浏览器原生事件
window.addEventListener('openlearn:themechange', (ev) => applyHostTheme(ev.detail));
```

---

## 7. Dialog 主题契约 (Dialog Theme Contract)

平台内所有原生 `<dialog>` 弹窗统一由 `src/components/AccessibleDialog.tsx` 承载，视觉外壳由 `src/index.css` 中的 `--ol-dialog-*` 令牌驱动。第三方主题包（`theme.json` 与 `styles.css`）可以覆盖任意层级：

1. **令牌层**：在 `tokens` 或 `modes.light/dark.tokens` 中声明 `--ol-dialog-*`；
2. **结构层**：在 `styles.css` 中用 `[data-theme="<id>"]` 作用域选择 `.ol-dialog-*` 类或 `dialog.openlearn-dialog`；
3. **变体层**：`dialog[data-dialog-variant="danger|warning|success"]` 可按语义变体定制强调色。

### 7.1 可覆盖令牌

| 令牌                             | 默认来源                 | 作用                           |
| -------------------------------- | ------------------------ | ------------------------------ |
| `--ol-dialog-bg`                 | `--bg-surface-elevated`  | 弹窗面板底色                   |
| `--ol-dialog-max-width`          | `34rem`                  | 面板默认最大宽度               |
| `--ol-dialog-border-color`       | `--border-theme`         | 面板描边颜色                   |
| `--ol-dialog-border-width`       | `1px`                    | 面板描边宽度（`0` 可去边框）   |
| `--ol-dialog-radius`             | `--ol-radius-card`       | 面板圆角（跟随外观覆盖）       |
| `--ol-dialog-shadow`             | 平台阴影                 | 面板投影                       |
| `--ol-dialog-inset-highlight`    | 白色 70% / 深色主题 6%   | 面板顶部内高光                 |
| `--ol-dialog-backdrop`           | `rgb(15 23 42 / 0.52)`   | `::backdrop` 遮罩色            |
| `--ol-dialog-backdrop-blur`      | `6px`                    | 遮罩模糊半径                   |
| `--ol-dialog-header-bg`          | 面板底与次级面混合       | 标题栏底色                     |
| `--ol-dialog-header-image`       | 由标题栏底色派生的渐变   | 标题栏背景图（置 `none` 取消） |
| `--ol-dialog-footer-bg`          | 面板底与次级面混合       | 底部操作栏底色                 |
| `--ol-dialog-divider`            | `--border-theme-subtle`  | 标题/底栏分隔线                |
| `--ol-dialog-title-fg`           | `--text-main`            | 标题文字色                     |
| `--ol-dialog-body-fg`            | `--text-main`            | 正文文字色                     |
| `--ol-dialog-padding-x/y`        | `1.375rem / 1.125rem`    | 标题栏内边距                   |
| `--ol-dialog-body-padding-x/y`   | `1.375rem / 1.25rem`     | 正文内边距                     |
| `--ol-dialog-footer-padding-x/y` | `1.375rem / 1rem`        | 底栏内边距                     |
| `--ol-dialog-gap`                | `0.875rem`               | 标题栏元素间距                 |
| `--ol-dialog-control-radius`     | `--ol-radius-control`    | 按钮/分段容器圆角              |
| `--ol-dialog-icon-bg/fg/border`  | 主色浅底                 | 标题图标容器                   |
| `--ol-dialog-close-fg`           | `--text-subtle`          | 关闭按钮默认色                 |
| `--ol-dialog-close-fg-hover`     | `--text-main`            | 关闭按钮悬停色                 |
| `--ol-dialog-close-bg-hover`     | `--bg-surface-secondary` | 关闭按钮悬停底色               |
| `--ol-dialog-accent`             | `--color-primary`        | 焦点环与强调色                 |
| `--ol-dialog-surface-image`      | 主色淡光晕               | 面板可选背景图/渐变            |

> 面板始终通过 `position: fixed; inset: 0; margin: auto` 居中；调用方传入的 `max-w-*` 工具类会覆盖 `--ol-dialog-max-width`，`h-*` 会覆盖自适应高度，内容超高时由 `max-height: 100dvh - 2rem` 收敛并在 `.ol-dialog-body` 内部滚动。

### 7.1.1 单实例覆盖

只需个别弹窗换底色/圆角时，不必改主题令牌，直接使用 `AccessibleDialog` 的 `backgroundColor` 与 `borderRadius` props：

```tsx
<AccessibleDialog open={open} onClose={onClose} backgroundColor="#fff7ed" borderRadius="1.5rem">
  <DialogHeader>{/* 标题栏 */}</DialogHeader>
  <DialogBody>{/* 正文 */}</DialogBody>
</AccessibleDialog>
```

两者分别写入面板自身的 `--ol-dialog-bg` / `--ol-dialog-radius`，标题栏与底栏通过继承同步内角；`backgroundColor` 生效时面板会标记 `[data-dialog-surface="custom"]`，去掉主题预置光晕并让标题栏/底栏透明，保证整块面板统一使用该底色。props 无法表达的背景图/渐变仍可通过 `--ol-dialog-surface-image` 覆盖。

### 7.1.2 账号级全局覆盖

「主题中心 → 当前账号基础外观覆盖」提供「弹窗背景色覆盖」与「弹窗圆角」两项，对应 `appearanceOverrides.dialogBackgroundColor`（十六进制色值）与 `appearanceOverrides.dialogBorderRadius`（`sharp / rounded / pill`）。它们作用于**当前账号所有由统一 Dialog（`AccessibleDialog`）渲染的弹窗**，并随账号主题偏好持久化、按 `principal_key` 隔离：

- 内置主题：直接写入 `:root` 的 `--ol-dialog-bg` / `--ol-dialog-radius`；
- 第三方主题：由 `buildRuntimeThemeCss` 合并进有效令牌并随主题 CSS 输出；
- 设置弹窗背景色时同时把 `--ol-dialog-header-bg` / `--ol-dialog-footer-bg` 置为透明并移除 `--ol-dialog-surface-image` / `--ol-dialog-header-image`，与单实例 `backgroundColor` 的视觉行为一致。

### 7.2 稳定结构钩子

| 类名 / 属性                                       | 说明                                                  |
| ------------------------------------------------- | ----------------------------------------------------- |
| `dialog.openlearn-dialog`                         | 原生 `<dialog>` 面板                                  |
| `[data-dialog]`                                   | 所有统一弹窗的根标记                                  |
| `[data-dialog-variant]`                           | `default / danger / warning / success`                |
| `[data-dialog-surface="custom"]`                  | 使用单实例自定义底色（标题栏/底栏透明）               |
| `.ol-dialog-header` `[data-dialog-part="header"]` | 标题栏                                                |
| `.ol-dialog-heading`                              | 图标 + 标题 + 描述 容器                               |
| `.ol-dialog-title`                                | 标题文本                                              |
| `.ol-dialog-description`                          | 标题下描述                                            |
| `.ol-dialog-icon` `[data-variant]`                | 语义图标容器                                          |
| `.ol-dialog-close`                                | 关闭按钮（`--floating` 变体悬浮）                     |
| `.ol-dialog-body`                                 | 可滚动正文区                                          |
| `.ol-dialog-footer`                               | 底部操作栏                                            |
| `.ol-dialog-section`                              | 正文内嵌分区卡片                                      |
| `.ol-dialog-btn` `[data-variant]`                 | `primary / secondary / danger / warning / ghost` 按钮 |

### 7.3 主题包示例

```json
{
  "tokens": { "--ol-dialog-radius": "0.25rem" },
  "modes": {
    "light": {
      "tokens": {
        "--ol-dialog-bg": "#fffdf7",
        "--ol-dialog-header-bg": "#f3ead2",
        "--ol-dialog-footer-bg": "#f8f3e6",
        "--ol-dialog-border-color": "#d8c9a3",
        "--ol-dialog-title-fg": "#2a2416"
      }
    },
    "dark": {
      "tokens": {
        "--ol-dialog-bg": "#151a24",
        "--ol-dialog-header-bg": "#1d2532",
        "--ol-dialog-footer-bg": "#1a2230",
        "--ol-dialog-border-color": "#2f3a4d",
        "--ol-dialog-shadow": "0 32px 90px -20px rgb(0 0 0 / 0.8)"
      }
    }
  }
}
```

```css
/* styles.css：需要更精细的结构定制时使用，全部限定在主题作用域内 */
[data-theme='my-theme'] dialog.openlearn-dialog {
  background-image: linear-gradient(180deg, rgb(201 162 39 / 0.06), transparent 40%);
}

[data-theme='my-theme'] .ol-dialog-header {
  border-bottom-width: 2px;
  border-bottom-color: var(--ol-dialog-accent);
}

[data-theme='my-theme'] .ol-dialog-title {
  letter-spacing: 0.02em;
}

[data-theme='my-theme'] dialog[data-dialog-variant='danger'] .ol-dialog-header {
  background-color: color-mix(in srgb, #e11d48 12%, var(--ol-dialog-bg));
}
```

> 插件在宿主侧通过 `ihost-action-dispatcher` 的 `host:modal:confirm` / `host:modal:open` 弹出的确认框同样走上述令牌与结构，因此第三方主题无需逐个适配插件弹窗。
