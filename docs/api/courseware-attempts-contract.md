# Courseware Attempts API Contract

<!-- doc-version: sdk=3.8.0 -->

> 本文档汇总 **互动课件 (courseware) / 学生作答 (attempt) / 成绩提交流水** 的全部 HTTP 端点契约快照。
>
> 目的：把服务端实现 `server/routes/courseware.ts` 与 LMS Bridge SDK（前端 iframe 内）实际期望的请求/响应形态做一次**唯一可信**记录，方便前后端协作、契约测试回归、以及新人 onboarding。
>
> ⚠️ 这份快照是 **从 `server/routes/courseware.ts`、`packages/plugins/builtin.ts` 的 `courseware.submit_attempt` handler、以及 e2e 测试 `server/__tests__/courseware-e2e-flow.test.ts` 逐字提取**。代码与本表不一致时以代码为准；但**请同时把代码改回文档**——契约漂移是隐患。

---

## 0. 通用约定

- **Content-Type**: 所有 `POST`/`PUT`/`PATCH` 请求统一使用 `application/json; charset=utf-8`
- **鉴权**:
  - 声明式角色门禁由 `requireAuth(...)` 中间件完成，形态为 `requireAuth()`（任意登录角色）或 `requireAuth('teacher', 'administrator')`（仅教师/管理员）
  - `/log`、`/submit` 走内联的会话 + 所属权校验：非教师/管理员会话必须满足 `session.userId === courseware_attempt.student_id`，否则 403
  - `GET /api/courseware/attempts` 是**成绩榜**端点，`requireAuth()` 即可访问（见 §4 的角色字段脱敏），并非教师专属
  - `GET /api/courseware/:id` 是课件 HTML 直出端点，**不能**用 `requireAuth()`：沙箱 iframe 不携带会话 cookie，改用父页面铸造的短时 HMAC token（`?ct=`，见 §11.6）
- **状态码**: 400（参数缺失/格式错误）、401（未登录/令牌无效）、403（越权）、404（资源不存在）、413（inline HTML 超限）、422（业务前置条件不满足，promote / mark-absent）、500（内部错误）
- **Socket.IO 事件**: 课件相关操作发布内核事件 `courseware.attempt_updated`，由 `server/event-routing.ts` 路由表投递为 socket 事件 `courseware-attempt-updated`；作业晋升后同理发布 `student.progress_updated` → socket `student-progress-updated`

---

## 1. 表格：端点速览

`server/routes/courseware.ts` 中 `registerCoursewareRoutes` 注册的全部端点（按注册顺序）：

| 方法   | 路径                                           | 角色                   | 用途                                                    |
| ------ | ---------------------------------------------- | ---------------------- | ------------------------------------------------------- |
| POST   | `/api/courseware/upload`                       | 教师/管理员            | 上传课件（base64）→ 落 VFS（可带导入期策略，见 §11.12） |
| POST   | `/api/courseware/confirm`                      | 教师/管理员            | 上传后登记 `courseware` 行（可带导入期策略）            |
| GET    | `/api/courseware`                              | 任意登录               | 课件列表（**无 `/list` 后缀**）                         |
| GET    | `/api/courseware/duplicates`                   | 任意登录               | 疑似重复课件汇总（只做建议，不合并）                    |
| PATCH  | `/api/courseware/:id/policy`                   | 管理员                 | 单条课件策略（自动提交 / 网络范围）                     |
| POST   | `/api/courseware/policies/batch`               | 管理员                 | 批量策略操作（全有或全无，见 §11.11）                   |
| DELETE | `/api/courseware/:id`                          | 教师/管理员            | 删除课件（**不是 POST**）                               |
| POST   | `/api/courseware/attempts/:attemptId/log`      | 学生/教师              | 学生答题过程事件流                                      |
| POST   | `/api/courseware/attempts/:attemptId/submit`   | 学生/教师              | 学生最终提交分数                                        |
| POST   | `/api/courseware/attempts/:attemptId/adopt`    | 任意登录               | 把无主 attempt 认领到当前学生名下                       |
| GET    | `/api/courseware/attempts`                     | 任意登录               | 成绩榜（分页信封 + 角色脱敏，见 §4）                    |
| GET    | `/api/courseware/scores/view`                  | 任意登录（学生仅本人） | 课件成绩统一只读视图（attempt + Surface）               |
| GET    | `/api/courseware/attempts/:attemptId/raw`      | 本人/教师              | 拉取 attempt 的原始事件流                               |
| GET    | `/api/courseware/attempts/:attemptId/progress` | 本人/教师              | 拉取 attempt 当前成绩快照                               |
| POST   | `/api/courseware/attempts/mark-absent`         | 教师/管理员            | 教师标记缺考                                            |
| POST   | `/api/courseware/attempts/:attemptId/promote`  | 教师/管理员            | 把成绩写入作业/进度                                     |
| POST   | `/api/courseware/attempts/auto-record`         | 教师/管理员            | 按规则批量补录成绩                                      |
| GET    | `/api/courseware/:id/access-token`             | 任意登录               | 铸造绑定 attempt/user 的短时访问令牌                    |
| POST   | `/api/courseware/inline`                       | 任意登录               | 手写 HTML 课件落库（按内容 sha256 幂等）                |
| GET    | `/api/courseware/:id`                          | 持 `?ct=` 令牌         | 单课件详情（VFS 节点 → HTML）                           |

> **路由顺序陷阱**：`/api/courseware/attempts/:attemptId/promote` 等 `:attemptId` 形态的路由与 `/api/courseware/attempts/mark-absent`、`/api/courseware/attempts/auto-record` 这类**字面量**路径共存时，Express 按注册顺序匹配。新增 `/api/courseware/attempts/<字面量>` 端点时必须注册在 `attempts/:attemptId/*` 之前，否则会被当作 attemptId 吞掉。
>
> `GET /api/courseware/:id` 与 `GET /api/courseware/:id/access-token` 靠注册顺序区分（`access-token` 在前），同理不可调换。`GET /api/courseware/duplicates` 是字面量路径，必须注册在 `GET /api/courseware/:id` 之前，否则会被 `:id` 吞掉。

---

## 2. `POST /api/courseware/attempts/:attemptId/log` — 答题事件流

### 用途

学生答题过程中的实时事件上报：每答一道题、上传一段进度，都打一次 log。`extractScoreCommentCompletion()` 会自动从 payload 里抠出 `score` / `comment` / `completion`，并 UPSERT 到 `submission_result`。

### 请求

```js
// Headers
Content-Type: application/json

// Body — 注意是 { eventType, payload } 形态，不是 { type, score }
{
  "eventType": "progress",     // 必填 — 任意字符串，会原样存到 submission_raw.event_type
  "payload": {                 // 必填 — 任意 JSON 对象，会被搜索 score/comment/completion 字段
    "score": 50,               // 可选 — 原始分，按课件 raw_full_score 校验上限
    "completion": 0.5,         // 可选 — 0~1 比率；85 会按百分数折算为 0.85 后入库
    "comment": "q1 done",      // 可选
    "protocol": "scorm-12",    // 可选 — 适配器自报来源；缺省按课件包协议推导
    "data": { "q1": "B" }      // 任意扩展字段
  }
}
```

### `extractScoreCommentCompletion()` 搜索规则

实现在 `server/utils/score-extract.ts`（原为路由闭包内函数，已抽取为共享模块供路由与 e2e 测试复用）。

- 顶层键（大小写不敏感）: `score` / `grade` / `result` / `point` / `points` / `mark` / `marks` / `score_val` / `scoreval`
- 顶层键: `comment` / `feedback` / `msg` / `message` / `text` / `note` / `memo`
- 顶层键: `completion` / `progress` / `done` / `finished` / `completed` / `percentage`
- 也搜索 `payload.data` / `payload.body` 的**一层**子键，以及 `payload.url`（或 `payload.action`）`?query=` 里的同名键
- 搜索时每个键类取**第一个**命中值（`=== undefined` 判定），故遍历顺序即优先级

