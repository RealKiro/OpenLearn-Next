# LearningSurface 教学内容 / 活动容器设计

> 状态：已实现（阶段 1–13）
> 日期：2026-11-22
> 范围：白板、学案、作业与第三方渲染插件的统一内容/活动容器

本文定义 `LearningSurface`：一个可以承载演示文稿、HTML 课件、作业提交等内容或活动的统一宿主。它替换当前分散在 `html-applet`、学案 `interactive_courseware` 区块和作业业务组件里的多套渲染路径。

---

## 1. 目标与非目标

### 目标

- 一套数据描述（`LearningContentRef`）、一套运行时宿主（`LearningSurface`）、一套渲染插件协议（`LearningSurfaceRenderer`）。
- 白板一页可以放多个 Surface；学案每个活动最多一个 Surface。
- 统一进度、提交、评分、尝试次数的状态口径。
- 内置渲染器开箱即用，同时允许第三方插件通过 manifest 注册新的内容/活动类型。
- 复用现有课程/班级权限、沙箱、主题、字号与 LMS Bridge 能力。

### 非目标

- 本期不做课程级（`courses`）内容复用；绑定仍以课时/活动为单位。
- 不允许 Surface 嵌套 Surface。
- 不把第三方代码放进宿主 React 树；插件渲染器一律沙箱。
- 不在本文中确定作业迁移的每一张明细表，迁移清单由盘点阶段产出。

---

## 2. 命名

| 名称                        | 职责                                                          |
| --------------------------- | ------------------------------------------------------------- |
| `LearningContentRef`        | 内容/活动的数据描述：用什么渲染器、引用什么资源、少量展示配置 |
| `LearningSurface`           | 运行时宿主：一个实例的沙箱、生命周期、尺寸、事件、attempt     |
| `LearningSurfaceRenderer`   | 渲染插件：`inline` React 或 `sandbox` iframe/远程模块         |
| `learning_surface_attempts` | 学生 × Surface × 尝试的统一状态表                             |

避开 `ActivityProvider`：平台里的 `activity provider` 已指外部活动插件（`/api/activity-providers`），新概念不再复用该词。

---

## 3. 概念分层

```text
LearningContentRef        数据：这是什么内容 / 活动
        ↓
LearningSurface           运行时：一个实例，管沙箱、生命周期、尺寸、事件、attempt
        ↓
LearningSurfaceRenderer   渲染插件：inline 或 sandbox
```

放置策略由外层决定：

- **白板**：新增白板元素类型 `learning_surface`。一个元素对应一个 Surface，同一页放多个元素即为多实例；拖动、缩放、层级、协同与持久化复用现有白板能力。
- **学案**：`lesson_activities.surface_id`。一个活动最多一个 Surface，由列的唯一索引保证。

---

## 4. 数据模型

### 4.1 `learning_surfaces`

Surface 的稳定身份。容器删除后只做软删，attempt 仍可追溯。

| 字段                        | 类型             | 说明                                                                                     |
| --------------------------- | ---------------- | ---------------------------------------------------------------------------------------- |
| `id`                        | TEXT PK          | Surface id                                                                               |
| `lesson_id`                 | TEXT NOT NULL    | 所属课时；班级级作业为空字符串（阶段 2 已确认）                                          |
| `kind`                      | TEXT NOT NULL    | `whiteboard_element` / `lesson_activity` / `lesson_block` / `assignment` / `lesson_eval` |
| `owner_id`                  | TEXT NOT NULL    | 白板元素 id、学案活动 id、作业定义 id，或课时 id（`lesson_eval`）                        |
| `content_ref_json`          | TEXT NOT NULL    | `LearningContentRef`                                                                     |
| `deleted_at`                | INTEGER NULL     | 软删时间                                                                                 |
| `created_at` / `updated_at` | INTEGER NOT NULL | 时间戳                                                                                   |

索引与约束：

- `UNIQUE(kind, owner_id)`：一个容器最多一个 Surface。
- `INDEX(lesson_id, deleted_at)`：按课时查活跃 Surface。

### 4.2 容器侧

- 白板元素：`type = 'learning_surface'`，`data = { surfaceId }`，尺寸/位置仍由白板元素自身字段承载。
- 学案活动：`lesson_activities.surface_id`（迁移 `075`），并加部分唯一索引（一个活动最多一个 Surface）。历史活动保持未绑定，由活动保存时的 `surface` 字段按需创建。
- 学案首页块：`lesson_activity_blocks.surface_id`（迁移 `077`），Surface `kind='lesson_block'`。首页块不是活动，保留独立 `order_index` 与展示语义，不转成 `lesson_activities`。

