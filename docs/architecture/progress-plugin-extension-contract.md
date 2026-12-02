# Progress Extension Contract（进度链路插件扩展契约）

> **状态：已落地（P0–P5）**
>
> - **事件契约（P0/P1/P3）**：`activity.progress_updated` / `student.progress_updated` 带统一信封；
>   socket 面已收敛（活动进度只投课节教师 + 班主任房间；课节进度收敛为本人 + 教师/班主任）；
>   进度事件按 `dedupeKey` 做 1 秒窗口合并，单条载荷 > 8 KB 拒绝并告警。
> - **只读服务（P2）**：`IProgressReadService`（`ctx.services.progressRead`）+ `progress:read` 能力，
>   `revision` 为持久化列（迁移 `087_progress_revision.sql`），写入路径与事件共用同一版本号。
> - **订阅门禁（P3）**：manifest 支持 `subscribes` 白名单；未声明（或未声明 `progress:read`）时订阅
>   进度事件返回 `PROGRESS_SUBSCRIPTION_DENIED`；单插件进度事件回调 ≤ 50 次/秒，超限丢弃并告警。
> - **槽位 props（P4）**：`xuean.activity.teacher` / `classroom.outline.page_action` /
>   `student.segment.badge` 三个既有槽位补齐可空进度 props（见 §7），不新增槽位。
> - **attempt 粒度（P5）**：`IProgressReadService.listLessonAttempts` 开放
>   `courseware_attempt` / `learning_surface_attempts` 的**聚合量与最新一次**
>   （逐次记录与答题正文仍不开放），教师预览在第 5 步显式排除。
> - **仍未落地**：§4.5 的**写库侧**去抖（当前每次上报都落库并各自取版本号，只在事件侧合并）。
>
> 本文定义第三方插件在「学生课堂进度采集 → 教师端同步」链路上可用的扩展能力。
> 已落地部分与实现不一致时以代码为准；`packages/core/di/interfaces.ts`、
> `packages/core/capability/catalog.ts`、`packages/core/plugin-host/progress-event-policy.ts`、
> `docs/plugin/extension-registry.md` 需与本文保持同步。

## 1. 范围

本契约覆盖以下进度来源（现状见 [xuean-activities](xuean-activities.md)、
[classroom-runtime](classroom-runtime.md)）：

| 来源                              | 存储                        | 现状传输               |
| --------------------------------- | --------------------------- | ---------------------- |
| 课节级进度（学生自报 + 教师验证） | `student_lesson_progress`   | 内核事件 → socket 推送 |
| 学案活动进度                      | `activity_progress`         | 仅拉取                 |
| 课件 attempt                      | `courseware_attempt`        | 失效通知 + 轮询        |
| LearningSurface attempt           | `learning_surface_attempts` | 拉取（20s 轮询）       |
| 教学环节访问                      | `segment_visits`            | 拉取                   |

**非目标（Backlog）**：插件写入宿主进度真值、环节级（`segment_visits`）对外契约、
跨校进度同步、replay 补投队列。

## 2. 设计原则

1. **宿主唯一真值**：进度只由两个来源产生——学生自报（展示用）与教师验证（成绩用）。
   插件的进度数据不得反写宿主进度表。
2. **只读优先**：本期只开放「订阅变更」与「读取视图」，写入继续走既有
   `SubmissionAdapter` 出口。
3. **推送必带回拉**：事件是通知，状态以只读服务拉取为准；事件不承诺逐次必达。
4. **字段由宿主裁剪**：插件不声明要哪些字段，避免演进成第二套权限系统。
5. **默认拒绝**：未在 manifest 声明能力/订阅的插件，调用即 403，不静默放行。

## 3. 能力面总览

| 能力         | 形态                                | 门禁                                | 面向角色                             |
| ------------ | ----------------------------------- | ----------------------------------- | ------------------------------------ |
| 进度变更通知 | 内核事件订阅                        | `progress:read` + `subscribes` 声明 | 全部已激活插件                       |
| 进度只读视图 | 宿主只读服务 `IProgressReadService` | `progress:read`                     | 教师上下文给逐生，学生上下文只给本人 |
| 进度展示位   | 既有扩展槽 props 增量               | 槽位原有 `rolesAllowed`             | 教师/学生                            |

