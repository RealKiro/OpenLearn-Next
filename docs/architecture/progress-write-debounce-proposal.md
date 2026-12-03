# 进度写库侧去抖提案（契约 §4.5 遗留项）

- **状态**：草案（待评审）
- **提出日期**：2026-12-02
- **来源**：进度链路插件扩展契约（IKZHVA）P0–P5 之后的遗留项 **§4.5 写库侧去抖**
- **关联文档**：[progress-plugin-extension-contract.md](./progress-plugin-extension-contract.md) §4.5 / §4.6 / §5.5
- **关联代码**：`server/routes/lesson-activities.ts`、`server/routes/roster.ts`、`server/progress-event-coalescer.ts`、`server/services/progress-revision.ts`、`packages/core/di/progress-read-service.ts`、`server.ts`

---

## 1. 结论先行

事件侧已有 1 秒窗口合并（`ProgressEventCoalescer`），但**写库侧仍是逐次落库**：学生每上报一次进度就多一个事务、多消耗一个 `revision`。本提案把去抖下沉到写库前，**只合并学生自报的高频百分比/状态**，教师验证、批阅和显式提交保持同步。

| 层次   | 内容                                                   | 性质                    | 规模                 |
| ------ | ------------------------------------------------------ | ----------------------- | -------------------- |
| **P0** | 写缓冲 `ProgressWriteBuffer` + 读前 flush + 关停 flush | 吞吐优化 + 关停缺口修复 | 中（~200 行 + 测试） |
| **P1** | 契约 §4.5 更新为「已落地」并改写崩溃/一致性语义        | 文档                    | 小                   |

**建议按 P0 → P1 一次交付**；不引入 WAL / 补投队列（属另一项 Backlog）。

---

## 2. 问题与现状

### 2.1 放大链路

当前一次学生自报会：

1. `nextProgressRevision()` 取一个新版本号（`server/services/progress-revision.ts`）；
2. 对 `student_lesson_progress`（`roster.ts:1520` 起）或 `activity_progress`（`lesson-activities.ts:1229` 起）执行 upsert；
3. 调用 `publishClassroomEvent` → 进入 1 秒窗口合并。

也就是说：**事件合并了，DB 没有**。连续拖动进度条产生 N 次上报，就有 N 次写事务、N 个 revision。

### 2.2 影响面

- **性能**：课堂高峰多学生同时拖动，写事务数 ≈ 上报次数，WAL 快速膨胀。
- **一致性**：`revision` 被高频消耗，插件按 revision 对账时看到大量中间版本，增加无谓增量拉取。
- **可观测性**：`events` 审计表（合并后）与实际写库次数不一致，排查写入量时失真。
- **正确性缺口**：`server.ts` 的 `gracefulShutdown()` **未调用** `flushClassroomProgressEvents()`，关停会丢窗口内已调度未投递的进度事件。本项一并修复。

---

## 3. 设计

### 3.1 写缓冲 `ProgressWriteBuffer`

待新增 `server/progress-write-buffer.ts`（待实现）：

- **键**：`(scope: 'lesson' | 'activity', subjectId, studentId)`。
- **窗口**：默认 1000ms，从**第一条**到达开始计时，不因后续提交而延长（与事件合并器同语义，避免持续上报永不落库）。
- **载荷**：窗口内只保留最新一次目标状态（百分比、完成态、状态）。
- **flush**：窗口到期时统一取**一个** `nextProgressRevision()`，执行 upsert 并发事件；事件 `revision` 与快照 `revision` 同源。
- **API**：`submit(key, patch)` / `flush(key)` / `flushAll()` / `pendingCount()`；计时器 `unref()`，不拖住进程退出。

参考现有 `ProgressEventCoalescer` 的实现风格（合并键、revision 取最大、unref 定时器）。

### 3.2 同步边界（哪些写必须绕过缓冲）

以下写路径**同步落库**，写前先 `flush(key)`：

- 教师 / 管理员验证进度（`verified`）；
- 教师批阅 `graded`（`lesson-activities.ts` verify 端点）；
- 携带 `submission_json` / `self_eval_json` 的显式提交；
- `roster.ts` 中教师写入的已验证进度（`verifiedByStaff` 分支）。

理由：这些影响成绩真值或不可撤销，不能被窗口延迟。

### 3.3 读一致性（read-your-writes）

`IProgressReadService` 三个方法在查询前 flush 匹配 key（或按 lesson 前缀）：