### 4.3 `learning_surface_attempts`

| 字段                        | 类型                       | 说明                                                                  |
| --------------------------- | -------------------------- | --------------------------------------------------------------------- |
| `id`                        | TEXT PK                    | Attempt id                                                            |
| `lesson_id`                 | TEXT NOT NULL              | 冗余，便于按课时查询                                                  |
| `surface_id`                | TEXT NOT NULL              | 关联 `learning_surfaces.id`                                           |
| `student_id`                | TEXT NOT NULL              | 学生                                                                  |
| `attempt_no`                | INTEGER NOT NULL           | 从 1 开始                                                             |
| `renderer_id`               | TEXT NOT NULL              | 创建时的渲染器                                                        |
| `status`                    | TEXT NOT NULL              | `in_progress` / `submitted` / `graded`                                |
| `auto_score`                | REAL NULL                  | 渲染器自动分                                                          |
| `score`                     | REAL NULL                  | 最终分（教师可覆盖）                                                  |
| `max_score`                 | REAL NULL                  | 满分                                                                  |
| `completion`                | REAL NULL                  | 0–1                                                                   |
| `state_json`                | TEXT NULL                  | 渲染器进度快照                                                        |
| `courseware_attempt_id`     | TEXT NULL                  | 关联的 LMS Bridge `courseware_attempt.id`（迁移 085），用于双链路对账 |
| `is_preview`                | INTEGER NOT NULL DEFAULT 0 | 教师预览                                                              |
| `submitted_at`              | INTEGER NULL               | 提交时间                                                              |
| `graded_at` / `graded_by`   | INTEGER/TEXT NULL          | 评分时间与评分人                                                      |
| `created_at` / `updated_at` | INTEGER NOT NULL           | 时间戳                                                                |

约束与索引：

- `UNIQUE(surface_id, student_id, attempt_no)`
- `INDEX(lesson_id, student_id)`
- `INDEX(surface_id, is_preview)`
- `INDEX(courseware_attempt_id)`（部分索引，仅非空；统一成绩视图按 attemptId 对账）

### `learning_surface_events`（迁移 `088`）

逐事件流水的 append-only 表，一个 attempt 拥有自己的事件序列：

| 列             | 类型          | 说明                                     |
| -------------- | ------------- | ---------------------------------------- |
| `id`           | TEXT PK       | 事件 id                                  |
| `attempt_id`   | TEXT NOT NULL | 关联 `learning_surface_attempts.id`      |
| `seq`          | INTEGER       | 服务端分配，同一 attempt 内从 1 单调递增 |
| `event_type`   | TEXT          | `progress` / `submit` / 旧链事件名       |
| `payload_json` | TEXT NULL     | 单条 ≤ 64KB，与 `state_json` 同一上限    |
| `created_at`   | INTEGER       | 时间戳                                   |

- `UNIQUE(attempt_id, seq)`
- `INDEX(attempt_id, created_at)`
- 不设外键（与 072 的表保持一致）；删除 attempt 时由调用方清理事件。
- 旧 `submission_raw` 不回填：读取侧先查事件；成绩样本为空或没有更新于旧链时回退旧表。

**成绩单一真源**：课件作答一旦提交并写入 `courseware_attempt_id`，`learning_surface_attempts`
的 `score` / `auto_score` / `completion` 就是权威值——统一成绩视图、`/progress` 快照与
`promote` / `auto-record` 成绩册写入都优先读它；旧 `courseware_attempt` /
`submission_result` 仅作兼容镜像与无关联数据的回退。逐事件流水由
`learning_surface_events`（迁移 088）承载：Surface 路由写 `progress` / `submit`，
旧链 `/log` 在 attempt 已关联时镜像写入；成绩归集优先读它，事件样本为空或
没有更新于旧链时回退 `submission_raw`，教师复盘则在无事件时回退。

作业域全量迁移后，文件、版本、互评等明细表统一以 `attempt_id` 关联；量规仍属于活动/作业定义，不进入 attempt。

---

## 5. `LearningContentRef`

只存引用和轻配置，不存 HTML 正文。