## 4. 事件契约

### 4.1 事件清单

| 事件类型                    | 状态     | 说明                                                            |
| --------------------------- | -------- | --------------------------------------------------------------- |
| `activity.progress_updated` | **新增** | 学案活动进度自报或批阅后发布                                    |
| `student.progress_updated`  | **收敛** | 课节级进度；投递面由「课节 + 班级」收敛为「本人 + 教师/班主任」 |
| `activity.completed`        | 保持     | 仍只在教师批阅时发布，语义不变                                  |
| 环节级事件                  | 不开放   | `segment_visits` 语义未稳定，读取时派生，暂不进入契约           |

不引入 `kind` 字段的大而全 `progress.updated`；按域订阅，避免 handler 内做 switch。

### 4.2 统一信封

所有进度事件共享以下字段：

| 字段         | 类型             | 必填 | 说明                                   |
| ------------ | ---------------- | ---- | -------------------------------------- |
| `lessonId`   | `string`         | 是   | 课节 ID，同时作为 `correlationId`      |
| `classId`    | `string \| null` | 否   | 能解析到班级时必填                     |
| `studentId`  | `string`         | 是   | 进度归属学生（学生自报亦由宿主派生）   |
| `source`     | `string`         | 是   | 发布方，插件发布时强制为 `plugin:<id>` |
| `revision`   | `number`         | 是   | 服务端单调递增版本号，用于丢弃乱序旧值 |
| `dedupeKey`  | `string`         | 是   | `lessonId:studentId:kind:subjectId`    |
| `occurredAt` | `number`         | 是   | 写入时刻（毫秒）                       |

### 4.3 载荷

```ts
interface ActivityProgressUpdatedEvent {
  type: 'activity.progress_updated';
  kind: 'activity';
  /** `xuean:<activityId>`，与 activity-contract 的命名空间一致 */
  subjectId: string;
  status: 'not_started' | 'in_progress' | 'submitted' | 'graded';
  progressPercent: number; // 0–100，服务端已钳制
  verified: boolean;
  actorRole: 'student' | 'teacher' | 'administrator';
  // + 统一信封字段
}

interface StudentProgressUpdatedEvent {
  type: 'student.progress_updated';
  kind: 'lesson';
  subjectId: string; // = lessonId
  progressPercent: number;
  completed: boolean;
  verified: boolean;
  // + 统一信封字段
}
```

**不携带**：提交正文（`submission_json`）、自评分、其他学生明细。需要内容的插件通过
只读服务按 `revision` 增量拉取。

### 4.4 投递面

| 面                                 | 范围                       | 说明                                                                                             |
| ---------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------ |
| 内核事件总线                       | 全部已激活插件             | 无角色过滤；订阅需 `progress:read` 且 manifest 声明 `subscribes`                                 |
| socket `activity-progress-updated` | 课节教师房间 + 班主任房间  | 房间为 `lesson-staff-<lessonId>`，只由服务端把教师 socket 加入；**学生端不进该房间，也就收不到** |
| socket `student-progress-updated`  | 本人房间 + 教师/班主任房间 | 收敛后同班学生不再收到                                                                           |

### 4.5 合并与节流

- 写库侧按 `(lessonId, studentId, kind, subjectId)` 做 **1 秒窗口去抖**，只保留最后值。
  **（未落地：当前每次上报都落库并各自取版本号；只在事件侧合并。写库侧去抖属于吞吐优化，
  落地前需先解决「进程在窗口内崩溃会丢最后一次上报」的问题。）**
- 事件侧按同一键在 1 秒窗口内合并为一条，`revision` 取窗口内最大者；窗口内乱序到达时
  保留**版本号最大**的载荷（不是「最后到达」），避免旧状态挂上新 `revision`。
- 对插件承诺的是**最终一致**，不是逐次必达；顺序由 `revision` 决定。

### 4.6 配额

| 限制           | 阈值         | 超限行为                               |
| -------------- | ------------ | -------------------------------------- |
| 单事件载荷     | ≤ 8 KB       | 发布方截断前先拒绝，记录告警           |
| 单插件回调频率 | ≤ 50 次/秒   | 丢弃后续事件并告警，不影响宿主写路径   |
| 单次回调超时   | 沿用总线默认 | 该插件本次回调判失败，不影响其他订阅者 |

