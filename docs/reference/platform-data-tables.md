# 平台数据表参考（Platform Data Tables）

<!-- doc-version: sdk=3.8.0 -->

> **适用范围**：`@openlearn/plugin-sdk@3.8.0`
> 插件通过 `ctx.resolve(IDatabaseToken)` 拿到**整个平台共享数据库**的裸 SQLite 句柄（SDK 类型 `SqliteDatabase`，运行时为 better-sqlite3 `Database`），可读写任意表。本页覆盖**平台核心表**（当前 90 张，完整清单见文末自动生成段），作为插件跨表查询/读写时的参考。
>
> ✅ **权限边界已澄清（2026-10-26 复核）**：早期版本此处曾标注与 [`security-permissions.md`](../architecture/security-permissions.md) §1 的 RBAC 表冲突（那份表格把 Plugin 的「访问 SQLite 数据库」标为 ❌）。该冲突已在 `security-permissions.md` 侧修正：RBAC 表改指向 §2.5「插件与数据库的权限边界」，并明确插件**可以**通过 `ctx.resolve(IDatabaseToken)` 拿到平台共享库句柄。**真正的边界不是「拿不到句柄」，而是语句级守卫** —— 所有 SQL 都要过 `assertDatabaseAccessAllowed`：跨库指令（`ATTACH`/`DETACH`/`PRAGMA`/`VACUUM`）禁用、**45 张核心表硬禁**、`plugin_*` 表仅限本插件命名空间。仍建议优先用 `ctx.db`（自动加 `plugin_{pluginId}_` 前缀）或 `ctx.services.storage`。
>
> ⚠️ **本页不是完整字典**：插件安装后会按需动态创建 `plugin_{pluginId}_*` 私有表（数量随安装的插件而变），且各类表仍可能随迁移加列。**结构权威清单是 `migrations/schema-golden.json`（金样）与 `sqlite_master`**——改迁移后跑 `pnpm db:gen-golden && pnpm db:gen-tables` 同步金样与本页文末清单：
>
> ```sql
> -- 核心表（排除插件私有表与影子表）
> SELECT name FROM sqlite_master
> WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
>   AND name NOT LIKE 'plugin\_%' ESCAPE '\'
>   AND name NOT LIKE '%\_\_rollback' ESCAPE '\'
> ORDER BY name;
> ```
>
> ⚠️ 若只想做插件私有数据，优先用 `ctx.db`（自动加 `plugin_{pluginId}_` 前缀）或 `ctx.services.storage`（`plugin_storage` 键值），见[插件数据库 API](plugin-database-api.md)。

---

## 0. 表的来源与计数（实测）

| 来源                                | 表数       | 说明                                                                                |
| ----------------------------------- | ---------- | ----------------------------------------------------------------------------------- |
| `migrations/*.sql`（唯一结构 SSOT） | **90**     | 空库顺序跑完 `000`–`050` 全部迁移后的核心表（`migrations/schema-golden.json` 实测） |
| 插件私有表（运行时动态创建）        | 随安装而变 | `plugin_{scopeId}_*`，不在金样/本页清单内                                           |

> 早期的「内核内联 schema / bootstrap-db 建表」来源已收敛：`packages/core/db/index.ts` 模块加载即跑全量迁移，`server/bootstrap-db.ts` 只做旧插件升级与过期会话清理，不建表。逐迁移职责见 `migrations/README.md`。

---

## 1. 内核 / 插件宿主表

### `plugins`

插件注册表。

| 列               | 类型    | 说明                                                                            |
| ---------------- | ------- | ------------------------------------------------------------------------------- |
| `id`             | TEXT PK | 插件 UUID（**不是** `manifest.id`，见[插件数据库 API](plugin-database-api.md)） |
| `name`           | TEXT    | 名称                                                                            |
| `manifest`       | TEXT    | manifest JSON 字符串                                                            |
| `source_code`    | TEXT    | 源码                                                                            |
| `status`         | TEXT    | `active` / `inactive` / `error` 等                                              |
| `created_at`     | INTEGER | 时间戳                                                                          |
| `execution_mode` | TEXT    | `inline` / `worker` / `process`（第三方插件强制 `process`）                     |
| `version`        | TEXT    | 插件版本（迁移 `019`）                                                          |
| `loader_version` | TEXT    | 加载器版本（迁移执行器选择与兼容性判定用）                                      |
| `zip_package`    | TEXT    | 原始 ZIP 包的 base64；**in-place update 依赖此列**定位回滚源                    |
| `file_path`      | TEXT    | 磁盘源码路径（`plugins/{uuid}/index.js`）                                       |
| `updated_at`     | INTEGER | 最后更新时间                                                                    |

> `version`（迁移 `019`）等增量列均经由迁移 `ALTER TABLE plugins ADD COLUMN` 加入。按本文清单做 INSERT 会丢更新时刻与 ZIP 来源；装插件时**务必带上 `zip_package`**，否则 in-place 更新无法回滚。

### `plugin_storage`

插件 KV 存储（`ctx.services.storage` 后端），按 `plugin_id` 隔离。

| 列           | 类型    | 说明     |
| ------------ | ------- | -------- |
| `plugin_id`  | TEXT    | 复合主键 |
| `key`        | TEXT    | 复合主键 |
| `value`      | TEXT    | 值       |
| `updated_at` | INTEGER | 时间戳   |

### `plugin_migrations`

插件 `ctx.db.migrate` 的版本追踪（`plugin_id` 主键 + `version INTEGER`）。

### `plugin_declared_migrations`

声明式迁移（`migrations/*.sql`）的版本追踪，由内核 `declarative-migrator.ts` 在首次执行时通过 `CREATE TABLE IF NOT EXISTS` 建立，因此不在 `migrations/` 清单与 `schema-golden.json` 中。列为 `plugin_id` / `version` / `name` / `checksum` / `applied_at`。

### `processes`

受控后台进程。`id` / `name` / `plugin_id`（归属插件，迁移 `018`） / `status` / `task_type` / `payload` / `state` / `logs` / `created_at` / `updated_at`。

### `pending_commands`

高危命令审批队列。`id` / `command_type` / `payload` / `actor_id` / `created_at`。

### `vfs_nodes`

虚拟文件系统节点。`id` / `parent_id` / `type` / `name` / `content` / `created_at` / `updated_at`。

### `events`

事件总线持久化。`id` / `type` / `source` / `payload` / `timestamp` / `correlationId` / `lesson_id`（迁移 `006` 补课堂维度，配套 `(type,timestamp)` / `correlationId` / `(lesson_id,timestamp)` 索引）。

### `_migrations`

核心 schema 迁移记录（SSOT 在 `packages/core/db/migrator.ts`）。