```ts
interface LearningContentRef {
  rendererId: string;
  source: {
    kind: 'courseware' | 'resource' | 'assignment' | 'activity' | 'inline';
    id?: string;
  };
  config?: {
    title?: string;
    height?: number;
    aspectRatio?: string;
    maxAttempts?: number;
  };
}
```

约束：

- `source.kind !== 'inline'` 时必须有 `source.id`。
- `inline` 仅内置渲染器可用，并受体积上限与 sanitize 约束。
- `maxAttempts` 缺省表示不限；达到上限后宿主只读展示最近一次。

---

## 6. 渲染器协议

### 6.1 manifest 声明

```json
{
  "contributes": {
    "learning.surface": [
      {
        "id": "html_courseware",
        "label": "HTML 课件",
        "execution": "sandbox",
        "view": "surface.html",
        "capabilities": ["resizable", "progress", "submittable", "scorable"],
        "sourceKinds": ["courseware", "resource", "inline"],
        "defaultSize": { "width": 960, "height": 540 },
        "minSize": { "width": 320, "height": 240 },
        "aspectRatio": "16:9"
      }
    ]
  }
}
```

- `execution: 'inline'` 仅允许宿主内置渲染器；插件声明为 `inline` 在安装期即被拒绝。
- `view` 必填且为插件静态目录下的相对路径；`entry` 仅作为旧 manifest 的兼容字段保留，运行时忽略。
- 安装期通过 zod schema 校验，SDK 自动生成类型。

### 6.2 运行时事件

宿主统一事件集：

```text
ready / resize / progress / submit / finish / error / state.patch
```

| 事件          | 方向            | 负载                                  |
| ------------- | --------------- | ------------------------------------- |
| `ready`       | Renderer → Host | `{ rendererId }`                      |
| `resize`      | Renderer → Host | `{ width, height }`                   |
| `progress`    | Renderer → Host | `{ completion?, state? }`             |
| `submit`      | Renderer → Host | `{ autoScore?, maxScore?, payload? }` |
| `finish`      | Renderer → Host | `{}`                                  |
| `error`       | Renderer → Host | `{ code, message }`                   |
| `state.patch` | Host → Renderer | 恢复进度时下发                        |

- `inline` 用回调，`sandbox` 用 `postMessage`，宿主归一化。
- `progress` 防抖写入 `state_json`；`submit` / `finish` 幂等。
- 能力不足时宿主隐藏对应 UI（例如没有 `submittable` 就不显示提交按钮）。

阶段 4 的 sandbox 实现（方案 A）：

```text
iframe → host: { channel: 'ol-plugin-view', type: 'surface-event', event: 'progress', payload }
iframe → host: { channel: 'ol-plugin-view', type: 'surface-event', event: 'submit',   payload }
host → iframe: { channel: 'ol-plugin-view', type: 'state.patch', payload }
```

插件侧调用 `bridge.surface.progress(data)` / `bridge.surface.submit(data)` / `bridge.surface.onStatePatch(cb)`。
宿主校验：来源 window、事件名、payload 为对象且 ≤ 64KB、`completion` 0–1（0–100 自动归一）、
`autoScore/maxScore` 非负；不接受插件传入的学生身份，attempt 归属由宿主会话决定。
`sandbox` 渲染器不直接调用平台 API，也不接触 attempt id。

---

## 7. 宿主行为

### 7.1 生命周期与 attempt

- 首次收到 `progress` / `submit` 时才创建 attempt；不产生空记录。
- 再次进入优先续用最近一条未提交 attempt；已提交时按 `maxAttempts` 决定新建或只读。
- `submit` / `finish` 必须在线确认；断网时禁止假提交（本地草稿尚未实现）。
- 教师预览写入 `is_preview = 1`，不计入学生统计、榜单和完成率。

### 7.2 权限

复用 `server/services/class-access.ts` 口径：

- 学生：只能读写自己的 attempt。
- 教师：可看本课/本班全部 attempt，可覆盖分数。
- 管理员：全量。
- Surface 本身不新增独立授权表。

### 7.3 尺寸与布局

- Renderer 声明 `resizable` / `minSize` / `aspectRatio` / `defaultSize`。
- 白板元素自由缩放，但不得小于 `minSize`。
- 学案固定全宽，高度取 `defaultSize.height` 或 `aspectRatio`。
- Surface 不允许嵌套另一个 Surface。

### 7.4 失败回退

