# Progress Extension Contract（进度链路插件扩展契约）

> **状态：提案（Draft，尚未实现）**
> 本文定义第三方插件在「学生课堂进度采集 → 教师端同步」链路上可用的扩展能力。
> 代码落地前，本文与实现不一致属于预期；一旦落地，本文为唯一真源，需与
> `packages/core/di/interfaces.ts`、`packages/core/capability/catalog.ts`、
> `docs/plugin/extension-registry.md` 保持同步。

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
- 事件侧按同一键在 1 秒窗口内合并为一条，`revision` 取窗口内最大者。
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
```

### 5.3 可见性与鉴权

- `viewer` **由宿主从会话派生**，插件不得传入或覆盖 `studentId`。
- 学生上下文调用 `listLessonProgress` / `listActivityProgress` 一律
  `403 PROGRESS_READ_FORBIDDEN`，不返回“空数组”以免被当作探测手段。
- 教师上下文需通过 `class-staff` 等同口径校验（课节归属或班级归属）。
- 只返回 `visible = 1` 且已到 `release_at` 的活动，与学案学生端口径一致。
- 教师预览（`is_preview = 1`）不计入任何统计视图。

### 5.4 粒度

| 粒度                                                          | 本期       | 说明                              |
| ------------------------------------------------------------- | ---------- | --------------------------------- |
| 课节（`student_lesson_progress`）                             | 开放       | 百分比 + 完成态 + 验证态          |
| 学案活动（`activity_progress`）                               | 开放       | 状态 + 百分比 + 得分              |
| attempt（`courseware_attempt` / `learning_surface_attempts`） | 开放       | 仅聚合量与最新一次                |
| 环节（`segment_visits`）                                      | **不开放** | `completed_segments` 无独立生产方 |

### 5.5 补偿语义

- 事件丢失后，插件用 `sinceRevision` 拉取增量；宿主保证 `revision` 单调。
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

| 槽位                            | 新增 props                                             | 说明                     |
| ------------------------------- | ------------------------------------------------------ | ------------------------ |
| `xuean.activity.teacher`        | `progress: ActivityProgressView[]`、`revision: number` | 教师展开活动时的实时明细 |
| `classroom.outline.page_action` | `lessonProgress?: LessonProgressView`                  | 大纲/页列表上的进度角标  |
| `student.segment.badge`         | `progressPercent?: number`                             | 学生端环节徽标           |

槽位原有 `rolesAllowed` 语义不变；新增字段一律可空，避免存量插件渲染崩溃。

## 8. 能力与 manifest 声明

```jsonc
{
  "id": "ext-progress-dashboard",
  "capabilities": ["progress:read", "lesson:read"],
  "subscribes": ["activity.progress_updated", "student.progress_updated"],
}
```

- `progress:read` 为**新增**能力，与 `lesson:read` 分离：能读课节内容 ≠ 能读全班逐生进度。
- `subscribes` 只对进度/成绩类事件生效；未声明的订阅返回
  `PROGRESS_SUBSCRIPTION_DENIED`，不影响其他事件订阅。
- 学生上下文不需要 `progress:read` 即可调用 `getMyProgress`。

## 9. 幂等与去重

- `dedupeKey = lessonId:studentId:kind:subjectId`，同一键的新事件覆盖旧事件。
- `revision` 单调递增（时间戳 + 同毫秒序号）；`revision` 小于已处理值的直接丢弃。
- 合并窗口内到达的多条上报，只有最后一条产生事件。

## 10. 门禁与文档同步清单

落地时必须同步（缺一即视为契约不完整）：

1. `packages/core/capability/catalog.ts`：新增 `progress:read`。
2. `packages/core/di/interfaces.ts` + `packages/plugin-sdk/generate-dts.mjs`：
   `IProgressReadService` 与 Token 进入 SDK；**只增不改**既有签名。
3. `packages/plugin-sdk/__tests__/fixtures/sdk-drift-baseline.json`：
   用 `scripts/sdk-drift-baseline.mts` 重生成快照。
4. `docs/plugin/extension-registry.md`：注册表总索引。
5. `docs/api/di-tokens.md`：新 Token。
6. `docs/plugin/plugin-manifest-spec.md`：`capabilities` 取值与 `subscribes` 字段。
7. `docs/architecture/xuean-activities.md`、`docs/reference/classroom-flow-server.md`：链路与事件表。
8. `CHANGELOG.md` 的 `## [Unreleased]`。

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

- [ ] 学生提交学案活动后，教师侧 `ProgressPanel` 在 2 秒内自动刷新。
- [ ] 学生拖动进度滑块连续 10 次，插件只收到合并后的最后一条事件。
- [ ] 未声明 `subscribes` 的插件订阅进度事件返回 `PROGRESS_SUBSCRIPTION_DENIED`。
- [ ] 学生上下文调用 `listLessonProgress` 返回 403，且不泄露活动是否存在。
- [ ] 事件乱序投递时，插件按 `revision` 丢弃旧值，最终状态与只读服务一致。
- [ ] `bash audit-tools/run.sh` 与 SDK 漂移门禁全绿。