## 5. 只读服务契约

### 5.1 接口

```ts
export interface IProgressReadService {
  /** 教师/管理员：课节下逐生进度（与教师端面板同一口径） */
  listLessonProgress(input: {
    lessonId: string;
    classId?: string | null;
    /** 只返回该版本之后变化的行，用于事件后的增量对账 */
    sinceRevision?: number;
  }): Promise<LessonProgressView[]>;

  /** 教师/管理员：某活动的活动级明细 */
  listActivityProgress(input: {
    lessonId: string;
    activityId: string;
    classId?: string | null;
    sinceRevision?: number;
  }): Promise<ActivityProgressView[]>;

  /** 任意登录角色：本人进度（学生上下文只允许此方法） */
  getMyProgress(input: { lessonId: string }): Promise<MyProgressView>;

  /** 教师/管理员：某课节的 attempt 聚合（逐生一行，只给聚合量与最新一次） */
  listLessonAttempts(input: { lessonId: string; classId?: string | null }): Promise<AttemptProgressView[]>;
}
```

### 5.2 视图类型

```ts
interface LessonProgressView {
  studentId: string;
  lessonId: string;
  progressPercent: number; // 学生自报展示值
  completed: boolean;
  verified: boolean; // 是否为教师验证值
  verifiedProgressPercent: number | null;
  lastActivityAt: number | null;
  revision: number;
}

interface ActivityProgressView {
  activityId: string; // `xuean:<id>`
  lessonId: string;
  studentId: string;
  status: string;
  progressPercent: number;
  verified: boolean;
  score: number | null;
  gradedAt: number | null;
  lastActivityAt: number | null;
  revision: number;
}

interface MyProgressView {
  lessonId: string;
  progressPercent: number;
  completed: boolean;
  activities: Array<{
    activityId: string;
    status: string;
    progressPercent: number;
    verified: boolean;
    score: number | null;
  }>;
}

interface AttemptProgressView {
  lessonId: string;
  studentId: string;
  coursewareAttempts: number; // 排除 teacher / guest 等哨兵身份
  surfaceAttempts: number; // 排除 is_preview = 1
  totalAttempts: number;
  latestSource: 'courseware' | 'learning_surface' | null;
  latestAttemptId: string | null;
  latestStatus: string | null;
  latestScore: number | null; // 只有 Surface 带分
  latestMaxScore: number | null;
  latestAt: number | null;
  bestScore: number | null; // 两表取大者
}
```

### 5.3 可见性与鉴权

- `viewer` **由宿主从会话派生**，插件不得传入或覆盖 `studentId`。
- 学生上下文调用 `listLessonProgress` / `listActivityProgress` 一律
  `403 PROGRESS_READ_FORBIDDEN`，不返回“空数组”以免被当作探测手段。
- 教师上下文需通过 `class-staff` 等同口径校验（课节归属或班级归属）。
- 传 `classId` 时还要校验**该班归属**：同一课节常被多个班共用，只按 `classId` 过滤会让
  教师读到别人班级的逐生进度。
- 只返回 `visible = 1` 且已到 `release_at` 的活动，与学案学生端口径一致。
- 教师预览（`is_preview = 1`）不计入任何统计视图。课节 / 活动两张进度表本身没有预览行，
  天然被排除；attempt 粒度（`listLessonAttempts`）在 SQL 层显式排除 `is_preview = 1`
  与课件侧的 `teacher` / `guest` 占位身份，见 §5.4。

### 5.4 粒度

| 粒度                                                          | 本期   | 说明                                                                         |
| ------------------------------------------------------------- | ------ | ---------------------------------------------------------------------------- |
| 课节（`student_lesson_progress`）                             | 开放   | 百分比 + 完成态 + 验证态                                                     |
| 学案活动（`activity_progress`）                               | 开放   | 状态 + 百分比 + 得分                                                         |
| attempt（`courseware_attempt` / `learning_surface_attempts`） | 开放   | 只给聚合量（次数 / 最高分）+ 最新一次（来源 / 状态 / 得分 / 时刻），不含正文 |
| 环节（`segment_visits`）                                      | 不开放 | `completed_segments` 无独立生产方                                            |