### 响应

```json
// 200 OK
{ "success": true }
```

### 错误

- `401 { error: "Authentication required" }` — 未登录
- `403 { error: "Forbidden: Cannot modify logs for another student" }` — 学生操作他人 attempt
- `403 { code: "COMMAND_CAPABILITY_DENIED" }` — 权限不足（CapabilityGuard 拦截 — 提交路径要求 `student:write` capability，见 `courseware.submit_attempt`；`/log` 本身不走命令总线）

### 副作用

1. 写入 `submission_raw` 表（新行，`id` 前缀 `raw_`）；若该 attempt 已关联 Surface（`learning_surface_attempts.courseware_attempt_id`），同一事件同时镜像到 `learning_surface_events`
2. `extractScoreCommentCompletion(payload)` 提取 `score` / `comment` / `completion`
3. **原生成绩归集**：调 `aggregateAttemptScore(db, attemptId)`（`packages/plugins/courseware-score.ts`）按该课件的成绩策略算官方分；样本优先取自 `learning_surface_events`，事件中取不到分数时回退 `submission_raw`；策略由 `resolveScoreConfig` 决定，取值为 `LATEST`（默认）/ `MAX` / `AVERAGE` / `FIRST`（见 `normalizeScorePolicy` 与 `aggregateScores`）。无显式配置时保留最后一次分数的历史行为
4. 若聚合分 / comment / completion 任一存在，UPSERT `submission_result`（`id` 前缀 `res_`）；`completion` 先经 `normalizeCompletionRatio` 收敛为 0~1，`extra_json` 合并本次 `payload`、`protocol`（`official-lms` / `scorm-12` / `scorm-2004` / `xapi` / `h5p` / `watch` / `hook` 等）并附 `score_aggregation` 快照（`describeAggregation` 的输出：policy / sample_count / samples / raw_aggregate / normalized / weight_percentage / configured / aggregated_at）
5. **本路径不会把 attempt 标为已完成**：监视器 / 钩子 / 过程日志只产生样本，终态必须由 `LMS.submit` 或 SCORM 终态触发
6. `publishAttemptUpdated(attemptId, 'log')` → 内核事件 `courseware.attempt_updated` → socket `courseware-attempt-updated`
7. `kernelContainer.eventBus.publish({ type: 'courseware.event_logged', source: 'builtin.courseware', payload: { attemptId, eventType, payload } })`

### 非分数事件：`answer_detail`（逐题作答明细）

`eventType` 以 `answer_detail` 开头的事件是**逐题作答明细**，由平台原生探针 `packages/plugins/answer-detail-probe.ts` 在课件 iframe 内采集后经 `window.LMS.log('answer_detail', …)` 上报。它与普通 log 的关键差别是**不参与成绩管道**：

- 跳过 `extractScoreCommentCompletion()`；
- 跳过 `aggregateAttemptScore()` 的样本池（`packages/plugins/courseware-score.ts` 的 `samplesFromRows` 按 `isNonScoringEventType` 排除）；
- **不 UPSERT `submission_result`**（上述副作用第 2~4 条对这类事件均不生效）；
- 仍会写入 `submission_raw`（及已关联 Surface 的 `learning_surface_events`），并照常发布 `courseware.event_logged`、触发 `courseware.attempt_updated`。

这条排除是硬约束：明细载荷天然会带 `points` / `correct` / `text` 等词，若不排除，`LATEST` 策略下明细里的数字会直接改写官方成绩、明细文本会被写成评语。

#### 载荷契约 `openlearn.answer_detail.v1`

```json
{
  "eventType": "answer_detail",
  "payload": {
    "schema": "openlearn.answer_detail.v1",
    "collector": "@openlearn/plugin-builtin:answer-detail-probe",
    "items": [
      {
        "qid": "q1",
        "kind": "single",
        "response": "B",
        "label": "10",
        "stem": "二进制 1010 等于十进制多少？",
        "isCorrect": true,
        "elapsedMs": 4200,
        "seq": 3,
        "changes": 1
      }
    ]
  }
}
```

| 字段        | 类型                                | 说明                                                                                            |
| ----------- | ----------------------------------- | ----------------------------------------------------------------------------------------------- |
| `qid`       | string                              | 题号，取 `data-lms-qid` → 控件 `name` → 控件 `id`                                               |
| `kind`      | `single`/`multiple`/`select`/`text` | 由控件类型推导                                                                                  |
| `response`  | string \| string[]                  | 当前作答；多选为按 DOM 顺序排列的数组                                                           |
| `stem`      | string?                             | 题干，截断 200 字；取不到则缺省                                                                 |
| `isCorrect` | boolean \| null                     | **只在课件标注时才有值**：`data-lms-correct="true"` 标在选项上表示该选项为正确答案；否则 `null` |
| `elapsedMs` | number                              | 首次作答到本次上报的毫秒数                                                                      |
| `changes`   | number                              | 该题改答次数（首次为 1）                                                                        |
| `seq`       | number                              | 会话内单调序号                                                                                  |

**载荷键名纪律**：明细载荷**禁用** `score` / `grade` / `result` / `point` / `points` / `mark` / `marks` / `comment` / `feedback` / `msg` / `message` / `text` / `note` / `memo` / `completion` / `progress` / `done` / `finished` / `completed` / `percentage` —— 它们同时命中上述两张抽取词表。

#### 第三方插件接管

`CoursewareRuntimeScript` 支持 `kind: 'answer-probe'` + `probe.schema`，插件可注册自己的探针并按 `protocols`（如 `['scorm-2004']`）或精确 `coursewareId` 限定作用域；宿主按「作用域具体度」仲裁（精确课件 > 协议 > 全局，同层按 `priority` 升序，首个 `exclusive !== false` 者生效）。`owner` 由宿主注入为插件身份，插件无法覆盖平台自带的探针。见 `docs/architecture/whiteboard-subsystems.md` §课件运行时脚本扩展点与成绩采集。

---

## 2b. `GET /api/courseware/attempts/:attemptId/answers` — 逐题作答明细

### 用途

教师复盘 / AI 诊断用的**结构化**逐题视图。来源是 `courseware_answer_details` 表（迁移
`091_courseware_answer_details.sql`），由 `answer_detail` 事件归一而来
（`packages/plugins/courseware-answer-details.ts` 的 `normalizeAnswerDetailPayload`）。

归属校验与 `/raw` **逐字一致**（学生本人 / 任课教师 / 管理员），实现共用
`server/routes/courseware.ts` 的 `canReadAttempt()`。

### 请求

```
GET /api/courseware/attempts/:attemptId/answers
```

### 响应

```json
{
  "attemptId": "atk_...",
  "questions": [
    {
      "qid": "q1",
      "itemId": null,
      "kind": "single",
      "stem": "二进制 1010 等于十进制多少？",
      "response": "B",
      "label": "10",
      "isCorrect": true,
      "score": null,
      "maxScore": null,
      "elapsedMs": 4200,
      "changes": 1,
      "source": "probe:@openlearn/plugin-builtin:answer-detail-probe",
      "firstAt": 1730000000000,
      "lastAt": 1730000004200
    }
  ],
  "total": 3,
  "judged": 2,
  "correct": 1,
  "unknown": 1,
  "answered": 3
}
```

- `judged` / `unknown`：**三态**统计 —— `isCorrect === null` 表示课件没标注、插件也没判分，
  计入 `unknown` 而不是「错误」。
- `questions` 按 `firstAt` 升序（作答顺序），便于按学生实际作答轨迹复盘。
- 表不存在时（旧库未跑迁移 091）返回空 `questions`，不报错。
- 命令层等价入口：`courseware.get_attempt_answer_details`（`capabilityRequired: 'lesson:read'`，
  与 `/raw` 同一口径，未新增能力串），AI Agent 可直接调用。

### 插件判分（P2）