---

## 2. 用户 / 鉴权表

### `users`

| 列              | 类型        | 说明                                                  |
| --------------- | ----------- | ----------------------------------------------------- |
| `id`            | TEXT PK     | 用户 ID                                               |
| `username`      | TEXT UNIQUE | 用户名                                                |
| `password_hash` | TEXT        | 密码哈希                                              |
| `role`          | TEXT        | `administrator` / `teacher` / `student` 等            |
| `name`          | TEXT        | 姓名                                                  |
| `status`        | TEXT        | `active` 等                                           |
| `tour_status`   | TEXT        | 新手引导向导状态：`pending` / `completed` / `skipped` |
| `created_at`    | INTEGER     | 时间戳                                                |

### `client_sessions`

会话。`id` / `session_data` / `updated_at` / `expires_at`。

---

## 3. 课程 / 班级 / 学生表

### `classes`

`id` / `name` / `description` / `class_passcode` / `class_passcode_expires_at` / `lab_id` / `owner_user_id` / `created_at`。`class_passcode` 落库为 AES-256-GCM 密文（前缀 `olenc1:`），教师接口解密后返回原文；`owner_user_id` 用于班级归属授权（迁移 `021`）。

### `students`

`id` / `student_number`(UNIQUE) / `name` / `email` / `password` / `locked_lesson_id` / `private_notes` / `avatar` / `lock_mode` / `lock_target` / `created_at`（`avatar` 见迁移早期；`lock_mode`/`lock_target` 见迁移 `033` 学生锁定模式）。

### `class_students`

班级-学生关系。`class_id` + `student_id` 复合主键，`joined_at`。

### `lessons`

| 列                          | 类型    | 说明                                                                                   |
| --------------------------- | ------- | -------------------------------------------------------------------------------------- |
| `id`                        | TEXT PK | 课节 ID                                                                                |
| `title`                     | TEXT    | 标题                                                                                   |
| `content`                   | TEXT    | 内容                                                                                   |
| `timeline`                  | TEXT    | 时间轴 JSON。环节可含 `gates: [{ id?, type, params? }]`                                |
| `progress_mode`             | TEXT    | **已废弃**。仅当环节没有自己的 `gates` 且不是第一环时，`gated` 仍作兼容回退            |
| `progress_conditions`       | TEXT    | **已废弃**。已知字段会映射为内置环节条件，新课请写在 `timeline.gates`                  |
| `created_at` / `updated_at` | INTEGER | 时间戳                                                                                 |
| `course_id`                 | TEXT    | **可空**。所属课程 ID（迁移 `062` 起，IKVO15 课程层）。NULL = 独立课时，不属于任何课程 |

### `lesson_activities`（迁移 `062`，IKVO15 学案式课时包）

课节下的活动序列（与 `timeline` 环节并列，活动完成不自动推进课堂门禁）。

| 列                          | 类型    | 说明                                                                                              |
| --------------------------- | ------- | ------------------------------------------------------------------------------------------------- |
| `id`                        | TEXT PK | 活动 ID                                                                                           |
| `lesson_id`                 | TEXT    | 所属课节                                                                                          |
| `order_index`               | INTEGER | 顺序（0 起）                                                                                      |
| `type`                      | TEXT    | 活动类型：reading / submission / quiz / survey / discussion / courseware / scratch / form / other |
| `title`                     | TEXT    | 标题                                                                                              |
| `config_json`               | TEXT    | 类型专属配置 JSON（阅读正文、调查题目、表单字段、试卷引用等，见 activity-contract §4.1）          |
| `descriptor_version`        | INTEGER | 活动描述符版本（迁移 `070`，默认 1）                                                              |
| `provider_id`               | TEXT    | 预留：学案活动绑定的 provider 活动 id（迁移 `070`，当前不写入）                                   |
| `required`                  | INTEGER | 是否必做（0/1）                                                                                   |
| `visible`                   | INTEGER | 对学生可见（0/1）                                                                                 |
| `peer_review`               | INTEGER | 是否开启互评（0/1，P1 激活）                                                                      |
| `group_mode`                | TEXT    | 小组模式：individual / group                                                                      |
| `submission_type`           | TEXT    | 提交物类型（text / file / link 等）                                                               |
| `rubric_json`               | TEXT    | 评价量规 JSON                                                                                     |
| `release_at`                | INTEGER | 发布时间（epoch ms，NULL = 立即可见）                                                             |
| `due_at`                    | INTEGER | 截止时间（epoch ms，NULL = 无截止）                                                               |
| `surface_id`                | TEXT    | 绑定的 LearningSurface（迁移 `075`，部分唯一索引；NULL = 未绑定）                                 |
| `created_at` / `updated_at` | INTEGER | 时间戳                                                                                            |

### `lesson_activity_blocks`（迁移 `062`，IKVO15 学案首页）

学案首页的半结构化内容块。