- Renderer 不存在、manifest 无效或加载失败：显示占位与「内容暂不可用」，记录告警。
- 教师可替换 Renderer 或重新选择资源；学生侧不暴露内部错误堆栈。

### 7.5 删除

- 删除白板元素或学案活动：`learning_surfaces.deleted_at` 打标，attempt 保留。
- 删除课时：沿用现有课时级联删除，清理 Surface 与 attempt。
- 教师历史视图仍可读取已删除 Surface 的成绩。

### 7.6 键盘与焦点（阶段 9.1）

- Surface 容器可聚焦（`tabIndex=0`），并带 `data-surface-scope={hostId}`；点击内容区时焦点进入本 Surface。
- 演示文稿只在焦点位于本 Surface 内时响应 `←/→`、`PageUp/PageDown`、`Space`、`Home/End`；`input` / `textarea` / `select` / `contentEditable` 内不抢键。
- 白板内的演示文稿组件（非 Surface）保持原有全局方向键行为，避免旧交互回退。
- 同一页多个 Surface 各自独立，不会出现「按一次方向键所有演示文稿一起翻页」。

---

## 8. API 草案

| 方法   | 路径                                               | 说明                                                    |
| ------ | -------------------------------------------------- | ------------------------------------------------------- |
| GET    | `/api/learning-surface-renderers`                  | 渲染器目录（内置 + 已激活插件）                         |
| GET    | `/api/learning-surfaces/:id`                       | 宿主读取 Surface 的内容引用                             |
| POST   | `/api/learning-surfaces`                           | 按容器创建 / 更新 Surface（`kind` + `ownerId`）         |
| PATCH  | `/api/learning-surfaces/:id`                       | 更新 Surface 的内容引用                                 |
| DELETE | `/api/learning-surfaces/:id`                       | 软删 Surface，attempt 保留                              |
| POST   | `/api/learning-surface-attempts`                   | 创建/续用 attempt，body 含 `surfaceId` / `assignmentId` |
| GET    | `/api/learning-surface-attempts/mine?lessonId=`    | 当前学生的 attempts（也支持 `assignmentId`）            |
| PATCH  | `/api/learning-surface-attempts/:id`               | 更新进度 / `state_json` / 教师评分                      |
| POST   | `/api/learning-surface-attempts/:id/submit`        | 提交，写 `auto_score` 与 `submit` 事件                  |
| GET    | `/api/learning-surface-attempts/:id/events`        | 逐事件流水（`afterSeq` / `limit` 分页）                 |
| POST   | `/api/learning-surface-attempts/:id/events`        | 追加事件（仅学生本人，提交后 409）                      |
| POST   | `/api/learning-surface-attempts/:id/attempts`      | 新建一次尝试（达到上限时拒绝）                          |
| GET    | `/api/lessons/:lessonId/learning-surface-attempts` | 教师查看全班                                            |

阶段 2 追加的作业写通道（旧 `/api/assignments/*` 写端点已 410）：

| 方法   | 路径                                                                   | 说明                     |
| ------ | ---------------------------------------------------------------------- | ------------------------ |
| POST   | `/api/learning-surface-assignments`                                    | 创建 / 更新作业定义      |
| POST   | `/api/learning-surface-assignments/generate`                           | AI 生成作业              |
| POST   | `/api/learning-surface-assignments/suggest`                            | AI 建议题目（不落库）    |
| POST   | `/api/learning-surface-assignments/create-suggested-quiz`              | 落库 AI 建议             |
| POST   | `/api/learning-surface-assignments/:id/files`                          | 上传附件                 |
| DELETE | `/api/learning-surface-assignments/:id/files/:fileId`                  | 删除未归档附件           |
| POST   | `/api/learning-surface-assignments/:id/submit`                         | 提交不可变版本           |
| POST   | `/api/learning-surface-assignments/:id/peer-review`                    | 提交互评                 |
| POST   | `/api/learning-surface-assignments/:id/assign-peer-reviews`            | 分配互评                 |
| POST   | `/api/learning-surface-assignments/:id/submissions`                    | 传统班级作业提交         |
| POST   | `/api/learning-surface-assignments/:id/submissions/:studentId/grade`   | 传统班级作业评分         |
| GET    | `/api/learning-surface-assignments/:id/attempts`                       | 教师查看作业全班 attempt |
| POST   | `/api/learning-surface-lessons/:lessonId/eval-submissions`             | 课时级随堂提交           |
| POST   | `/api/learning-surface-lessons/:lessonId/eval-submissions/:id/reviews` | 课时级互评               |