明细里的 `isCorrect` 有两种来源：

1. **课件自己标注**（`data-lms-correct` / SCORM 的 `cmi.interactions.N.result`）；
2. **插件判分命令** —— 探针规格声明 `probe.graderCommand` 后，宿主在读取时调用
   `<pluginId>.<graderCommand>`（入参 `{ attemptId, items }`，返回
   `{ items: [{ qid, isCorrect?, score?, maxScore? }] }`），把判定合并进响应并在
   `gradedBy` 里标注每题是谁判的。失败/超时保持原判断，绝不影响读取本身。

### 错误

- `401` / `403` / `404` — 与 `/raw` 相同（未登录 / 越权 / attempt 不存在）

---

## 2c. 协议适配器注册表（P3，插件面）

`packages/core/di/courseware-adapter-registry.ts` 的 `ICoursewareAdapterRegistry`
（Token `@openlearn/core:ICoursewareAdapterRegistry`）让插件接管某个课件协议的翻译层：

```ts
const registry = await ctx.resolve(ICoursewareAdapterRegistryToken);
registry.register(ctx.pluginId, {
  id: 'lti-1p3',
  protocol: 'xapi', // html | scorm-12 | scorm-2004 | xapi | h5p
  position: 'head',
  source: `<script 内容>`,
});
```

- 插件一旦接管某协议，**内置适配器不再注入**（两套 `window.API` 同时挂会互相覆盖，
  行为取决于注入顺序）。
- `owner` 由宿主注入为插件身份，插件无法覆盖平台或其他插件的适配器；停用时按 owner 回收。
- `source` 是纯字符串脚本，worker / process 隔离模式的插件同样可注册。
- SCORM 2004 适配器已把 `cmi.interactions.N.*` 翻译成 `answer_detail` 事件（`collector: 'protocol:scorm-2004'`），
  对错只认 `result` 的 `correct` / `incorrect`，其余为 `null`。

---

## 3. `POST /api/courseware/attempts/:attemptId/submit` — 最终提交

### 用途

学生完成作答后，由 LMS Bridge 自动调用（或教师手动指定）触发。最终成绩入库，`courseware_attempt.status` 切到终态。

### 请求

```json
{
  "score": 88, // 可选 — 原始分，必须 ≤ courseware_score_config.raw_full_score（缺省 100），越界 400
  "completion": 1, // 可选 — 0~1 比率；85 会归一化为 0.85；不传则从 extractScoreCommentCompletion 推断
  "status": "completed", // 关键字段！传 "completed" 才把 attempt.status 切到终态
  // 可选值: "active" / "in_progress" / "completed" / "abandoned"
  // 推荐统一用 "completed"
  "comment": "all questions done", // 可选
  "extra": {
    // 可选 — 任意扩展，写入 submission_raw.payload_json 与 submission_result.extra_json
    "protocol": "scorm-12", // 可选 — 适配器自报来源；缺省按课件包协议推导
    "q1": "B",
    "q2": "C"
  },
  "lessonId": "lesson-abc" // 可选 — 关联 lesson，写入 submission_raw.payload_json（仅供审计）
}
```

> ⚠️ **历史陷阱**: 数据库 `courseware_attempt.status` 实际写入的值是 `"completed"`（不是 `"finished"`）。前端展示时常规范化显示为「已完成」。如果按 GET 接口的查询结果判断状态，二者等价。

### 响应

```json
// 200 OK
{
  "success": true, // 来自 courseware.submit_attempt command handler
  "autoRecord": { "recorded": true } // 实时自动录入结果，见下方说明
  // autoRecord 也可能是 { "recorded": false, "reason": "..." }
}
```

> 注：响应**不返回** `assignmentId` / `score`（与 `/promote` 不同）。`score` 若被自动录入，教师需从 `assignment_submissions` 或重新查询成绩榜获取。

### 自动录入（`autoRecord`）

`/submit` 成功后会尝试**实时**把成绩写入学期成绩（教师在课件成绩配置里开启 `autoRecordEnabled` 后生效）：

1. `findActiveLessonForStudent(db, studentId)` 找该生当前进行中的课节；查不到则 `autoRecord = { recorded: false, reason: 'no-active-lesson' }`，交由「学生提交数据」页的 `/attempts/auto-record` 补录兜底
2. 找到则 `autoRecordAttempt(db, attemptId, activeLesson)`，返回 `{ recorded: true }` 或 `{ recorded: false, reason }`
3. 整段包在 try/catch 中，异常一律吞掉（`reason: 'auto-record-error'`）——**成绩录入是附加能力，绝不能让学生提交失败**

### 副作用

1. 写 `submission_raw`（`event_type='submit_lms'`，`payload_json={score, comment, completion, status, protocol, ...extra}`；`completion` 已归一化为 0~1）
2. 若 `status === 'completed'`：`UPDATE courseware_attempt SET finished_at=now, status='completed' WHERE id=:attemptId`
3. 按成绩策略归集官方分（`aggregateAttemptScore`），UPSERT `submission_result`（score/comment/completion/extra_json，extra 附 `score_aggregation` 快照与 `protocol` 来源）
4. `eventBus.publish({ type: 'courseware.attempt_submitted', source: 'builtin.courseware' })`
5. `publishAttemptUpdated(attemptId, 'submit')` → 内核事件 `courseware.attempt_updated` → socket `courseware-attempt-updated`
6. 实时自动录入（见上）

### 错误

- `401 { error: "Authentication required to submit attempt scores" }` — 未登录
- `403 { error: "Forbidden: Cannot submit scores for another student" }` — 学生操作他人 attempt
- `403 { code: "COMMAND_CAPABILITY_DENIED" }` — 权限不足（CapabilityGuard 拦截 — 需 `student:write` capability）
- `400 { error: "Invalid score: must be a finite number in [0, <raw_full_score>] ..." }` — 原始分越界
- `400 { error: "Invalid completion: must be a finite number ratio or percentage" }` — 完成度不可解析
- `400 { code: "COMMAND_PAYLOAD_INVALID" }` — `inputSchema` 校验失败（如 `PayloadValidationError`；路由已剔空 `score`/`completion` 的显式 `null` 再组 payload，因为 `validateJsonSchema` 把 `null` 当作已提供值）
- `500` — 其他内部错误

---

## 4. `GET /api/courseware/attempts` — 成绩榜（分页信封）

### 用途

白板课件元素的「查看成绩」浮层的数据源。**全班可见**（`requireAuth()`，不限教师），但服务端按角色裁剪字段。

### Query 参数

| 名称             | 类型            | 必填 | 描述                                                                                                 |
| ---------------- | --------------- | ---- | ---------------------------------------------------------------------------------------------------- |
| `coursewareUuid` | string          | 否   | 过滤该课件的 attempts；缺省返回全部。**白板 HtmlAppletFrame 实时面板必须传此参数**避免拉整张表       |
| `page`           | number          | 否   | 页码，默认 1（< 1 或非数字按 1 处理）                                                                |
| `pageSize`       | number \| `all` | 否   | 每页条数，默认 50，clamp 到 1..500；特殊值 `all` 返回全量（`LIMIT -1`），此时响应 `pageSize = total` |

分页参数由 `server/utils/pagination.ts` 的 `parsePagination` 统一解析（A7 约定，全站列表端点一致）。

### 响应（200 OK）

```json
{
  "data": [
    {
      "attemptId": "att_1a2b3c4d5e6f7788",
      "started_at": 1735689600000,
      "finished_at": 1735689700000,
      "status": "completed", // 注意：DB 实际存 "completed"，见 §3 注释
      "coursewareId": "cw-node-001", // vfs_nodes.id
      "coursewareName": "课件 A",
      "coursewareUuid": "cw-uuid-001",
      "studentName": "小明", // 见下方 COALESCE 回退
      "studentId": "stu-001",
      "score": 88, // submission_result.score（可能为 null）
      "comment": "finished", // submission_result.comment（可能为 null）—— 非 staff 会被剥除
      "completion": 1, // submission_result.completion（0~1；历史 85 读取时折算为 0.85）
      "extra_json": "{\"q1\":\"B\"}", // 原始 JSON 字符串 —— 非 staff 会被剥除
      "isPromoted": 0 // 已晋升作业的次数（同一学生在该课件下产生的 assignment_submissions 行数）
    }
  ],
  "total": 42, // 满足过滤条件的总行数（独立 COUNT 查询）
  "page": 1,
  "pageSize": 50 // isAll 时等于 total
}
```