| 列                          | 类型    | 说明                                                                                                                                             |
| --------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`                        | TEXT PK | 块 ID                                                                                                                                            |
| `lesson_id`                 | TEXT    | 所属课节                                                                                                                                         |
| `block_type`                | TEXT    | 块类型：learning_goals / key_points / resources / operation_tips / works_showcase / reflection / free_html / interactive_courseware / xuean_home |
| `content_json`              | TEXT    | 块内容 JSON                                                                                                                                      |
| `order_index`               | INTEGER | 顺序                                                                                                                                             |
| `surface_id`                | TEXT    | 互动课件块绑定的 LearningSurface（迁移 `077`；NULL = 未绑定）                                                                                    |
| `created_at` / `updated_at` | INTEGER | 时间戳                                                                                                                                           |

### `activity_progress`（迁移 `062` + `063` + `064` + `065`，IKVO15 活动级进度）

学生在单个活动上的进度。主键 `(activity_id, student_id)`。

| 列                 | 类型    | 说明                                                                                                                               |
| ------------------ | ------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `activity_id`      | TEXT    | 活动 ID（复合主键之一）                                                                                                            |
| `student_id`       | TEXT    | 学生 ID（复合主键之一）                                                                                                            |
| `status`           | TEXT    | not_started / in_progress / submitted / graded                                                                                     |
| `progress_percent` | INTEGER | 学生自报进度百分比（0-100）                                                                                                        |
| `verified`         | INTEGER | 是否已验证（1 = 教师/系统已验证，防自刷完成）                                                                                      |
| `score`            | REAL    | 教师批阅得分                                                                                                                       |
| `graded_at`        | INTEGER | 批阅时间                                                                                                                           |
| `last_activity_at` | INTEGER | 最后活跃时间                                                                                                                       |
| `submission_json`  | TEXT    | 学生提交内容（string 或 {type, content, url} JSON，迁移 `063`）。`survey` / `form` 的 `content` 为 `{"answers":{...}}` JSON 字符串 |
| `nudged_at`        | INTEGER | 教师最后催办时间（迁移 `064`）                                                                                                     |
| `nudge_count`      | INTEGER | 催办次数（迁移 `064`，默认 0）                                                                                                     |
| `self_eval_json`   | TEXT    | 学生自评内容 {score, comment} JSON（迁移 `065`）                                                                                   |

### `lesson_discussions`（迁移 `067`，IKVO15 活动讨论区）

讨论活动的帖子与回复。`parent_id` 为空表示主帖；非空时必须指向同一活动的帖子。读取接口会
联表 `students` / `users` 返回 `author_name`，学生端据此显示作者姓名。

| 列                          | 类型    | 说明                           |
| --------------------------- | ------- | ------------------------------ |
| `id`                        | TEXT PK | 帖子 ID（`disc_` 前缀）        |
| `activity_id`               | TEXT    | 所属学案活动                   |
| `author_id`                 | TEXT    | 发帖人用户 / 学生 ID           |
| `content`                   | TEXT    | 正文（写入时截断到 2000 字符） |
| `parent_id`                 | TEXT    | 父帖 ID；NULL = 主帖           |
| `created_at` / `updated_at` | INTEGER | 时间戳                         |

### `learning_surfaces`（迁移 `072`）

内容容器的稳定身份。`kind` 取 `whiteboard_element` / `lesson_activity` / `lesson_block` /
`assignment` / `lesson_eval`；`owner_id` 指白板元素、学案活动、首页块、作业定义或课时 id。
`content_ref_json` 保存 `LearningContentRef`，`deleted_at` 只做软删，attempt 仍可追溯。
`UNIQUE(kind, owner_id)` 保证一个容器最多一个 Surface。详见
[LearningSurface](../architecture/learning-surface.md)。

### `learning_surface_attempts`（迁移 `072`）

学生 × Surface 的尝试记录。关键列：`surface_id` / `lesson_id` / `student_id` / `attempt_no` /
`renderer_id` / `status`（`in_progress` / `submitted` / `graded`） / `auto_score` / `score` /
`max_score` / `completion` / `state_json` / `is_preview` / `submitted_at` / `graded_at`。教师预览
写入 `is_preview=1`，不计入学生统计。

### `learning_surface_events`（迁移 `088`）

Surface attempt 的逐事件流水（append-only）。关键列：`attempt_id` / `seq` / `event_type` /
`payload_json` / `created_at`；`UNIQUE(attempt_id, seq)`，`seq` 由服务端分配，单条载荷 ≤ 64KB。
成绩归集与教师复盘优先读该表，无事件时回退 `submission_raw`（旧数据不回填）。

### `activity_runs`（迁移 `070`）

provider 活动的运行态。`id` / `activity_id` / `provider_id` / `lesson_id` / `class_id` /
`actor_id` / `state` / `payload_json` / `started_at` / `ended_at`。服务重启后未能恢复的运行标记为
`interrupted` 终态。

### `courses` / `course_enrollments`（迁移 `062`，IKVO15 课程层，P2 激活）

长周期课程承载。`courses`: `id` / `title` / `description` / `owner_user_id` / `term` / `visibility` / `thumbnail` / `created_at` / `updated_at`。`course_enrollments`: `course_id` + `student_id` 复合主键，`class_id`（可选）。`lessons.course_id` 可空关联。

### `segment_visits`

学生在某一环节上的停留。`id` / `lesson_id` / `segment_id` / `student_id` / `entered_at` / `left_at`。教师推进全班环节时，其他环节上仍打开的访问会被写上 `left_at`。`dwell_seconds` 读取已结束区间，以及仍打开的访问直到当前时刻。

### `segment_gate_overrides`

教师对「学生 × 环节」的放行。主键 `(lesson_id, segment_id, student_id)`，另有 `actor_id` / `reason` / `created_at`。写入与撤销分别发布 `segment.gate_overridden` 与 `segment.gate_override_revoked`。

### `lesson_checkins`

课节级签到。主键 `(lesson_id, student_id)`，`checked_in_at`。没有排课行时，课堂签到仍写这里，供 `checked_in` 条件读取。有排课且考勤为 `present` 时同样视为已签到。

### `whiteboard_elements`

白板元素。`id` / `lesson_id` / `type` / `data`(JSON) / `created_at`。

### `student_lesson_progress`

`student_id` + `lesson_id` 复合主键，`completed` / `progress_percent` / `completed_segments` / `assigned_at`。迁移 `032` 起新增 `verified`（1 = 教师/课件/受信插件已验证，成绩只采用该部分）与 `verified_progress_percent`（验证时的进度值，学生自报只改 `progress_percent`，不覆盖此列）。

### `schedules`

排课。`id` / `class_id` / `lesson_id` / `scheduled_date` / `time_slot` / `status` / `notes` / `created_at`。

### `attendance`

考勤。`schedule_id` + `student_id` 复合主键，`status` / `recorded_at`。

### `student_rollcalls`

随机点名记录（`server/bootstrap-db.ts`）。`id` / `student_id` / `class_id` / `lesson_id` / `picked_time`。

### `computer_labs` / `student_seats`

机房与座位。`computer_labs`: `id` / `room_number` / `rows` / `cols`；`student_seats`: `class_id`+`student_id` 主键，`lab_id` / `row_idx` / `col_idx`。

### `class_groups`（迁移 `010`）

班级内自定义分组。`id` / `class_id` / `name` / `name_en` / `color` / `member_ids` / `leader_id` / `is_default` / `sort_order` / `created_at` / `updated_at`。成员直接存在 `member_ids`（JSON 数组），**不**经 `class_students.group_id` 关联。

### `teaching_modes`（迁移 `008`）

教学模式字典（内置 + 教师自建）。`id` / `name` / `name_en` / `description` / `description_en` / `icon` / `color` / `is_builtin` / `sort_order` / `created_at` / `updated_at`。被 `classroom_sessions.teaching_mode_id` 引用。

---

## 3.1 课堂运行时表（迁移 `003` / `007` / `008` / `009` / `011`）

本节是此前完全缺失的一组表（13 张 `classroom_*` + `lesson_quiz_submissions` + `lesson_preset_polls`）。

### `classroom_sessions`

课堂会话主表。`id` / `lesson_id` / `class_id` / `teacher_id` / `stage` / `current_segment_id` / `checkin_code` / `focus_mode` / `started_at` / `ended_at` / `settings_json` / `created_at` / `teaching_mode_id` / `academic_year`（迁移 `027`）。

> `stage = 'IN_CLASS_TEACHING'` 是「正在进行中的课节」的判据，`server/utils/auto-record-score.ts` 的 `findActiveLessonForStudent` 用它决定学生提交时是否实时录入成绩。
> `focus_mode` 承载全班锁屏 / 解锁。

### `classroom_quick_polls` / `classroom_poll_votes`

课堂快问快答。`classroom_quick_polls`: `id` / `session_id` / `lesson_id` / `question_type` / `title` / `options_json` / `correct_option` / `status` / `created_at`；`classroom_poll_votes`: `id` / `poll_id` / `student_id` / `student_name` / `selected_option` / `voted_at`。

### `lesson_preset_polls`

课节预置投票（开课前备好的题目）。`id` / `lesson_id` / `title` / `question_type` / `options_json` / `correct_option` / `sort_order` / `created_at` / `updated_at`。

### `lesson_quiz_submissions`

白板随堂练习作答的**唯一权威表**（迁移 `007` 引入）。`id` / `lesson_id` / `element_id` / `student_id` / `student_name` / `answer` / `score` / `is_correct` / `time_spent_ms` / `submitted_at`；`UNIQUE(lesson_id, element_id, student_id)`。

> ⚠️ 历史包袱：早期实现把作答写回 `whiteboard_elements.data.submissions` JSON，那是读-改-写，同题多名学生并发提交会互相覆盖丢成绩。已根治，`whiteboard_elements.data.submissions` 现在**仅作为存量历史数据保留展示兜底**。

### `classroom_buzzers`

抢答。`id` / `session_id` / `lesson_id` / `title` / `status` / `winner_student_id` / `winner_student_name` / `winner_response_time_ms` / `created_at`。

### `classroom_danmaku`

课堂弹幕。`id` / `session_id` / `lesson_id` / `sender_id` / `sender_name` / `text` / `type` / `voice_duration_seconds` / `top_percent` / `created_at`。

### `classroom_pacing_signals`

学生课堂节奏信号（过快 / 过慢 / 困惑等）。`id` / `session_id` / `student_id` / `signal_type` / `created_at`。

### 同伴互评一组（迁移 `009`）

| 表                                 | 关键列                                                                                                                                                                                                                                          |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `classroom_peer_rubric_dimensions` | `id` / `session_id` / `lesson_id` / `label` / `color_class` / `bar_color_class` / `max_score` / `weight` / `sort_order` / `created_at`                                                                                                          |
| `classroom_peer_review_tasks`      | `id` / `session_id` / `lesson_id` / `class_id` / `reviewer_id` / `reviewer_name` / `target_student_id` / `target_student_name` / `target_attempt_id` / `target_work_title` / `target_score` / `tier` / `status` / `created_at` / `submitted_at` |
| `classroom_peer_reviews`           | `id` / `session_id` / `lesson_id` / `reviewer_id` / `reviewer_name` / `target_student_id` / `target_attempt_id` / `score` / `max_score` / `comment` / `dimension_scores_json` / `created_at` / `updated_at`                                     |
| `classroom_peer_nominations`       | `id` / `session_id` / `lesson_id` / `nominator_id` / `nominated_student_id` / `nominated_student_name` / `honor_key` / `created_at`                                                                                                             |
| `classroom_peer_badges`            | `id` / `session_id` / `lesson_id` / `sender_id` / `sender_name` / `receiver_id` / `receiver_name` / `badge_key` / `created_at`                                                                                                                  |

### `classroom_feed`（迁移 `011`）

课堂信息流条目。`id` / `session_id` / `lesson_id` / `class_id` / `type` / `message` / `actor_id` / `actor_name` / `source` / `created_at`。配合 `server/services/classroom-feed-service.ts` 使用；该服务内置一张 `classroom_feed` → 前端事件名的映射表（如 `whiteboard.quiz_answered` → `quiz_answered`）。教师通知（IL02M5）以 `classroom.notice_broadcast` → `notice` 落表，`message` 为教师原文，`source` 存 `preclass` / `homework`，供学生重连时补发最近一条。

### `classroom_exit_tickets`（迁移 `007`）

下课条。`id` / `session_id` / `lesson_id` / `student_id` / `student_name` / `rating` / `puzzled_concept` / `feedback` / `created_at` / `core_answer` / `is_correct` / `tier_level` / `challenge_answer`。

---

## 4. 作业 / 考试 / 成绩表

### `assignments`

`id` / `class_id` / `lesson_id` / `title` / `description` / `content` / `created_at` / `academic_year`。

> **成绩项去重**：`content` 里带稳定来源标识的作业会被识别为同一成绩项——互动课件的
> `coursewareUuid`（同一课节内合并，跨课节视为两次课堂作业）与学案活动的 `activityId`。
> 学期总评与学年对比按该标识去重后统计，避免历史重复壳行让同一份成绩重复计入分子与分母；
> 无标识的普通作业仍按 `id` 各自独立。
>
> 写入侧同样按 `coursewareUuid` 做 JSON 语义匹配（兼容字段间空格），命中无标识的旧课件壳时
> 自动补写 `coursewareUuid`；批量补录只处理课节真实关联的课件（白板 / 学案引用），
> 课节未关联课件时才回退全班口径并在补录报告里标记 `scope`。
>
> 历史数据是否还存在重复壳，可用只读体检脚本查看（不写库）：
> `pnpm db:report-duplicate-grades`（加 `-- --json` 输出结构化报告，
> `OPENLEARN_DB_PATH` 可指向生产库副本）。

### `assignment_submissions`

`assignment_id` + `student_id` 复合主键，`content` / `score` / `feedback` / `submitted_at` / `graded_at` / `status`（`submitted` / `graded` / `absent`）、`source`（`manual` / `auto`，迁移 `012`）。

> `source` 决定保护语义：`manual` 行（教师手动录入 / 标记缺考）**受自动录入规则保护**，自动路径遇 manual/absent 行一律跳过（见 `server/utils/auto-record-score.ts` 的 `promoteAttemptToGrade`）。
>
> 课件自动录入会把 `content` 写成 `attempt.extra_json`（原始作答明细），`feedback` 写成「由<来源>。课件完成度: <X>%。课件原始反馈: <comment>」。

### 作业中枢四表（迁移 `005`，`packages/core/db/index.ts`）

⚠️ 这四张表名字带 `plugin_` 前缀，但它们是**内核表**（在 `packages/core/db/index.ts` 与 `migrations/005_assignment_hub.sql` 中创建），**不是**插件私有表。插件私有表的判据是 `plugin_<scopeId>_`（安装主键前缀，与执行模式无关，见[插件数据库 API](plugin-database-api.md)）。

| 表                           | 用途与关键列                                                                                                                                                                                                                                                                                                            |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plugin_assignments`         | 作业中枢主表；`class_id` / `lesson_id` / `element_id` / `title` / `instructions` / `due_at` / `allow_late` / `allow_text` / `allow_link` / `max_files` / `max_file_size` / `allowed_ext` / `peer_review_mode` / `peer_review_count` / `peer_review_due_at` / `teacher_weight` / `peer_weight` / `status` / `created_by` |
| `plugin_submission_versions` | 提交版本历史；`submission_id` / `assignment_id` / `student_id` / `version` / `files_json` / `text_content` / `link_url` / `is_late` / `submitted_at`                                                                                                                                                                    |
| `plugin_assignment_files`    | 作业/提交附件；`assignment_id` / `submission_id` / `version_id` / `student_id` / `original_name` / `stored_path` / `size` / `mime` / `sha256` / `uploaded_at` / `deleted_at`                                                                                                                                            |
| `plugin_peer_review_tasks`   | 同伴互评任务；`assignment_id` / `submission_id` / `reviewer_id` / `anonymous` / `status` / `due_at` / `created_at`                                                                                                                                                                                                      |