新 API 已替换旧作业读写接口；旧读接口自阶段 11.2 起返回 410（班级级旧读自阶段 12.3 起同样 410）。

阶段 7.2 追加作业读通道（前端唯一入口；旧 `GET /api/assignments*` 曾以 `Deprecation` / `Link` 头委托，现已下线）：

| 方法 | 路径                                                            | 说明                                                         |
| ---- | --------------------------------------------------------------- | ------------------------------------------------------------ |
| GET  | `/api/learning-surface-assignments`                             | 作业列表（同旧 `lessonId/classId/elementId/studentId` 查询） |
| GET  | `/api/learning-surface-assignments/:assignmentId`               | 作业详情（教师附带互评进度）                                 |
| GET  | `/api/learning-surface-assignments/:assignmentId/files`         | 附件列表                                                     |
| GET  | `/api/learning-surface-assignments/:assignmentId/files/:fileId` | 附件预览 / 下载（inline 白名单与旧路径一致）                 |
| GET  | `/api/learning-surface-assignments/:assignmentId/submissions`   | 教师查看传统班级提交                                         |
| GET  | `/api/classes/:classId/learning-surface-assignments`            | 班级作业列表                                                 |

阶段 7.3 追加课堂内聚合：

| 方法 | 路径                                                       | 说明                                                                                                   |
| ---- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| GET  | `/api/lessons/:lessonId/learning-surface-summary?classId=` | 教师查看课时级 Surface 完成率 / 均分 / 未交名单（`class-staff`）；排除教师预览，每个学生取最新 attempt |

---

## 9. 迁移与实施顺序

### 阶段 0：盘点

- 盘点 `assignments`、`assignment_submissions`、`plugin_submissions`、版本、文件、成绩、互评、量规的读写入口。
- 产出「旧表 → 新表 → 读写入口 → 回滚点」清单。

### 阶段 1：状态底座

- 迁移 `learning_surfaces`、`learning_surface_attempts`。
- 新 API 与权限校验；旧 API 暂不变。

### 阶段 2：作业域全量迁移

- 迁移 `073`：明细表补 `attempt_id`，存量提交、版本、文件、互评、评分与成绩历史在单事务内回填。
- 迁移 `074`：课时级随堂提交（`assignment_id IS NULL`）回填为 `kind='lesson_eval'` 的 Surface 与 attempt。
- 作业定义映射为 `kind='assignment'` 的 Surface；班级级作业 `lesson_id` 为空字符串。
- 旧写 API 统一 410，新写通道 `/api/learning-surface-assignments/*` 与 `/api/learning-surface-lessons/*` 接管；旧读 API 当时保持不变（阶段 11.2 起也已 410）。
- 新写完成后由桥接服务同步 attempt 并回填 `attempt_id`，读侧口径一致。

### 阶段 3：宿主与放置

- 新增 `LearningSurfaceHost`（`src/features/learning-surface/`）：按 `surfaceId` 读取内容引用，按渲染器分发，并把渲染器的 `progress` / `submit` 事件懒创建 / 续用 attempt。
- 阶段 3 只接通内置 `html_courseware`，复用 `CoursewareHost` 的沙箱、访问 token、主题/字号与 Bridge 能力；其余渲染器显示占位，阶段 4 接入。
- 白板新增 `learning_surface` 元素：`data` 只存 `surfaceId`，尺寸 / 层级 / 协同沿用现有白板能力；属性栏可按渲染器与资源绑定内容（`kind='whiteboard_element'`，`owner_id` = 元素 id）。
- 迁移 `075` 增加 `lesson_activities.surface_id`；活动保存时按 `surface` 字段创建 / 更新 Surface，`surface: null` 或删除活动只软删 Surface，attempt 保留。
- 学案学生端与教师活动编辑器已接入宿主与绑定入口；学案包导入导出携带 `surface_content_ref_json`。

### 阶段 4：内置渲染器