> ⚠️ **Breaking Change**：历史版本此处返回**裸数组**。现已统一改为分页信封，消费方必须取 `data` 字段。`server/utils/pagination.ts` 顶部注释对此有明确说明。

### 角色字段脱敏（安全行为）

判定 `isStaff` = `session.role ∈ {teacher, administrator}` **或** `session.subRole === 'administrator'`。

- **非 staff（学生）**：逐行 `delete sanitized.extra_json` 与 `delete sanitized.comment` 后返回
- **staff**：返回完整行

理由（见路由注释）：`extra_json` 是原始作答明细（同学可直接抄答案），`comment` 是教师评语，二者都不应出现在面向学生的成绩榜里。

> 脱敏发生在 `data` 数组内，`total` / `page` / `pageSize` 不受影响。

### 排序

按 `a.started_at DESC`，最近作答在前。

### 实现 SQL（节选）

```sql
SELECT a.id as attemptId, a.started_at, a.finished_at, a.status,
       cw.id as coursewareId, cw.name as coursewareName, cw.uuid as coursewareUuid,
       COALESCE(s.name,
                CASE WHEN a.student_id = 'teacher' THEN 'Teacher (Test)'
                     WHEN a.student_id = 'guest'   THEN 'Guest Student'
                     ELSE a.student_id END) as studentName,
       a.student_id as studentId,
       r.score, r.comment, r.completion, r.extra_json,
       (SELECT COUNT(*) FROM assignment_submissions sub
          JOIN assignments ast ON sub.assignment_id = ast.id
         WHERE sub.student_id = a.student_id
           AND ast.title = '互动课件: ' || cw.name) as isPromoted
FROM courseware_attempt a
JOIN courseware cw ON a.courseware_id = cw.id
LEFT JOIN students s ON a.student_id = s.id
LEFT JOIN submission_result r ON a.id = r.attempt_id
[WHERE cw.uuid = ?]
ORDER BY a.started_at DESC
LIMIT ? OFFSET ?;   -- pageSize='all' 时 LIMIT 传 -1
```

---

## 4.1 `GET /api/courseware/scores/view` — 统一成绩视图

**角色**：任意登录（`requireScopedAuth('authenticated')`）。学生沿用 `/attempts` 的口径，只能读到自己的成绩行（浮层也读同一视图）；教师必须传 `classId` 并经 `authorizeClass` 校验；管理员可跨班查询。

**Query**：`coursewareUuid?` / `lessonId?` / `classId?` / `studentId?` / `page?` / `pageSize?`（`pageSize=all` 返回全量）。

**响应**：`{ success: true, data: UnifiedCoursewareScoreRow[], total, page, pageSize }`。每行以 `(coursewareUuid, studentId)` 合并 `courseware_attempt` 与 `learning_surface_attempts`：

- `source: 'learning-surface' | 'courseware-attempt'` 表示当前采用的主数据源；
- Surface 有分时以 Surface 为准；Surface 无分时保留旧链路分数；
- `hasSurfaceAttempt` 显式暴露双写是否同时存在，便于前端提示漂移；
- `completion` 统一为 0~1。

该端点只读，不改变任何写入路径。

---

### 用途

教师在 LiveClassroom 看到成绩后，点击「保存为作业成绩」时调用。把这次 attempt 的最终成绩**自动建作业**、**UPSERT 作业提交**写入学期成绩；课节进度只在「本课节关联的全部课件都已完成」时才推进到 100%。

### 请求

```json
{
  "lessonId": "lesson-abc", // 必填 — 关联到 lesson_id（写进 assignments.lesson_id 与 student_lesson_progress）
  "classId": "cls-001" // 必填 — 关联到班级（写进 assignments.class_id）
}
```

### 响应

```json
// 200 OK
{
  "success": true,
  "assignmentId": "ast-cw-<hex>", // 新建或已存在的 assignment.id
  "score": 88, // 归一化后的最终分数（注意：是 "score"，不是 "finalScore"）
  "lessonCompleted": false // 本次录入后本课节关联的课件是否已全部完成
}
```

### 分数归一化

`submission_result.score` 经 `normalizePercentScore`（`server/utils/auto-record-score.ts`）归一化：

| 原始值                         | 处理                                 | 备注                                            |
| ------------------------------ | ------------------------------------ | ----------------------------------------------- |
| `null` / `undefined` / `''`    | 返回 `null` → **拒绝录入**           | 铁律 1：「没有分数就不录」，绝不兜底成 0 或 100 |
| 非有限数（`NaN` / `Infinity`） | 返回 `null` → 拒绝                   |                                                 |
| `0 < x ≤ 1.0`                  | `Math.round(x * 100)`                | 0.85 → 85；这是**唯一**会被乘 100 的分支        |
| 其它                           | `Math.round(x)` 后 clamp 到 `0..100` | 88 → 88；-5 → 0；120 → 100                      |

> ✅ **历史陷阱已修**：旧实现是 `let finalScore = 100`，`score` 为 `NULL` 时直接给满分、`x === 0` 也落进满分兜底。现已改为「无分数拒绝录入 + 0 保持 0 + 结果 clamp」。
>
> 真实生产中 `LMS.submit(88, 100, ...)` 是 0-100 范围，所以归一化不会触发；但**自研课件若用了 0-1 比例务必传对**，否则录入结果会意外。

### 副作用

1. **UPSERT assignments**：按 `assignments.content` 里的 `coursewareUuid`（JSON 语义匹配）查已存在则复用；命中无标识的旧壳时回填 `coursewareUuid`；新建时 `title = "互动课件: <courseware.name>"`、`description = "来自互动课件 [<name>] 的随堂学习提交数据记录"`、`content = {type: 'interactive_courseware', attemptId, coursewareUuid}`（缺考标记路径传 `'{}'`）
2. **UPSERT assignment_submissions**（`ON CONFLICT(assignment_id, student_id) DO UPDATE`）：
   - `score = finalScore`
   - `content = attempt.extra_json`（原样搬运原始作答明细）
   - `feedback = "由<sourceLabel>。课件完成度: <X>%。课件原始反馈: <comment 或 —>"`
   - `status = 'graded'`，`source = 'manual'`，`submitted_at = graded_at = now`
3. **UPSERT student_lesson_progress**：仅当该学生已完成本课节关联的**全部**课件时，才写 `completed=1, progress_percent=100, completed_segments='[]'`；课节未关联任何课件（老数据 / 纯作业课节）时沿用旧行为直接视为完成
4. **发布 `student.progress_updated`** → socket `student-progress-updated`，仅在第 3 步真正推进进度时发布，payload `{ studentId, lessonId, progressPercent: 100, completed: true, completedSegments: [] }`；未完成全部课件时只落成绩、不广播进度

以上三步在 `db.transaction(run)()` 内执行，要么全落要么全不落。

### 错误

- `400 { error: "Missing lessonId or classId" }`
- `404 { success: false, error: <describePromoteReason('attempt-not-found')>, reason: 'attempt-not-found' }`
- `422` — 其余业务前置条件不满足，`reason` 取值见下表（`error` 文本由 `describePromoteReason` 生成）