### `exams` / `exam_scores`

`exams`: `id` / `class_id` / `title` / `description` / `max_score`；`exam_scores`: `exam_id`+`student_id` 主键，`score` / `notes` / `recorded_at`。

### `class_grade_weights`

`class_id` 主键，`attendance_weight` / `progress_weight` / `assignment_weight` / `exam_weight` / `updated_at`。

### `student_semester_reports`

学期总评归档。`id` / `student_id` / `class_id` / `semester_name` / `attendance_score` / `progress_score` / `assignment_score` / `exam_score` / `total_score` / `grade_level` / `teacher_evaluation` / `ai_evaluation` / `dimension_scores`(JSON) / `created_at` / `updated_at`；`UNIQUE(student_id, class_id, semester_name)`。

---

## 5. 积分表（Points Ledger）

### `student_point_logs`

积分流水（`IPointsLedgerService.addPoints` 后端）。

| 列             | 类型    | 说明             |
| -------------- | ------- | ---------------- |
| `id`           | TEXT PK | 流水 ID          |
| `student_id`   | TEXT    | 学生 ID          |
| `class_id`     | TEXT    | 班级 ID          |
| `dimension_id` | TEXT    | 积分维度 ID      |
| `plugin_id`    | TEXT    | 来源插件（可空） |
| `delta_points` | REAL    | 变动分值         |
| `reason`       | TEXT    | 原因             |
| `created_at`   | INTEGER | 时间戳           |