attempt 粒度的实现口径（`listLessonAttempts`）：

- **权威来源是 `learning_surface_attempts`**：与成绩链路一致（!94 起 Surface attempt 是
  作答与分数的单一真源，!96 起课件自动提交默认关闭，`courseware_attempt` 只有显式提交才会产生）。
- **同一份作答只计一次**：迁移 085 用 `learning_surface_attempts.courseware_attempt_id` 显式关联，
  已关联的课件作答归 Surface，**不再计入** `coursewareAttempts`、**也不参与**「最新一次」竞选——
  否则同一次作答会被两张表各算一遍（`totalAttempts` 翻倍），且课件侧的 `finished_at` 可能晚于
  Surface 的 `submitted_at`，把最新一次从权威来源顶回 legacy。
  `coursewareAttempts` 的语义因此是「**未关联的 legacy 残留**」（历史数据 / 未接 Surface 的旧课件）。
- **逐生一行，不返回逐次记录**：`bestScore` 取 Surface 权威分 ∪ legacy 课件分的大者；
  Surface 侧得分统一用 `COALESCE(score, auto_score)`（与 `auto-record-score` 的
  `loadSurfaceScoreOverride` 同口径），legacy 课件侧取 `submission_result.score`。
  不返回 `state_json` / 提交正文。
- **课节 ↔ 课件需要反查**：`courseware_attempt` 没有 `lesson_id`，宿主按
  「Surface 引用（`learning_surfaces.content_ref_json`）+ 旧 `html-applet` 元素 +
  学案首页块」三处 uuid 收口（与 `auto-record-score` 的补录口径一致），
  因此跨课节串分的旧缺陷不会复现在读取侧。
- **预览显式排除**：课件侧排除 `student_id IN ('guest','teacher','teacher_preview','')`，
  Surface 侧排除 `is_preview = 1`。教师预览既不计次数，也不参与「最新一次」。
- **旧库降级**：若 `learning_surface_attempts` 还没有 `courseware_attempt_id`（未跑 085）
  或还没有 `auto_score`（未跑 072），宿主按列存在性降级——关联列缺失时退回「两表各算一次」
  （宁可多算也不静默丢数据），列不存在时不再硬拼 SQL（否则报错会被吞成「Surface 数据整段消失」）。
- **不提供 `sinceRevision`**：两张 attempt 表没有 `revision` 列，本期不做增量游标；
  插件按需轮询即可（attempt 数据量按课节收敛，且事件侧仍只有失效通知）。

### 5.5 补偿语义

- 事件丢失后，插件用 `sinceRevision` 拉取增量；宿主保证 `revision` 单调。
- `revision` 是**持久化列**（`student_lesson_progress.revision` / `activity_progress.revision`）：
  写入路径在同一次写库里取一个版本号，同时写进行与事件，因此「事件 `revision` == 快照 `revision`」。
  默认 `0` 表示该行由旧版本写入、未登记版本，按 `sinceRevision` 过滤时视为最旧。
- 不提供 replay 队列、不提供游标补投：进度是状态而非消息，补状态天然幂等。
- 插件必须容忍“同一 revision 重复返回”。

## 6. 写入边界

| 表                               | 插件可写                                  | 说明                                    |
| -------------------------------- | ----------------------------------------- | --------------------------------------- |
| `student_lesson_progress`        | ❌                                        | 宿主与教师写入                          |
| `activity_progress`              | ❌                                        | 学生自报 / 教师批阅                     |
| 成绩（`assignment_submissions`） | ✅ 仅经 `SubmissionAggregator.writeGrade` | 归属二次校验 + 审计 + `afterGrade` 回调 |
| 插件自定义表                     | ✅                                        | 与宿主进度隔离                          |

插件如需把自己的完成度计入成绩，必须注册 `SubmissionAdapter` 并把数据投影为
`NormalizedSubmission`，不得直接改宿主进度表。

## 7. 槽位 props 增量（不新增槽位）