| `reason`               | 触发条件                                                                                    |
| ---------------------- | ------------------------------------------------------------------------------------------- |
| `not-finished`         | attempt.status 不在 `FINISHED_ATTEMPT_STATUSES` 内（手动路径已用 `ignoreNotFinished` 放宽） |
| `placeholder-student`  | `student_id ∈ {guest, teacher, teacher_preview, ''}`                                        |
| `missing-score`        | `normalizePercentScore` 返回 `null`（**没有分数就不录**）                                   |
| `below-min-completion` | 完成度低于门槛（手动路径已用 `ignoreMinCompletion` 放宽）                                   |

> 手动录入以 `ignoreMinCompletion: true` + `ignoreNotFinished: true` + `source: 'manual'` 调用，与「自动录入规则」共用同一落库实现（`promoteAttemptToGrade`），保证两条路径口径一致。
>
> `already-recorded` / `manual-protected` / `absent-protected` / `not-higher` / `rule-disabled` 这几个 `reason` **只出现在自动路径**（`/attempts/auto-record`），手动路径恒不返回。

### 幂等性

- 同 attempt 重复 promote：`assignments` 按 class_id + lesson_id + title 查已存在则复用，不重建；`assignment_submissions` 通过 `ON CONFLICT DO UPDATE` 保持单行
- 已 promote 的 attempt 在 `GET /api/courseware/attempts` 中 `isPromoted >= 1`，前端可据此显示「✓ 已保存为作业」徽标

---

## 6. `GET /api/courseware/attempts/:attemptId/progress` — 单条成绩快照

### 用途

学生端轮询自己的当前成绩（教师端实时面板也可用）。**需登录**（`requireAuth()`）：教师/管理员可读取任意 attempt；其他角色（含学生）仅能读取 `student_id` 等于自身的 attempt，越权返回 403。attempt 无成绩时返回 `{ progress: null }`。

> 403 的错误体是 `{ success: false, error: 'Forbidden: Cannot read another student attempt' }`。attempt 不存在与非本人返回**同样的 403**，避免用状态码枚举 attempt 是否存在。

### 响应

```json
// 200 OK — 有成绩
{
  "progress": {
    "score": 88,
    "comment": "...",
    "completion": 1,
    "extra": { "q1": "B" }   // parsed extra_json；JSON 解析失败时为 {}
  }
}

// 200 OK — 无成绩
{ "progress": null }
```

---

## 7. `GET /api/courseware/attempts/:attemptId/raw` — 原始事件流

### 用途

教师复盘：拉取 attempt 的全部原始 LMS Bridge 事件流。优先读 `learning_surface_events`（Surface 已关联时），无事件时回退 `submission_raw`；两者保持同一行形状（`attempt_id` 仍是课件 attempt id）。`requireAuth()` + 与 `/progress` 相同的所属权校验（非教师/管理员只能读自己的）。

> 该端点此前**没有鉴权**且 `actorId` 硬编码为 `'teacher-demo'`（其种子能力恰好含 `lesson:read`，满足命令要求），任何人凭 attemptId 即可越权读取作答明细。现已收紧。

### 响应

由 `courseware.get_attempt_raw_data` command handler（`packages/plugins/builtin.ts`，`capabilityRequired: 'lesson:read'`）返回。Schema 不稳定，不在本契约范围。

---

## 8. 实时事件

课件侧事件先经 `server/classroom-events.ts` 的 `publishClassroomEvent` 进入内核 EventBus（落 `events` 审计表、带 `correlationId`），再由 `server/event-routing.ts` 的声明式路由表投递到 Socket.IO。

| 内核事件类型                 | Socket 事件名                | 触发条件                    | Payload                                                                  |
| ---------------------------- | ---------------------------- | --------------------------- | ------------------------------------------------------------------------ |
| `courseware.attempt_updated` | `courseware-attempt-updated` | `/log`、`/submit`、`/adopt` | `{ attemptId, type: 'log' \| 'submit' \| 'adopt' }`                      |
| `student.progress_updated`   | `student-progress-updated`   | `/promote` 成功后           | `{ studentId, lessonId, progressPercent, completed, completedSegments }` |

> `/promote` **不**发 `courseware-attempt-updated`（它改的是学期成绩而非 attempt 流水），只发 `student-progress-updated`。

前端订阅示例（白板 `HtmlAppletFrame`）——注意分页信封必须取 `data`：

```ts
socket.on('courseware-attempt-updated', async (payload) => {
  if (currentAttemptIds.has(payload.attemptId)) {
    const envelope = await fetch(`/api/courseware/attempts?coursewareUuid=${uuid}`).then((r) => r.json());
    setAttempts(envelope.data); // 分页信封：取 data，不是 envelope 本身
  }
});
```

---

## 9. 已知契约陷阱（迁移期 backlog）

下列条目是**当前实现现状**与**直觉契约**不一致的地方。建议在后续 PR 中修正：

1. **响应字段命名**：`/promote` 返回的是 `score`，但内部变量名 `finalScore`。建议响应改为 `{ success, assignmentId, finalScore }` 与变量名一致
2. **status 词汇不统一**：`/submit` 入参约定 `status: 'completed'`，但部分前端/文档用 `'finished'`。数据库实际写入的终态是 `completed`；`FINISHED_ATTEMPT_STATUSES = ['completed', 'submitted', 'finished']` 兼容三种读法。展示层应统一翻译为「已完成」
3. **assignment.title 取名依赖课件 name**：若同一 lesson 有多个同名课件会合并到同一作业（按 class_id + lesson_id + title 查复用）。建议在 title 中追加课件 uuid 后缀以唯一化
4. **跨 lesson 重 promote**：若同一 student 在不同 lesson 都用过同一课件，会创建多份独立 assignment——这是正确行为（title 复用查询含 lesson_id），但前端 UI 提示需要解释
5. ~~**`completion` 单位不统一**~~ — ✅ 已修复：写入 `submission_result` 前统一经 `normalizeCompletionRatio` 收敛为 0~1；读取侧用 `normalizeCompletionForDisplay` 兼容历史 85 脏数据

> ✅ **已修复**（不再列为陷阱）：`score = 0` 被当作满分、`score = NULL` 兜底 100、分页信封未生效、`GET /list` 与 `POST /:id` 路径错误、7 个端点漏记、`/raw` 与成绩榜的越权读取、`completion` 0.85/85 混用。

---

## 10. 相关源文件

| 路径                                                  | 内容                                                                                                                      |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `server/routes/courseware.ts`                         | 全部 HTTP 端点实现                                                                                                        |
| `server/utils/score-extract.ts`                       | `extractScoreCommentCompletion` 分数/评语/完成度探测                                                                      |
| `server/utils/pagination.ts`                          | `parsePagination` 全站分页信封约定                                                                                        |
| `server/utils/auto-record-score.ts`                   | `promoteAttemptToGrade` / `markStudentAbsent` / `autoRecordForLesson` / `normalizePercentScore`                           |
| `server/utils/courseware-access.ts`                   | `mintCoursewareToken` / `verifyCoursewareTokenClaims`（v2 绑定课件 + attempt + 用户 + 课节）                              |
| `server/utils/courseware-protocol.ts`                 | 课件协议解析（旁车优先 + 清单现场扫描）                                                                                   |
| `server/utils/courseware-attempt.ts`                  | 学生/教师/访客 attempt 解析与 token 身份补全                                                                              |
| `packages/courseware-adapters/`                       | SCORM 1.2 / 2004 / xAPI / H5P 适配器、协议识别、完成度归一                                                                |
| `server/services/courseware-score-view.ts`            | courseware_attempt + learning_surface_attempts 统一只读视图                                                               |
| `server/classroom-events.ts`                          | `publishClassroomEvent` / `CLASSROOM_EVENTS` 课堂事件统一发布入口                                                         |
| `server/event-routing.ts`                             | 内核事件 → Socket.IO 投递的声明式路由表                                                                                   |
| `packages/plugins/courseware-score.ts`                | `aggregateAttemptScore` / `describeAggregation` 成绩归集策略                                                              |
| `packages/plugins/builtin.ts`                         | `courseware.submit_attempt` / `courseware.get_attempt_raw_data` / `courseware.list` / `courseware.delete` command handler |
| `packages/core/capability/guard/capability-guard.ts`  | 学生需具备 `student:write` capability 才能 submit_attempt                                                                 |
| `server/utils/bridge-sdk.ts`                          | LMS Bridge SDK 服务端代理                                                                                                 |
| `src/features/whiteboard/utils/bridgeUtils.ts`        | LMS Bridge SDK 前端注入（`wrapSrcDocWithBridge`）                                                                         |
| `src/features/courseware/CoursewareHost.tsx`          | 课件 iframe 沙箱宿主（token / 主题 / Bridge）                                                                             |
| `src/features/courseware/CoursewareScoresOverlay.tsx` | 课件实时成绩浮层                                                                                                          |