> 积分维度（`IPointsDimensionRegistry`）注册于内存，无独立维度表；维度 ID 由插件自定。

---

## 6. 课件（Courseware）表

### `courseware`

`id` / `uuid`(UNIQUE) / `name` / `type` / `entry` / `created_at`。

### `courseware_attempt`

`id` / `courseware_id` / `student_id` / `started_at` / `finished_at` / `status`。

### `submission_raw` / `submission_result`

课件提交原始事件与结果。`submission_raw`: `id` / `attempt_id` / `event_type` / `payload_json` / `created_at`；`submission_result`: `id` / `attempt_id` / `score` / `comment` / `completion` / `extra_json`。

### `courseware_score_config`（迁移 `004` / `012` / `013`）

互动课件的**原生成绩归集策略**配置。`courseware_id` 为主键，`'*'` 表示全局默认配置。

| 列                           | 说明                                                  |
| ---------------------------- | ----------------------------------------------------- |
| `courseware_id`              | 课件 ID（主键）；`GLOBAL_SCORE_CONFIG_KEY` 即 `'*'`   |
| `courseware_name`            | 课件名（便于识别）                                    |
| `score_policy`               | `LATEST`（默认）/ `MAX` / `AVERAGE` / `FIRST`         |
| `score_fields`               | 分数所在字段路径，逗号分隔，如 `score,data.points`    |
| `raw_full_score`             | 课件原始满分                                          |
| `target_full_score`          | 归集后的目标满分                                      |
| `weight_percentage`          | 该课件在总评中的权重（百分比）                        |
| `lesson_id`                  | 关联课节（可选）                                      |
| `auto_record_enabled`        | 是否开启「自动录入成绩」（迁移 `012`）                |
| `auto_record_min_completion` | 自动录入的完成度门槛（0~1，迁移 `012`）               |
| `auto_record_strategy`       | 自动录入的更新策略 `latest` / `highest`（迁移 `013`） |
| `updated_at`                 | 更新时间                                              |

逻辑实现见 `packages/plugins/courseware-score.ts`（`resolveScoreConfig` / `aggregateAttemptScore` / `normalizeScorePolicy` / `describeAggregation`）。

---

## 7. 作业中心扩展数据表

以下表由平台迁移创建（`000_initial_schema.sql` + `005_assignment_hub.sql`），供 assignment 相关内置插件使用。列清单以 `migrations/schema-golden.json` 为准：

### `plugin_submissions`（作业提交，8 列）

`id` / `assignment_id` / `lesson_id` / `student_id` / `file_path` / `version` / `created_at` / `updated_at`。唯一约束为 `(assignment_id, student_id)`；历史数据 `assignment_id IS NULL` 的走部分唯一索引 `(lesson_id, student_id)`。

### `plugin_peer_reviews`（同伴互评，11 列）

`id` / `submission_id` / `reviewer_id` / `assignment_id` / `task_id` / `score` / `comment` / `status` / `anonymous` / `created_at` / `updated_at`。

### `plugin_grades`（综合评分，14 列）

`id` / `submission_id`(UNIQUE) / `assignment_id` / `teacher_score` / `teacher_comment` / `teacher_weight` / `peer_weight` / `peer_average_score` / `calculated_final_score` / `status` / `source` / `graded_by` / `graded_at` / `published_at`。

---

## 8. 其他系统表

### `ai_providers`

AI Provider 配置。`id` / `name` / `api_url` / `api_key` / `model_name` / `created_at` / `updated_at`。

### `agent_conversations`

AI 助手对话记忆。`id` / `conv_key` / `role` / `content` / `created_at`。

### `site_settings`

站点设置。`id` / `site_name` / `slogan` / `logo_url` / `community_registry_url`（迁移 051，未配置时回落 `PLUGIN_COMMUNITY_REGISTRY_URL`） / `community_install_enabled`（迁移 052：`NULL` 表示未配置并默认开启，`0` 为显式关闭，`1` 为显式开启；环境变量不再控制） / `bridge_hook_telemetry`、`http_access_log_mode`、`http_access_log_ignore`、`http_slow_ms`、`allow_unsigned_plugins`（迁移 053：均为 `NULL` 表示未配置并使用历史默认；管理员在「站点信息设置 → 运行时策略」配置。`http_access_log_mode` 取值 `off`/`errors`/`all`，不是布尔） / `mode_packs_enabled`、`mode_pack_show_xuean_tab`（迁移 068：`NULL` 表示未配置，两者默认关闭）。