- `listLessonProgress`
- `listActivityProgress`
- `getMyProgress`

保证「学生刚上报、教师面板/学生端立刻读得到」。`listLessonAttempts` 读的是 attempt 表，不在本缓冲范围，无需 flush。

### 3.4 关停

`server.ts` 的 `gracefulShutdown()` 增加：

```ts
flushProgressWrites();
flushClassroomProgressEvents();
```

后者是现有缺口，和本项一起修；顺序为先落库、再投递事件，保证事件 revision 对应的快照已持久化。

### 3.5 崩溃语义

进程在窗口内异常退出（SIGKILL / OOM）会丢最后一次上报。缓解手段：

1. 窗口 ≤ 1s；
2. 关停 flush（覆盖 SIGTERM/SIGINT）；
3. 读前 flush。

并在契约明确：**对订阅方承诺最终一致，不承诺逐次必达**。**不引入 WAL / 补投队列**——进度是状态而非消息，补状态天然幂等（见契约 §5.5）。

---

## 4. 不变式

1. 事件 `revision` == 快照 `revision`（一次写库只取一个版本号）。
2. 教师验证 / 批阅 / 显式提交同步落库，不被去抖。
3. 只读服务查询前 flush，保证读后写可见。
4. 关停时 pending 写与事件全部落盘 / 投递。

---

## 5. 风险与备选方案

| 风险                 | 说明                                                                                            | 应对                                                                                 |
| -------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| 打破「写后立即可读」 | 现有大量测试（`lesson-activities-routes.test.ts`、`progress-realtime.test.ts` 等）写完立即查 DB | 读路径统一 flush；测试 setup 统一 flush。**这是主要工作量**                          |
| 崩溃丢最后上报       | 窗口内进程退出                                                                                  | 短窗口 + 关停 flush + 读前 flush；契约声明最终一致                                   |
| 与事件合并器重复计时 | 写缓冲与事件合并器各 1 秒窗口                                                                   | 写缓冲 flush 后事件立即发布（不再走 1 秒窗口），避免二次延迟；或两者共用同一窗口调度 |
| 版本号语义           | 去抖后 revision 在 flush 时分配                                                                 | 保持「一次写库一个 revision」，插件侧按 revision 对账逻辑不变                        |

**备选方案**：只在 API 入口按请求做微批（microtask 合并）——收益小且不跨请求，无法解决连续拖动跨请求的放大，故不采用。

---

## 6. 测试计划

- 单测 `server/__tests__/progress-write-buffer.test.ts`：
  - 同键多次提交合并为一次写、一个 revision；
  - 乱序到达保留版本号最大者；
  - `flush(key)` / `flushAll()` 幂等；
  - 教师 / 批阅写绕过缓冲（同步）；
  - 读前 flush 生效。
- 集成：连续 10 次自报 → DB `revision` 只 +1、产生 1 条事件；教师面板立即读到最新值。
- 关停：模拟 `SIGTERM` → pending 写落库、事件投递。
- 回归：修正「写完立即查 DB」的既有用例。

---

## 7. 验收标准

- [ ] 一次拖拽产生的 N 次上报只落 1 行、推进 1 个 `revision`、发 1 条事件。
- [ ] 教师验证 / `graded` / 带提交的写入行为与现状一致（同步、不可丢）。
- [ ] `IProgressReadService` 在窗口内查询能读到最新值。
- [ ] `SIGTERM` / `SIGINT` 关停不丢 pending 写与事件。
- [ ] 契约 `progress-plugin-extension-contract.md` §4.5 更新为「已落地」并改写崩溃 / 一致性说明。
- [ ] 本地全套门禁通过：`format:check` / `lint` / `lint:strict` / lint-budget / `pnpm test`。

---

## 8. 里程碑

| 阶段 | 内容                             | 产出                  |
| ---- | -------------------------------- | --------------------- |
| M1   | `ProgressWriteBuffer` + 单测     | 合并写、revision 同源 |
| M2   | 路由接入（自报去抖、教师写绕过） | 写路径改造            |
| M3   | 读前 flush + 关停 flush          | 一致性与关停修复      |
| M4   | 集成 / 回归测试 + 契约更新       | 可合并状态            |

---

## 9. 不在本项范围

- 环节级 `segment_visits` 对外契约（另一项）。
- replay 补投队列、跨校同步（契约非目标，另行评估）。