### 回归测试

| 路径                                                    | 覆盖点                                              |
| ------------------------------------------------------- | --------------------------------------------------- |
| `server/__tests__/courseware-e2e-flow.test.ts`          | log → submit → promote 主链路                       |
| `server/__tests__/courseware-attempts-filter.test.ts`   | `?coursewareUuid=` 过滤与成绩榜字段                 |
| `server/__tests__/courseware-access-token.test.ts`      | `?ct=` 短时令牌鉴权                                 |
| `server/__tests__/courseware-submit-actor.test.ts`      | `/submit` 的 actorId `:role` 后缀归一化（曾致 500） |
| `server/__tests__/courseware-score-capture-e2e.test.ts` | 分数/评语捕获与成绩归集                             |
| `server/__tests__/courseware-protocol-adapters.test.ts` | 协议识别 / 适配器注入 / v2 token 绑定               |
| `server/__tests__/courseware-score-guard.test.ts`       | `raw_full_score` 校验 / completion 0~1 归一         |
| `server/__tests__/courseware-score-view.test.ts`        | 统一成绩视图合并与班级过滤                          |
| `packages/courseware-adapters/__tests__/`               | 协议纯函数、完成度归一、适配器脚本语法              |

---

## 11. 其余端点速记

### 11.1 `POST /api/courseware/upload` — 上传课件

**角色**：教师/管理员。**Body**：`{ name, filename, base64Data, allowDuplicate?, policy?, confirmEscalation? }`（base64 字符串）。转发 `courseware.upload` 命令，HTML 分支响应 `{ success: true, id, uuid, name, entry, protocol, policy }`（以 `packages/plugins/builtin.ts` 的 `courseware.upload` handler 为准；ZIP 分支会解包并递归登记多个文件）。`policy` 为可选的导入期策略，见 §11.12。`protocol` 由解包后的清单识别（`imsmanifest.xml` / `tincan.xml` / `activity.json` / `h5p.json`），并写入存储目录旁车 `.openlearn-courseware.json`；`courseware.type` 仍保持 `html` / `folder` 二态。

**内容去重（IL0AY5 P3-a）**：上传前按「解包后文件树」算 SHA-256（`packages/core/db/courseware-hash.ts`：路径排序、忽略 `__MACOSX/` 与 `.DS_Store`/`Thumbs.db`、保留大小写、单 HTML 视为单条目树）。命中已存在课件的 `content_sha256` 且未显式 `allowDuplicate: true` 时，**在落盘前**返回：

```
HTTP 409
{ success: false, code: 'COURSEWARE_DUPLICATE', error: '已存在相同内容的课件「…」，可复用已有课件，或选择仍然上传一份新副本',
  duplicate: { id, uuid, name, type, entry, uploaderName, createdAt } }
```

前端据此提示「复用已有课件 / 仍然上传新副本 / 取消」；复用不新建 `courseware` 行，也不新建 `system_resources` 行。显式 `allowDuplicate: true` 时正常上传并仍写入哈希（便于后续分组）。存量哈希由 `pnpm exec tsx scripts/backfill-courseware-hashes.ts --apply` 回填（默认 dry-run，目录缺失的行保持 NULL）。

### 11.2 `POST /api/courseware/confirm` — 登记课件

**角色**：教师/管理员。**Body**：`{ uuid, name, entry, policy?, confirmEscalation? }`。转发 `courseware.confirm` 命令，写入 `courseware` 表行；响应包含 `protocol`。`policy` 为可选的导入期策略（ZIP 多入口时随上传请求带下来，见 §11.12）。

### 11.3 `GET /api/courseware` — 课件列表

**角色**：任意登录（`requireAuth()`，命令侧要求 `lesson:read`）。默认**无 query 参数**，响应仍是 `courseware` 表按 `created_at DESC, id DESC` 的**裸数组**（最多最近 500 条），保持 AI 工具、课件选择器等既有调用方兼容。

可选参数（任一出现即返回分页信封 `{ data, total, limit, offset, hasMore }`）：

- `?query=<keyword>`：按 `name` / `id` / `uuid` 模糊匹配，大小写不敏感、忽略首尾空格、最多 100 字符；`%` 与 `_` 按字面匹配（LIKE 已转义）。
- `?policyFilter=all|autoSubmitOn|networkHttps|nonDefault`：按**已保存**策略筛选；非法值返回 400。
- `?limit=<n>`：单页条数，默认 500，上限 500（超过自动收敛）。
- `?offset=<n>`：偏移，默认 0，负数按 0 处理。
- `?include=total`：无其他参数时也返回信封（`total` / `limit` / `offset` / `hasMore`），供管理页显示总数（IL0BHV）。
- `?include=usage`：返回分页信封，且每行附加 `usage`（IL0AY5 P2）：
  - `lessonCount` / `classCount`：课节引用数与跨课节去重的历史班级数；引用只统计 `learning_surfaces`（`rendererId=html_courseware`、`source.kind=courseware`、排除 `deleted_at`）、旧 `html-applet` 白板元素、`lesson_activity_blocks` 三类；班级来自 `classroom_sessions` 的历史 `class_id`。
  - `attemptCount` / `lastAttemptAt`：真实学生作答次数与最近时间（毫秒）。`learning_surface_attempts` 为权威，`is_preview=0` 且排除 guest/teacher 哨兵；仅未关联 Surface 的 legacy `courseware_attempt` 才计入，避免一次作答重复计算。
  - `cleanable`：`lessonCount === 0 && attemptCount === 0`，仅此时允许物理删除。
  - `lessonRefs`：最多返回全部引用课节的 `{ lessonId, lessonTitle, classIds, classNames }`（前端展示前再截取前 5 条）。
- `?duplicatesOnly=true`：只返回落在疑似重复分组里的行（IL0AY5 P3-b），并强制附带 `usage`、每行附加 `duplicate`：
  - `duplicate.groupKey`：组键（`hash:<sha256>` 或 `name_size:<original_name>\u0000<size>`）。
  - `duplicate.basis`：`hash`（同一内容哈希）或 `name_size`（哈希缺失时的文件名+大小兜底）。
  - `duplicate.hashConflict`：兜底组内存在 ≥2 个不同非空哈希，说明同名同大小但内容不同，证据较弱。
  - 没有任何疑似重复时返回空页（`data: []`、`total: 0`、`hasMore: false`），**不会**退回全量列表。

`total` 是**筛选后**总数，`hasMore = offset + data.length < total`。参数归一与 SQL 拼装在 `packages/plugins/courseware-list.ts` 的 `normalizeCoursewareListQuery`，使用统计在 `packages/plugins/courseware-usage.ts`，分组口径在 `packages/plugins/courseware-duplicates.ts`，由 `packages/plugins/builtin.ts` 注册的 `courseware.list` handler 调用。管理页「课件策略」以 `limit=50` 做服务端分页；`page` / `pageSize` 这两个参数名仍不支持。

#### `GET /api/courseware/duplicates` — 疑似重复汇总（IL0AY5 P3-b）

**角色**：任意登录（`requireScopedAuth('authenticated')`，命令侧要求 `lesson:read`）。转发 `courseware.list_duplicates` 命令，**只读**：