### `system_resources`

系统资源库。`id` / `name` / `type` / `content` / `created_at`。

### `student_read_notifications`

学生通知已读。`student_id` + `notification_id` 复合主键。

### `mfe_remotes`

MFE 远端登记。MFE 执行边界已移除，表保留作历史数据兼容。`created_at` / `entry` / `meta` / `name` / `updated_at`

---

## 9. 测评与题库表（迁移 `031` / `038` / `039`）

### `assessments`

测评主表（试卷/测验）。`academic_year` / `created_at` / `description` / `id` / `kind` / `owner_id` / `published_at` / `settings_json` / `status` / `title` / `updated_at`。

### `assessment_items`

测评条目。`answer_key_json` / `assessment_id` / `bank_item_id` / `config_json` / `id` / `max_score` / `section` / `sort_order` / `stem` / `type`（`bank_item_id` 关联题库条目）。

### `assessment_assignments`

测评指派。`academic_year` / `assessment_id` / `class_id` / `closes_at` / `created_at` / `created_by` / `duration_sec` / `exam_id` / `id` / `lesson_id` / `opens_at` / `schedule_id` / `score_released` / `session_id` / `status`。

### `assessment_attempts`

测评作答。`academic_year` / `anon_key` / `assignment_id` / `attempt_no` / `deadline_at` / `id` / `max_score` / `needs_manual_review` / `paper_json` / `proctor_json` / `score` / `started_at` / `status` / `student_id` / `submitted_at`（`anon_key` 支持匿名批改；`proctor_json` 记录监考事件，见 `PUT /api/assessment-attempts/:id/proctor`）。

### `assessment_answers`

逐题作答。`ai_suggestion_json` / `answer_json` / `attempt_id` / `feedback` / `graded_at` / `graded_by` / `grader` / `is_correct` / `item_id` / `manual_override` / `max_score` / `score` / `updated_at`（`ai_suggestion_json` 为 AI 批改建议，迁移 `038`）。

### `question_bank_items`（迁移 `039`）

题库条目（跨测评复用，`visibility` 控制共享范围）。

`answer_key_json` / `config_json` / `created_at` / `difficulty` / `id` / `owner_id` / `stem` / `tags_json` / `type` / `updated_at` / `visibility`

---

## 10. 插件治理与配置表（迁移 `022` / `026` / `034` / `037`）

### `plugin_config`

插件配置键值（`scope_type` 见 [ADR-001](../architecture/adr-001-tenant-and-db-abstraction.md)：`school` 为预留枚举位，一校一实例下无自动来源）。

`key` / `plugin_id` / `scope_id` / `scope_type` / `updated_at` / `value`

### `plugin_public_routes` / `plugin_network_grants` / `plugin_capability_grants`

插件公开路由、出站域名、能力授权的**管理员批准记录**（R-02 出站授权闭环）。

- `plugin_public_routes`: `approved_at` / `method` / `path` / `plugin_key`
- `plugin_network_grants`: `approved_at` / `host` / `plugin_key`
- `plugin_capability_grants`: `approved_at` / `capability` / `plugin_key`

### `plugin_orphan_data`（迁移 `034`）

卸载插件时的数据导出登记（便于事后追溯/恢复）。

`last_export_path` / `manifest_id` / `migration_version` / `plugin_id` / `plugin_name` / `plugin_version` / `row_count` / `storage_keys` / `table_names` / `table_prefixes` / `uninstalled_at`

---

## 11. 其余平台表

### `assignment_grade_history`（迁移 `040`）

成绩变更审计（重交内容留痕，Issue #248）。

`actor_id` / `actor_role` / `assignment_id` / `created_at` / `id` / `new_score` / `new_source` / `new_status` / `old_content` / `old_score` / `old_source` / `old_status` / `reason` / `student_id`

### `icebreaker_checkins`（迁移 `035`）

课前心态打卡（破冰基线统计的数据源）。

`checkin_date` / `class_id` / `created_at` / `id` / `lesson_id` / `mood` / `scope_key` / `student_id` / `updated_at`

### `demo_data_registry`（迁移 `015`）

演示数据登记（`pnpm dev:demo` 播种、`PURGE_DEMO_DATA` 清理的依据）。

`created_at` / `entity_id` / `entity_type`

### 迁移标记表 `_academic_year_backfill` / `_class_passcode_encryption` / `_lesson_think_cleanup`

一次性数据回填/清理迁移的**完成标记**（行存在即表示该迁移已执行，勿当业务表读写）。

---

## 12. 完整表清单（自动生成，勿手改）

由 `migrations/schema-golden.json` 生成。改迁移后先 `pnpm db:gen-golden`（再生成金样），再 `pnpm db:gen-tables`（刷新本段）；两步都跑，数据字典就不会随迁移漂移。

<!-- AUTO-GENERATED:table-inventory BEGIN -->

共 **115** 张表（迁移 88 个，金样生成于 2026-12-02T22:53:42.300Z）。列清单为列名（类型与约束见迁移 SQL）：