- 前端新增渲染器注册表（`src/features/learning-surface/renderers/`）：内置 `html_courseware` / `presentation` / `assignment_submission` 提供 React 组件，插件渲染器按目录项（`pluginId + view`）走严格沙箱。
- `presentation` 复用 `RevealPresentationWrapper`：支持资源库 `.md/.pdf/.pptx` 与内联 Markdown（`config.markdown`，纯文本上限 64KB），翻页只通过 `onSlideChange` 上报，不写回元素。
- `assignment_submission` 覆盖 `source.kind='assignment'`（作业定义）与 `'activity'`（课时级随堂提交），学生侧复用作业提交弹窗与随堂提交面板，教师侧显示统计概览；attempt 由作业域桥接维护（`attemptMode='bridge'`），不重复创建。
- attempt 生命周期抽成 `useLearningSurfaceAttempt`：进入时恢复最近 attempt，`progress` 1 秒防抖，`submit` 幂等；只读态由宿主统一注入。
- 插件事件通道（方案 A）：沙箱脚本新增 `bridge.surface.ready / progress / submit / finish / error / onStatePatch`，宿主只接受来源匹配、事件名合法、payload ≤ 64KB 的消息；`init` 携带 `surfaceId / rendererId / state`，并通过 `state.patch` 回灌恢复进度。`finish` 与 `submit` 走同一提交路径（宿主按 attempt 幂等），`error` 只展示可读提示、不暴露内部码。
- 安装期校验（`manifest-schema.ts`）：`contributes['learning.surface']` 使用 strict schema 校验 `id/label/sourceKinds/capabilities/defaultSize/minSize/aspectRatio`，`view` 必填且必须是插件目录下的相对路径（拒绝穿越、协议与绝对路径），`entry` 仅为兼容旧 manifest 的被忽略字段；`execution: 'inline'` 在安装期拒绝。

### 阶段 5：存量内容迁移

- 迁移 `076`：白板 `html-applet` 元素原地改为 `learning_surface`，`data` 只保留 `surfaceId` 与几何 / 分页字段；元素 id 不变，快照行同步迁移，分页、层级、协同与 `resetWhiteboard` 不受影响。
- 来源映射：`coursewareUuid` → `courseware`；`resourceId` → `resource`；手写 `code` → 幂等落到 `system_resources`（`inline-mig-*`）后按 `courseware` 引用。无来源的空元素保持原样。
- 迁移 `077`：学案首页 `interactive_courseware` 块建 `kind='lesson_block'` 的 Surface，并写 `surface_id`；`content_json` 保持原样便于回退。
- 导入路径直接落新模型：课程包里的 `html-applet` 与学案包里的 `interactive_courseware` 在导入时即创建 Surface，避免产生新的存量。
- 导出路径：包格式 `version: 2` 起原生导出 `learning_surface`（携带 `contentRef`，不导出本机 `surfaceId`）；导入端在新环境重建 Surface。v1 的 `html-applet` 包仍按内容引用转换导入。
- 回滚：DOWN 从 Surface 的 `content_ref_json` 反序列化回旧结构；迁移前按项目流程执行 `pnpm db:backup` 整体备份。

### 阶段 6：验收与清理

- 删除旧渲染与编辑路径：`HtmlAppletFrame`、`CoursewarePropertiesModal`、`CoursewareEntrySelectorModal`、白板 `html-applet` 渲染 / 属性分支、调色板项、拖放默认数据、全屏旧分支与学案旧回退。
- 课件成绩浮层迁出为 `CoursewareScoresOverlay`，由 `html_courseware` 渲染器叠加，功能不随旧组件删除而丢失。
- `whiteboard.draw` 收到 `html-applet` 时由服务端自动转成 `learning_surface`（手写 HTML 幂等落到 `system_resources`），对 AI / 旧插件透明；无来源时返回 400。
- 保留：`CoursewareHost`（Surface 渲染器依赖）、课程包 v1 导入兼容（`html-applet` 自动转换）、迁移 DOWN（回滚）。课程包 v2 原生导出 Surface。
- 作品展示改为从 Surface 读取课件引用，并保留旧 `html-applet` 兼容分支。
- 验收：白板一页多 Surface、学案活动与首页块、作业提交 / 评分 / 互评、教师预览、快照恢复、课程包往返；全量门禁、docs 构建与 audit 通过。（断网草稿尚未实现，不列入验收。）

### 阶段 7：运行时统一与读路径收口