| 槽位                            | 新增 props                                                           | 说明                                    |
| ------------------------------- | -------------------------------------------------------------------- | --------------------------------------- |
| `xuean.activity.teacher`        | `progress?: ActivityProgressView[]`、`revision?: number`             | 教师展开活动时的逐生明细 + 最大版本号   |
| `classroom.outline.page_action` | `segmentProgress?: { segmentId; completed; total; percent } \| null` | 该页所在环节的班级完成度（教师视角）    |
| `student.segment.badge`         | `progressPercent?: number`                                           | 学生本人课节进度（白板壳 / 学案壳一致） |

槽位原有 `rolesAllowed` 语义不变；新增字段一律可空，避免存量插件渲染崩溃。

几点实现口径：

- `xuean.activity.teacher` 的 `progress` 与只读服务 `listActivityProgress` **同构**
  （前端另有镜像类型 `ActivityProgressSlotView`，插件包不直接依赖 core 的 DI 类型）。
  宿主已为未上报学生补 `status: 'not_started'` 的空行，插件不必自己对齐班级名单；
  `revision` 取该活动的最大版本号，用于跳过重复渲染。
- `classroom.outline.page_action` **不再计划注入单生 `LessonProgressView`**：课堂大纲是教师侧
  唯一渲染点，没有「当前学生」上下文，注入单生视图只能恒为 `undefined`。改为注入环节级
  班级完成度（`completed / total / percent`，取自 `student_lesson_progress.completed_segments`），
  页行角标才有真实语义；需要逐生明细的插件走 `progressRead.listLessonProgress`。
  班级进度尚未拉取时传 `null`（不是 `undefined`），插件可据此区分「无数据」与「宿主未开启」。
- `student.segment.badge` 的 `progressPercent` 取学生端本地进度（与页内进度条同源，
  即 `student_lesson_progress.progress_percent`），白板壳与学案壳两处渲染点一致。

## 8. 能力与 manifest 声明

```json
{
  "id": "ext-progress-dashboard",
  "capabilities": ["progress:read", "lesson:read"],
  "subscribes": ["activity.progress_updated", "student.progress_updated"]
}
```

- `progress:read` 为**新增**能力，与 `lesson:read` 分离：能读课节内容 ≠ 能读全班逐生进度。
- `subscribes` 只对进度/成绩类事件生效（当前为 `activity.progress_updated` /
  `student.progress_updated`）：必须**同时**声明 `progress:read` 与对应事件名，否则
  `eventBus.subscribe` 直接拒绝，`error.code === 'PROGRESS_SUBSCRIPTION_DENIED'`
  （`reason` 区分 `missing-capability` / `not-declared`）。拒绝发生在注册进总线之前，
  不会出现「订阅成功但永远收不到」的静默失败。其它事件不受影响。
- 配额（已落地）：单条进度事件载荷 ≤ 8 KB（超出拒绝并告警，不进入总线）；
  单插件进度事件回调 ≤ 50 次/秒（超出丢弃后续事件并按秒告警一次）；单次回调超时沿用
  事件总线默认预算，超时只判该插件本次失败，不影响其它订阅者。
- 学生上下文不需要 `progress:read` 即可调用 `getMyProgress`。

## 9. 幂等与去重

- `dedupeKey = lessonId:studentId:kind:subjectId`，同一键的新事件覆盖旧事件。
- `revision` 单调递增（时间戳 + 同毫秒序号）；`revision` 小于已处理值的直接丢弃。
- 合并窗口（1 秒，从首条到达开始计时）内同一 `dedupeKey` 只产生一条事件：
  保留版本号最大的载荷，`revision` 取窗口内最大者；插件必须容忍同一 `revision` 重复投递。

## 10. 门禁与文档同步清单

落地时必须同步（缺一即视为契约不完整）：