- `_academic_year_backfill`: backfilled_at, id
- `_class_passcode_encryption`: id, note
- `_lesson_think_cleanup`: id, note
- `_migrations`: applied_at, checksum, name
- `activity_peer_reviews`: activity_id, comment, created_at, id, reviewee_id, reviewer_id, score
- `activity_progress`: activity_id, graded_at, last_activity_at, nudge_count, nudged_at, progress_percent, revision, score, self_eval_json, status, student_id, submission_json, verified
- `activity_runs`: activity_id, actor_id, class_id, ended_at, id, lesson_id, payload_json, provider_id, started_at, state
- `agent_conversations`: content, conv_key, created_at, id, role
- `ai_persona_governance`: description_en, description_zh, enabled, persona_id, preferred_provider_id
- `ai_personas`: base_policy, created_at, default_for_role_json, icon, id, instruction_en, instruction_zh, max_turns, mode, name_en, name_zh, plugin_id, source, tool_policy_json, updated_at, visibility_json
- `ai_providers`: api_key, api_url, created_at, id, is_shared, model_name, name, owner_id, updated_at
- `assessment_answers`: ai_suggestion_json, answer_json, attempt_id, feedback, graded_at, graded_by, grader, is_correct, item_id, manual_override, max_score, score, updated_at
- `assessment_assignments`: academic_year, assessment_id, class_id, closes_at, created_at, created_by, duration_sec, exam_id, id, lesson_id, opens_at, schedule_id, score_released, session_id, status
- `assessment_attempts`: academic_year, anon_key, assignment_id, attempt_no, deadline_at, id, max_score, needs_manual_review, paper_json, proctor_json, score, started_at, status, student_id, submitted_at
- `assessment_items`: answer_key_json, assessment_id, bank_item_id, config_json, id, max_score, section, sort_order, stem, type
- `assessments`: academic_year, created_at, description, id, kind, owner_id, published_at, settings_json, status, title, updated_at
- `assignment_grade_history`: actor_id, actor_role, assignment_id, attempt_id, created_at, id, new_score, new_source, new_status, old_content, old_score, old_source, old_status, reason, student_id
- `assignment_submissions`: academic_year, assignment_id, attempt_id, content, feedback, graded_at, graded_by, score, source, status, student_id, submitted_at
- `assignments`: academic_year, class_id, content, created_at, description, id, lesson_id, title
- `attendance`: academic_year, recorded_at, schedule_id, status, student_id
- `class_grade_weights`: assignment_weight, attendance_weight, class_id, exam_weight, progress_weight, updated_at
- `class_groups`: class_id, color, created_at, id, is_default, leader_id, member_ids, name, name_en, sort_order, updated_at
- `class_students`: class_id, joined_at, student_id
- `classes`: class_passcode, class_passcode_expires_at, created_at, description, id, lab_id, name, owner_user_id
- `classroom_buzzers`: created_at, id, lesson_id, session_id, status, title, winner_response_time_ms, winner_student_id, winner_student_name
- `classroom_collab_whiteboards`: class_id, grouping_strategy, groups_json, id, inquiries_json, lesson_id, likes_json, mission_prompt, spotlight_group_id, strokes_json, updated_at, updated_by
- `classroom_danmaku`: created_at, id, lesson_id, sender_id, sender_name, session_id, text, top_percent, type, voice_duration_seconds
- `classroom_exit_tickets`: challenge_answer, core_answer, created_at, feedback, id, is_correct, lesson_id, puzzled_concept, rating, session_id, student_id, student_name, tier_level
- `classroom_feed`: actor_id, actor_name, class_id, created_at, id, lesson_id, message, session_id, source, type
- `classroom_message_receipts`: acked_at, message_id, user_id
- `classroom_messages`: acked_at, attempts, channel, class_id, correlation_id, created_at, delivered_at, expires_at, id, lesson_id, msg_type, payload, sender_actor_id, sender_plugin_id, sender_role, seq, status, target_user_ids, updated_at
- `classroom_pacing_signals`: created_at, id, segment_id, session_id, signal_type, student_id
- `classroom_peer_badges`: badge_key, created_at, id, lesson_id, receiver_id, receiver_name, sender_id, sender_name, session_id
- `classroom_peer_nominations`: created_at, honor_key, id, lesson_id, nominated_student_id, nominated_student_name, nominator_id, session_id
- `classroom_peer_review_tasks`: class_id, created_at, id, lesson_id, reviewer_id, reviewer_name, session_id, status, submitted_at, target_attempt_id, target_score, target_student_id, target_student_name, target_work_title, tier
- `classroom_peer_reviews`: comment, created_at, dimension_scores_json, id, lesson_id, max_score, reviewer_id, reviewer_name, score, session_id, target_attempt_id, target_student_id, updated_at
- `classroom_peer_rubric_dimensions`: bar_color_class, color_class, created_at, id, label, lesson_id, max_score, session_id, sort_order, weight
- `classroom_poll_votes`: id, poll_id, selected_option, student_id, student_name, voted_at
- `classroom_quick_polls`: correct_option, created_at, id, lesson_id, options_json, question_type, session_id, status, title
- `classroom_sessions`: academic_year, checkin_code, class_id, created_at, current_segment_id, ended_at, focus_mode, id, lesson_id, settings_json, stage, started_at, teacher_id, teaching_mode_id
- `client_sessions`: expires_at, id, session_data, updated_at
- `computer_labs`: cols, created_at, id, room_number, rows
- `course_enrollments`: class_id, course_id, enrolled_at, student_id
- `courses`: created_at, description, id, owner_user_id, term, thumbnail, title, updated_at, visibility
- `courseware`: auto_submit_policy, created_at, entry, id, name, network_policy, type, uuid
- `courseware_attempt`: courseware_id, finished_at, id, started_at, status, student_id
- `courseware_bridge_events`: attempt_id, class_id, courseware_id, created_at, detail_json, error_code, event_type, id, lesson_id, student_id
- `courseware_idempotency`: attempt_id, created_at, message_id, request_hash, response_json, response_status
- `courseware_score_config`: auto_record_enabled, auto_record_min_completion, auto_record_strategy, courseware_id, courseware_name, lesson_id, raw_full_score, score_fields, score_policy, target_full_score, updated_at, weight_percentage
- `credit_awards`: actor_id, class_id, created_at, delta_points, dimension_id, id, idempotency_key, point_log_id, reason, source, student_id
- `demo_data_registry`: created_at, entity_id, entity_type
- `events`: correlationId, id, lesson_id, payload, source, timestamp, type
- `exam_scores`: academic_year, exam_id, notes, recorded_at, score, student_id
- `exams`: academic_year, class_id, created_at, description, id, max_score, title
- `file_aliases`: alias, asset_id
- `file_assets`: access_scope, author_id, blob_id, course_id, created_at, deleted_at, id, lesson_id, metadata_json, mime, original_name, purpose
- `file_blobs`: backend_id, created_at, id, ref_count, sha256, size_bytes, storage_key
- `icebreaker_checkins`: checkin_date, class_id, created_at, id, lesson_id, mood, scope_key, student_id, updated_at
- `learning_surface_attempts`: attempt_no, auto_score, completion, courseware_attempt_id, created_at, graded_at, graded_by, id, is_preview, lesson_id, max_score, renderer_id, score, state_json, status, student_id, submitted_at, surface_id, updated_at
- `learning_surface_events`: attempt_id, created_at, event_type, id, payload_json, seq
- `learning_surfaces`: content_ref_json, created_at, deleted_at, id, kind, lesson_id, owner_id, updated_at
- `lesson_activities`: config_json, created_at, descriptor_version, due_at, group_mode, id, lesson_id, order_index, peer_review, provider_id, release_at, required, rubric_json, submission_type, surface_id, title, type, updated_at, visible
- `lesson_activity_blocks`: block_type, content_json, created_at, id, lesson_id, order_index, surface_id, updated_at
- `lesson_checkins`: checked_in_at, lesson_id, student_id
- `lesson_discussions`: activity_id, author_id, content, created_at, id, parent_id, updated_at
- `lesson_preset_polls`: correct_option, created_at, id, lesson_id, options_json, question_type, sort_order, title, updated_at
- `lesson_quiz_submissions`: answer, element_id, id, is_correct, lesson_id, score, student_id, student_name, submitted_at, time_spent_ms
- `lessons`: content, course_id, created_at, creator_id, delivery_mode, id, mode_pack_id, progress_conditions, progress_mode, source_package_hash, source_package_id, source_package_key, timeline, title, updated_at
- `mfe_remotes`: created_at, entry, meta, name, updated_at
- `pending_commands`: actor_id, command_type, created_at, id, payload
- `pending_side_effects`: attempts, biz_key, correlation_id, created_at, id, last_error, max_attempts, next_retry_at, op, origin_actor_id, payload, resolved_at, source, status, updated_at
- `plugin_assignment_files`: asset_id, assignment_id, attempt_id, deleted_at, id, mime, original_name, sha256, size, stored_path, student_id, submission_id, uploaded_at, version_id
- `plugin_assignments`: allow_late, allow_link, allow_text, allowed_ext, class_id, created_at, created_by, description, due_at, element_id, id, instructions, lesson_id, max_file_size, max_files, peer_review_count, peer_review_due_at, peer_review_mode, peer_weight, status, teacher_weight, title, updated_at
- `plugin_capability_grants`: approved_at, capability, plugin_key
- `plugin_config`: key, plugin_id, scope_id, scope_type, updated_at, value
- `plugin_grades`: assignment_id, attempt_id, calculated_final_score, graded_at, graded_by, id, peer_average_score, peer_weight, published_at, source, status, submission_id, teacher_comment, teacher_score, teacher_weight
- `plugin_network_grants`: approved_at, host, plugin_key
- `plugin_orphan_data`: last_export_path, manifest_id, migration_version, plugin_id, plugin_name, plugin_version, row_count, storage_keys, table_names, table_prefixes, uninstalled_at
- `plugin_peer_review_tasks`: anonymous, assignment_id, attempt_id, created_at, due_at, id, reviewer_id, status, submission_id
- `plugin_peer_reviews`: anonymous, assignment_id, attempt_id, comment, created_at, id, reviewer_id, score, status, submission_id, task_id, updated_at
- `plugin_public_routes`: approved_at, method, path, plugin_key
- `plugin_storage`: key, plugin_id, updated_at, value
- `plugin_submission_versions`: assignment_id, attempt_id, files_json, id, is_late, link_url, student_id, submission_id, submitted_at, text_content, version
- `plugin_submissions`: assignment_id, attempt_id, created_at, file_path, id, lesson_id, student_id, updated_at, version
- `plugins`: created_at, execution_mode, file_path, id, loader_version, manifest, name, source_code, status, updated_at, version, zip_package
- `processes`: created_at, id, logs, name, payload, plugin_id, state, status, task_type, updated_at
- `question_bank_items`: answer_key_json, config_json, created_at, difficulty, id, owner_id, stem, tags_json, type, updated_at, visibility
- `reward_catalog`: available_from, available_until, color, cost_points, created_at, description, eligibility_json, icon, id, name, name_en, redeemed_count, sort_order, status, stock, updated_at
- `reward_redemptions`: actor_id, balance_after, balance_before, class_id, cost_points, created_at, id, idempotency_key, point_log_id, reason, reward_id, reward_name, status, student_id
- `schedules`: academic_year, class_id, created_at, id, lesson_id, notes, scheduled_date, status, time_slot
- `segment_gate_overrides`: actor_id, created_at, lesson_id, reason, segment_id, student_id
- `segment_visits`: entered_at, id, left_at, lesson_id, segment_id, student_id
- `site_settings`: academic_start_month, allow_public_student_lookup, allow_teacher_registration, allow_unsigned_plugins, api_body_limit_mb, bridge_hook_telemetry, community_install_enabled, community_registry_url, current_academic_year, default_theme_id, file_storage_config, http_access_log_ignore, http_access_log_mode, http_slow_ms, id, logo_url, logout_clear_site_data, mode_pack_show_xuean_tab, mode_packs_enabled, site_name, slogan, upload_max_file_mb
- `skill_bindings`: enabled, id, roles_json, scope_id, scope_type, skill_id, surface, updated_at, updated_by
- `skill_config_rollbacks`: applied_by, created_at, id, patch_json, previous_json, rolled_back_at, rolled_back_by, run_id
- `skill_runs`: actor_id, artifact_kind, created_at, error, finished_at, id, scope_json, skill_id, status, surface
- `skill_settings`: enabled, skill_id, surfaces_json, updated_at, updated_by
- `student_lesson_progress`: academic_year, assigned_at, completed, completed_segments, lesson_id, progress_percent, revision, student_id, verified, verified_progress_percent
- `student_point_logs`: class_id, created_at, delta_points, dimension_id, id, plugin_id, reason, student_id
- `student_read_notifications`: created_at, notification_id, student_id
- `student_rollcalls`: class_id, difficulty, id, lesson_id, picked_time, rating, reward_coins, score, student_id
- `student_seats`: class_id, col_idx, lab_id, row_idx, student_id
- `student_semester_reports`: academic_year, ai_evaluation, assignment_score, attendance_score, class_id, created_at, dimension_scores, exam_score, grade_level, id, progress_score, semester_name, student_id, teacher_evaluation, total_score, updated_at
- `student_ui_policies`: id, policy_json, scope_id, scope_type, updated_at, updated_by
- `students`: avatar, created_at, email, gender, id, lock_mode, lock_target, locked_lesson_id, name, password, private_notes, student_number
- `submission_raw`: attempt_id, created_at, event_type, id, payload_json
- `submission_result`: attempt_id, comment, completion, extra_json, id, score
- `system_resources`: content, created_at, id, name, type
- `teaching_modes`: color, created_at, description, description_en, icon, id, is_builtin, name, name_en, sort_order, updated_at
- `theme_versions`: asset_manifest_json, created_at, manifest_json, styles_css, theme_id, uploader_id, version
- `themes`: author, created_at, description, id, latest_version, manifest_json, name, platform_max_version, platform_min_version, status, styles_css, supports_modes, updated_at, uploader_id, uploader_name
- `user_theme_preferences`: appearance_json, installed_version, mode, principal_key, theme_id, updated_at
- `users`: avatar, created_at, email, id, must_change_password, name, password_hash, registration_note, reviewed_at, reviewed_by, role, status, tour_status, username
- `vfs_nodes`: content, created_at, id, name, parent_id, type, updated_at
- `whiteboard_elements`: created_at, data, id, lesson_id, type

<!-- AUTO-GENERATED:table-inventory END -->