- **7.1 模式包运行时统一**：新增前端 `mode-pack/useModePackCatalog.ts` 缓存 `GET /api/mode-packs`；`LiveClassroomView` 的 compact 判定与 `CourseManagement` 的筛选 / 徽标改用 `resolveLessonModePackDeliveryMode(mode_pack_id, delivery_mode)`，不再直读 `delivery_mode`。课程卡片徽标优先显示模式包目录的 `label`，未知或已卸载的包回落到「白板 / 学案」并给出说明。
- **7.2 作业读路径收口**：抽出 `assignment-read` 共享读取与鉴权逻辑，新增 `/api/learning-surface-assignments/*` 与 `/api/classes/:classId/learning-surface-assignments` 读端点，前端调用全部切换。旧 `GET /api/assignments*` 改为委托新逻辑并返回 `Deprecation` / `Link` 头（阶段 11.2 已下线为 410）；写端点已在阶段 2 返回 410。
- **7.3 课堂内 Surface 学习面板**：新增 `learning-surface-summary` 聚合（排除教师预览、每个学生取最新 attempt、已交 = `submitted` / `graded`、分数按满分归一），由 `GET /api/lessons/:lessonId/learning-surface-summary?classId=` 提供。教师课堂的「学生提交数据」面板顶部增加可折叠 Surface 概览：按当前环节筛选，展开时轮询，收起即停。白板 Surface 通过 `owner_id = 元素 id` 反查 `whiteboard_elements.data.segmentId`；学案活动与首页块归入本课。
- **7.4 验收**：全量门禁、docs 构建与 audit；CHANGELOG 记录三条变更。

### 阶段 9：Surface 快捷键与焦点隔离

- 新增 `src/features/learning-surface/keyboard.ts`：统一判断输入目标与 Surface 焦点范围。
- 演示文稿在 Surface 内只响应本 Surface 焦点下的 `←/→`、`PageUp/PageDown`、`Space`、`Home/End`；白板内组件保持原有全局方向键行为。
- 课件与沙箱容器可聚焦并标记 `data-surface-scope`，避免同一页多个 Surface 串键。
- 本阶段只覆盖键盘与焦点；宿主级全屏与更完整的无障碍约定留待后续。

### 阶段 10：Surface 无障碍与宿主级全屏

- `LearningSurfaceHost`：加载态 `role="status"` / `aria-live` / `aria-busy`，错误态 `role="alert"`，就绪态 `role="region"` + 标题标签。
- 渲染器空态/错误态补齐语义；课堂 `SurfaceLiveSummaryPanel` 增加 `aria-live` / `aria-busy` / `aria-controls`。
- 新增 `useSurfaceFullscreen`：宿主级全屏、`fullscreenchange` 反向同步、原生被拒时 Esc 降级退出、退出后焦点回到触发按钮。
- `LearningSurfaceHost` 提供统一全屏按钮，覆盖课件、演示文稿与沙箱；演示文稿内部全屏保留以兼容白板。

### 阶段 11：第三方模式包验收与旧读端点下线

- **11.1 第三方模式包 fixture 与验收**：新增共享 fixture（`packages/core/plugin-host/__tests__/fixtures/mode-pack-lab.ts`），
  覆盖 `mode.pack` 全字段（`segmentTypes` 含前缀类型、`prepContributionId` / `outlineContributionId` /
  `teacherWorkspaceId` / `studentWorkspaceId` / `adapterIds` / `channels`），以及对应的扩展点注册声明。
  服务端用同一 fixture 验证 manifest 校验、目录收录、能力缺失 `warnings` 与课时绑定决议；
  前端用同一 fixture 验证工作区决议、大纲贡献、环节类型自动注册 / 清理与课程徽标，
  把 `docs/tutorials/mode-pack-third-party.md` §6 的验收清单转成用例。
- **11.2 旧读端点下线**：前端已全部切到 `/api/learning-surface-assignments/*`，旧 `GET /api/assignments*`
  从「委托 + Deprecation」改为 410，并保留 `Link` 指向新路径；同步更新服务端测试与注释。
- **11.3 验收**：全量门禁、docs 构建与 audit；CHANGELOG 记录阶段 11。

### 阶段 12：第三方模式包真实安装与读路径收尾

- **12.1 示例包与打包**：新增 `packages/mode-pack-lab`（manifest 声明 `mode.pack`，`segmentTypes: ['inquiry-lab']`），
  以及 `scripts/build-mode-pack-lab.mjs`，用 esbuild + JSZip 产出可安装 ZIP。
- **12.2 真实安装验收**：新增 `server/__tests__/mode-pack-lab-plugin.test.ts`，走
  `POST /api/plugins/upload-zip-raw` 安装 → 激活 → `GET /api/mode-packs` 出现且无 `warnings`
  → 创建课时落库 `mode_pack_id` → 停用后目录移除、再次创建回落内置白板。