```json
{ "totalGroups": 2, "totalRows": 5, "groups": [{ "key": "...", "basis": "hash", "hashConflict": false, "rows": [] }] }
```

分组口径：

1. `content_sha256` 非空且同哈希的 ≥2 行成一组（`basis='hash'`）；已在哈希组里的行不再进入兜底分组。
2. 其余行按 `original_name + size_bytes` 兜底，要求 `size_bytes > 0` 且 `original_name` 非空，≥2 行成组（`basis='name_size'`）。
3. 组内排序：有课节引用或真实作答的行优先，其余按 `created_at` 升序；组之间哈希组优先。
4. 旧库没有 `content_sha256` 列时整体退化为第 2 条，不报错。

本端点与管理页**只给出建议**：不提供合并、批量删除或解除引用入口。合并需要人工确认引用迁移，属于后续独立设计。

### 11.4 `DELETE /api/courseware/:id` — 删除课件

**角色**：教师/管理员（命令侧要求 `lesson:write`）。副作用（`courseware.delete` handler）：删 `courseware` 行 → 递归删除 `storage/courseware/<uuid>/` 目录 → 发布内核事件 `courseware.deleted`。响应 `{ success: true }`。课件不存在也返回 `success: true`（幂等）。

**引用与作答保护（IL0AY5 P2）**：删除前用 `collectCoursewareUsage` 复核；若 `lessonCount > 0` 或 `attemptCount > 0`，返回 **409** 与 `code=COURSEWARE_IN_USE`，响应同时带 `usage`，不删行、不删文件。只有 `cleanable=true`（无三类课节引用且无真实作答）才允许物理删除；前端对不可清理资源不展示删除按钮，对可清理资源仍需二次确认。解除引用或历史数据归档需另行设计，本端点不提供强制删除开关。

### 11.5 `POST /api/courseware/attempts/:attemptId/adopt` — 归属认领

**角色**：任意登录。

背景：课件 iframe 以 `credentialless` + `sandbox`（无 `allow-same-origin`）加载，访问 `/runtime/:uuid/` 时**不携带会话 cookie**，`injectLmsSdk` 只能识别为匿名，建出一条 `student_id='guest'` 的共享 attempt。结果所有学生共用一个 attempt，真实学生 `POST /submit` 时因 `attempt.student_id('guest') !== session.userId` 被 403 丢弃。父窗口在转发上报前先调本端点把 attempt 认领回来。

| 情形                                             | 行为                                       | 响应                                                                                                                   |
| ------------------------------------------------ | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| 教师/管理员会话                                  | 预览用，不参与归属约束                     | `{ attemptId, adopted: false, reused: true, role }`                                                                    |
| 已是本人 attempt                                 | 幂等，原样返回                             | `{ attemptId, adopted: false, reused: true }`                                                                          |
| 无主（`guest`/`teacher`/`teacher_preview`/`''`） | 直接改 `student_id`，保留已产生的原始流水  | `{ attemptId, adopted: true, reused: true }`                                                                           |
| 已被其他真实学生占用                             | 为当前学生复用/新建自己的 `active` attempt | `{ attemptId, adopted: false, reused: true, reason: 'attempt-owned-by-another-student' }`（`attemptId` 是**新的** id） |

**错误**：`401 Authentication required to adopt an attempt`、`404 Attempt not found`、`400 Session has no student identity`。认领成功会发 `courseware-attempt-updated`（`type: 'adopt'`）。

### 11.6 `GET /api/courseware/:id/access-token` + `GET /api/courseware/:id`

两段式鉴权。沙箱 iframe 不带会话 cookie，无法 `requireAuth()`：

1. 已认证的**父页面**调 `/api/courseware/:id/access-token?lessonId=...` → `{ token, attemptId, coursewareId, coursewareUuid }`（v2 `mintCoursewareToken` 绑定 `coursewareId + attemptId + userId + lessonId + exp`；若该生尚无 active attempt，会先创建/复用本人 attempt）
2. 父页面把 token 拼进 iframe src：`/api/courseware/<id>?ct=<token>` 或 `/runtime/<uuid>/?ct=<token>`
3. `GET /api/courseware/:id` / `GET /runtime/:uuid/*` 用 `verifyCoursewareTokenClaims` 校验；未带/无效一律 `401 Courseware access token missing or invalid`
4. 验签通过后，`injectLmsSdk` 直接使用 token 声明的 attempt/user 注入 `__LMS_STUDENT__`，不再创建 `guest` 共享 attempt（历史 legacy token 仍兼容，仅绑定课件）

副作用（`GET /:id`）：读 `vfs_nodes`（须 `type='file'`）→ 若 `courseware` 表无对应行则**自动登记**一行 → 注入 LMS SDK（`injectLmsSdk`）→ 以 `text/html` 直出，并用 `setCoursewareDocumentCsp` 覆盖 helmet 全局 CSP（第三方课件内容需要宽松 CSP）。这同时挡住「未认证读取课件 HTML」与「未认证触发 courseware 行自动登记」两个面。

### 11.7 `POST /api/courseware/attempts/mark-absent` — 标记缺考

**角色**：教师/管理员。**Body**：`{ lessonId, classId, studentId, coursewareId }`（四者缺一即 400）。委托 `markStudentAbsent`：写一行 `status='absent'`、`score=NULL`、`source='manual'` 的 `assignment_submissions`。

`source='manual'` 使缺考行**受自动规则保护**——学生之后补交课件也不会冲掉；教师改判走 `/promote` 手动路径显式覆盖。

**错误**：`422` + `reason` 取 `courseware-not-found`（课件不存在）或 `student-not-in-class`（不在所选班级，含占位身份 `guest`/`teacher`/`teacher_preview`/`''`）。

### 11.8 `POST /api/courseware/attempts/auto-record` — 批量补录

**角色**：教师/管理员。**Body**：`{ lessonId, classId, limit? }`。委托 `autoRecordForLesson`，把该课节 + 班级下**已提交但尚未录入**的 attempt 按课件成绩配置补录。响应 `{ success: true, ...report }`。

`AutoRecordReport` 形如 `{ recorded, skipped, details[] }`；`limit` clamp 到 1..5000（默认 1000）。筛选条件：`a.status IN ('completed','submitted','finished')`、排除占位身份、必须属于该班级（经 `class_students` 关联），按 `finished_at DESC, started_at DESC` 排序后**同一 (学生, 课件) 只保留最新一条** attempt。

> 自动路径相对手动路径多出的 `reason`：`rule-disabled`（未开启 `autoRecordEnabled`）、`already-recorded`、`manual-protected`（教师手改分受保护，自动规则绝不覆盖）、`absent-protected`（教师缺考标记受保护）、`not-higher`（`strategy='highest'` 且新分不高于已录分）、`below-min-completion`（自动路径**不**放宽完成度门槛）。

### 11.9 `POST /api/courseware/inline` — 手写 HTML 课件落库

**角色**：教师/管理员。

背景：`HtmlAppletFrame` 原先用 `<iframe srcdoc>` 承载手写 HTML，而 srcdoc 文档**继承父页面 CSP**；全局 CSP 收紧（`scriptSrc` 去掉 `'unsafe-inline'`）后课件内联脚本会被拦。改造后前端把 code 经本端点落库，改走 `/runtime/inline-<hash>/` 加载——该路由有自有宽松 CSP。

**Body**：`{ code }`（≤ 512KB，按内容 sha256 前 16 位生成 `inline-<hash>` 幂等去重，存 `system_resources`）。**响应**：`{ uuid }`。**错误**：`400 Missing code`、`413 Inline courseware too large (512KB max)`。