| #   | 项                                                                                         | 状态                                 |
| --- | ------------------------------------------------------------------------------------------ | ------------------------------------ |
| 1   | `packages/core/capability/catalog.ts`：新增 `progress:read`                                | ✅ P2                                |
| 2   | `packages/core/di/interfaces.ts` + SDK：`IProgressReadService` 与 Token 进 SDK（只增不改） | ✅ P2                                |
| 3   | `sdk-drift-baseline.json`：用 `scripts/sdk-drift-baseline.mts` 重生成快照                  | ✅ P2                                |
| 4   | `docs/plugin/extension-registry.md`：注册表总索引                                          | — 只读服务，不注册注册表，无需登记   |
| 5   | `docs/api/di-tokens.md`：新 Token                                                          | ✅ P2                                |
| 6   | `docs/plugin/plugin-manifest-spec.md`：`capabilities` 取值与 `subscribes` 字段             | ✅ P2 能力值；✅ P3 `subscribes`     |
| 7   | `docs/architecture/xuean-activities.md`、`docs/reference/classroom-flow-server.md`         | ✅ P2/P3（`revision`、合并与投递面） |
| 8   | `CHANGELOG.md` 的 `## [Unreleased]`                                                        | ✅ P2/P3                             |
| 9   | `packages/core/plugin-host/progress-event-policy.ts`：订阅白名单 + 回调配额                | ✅ P3                                |
| 10  | `server/progress-event-coalescer.ts`：1 秒窗口合并                                         | ✅ P3                                |
| 11  | `src/plugin-host/types.ts` + 三个渲染点：§7 槽位 props 增量                                | ✅ P4                                |
| 12  | `docs/reference/plugin-ui-extension-slots.md`：三个槽位的 props 说明同步                   | ✅ P4                                |
| 13  | `packages/core/di/progress-read-service.ts`：`listLessonAttempts`（attempt 聚合）          | ✅ P5                                |

验证命令：

```bash
bash audit-tools/run.sh
pnpm vitest run packages/plugin-sdk/__tests__/sdk-drift-parity.test.ts
pnpm vitest run server/__tests__/socket-event-scope.test.ts
pnpm lint:strict
```

## 11. 版本与兼容

- SDK 走 **minor** 版本（新增接口与能力，无签名破坏）；平台侧累积在 `## [Unreleased]`。
- `progress:read` **默认拒绝**属于行为变更：存量插件不补声明即 403，需在 CHANGELOG
  的 Breaking/Behavior 小节写明迁移方式。
- `student.progress_updated` 的投递面收敛同样属于行为变更：依赖“同学进度”的插件
  必须改用 `listLessonProgress` 并在教师角色下使用。

## 12. 验收清单

- [x] 学生提交学案活动后，教师侧 `ProgressPanel` 在 2 秒内自动刷新。
      → 覆盖：`src/features/teacher/xuean/__tests__/ProgressPanel.test.tsx`（socket 订阅 + 300ms 防抖静默刷新）、
      `src/hooks/__tests__/useLessonProgressReconciliation.test.tsx`（15s 兜底对账、隐藏暂停、回前台补拉）、
      `server/__tests__/progress-realtime.test.ts`（投递面：只有课节教师房间与班主任收得到）。
- [x] 学生拖动进度滑块连续 10 次，插件只收到合并后的最后一条事件。
      → 覆盖：`server/__tests__/progress-event-coalesce.test.ts`（1 秒窗口内按 `dedupeKey` 合并、保留最大 `revision`）。
- [x] 未声明 `subscribes` 的插件订阅进度事件返回 `PROGRESS_SUBSCRIPTION_DENIED`。
      → 覆盖：`packages/core/plugin-host/__tests__/progress-event-policy.test.ts`（`missing-capability` / `not-declared` 两种 `reason`）。
- [x] 学生上下文调用 `listLessonProgress` 返回 403，且不泄露活动是否存在。
      → 覆盖：`packages/core/di/__tests__/progress-read-service.test.ts`（学生调 `list*` 抛 `PROGRESS_READ_FORBIDDEN`、不可见课节与不存在的课节返回同一错误）。
- [x] 事件乱序投递时，插件按 `revision` 丢弃旧值，最终状态与只读服务一致。
      → 覆盖：`server/__tests__/progress-event-coalesce.test.ts`（窗口内取最大 `revision`）+ `progress-read-service.test.ts` 的 `sinceRevision` 增量用例。
- [x] `bash audit-tools/run.sh` 与 SDK 漂移门禁全绿。
      → 覆盖：`bash audit-tools/run.sh`（drift 0）、`packages/plugin-sdk/__tests__/sdk-drift-parity.test.ts`。

> 复核口径：以上 6 条均为代码级自动化覆盖，不含人工浏览器验证；教师 / 学生端的实际刷新时延
> 受网络与 socket 重连影响，若需实机取证应在发版前的验收环境补测一次。