- **12.3 读路径收尾**：`GET /api/classes/:classId/assignments` 改为 410 + `Link`；
  修复 `scripts/stress/http-load.mjs` 仍调用旧写路径的问题。
- **12.4 验收**：全量门禁、docs 构建与 audit；CHANGELOG 记录阶段 12。

### 阶段 13：第三方模式包浏览器 E2E 与测试库回收

- **13.1 测试库回收**：`vitest.setup.ts` 增加「死进程 pid」回收 —— 只删除文件内 pid 已不存在的测试库，
  并把 24 小时清理改为逐文件容错（此前单个文件消失会中断整轮清理）。纯函数抽到
  `packages/core/db/test-db-files.ts` 并补单测，避免 `/tmp/openlearn_test_dbs` 再次堆到数 GB。
- **13.2 浏览器 E2E**：新增 `e2e/mode-pack-install.spec.ts`，用示例包走真实浏览器链路：
  API 安装并激活 → 课程管理向导出现「探究学习」→ 绑定课时的课程卡显示包徽标 →
  停用插件后徽标回落白板，并清理安装物与课时。
- **13.3 验收**：全量门禁、docs 构建与 audit；CHANGELOG 记录阶段 13。

---

## 10. 并行 P0：课堂运行时统一 `mode_pack_id`

`LearningSurface` 的工作区放置依赖模式包决议。阶段 6 之前课堂运行时有多处直接读取 `delivery_mode`：

- `LiveClassroomView` 顶栏/中栏 compact
- `TimelineRail` 新建环节默认类型
- `CourseManagement` 筛选与徽标
- `ModePackPrepShell` 的备课面

统一口径为：

```text
lesson.mode_pack_id → lesson.delivery_mode → whiteboard
```

阶段 7.1 已收口：`LiveClassroomView` 与 `CourseManagement` 改走 `resolveLessonModePackDeliveryMode`，
课程徽标优先显示 `/api/mode-packs` 目录里的包名（前端缓存见 `mode-pack/useModePackCatalog.ts`）；
`TimelineRail` 与 `StudentLessonView` 此前已通过解析后的活动模式决议。`delivery_mode` 仅作为
无法解析模式包时的兼容回落。

---

## 11. 已确认决策

| 维度            | 结论                                       |
| --------------- | ------------------------------------------ |
| 第一职责        | 统一宿主 + Provider                        |
| Provider 开放度 | 内置 + 插件注册                            |
| 数据形态        | 引用优先 + 轻配置                          |
| 学案粒度        | 每个 `lesson_activities` 活动最多一个      |
| 状态归属        | 新建统一状态表                             |
| 状态粒度        | 学生 × Surface × 尝试                      |
| 作业接入        | 先迁作业域，再上作业渲染器                 |
| 迁移范围        | 提交、文件、版本、互评、量规全部迁移       |
| API 策略        | 新 API 逐步替换旧 API                      |
| 白板落点        | 新元素 `learning_surface`，一页多个        |
| 学案落点        | `lesson_activities.surface_id`             |
| 执行形态        | `inline` + `sandbox`                       |
| 事件协议        | 标准事件集                                 |
| 插件声明        | manifest `contributes['learning.surface']` |
| 存量数据        | 一次性迁移                                 |
| 迁移方式        | 备份 + 单事务                              |
| 删除策略        | 软删 Surface、保留 attempt                 |
| 尝试次数        | 默认不限，可配置                           |
| 教师预览        | `is_preview=1`，不入统计                   |
| 评分            | 自动分 + 教师覆盖                          |

---

## 12. 待定事项

- 作业明细表清单与逐表迁移顺序（阶段 0 产出）。
- 匿名互评已接入 attempt；小组作业与 Surface attempt 的映射方式仍未定。
- 无障碍与全屏：快捷键 / 焦点隔离（9.1）与宿主级全屏、加载/错误态 aria（阶段 10）已覆盖核心范围。
- 第三方模式包：阶段 11.1 用共享 fixture 覆盖声明 / 目录 / 工作区 / 大纲 / 环节类型链路；阶段 12 用示例包覆盖 ZIP 安装 → 激活 → 目录 → 课时绑定；阶段 13.2 增加浏览器 E2E（向导 → 课时徽标 → 停用回落）。
- 课程级（`courses`）内容复用的优先级与时机。