> **废弃端点下线说明 (Issue #132)**：原 `POST /api/courseware/debug`（直接写 `client_debug.log`）因无任何前端调用方且存在无限制写盘 DoS 隐患，已彻底移除。课件 iframe 异常上报统一走标准 `/api/client-errors` 接口。

### 11.10 协议适配器（Issue IKYP8P）

- **识别**：上传/渲染时扫描课件存储根目录浅层清单——`h5p.json` → `h5p`，`tincan.xml` / `activity.json` → `xapi`，`imsmanifest.xml` → `scorm-12` / `scorm-2004`（按 `schemaversion` / `adlcp_v1p3` / `imsss` 判定）。识别结果写入旁车 `.openlearn-courseware.json`，老课件则现场扫描。
- **注入**：`injectLmsSdk` 按协议在 Bridge SDK 之后、课件自身脚本之前注入适配器，并设置 `window.__LMS_ADAPTER_MANAGED__ = true`。桥接 SDK 检测到该标志后跳过 DOM 猜测式自动提交；分数监视器也默认只作过程样本（除非课件显式声明 `__LMS_WATCH__`）。
- **翻译**：适配器只调用官方 `window.LMS.submit` / `saveProgress` / `finish`，不新建成绩表、不发明平行的 `platform.reportScore`。
- **SCORM 1.2**：提供 `window.API`（`LMSInitialize` / `LMSGetValue` / `LMSSetValue` / `LMSCommit` / `LMSFinish`），映射 `cmi.core.score.raw`、`cmi.core.lesson_status`。
- **SCORM 2004**：提供 `window.API_1484_11`（`Initialize` / `GetValue` / `SetValue` / `Commit` / `Terminate`），映射 `cmi.score.raw` / `cmi.score.scaled`、`cmi.completion_status`、`cmi.success_status`。
- **xAPI**：包装 `ADL.XAPIWrapper` 并拦截发往 `/statements` 的 fetch/XHR，原始语句写入 `submission_result.extra_json.xapi_statement`，不自建完整 LRS。
- **H5P**：监听 `postMessage` 的 xAPI / `setFinished` 与 `H5P.externalDispatcher.on('xAPI')`，只翻译不打包完整运行时。
- **终态**：只有 `LMS.submit` 或 SCORM 终态（`completed` / `passed` / `failed`）才会把 attempt 标为完成；`saveProgress`、日志、监视器与 Hook 永不单独标记完成。

### 11.11 `POST /api/courseware/policies/batch` — 批量策略操作（Issue IL0P7A / IL0AY5 P3-c）

**角色**：管理员（`requireAuth('administrator')`，命令侧要求 `lesson:write`）。转发 `courseware.batch_update_policy`。

**Body**：

```json
{
  "ids": ["res_math_1", "res_math_2"],
  "action": "tighten",
  "confirmEscalation": false
}
```

`action` 只有 4 个固定值（不做「任意字段任意值」）：

| action            | 效果                                             | 需要 `confirmEscalation` |
| ----------------- | ------------------------------------------------ | ------------------------ |
| `auto-submit-off` | `auto_submit_policy = 'off'`，网络范围保持原值   | 否                       |
| `network-self`    | `network_policy = 'self'`，自动提交保持原值      | 否                       |
| `tighten`         | 两者同时收紧（治理默认动作）                     | 否                       |
| `network-https`   | `network_policy = 'https'`（CSP 放行外网 https） | **是**                   |

**响应**：`{ ok: true, data: { ids, changes, updatedIds, unchangedIds } }`。`changes` 为全部命中行的 `{ id, name, before, after }`；`updatedIds` 与 `unchangedIds` 区分「真实变化」与「已是目标值」。

**错误**：`400 COURSEWARE_INVALID_BATCH_IDS`（空数组 / 非数组 / 超过 200 条）、`400 COURSEWARE_INVALID_BATCH_ACTION`、`400 COURSEWARE_ESCALATION_CONFIRMATION_REQUIRED`、`409 COURSEWARE_BATCH_MISSING_IDS`（响应体额外带 `missing` 数组，**一行都不写**）、`403`（非管理员）。

**审计**：一批只发一条 `courseware.policy_batch_updated`（`payload` 含 `action / actorId / ids / updatedIds / unchangedIds / changes`，`changes` 只含真实变化行）；全批无变化时不发事件。单条 `PATCH /api/courseware/:id/policy` 复用同一写入实现并同样发该事件（`action: 'single'`，`changes` 只有一项），因此「单条改策略」不再游离于审计之外。

实现：校验与写库在 `packages/plugins/courseware-policy-batch.ts`，命令与 inputSchema 由 `packages/plugins/builtin.ts` 注册，路由在 `server/routes/courseware.ts`。

**为什么不用 `isHighRisk`**：内核的 `isHighRisk` 对 administrator 是直接放行（只对非管理员排队等人工审批），标了在当前权限模型下不产生任何拦截，只会制造「有审批闸」的错觉。真正的约束点是 administrator 路由 + `lesson:write` capability + 上述事件审计，外加 `network-https` 的 `confirmEscalation` 硬校验。

### 11.12 导入期课件策略（Issue IL0P8S）

教师在「导入互动课件」时可以直接设置一次课件策略，选择结果**随课件创建立即生效**（方案 A：上传者本人设置，管理员事后仍可在系统设置 → 课件策略里改回）。策略语义与 §11.11 的管理页完全一致：自动提交默认 `off`、网络范围默认 `self`。

**请求**（`POST /api/courseware/upload` 与 `POST /api/courseware/confirm` 同形）：

```json
{
  "name": "互动课件",
  "filename": "demo.html",
  "base64Data": "PGh0bWw+...",
  "policy": { "autoSubmit": "on", "network": "https" },
  "confirmEscalation": true
}
```

- `policy` 可选。不传 = 沿用系统默认值（自动提交 `off` + 网络 `self`），与既有导入行为完全一致。
- `policy.autoSubmit` ∈ `on|off`；`policy.network` ∈ `self|https`。值域与写库复用 §11.11 的共享实现（`packages/plugins/courseware-policy-batch.ts` 的 `normalizeCoursewarePolicyPatch` 与 `updateCoursewarePolicies`），**不新增第二套值域或写路径**。
- `network: "https"` 必须同时传 `confirmEscalation: true`，否则 `400 COURSEWARE_ESCALATION_CONFIRMATION_REQUIRED`（与批量接口同码同口径）。
- 非法值 `400`（`autoSubmit must be "on" or "off"` / `network must be "self" or "https"`）；`policy` 不是对象时 `400 COURSEWARE_INVALID_POLICY`。

**生效时机**：建行与落策略在**同一个事务**里完成（`packages/plugins/courseware-policy-import.ts` 的 `insertCoursewareWithImportPolicy`），课件一出现就带着策略，不会留下「课件已建、策略未设」的中间态。策略校验发生在**落盘前**，非法入参不会留下孤儿目录。

**响应**：新增 `policy` 字段回显生效策略（`{ autoSubmit, network }`；未传策略时为 `null`）。

**ZIP 多入口**：`need_select_entry` 时课件行尚未建立，策略随上传请求带下来，由 `POST /api/courseware/confirm` 在建行时落库 —— 教师**不会**被二次询问策略。

**AI 派生版本**：`[自动提交版]` 与源课件继承同一策略。

**权限与审计**：`courseware.upload` / `courseware.confirm` 的 capability 是 `lesson:write`（教师可执行），与「教师本来就能上传任意 HTML」的事实一致；管理员在系统设置里改策略的入口与效果不变（`PATCH /api/courseware/:id/policy`）。

> **旧库降级**：若 `courseware` 表缺少 `auto_submit_policy` / `network_policy` 两列（迁移 086 未跑完的极端场景），导入照常成功，课件沿用默认策略，而不是整体失败。

实现：`packages/plugins/courseware-policy-import.ts`（解析 + 校验 + 事务落库），命令 inputSchema 与 handler 在 `packages/plugins/builtin.ts`，路由透传在 `server/routes/courseware.ts`，前端共用组件在 `src/features/courseware/CoursewarePolicyFields.tsx`（管理页与教师端导入步骤共用同一份选项、默认值与风险提示）。
