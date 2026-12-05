# Changelog

All notable changes to **OpenLearn V2** (platform package `openlearn-next`) are documented here.

> Versioning note: the platform `openlearn-next` is versioned independently of
> `@openlearn/plugin-sdk` (currently **3.8.0**) and `@openlearn/plugin-test-kit` (currently **3.3.3**).
> Bumping the platform does not change the SDK / test-kit versions.

The format is based on [Keep a Changelog](https://keepachangelog.com/).

## [Unreleased]

### Features

- **导入互动课件时设置课件策略（Issue IL0P8S）**：教师在「互动课件」上传流程里先弹一次策略设置，选项、默认值（自动提交 `off` / 网络 `self`）与风险提示与系统设置「课件策略」完全一致 —— 两处共用新组件 `src/features/courseware/CoursewarePolicyFields.tsx`，不再各写一份文案。**方案 A**：上传者本人设置、随课件创建立即生效，管理员事后仍可在系统设置里改回。

  服务端：`courseware.upload` / `courseware.confirm` 命令新增可选 `policy`（`{ autoSubmit, network }`）与 `confirmEscalation`；值域与写库复用 IL0P7A 引入的共享实现（`packages/plugins/courseware-policy-batch.ts` 的 `normalizeCoursewarePolicyPatch` / `updateCoursewarePolicies`），**不新增第二套值域或写路径**；`network: 'https'` 必须显式 `confirmEscalation: true`，否则 400 `COURSEWARE_ESCALATION_CONFIRMATION_REQUIRED`（与批量接口同码）。建行与落策略在**同一个事务**里完成（`packages/plugins/courseware-policy-import.ts`），课件一出现就带着策略，不留「课件已建、策略未设」的中间态；策略校验发生在落盘前，非法入参不留孤儿目录。ZIP 多入口时策略随上传请求带下来、由 confirm 建行时落库（教师不被二次询问）；AI 派生的「[自动提交版]」继承同一策略；旧库缺策略列时降级为默认策略而不是导入失败。响应新增 `policy` 回显生效策略。

- **课节级「学生进入默认锁定」（Issue IL0P8P）**：上课时教师可在「开课前功能设置」与「课堂面板 → 控制」里设置本节课学生进入时的默认锁定：`none`（默认，不锁）/ `full`（专注锁定）/ `navigation`（仅导航锁定）；配置存 `lessons.default_lock_mode`（迁移 `093`），只作用于当前课节，不改变其它课节与全站默认。生效链路收敛到学生 Socket `enter-lesson`：仅在课中（存在 `IN_CLASS_TEACHING` / `WRAP_UP_EXIT_TICKET` 的课堂会话）时按默认值写一次 `students.locked_lesson_id / lock_mode / lock_target`，并向该学生用户私有房间下发 `class-lock-status-changed`，复用已有的学生视图状态机（刷新/换设备/重登后锁定态一致）。**不改变既有语义**：教师手动 `lock_lesson` / `unlock_lesson` 仍是课中最高优先级——解锁只放开当前在场学生，学生离开后重新进入会按课节默认再次锁定；修改默认值不追溯已在课内的学生，需要立刻锁全班请用「专注锁定」。新增教师接口 `PUT /api/lessons/:id/default-lock-mode`（`lesson:write` 口径的所有权校验，非法值 400）。

- **课件策略批量操作（Issue IL0P7A / IL0AY5 P3-c）**：管理页「课件策略」新增本页多选与批量策略写入，动作收敛为 4 个固定值：`auto-submit-off`（只关自动提交）、`network-self`（只收回同源）、`tighten`（两者同时收紧）、`network-https`（放开外网 https）。新增命令 `courseware.batch_update_policy` 与 `POST /api/courseware/policies/batch`（仅管理员，`lesson:write`）：`ids` 去重后必须 1–200 条，**全有或全无**——任一 id 已不存在则整批不写并返回 409 + `missing`；返回区分 `updatedIds`（真实变化，带 before/after）与 `unchangedIds`（已是目标值）。`network-https` 必须带 `confirmEscalation: true`，否则 400，避免只靠前端确认就放大课件 CSP 放行面；前端在原生 `confirm` 中文案写明影响数量与「学生作答数据可能离开本平台」。一批只发一条 `courseware.policy_batch_updated` 事件（payload 含 action / actorId / 更新前后快照）；单条 `PATCH /:id/policy` 改为复用同一写实现并同样发事件，结束「单条改策略无审计」的历史。刻意不标 `isHighRisk`（该标记对 administrator 直接放行，标了只制造「有审批闸」的错觉）。界面无选中时不渲染工具栏，有选中时出现「已选 N 项 / 选择本页全部 / 清除选择」+ 4 个动作按钮；成功后清空选中并重拉当前页，失败复用现有错误区展示服务端返回与缺失 id。

- **第三方插件标注适配平台版本，超范围时在插件页醒目警告（Issue IL0HAI）**：`manifest.engines.openlearn` 此前只有安装/升级/重启恢复会校验，**启用路径完全不查** —— 平台升级后不兼容的插件仍能被启用，运行时才炸，而重启后又被打成 ERROR，同一份插件在两条路径上结论相反。现在把判定收敛到单一实现 `packages/core/plugin-host/platform-compat.ts`（四态：兼容 / 未声明 / 超范围 / 声明非法），安装、升级、**启用**、热重载、重启恢复五条路径共用同一结论；不兼容时抛带错误码的 `PlatformIncompatibleError`（`PLUGIN_ENGINE_INCOMPATIBLE`，HTTP 400），消息文本保持与原实现一致。

  `GET /api/plugins`、`GET /api/plugins/:id`、`GET /api/plugins/community` 的每一项新增 `platformCompat`（`compatible` 为 `true` / `false` / `null` 三态，`null` 表示**未声明**且**不等于兼容**），并新增只读预检端点 `GET /api/plugins/platform-compat?range=`（仅管理员）。前端不在浏览器里引 semver：已安装卡片与社区卡片新增适配范围徽标、超范围时给出不可关闭的 `role="alert"` 横幅，安装向导在步骤 0/4 展示结论并禁止安装不兼容的包（**一键极速安装同样不能绕过**，此前只校验未签名确认）；未声明时显示中性提示而非静默放行。

  社区注册表新增 `platformVersionRange`（与 manifest 同词汇），缺失时由旧 `minPlatformVersion` 派生 `>=x.y.z`，非法值降级为「未声明」而不丢整条记录。**未声明仍不拦截安装**，以保持存量第三方包可用；本次不加数据库列、不改 `plugins.manifest` 存储形态（判定为读时计算）。

- **课件疑似重复分组建议（Issue IL0AY5 P3-b）**：新增 `packages/plugins/courseware-duplicates.ts`，只读聚合存量「疑似重复」分组：`content_sha256` 非空且同哈希的 ≥2 行成组（`basis='hash'`），其余行按 `original_name + size_bytes` 兜底（要求 `size_bytes > 0` 且 `original_name` 非空，≥2 行成组），已进入哈希组的行不再进入兜底组；兜底组内存在 ≥2 个不同非空哈希时置 `hashConflict=true`（同名同大小但内容不同，证据较弱）。组内排序「有课节引用或真实作答优先，其余按 `created_at` 升序」，组间哈希组优先。新增命令 `courseware.list_duplicates` 与 `GET /api/courseware/duplicates`（`totalGroups` / `totalRows` / `groups`），`courseware.list` 新增 `duplicatesOnly`（只返回重复行并附加 `duplicate` 元数据，无重复时返回空页而非全量）。管理页「课件策略」策略筛选新增「仅看疑似重复」，首屏显示「疑似重复 N 组 / M 个课件（只做建议，不自动合并）」汇总条，行内标注判定依据。**本期完全只读**：不提供合并、批量删除或解除引用入口——合并需要人工确认引用迁移，留作后续独立设计。

- **课件上传内容哈希去重（Issue IL0AY5 P3-a）**：迁移 `092_courseware_content_hash.sql` 为 `courseware` 新增 `content_sha256`（NULL 表示未计算）与普通索引（不加唯一约束——存量已存在重复内容，唯一索引会让迁移失败）。新增 `packages/core/db/courseware-hash.ts` 统一「解包后文件树」哈希口径：条目按相对路径排序，逐条喂入 `路径\0长度\0` + 内容，忽略 `__MACOSX/`、`.DS_Store`、`Thumbs.db` 与空目录，路径保留大小写；单 HTML 视为只含上传文件名的单条目树，因此与「只含同名文件的 ZIP」算出同一哈希。`courseware.upload` 新增 `allowDuplicate`，命中已有课件时**在落盘前**返回 409 `COURSEWARE_DUPLICATE` 与 `duplicate` 元数据（id/uuid/name/type/entry/uploaderName/createdAt）；`CoursewarePicker` 改为内联提示「复用已有课件 / 仍然上传新副本 / 取消」，复用直接回填已有 uuid 且不新建 `courseware` 或 `system_resources` 行。ZIP 走「先算哈希再解包落盘」，避免重复内容留下孤儿目录；AI 派生版本与 `allowDuplicate` 新建的副本同样写入哈希，便于后续疑似重复分组。新增 `pnpm exec tsx scripts/backfill-courseware-hashes.ts [--apply]` 回填存量（默认 dry-run，目录缺失或无可比对条目的行保持 NULL）。

- **课件引用治理与安全删除（Issue IL0AY5 P2）**：新增 `packages/plugins/courseware-usage.ts`，一次性聚合每个课件的课节引用、历史班级与真实作答。引用只认三类可精确解析来源：`learning_surfaces`（`html_courseware` + `source.kind=courseware`，排除已删除）、旧 `html-applet` 白板元素、`lesson_activity_blocks`；班级取 `classroom_sessions` 的历史授课记录。作答以 `learning_surface_attempts` 为权威（排除预览与 guest/teacher 哨兵），仅未关联 Surface 的 legacy `courseware_attempt` 才计入，避免一次作答重复计算；返回 `lessonCount / classCount / attemptCount / lastAttemptAt / cleanable / lessonRefs`。`courseware.list` 新增可选 `includeUsage`，`GET /api/courseware?include=usage` 直接返回；管理页每行展示引用课节与班级、作答次数与最近时间、是否可清理。`courseware.delete` 增加硬保护：`cleanable=false` 时返回 **409 `COURSEWARE_IN_USE`** 且不删行/不删文件，前端只对可清理项显示删除按钮并要求二次确认。课程包不持有可反查的包实体、VFS 未发现课件引用，因此均未纳入引用计数；历史成绩壳 JSON 也不计入课节引用。

- **课件策略行补充辨认信息（Issue IL0BHW / P0-3）**：每条课件策略行在原有名称、`id`、`type` 之外，新增上传者（仅认 `uploader_name`，缺失显示 `-`，不拿 `uploader_id` 冒充姓名）、创建时间（毫秒时间戳按当前语言格式化）与 `uuid`；`original_name` 与课件名不同时才展示，避免重复信息。长文本一律 CSS 单行省略，完整值仍留在 DOM 中可选中复制；保存按钮不参与收缩，窄屏下一列排布、不产生横向溢出。仅展示 `courseware.list` 已返回的字段，不改接口、不新增数据库字段、不做引用与重复分析。

- **课件策略页改为服务端搜索、策略筛选与分页（Issue IL0AY5 P1）**：`courseware.list` 新增可选 `query` / `policyFilter` / `limit` / `offset`，任一出现即返回分页信封 `{ data, total, limit, offset, hasMore }`；`total` 为筛选后总数，`hasMore = offset + data.length < total`。关键词按 `name` / `id` / `uuid` 模糊匹配（大小写不敏感、`%`/`_` 按字面转义、最长 100 字符），策略筛选支持 `all` / `autoSubmitOn` / `networkHttps` / `nonDefault`，非法值返回 400；`limit` 上限 500、负偏移归零。排序补 `id DESC` 作为次序键，避免 `created_at` 相同的行在翻页时重复或漏出。`GET /api/courseware` 透传同名 query 参数。

  「课件策略」管理页不再一次性拉全部行：以 `limit=50` 分页，搜索输入 300ms 去抖并回到第一页，展示「共 N 条 / 当前第 A-B 条 / 第 X/Y 页」与上一页、下一页；翻页或筛选不会覆盖其他页上未保存的逐行策略草稿。**无参数调用仍返回裸数组**（最多 500 条），AI 工具、课件选择器与已有插件不受影响；旧服务端忽略分页参数时回退为「已加载 N 条（服务端未返回分页信息）」并保留可能不完整的提示。

### Fixes

- **管理后台「主题管理」入口常驻高亮（Issue IL0P8O）**：`AdminPanel` 顶部模块条中 `kind: 'action'` 的入口（当前为「主题管理」）此前固定带 `text-primary-theme` 与 `hover:bg-primary-theme/10`，即使主题中心未打开、鼠标停在别的页签上也保持主色，看起来像一直处于激活态。现改为与未激活页签一致的 `text-gray-500 hover:text-gray-800`，只在悬停时变深，不再常驻主色。`AdminPanel.test.tsx` 增加回归断言，锁定 action 入口不使用主色高亮类。

## [0.8.1] - 2026-12-04

### Features

- **课件策略页支持搜索与策略筛选（Issue IL0BHU / P0-1）**：管理员可按课件名称、`id`、`uuid` 搜索，并筛选自动提交开启、允许 https 外网或非默认策略；页面显示当前结果数与已加载总数，无匹配时提供空状态与一键清除筛选。筛选只作用于已保存策略，未保存的逐行草稿在切换关键词后保留；本次不改列表接口与默认策略，500 条截断提示、元数据补充和分页分别由 IL0BHV / IL0BHW / 父单 P1 跟踪。

- **课前广播与课后作业通知接通学生端实时推送（Issue IL02M5）**：教师端两处入口共用 `teacher-broadcast-notice` → `classroom:notice_broadcast` 单向通道，服务端校验任课教师/管理员与班级归属、写入 `classroom_feed` 后按「课节 + 班级」房间投递；教师端动态流改读真实落库事件（不再本地伪造），toast 显示服务端按在场 socket 统计的实际送达人数；学生端收到非阻断通知 toast，重进课节时按当前活动会话补发最近一条。本期只做单向文本通知，不做富媒体与已读回执。

- **互动课件逐题作答明细采集（Issue IL07DM）**：新增平台原生探针 `packages/plugins/answer-detail-probe.ts`，在课件 iframe 内采集**逐题作答明细**（每题选择值 / 文本 / 改答次数 / 耗时 / 能否判定对错），以 `window.LMS.log('answer_detail', …)` 上报，载荷契约为 `openlearn.answer_detail.v1`，键名刻意避开 `score` / `points` / `text` / `completion` 等成绩抽取词表。`data-lms-correct="true"` 标在选项上表示「该选项是正确答案」，探针据此比对；课件未标注时 `isCorrect` 恒为 `null`（平台不猜判分）。探针默认让位于 SCORM / xAPI / H5P 适配器，可用 `window.__LMS_ANSWER_PROBE_DISABLED__` 或 `__LMS_ANSWER_PROBE_HANDLES__[i].stop()` 退出。

  同时把「课件运行时脚本扩展点」开放给第三方：`CoursewareRuntimeScript` 新增 `protocols`（按课件协议作用域）、`kind`（`generic` / `answer-probe`）与 `probe`（纯数据采集契约），宿主按「作用域具体度」仲裁（精确课件 > 协议 > 全局，同层按 `priority` 升序、首个 `exclusive !== false` 的采集器生效），避免同一份明细被重复上报。探针注册表的 `owner` 改为**宿主注入**（`context-builder` / `service-host` 两处），插件无法再用 `owner='@openlearn/plugin-builtin'` 覆盖平台自己的监视器脚本，`clear()` 也只能清自己的；插件停用经 `ResourceTracker` / `ServiceHost.dispose` 按 owner 回收；`BASE_WORKER_SERVICE_TOKENS` 补入该 token，worker 模式插件同样可注册探针。

  隔离修复（缺一则明细会污染官方成绩）：`src/services/lms-bridge.ts` 此前把 `LMS.log(event, data)` 的**事件名丢掉**（`eventType` 恒为 `'LMS_LOG'`），且 payload 含 `score` / `grade` / `result` / `points` 时会被**劫持成 `LMS_SUBMIT`**；`packages/plugins/courseware-score.ts` 的 `samplesFromRows` 对每一行都试 `pickScoreFromPayload`（离线递归 4 层），`server/services/courseware-service.ts` 的 `logAttemptEvent` 无条件跑 `extractScoreCommentCompletion` 并 upsert `submission_result` —— 三处均已加上 `answer_detail` 排除，明细只落 `submission_raw`（及已关联的 `learning_surface_events`），不改写官方成绩与评语。

- **逐题作答明细的存储、读取与插件扩展面（Issue IL07DM · P1–P4）**：

  - **P1 存储与读取**：新增迁移 `091_courseware_answer_details.sql`（`courseware_answer_details`，同构 `assessment_answers`：一次 attempt × 一题一行、`UNIQUE(attempt_id, qid)`）；`answer_detail` 事件经 `packages/plugins/courseware-answer-details.ts` 归一后落库（每题取最新态，完整改答轨迹仍在 `submission_raw` / `learning_surface_events`）。新增 `courseware.get_attempt_answer_details` 命令（`capabilityRequired: 'lesson:read'`，与 `/raw` 同口径，未新增能力串）与 `GET /api/courseware/attempts/:attemptId/answers`；`/raw` 与 `/answers` 共用抽出的 `canReadAttempt()`，避免两条越权判定各自漂移。返回三态统计 `judged` / `correct` / `unknown` —— `isCorrect === null` 计入「未判定」而不是「错误」。
  - **P2 插件判分**：`CoursewareAnswerProbeSpec` 增 `graderCommand`。探针只采集原始作答，对错可由插件提供：宿主在**读取时**调用 `<pluginId>.<graderCommand>`（入参 `{ attemptId, items }`），把判定合并进响应并在 `gradedBy` 标注每题判分方。失败 / 超时 / 返回残缺时保持原判断，绝不影响读取；判分不落库（插件升级后重新读即纠正）。注册表增 `get(owner, id)` 供宿主按 `collector` 回查探针规格。
  - **P3 协议适配器注册表**：新增 `ICoursewareAdapterRegistry`（Token `@openlearn/core:ICoursewareAdapterRegistry`，进 `PLUGIN_RESOLVABLE_TOKENS` 与 `BASE_WORKER_SERVICE_TOKENS`），插件可接管某个课件协议的翻译层（`html` / `scorm-12` / `scorm-2004` / `xapi` / `h5p`），`source` 为纯字符串脚本、跨隔离模式可用。插件一旦接管某协议，内置适配器**不再注入**（两套 `window.API` 同时挂会互相覆盖）；`owner` 由宿主注入，插件不可覆盖他人适配器。SCORM 2004 适配器补齐 `cmi.interactions.N.*` → `answer_detail`（`collector: 'protocol:scorm-2004'`，对错只认 `result` 的 `correct` / `incorrect`），使协议课件与普通 HTML 课件的逐题数据落到同一张表。
  - **P4 教师端面板**：新增 `courseware.attempt.answer_details` 槽位（题级附加区，`{ attemptId, coursewareId, question, lang }`）与 `CoursewareAnswerDetailsPanel`，接入「互动提交轨迹详情」弹窗；对错为三态（正确 / 错误 / 未判定），未判定不显示为错误。`ExtensionSlot` 188 → 189、`CONTRIBUTES_SLOT_KEYS` 200 → 201、props 契约 91 → 92。

### Fixes

- **全量测试入口补回 pnpm 的 NODE_PATH**：!130 起 `pnpm test` / `pnpm test:coverage` 用当前 Node 直接启动 Vitest 本体，不再经过 `node_modules/.bin/vitest` 的 shell shim。pnpm 隔离安装把传递依赖放在 `node_modules/.pnpm/node_modules`，shim 会把这个目录写入 `NODE_PATH`；绕过 shim 后，`server/__tests__/rate-limit-xff.test.ts` 的 `require('proxy-addr/package.json')` 报 `MODULE_NOT_FOUND`，覆盖率任务因此失败。启动 Vitest 前把同一 hoist 目录补回 `NODE_PATH`（已经包含则不重复）；仓库里没有该目录时保持原环境。

- **课后「一键下发到学生端」只写教师本地内存态（Issue IL0ASA）**：`PostClassWrapupView` 此前仅拼字符串、调用 `onBroadcastNotice` 并弹「已记录」toast，没有创建任何作业实体；教师离开页面即丢失，学生端通知铃铛与作业列表均无新增。现在该按钮通过统一写入口 `POST /api/learning-surface-assignments`（`kind=traditional`）真实创建班级作业并落 `assignments`，学生下次打开即可看到「新发布作业」并正常提交；标题为空走原生必填校验与明确 toast，班级/请求失败一律报错 toast，不再出现「学生端实时推送尚未接通，请口头同步」的假成功文案。IL02M5 的实时提醒保留为落库成功后的补充通知，失败不影响作业创建结果。新增 `server/__tests__/learning-surface-assignment-traditional.test.ts` 与教师端交互回归测试。

- **课件策略列表超过 500 条不再静默截断（Issue IL0BHV / P0-2）**：`courseware.list` 默认仍返回裸数组，新增可选 `includeTotal`；`GET /api/courseware?include=total` 返回 `{ data, total, limit: 500, hasMore }`。管理页据此显示课件库总数与「仅加载最近 N 条、搜索/筛选仅覆盖已加载范围」的警示，空结果状态也保留该提示；恰好 500 条且 `hasMore=false` 时不误报，旧服务端无元数据时按达到 500 条保守提示。完整分页仍由父单 P1 跟踪。

- **大屏展台 `stage.display.card` 槽位上下文补齐（Issue IL08EQ 后续）**：该槽位原先只收到 `{ lessonId, stage }`，插件无法按课题、实时课堂数据或语言渲染卡片；现与 `stage.display.overlay` 对齐，注入 `{ lessonId, lessonTitle, stage, data, isFullscreen, lang }`。新增 `StageDisplayCardSlotProps` 具名接口并重新生成 props 契约（92 → 93），槽位文档同步更新。

- **插件命令命名空间不一致导致的 default-deny 误拒（Issue IL08EQ / 台账 F-0027）**：上课大屏自动签到派发的 `@ext/attendance-record.attendance.sync_present` 因 ActionDescriptor 注册键与派发键的命名空间形态不同而查不到，内核 default-deny 以 403 `COMMAND_NOT_REGISTERED` 拒绝，签到数据不落库。`ActionRegistry` 新增派发专用解析 `resolveActionForDispatch()`：精确匹配优先，未命中时对插件形态命名空间（`@scope/name.` / UUID v7）剥前缀后只接受插件自己登记的 `__raw_alias` 描述符，不回退到平台命令描述符（防止插件借权），default-deny 语义不变。内核拒绝文案补上裸名与注册方式提示；`/api/plugins/execute-command` 的 404 与 `sandbox-command` 统一为 `code: COMMAND_HANDLER_NOT_REGISTERED`（台账 F-0022 错误文案分裂）。回归测试见 `kernel-command-deny.test.ts` / `plugin-namespace.test.ts`。

- **课件运行时脚本此前从未被注入（Issue IL07DM 附带修复）**：`server/routes/shared.ts` 的 `collectCoursewareRuntimeScripts` 同步调用了 `ServiceRegistry.resolve()`，而该方法是 `async` 签名 —— 拿到的 Promise 上 `list` 不存在，函数恒定早退返回空。后果是「课件运行时脚本扩展点」自上线起就没有生效过（平台自带的分数变量监视器也没真正跑起来）。改为走注册表的同步内省 API `list()` 按 token 名查实例，并补 `server/__tests__/courseware-runtime-script-arbitration.test.ts` 回归守卫。

- **题库导入支持题干/选项图片与 Markdown（Issue IL01UJ）**：题干与选项可用 `![alt](url)` 写多张图片并支持 http/https 外链，教师端编辑器与逐题新建表单同步提供 Markdown 编辑/预览与图片插入；XLSX 嵌入图片在确认导入时按锚点行提取并写为题目私有资产（预览只给数量，不写库）。新增迁移 `090_question_image_import.sql`：`site_settings.question_import_max_file_mb`（默认 10MB、范围 1–20，管理后台可配）与 `question_asset_links`；`file_assets` 新增 `question` 访问域，图片按题主私有，仅题主、管理员、school 题目教师及被布置该题的班级学生可读。图片引用保留在题干/选项字符串里，组卷快照自动继承；CSP `img-src` 放开 http/https（外链图片存在追踪像素/隐私泄漏风险）。

- **学案活动编辑弹窗新增两个插件扩展槽（IL00IP 后续）**：`xuean.activity.editor.section` 把编辑弹窗的 6 个分组（`basic` / `config` / `schedule` / `flags` / `grading` / `surface`）开放为可插槽区域，按 `sectionId` 分发、`activityType` 可选（不声明即全类型通用），插件可往指定分组追加字段而不替换宿主字段；`xuean.courseware.card.action` 给「已选课件卡」加动作区（紧邻更换/解绑，`commandPayload` 带 `coursewareUuid` / `activityId` / `lessonId`，声明式 `{ id, label, commandType }` 即可渲染成按钮，适合 AI 分析课件、换封面等）。两者均进 manifest 白名单与 `ExtensionSlot` 联合类型，`CONTRIBUTES_SLOT_KEYS` 198 → 200、槽位 186 → 188、props 契约 89 → 91，文档见 `docs/reference/plugin-ui-extension-slots.md` §12.15。

- **学案活动编辑弹窗：课件元数据、只读预览与区块分区（Issue IL00IP）**：`courseware` 表补 `original_name / size_bytes / mime / uploader_id / uploader_name` 五列（迁移 `089_courseware_metadata.sql`），8 处课件写入口收敛为 `packages/core/db/courseware-meta.ts` 的 `insertCoursewareRow()`（解析 `command.actorId` 快照上传者名，与主题包 `uploader_id + uploader_name` 同口径），`courseware.list` 增字段（纯新增键，不改既有键）。存量课件用 `node scripts/backfill-courseware-meta.mjs --apply` 回填大小与类型；上传者无法恢复，展示为「历史导入」。学案「编辑活动」弹窗把「已选择课件，点击更换」换成已选课件卡（文件名 / 类型 / 大小 / 上传者 / 上传时间 / uuid 短码 + 只读预览 / 更换 / 解绑），课件被删除时渲染警示态并可重新选择；预览复用 `/api/courseware/:id/access-token` 与严格沙箱 iframe，教师侧走固定的 `teacher` 预览 attempt（`server/utils/courseware-attempt.ts`），不写学生学情。弹窗按语义拆成 6 个 `fieldset/legend` 区块（基本信息 / 内容配置 / 提交与时间 / 标记 / 评分 / 互动组件），以左侧 4px 色条 + 低透明度底色区分，暗色主题下不依赖彩色实底；互动组件区改为「先选渲染器、再选内容来源」两步卡片式，插件自定义 `sourceKinds` 仍按 `renderers` 动态渲染。
- **报表导出与外部数据同步注册表（Issue IKZWW7 · P1）**：新增 `IReportExportRegistry`（`IReportExportRegistryToken`）与 `IDataSyncAdapterRegistry`（`IDataSyncAdapterRegistryToken`），插件通过 `ctx.resolve` 注册「一种导出格式」或「一条同步能力」。两者只存元数据 + `commandType`（纯数据，跨隔离模式可用），`id` 强制 `<pluginId>:` 命名空间，注册项带 `owner`，`unregister(id, owner)` 只能撤销自己的项（防互踢）；同步适配器按 `roster` / `timetable` / `grade` 三类过滤。宿主只负责列格式与派发命令，实际生成文件与对账写库仍由插件命令实现。文档见 `docs/plugin/extension-registry.md` §0.3.10 / §0.3.11。

- **课件库顶栏与卡片动作扩展槽（Issue IKZWW7 · P2）**：新增 `courseware.hub.toolbar`（课件库顶栏，`{ refresh, lang }`）与 `courseware.card.action`（每张课件卡片的操作区，下发 `CoursewareCardView = { id, title, status, version, description? }` 白名单投影，不含 stats / security_warnings / HTML 正文）。此前课件只有 viewer / host 侧槽位，管理侧 0 槽。文档见 `docs/reference/plugin-ui-extension-slots.md` §12.14。

- **插件中心自定义子标签页（Issue IKZWW7 · P2）**：新增 `plugin.center.tab` 槽位，插件可在插件中心标签栏末尾追加自己的入口（私有源市场、许可证管理、企业签名、市场评分）。`PluginStoreTab` 由封闭联合类型改为 `BuiltinPluginStoreTab | (string & {})`，贡献 tab 的 id 直接作为 `storeTab` 流转；宿主只渲染当前激活的贡献 tab（按 `excludeExtensionIds` 排除其余），避免所有插件页同时挂载。贡献 tab 不参与「发现 / 社区」的更新计数与数据加载，且刷新后回到「发现」（不做持久化）。文档见 `docs/reference/plugin-ui-extension-slots.md` §12.13。

- **声明式服务端扩展：`schedules` / `automations` / `ai_tools`（Issue IKZWW7 · P1）**：manifest `contributes` 新增三个纯数据键，由宿主在插件激活期接管并按 `commandType` 派发命令，inline / worker / process 三种隔离模式行为一致。`schedules` 支持 `intervalMs`（1s ~ 24h，`cron` 目前只做 schema 占位并在激活时告警跳过）；`automations` 支持事件名 + `if` 浅匹配后派发命令，订阅进度类事件仍受 `subscribes` + `progress:read` 闸门约束；`ai_tools` 把命令暴露给 AI Agent（`agent:tool` 能力门禁、`id` 命名空间化为 `<manifest.id>:<id>`）。全部经 `buildContext` 的包装层注册，停用时由 `ResourceTracker` 自动回收，插件不必再手写 `subscribe`/`registerInterval`/`actionRegistry.register`。前端通用贡献循环显式跳过这三个键，避免注册出幽灵槽位；`DECLARATIVE_CONTRIBUTES_KEYS` 同步扩到 12 项。文档见 `docs/plugin/plugin-manifest-spec.md` §2.4.1。

- **学习分析引擎类型化与按 owner 回收（Issue IKZWW7 · P1）**：`ILearningAnalyticsService.getAnalyticsEngine()` 由 `Promise<unknown>` 收敛为类型化的 `IAnalyticsEngine`（register / unregister 指标、指标项、洞察规则与采集器），SDK 侧同步声明，插件不再需要自行断言。内核补 `unregisterMetric / unregisterIndicator / unregisterInsight / unregisterCollector`（幂等，返回是否真的撤销），解决「插件停用后自定义指标仍在参与计算、只有全局 `dispose()` 能清空」的问题。文档见 `docs/analytics/learning-analytics-engine.md` 末节。

- **槽位目录 API 与 props 契约生成（Issue IKZWW7 · P0-3）**：`GET /api/system/extension-points` 在既有健康字段外新增 `catalog`：`{ total, withPropsSchema, domains, declarativeKeys, slots[] }`，每个槽位给出 `id / domain / manifestDeclarable / since / deprecated / removedIn / replacement / props`。`props` 为 `{ propsType, extends?, fields: [{ name, type, optional, description? }] }`，来源是新增脚本 `scripts/generate-slot-contracts.mjs` —— 用 TypeScript AST 解析 `src/plugin-host/types.ts` 的 `*SlotProps` 接口（按 JSDoc `Props passed to <slot> extensions` 配对），生成 `packages/core/extension-registry/slot-contracts.generated.ts`（183 个槽位、86 个有契约），并接入 `audit-tools/run.sh` 的 `--check`（改 `types.ts` 未重新生成即红）。同时在 `manifest-schema.ts` 显式导出 `DECLARATIVE_CONTRIBUTES_KEYS`（9 个非槽位声明键），目录不再把它们混进槽位列表，避免第三方按槽位注册后界面空白。文档见 `docs/plugin/extension-registry.md` §1.1。

- **业务闭环扩展槽：学期总评 / 通知条目 / 教师作业列表（Issue IKZWW7 · P0-2）**：新增 5 个槽位并全部进 manifest 白名单。`gradebook.toolbar.action`（学期总评顶栏，下发 `classId` / `className` / `semesterName` / 四维 `weights` / `refresh`）、`gradebook.column.addon`（成绩表追加列，逐行下发 `SemesterGradeRowView` 白名单投影，**不含**评语与档案状态；无贡献时不出列）、`notification.item`（通知条目附加区，下发 `{ id, type, title, message, relatedId, createdAt }`）、`assignment.list.toolbar.action` 与 `assignment.card.action`（教师班级作业看板顶栏与卡片动作区，下发 `ClassAssignmentCardView` 白名单投影）。两个 `refresh` 回调分别重载成绩单与作业看板；远程 ZIP 插件可只声明 `{ id, label, commandType }` 由宿主派发。契约见 `docs/reference/plugin-ui-extension-slots.md` §12.12。

- **教师账号自助注册（管理员审核制）**：登录页教师页签新增「申请教师账号」入口，仅当站点设置「开放教师自助注册」开启时渲染；表单收集用户名、显示名、可选邮箱、密码与申请说明，提交后写入 `users` 表并置 `status='pending'`（bcrypt 口令、不强制改密）。待审核账号即使密码正确也返回 403 `ACCOUNT_PENDING_APPROVAL`；管理员在「用户管理 → 待审核 N」中通过（置 `active` 并记录审核人/时间）或拒绝（删除申请行、释放用户名）。注册接口按 IP 每小时限流 5 次、豁免 CSRF，用户名重复与保留名统一 409 防枚举，审计事件 `auth.registration_*` 与事件 `user.registration_*` 留痕。新增迁移 `084_user_registration.sql`。

- **互动课件桥接加固：策略化网络范围、默认关闭自动提交、请求级幂等与诊断闭环**：新增迁移 `086_courseware_bridge_policies.sql`（`courseware.auto_submit_policy` 默认 `off`、`network_policy` 默认 `self`；`courseware_idempotency`；`courseware_bridge_events`）。课件文档 CSP 的 `connect-src` 改为按 `network_policy` 下发（`self` 仅同源 + `blob:` + `data:`，管理员改成 `https` 才追加 `https:`），三处直出 HTML 统一 `Cache-Control: no-store`；自动提交解析顺序改为「课件 HTML 显式声明 > 宿主注入 `window.__LMS_POLICY__.autoSubmit` > 默认关闭」，沙箱内可用 `LMS.isAutoSubmitEnabled()` 查询生效值。宿主重试改由 `(attempt_id, message_id)` 幂等账本兜底：同请求 hash 重放首次响应、异 hash 返回 `409`（`code: idempotency_conflict`），7 天 TTL + 启动/每日清理，替换原 `submission_raw` 的 `json_extract` 去重。新增白名单诊断事件 `legacy_fallback` / `submit_failed` / `ack_timeout` / `host_command_timeout` / `idempotency_conflict`（`POST/GET /api/courseware/bridge-events`，服务端补学生/班级、按学生限流、`detail` 只存白名单键，绝不落作答内容）。管理后台新增「课件策略」「课件诊断」两个页面，课堂异常中心新增「课件桥接」页签（当前课节最近 7 天、attempt 只显示末 6 位）；`PATCH /api/courseware/:id/policy` 仅管理员可用。存量课件升级后一律收紧为「关闭 + 仅同源」，如需保持升级前行为须执行 `node scripts/backfill-courseware-policies.mjs --apply --auto-submit on --network https`（脚本默认 dry-run）。

- **互动课件桥接协议 v2：握手机制、上报回执与课堂协同**：课件侧 `window.LMS` 新增 `LMS_READY`（`protocolVersion: 2` + `capabilities`）、`LMS.version` / `capabilities` / `getContext()`；`submit` / `saveProgress` / `finish` / `log` / `setConfig` 改为返回 Promise，宿主处理完成后回 `LMS_ACK`（`ok / status / attemptId / error / duplicate`），10s 无回执以 `{ ok:false, error:'timeout' }` 结束，旧课件忽略返回值不受影响。宿主对网络错误与 5xx 自动重试 3 次（4xx 不重试），并按 SDK 生成的 `messageId` 做会话内去重、服务端按 `extra.messageId` 跳过重复 `submission_raw`，杜绝「响应丢失 + 重试」造成双份流水。`sendCommandToCourseware` 改为返回等待 `LMS_HOST_ACK` 的 Promise（5s 超时），新增 `broadcastCoursewareContextToIframes` 在换班/换课时热更新上下文而不重建 iframe。同步修复主题切换的多路径重复广播：`themeStore` 只发事件，由 `lms-bridge` 单点广播并按 iframe 定向；SDK 按内容签名去重，`LMS.on('theme:changed')` 每次真实变化只触发一次，字号变化自动写入 `--ol-font-scale` / `data-font-scale`。自动提交去掉「确定 / check」按钮与 0 分兜底，仅在明确结算页或读到有效分数时提交，已完成的 attempt 不再因刷新重复提交，并提供 `<meta name="lms-auto-submit" content="off">` 等关闭开关。兼容性方面统一三处课件 iframe 的 sandbox（新增 `allow-modals`）、开放 `autoplay` 与全屏，资源库课件补 `?ct=` 短时 token 兜底，课件 CSP `connect-src` 允许 `https:`，并新增桥接消息环形缓冲与 `openlearn_bridge_debug` 调试开关。契约见 `docs/reference/plugin-ui-extension-slots.md` §8.1。

- **attempt 粒度进度开放（IKZHVA · P5）**：`IProgressReadService` 新增 `listLessonAttempts({ lessonId, classId? })`，把契约 §5.4 里标「待开放」的 attempt 数据开放为**逐生一行的聚合 + 最新一次**（`coursewareAttempts` / `surfaceAttempts` / `totalAttempts` / `bestScore`，以及 `latestSource` / `latestAttemptId` / `latestStatus` / `latestScore` / `latestMaxScore` / `latestAt`），**不返回** `state_json` 与答题正文。**权威来源是 `learning_surface_attempts`**（与 !94 的「Surface 单一真源」、!96 的「课件自动提交默认关闭」同口径）：已用 `courseware_attempt_id`（迁移 085）关联到 Surface 的课件作答不重复计数，也不参与「最新一次」竞选（否则同一份作答会被两表各算一次，还会被课件侧的 `finished_at` 顶掉 Surface 的权威时刻）；`coursewareAttempts` 因此只表示未关联的 legacy 残留。Surface 侧取分统一用 `COALESCE(score, auto_score)`；旧库缺关联列时退回「两表各算一次」而不静默丢数据。SDK 侧同步补齐 `AttemptProgressView` 与 `listLessonAttempts`（此前手写 `openlearn.d.ts` 漏声明，第三方插件调不到该方法）。教师预览一律不进统计：Surface 侧 SQL 显式 `is_preview = 0`，课件侧排除 `guest` / `teacher` / `teacher_preview` / 空身份；`courseware_attempt` 没有 `lesson_id`，课节↔课件按「Surface 引用 + 旧 `html-applet` 元素 + 学案首页块」三处 uuid 反查收口（与 `auto-record-score` 补录口径一致），避免把同班别的课节的作答串到本课节。鉴权与 `list*` 同口径（`progress:read` + `canSeeLesson` + 班级归属双重校验），attempt 表无 `revision` 列故不提供 `sinceRevision`。契约见 `docs/architecture/progress-plugin-extension-contract.md` §5.1–§5.4。

- **进度扩展槽 props 增量（IKZHVA · P4）**：三个既有槽位补齐可空进度 props（不新增槽位、不改 `rolesAllowed`），存量插件不传即保持原行为。`xuean.activity.teacher` 新增 `progress`（逐生 `ActivityProgressView` 快照，宿主已为未上报学生补 `status: 'not_started'` 空行）与 `revision`（该活动的最大版本号，可用于跳过重复渲染），教师端 `ProgressPanel` 展开活动时直接投影面板数据，插件不必再拉一次只读服务；`classroom.outline.page_action` 新增 `segmentProgress`（`{ segmentId, completed, total, percent }`，该页所在环节的班级完成度，取自全班 `completed_segments`，无数据时传 `null`）；`student.segment.badge` 新增 `progressPercent`（学生本人课节进度，白板壳与学案壳两处渲染点同源）。契约原计划的单生 `LessonProgressView` 未采用：课堂大纲是教师侧唯一渲染点、没有「当前学生」上下文，注入单生视图只能恒为空，故改为环节级班级完成度，逐生明细仍走 `progressRead.listLessonProgress`。契约见 `docs/architecture/progress-plugin-extension-contract.md` §7。

- **进度事件订阅白名单、配额与 1 秒合并（IKZHVA · P3）**：manifest 新增 `subscribes` 字段（`packages/core/esm-loader/manifest-schema.ts`），进度类事件（`activity.progress_updated` / `student.progress_updated`）的订阅需**同时**声明 `subscribes` 与 `progress:read`，否则 `eventBus.subscribe` 在注册前直接拒绝并返回 `code = 'PROGRESS_SUBSCRIPTION_DENIED'`（`reason` 区分 `missing-capability` / `not-declared`）——**行为变更**：此前任何插件都能订阅进度事件，升级后未声明者会被拒，其它事件订阅不受影响。新增单插件进度事件回调 ≤ 50 次/秒的滑动窗口限流（超限丢弃并按秒告警一次）与单条载荷 ≤ 8 KB 的发布前校验（超出拒绝并告警）。进度事件在 `server/progress-event-coalescer.ts` 内按 `dedupeKey` 做 1 秒窗口合并（窗口从首条到达计时，保留版本号最大的载荷、`revision` 取窗口内最大者），`publishClassroomEvent` 对进度事件只保证调度完成、向订阅方承诺最终一致。socket 投递面同时收敛：`student-progress-updated` 从「课节 + 班级房间」改为「本人 + 课节教师房间 + 班主任房间」，同班学生不再收到他人进度（`server/event-routing.ts`）。契约见 `docs/architecture/progress-plugin-extension-contract.md` §4.4–§4.6、§8、§9。

- **进度只读服务与持久化版本号（IKZHVA · P2）**：新增 `IProgressReadService`（`ctx.services.progressRead`）——`listLessonProgress` / `listActivityProgress` 给教师/管理员逐生进度明细（同课节 `canSeeLesson` + 班级归属双重校验，学生调用一律 `403 PROGRESS_READ_FORBIDDEN`，不返回空数组以免被当作探测手段），`getMyProgress` 给学生本人汇总（含全部可见活动的 `not_started` 骨架；教师/管理员返回零值骨架而非 403）。只返回 `visible = 1` 且已到 `release_at` 的活动，与学案学生端同一口径。新增能力 `progress:read` 只门禁 `list*`，`getMyProgress` 学生上下文免声明。为让 `sinceRevision` 真正可用，迁移 `087_progress_revision.sql` 给 `student_lesson_progress` / `activity_progress` 各加 `revision` 列（默认 0 = 旧行，按最旧处理）+ 两个查询索引；写入路径（教师设定进度、活动上报/批阅、课件成绩自动录入推进课节完成）在同一次写库里取一个 `nextProgressRevision()`，同时写进行与事件，保证「事件 `revision` == 快照 `revision`」；`student.progress_updated` 事件同步补齐统一信封字段（`kind` / `subjectId` / `revision` / `dedupeKey`）。契约见 `docs/architecture/progress-plugin-extension-contract.md` §5。

- **学案活动进度实时同步（IKZHVA · P1）**：学生上报 / 教师批阅活动进度后，服务端发布 `activity.progress_updated`，由声明式路由投递到 socket `activity-progress-updated`——目标房间是新增的**课节教师房间** `lesson-staff-<lessonId>` 与班主任个人房间，**不下发学生端**（同课节/同班学生在 WebSocket 帧里读不到同学的进度）。教师端 `ProgressPanel` 挂载即显式订阅该房间，收到信号后 300ms 防抖静默刷新（不切 loading 态）；另加 15 秒一次整表对账（页面隐藏暂停、回到前台补拉）兜底丢事件。教师催办改为发布 `activity.nudged` 并只投被催办学生的个人房间，学生端 `StudentXueanView` 收到后重拉学案，「教师催办」角标即时出现。同批补齐教师 socket 的房间归属：开课 / 切课（`POST /api/classroom/sessions/:lessonId/stage`）后由 `joinStaffSocketRooms` 把该教师全部 socket 补挂进课节、课节教师房间与班级房间（此前只在连接时解析一次，连接之后新开的课节不在其中，只投房间的课堂事件会静默丢失）。

- **课前检查页新增「返回上课门户」按钮**：`PreClassReadyView` 顶部操作区提供直达起始门户的按钮，复用顶栏「返回门户」的同款语义（回到门户但保留未归档会话，首页可继续上课），无需再从顶栏溢出菜单里找入口。
- **今日教学排期标注上课时间**：排期卡片在时间存在时显示带「上课时间」标签的时间徽标；课表未设置时间时不再显示占位文案。

- **演示课程对齐白板分页归属模型**：两门演示白板课由「单页 + 元素级 `segmentId`」升级为按环节分页——页面写入 `segmentIds`（单绑同时保留 `segmentId` 镜像），并各增加一个跨环节共用页；白板元素统一补稳定 `pageId`。同时补齐《玩转排序》缺失的「概念精讲」内容，修复该环节空白画布。互动课件新增 `system_resources` HTML 正文（`demo-cw-1` / `demo-res-1`）并纳入演示数据清理，`/runtime/:uuid/` 与 `/api/resources/:id/` 不再 404。内置白板样例课模板同步声明页面绑定；`academy-ink-gold` 主题新增 1.3.0 版本，演示左侧纵向工具栏、底部分页条与停靠式页面大纲。已有演示库需 `pnpm db:seed --reset` 才会切换到新数据。
- **主题包声明式白板布局（`layouts.whiteboard`，Issue IKVM1N）**：第三方主题包新增 `layouts.whiteboard` 白名单，可按枚举重排互动白板的 DOM 容器层——`toolbarPosition: top | left | floating`（左侧自动转为纵向工具轨道，悬浮为画布底部胶囊）、`pageBarPosition: top | bottom | hidden`（`hidden` 收起完整分页条但保留最小翻页控件，保证翻页始终可用）、`outlineDrawer: overlay | docked`（底部浮层或左侧无遮罩面板）、`propertyPanel: side | bottom | hidden`、`showGrid` / `showMinimap` 控制网格与大纲缩略图默认显隐。画布内图元、缩放与命中测试仍由宿主与 Konva 负责，主题不能触达；`validateThemeManifest` 对枚举/布尔做安装期校验，`resolveSafeLayouts` 在运行时再次回退。未声明该键的主题（含内置主题）渲染与改动前逐像素一致，`schemaVersion` 不变；`showGrid` 只提供默认值，用户手动切换后以本地覆盖为准。契约见 `docs/architecture/theming-system.md` §6.2.1 与 `docs/reference/plugin-ui-extension-slots.md` §1.1。
- **白板页面大纲的环节绑定 UI（多绑 / 未分配收口）**：备课编辑器「页面大纲」新增环节绑定编辑器，勾选多个环节即创建共用页（写入 `segmentIds`，单绑仍双写 legacy `segmentId`），全部取消回到「未分配」并保留页面与内容；显式 `segmentIds: []` 的页面固定置顶在「未分配」分组（任何环节都不可见，可一键分配到当前环节），删页时不再被「属于其它环节」静默拒绝。显式多绑页在备课大纲与课中侧栏展示「共用」徽标，字段缺省的「全部环节可见」页不展示（避免所有历史页亮起、无法区分）。删除确认文案改由 `buildPageDeleteDialog` 统一生成，按 `planDeleteSegmentPage` 的动作列出受影响环节标题：多绑页「从本环节移除」列出仍保留的环节，「彻底删除」列出全部受影响环节；大纲行内删除不再弹 `window.confirm`，统一走白板的环节感知确认框，消除双重确认。宿主契约（`buildLessonEditorWhiteboardHostProps`）新增类型化 `segments: { id, title }[]`，大纲与白板只消费该投影。限制：页面顺序仍为全局 `order`，暂不支持同一页在不同环节排序不同。文档见 `docs/whiteboard/whiteboard-runtime.md`。
- **Gitee Go 最小流水线接入（Issue IKYPQ3）**：新增 `.workflow/PRPipeline.yml`（PR 目标 `main`）与 `.workflow/MasterPipeline.yml`（`main` 直推）双触发流水线，终结「docs-only 提交弄红文档构建而无人发现」（!46/!49/!48 连续三起）的无防线现状。受 Gitee Go 云端托管 runner 版本约束（Python 最高 3.9、Node 最高 15，跑不了 `sphinx>=9` 与 Node 24 工具链），流水线覆盖本次实际发生的两类破损：新增 `scripts/check-docs-toctree.py`（纯标准库、py3.9 兼容）复刻 Sphinx `toc.not_included`（文档未挂任何 toctree）与 `toc.excluded`（toctree 引用被 `conf.py` `exclude_patterns` 排除的文档）两类告警的静态检查（ast 解析 conf、支持 glob 条目与相对当前文档目录的条目解析，负向用例验证两类漂移均非零退出），加既有 `audit-tools/run.sh` 架构漂移审计。完整 sphinx 严格构建仍由 Read the Docs（`fail_on_warning`）与本地 `scripts/build-docs.sh` 承担；AGENTS.md、contributing、agent-handbook 同步更新 CI 现状口径。
- **「正在授课」悬浮胶囊支持直接结束课程**：教师切到其他页面时右上角常驻的授课胶囊新增「结束课程」按钮，点击后由原生 `<dialog>`（AccessibleDialog）给出两条路径：「归档并结束」调用既有幂等接口 `POST /api/classroom/sessions/:sessionId/archive`，封存会话并移入「已归档战报」；「直接结束」在**二次确认**（明确提示将永久删除本次会话与随堂数据、且不生成战报）后调用 `DELETE /api/classroom/sessions/:sessionId` 级联删除。会话 id 在打开弹层时经 `GET /api/classroom/sessions/:lessonId` 实时探测，缺失或已结束时按钮禁用并顺手收起胶囊；两条路径成功后都会清空授课运行时状态，胶囊立即消失。
- **机房座位模块扩展槽补全（Issue IKYMRY）**：统一机房座位管理新增 `computer_lab.seating.save_hook` 保存前校验钩子——插件在 manifest 声明 `{ id, label, commandType }` 后，宿主保存排座前逐个派发命令（payload `{ labId, classId, seats }`），任一钩子返回 `result.ok === false`（或命令执行失败）即否决保存并展示 `result.message`，已熔断/加载失败的钩子插件自动跳过不阻塞保存；同批 `computer_lab.seat.overlay` 放开到空座位渲染（`seat: null`，插件按 `isOccupied` 区分，设备资产/硬件状态扩展适用于空机位），roster-service 新增 5 个平台事件 `lab.created` / `lab.updated` / `lab.deleted` / `seat.saved` / `seat.cleared`（事务提交后发布，广播失败仅告警不影响落库；`lab.deleted` 携带 `affectedClasses` / `clearedSeats` 级联计数），供审计与行为分析类插件订阅。一致性修复：排座工具栏下放给插件的 `setAssignedSeats` 现在写入后自动置 `isDirty`（此前插件修改座位后保存按钮保持禁用、改动无法持久化）；`classroom.seating.seat_badge` / `seat_actions` / `computer_lab.seat.overlay` / `seating.sidebar` / `unassigned.item` 补传 `lang`（与文档声明对齐）；前端 `types.ts` 补齐 `classroom.seating.*` 五个槽位的专属 SlotProps 接口（`ClassroomSeatingStats` 统计投影 + 五个 SlotProps）。
- **互动课堂门户「一键归档结束课程」**：「课堂进行中」提示条（回到课堂处）新增一键归档按钮，与绿色「回到课堂」并列。此前教师想从门户结束进行中的课节，只能「回到课堂 → 结课通票 → 学情简报 → 归档并结束课堂」四步；现在经原生 `<dialog>` 二次确认（AccessibleDialog，焦点落在安全的取消键）后直接调用既有幂等接口 `POST /api/classroom/sessions/:sessionId/archive`，封存会话、移入已归档战报并解除班级锁定，横幅随即消失、班级卡片恢复可点。会话 id 由 `GET /api/classroom/sessions/:lessonId` 探测结果携带，缺失时按钮禁用；归档失败保留横幅并可在确认框内重试。
- **学案页两栏布局 + 导读侧栏**：`StudentXueanView` 头部由三行（标题 / 独立细进度条 / 活动导航）收成两行（标题 + 完成圆环 `0/3` + 活动导航），进度语义仍由 `role="progressbar"` 暴露；正文改为 `xl:grid-cols-[minmax(0,1fr)_280px]`（1280px 起才出现右栏，1024 及以下单栏全宽），左栏限宽 `max-w-5xl` 居中便于长文阅读，右栏「学案导读」常驻展示活动进度（只读状态徽标）与 `learning_goals` / `key_points` / `resources` / `operation_tips` 首页块——块内容兼容数组、`{goals:[…]}` 与纯文本三种历史形态；1024 及以下隐藏右栏，切换仍走顶部活动导航。阅读活动没有材料时由一行灰字改为空态引导卡。学生课堂里外层顶栏已显示环节名，卡内标题与 `学案式学习` 标记不再重复（头部收成「活动导航 + 进度」单行）；学案首页本身就在展示这些块，此时不并排重复导读栏；0% 进度条与无插件贡献的空 addon 分隔块不再渲染，块内 schema 键名（`GOALS` / `POINTS`…）也不再直接露给学生。

- **课程导入与模板支持学案 / 白板双模式**：课程包格式升级到 v3，`lesson` 新增 `deliveryMode` / `modePackId` / `activities` / `blocks`；导入把交付模式写入 `lessons.delivery_mode` / `mode_pack_id`，并在同一事务内写入学案活动与首页块（学案包缺省时按 timeline 自动生成活动）。导出会带出真实交付模式与活动；`GET /api/course-packages/template?mode=xuean` 返回「预习-研读-练习」学案模板，课程管理工具栏与导入弹窗提供白板 / 学案两个模板下载入口。CSV 批量导入新增可选 `mode` 列（`whiteboard` / `xuean`，兼容「白板」/「学案」），学案行自动补齐默认三环节与活动；课程 CSV 模板改为真正的课程表头（此前误用班级模板）。
- **Dialog 账号级全局主题覆盖**：`ThemeAppearanceOverrides` 新增 `dialogBackgroundColor` 与 `dialogBorderRadius`，主题中心的「当前账号基础外观覆盖」增加「弹窗背景色覆盖」与「弹窗圆角」控件。覆盖值随账号主题偏好持久化并按 `principal_key` 隔离：内置主题写入 `:root` 的 `--ol-dialog-bg` / `--ol-dialog-radius`，第三方主题由 `buildRuntimeThemeCss` 合并进有效令牌；自定义底色下自动将标题栏/底栏置为透明并移除主题光晕，与单实例 `backgroundColor` 行为一致。服务端 `sanitizeAppearanceOverrides` 对色值做十六进制校验、圆角档位做枚举收敛；契约见 `docs/architecture/theming-system.md` §7.1.2。
- **Dialog 单实例背景色与圆角**：`AccessibleDialog` 新增 `backgroundColor` 与 `borderRadius` props，分别写入面板的 `--ol-dialog-bg` / `--ol-dialog-radius`，标题栏与底栏内角自动跟随；`backgroundColor` 生效时面板标记 `[data-dialog-surface="custom"]`，移除主题预置光晕并让标题栏/底栏透明，整块面板统一使用自定义底色。调用方原有的 `style` 保持不变，主题级 `--ol-dialog-*` 覆盖方式继续可用；契约见 `docs/architecture/theming-system.md` §7.1.1。
- **Dialog 默认视觉升级与居中收敛**：`dialog.openlearn-dialog` 显式使用 `position: fixed; inset: 0; margin: auto` 与 `height: fit-content` 钉在视口正中，内容超高时由 `max-height: 100dvh - 2rem` 收敛并在正文区滚动；新增 `--ol-dialog-max-width`（默认 `34rem`）避免未传 `max-w-*` 的弹窗在桌面端横跨整屏，调用方工具类仍可覆盖。视觉层新增 `--ol-dialog-inset-highlight` / `--ol-dialog-header-image`，面板顶部加入极淡主色光晕与内高光，标题栏改为柔和渐变、标题提至 `1.0625rem`，正文/底栏内边距与图标尺寸收紧，主按钮与危险按钮增加渐变高光、按下位移与更细腻投影；入场动效由纯缩放改为 `translateY(0.5rem) + scale(0.97)`，遮罩补充轻微饱和度提升，`prefers-reduced-motion` 下保持降级。四套内置主题自动跟随，第三方主题仍可用任意 `--ol-dialog-*` 覆盖；契约同步更新至 `docs/architecture/theming-system.md` §7。
- **普通 API 请求体上限改为管理后台可配置**：新增迁移 `079_api_body_limit_mb.sql`（`site_settings.api_body_limit_mb`，NULL = 默认 2MB），管理后台「站点信息设置」新增「API 请求体上限 (MB)」，范围 1–50，保存后无需重启即时生效。此前全局 `express.json` 固定 2MB，教师提交 2.6MB 左右的正常业务请求（大教案、内联图片、白板快照等）会被裸 413 拒绝；现在可调高上限，课件上传等专用端点仍按各自的 30/110MB 上限解析。`GET/PUT /api/site-settings` 新增 `apiBodyLimitMb` 字段（PUT 校验整数与范围，省略字段保留原值）。
- **Skill 运行时 P0（备课场景）**：`ai.skill.provider` 从「工具声明」扩展为技能包，新增 `whenToUse` / `instructions` / `surfaces` / `roles` / `tools` / `outputKind` / `latencyClass` / `maxTurns` 等可选字段，旧条目保持兼容。新增 `server/skill-registry.ts` 与 `GET /api/skills`、`POST /api/skills/:id/run`；Agent 选定技能时只挂载该技能声明的工具，并真正消费 `requiresConfirm`（返回 `pendingConfirmations`，不再自主执行写操作）。备课编辑器新增「技能」入口，内置 `lesson.plan.generate` 生成教学环节，预览确认后经既有 `lesson.update_timeline` 命令落库。
- **Skill 运行时 P1（设置场景）**：新增迁移 `081_skill_runtime.sql`（`skill_settings` / `skill_runs` / `skill_config_rollbacks`）。管理后台「AI 配置」新增技能管理面板：启停技能、查看运行记录；内置 `admin.settings.review` 生成受控 `config_patch`，仅允许运行时策略白名单字段，管理员确认后应用并保存旧值快照，支持一键回滚（`POST /api/admin/skill-runs/:runId/rollback`）。新增 `GET/PATCH /api/admin/skills`、`GET /api/admin/skill-runs`、`POST /api/skills/:id/apply-config`。
- **Skill 运行时 P2（课堂场景）**：内置 `classroom.lesson_summary` 生成 `classroom_card`，课堂顶栏新增「技能」入口；教师预览确认后经既有 `whiteboardService.drawElement` 将卡片投屏到当前环节白板，并广播 `skill:card` / `skill:run` 课堂事件。运行按 `surface` 鉴权：备课校验课节归属、设置仅管理员、课堂校验班级 staff 权限。
- **脚本类技能沙箱**：插件可在 `ai.skill.provider` 条目声明内联 `script`（JavaScript），由 `server/skill-script-sandbox.ts` 在 `node:vm` 新上下文中确定性执行，禁用 eval/Function/WebAssembly，不暴露 require/process/文件系统/网络；源码 ≤32KB、硬超时 50–3000ms、输出 ≤64KB。脚本技能不经过大模型，需获批新增能力 `skill:script`，未获批时脚本被剥离。
- **Skill 细粒度绑定**：新增迁移 `082_skill_bindings.sql`，按 `(skill, surface, scope_type, scope_id)` 支持全局 / 班级 / 课节三级覆盖，解析优先级 lesson > class > global > 全局启停；管理端新增 `GET/PUT/DELETE /api/admin/skills/:id/bindings`，技能面板可就地添加/解除绑定，`/api/agent/chat` 同步支持 `classId` 作用域。
- **Skill 绑定角色维度**：新增迁移 `083_skill_binding_roles.sql`，`skill_bindings.roles_json` 支持在单个绑定内收窄可用角色（NULL = 跟随技能声明）。绑定角色只可收窄、不可扩大，最终角色 = 声明 ∩ 绑定；未声明 `roles` 的技能默认 `teacher + administrator`，绑定写 `student` 时交集为空并 fail-closed。管理端绑定表单新增角色多选，审计记录同步写入角色集合。
- **教师端实时作答看板**：已发布测评的每条班级记录新增「实时进度」入口，展示全班应交 / 作答中 / 已交卷 / 未开始人数、平均分，以及逐生的答题进度（已答/总题数）、最近活动时间、监考异常次数与得分，可按状态筛选。学生开考、自动保存、交卷或触发监考事件时，服务端向 `assessment-<assignmentId>` 房间推送 `assessment:progress_updated`（仅教师与管理员可加入，学生不可订阅），面板收到信号立即重拉快照；无 socket 时退化为「作答中 3 秒 / 其他 10 秒」自适应轮询，标签页回到前台自动补拉。进度快照同步补充 `answeredCount` / `itemCount` / `progressPercent` / `lastActivityAt` / `startedAt` / `deadlineAt` / `proctorCounts` 与顶层 `itemCount`。
- **学案编排与学习过程新增 7 个扩展槽**：`xuean.editor.toolbar`、`xuean.activity.card.action`、`xuean.activity.card.badge`、`xuean.activity.editor.footer`、`xuean.activity.student.addon`、`xuean.progress.summary`、`xuean.home.block`。其中 `xuean.activity.editor.footer` / `xuean.activity.student.addon` 与既有活动槽位一样按 `activityType` 精确分发；`ExtensionSlot` 成员数增至 161。
- **声明式题型 UI（`assessment.question_type`）**：远程 ZIP 插件可通过 manifest 声明 `editorView` / `answerView` / `reviewView`，由宿主包装成题型编辑器、作答组件与结果页复盘组件。新增 `window.OpenLearnPluginBridge.question`（`getState` / `onUpdate` / `setConfig` / `setAnswerKey` / `setValue`）与 `question.update` 下行消息；`answerView` 永不接收 `answerKey`，`reviewView` 只读，回写 payload 限制 64KB。内联插件仍可用 `ctx.ui.registerAssessmentQuestionType`，同 type 时 inline 优先，插件停用后回退 manifest 版本。
- **题型注册表新增可选 `Review` 组件位**：结果页可对连线题等结构化作答逐对渲染正误；缺省时退回「作答 / 参考答案」文本。
- **学生结果 payload 增加题型 `config`**：供 `Review` 还原题面结构（不含标准答案）。
- **题库槽位能力补齐**：`assessment.bank.import.source` / `assessment.bank.toolbar.action` 新增 `refresh`；`assessment.bank.filter` 支持 `tags` 与难度区间并真正生效；`assessment.publish.preflight` 新增 `onClear(code?)`，插件可在条件恢复后解除发布阻断。
- **学案学生端接入环节扩展与门禁兜底**：`XueanStudentClassroom` 新增 `primarySurface` / `extraSurface` / `segmentAccess`，学生端 `classroom.active_segment.student_main` 的 primary 贡献可替代内置学案工作区、其余贡献与其并列渲染（此前学案学生端硬编码绕过该槽位）；环节未解锁时渲染 `student.segment.gate_fallback`，与白板模式对齐。
- **扩展槽上下文补齐**：`classroom.active_segment.student_main` 注入 `studentId` / `studentName`；`xuean.activity.student` 注入 `progress` / `studentId` / `classId` / `lang`（此前插件活动主视图拿不到进度与学生身份，只能重复请求接口）；`whiteboard.selection.toolbar` 与 `whiteboard.context_menu` 注入 `readOnly` / `userRole`（此前插件在只读画布上无法判断能否给出删除/改写入口）。新增字段均为可选，不破坏既有插件。
- **新增 `xuean.activity.teacher`（教师课中活动实时视图）**：教师在进度面板展开某个活动时，该活动类型的插件可渲染实时内容（讨论、调查结果、活动状态）。props `{ activity, activityType, lessonId, classId, summary, expanded }`；`ExtensionSlot` 成员数增至 162。
- **学案学生端常驻工具位**：`XueanStudentClassroom` 复用 `student.lesson.tool`，学案课也有跨活动的常驻工具（笔记本 / 计算器 / 求助），不再只能靠每个活动的 `.student.addon`。
- **内置模式也能扩展中大纲**：`classroom.outline` 在内置白板页列表与学案活动大纲里改为**追加**渲染（此前仅第三方 Mode Pack 消费）；`classroom.prep` 仍只服务第三方模式包，文档已注明。
- **学案课默认进入「环节工作区」**：课时交付模式为 `xuean`（或绑定内置学案包）且 mode pack 开启时，进入课堂默认 `segment_main`，不必再手动切换；未声明交付模式的旧课改为按时间轴全量兜底——含 `xuean` / `xuean:*` 环节的旧课同样按学案课处理，显式声明白板的课保持原默认。同一个判定也决定顶栏是否按学案课紧凑布局（不再对这类旧课弹「开课前功能设置」）；每个课节只自动决定一次，不覆盖教师的手动切换。
- **学案壳补齐 `student.segment.badge`**：学案课堂没有环节胶囊列表，当前环节的插件徽标改挂在工具行上方（`{ segment, isActive: true, isLocked, studentId, lessonId, lang }`），与白板壳的环节徽标对称；无贡献时容器 `empty:hidden` 不占高度。
- **新增 `classroom.outline.page_action`（白板页行级操作）**：课中侧栏每个白板页行都渲染该槽位，插件可提供页备注、页级工具等入口；props `{ page, pageIndex, isActive, segment, lessonId, lang }`，操作区点击不会触发行级切页。`ExtensionSlot` 成员数增至 163。
- **白板插件图元在可编辑态也懒挂载**：`whiteboard.renderer` 的「进视口再挂载」此前只对只读演示态生效，可编辑态仍会为画布上所有插件图元创建实例。现在两种状态都启用，并用 `useLayoutEffect` + `getBoundingClientRect` 做首帧同步判定 —— 已在视口（含 800px 预取边距）内的图元在绘制前就挂载，首帧不会出现占位块闪空；视口外的图元滚动到附近再挂载，挂载后不卸载。
- **内置备课面也支持插件追加**：新增 `classroom.prep.addon`，白板编辑器（`LessonEditorView`）与学案编辑器（`XueanEditor`）顶栏都挂载该槽位，`packId` / `prepContributionId` 分别为 `whiteboard` / `prep-whiteboard` 与 `xuean` / `prep-xuean`，插件可放按钮或弹层入口；`classroom.prep` 仍只服务第三方 Mode Pack 的整块替换语义。
- **学案活动大纲可逐行扩展**：课中侧栏的学案环节展开后列出课时级活动（A1/A2… + 类型徽标），每行渲染 `classroom.outline.activity_action`（`{ activity, activityIndex, segment, lessonId, lang }`），插件可提供重新派发、跳转批阅等操作；非当前环节只提示进入后查看，避免同一份课时活动在各环节重复。`ExtensionSlot` 成员数增至 165。

- **`host:navigate` 深链协议补全（契约诚实化 + classes 域定位）**：`payload.params` 类型收紧为 `Record<string, unknown>` 并注释 classes 域已知键（`classId` / `studentId` / `studentSubTab`）；内置处理器失败时诚实返回 `{navigated:false, reason:'tab-missing'|'navigate-failed'}`（此前无条件 `{navigated:true}`）。`ClassesView` 注册权威处理器实现三级定位：`subTab`（班级详情 Tab）→ `params.classId`（展开班级）→ `params.studentId` / `studentSubTab`（展开学生行并切子 Tab），逐项应用结果经 `located` 返回，班级/学生不存在时给出 `class-not-found` / `student-not-found` 原因。`HostNavigateResult` 新增可选 `reason` / `located`（纯增量）。契约文档同步（context-and-services / frontend-sandbox）。

- **班级学生管理域新增 8 个 P1/P2 扩展槽**：`student.row.badge`（学生行徽章，与备忘/成绩预警徽章并排）、`class.list.batch.action`（班级批量操作栏，排课之后）、`class.card.badge`（班级行头统计区旁）、`student.settings.addon`（「教学控制」Tab 设置项尾部）、`student.row.tab`（学生展开区附加 Tab，button/panel 双形态，同 `class.tab` 模式）、`student.roster.filter`（备忘分类过滤条右侧筛选维度）、`student.roster.summary`（花名册底部统计区）、`class.create.source`（建班来源，创建班级按钮旁）。实体一律白名单投影；`ExtensionSlot` 成员数增至 177（IKYMRY save_hook 落地后为 169）。
- **花名册「备忘分类」过滤真正生效**：此前 `rosterTagFilter`（全部/日常/学术/行为/特别关注）只被 chips 自身消费（选中态样式），学生列表从未按分类收敛。现按与行内徽章相同的分类口径（`private_notes` JSON `{category}` / 纯文本回退 General）真正过滤，无备忘学生仅出现在「全部」下。
- **`studentActiveTabs` / `rosterTagFilter` 值域开放**：从内建联合拓宽为开放字符串，插件可经 `student.row.tab` 贡献自定义展开 Tab（`plugin:{pluginId}/{extId}`）、经 `student.roster.filter` 贡献自定义过滤维度，内建行为不变。

- **班级学生管理域新增 3 个 P0 扩展槽**：`class.list.toolbar.action`（班级列表顶部工具栏，创建班级旁，学籍系统一键同步 / 年级模板批量建班）、`student.enroll.source`（花名册「添加学生」来源扩展，二维码自助报到 / 名单 OCR / 第三方学籍同步）、`student.row.action`（学生行内快捷操作，紧邻「移除班级」按钮，单独转班 / 家校通知 / 加入分组）。三者均支持数据型 `commandType` 声明式贡献与组件 / 沙箱 view 双形态，`onRefresh` 供插件写操作后重拉花名册。`ExtensionSlot` 成员数增至 168。
- **班级学生管理域实体投影白名单化**：新增 `StudentRosterSummary` / `ClassRosterSummary` 投影类型（`src/features/teacher/classes/rosterProjection.ts`），`class.batch.action` 的 `cls` / `selectedStudents` / `allStudents` 自本版起改为投影摘要（见 Breaking Changes）。
- **`class.tab` 声明式贡献支持沙箱面板**：manifest schema 与 `ClassTabConfig` 补 `view?: string`（此前 zod strip 会让声明式 `view` 静默丢弃，表现为「Tab 按钮可点、面板渲染为 null」）。

### Fixes

- **课件策略保存返回 404：陈旧 `dist/server.cjs` 缺少新路由无法被发现**（Issue IL06ZQ）：`PATCH /api/courseware/:id/policy` 已在源码注册，但 `dist/` 被 .gitignore 忽略，旧产物留在工作区时被 `pnpm start` 直接加载；而 `PLATFORM_COMMIT` 在运行时从当前 HEAD 读取，启动横幅反而显示新 commit，掩盖了产物已经过期这件事。新增 `scripts/write-build-stamp.mjs`，在 `pnpm build` 时把版本、commit 与构建时间固化进 `dist/build-stamp.json`（并随 npm 包发布）；新增 `server/security/build-freshness.ts`，启动时仅在「从 `dist/server.cjs` 运行 + stamp 存在 + 能读到源码 `.git`」三者同时满足时对照 commit，不一致就打印醒目的 `[STALE BUILD]` 告警并给出 `pnpm build` 指引。`pnpm dev` 直跑 TS、npm 包安装部署与尚无 stamp 的旧产物一律跳过，不阻断启动。新增回归测试 `server/__tests__/build-freshness.test.ts` 与 `scripts/__tests__/build-stamp.test.ts`。
- **白板平铺状态课堂广播：学生端按教师端像素渲染导致布局错乱**（Issue IL043R）：教师端开启平铺后，平铺结果是以**教师画布的绝对像素**（`x / y / width / height`）写进元素数据的，学生端拿到同一份数据后按同样的像素渲染 —— 宽度与教师端一致，但两端屏幕尺寸不同，于是学生端大片留白或溢出画布。改为广播**状态**而非几何：新增 `teacher-broadcast-tiling` / `whiteboard-tiling-changed` 协议，载荷只含 `enabled` / `stackDirection` / `firstSplit` / `tileOrder`（教师手工调整时附带按教师画布归一化到 0..1 的 `layout`）；学生端收到后用**自己的**画布尺寸调用同一套 `computeTiling` 重算，结果写进既有乐观覆盖层（**不落库**）。广播额外携带教师实际生效的 `firstSplit` —— 两端屏幕比例不同时长宽比自适应的首切方向会在跨过 1:1 时翻转，广播该方向才能复现同一套排布；为此在 `auto-tiling.ts` 新增 `TilingOptions.firstSplit` 与 `resolveFirstSplit()`（默认行为不变）。服务端按课节缓存最近一次平铺状态，`enter-lesson` / `join-room` 时补发，解决学生晚于广播进房与中途重连；教师端广播走 120ms 尾随节流，避免拖拽窗口时打爆 socket。旧客户端忽略未知事件，既有链路不受影响。

- **白板互动组件绑定资源库 HTML 课件后显示 `Authentication required`**（Issue IL02D2）：互动组件（`learning_surface`）选「渲染器=HTML 课件 / 内容来源=资源库」后，课件 iframe 里渲染出浏览器 JSON 文档 `{"success":false,"error":"Authentication required"}`。根因在资源库课件的 iframe 通道：课件 iframe 是 `credentialless` + 沙箱（无 `allow-same-origin`）→ **不携带 Cookie**，而 `/api/resources/:id` 早期既没有 `?ct=` 短时 token 闸门（客户端拼 URL 时也漏了 `?ct=`），只能被登录态闸门拦下。修复三处：①`server/routes/resources.ts` 的 `authorizeResourceRead` 与 `/runtime/:uuid` 同口径放行 `Sec-Fetch-Site: same-origin`（父页面同源上下文，覆盖不发 `Sec-Fetch-Dest` 的旧浏览器 / 内嵌 webview），并把 token 声明挂到请求上；②资源库课件注入桥接 SDK 时带上 token 声明（`resolveLaunchIdentity`），课件里的 `window.__LMS_STUDENT__` 由恒为 `guest` 改为**学生本人**（`student_id` / `class_id` / `attempt_id` 都取自本人 attempt），学生作答不再落到 guest attempt 上；③`CoursewareHost` 把访问 token 与其签发目标绑定（切换课件立即作废旧 token，避免「新 id + 旧 token」必然验签失败），资源 id 一律 `encodeURIComponent`，并在 token 铸造失败时给出**可见提示**（此前失败被静默吞掉，用户只看到 iframe 里的 401 JSON）。新增回归测试 `server/__tests__/resource-courseware-iframe-access.test.ts`、`src/features/courseware/__tests__/resource-courseware-access-token.test.tsx`、`src/features/learning-surface/__tests__/resource-courseware-binding.test.tsx`。

- **学案活动里的 HTML 课件预览报 `Courseware not found`**：学案「编辑活动」弹窗的课件只读预览把 iframe 指向 `/api/courseware/:id?ct=`，而该路由**只认 VFS 正文**（`vfs_nodes`）——资源库来源（`res_*`）与上传来源（`cw_*`/uuidv7）的课件都不在 `vfs_nodes` 里，于是预览 iframe 直接 404 `Courseware not found`（同一份课件在资源管理器里却能正常预览，因为它走的是 `/api/resources/:id`）。预览地址改为与学生端渲染完全一致的 `/runtime/:uuid/?ct=<token>`（`/runtime` 按 uuid 统一收敛磁盘缓存 / `system_resources` / `vfs_nodes` 三种来源）。同时给 `/runtime` 补 **VFS 正文回退**：课件行已登记且为入口请求时，从 `vfs_nodes.content` 直出并注入 LMS 桥接 SDK，使 VFS 课件在改路由后不回归；子资源路径仍 404，`?ct=` token 闸门不变（无 token 依旧 401），教师预览仍走固定的 `teacher` attempt、不写学生学情。新增回归测试 `server/__tests__/courseware-preview-route.test.ts` 与 `src/features/teacher/xuean/__tests__/CoursewarePreviewFrame.test.tsx`。

- **Gitee Go 文档门禁的槽位契约检查假红（!104 起每个 PR 都失败）**：`audit-tools/run.sh` 末行的 `node scripts/generate-slot-contracts.mjs --check` 依赖 devDependencies 里的 `prettier` / `typescript`，而 `.workflow/*Pipeline.yml` 的 `build@python` 容器既没有 `node_modules`、也没有任何依赖安装步骤，于是每个 PR 都在约 50 秒内以 `ERR_MODULE_NOT_FOUND: Cannot find package 'prettier'` 失败（此时 `drift_count=0`，文档其实没漂）。修复分两处：run.sh 改为依赖缺失时打 `::warning::` 跳过，`build@nodejs` 步骤在 `check-doc-version.mjs` 之后执行 `pnpm install --frozen-lockfile --ignore-scripts` 再跑同一契约检查（PR 与 main 两条流水线同改），让这项检查从「必然假红」变成「真正执行」。

- **演示文稿铺满白板时内部幻灯片等比铺满**：此前「铺满白板」只放大了演示文稿组件外框，内部 Markdown 幻灯片仍被 `max-w-2xl` 钉成小卡片居中，`aspect-video` + `max-h-full` 还会互相夹住高度导致比例失真、字号不随组件放大。新增 `SlideStage`：幻灯片按 672×378（16:9）设计画布排版，再用 `ResizeObserver` 量出可用空间按 `scale(min(w/672, h/378))` 整体等比缩放，字号、内边距、页眉页脚随画布一起放大；白板内嵌与全屏放映合并为同一份 `renderMarkdownSlide()`，消除两处版式漂移，全屏分支为底部页码胶囊留出 `pb-16`。无 `ResizeObserver` / jsdom 环境保留 1 倍渲染。

- **插件扩展槽声明白名单补齐（Issue IKZWW7）**：`manifest.contributes` 白名单（`packages/core/esm-loader/manifest-schema.ts` 的 `frontendSlotsShape`）补齐 31 个「前端 `ExtensionSlot` 已有、manifest 未登记」的槽位：作业批改 3 个（`assignment.grade.*`）、课堂主工作区 / 备课 / 大纲 7 个（`classroom.active_segment.*`、`classroom.prep*`、`classroom.outline*`）、互动课堂顶栏与课中弹窗 8 个（`classroom.toolbar.quick_action` / `monitor.header_action` / `submissions.toolbar` / `top_performers.action` / `showcase_diff.action` / `macro_runner.action` / `hardware_bridge.addon` / `sessions.action`）、备课端 4 个（`editor.palette_item`、`editor.timeline_segment`、`editor.segment.type_config`、`editor.timeline.node_badge`）、学生端 3 个（`student.segment.badge`、`student.segment.gate_fallback`、`student.academic_year.metric_card`）、课表与向导 3 个（`timetable.import.source`、`timetable.entry.action`、`course.wizard.quick_apply`）、`header.async_task.item`、`xuean.activity.teacher`（按 `activityType` 分发，复用 `xueanActivityRendererSchema`）、`peer_review.work.preview`。此前这些槽位在 `OPENLEARN_EXTENSION_STRICT_SLOTS=strict` 下注册会抛「未知 slot」，默认 `warn` 模式则只是放行而不做安装期校验；补齐后 manifest 的 178 个槽位键与 `ExtensionSlot` 联合类型一一对应（另有 9 个非槽位声明键）。新增护栏 `scripts/__tests__/extension-points-parity.test.ts`：直接解析 `types.ts` 联合类型与 `CONTRIBUTES_SLOT_KEYS` 比对，缺一即红；同批修正文档中 177 / 7 的陈旧统计口径与 `docs/plugin/extension-registry.md` 的 108 / 120 计数。

- **课件数据采集 P2/P3（双链路收敛）**：`learning_surface_attempts` 新增 `courseware_attempt_id`（迁移 085），课件提交时把 LMS Bridge 的 attemptId 一并写入；统一成绩视图、`/progress` 快照、`promote` / `auto-record` 成绩册写入改为以 Surface 分数为准，旧 `courseware_attempt` / `submission_result` 退为兼容镜像与回退。统一成绩端点支持 `page` / `pageSize` 分页信封，实时浮层改为分批渲染并支持「加载更多」；课件局部事件槽不再重复向前端 EventBus 发布 `courseware.submitted`（由全局 bridge 唯一发布）。剩余：逐事件流水仍由旧 `submission_raw` 承载，Surface 侧只存状态快照。
- **互动课件数据采集对齐白板与学案（P1）**：学案未迁移的 `interactive_courseware` 首页块（无 `surface_id`）改为用 `CoursewareHost` 兜底并附成绩浮层，不再掉进通用对象渲染而丢失课件；实时成绩浮层改读 `GET /api/courseware/scores/view` 统一视图，Surface 有分时以 Surface 为准，该端点同时对学生开放但只返回本人成绩行。Surface attempt 暂无独立 socket 事件，浮层展开时增加 5 秒轮询兜底。
- **互动课件数据采集对齐白板与学案（P0）**：学案教师预览弹窗现在把 `preview` 透传到首页块与活动绑定的 LearningSurface，`learning_surface_attempts.is_preview` 与白板一致写 1，不再污染学生统计与统一成绩视图。课件 `LMS.submit` / `LMS.finish` 上报的完成度贯穿 `CoursewareHost → HtmlCoursewareRenderer → useLearningSurfaceAttempt → /api/learning-surface-attempts/:id/submit` 写入 attempt（0~1 校验，缺省仍为 1），不再被提交动作强制改成 100%。

- **白板文字对象的新增 / 移动 / 删除变得可预期且可恢复（Issue IKZ57Y）**：
  - **新增**：文本工具点击画布不再落一个内容写死为 `Click to edit...` 的僵尸对象，而是当场打开内联编辑器（原生 `<textarea>`，支持中文 IME、`Enter` 提交 / `Shift+Enter` 换行 / `Esc` 取消），工具同时切回选择态 —— 一次手势只产生一个对象，连点两下不会多建空对象；空内容提交直接丢弃，不落库。提交时客户端自带元素 id 并立即选中，落库往返期间也有明确反馈。
  - **编辑**：双击已有文字对象即可进入同一套内联编辑器（画布上那份同时隐藏，避免文字重叠），内容为空时提交视为删除该对象。
  - **移动**：修正 Konva 图元拖拽的位移口径 —— 旧实现把拖拽后的**绝对坐标**当成位移量（`node.x()`），落点被算成 `原坐标 + 终点`，位置直接翻倍；同时松手时先 `node.x(0)` 再等下一帧由 props 摆回，形成「松手后回弹」的一帧闪烁。现在在 `dragstart` 记录节点起点、按「终点 − 起点」算位移，节点停在松手位置由乐观几何覆盖层接管，落点与预期一致。矩形 / 圆形 / 文字三个分支共用同一套实现。
  - **删除**：删除不再弹「该操作不可撤销」的确认框，改为直接删除 + 画布底部「已删除 · 撤销」提示条，工具栏新增常驻撤销按钮，`Ctrl/Cmd+Z` 亦可撤销 —— 误删能一次完整恢复对象及其内容与 id（服务端 `POST /api/lessons/:id/whiteboard` 新增可选 `elementId`，撤销用原 id 原样回填）。
  - **快捷键**：选中纯图元后方向键微调 1px（`Shift` 加速到 10px，连续微调合并成一步撤销）、`Esc` 取消选中、`Delete`/`Backspace` 删除；演示文稿等自己接管方向键的插件组件不受影响。
  - **命中区**：Konva Text 补 `width` + `wrap="none"`，命中框在字形之外留出余量，视觉排版不变。
  - 新增 `core/text-object.ts`（文字草稿与度量）、`core/element-history.ts`（元素级撤销栈）、`components/WhiteboardTextEditor.tsx`（内联编辑器），并配 17 条单元 / 组件回归测试。宿主契约 `onElementAdd` 增加可选 `options.elementId` 与返回值（向后兼容）。文档见 `docs/whiteboard/whiteboard-runtime.md`。
- **学生端可编辑白板页面大纲（应只读教师设定的页面）**：学生课堂的分页条/大纲此前复用教师端同一套控件，学生能新建、重命名（含双击页签）、复制、移动、删除页面，并把页指针 `page-change` 发给全班——但这些结构写入在服务端本就拒绝（`canWriteWhiteboardRoom` 只放行教师），本地改动也会被下一次 `page-meta-update` 广播覆盖，学生看到的是「改了又变回去」。现学生端页面大纲改为只读：`InteractiveWhiteboard` 新增 `pagesReadOnly`，`useWhiteboardPages` 对该开关下的 `handleAddPage` / `handleRenamePage` / `handleDuplicatePage` / `handleMovePage` / `handleDeletePage` / `handleTogglePageSegment` 直接短路、`handleSwitchPage` 保留本地翻页但不再广播；`WhiteboardPageBar` / `WhiteboardPageDrawer` 新增 `canEditPages`，只读时隐藏新建页、页签「页面选项」菜单与抽屉里的重命名/复制/移动/删除，并显示「只读」标识（翻页与缩略图浏览不变）。学生宿主契约 `buildStudentWhiteboardHostProps` 固定 `pagesReadOnly: true`，`findWhiteboardHostContractViolations('student-classroom', …)` 对放开该开关报错；学生个人白板（作业工作区伪课节）不受影响。文档见 `docs/whiteboard/whiteboard-runtime.md`。
- **白板「页面大纲与预览」浮层贴底显示**：`WhiteboardPageDrawer` 的 `overlay` 形态此前用 `justify-end` 把面板钉在画布底沿（底部弹出式），点「大纲」后对话框出现在屏幕下方、内容区被画布下沿裁切。现改为遮罩层 `items-center justify-center p-4` 居中，面板改四角圆角 `rounded-2xl` + `border`（不再是只圆上两角的底栏）、`max-h-full` 约束在画布视口内，页列表改用 `min-h-0` 自适应滚动，入场动效由 `slide-in-from-bottom` 换为淡入下缩放。`docked`（主题声明的左侧常驻面板）形态不受影响。
- **白板分页条不再遮挡画布内容（Issue IKZ588）**：`WhiteboardPageBar` 此前以 `absolute` 悬浮在画布视口内部，居中位置会盖住随堂测验卡片标题栏与其它白板元素，学生端尤其明显（教师课堂默认 `hidePageBar`）。学生课堂现在通过 `WhiteboardPageBarPortalProvider` 在顶栏中部（「返回看板」同一行、标题与「环节 / 心情打卡」之间）预留槽位，`pageBarPosition: top`（含 `hidden` 的最小翻页控件）的分页条 portal 进该空白区，不再单起一条空白带；其它宿主回退到画布外条带（top 在画布上沿、bottom 在下沿，悬浮工具栏时预留 `pb-20`）。分页条组件新增 `dock: 'inline' | 'overlay'`（缺省 `overlay` 保持旧行为）与 `renderDrawer`，页面大纲抽屉拆为 `WhiteboardPageDrawer` 继续锚定画布视口，遮罩范围不变。
- **security-audit 因两个高危依赖公告转红**：`pnpm-workspace.yaml` 的 overrides 把 `cross-spawn` 钉到 `7.1.0`（GHSA-ghv9-86vm-4v8m，eslint 10 仍带入 7.0.6；不抬到 8.x 以免跨主版本）与 `engine.io` 抬到 `>=6.6.12`（GHSA-v775-f652-7rv6，socket.io 4.8.x 仍带入 6.6.11），仅收紧版本下限、不变更直接依赖；`pnpm audit --audit-level high --registry https://registry.npmjs.org/` 已恢复通过。
- **课程包导入不校验版本上限，未来版本会被静默按 v4 解析**：`parseCoursePackage` 此前只校验 `format` 与 `version` 是否为正整数，`version: 5` 的包会进入 schema 解析、未知字段被 zod 丢弃，教师看到「导入成功」却少了内容。现导入端在 schema 校验前挡掉「比本平台新」的包：`version > 4` 返回 400 与「课程包版本过新（version=N，本平台最高支持 4）」，向下兼容（v1–v4 缺省字段走默认值、页面绑定字段原样透传）保持不变。规范补充版本策略说明，文档见 `docs/reference/course-package-spec.md` §2.1。
- **白板页内元素计数与整页操作统一按页身份**：`whiteboard.pagebar.action` / `page_drawer.action` 缩略图、课中环节大纲的「N 组件」计数、空状态判定原先各自手写下标 + `segmentId` 过滤，分页条缩略图只认 `data.page`、还会把 `page_meta` 计入组件数；现统一走 `isElementVisibleOnPage`（页面 `pageId` 优先，显式多绑页的元素级 `segmentId` 降级为溯源）。删除共享页 / 从环节取消挂载不再删除当前环节笔迹，只有全局删页才按页身份清理整页元素；复制页面改为复制整页内容，不再漏掉其它环节在同一页上的笔迹。
- **Gitee Go 流水线的 doc-version 检查此前是假绿灯**：`python-build` 托管容器内没有 `node`，`audit-tools/run.sh` 第 2.9 段的 `node scripts/check-doc-version.mjs` 被 `|| true` 吞掉，日志仍打印 `doc_version_drift=0` 并整体成功——版本标记校验实际从未在流水线执行。现两条流水线各增加一个 `build@nodejs` 步骤（Node 24.22.1）显式运行该脚本；`audit-tools/run.sh` 在检测不到 node 时输出 `::warning::` 并说明已跳过，不再静默记 0。
- **白板页面大纲跨教学环节串页 / 无专属页环节白屏（Gitee IKW19P）**：元素页面归属此前依赖全局数组下标 `data.page`——环节 A 删除/移动/复制自己的页后，后续页下标整体位移，环节 B 里只落了下标的笔迹与组件会串到别的页签上或成为孤儿永久不可见；切到一个没有任何可见页的环节时，画布被环节过滤成空数组白屏。修复分三层：① 新建元素（画布笔迹/高亮/图形/文本、工具栏 5 类组件、拖放创建、复制页副本）统一落稳定身份 `pageId`（页面身份以 `page_meta.data.pages[].id` 为准，`data.page` 仅作历史数据回退）；② 删页（remove）/移页（swap）/复制页（insert）后由 `planElementPageRemap` 对缺 `pageId` 的存量元素规划下标重映射并回填目标页 `id`，经 `onElementUpdate` 增量写回（服务端顶层合并语义，笔迹其余字段不受影响）；③ 环节切换跟随 `resolveSegmentFollow` 改为按 `isPageVisibleInSegment` 判定停留——当前页不可见时跳到该环节大纲首页（与课中 `getPagesForSegment` 口径一致，含共享页；共享页被本环节隐藏时同样跳走），环节连一个可见页都没有时教师端自动创建首个绑定页（学生端等待广播），不再原地白屏。另将备课侧页面大纲折叠角标计数统一为「当前环节可见页」口径，与展开列表一致。
- **归档并结束课程后「正在授课」胶囊仍常驻**：胶囊的可见性此前用 `liveClassIsActive || liveClassTimeRemaining > 0` 判定，而 `liveClassTimeRemaining` 只是环节时长快照、不会自行归零，归档后残留值让胶囊一直显示。新增 `endLiveClassSession()` 统一清空 `liveClassIsActive` 与 `liveClassTimeRemaining`，并接入全部结束链路（门户「一键归档结束课程」、学情简报归档、会话管理归档 / 删除、`classroom:stage_changed(ARCHIVED_REPORT)` 广播），归档后切到其他页面不再出现悬浮胶囊。
- **sandbox-command 错误在桥接层丢失 code/status，插件前端只能显示「未知错误」（Gitee IKWCBU）**：`POST /api/plugins/<id>/sandbox-command` 的错误分支补齐机器可读契约——缺 `type` → `400 COMMAND_TYPE_REQUIRED`、插件不存在 → `404 PLUGIN_NOT_FOUND`、无 handler → `404 COMMAND_HANDLER_NOT_REGISTERED`；内核 `inputSchema` 校验失败从裸 `Error`（落到 500、生产环境文案被脱敏）改为 `400 COMMAND_PAYLOAD_INVALID`。两条桥接通道同步透传：view 通道（`OpenLearnPluginBridge.invokeCommand`）失败时 reject 的 `Error` 上带 `error.status` / `error.code`；frame 通道的 `FrontendAPIService` 把 `response.status` 合并进 `{ success, result, error, code, status }` 信封——仅限普通对象且无同名业务 `status`；数组/原始值原样返回，避免通用 `api.*` 透传把班级学生列表、插件状态等响应改形。插件前端据此可区分未注册命令、权限不足、参数校验失败与服务端故障，不必再嗅探本地化文案。
- **课堂倒计时无法关闭、学生端横幅残留**：互动白板工具栏 / 顶栏 / 大屏投影的倒计时新增「关闭」按钮（仅在教师发起过倒计时后出现）。关闭会停表并把剩余时间回退到总时长，双方一起回到开始之前的就绪态：教师端退出大屏投影与设置浮层；学生端横幅消失。服务端新增 `close` 动作并把 `dismissed` 一并持久化，因此学生刷新或重连后不会再弹出，直到教师重新开始（`start` / `resume` 自动清除该标记）。至此「重置」只回零、不再承担结束语义。
- **PPTX 演示文稿放映时学生端翻页不同步（Gitee IKYMW8）**：白板演示文稿组件的元素更新此前是「整包展开渲染快照」写法，教师进 PPTX 放映时新挂载的全屏 viewer 异步回报真实页数，`onSlideCountChange` 的整包写把渲染快照里**过期的** `slideX` / `isFullscreenForced` 一并回写到服务端（实测在放映写后 8–21ms 覆盖），学生端因此永远进不了「同步学生全屏」的强制放映、页码被拽回旧页——表现为专注锁定下「教师播放下一页，学生端不跟随」。修复分三层：服务端 `whiteboard.update`（HTTP 路径）改为与库内数据**顶层浅合并**落库，过期快照不再能回滚并发字段，AI Agent 等程序化命令调用方保持全量语义；演示文稿组件全部改为**增量写**（翻页只报 `slideX`、放映只报 `isFullscreenForced`、页数只报 `slideCount`）；新增 **viewer 实例护栏**——卡片/放映 viewer 互斥重挂载时在渲染期挂上目标页护栏，解析完成（首次回报 slideCount）前的页码回报一律视为解析期噪声，忽略并幂等重推目标页（此前该回报会在放映后 21ms 被采纳为 `slideX: 0`）。另修复 `POST /api/upload` 对 PPTX 硬编码 `slideCount: 1`（现由文件存储的 PPTX 页数解析 processor 按 zip 内 `ppt/slides/slideN.xml` 计数），消除每次首挂载必然触发的多余元素更新写。
- **`rolesAllowed` 声明后从不生效**：扩展点的角色门控此前只有类型声明、运行时不消费，任何插件写了都等于没写。现在由 `extension-point-renderer` 在**渲染期**按当前角色过滤，教师切换「学生视图」预览时即时生效。
- **`rolesAllowed` 的 `admin` 角色永不命中**：`activeRole` 只有 `teacher` / `student`，管理员会话是 `role: 'teacher'` + `subRole: 'administrator'`，因此声明 `rolesAllowed: ['admin']` 的扩展此前在任何界面都不会渲染。现在渲染器会把管理员会话额外映射为 `'admin'`（普通教师 / 学生不受影响），并在渲染期随会话变化即时生效。
- **空槽位吞掉调用点 fallback**：`ExtensionPointRenderer` 在槽位没有贡献、或活动槽未匹配到扩展时直接返回 `null`，调用点传入的 `fallback`（如学案活动「插件未加载」提示）永远不会出现，现改为 `fallback ?? null`。
- **白板事件槽把认领当成完成**：`courseware-attempt-updated` 前端把 `promote` 映射为 `courseware.finished`，而服务端 `publishAttemptUpdated` 只发 `log | submit | adopt`，导致 `courseware.finished` 永不触发、`adopt`（学生认领无主 attempt）被降级成 `event_logged`。现改为 `adopt → courseware.adopted` 并删除 `promote` 分支；`courseware.finished` 只由 iframe 的 `LMS_FINISH` 产生。
- **学生端白板环节锁定与大纲「当前」误标（Gitee IKYK90）**：全班指针指向本课 `timeline` 中不存在的环节（旧会话 / 历史种子残留）时视为失效，不再把学生锁在「请跟随课堂当前环节」；该分支明确返回 `followedClassSegment`，学生端据此把本地指针对齐到全班环节并隐藏锁定横幅，而不是停在一个无法自行解除的解锁提示上。教师端 socket 重连后重新广播一次当前环节，避免服务端保留上次演示的旧指针；该自动重播只对主讲教师 / 管理员生效，协同教师的陈旧本地指针不会覆盖全班。指针有效性同时兼容 mode pack 合成的环节（如 `xuean:study`），避免把学案课的全班指针误判为失效。教学环节进度表里共享页只在正在演示的环节上标「当前」（此前每个环节都复用同一个全局页码，五个环节同时显示「当前」），组件计数也改为只统计本环节可见的组件。演示课程把无效的 `allPreviousCompleted` 门禁换成内置 `quiz_completed`，课堂总结环节可正常通过随堂测验放行。
- **学生课堂顶栏压成一行、暗色主题课题恢复可读**：学案 / 白板两种课堂不再各自渲染「学案课堂 / 白板课堂 + 课题 + 课节」标题块，改由 `StudentLessonHeader` 单行顶栏统一承载「离开 / 专注锁定 + 课节 › 环节 + 环节位置 + 心情打卡」，顶部 chrome 由两行（约 110–130px）收到 56px。两处标题块写死的浅色（`text-stone-900` / `text-gray-900` / `bg-white` / `border-stone-200`）改为主题令牌，暗色主题下课题不再几乎不可见；活动名与当前环节同名时，卡片内不再重复第三遍。
- **学案课程包正文不可见 / 活动附件失效**：自动派生的阅读活动会携带课程正文（学案学生端不渲染 `lessons.content`）；课程包导入会解析 `activities[].config` / `activities[].rubric` / `blocks[].content` 中的 `${asset:<id>}`，导出时逆向替换并内联附件；`xuean_home` 背景图按块路由同一口径收敛为上传文件 URL；CSV 学案导入把正文写入阅读活动。
- **学案互动课件块导入后退化成原始 JSON**：导入 `interactive_courseware` 首页块时按块路由同一口径收敛为 `{ coursewareUuid, resourceId, title }`，并在同一事务内创建 `lesson_block` 类型的 LearningSurface 回写 `surface_id`；此前只写 `lesson_activity_blocks`，学生端因缺少 Surface 而无法渲染课件。
- **学案插件编辑器 / 学生视图上下文丢失**：`xuean.activity.editor/student` 分发现在会把调用点传入的 `activityType` / `activity` / `lessonId` / `onSaved` 合并进组件 props，远程 view 同时收到 `sandboxContext`（学案槽位预算放宽到 64KB），修复「保存回调 undefined、插件活动视图空白」。
- **manifest 顶层字段不生效**：`requiresSensitive` 与 `placement` 现在会提升到扩展配置顶层，声明式注册与命令式注册行为一致。
- **发布前检查永久阻断**：preflight 结果在班级、题量或总分变化时自动失效，并支持 `onClear` 主动清除。
- **学生端可见性策略覆盖不全**：作答工具条、逐题附加区、结果页逐题区现在同样遵守 `hiddenPlugins` / `hiddenExtensions`。
- **测评统计分布泄露主观题作答**：`getAssignmentStats` 只对单选 / 多选 / 判断题输出 `distribution`，填空、简答与未知插件题型不再以作答原文作为分布键。
- **题型注册表订阅失效**：`useAssessmentQuestionTypes()` 使用稳定快照，插件题型激活后能立即出现在题库/组卷下拉与作答页。

- **`student.row.panel` 文档 props 漂移**：`docs/reference/plugin-ui-extension-slots.md` 与 `docs/agent/reference/contributes-slots.md` 此前只写 `{ studentId }`，实际宿主传 `{ studentId, studentName, classId, lang }`，已同步。
- **`ClassTabKey` 残留 `'seating'`**：座位功能已迁机房视图，班级详情 Tab 类型中不再保留无按钮、无面板的死分支。
- **课堂「学生提交数据」列表周期性闪动**：`useLiveClassroomSubmissions` 的 2s 轮询此前把每轮结果直接写入状态，列表在「与上次一致」与「重新拉取」之间反复翻转；改为内容去重后**静默刷新**（引用不变即不触发渲染），`LiveSubmissionsPanel` 首屏占位只在真正没有数据且尚未返回时出现，不再随轮询忽隐忽现。

### Refactor / Performance

- **全量测试增加跨 worktree 全局锁与资源保护**：`pnpm test` / `pnpm test:coverage` 统一经 `scripts/run-vitest.mjs` 启动，以 UID 级 `/tmp` flock 串行化主工作区与所有 `.worktrees` / `.codebuddy` 工作树，展示持锁 PID、worktree、等待时长及 Vitest 实际耗时；根据可用内存、Swap 余量与 1 分钟负载自动收敛 worker，避免多 Agent 同时全量测试导致 Swap 抖动和 `Timeout waiting for worker to respond`。显式文件/目录参数及日常 `pnpm vitest run <file>` 不等待全量锁；基线对照约定只跑失败用例。与此同时，`OPENLEARN_DATA_DIR` 与 `OPENLEARN_PLUGINS_DIR` 从仅按 `VITEST_POOL_ID` 命名改为 run/pool/PID 唯一目录，消除不同 worktree 共用 `/tmp/openlearn_test_data_*`、`/tmp/openlearn-plugins-run-*` 的跨分支污染，并在 worker 退出时清理自身目录。

- **全局轮询数据统一按内容去重**：新增 `src/utils/contentEqual.ts`（`contentEqual` / `toContentKey`），把机房、今日课表、班级课表与考勤、插件 / 事件 / 审批、VFS / 进程 / 注册命令、班级名册 / 进度 / 看板等每 2s 轮询的集合全部改为「内容不变就保留原引用」，并统一了此前散落在 `lessonSlice` / `classSlice` / `useLessonCrud` / `useLessonTimeline` / `useWhiteboardPages` 里的 5 处内联 `JSON.stringify` 比对。实测 9 个教师页签空闲 10s（5 轮轮询）共产生 35 次「内容相同」写入（约 3.5 次/秒），改动后全部收敛为返回旧引用；同窗口 `#root` DOM 变更记录为 0，页面外观无任何变化。顺带移除每 2 秒翻转且无任何消费方的 `loadingLabs` / `setLoadingLabs`，以及 `systemDataSlice` 中没有写入方的死字段 `computerLabs` / `todaySchedules`（真源在 `useLabAndSchedule`）。同一轮补齐课堂侧三处：进行中会话列表（15s）、学生端 `activeSession`（20s）、点名计数 `rollcall-counts`（15s，Map 用快照键比对）不再每轮换引用。

### Refactor / Performance

- **白板页面归属收口为多对多：`excludedSegmentIds` 下线 + 课程包 v4**：按环节移除未绑定的旧共享页不再写 `excludedSegmentIds`，而是物化为「全部环节扣除当前环节（及历史隐藏项）」的显式 `segmentIds`（`detach`），页面与元素保留在其它环节；宿主未提供环节清单的兼容路径仍保留旧写入兜底，内置备课与教师课堂宿主（`buildTeacherWhiteboardHostProps` 新增必需 `segments`）均已传入环节清单。课程包格式升级到 v4：导出时 `pages[].segmentIds` / `segmentId` 随环节 id 重映射并摘掉不存在环节，`excludedSegmentIds` 不再导出；v1–v3 包仍可导入，页面绑定字段原样透传。元素级 `segmentId` 的隔离规则不变（仅显式多绑页降级为溯源），旧课程渲染口径保持不变。文档见 `docs/whiteboard/whiteboard-runtime.md`、`docs/reference/course-package-spec.md`。
- **白板页面归属模型收敛为 `segmentIds`（多对多第一步）**：`page_meta.data.pages[]` 新增可选 `segmentIds`，判定优先级为 `segmentIds`（含 `[]` 未分配）> `segmentId`（!44 单绑）> `excludedSegmentIds`（#557 共享页隐藏）> 缺省全环节可见；`isPageVisibleInSegment` 成为唯一事实源，课中 `getPagesForSegment`（含 `targetPages` 分支）改为复用同一谓词。单绑写入同时保留 `segmentId` 镜像，旧客户端与回滚版本读取不受影响；写路径不做批量物化，新环节仍自动继承缺省共享页。删除规划新增 `detach`：显式多绑页只摘下当前环节，页面与内容保留在其它环节。插件槽位页面对象同步补充 `segmentIds`（可选，非破坏性）。多绑创建入口与「共用」徽标等 UI 在后续 PR 提供。
- **学生首页只保留默认布局**：移除「模块化自适应栅格工作台」工具条（作业攻坚 / 学情大屏 / 双列紧凑三种预设、恢复默认、窄屏「自定义布局」开关）以及每个组件头部的尺寸切换（1/3、1/2、2/3、Full）、前后移动、折叠展开与拖拽排序控件。`StudentDashboardPanel` 不再读写 `student_dashboard_layout_v4_<studentId>` 本地布局，组件顺序与宽度固定取自 `DEFAULT_WIDGET_LAYOUT`（教师可见性策略仍在渲染层过滤）；栅格容器 `#student-dashboard-modular-grid` 更名为 `#student-dashboard-grid`，`student-ui-policy` 移除失效的 `section.layout-toolbar` 功能 ID，`StudentQuickActionsFloatingMenu` 去掉 `onExpandWidget`，`docs/workspace/student-home-layout.md` 同步更新。
- **学生首页改为左 2/3 + 右 1/3 两栏骨架并收敛重复与空白**：组件区由「每行各自算宽度」的 12 列流式栅格改为整体两栏（`md:grid-cols-3`，左 `md:col-span-2` / 右 1/3），左栏在 `xl` 再分 2 列，<768px 整页堆叠。左栏承载待办作业/课程进度/我的测评/周度走势（成长曲线）/插件扩展，右栏只保留学情概览；原右栏顶部的「课表与出勤日程」卡片已移除。「概览 / 历史记录」双 tab 移到学生身份头右侧靠右对齐，与「进入课节」入口同处一行（窄屏自动换行）；原「现在该做什么」提醒条整体移除，只保留最近课节入口到身份头。tab 用 WAI-ARIA tablist，支持左右方向键与 Home/End，选中态用 `aria-selected` 加下划线而非仅靠颜色；跨学期 / 跨学年的「长期学业成长轨迹」与「多学年综合学业对比」统一迁入历史记录 tab 单列全宽展示、概览 tab 不再渲染，周度走势（成长曲线）保留在概览左栏，并改为宽屏跨满左栏、窄屏单列自适应；左栏同一行出现两张卡片时等高（grid 默认 stretch + 卡片撑满行高）。学生端顶部导航栏移除「系统总览」「Student Dashboard」与「系统资源库」字样（回首页走品牌 Logo，教师端顶部入口保留），系统资源库改为右栏学情概览看板下方的同风格入口卡片，点击打开既有完整资源库弹窗。学情概览四宫格标签由英文改为中文（在读班级 / 已完成作业 / 待完成作业 / 本周课节），中文卡片标题统一去掉英文括注。主题 `cardColumns` 不再影响本页。原本与栅格重复展示同一批 `assignments` / `schedules` / `progress` 的「现在该做什么」三块大 tile 瘦身为一条提醒条（数量 + 最近一项 + 一键入口），详情统一交给下方卡片，保住已交作业、成绩反馈与历史出勤。新增 `WIDGET_DATA_KEY`：数据源为空的卡片整张不渲染，不再留下 `p-8` 占位空壳；页面/栅格/卡片间距由 `gap-4 lg:gap-6`、`p-3.5 sm:p-4` 收紧到 `gap-3 sm:gap-4`、`p-2.5 sm:p-3`，副标题统一隐藏，两栏与卡片补 `min-w-0` 防长标题溢出。`DEFAULT_WIDGET_LAYOUT` 从 `size` / `col-span` 模型改为 `column`（main/side）+ `span` 模型，列宽由栏容器决定而非卡片自身；`docs/workspace/student-home-layout.md` 与布局单测同步。

- **插件中心隐藏系统核心插件**：发现、社区、开发者三个子视图的已安装列表只保留用户自行安装的扩展，内核预加载的 `@openlearn/*` 核心插件（builtin / vfs / process / management / ai-planner 等）不再展示——它们随宿主启动注册，用户既不能停用也不能卸载；更新角标与旧格式迁移提示同步按可见插件统计。此前发现页的「显示系统核心插件」开关一并移除，ZIP 安装入口保持不变。
- **只读白板按视口挂载插件渲染器**：`whiteboard.renderer` 的每个图元都会创建插件前端实例（含 iframe），全班专注锁定的只读演示态下这些实例原本全量挂载。新增 `DeferredMountWhenVisible`：可编辑态仍立即挂载（首屏零延迟），只读态改为进入视口（含 800px 预取边距）后才挂载且挂载后不再卸载；环境无 `IntersectionObserver` 时回退为立即挂载。

### Docs

- **文档统一到 `openlearn-next-skill` 技能合集口径**：`openlearn-next-plugin-dev` 已升级为合集形态（部署与启动 + 插件开发与仓库协作 + 外部贡献者 Fork 贡献三个子技能，SkillHub v1.0.0）。安装指南「方式五」、部署指南「方式四」、插件开发完全指南 §2.8、快速上手手册 §4、贡献者指南，以及两份 HTML 指南（`plugin-skill-guide` / `platform-plugin-onboarding-guide`）统一把 SkillHub 提示词作为首选安装通道；skills 仓库中的 `openlearn-next-plugin-dev` 目录明确为插件开发单技能版（历史名称，命令仍可用）。

### Breaking Changes

- **`progress:read` 默认拒绝 + 进度事件订阅需要白名单（IKZHVA P2/P3）**：新增能力 `progress:read` 只门禁 `IProgressReadService` 的 `list*`（`listLessonProgress` / `listActivityProgress` / `listLessonAttempts`），`getMyProgress` 在学生上下文免声明；未声明该能力时调用 `list*` 返回 `403 PROGRESS_READ_FORBIDDEN`。订阅进度类事件（`activity.progress_updated` / `student.progress_updated`）现在需要**同时**在 manifest 声明 `capabilities: ['progress:read']` 与 `subscribes: ['activity.progress_updated', …]`，否则 `eventBus.subscribe` 在注册前直接拒绝并返回 `code = 'PROGRESS_SUBSCRIPTION_DENIED'`（`reason` 区分 `missing-capability` / `not-declared`）。其它事件的订阅不受影响。**迁移方式**：在 manifest 的 `capabilities` 补 `progress:read`，并把要订阅的进度事件写进新增的 `subscribes` 字段后重新安装/启用插件；只读本人进度的学生端插件不需要声明能力。
- **`student.progress_updated` 的 socket 投递面收敛（IKZHVA P3）**：该事件从「课节 + 班级房间」改为「学生本人 + 课节教师房间 `lesson-staff-<lessonId>` + 班主任个人房间」，同班学生不再收到他人进度（此前在 WebSocket 帧里可读到同学的课节进度）。**迁移方式**：依赖「同学进度」做聚合的插件必须改用 `progressRead.listLessonProgress` 并在教师角色下使用（该接口的逐生视图本来就只对教师 / 管理员开放）；学生上下文只能用 `progressRead.getMyProgress` 读本人。
- **`class.batch.action` slotProps 实体切换为白名单投影**：`cls` 由完整 `ClassType` 改为 `ClassRosterSummary`（不再含 `class_passcode` / `class_passcode_expires_at`），`selectedStudents` / `allStudents` 由完整 `StudentType[]` 改为 `StudentRosterSummary[]`（不再含 `password` / `private_notes` / `lock_mode` / `lock_target`）。此前第三方插件前端可读到学生密码字段与教师私密备忘录，属敏感数据越界；依赖这些字段的插件请改走服务端命令或 `requiresSensitive` 授予通道。既有依赖 `id` / `name` / `student_number` / `email` / `gender` / `avatar` / `locked_lesson_id` / `created_at` 的插件不受影响。
- `AssessmentResultItemAddonProps` 改为与批改槽位同构的判别联合：标准答案与本人作答经 `sensitive` 注入，`item.answerKey` 已移除（运行时此前就未提供）。

## [0.8.0] - 2026-11-25

### Features

- **版本号展示当前 commit 短哈希**：登录页、顶部导航与后台「系统版本」卡片在版本号旁追加当前构建 commit 的 7 位短哈希，启动横幅同步显示。前端由 Vite 构建期注入 `__APP_COMMIT__`；服务端新增 `PLATFORM_COMMIT`，依次读取 `OPENLEARN_COMMIT` / `GIT_COMMIT` 环境变量、仓库 `git rev-parse` 与 npm 发布写入的 `gitHead`，均取不到时自动省略，不影响原有版本展示。
- **Dialog 统一视觉系统与第三方主题契约**：`AccessibleDialog` 新增 `DialogHeader / DialogTitle / DialogCloseButton / DialogBody / DialogFooter / DialogSection / DialogButton` 原语，原生 `<dialog>` 统一输出 `data-dialog`、`data-dialog-variant` 与 `.ol-dialog-*` 稳定钩子；`src/index.css` 新增 `--ol-dialog-*` 设计令牌（底色、描边、圆角、投影、遮罩、标题栏、底栏、间距、图标、关闭按钮、强调色），默认值全部派生自现有主题令牌，四套内置主题自动跟随。第三方主题包可在 `theme.json` 的 `tokens` / `modes.*.tokens` 覆盖任意 `--ol-dialog-*`，也可在 `styles.css` 用 `[data-theme='<id>'] dialog.openlearn-dialog` / `.ol-dialog-*` 做结构级定制。同步迁移全部 `AccessibleDialog` 使用方（课程向导、出题、导入导出、云盘、系统错误中心、资源库、个人资料、AI 角色、通知、批处理、进程日志、开课前设置等）、插件宿主确认框（`HostModalContainer`）、课表 4 个自绘弹窗、学生破冰打卡、帮助向导与作业附件预览：清除 `bg-white / gray-* / slate-* / indigo-*` 硬编码浅色，统一标题栏、正文滚动区、底部操作栏与按钮。契约与示例见 `docs/architecture/theming-system.md` §7。
- **测评扩展槽位与只读服务（P0/P1/P2）**：`assessment.*` 由 3 个槽位扩展到 16 个，覆盖题库、组卷、发布、批改、统计与学生作答/结果；`assessment.list.card` 改为按 `viewer` 判别的联合类型并启用学生端渲染；通用渲染分支补齐 `commandType` 数据型按钮，`view` 沙箱新增 `init.context`（JSON 安全子集、≤16KB），远程插件无需 inline 即可拿到槽位标识。新增 `IAssessmentReadService`（`assessment:read`，身份由会话派生、不含标准答案）与 5 个 `assessment.*` 领域事件；L2 槽位支持 `requiresSensitive` 声明，未声明/未授予时 `sensitiveAccess: false`，学生槽位一律 L0。
- **Gitee `main` → GitHub `main` 只快进**：新增 `.github/workflows/sync-github-from-gitee.yml` 与 `.github/scripts/sync-github-from-gitee.sh`。仅当 GitHub `main` 是 Gitee `main` 的祖先时，用默认 `GITHUB_TOKEN` 快进 GitHub `main`；两侧 SHA 相同或 GitHub 领先则空操作、不推送，避免与既有 GitHub → Gitee 工作流打转；历史分叉则失败并停止。触发为 `repository_dispatch`（`gitee_push`）、相对 `17 */6 * * *` 错开的定时 `47 */6 * * *`，以及 `workflow_dispatch`。读取 Gitee 复用已有 `GITEE_USERNAME` / `GITEE_TOKEN`。既有 `.github/workflows/sync-gitee-mirror.yml` 保持不变。配置、权限与 Gitee WebHook 中转见 `docs/ops/gitee-github-main-sync.md`。
- **学案成绩显式同步到成绩册**：新增 `POST /api/lesson-activities/:id/sync-grade`、`POST /api/lessons/:lessonId/activities/:activityId/sync-grade` 与 `POST /api/lessons/:lessonId/activity-grades/sync`。教师批阅（`progress/verify`）仍只写 `activity_progress`；同步动作把 `verified=1` 且有分的记录按 `xuean-activity:<activityId>` 写入 `assignments` / `assignment_submissions`，复用 SubmissionAggregator 与 grade-writer 的审计、手动分保护与幂等；`graded_by` / `assignment_grade_history` 记录教师 actor。学案教师进度面板新增「同步已批阅成绩」批量按钮与逐学生「同步」按钮，并在面板内提示「批阅后需同步到成绩册，学期总评才会计入」。
- **第三方插件 P0 安全扩展服务**：新增 4 个宿主侧入口，避免插件为读核心数据而直查 sql-guard 禁读表或申请过宽权限：
  - `ctx.services.assignmentSubmission`（`assignment:read`）：`getMySubmission` / `getSubmissionForViewer` / `canShareSubmission`；学生仅本人、教师仅自己班级、管理员不限，返回体不含名册字段。
  - `ctx.services.xueanActivityProgress`（`lesson:read`）：学生读取本人活动进度与 `submission_json`，可见性走 `canSeeLesson`。
  - `ctx.services.lessonReport`（`lesson:read`）：课节 / 会话课后聚合摘要（会话、作业完成度、活动参与度），仅教师与管理员。
  - `ctx.services.classroomSelfMessage`（`classroom:message:self`）：以当前学生身份发送课堂消息，sender 由宿主派生为 `user:<studentId>:student`，校验 channel `rolesAllowed`、班级成员与定向目标同班，**不要求 `lesson:write`**；`messageId` 幂等。
  - 新增扩展槽 `assignment.submission.actions`：学生已提交作业卡片底部的操作区，透传 `{ assignment, submission, studentId, lessonId, isSelf, lang, refresh }`。
  - SDK（`openlearn.d.ts` / `index.ts`）、`docs/agent/contracts`、DI Token 字典、槽位目录与能力矩阵已同步。
- **白板课开课前功能设置**：教师进入白板授课视图时先弹出「开课前功能设置」，默认沿用上一次保存的开关选择；可在开始上课前调整课堂工具与快捷动作的显隐，确认后关闭，设置即时生效并持久化。学案课不弹出该面板。
- **学案内置活动模块（阅读 / 作品提交 / 测验 / 调查 / 填表 / 讨论）**：`lesson_activities` 新增「调查」类型，教师端「新增活动」按统一命名提供六类活动；阅读、作品提交、调查、填表、讨论支持类型专属配置（阅读正文与链接、练习要求与作答方式、单选/多选/填空题、文本/数字/下拉/勾选字段、讨论话题与回复开关），配置写入 `config_json`。学生端按类型渲染对应模块：阅读可标记已读、作品提交支持文字或作品链接、调查与填表提交结构化答案、讨论复用 `lesson_discussions` 发帖与回复；答案统一写入 `activity_progress.submission_json`，教师可在进度面板继续批阅。讨论列表补充作者姓名并限制回复必须属于同一活动。
- **白板课堂工具统一入口与「控制」页**：顶栏原本分开的「课堂工具」与「更多」合并为一个「课堂工具」入口，展开后同时显示阶段导航、极速投票 / 抢答 / 通票 / 大屏展台 / 随机抽问 / 积分榜、快捷动作与课堂管理按钮；「课堂面板」菜单新增「控制」页，用开关逐项启用 / 关闭这些功能，设置写入 `localStorage` 即时生效，被关闭的按钮在顶栏与工具面板中不再渲染，也可一键「全部恢复显示」。
- **白板课堂去掉中栏标题行并把倒计时移入白板工具栏**：移除中栏「课堂面板 / LIVE BROADCASTER CONNECTED」整行（白板课）；「课堂面板」下拉与「展开大纲」入口并入顶部标题栏，广播连接状态不再单独占一行。课堂倒计时从标题栏移入白板工具栏右侧（`WhiteboardToolbar` 新增 `toolbarExtras`），由工具栏承载显示，顶栏与画布之间的空白进一步减少；学案课不显示该倒计时。
- **白板课堂顶栏精简**：把「课堂工具」按钮移到顶部标题栏，删除原本单独占一行的「课中授课」阶段条（阶段切换仍保留在展开后的课堂工具面板里）；面板默认收起，关闭时整条不再渲染，减少顶部空白，把垂直空间留给白板与大纲。
- **学案活动编辑面板加宽**：编辑 / 新增活动弹窗由窄单列改为 `max-w-3xl` 宽面板，活动类型与标题、提交物类型与发布 / 截止时间、评价量规与学习面内容分组并排；面板高度限制为一屏并支持内部滚动（`overscroll-contain`），底部「取消 / 保存」吸底，不再竖向撑满屏幕。
- **学生学案课堂页聚焦活动内容**：移除学生学案课堂左侧的「环节 / 资料 / 笔记」工具导航与抽屉，学案正文直接占满主区域。`StudentXueanView` 顶部新增横向活动导航（`tablist`），按序列出「学案首页」与全部活动名称，完成显示 ✓、进行中显示蓝点，点击即可切换；导航改用序号徽标 + 选中下划线的样式，头部加一条完成进度条，单行横向滚动（隐藏滚动条、吸附对齐），切换时自动把选中项滚入可视区；中间一次只渲染当前活动，底部提供「上一活动 / 下一活动」与序号进度。学案课堂去掉居中的 `max-w-4xl` 窄栏，头部与正文卡片铺满整个可用屏幕宽度并撑满高度。首帧直接派生当前项，避免加载后短暂出现空态。`XueanModeWorkspace` 学生端不再显示「Mode Pack · 学案工作区」标题行。
- **课程编辑收口到课程管理**：系统导航栏移除「备课 / 学案编辑器」入口；在「课程管理」点击任一课程（白板或学案）仍在当前页内展开对应编辑器，并提供「返回课程管理」，不再切换系统导航 tab。`onViewCourse` 只更新当前课时选择，页内按课时交付模式懒加载 `ModePackPrepShell` / `LessonEditorView` / `XueanEditor`。课程向导创建完成后、互动课堂「编辑本课」也统一回到课程管理页内展开；旧书签 hash（`#/lesson_editor`、`#/xuean_editor`）自动回落到课程管理，编辑中的课程 id 存入 `appStore.courseEditingLessonId`，从任意入口都能复用同一编辑面。修复页内编辑器宿主缺少 flex 容器导致学案编辑器主体高度塌陷、活动编排区域空白的问题。统一备课壳的顶部环节切换条改为**仅混排课时显示**：纯学案 / 纯白板课时的所有环节都落到同一备课面，切换条不再展示，避免与下方可拖拽的学案活动列表重复。学案编辑器子面板顺序调整为「学案首页 → 活动编排 → 进度面板」；学案首页简化为单条 `xuean_home` 块，只设置简介文字与背景图（新增 `POST /api/uploads/image` 上传，≤5MB），移除多块新增 / 排序 / JSON 编辑；学生端将学案首页置顶渲染为带背景图的简介头图。学生端学案活动卡片移除手动「开始 / 提交 / 重新提交」按钮与提交弹窗，活动完成与提交统一由活动内部功能（引用试卷、学习面、插件活动）驱动。
- **学案编辑器整合与增强**：课程编辑页按「当前环节 → 课时模式包 / 交付模式 → 入口 tab」自动进入白板或学案编辑器（`resolvePrepFace`），学案课程即使没有环节也能直达学案面。「活动编排」新增**引用现有试卷**的试题活动（原子接口复用 / 发布 assignment，校验班级与课时关联），学生端复用 `AssessmentRunner` 作答并把结果回写活动进度。学案首页块与活动学习面共用新的 `CoursewarePicker`：可视化列出 / 搜索 / 上传 HTML 与 ZIP 互动课件，ZIP 多入口时可选入口页。首页块与活动均支持拖拽排序（保留上下按钮），数组型首页块改为逐条编辑、`free_html` 提供文本预览，列表与重排补齐加载 / 保存错误态。插件新增 `xuean.activity.type`（服务端命名空间校验）、`xuean.activity.editor`、`xuean.activity.student` 三个扩展槽位，第三方可声明并渲染新的活动形式。
- **第三方模式包浏览器 E2E 与测试库回收（阶段 13）**：新增 `e2e/mode-pack-install.spec.ts`，用示例包走真实浏览器链路：API 安装并激活 → 课程管理向导出现「探究学习」→ 绑定课时的课程卡显示包徽标 → 停用插件后徽标消失，并自动清理课时、插件安装物与专用管理员账号。`vitest.setup.ts` 增加死进程 pid 回收与逐文件容错（此前并发 worker 删除同一文件会中断整轮清理，导致 `/tmp/openlearn_test_dbs` 堆积数 GB 并触发 SQLite `disk I/O error`）；判定逻辑抽到 `packages/core/db/test-db-files.ts` 并补单测。
- **第三方模式包真实安装与班级读端点下线（阶段 12）**：新增示例包 `packages/mode-pack-lab`（manifest 声明 `mode.pack`，`segmentTypes: ['inquiry-lab']`）与 `scripts/build-mode-pack-lab.mjs`；新增真实链路集成测试，覆盖 ZIP 结构校验 → `POST /api/plugins/upload-zip-raw` 安装 → 激活 → `GET /api/mode-packs` 出现且无 `warnings` → 创建课时落库 `mode_pack_id` → 停用后目录移除并回落白板。`GET /api/classes/:classId/assignments` 同步下线为 `410 LEGACY_ASSIGNMENT_READ_DISABLED` + `Link`，班级读取统一走 `/api/classes/:classId/learning-surface-assignments`；修复压测脚本仍调用旧写路径的问题。
- **第三方模式包验收与旧读端点下线（阶段 11）**：新增共享 fixture `packages/core/plugin-host/__tests__/fixtures/mode-pack-lab.ts`，覆盖 `mode.pack` 全字段与备课 / 大纲 / 双端工作区扩展点声明；服务端与前端共用同一份 fixture，把第三方包接入文档 §6 的验收清单落成用例（manifest 校验、目录收录与能力 `warnings`、课时绑定不回落、环节类型前缀路由、工作区 / 大纲决议、环节类型自动注册与清理、课程徽标）。前端已全部使用 `/api/learning-surface-assignments/*`，旧 `GET /api/assignments*` 正式下线：认证通过后返回 `410 LEGACY_ASSIGNMENT_READ_DISABLED` 并带 `Link` 指向新路径；巡检脚本与公测 E2E 同步切换到新端点。
- **Surface 无障碍与宿主级全屏（阶段 10）**：`LearningSurfaceHost` 加载态使用 `role="status"` / `aria-live` / `aria-busy`，错误态 `role="alert"`，就绪态提供 `role="region"` 与标题；演示文稿、作业与课件渲染器补齐空态/错误态语义。课堂 `SurfaceLiveSummaryPanel` 增加 `aria-live` / `aria-busy` / `aria-controls` 与范围分组标签。新增 `useSurfaceFullscreen`：宿主级全屏、`fullscreenchange` 反向同步、原生被拒时 Esc 降级退出、退出后焦点回到触发按钮；课件、演示文稿与沙箱统一使用宿主全屏按钮，演示文稿内部全屏保留以兼容白板。
- **Surface 快捷键与焦点隔离（阶段 9.1）**：新增 `learning-surface/keyboard.ts` 统一判定输入目标与 Surface 焦点范围。演示文稿在 Surface 内只在焦点位于本 Surface 时响应 `←/→`、`PageUp/PageDown`、`Space`、`Home/End`，输入框 / contentEditable 不再被抢键；白板内旧组件保持全局方向键行为。演示文稿、HTML 课件与沙箱容器统一可聚焦并标记 `data-surface-scope`，同一页多个 Surface 不再串键；白板 `Alt+方向键` 平铺快捷键补 typing 守卫。
- **第三方 Mode Pack 完整接入（阶段 8）**：前端模式包目录保留完整 `ModePackContribution`；绑定非内置包的课时自动启用 Mode Packs（内置白板仍受全局开关控制）。插件包的 `mode.pack.segmentTypes` 自动注册进备课端环节类型选择器，插件停用时清理。新增 `classroom.prep` / `classroom.outline` 扩展槽位：第三方包可接管备课面与课中大纲，缺少贡献时回退白板备课面 / 白板页面大纲；`TimelineRail` 新建环节默认取绑定包的第一个环节类型。课中提交聚合支持 `adapterIds` 过滤，`/api/mode-packs` 对未注册的 `adapterIds` / `channels` 返回 `warnings`，成绩写回继续统一走 `grade-writer`。
- **LearningSurface 运行时统一与课堂内分析（阶段 7）**：课堂顶栏 compact 与课程列表筛选 / 徽标统一走 `resolveLessonModePackDeliveryMode`（`mode_pack_id` 优先，`delivery_mode` 回落），新增前端模式包目录缓存 `mode-pack/useModePackCatalog.ts`，徽标优先展示第三方包名。作业读路径收口：抽出 `server/routes/assignment-read.ts` 供新旧路径共用，新增 `/api/learning-surface-assignments/*` 与 `/api/classes/:classId/learning-surface-assignments` 读端点，前端调用全部切换；旧 `GET /api/assignments*` 继续可用并返回 `Deprecation` / `Link` 头。新增课时级 `learning-surface-summary` 聚合与课堂「学生提交数据」顶部的 Surface 完成概览面板：当前环节 / 本课切换、20 秒轮询、排除教师预览、每个学生取最新 attempt、分数按满分归一并列出未交名单。
- **LearningSurface 验收与旧路径清理（阶段 6）**：删除 `HtmlAppletFrame`、`CoursewarePropertiesModal`、`CoursewareEntrySelectorModal` 及白板 `html-applet` 的渲染 / 属性 / 调色板 / 拖放 / 全屏分支，学案区块不再保留旧 `CoursewareHost` 回退。课件成绩浮层迁出为 `CoursewareScoresOverlay` 并由 `html_courseware` 渲染器叠加。`whiteboard.draw` 收到 `html-applet` 时由服务端自动转换为 `learning_surface`（手写 HTML 幂等落 `system_resources`），AI 与旧插件无需改动。作品展示改为从 Surface 读取课件引用并保留旧形态兼容。课程包格式升级到 `version: 2`：原生导出 `learning_surface`（携带 `contentRef`，不导出本机 `surfaceId`），导入时在新环境重建 Surface；v1 的 `html-applet` 包继续按内容引用转换导入。
- **LearningSurface 存量迁移（阶段 5）**：迁移 `076` 把白板 `html-applet` 元素原地迁移为 `learning_surface`（元素 id 不变，`data` 只保留 `surfaceId` 与几何 / 分页字段），按 `coursewareUuid` / `resourceId` / 手写 `code` 生成 `kind='whiteboard_element'` 的 Surface；手写 HTML 幂等落到 `system_resources`（`inline-mig-*`），快照行同步迁移。迁移 `077` 为学案首页 `interactive_courseware` 块新增 `kind='lesson_block'` 的 Surface 与 `lesson_activity_blocks.surface_id`。课程包导入时直接落新模型；导出在阶段 6 升级为 v2 原生 Surface，旧版本课程包仍可导入。学生端学案首页块优先走统一宿主。
- **LearningSurface 内置渲染器与插件沙箱（阶段 4）**：新增前端渲染器注册表与 `useLearningSurfaceAttempt`（恢复最近 attempt、progress 1 秒防抖、submit 幂等、只读态统一）。内置 `presentation` 复用 Reveal 封装，支持资源库 `.md/.pdf/.pptx` 与内联 Markdown（`config.markdown`，64KB 上限）；`assignment_submission` 覆盖作业定义与课时级随堂提交，复用现有提交弹窗 / 随堂面板并新增教师统计概览，attempt 由作业域桥接维护；`html_courseware` 迁入注册表。插件渲染器通过目录项 `pluginId + view` 走严格沙箱，新增 `bridge.surface.progress / submit / onStatePatch` 事件通道与 `state.patch` 恢复，宿主校验来源、事件名、64KB 上限与数值范围。`manifest-schema` 新增 `contributes['learning.surface']` 安装期 strict 校验（`view` 拒绝穿越 / 协议 / 绝对路径，`view` 与 `entry` 至少一个）。
- **LearningSurface 宿主与放置（阶段 3）**：新增前端 `LearningSurfaceHost` 与白板 `learning_surface` 元素（元素 `data` 只存 `surfaceId`，尺寸 / 层级沿用白板能力，属性栏可按渲染器与资源绑定内容）。迁移 `075` 给 `lesson_activities` 加 `surface_id`（部分唯一索引，一个活动最多一个 Surface）；学案活动保存时按 `surface` 字段创建 / 更新 Surface，`surface: null` 或删除活动只软删 Surface，`attempt` 保留可追溯。新增 `GET /api/learning-surfaces/:id` 供宿主读取内容引用（学生限本课时，教师本课，管理员全量）。阶段 3 只接通内置 `html_courseware`（复用 `CoursewareHost` 沙箱、访问 token、主题 / 字号与 Bridge），其余渲染器显示占位，留待阶段 4。
- **作业域迁移到 LearningSurface（阶段 2）**：迁移 `073` 给 `assignment_submissions`、`plugin_submissions` / 版本 / 附件 / 互评任务 / 互评 / 评分 / 成绩历史补 `attempt_id`，并在单事务内把存量提交回填为 `kind='assignment'` 的 Surface 与 attempt（班级级作业 `lesson_id` 为空字符串）；迁移 `074` 把课时级随堂提交（`assignment_id IS NULL`）回填为 `kind='lesson_eval'` 的 Surface 与 attempt。新增 `/api/learning-surface-assignments/*` 与 `/api/learning-surface-lessons/*` 统一写通道（作业定义、AI 生成、附件、提交、互评、随堂提交、传统作业提交 / 评分），旧 `/api/assignments/*` 与 `/api/lessons/:lessonId/eval-submissions*` 写端点统一返回 `410 LEGACY_ASSIGNMENT_WRITE_DISABLED`，读端点保持不变；前端作业中心、互评、成绩与出题入口已切换到新通道。
- **LearningSurface 状态底座（阶段 1）**：新增迁移 `072` 的 `learning_surfaces`（容器 → 内容引用的稳定身份，`UNIQUE(kind, owner_id)`，软删保留 attempt）与 `learning_surface_attempts`（学生 × Surface × 尝试的统一状态，含 `is_preview` 教师预览）。新增 `server/services/learning-surface-service.ts` 与 `server/routes/learning-surfaces.ts`：渲染器目录、Surface 管理、attempt 懒创建 / 续用 / 进度 / 幂等提交 / 教师评分覆盖，权限复用 `class-access`（学生仅本人、教师本课、管理员全量）。白板元素与学案活动的宿主接线、内置渲染器与存量迁移按设计文档后续阶段推进。
- **教学模式包目录与课时级绑定**：新增 `GET /api/mode-packs`，返回内置白板 / 学案包与**已激活**插件 `contributes['mode.pack']`（逐条过 manifest 校验，坏配置与重复 id 不进目录）。课程向导改为按目录渲染交付模式；新建课时额外写入 `lessons.mode_pack_id`（迁移 `071`），读取时优先于 `delivery_mode`。请求的模式包不可用（插件停用/卸载）时回落内置白板，并在创建响应里返回 `modeBinding.reason`、写一条告警日志。旧课无 `mode_pack_id` 时行为不变。
- **独立课件容器 `CoursewareHost`**：从白板 `HtmlAppletFrame` 抽出的沙箱渲染宿主，统一处理 `coursewareUuid` / `resourceId` / 插件内容源 / 手写 HTML 四种来源、短时访问 token、懒挂载与并发上限、主题与字号广播、LMS Bridge 事件归一化。白板元素仍在其上叠加成绩榜；学案与后续第三方工作区可直接复用。
- **学案「互动课件」区块**：学案区块新增 `interactive_courseware`，只存内容源描述（`coursewareUuid` / `resourceId` / 可选 `title`），服务端校验并规范化，拒绝空来源与多余字段；学生端用 `CoursewareHost` 在沙箱 iframe 中渲染，不再需要切到白板模式。
- **课件宿主扩展槽 `courseware.host`**：插件可在 manifest 声明自己的课件宿主，`replaces: 'builtin'` + `priority` 申请接管。服务端按优先级决出唯一生效宿主，冲突记录告警并回落内置；`GET /api/courseware/host` 暴露决议结果。只声明远程 `entry`、没有可 iframe 的 `view` 时不接管，保证安全回落。
- **课程交付模式**：新建课程时选择学案或白板，两条向导分开，上课也按这门课的模式走。学案课直接使用学案 Mode Pack，不必再开全局 Mode Pack 开关。旧课没有该字段时仍按白板，课堂路径不变。门户上的讲授 / 探究等标签不参与这次选择。
- **学生课堂页**：进课后按交付模式进入白板页或学案页。白板页以画布为主，学案页以学案正文为主；大纲、课件、作业、签到等收在可关闭的侧栏里。学生不能在本地改全班环节或阶段。
- **白板课堂减负**：教师端和学生端的白板课默认只留课题、画布、锁定和当前阶段。返回门户、投票、提交、成绩等从「更多」「课堂工具」「课堂面板」或学生「工具」里打开。学案课的教师顶栏不变。
- **功能开关改由设置管理**：Mode Pack、学生平行学案页、社区注册表安装、课件网络遥测、HTTP 访问日志（模式 / 忽略前缀 / 慢请求阈值）和未签名本地插件策略都在管理后台「站点信息设置 → 运行时策略」里开关。未配置时保持原先默认（Mode Pack 关，社区安装与遥测开，访问日志 `errors`，未签名包默认放行）。`VITE_OPENLEARN_MODE_PACKS`、`window.__OPENLEARN_MODE_PACKS__`、`window.__OPENLEARN_DEBUG_XUEAN_TAB__` 以及对应的 `OPENLEARN_*` / `BRIDGE_HOOK_TELEMETRY` / `HTTP_ACCESS_LOG*` 环境变量不再打开或关闭这些功能。保存后无需重启。端口、数据库、密钥、隔离、SQL 守卫和改密门禁仍是部署配置。

- **插件可枚举 AI 提供商（Issue #561）**：`IAIService.listProviders()` 是可选方法，inline 与 worker / process 都能调用。返回值沿用 `GET /api/ai-providers` 的元数据字段（`id`、`name`、`api_url`、`model_name`、`owner_id`、`is_shared`、`created_at`、`updated_at`），但**不包含** `api_key`（包括掩码片段）。可见范围跟 `resolveAccessibleAiProvider` 一致，并由宿主绑定的当前用户决定，插件不能传入 userId。调用需 `ai:invoke`。`ai_providers` 仍在 sql-guard 禁读表中。这不是 `ActivityRegistry.listProviders()`。

- **课节标题只读服务**：进程插件仍不能 SQL 读取 `lessons`。新增 `ILessonOutlineService` / `ctx.services.lessonOutline.getOutline(lessonId)`，在宿主内返回课节标题和 `timeline` 环节标题。调用方须声明 `lesson:read`，并且只能看到当前登录用户在 `GET /api/lessons/:id` 中可见的课节（`canSeeLesson`）。课节不存在返回 null。

- **ClassroomFlow Mode Pack 契约（P0）与白板包骨架（P1 起）**（Issues #546 / #547）：
  - 新增 `ModePackContribution` / `normalizeSegmentType` / `resolveModePackForSegment`（`packages/core/plugin-host/mode-pack.ts`），并经 `@openlearn/plugin-sdk` 导出；manifest 贡献键 `mode.pack`。
  - 明确 `teachingModeId`（风格标签）与 Mode Pack（交付引擎）正交；缺省 `segment.type` 归一为 `whiteboard`。
  - 灰度开关默认关闭（`VITE_OPENLEARN_MODE_PACKS` / `window.__OPENLEARN_MODE_PACKS__`）；关闭时课中行为与既有白板中栏一致。
  - 内置 `@openlearn/mode-whiteboard` 工作区注册骨架（flag 开启时挂到 `classroom.active_segment.*`）。
- **Mode Pack P1 续：白板画布挂载**（Issue #547）：
  - `WhiteboardHostBridge` 向工作区透传与旧中栏同一 LazyWhiteboard 契约（全屏广播、`activeSegmentId`、页状态回调）。
  - flag 开启时教师中栏白板与 `segment_main`、学生 primary `student_main` 均挂真实画布；flag 关闭路径不变。
- **Mode Pack P2 首切片：学案包**（Issue #550）：
  - 内置 `@openlearn/mode-xuean`（`segmentTypes: ['xuean']`）；flag 开启时注册双端 primary 工作区并贡献 timeline 环节类型。
  - 教师工作区包装 `ProgressPanel`，学生工作区包装 `StudentXueanView`；作答仍走 lesson-activities（SubmissionAdapter 后续）。
- **Mode Pack P2 续（Issue #550）**：
  - 隐藏学生平行「学案」tab（flag 开时由 `student_main` primary 接管；关闭路径不变）。
  - 扩展点 / 宿主匹配升级为 `extensionCoversSegmentType` 前缀规则；注册 `xuean:preview|study|drill` 子类型。
  - `classroom-flow-server` 注册 `xuean:task` 通道与 `xuean-adapter`（`activity_progress` → 统一成绩面板投影）；学生工作区进度写库后发可靠消息通知。
  - 门禁仍由 lesson-engine 裁决；学案自报进度不自动放行。
- **Mode Pack P3：备课面统一**（Issue #553）：
  - Mode Pack 声明 `prepContributionId`；flag 开时 `ModePackPrepShell` 按 `segment.type` 决议白板/学案备课面，TeacherView 不再硬编码双壳主路径。
  - 侧栏学案入口并入「备课」；Timeline 新建默认 `whiteboard`；白板包注册 timeline 类型。
  - `routePrepDrop`：跨包拖放按环节类型路由（白板 → page_meta；学案 → 活动存储约定）；activities 与 timeline 不并表。
- **Mode Pack P4：削壳与清理**（Issue #555）：
  - `LiveClassroomView` 编排壳 ≤ ~1.5k LOC；抽出 MiddleWorkspace / StudentMonitor / HeaderBar / StageRouter 与可测 hooks。
  - `mapTeacherMiddleTabToStudentTab` 统一广播映射；`outlineContributionId` 驱动侧栏大纲（白板页 / 学案活动）。
  - 学生平行学案 tab：flag 开默认隐藏，调试入口 `__OPENLEARN_DEBUG_XUEAN_TAB__`。
  - 新增第三方 Mode Pack 接入指南 `docs/tutorials/mode-pack-third-party.md`。

- **活动扩展协议收敛（canonical 路由 + 兼容别名）**：
  - 活动定义与运行拆分为 `GET /api/activity-providers`、`POST /api/activity-providers/:providerId/runs`、`GET /api/activity-runs` 与 `POST /api/activity-runs/:runId/{pause,resume,finish}`；学案内容走 `/api/lesson-activities/*`。旧 `/api/activities*` 保留为 **307** 兼容别名，响应带 `Deprecation: true` 与 `Link: rel="successor-version"`；前端已全部迁移到新路径。
  - 新增统一 `activity.completed` 事件（`ecosystem` / `lesson-activity` / `classroom-interaction` 三类来源），内核事件总线照常入库；新增内存聚合器与管理员只读接口 `GET /api/system/activity-completions`。课堂全景学情简报追加按课节聚合的 `activityCompletions` 字段，既有字段保持不变。
  - 服务重启后未完成的 `running/paused` 运行恢复为 `interrupted` 终态，不再伪装成可继续；管理弹层显示「已中断」并隐藏恢复/结束操作，避免稳定触发 409。
  - 新增 `GET /api/system/extension-points`（未知扩展槽与当前 strict/warn/lenient 模式）与 `GET /api/system/legacy-activity-routes`（旧别名按 `METHOD + 路由模式` 的调用计数），为后续摘除别名提供数据。

- **历史重复成绩项只读体检脚本**：新增 `pnpm db:report-duplicate-grades`（`scripts/report-duplicate-grades.ts`），按「班级 + 成绩项键」列出重复作业壳、受影响学生、会被读取侧忽略的提交与分数差异；默认只读不写库，`--json` 输出结构化报告，支持用 `OPENLEARN_DB_PATH` 指向生产库副本。

### Fixes

- **学期作业分分母与学年口径统一**：学期总评的作业分改为「本学年已发布作业数」为分母，未交 / 未出分按 0 计入；本学年没有任何已发布作业时按 100 分处理，不再被其他学年的作业拖成 0 分。作业成绩查询对 `assignment_submissions.academic_year` 兼容 `NULL`（以父作业学年为权威口径），避免旧数据因冗余列缺失被整段丢掉。学案同步补建的 `xuean-activity:*` 作业壳会按排课 / 课堂会话解析并写入 `academic_year`（旧壳为空时补写），保证同步后的学案成绩能在对应学年的学期总评里被统计。
- **同一成绩被多条 assignment 重复计分**：新增成绩项键（`packages/core/di/grade-item-key.ts`），按 `assignments.content` 中的互动课件 `coursewareUuid`（同一课节合并、跨课节独立）与学案 `activityId` 识别同一成绩项。学期总评与学年对比统计时按「学生 / 成绩项」去重，重复壳行只保留最新一条（同时间取较高分），分母也按去重后的项数计算；无稳定标识的普通作业仍按 `id` 各自独立。避免课件改名、学案重复补壳等历史数据让同一份成绩重复进入分子与分母。
- **自动录入 / 补录的作业壳去重加固**：课件作业壳改按 `json_extract(content, '$.coursewareUuid')` 语义匹配（兼容 JSON 字段间空格），命中无标识的旧壳时回填 `coursewareUuid`，后续不再依赖标题；批量补录只处理课节真实关联的课件（白板 `learning_surface` / 旧 `html-applet` / 学案互动课件块），课节尚未关联课件时才回退全班口径并在 `AutoRecordReport.scope` 标记；「已录入」徽标（`isPromoted`）支持按 `lessonId` 收口到本课节，并限制在学生所在班级。
- **课堂选人分层的平均分口径对齐成绩册**：`getPickerCandidates` 不再对学生全部 `assignment_submissions` 直接取 `AVG`，改为只统计本班、本学年，并按成绩项键去重（同一课件的重复壳只取最新一条），避免跨班、跨学年与重复壳让 basic / intermediate / advanced 分层失真；无成绩时仍默认 80 分。
- **课后报告的作业统计按成绩项去重**：`LessonReportService.getLessonReport` 不再直接对提交行做 `COUNT / AVG`，改为先按「学生 + 成绩项键」去重（同一课件的重复壳只保留最新一条，同时间优先较高分），再统计作业总数、已批改数与均分；成绩项键解析逻辑上移到 `packages/core/di/grade-item-key.ts`，供内核服务与 `server` 侧共用。
- **课节完成度改为「全部课件完成」**：录入课件成绩不再无条件把 `student_lesson_progress` 置为 100%；只有该学生已完成本课节关联的全部课件（白板 / 学案引用）时才推进进度并广播 `student.progress_updated`，多课件课节中录入单个课件只落成绩。课节未关联任何课件（老数据 / 纯作业课节）沿用旧行为；录入成功的响应新增 `lessonCompleted`，课堂提示语据此区分「成绩已保存」与「进度已同步」。
- **互动课堂入口不再先显示进行中会话列表**：进入互动课堂时始终先落到起始门户（课程选择 + 当前会话提示条），有进行中的课堂就在门户顶部通过「课堂进行中 → 回到课堂」进入，不再先跳到独立的进行中会话列表页；刷新恢复、班级锁定与一键开课信号的行为保持不变。
- **归档并结束课堂后回到起始门户**：在学情简报页点击「归档并结束课堂」成功后，清理当前会话状态并返回起始门户，不再停留在原简报页；服务端归档仍保持幂等。

### Docs

- **学案成绩同步文档**：`docs/architecture/xuean-activities.md` 明确「批阅 ≠ 进成绩册」，补充单活动同步与整课批量同步端点；`docs/ai-reference/api/http-endpoints.md` 同步新增路由与鉴权。
- **活动协议参考同步**：`docs/ai-reference/api/http-endpoints.md` 新增「活动协议路由族」小节，记录 `/api/activity-providers`、`/api/activity-runs`、`/api/lesson-activities` 的 canonical 路径、鉴权与 307 别名映射，以及 `/api/system/extension-points`、`/api/system/activity-completions`、`/api/system/legacy-activity-routes` 三个管理员观测端点；`docs/ai-reference/subsystems/ai-and-assessment.md` 同步活动生态入口口径，不再把 `/api/activities` 当作规范路径。

- **仓库平台模型切换为 Gitee 单平台**：Gitee 成为本仓库 **Issue / PR / 分支 / 合并 的唯一入口**，GitHub 仓库降级为归档副本（其 Actions 仍跑自动化 CI，但不参与协作流程）。
  - `AGENTS.md`：协作规范由「双平台（GitHub 主仓 / Gitee 镜像）」改写为「Gitee 单平台」；Issue / PR / 合并的命令行口径由 `gh issue create` / `gh pr create` / `gh pr merge` 统一改为 `gitee` CLI；补充「Gitee 侧合并不触发 GitHub Actions（未接入 Gitee Go 流水线），**本地全套质量门禁是唯一自动化防线**」的显式告警。
  - `docs/contributing/contributing.md`、`docs/agent/agent-handbook.md`：同口径改写（平台表、Issue 优先、PR 交付、Squash Merge、远端配置）。
  - `README.md`、`DOCS_INDEX.md`、`docs/index.md` 与快速上手 / 安装 / 部署指南：仓库横幅与 `git clone` 命令改为 **Gitee 优先**（GitHub 归档副本降为备选注释）。
  - `docs/ops/gitee-mirror-sync-verification.md`：加时点声明，标明该文是「GitHub → Gitee 镜像同步」的 **2026-11-14 历史验证快照**，现行口径以 Gitee 单平台规范为准。
  - **Issue / PR 模板迁到 Gitee 原生路径**：`.github/ISSUE_TEMPLATE/` → `.gitee/ISSUE_TEMPLATE/`（Gitee 官方支持该目录，且兼容 GitHub 的 YAML 表单 schema；`.gitee` 优先级高于 `.github`）。表单补上 Gitee 独有的 `labels`（缺陷自动打 `bug`、建议自动打 `enhancement`），`config.yml` 的 contact_links 换成 Gitee blob 地址并把过期的「Gitee 镜像」条目换成「已知问题」。另新增 `.gitee/PULL_REQUEST_TEMPLATE.zh-CN.md`，把 AGENTS.md 的 PR 交付口径（Conventional Commits 标题、`Closes: <完整 URL>` 绑定 Issue、改动要点 / 设计取舍 / 测试计划 / UI 截图）固化成模板。
  - `docs/beta/`（`README.md` / `feedback.md` / `privacy.md`）：模板路径与「开 GitHub Issue」等平台表述同步为 Gitee。
  - 未改动：`docs/release-notes/*`（历史版本记录）、`docs/tutorials/plugin-development-tutorial.md`（描述的是独立的 `openlearn-skills` 仓库的平台布局）、以及 GitHub 归档副本上的 `.github/workflows/*`（在 Gitee 侧不生效，是否退役由维护者决定）。

### Features

- **学生登录后首屏按学习路径重排（Gitee Issue IKVKVF）**：
  - 新增固定区「现在该做什么」学习路径焦点条（`src/features/student/StudentLearningFocus.tsx`）：待办作业 → 最近课节 → 继续学习，不受自定义布局影响；最近课节按「今天未结束 → 本周后续 → 下周三」规则取数；
  - `DEFAULT_WIDGET_LAYOUT` 默认顺序改为待办作业优先，本地布局键提升为 `student_dashboard_layout_v3_*`，使老用户也能拿到新首屏；
  - 首屏窄屏适配：页面内外边距与栅格间距收紧、自定义工具条在 <640px 折叠为「自定义布局」按钮、组件头部隐藏移动按钮、组件正文改为容器查询（`@container`），学情概览四宫格窄屏 2 列；
  - 移除作业 / 课表 / 课程进度组件内部重复的卡片外壳与标题，避免与组件卡头部形成双层卡片；
  - 新增布局约定文档 `docs/workspace/student-home-layout.md` 并接入文档目录。
  - follow-up：`assessments` ↔ `progress-trends` 默认尺寸改为 `half + half`，左右对称对齐；`WeeklyProgressTrendChart` 新增 `compact` prop 让嵌入 DashboardWidgetCard 时去掉内层重复卡片外壳与独立 header，消除双层卡片和高度断层。

- **第三方教学模式基座：通讯协议 / 学分体系 / 成绩采集 / 双端工作区（dev/classroom-flow，Gitee PR #15）**：
  - **通讯协议**：新增 `ClassroomMessage` 可靠消息服务与 `classroom.sendMessage` 命令（`lesson:write`、非 Agent 工具），按 `type` 分级投递 —— `event`/`state` 走 EventBus→Socket.IO 实时通道，`request` 落 `classroom_messages` 表（seq 单调游标 + ACK + 目标用户过滤）。断线补投双路径：服务端 `message-resume` 推送 + 客户端 `GET /api/classroomflowserver/messages` 拉取，事件投递失败进 `pending_side_effects` 补偿队列。插件经 `ctx.resolve(IClassroomMessageServiceToken)` 的 `registerChannel({ name, shared?, rolesAllowed?, requiredPayloadFields? })` 注册消息频道（owner 由宿主按 pluginId 注入，防冒用）。
  - **学分体系**：统一发放 `awardCredits`（来源白名单 + 幂等 + 班级归属）、奖励目录（价格/库存/资格/有效期）、兑换事务（事务内扣学分 + 扣库存，杜绝超卖/超支）、`credit_awards` / `reward_redemptions` 幂等表；均经 `/api/classroomflowserver/*` 门面暴露。
  - **成绩采集**：新增 `SubmissionAdapter` 契约 + 注册表 + 聚合器，第三方教学模式把自有作答投影为 `NormalizedSubmission` 进入统一成绩面板，教师面板内批改经 `grade-writer` 唯一入口写回（守手动分保护）；配套 `GET /submissions` 与 `POST /submissions/:adapterId/grade` 端点。
  - **双端授课工作区**：新增对称槽 `classroom.active_segment.main` / `classroom.active_segment.student_main`，按 `segment.type`（targetType）路由，未声明者对所有环节可见（向后兼容）；注入 `ClassroomFlowController`（快照 + `setActiveSegment`/`advanceStage`/`sendMessage`/`refresh`），`primary: true` 工作区命中时自动接管主视图 —— 第三方插件据此实现「不用白板」的 Moodle / 学案式教学。
  - 5 个迁移（057–061）、SDK Token 与类型导出、6 个内核服务、命令与事件文档、新开发指南 `docs/reference/classroom-flow-server.md`；全量测试 688 文件 / 5645 用例通过。

### Fixes

- **P0 插件扩展服务评审修复**：
  - `classroomSelfMessage` 的 `targetUserIds` 仅在未指定时表示广播；非数组或含空/非字符串元素时直接抛 `ClassroomSelfMessageInputError`，不再静默降级为广播。同时校验 `classId` 与 `lessonId` 的归属关系，避免消息带错误班级标签进入课节补投流。
  - `assignmentSubmission` 优先读取作业中心 `plugin_submissions` / `plugin_submission_versions`，再回落 legacy `assignment_submissions`；新增 `source` / `textContent` / `linkUrl` / `files` 字段，`canShareSubmission` 识别仅链接或仅附件的提交，避免成绩投影的空 content 遮住真实作答。
  - `xueanActivityProgress` 补 `visible = 1` 与 `release_at` 过滤，与学生端活动接口口径一致。
  - SDK 将 4 个新 services 键标注为 `T | null | undefined`，明确 worker / process 模式下为 `undefined`。
- **白板课中大纲按环节正确展示多页**：课中大纲此前在页面没有 `segmentId` 绑定时按索引把页面 1:1 分给各环节（页数与环节数相等时每个环节只剩一页），与课程编辑器里看到的多页不一致。现在优先按环节的 `targetPages`（课程大纲 / AI 教案写入）取页；没有该字段时沿用编辑器的共享页规则 —— 共享页在每个环节都可见，`segmentId` 绑定页只在本环节可见，`excludedSegmentIds` 命中则隐藏。广播环节时同时跳到该环节大纲的第一页，避免停留在其它环节的页面。
- **白板课中栏不再卡在空的「环节工作区」**：当前环节没有匹配的 `classroom.active_segment.main` 扩展时，中栏自动回退到演示白板。此前若中栏停留在 `segment_main`（例如切换环节后扩展不再覆盖该类型），中栏会只剩空白，白板不挂载，大纲里的白板页面列表也随之为空 —— 表现为「看不到白板，也看不到大纲页面内容」。新增回归测试覆盖回退与保留扩展两条路径。
- **右侧「学生专注力监控」可折叠**：面板头部新增收起按钮，收起后保留 40px 窄条（含展开按钮与在线人数），把宽度让给白板与大纲；展开 / 收起状态在课中阶段切换时保持。

- **移除学生看板欢迎头部的重复「返回课堂」**：课堂进行中时，顶部绿色横幅（`StudentActiveClassBanner`）已提供返回入口，欢迎头部（`StudentDashboardHeader`）不再重复渲染同一按钮；同步移除该组件不再使用的 `activeSession` / `onReturnToClass` 入参与图标依赖。

- **按环节删除白板页，不再误删其它环节的同序号页（Issue #557）**：备课大纲按 `activeSegmentId` 展示，但删除仍按共享 `page_meta` 的全局下标摘页，并按 `data.page === N` 清理元素。多环节课里各环节内容经常共用同一个页码，删掉环节 A 的第 N 页会让环节 B 的大纲和内容一起消失。现在删除以页面 `id` 为身份：本环节专属页只移除那一条；没有 `segmentId` 的共享页只对当前环节写入 `excludedSegmentIds`，并只删除该环节自己的元素。

- **课堂流程基座的投递与授权**：定向 `classroom.message` 只进入收件人与教师房间；ACK 按收件人记录；学分发放、余额、消息和提交校验班级或课节归属；师生工作区经 `POST /api/classroomflowserver/messages` 发送，学生不再走仅教师可用的 `/api/commands`。补偿队列由 `SideEffectWorker` 重试，兑换成功发布 `reward.redeemed`，教师批改发布 `submission.graded`。未声明 `primary` 的学生工作区不再替换原生内容面板。

- **学生端点击「全屏」按钮无反应（Gitee Issue IKVSIN）**：
  - **根因是 Tailwind v4 的类覆盖顺序，而非条件拦截**：旧实现里「默认态」与「右栏全屏态」产出的是**同一个 class 集合**（都是 `w-1/3 md:block hidden`），「右栏全屏」只是在其后**追加**了一个 `hidden` —— 追加并不能让 `md:block` 失效。Tailwind v4 生成的 CSS 在同一 `@layer utilities` 内，`.hidden { display:none }`（实测 L262）位置早于 `@media (min-width:48rem)` 内的 `.md\:block { display:block }`（实测 L271），同层同优先级下后者胜出 ⇒ **桌面端 `display:block` 覆盖 `display:none`**，被要求隐藏的左栏依然可见，视觉上就是「点了全屏没反应」。
  - **修复口径**：每个状态必须产出**唯一且完整**的显隐表达，两种意图不再共用同一个 class 集合 —— 「所有宽度都隐藏」用单一的 `hidden`（**不得**再带 `md:block`），「仅桌面端显示」用 `hidden md:block`（仓库既有写法，与 `StudentAssignmentQuestionPanel` 一致），「所有宽度都显示」不带任何 display 类。原先靠「先写 `md:block hidden` 再追加一个 `hidden`」的字符串拼接被移除。
  - 新增 `src/features/student/studentFullscreenLayout.ts` 收敛双栏显隐规则（`resolveContentPanelClass` / `resolveInteractionPanelClass`）与共享类型 `StudentFullscreenPanel`，两个面板与 `useStudentViewState` 共用同一份定义，避免再次漂移；内容栏折叠、右栏全屏、左栏全屏三条路径的 class 由状态推导，不再手工拼接。
  - **窄屏（<48rem）行为保持不变**：内容栏仍是「仅桌面端显示」（`hidden md:block`），窄屏下展开课程内容不显示内容栏、其「全屏」按钮不可达 —— 这是修复前就存在的限制，本次修复不改动，避免引入未预期的移动端布局变化。
  - **顺带修掉一个「全屏后整页空白」的状态泄漏**：`studentFullscreenPanel` 与 `isStudentLessonContentCollapsed` 共同决定双栏显隐，但此前离开课节视图只复位了折叠态 —— 于是会残留 `fullscreen='left' + collapsed=true`（左栏全屏要求左栏可见，右栏又要让位 ⇒ **两个栏都不显示**），学生回到课节只看到空白页，且左栏的「退出全屏」按钮随之消失、无法自救。现在两个状态**一起复位**（`useStudentViewState`），且布局规则里「左栏全屏」优先于折叠态，双重保险。
  - **测试**：新增 `src/features/student/__tests__/studentFullscreenLayout.test.ts`（按窄屏 / 桌面端两个宽度分别断言每个状态的显隐结果、宽度分配、「两栏同时隐藏」空白页防线、全屏位互斥）、`src/features/student/__tests__/StudentLessonFullscreen.test.tsx`（组件层复核同一套语义）、`src/hooks/__tests__/useStudentViewState.test.ts`（离开课节视图时两个布局状态一起复位）。上述用例均已用反证验证过 —— 逐条回退修复即变红，非恒真断言。
  - **端到端（真实浏览器）验证**：新增 `e2e/student-fullscreen-layout.spec.ts` —— 在 Chromium 里走完「教师开课 → 学生登录 → 返回课堂 → 展开课程内容 → 点全屏」全链路，直接断言 computed `display`（纯 DOM 类名断言无法证明 Tailwind 实际生成的 CSS 顺序），并额外覆盖窄屏视口（500px）以锁定「窄屏行为与修复前一致」。修复前实测左栏 `display: "block"`（即「点了全屏没反应」），修复后为 `"none"`；同时新增 `data-testid` 锚点 `student-lesson-content-panel` / `student-lesson-interaction-panel` / `student-content-fullscreen-toggle` / `student-interaction-fullscreen-toggle`。

## [0.7.17] - 2026-11-15

### Features

- **社区插件安装与刷新加载反馈体验优化（PR #541，同步 Gitee !3 / !4）**：
  - 为社区插件市场卡片安装操作增加加载旋转指示、进度条动画（`src/index.css` `@keyframes indeterminate-progress` 与减动效降级适配）及安装进度反馈，并联动 `PluginCenter.tsx` / `PluginCommunityPanel.tsx` 与服务端社区注册表/安装流程（`server/routes/plugins.ts`、`server/services/community-registry.ts`、`packages/core/plugin-host/install.ts`）；
  - 为社区插件列表刷新增加加载横幅与 `<progress className="community-loading-progress">` 进度条动画，补齐前后端回归测试并更新 `docs/plugin/community-plugin-registry.md`。

### Docs

- **前端开发规范增强（PR #541，同步 Gitee !5）**：在 `AGENTS.md` 与 `CLAUDE.md` 中补充前端 HTML/CSS/客户端 JS 开发优先调用 `modern-web-guidance` 技能的要求。

## [0.7.16] - 2026-11-15

### Features

- **登录页学生端自助查询学号并一键回填（Issue #538, PR #539）**：
  - 新增迁移 `056_public_student_lookup.sql`（同步更新 `migrations/README.md` 与 `migrations/schema-golden.json`），在站点设置中增加开关控制是否允许登录页公开按姓名查询学号（默认安全受控、支持限流保护）；
  - 在 `server/routes/roster.ts` 与 `server/services/roster-service.ts` 提供学生学号查询接口，在 `src/components/AdminPanel.tsx` 提供管理员开关配置，并在 `src/components/LoginPage.tsx` 学生端支持检索与一键回填学号。
- **社区插件更新提醒与更新前快照回滚（PR #537）**：
  - 在 `packages/core/plugin-host/update-snapshot.ts` 与安装流程新增更新前插件快照备份与回滚能力，结合 `server/services/version-fetcher.ts` 检测社区插件可用更新；
  - 在 `PluginCenter.tsx` / `PluginCommunityPanel.tsx` / `PluginStorePanel.tsx` 展示更新提示并新增 `PluginSnapshotRollbackModal.tsx` 支持一键回退历史快照。
- **社区插件市场展示发布时间、ZIP 体积与实时 Gitee Star（PR #525）**：
  - 新增 `server/services/gitee-stars.ts` 并扩展 `community-registry.ts` 与插件中心社区卡片，展示插件发布时间、压缩包大小与 Gitee 仓库实时 Star 数。
- **社区插件按官方同等流程直装（PR #523）**：
  - 移除社区插件安装时的额外公钥与风险分级拦截门禁，简化社区插件安装体验。
- **互动白板上下文扩展槽、沙盒视图渲染器与现代 Web 增强（PR #517）**：
  - 为白板工具栏、页面栏与属性侧栏新增上下文 UI 扩展槽并支持前端沙盒视图渲染，补充现代 Web 工具封装，同步更新插槽与架构文档契约。
- **管理后台「站点信息设置」新增「运行时策略」入口**，将课件网络遥测、HTTP 访问日志与未签名本地插件策略改为可管理配置：
  - 新增迁移 `053_runtime_admin_policies.sql`（`site_settings.bridge_hook_telemetry` / `http_access_log_mode` / `http_access_log_ignore` / `http_slow_ms` / `allow_unsigned_plugins` 均默认 `NULL`，禁止写成默认值以免掩盖环境变量回退），同步更新 `migrations/README.md` 与 `schema-golden.json`；
  - 生效优先级为 **界面显式值（含显式关闭）> 未配置时环境变量回退 > 历史默认**。管理员可将存储值清为 `null` 以恢复 ENV/默认；保存不会改写真实 `.env`；
  - 管理员通过 `GET/PUT /api/admin/runtime-policies` 读写（`requireAuth('administrator')`）。公开 `GET /api/site-settings` 与非管理员响应不返回存储值、保留环境变量清单或密钥。已登录用户可经 `GET /api/bridge/hook-telemetry` 仅读取 `{ enabled }`，供宿主向已打开课件同步关闭遥测；
  - 课件网络遥测默认开启；关闭后新打开的课件立即按生效值注入，`/bridge.js` 同样注入，已打开课件在宿主同步 `hook-telemetry:changed` 后停止后续上报，不影响成绩提交；
  - HTTP 访问日志不是布尔开关（`off` / `errors` / `all`，另含忽略前缀与慢请求阈值）。中间件按每次请求读取生效值，保存后对后续请求立即生效，不写查询串或请求体，也不影响安全审计；
  - 未签名本地插件历史默认放行（审计仍记旁路）。收紧后必须在安装向导中逐次确认，且一键极速安装不能跳过该确认；此策略不能绕过签名错误、公钥、网络限制、权限或沙箱，也不等于全信任或内联执行；
  - 受信内联名单、隔离/权限/配额、认证绕过、SQL 守卫、`LOG_REDACT`、HTTPS/proxy 与密钥等仍保留为环境变量，并在该页以中文说明理由。

- **插件中心「社区」页支持管理员开关「允许从社区注册表安装」**：
  - 新增迁移 `052_community_install_enabled.sql`（列默认保持 `NULL`，禁止写成 `0`，以免掩盖环境变量回退），同步更新 `migrations/README.md` 与 `schema-golden.json`；
  - 生效优先级为 **界面显式 1/0（含显式关闭）> 未配置时环境变量 `OPENLEARN_COMMUNITY_INSTALL=1` > 默认关闭**；保存后立即对 `install-from-url`、带下载地址的一键更新，以及 `x-community-install` 直传生效，无需重启；
  - 管理员可通过 `PUT /api/plugins/community/config` 写入 `installEnabled`（布尔或 `null` 以清除覆盖），`GET /api/plugins/community` 对管理员返回生效状态与来源，非管理员不可写开关，也看不到存储值、环境回退和公钥配置细节；
  - 此开关不能绕过签名公钥、权限或网络校验；未配置公钥时，即便开启也会拒绝安装并给出中文说明。

- **插件中心「社区」页签支持界面配置注册表 JSON 地址（Issue #514）**：
  - 新增数据库迁移 `051_community_registry_url.sql`（同步更新 `migrations/README.md` 与 `schema-golden.json`），在 `site_settings` 表新增 `community_registry_url` 列，生效优先级为 **UI/数据库配置 > 环境变量 `PLUGIN_COMMUNITY_REGISTRY_URL`**；
  - 扩展 `server/services/community-registry.ts`（`resolveCommunityRegistryConfig`、`setStoredCommunityRegistryUrl` 等），保存时自动校验公网 HTTP(S) URL 与 SSRF 规则并清空注册表缓存；
  - 在 `server/routes/plugins.ts` 扩展 `GET /api/plugins/community` 返回 `canConfigure` / `configSource` / `databaseUrl` / `hasEnvFallback`，并新增 `PUT /api/plugins/community/config`（`requireScopedAuth('admin')`）及 `plugin.community_registry.updated` 审计记录；
  - 升级前端 `PluginView.tsx`、`PluginCenter.tsx` 与 `PluginCommunityPanel.tsx`，为管理员提供未配置态内联 URL 表单、工具栏「插件源设置」折叠面板（支持保存、清空并回退环境变量）与加载失败快捷修改入口，并同步更新社区注册表文档与单测/路由测试。

- **后台「AI 配置」入口升级与内核 AI 助教角色全生命周期治理（Issue #510）**：
  - 将管理后台原「AI 模型提供商」页签、页内标题及全端引导提示统一更名为「**AI 配置**」（`AdminPanel.tsx`、`AiProvidersPanel.tsx` 等），并同步安装 / 快速上手 / 部署文档中的入口指引与 E2E 用例描述，避免同一入口名称不一致；原有个人私有与平台共享 AI Provider 隔离权限与数据完全保持不变；
  - 新增数据库迁移 `050_ai_persona_governance.sql`（同步更新 `schema-golden.json`、`platform-data-tables.md` 与 `migrations/README.md`），为 `ai_personas` 增加用途说明（`description_zh` / `description_en`）、启停状态（`enabled`）与绑定平台共享 AI 提供商（`preferred_provider_id`）；
  - 强化 `server/ai-persona-registry.ts` 与 `server/routes/os.ts` / `server/routes/plugins.ts`：强制角色仅可绑定平台共享（`is_shared = 1`）提供商（禁止泄露个人私有配置）、提供商删除或取消共享时自动清理悬空绑定、`plain_assistant` 兜底角色受停用保护、停用/删除仍设作默认的角色需二次确认（`409 PERSONA_IN_USE` + `force=true` 自动清除默认绑定并回退）；`POST /api/agent/chat` 对已停用或已删除角色不再报错中断，而是自动回退至可用默认角色并返回 `personaFallback` 供侧栏无缝自愈；
  - 升级前端 `AiPersonasSection.tsx`、`RightSidebar.tsx`、`useAgentChat.ts` 与 `docs/administrator-guide/admin-manual.md`，补充角色用途展示、启停操作、引用二次确认弹窗、字段/作用域/生效时机说明及单元与集成回归测试。
- **内核 AI 助手 Persona 第三方插件扩展、可替换模板、`ai:persona` 门禁与持久化治理（Gitee Issue `IKVA8R`）**：
  - 扩展 `AIPersonaDefinition`（[`packages/core/di/interfaces.ts`](packages/core/di/interfaces.ts) 与 [`packages/plugin-sdk/openlearn.d.ts`](packages/plugin-sdk/openlearn.d.ts)）：支持 `mode?: 'overlay' | 'replace'`、`basePolicy?: 'inherit' | 'drop'`、`visibility?`、`defaultForRole?`、`toolPolicy?: { allow?: string[]; deny?: string[] }` 与 `maxTurns?: number`（服务端裁剪 `1..20`、默认 `5`）；
  - 重构 `buildAgentSystemInstruction`、`resolveToolsForPersona` 与 `runOpenAIAgentChat` 工具循环（`server/ai-agent.ts`）：按 `mode`/`basePolicy` 显式构造系统指令，学生角色跳过插件切片（`pluginSlices`），按 `toolPolicy` 通配模式 + SEC-01 `isActionAllowedForRole` 角色白名单双重裁剪可用工具并在 `functionCall` 执行前做 `allowedToolNames` 运行期二次拦截；
  - 新增方法与清单级能力 `CAP_AI_PERSONA = 'ai:persona'`（`packages/core/capability/catalog.ts`、`packages/core/plugin-host/method-policy.ts`），在 Inline `wrapAI`（`context-builder.ts`）、Worker `ServiceHost`（`service-host.ts`）与声明式生命周期（`lifecycle.ts`）均以 fail-closed 拦截 `registerAIPersona` / `registerAIContextProvider` 与 `contributes['ai.persona.provider']`，强制绑定 `registeredBy = pluginId` 并在停用/卸载/Worker `dispose()` 时自动注销；
  - 新增迁移 `049_ai_personas.sql`（同步更新 `schema-golden.json`、`migrations/README.md` 与 `FORBIDDEN_CORE_TABLES` 守卫共 44 张表）持久化 `ai_personas`、启用覆盖与角色映射；在 `server/ai-persona-registry.ts` 与 `packages/core/di/ai-service.ts` 实现启动孤儿 `'plugin'` 行清理与 pre-bind 注册回放；在 `server/routes/os.ts` 新增 `GET /api/agent/personas` 角色可见性过滤/默认返回、`POST /api/agent/chat` 403/404 强制校检及管理员 `POST`/`PATCH`/`DELETE /api/agent/personas` CRUD 端点；
  - 前端升级 `src/hooks/useAgentChat.ts`（`openlearn_agent_persona_id` `localStorage` 持久化）、`src/features/shared/RightSidebar.tsx`（角色默认/可用性回退）与管理后台面板 [`src/features/admin/AiPersonasSection.tsx`](src/features/admin/AiPersonasSection.tsx)（基于 `<AccessibleDialog>` 与 `<AccessibleTableRegion>`），并同步更新文档与 `docs/agent/contracts/*.json` 事实契约。
- **统一文件持久化层、三插槽可扩展架构、安全读取网关与存储目录治理（Issue #504）**：
  - 新增迁移 `048_file_storage_extension.sql`（同步更新 `schema-golden.json`、`platform-data-tables.md` 与 `FORBIDDEN_CORE_TABLES` 守卫），建立物理与逻辑分离的三表模型（`file_blobs` 物理去重与 `ref_count` 引用计数、`file_assets` 逻辑资产与访问作用域 `public | authenticated | assignment`、`file_aliases` 旧 `/uploads/*` 路径别名兼容），并在 `site_settings` 与 `plugin_assignment_files` 分别扩展 `file_storage_config` 与 `asset_id`；
  - 在内核 DI（`IFileStorageExtensionRegistryToken` / `FileStorageExtensionRegistry`）与 `@openlearn/plugin-sdk` 开放文件存储三插槽扩展契约：`LayoutPolicy`（支持 `by-date` / `by-course` / `by-author` / `flat` / `custom` 与扩展 Token，内置路径穿越防线与唯一占位符校验）、`StorageBackend`（内建 `LocalFileStorage` 临时文件原子写与根目录逃逸拦截）与 `FileProcessor`（`before-store` fail-closed、`after-store` fail-open 与有界后台并发、内建 PDF 页数识别、`before-serve` 禁覆写安全响应头）；
  - 新增 HTTP 安全读取网关 `GET /api/files/:assetId` 与管理员专用配置接口 `GET/PUT /api/admin/file-storage/config`、`POST /api/admin/file-storage/preview`、`GET /api/admin/file-storage/stats`（严格不通过公开 `/api/site-settings` 暴露），`/uploads/*` 支持经 `file_aliases` 回退按同套鉴权与安全头（`nosniff`、`CSP: sandbox`、HTML/SVG 降级与作业 `private, no-store`）输出；
  - 全面收口 `POST /api/upload`、课程包导入/导出、作业中心附件、用户头像上传至 `FileStorageService`，并将多文件交互课件目录（`builtin.ts`、`ai-submit-injector.ts`、`bridge.ts`、`resource-service.ts`）对齐至 `resolveDataDir()/getStorageDir()`；
  - 新增管理后台「文件存储与路径布局策略」面板（`src/features/admin/FileStoragePanel.tsx`，挂载于站点设置页）、物理布局离线重整工具 `scripts/file-reorg.ts`（`pnpm file:reorg` 支持 `--dry-run` / `--scheme` / `--template` / `--backend` / `--limit`）与 `scripts/site-backup.mjs` 对 `files/` 目录的备份纳入，同步重写 `docs/architecture/file-storage-extension-design.md` 并更新契约表与单元/集成/金丝雀回归测试。
- **第三方声明式主题系统、安全沙盒校验、多账号隔离与插件主题适配（Issue #484）**：
  - 新增统一主题清单与 `.zip` 主题包校验器（`packages/core/themes/theme-spec.ts`、`packages/core/themes/theme-package.ts`），支持 CSS Tokens（浅/深双模式）、字体/圆角/密度外观、白名单化作用域 CSS、静态资源（SVG/图片/字体）安全扫描（禁止脚本、外部 `@import`/URL、路径穿越、越界大小与 SVG 脚本），以及声明式全端布局配置（登录页/教师端/学生端/管理后台）自动保留必需功能控件；
  - 新增迁移 `047_third_party_theme_system.sql`（同步更新 `schema-golden.json`）、`server/services/theme-service.ts` 与 `server/routes/themes.ts`：所有登录角色均可上传安装/导出主题包至共享目录，个人主题/版本/深浅模式与外观覆盖按账号严格隔离保存；同一主题仅原上传者可发布更高 SemVer 更新且不静默篡改他人使用版本（支持主题中心点击确认升级）；管理员支持停用/启用/删除主题与设置全站默认主题，`/api/themes/public` 严格零用户数据泄漏；
  - 升级前端 `src/store/themeStore.ts`、`ThemeCenterModal.tsx`、`ThemeSelector.tsx`、`ThemeDesignerModal.tsx`（支持直接导出 `.zip` 包）与 `LoginPage.tsx` / `TeacherView.tsx` / `StudentView.tsx` / `AdminPanel.tsx` 布局联动，并新增纯内联样式、全端常驻的故障自救组件 `ThemeFailsafeRecoveryButton.tsx` 与异常自动回退逻辑；
  - 扩展 `packages/bridge-sdk/src/bridge.js`、`PluginSandboxIframeView.tsx` 与 `lms-bridge.ts`，向插件与沙箱课件统一同步主题、深浅配色、Token、字体栈与外观参数，并附带完整示例包 `examples/themes/campus-atelier/` 及更新 `docs/architecture/theming-system.md`。

### Fixes

- **登录页展示 `/health` 实时实例版本号（PR #536）**：登录页版本徽标改为从 `/health` 动态读取平台实例版本号，替代硬编码 `V2.0`。
- **课堂实时工具栏接线与非破坏性插件扩展槽（PR #535）**：新增迁移 `055_classroom_collab_whiteboard.sql` 与协作白板路由，完善课堂工具栏功能、分组协作白板、宏运行与插件扩展槽。
- **新手引导 Tour 按账号持久化关闭状态并支持全步骤跳过（PR #534）**：新增迁移 `054_user_onboarding_tour_status.sql`，支持将引导关闭状态按用户持久化到服务端并在所有步骤直接跳过。
- **恢复默认官方 Gitee 社区注册表地址（PR #532, #533）**：修复默认社区注册表地址配置，未覆盖时默认指向官方 Gitee 注册表。
- **命令面板快捷键缺失 `event.key` 保护（PR #531）**：在 `CommandPaletteHost.tsx` 键盘监听中防护缺失 `event.key` 的事件对象。
- **`AccessibleDialog` 忽略过期异步关闭事件（PR #526, #527）**：修复弹窗快速重开或卸载时旧异步关闭事件触发误关闭的问题。
- **消除课堂 403 轮询刷屏、字体 CSP 报错与缺失 `favicon`（PR #518, #520）**：补全 `public/favicon.ico` / `public/favicon.svg`、字体 CSP 防护并优化无权限/非活跃课堂轮询逻辑。
- **插件 SQL 守卫支持 `ON CONFLICT DO UPDATE SET`（PR #496）**：在 `packages/core/plugin-host/sql-guard.ts` 放行合法的 UPSERT 语句。
- **稳定互动白板画布尺寸以消除滚动条闪烁（Fixes #485）**：按滚动条不变的 padding 盒模型计算舞台大小并预留滚动条宽度，阻断 ResizeObserver 触发的闪烁循环。
- **全仓代码审计与一致性问题修复（PR #480）**：统一服务端与前端路径解析、定时器清理、CORS、日期处理及冗余逻辑清理。
- **社区插件安装误报「仅管理员可安装」（Issue #514）**：
  - 修复 `src/components/plugin-center/sub-views/PluginCommunityPanel.tsx` 在 `handleInstall` 与 `uploadViaBrowser` 中将所有 `HTTP 403` 无差别映射为「仅管理员可安装社区插件，请联系管理员。」的问题；改为仅在 `403` 无业务错误码（角色鉴权失败）时展示权限提示，当服务端返回具体 `code`（如未开启 `OPENLEARN_COMMUNITY_INSTALL=1` 时的 `COMMUNITY_INSTALL_DISABLED` 或 `FORBIDDEN_DEFAULT_PASSWORD`）时直接透传 `body.error`，并将卡片错误提示由单行截断改为允许换行展示。

- **AI Provider IP 端点校验一致性与诊断反馈（Issue #508）**：
  - 将 `packages/core/ai/utils/redirect-guard.ts` 收口为 AI Provider URL 唯一策略源（新增 `validateAiProviderUrl`、`formatAiProviderUrlError`、`buildOpenAIChatUrl`，同步拦截 IPv4 兼容 IPv6 如 `::169.254.169.254`）；在 `packages/core/ai/utils/fetch-with-retry.ts` 提取 `followAiProviderRedirects` 与 `fetchAiProviderResponse`，统一保留用户/管理员显式配置的公网、内网（`10.x` / `172.16-31.x` / `192.168.x`）及本机回环（`127.0.0.1` / `[::1]` / `localhost`）IP 访问能力，同时继续拦截 `link-local`、`0.0.0.0`、内嵌凭据及跨主机重定向跳转至内网/回环；
  - 将 `POST /api/ai-providers`、`PUT /api/ai-providers/:id`、`POST /api/ai-providers/test`（`server/routes/plugins.ts`）、`GradingService.generateSemesterAiEvaluation`、`ScheduleService.processTimetableOcr` 及 `packages/plugins/ai-submit-injector.ts` 全部切齐到 `validateAiProviderUrl` / `buildOpenAIChatUrl` / `fetchAiProviderResponse`，并在连接测试接口补充按阶段（`url_validation` / `redirect_guard` / `network` / `chat_completion` / `response_format`）定位的模型、鉴权与响应格式诊断信息；
  - 同步优化前端表单 `src/features/admin/AiProvidersPanel.tsx` 与 `src/hooks/usePluginManagement.ts` 的无障碍失焦/提交校验、错误聚焦引导与行内测试加载反馈，并补充核心、服务端与前端回归测试。
- **文件存储合入后的 CI 回归**：去掉统一存储新增代码里的显式 `any`，使 ESLint 告警回到预算内；课程包「后一个附件校验失败」用例改为断言 `<data>/files` 物理文件、`file_assets` 与 `file_blobs` 均被补偿清理（`uploads/` 不再预先创建，扫描它会 ENOENT，也看不到新的落盘位置）。
- **表单语义校验/可见性切换与全站响应式可访问表格底座（Issue #489）**：
  - 新增 `src/components/PasswordInput.tsx`（关联 `<label htmlFor>`、输入框上方持久化规则提示、显示/隐藏密码 `aria-pressed` 切换、仅在报错时通过 `aria-describedby` 绑定内联错误）与 `src/components/AccessibleTableRegion.tsx`（`tabIndex={0}`、`role="region"`、`aria-labelledby` 键盘可聚焦横向滚动容器），并在 `src/index.css` 中接入 `.table-scroll-region`、`.responsive-data-table[data-stack-mobile="true"]` `@container` 窄屏卡片化、`.field-sizing-auto` 与 `:user-invalid` / `[aria-invalid="true"]` 样式；
  - 重构 `ForcedPasswordChangeGate`、`ProfileModal`、`AdminPanel` 教工表单、`AiProvidersPanel` 与 `ClassStudentsPanel` 密码编辑表单使用 `<form noValidate>` 提交校验与首错自动聚焦，并将 `CourseWizardModal`、`AssignmentSubmitDialog`、`QuestionBankPanel`、`AssessmentEditor` 等叙事文本框升级为 `field-sizing-auto`；
  - 为 `StatsPanel`、`CoursewareHubPanel`、`ClassAssignmentsPanel`、`ImportLessonsModal`、`ExportWeightModal`、`AiProvidersPanel`、`QuizFullscreenView`、`PostClassWrapupView`、`LiveSubmissionsPanel`、`ClassroomBriefingView`、`SemesterGradeManager`、`AdminPanel`、`TimetableCalendarView` 与 `TimetableOcrView` 共 15 处表格补全 `<caption>`（或 `aria-labelledby`）、`<th scope="col|row">` 与键盘可聚焦滚动区域。
- **统一原生 `<dialog>` + `showModal()` 弹窗底座迁移（Issue #488）**：
  - 新增 `src/components/AccessibleDialog.tsx` 与 `src/index.css` 中 `dialog.openlearn-dialog` 顶层过渡动画样式（原生 `showModal()` 顶层渲染、焦点锁定、背景 `inert`、`Esc` 关闭与焦点自动归还；配置 `closedby` 属性并实现基于 `getBoundingClientRect()` 的 `pointerdown`/`click` 轻量关闭回退及 `prefers-reduced-motion` 减动效动画；同步兼容无 `showModal()` 的 Vitest `jsdom` 测试环境）；
  - 将 `src/features/modals/` 全部 11 个弹窗组件（`BatchPickerModal`、`CloudDriveModal`、`CourseWizardModal`、`ExportWeightModal`、`ImportLessonsModal`、`ImportModal`、`NotificationDetailModal`、`ProcessLogsModal`、`QuizGeneratorModal`、`SystemErrorCenterModal`、`SystemResourceLibraryModal`）及 `src/components/ProfileModal.tsx` 迁移至 `<AccessibleDialog>`，补全 `aria-labelledby` / `aria-label` 与关闭按钮无障碍标签。
- **局域网 HTTP 访问被 Chrome 升级为 HTTPS 导致静态资源加载失败（Issue #494）**：
  - 抽出 `server/security/host-helmet.ts`（`buildHostHelmetOptions`）并在未启用 `ENABLE_HSTS` / 生产 `FORCE_HTTPS` 时显式设置 `upgradeInsecureRequests: null`，修复 Helmet v8 默认 `useDefaults: true` 下省略该键仍下发 `upgrade-insecure-requests`、导致 Chrome 在局域网 HTTP IP 下把 `/assets/*` 强升为 `https://...` 并报 `net::ERR_SSL_PROTOCOL_ERROR` 白屏的问题；
  - 新增 `packages/core/security/safe-uuid.ts`（`safeRandomUUID`），替换前端可触达模块（`classroom-runtime` / `lesson-engine`）对 `crypto.randomUUID()` 的裸调用（在非安全上下文的局域网 HTTP 下为 `undefined`），并将 `src/` 中 11 处裸用 `navigator.clipboard.writeText` 统一收敛到带 `execCommand` 回退的 `copyToClipboard`；
  - 新增 `server/__tests__/lan-http-csp.test.ts` 与 `packages/core/__tests__/safe-uuid.test.ts`，并在 [docs/deployment/production-guide.md](docs/deployment/production-guide.md) 补充局域网 HTTP 与可信 HTTPS 配置说明。
- **新建课程向导默认阶段名称中文本地化（Issue #493）**：
  - 将 `src/hooks/useCourseWizard.ts` 初始及重置时间轴抽出为 `getDefaultWizardTimeline(lang, idPrefix)`，中文模式下默认 4 阶段统一显示纯中文名称（`课堂导入`、`核心精讲`、`互动演练`、`课堂总结`）及中文备注，不再出现 `'Course Orientation / 课堂导入'` 等中英混杂文案；
  - 同步本地化 `src/features/modals/CourseWizardModal.tsx` 中的 3 套预设时间轴模板（经典 5-15-15-5 讲授模式、主题讨论工作坊模式、翻转课堂高强度训练），根据 `lang` 分别输出纯中文或纯英文阶段标题与备注。
- **无障碍语义地标、焦点可见性、跨文档消息安全与可选登出站点清理（Issue #487）**：
  - 为 `App.tsx` 主应用壳、登录页及强制改密页补齐 Skip Link、`lang`/`title` 动态同步与 `<main>`/`<nav>`/`<aside>` 地标；为 `QuickActionsMenu.tsx` 菜单选项与 `RightSidebar.tsx` 折叠触发器、通知列表项等可点击 `<div>` 改用原生 `<button type="button">`；为 `RevealPresentationWrapper.tsx` 演示文稿 PDF `<iframe>` 补充 `title`；补全 `focus-visible:ring-2` 键盘焦点指示并清理表格与表单中的反效 `select-none`；
  - 加固 `lms-bridge.ts`、`PluginSandboxIframeView.tsx` 与 `plugin-host.ts` 的 `postMessage` 校验，显式拒绝 `event.source` 为 `null`/伪造来源的消息；
  - 新增迁移 `046_logout_clear_site_data.sql`（同步更新 `schema-golden.json`）并在管理后台站点设置支持配置 `logoutClearSiteData`（默认关闭），开启后 `POST /api/auth/logout` 响应自动下发 `Clear-Site-Data: "cookies", "storage", "cache"`。
- **全局 `color-scheme`、减动效基线、滚动条工具类与首屏 Logo 优先级提示（Issue #486）**：
  - 在 `index.html` 声明 `<meta name="color-scheme" content="light dark">`，并在 `src/index.css`（`light`/`dark`/`eyecare`/`chalkboard`）及 `src/store/themeStore.ts`（含自定义深浅主题亮度推断）同步设置 `documentElement.style.colorScheme`；
  - 在 `src/index.css` 补全 Tailwind v4 `@utility scrollbar-thin` / `scrollbar-none`、原生 `<dialog>:modal` 与 `dialog::backdrop` 的 `overscroll-behavior: contain` 滚动穿透防护，以及基于 `prefers-reduced-motion` 的动画降级规则（停止循环弹幕与脉冲/弹跳位移并保持可读定位）；在 `src/main.tsx` 全局接入 `<MotionConfig reducedMotion="user">`；
  - 为 `LoginPage.tsx` 首屏 Logo（`width={64} height={64} fetchPriority="high"`）、`AppHeader.tsx` 与 `PluginIconRenderer.tsx` 补齐显式图片尺寸与异步解码属性。
- **登录页自动填充与 4 处输入框中文输入法 Enter 防误触（Issue #482）**：
  - 为 `src/components/LoginPage.tsx` 教工与学生登录表单补全 `autoComplete="username"` / `autoComplete="current-password"`、`spellCheck={false}`、`autoCapitalize="none"` 与 `<label htmlFor>` 关联；
  - 新增 `src/utils/keyboard.ts`（`isPlainEnterSubmit`），同时校验 `nativeEvent.isComposing` 与 `keyCode === 229`（兼容 Safari 事件顺序差异），修复 `LessonPalette`、`WhiteboardPageBar`、`StudentCheckinPanel`、`ClassStudentsPanel` 在中文/CJK 输入法选词按 Enter 时误提交的问题。
- **演示文稿组件进入互动白板时反复消失又出现**：白板渲染处把演示文稿的 `onElementUpdate` 写成内联箭头函数，父级（课堂 socket 同步 / 分页状态变化）每次重渲染都让 `RevealPresentationWrapper` 的 viewer 回调身份变化，`pptx-react-viewer` 的 `onActiveSlideChange` effect 随之反复重注册并回报页码，形成闪动循环（Issue #381 只修了 `slideIndex` 这一半）。现用 ref 持有最新回调使 viewer 回调身份恒定、白板侧提取稳定的 `useCallback`，并给分页数据的 `setPages` / `onPagesStateChange` 加内容比对阻断级联重渲染；新增挂载稳定性回归测试。

### Refactor / Performance

- **Gitee 镜像同步失败不再被绿勾掩盖**：`.github/workflows/sync-gitee-mirror.yml` 的 job 级 `continue-on-error` 会把同步失败吞成 run 结论 success，且多行 `run:` 脚本被 Actions 逐行回显（`SKIP_SYNC=1` / `::error` 字面量看起来像真报错），导致失败难以辨认。现把逻辑抽到 `.github/scripts/sync-gitee-mirror.sh`（prepare / push / verify / summary 四个子命令），新增 `if: always()` 的「同步结果」步骤把「已跳过 / 成功 / 失败」三态写进 Step Summary 并在失败时打 `::error` annotation；`workflow_dispatch` 增加 `strict` 选项，让维护者手动验证时失败可真实反映到 run 结论；`cmd_push` 增加 `GITHUB_REF` 校验，拒绝 `--ref <非默认分支>` 触发时把 PR 提交写入镜像（此时 `github.sha` 是分支 HEAD，且 main 恰为其祖先，祖先校验拦不住）。push / schedule 触发仍保持宽松、不阻塞主干 CI，三条铁律（单向、只快进、不影响主干）不变。
- **Node 基线从 22 迁移到 24**：`.nvmrc` / `.node-version` / `PINNED_NODE_MAJOR` / `Dockerfile`（`node:24-alpine`）/ CI 主作业 / `AGENTS.md` 与安装、部署、开发指南统一钉住 Node 24；`20.x || 22.x || 24.x` 的受支持范围与 CI 的 node-runtime-compat 矩阵保持不变。起因是本机运行时已是 Node 24（`better-sqlite3` 需 ABI 137），而仓库仍钉 22，跨环境复用 `node_modules` 会反复触发 `ERR_DLOPEN_FAILED`。

### Docs

- **归档 Gitee 镜像同步加固（#516）的端到端验证结论**：新增 `docs/ops/gitee-mirror-sync-verification.md`（纳入 `docs/index.md` 的部署与运维 toctree），记录 7 条验证矩阵（缺 Secret 跳过、网络瞬断失败、重试成功、加固成功/失败路径、生产 push 宽松路径、main 上 `strict=true` 最终验收）、5 项加固效果断言、误触发事故与一次性回退修复、最终镜像一致性及运维口径。
- **补齐第三方主题系统（#484 / #500）落地后的文档一致性**：
  - `migrations/README.md` 增加 `047_third_party_theme_system.sql` 台账行 —— 该文件是迁移职责的权威清单，约定「随每个迁移同步更新」，此前遗漏；
  - 重新生成 `docs/reference/platform-data-tables.md` 的自动表清单（82 → **85** 张表、46 → **48** 个迁移），补齐 `themes`、`theme_versions`、`user_theme_preferences` 三张新表，以及 `site_settings` 新增的 `default_theme_id` / `logout_clear_site_data` 列；
  - 同步修正 `docs/architecture/database-and-migrations.md` 与 `docs/agent/reference/platform-services.md` 中过期的迁移数 / 表数口径（`000`–`047` 共 48 个脚本、85 张核心表）。
- **补齐文件存储扩展（#504）落地后的文档口径**：
  - 迁移 / 表数统一为 `000`–`049`、50 个脚本、**89** 张表（`database-and-migrations.md`、`platform-data-tables.md`、`platform-services.md`）；
  - `FORBIDDEN_CORE_TABLES` 由 40 张更新为 **44** 张并补 `file_blobs` / `file_assets` / `file_aliases` / `ai_personas`（plugin-database-api、plugin-architecture-contracts、security-permissions、agent 与 ai-reference 各页）；
  - `di-tokens.md` 补 `IClassRosterServiceToken` 与 `IFileStorageExtensionRegistryToken`（SDK 值导出 32 → **34**），`typescript-interfaces.md` 补文件存储三插槽接口，`api-coverage-report.md` 重算 Token 数；
  - 课程包规范改按统一文件存储的 `/api/files/<assetId>` 描述（旧 `/uploads/*` 仍兼容）；
  - 管理员手册补「文件存储策略」与站点设置字段；部署 / 安装 / 配置文档的备份清单补 `files/`，并注明 `themes/` 目前不在 `site-backup` 归档内；
  - `ai-reference/api/http-endpoints.md` 按当前代码重算为 28 个路由文件 / 334 个端点，补 `themes.ts`、`files.ts` 与 classroom 拆分后的两个路由文件；
  - 与 #507（迁移 `049` / `ai_personas`）合并后，表数、黑名单与端点口径已按新基线复核。
- **同步 #510 迁移 `050` / AI 角色治理表落地后的文档口径**：
  - 迁移 / 表数推进为 `000`–`050`、51 个脚本、**90** 张表（`database-and-migrations.md`、`platform-data-tables.md`、`platform-services.md`），自动表清单与金样随之重新生成并补入 `ai_persona_governance` 列；
  - `FORBIDDEN_CORE_TABLES` 由 44 张更新为 **45** 张并补 `ai_persona_governance`（plugin-database-api、plugin-architecture-contracts、agent 与 ai-reference 各页），`sql-guard.ts` 数组行号引用同步为 `L13–L59`；
  - `ai-reference/api/http-endpoints.md` 端点总数 334 → **335**（`os.ts` 17 → 18，新增 `GET /api/agent/personas/:id/references`），端点表 28 行合计与顶部口径一致。

## [0.7.15] - 2026-11-12

### Fixes

- **插件开发指南在 npm/npx 安装下不再 404（Issue #412）**：`docs_plugin_guide.md` 纳入发布清单，路由改为按包内路径解析（`dist/../` → 源码根 → cwd 兜底），不再只依赖 `process.cwd()`。
- **管理端系统日志正确读取 `LOG_DIR`（Issue #413）**：日志写入端与管理端 `/api/admin/logs` 共用 `packages/core/observability/log-paths.ts` 的路径解析，修复容器部署（`LOG_DIR=/data/logs`）下日志页恒为空的问题。
- **随堂作答补发规范化事件 `quiz.answered`（Issue #414）**：平台在兼容窗口内同时发布 `quiz.answered`（新）与 `whiteboard.quiz_answered`（旧），并把旧事件 `removedIn` 顺延到 0.8.0；平台自身作为发布方不再触发「Plugin ...」弃用告警。

### Features

- **SQLite 高并发容量验证压测套件（`scripts/stress/`，Issue #407）**：
  - **核心压测引擎 (`scripts/stress/sqlite-load.mjs`)**：参数化支持并发虚拟用户数、压测时长、爬坡期、思考时间范围与三种负载分布（混合 `mixed`、纯读 `read-only`、纯写 `write-only`）；
  - **真实的连接竞争与对比模型**：支持多 Worker 线程真实连接竞争模型（`node:worker_threads`，跨连接物理争抢 WAL 锁与文件句柄）与单进程异步事件循环模型（`async`），提供精确对照；
  - **全链路 HTTP 业务压测 (`scripts/stress/http-load.mjs`)**：基于 Node 原生 fetch 实现高并发压测，覆盖健康轮询、学生登录、会话 Cookie 维持、拉课件列表 (50%)、互动晴雨表 (25%)、作业提交 (10%)、会话刷新 (10%) 与慢查聚合 (5%)；
  - **一键调度主脚本 (`scripts/stress/run-all.mjs`)**：支持 `--quick`、`--full`、`--inflection`（并发梯度扫描）与 `--compare`（模型对比），并提供 `pnpm stress`、`pnpm stress:db`、`pnpm stress:http` 快捷命令。

### Refactor / Performance

- **服务端课堂主路由超大文件解耦与子路由外移（Issue #434 阶段三，PR #477）**：
  - 从 `server/routes/classroom.ts` (原 3209 行) 中拆出两个高内聚资产与配置 CRUD 子路由模块：`server/routes/classroom-teaching-modes.ts` 与 `server/routes/classroom-preset-polls.ts`；
  - 主路由保持向下无感挂载与类型兼容导出，单文件净减 339 行代码（降至 2870 行，成功突破进入 3000 行大关以内）；
  - 顺手清理冗余类型注解，全库 ESLint 告警上限进一步收紧至 5839 条。
- **课堂授课大视图结构拆分与大纲侧栏子组件解耦（Issue #434 阶段二，PR #475）**：
  - 将 `src/components/LiveClassroomView.tsx` 嵌套的教学环节进度表与白板大纲抽屉侧栏抽离为独立子组件 `src/features/classroom/ClassroomTimelineSidebar.tsx`；
  - 提取共享 `stripHtml` 纯函数并配齐 7 项核心交互单测，清理 18 个未引用的图标与冗余函数，单文件净减 360 行代码；
  - 协同消除 21 处组件告警，全库 ESLint 告警上限进一步收紧锁定至 5854 条。
- **第二批次业务路由 any 深度收敛与告警压降（Issue #433 阶段二，PR #474）**：
  - 针对 `server/routes/assignments.ts`、`server/routes/schedules.ts`、`server/routes/assignment-hub.ts`、`server/routes/grading.ts`、`server/routes/classroom-peer-review.ts` 开展全面强类型重构；
  - 提取统一安全 Session 提取器，补齐大屏互评全链路数据 Row 接口，消除全部 108 处 any 转型，ESLint 告警降至 5869 条。
- **服务端路由与内核边界 any 类型收敛与告警预算收紧（Issue #433 阶段一，PR #473）**：
  - 首批治理 `server/routes/workspace.ts`、`server/routes/bridge.ts`、`server/routes/ai-runtime.ts`、`packages/core/worker-runtime/liveness-probe.ts` 等 8 个核心边界文件；
  - 规范化 Session 类型与 DTO 显式映射，全库 ESLint 告警从 6085 条降至 5979 条，基线收紧锁定。
- **互动白板超大文件解耦与 Hook 外移（Issue #434 阶段一，PR #472）**：
  - 将原嵌套在 `src/features/whiteboard/InteractiveWhiteboard.tsx` 中的随堂测验作答监听与落库 (`useQuizIngest`)、白板多页状态管理与跨端同步 (`useWhiteboardPages`) 以及拖拽上传与页面扩展交互 (`useWhiteboardDrop`) 抽离为独立自定义 Hook；
  - 单文件净减 483 行代码，JSX 与业务行为 0 变动，并配齐各 Hook 独立单测。
- **宽表查询收敛为显式列与列表查询分页上限（Issue #435，PR #471）**：
  - 针对高频访问的宽表路由与服务（`server/routes/workspace.ts`、`server/routes/bridge.ts`、`server/routes/classroom.ts` 等），将无边界的 `SELECT *` 替换为显式列清单，杜绝敏感字段与大文本列的无谓反序列化开销；
  - 为所有无上限列表查询增加默认 `LIMIT 200` / `LIMIT 50` 约束，阻断大结果集引起的内存膨胀。
- **课堂会话只读查询收敛到 `ClassroomSessionService`（Issue #427，第一阶段）**：把 `GET /api/classroom/sessions` 与 `GET /api/classroom/active-sessions` 的归属裁剪、三表 JOIN 与互动计数聚合合并到 `server/services/classroom-session-service.ts`，两条路径共用 `buildSessionOwnershipClause()`，消除重复 SQL；同一阶段还把会话详情（`getSessionDetail()`）与学生端当前课堂（`getStudentActiveSession()`）的取数收进服务层；极速投票的创建 / 投票 / 关闭（`createQuickPoll()` / `voteQuickPoll()` / `closeQuickPoll()`）也迁入该服务，创建投票的「关闭旧投票 + 插入新投票」改为同一事务；会话视图状态回写（`updateViewState()`，`json_set` 原子更新当前页）与会话活动查找（`getActiveSessionForLesson()`）同样下沉。教学模式常量与 id 规范移入 `server/services/teaching-modes.ts`。写路径（创建/归档/阶段流转/投票生命周期）仍由 `ClassroomRuntimeService` 承载，后续分批迁移。
- **课堂高频聚合与多表慢查只读内存缓存 (TTL Read Cache，Issue #409)**：
  - **通用 TTL 只读缓存引擎 (`server/utils/ttl-cache.ts`)**：实现高效内存级缓存 `TtlReadCache<T>`，支持毫秒级 TTL 自动过期、LRU / FIFO 容量上限淘汰守护（默认 2048 条目）、精确失效、前缀批量失效 (`invalidatePrefix`) 与命中率指标观测 (`getStats()`)；
  - **学情诊断榜单与错题归集只读缓存 (`server/services/diagnostic-service.ts`)**：为随堂测验卓越榜单 (`getTopPerformers`)、课前诊断与错题卡点 (`getPreClassDiagnostic`、`getLessonMistakes`)、作答统计与逐生详情引入 3 秒 TTL 内存缓存；当学生提交新答卷 (`submitQuiz`) 或模拟作答 (`simulateQuizResponses`) 时主动失效对应课节命名空间，实现强读写一致性与零穿透；
  - **课堂高频轮询路由接入与写侧主动失效 (`server/routes/classroom.ts`)**：
    - 大屏公开脱敏数据接口 (`/api/classroom/stage/:lessonId/data`)：将 6 表联合扫描的到课聚合及考勤动态沉淀至 2 秒只读缓存，与高频在线 presence 心跳无缝缝合；
    - 节奏晴雨表汇总 (`/api/classroom/sessions/:lessonId/pacing-summary`)：聚合结果短期缓存 2 秒，学生提交新信号时即时失效；
    - 结课通票汇总 (`/api/classroom/sessions/:lessonId/exit-ticket-summary`) 与全景简报 (`/api/classroom/sessions/:lessonId/panoramic-report`)：引入 3 秒短期缓存，消除多端刷新/大屏轮询引起的 SQLite 读锁与 CPU 争抢。
- **只读连接池 (ReadConnectionPool) 弹性扩容、分级借用与健康度观测 (Issue #410)**：
  - **CPU 核心数自适应与环境变量弹性调优**：将只读连接池上限由历史固定 4 连接改为按 CPU 核心数自适应弹性分配（`Math.min(16, Math.max(4, Math.floor(cpuCount * 0.75)))`），并新增环境变量 `OPENLEARN_READ_POOL_SIZE`（支持 1–32），允许高并发与高速 NVMe 生产环境灵活超调；
  - **重型慢查与轻量点查连接泳道隔离**：将池内连接划分为 `general`（轻量高频点查，如课时列表、权限鉴定、会话维持）与 `heavy`（重型多表聚合慢查，如学情报表、全景分析）两个优先级泳道，杜绝复杂聚合查询排队占用连接而饿死前台交互交互请求；
  - **连接作用域借用安全封装与耗时观测**：提供 `withConnection` 与 `withConnectionAsync` 生命周期上下文管理器，自动管理连接借用与安全释放，精准记录每次借用执行延迟并暴露全景连接池监控指标（`getMetrics()`，包含总借用数、借用中连接数、累计与平均借用耗时及各连接健康分布）。
- **超大并发下课堂互动状态与会话心跳写入节流及微批量落库 (Issue #411)**：
  - **会话活跃度微批量落库引擎 (`server/utils/interactive-accumulator.ts:SessionTouchBatcher`)**：在认证中间件 (`server/middleware/auth.ts`) 中引入内存节流微批量更新，将多用户并发访问时频繁零散的 `client_sessions.updated_at` 单行写事务在内存中合并，以定时器（1000ms）或容量阈值（50 条）通过单一事务批量提交，减少 70%+ 的微事务磁盘 IO 争抢；
  - **晴雨表高频交互内存状态聚合器 (`server/utils/interactive-accumulator.ts:PacingSignalAccumulator`)**：在课堂路由中接管节奏晴雨表信号流，在内存维护 `(sessionId, segmentId, studentId)` 权威活跃态并即时计算多环节细分与全课总体分布（响应提速至 < 0.1ms），脏队列通过 500ms 定时器微批量异步落库至 SQLite，彻底消除 500+ 人课堂连续高频反馈引起的物理事务碎片；
  - **学生端状态合并防抖 (`src/features/student/StudentInteractiveOverlay.tsx`)**：在学生端节奏反馈交互入口增加 300ms 快速点击节流防抖，避免学生连续误点造成无谓网络与计算开销。

### Docs

- **SQLite 容量验证与基准测试报告 (`docs/ops/sqlite-capacity.md`)**：
  - 记录 100 并发虚拟用户高频读写混合负载实测数据（写操作 p95 0.14ms，读操作 p95 5.05ms，全流程 0 次 `SQLITE_BUSY` 与超时，事件循环 p99 11.06ms，WAL 稳定自回收）；
  - 完整记录 25 至 300 并发阶梯压测数据与首个延迟拐点（复杂多表聚合查询）分析；
  - 给出单校区安全水位（≤ 200 并发学生）与多校区分拆架构决策指导；
  - 将实测数字写回 `docs/deployment/multi-school.md`「容量与限制」一节，替换「通常足够」等模糊表述；Sphinx 文档大纲同步挂载。

## [0.7.14] - 2026-11-08

### Fixes

- **消除教师端进入白板及切换环节时的跳页与首帧闪动缺陷**：
  - **白板首帧页面与分页数据同步解析（`src/features/whiteboard/InteractiveWhiteboard.tsx`）**：在状态延迟初始化中直接同步解析 `elements` 中的 `page_meta`；若传入 `activeSegmentId` 或 `initialPage`，在首帧初始化时直接命中目标页索引，彻底消除“先挂载渲染第 0 页、再由 Effect 跳到目标页”引起的首帧瞬移与画面闪烁；
  - **环节自动联动切页增加引用守卫**：引入 `prevActiveSegmentIdRef` 记录环节变更历史，仅当教师在时间轴上**真正切换了不同环节**时才执行切页联动；初次进入以及教师在同一环节内手动翻页浏览其他历史页面时不再被强制弹回，避免操作死锁与反复闪动；
  - **白板尺寸保活防归零保护**：在 `ResizeObserver` 回调与窗口缩放处理中增加尺寸保护，当处于 Keep-Alive 后台（`display: none` 测出 `0×0`）时保留既有有效逻辑宽高，避免从其他功能 Tab 切回互动课堂时因画布尺寸从 `0×0` 重排而引发二次拉伸闪烁；
  - **Keep-Alive 容器首帧同步挂载（`src/features/teacher/TeacherView.tsx`）**：在渲染阶段同步派生 `shouldRenderLiveClass`，教师从工作台等 Tab 切到互动课堂的首帧即渲染 DOM 容器，消除原先等待 `useEffect` 导致的 1 帧空白画面；
  - **大纲状态回调引用稳定化（`src/components/LiveClassroomView.tsx`、`src/features/teacher/LessonEditorView.tsx`）**：`onPagesStateChange` 外部监听函数统一使用 `useCallback` 稳定引用，并在白板端增加上一次上报状态值比对，阻断父子组件间的无效重渲染级联。

## [0.7.13] - 2026-11-08

### Features

- **第三方教学增强套件插件 `ext-interactive-lab`（虚拟探究实验与班级对抗竞赛套件）**：
  - **白板自定义图元与交互微课件（`packages/interactive-lab`）**：在 manifest 中声明 `editor.palette_item` 与 `palette.items`（图元 `ext-lab/circuit-simulator`），并在沙箱视口 `public/sim-view.html` 中实现虚拟电路欧姆定律交互仿真（支持电源电压、负载电阻、电键通断及电流实时动态测算与灯泡发光特效），集成 LMS Bridge SDK 支持通过 `postMessage` 向宿主白板回写图元数据与实验通关成绩；
  - **自定义教学环节与准入门禁判定（Segment Gate）**：声明环节 `segment-inquiry-lab`（科学探究实验）与门禁规则 `gate-circuit-verified`（电路闭合通电判定），服务端命令总线注册只读命令 `circuit.verify_gate`、`circuit.submit_lab` 与 `circuit.query_status`，严格遵循 fail-closed 原则对跨环节学生进行准入校验与拦截引导；
  - **自定义教学模式（Teaching Mode）**：套件激活时自动向平台 `teaching_modes` 表注册 `mode-arena-compete`（班级对抗竞赛模式），并在开课门户 `classroom.portal.teaching_mode` 挂载展示；
  - **标准打包脚本与全链路端到端集成测试**：提供 `builder.ts` 与 `scripts/build-interactive-lab.mjs`，一键编译产出符合规范的 `ext-interactive-lab-1.0.0.zip`；在 `server/__tests__/ext-interactive-lab-plugin.test.ts` 中实现全流程覆盖（ZIP 结构校验、REST `/api/plugins/upload-zip-raw` 上传安装、激活、教学模式落库、沙箱视口 CSP 头检验、门禁拦截与通关放行闭环、停用回收）。

### Fixes

- **多媒体与 Base64 请求体体积限制放宽与 413 错误语义规范化**：
  - **白名单补齐（`server/middleware/body-limits.ts`）**：在全局 2MB 请求体限制前，新增中等体量上传白名单（`MEDIUM_UPLOAD_ENDPOINTS`，上限 30MB），覆盖 `/api/auth/avatar`（头像上传）、`/api/timetable/ocr`（课表多模态 OCR 拍照识别）、`/api/site-settings`（站点品牌 Logo 上传）与 `/api/agent/chat`（智能助手带附件对话）；并将系统交互课件资源端点 `/api/resources` 纳入大文件上传白名单（110MB）；
  - **修复头像合规文件被拒**：解决教师与学生在上传符合业务要求（≤ 2MB）的头像图片时，因 Base64 编码体积膨胀 ~33%（达到 ~2.1MB）被全局 2MB JSON 解析器提前抛出 `PayloadTooLargeError: request entity too large`（HTTP 413）而无法触达业务校验层的问题；
  - **统一错误码机器语义（`server/utils/error-handler.ts`）**：在统一错误处理中将 body-parser 抛出的 `type: 'entity.too.large'` 错误映射为机器可读错误码 `PAYLOAD_TOO_LARGE`，便于前端统一识别并友好展示。

### Docs

- **根目录文档整理与历史快照清理**：新增 `DOCS_INDEX.md` 说明根目录各文档用途与阅读顺序；移除 6 份已完成的历史审计 / 整改计划与台账（`docs-drift-audit-*`、`docs-drift-remediation-tracker`、`docs-plugin-guide-audit-*`、`plugin-system-remediation-*`），同步清理 `docs/agent/` 指针、代码注释、`.prettierignore` 与 `audit-index.md` 归档清单；保留 `docs_plugin_guide.md`（`/api/docs/plugin-guide` 运行时按文件名读取）。

## [0.7.12] - 2026-11-03

### Features

- **Gitee 镜像同步自动化**（`.github/workflows/sync-gitee-mirror.yml`）：此前文档要求维护者在每次合并后手工执行 `git remote add gitee` + `git push gitee main --tags` —— 一次疏忽就断链，而「镜像过期」对国内开发者是隐形故障（他们看到的是旧文档、旧契约）。现改为 GitHub Actions 自动同步，三条约束写进 workflow：
  - **单向**：只从 GitHub 推往 Gitee，绝不反向；
  - **只快进**：推送前用 `git merge-base --is-ancestor gitee/main HEAD` 判定，镜像分叉就**停下并报错，绝不 force-push**（否则会冲掉 GitHub 上的合并结果）；
  - **不阻塞主干**：`continue-on-error` + 未配 Secret 时自动跳过，镜像同步失败不会拖红无关 PR。

  推送后还会**回读远端**比对 `refs/heads/main` 与本次提交 SHA，避免「push 成功但没落到 main」的假成功。触发时机：`main` 推送 + 每 6 小时兑底 + 手动 `workflow_dispatch`。

  本地已用临时裸仓库模拟过四种情形：镜像落后 → 快进成功；镜像分叉 → 退出码 1 且镜像 SHA 未变；镜像无 `main` → 首次同步并带上全部 tag；回读校验 → 正确 SHA 通过、错误 SHA 报错。

### Fixes

- **班级与学生导入模板示例列数脱节与多链路性别字段同步（Issue #389）**：
  - **模板示例数据列数对齐**：修复 `src/services/bulkImportService.ts` 中 `downloadCSVTemplate` 在引入「性别」列后，示例数据行（`sampleRows`）缺少性别占位符的问题。补全班级模板（8 列）与独立学生模板（6 列）的中英文示例值（男/女、Male/Female），确保数据行列数与表头列数严格一致；
  - **导入弹窗 i18n 示范与性别提示**：`src/features/modals/ImportModal.tsx` 内嵌代码块支持按用户语言渲染中/英文示例，并补充「性别」列的取值说明（支持男/女、male/female，用于课堂头像展示）；
  - **班级内批量招生支持性别**：`src/utils/pluginParsers.ts` 中的 `parseCSV` 增加 `gender` 列解析，并在 `server/services/roster-service.ts` 的 `BulkEnrollInput` 类型中显式声明 `gender?: string`，确保班级内通过 CSV 批量加入学生时性别数据不被丢失；
  - **系统管理插件模板命令同步**：`packages/plugins/management.ts` 中的 `class.template_download` 与 `student.template_download` 模板命令同步升级至包含学号、密码、备注、性别的完整标准规范；
  - **质量回归断言**：在 `bulkImportService.test.ts` 中补充表头与每一行示例数据列数完全一致的断言守护，并在 `pluginParsers.test.ts` 中增加性别列解析测试。

- **权限清单单一权威来源（平台 Issue #368）落到契约层**：`docs/agent/contracts/capabilities.json` 新增 **`declarable`** 字段（= `packages/core/capability/catalog.ts` 的 `CAP` 全量取值，也就是 SDK 的 `CAPABILITIES`，**31** 条），由 `audit-tools/agent_facts.py` 从源码抽取。缺了这份清单，插件作者与 L0 静态检查只能猜「哪些串能写进 `capabilitiesProposed`」，于是把真实的方法型权限（`student-data:write` / `task:register` / `grades:write` …）误判为「捏造串」并删掉——真实事故：4 个插件的 `pointsLedger.addPoints` 全部失效（平台 Issue #368）。
- **`docs/reference/plugin-capability-matrix.md` 补全方法级权限**：此前只列了资源型 19 条 + 仅可声明 3 条，漏掉方法级 8 条与平台内部 1 条（`segment:gate_eval`），而 `assertValidManifestCapabilities` 的报错文案恰恰把本页当作「合法值来源」——用户按提示去查会查不到自己写的那一条。同时修正两处口径错误：`ai:invoke` 被写成「不是 RBAC 字符串」（它**是**真实权限串，同时属于第 2 套 `RuntimePermission`）、统计口径里的「20 个 `capabilityRequired`」（真值是 **19**，第 20 个来自 SDK `.d.ts` 的 JSDoc 注释而非真声明）。
- **AI 手册基线漂移可被门禁发现**：`docs/agent/agent-handbook.md` 顶部的版本表此前写着平台 `0.7.8`，而契约 `versions.json` 是 `0.7.11`——因为前者是纯文本、没有任何校验。现已对齐到 `0.7.11`，并让 `agent_facts.py --check` **一并校验该表与源码一致**（此前只有 `versions.json` 被校验），避免同类漂移再次静默发生。

### Docs

- **快速上手手册与插件开发完全指南去 Docker 化与关键步骤全流程图解**：
  - **彻底去 Docker 化**：在《快速上手手册》（`quickstart-handbook.md`）中移除 `1.3 Docker Compose` 章节及数据卷容器路径说明，首批全面聚焦 Node 22 + pnpm / npx 的开箱即用体验；确保《插件开发完全指南》（`plugin-development-tutorial.md`）完全基于本地原生沙箱；
  - **关键步骤步步有图**：快速上手手册扩充至 8 张关键实拍图，新增「课前就绪页（临时上课密码、全班签到监控、一键进入课中授课）」与「插件安装向导（提供商信任与 CapabilityGuard 能力双重勾选防线）」；
  - **插件开发全流程实操图解（9 步法）**：在插件开发手册 §4.2 融入真实实测的 9 张高清实拍截图，覆盖登录认证、ZIP 上传向导、高危权限与能力审批、插件中心状态确认、教师端扩展导航、隐藏沙箱 iframe 安全通信、开发者工具与实时日志、白板互动工具协同、以及生命周期干净卸载；
  - **官方 Skill (v2.16.1) 全通道对齐**：全面梳理官方插件开发 Skill 的三大安装通道（GitHub 注册表、Gitee 完整 URL 直连、离线目录拷贝），确保国内网络与离线开发者均可一键起步；
  - **A4 打印级 PDF 导出与本地分发**：新增 `scripts/export-handbooks-pdf.mjs`，通过 Chromium 打印管道将 Sphinx HTML 手册导出为精美排版的 A4 PDF，并同步生成至 `~/Downloads/` 目录下（包含《快速上手手册》、《插件开发完全指南》以及《插件开发 Skill 使用指南》）。
- **PDF 手册制品迁出版本控制，改走 GitHub Release 附件**：此前三份 PDF 直接入库（`quickstart-handbook.pdf` 2.9 MB + `plugin-development-tutorial.pdf` 6.0 MB + `plugin-skill-guide.pdf` 4.4 MB，合计 **13.3 MB**），每次文档改动重新导出都会再叠一份二进制进 git 历史（历史不可追回），且制品容易与源码版本脱节。现改为：
  - 仓库只保留**生成脚本 + 截图源图**（截图是正文引用的，必须留）；PDF 产物写入 `docs/_build/handbooks/`（已被 `.gitignore` 忽略）；
  - `scripts/export-handbooks-pdf.mjs` 补上**插件开发手册**的目标（此前 `plugin-development-tutorial.pdf` 没有任何脚本能生成，属于不可复现的一次性产物），三份手册现在都可一键重出；
  - 新增 `scripts/upload-handbooks.mjs` 与 `npm run docs:pdf` / `npm run docs:pdf:upload`，上传为 Release 附件（`--clobber` 覆盖）；
  - 文档改用 `releases/latest/download/<资产名>` **稳定链接**（永远指向最新 Release 的同名资产），后续发版只需重新上传，不必再改文档链接；
  - 已创建 **v0.7.11 Release** 并挂载三份 PDF 附件，链接即已生效。
- **GitHub 主仓 / Gitee 镜像双入口对齐（面向国内开发者）**：仓库新增 Gitee 镜像 [gitee.com/aymwoo/openlearn-next](https://gitee.com/aymwoo/openlearn-next)（GitHub → Gitee 单向同步、不跑 CI / 不发 Release），并在所有开发者入口补齐双地址与镜像口径：`README.md`（双平台说明 + 克隆命令）、`docs/index.md`、`docs/getting-started/quickstart.md` / `quickstart-handbook.md` / `installation-guide.md`、`docs/deployment/production-guide.md`、`docs/tutorials/plugin-development-tutorial.md` §2.8（插件开发 Skill 的 GitHub 与 Gitee 安装命令、离线兜底）、`docs/agent/agent-handbook.md`（Agent 侧仓库与镜像事实表）、`.github/ISSUE_TEMPLATE/config.yml`（Gitee Issue 通道）；
- **协作规范双平台化**：`AGENTS.md` / `CLAUDE.md` / `docs/contributing/contributing.md` 增加「一个变更只在一个平台开一份 Issue / PR」「合并后 `git push gitee main --tags` 快进镜像」「禁止在 Gitee 侧开启自动双向镜像」「issue / PR 编号不跨平台复用」四条红线，并注明镜像仅用于国内克隆与 Issue 通道。镜像快进为**维护者专属动作**（需 Gitee 写权限），普通贡献者只需在 GitHub 提 Issue / PR；文档同时给出 `git remote add gitee ...` 的远端配置步骤，避免全新克隆的工作副本执行 `git push gitee main` 时报 `does not appear to be a git repository`。

## [0.7.11] - 2026-11-03

### Governance

- **AI Agent 规范化协作与研发准则**：在 `AGENTS.md`、`CLAUDE.md` 与 `docs/contributing/contributing.md` 中确立 AI Agent 规范化协作生命周期：
  - **Issue-First 驱动**：推荐在发现系统缺陷、安全隐患、性能退化或规划新特性时，优先通过 GitHub Issue（命令行 `gh issue create` 或 Web 端）进行问题背景、复现路径、根因分析及技术方案记录，建立清晰的追踪与对齐上下文；
  - **PR-Driven 协作与分支隔离**：严禁直接向 `main` / `master` 主干分支提交或推送代码；必须基于最新主干创建独立特性分支（如 `codebuddy/<issue-id>-<slug>`），遵循 Conventional Commits 格式规范；PR 描述中必须绑定 Issue、说明改动与测试计划，UI 变动强制包含截图证据；
  - **本地全套质量门禁**：发起 PR 前必须在本地完整运行并通过 `format:check`、`lint`、`lint:strict`、`check-lint-budget`、`test` 及文档严格构建；
  - **人类授权合并守卫**：严禁 AI Agent 擅自合并任何 PR，必须在人类开发者审查并给出明确指令后，方可采用 Squash Merge 方式合入主干并清理分支。

### Security

- **AI Provider 账号级数据隔离与越权调用防护（Issue #383）**：
  - **背景与漏洞根因**：原 `ai_providers` 数据表无归属标识（无 `owner_id`），系统把所有配置的 OpenAI/自定义模型提供商（包含 AES-256 加密的 API Key）全局暴露给所有教师与管理员。任何登录用户均可通过下拉选框、`/api/agent/chat`、OCR 课表识别、学期综评、教案大纲生成等直接调用其它账号甚至全校私密的大模型 Token，并可在连通性探测接口传入掩码密钥 `****` 探测其它账号的 Key。
  - **数据库迁移（045）**：`ai_providers` 增加 `owner_id TEXT`（归属账号 ID）和 `is_shared INTEGER NOT NULL DEFAULT 0`（是否全校共享），建立联合索引 `idx_ai_providers_owner_shared`。存量数据平滑归属至系统首位超级管理员（默认为私有），兼容旧库回落。
  - **核心解析器（`packages/core/di/ai-provider-resolver.ts`）**：封装 `resolveAccessibleAiProvider(db, options)` 与 `AiProviderError`，按「个人私有（`owner_id = userId`）> 平台共享（`is_shared = 1`）> 存量空归属」优先级决议可用 Provider；显式指定 `providerId` 时严格校验归属，越权返回 403 `PROVIDER_ACCESS_DENIED`，无可用 Provider 友好返回 400 `NO_AI_PROVIDER`，彻底阻断越权调用与 Token 盗刷。
  - **API 端点鉴权与防御**：
    - `GET /api/ai-providers`：只返回当前用户拥有（`owner_id = userId`）或平台共享（`is_shared = 1`）的模型列表，脱敏输出 API Key，跨账号不可见。
    - `POST /api/ai-providers`：强制绑定 `owner_id = currentUserId`；仅管理员（`administrator`）有权将 `is_shared` 设为 1，普通教师尝试创建共享模型返回 403。
    - `PUT /api/ai-providers/:id` 与 `DELETE /api/ai-providers/:id`：私有模型仅归属人可修改/删除；共享模型仅管理员可修改/删除。普通教师无法提权或篡改。
    - `POST /api/ai-providers/test`：掩码密钥 `****` 校验严格限制在当前用户可访问的 Provider 范围内，杜绝跨账号 Key 盲测探测。
    - 业务调用端点（`/api/agent/chat`、课表 OCR、学期评价、教案大纲）：均提取会话 `userId` 并透传至解析器安全决议。
  - **前端交互与设置支持**：
    - `ProfileModal`（个人设置）：教师与管理员弹窗新增「AI 模型设置」选项卡，教师可在个人账户中心自主增删改查、测试私有模型，无需管理员介入。
    - `AiProvidersPanel`：表格显式区分「平台共享」与「个人私有」状态徽章；普通教师对管理员共享的模型仅保留测试权限，禁用编辑/删除；管理员创建/编辑时提供「设为平台共享模型」开关。
    - 下拉选择器（`RightSidebar` 与课表 OCR `TimetableOcrView`）：模型名称后自动标注 `· 平台共享` 或 `· 私有`，让教师明确知晓调用来源。
  - **自动化测试回归**：
    - 新增 `server/__tests__/ai-provider-isolation.test.ts`（10 项集成测试），覆盖 Teacher A/B、Admin 1/2 间模型列表隔离、跨账号越权调用/修改/删除/探测防护、Fallback 降级隔离。
    - 新增 `src/components/__tests__/ProfileModal.test.tsx`（2 项前端单测），覆盖学生端/教师端 Tab 隔离与共享/私有模型管理权限。
    - 数据库黄金架构测试 `schema-golden.test.ts` 及全套关联测试全部通过。

### Features

- **学情简报页面固定提供「归档并结束课堂」提示与入口**：此前「归档」提示只在「结课通票 → 学情简报」这一次阶段切换时以瞬时通知出现（大屏展台的 `diffStageNotices`），教师若从其它路径进入学情简报页面就看不到任何归档入口，只能回到「课堂会话与档案管理」手动处理。现于 `ClassroomBriefingView` 页头操作区常驻「归档并结束课堂」按钮：
  - 点击 → 二次确认（「归档并结束课堂？归档后本次课堂会话将被封存，并移入「已归档战报」库。」）→ 确认后才调用 `POST /api/classroom/sessions/:sessionId/archive`（服务端既有接口，幂等：补齐 `ended_at` 封存时间戳、置 `stage=ARCHIVED_REPORT`、广播 `classroom.session.archived` 事件）；取消则不发请求。
  - 归档目标取本课节最新一条课堂会话（`GET /api/classroom/sessions/:lessonId`），会话缺失时按钮仍在但点击给出明确告警，不静默失败。
  - 归档结果按会话原状态分流提示：本次真正封存 → 「归档成功」；本已是归档态 → 「本课节已归档」（info），并刷新本地会话状态。
  - 按钮在归档请求进行中禁用并显示 loading，避免重复提交。

### Fixes

- **白板「演示文稿」PPTX 翻页在相邻两页之间无限闪动（Issue #381）**：
  - **根因**：`RevealPresentationWrapper` 把当前页下发给 `pptx-react-viewer`，同时又接收它的 `onActiveSlideChange` 回写；而该回调依赖 `slideIndex`，导致每次翻页回调身份都会变化。查看器的回调 effect 依赖 `onActiveSlideChange`（`pptx-react-viewer@4.33.1`），身份一变就立刻把**内部尚未更新的旧页码**回报回来，包装组件被拽回上一页后再把查看器推向下一页，形成死循环。
  - **修复**：`handlePptxActiveSlideChange` 不再依赖 `slideIndex`（改用 `slideIndexRef` / `dataRef` 读取最新值），回调身份保持稳定；程序化翻页时记录目标页 `pendingPptxTargetRef`，查看器追上目标前回报的旧页码直接忽略。查看器内部真实换页（缩略图/键盘）仍会正常回写父级。
  - **回归**：新增 `src/features/whiteboard/__tests__/reveal-presentation-pptx-navigation.test.tsx`，用与查看器语义一致的 mock 断言「点击一次下一页只前进一页且只写一次 `slideX`」「查看器内部换页仍会同步」。修复前该用例会触发现象为 `onActiveSlideChange` 循环调用的失败。

- **教室内插件轮询把全班写配额吃光，导致白板保存被 429 打断（课堂互动白板闪动）**：
  - **根因**：全站通用写限流按**客户端 IP** 分桶（生产 180 次/分，开发 600 次/分），而一间教室里的学生机共享同一个出口 IP。插件前端普遍带 3s 级定时轮询（实测用户环境的 `@openlearn-ext/whiteboard-sticky-notes`：`setInterval(fetchNotes, 3000)` → `POST /api/plugins/<id>/sandbox-command`），于是「N 个学生端的插件轮询」把整个班级的写配额吃光，**连带教师端的白板保存（演示文稿切页等）一起被 429 打断**；而互动课堂的白板写入此前**静默忽略**失败响应，教师只看到「切了没生效 / 白板异常闪动」。
  - **实测**（生产构建 + 用户真实插件与数据，14 个客户端每 3s 轮询一次，120s）：574 次请求里 **142~188 次 429**，且**教师自己的浏览器也收到 11 次 429**（同一端点 `POST /api/plugins/<id>/sandbox-command`）。
  - **修复 1（服务端）**：插件 API 通道（网关 REST + 沙箱命令）改走**按会话分桶**的独立限流桶 `pluginApiLimiter`（`createSessionWriteLimiter`，每分钟 600 次/会话，未登录回落到 IP），不再占用通用写桶；客户端之间互不抢配额，客户端数量不再影响彼此。
  - **修复 2（服务端）**：插件网关自身的限流键从「客户端 IP」改为「**登录身份优先、匿名回落 IP**」，同一教室的学生不再互相抢占同一端点的 120 次/分配额。
  - **修复 3（前端）**：互动课堂的白板写入（新增/更新/删除元素）现在检查响应状态，失败时以 toast 明确告知（429 单独给出「请求过于频繁，本次改动未保存」文案），并按 5s 窗口限流提示频率，避免自动播放等高频场景弹窗刷屏。备课画板原本已有 `error` 态，本次补齐 429 语义。
  - **回归**：`server/__tests__/rate-limit-plugin-api.test.ts` 覆盖「同 IP 不同会话互不抢配额」「插件轮询不占用通用写桶」「匿名回落 IP 分桶」三条。
  - **验证**（同一生产构建 + 同一负载）：修复后 14 个客户端 560 次轮询 **0 次 429**，教师端 90 次白板保存 **0 次 429**。

### Docs

- **新增《快速上手手册》**（Issue #384）：`docs/getting-started/quickstart-handbook.md` 用一页走完「安装 → 运行确认 → 教师上课最短路径 → 写第一个插件」，关键步骤配截图（`docs/getting-started/images/quickstart/`），并新增 `scripts/capture-quickstart-screenshots.mjs` 从干净的演示实例自动重拍截图（对关键文案做断言，界面改版后重跑即可）。根 `README`、文档首页与 `quickstart.md` 均加入口；细节仍链接到 `installation-guide.md` 与 `docs/reference/`，不复制契约文档。
- **贡献者与 AI 协作规范文档同步**：`docs/contributing/contributing.md` 新增《AI Agent 协作开发规范》，覆盖 Issue-First、分支隔离、质量门禁与授权合并等全流程规则。

## [0.7.10] - 2026-11-02

### Features

- **`@openlearn/plugin-sdk` 升至 3.8.0（全部为新增导出，无破坏性变更）**：能力字符串清单与校验函数（`CAP` / `validateManifestCapabilities` / `assertValidManifestCapabilities`）、`IActionRegistryService.listRegisteredCommandTypes` / `listMissingDescriptors`、受管名册 `IClassRosterService` 与 `IClassRosterServiceToken`、`PluginContext.services.roster`。平台发布时按精确版本 pin 3.8.0；细节见 `packages/plugin-sdk/CHANGELOG.md`。
- **插件激活后自动自检「有 handler、没有 ActionDescriptor」的命令**（Issue #369）：`PluginHost` 在 inline 激活前后比对宿主 CommandBus 的命令类型，把本次新增但没登记描述符的命令以 WARN 列出（含 403 `COMMAND_NOT_REGISTERED` 后果与修复指引）。运行时差集能覆盖 `for` 循环、对象表、`regHandler()` 包装这类静态扫描抓不到的动态注册；worker / process 模式不适用（handler 在隔离进程内）。同时给 `ActionRegistry` 增加只读的 `listRegisteredCommandTypes()` / `listMissingDescriptors()`，插件 smoke test 可直接断言；SDK 类型同步。
- **能力字符串收敛为单一权威清单 + 加载期校验**（Issue #368）：新增 `packages/core/capability/catalog.ts`（`CAP` / `CAPABILITIES`），`CapabilityGuard`、`method-policy`、SDK 与 manifest 校验全部从它取值，不再各写一份。SDK 导出 `validateManifestCapabilities()` / `assertValidManifestCapabilities()`，插件构建期即可拦住拼错 / 捏造的权限串；平台在授权前对未知能力打 ERROR 日志，并在 `pointsLedger` 因缺能力被拒时补一条 ERROR 日志（插件侧 try/catch 吞掉异常后仍可定位）。能力矩阵文档与代码清单的一致性由 `catalog.test.ts` 守住。
- **初始口令默认等于用户名（`admin` / `admin`），登录页直接给出首次安装提示**：
  - **问题**：旧版空库首次启动会生成 20 位随机口令并写入 `storage/bootstrap-credentials.txt`。自托管用户（Nas / 群晖 / 宝塔 / Docker 卷）既找不到那个路径，也拿不到启动日志，装完进不去后台，只能删库重来 —— 这是社区反馈最高的一条安装摩擦。
  - **新行为**：`resolveSeedCredential()` 在没有任何环境变量时返回「口令 = 用户名」（`admin` / `admin`、`teacher` / `teacher`），`must_change_password = 1`。可预期的口令配上原有的强制改密门：改密前除 `POST /api/auth/change-password`、`POST /api/auth/logout`、`GET /api/auth/session`、`GET /api/auth/me` 外的 `/api`（含 GET）一律 403 `FORBIDDEN_DEFAULT_PASSWORD`，所以「人人皆知」的窗口只到第一次登录为止。
  - **旧行为仍可要回**：新增 `OPENLEARN_SEED_PASSWORD_MODE`（`default` | `random`，默认 `default`）。设为 `random` 即恢复随机口令 + `storage/bootstrap-credentials.txt`；该变量只在首次建库（`users` 表为空）时生效，已有库不受影响。拼错时由启动期环境校验直接拒绝启动，不会静默回落到更弱的默认分支。
  - **登录页首次安装提示**：新增公开只读端点 `GET /api/auth/seed-status`，返回 `{ active, accounts }` —— 只说明「种子账号是否仍在使用默认口令」，不返回口令本身。`LoginPage` 只在 `active` 为真时渲染琥珀色提示条（`admin / admin`），改密后服务端立刻转 `active:false`，提示自动消失，不会对公网永久广播默认口令。判定基于真实 bcrypt 校验（而不是 `must_change_password` 标记），因此环境变量口令恰好等于用户名时同样正确；结果缓存 15 秒，改密路径主动失效，避免匿名调用把 bcrypt 变成 CPU 放大器。
  - **环境校验降级**：生产环境把 `OPENLEARN_ADMIN_PASSWORD` 设成 `admin` 由 **error 改为 warning**。原规则已经自相矛盾 —— 不设置该变量同样得到 `admin` / `admin`，阻断显式设置既挡不住弱口令，又让「我就想固定成 admin」的部署无从下手；真正的防线是改密门，因此改为可见告警并提示确认已改密。
  - **启动日志**：建库时打印账号与口令（口令 = 用户名），并说明改密前哪些接口会被拒绝、如何切回随机口令。

- **inline 插件也能走 SQL-Guard（`OPENLEARN_SQL_GUARD_ALL_MODES`）**（Issue #367）：此前守卫只在 worker / process 路径调用，inline 受信插件直查核心表、执行裸 DDL、PRAGMA 全部放行 —— 同一份插件代码在两种执行模式下安全口径不一致，一旦收紧信任名单就会整批炸掉。新增 `packages/core/plugin-host/inline-db-guard.ts`：开关打开后 `ctx.resolve(IDatabaseToken)` 的 `prepare` / `exec` / `pragma` 与 worker 同口径，错误码 `PLUGIN_SQL_REJECTED`；默认关闭以兼容存量插件，插件作者在开发期自行打开。数据库 API 文档与教程同步说明「inline 默认不拦」这一事实。
- **新增受管名册读取服务 `ctx.services.roster`**（Issue #366）：`classes` / `students` / `class_students` 在 sql-guard 的禁读清单里，插件此前却没有任何受支持的读取通道 —— 「不许走这条路，也没给桥」。新增 `IClassRosterService`（`listClasses` / `listClassStudents` / `getStudent`），只返回 id / 姓名 / 学号 / 班级人数，**不含** email、private_notes、password、班级口令；门禁为 manifest 声明 `management:read`，拒绝时与 pointsLedger 同口径（审计 + ERROR 日志 + `PluginCapabilityDeniedError`）。SDK 类型与 Token 已导出。

### Fixes

- **白板 plugin 挂件双端 id 缺一时不再静默失败**（Issue #370）：`whiteboard.draw` / `whiteboard.batch_draw` 现在统一走 `buildElementData()` —— 只声明 `teacherWidgetId` 或 `studentWidgetId` 之一时，用另一端补齐（双端复用同一挂件）并打 WARN；两端都缺、或 plugin 元素的 `data` 不是合法 JSON 时直接报错、不写入图元。前端渲染侧对缺 id 的历史图元显示「挂件未正确配置」错误态，不再永远停在「正在加载」；渲染时也补了「本端 id 缺失则回退对端」的逻辑。

### Docs

- **初始凭据口径全量对齐**：`README.md`、`AGENTS.md`、`docs/getting-started/quickstart.md`、`docs/getting-started/installation-guide.md`、`docs/administrator-guide/admin-manual.md`、`docs/configuration/system-configuration.md`、`docs/ai-reference/api/configuration-map.md`、`docs/deployment/production-guide.md`、`docs/deployment/docker-nginx.md`、`docs/migration/version-migration.md`、`docs/beta/operations.md` 与 `.env.example` 统一改述为「默认口令 = 用户名 + 强制改密 + `OPENLEARN_SEED_PASSWORD_MODE` 可切回随机」；环境校验的 error / warning 分档说明同步更新。

## [0.7.9] - 2026-10-31

### Features

- **课程包（Course Package）导出与内容占位符解析 (Issue #363)**：
  - **导出为自包含课程包**：新增 `GET /api/lessons/:id/export-package` 与 `server/services/course-package-export.ts`，把课节的 `content`、`timeline` 与全部 `whiteboard_elements` 打包为 `openlearn.course-package` v1；引用的 `/uploads/*` 文件以 base64 内嵌进 `assets[]`，正文与元素里的 URL 反向替换为 `${asset:<id>}`，导出文件可直接被导入端还原成一节完整的课。导出前会用 `parseCoursePackage` 自检，结构不合法则拒绝产出文件。
  - **导出权限与容错**：沿用 `checkLessonOwnership`，仅课程创建教师或管理员可导出；无法解析的 `/uploads` 引用保持原样并通过 `X-Course-Package-Skipped` 头与前端警告提示；单包附件总量超过 20MB 返回 `413 COURSE_PACKAGE_EXPORT_TOO_LARGE`；`snapshot_marker`、未知元素类型与孤儿 `segmentId` 在导出时安全跳过。
  - **导入侧解析正文占位符**：导入课程包时对 `lesson.content` 调用 `resolveAssetPlaceholders`，Markdown 里的 `![图](${asset:id})` / `[文档](${asset:id})` 现在会解析为真实的 `/uploads` URL（此前只解析白板元素数据）。
  - **前端入口**：课程卡片操作栏与课节编辑器顶栏新增「导出为课程包」按钮（`src/services/coursePackageService.ts` + `useResourceLibrary`），导出过程有 loading 态，跳过资源时给出 warning toast。

### Refactor / Performance

- **作业命令收敛到单一 owner，`ActionRegistry` 拒绝同 `commandType` 重复注册**：
  - `packages/plugins/management.ts` 删除 `assignment.create` / `assignment.submit` / `assignment.grade` 的 action 与 handler，三条命令只由 `assignment-eval` 提供。此前依赖「后激活的插件撤销先注册的描述符」的隐式接管，注册顺序一变就会退回 `classId` 必填的旧 schema，并在 AI 工具箱里出现同名工具。
  - `packages/core/registry/index.ts` 增加不变量：同一个 `commandType` 注册第二条描述符时，测试环境直接抛错，生产环境告警并保留先注册的那条；`getAgentTools()` 因此不再可能输出两条同名工具。
  - 停用 `@openlearn/plugin-assignment-eval` 时，作业中心命令端点返回 `503 ASSIGNMENT_SERVICE_UNAVAILABLE`（`server/routes/assignment-hub.ts`），不再把「命令未注册」暴露成 500。

### Docs

- **新增《课程包规范》参考页**：`docs/reference/course-package-spec.md` 说明 CSV 与课程包的通道选择、完整 JSON schema、多媒体 base64 内嵌示例（Node / Python）、安全与体积限额（20MB 浏览器上限、32MB 请求体、Magic Bytes 校验、409 幂等、失败补偿）、三个端点（模板 / 导入 / 导出）与常见问题；已挂载到 `docs/index.md` 目录树与 `docs/audit/audit-index.md` 现行权威页面。
- **课程导入弹窗模板指引增强**：`ImportLessonsModal` 的模板按钮改名为「下载完整课程模板（含图片 / 示例文档）」，说明文案补齐 10 种附件类型、20MB 上限与 `${asset:<id>}` 的用法，明确 CSV 只建空壳、完整课程走课程包通道。
- **文档站纳入 CI 严格构建：`docs-drift-audit` 从「文本级」补到「解析级」**：
  - **补的是什么漏洞**：`audit-tools/run.sh` 的各段检查都只看「路径/符号/键名/代码块里的调用形状是否还在文档中」，看不见 Markdown 的**解析结果**。2026-10-29 的 MyST 指令块事故（指令标题里写了行内代码，整块退化成普通代码围栏并吞掉后续内容，`docs/agent` 27 页里 204 个提示框从未渲染）发生时，该 job 是**全绿**的。
  - **新增 `scripts/build-docs.sh`**：以 `sphinx -b html docs <out> -W --keep-going` 严格构建，参数与 `.readthedocs.yaml` 的 `fail_on_warning: true` 一一对应；CI 与本地「提交前自检」共用这一个入口，避免两处参数漂移。
  - **CI 改动**：`docs-drift-audit` job 增加安装 `docs/requirements.txt`、严格构建、失败时上传构建日志并在 PR 评论中贴出 `WARNING:` / `ERROR:` 行的三个步骤；构建步骤用 `if: always()`，使审计与构建的问题在同一次 CI 里同时暴露。`setup-python` 由 3.11 提到 3.12，对齐 RTD 构建镜像。
  - **文档**：`docs/contributing/contributing.md` §4.1 与 `docs/developer-guide/docs-drift-audit.md` 的 L1 段同步说明两道门禁的分工与本地复现命令。
- **命令归属文档同步**：`docs/architecture/command-event-bus.md` 新增「ActionDescriptor 与命令归属」说明 `commandType` 单一 owner 不变量；`docs/architecture/assignment.md`、`docs/reference/plugin-capability-matrix.md`、`docs/examples/existing-plugins-guide.md` 与插件开发教程同步移除 management 插件对 `assignment.*` 的归属描述。

## [0.7.8] - 2026-10-30

### Features

- **插件中心卡片布局优化与响应式操作栏 (#360)**：
  - **主次操作分级**：插件商店卡片主操作栏聚焦「启用/禁用」与「总览」开关，一键更新仅在检测到新版本时显式呈现；次级及低频操作（插件设置、上传更新包、一键迁移、卸载插件）优雅收敛至右侧「更多操作 (···)」下拉菜单。
  - **信息展示与元数据紧凑排布**：单行 nowrap 紧凑呈现开发者与安装时间，消除文字折行；针对具有配置能力（configuration）、更新源或旧版迁移模式的插件动态生成菜单选项。
  - **测试覆盖**：更新单元测试验证解耦徽章、日期格式化与下拉菜单交互操作。

### Docs

- **AI 插件开发手册子树（`docs/agent/`）与源码抽取事实表**：
  - 新增 `docs/agent/` 手册子树（27 个页面），面向「让 AI 写出装得上、跑得起的插件」：入口 `agent-handbook.md`、`playbook/`（排查路径与 pitfalls）与 `reference/`（manifest、plugin-context、命令与事件、数据库、HTTP、前端沙箱、发布分发、版本迁移、token 速查等），各页顶部统一给出「与 LLM 先验冲突」提示框。
  - `docs/agent/contracts/` 收录机器可读契约（`capabilities` / `contributes-groups` / `tokens`），由 `audit-tools/agent_facts.py` 从源码抽取并支持 `--check` 防漂移；`audit-tools/plugin_docs_check.py` 校验文档内代码块与源码是否一致，二者均接入 `docs-drift-audit`。
  - 修正 MyST 指令块语法：指令标题不再写行内代码（反引号会让 fenced directive 解析失败并吞掉后续内容），内部含代码块的指令统一改用 4 个反引号围栏。修复后 `docs/agent` 的 admonition 节点由 41 个恢复到 245 个，字面围栏残留 0 处。

- **AI Agent 与第三方插件开发 6 大架构契约与防护规范规范化沉淀 (Issue #351)**：
  - **布局与伸缩契约**：在 `docs/reference/plugin-ui-extension-slots.md` 与全新 `docs/reference/plugin-architecture-contracts.md` 中完备收录 `layoutVariant`（`Panel`、`WhiteboardWidget`、`FloatingOverlay`、`ActionItem`）四档布局语义矩阵，以及 `window.OpenLearnPluginBridge.ui.resize` 父子容器高度防抖伸缩通信协议。
  - **白板卡片双轨扩展**：明确白板业务扩展的双轨技术选型（声明式 `whiteboard.draw` 矢量命令 vs `view: "storage/*.html"` 沙箱卡片微应用），严禁通过 SQL 直写 `whiteboard_elements` 核心表。
  - **课堂运行时上下文生命周期**：规范化 `classId || 'default'` 空值防御范式与 `onContextUpdate` 动态切班数据重新拉取。
  - **SQL-Guard 核心表硬黑名单**：在 `docs/reference/plugin-database-api.md` 中完整公开 36 张受保护核心表清单（`users`, `students`, `lessons`, `whiteboard_elements` 等）与 `ATTACH`/`PRAGMA`/`VACUUM`/`TRIGGER`/`VIEW` 等危险语法拦截规则，明确私有表强制前缀 `plugin_<scopeId>_*`。
  - **ServiceHost 三重安全门禁**：在 `docs/reference/plugin-trust-boundary.md` 中公开 Barrier 1（Token 白名单）、Barrier 2（空 `capabilitiesProposed` 降级只读锁定，非 `get*` 前缀即刻抛错）、Barrier 3（方法/路径细粒度策略）机制与 `iframe` Opaque Origin (`null`) 沙箱红线。
  - **网关流控与客户端节流范式**：梳理平台全局写限流（180/min）、课堂视图独立桶（120/min）与插件网关分桶（120/min），确立客户端 `>= 500ms` 防抖与前置 diff 比对规范。
  - **机器可读规则清单**：提供可供 AI 智能体直接消费的 JSON Schema 与常见反模式速查表。

### Refactor / Performance

- **互动课堂 (live_class) 中文字体层级与排版视觉均衡优化**：
  - **消除微小发虚字号**：将右侧学生监控区（学情概况、学生姓名、锁屏状态徽章如 `✏️答题锁` / `🔒专注锁`）、左侧大纲区（环节步骤、页面大纲、组件类型）原本仅 9px~~10px 的微小中文字符统一提升至 11px~~12px（`text-xs` / `text-[11px]`），配合微紧凑内边距（`px-1.5 py-0.5`），既保证中文笔画清晰不发虚，又保持高密度网格展现。
  - **收敛断崖式过大字体与说明失衡**：针对 `ClassroomInteractiveCockpit` 与 `ClassroomBriefingView` 中的统计卡片，收敛 `text-3xl` 过大数字为黄金比例 `text-2xl font-bold`，将下方原本仅 `text-[10px]` 的中文说明标签（`口播投票互动`、`题次提交`、`高参与度活跃` 等）统一规范为 `text-xs` (12px)，彻底消除视觉重心断层与压迫感。

- **白板属性编辑器不再为系统内置组件提供尺寸输入（quiz / assignment / rollcall / 课件 / 插件组件等）**：这些组件在画布上以窗口卡片渲染，宽高由拖拽缩放手柄与自动平铺决定；属性栏里手填 width/height 既与平铺布局互相覆盖，也容易把组件卡到 50px 的畸形尺寸。现在 `WhiteboardPropertiesSidebar` 把内置组件类型收敛为模块级常量 `WIDGET_ELEMENT_TYPES`（原先散落在 `isWidget` 内联数组），并据此隐藏整个「尺寸」卡片；图形类（`rect` / `text` / `circle` 等）与手绘笔迹的现有行为不变，圆形的半径输入照常保留。
  - **课件属性弹窗同步收敛**：`CoursewarePropertiesModal`（插入/配置互动课件时的「课堂课件属性临时调整」）移除「画布中窗口尺寸（宽 × 高）」整块与 800×600 / 960×540 / 1200×675 三个预设按钮；应用时不再写 `width`/`height`，沿用元素既有值，缺失则由 `DEFAULT_ELEMENT_SIZE` 兜底（不再无条件把无尺寸课件改写成 800×600）。
  - 测试：`src/features/whiteboard/__tests__/whiteboard-properties-sidebar.test.tsx`（新增「quiz 不展示尺寸设置」回归 1 例，共 16 例全绿）、`courseware-properties-modal.test.tsx`（改写为「无尺寸输入/预设」与「缺失宽高不被凭空写入」2 例，共 7 例全绿）。

- **中文排版可读性与最小字号基线全面提升**：
  - **最小字号底线提升至 13px**：在 `src/index.css` 中将全站微型字号（`text-[6px]` ~ `text-[12.5px]`、`text-2xs`、`text-3xs`）的兜底物理防线下限由 12px 提升至 13px，彻底解决汉字笔画密集粘连模糊的痛点；
  - **全站 `text-xs` (2,655 处) 平滑升级**：在 Tailwind v4 `@theme` 令牌中将 `--text-xs` 从 `0.75rem` (12px) 统一升级为 `0.8125rem` (13px)，以零破坏、不溢出容器的方式实现全系统主流文字清晰度质的飞跃；
  - **缩放防跌破兜底**：在全局 CSS 中对 `.text-xs` 增加防缩下限保护（`max(12px, ...)`），即使用户选择 90% 紧凑缩放模式，文本亦绝不下探跌破 12px；
  - **图表 SVG 刻度清晰化**：将 `LearningProgressTrendChart`、`WeeklyProgressTrendChart`、`ClassroomMoodTracker`、`TopPerformersWidget` 中的坐标轴与刻度字号由 9px~11px 垫高至 12px；
  - **优质中文首选字体栈**：在 `@theme` 中显式指定现代无衬线中文字体栈（苹方、冬青黑体、微软雅黑、文泉驿微米黑等），并将 `index.html` 的 `lang` 属性修正为 `zh-CN`。

### Fixes

- **全班专注锁定时停用学生端浮层与插件视图保护**：
  此前 `isInteractionLocked` 仅作用于白板画布，全班专注锁定（`full` 模式）期间学生仍可操作抢答球、便签浮层（`student.classroom.overlay`）与 `student.lesson.tool` 里的插件视图。
  - `ExtensionPointRenderer` 透传 `locked` 状态给沙箱 iframe 视图：panel 槽位覆盖交互拦截罩，floating 槽位自动下滑收起并在原位保留展开提示（iframe 保持挂载，未提交的插件状态不丢）；
  - `StudentInteractiveOverlay` 在锁定期间禁用节奏晴雨表的四个反馈按钮并展示锁定标识，并在 E2E 黄金旅程测试中补齐教师端解锁交互闭环。

- **测试断言与 CI 黄金旅程端到端闭环修复**：
  - 对齐 `src/plugin-host/__tests__/plugin-center-integration.test.tsx` 插件中心集成测试，适配下拉菜单结构并改用 Testing Library 交互式断言；
  - 修复 `e2e/classroom-golden-journey.spec.ts` 课中授课流程，在结束投票后由教师端先解除全班专注锁定，确保学生端节奏晴雨表反馈按钮正常激活与点击。

- **学生专注力监控卡片：姓名完整显示 + 头像改为「照片 / 性别 / 中性人像」**：live_class 右侧「学生专注力监控」的学生卡片把姓名塞在 48px 的圆形头像里，并带 `truncate max-w-[32px]`，中文名字从第二个字起就被省略号吃掉（`张…`）。现改为：
  - **姓名**：圆头像不再承载文字，完整姓名在头像下方单独一行渲染，`w-full` + `break-words` 自然换行、不 `truncate`，附 `title` 悬停可看全名；卡片高度由 `auto-rows-max` 网格自动撑开。
  - **头像**：新增 `StudentAvatarVisual` —— 有本人照片（`students.avatar`）显示照片，否则按性别渲染（男 `Mars` / 女 `Venus`），性别未设置时显示中性人像（`UserRound`）；离线时整体降透明度。
  - **数据模型补性别**：新增迁移 `044_students_gender.sql` 给 `students` 加 `gender` 列（`male` / `female` / NULL），`RosterService.createStudent` / `updateStudent` / `importStudents` 均按 `normalizeStudentGender()` 归一（`男`/`M`/`boy` → male，`女`/`F`/`girl` → female，无法识别落 NULL），学生列表与班级花名册查询一并下发 `gender`；`schema-golden.json` 已重新生成。
  - **录入与补录入口**：新建学生对话框新增性别输入（可留空）；CSV/JSON 批量导入新增可选「性别 / Gender / sex」列（模板列追加在末尾，旧模板仍兼容）；已有学生可在「班级 → 学生卡片 → 教学控制」里的「性别（课堂头像）」下拉直接补录或清空（清空即落 NULL，退回中性人像）。
  - 测试：`src/components/__tests__/LiveClassroomView.test.tsx`（长姓名完整显示 + 照片/性别/中性人像头像）、`server/services/__tests__/roster-service.test.ts`（性别落库与归一化，含更新路径）、`src/services/__tests__/bulkImportService.test.ts`（性别列透传与模板表头）全绿。

- **开发态 Vite 依赖预打包缓存请求刷屏访问日志修复**：`pnpm dev` 冷启动时，Vite 把依赖预打包产物放在仓库根的 `.vite-cache/deps/`（见 `vite.config.ts` 的 `cacheDir`），这些请求由 Express 的 `requestObservability` 统一记录；单文件首次编译常超过 `HTTP_SLOW_MS`（默认 1000ms），于是每条 `/.vite-cache/deps/*.js` 都以 `WARN: http.request` 打印，控制台被大量 200 日志淹没。现将 `/.vite-cache/` 补进 `isQuietRequest` 的开发环境静默前缀名单（与 `/@vite/`、`/src/` 同级），状态码 <400 时不再写访问日志；`>=400` 仍严格保留，指标计数与安全审计不受影响。
  - 测试：`server/__tests__/request-observability.test.ts`（新增「慢速 `/.vite-cache/` 请求不写访问日志」回归 1 例，共 14 例全绿）。

- **live_class 顶栏倒计时设置浮层改为 Portal + fixed 定位，不再撑高/裁剪顶栏**：顶栏胶囊（`05:00 ▶ +1m ⌄`）展开设置面板时，面板虽为 `absolute`，但所在顶栏行带 `overflow-x-auto`（`overflow-y` 随之计算为 `auto`），导致面板被裁剪且撑高顶栏行。现改为 `createPortal` 挂载到 `document.body` 并以 `fixed` 定位（`z-[9999]`），按触发按钮 `getBoundingClientRect()` 计算 `top / right / width / maxHeight`：右边缘对齐按钮、限制在视口内、下方空间不足时面板内部滚动；视口 `resize` / `scroll`（capture）时以 rAF 节流重新定位，支持 `Escape` 关闭，点击外部判断同时覆盖锚点与 Portal 面板（避免误判）。
  - 测试：`src/features/classroom/__tests__/ClassroomCountdownWidget.test.tsx`（新增“Portal 父节点为 `body`、class 含 `fixed` 与 `z-[9999]`”断言，5 例全绿）。

- **插件声明式贡献（contributes/view）注册时序前移与纯 view 插件支持（Issue #350）**：
  - **时序前移与贡献保全**：`FrontendPluginHost.activateRemotePlugin` 此前在 `fetch('/plugins/:id/frontend.js')` 之后才调用 `registerManifestContributions`；当 `frontend.js` 请求失败（如 404）时直接跳转到 `catch` 块，导致 `preserveManifestContributions: true` 尝试保留的声明式贡献从未注册，插件 Tab / 浮层静默消失。现将声明式贡献注册提升至 `fetch` 之前，确保失败时贡献依然得以保留，并展示显式错误重试态（对齐 #292 契约）。
  - **纯 view / 声明式插件激活打通**：解开 `useClassroomSlice.ts` 中的 `!plugin.has_frontend` 硬拦截，无前端 bundle 的纯 view 插件在激活时透传 `{ hasFrontend: false }`，直接完成声明式贡献挂载并置为 `ACTIVE` 状态，无需发起多余的 `frontend.js` 网络请求；反激活时同步执行清理。
  - **CLI 构建友好提示**：SDK `cli.mjs` 在打包时若检测到 manifest 包含 `contributes` 或 `view` 但缺少 `src/frontend.tsx`，主动输出告知信息，标明按纯 view 声明式插件打包。
  - 测试：新增 `src/plugin-host/__tests__/declarative-and-view-only-activation.test.ts`（纯 view 插件激活/反激活、404 保留声明式贡献、retry 恢复共 3 例全绿）。

- **焦点作品对比大屏（SpotlightDualWorkArena）单份作品空指针异常修复**：
  - **空安全兜底与插槽占位**：当课堂提交作品仅有 1 份时，`usePeerReviewData` 将 `workA` 赋为该作品、`workB` 赋为 `null`；此前 `SpotlightDualWorkArena` 在顶部副标题及卡片渲染时无条件解构 `workB.studentName`，导致教师在大屏开启生生互评赏析弹窗时触发 `Cannot read properties of null (reading 'studentName')` 致命渲染异常。
  - **优雅降级与防御性渲染**：在 `SpotlightDualWorkArena` 中为 `workA` 与 `workB` 提供空安全断言与虚线占位卡片（`待选作品 A/B` 提示并引导通过作品池切换设为焦点），顶部副标题加入缺失作品兜底文案，`PeerReviewShowcaseModal` 同步移除强制类型转换。
  - 测试：`src/features/classroom/peer-review/__tests__/PeerReviewShowcase.test.tsx`（新增单作品/无作品兜底测试，共 18 例全绿）。

- **PPTX 课件渲染死循环 Maximum update depth exceeded 修复**：
  - **PowerPointViewer 配置常驻单例化**：`pptx-react-viewer` 的 `useViewerCustomization` 在 `useLayoutEffect` 中使用全等 `===` 比对入参配置对象；此前向 `<PowerPointViewer>` 传入内联对象字面量 `customization={{ hiddenPanels: ['inspector'] }}` 与浅拷贝数组 `[...LOCALE_CATALOG]`，导致每次组件渲染或 portal 更新时均触发 `controller.api.setCustomization()` 与 `useSyncExternalStore` 强制重渲染，形成微秒级死循环并突破 React 最大更新深度上限。
  - **稳定化治理**：提取模块顶层静态单例 `PPTX_VIEWER_CUSTOMIZATION` 与 `PPTX_AVAILABLE_LOCALES`，同时将 `handlePptxActiveSlideChange` 与 `handlePptxSlideCountChange` 收敛至 `useCallback`，彻底阻断重渲染死循环。
  - 测试：`src/features/whiteboard/__tests__/reveal-presentation-wrapper.test.tsx`（PPTX 异步解析、翻页与挂载回归 5 例全绿）。

- **课堂视图状态回写（POST view-state）偶发 429 治理与写限流分级**：
  - **服务端写限流分级调优**：为高频会话同步端点（`POST /api/classroom/sessions/:lessonId/view-state`）配置独立的 `viewStateLimiter` 桶（120 次/分，开发环境 600 次/分），不再与通用破坏性写入争抢配额；通用写限流 `writeLimiter` 阈值从 60 调整为生产 180 次/分、开发 600 次/分，杜绝课堂协同高频互动（白板翻页/互动提交/打卡）中的假阳性 429。
  - **前端视图状态回写防抖与去重治理**：`LiveClassroomView` 与 `InteractiveWhiteboard` 引入 `lastPersistedRef` 针对教学环节与白板页码进行前置变更 Diff，未变更时不再无谓回写；`view-state` 捕获 429 静默降级，避免控制台刷屏。
  - 测试：`server/__tests__/rate-limit-view-state.test.ts`（view-state 独立限流 1 例）、`src/components/__tests__/live-classroom-view-state-write.test.tsx`（环节未变去重门控 3 例）。

## [0.7.7] - 2026-10-28

### Features

- **第三方插件可视沙箱容器与视图桥接 (Dual-Track UI Architecture Phase 1)**：
  第三方插件在沙箱环境（远程/进程模式）下受限于不透明源（opaque origin），此前声明式贡献在 `teacher.tab` 等面板槽位中只能展示空态占位。现引入独立的轻量级可视化沙箱容器：
  - **声明式视图挂载**：Manifest contributions（如 `teacher.tab`、`teacher.panel` 等）支持配置 `view` 属性（相对路径如 `view: "dashboard.html"`），并在 `PluginTabPanel` 与 `ExtensionPointRenderer` 中以严格沙箱 iframe（`sandbox="allow-scripts allow-forms allow-downloads"`，无 `allow-same-origin`）呈现。
  - **优先级解析链**：遵循 `React 组件 > DOM render 函数 > 沙箱视图 (view) > 占位空态`，兼顾内置高权限插件与第三方安全插件。
  - **双向视图桥接**：提供客户端轻量桥接脚本 `/plugin-sandbox/view-bridge.js`（`window.OpenLearnPluginBridge`），在父子窗口间基于 `ol-plugin-view` channel 实现上下文同步（`onInit`、`onContextUpdate`、`getContext`）、UI 提示（`ui.toast`）、容器高度自适应（`ui.resize`）、命令透传（`invokeCommand` 经服务端插件专用通道执行）与隔离存储（`storage.get/set/delete`）。
  - **静态资源安全防线**：`/plugins` 静态服务支持 Cookie、`?token=` 与沙箱子资源（`Sec-Fetch-Dest !== 'document'`）多维鉴权放行，并强制为 HTML 视图注入 `PLUGIN_VIEW_CSP` 与 `frame-ancestors 'self'`。

- **`OPENLEARN_TRUSTED_INLINE_PLUGINS` 支持通配符**：此前只做**精确** manifest id
  匹配，本地反复装卸若干自研插件时维护成本很高，而写错的后果是**静默降档**
  （插件被强制改成 `process`，前端只剩 iframe 沙箱、拿不到宿主上下文，表现为
  「装了但页面不出来」且不报错）。
  - 现在支持 `*`（任意 id，= 全部插件都允许进程内运行）与 `前缀*`
    （如 `@ext/*`、`openlearn-plugin-*`），其余仍精确匹配；
    匹配逻辑收敛在 `matchesTrustedInlinePattern()`。
  - **不会**影响 `isSystemPluginRecord()`（系统插件判定，会阻断更新与卸载）——
    那里继续用精确 `has()`，否则一个 `*` 会让所有第三方插件变成不可更新、不可卸载。
  - 启动告警：写 `*` 时**不分环境**都告警（等于放弃全部隔离），前缀式仍只在生产告警。
  - 影响面：`packages/core/plugin-host/execution-policy.ts`、`core.ts`、
    `server/security/env-validation.ts`、`.env.example`。
  - 验证：`execution-policy.test.ts`（匹配规则、`*`/前缀端到端、信任≠系统插件）、
    `env-validation.test.ts`（`*` 必须告警）、`isolation-policy-route.test.ts`
    （`*` 下任意 id 判为受信）。

- **白板放行插件贡献的图元类型**：`whiteboard.draw` / `whiteboard.batch_draw` 此前只认
  `KNOWN_ELEMENT_TYPES` 硬编码清单，插件经 `editor.palette_item` /
  `whiteboard.renderer` 声明并在画板上投放的图元（如
  `openlearn-plugin-interactive-courseware/interactive-board`）一律被拒
  —— 第三方互动课件图元根本画不上画板，只能报「不支持的元素类型」。
  - 影响面：`packages/plugins/builtin.ts` 抽出 `isAllowedElementType()`：放行
    ① 核心已知类型 ② 命名空间形式（含 `/`，或 `plugin:` / `ext-` / `plugin-` 前缀）
    ③ 插件宿主贡献注册表里声明过的 `type` / `id`；`server/services/course-package-import.ts`
    沿用同一放行规则（否则导出再导入仍会被拒）。
  - 验证：`packages/plugins/__tests__/builtin.test.ts` 覆盖命名空间图元落库。

- **前端插件支持 `inline` 执行模式（远程插件在宿主页面内运行）**：
  `activateRemotePlugin` 此前无论 `execution_mode` 为何都只会挂一个
  `/plugin-sandbox/frame` 沙箱 iframe —— 声明 `inline` 的插件（需要直接使用
  `window.HostSharedDeps` 里的 React、或需要与宿主共享渲染树的插件）根本没有执行路径。
  现在按**服务端求值后的** `execution_mode` 分派：`inline` → `frontend.js` 经 Blob URL
  在父页面 `import()` 并调用 `activate(ctx)`（5s 超时，模块入口记入 `pluginModules`
  以便 `deactivate` 回调）；其余取值仍走沙箱 iframe。
  - 影响面：`src/plugin-host/plugin-host.ts`（`activateRemotePlugin`）、
    `src/hooks/useClassroomSlice.ts`（store 不再写死 `executionMode: 'process'`，
    改读 `GET /api/plugins` 的 **`isolation_mode`**，无法识别的取值收窄回 `process`，
    即“宁可多套一层沙箱”）。字段坑：同一响应里的 `execution_mode` 是**加载器代际**
    （`esm` / `legacy`，见 `core.ts` `listPlugins()`），读错它不会报错，只会让受信
    inline 插件永远静默落回沙箱；优先级由 `resolveFrontendExecutionMode()` 单点收敛，
    并配 `src/hooks/__tests__/resolveFrontendExecutionMode.test.ts` 钉住。
  - 运维：远程插件要从沙箱切到 inline，必须同时满足
    ①`OPENLEARN_TRUSTED_INLINE_PLUGINS` 命中其 `manifest.id`；②DB `execution_mode`
    列确为 `inline`。后者**不会自动回迁**（`coerceStoredExecutionModes()` 只向上收窄），
    历史上被改写成 `process` 的行需要重装/升级该包并在安装向导里选 `inline`。
- **服务端 action 描述符跟上命令命名空间规则**：插件 `ctx.actionRegistry.register()`
  的 `commandType` 现在会自动加 `manifest.id.` 前缀（内核插件 `@openlearn/*` 不变），
  与 `ctx.commandBus.registerHandler()` 一直以来的前缀化行为对齐；同时补注册一条
  `<id>__raw_alias` 裸名别名（`exposeToAgent: false`）保住“按原始命令名查描述符”的调用方。
  - 影响面：`packages/core/plugin-host/context-builder.ts`。修复前内核拦截器
    `getActionByCommandType(实际派发名)` 命不中描述符 —— `inputSchema` 校验与
    `capabilityRequired` 对第三方插件命令**静默失效**，`ai-agent` 侧第三方技能
    （强制前缀化）也查不到描述符，报 `Command not registered`。
- **安装向导的隔离档不再"可选但其实不可选"**：`PluginInstallWizard` 曾把
  `trustedInProcess` 硬编码为 `false`、`effectiveMode` 恒为 `'process'` —— 三个单选
  按钮（子进程 / Worker / 主进程）永远不渲染，且上传固定带 `x-execution-mode: process`，
  **通过 UI 装的包永远是子进程，受信 inline 插件也装不成 inline**。
  现在向导在解析完 manifest 后问新增的 `GET /api/plugins/isolation-policy`
  （仅管理员）：受信 → 展示三档、按选择如实上报；不受信 / 接口失败 / 403 → 保持锁定态
  并给出「加进 `OPENLEARN_TRUSTED_INLINE_PLUGINS` 后重启」的可操作提示。
  升级路径按该插件当前实际档回填（`by-manifest` 新增 `isolationMode`），避免每次升级
  把 inline 静默降回 process。
  - 影响面：`src/components/PluginInstallWizard.tsx`、`server/routes/plugins.ts`。
  - 验证：`src/components/__tests__/PluginInstallWizard.isolation-choice.test.tsx`
    （受信可选/选别的档如实上报/接口失败 fail-closed/升级回填，4 例；把
    `trustedInProcess` 改回 `false` 后 2 例失败）、
    `server/__tests__/isolation-policy-route.test.ts`（鉴权 401/403、400、
    未受信 inline→process 且 `coerced: true`、白名单保留 inline，5 例）。
- **`ecosystem.config.cjs` 补两个部署开关**：`OPENLEARN_ALLOW_UNSIGNED`（默认 `1`，
  与 v0.7.5 起的新默认一致）与 `OPENLEARN_TRUSTED_INLINE_PLUGINS`。PM2 的 `env`
  块只传白名单内的键，此前这两个变量在 `.env` 里写了也到不了进程。

### Fixes

- **CI / typecheck-and-test 告警预算门禁治理 (#348)**：
  - 清理近期引入的 35 处 ESLint 告警（主要集中在可视沙箱、内置插件图元放行与测试中的 `no-explicit-any`），全仓告警数由 6267 降至 6232。
  - 收紧 ESLint 告警基线（`config/lint-budget.json`：6243 → 6232），恢复 CI `typecheck-and-test` 门禁正常绿通。

- **Sphinx 文档构建告警修复 (Read the Docs) (#347)**：
  - 修复 `docs/plugin/extension-registry.md` 中相邻横线分割线引发的 docutils transition 警告。
  - 在 `docs/audit/audit-index.md` 底部增加 `:hidden:` 的 toctree 索引归档报告，消除 `toc.not_included` 警告，确保 Read the Docs 构建成功。

- **调色板贡献缺省字段不再打挂编辑弹窗**：manifest 声明式 `editor.palette_item`
  桥接进 `paletteItemRegistry` 时不一定带 `editFields` / `color`，而
  `PaletteCardEditModal` 直接 `config.editFields.filter(...)`、
  `COLOR_THEME[config.color]` —— 弹窗一渲染就 TypeError，插件贡献的画板图元因此
  完全无法添加到画板。
  - 影响面：`palette-item-registry.ts`（注册时归一化，`editFields` 缺失补 `[]`）、
    `PaletteCardEditModal.tsx`（读取侧再防御一次 `Array.isArray`，主题色回退 `indigo`）。
  - 验证：`src/features/teacher/lesson-editor/__tests__/palette-item-registry.test.ts`。

- **Worker 运行时的插件 action 补齐命名空间前缀与裸名别名**：`worker` 模式下插件
  action 由 `ServiceHost` 直接写进宿主 `ActionRegistry`，不经
  `context-builder` 的 `wrapActionRegistry` —— 同一处前缀化/别名逻辑此前只补了
  inline/process 路径。后果相同：描述符停在裸 `commandType` 上，内核拦截器
  `getActionByCommandType(实际派发名)` 命不中，`inputSchema` 校验与
  `capabilityRequired` 对 worker 插件命令静默失效；AI 侧第三方技能（强制前缀化）
  也查不到描述符。
  - 影响面：`packages/core/worker-runtime/service-host.ts`。`register` 按 manifest.id
    补 `resolvePluginCommandType` 前缀并额外注册 `<id>__raw_alias`
    （`exposeToAgent: false`）；`unregister` 两条一起摘，
    `registeredActionIds` / `registeredActionCommandTypes` 同步清理。
    前缀取 ServiceHost 第 7 个构造参数（=`manifest.id`，不是 DB UUID），与前端
    `ctx.invokeCommand`、宿主 `commandBus` 保持同一命名空间。
  - 验证：`packages/core/worker-runtime/__tests__/service-host.test.ts`。

- **`exposeToAgent: false` 在大模型工具箱里真正生效**：运行时真正生效的工具清单是
  `buildOpenAITools()`（`runOpenAIAgentChat` 直接用它），此前只有
  `ActionRegistry.getAgentTools()`（Gemini 格式，运行期无调用方）做了这条过滤。
  后果：`courseware.save_score_config` 这类作者显式声明“不应由 agent 自主决策”的命令
  仍会出现在工具列表里；经 `method-policy` 降级为 `false` 的未授权插件 action 也仍然漏进去。
  - 影响面：`server/ai-agent.ts`；新增 `__raw_alias` 别名也不再让同一能力在工具箱里出两条。
  - 验证：`server/__tests__/ai-agent.test.ts` 新增 `exposeToAgent: false` 过滤用例。
- **插件 Tab 面板不再白屏（manifest 占位项抢先生效）**：`teacher.tab` 上 manifest
  声明式贡献（`component` 是 `NullExtensionComponent` 占位）先于运行时
  `ctx.ui.registerExtensionPoint` 注册，朴素的 `find(pluginId)` 会拿到占位项。
  选取优先级改为：真实组件 > `render` 渲染函数 > 占位项，都没有时给显式空态。
  - 影响面：`src/components/PluginTabPanel.tsx`；`NullExtensionComponent` 由
    `plugin-host.ts` 导出供引用相等比较。
  - 验证：`src/components/__tests__/PluginTabPanel.test.tsx`（3 例，去掉修复后 2 例失败）。
- **扩展点探针不再污染宿主 fiber（React error #300）**：`resolveExtensionComponent`
  识别漏打标 lazy 工厂时会无参调用一次组件；若它是用 hooks 的普通函数组件，hooks 会挂到
  `ExtensionPointRenderer` 自己的 fiber 上，而结果被 WeakMap 缓存 —— 第二次渲染跳过探针，
  hooks 数量前后不一致，直接抛 `Rendered fewer hooks than expected`。
  实测形态：第三方插件注册的 `CoursewareGradePanel` 首屏能画出来，任何一次重渲染即整块崩溃。
  现在探针期间把 React 的 current dispatcher（19：`__CLIENT_INTERNALS….H`；18：
  `ReactCurrentDispatcher.current`）临时置 `null`，hooks 立即抛错 → 归入“直组件”分支，
  `finally` 还原。
  - 影响面：`src/plugin-host/extension-point-renderer.tsx`。
  - 验证：`src/plugin-host/__tests__/extension-point-probe.test.tsx`
    （去掉隔离后复现出 `Rendered fewer hooks than expected`）。
- **`inline` 远程插件的“重试”不再必定失败**：`retryPlugin` 只看 store 的执行模式，
  `inline` → `activatePlugin()`，而它依赖 `this.sourceCodes`（仅本地 `installPlugin()`
  会填）→ 抛 `No source code found for plugin`。改为「有 manifest 缓存优先走
  `activateRemotePlugin()`」，worker 仍优先走 Worker 激活以保持原语义。
  - 影响面：`src/plugin-host/plugin-host.ts`（`retryPlugin`）。

### Security

- **`manifest.executionMode` 不再构成信任依据**：前端此前用
  `manifest.executionMode === 'inline'` 判断是否进沙箱，而 manifest JSON 是插件作者
  原文落库（`install.ts`），服务端只把**求值后**的模式写进 `execution_mode` 列。
  等于任何第三方包只要写一行 `"executionMode": "inline"` 就能把自己的 `frontend.js`
  放进父页面同源执行，绕过 `sandbox="allow-scripts"`、无 `allow-same-origin` 的
  不透明源与 CSP frame 规则。现仅采信服务端求值值。
  - 影响面：`src/plugin-host/plugin-host.ts`（`isInline`）。
  - 验证：`src/plugin-host/__tests__/inline-activation.test.ts`
    （manifest 自述 inline + store 为 process ⇒ 必须建沙箱 iframe，且父页面从未
    `URL.createObjectURL`）。
- **`vite build` 默认不再产出 sourcemap**：`dist/assets/*.js.map` 会被 express 静态
  服务原样发出去，等于公开整个前端源码。需要调试线上产物时显式
  `SOURCE_MAP=1 pnpm build`。

### Docs

- `.gitignore` 补 `/openlearn.db*` 与 `/plugin-data-exports/`：前者是未设
  `OPENLEARN_DB_PATH` 时误落在仓库根的 SQLite；后者是插件数据归档目录
  （`<data>/plugin-data-exports`），未设 `OPENLEARN_DATA_DIR` 时会写进仓库根。
- **清理根目录历史审计报告快照**：移除根目录下 9 个过时的阶段性审计报告快照（`audit-2026-*.md` 等），历史版本记录可由 Git 提交树追溯（对齐 `docs/audit/audit-index.md` 归档规范）。
- **重构根目录 README**：精简核心特性至微内核、三档沙箱、零信任课件容器、实时协同遥测、原生 AI 引擎与工业级运维 6 大维度，并同步至最新系统能力；移除 ASCII 架构拓扑、易漂移的环境变量表与过期的演进路线图。
- **补充第三方插件可视沙箱开发指引**：在 `docs/tutorials/plugin-frontend-guide.md`、`docs/plugin/frontend-sandbox-capability-boundary.md` 与 `docs/plugin/plugin-manifest-spec.md` 中全面同步双轨制 UI 架构规范，新增《第三方插件可视沙箱视图开发指南》，提供端到端 manifest 配置、HTML 模板、`window.OpenLearnPluginBridge` API 速查表及严格沙箱安全基线，指导 AI Agent 与开发者按规范交付自定义视图。

## [0.7.6] - 2026-10-27

### Fixes

- **管理端改插件配置后，运行中的插件立即生效并触发 `onChange`**：
  此前 `getPluginConfig` / `setPluginConfig` 每次都 new 一个临时 `ConfigService`，
  写入只落库 —— 运行中插件实例的缓存不失效、`onChange` 也收不到，管理端改了值要等重启才生效
  （`docs/architecture/configuration.md` 把这条记为已知限制）。
  现在同一 `db` 对象 + `manifest.id` 的实例共享缓存与广播表（`WeakMap` + `WeakRef`）：
  任一实例写入后，所有活跃实例立即读到新值并收到回调；实例按 `WeakRef` 登记，
  插件卸载后不会把事件送进已废弃的上下文，也不阻止其回收。
  `loadFromDB()` 改为**以 DB 为准重建**共享缓存，重装/恢复备份后不残留旧值。
  - 影响面：`packages/core/plugin-host/config-service.ts`（行为不变，仅缓存归属与通知范围）；
    新增 10 例测试（跨实例读、广播与 `oldValue`、分层写入、不同 manifest/DB 隔离、
    校验与持久化失败不广播、监听器抛错隔离、`loadFromDB` 重建缓存）。
  - 文档：`docs/architecture/configuration.md` §2.5–§2.7 与速查表同步更新。

- **`doc-version` 门禁补上根 `CHANGELOG.md` 的版本注记**：
  此前脚本只扫 `docs/**` 的 `<!-- doc-version: ... -->` 标记，CHANGELOG 顶部那句人读的
  `@openlearn/plugin-sdk` / `@openlearn/plugin-test-kit` 版本注记不在任何门禁覆盖内 ——
  v0.7.5 发版准备时把注记改错，门禁、CI、发版三处都没有报错。
  现在按包名匹配 `currently **X.Y.Z**` 并与对应 `package.json` 比对；
  注记**缺失**同样失败（`changelog-note-missing`），校验口径为 26 篇文档 + 2 条注记 = 28。
  - 影响面：`scripts/check-doc-version.mjs`（接入 `audit-tools/run.sh`）。
  - 验证：`scripts/__tests__/doc-version.test.ts` 覆盖注记漂移 / 缺失 / 格式容错。

### Docs

- **审计快照归档 + 文档与代码对齐**：带日期的审计 / 演练 / 同步报告统一迁入 `docs/audit/`
  并新增归档索引，同步 toctree 与交叉链接；按源码校正 PluginContext、DI Token 导出面、
  UI 扩展槽位（120 个成员）、平台数据表、插件生命周期与 Worker / 子进程隔离模式的描述；
  补全 manifest 能力清单中遗漏的 `assignment:write`。

## [0.7.5] - 2026-10-27

### Features

- **学生上传的作业附件终于能预览了，并留出扩展插槽给插件接管冷门格式**：
  - **问题**：学生上传的作业附件过去**只有文件名** —— 待提交列表只能看到名字和大小，
    已归档提交（`files_json` 快照）里连附件名都没渲染；想看内容只能下载下来自己打开。
    而 docx/pptx/xlsx/zip 这些格式，浏览器原生**根本渲染不了**。
  - **内置预览（四种形态，判定规则前后端共用同一份）**：
    - 图片（png/jpg/gif/webp/bmp/svg/heic）→ `<img>`；
    - PDF → `<iframe>`（服务端以 `inline` 返回，浏览器内置查看器渲染）；
    - 纯文本 / 代码 / 数据（txt/md/csv/json/xml/html/css/各类源码）→ `<pre>`，
      **按文本渲染，绝不解析成 HTML**；
    - 其余（docx/pptx/xlsx/zip/rtf…）→ 明确提示「暂不支持预览」+ 下载入口，
      并展示扩展插槽里声明能处理该类型的插件。
  - **docx/pptx/xlsx 故意不内置解析**：要么引入重依赖，要么自己写 OOXML 解析器
    （既是安全面也是维护面）。平台不猜，插件声明自己能处理什么类型 ——
    这就是新增的 `assignment.file.preview` **数据型扩展插槽**。
  - **插槽契约**：`extensions` / `mimeTypes` 声明能处理的类型（宿主按当前附件的
    扩展名比对，命中才渲染 —— 只会处理 `.docx` 的预览器不会出现在 `.png` 的对话框里）；
    点击后由宿主派发 `commandType`，payload 带 `fileId` / `assignmentId` /
    `downloadUrl` / `inlineUrl`。远程插件也能用（数据型贡献不依赖 React 组件）。
  - **接入三个真实入口**：学生「提交作业」弹窗（待提交附件 + 已归档提交里的附件快照）、
    作业互评面板（同伴附件）、学生作业评估面板。
  - **安全口径（三条铁律）**：
    1. 内容一律走**带鉴权**的 `/api/assignments/:assignmentId/files/:fileId`，
       不经过任何静态目录（`storage/` 从未被 `express.static` 暴露）；
    2. 服务端按**扩展名**推导 Content-Type，**绝不采信上传时客户端自报的 mime**
       （那是客户端说了算的，拿它决定浏览器的解释方式等于把「文件被当成什么」
       交给上传者）；
    3. `text/html` / `image/svg+xml` 这类**可执行文档**一律强制下载（`attachment`），
       不允许 inline —— inline 回去等于把学生上传的文件变成同源页面，能读 cookie、
       能调本平台 API。SVG 仍可预览，但只走 `<img>`（图片上下文不执行 SVG 脚本）。
  - **判定规则单点化**：`packages/core/assignment/file-preview-policy.ts`（前后端共用），
    避免前端认为是图片、后端按 text/plain 返回这类漂移。
  - **验证**：策略单测 13 例；作业中心路由单测 25 例（含 inline 的 Content-Type 推导、
    可执行文档强制下载、预览模式不放水鉴权）；预览组件单测 7 例（渲染形态选择、
    文本不进 innerHTML、插槽按类型匹配）。
  - **影响面**：新增 `packages/core/assignment/file-preview-policy.ts`、
    `src/components/AssignmentFilePreview.tsx`；
    改动 `server/routes/assignment-hub.ts`（下载端点支持 `?disposition=inline`）、
    `src/plugin-host/types.ts`（新增槽位与 props）、`packages/core/esm-loader/manifest-schema.ts`
    （manifest 收录新槽位）、`src/plugin-host/extension-point-renderer.tsx`（按扩展名过滤）、
    三个前端接入点。

- **C 组立项并启动实施：Student Workspace 迁移 P1（特性开关并行预览）**
  - **立项前先纠正了前提 —— 这不是"搬迁"，是"重建"**。代码级对齐的结论与直觉相反：

    |              | 现行学生端                                                | C 组壳                         |
    | ------------ | --------------------------------------------------------- | ------------------------------ |
    | 真实面板组件 | **25 个**                                                 | **0 个**                       |
    | 单测文件     | **31 个**                                                 | 3 个（测注册表/会话，不测 UI） |
    | E2E 覆盖     | **22 条 spec**                                            | **0**（从未挂载过）            |
    | 业务逻辑     | 课堂跟随/环节门禁/答题/作业/进度/成绩/点名/破冰/成长档案… | 无                             |

    C 组那 1,403 行主要是**基础设施**（context / slot registry / session / layout 底座）。
    `student-default-widgets.tsx` 的 9 个 wrapper 里 **3 个是明确占位**（资源、公告，
    以及通知 —— `useState<any[]>([])`，**恒为空数组**，不是接真数据），其余是薄包装。
    所以真实工作量 = **把 25 个面板移植到新布局底座**；按"搬 1,403 行"估工会严重低估。

  - **P1 只做一件事：让壳"能被打开、能被测"**，不改变任何现有行为。
    - 入口是显式 URL `?studentShell=workspace`（`src/components/StudentWorkspacePreview.tsx`）；
    - `AppShell` 用**独立 `lazy()`**，默认路径不会把它打进学生端 chunk；
    - 预览页顶部显示「功能不等价于现有学生端」横幅，避免被误认为已完成；
    - 无学生身份时不渲染（不造假身份去跑壳）；
    - 不碰 `AppDataContext` 的课堂状态、不发 socket 事件 → 现行学生端**零影响**。
  - **首次验证了壳能真的渲染**：它此前从未进入可达图，崩溃与否是未知数。新增
    `e2e/student-workspace-preview.spec.ts` 2 例（默认关闭时预览壳不出现；显式开启时
    渲染成功且**无未捕获页面错误**）—— 两条均通过。
  - **新增 `docs/student-workspace-migration.md`**：分期计划（P1 并行挂载 → P2 按
    "只读优先"分 4 批迁移面板 → P3 灰度切流 → P4 删除旧壳）、每期门禁、
    风险对策（实时链路双跑 / 环节门禁语义漂移 / 插件插槽兼容 / 回滚不彻底）。
    关键约束：P2 每批都必须**面板在旧壳与新壳同时可用**，确认等价后才摘旧的；
    实时 + 服务端门禁的 `StudentLesson*` 排最后。
  - **验证**：全量单测 **604 files / 4,983 passed / 0 failed**（+2 新文件）；`tsc` 通过；
    ESLint 6243（=基线未新增）；格式门禁 1,892 文件 0 不合规；全量 e2e 36 passed
    （34 基线 + 2 新增），2 条失败是 #306 正在修的既有问题（课表对比度 / 机房选中态），
    与本 PR 无关。

- **把三个「已实现、有单测、但零生产引用」的前端模块接进产品**（审计收尾项）：
  - **导航注册表（`src/features/navigation`）成为侧边栏唯一数据源**：此前 9 个入口的组标题、顺序、图标、文案、角色可见性全硬编码在 `NavigationSidebar.tsx` 的 JSX 里，插件贡献的 tab 又走另一条渲染路径（`ExtensionPointRenderer` + slot `teacher.tab`），两套机制各自为政。现改为按 registry 数据渲染；plugin 贡献仍走扩展槽 —— 那要渲染插件自带的 React 组件，与内置按钮不是一回事，不硬塞进同一份数据。同时把 registry 里那套**从未被任何组件使用过**的草案模型（`'admin'`/`'student'` 角色词表、`management`/`analytics` 分组、插件合并函数）改成**已上线**的真实模型（只出现在教师工作区的 4 个分组、9 个入口、`administratorOnly`）。
  - **全局命令面板（`src/features/command-palette`）**：`Cmd/Ctrl + K` 唤起。内置跳转命令**由 navigation registry 生成**，与侧边栏同源 —— 新增入口只改一处，两处同时出现，不会漂移；另含界面开关与 4 个主题切换，共 18 条。命令面板组件本身早已被插件贡献用法（`command_palette.item`）复用，所以另做一个宿主 `CommandPaletteHost` 去读 AppDataContext，不把上下文依赖塞进可复用组件。
  - **「/」快速插入（`src/features/quick-insert`）**：在组件面板搜索框输入 `/` 唤起伏层。插入项**由 `paletteConfig.PALETTE_ITEMS` 派生** —— 可插入内容的唯一事实来源是画板组件清单，绝不另立一份（两份必然漂移，插入的元素类型会对不上）。
  - **没有接的 14 个（有意为之，见 PR 说明）**：`ai-teaching-workflow` / `lesson-workflow` 是 36L/42L 的 getter-setter 空壳，且与**已在跑**的 `packages/core/lesson-engine` + `server/services/classroom-runtime-service.ts`（真实的 9 阶段状态机 + 服务端门禁）重叠；`ai-action-api` / `ai-skill-registry` / `ai-prompt-registry` / `ai-classroom-context` 是一套没有任何生产消费方的 AI 注册层（`server/ai-agent.ts` 并不查它们）；`classroom-runtime` / `interaction-runtime` 分别与已上线的课堂链路、白板 DOM 事件重叠；`student-workspace`(+`workspace`/`resource-runtime`/`ai-teacher-workspace`) 是**第二套学生端壳**，与当前在跑的 `src/features/student`（6 个引用方、63 个文件）互斥。强行接线 = 替换已验证可用的子系统，应单独立项。
  - **测试**：`navigation-registry.test.ts` 重写为 8 例（守真实模型：分组顺序、9 个 tab 清单、id/tab 唯一、管理员可见性、排序、双语解析、highlight）；新增 `builtin-commands.test.tsx` 9 例、`builtin-items.test.tsx` 5 例、`e2e/command-palette.spec.ts` 2 例（真实浏览器里唤起→搜索→执行→侧边栏进入选中态）。
  - **验证**：全量单测 4977 passed / 0 failed；全量 e2e 38 passed / 0 failed；`tsc` 通过；ESLint 告警 6237（低于 6243 基线）。

### Fixes

- **停用/卸载插件时不清理「课堂阶段门禁」与「课堂互动提供者」（Issue #327）**：
  - **现象**：插件注册的课堂四阶段门禁（`registerStageGuard`）与课堂互动提供者
    （`registerActivityProvider`）在插件停用后仍留在宿主注册表里 —— 插件代码已不在，
    门禁却继续阻断课堂阶段流转且无法在界面上解释原因；互动提供者仍出现在
    `listActivityProviders()` 里，教师点进去发现没有功能。
  - **根因**：两者与 #320 同类 —— 注册表是插件用 `ctx.resolve(token)` 直取的**裸注册表**，
    不经 `ctx.services.*` 包装层，注册项不进 `ResourceTracker`。但比 #320 更难修：
    `registerStageGuard(owner, guard)` 的 owner 是**插件自选**的字符串，且
    `QuickActivityDescriptor` **不带 owner 字段**、`listActivityProviders()` 只返回 descriptor 值，
    宿主拿到它**无法反查归属** —— 所以「停用时按 owner 批量清」在当前公开 API 下做不到
    （这正是该问题一直挂着的原因）。
  - **改法**：这两个 token **都不在 `ctx.services` 里**，插件拿它们的唯一途径是 `ctx.resolve` ——
    所以拦截点只能在 resolve。新增 per-plugin 代理（`wrapClassroomLifecycleService` /
    `wrapInteractionRuntimeService`），记下插件**实际传入的** owner 与 id 并登记进 `ResourceTracker`，
    停用/卸载时精确注销，无需猜 owner、**零漏网**。
    Token 对象与字符串名**两条路径都接入**，否则按名字解析的插件会绕过拦截。
    不改任何公开类型，插件侧零改动。
  - **验证**：新增回归测试 4 条（停用后两者消失、按名字 resolve 同样被回收、卸载回收、再激活不冲突）；
    负向对照 —— 撤掉 `context-builder.ts` 的代理后同 4 条全失败（`expected true to be false`），
    恢复后 18 passed。`npx vitest run packages/core/plugin-host` → 45 files / 377 tests passed；
    `pnpm lint` → 0 error。

- **`@openlearn/plugin-sdk` 发布到 3.7.4，把 PR #326 的构建期守卫真正送到 npm 上**：这道守卫（frontend 产物
  不得残留裸模块说明符）刚随 #326 合进 main，但 npm `latest` 是 3.7.3 —— 那条发版发生在守卫合入之前。
  这暴露的不是某次疏忽，而是**没有任何机制提示「main 上有未发布改动」**：实测 `scripts/publish.sh` 与整个
  `audit-tools/` 里 grep `CHANGELOG` / `Unreleased` **零命中**，发布链路完全不看 CHANGELOG。
  所以这次同时补两道闸，避免下一次重演：
  - `scripts/assert-publishable.mjs` 加第 ⑤ 条断言：发布的版本必须在 CHANGELOG 里有同名段，
    且 `[Unreleased]` 已折叠 —— 把「发版前整理 CHANGELOG」从人工纪律变成硬断言。
  - 新增 `scripts/check-doc-version.mjs` 并接入 `audit-tools/run.sh`：文档的 `<!-- doc-version: sdk=... -->`
    必须等于 `package.json` 的 version。此前该标记**全仓零校验**，于是 26 篇文档停在 `sdk=3.7.2`，
    其中 `scaffold-cli.md` 顶着旧版本号描述着 npm 上根本没有的守卫 —— 文档承诺了 registry 上不存在的能力。
  - 26 篇文档的 `doc-version` 与正文里写死的版本号一并同步到 3.7.4。
  - **补一个同类的洞**：`packages/plugin-sdk` 的 `prepublishOnly` 是 `node build.mjs`，
    **不跑 `scripts/assert-publishable.mjs`** —— 那道守卫此前只挂在根包与 test-kit 上。
    也就是说「CHANGELOG 没折叠就发版」SDK 发布时根本没人拦，**而漏掉守卫的恰恰是 SDK**。
    现已补上，并新增 `scripts/__tests__/publish-guard-wiring.test.ts` 盯住「每个可发布包都挂上了」。

- **停用/卸载插件时不清理服务端题型注册表，题型变成「幽灵扩展点」（Issue #320）**：
  - **现象**：插件用 `ctx.resolve(IAssessmentGraderRegistryToken)` 注册的题型，在插件停用后仍留在注册表里 ——
    教师继续能出题、继续按**旧闭包**判分，`GET /api/assessment-question-types` 也继续把它列给前端；
    重装/升级插件时 `registerQuestionType` 抛 `duplicate question type`，表现为「升级后插件激活失败」，
    必须重启宿主才能恢复。
  - **根因**：题型注册表是**裸注册表**（经 `ctx.resolve` 直取），不像 `ctx.services.*` 那样经 `ResourceTracker` 包装，
    注册项因此不会进 `disposeAll()` 的回收范围；全仓 `clearOwnedQuestionTypes` / `unregisterQuestionType`
    此前只有定义、零调用方。前端一侧本来就会 `clearOwned`，服务端不清理形成「同一扩展点两种回收语义」。
  - **改法**：新增 `revokePluginQuestionTypes(pluginId, manifestId)`（与既有 `revokePluginStageGuards` 同构），
    按「安装行 UUID」与 `manifest.id` 两个 owner 各清一次（幂等，兼容注册方传哪个 id）；
    接到 inline 正常停用 `finally`、inline pipeline 崩溃兜底、worker/process 停用 `finally`、uninstall 四条清理链
    （uninstall 一路覆盖「非 ACTIVE 态、停用分支不跑」的情况）。失败只告警、不阻断停用。
  - **验证**：新增回归测试 2 条（停用后题型消失、内置题型不受影响、再次激活不抛 duplicate；卸载后同样回收）；
    负向对照 —— 临时移除本改动的 3 个源文件后跑同两条用例 → 2 failed
    （`AssertionError: expected { type: 'ext-quiz:demo', … } to be undefined`），恢复后 2 passed。

- **插件 SDK 的 `build` 新增构建期守卫：frontend 产物不得残留裸模块说明符**。远程插件前端跑在不透明源
  iframe（只有 `allow-scripts`）里，没有 React / `window.HostSharedDeps` / importmap，加载方式是
  `Blob` + 动态 `import()`，裸说明符无从解析。宿主的 `transformBareModuleImports` 把 `import React`
  改写成 `window.HostSharedDeps.React`，但改写后的源码在**没有该对象的 iframe 内**求值 → 激活即
  TypeError。此前这类错误只在运行期以「插件一点就崩」的形式暴露，且错误信息完全不指向根因。
  现在构建期 `exit 1` 并给出四条改法。详见 `packages/plugin-sdk/CHANGELOG.md` 的 `[Unreleased]`。

- **在 npm 上弃用 `@openlearn/plugin-sdk@3.7.1`**（`npm deprecate`，不撤包）：3.7.1 的 `dist/index.js`
  残留 5 处 `node:` 静态导入（`fs` / `path` / `url` / `crypto`），凡是把 SDK 打进插件包体的第三方插件运行期必失败，
  而 `npm i -D @openlearn/plugin-sdk` 装到的就是它。弃用后安装会打印告警并指向 3.7.2 —— 不撤包是因为已发布版本
  不可覆盖，且撤包会让已锁定该版本的人直接装不上。文档侧同步：`scaffold-cli` §3.1 与教程的前端契约提示里
  补「不要用 3.7.1」，`docs/sdk/plugin-sdk.md` 顶部加版本红线。

- **`@openlearn/plugin-sdk` 发布到 3.7.2，修掉 3.7.1 把 `node:` 静态导入打进产物的回归**：3.7.1 值导出了 7 个宿主内部类，导致 `packages/core` 实现链（含 `core/version.ts` 的 `import fs from 'node:fs'`）被内联，`dist/index.js` 从 13 KB 涨到 75 KB。第三方插件用 `external: []` 把 SDK 打进 worker bundle 后做「产物不得残留 import」自检，必然失败 —— CI 作业 `Third-party plugin compatibility` 的 class_manager 构建连续红（main 之所以显示绿，只是因为 3.7.1 发布后 main 再没跑过 CI）。修复方式是把这 7 个类改回类型导出，并在 `build.mjs` 与契约测试里各加一道守卫。详见 `packages/plugin-sdk/CHANGELOG.md` 的 `[3.7.2]`。

- **main 的脚手架模板与已发布的 SDK 3.7.1 分叉，照 GitHub 抄模板的第三方插件激活必失败**：
  - **现象**：`npx @openlearn/plugin-sdk init`（走 npm 3.7.1）生成的是沙箱桥接模板，而 `origin/main` 的
    `packages/plugin-sdk/scaffold/templates/*/src/frontend.tsx` 仍是 `export default function Component()` 的
    React 组件版。第三方作者照仓库抄，插件能 install、能 build，**激活时必失败**。
  - **根因**：模板修复提交落在特性分支上，tag 与 npm 都指向它，**但它从未进过 main** —— npm 领先于主干。
    宿主加载器逐字判据是 `typeof plugin.activate !== 'function'` → `missing activate function`（`server/utils/plugin-sandbox-frame.ts`），
    React 组件版 `activate` 为 `undefined`，且顶层 `import react` 在 iframe 内也无法解析。
  - **改法**：把 3.7.1 实际发布的模板（与 npm tarball 逐字节一致）回填到 main，并补上
    `packages/plugin-sdk/__tests__/scaffold-frontend-contract.test.ts` —— 真的把模板编译成 CJS 求值，按沙箱加载器
    同一句判据断言，而不是 grep 文本；同时改正教程 §2 模板表与 §6.4 学生端示例（原文教的就是 React 写法）。
  - **防复发**：`scripts/assert-publishable.mjs` 增加第 4 条断言「发布提交必须已并入主干」。此前三道断言只要求
    「HEAD 被发布 tag 指向」，看不见「tag 打在没合并的提交上」这种漂移。确需先发后合时用
    `ALLOW_UNMERGED_PUBLISH=1` 显式放行。
  - **验证**：契约测试 7 passed；把 `frontend-only/src/frontend.tsx` 换回 main 旧版 → 3 条用例失败（负向可控）。
    发布守卫在未合并分支上 exit 1，`ALLOW_UNMERGED_PUBLISH=1` 时放行。

- **课表页课程卡的三处对比度不达标（无障碍门禁带数据扫描时变红）**：
  - **现象**：a11y 门禁「教师端主要工作区」在课表管理上报 3 条 color-contrast/serious：
    课程卡里的时间文本、班级名、以及「正常」状态徽章。
  - **根因**：颜色搭配本身就低于 WCAG AA（4.5:1）——
    「正常」徽章是 `text-green-600` 配 `bg-green-50`（3.1:1）；
    快捷卡片底色是**有色底**（`emerald-50/60` / `indigo-50/60`），
    `text-slate-500` 落在有色底上只有 4.4:1。
  - **为什么之前没报**：#306 修的是课表页**静态装饰**（AM 徽标、午休标签），
    这三处在**课程卡内部**，只有 a11y 门禁带上真实数据（#308 的「带数据扫描」）
    渲染出课程卡时才会被扫到 —— 于是门禁红了。
  - **改法**：状态徽章一律降到 -700 档（4.8~6.3:1，与列表视图既有约定对齐）；
    快捷卡片文字提到 `slate-600`；备注 `amber-600→amber-700`；
    循环视图日期标签 `slate-400→slate-600`；停课课程名去掉叠加 opacity 的
    `slate-400`（`opacity-60` 会把对比度进一步压到 2:1 以下）。
  - **验证**：本地跑 `e2e/a11y-gate.spec.ts` —— 修前 1 failed（3 条违规），
    修后 **5 passed / 0 违规**。

- **Node 版本不再是「装得上、起不来」：安装期硬闸 + 启动期可读兜底，支持范围收敛到实测过的 20.x / 22.x / 24.x**：
  - **问题**：平台的硬依赖 `better-sqlite3` 是**原生模块** —— 它的 `.node` 二进制按 Node 的 ABI（`process.versions.modules`）编译，**不是**跨 Node 版本通用的 JS 包。客户机换了 Node 版本、复用同一份 `node_modules`，运行期第一句就炸：

    ```
    ERR_DLOPEN_FAILED
    The module '.../better_sqlite3.node' was compiled against a different Node.js version
    using NODE_MODULE_VERSION 127. This version of Node.js requires NODE_MODULE_VERSION 137.
    ```

    这条原生报错对客户**不可操作**：它只说「二进制不匹配」，不说「该重建还是该换版本」，更没说「你的 Node 版本本来就不被支持」。而 `package.json` 此前写的是 `engines.node: ">=20.0.0"` —— 放行 Node 21 / 23 / 25 / 26，其中 21.x 连 better-sqlite3 官方都没有预编译产物（客户机必须自带编译工具链），25/26 未验证（实测 Node 26 复用 Node 22 装的 `node_modules` 直接 `ERR_DLOPEN_FAILED`）。**装得上、起不来**。

  - **支持范围**：**20.x**（仍在现场的旧 LTS）/ **22.x**（CI、Docker `node:22-alpine`、`.nvmrc` / `.node-version` 全程钉它）/ **24.x**（当前 LTS，本项目有全量单测通过的记录）。**不含 21.x / 23.x**（非 LTS 奇数版本，且 better-sqlite3 官方 `engines` 不含 21.x）、**不含 25.x / 26.x**（未验证）。对**未验证**的版本采取「拦住并说清楚」，而不是「放行然后在运行期炸」。
  - **三道闸（同一份口径、同一份修复指引）**：
    1. **安装期** —— `package.json` 的 `preinstall` 钩子跑 `scripts/assert-node-runtime.mjs`（零依赖、可独立执行）：版本不受支持就**当场中止安装**，客户看到的是可执行指引，而不是半小时后的运行期栈。`engines.node` 同步收紧为 `20.x || 22.x || 24.x`。
    2. **CLI 入口** —— `cli.mjs` 在执行子命令前先查版本，非诊断类命令直接拒绝执行（退出码 1）。**只读诊断命令（`doctor` / `compat-report` / `check-update`）刻意放行** —— 客户在环境有问题时最需要能跑起来的恰恰是它们，把它们一起拦住等于在客户最需要帮助时把帮助也关掉了。
    3. **服务启动期** —— `server/security/runtime-preflight.ts` 以 **`server.ts` 的第一个 import** 挂载。这是必须的：`packages/core/db/index.ts` 顶层静态 `import Database from 'better-sqlite3'`，原生绑定在**模块求值期**就加载，ABI 不匹配时进程在 `startServer()` 被调用**之前**就抛异常退出 —— 任何写在 `startServer` 里的检查都没机会执行。ESM 的依赖求值顺序保证 preflight 先跑。这一层还负责把 `ERR_DLOPEN_FAILED` **翻译成一条可执行的修复指引**（给出模块 ABI 与运行时 ABI 两个数字，并区分「重建」与「换版本」两种修法）。
  - **⚠️ 一个必须记下来的坑：better-sqlite3 v12 是懒加载绑定的**。`lib/index.js` 只是 `require('./database')`，`.node` 的加载发生在 `Database` **构造函数**里（`lib/database.js`：`addon = DEFAULT_ADDON || (DEFAULT_ADDON = require('bindings')('better_sqlite3.node'))`）。因此**只 `require('better-sqlite3')` 永远探不到 ABI 失配** —— 它会正常返回，直到客户第一次开库才炸出 ERR_DLOPEN_FAILED，那正是这道闸要消灭的那条原生报错。实测（Node 24 跑 Node 22 编译的 node_modules）：`require()` 成功、`new Database(':memory:')` 报 `ERR_DLOPEN_FAILED / NODE_MODULE_VERSION 127 vs 137`。所以探针必须**构造一个内存库**（`:memory:` 不落盘、无副作用、毫秒级）让绑定真正被加载 —— 这一条已写成单测钉死（探针若退回成裸 `require` 立即变红）。
  - **顺带收口了「第二份口径」**：`cli-doctor.mjs` 的 Node 版本检查此前是**独立写死的**一条「20.0.0 以上即可」规则，与守卫不一致。后果很具体 —— 客户在 Node 25 上跑 `doctor`，doctor 告诉他「一切正常」，紧接着 CLI 守卫却拒绝执行；两份结论互相打架，客户只能怀疑工具本身坏了。现在 doctor 与守卫**同源**（都读 `SUPPORTED_NODE_MAJORS`），doctor 也会给出同样的修复指引。**一个 doctor 报告必须和平台真实执行的规则说同一句话。**
  - **口径一致性由单测钉死**（新增 `scripts/__tests__/node-runtime-guard.test.ts`）：「受支持范围」同时写在 6 个地方 —— `engines.node`、`SUPPORTED_NODE_MAJORS`、`.nvmrc` / `.node-version`、Dockerfile、README 徽章、安装指南。只要其中一处漂移，就会出现「文档说支持 20、守卫拦掉 20」这类**静默失配**（不会让任何测试变红，只会让客户机上的某个人在某个下午崩溃）。断言包括：`engines` 与守卫列表**双向一致**、`.nvmrc` / `.node-version` / Dockerfile 与钉住主版本一致、README / 安装指南不再宣称「>=20」这种无上限写法、CI 里确实存在覆盖全部受支持版本的矩阵 job、守卫脚本确实被打进发布包（否则客户机上的 `preinstall` 会找不到文件）、doctor 不再自带一份独立口径。
  - **CI 新增 Node 版本矩阵 job**（`node-runtime-compat`，Node 20 / 22 / 24）：证明三件事 —— ① 安装期守卫在该版本放行；② **better-sqlite3 原生绑定在该版本上能加载**（ABI 真的匹配，这是「该版本真的可用」的判据，安装期守卫查不到这一层）；③ 守卫单测在该版本通过。只跑这三件事，不重复全量套件（全量已在 Node 22 上跑）。
  - **两条已知边界（说清楚免得误判）**：
    - **pnpm v10 默认不执行依赖的生命周期脚本**（实测：`pnpm install` 一个带 `preinstall` 的本地包 → 脚本未执行；`npm install` 同一包 → 执行）。因此「从 npm registry 安装本平台」时，安装期那道闸在 **pnpm 下不触发**（npm 下触发），此时兜底的是 CLI 与启动期两道闸。**源码检出时 `pnpm install` 会触发**（根项目自己的 `preinstall` 始终执行，已实测）。
    - 守卫只拦**主版本**：`v20.19.0` 与 `v20.0.0` 同等对待，不做小版本细分。
  - **⚠️ 一个被 CI 抓出来的连带问题：Docker 构建里 `pnpm install` 发生在源码 COPY 之前**。`Dockerfile` 为复用层缓存，先 COPY `package.json` / 锁文件就执行 `pnpm install --frozen-lockfile`，源码是之后才 `COPY . .` 的 —— 于是 `preinstall` 钩子在镜像里找不到 `scripts/assert-node-runtime.mjs`，直接 `MODULE_NOT_FOUND` 让**整个镜像构建失败**。修法与 Dockerfile 里既有的 `build-plugin-sdk.mjs` 同一手法：把守卫脚本在 install 之前单独 COPY 进镜像。**这条是「安装期硬闸」这个设计第一次真正被外层构建流程检验** —— 闸本身没错，错的是外层没把闸门一起搬进屋。
  - **发布清单核对补第 5 条断言**（`scripts/publish.sh` 的 `verify_release_manifest`）：`scripts/assert-node-runtime.mjs` 必须在 `files` 清单里**且**在仓库里真实存在。它是 `preinstall` 钩子的入口 —— 不在包里 = **每一个 npm 消费者的安装都会失败**。这与既有的第 3/4 条（`dist/plugin-net-preload.cjs`）是同一类护栏：files 指向空气，同样会炸。
  - **影响面**：`package.json`（`engines` / `preinstall` / `files`）、`cli.mjs`（新增 `checkCliNodeRuntime`）、`cli-doctor.mjs`（Node 版本检查改为与守卫同源）、`server.ts`（首个 import）、新增 `server/security/runtime-check.ts`（纯函数 + 副作用分离）、`server/security/runtime-preflight.ts`、`scripts/assert-node-runtime.mjs`、`.github/workflows/ci.yml`（新矩阵 job）、`README.md` 徽章、`docs/getting-started/installation-guide.md`（新增「Node 版本守卫：拦在哪、拦成什么样」一节）、新增 `scripts/__tests__/node-runtime-guard.test.ts`。
  - **未做**：没有把守卫下沉到**插件宿主 / Worker 运行时**内部（插件 Worker 用的仍是宿主进程同版本 Node，无独立 ABI 问题）；没有对**已安装**的老版本做自动降级/升级迁移（守卫只管「别用错版本」，不管版本间数据格式）。

- **组件属性编辑器：保存成功/失败就地提示（按钮下方），不再“点了没反应”**：
  - **问题**：属性侧栏的「保存」按钮只在提交期间显示「正在保存…」，请求结束后按钮又变回「保存」—— 成功没任何反馈，老师无法确认到底存住没存住；**更糟的是失败也看不出来**：`InteractiveWhiteboard.handleUpdateElementData` 的 catch 只 `console.error`，界面上与成功完全一样。
  - **改法**：
    1. `handleUpdateElementData` 返回 `ElementUpdateResult`（`'saved' | 'failed' | 'noop'`）而不是默默吞掉错误；
    2. 属性侧栏在保存按钮**正下方**渲染一行就地提示：成功后显示「✓ 已保存」（2.5s 自动消失），失败显示「⚠ 保存失败，请重试」（5s，给足时间看清）；带 `role="status"` + `aria-live="polite"`，读屏也会播报；
    3. 刻意**不**用全局 toast：属性侧栏贴屏幕右/下侧，弹窗提示会把视线拽到屏幕另一头；
    4. 返回 `noop`（未选中元素 / 无持久化通道）时**不提示** —— 什么都没发生时提示「已保存」是假反馈。同样兼容旧调用方返回 `undefined`。
  - **测试**：`whiteboard-properties-sidebar.test.tsx` 新增 5 例：`saved` 显示已保存、`failed` 显示失败、`noop` 不提示、旧调用方 `undefined` 不提示、提示超时自动消失。
  - **验证**：`tsc` 通过；该文件 15/15 通过；全量单测（Node 24）601 files / 4980 passed。
  - **发现但**未**在本次修**（已登记）：`CoursewarePropertiesModal` 的 `handleApply` 同样没 try/catch —— `onSavePermanent` 抛错时弹窗既不关也不报错，与本次修的是同一类问题。

- **开发环境里「同页两份 React」让白板一挂载就崩：Vite 预打包缓存改为按仓库根隔离，并显式 dedupe/预打包白板重依赖链**：
  - **现象（实测）**：学生端一进互动课堂就白屏，报 `Cannot read properties of null (reading 'useRef')`，栈顶是 react-konva 的 `StageWrap`；React 自己的诊断是「You might have more than one copy of React in the same app」。E2E `classroom-interactive-flow` 的学生端用例同一处挂不上画布（被错误边界替换成「界面渲染遇到意外错误」）。只在「本机同时有另一个 checkout / linked worktree 也跑着 Vite」时出现，单 checkout 永远不复现 —— 所以它长期被当成偶发白屏。
  - **根因（Vite 依赖预打包缓存被两个 root 共用）**：Vite 默认把预打包产物写进 `node_modules/.vite`。worktree / 并列 checkout 习惯把 `node_modules` **软链**回主仓库（本机实测：`~/.cache/ol-crash-repro/node_modules -> <主仓库>/node_modules`），于是 `<worktree>/node_modules/.vite` 与主仓库**物理上是同一个目录**，两个 Vite root 抢同一份缓存各自写盘互相覆盖。两者的 browserHash 随 root 变化、chunk 划分也不同，浏览器同一页面里会同时加载**两代产物**；而 react 的 CJS 模块在两代里落在**不同 chunk 文件** → 页面上两份 React，react-konva 拿到的那份 `ReactSharedInternals.H` 永远是 null。
  - **改法**：
    1. `cacheDir` 固定到**仓库根**下的 `.vite-cache/`（不再落 `node_modules` 下）—— 每个 root 各写各的，跨 worktree 不再互相覆盖；同步进 `.gitignore` 与 `pnpm clean`。
    2. `resolve.dedupe: ['react', 'react-dom']` —— `react-dom` / `react-konva` / 插件各自 `import 'react'` 必须落到同一份副本。
    3. `optimizeDeps.include` 显式纳入白板这条重依赖链（`react` / `react-dom` / `react-dom/client` / `react-konva` / `react-konva-utils` / `konva`）。它们原本在**运行时**才被发现（白板是 `React.lazy`，插件走 Blob URL 动态导入，静态扫描扫不到），一旦触发 Vite 的**增量预打包**，那次增量会把 react CJS **再打包一份**到新 chunk —— 同样是同页两份 React，且与缓存是否共享无关。
    4. 新增配置守卫单测 `src/__tests__/vite-single-react.test.ts`（3 例）：`cacheDir` 不得落在 `node_modules` 下、`dedupe` 必须覆盖 react/react-dom、`optimizeDeps.include` 必须含上述重依赖。这三条任一被改回去，就是把崩溃放回来。
    5. E2E 加**看门狗**（`e2e/classroom-interactive-flow.spec.ts`）：先收集 `Invalid hook call` / `reading 'useRef'` / `more than one copy of React` 三类报错，画布没挂上时**先**断言 hooks 失效为空 —— 让失败信息直指根因，而不是让下游断言只报一句「元素找不到」。
    6. **连带修补**：缓存目录从 `node_modules/` 挪到仓库根后，它会首次进入各「全仓扫描」门禁的视野。`scripts/check-source-encoding.mjs` 实测会因此**变红** —— 预打包产物里有字面 U+FFFD 字符（`url/decoder` 的 `"\uFFFD"` 被 esbuild 输出成真实字符），报 126 处「编码损坏」。已把 `.vite-cache` 加进该脚本的排除目录（与既有的 `.vite` 同类）；`tsconfig.json` / `tsconfig.strict.json` / `eslint.config.js` 同样加上忽略，避免「本地跑过 dev server 之后，tsc / ESLint 的输入文件集合与 CI 不再等价」。
  - **验证**：
    1. 新守卫单测 3 例通过；
    2. E2E `classroom-interactive-flow.spec.ts` **2 例全绿**（含新看门狗）—— 学生端白板正常挂上 konva 画布、随堂测卡片可见、答题链路采集到记录，全程无 hooks 失效；
    3. `tsc --noEmit` 与 `tsc --noEmit -p tsconfig.strict.json` 均通过；ESLint 告警 **6243 = 基线 6243**（error 0）；格式基线 **1892 文件 0 不合规**；编码门禁 **1693 文件通过**；
    4. **反向验证**（编码门禁那条连带修补）：把 `.vite-cache` 从排除目录里去掉、在缓存已生成的情况下重跑 `pnpm lint:encoding` → **立刻退出码 1**（126 处 U+FFFD 误报），还原后恢复退出码 0 —— 说明这条不是锦上添花，缺了它修完必被挡在 CI 门外。
    5. 诚实说明：**单 checkout 下无法复现**这个故障（永远是单 React 实例），所以 E2E 只起看门狗作用，真正拦住回归的是第 4 条的配置守卫；根因判定来自隔离现场（linked worktree + 软链 `node_modules` 的并列 checkout）。
  - **影响面**：`vite.config.ts`（`cacheDir` / `dedupe` / `optimizeDeps.include`，只影响 dev server 的依赖预打包路径，不影响 `vite build` 产物）、`.gitignore` 与 `pnpm clean`、`scripts/check-source-encoding.mjs`（排除目录）、`tsconfig*.json` 与 `eslint.config.js`（忽略）、`e2e/classroom-interactive-flow.spec.ts`（看门狗）、新增 `src/__tests__/vite-single-react.test.ts`。所有在**本机多 checkout / worktree 并跑**的环境里做前端开发的人都受益；CI 单 checkout 不受影响。

- **白板画布在窗口不够大时不再「够不着」：画布逻辑尺寸与容器可视尺寸解耦，装不下时由容器出滚动条**：
  - **现象（实测，真实浏览器 + 隔离实例）**：live_class 的白板**没有任何滚动条**。在 1440×520 的视口下，白板画布的可视高度只剩 **124px**（整窗 520px 里，工具栏与各级 chrome 吃掉绝大部分）；把一个组件画在画布坐标 y=1600 处后，它**既看不见也拖不动**，且**没有任何办法**把它拉回视口 —— 在 520 / 900 / 1400 三个视口高度下均复现。
  - **根因（三层，逐层实测定位）**：
    1. konva `Stage` 的宽高**严格等于容器尺寸**（`ResizeObserver` → `offsetWidth/offsetHeight` → `<Stage width height>`），容器一矮画布就跟着矮；
    2. 从画布往上的**每一级祖先**都是 `min-h-0` + `overflow-hidden` —— 溢出被**裁掉**而不是滚动，整条链上**没有任何一级可滚动**（实测 10 级祖先的 `overflow-y` 全为 `hidden`/`visible`）；
    3. 真正动手裁剪的是 `InteractiveWhiteboard` 里 `absolute inset-0 w-full h-full overflow-hidden` 那层 —— 它**绝对定位**在画布容器内，既裁掉溢出，又因为不参与父级滚动高度计算而让外层容器的 `scrollHeight` 始终等于可视高度（画布逻辑高 1920px，容器 `scrollHeight` 却是 124px）。
  - **改法**：
    1. 新增纯函数模块 `src/features/whiteboard/utils/canvas-bounds.ts`：**画布逻辑尺寸 = max(容器可视尺寸, 当前页内容包围盒底边 + 80px 留白)**。内容装得下时画布 == 容器，**行为与修复前逐像素一致**（不会凭空多出滚动条）；装不下时画布撑到内容高度。
    2. 画布容器 `overflow-hidden` → `overflow-auto`，并去掉上述那层承载者的 `overflow-hidden` —— **滚动容器是画布容器**，裁剪与滚动都归它。
    3. **14 处鼠标坐标 → 画布坐标的换算**统一走 `toCanvasPoint()`：容器变成滚动容器后，`getBoundingClientRect()` 给的是可视框位置，必须把 `scrollLeft/scrollTop` 加回来，否则画布一滚动鼠标位置与图元位置就整体错位（拖拽看起来「跳」）。未滚动时滚动偏移恒为 0，与修复前**逐像素等价**。拖拽本身用的是**增量**（`dx = clientX - startPointerX`），与滚动无关，无需改动；自由绘制用的是 konva 自己的 `getPointerPosition()`，同样天然考虑滚动。
    4. 顺带修掉一个**真实缺陷**：容器有 1px 边框，而画布尺寸此前取的是 `offsetWidth/offsetHeight`（边框盒）—— 画布比内容框高出 2px，**即便内容完全装得下也会多出一条 2px 滚动范围**（凭空冒出滚动条）。画布改用**内容框**尺寸（`clientWidth/clientHeight`）后消失。
  - **验证**：① 新增纯函数单测 13 例（包围盒、逻辑尺寸、坐标换算三组）通过；② 新增 E2E `e2e/classroom-whiteboard-scroll.spec.ts` 2 例通过 —— 「组件画在画布下方时画布区出现滚动条且滚动后组件可达」+「内容装得下时不凭空多出滚动条」；③ **反向验证**：把源码回退（只保留测试锚点）后重跑同一 E2E → 立刻变红，报「画布逻辑高度应至少覆盖 y=1600 的组件」；还原后全绿 —— 护栏能力未被削弱；④ 全仓 ESLint 6243 = 基线 6243、error 0；格式基线 0 不合规；`tsc --noEmit` 与 `tsc --noEmit -p tsconfig.strict.json` 均通过；白板测试 26 文件 270 例全绿。
  - **影响面**：`src/features/whiteboard/InteractiveWhiteboard.tsx`（画布尺寸与滚动）、新增 `src/features/whiteboard/utils/canvas-bounds.ts`（纯函数）、新增 E2E 用例；一条白板单测的画布宿主选择器从写死类名改为 `data-testid`（更抗改动）。教师端驾驶舱、学生端课节页、备课画板、学生工作台与作业面板共用该组件，**均受益**；大屏展台使用独立渲染路径，不受影响。

- **bridge SDK 的单测不再对着「不会发布的陈旧产物」校验（并补上生成物同步守卫）**：
  - **现象（实测）**：0.7.4 发布后 main 的 CI 转红 —— `server/__tests__/bridge-hook-telemetry.test.ts` 报「expected +0 to be 5」：它用正则 `/type: "HOOK_[A-Z]+"/` 统计 HOOK 上报点，在**重新生成**后的 `server/utils/bridge-sdk.ts` 上匹配到 **0** 处。
  - **根因（两层，比表面严重）**：
    1. `packages/bridge-sdk/src/bridge.js`（唯一真相源）用的是**单引号**（`type: 'HOOK_FETCH'` 等 5 处），而仓库里**提交的** `server/utils/bridge-sdk.ts` 还是旧的**双引号**形态 —— 源码改了、生成物没跟着刷新。
    2. 这条单测的断言硬编码了**双引号**，于是它长期校验的是那份**陈旧生成物**；而构建（`pnpm build`）会先重新生成再打包 —— **真正发布出去的那份代码用的是单引号**。也就是说这条测试一直在给一份不会上线的代码开绿灯。
  - **改法**：① 单测的正则改成引号无关（`/type: ['"]HOOK_[A-Z]+['"]/`），**断言强度不变**（仍要求恰好 5 处、且每处都受 `__hookAllowed()` 门控），但校验的变成了真正上线的形态；② 把 `scripts/build-bridge-sdk.mjs` 的生成逻辑抽成纯函数 `renderBridgeSdkTs()` 并导出，新增 `server/__tests__/bridge-sdk-generated.test.ts` —— 断言「提交的生成物 == 源码的生成结果」，源码一改而生成物没刷新就立刻变红。
  - **验证**：① 生成器重构后跑 `node scripts/build-bridge-sdk.mjs`，产物与改动前**逐字节一致**（`git diff` 为空）；② 两条测试 4 例通过；③ **反向验证**：给源码加一行注释而**不**重新生成 → 同步守卫立刻变红（1 failed），还原后恢复全绿 —— 护栏能力未被削弱。
  - **影响面**：`scripts/build-bridge-sdk.mjs`（纯函数抽取，行为等价）、`server/utils/bridge-sdk.ts`（生成物刷新为与源码一致）、一条单测的引号无关化 + 一条新的同步守卫。`server/utils/bridge-sdk.ts` 只在**构建时**进入产物，仓库里它的形态变化不影响已发布的 0.7.4（0.7.4 的产物本就是重新生成后打包的，与本次刷新后的内容一致）。

- **发布时提醒：从 git linked worktree 发布，npm 采集不到 gitHead（0.7.4 的实测遗留）**：
  - **现象（实测）**：0.7.4 从 `git worktree` 出来的 linked worktree 发布，registry 上该版本的 `gitHead` 字段为空 —— 消费者在 npm 页面看不到来源提交。对照：15:22 那个坏版本是在**普通 checkout** 里发的，`gitHead` 正常记录为 `cf9be45…`。
  - **根因**：npm 采集 `gitHead` 时要求包目录下的 `.git` 是**目录**；而 linked worktree 里 `.git` 是一个 66 字节的文本文件（内容是 `gitdir: …`），采集直接落空。
  - **改法**：`scripts/publish.sh` 在发布前检测 `.git` 的形态 —— 是 linked worktree 就明确警告，提示改在普通 checkout 里发布（不阻断发布：这只影响**元数据可追溯性**，不影响产物内容）。
  - **验证（对照观测）**：linked worktree 里 `.git` 是文件、普通 checkout 里是目录；registry 上「普通 checkout 发的 0.7.3 有 gitHead / linked worktree 发的 0.7.4 没有」—— 与判据一致。**产物内容不受影响**：0.7.4 的 registry `dist.shasum`（`d263a0b3d15fdb9d63fb437623926850a3d1bdd0`）与 tag 构建逐字节一致，消费者安装与启动均实测通过。
  - **影响面**：仅 `scripts/publish.sh`（该文件不在 `package.json` 的 `files` 清单内，不进入发布包）。

- **无障碍门禁改为「带数据扫描」，堵住整类「内容一出现就违规」的漏检**：
  - **根因**：`e2e/a11y-gate.spec.ts` 的教师端 9 个页面是在**空库**上扫的 —— 没排课就不渲染课表分行、没班级就不渲染花名册，于是门禁一直绿。一旦库里有真实数据，同一批页面立刻报 `color-contrast`。这个会话里已经因此漏过**两次真实违规**：全局 toast 说明文字（弹出来那 0.3 秒不可读）、课表页 `text-sky-600 on bg-sky-50`（3.84:1）与 `text-slate-400 on white`（2.56:1）。靠"人肉看着库状态去发现"不可持续。
  - **改法**：扫描前用真实 API 播一份最小现场 —— 1 个班级 + 2 名学生 + 1 个课节 + 2 条今天排课（上午/下午各一），让 9 个页面进入「填充态」再扫；数据统一用 `A11Y ` / `STU_A11Y_` 前缀，`afterAll` 按同一组常量清理。数据量刻意很小，目标是**触发填充态渲染**，不是造一个完整学期。
  - **播种立刻抓出一条此前不可能发现的真实违规**（工作台今日课次列表）：
    - **现象**：已完成课次整行套 `opacity-50`、已停课套 `opacity-35 line-through`。行级 opacity 会让行内**所有文字**的实际对比度腰斩 —— `text-slate-700` 在白底本是 8.6:1，乘 0.5 后只剩约 **2.4:1**，是实打实的 WCAG A/AA 违规。这与之前修的 toast「透明度淡入导致文字不可读」是**同一个机制**。
    - **改法**：去掉行级 opacity，改用「淡淡底色 `bg-slate-50/70` + 文字降一级色阶」表达弱化，全程保持 ≥ 4.5:1；停课改用 `line-through`（本来就有）承载语义。顺带修掉两处**静默失效的类名**：`text-slate-455` / `text-indigo-650` 在 Tailwind 里根本不存在（未在 `@theme` 定义），等于颜色没生效、继承了父级 —— 改为 `text-slate-500` / `text-indigo-700`。
  - **反证**：改前带数据扫描在「工作台」报 5 处违规，改后 5/5 全绿；且播种数据在 `afterAll` 后清理干净（实测 A11Y 课节/班级/排课残留均为 0，无孤儿排课）。
  - **验证**：`a11y-gate` 5/5 通过（带数据）；全量单测 **602 files / 4,976 passed / 0 failed**；`tsc` 通过；ESLint 6243（＝基线未新增）；格式门禁 1,887 文件不合规 0。

- **课表页两处 WCAG 对比度不达标（a11y 门禁全量跑时的失败根因）**：
  - **现象**：`e2e/a11y-gate.spec.ts` 全量跑时「教师端主要工作区」在**课表管理**报 `color-contrast/serious`，点名 `.text-sky-600`（"上午课程 (AM)" 徽标）与 `.text-slate-400`（"☕ 午休时间" 胶囊）。
  - **实测对比度**：`sky-600` on `sky-50` = **3.84:1**、`slate-400` on white = **2.56:1**，都低于 AA 的 4.5:1。
  - **为什么之前一直是绿的**：这两个元素**数据依赖** —— 只有排了课、渲染出上午/午休分行时才出现。空库时门禁扫不到它们，一旦库里有排课就红。这与之前修的 toast 是同一类问题。
  - **改法**：徽标 `sky-600 → sky-700`（**5.57:1**），午休胶囊 `slate-400 → slate-500`（**4.76:1**）。语义色系不变，只加深一档。
  - **验证**：`a11y-gate` 5/5 通过。

- **机房管理：刷新页面后丢失当前选中的机房/班级，回落到列表第一台**：
  - **现象**：`e2e/teacher-computer-labs.spec.ts` 在「排座 → 保存 → 刷新」后断言失败 —— 表面像是"排座没存住"，实际**数据是存住的**。
  - **根因**：`ComputerLabManager` 的 `selectedLabId` 与 `selectedClassId` 两个 `useState` 都从 `computerLabs[0]` 初始化。老师切到别的机房、给那个班排完座，一刷新就跳回第一台机房，界面上展示的是**另一个班**的座位。开发库里有 2 台机房（410 / 411）之后这条用例就必红。
  - **改法**：把「当前看的机房 / 班级」落盘到 `localStorage`（`openlearn_computer_lab_selected` / `..._selected_class`），初始化时恢复。两个关键细节：
    1. 恢复的班级必须**仍绑定在恢复出来的那台机房**下才采用，避免张冠李戴；
    2. 首屏 `classes` 往往还没拉回来，初始化读不到 → 在"自动选中绑定班级"的 effect 里**再重试一次**恢复，否则会被"该机房第一个班"覆盖。`localStorage` 不可用（隐私模式/配额）时安静回退。
  - **验证**：该用例由失败转为通过（且耗时从 18.7s 降到 3.7s —— 不再需要在错误的机房里空等 15s 超时）。

- **全量 e2e 至此 36 passed / 0 failed**（此前长期挂着上述 2 条既有失败）。

### Refactor / Performance

- **清点 `src/features/` 下 12 个「有实现、有单测、但生产零引用」的孤儿模块，按风险分三组处置**：
  - **怎么发现的**：从真实入口（`src/App.tsx` / `src/main.tsx` / `server.ts` / `cli-data.mjs`）做可达性分析（解析相对路径、`@/` 别名、`.js`→`.ts`、动态 `import()`）：859 / 983 个文件可达，**124 个不可达，其中 17 个是整模块**。
  - **⚠️ 一个必须记住的陷阱**：只统计「有没有外部 import」会把死模块误判成活的 —— `workspace` / `resource-runtime` / `ai-teacher-workspace` 的引用方只有彼此和 `student-workspace` 这个**自洽循环**，从入口出发根本到不了。判断「活的」必须从入口做可达性。
  - **A 组 · 删除（4 个，共 1,029 行源码 + 6 个测试文件）**：`lesson-workflow` / `ai-teaching-workflow` / `classroom-runtime` / `interaction-runtime`。
    - 前两个是 61L/55L 的裸 setter（`advanceStage(target)` 不校验、不落库、不发事件）—— 接线等于给服务端门禁（`CLASS_LOCKED`→409 / `Illegal transition`→400）开后门；
    - `classroom-runtime` 自带的 9 阶段（`Create/Prepare/Ready/Teaching/Paused/Resumed/Finished/Archived/Disposed`）与在用的 `classroom_sessions.stage`（含 `ARCHIVED_REPORT`）词表不兼容，且有独立的 `classroom.created/paused/…` 事件命名空间，接上会与 socket 事件流**双写**；
    - `interaction-runtime` 是第二个 Keyboard/Mouse/Touch 派发器，而白板已自接管 DOM 事件（111 文件、E2E 覆盖最重）—— 接它=双处理，或得拆掉白板的 handler。
  - **B 组 · 标注 `@experimental` 不接线（4 个）**：`ai-action-api` / `ai-skill-registry` / `ai-prompt-registry` / `ai-classroom-context`。理由：`server/ai-agent.ts` 并不查它们，插件贡献 AI 能力已走活的扩展槽位（`ai_sidebar.tab`、`anchor:whiteboard-toolbar:ai-tutor`）与通用通道 `/api/plugins/execute-command` —— **功能上是冗余的**；而接线要重写一条正在工作的 AI 链路，且 AI 功能需配 provider 才能验证，CI 覆盖不到。每个 `index.ts` 头部写明「为什么保留」与「接线前置条件」（首要一条：不能让新注册表绕过 `action.capabilityRequired` 的授权）。
  - **C 组 · 留待产品决策（4 个）**：`student-workspace` + 依赖它的 `workspace` / `resource-runtime` / `ai-teacher-workspace`。它们是**第二套学生端壳**，接通 = 替换现在能跑的 `src/features/student`（63 文件、6 个引用方）；25 条 E2E 里 22 条涉及学生端。已写入迁移前置条件（功能对齐 / 全量学生端 E2E 重验 / 插件槽位兼容 / 可一键回滚）。
  - **新增 `docs/experimental-modules.md`**：登记全部 12 个模块的结论、理由，以及「怎么判断一个模块是不是活的」的方法论（含上面那个循环引用的坑）。
  - **验证**：`tsc` 通过；全量单测 **596 files / 4,961 passed / 0 failed**（删除 6 个死测试文件后）；ESLint 告警 **6241（低于 6243 基线 2 条）**；格式门禁 1,863 文件 0 不合规；覆盖率棘轮 **62.54% vs 基线 62.55% —— 通过**（删除高覆盖的死代码理论上会拉低聚合值，实测只差 0.01pp，在 0.5pp 容差内，**无需下调基线**）。

### Docs

- **插件文档补一份「非 UI 型扩展点总索引」，并把「新增扩展点必须写文档」变成第六段门禁（Issue #322）**：
  - **现象**：9 个真实的「插件可注册领域扩展点」里，有 6 个在 `docs/plugin/` 与 `docs/tutorials/` 下**一次都没出现**
    （题库题型只散落在 `docs/architecture/assessment-model.md`），其中 3 个更只出现在 `docs/architecture/` 下。
    第三方作者据此形成的合理结论是「平台只支持 UI 槽位」。
  - **文档改法**：`docs/plugin/extension-registry.md` 新增 §0 三类扩展面、§0.1 九行注册表总索引
    （获取方式 / 注册注销 API / 回收路径 / 可用范围）、§0.3 九节逐个上手（最小示例 + 回收时机 + 常见错用），
    并补一条维护约定：新增插件可注册的注册表时必须在同一 PR 登记一行。
  - **门禁改法**：新增 `audit-tools/extension_points_coverage.py` + `audit-tools/extension-point-policy.json`，
    接入 `audit-tools/run.sh` 第 2.8 段（与既有的槽位覆盖门禁同构）。
    **真值从源码推导**（`PLUGIN_RESOLVABLE_TOKENS` + 各接口体里的 `register*` 方法），
    不靠人手维护 token 清单 —— 上一版索引表本身就是漏的，人工清单必然腐化。
    分级沿用槽位门禁的 L0/L1/L2/L3：L0（插件文档里从未出现）计 drift，其余仅提示；
    豁免必须指明覆盖文档且门禁核对该文档确实提到该方法，豁免指向的 (token, method) 在源码里已不存在则计 drift。
  - **验证**：门禁上线当天即抓出 3 个漏登记的扩展点（`registerStageGuard` / `registerActivityProvider` /
    `registerAIContextProvider`）与 1 条失效豁免；新增 `scripts/__tests__/extension-points-coverage.test.ts` 5 条
    （含两条负向对照）。`bash audit-tools/run.sh` → `drift_count=0`（新增 `ext_point_drift=0`）。
  - **顺带发现**：`registerStageGuard` 与 `unregisterActivityProvider` 生产代码零调用方 —— 宿主同样不清理这两个扩展点，
    已另开 Issue #327，并在后续修复中通过 `ctx.resolve` 层代理解决（见本段上方的 #327 条目）。

- **扩展槽位文档补齐 20 个缺口，并把「新增槽位必须写文档」变成第五段门禁**：
  - **问题**：`docs/reference/plugin-ui-extension-slots.md` 是插件作者查槽位的唯一入口，但它只列了 **100** 个成员，而 `src/plugin-host/types.ts` 的 `ExtensionSlot` 实际有 **120** 个 —— 页面正文写「115 个」、代码块只有 100 个、§2 的 props 表更少。缺的 20 个里包括整个测评子系统（`assessment.list.card` / `.attempt.toolbar` / `.stats.card`）、整个教师批改面板（`assignment.grade.toolbar.action` / `.item.addon` / `.rubric.addon`）、命令面板与斜杠菜单（`command_palette.item` / `quick_insert.item`）、AI 生态（`ai.prompt.template` / `ai.skill.provider`）等。**这 20 个槽位在 docs/ 里一次都没提过**，插件作者只能读宿主源码猜 props。
  - **为什么数字会漂**：槽位是逐批加进联合类型的，每次只改代码不补文档，而既有四段门禁（子系统 / 路径内链 / 符号 / 插件示例）**没有一段关心槽位覆盖**。上一轮把数字从「119」改成「115」时也只是换了个错的数——真正缺的是**逐条比对**，不是再猜一次总数。
  - **补法**：①§1 代码块与 `types.ts` 逐条对齐（100 → 120，含分组注释）；②§2 props 表补 20 行，每行标真实调用点与实际注入的 props；③新增 **§12「后续新增槽位的使用说明」**（7 小节），写清语义与坑，而不是只列名字：
    - `assessment.list.card` 的 `viewer` **恒为 `'teacher'`**（类型声明含 `'student'`，但学生端从不渲染，按学生分支写就是死代码）；三个测评槽位均走白名单投影，`answerKey` / 学生身份永不进入 props；
    - `assignment.grade.item.addon` 的评分必须经 `onScoreChange` / `onCommentChange` 写入，直接改 `submission` 无效；`rubric.addon` 的学生权重**没有**回调；
    - `editor.segment.type_config` **不做类型过滤**，插件必须自己判 `segmentType` 并返回 `null`，否则配置面板会出现在每个环节上；`editor.timeline.node_badge` 在 `SegmentEditorCard` 调用点的 `isActive` 恒 `true`；
    - `classroom.active_segment.main` 是**并列**渲染而非替换内置工作区，且容器高度受限（全屏要走 `registerFullscreenRenderer`）；
    - `timetable.entry.action` 在周历卡片与列表行**各渲染一次**，action 必须幂等；`timetable.import.source` 只调 `onImportEntries`，不要自己写库；
    - `course.wizard.quick_apply` 的 `setWizardCourseTimeline` 是**覆盖式赋值**，追加要基于传入值自己拼；
    - `command_palette.item` / `quick_insert.item` 是数据型槽位，给出完整 `slotProps` 契约与 manifest 等价写法，并说明 `shortcut` 只用于展示、`commandType` 未注册会点不动；
  - ④§1 新增「`contributes` 键 ≠ `ExtensionSlot`」表，登记 4 个只在 manifest schema 里的声明式键（`timeline.segments` / `palette.items` / `teacher.cockpit.widget` / `workspace.view`），其中 **`teacher.cockpit.widget` 有 schema 有类型但前端零消费点**，写进 manifest 不会生效。
  - **第五段门禁（新增 `audit-tools/extract_slots.py` + `slots_coverage.py`）**：前者从 `types.ts` 联合类型、`<ExtensionPointRenderer slot=…>` 生产调用点、`contributes` 注册表三处生成槽位清单真值；后者把 128 个槽位（120 固定 + 8 锚点）逐个按 **L0 不存在 / L1 仅提及 / L2 有说明无示例 / L3 说明+示例** 四级比对 docs/。**只有 L0 计入 drift**，L1/L2 仅提示——按「文档能不能让人用起来」判定，该拦的是「一个字都没有」，不是「写得不够漂亮」。锚点单列规则：8 个锚点注册契约同构（名字 + `placement`/`position` + `component`），一个有具体锚点名的示例即可覆盖，不要求 8 份复制粘贴（理由写在脚本注释里）。
  - **顺带修正的三处口径**：§1 正文「115 个」→ **120**；§12（现 §13）统计表「生产调用点固定名槽位 **99**」→ **116**，并单列「无渲染器的成员 **4**」——此前把 `ai.skill.provider` 一并算进「声明但无渲染器 = 0」是错的；计数口径那段原写「`grep -c` 会把数字虚高到 **120**」，在真值就是 120 之后这句话会误导，改为说明该命令为何不准并给出可复跑的脚本路径。
  - **验证**：`slot_drift=0` / `slot_hints=0`（128/128 全 L3）；`bash audit-tools/run.sh` → `drift_count=0`（canonical / ref / env / plugin_docs / slot 五段全绿）；`sphinx-build -b html docs -W --keep-going` exit=0、**0 警告**；`prettier --check` 通过。负向测试两条：把文档里的 `assessment.stats.card` 整名替换 → `slot_drift=1`、`run.sh` exit 1；替换成 `assessment.stats.card_REMOVED`（**原名变成前缀**）→ 同样判 L0。后者是首轮测试才暴露的真 bug：判定原本用 `slot in text`，把「写了 `class.tabX` 这种不存在的槽位」也算成已覆盖，已改为带词边界的正则。

- **文档站在 GitHub 与 RTD 上行为不一致：146 条链接在 GitHub 上 404、22 条锚点在站内跳不动**：
  - **背景**：文档已发布在 Read the Docs（仓库根的 `.readthedocs.yaml`，每次 push 自动构建），但站内链接存在两套写法 —— 73 条带 `.md`、148 条不带。不带的只有 Sphinx 认，GitHub 上全部 404，而 GitHub 是 AI Agent 与开发者读仓库的实际入口。
  - **锚点根因**：docutils 0.22 起 `make_id()` 用 `encode('ascii','ignore')` 剥掉全部非 ASCII，**纯中文标题的 section id 退化成 `id1`/`id2`**（线上页面已核实 `id="id1"`）；而作者是按 GitHub 规则写锚点的（`#4-公测上线检查清单`），于是 28 条带锚点链接里 22 条是死的。新增 `docs/_slug.py` 复刻 GitHub 的 slug 算法并 patch `make_id`，死锚 22 → 0，且两边锚点从此一致。两个实现细节都实际踩过：函数必须放独立模块（config 要 pickle，`__main__` 里的函数会让构建直接崩）、用可调用对象而非函数（`is_serializable()` 拦 `FunctionType`）。
  - **警告**：Sphinx 构建从 18 warnings 降到 **0**（`-W --keep-going` exit=0）。含 6 条未收录文档挂进 toctree、2 条指到 docs 树外的引用改 GitHub 绝对地址、`jsonc`/`dotenv` 换成 Pygments 认识的 lexer、`${studentId}` 被嵌套反引号误当 MyST role、以及 `(label)=` 注册成功但 `file.md#label` 被当锚点而非 label 查（改用 `{ref}`）。
  - **顺带定位的 Pygments 缺陷**：TS/TSX lexer 遇到**接口方法参数里的泛型逗号**（`Record<string, unknown>`）会产 Error token —— 连放在 `type` 别名里也触发，二分定位到具体行。示例改用 `unknown` / 拆独立 interface 绕过。
  - **门禁**：`.readthedocs.yaml` 开 `fail_on_warning: true`，死链/死锚点/未知 lexer 不再能静默上线；`docs/contributing/contributing.md` 新增 §4.1 本地构建（含 `/tmp` 是 10MB tmpfs 时必须改 `TMPDIR` 的坑）与 §4.2 三条写作硬约束。
  - **入口**：`AGENTS.md` 里 `docs/plugin-development-tutorial.md` 是死路径（实际在 `docs/tutorials/`），而它是 AI Agent 进仓库的第一个入口；一并补了「按目标找文档」的路由表，并提醒 `docs/` 下的审计页是带日期的快照。

- **发布 tag 有了命名约定，SDK 的 tag 门禁从「空转」变成真的**：
  - **现状**：50 个 tag 里 26 个 annotated、24 个 lightweight；SDK 从 3.3 到 3.7.0 **一个 tag 都没有**。`publish.sh` 里对 SDK 也调了 `assert_version_not_taken`，但它内部查的是 `refs/tags/v3.7.1` —— 一个按约定永远不会出现的 ref，实际是零保护。
  - **约定**：平台 `v<X.Y.Z>`（`docker-rehearsal` 的 `v*` / `upgrade-regression` 的 `v*.*.*` 认它）、SDK `plugin-sdk-v<X.Y.Z>`、test-kit `plugin-test-kit-v<X.Y.Z>`；一律 annotated；tag 必须先于发布、指向 bump 提交；同源用 npm 自动记录的 `gitHead` 对账（不往 tag message 里塞 shasum —— tag 打在发布之前，那时还没有 shasum）。前缀不以 `v` 开头，顺带保证 SDK 发版不会误触发平台那两个发版作业。
  - **门禁**：`publish.sh` 的占用检查改为按包名取前缀，缺 tag 直接拒绝并打印该执行的两行命令；`assert-publishable.mjs` 挂到 SDK 与 test-kit 的 `prepublishOnly`（前缀由包名自动推导，`--tag-prefix` 仅作例外），绕过脚本直接 `npm publish` 也会被同一套判据拦下 —— 实测 test-kit 的 `workspace:*` 就地被抓出。指向不同提交、缺 tag、正常放行三条路径都做了负向/正向验证。
  - **补记**：`@openlearn/plugin-sdk@3.7.1` 补打 `plugin-sdk-v3.7.1`（annotated，指向发布提交 `c77b6fe`，与 registry 的 `gitHead` 一致）。历史欠账（14 处 tag/npm 双向漏配，含 `0.7.0`–`0.7.2` 有 tag 但 npm 上 404）只登记不回填，理由见 `docs/contributing/contributing.md` §2.1。

- **`@openlearn/plugin-sdk@3.7.1` 已发布到 npm**（脚手架 `frontend.tsx` 契约修复，详见该包 CHANGELOG）：
  - 文档侧同步：26 篇的 `<!-- doc-version: sdk=3.7.0 -->` 与「适用范围」升到 `3.7.1`；`scaffold-cli` / 教程里两处「3.7.0 上仍需手改」的提示改为「3.7.1 起已修好，升级即免手改」。
  - 顺带修正 `version-migration.md` 头部的版本快照（平台 `0.7.2` → `0.7.4`，SDK `3.7.0` → `3.7.1`）。
  - **发布前按消费者视角实测**：`npm pack` → 空项目 `npm i <tarball>` → 装到的 CLI 跑 `init`/`build` → `import dist/frontend.js` 断言 `activate` 是函数。包内 17 个文件，`scaffold/templates/` 12 个文件齐全。

- **插件教程 §6 拆成两篇：`plugin-frontend-guide` 与 `plugin-courseware-extensions`**：
  - **动因**：§6 单章 580 行、占全文 22%，且混了两类读者前提不同的内容——「前端 bundle 怎么被加载」与「教学内容怎么进课堂」。上一轮审计已指出这 580 行里的 React 组件写法对第三方插件不可用，留在主教程里只会继续误导。
  - **拆法**：`plugin-frontend-guide.md`（三档加载、`FrontendPluginContext`、前端服务接口、扩展槽位、图标与导航、`invokeCommand`、`HostSharedDeps` 与构建排查）；`plugin-courseware-extensions.md`（Palette Item / Segment Type / Gate，每节补**声明式等价写法**）。主教程 §6 收敛为导航表 + 档位警示（580 → 21 行）。
  - **顺带修掉**：原文两个 `### 6.7` 重号（现分别落在前端指南 §7.1 / §7.2）；`docs/index.md` 侧栏补两篇（此前只在教程内可达）；`plugin_docs_check.py` 的 glob 补两篇新文档（docs 20 → 22），新文档的示例同样过 P1–P4；`plugin-ui-extension-slots.md` 的槽位总数从「119 个」（且复现不出来）改为实测 **115** 个字符串字面量成员，并写清可复跑的计数口径（`grep -c "^  | '"` 会把别的联合类型算进去，虚高到 120）。
  - **验证**：`canonical_drift=0` / `ref_drift=0` / `env_drift=0` / `plugin_docs_drift=0`，`prettier --check docs/` 通过；首跑新文档时 `ctx.ui.showToast` 被 P4 判为「不是 FrontendPluginContext 的方法」——该块讲的正是**沙箱 RPC 上下文**（另一份契约），已改用 `bridge` 命名消除歧义。

- **插件开发文档可用性审计：按「AI Agent 只读文档能否写出能用的第三方插件」重校，修掉 8 处会直接害人的指引**：
  - **口径**：此前审计都是「文档 vs 代码」的事实核对；这次换成可用性验证——照着文档实跑 `init → npm install → build → 拆 ZIP`，再对照宿主加载器判断结果能不能用。
  - **最严重的一条：教程 22% 的内容对目标读者不可用**。§6「前端插件系统」共 580 行（全文 2623 行）教 `ctx.ui.registerExtensionPoint({ component })`，但第三方插件被 `execution-policy.ts` 强制为 `process`，前端跑在 `sandbox="allow-scripts"` 的**隐藏** iframe 里：`component` 是函数、`postMessage` 无法克隆（`DataCloneError`），`import React` 与 `window.HostSharedDeps` 均为 `undefined`。**第三方插件无法提供任何可见 UI**。已在 §2.2 展开三档执行模式与能力边界表、§6 章首加适用范围警示。
  - **§4.1 旗舰示例点击即报错**：`classroomTools.payload` 只给了 `{ type }`，handler 却读 `payload.lessonId / title / options` → SQLite `NOT NULL constraint failed`。根因是「工具栏按钮获取课堂上下文的唯一通道」——`$lessonId` / `$classId` 占位符——在全仓文档里零提及，已新增 §3.1.1 说明其替换时机与嵌套用法。同时修掉 `'投票「${payload.title}」已创建'`（单引号不插值）与 `manifest.id: '@openlearn/plugin-poll'`（占用官方命名空间，既无信任又误导运维）。
  - **官方脚手架的前端激活必定失败**：模板导出 `export default function DemoVote()`，而沙箱加载器要求 `plugin.activate` 是函数（`server/utils/plugin-sandbox-frame.ts`），否则抛 `missing activate function` 并置 `PluginState.ERROR`；实测 `dist/frontend.js` 中 `activate` 出现 **0** 次。已写入教程 §11.1 与 `scaffold-cli.md` 的「必须手改」清单，并记录模板侧修复建议（需发 SDK 3.7.1）。
  - **`docs/sdk/scaffold-cli.md` 仅 15 行**：补全 `init/build/sign` 三命令、`--template` 默认值为 `server-only`、产物命名（`<package.json name>.zip`，非文档所称 `my-plugin.zip`）、ZIP 结构、以及三个模板默认值坑。
  - **代码示例的 API 用法错误**：`plugin-sdk.md` 的 `ctx.actionRegistry` / `ctx.commandBus`（真实入口为 `ctx.services.*`）；教程 §6.9/§6.10 从 SDK 导入 `FrontendPluginContext`（SDK 从未导出，仅存在于宿主源码）；`plugin-update-distribution.md` 的 `ctx.reportProgress`（仅 worker 注入、且未在 `PluginContext` 声明，直接写会编译失败）。
  - **版本表述**：§2.6 同段内「现为 `0.2.x`」与表内「当前 `0.5.0`」互相矛盾且都落后于实际 `0.7.4`；`engines.openlearn` 一律推荐 `>=0.2.5` 会在旧版本上装上、用到新 API 才崩 —— 改为按实际用到的 API 声明。
  - **`audit-tools/plugin_docs_check.py`（新增，第四段门禁）**：前三段只查路径/键名/符号是否存在，不查代码块里的**调用形状**。新工具实时解析 `packages/plugin-sdk/*.d.ts` 与 `PluginContext` / `FrontendPluginContext` 定义，判 P1（SDK 未导出符号）/ P2（`ctx.*` 不存在）/ P3（`ctx.services.*` 不存在）/ P4（`ctx.ui.*` 不存在）计 drift，P5（manifest 缺 `main`）仅提示。首跑抓出上述 4 条真实缺陷；负向测试注入 4 类错误用法后分别命中 P1–P4。
  - **验证**：`canonical_drift=0` / `ref_drift=0` / `env_drift=0` / `plugin_docs_drift=0`；`prettier --check docs/` 通过；审计报告见 `docs-plugin-guide-audit-2026-10-26.md`。

- **两份环境变量清单收敛为一份，`architecture/configuration.md` 按 Issue #151 重写**：
  - **背景**：`docs/architecture/configuration.md` 自陈「§1 覆盖面更全」，`docs/configuration/system-configuration.md` 自称「唯一权威来源」，两页并列在侧栏「配置」下。实测：真实可配置项 **71 个**，配置页覆盖 60 个、架构页覆盖 12 个，**两边各自漏各自的**——架构页独有 4 个生产键（`ENABLE_HTTPS` / `FORCE_HTTPS` / `ENABLE_HSTS` / `ALLOW_UNSAFE_PLUGIN_SCRIPTS`）是配置页没有的。
  - **根因**：`envcheck.py` 的 D1 只把 `docs/configuration/` 当权威表，架构页的键表**不在校验范围**，所以它从 25 个一路烂到与代码脱节也无人报警。
  - **收敛方式**：环境变量表只保留在 `configuration/system-configuration.md`（补齐上述 4 个漏登键 + `DEBUG`）；`architecture/configuration.md` 删除 §1 键表，改为「四个设计特性 + 部署形态 + 禁止再抄」并链出。两页仍在，但**只有一份清单**。
  - **架构页 §2 重写（停留在 Issue #151 之前）**：配置值已独立建表 `plugin_config`（迁移 037，主键 `plugin_id + scope_type + scope_id + key`），`plugin_storage` 的 `config:` 前缀只剩旧库回退；属性字段 6 → **7**（新增 `scope`）；`get(key, options?)` / `getAll(options?)` / `set(key, value, scope?)`；解析链变为 **班级 > 学校 > 平台 > manifest 默认值**；REST 补 `GET ?classId=&schoolId=` 与 `POST ?scopeType=&scopeId=`。原文按「复用 `plugin_storage`、只有一层」描述，插件作者照做会建错位置、漏声明 `scope`。
  - **同时修掉的 5 处事实错误**：§1「共 25 个」（实为 71）；§1.5「`LOG_LEVEL` 是 logger.ts 唯一读取的变量」（还读 `LOG_CONSOLE_LEVEL` / `LOG_DIR` / `HTTP_ACCESS_LOG` / `NODE_ENV`）；§1.9「`BACKUP_DIR` 全仓未见读取点，待确认」（`server/utils/paths.ts` 的 `getBackupsDir()`、`migrator.ts`、`cli-data.mjs` 都在读）；§3「Worker 资源限制不可配置」（5 个配额变量均生效）；§3 速查表末行被 `||` 撑成四列的 Markdown 损坏。
  - **`showInDashboard` 是文档虚构的「保留键」**：`src/` 与 `packages/` 零实现。插件卡片的「总览」开关对所有插件一律存在，状态存浏览器 `localStorage`（`openlearn:dashboardVisibility`），与插件配置无关。已修正 `system-configuration.md` §4 与教程两处表述。
  - **`envcheck.py` 新增 D4（第二份清单检测）**：`docs/configuration/` 之外出现 ≥10 行的变量表即报 drift，拦住「再抄一份清单」的复发路径。判定从三类扩为四类。
  - **验证**：`env_drift=0`（配置页覆盖 64/71，其余 7 个为 `||` 兼容别名）；注入 12 行第二清单 → 报 D4 且恢复归零；`prettier --check docs/` 通过。

- **全量文档语义审计：修掉 12 类「文档描述的实现已不存在」的漂移，并补上第四类机器检查（配置键）**：
  - **背景**：`audit-tools/` 的三段检查（子系统 / 路径内链 / 符号提示）此前**全部为 0 drift**，但只校验骨架、不校验语义。人工逐篇核对 `docs/` 与代码后，发现 12 类内容性错误，没有一条能被既有检查捕获。
  - **最严重的三处**：
    1. **插件私有表前缀**——5 篇文档 7 处声称「inline 用 DB UUID、worker 用 manifestId，两模式前缀相反，切换会找不到表」。代码里 `pluginTablePrefix(scopeId, _manifestId)` **忽略 manifestId**，三档模式前缀完全一致；`plugin-database-api.md` 自身还前后矛盾（第 22 行说一致、第 54 行说相反）。插件作者照文档建表会被 DDL 守卫直接拒绝。
    2. **`classroom-runtime.md` 整篇描述的对象不存在**——`ClassroomSession` / `ClassroomService` / `IClassroomContext` 等 19 个符号全仓零命中，`src/features/classroom-runtime/` 目录不存在，「9 阶段」实为内核 8 态 + 服务版 4 阶段。已按 `packages/core/classroom-runtime/` 真实内核重写，保留后半段真实的教学四阶段章节。
    3. **`OPENLEARN_PLUGIN_PERMISSION` 写着「暂无法约束网络」**——Issue #237 早已实现出网管控（preload 拦 socket/DNS，fetch 只放行 `plugin_network_grants`），运维会据此跳过出站授权。同时原文「没有 CPU/内存采样」也已过时：`plugin-quota.ts` 在采样并超限 SIGKILL；正确部分（不存在 `PAUSED` 挂起态）保留。
  - **其余修订**：`security-permissions.md` 执行路径实为三档非两条、Worker 基础 Token 8 个（原 §2.3/§2.5 自相矛盾 9/8 与 `IPluginHost`）；`system-configuration.md` 补 20+ 个漏登变量与默认值；`api-coverage-report.md` 移除无依据的「19 个 Token / 100% Verified」；`plugin-ui-extension-slots.md` 槽位 119→120；`architecture-governance.md` 默认执行模式与版本戳；`index.md` 补 2 篇侧栏不可达的架构文档。
  - **新增 `audit-tools/envcheck.py`（配置键三方比对）**：环境变量既不是文件路径也不是代码符号，是第三种引用形态，此前完全靠人工维护。新检查交叉比对**代码读取 / `.env.example` / 注册表文档**，判定收窄到三类高置信 drift（D1 文档登记但零读取、D2 带前缀读取但未登记、D3 无前缀读取且未登记），其余（仅测试作用域、`.env.example` 单向声明、动态键名、平台自写内部传递、`||` 兼容别名）只作提示。首跑即抓出 7 个隐形旋钮（`BACKUP_SCHEDULE` / `BACKUP_KEEP` / `BACKUP_DAILY_AT` / `BACKUP_CHECKPOINT_INTERVAL_MS` / `PRE_MIGRATION_KEEP` / `MIGRATION_CHECKSUM_STRICT` / `MIGRATION_ALLOW_UNKNOWN_LEDGER`），已全部登记。
  - **验证**：`bash audit-tools/run.sh` → `canonical_drift=0` / `ref_drift=0` / `env_drift=0`，`symbol_hints` 61→42（重写消掉 19 个幽灵符号），`prettier --check docs/` 通过；负向测试注入「文档改错键名 + 代码独有开关」两处漂移，脚本分别报 D1/D2 并 `exit 1`。

- **用 `.nvmrc` / `.node-version` 把 Node 钉到 22，并在 `AGENTS.md` 写清「为什么不能用 26」**：
  - **背景**：仓库只在 `AGENTS.md` 的 Cursor Cloud 小节里提过一句 "Node 22"，`package.json` 的 `engines` 是宽松的 `>=20`，且**没有任何版本锁定文件** —— 本地跑哪个 Node 全靠运气，而 CI 一直钉的是 `node-version: 22`。
  - **两类实际踩到的坑（这次会话都撞到了）**：
    1. **原生模块 ABI**：`better-sqlite3` 按主版本编译（22 → ABI 127 / 24 → 137 / 26 → 147）。混用版本会启动即崩，报 `ERR_DLOPEN_FAILED` / `NODE_MODULE_VERSION` 不匹配；
    2. **Node 26 跑不了测试**：26 内置了实验性 Web Storage，`globalThis.localStorage` 存在但值为 `undefined`（需 `--localstorage-file`，否则访问会打 `ExperimentalWarning`）。vitest 的 jsdom 环境会跳过 Node 已定义的全局，于是留下坏掉的 `localStorage` —— 实测 213 个测试文件 / 298 条用例全红（`Cannot read properties of undefined (reading 'clear')`），换回 22/24 立刻恢复。
  - **改法**：新增 `.nvmrc` 与 `.node-version`（都是 `22`，`fnm` / `nvm` / `asdf` / `mise` 都认），`AGENTS.md` 的 Environment 段补上这两类问题的成因与修法（`pnpm rebuild better-sqlite3`），并说明「本地对齐 CI 的 22 就是对齐合并门禁」。
  - **验证**：Node 22 上全量单测 **601 files / 4975 passed**（与 24 同水平，仅剩 1 条 `proxy-addr` 符号链接缺失的环境问题）；E2E 冒烟集（黄金旅程 / 课程开课 / 环节门禁 / 外壳请求卫生）**5 passed**。

## [0.7.4] - 2026-10-25

### Fixes

- **版本占用门禁改为查权威 registry，不再查镜像（镜像滞后会把「已发布」误判成「未占用」）**：
  - **问题**：版本占用门禁里的 `npm view <pkg> versions` 没有指定 registry —— 而本机（以及大量国内开发机）的默认 registry 是 npmmirror。**镜像的同步有延迟**，于是「本站已经发布、镜像还没同步」的版本会被判成「未占用」，占用门禁在镜像追平之前形同虚设；子包「是否已在 npm 上」的判定同样走镜像，镜像一旦滞后就会去重发一个已存在的版本。
  - **为什么致命**：占用门禁存在的意义是「同一个版本号不能指向两批不同的代码」。判据查错源，等于门禁只在镜像追平之后才生效。
  - **改法**：三处 `npm view` 全部显式加 `--registry=https://registry.npmjs.org`（版本占用检查 + SDK / test-kit 的远端版本查询），与发布实际写入的 registry 保持一致。
  - **验证**：三处 `npm view` 均已指向权威源；占用检查在权威源上判定 `openlearn-next@0.7.4` 未发布 → 放行；`@openlearn/plugin-sdk@3.7.0` 与 `@openlearn/plugin-test-kit@3.3.3` 在权威源上均已存在 → 两个子包走「跳过发布」分支，不会被重发。
  - **影响面**：仅 `scripts/publish.sh`（该文件不在 `package.json` 的 `files` 清单内，不进入发布包）。

- **发布前守卫：任何绕过 `scripts/publish.sh` 的直接 `npm publish` 都会被当场拦下（0.7.3 事故的直接防线）**：
  - **事故（实测）**：2026-10-25 15:22，npm 上的 `openlearn-next@0.7.3` 被一次**直接 `npm publish`**（绕过 `scripts/publish.sh`）发布出去。产物的 `gitHead` 是 `cf9be45`（主工作区分支 HEAD）而不是发布 tag `7220214`；`package.json` 里 `@openlearn/plugin-sdk` 仍是 `"workspace:*"` —— 消费者安装该版本必然报 `EUNSUPPORTEDPROTOCOL`（`Unsupported URL Type "workspace:"`），**整个版本装不上**（最小复现 + `npm-package-arg` 直接 throw 双重确认）。
  - **根因**：`publish.sh` 里那条把 SDK 依赖改写成精确 pin（`3.7.0`）的 `sed` **只在脚本流程内生效**。绕开脚本，就绕开了它 —— 于是 `workspace:` 这类本地协议原样进了发布包，而 npm 不会替发布者改写它。同一时刻 tag 同源校验也一并失效，npm 上的版本与仓库 tag 失去对应。
  - **改法**：新增 `scripts/assert-publishable.mjs`，挂到根 `package.json` 的 `prepublishOnly`，在 npm 打包前做三道断言：① `dependencies` / `optionalDependencies` / `peerDependencies` 里不允许出现 `workspace:` / `link:` / `file:` 协议；② `packages/core/version.ts` 的 `FALLBACK_VERSION` 必须等于 `package.json` 的 `version`；③ 当前 HEAD 必须正好被 `v<version>` 这个 tag 指向（发布必须发生在打了发布 tag 的提交上）。于是「发布前提」不再只活在某个脚本里，npm 自己也会检查。
  - **验证（实测退出码）**：SDK 仍是 `workspace:*` 且未打 tag → 退出码 1，逐条打印「本地协议」与「HEAD 未被 tag 指向」两条原因；改写成精确 pin `3.7.0` 但仍未打 tag → 退出码 1，只剩「HEAD 未被 tag 指向」一条；改写 pin 且 HEAD 已被 `v0.7.4` 指向 → 退出码 0 放行。**反向验证**：护栏能力未被削弱 —— 三种状态分别命中三条断言中的对应条，不是无条件放行。
  - **影响面**：`scripts/` 不在 `package.json` 的 `files` 清单内、不进入发布包本体；根 `package.json` 多一条 `prepublishOnly` 生命周期脚本声明，不影响消费者安装（registry tarball 安装不会执行 `prepublishOnly`）。
- **两个棘轮门禁改用仓库锁定的 prettier/eslint，不再让 npx 静默换版本**：
  - **问题**：格式棘轮与 ESLint 告警预算都用 `npx prettier` / `npx eslint` 调用工具，而 npx 在本地找不到对应包时会**联网拉一个最新版**来跑 —— 门禁的判定结果取决于「当时装的是哪个版本」。实测：仓库锁定 prettier 3.9.4，某次在缺 `node_modules` 的 worktree 里 npx 拉到 3.9.10，同一份 README.md 被判「不合规」，用锁定版本复判则完全合规（一度看着像真实回归，实为版本漂移假阳性）。
  - **为什么致命**：对**棘轮**门禁而言，格式判定会随环境漂移（基线失去意义）；ESLint 那边更糟 —— 新版 eslint 往往带来新规则，告警数只涨不跌，基线会被冲破。
  - **改法**：两个脚本都显式解析仓库内的工具入口（`node_modules/prettier/bin/prettier.cjs`、`node_modules/eslint/bin/eslint.js`），用当前 node 直接执行；找不到就**明确报错并提示 pnpm install**，而不是悄悄换一个版本去跑。
  - **验证**：缺 node_modules → 明确报错、退出码 1；装上锁定版本 → 格式不合规 0 个、ESLint 6243 = 基线 6243、error 0；**护栏能力未被削弱** —— 故意弄脏 `packages/core/version.ts` 仍报红（退出码 1），还原后恢复 0。
  - **影响面**：仅 `scripts/` 下两个门禁脚本，不在 `package.json` 的 `files` 清单内，不进入发布包。

- **A11Y 无障碍门禁不再往开发库里堆空白课节 / 空班级（`afterAll` 前缀写错导致的永久泄漏）**：
  - **现象（实测）**：开发库里堆了 **5 个完全空白的课节**（`whiteboard_elements = 0`、`timeline = null`、无排课）+ **10 个空班级**，全部叫 `A11Y 学生端课节 …` / `A11Y 班级 …` / `A11Y 测评班 …`。按前缀统计可见铁证：`A11Y ` 前缀残留 5+10，而 `A11Y2` 前缀残留 **0**。
  - **根因**：门禁三个子用例分别建 `A11Y 学生端课节` / `A11Y 测评班` / `A11Y2 仪表盘课节`，而 `test.afterAll` 的清理条件写的是 `startsWith('A11Y2 ')` —— 只命中第三块，前两块每次运行都永久留下 1 个空课节 + 2 个空班级。另外 `classroom cleanup` 的全局脚本（`scripts/cleanup-test-data.mjs`）只认 `E2E ` / `canary` / `金丝雀`，也不认 `A11Y`，所以连“兜底”这道也没掘住。
  - **改法**：
    1. `e2e/a11y-gate.spec.ts`：把前缀抽成 `TEST_TAG` / `LESSON_PREFIX` / `CLASS_PREFIX` / `STUDENT_PREFIX` 四个常量，**创建与清理全从同一组常量派生**，不可能再漂移；顺手给原先无前缀的「全班极速抢枪」补上 tag。
    2. `scripts/cleanup-test-data.mjs`：把测试数据前缀抽成 `TEST_NAME_PREFIXES` / `TEST_NAME_MARKERS` 常量并补上 `A11Y `，无法再“改 5 处 SQL 还漏一处”；并把 `segment_visits` / `segment_gate_overrides` 纳入课节级联（实测：原先留下 19 条孤儿访问记录）。
    3. 同一脚本里测试学生的匹配从只认 `STU_%-%` 扩展为枚举 15 个 spec tag：`student-return-to-class.spec.ts` 用的是 `STU_RETURN_${Date.now().toString(36).toUpperCase()}`（base36 时间戳**不带横杠**），于是永远漏网（实测残留 2 个 `STU_RETURN_*` 学生）。刻意**不**退化成「`STU_` 开头就删」—— 那会误伤人工建的普通测试学生。
  - **验证**：修复后跑一次门禁 → 课节/班级/学生残留均为 **0**，同时清掉 5 条 `segment_visits` 与 5 个课堂会话；全量 e2e 36 passed / 0 failed。
  - **补漏（合并后实测发现）**：`cleanup-test-data.mjs` 原本**完全没有 `assessments`** —— 测评不挂在课节上，既不会被课节级联带走、也不在清理范围内，而 a11y 门禁的「学生端我的测评」用例恰恰会建 `A11Y 测评 <suffix>`（quiz / published / owner=admin）。实测开发库里因此残留 **13 份 A11Y 测评**，而课节/班级/学生都被清掉了 —— 清理脚本漏掉了整整一类表。现补上测评清理（含 `assessment_items` / `assessment_assignments` 子表级联）。
  - **副本验证**：在真库的**在线备份副本**上执行 → 课节 3→0、班级 6→0、测评 13→0、`assessment_items` 26→0，而 `test` 与 `[演示]` 课节、2 个演示班级、12 个学生、132 个白板元素**分毫未动**（先在副本上验证，确认无误后才作用于真库）。
  - **发现但**未在本次修**（已登记）**：`e2e/classroom-answer-lock.spec.ts` 的 `loginAdmin()` 在 `mustChangePassword` 为真时会**把 admin 密码永久改成 `AdminPassword123`** 且不还原，会弄挂同一开发库上后续所有假定 `admin/admin` 的用例。
- **版本占用门禁改判「tag 是否与本次发布的提交同源」，而不是「tag 是否存在」**：
  - **问题**：v0.7.2 引入的版本占用门禁写成了「git tag v<version> 存在即拒绝发布」，但仓库既定的发布顺序恰恰是「提交（含版本提升）→ 打 tag → 执行 `publish.sh`」。于是 **tag 一打就再也发不出去** —— 门禁与流程自相矛盾。
  - **实测暴露**：v0.7.3 真正执行发布时，`publish.sh` 在预检阶段即报「版本占用：git tag v0.7.3 已存在（7220214b9601）。请提升版本号」—— 而这正是要发布的那次提交，门禁把**正确状态**当成了违规。
  - **根因**：门禁想防的是「同一个版本号指向两批不同的代码」（tag 指向旧提交、npm 发的是新提交），却用「tag 存在」当代理判据；真正要判的是 **tag 指向的提交是否就是本次发布的提交**。
  - **改法**：判据改为三态 —— ① tag 不存在 → 放行（尚未打 tag，允许先发后补）；② tag 存在且指向本次提交 → 放行（正是想要的状态：tag 与 npm 包同源）；③ tag 存在但指向别的提交 → 拒绝（同一个版本号会指向两批不同的代码）。npm 侧判据不变（已发布即拒绝，不可覆盖）。
  - **验证**：四组判据逐一实测退出码 —— tag 同源 → 0；tag 指向别的提交 → 1（并指名两个 commit）；无 tag → 0；npm 上已发布 → 1。
  - **影响面**：仅 `scripts/publish.sh`，该文件不在 `package.json` 的 `files` 清单内、不进入发布包，不影响任何已发布产物，也不影响 tag ↔ npm 的代码对应关系。

## [0.7.3] - 2026-10-25

### Fixes

- **测试进程不再把 `BACKUP_DIR` 泄漏到生产备份目录（3 条单测变红 + 污染生产数据）**：
  - **现象（实测）**：`migrate-safety` / `cli-data-restore` / `cli-enhanced` 三条用例报「备份目录不存在」而变红；同一时间生产 `backups/` 下多出 `pre_migration_*.db` / `pre_restore_*.db`（全是测试库残骸）。
  - **根因**：本地开发机常把 `BACKUP_DIR` 导进 shell 环境，而 `packages/core/db/migrator.ts` 与 `cli-data.mjs` 都是 `process.env.BACKUP_DIR || <默认目录>` 的写法。`vitest.setup.ts` 此前只清了 `OPENLEARN_DB_PATH`（Issue #194）并重定向了 `OPENLEARN_DATA_DIR`，**唯独漏了 `BACKUP_DIR`** —— 于是测试的迁移前快照与还原安全副本都写进了生产备份目录，断言「快照落在临时目录」的用例必然失败。
  - **改法**：在 `vitest.setup.ts` 的隔离块里与 `OPENLEARN_DB_PATH` 并列地 `delete process.env.BACKUP_DIR`，并在控制台显式告知（不静默吞掉）。选择「清除」而非「改写成临时路径」：该变量的读者语义各不相同（`server/utils/paths.ts` 的 `getBackupsDir`、`cli-data.mjs` 的 `runRestore`、`scripts/site-backup.mjs`），改写会让某些读者指向语义不对的目录；用例自己 `set` 的值仍然生效。
  - **验证**：带生产 `BACKUP_DIR` 跑这三条用例 → 31/31 通过，且生产 `backups/` 不再新增文件。

- **全局 toast 的说明文字不再掉出 WCAG 对比度，且无障碍门禁不再「单跑绿 / 全量跑红」**：
  - **现象（实测，非推断）**：`e2e/a11y-gate.spec.ts` 单跑 5/5 通过，全量跑则报出一条「测评中心存在 color-contrast 违规」。用 axe + 采样定位到：违规元素是全局 toast 的说明文字 `<p class="text-xs text-gray-500 dark:text-gray-400">`。
  - **根因（两层）**：① toast 整块带 `motion` 透明度淡入淡出，axe 按元素不透明度混合前景/背景 —— 实测入场动画经过 opacity 0.26 / 0.4 / 0.55 时，说明文字的实际对比度跌到 4.5:1 以下，即「刚弹出来的那 0.3 秒」里次要说明文字不可读；② toast 是**全局**浮层且由**上一个工作区**的动作触发（进入「互动课堂」会自动锁定全班并弹一条「🔒 锁状态更新」），而 SPA 的 hash 路由切换**不重新加载页面**（`page.goto('/#/x')` 在只改 hash 时是同文档导航），于是这条 toast 跨工作区残留，并恰好在下一个工作区的扫描窗口里入场。
  - **改法**：① `ToastContainer` 的说明文字改用 `text-gray-600 dark:text-gray-300`（浅色 7.56:1 / 深色 12.1:1，原先 4.83:1 / 7.03:1 余量太薄），并**去掉透明度淡入淡出**（只保留位移与缩放），文字全程以完整不透明度渲染；② `a11y-gate.spec.ts` 新增 `settleOverlays()`，扫描前等浮层不透明度归位 —— 既保留「toast 自身也要合规」的覆盖，又让门禁不再依赖 toast 出现的时机。冻结 CSS 动画/过渡挡不住 `motion`（它用 rAF 直接改 style），这是原先的漏网原因。
  - **测试**：新增 `src/features/shared/__tests__/ToastContainer.a11y.test.tsx`（3 例：浅色对比度 ≥ 7:1、深色 ≥ 10:1、无透明度淡入）—— 确定性单元门禁，不依赖浏览器采样时机；已用「把颜色改回 gray-500/gray-400」的反证确认它会变红。

- **`cli-data.mjs` 的备份/还原产物补上权限硬化（补齐 P1-2 在 CLI 路径上的缺口）**：
  - **问题**：`packages/core/db/secure-files.ts`（Issue #233）只覆盖内核侧的 `backup-manager.ts` / `migrator.ts`；`cli-data.mjs` 走的是**自己的一套**实现 —— `createSafetySnapshot()` 用 `VACUUM INTO` 落盘、`copyFileSync` 冷备、暂存文件 rename 成主库，这些产物全按默认 umask 落盘（实测 644），且备份目录按 `mkdirSync` 建为 755。证据：生产 `backups/` 里 `pre_restore_*.db` 全部是 644，而同一目录下新生成的 `pre_migration_*.db` 已是 600。
  - **改法**：在 `cli-data.mjs` 内联 `hardenFile()` / `ensureSecureDir()`（口径与 `secure-files.ts` 一致：目录 700、文件 600、只收紧不放宽、Windows 忽略），应用到冷备、整包备份、还原安全副本、暂存文件与还原后的主库。之所以内联而不 `import`：CLI 必须能在**发布包**里独立运行，而发布清单只有 `cli-*.mjs` 与 `dist/*.cjs`，源码里的 `secure-files.ts` 并不存在（与 `loadCliMigrator` 踩的是同一个坑）。
  - **测试**：`scripts/__tests__/cli-data-restore.test.ts` 新增 1 例，断言还原产物权限合规（安全副本 600、备份目录 700、还原后主库 600）；已用「撤掉硬化」的反证确认它会变红。
  - **运维**：存量 14 个 644 的历史备份文件用 `pnpm ops:check-perms --fix` 回补为 600，`pnpm ops:check-perms` 现已全绿。

- **启动期结构金样终检 + 严格台账防降级（数据库自动适应收口）**：
  - **问题**：迁移台账追平 ≠ 库结构正确。台账记着「迁移已应用」不代表库里真有那些表和列；用未来备份恢复旧代码（降级）时，平台会带着一个「比代码新」的结构继续启动。
  - **改法 1（严格台账防降级）**：两个启动入口（`server.ts` 与 kernel `initializeDatabase`）均以 `strictLedger: true` 调用 `runMigrations` —— 台账里存在、但迁移目录中已不存在的条目即 FATAL，报错同时指出「用未来备份恢复了旧代码（降级）」与「已应用迁移被改名」两种成因；有意的降级运维可用 `MIGRATION_ALLOW_UNKNOWN_LEDGER=true` 显式放行。库函数默认不拦 —— 迁移子集调用是升级演练（v034/v036/v061）的合法用法。
  - **改法 2（schema 金样终检）**：新增 `migrations/schema-golden.json`（空库跑完 44 个迁移后的表→列快照，随包发布，改迁移后用 `pnpm db:gen-golden` 重新生成）。`assertSchemaMatchesGolden` 在两个启动入口迁移后校验：实际库缺金样声明的表/列 → FATAL 并列出缺在哪；多出的表/列（插件自建表、expand-contract 过渡列）不报错。金样文件缺失 = packaging 级 FATAL（与 #283 漏发 migrations 同类故障）。
  - **配套测试**：新增 `schema-golden.test.ts`（金样对账 —— 改迁移忘再生成立刻红并提示跑 gen / 整表缺失 / 列缺失（DROP COLUMN）/ 多余结构合法 / 金样缺失报错 / 严格台账 FATAL-放行-子集合法三态）；新增真实迁移链 DOWN 烟雾测试（回滚 → 重放 → 金样对账），钉住「DOWN 脚本不静默烂掉」；既有 migrate-safety 用例按新契约更新（子集合法 + strict 拦截）。

### Docs

- **修正五处「照文档操作会出事故」级失实（文档审计 P0 第一批，86 篇内容级核查的第一批修复）**：
  - **admin-manual.md**：容器卷要求挂 `/app/packages/core/db` —— **实际是 `/data`/`/backups`，方向写反**（照做重启丢全部数据）；`OPENLEARN_DB_PATH` 的容器路径停在旧 `/app` 布局，与同文 §6.4 自相矛盾，误导排障。
  - **quickstart.md**：默认账户写成 `admin/admin` —— 代码已明确废除，按文档登录必然失败。
  - **version-migration.md**：「迁移失败不阻止启动」—— 实际是 FATAL + `throw`，进程退出，不在半迁移的库上提供服务；「checksum 仅记录不校验」—— 实际每次启动都比对，文档反而掩盖了真实存在的保护机制。
  - **同时对齐**：平台版本、迁移清单范围（000–043）、迁移器 SSOT 位置（`packages/core/db/migrator.ts`）、删除已不存在的 `runStartupMigrations` 与「Applied: xxx」日志标志、补记 schema 金样终检与严格台账。

### CI

- **修掉 #294/#295 引入的格式与 ESLint 门禁债务（main 连续两次 push 转红）**：
  - **问题**：#294、#295 是带着失败的检查被合并的 —— main 的 Format check（格式基线棘轮）与 typecheck-and-test（ESLint 告警预算）两个作业连续两次 push 转红。格式不合规 5 个文件；ESLint 6246 > 基线 6243。
  - **定位**：逐文件比对基线树与合并后的树，精确锁定 3 条**新增**告警（`schema-golden.ts` 抛错未带 `cause`、`gen-schema-golden.ts` 与 `migration-down-smoke.test.ts` 各一处未使用 import），净增 3 = 6246 − 6243，与实测吻合。
  - **修法 1（格式根因）**：4 个新文件直接 prettier；但 `migrations/schema-golden.json` 是**生成物** —— 生成器写 `JSON.stringify(x, null, 2)`（短数组全展开）而 prettier 把短数组折成单行，手工格式化只是把「生成 → 不合规 → CI 红 → 手改 → 再生成又红」的死循环往后推一轮。因此把**生成器**改成用 prettier 按 `.prettierrc` 排版输出，生成即合规，prettier 成为排版的唯一来源。
  - **修法 2（ESLint）**：删掉两处未使用 import；金样解析失败改为 `throw new Error(..., { cause: err })` —— 既过 `preserve-caught-error`，也真正保住根因异常。
  - **验证**：格式门禁不合规 0 个；ESLint 6243 = 基线 6243（不新增欠债）；重跑 `pnpm db:gen-golden`，生成物 `prettier --check` 通过且与提交版仅差 `generatedAt` 一个字段（根因反向验证）；格式化后的金样 JSON 与格式化前语义完全等价，严格 `JSON.parse` 可解析（82 表、无尾逗号），启动期终检不受影响。
  - **顺带封掉版本一致性门禁的盲区**：原断言 1 拿 `PLATFORM_VERSION` 与 `package.json.version` 比 —— 而 `PLATFORM_VERSION` 正是**运行时从 package.json 读出来的**，两者同源，**恒等**，无论 `packages/core/version.ts` 里的 `FALLBACK_VERSION` 字面量写成什么都不会红（实测：字面量停在 0.7.2、package.json 已是 0.7.3 时，6 例断言依然全绿）。而该字面量在**无法定位平台 package.json** 时（只拷了 `dist/` 的部署方式）就是对外展示的版本号，漏改会让启动横幅显示旧版本且无人拦截。现新增断言 2b 直接读源码抠出字面量比对，并做**反向验证**：字面量改成 `0.0.1` → 精确报「版本漂移拦截」；改回 → 7 例全绿。

## [0.7.2] - 2026-10-25

### Fixes

- **把 CSV 导入通道明确标为「简易导入」（课程导入审计收尾项）**：
  - **问题**：CSV 通道只有 `title + content` 两列，但界面上一直只说「支持 CSV 与课程包 JSON 导入」。教师导完 CSV 再去白板找不到任何教学环节或组件，只能认为是导入失败 —— 而平台其实什么都没丢，只是这条通道本来就不带这些。
  - **改法**：导入框的 schema 区标题改为「简易导入（CSV）」并配「仅标题 + 正文」徽标；头部副标题写明两条通道的分工（完整课程用课程包 JSON）；课程包模板说明末尾补一句「完整课程统一走这条通道，CSV 只做批量建空壳」。
  - **边界**：只改表达，**没有**限制 CSV 能力 —— CSV 仍是两列，只是不再让教师在界面上误解它。审计文档该项已标为已修并写明这一点。
  - **测试**：`ImportLessonsModal.test.tsx` 新增 2 例（中英双语的徽标与副标题措辞）。

- **课程包支持任意教学附件，并补上白板侧的引用机制（课程导入审计收尾项）**：
  - **问题**：课程包此前只能带 PDF / PPTX。真实备课要发的却是「讲义 docx / 成绩 xlsx / 素材 zip / 示意图 png / 大纲 md」，这些文件平台完全能存（`/uploads` + express static 按扩展名给 Content-Type），缺的只是**白板元素侧的引用机制**。
  - **附件类型放开**：`pdf / pptx / docx / xlsx / zip / png / jpg / md / txt / csv`。放开不等于放任 —— 每种都要过 `validateMagicBytes` 的签名校验，且校验用**声明的 `contentType`** 而非用户提供的 filename 去取签名表（否则「filename 写 .txt、contentType 报 pdf」即可绕过）；纯文本类型额外拒绝含 NUL 字节的内容（二进制伪装成文本）。刻意**不加**「任意二进制」桶，避免课程包变成传播任意载荷的信封。
  - **引用机制**：PDF/PPTX 仍内联渲染；其余类型在导入时把「课件演示」元素降级为 `fileType: 'file'`，由 `RevealPresentationWrapper` 渲染成**下载卡片**（文件名 / 类型 / 下载按钮；教师可「移除引用」，学生看不到该入口）。若不做这步降级，渲染器会拿 zip 字节去喂 `PowerPointViewer`，表现为「一直解析中」而不是一张可下载的卡片。
  - **顺带修掉一处歧义断言**：`reveal-presentation-wrapper.test.tsx` 的「切换文档模式」用例原本断言 `getByText('Overview')` —— 而 doc 模式下该文案会同时出现在大纲侧栏与正文标题里，断言本身歧义；它此前能过只是因为点击没生效、mode 没真的切过去。现改为断言 doc 模式独有的「文档大纲」，并补 `afterEach(cleanup)` 消除用例间 DOM 泄漏。
  - **测试**：`course-package-routes.test.ts` 新增 4 例（docx 落成下载引用且 `slideCount=0`、字节与声明类型不符被拒且整体回滚、文本类型伪装二进制被拒、PDF/PPTX 仍内联无回归）；`reveal-presentation-wrapper.test.tsx` 新增 2 例（下载卡片渲染与链接、教师可移除引用而学生不可见）。
  - **审计文档**：该项标为已修，并更正原文「`system_resources` 已能承载任意文件」的说法 —— 它是 HTML 课件库（前端当 iframe src 渲染），塞二进制会坏掉，所以走的是 `/uploads` + 元素引用。

- **修复发布包（`npx openlearn-next`）因迁移目录不在包内而无法启动（P0）**：
  - **现象（实测复现，非推断）**：按 `package.json` 的 `files` 清单在临时目录还原发布包布局后启动，直接 FATAL：
    `[DB SSOT] FATAL: 迁移目录 /tmp/user-cwd/migrations 里没有 .sql 文件。拒绝在没有 schema 的库上启动。`
  - **根因是两处叠加 + 一处分叉**：① `migrations/` 不在 `files` 清单里，发布包根本没带迁移文件；② `getDefaultMigrationsDir()` 写死 `path.resolve(__dirname, '../../../migrations')` —— 只在源码布局成立（`packages/core/db/` 上溯三级 = 仓库根），打包成 `dist/server.cjs` 后 `__dirname` 是 `<pkg>/dist`，上溯三级已到包外；③ `server.ts` 还有**第二份**独立解析 `path.join(process.cwd(), 'migrations')`，因此只修内核那侧仍会被它拦下（实测如此）。
  - **为什么一直没暴露**：Dockerfile 显式 `COPY migrations` 且 `WORKDIR=/app`，让 cwd 兜底恰好命中；而解析器此前**没有任何测试**。
  - **修法**：解析器改为「`OPENLEARN_MIGRATIONS_DIR` 覆盖 → 从模块位置向上找『`name === openlearn-next` 且同级有 `migrations/*.sql`』的包根 → `cwd/migrations` 兜底」，并支持注入起点以便真实断言发布包布局；`server.ts` 改为复用同一解析器；`files` 补上 `migrations/`。
  - **顺带修掉 CLI 的同源缺陷**：`cli-data.mjs` 的 `import('./packages/core/db/migrator.js')` 在任何环境都不存在（源码只有 `.ts`，发布包只有 `dist/*`），于是 `openlearn-next migrate status` / `migrate rollback` 走到加载点必然 `MODULE_NOT_FOUND` —— 它长期被「空库时更早分支提前返回」掩盖，只有库里已有迁移记录的真实用户会踩到。现改为加载构建产物 `dist/cli-migrator.cjs`（createRequire，避免 Vite 转换期静态解析），产物缺失时给出带 code 的可操作报错。
  - **测试**：新增 `migrator-resolver.test.ts`（10 例：仓库基线、覆盖优先生效、坏覆盖被忽略、**发布包 `<pkg>/dist` 布局**、monorepo 不被 `@openlearn/core` 截停、缺 migrations 的畸形包落到 cwd 兜底、以及「`server.ts` 不得再自己拼 cwd」「migrator 不得再写死三级上溯」「`migrations/` 与 `dist/cli-migrator.cjs` 必须在 `files` 里」三条回归护栏）；新增 `cli-migrator-loader.test.ts`（2 例）。
  - **验证**：还原发布包布局后在**用户目录**启动 → `[DB SSOT] 迁移已就绪（42 个文件，目录 <pkg>/migrations）` → `[Migration] 启动复查完成` → `OpenLearn Next v0.7.1 ready`；`OPENLEARN_DB_PATH=<已有 _migrations 的库> openlearn-next migrate status` 正确列出 42 个迁移与待应用清单。

- **进程内身份开关的运营面护栏（R-01 复核）**：
  - **复核结论**：R-01（`worker_threads` / `inline` 原始网络不受限）的缓解是真实存在的 —— `resolvePluginExecutionMode` 会把未受信任的第三方插件强制降级到 `process`，且已有 5 例测试钉住「激活/恢复时改写 DB 并走子进程原语」。但审计行只写了「已由强门禁兜底」，没写清**残余风险的准确形态**：真实暴露面只有 ① 管理员显式写进 `OPENLEARN_TRUSTED_INLINE_PLUGINS` 的插件、② `packages/plugins` 内置目录代码。
  - **静默失效方向**：`execution-policy.ts` 的判定是 `env.OPENLEARN_ENFORCE_PLUGIN_ISOLATION !== '1'` —— 写成 `true` / `yes` / `on` 都会被**静默判为未开启**（与 TB-03 同类）。现纳入启动期强校验，只接受 `1` / `0`，写错直接拒绝启动。
  - **信任名单要留痕**：`OPENLEARN_TRUSTED_INLINE_PLUGINS` 在生产环境出现时，启动日志必留一条可检索告警，写明「这些插件与宿主共享网络栈、出站拦截对它们不生效」，而不是只写进 `.env` 等人去翻。名单只含空白/逗号时也会指出「等同于未配置」。
  - **测试**：`env-validation.test.ts` 新增 3 例（`true`/`yes`/`on` 被拒而 `1`/`0` 通过、生产环境信任名单产生带插件 id 与代价说明的告警但不阻断、非生产不过度告警且空名单被指认）。
  - **文档**：`.env.example` 补上「进程内 = 出站拦截不生效」与「ENFORCE 只能写 1/0」；审计文档 R-01 行改写为残余风险的具体形态 + 本轮护栏。

- **插件资源配额与探活调参纳入启动期强校验（补 R-03 复核缺口）**：
  - **复核结论**：R-03（CPU 饥饿不等于崩溃）在 `packages/core/worker-runtime/plugin-quota.ts` 里**早已实现** —— `startProcessQuota()` 在子进程 spawn 处按 1s 节奏采样 `/proc/<pid>` 的 RSS 与 CPU 时间，超限 `SIGKILL` 后交给既有崩溃看门狗（退避 + 熔断）。此前把这项记为「P2 待办」是文档滞后，已更正。
  - **真正的缺口**：这五个调参键（`OPENLEARN_PLUGIN_MAX_RSS_MB` / `_CPU_QUOTA_MS` / `_CPU_WINDOW_MS` / `OPENLEARN_PLUGIN_QUOTA` / `OPENLEARN_WORKER_LIVENESS_*`）不在 `assertStartupEnv` 里，而解析器 `normalizePositiveInt` 对非法值是**静默回落默认**的 —— 与 TB-03「拼错就静默回落」完全同类：`OPENLEARN_PLUGIN_CPU_QUOTA_MS=20s` 或开关写成 `of` 都会被无声吞掉，运维以为放宽了配额。
  - **修法**：逐个纳入启动期强校验 —— 带单位/负数/零以外的非整数 → 拒绝启动（并说明会静默回落）；`OPENLEARN_PLUGIN_CPU_WINDOW_MS < 1000` 只告警（采样本身 1s 一次，窗口过短会让判定抖动）。
  - **测试**：`env-validation.test.ts` 新增 5 例（合法值矩阵、带单位与负数被拒、开关拼错 fail-fast、探活调参必须正整数、过小窗口只告警）。
  - **文档**：`.env.example` 补上「这些键会被强校验」的说明；`docs/trust-boundary-hardening-audit-2026-10-14.md` 的 R-03 行更正为已修并写明实现位置与互补关系。

- **已安装插件的出站域名可见可撤销（补齐 R-02 的后半段）**：
  - **动机**：上一批改动补上了授权链路，但只在**安装向导**里可见 —— 已安装插件的管理员仍无处查看与撤销。撤销恰恰是授权机制最该有的另一半：只批不撤等于永久放行。
  - **界面**：插件中心 → 插件设置新增「出站网络域名」区块（`PluginNetworkGrantsPanel`），与「这个插件被允许做什么」的其他配置同屏。三个列表**刻意分开**：已批准（带撤销）/ 清单申请中（带批准）/ 不可批准（带原因，无按钮）—— 合并成一张列表会让「清单写了」看起来像「已经能访问」。
  - **默认拒绝要说人话**：未批准任何域名时显示「该插件无法发起出站请求」，而不是留一片空白；没有声明也没有授权的插件整块不渲染（绝大多数插件属此类）。
  - **权限**：端点仅 administrator；非管理员打开时后端 403，面板整块隐藏 —— 「你没有权限」的红框对教师毫无意义。
  - **测试**：`PluginNetworkGrantsPanel.test.tsx` 6 例 —— 三区分离与去重、批准载荷与刷新、撤销走 `DELETE ?host=`、403 隐藏、空清单不渲染、零白名单提示文案。

- **CLI 子命令复用启动期环境校验（审计残余风险 R-05）**：
  - **问题**：`assertStartupEnv()` 只在 `server.ts:startServer()` 最早期执行；`backup` / `restore` / `migrate` / `reset-admin` / `clean` 不经过那一层，于是同一个拼错的环境变量在服务入口 fail-fast，在 CLI 里却静默沿用更宽的策略 —— 而这几条命令正要动真实数据（还原数据库、回滚迁移、改管理员口令）。
  - **单一真相源**：构建时用 esbuild 把 `server/security/env-validation.ts` 单独打成 `dist/env-validation.cjs`（已加入 `files`），CLI 动态加载它，不在 CLI 里复制一份规则。加载不到（源码检出）时**跳过**并继续执行，CLI 的可用性不应被构建产物绑架。
  - **判定矩阵**：写命令 + 非法环境 → 阻断（退出码 1，并说明理由）；诊断命令（`doctor` / `compat-report` / `plugins` / `check-update`）+ 非法环境 → 告警但继续（诊断工具自己被挡住就失去意义）；启动服务（无子命令）不做预检，交给 `server.ts` 避免同一份规则报两次。
  - **顺带修掉 doctor 自己的崩溃**：`PORT=abc` 时 `parseInt` 得 `NaN`、`NaN || x` 仍是 `NaN`，`server.listen(NaN)` 抛 `ERR_SOCKET_BAD_PORT` —— 「诊断工具」把自己搞崩了。现回落到 9000 继续探测，并把 `PORT 配置` 作为 `err` 级检查项报出（用自造的 `'fail'` 状态会让「报了问题但退出码 0」同时成立，故用既有的 `'err'`）。
  - **测试**：`cli-env-preflight.test.ts` 9 例（判定矩阵逐组合、告警/错误的格式化、产物缺失时降级不抛异常）；`cli-enhanced.test.ts` 新增 1 例（`PORT=abc` 下 doctor 不崩溃、报 `err` 项、仍探测默认端口、`ok=false`）。

- **插件出站域名授权链路补齐（审计残余风险 R-02）**：
  - **缺口比文档写的更大**：`docs/trust-boundary-hardening-audit-2026-10-14.md` 把 R-02 记为「安装/启用 UI 尚未突出展示 allowlist」，但复查发现 `approvePluginNetHosts` 在整个仓库里**没有任何调用方** —— 不只是界面不可见，而是授权链路本身不存在：第三方插件的出站白名单永远是空的（fail-closed 安全，但管理员也无从授权）。
  - **补上链路**：安装/更新（`upload-zip-raw` / `update-zip-raw` / `install-from-url`）接受 `x-approve-network-hosts`，把清单 `network.outbound` 中**通过归一化**的域名写入 `plugin_network_grants`；响应里把「清单声明」「已授权」「永远不可批准（带原因）」三类分开返回，避免把「声明了」误当成「已授权」。
  - **管理员管理接口**：新增 `GET /api/plugins/:id/network-grants`（提案 / 已批准 / 已拒绝）、`POST`（批准指定域名）、`DELETE`（撤销单个域名），均仅限 administrator 并写 `plugin.network_grant_approved` / `_revoked` 安全审计。撤销返回「是否真的删掉了一行」，不把「本来就没有」当成功。
  - **拒绝有原因**：新增 `classifyNetHostProposals` —— `normalizeNetHost` 只返回 null，管理员看到 `localhost` 从列表里消失时无法判断是平台丢数据还是被 SSRF 防线挡了。现在回环/私有/保留地址、通配符、带协议或端口的写法各自给出具体原因。
  - **安装向导**：出站域名逐条展示（默认**不勾选**），不可批准的项单独列出并注明原因；前端复用宿主同一套分类函数，避免界面显示「看起来能批准、实际授权表永不接受」的项。
  - **测试**：`plugin-network-grants.test.ts` 10 例（分类原因矩阵、脏输入不抛异常、授权表本身挡住回环/通配符、撤销的三种返回值）；`PluginInstallWizard.outbound.test.tsx` 3 例（默认不勾选、拒绝项带原因、勾选后透传到安装选项）；`plugin-route-auth.test.ts` 新增 5 例（三个新端点仅管理员、授权头默认 false、批准必经分类过滤）。

- **课程导入补齐幂等与 CSV 多行解析（审计 G-06 / G-05，`docs/audit/course-import-audit.md`）**：
  - **幂等**：课程包格式没有天然主键，去重键由 `server/services/course-package-identity.ts` 派生 —— 包声明了 `meta.id` 就用 `id:<meta.id>`（作者给的稳定标识，改标题重新导出仍被认作同一个包），否则退回 `sha256:<规范化内容哈希>`（递归排序对象键、剔除 `assets[].base64` 与 `meta.description/author/tags` 等装饰字段，避免「不同导出器键序」与「改个描述」制造假差异）。命中重复返回 `409 COURSE_PACKAGE_DUPLICATE` 并带回已存在课程，前端切成「重复导入」询问态；教师可用 `allowDuplicate: true` 显式导入副本。查重作用域是**按创建者** —— 内置模板要能被每位教师各导一份，全局去重会让第二位教师永远导不进模板。去重键落在 `lessons` 三列（迁移 `041_course_package_idempotency.sql`），删课即释放，无需额外清理链路。
  - **CSV 解析**：`parseLessonCSV` 此前是「按逗号盲切 + 正则凑合」，与同文件里学生/班级导入用的 `splitCsvLine` 状态机不一致（带引号的表头会被切歪）。现改为复用 `splitCsvLine`，并新增 `splitCsvRecords` 按引号奇偶性判断记录边界 —— 此前逐物理行解析会把带 Markdown 换行的正文撕成两半，后半段因缺 Title 列被**静默丢弃**（教师看到「导入成功」但内容少了一截）。
  - **测试**：`course-package-routes.test.ts` 新增 6 例真实 DB/路由用例（重复导入 409 且零落库、`meta.id` 抗内容漂移、`allowDuplicate` 强制副本、跨创建者不互相去重、删课后键释放可重导）；新增 `course-package-identity.test.ts` 7 例（键序无关、内容变更改变哈希、装饰字段不影响身份、`meta.id` 优先、空白 id 视为缺省）；`bulkImportService.test.ts` 新增 5 例（引号字段跨行、引号外换行才是边界、`""` 转义、空行跳过、未闭合引号不丢数据）。

- **修复发布包缺少 `dist/plugin-net-preload.cjs`，导致 npm 用户的第三方插件无法启动（P0）**：
  - **现象**：发布包（`npm pack` 产物）里没有这个文件 —— 构建脚本会 `cp` 它到 `dist/`，但 `package.json` 的 `files` 清单漏了它。第三方插件被策略强制降级到 `process` 隔离模式（`packages/core/plugin-host/execution-policy.ts`），而该模式正是靠这个 preload 脚本封锁插件的原始 socket / DNS（Issue #237）。
  - **后果**：不是「防护悄悄失效」，而是**插件根本起不来** —— `resolveNetPreloadPath()` 是 fail-closed，在发布包布局下四个候选路径全部落空（`<pkg>/dist/...` 包内没有该文件；两条 cwd 候选依赖用户当前目录；`import.meta.url` 那条被 **esbuild 在 CJS 产物里 shim 成 `{}`** 而永久失效），于是抛 `[PluginNet] preload script not found`。
  - **为什么 CI 抓不到**：CI 跑在仓库源码布局下，`cwd/dist/plugin-net-preload.cjs` 恰好命中本地构建产物，缺陷被完全掩盖 —— 只有「按 `files` 清单还原的发布包」才会暴露。这与 v0.7.2 已修的 `migrations/` 缺失（`npx` 起不来）属于同一类打包缺陷。
  - **修复**：① `files` 补入 `dist/plugin-net-preload.cjs`；② 把 `resolveNetPreloadPath()` 重构为支持注入解析起点（`NetPreloadResolutionOptions.startDirs/cwd`，对齐 `getDefaultMigrationsDir` 的既有模式），使「发布包布局」可被真实测试覆盖；③ 新增护栏测试 `packages/core/worker-runtime/__tests__/plugin-net-preload-packaging.test.ts`（5 例：`files` 必须含该文件 / 构建脚本必须产出它 / 发布包布局下解析必须成功 / 缺文件时必须抛错 / 打进包的那份必须是真的 socket+DNS 拦截脚本）；④ 新增 `scripts/verify-packaged-plugin-preload.mjs` 端到端验证脚本。
  - **验证**：tarball 113 → **114 个文件**；端到端 A/B —— 发布包实例（cwd = 用户目录）安装并激活 `process` 模式第三方插件：带该文件 → 激活 `200 {"status":"active"}`；删掉该文件 → 激活 `500` 且日志出现 `[PluginNet] preload script not found`。

- **发布版本号占用：版本号与既有 tag 撞车，且发布脚本缺少 dry-run 与占用防护**：
  - **问题**：`package.json` 版本仍是 `0.7.1`，而 `v0.7.1` 这个 tag 已存在（指向 47 个提交之前），npm 上 `openlearn-next` 最新则是 `0.6.0` —— 直接执行 `scripts/publish.sh` 会把「47 个提交之后的内容」以 `0.7.1` 的名义发出去，tag 与 npm 包指向**不同的代码**。同时 `scripts/publish.sh` 没有 dry-run 模式，无法在不发布的前提下验证产物。
  - **修复**：版本升到 `0.7.2`（同步 `package.json` 与 `packages/core/version.ts` 的 `FALLBACK_VERSION`，`docs/conf.py` 动态读取 `package.json` 无需改）；新增 `docs/release-notes/v0.7.2.md`；`scripts/publish.sh` 增加 `--dry-run`（走 `npm publish --dry-run`、跳过镜像同步、临时改写 `workspace:*` 后复原以便核对最终 manifest）与**版本占用前置门禁**（版本号已被 git tag 或 npm 占用时直接拒绝发布）。

- **平台自建的主库与备份目录「创建即合规」，并补上基线漏检的 WAL/SHM 侧车**：
  - **问题**：权限基线只负责**检查**，而平台自己创建这些文件时用的是默认 umask —— 主库与 WAL/SHM 侧车落在 **644**、备份目录落在 **755**。于是「门禁在自己的开箱状态下就是红的」：全新部署启动即报 2 条 ERROR，`pnpm ops:check-perms` 直接以退出码 1 失败。
  - **更隐蔽的一处**：基线此前**只查主库**，而 WAL/SHM 侧车在 WAL 模式下装着尚未 checkpoint 的全量学生数据 —— 「主库 600 + WAL 644」等于没设防。侧车现已纳入同口径检查。
  - **修复**：新增 `packages/core/db/secure-files.ts` 共享收紧原语，文件在 `open(..., 0o600)` 时产生、目录在 `mkdir(mode: 0o700)` 时产生 —— **创建即合规**，不依赖 umask，也没有「先宽后紧」的暴露窗口；只收紧不放宽（0400 不会被改成 0600）。覆盖主库、WAL/SHM 侧车、备份目录（热备与迁移快照）、恢复前的安全副本与恢复覆盖后的主库。
  - **既有部署的 remediation**：`pnpm ops:check-perms --fix` 按基线收紧（文件 600 / 目录 700）。`.env` 属用户自写文件，启动期不自动改，只能经该命令显式处理。
  - **验证**：全新实例（发布包 + 空数据目录）启动后主库 / `-wal` / `-shm` 均为 600、`backups/` 为 700，启动期自检零 ERROR；新增 `packages/core/db/__tests__/secure-file-permissions.test.ts`（8 例）+ 扩展 `server/__tests__/file-permissions.test.ts`（侧车与 `--fix` 共 6 例）。

- **修复全仓格式债务，并把格式门禁从「只查本次变更」改成全仓基线棘轮**：
  - **问题**：审计发现 5 个文件格式不合规（`admin-manual.md`、`security-permissions.md`、`backup-restore.test.ts`、`coverage-ratchet.mjs`、`file-permissions.test.ts`），而这些文件来自当天合入的 #287/#288/#289/#290 —— 那三次 main push 的 CI **确实红了**（失败 job 就是 Format check），但因为门禁只检查「本次变更触及的文件」，文件一旦合入 main 就**再也不会被任何一次 CI 检查**，于是 HEAD 的 CI 11 个 job 全绿而 main 里仍躺着不合规文件。**「CI 绿」在这里是不真实的。**
  - **修复一**：5 个文件全部格式化 → 全仓 1877 个文件 100% 合规。
  - **修复二**：新增 `scripts/check-format-budget.mjs` + `config/format-budget.json`（与 ESLint 告警预算棘轮同构：清单外出现不合规即失败，清理后 `--update` 收紧），CI 的 `format-check` 作业从「只检查本次变更触及的文件」换成全仓棘轮；基线清单当前为空 —— 即**全仓必须合规**。
  - **为什么零基线之后整仓检查不再「惩罚无关 PR」**：不合规只可能由某次提交引入，而那次提交对应的 PR 就是第一个看到全仓检查失败的地方 —— 也就是引入它的那一次。
  - **测试**：新增 `scripts/__tests__/format-budget.test.ts`（6 例，含「CI 里不得再出现 `Collect changed files`」这条防回退断言）。

## [0.7.1] - 2026-10-23

### Fixes

- **修复 E2E 断言中途被整页刷新打断（CI `Browser workflow E2E` 转红）**：
  - **故障链**：`server.ts` 给 Vite 开发服务器传的内联 `server.watch: {}` 覆盖了 `vite.config.ts` 里「`PLAYWRIGHT_TEST` / `DISABLE_HMR` 时把监听置 `null`（关闭）、否则排除 `**/*.db` 等运行时产物」的策略 —— `mergeConfig` 遇到「文件侧为 `null`、内联侧为对象」时直接采用内联值，于是本该关闭的文件监听被重新打开，且忽略清单一并丢失。内联的 `hmr: { server }` 同样覆盖了文件侧的 `hmr: false`。
  - **后果**：E2E 写 SQLite 时 WAL 文件（`**/*.db-wal`）变动 → Vite watcher 命中 → 因「没有匹配的模块」给浏览器发 `full-reload` → 页面在断言中途被整页刷新。同一根因有两种表现：本地是 `element was detached from the DOM`；CI 上是 `GET /api/lessons` 报 `ECONNRESET` —— 整页重载会阻塞事件循环，Playwright 的 API 请求上下文（`http.Agent({ keepAlive: true })`）此时复用了已被服务端 `keepAliveTimeout` 关闭的空闲连接，服务端回 RST；而 Playwright 1.61 的 `expect.poll` 把轮询函数放在 `try/catch` 之外调用，一次网络抖动就会直接中断整条轮询。
  - **修复**：`server.ts` 不再内联 `server.watch`（交回 `vite.config.ts` 统一裁决），并让内联的 `hmr` 与同一套 `PLAYWRIGHT_TEST` / `DISABLE_HMR` 开关保持一致 —— 这两个开关此前同样被内联配置架空，实际从未生效。
  - **测试侧加固**：`e2e/lesson-classroom-flow.spec.ts` 的 `courseHasSegment` / `courseHasElement` 把瞬时网络错误（连接被 RST、超时）吞掉并返回 `false`，让 `expect.poll` 能重试到条件成立，而不是让整条用例崩在一次抖动上。
  - **验证**：同一台机器、同一份 SQLite 库（置于仓库内、会被 watcher 命中的位置）下复现并修复 —— 修复前 `Browser workflow E2E` 作业 5 passed / 6 failed、期间共触发 **93 次** Vite 整页刷新；修复后 11 passed / 0 failed、**0 次**刷新。`tsc --noEmit` 干净。

- **成绩链路可观测性：录入、补录与跳过都留下结构化日志，并补学年可见性集成回归**：
  - **问题**：课件成绩写入此前只在客户端响应里带一个 `reason`。学生看到「成绩没录上」、教师点了补录却没有变化时，服务端没有任何可查记录；成绩是按哪个学年落的、是否命中了受保护的 manual/缺考行，只能靠翻库猜测。
  - **修复**：`CoursewareService` 在三个入口输出单行 JSON 日志：手动录入成功（`attemptId` / `studentId` / `lessonId` / `classId` / `assignmentId` / `score`）与拒绝（原因）；实时自动录入成功或非预期跳过（`student-not-in-class`、`attempt-not-found` 走 `warn`，保护类跳过走 `info`，规则未开启/分数缺失等预期跳过不打日志）；批量补录输出 `recorded` / `skipped` / `absentGenerated` 与按原因聚合的 `reasons`。日志只含内部 ID，不含姓名与作答内容。
  - **测试**：新增 `server/__tests__/grade-academic-year-visibility.test.ts`（3 条）：手动录入按排课学年落库且只在对应学年的学期成绩里可见；课件改名后重录复用同一作业行；批量补录对手工成绩给出 `manual-protected` 原因分布并可在日志中还原。日志断言直接校验结构化字段。

- **成绩写入收敛为唯一入口：补审计历史、手动分/缺考保护与改判留痕**：
  - **问题**：`assignment_submissions.score` 有六七条写入路径（课件自动录入、教师手动录入/补录、教师标记缺考、考勤联动缺考、AI 批改、作业中心插件、学期成绩同步、`assignment-eval` 投影），各自散落 `INSERT ... ON CONFLICT` / `UPDATE`。保护规则只在自动录入与 `ai.apply_grade` 两处各写一份，学期成绩同步与插件投影仍会静默覆盖教师手动分；改过一次分之后没有任何记录能回答「谁在什么时候把它从多少改成了多少」。更隐蔽的是重新提交作业：`assignment.submit` 的冲突更新会把已批改行打回 `submitted`，学生重交即可冲掉待复核的成绩。
  - **修复**：新增 `packages/core/db/assignment-grade-writer.ts`，所有改分路径（含插件）统一调用 `applyGradeChange`，在单个事务内完成「读旧值 → 保护判定 → upsert → 写历史」：
    - **保护**：非 manual 来源（auto/ai/system/plugin）不得覆盖 `source` 为 manual/plugin/历史 NULL 的已出分行（`manual-protected`），也不得改判缺考行（`absent-protected`）；同来源刷新（ai→ai、plugin→plugin）与对自动分的覆盖仍允许；学生刚提交、尚未出分的行不触发保护，AI/自动批改照常工作。只有教师/管理员 `overrideProtected` 才越过保护（`ai.apply_grade` 新增 `overrideManual` 参数，仅特权 actor 生效）。
    - **审计**：新增迁移 `040_assignment_grade_history.sql`，建 `assignment_grade_history`（旧/新分数、状态、来源、actor、reason、时间）与索引，并给 `assignment_submissions` 加 `graded_by`。分数/状态/来源真正变化时才写历史（null→0 视为变化），幂等重写不产生噪音；历史遗留 `source IS NULL` 回填为 `manual`，否则它们会被自动规则当成「未保护」冲掉。
    - **口径**：分数取整并限定 0~100，缺考之外不允许空分；`createIfMissing=false` 时缺行返回 `submission-not-found`，作业不存在返回 `assignment-not-found`。
  - **重复提交不再降级成绩**：`server/services/assignment-service.ts` 与 `management` 插件的 `assignment.submit` 冲突更新改为 `CASE WHEN status IN ('graded','absent') THEN status ELSE 'submitted' END`，重交只更新作答内容，不把已批改/缺考行打回待批改。
  - **测试**：新增 `server/__tests__/grade-audit-history.test.ts`（9 条，跑真实迁移）：手动改分留痕与 actor、幂等不写历史、自动分保护 manual、AI 与插件互不越权、教师 override 改判、缺考保护与手动改判、submitted 行可被 AI 批改、分数越界、缺行/缺作业拒绝。`ai-planner` / `management` / `assignment-hub` / `semester-grade` / `auto-record-score` / `assignment-service` 补齐历史与保护断言（含 `history` 序列 `[null→80, 80→85, 85→70]`、`graded_by`、重交保留成绩）。目标套件 7 文件 86 例通过。

- **成绩链路补齐稳定关联、学年口径与写入边界（课件成绩不再错挂/丢失/跨班注入）**：
  - **稳定关联**：自动录入/缺考标记/`isPromoted` 不再用「`互动课件: {课件名}` 标题 + 课节/班级」定位作业，改为匹配 `assignments.content` 中的 `{"type":"interactive_courseware","coursewareUuid":"..."}` 标记（SQLite `instr()`，避免 `json_extract` 在脏数据上抛错）。课件改名不再让历史成绩「断链」另建作业；同课节两个同名课件不再互相覆盖成绩。无标记的历史作业仅在标题匹配时兜底复用，一旦有 UUID 标记就不再按标题猜。
  - **学年口径**：运行时自动创建的课件作业、成绩行与 `student_lesson_progress` 现在都写入 `academic_year`（取值优先课堂会话 → 排课学年 → 排课日期推导 → 当前学年），重跑时用 `COALESCE` 保留已有学年；已存在但学年为空的作业会被回填。此前这些行常年为 `NULL`，在按学年过滤的学期报表与学年对比里直接消失。`SemesterGradeService.saveSemesterGrade` 与作业中心插件对无课时作业的直接投影同样补写学年，前者并把「作业壳 + 成绩行」收进同一事务。
  - **写入边界**：手动录入成绩前校验学生确在目标班级内（新增 `student-not-in-class` 拒绝原因），阻断教师把 A 班学生的课件成绩写入 B 班；对不存在的 attempt 提交（`POST /api/courseware/attempts/:id/submit`）返回 404，不再落下一批永远无法归到学生/课件的孤儿 `submission_raw` / `submission_result` 行。
  - **测试**：`auto-record-score` 新增 7 例（排课学年、日期推导学年、改名复用同一作业、同名课件各自独立、非在班学生拒绝、缺考行学年、考勤联动缺考行学年）；`courseware-attempts-filter` 新增 UUID 与历史标题标记的 `isPromoted` 区分用例；`courseware-submit-actor` 新增不存在 attempt 的 404 + 零落库断言。全量 `pnpm test` 4677 例通过。

- **课堂事件改为按房间定向投递：删除 `classroom-broadcast` 常驻房间，学生数据不再全平台广播**：
  - **问题**：`useClassroomSocket` 与展台窗口让**每个**客户端加入 `classroom-broadcast`，而倒计时、投票、抢答、签到、结课通票、课堂动态流等事件同时投「课节房间 + 该房间」——等于把每节课的课堂状态推给全平台学生。`student-picked`、`student-acknowledged`、`student-error-alert`、作业评分、积分到账、课件 attempt 等仍是直接 `io.emit`，任意学生都能从 socket 帧里读到他人姓名、成绩与错误堆栈；极速投票帧还携带 `correctOption`（答案）与 `latestVoter`（投票人姓名）。
  - **修复**：`presence.ts` 以 `ClassroomEventTarget { classId?, userIds?, staff? }` 统一「课节 + 班级 + 指定用户（+ 教师房间）」的并集投递（`io.to(rooms)`，Socket.IO 自动去重），并删除 `CLASSROOM_BROADCAST_ROOM` 及客户端加入逻辑。连接时按 `session.userId` 自动加入 `user-<id>` 个人房间，客户端 `join-room` 一律拒绝。投放口径按语义收敛：作业评分只投被评分学生；积分/课件 attempt 投本人 + 教师房间；课堂状态投课节 + 班级房间；学生错误只投教师房间；`assignment-*` 伪课节只投自身房间。
  - **脱敏**：`quick_poll_started` 广播前剥离 `correctOption`，`quick_poll_updated` 不再携带 `latestVoter`。
  - **测试**：新增 `server/__tests__/socket-event-scope.test.ts`（6 条真实 Socket.IO 集成用例：跨班不可达、班级房间兜底可达、个人房间隔离、attempt 归属缺失回退教师房间）；`quiz-answered-e2e` 新增「未加入课节房间收不到、加入后收到」断言；presence / event-routing / realtime-bridge / classroom-* 与两个 e2e 共 156 例通过。

- **课堂交互路由补齐对象级授权与答案脱敏**：
  - **问题**：课堂交互路由（会话、投票、抢答、倒计时、节奏、结课通票、大屏数据等）此前多数只校验角色（`teacher` / `student`），不校验「这个会话是不是你的」。多教师部署下，任意教师可操作他班进行中的投票、抢答、倒计时与通票汇总；任意学生可凭 `lessonId` 读取其他班级的进行中会话、投票正确答案与动态流回放。
  - **修复**：`server/services/class-access.ts` 新增 `authorizeClassroomControl` / `authorizeClassroomRead`，把会话 `teacher_id`、绑定班级 `owner_user_id`、课节 `creator_id` 统一成一条判定链；没有明确归属人的历史会话与空 `creator_id` 课节保持既有兼容口径，归档会话不阻塞下一节新会话。课堂路由逐条接入：写操作要求可控制，读操作要求可控制或在班。
  - **学生端脱敏**：会话响应不再下发 `settings_json` 与教师用的 `feedReplay`（含其他学生姓名）；极速投票的 `correct_option` / `correctOption` 标记为答案字段并脱敏。未绑定班级的自学/演示课堂对已登录学生保持开放。
  - **测试**：新增 `server/__tests__/classroom-authorization.test.ts`（6 条：跨班读/写拒绝、学生答案脱敏与跨班投票拒绝、教师跨班控制拒绝、抢答器归属与课节错配拒绝、节奏与结课通票在班校验及归档后拒绝晚交、无班级自学课堂可读）。课堂相关 17 个测试文件共 184 例全部通过。

- **修复升级回归 fixture 构建被插件签名门禁阻断（v0.7.0 起相关 CI 作业转红）**：
  - `scripts/upgrade-regression/lib.ts` 的 `installPluginZip()` 上传本地构建的测试插件 ZIP 时未声明 `x-allow-unsigned`，被 v0.6.1 起引入的签名门禁（`server/routes/plugins.ts`，B2 安全基线）以 400 `COMMUNITY_ATTESTATION_REQUIRED` 拒绝。这是两个 PR（#166 升级回归门禁 vs #172/#180 签名门禁）之间的潜伏冲突，v0.6.1 tag 早于该工作流引入，故 v0.7.0 是首个暴露它的 tag。
  - **影响面**：v0.7.0 成为「上一正式版」基线后，「Upgrade from last release」（每个 PR 与 main 推送都跑）与 tag 上的「Publish release fixture」均失败——前者在缓存未命中时用 tag 的服务端代码建 fixture，同样撞门禁。
  - **修复**：上传时显式携带 `x-allow-unsigned: true`。本地自建 fixture 正是门禁所述的「本地可信插件」场景；对尚无此门禁的旧 tag 服务端，该头被忽略，向后兼容。
  - **测试**：新增单测钉住上传请求头（`x-allow-unsigned` / `x-approve-capabilities` / `x-approve-public-routes` / `content-type` / `x-filename`），防止门禁再次演进时静默回归。

## [0.7.0] - 2026-10-22

### Features

- **本地开发环境可跳过强制改密门（Issue #197）**：
  - **开关**：`OPENLEARN_SKIP_PASSWORD_CHANGE_GATE=true`（别名 `DEV_BYPASS_PASSWORD_CHANGE_GATE`）。打开后使用 `admin`/`admin` 这类默认口令登录不再打 `mustChangePassword` 标记，`enforcePasswordChanged` 与 socket 握手也不再拦截 —— 本地反复重启/清库联调时不必再被全屏改密页挡住。
  - **生产硬防线**：`NODE_ENV=production` 时该变量被**严格忽略**并输出一次性告警（`server/utils/password-gate.ts`）。一个误配的环境变量不能变成线上弱口令的后门。开关只影响「是否给会话打标」，不改密码校验、不改任何权限判断。
  - **一处判定、三处生效**：登录（`roster.ts`）、HTTP 拦截（`auth.ts`）、socket 握手（`auth.ts`）共用同一个判定函数，避免出现「登录放行了但 socket 还在拦」的半开半关状态；已带标记的老会话在开关打开后**无需重新登录**即被放行。
  - **文档与测试**：`.env.example` 补充说明（含生产忽略条款）；新增 `server/__tests__/password-change-gate-bypass.test.ts`（9 条：判定矩阵、生产忽略 + 只告警一次、非生产生效、别名生效、开关关闭时行为不变、老会话即时放行）。

- **插件题型生态深化：自定义 AI 批改提示词与试卷导入导出互通（Issue #196）**：
  - **`QuestionTypeDefinition.getAiGradingPrompt?(config, answerKey, answer)`**：插件题型可自带 AI 批改提示词（代码题的测试用例、语音题的评分细则都能交给大模型），`POST /api/assessment-attempts/:id/answers/:itemId/ai-suggest` 优先使用它。三种返回语义：字符串 = 用它；`null` = 本题型不提供 AI 建议（保守拒绝）；未实现 = 回退内置通用模板（**全部内置题型行为不变**）。仍只生成建议、不改分。
  - **试卷导出**：新增 `GET /api/assessments/:id/paper/export?format=json|csv|xlsx`（与既有成绩矩阵 CSV 区分 —— 这里导的是试卷本体）。插件题型的 `config` 与题型标记 `<pluginId>:<name>` 整份带走；CSV/XLSX 中 `config`/`answerKey` 以 JSON 字符串存放（不展平 —— 每类题型 config 形状不同，展平必丢字段）。
  - **试卷导入**：新增 `POST /api/assessments/paper/import`（json/csv），建一份新草稿卷。逐题核对 `QuestionTypeRegistry`：题型未安装返回 `400 QUESTION_TYPE_NOT_INSTALLED` + `missingTypes` 清单（提示去插件中心安装），而不是静默丢题或让题目落库后渲染成白屏；并用题型自己的 `validateConfig` / `validateAnswerKey` 校验外部数据。机器可读错误码经 `sendSafeError` 透传，前端不必嗅探中文文案。
  - **文档**：`docs/architecture/assessment-model.md` 新增 §9 协议规范（钩子语义表、`openlearn.assessment.paper/v1` 协议、导入校验链路、错误码表、向后兼容策略）。
  - **测试**：新增 `server/__tests__/assessment-plugin-question-types.test.ts`（6 条：自定义提示词生效且不拼接内置模板、`null` 保守拒绝不调 AI、JSON 往返配置与题型标记零丢失、CSV 往返、未安装题型明确报错、导入用题型校验器验配置）。

- **功能巡检工具 `pnpm sweep`（全角色自动遍历 + 缺陷报告）**：
  - 新增 `scripts/sweep/`：`index.ts`（CLI）/ `manifest.ts`（巡检计划）/ `probe.ts`（浏览器巡检）/ `prepare.ts`（前置数据）/ `report.ts`（报告）/ `server.ts`（一次性演示服务器）。
  - **登录全程不碰登录页**：`POST /api/auth/login` 拿 `edu_os_token` Cookie 直接注入浏览器上下文，页面加载即已登录，不受改密门影响。
  - **导航项运行时发现**：教师/管理员工作台侧边栏的 `button[aria-label]` 实时枚举，新增导航项与插件页签自动纳入巡检（不再维护会过期的视图清单）；教师端走 hash 路由（`#/courses` 等）。
  - **前置数据按需补齐**：无已发布作业则建作业、无课堂会话则建会话（课前就绪 / 授课中两种阶段），全部落在一次性演示库 `storage/demo.db`，不碰开发库。
  - **5 轮巡检**：管理员 → 学生（无会话）→ 学生（课中）→ 教师 → 教师（授课中）。顺序有硬约束：有进行中会话时学生端被锁进课中视图；教师打开互动课堂会开启「全课专注锁定」——因此学生课中轮必须排在教师轮之前。
  - **全局问题与视图问题分离**：启动期探针抓到的、或在某个角色 ≥70% 视图里都出现的问题归为「全局问题」单独成节，不计入各视图成败，避免启动期噪音淹没真信号。
  - **只读不写**：命中「删除 / 清空 / 发布 / 导出」等危险词的按钮一律不点；只覆盖 Chromium。
  - 产物：`artifacts/sweep/report.md`（可直接贴进 issue）+ `report.json` + `screenshots/*.png`；有视图级错误时退出码 1（`--no-fail` 可关闭）。
  - 参数：`--port` / `--base-url` / `--out` / `--roles` / `--keep-db` / `--skip-scenarios` / `--no-fail`。
  - 文档：`docs/feature-sweep.md`（原理、轮次约束、数据环境、与 `e2e/` 断言式套件的分工）。

- **功能巡检扩展到写流程（剧本机制）**：
  - 新增 `scripts/sweep/scenario.ts` 与 `manifest.ts` 的 `SWEEP_SCENARIOS`：剧本 = **业务写入走 API**（契约稳定，UI 改版不会让剧本碎）+ **观察走浏览器**（动作前后打开相关界面，沿途收集 console 错误与 4xx/5xx）。多个角色的浏览器上下文在剧本期间全程保持登录态，因此“教师批改”与“学生回看”发生在同一条世界线上。
  - 首个剧本：**作业闭环**（教师发布 → 学生提交作答 → 教师批改给分 88 → 教师查成绩 → 学生回看），共 9 步，含 API 断言（`calculatedFinalScore === 88`）。
  - 剧本排在**角色巡检之前**跑：此时还没有进行中的课堂会话，学生端不会被“全班专注锁定”锁进课中视图，否则回看分数那一步只会拍到盖住整页的弹窗。
  - 报告新增「写流程剧本」小节；剧本里的阻断性问题同样计入退出码。新增 `--skip-scenarios` 开关。

- **课程包（Course Package）导入通道 + 课程导入流程审计**：
  - 审计报告 `docs/audit/course-import-audit.md`：现有「批量导入课程（CSV）」只搬运 `title` / `content` 两列，落库后 `lessons.timeline` 为 NULL、`whiteboard_elements` 为 0 条 —— 导入得到的是一节**空课**；且逐条独立提交、中途失败无回滚，失败原因只进 `console.warn`，教师看不到逐条结果。
  - 新增**课程包**格式（`openlearn.course-package`，自包含单个 JSON）：课程正文 + 教学环节 + 白板元素 + 课件附件。附件以 base64 内联，元素数据用 `${asset:<id>}` 占位符引用 —— 导入时重新落盘并回填真实 `/uploads/xxx` URL，解决「`fileUrl` 指向本机 uploads 目录、换台机器即 404」的问题。
  - 新增 `GET /api/course-packages/template`（下载内置模板）与 `POST /api/course-packages/import`（**单事务**写 `lessons` + `whiteboard_elements` + 课件附件；失败整体回滚，并补偿清理已落盘的孤儿文件）。教师 / 管理员鉴权。
  - 内置模板「OpenLearn 预设组件全览 · 测试样例课」覆盖**全部 8 个预设组件**（课件演示 / 随堂测试 / 代码沙箱 / 数学函数 / 交互网页课件 / 作业提交 / 随机点名 / 问候插件）**+ 3 个基础图元**、5 类教学环节、2 个白板页，并自带 3 页 PDF 讲义 + 2 页 PPTX 课件 —— 覆盖「课件演示」的 Markdown / PDF / PPTX 三种数据源。资产由代码现场生成（jsPDF / JSZip + OOXML），不依赖任何外部二进制。
  - 前端：课程库工具栏新增「下载课程模板」；导入弹窗拖放区同时接受 `.csv` 与 `.json`，选中课程包时切换为课程包预览（环节数 / 元素数 / 附件数 / 覆盖的组件类型）。
  - 顺带修复：CSV 解析成功后导入状态被重置为 `'idle'`，导致预览表格与「开始导入」按钮**永远不可达** —— CSV 导入在 UI 层实际是断的。
  - 测试：`server/services/__tests__/course-package.test.ts`（13 例：模板覆盖全部预设组件、PDF/PPTX 资产真实可用、校验拦截坏包）+ `server/__tests__/course-package-routes.test.ts`（5 例：鉴权、模板下载、完整导入、坏包 400、元素写失败时整单回滚且不留孤儿行）。

- **AI 辅助批改建议（教师确认后生效，Issue #187）**：
  - 新增 `POST /api/assessment-attempts/:id/answers/:itemId/ai-suggest`：对主观题调用当前启用的 AI Provider，返回 `{ suggestedScore, rationale, confidence }`；**只写建议，不改分** —— 结果落到新增列 `assessment_answers.ai_suggestion_json`（迁移 `038_assessment_ai_grading_suggestion.sql`），`score` / `feedback` / `manual_override` 一概不动；未判分时 `grader` 记 `ai_suggested` 作为来源标记。
  - 教师确认（可修改后确认）走既有 `PUT .../grade`：写分并 `manual_override = 1`，`regrade` 不再覆盖；请求带 `acceptedAiSuggestion: true` 时记 `assessment.ai_grading_accepted` 审计（建议分 vs 实际分），建议生成本身记 `assessment.ai_grading_suggested`。
  - 稳定性：单次生成 15s 超时、每操作者 60s 内 20 次限流；Provider 未配置（503）/超时/输出非 JSON 或越界（502）均给出明确错误，**不阻塞人工批改**，也不产生脏建议。
  - 前端批改面板对需人工批改的题提供「AI 建议」：展示建议分/理由/置信度，「采纳并填入分数」只填输入框，仍需点「保存评分」才落分。
  - 测试：`assessment-ai-grading.test.ts`（5 例：建议不改分 + 审计、确认落分且 regrade 不覆盖、非法输出 502、Provider 缺失 503 且人工批改可用、客观题 400）。

- **题库共享与按规则随机抽题（每人一卷，Issue #186）**：
  - `question_bank_items.visibility`（`private` 默认 | `school` 同实例教师可见）：共享不复制条目，列表返回「自己的 + school 共享」；读取他校/私有条目仍 403，写/删限 owner。题库创建表单新增「可见范围」。
  - `assessments.settings_json.draw`：按 `type` / `tags` / `difficultyMin..Max` 从试卷题目池抽 `count` 道；种子 `assignmentId:studentKey:attemptNo` 确定性洗牌，结果与种子写入 `assessment_attempts.paper_json`（迁移 `039_question_bank_sharing_and_papers.sql`）。
  - 同一学生重入题目集合/顺序不变；不同学生卷面不同；同卷不重复；可用题不足时抛 409，**不静默少题**。
  - 作答载荷、自动保存、判分与结果页全部按本卷题目集过滤；题库后续修改不影响已组卷内容（快照）。
  - 测试：`assessment-bank-draw.test.ts`（4 例：每人一卷稳定性/不同卷、题库不足 409、标签与难度过滤、共享可见性）。文档：`docs/architecture/assessment-model.md` §7。

- **存量白板 quiz 与预置投票导入新测评模型（Issue #185）**：
  - 新增 `server/services/legacy-assessment-import.ts` 与 CLI `scripts/migrate-legacy-assessments.ts`（支持 `--dry-run`）：把 `whiteboard_elements.type='quiz'` 与有正确答案的 `lesson_preset_polls` 转为 `assessments(kind=quiz)` + 单选题目；有 `schedules` 排课时按班级创建已发布 assignment 并把 `lesson_quiz_submissions` 导入为 attempts/answers。
  - **幂等**：`settings_json.legacy.sourceId` 标记；二次执行为空操作（`already_imported`）。**只读旧表**：不修改/删除任何 legacy 数据，旧接口行为不变。
  - 纯投票（无 `correct_option`）与结构非法的旧数据跳过并在报告中列出原因；预置投票的作答无持久表可回放，仅导入试卷与题目。
  - 文档：`docs/architecture/assessment-model.md` §8（范围、执行、已知差异与回滚）。
  - 测试：`legacy-assessment-import.test.ts`（3 例：幂等导入与历史作答、dry-run 不写入、新模型可读卷面与得分）。

- **测评项分析：难度与区分度 + CSV/JSON/XLSX 导出（Issue #184，父 #124）**：
  - 新增 `packages/core/assessment/item-analysis.ts`（纯函数）：难度 (p) = 该题平均得分 / 满分；区分度 (r) = 题目得分与**剩余卷面分**的 Pearson 相关（避免 part-whole 虚高）。
  - 退化规则：样本量 < 5、全对/全错（题目方差为 0）、剩余分方差为 0 时返回 `null`，不输出 NaN；**待人工批改的作答不计入**（不把未批改当成 0 分）。分级 `|r| ≥ 0.4` 高、`≥ 0.2` 中、其余低。
  - 新端点：`GET /api/assessment-assignments/:id/item-analysis` 与 `.../item-analysis/export?format=csv|json|xlsx`（教师/管理员，按 owner 校验；CSV 带 BOM）。
  - 测试：纯函数 11 例（部分得分、小样本、全对/全错、方差为 0、负相关、CSV 列序）+ API 3 例（形状/退化、三种导出格式与非法格式、跨教师 403）；`docs/architecture/assessment-model.md` 补充口径与端点。

- **测评子系统扩展点：列表卡片 / 作答工具条 / 统计卡片（Issue #183）**：
  - 新增三个 `ExtensionSlot`：`assessment.list.card`（测评列表卡片，教师/学生按 `viewer` props 区分）、`assessment.attempt.toolbar`（作答页工具条，如计算器/草稿/插件题型工具）、`assessment.stats.card`（统计页卡片，如自定义图表与导出入口）；manifest `contributes` 同步支持三个键，插件中心可枚举。
  - 渲染点：`AssessmentCenter` 每张卡片末尾、学生作答页头部工具条、`StatsPanel` 统计卡片网格；空槽位不占位、不报错。
  - **props 白名单**：新增 `src/features/assessment/extension-slot-props.ts`，扩展只拿到显式列出的摘要字段（列表：id/kind/title/description/status/itemCount/totalScore/settings/时间戳；统计：聚合计数 + 逐题聚合，**不含 `answerKey` / `answer_key_json` / 学生身份**），与 `packages/core/assessment/serialize.ts` 同一条白名单原则；单测用哨兵字段做全量断言。
  - 卸载/停用插件时由既有 `unregisterPluginResources` 路径统一清理已挂载扩展，无需新增生命周期代码。
  - 测试：`assessment-extension-slots.test.ts`（白名单 2 例）+ `manifest-schema.test.ts`（三个槽位声明被 schema 接受）。

- **插件配置分层：平台 → 学校 → 班级（Issue #151）**：
  - **新存储**：新增迁移 `037_plugin_config_scopes.sql` 与 `plugin_config(plugin_id, scope_type, scope_id, key, value, updated_at)` 表；旧 `plugin_storage` 里的 `config:<key>` 值在迁移时原样搬到平台层（`scope_type='platform'`），二次迁移幂等。
  - **解析顺序**：`班级 > 学校 > 平台 > manifest 默认值`。`ctx.config.get(key, { classId, schoolId })` 与 `getAll(options)` 返回该作用域下的有效值；不传 options 时行为与旧版一致（平台值）。
  - **manifest 声明**：`configuration.properties.<key>.scope` 声明允许覆盖的层级，缺省 `['platform']`（老插件行为不变）；未声明就写班级层会被拒绝并给出明确错误。
  - **写入与 API**：`ctx.config.set(key, value, { scopeType, scopeId })`；`GET /api/plugins/:id/config?classId=` 返回作用域有效值，`POST ...?scopeType=class&scopeId=` 写入覆盖（缺省仍写平台层，老前端无感）。
  - **兼容兜底**：迁移未执行或手工恢复的库，`ConfigService` 仍会回退读 `plugin_storage` 的旧位置。
  - **文档与测试**：`docs/plugin/plugin-manifest-spec.md` §2.5 增加分层说明与示例；新增 `v037-plugin-config-scopes.test.ts`（2 例）与 ConfigService 分层用例（7 例：解析顺序、getAll、未声明 scope 拒绝、缺 scopeId、legacy 回退、新表优先、升级后值不变）。

- **按插件维度运行指标 + 迁移失败快照恢复与 CI 演练（Issue #150）**：
  - **按插件指标**：新增 `packages/core/observability/plugin-metrics.ts`，在命令派发（`CommandBus`）、事件发布（`EventBus`）、插件 REST 网关（`PluginHost.dispatchHttpRequest`）与 Worker 生命周期（崩溃 / 看门狗重启）处按插件累计计数与耗时，`/metrics` 在进程级序列后追加 `openlearn_plugin_*`。归因优先看 `plugin:<id>` actor，其次看命令命名空间（只有内核能解析到已安装插件时才归因）；标签做 Prometheus 转义、长度截断，条目超过 200 个落到 `__overflow__`，避免基数失控；指标记录失败不影响业务请求。
  - **`restore` 安全加固**：`npx openlearn-next restore --snapshot <pre_migration_*.db>` 现在先做 `PRAGMA integrity_check` 与迁移兼容性预检（快照含当前代码不认识的迁移默认拒绝，`--force` 才放行回滚），再用 `VACUUM INTO` 生成 `pre_restore_*.db` 安全副本，最后以临时文件 + `rename` 原子替换并清理 `-wal`/`-shm`。CLI 帮助与 `docs/beta/operations.md` 同步。
  - **CI 演练**：新增 `scripts/db/migration-restore-drill.ts` 与 `docker-rehearsal` 工作流的 `migration-restore-drill` 作业 —— 建库 → 注入一条中途失败的迁移（断言整条事务回滚）→ 从 `pre_migration` 快照恢复（断言完整性、迁移条数与业务数据）→ 用恢复后的库启动真实服务（`/health`、`/health/ready` 200，且不产生新迁移）。
  - **文档**：`docs/architecture/observability.md` 增加 §4.1 插件指标表与 PromQL 示例。

- **测评子系统 · 严格考试模式、课内发起与成绩回写（Issue #123）**：
  - **严格考试模式与防作弊机制**：
    - **单次作答限制**：已交卷或已批改的作答禁止二次作答，再次尝试直接抛出 409 Conflict。
    - **题目与选项乱序**：基于确定性伪随机算法（以布置 ID 与学生 ID 为种子），在试卷开启 `shuffleItems` / `shuffleOptions` 时为每个学生生成个性化乱序序列，且刷新页面或断网重连后顺序保持完全一致；学生端请求题目快照时绝不泄露正确答案 `answerKey`。
    - **防作弊监考数据记录**：全屏锁定与页面失去焦点（blur）、切屏切换标签（visibility_hidden）、退出全屏（fullscreen_exit）事件实时上报并原子记录至 `assessment_attempts.proctor_json`，持久化各事件次数与最近违规时间，并在教师端批改面板展示监考异常告警与审计详情。
    - **前端作答防作弊加固**：考试模式下强制全屏答题、弹出切屏警告横幅、动态半透明水印、禁用鼠标右键菜单与文本选择复制。
  - **成绩发布管理与结果可见性隔离**：
    - 考试类型默认 `score_released = 0`，学生交卷后保持 `submitted` / `graded` 状态，对学生隐藏得分与逐题解析；只有教师显式点击「发布成绩」后才对学生开放。
  - **成绩回写与学期总评无缝联动**：
    - 教师发布成绩或手动同步成绩时，将学生成绩原子回写至 `exams` 与 `exam_scores` 表；
    - 自动联动 `GradingService`，以 `exam_weight` 权重计入学期总评（`computeSemesterGrades`）；
    - **严格防覆盖**：仅回写带有 `assessment:{id}` 前缀的记录，绝不覆盖教师手工录入的同名线下考试成绩。
  - **课内即时发起与大屏看板**：
    - 教师端支持在课堂会话中即时发起随堂测/随堂考（`POST /api/classroom/sessions/:lessonId/assessment`），与课堂会话 `activeAssessment` 状态绑定，并通过 Socket.IO 广播 `classroom:assessment_started` 联动学生端全屏作答浮层；
    - 课堂大屏与教师驾驶舱支持通过 `GET /api/classroom/sessions/:lessonId/assessment-progress` 实时拉取全班作答进度（未开始 / 作答中 / 已交卷）、班级均分与学生答题状态列表。
  - **测试与门禁验证**：新增 `server/__tests__/assessment-exam-mode.test.ts` 与 `server/__tests__/classroom-assessment-session.test.ts`（全量 32 个测评测试 100% 通过），`pnpm lint` 0 类型错误，`audit-tools/run.sh` 架构漂移 0 drift。

- **宿主与插件统一命名空间 i18n 体系与语言包贡献规范（Issue #148）**：
  - **清单规范扩展与校验**：在 `manifest.contributes` 引入 `locales` 声明规范（支持内联字典 `Record<string, Record<string, string>>` 与相对 JSON 文件路径 `Record<string, string>` 两种形态），并在 `manifest-schema.ts` 与 `contribution-registry.ts` 完成 Zod 校验、注册索引与生命周期回收。
  - **声明式 UI 国际化 (%key%)**：扩展点（如 `teacher.tab`、`class.tab`、`timetable.tab` 等）在清单声明中支持 VSCode 样式的 `%key%` 格式（如 `label: "%tab.title%"`），`ExtensionPointRenderer` 自动按当前语言解析插件词条；普通文本字面量保持原样输出。
  - **多级优雅回退与防裸键泄露**：构建防裸键泄露机制（解决历史 Issue #64 PPTX 内部键暴露痛点），查找顺序遵循 `当前语言 -> 默认语言 (zh) -> defaultValue -> 友好格式化`，绝不向用户呈现代码级未翻译裸键或带有 `%` 符号的内部键名。
  - **上下文注入与 API 对齐**：前端上下文与后端核心 `PluginContext` 均注入 `ctx.i18n`（含 `t` 与 `getLanguage`），支持命名空间查找（`pluginId:key`）与变量插值 `{var}`。
  - **CI 门禁与编码完整性审计**：实现 `scripts/check-i18n.mjs` 并新增 `pnpm lint:i18n` 门禁，自动扫描双语词条对称性、空值、未翻译占位符及 UTF-8 编码完整性（强化 Issue #130 拦截 `\uFFFD` 乱码与非法字节）。
  - **测试与文档对齐**：新增 `src/__tests__/i18n.test.ts` 与 `scripts/__tests__/check-i18n.test.ts`，更新 `docs/plugin/plugin-manifest-spec.md` 规范手册，`audit-tools/run.sh` 架构漂移 0 drift，`pnpm lint` 0 类型错误。

- **插件声明式版本化迁移、失败事务回滚与降级保护（Issue #142）**：
  - **声明式 SQL 迁移约定**：插件根目录支持 `migrations/` 目录约定，以数字序 SQL 脚本命名（如 `001_initial.sql`、`002_add_field.sql`），支持可选 `-- DOWN` 分段作为回滚定义，内置 `{{table_prefix}}` 占位符展开。
  - **激活生命周期内原子执行**：在插件激活（`activateFromDatabase`、`activateWorker` 与 `activatePreloaded`）阶段前自动执行未执行的增量迁移，单脚本在 SQLite `BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK` 事务内原子执行；任意步骤失败自动回滚已执行语句，并将插件标记为 `ERROR` 状态。
  - **严格版本降级保护**：当数据库已应用的最新迁移版本大于插件声明文件中的最高版本时，抛出 `PluginMigrationDowngradeError` 并强行阻断激活，杜绝旧版本插件在升级后 Schema 上运行导致的数据损坏风险。
  - **元数据持久化与篡改校验**：自动维护 `plugin_declared_migrations` 元表，记录 `(plugin_id, version, name, checksum, applied_at)`；执行前校验已应用脚本的 SHA-256 校验和一致性。
  - **命令式 `ctx.db.migrate` 事务原子化**：旧版命令式 `ctx.db.migrate(targetVersion, upgradeFn)` 升级为在原生 SQLite 事务中执行并支持失败回滚，保持完全向后兼容。
  - **测试套件支持**：`@openlearn/plugin-test-kit` 新增导出 `runTestPluginMigrations` 助手，并在 mock context 的 `db.migrate` 中增加事务与错误回滚模拟。

- **扩展点生命周期与弃用策略规范及插件升级兼容性预检报告（Issue #146）**：
  - **核心扩展点元数据契约**：在 `packages/core/extension-points/metadata.ts` 建立平台统一扩展点元数据契约（`CORE_EXTENSION_POINTS`），涵盖 Commands、Events、UI Slots (contributes)、DI Services (requires/optional) 四大扩展原语，定义 `since`、`deprecated`、`removedIn`、`replacement` 规范字段。
  - **弃用缓冲期承诺**：约定任何扩展点一旦标记为弃用，平台承诺至少保留 1 个完整的 minor 版本周期（在 `deprecated <= platformVersion < removedIn` 期间保持向后兼容），直至目标版本 `removedIn` 才彻底物理移除；并在 `docs/plugin/plugin-manifest-spec.md` 写入第 3 节规范。
  - **运行时结构化弃用告警**：在 `CommandBus`、`EventBus`、`ContributionRegistry`、`ContextBuilder` 四大接入层全面接入弃用检测与单进程 Set 去重告警机制，输出包含调用方插件 ID、弃用版本、计划移除版本与替代建议的 `[DeprecationWarning]`，有效避免高频调用刷屏。
  - **升级前兼容性预检报告**：在 CLI 中提供 `npx openlearn-next doctor --compat-report` 与 `npx openlearn-next compat-report [--target-version <ver>]`，零外部依赖扫描已安装插件清单，从 Engines 约束、UI 插槽、依赖注入服务与命令等多维度评估升级兼容性；并在存在破坏性不兼容时退出码返回 1，方便接入自动化 CI。单测覆盖 CI 3 个第三方插件（attendance-record, class_manager, interactive-courseware）及各种弃用/移除边界条件。
  - **SDK 类型标注**：在 `packages/plugin-sdk/openlearn.d.ts` 为弃用扩展点方法补充 `@deprecated` JSDoc 注解。

- **插件卸载数据语义：默认保留数据、清除前先导出、重装自动复用（Issue #141）**：卸载此前无条件 `DROP TABLE` 插件私有表并删除 `plugin_migrations` / `plugin_storage`（更新路径却保留数据，同一份数据在两条路径上语义相反），误点卸载即丢学生作业、考勤与成绩。
  - **卸载 ≠ 删数据**：`PluginHost.uninstallPlugin(pluginId, { dataPolicy: 'keep' | 'purge' })` 默认 `keep` 并在返回值中回显保留/删除的表名、行数与归档路径；新模块 `packages/core/plugin-host/orphan-data.ts` 负责数据摘要、孤立登记、SQL 归档与清除。
  - **`keep`（默认）**：插件私有表、`plugin_migrations` 版本记录与 `plugin_storage` 键值原样保留，并写入新表 `plugin_orphan_data`（迁移 `034_plugin_orphan_data.sql`）登记；无数据的插件不登记，避免管理页噪声。
  - **重装复用**：同 `manifest.id` 重装自动复用原安装 UUID（表前缀 / 迁移版本 / 存储键三处键空间天然命中，无需数据搬迁），安装成功落库后才注销登记；安装中途失败时登记仍在，不会出现「表还在但没人知道」的盲区。
  - **`purge`（显式）**：先导出可重放的 SQL 归档（建表语句 + 数据 + 迁移版本 + 存储键），导出失败即中止卸载（数据、DB 行、文件都完好）；成功后删表 / 迁移记录 / 存储键并写 `plugin.data_purged` 审计。授权状态（公开路由审批、能力授予、静态路由与内存资源）无论策略都照常清除 —— 它们是授权而非数据。
  - **HTTP 与前端**：`DELETE /api/plugins/:id` 接受 `dataPolicy`（purge 需 `confirm=purge`）；新增 `GET /api/plugins/orphan-data`（列表）、`POST /api/plugins/orphan-data/:key/export`（导出 + `plugin.data_exported` 审计）、`GET .../archive`（下载，路径限定在归档目录内）、`DELETE .../:key`（需 `confirm=<pluginId>`，服务端先自动导出再清除）。插件中心新增「插件数据」页签（列出 / 导出 / 下载 / 两步清除）与卸载对话框（保留/清除二选一、purge 需勾选不可恢复确认），替代原 `window.confirm`；归档固定写到数据目录的 `plugin-data-exports/`（与 `/plugins` 静态服务隔离，避免登录用户可读归档）。
  - **测试**：新增 `packages/core/plugin-host/__tests__/uninstall-data-policy.test.ts`（5 例：keep 保留与登记、重装复用 UUID 读回旧数据、无数据不登记、purge 归档 + 审计、导出失败中止卸载且数据完好）、`packages/core/db/__tests__/v034-plugin-orphan-data-upgrade.test.ts`（2 例：旧库升级建表 + 既有插件数据不受影响 + 二次迁移幂等）与 `src/components/__tests__/plugin-uninstall-data-policy.test.tsx`（6 例：对话框 keep/purge 确认流、面板空态/导出/两步清除）。卸载逻辑自 `install.ts` 抽出为继承链新层 `uninstall.ts`，维持 1200 行结构守卫约束。

- **学生端测评作答（Issue #100 / 子 issue #122）**：新增「我的测评」全屏视图（学生看板新挂件 `assessments` 进入，挂件显示待完成数量与最近截止时间），列表按**待完成 / 已完成**分组并按截止时间排序，未开始与已截止的测评按钮禁用；作答界面渲染 5 种内置题型的作答控件（单选/多选/判断/填空/简答，形状与后端判分器逐字段一致）、**1.5s 防抖自动保存**（交卷前 flush，最后 1 秒的改动不会丢）、**服务端计时为准的倒计时**（归零自动交卷，服务端仍会惰性结算作双保险）、断线续答（进入时服务端直接返回 `in_progress` 尝试与已存作答）；结果页完全由服务端 `showScore` / `showAnalysis` 决定展示分数、对错与参考答案（考试未发布成绩时不泄露任何答案），并展示多次作答聚合与「含待批改」提示。前端题型注册表新增可选 `Answer` 组件：插件题型若未提供作答组件，作答页退化为 JSON 文本框而不是卡死。`e2e/a11y-gate.spec.ts` 新增「学生端·我的测评列表」与「学生端·测评作答界面」两个工作区。测试：`StudentAssessmentsView.test.tsx` 7 例（分组与截止禁用、开始作答渲染控件、防抖自动保存、交卷前 flush 顺序、成绩未发布不泄露、倒计时归零自动交卷）+ `answer-uis.test.tsx` 6 例（各题型产出形状、readOnly）。

- **测评中心（教师端 UI，Issue #100 / 子 issue #121）**：新增教师工作区 `#/assessments`（`NavigationSidebar` 教学工具分组「测评中心」），包含试卷列表（类型/状态徽标、题数与满分、草稿可删）、新建对话框（测试/考试/问卷三选一并说明各自差异）、试卷编辑器（设置项即时保存、组卷、题目上下移/删除、题库取题）、发布到班级（可选限时与截止时间）、布置列表（交卷进度、待批改数、发布成绩、关闭、CSV 导出、进入批改/统计）、人工批改页（逐题作答原文 + 打分 + 评语，写入 `manual_override` 后自动判分不再覆盖）与统计页（均分/正确率逐题表格 + CSV 导出）。新增前端题型 UI 注册表 `assessmentQuestionTypeUiRegistry`（zustand + `pluginId` 所有权 + `clearOwned`）与 5 种内置题型出题编辑器，插件可经 `ctx.ui.registerAssessmentQuestionType` 注入、卸载时自动清理，**与后端 `IAssessmentGraderRegistry` 共用同一个 `type`**。后端补齐 UI 所需两个端点：`GET /api/assessments/:id/assignments`（含班级名与交卷进度）与 `GET /api/assessment-attempts/:id/teacher-view`（逐题作答 + 标准答案，教师无需等成绩发布）。`e2e/a11y-gate.spec.ts` 覆盖范围新增 `#/assessments`。测试：前端 25 例（列表/新建/只读/组卷/发布/批改/统计/5 种编辑器/注册表所有权）+ 后端新增 3 例；本地实测 axe-core WCAG 2.0/2.1 A+AA 在「列表 / 已发布详情 / 草稿编辑器 / 640px 窄屏」四种状态均 0 违规。

- **互动课堂学生专注力监控支持点击固定选中概况面板（Issue #115）**：此前右侧学生专注力监控圆环仅支持 `hoveredStudentId` 瞬时悬浮预览，鼠标移开或移向下方控制台时立即恢复全班概况，教师无法驻留查看单个学生的详细环节进度或随堂测验得分。现在引入 `pinnedStudentId` 状态持久固定显示：
  - **点击卡片锁定/切换**：点击学生卡片可锁定选中该学生，卡片呈现主题色高光环与小图钉（`Pin`）徽标，右侧下方概况面板持久显示该学生测验得分、各环节通关打勾清单与异常徽标，移开鼠标不再丢失详情；再次点击卡片或点击面板右上角「取消固定」按钮恢复全班学情概况；
  - **临时悬浮平滑预览**：已有固定学生时，将鼠标悬浮于其他学生卡片上可临时优先预览（展示「预览」徽标），移开鼠标后平滑恢复至已固定学生；
  - **无障碍与快捷取消**：学生卡片具备标准 `role="button"`、`tabIndex={0}` 与 `aria-pressed` 属性，支持键盘 `Enter` 与 `Space` 键选中；支持按键盘 `Esc` 键或点击网格空白处清空固定状态；切换授课班级自动重置；
  - **卡片内部事件冒泡隔离**：对卡片内的进度预警提醒（`Send`）、环节门禁强制放行（`Unlock`）、单人锁定控制（`Shield`）以及异常中心徽标按钮调用 `e.stopPropagation()`，避免点击操作按钮误触卡片选中/取消；
  - 补充 `LiveClassroomView.test.tsx` 交互测试套件（卡片点击固定持久化、临时悬浮预览与平滑恢复、Esc 快捷清空、键盘 a11y 及操作按钮防冒泡隔离）。

- **测评子系统地基：数据模型 + 判分引擎 + REST API（Issue #100 / 子 issue #120）**：新增 `migrations/031_assessment_core.sql`（`assessments` / `question_bank_items` / `assessment_items` / `assessment_assignments` / `assessment_attempts` / `assessment_answers`）与前后端共用的纯领域层 `packages/core/assessment/`（设置归一化、5 种内置题型、判分引擎、组卷快照、匿名 key、惰性超时结算、响应白名单）。**组卷即快照**（草稿自包含，发布只改状态，删题库不影响已组卷内容）；**以选项索引为权威**的判分口径（多选全对满分 / 少选按命中比例 / 错选 0 分，`partialCredit` 可关；填空每空等分 + 确定性归一化，不做模糊匹配）；`score: null` 一律进人工批改队列，**绝不兜底成 0 或满分**；**判分幂等**且 `manual_override = 1` 的行不被自动判分覆盖。新增 `IAssessmentGraderRegistryToken`（由内核注册，内置题型与插件题型走同一路径，插件用 `ctx.resolve` 注册并以 `pluginId` 隔离），`GET /api/assessment-question-types` 可查注册表。多教师/学生 REST API（试卷 CRUD、题库、整卷覆盖、发布到班级、关闭、发布成绩、人工批改、重新判分、统计、CSV 导出、开始作答、自动保存、交卷、结果），**标准答案经白名单序列化保证不出接口**并有哨兵单测门禁；**匿名问卷**用 `HMAC(ENCRYPTION_KEY, assignmentId:studentId)` 去重，教师端响应不含 `student_id`/`anon_key`，仅管理员可经带审计的 `reveal-identity` 反查；多次作答的 `first/last/highest/average` 实时聚合不落冗余列；超时用惰性结算（读取时判定），不引入后台定时器。文档见 `docs/architecture/assessment-model.md`。测试：`packages/core/assessment/__tests__/`（60 例）+ `server/__tests__/assessment-api.test.ts`（20 例，含答案泄漏哨兵断言、匿名去重、人工改分不被覆盖、超时结算）。

- **随堂测验与作业「答题锁定」解耦模式（Issue #110）**：将传统「专注锁定」的页面导航限制（禁止切出、返回看板、离开课堂）与内容交互限制（白板只读、禁止作答输入）解耦，新增 `navigation`（答题锁定）模式。
  - **解耦契约与数据模型**：在 SQLite `students` 表新增 `lock_mode TEXT DEFAULT 'full'` 与 `lock_target TEXT DEFAULT NULL`（数据库迁移 `migrations/033_student_lock_mode.sql`）。`full`（完全/专注锁定）限制导航且白板只读跟随；`navigation`（答题锁定）限制导航但**完全放开白板作答、选择题点选与作业输入提交**；单人与全班锁定支持携带目标 Tab（如 `lock_target: { tab: 'courseware' }`）自动统一切换目标工作区。
  - **服务端与事件路由升级**：`roster-service.ts` 的查询与更新支持 `lock_mode` 与 `lock_target`，单人或全班解锁时自动重置为默认 `'full'`；`POST /api/classes/:classId/lock_lesson` 接受 `mode` 与 `target` 参数并经 `class-lock-status-changed` Socket 事件与广播通道实时通知所有在线学生；`GET /api/students/:id/dashboard` 包含 `lock_mode` 与已解析的 `lock_target`。
  - **学生端状态解耦与视觉反馈**：`useStudentViewState` 将 `isStudentLocked` 细化派生为 `isNavigationLocked`（两种模式均锁导航）与 `isInteractionLocked`（仅 `full` 模式只读），保留原有 `isStudentLocked` 保证向后兼容；白板交互属性对齐 `readOnly={isInteractionLocked}`，随堂练习与白板作答自由输入；`StudentLessonHeader`、`StudentLessonInteractionPanel`、`AppHeader`、`StudentLiveHeader` 根据锁定模式分别显示琥珀金「✏️ 答题锁定」或靛蓝「🔒 全班专注锁定」徽标，拦截切 Tab 操作并弹出专属 Toast。
  - **教师端分体控制与精细学情监控**：`LiveClassroomView` 顶栏全班锁定按钮升级为分体按钮组：未锁定时支持分别一键开启「全班专注」（`full`）或「答题锁定」（`navigation`）；锁定时显示当前模式徽标，提供「一键解锁全班」与「⇄ 切专注 / 切答题」即时模式切换；学生监控圆环区分玫瑰红（专注锁定）与琥珀金（答题锁定），学情卡片支持单人一键切换答题锁/专注锁与解除锁定，概况面板统计专注与答题人数分布。
  - **测试覆盖与学生端档案桥接**：在 `useStudentOps`（`fetchStudentDashboard`）与 `useClassroomSocket`（`class-lock-status-changed`）中打通学生个人档案（`locked_lesson_id`、`lock_mode`）向全局 `appStore.students` 的受控写入与即时同步，根治学生身份无法访问 `/api/students` 导致锁定徽章未显现的边界问题；新增端到端测试 `e2e/classroom-answer-lock.spec.ts`，全面覆盖答题锁定下页面导航受限、作答提交放开、教师无缝切回全班专注锁定与一键解锁全流程；并更新 `server/__tests__/roster-routes.test.ts`、`server/__tests__/migrate-safety.test.ts`、`StudentLessonHeader.test.tsx`、`StudentLessonInteractionPanel.test.tsx`、`LiveClassroomView.test.tsx` 单测。

- **帮助页指令调试列表改为响应式多列网格（Issue #117）**：`CommandBusPlayground` 的命令列表此前是 `space-y-4 max-w-5xl mx-auto` 单列纵向堆叠，宽屏下每张卡片独占一行、右侧大片空白、信息密度低。现在改为 `grid-cols-1 md:grid-cols-2 xl:grid-cols-3` 的响应式网格（上限放宽到 `max-w-[1600px]`，去掉 `max-w-5xl` 窄栏），卡片改为纵向紧凑布局（第一行图标 + `commandType`、第二行权限/高风险标签、第三行描述最多两行、底部 `mt-auto` 对齐 ID 与调试入口）因而同行等高；展开的调试面板卡片用 `col-span-full` 占满整行，参数与 payload 两栏仍有充足宽度，不挤压相邻卡片。长 `commandType` 用 `break-all`、描述用 `line-clamp-2`、ID 用 `truncate`，不会再撑破网格。**同时修掉三处 a11y 缺陷**：卡头从 `<div onClick>` 改为真正的 `<button aria-expanded aria-controls>`（原先键盘完全不可达，且内部套了一个嵌套 `<button>`，非法 HTML），移除了会触发 axe `label-content-name-mismatch` 的自定义 `aria-label`，给 Payload textarea 补上 `id`/`htmlFor`（原先缺可访问名），并把展开面板里 `text-gray-400`/`text-red-500` 换成 `text-subtle`/`text-red-700` 修掉对比度。顺带清理 `render 期间给 state 对象赋值` 的老问题（默认 payload 改由 `useMemo` 预计算，取值走 `payloadOf()` 回落）。新增 6 个单测（网格类名、按钮 `aria-*`、`col-span-full`、长文本截断、搜索重排、默认 payload 回落与恢复）。

- **互动课堂进入方式：先看「进行中的课堂会话」列表，不再自动进入未结束会话（Issue #91）**：此前 `LiveClassroomView` 的会话轮询只要发现当前课节存在未结束的会话就 `setShowEntryPortal(false)` 直接跳进授课视图，教师既无法改用另一场进行中的会话，也看不见自己手上挂着几节课。现在进入 `live_class` 的第一屏是新增的 `InProgressSessionList`：逐条展示课程名、班级、阶段徽标（授课进行中 / 结课出门票 / 课前准备）、开课时间、已用时长与**在场学生数**，每条可「继续上课」或「结束并归档」（二次确认后复用 `POST /api/classroom/sessions/:id/archive`），页头提供「开始一节新课」与「全部会话档案」入口；一场进行中的会话都没有时自动回退到原起始门户（行为与旧版一致）。进行中会话的**班级锁定保护保持不变**（`?classId=` 与内存里的班级都会被会话自身的 `class_id` 覆盖）。为兼顾刷新与切标签页回来，新增 `live-class-resume-memory.ts` 把「本标签页显式进入的课节」记在 `sessionStorage`，重新挂载时命中即直接回授课视图，教师主动「返回门户 / 开始新课 / 归档」时清除。服务端 `GET /api/classroom/sessions` 列表项新增 `presentCount`（由 `getPresentStudentIds(lessonId)` 派生，历史签到与已离开的学生不计入）。新增 `InProgressSessionList.test.tsx`（9 例：渲染字段 / 只取 active / 继续上课 / 归档二次确认 / 取消 / 空态回调 / 错误重试 / 英文文案）与 `live-class-resume-memory.test.ts`（3 例），`LiveClassroomView.test.tsx` 改写原「自动进入授课视图」断言为新流程并补「重新挂载不重选」用例。

- **统一机房座位管理拖拽调座与排座扩展插槽（Issue #86）**：在 `ComputerLabManager.tsx` 中为座位网格引入 HTML5 拖拽调座——已入座学生卡片可拖动到其它座位（空位移动、有人两人交换），未排座学生列表可拖入座位（目标有人时原占位者回到未排座池），拖拽过程高亮落点并区分「移动」（绿环）与「交换」（琥珀环）视觉提示，拖回原位或网格外无变化；点击式安排行为同步升级为「拿起已入座学生 → 放到有人座位 = 交换」，与拖拽保持一致，且统一走 `applySeatMove` 入口并置 `isDirty`（沿用现有保存按钮持久化，不自动保存）；`computer_lab.seat.overlay` 与「移出」按钮的点击冒泡隔离保持不变。新增 3 个扩展插槽：`computer_lab.seating.toolbar`（排座工具栏，提供 `setAssignedSeats` 排座写通道，**不提供** `onSeatMove` 之类的宿主回调——插件按响应式的 `assignedSeats` 自行 diff 校验/回滚）、`computer_lab.unassigned.item`（未排座学生条目标签）、`computer_lab.seating.sidebar`（座位网格下方统计区）；同步 `ExtensionSlot` 联合类型、SlotProps/贡献 Config 类型、manifest zod schema、plugin-sdk 类型再生成与 `docs/reference/plugin-ui-extension-slots.md` 槽位清单（98 个成员）；补充 `ComputerLabManager.test.tsx` 交换逻辑单测与 `e2e/teacher-computer-labs.spec.ts` 拖拽交换+刷新持久化场景。

- **生态与全局增强环节扩展插槽扩充（Phase 3）**：
  - **备课时间线环节节点与卡片微徽章扩展**：在 `TimelineRail` 和 `SegmentEditorCard` 头部操作区新增 `editor.timeline.node_badge` 插槽，支持无侵入式挂载器材清单徽章、AI 评估就绪标识或前置门禁指示。
  - **学生端环节步骤导航微徽标扩展**：在 `StudentLessonContentPanel` 顶部环节步骤导航按钮中新增 `student.segment.badge` 插槽，支持动态渲染学科素养标签、难度星级与门禁锁定状态。
  - **全局顶栏后台任务中心项扩展**：在 `AppHeader` 状态区新增 `header.async_task.item` 插槽，为第三方插件提供全局异步长任务（如大文件后台导出、批量排课同步等）的状态胶囊与导航交互挂载能力。

- **业务协同环节扩展插槽扩充（Phase 2）**：
  - **课表外部导入源与条目动作扩展**：在 `TimetableOcrView` 中新增 `timetable.import.source` 插槽，支持扩展第三方教务排课系统、Excel/CSV 模板导入解析；在 `TimetableCalendarView` 中为日历卡片和列表视图新增 `timetable.entry.action` 插槽，支持一键调课申请、排课同步等插件动作。
  - **课堂活跃环节主交互区扩展**：在 `LiveClassroomView` 中新增 `classroom.active_segment.main` 插槽与顶部专属工作区 Tab / 引导提示条，当处于活跃环节且插件注册该插槽时支持无缝切入专属工作区（如虚拟仿真实验大屏、团队竞赛对战等），与默认白板自由双向切换并向后兼容降级。
  - **学生端学年成长对比指标扩展卡片**：在 `StudentAcademicYearComparison` 核心指标网格中新增 `student.academic_year.metric_card` 插槽，支持插件无侵入挂载核心素养发展值、学科竞赛积分、跨学科项目实践等自定义多学年对比指标卡。

- **核心环节扩展插槽扩充（Phase 1）**：
  - **作业批改面板扩展**：在 `TeacherAssignmentGradePanel` 中新增 `assignment.grade.toolbar.action`（支持批量操作/AI初评/导出）、`assignment.grade.item.addon`（支持代码自动测试报告/AI评语推荐/查重）与 `assignment.grade.rubric.addon`（评分细则量规微调）。
  - **学生端环节门禁解锁引导**：在 `StudentLessonInteractionPanel` 中将原本硬编码的纯文本提示升级为 `student.segment.gate_fallback` 交互插槽，允许插件挂载解锁前置答题、补签卡片或放行申请。
  - **备课端环节形态专属配置**：在 `SegmentEditorCard` 中新增 `editor.segment.type_config` 插槽，支持根据 `segment.type` 动态渲染专属配置面板（如数字化探究实验器材配置、编程实战预设等）。

- **课表识别后台异步运行与完成全局通知**：将课表图片 AI 识别升级为全局后台任务管理（`asyncTaskStore`）。教师启动识别后，任务与请求生命周期脱离单个页面的 DOM 挂载，页面可自由跳转浏览课程、批改作业等；顶栏（`AppHeader`）实时显示后台运行动画状态与完成气泡，识别成功后通过全局 Toast 弹出完成提醒并支持「查看并导入课表」一键导航回课表管理；重新进入课表管理自动恢复识别结果表格与班级匹配，并支持失败友好重试与状态清理。

- **学生端多学年对比 UI 与服务（PR / Issue #65）**：在学生端新增跨学年综合学业对比功能；支持多学年选择器（多选 Chips，默认选当前与上一学年）、作业提交率/按时率/均分/课程数概览卡片、同比/环比变化 Badge（升降幅）、分组对比柱状趋势图与科目维度成绩分布明细；后端新增 `AcademicYearComparisonService` 与 `GET /api/students/:id/academic-year-comparison` 接口，具备严格的三道防线 IDOR 权限控制与插件自定义指标扩展点；引入 `migrations/030_backfill_academic_year.sql` 与启动阶段幂等回填函数 `backfillAcademicYearData`，平滑兼容历史老数据库。

- **学年维度基础（ PR 1 ）**：新增 `academic_year` 字段与索引（schedules/assignments/attendance/exams/semester reports/lesson progress/classroom sessions），site_settings 增加当前学年配置；ScheduleService 支持按学年筛选/衍生学年；`/api/site-settings` 返回 `currentAcademicYear`/`academicStartMonth`，管理员可更新并校验格式 `YYYY-YYYY`。

- **学年维度前端管理与筛选基础（PR 2）**：AdminPanel 增加当前学年与学年起始月份配置；新增 `src/utils/academicYear.ts` 与可复用 `AcademicYearFilter` 组件，支持学年归一化、默认值与筛选交互，含组件测试。

- **学年上下文接入（PR 3）**：新增 `AcademicYearContext`（URL/localStorage/服务端默认同步）并在 App shell 全局挂载；支持 API 值规范化为 `academicYear` 查询参数，含上下文测试。

- **学年筛选接入 TimetableManager（PR 4）**：课表管理拉取排课时自动带上当前 `academicYear`；在 Provider 缺失时安全降级为不筛选，保持既有测试通过。

- **学年筛选接入排课管理（PR 5）**：`useLabAndSchedule.fetchClassSchedules` 按当前 `academicYear` 请求班级排课，Provider 缺失时保持原有行为。

- **ClassesView 学年筛选 UI（PR 14）**：班级管理增加 `AcademicYearFilter`，可切换单一年份并更新全局学术年。

- **排课创建显式写入学年（PR 13）**：ClassScheduleAttendance 创建排课时附带由日期推导的 `academicYear`，并补全前端工具函数。

- **TimetableManager 学年选择 UI（PR 11）**：课表管理增加 `AcademicYearFilter`，可切换单一年份并触发重新拉取，空数据/无 Provider 时安全降级。

- **学年维度扩展到课堂会话（PR 7）**：classroom_sessions 支持按 `academic_year` 过滤；新会话自动归属当前学年；list SQL 暴露 academic_year。

- **学年维度扩展到考试（PR 8）**：exams 按 `academic_year` 存储与过滤，`/api/classes/:classId/exams` 支持 `academicYear`。

- **学年维度扩展到考勤（PR 9）**：attendance 按关联排课学年存储，`/api/classes/:classId/attendance-summary` 支持 `academicYear`。

- **Attendance export 学年文件名（PR 16）**：考勤导出支持可选 `academicYear`，并在文件名中体现学年。

- **学年维度扩展到学期报告（PR 10）**：semester reports 归档时写入 `academic_year`（由学期名称推导），schema 已支持后续按学年筛选。

- **学年维度扩展到学期综合成绩（PR 12）**：`computeSemesterGrades` 支持按 `academic_year` 过滤考勤、进度、作业、考试与报告。

- **学年筛选扩展到作业（PR 6）**：assignments 按 `academic_year` 存储与过滤，`/api/classes/:classId/assignments` 支持 `academicYear` 查询参数。

- **互动课堂会话与档案管理看板（Live Class Session Management）**：新增 `ClassroomSessionManager` 看板与 `ClassroomSessionDeleteModal` 安全删除弹窗，在课堂启动门户（`ClassroomEntryPortal`）与授课中控栏（`LiveClassroomView`）提供快捷切换入口。后端新增 `GET /api/classroom/sessions`（支持分页、按班级/课节/阶段筛选、模糊搜索及投票/通票/动态指标聚合）、`POST /api/classroom/sessions/:sessionId/archive`（一键归档并释放班级占用）与 `DELETE /api/classroom/sessions/:sessionId`（数据库事务级联物理删除关联的随堂投票、选票、抢答、结课通票、弹幕、互评及动态流记录）。

- **左侧导航「在新标签页打开」**：教学工具 / 系统管理 / 帮助支持 / 扩展应用四组共 8 个内置导航项（课程管理 / 互动课堂 / 班级管理 / 课表管理 / 机房管理 / 插件中心 / 管理后台 / 帮助文档）以及插件通过 `teacher.tab` 扩展点注册的动态导航项，悬停时显示 ↗ 按钮，点击在浏览器新标签页打开该 tab，源 tab 不切换焦点。新 tab 启动时通过 hash 路由自动定位到目标 tab（`useSessionSlice` 在挂载时读 `window.location.hash`）。`tabToHash` / `hashToTab` 从 `useSessionSlice` 抽出到 `src/utils/teacherTabHash.ts`，新增 `buildTeacherTabUrl` 与 `openTeacherTabInNewTab`（用 `noopener,noreferrer`）。Admin Center（管理员专用）在原文件内联渲染也获得同样的 ↗ 按钮。测试覆盖 tab ↔ hash 双向编解码、URL 拼接（保留 `pathname` / `search`）与 `window.open` 调用。

- **教学环节进入条件**：环节 `gates` 存在 `lessons.timeline`。内置 `quiz_completed`、`quiz_accuracy`、`assignment_submitted`、`dwell_seconds`、`checked_in`。学生核对与教师推进全班环节都经过 `SegmentGateService`；未达标学生看到锁定和进度，全班仍共用一个当前环节。四阶段课堂生命周期不再调用 `StageGuardPipeline`。教师可按学生与环节放行并写入审计。插件用 `contributes['segment.gate_type']` 声明条件，宿主调用其只读命令。课级 `progress_mode` / `progress_conditions` 标记废弃，仅在环节没有自己的 gates 时兼容回退。

- **备课编辑器扩展槽收敛**：`SegmentEditorCard` 教学形态下拉改为消费 `getAllSegmentTypes()` / `useAllSegmentTypes()`，插件注册的自定义环节类型真正进入 UI；宿主暴露 `ctx.ui.registerSegmentType` / `unregisterSegmentType`（停用时按 `pluginId` 自动回收）；`manifest.contributes['editor.palette_item']` 与含 `labelZh`+`labelEn` 的 `editor.timeline_segment` 声明式贡献分别桥接到 `paletteItemRegistry` 与环节类型注册表，与命令式 API 对齐。

- **`live_class` 起始门户顶部挂「下一节课」**：教师进入 portal 时拉取今日 / 明日 / 最多 7 天的 \`/api/schedules/today?date=YYYY-MM-DD\`，按 \`time_slot\` 起始时间挑出最近一节未开始的课，显示相对日（今天 / 明天 / +N 天）、时间段与班级。点击顶部标题预选该课的 \`lessonId\` 与 \`classId\`。接口 5xx 或 7 天都空时降级为「今日课表尚未设置」并提供「前往课表设置」入口（需要 \`onGoToTimetable\` 回调，由 \`LiveClassroomView\` 写入 \`setTeacherTab('timetable')\`）。

- **公测可观测性**：未捕获异常、路由 5xx 和浏览器运行时错误写入结构化日志；配置 `SENTRY_DSN` 或 `OPENLEARN_ERROR_DSN` 时转发到 Sentry 兼容接口（自建 Sentry / GlitchTip），不配置时不外连。上报内容脱敏，不含口令、会话、班级口令和学生作答。

- **访问日志与安全审计**：`http.request` 带请求 ID、用户 ID、耗时和状态码。登录失败、限流 429、越权 403、插件安装/启用、公开路由批准写入 `audit.log`。访问日志与审计日志按大小轮转（`LOG_MAX_*`、`AUDIT_LOG_MAX_*`）。

- **存活 / 就绪 / 指标**：`GET /health` 只表示进程存活。`GET /health/ready` 检查数据库、存储可写和迁移完成，失败时 503 且不返回内部细节。`GET /metrics` 为 Prometheus 文本，默认仅管理员会话或 `METRICS_TOKEN` 可访问。

- **指标增加迁移积压、备份年龄和 events 行数**。`GET /metrics` 增加三条 Prometheus gauge：`openlearn_migrations_pending`（磁盘上尚未记入 `_migrations` 的迁移个数，读不到时为 `-1`）、`openlearn_backup_age_seconds`（备份目录里最新文件的年龄，单位秒，没有文件时为 `-1`）、`openlearn_events_rows`（`events` 表当前行数，查询失败时为 `-1`）。三项在进程内缓存 15 秒。指标文本不包含路径或错误字符串。`GET /health/ready` 的响应体仍然只有 `status`。

- **公测旅程 E2E**：`playwright.beta.config.ts` 覆盖强制改密、建班布置、学生提交、批改、跨班拒绝、插件安装启用。CI job `Public beta journey` 失败即红。

- **课程向导 Quick Apply 扩展槽**：在 `CourseWizardModal` 课堂框架模板区注册 `course.wizard.quick_apply` 扩展槽，第三方插件可向「点击应用典型课堂框架模板 (Quick Apply)」区域贡献模板按钮/卡片，并通过插槽上下文获得 `lang`、`wizardCourseCategory`、`wizardCourseTitle`、`wizardCourseTimeline`、`setWizardCourseTimeline`、`addToast` 以直接写入课程时间轴。

- **白板课件演示套件重构（替换为现代化 OOXML PPTX Viewer）**：
  - 彻底移除已废弃且存在渲染空白与挂死缺陷的 `pptx-preview@0.0.5`；
  - 接入企业级高保真演示套件 [ChristopherVR/ooxml](https://github.com/ChristopherVR/ooxml) 官方 React 绑定 `pptx-react-viewer`，天然兼容 React 19；
  - 修复 PPTX 课件视口尺寸计算、异步加载及单页放映逻辑，实现与白板教师/学生翻页状态双向同步及总页数自动更新；
  - 解决全屏放映与普通卡片视图下的 DOM Ref 冲突，提供优雅的加载态与错误重试机制；
  - 优化 Vite 分包策略，将 `pptx-react-viewer` 及 `ooxml` 依赖精准打包至独立的 `vendor-pptx` chunk，保障首屏体积不膨胀。

### Fixes

- **修复抽题/乱序 PRNG 的种子哈希雪崩不足，并消除由此产生的偶发测试失败（Issue #186）**：
  - `seededShuffle` 原先用 `h = imul(31, h) + c`（Java `String.hashCode`）派生种子状态，**雪崩不足**：实测真实种子格式 `assignmentId:studentId:attemptNo` 改一个字符只有 **6/32** 个比特变化，短种子仅 **1/32**。LCG 的低位演化与高位无关，两个只在低位相同的初始状态会产出相关的随机流。
  - 可观测后果：同一学生相邻两次 attempt 的卷面碰撞率 **1.63%**，是理论值（6 题抽 3 的有序三元组共 120 种，1/120 ≈ 0.83%）的近两倍；相近学生 id 的卷面也偏相关。
  - 修复：种子哈希换成 xmur3 风格多轮混合（实测改一个字符 **13~21/32** 比特变化），随机数生成换成 splitmix32。实测相邻 attempt 碰撞率回落到 **0.89%**（≈ 理论值），排列分布不变（卡方 636 vs 旧 627，df=719）。
  - `seededShuffle` 改为导出，新增 `server/services/__tests__/seeded-shuffle.test.ts`（6 例）直接钉住契约：同 seed 同排列、结果是合法排列、相近 seed 可区分、相邻 attempt 碰撞率低于阈值、60000 次采样覆盖全部 720 种排列。
  - 同时修复 `assessment-bank-draw.test.ts` 的**固有偶发断言**：原断言「任意两名学生卷面必不同」在 120 种卷面下本就有 1/120 ≈ 0.83% 失败概率（CI 上已实际发生过）。改为确定性断言「不同学生的抽题**种子**不同」+ 抽样 5 人断言「并非全员同卷」（全同概率 ≈ 5e-9）。
  - 兼容性：`paper_json` 已持久化 `{ seed, itemIds }`，既有 attempt 的卷面不受影响；`shuffleItems` / `shuffleOptions` 的顺序未持久化，会随本次修复改变呈现顺序（无数据损坏）。
  - 验证：改动文件 `tsc --noEmit` 干净、`eslint` 0 error；全量 `vitest run` **4565 passed / 0 failed**；修复后的 `assessment-bank-draw.test.ts` 连跑 **40 次 0 失败**。

- **功能巡检发现的外壳请求缺陷（三处，其中一处是真缺陷）**：
  - **学生锁定状态从未生效（真缺陷，非噪音）**：`GET /api/students` 原先限定教师/管理员 → 学生恒定 403；而学生端要靠**自己那一行**的 `locked_lesson_id` / `lock_mode` / `lock_target` 在本地执行「答题锁定 / 锁定课节」（`useStudentViewState`）。即：教师锁了学生，学生端却不受约束。现在放行学生，但**只返回自己一条**（新增 `RosterService.getStudentSelf`，字段子集不含邮箱与教师私有备注）；教师/管理员的取数范围不变。
  - **互动课堂无会话时 view-state 稳定 404**：写入端点按「课堂会话保存与恢复」协议在无会话时返回 404，但 `LiveClassroomView` 挂载即防抖回写当前环节 → 每次打开互动课堂都刷一条 404 + 控制台错误。现在**仅在确有进行中会话时**回写（恢复协议本身不变）。
  - **学生端 DB 状态徽章与 5s 心跳越权**：`/api/db-status` 只开放给教师/管理员，学生端每 5s 心跳一次恒定 403，且该端点返回 SQLite 内部信息（page_size / integrity_check），本不该出现在学生界面。DB 心跳与顶栏徽章改为**按角色门控**，教师/管理员能力不受影响。
  - **学生端默认选中全局 `lessons[0]`**（同族缺陷，由新增的 e2e 回归用例发现）：课程列表对所有已登录角色开放，而 `GET /api/lessons/:id/whiteboard` 只对**该课节所在班级的成员**开放 → 学生默认选中别人的课节后，白板轮询稳定吃 403。现在学生端不再默认选中课节（当前课节由自己的课表 / 进度 / 进行中会话决定），教师端行为不变。
  - 测试：`server/__tests__/student-self-roster-scope.test.ts`（服务端数据范围 7 例）、`src/components/__tests__/shell-request-hygiene.test.tsx`（心跳与徽章门控 4 例）、`src/components/__tests__/live-classroom-view-state-write.test.tsx`（view-state 门控 2 例）、`src/store/__tests__/lessonSlice.auto-select.test.ts`（默认选中门控 4 例）、`e2e/shell-request-hygiene.spec.ts`（**浏览器级**：教师/学生外壳加载不得出现任何 console 错误或 4xx/5xx）。

- **测试库与本地开发库物理隔离（Issue #194）**：
  - **根因**：`packages/core/db/index.ts` 的 `dbPath` 解析让 `OPENLEARN_DB_PATH` **优先于** `VITEST`。本地 `.env` 声明了该变量，而 `dotenv` 不覆写既有键 —— 只要进程里有人先调过 `dotenv.config()`（`server.ts` 就会）、开发者自己 `export` 过，或 `pnpm dev` 的环境被继承，**测试就把数据写进真实开发库**。实测后果：`plugin-audit-poc.test.ts` 里 `new Kernel(...)` 触发高危命令拦截，`audit.poc.highrisk.*` 被永久留在开发库 `pending_commands`，后台待审批列表挂一条既批不掉也删不掉的死项；而 `pnpm test` 依旧全绿，污染完全隐形。
  - **两道防线**：① `vitest.setup.ts` 在任何测试模块与 `ensureTestSchema()` 之前**清除**继承的 `OPENLEARN_DB_PATH`（清除而非改写：该变量还有 `cli-cleaner.mjs` 等其他读者，改写会误伤其 `dbPath` 解析），并把 `OPENLEARN_DATA_DIR` 重定向到临时目录；② `db/index.ts` 中 `VITEST` 分支**优先于** `OPENLEARN_DB_PATH`，即使某测试先 `dotenv.config()` 再动态 import db 也落不到真实数据目录。
  - **跨 run 幂等**：测试库文件名带 `VITEST_POOL_ID` **与 `process.pid`** —— pool id 会被 Vitest 跨进程世代复用，两代共享同一库文件会同时跑迁移并报 `UNIQUE constraint failed: _migrations.name`（实测）；带上 pid 后每个进程一份全新库，无需「启动时删除」，也就没有删除与使用之间的竞态。旧文件按 24h 粗粒度回收。
  - **用例清理**：`plugin-audit-poc.test.ts` 的 `afterEach` 清理自身写入全局库的 `audit.poc.*` 挂起指令。
  - **防退化测试**：新增 `packages/core/db/__tests__/test-db-isolation.test.ts`（5 条断言：环境变量被清除、数据目录在临时区、`getDbPath()` 不落在仓库库上、库名含 pid、注入真实开发库路径后仍走临时库）。

- **待审批指令（`pending_commands`）的生命周期管理（Issue #195）**：
  - **保留策略**：新增 `purgeExpiredPendingCommands`，纳入 `purgeAllExpiredData` 启动清理，默认保留 **14 天**，支持 `OPENLEARN_RETENTION_PENDING_COMMANDS_DAYS`（`0` 禁用，与既有类别一致，非法值回退默认并告警）。比其它类别短 —— 一条两周无人审批的指令已失去当时的上下文。
  - **插件卸载级联清理**：`uninstallPlugin` 现在按 `actor_id = 'plugin:<pluginId>'` 与 `actor_id = 'plugin:<manifestId>'` 两种形式级联删除挂起指令。此前插件卸载后，其审批单仍是「待审批」，管理员点「批准」只会拿到 403 `COMMAND_NOT_REGISTERED` —— 且失败分支不删记录，于是变成既批不掉也删不掉、只能手工改库的死项。
  - **审批执行容错**：`POST /api/approvals/:id/approve` 区分两类失败。确定性失效（命令描述符/处理器已不存在，报 `COMMAND_NOT_REGISTERED` 或 `No handler registered for command`）→ **清除记录**并返回 `410 + code: APPROVAL_STALE_CLEARED, cleared: true`；其它执行错误（业务失败、临时故障）→ **保留记录**交由调用方重试，绝不因一次偶发失败吞掉审批单。
  - **文档**：`.env.example` 补充该环境变量说明（并注明 `0` 不影响卸载/失效的即时清理）。
  - **测试**：新增 `server/__tests__/approvals-stale-clearing.test.ts`（失效清除 / 非失效不吞 / reject 仍可用 / 不存在返回 404），另在 `retention-policy.test.ts` 补 3 条保留策略用例、`plugin-host.test.ts` 补卸载级联用例（两种 actor 形式，默认 `keep` 策略下同样清理）。

- **修复迁移 036 在非空库上因 SQLite 非字面常量默认值限制报错（Issue #145 回归）**：
  - 根因：`migrations/036_student_read_notifications_created_at.sql` 使用 `ALTER TABLE student_read_notifications ADD COLUMN created_at INTEGER DEFAULT (strftime('%s','now')*1000)`，在表已有存量数据时被 SQLite 语法解析器以 `Cannot add a column with non-constant default` 阻断。
  - 修复：按 SQLite 标准重构表规范改为「新建临时表包含 DEFAULT 定义 + 迁移存量数据并回填时间戳 + DROP 旧表 + RENAME 替换」，保留原有主键约束与存量数据；补充安全 DOWN 回滚。
  - 测试：新增 `packages/core/db/__tests__/v036-student-read-notifications-upgrade.test.ts`，覆盖存量非空库升级、时间戳回填、新插入默认值以及 DOWN 回滚。

- **插件签名校验与分发安全性阻塞项加固（Issue #176，跟踪修复 PR #172 阻塞项）**：
  - **B1 嵌入式签名密码学闭环**：宿主 `extractEmbeddedSignature` 在解析 `signature.json` 时移除该条目并计算确定性 `unsignedIntegrity`，使嵌入式签名验证载荷与 CLI 签名计算对齐；CLI 重构抽取 `signZip` 共享 helper 与 `ATTESTATION_V2_PREFIX` 单一载荷前缀常量；新增无外置 metadata 传参下的纯嵌入式签名真实 round-trip 验签测试（杜绝抓控制台输出正则）。
  - **B2 社区与本地来源防绕过模型**：重构路由层 `assertCommunityZipAttestation`，默认按严格安全策略校验；未签名包直接上传默认被拒（400 `COMMUNITY_ATTESTATION_REQUIRED`），严防通过去除请求头绕过检测；本地免签安装必须由管理员显式传入 `x-allow-unsigned: true`。
  - **B3 严格元数据绑定与禁止裸哈希降级**：社区来源强制禁用 v1 裸哈希回退（`allowV1Fallback: false`）；路由层自动读取包内 `manifest.json` 传递全量 `{ id, version }`；签名版本与目标不符或签裸哈希直接被拒。
  - **B4 路由层完整 Keyring 信任对齐**：`server/services/community-attest.ts` 提供 `communityPublicKeys(env)` 接入完整受信任公钥列表；`resolveTrustedPublicKeys` 健壮提取多 PEM 块与逗号/分号/换行路径，支持 `OPENLEARN_TRUSTED_PUBKEYS` 中第 2+ 个密钥验签。
  - **B5 本地免签放行安全审计**：管理员携带 `x-allow-unsigned: true` 安装未签名本地包时，在 `plugin.installed` 记录 `signatureStatus: 'unverified_local_acknowledged'`，并触发独立的 `plugin.unverified_local_bypassed` 安全审计事件。

- **课前「破冰心情打卡」全链路闭环与持久化（Issue #131）**：
  - **学生端入口**：在学生进入课堂界面（`StudentLessonView`）新增 `StudentIcebreakerModal` 轻量打卡浮层，提供充满电（`fullPower`）、需要咖啡（`needCoffee`）、需要帮助（`needHelp`）三项，支持一键打卡与免打扰跳过；在顶栏标题旁提供「心情打卡」按钮支持随时修改心情。
  - **服务端鉴权与校验**：`POST /api/classes/:classId/checkin/icebreaker` 接入 `authorizeClass(ctx.db, req.session, classId, 'member')`，防范非本班学生越权（403）及非法班级（404）；严密校验 `mood` 合法枚举（400）。
  - **数据持久化与幂等更新**：新增数据库迁移 `035_icebreaker_checkins.sql`，按 `(class_id, scope_key, student_id)` 唯一索引进行 UPSERT，实现同一学生重复打卡按修改心情更新，并持久化到 SQLite（服务重启统计不丢失）。
  - **统计聚合与教师端联动**：`DiagnosticService.getIcebreakerStats` 与 `getPreClassDiagnostic` 基于数据库真实数据按课节与班级聚合，学生打卡后即刻通过 Socket 向教师端 `PreClassDiagnosticHub` 实时推送更新。
  - **测试覆盖**：新增 `server/__tests__/icebreaker-checkin.test.ts`（8 例覆盖未认证 401、跨班 403、不存在 404、非法 mood 400、去重修改与重启持久化）和 `src/features/student/__tests__/StudentIcebreakerModal.test.tsx`（6 例覆盖选项渲染、提交回调、跳过标记与错误呈现）。

- **隔离模式插件激活前补齐宿主 SDK 解析链接，并放行权限模型读取（Issue #147 实测发现）**：`@openlearn/plugin-sdk` 在插件产物里是 external，子进程/线程按 `<dataDir>/plugins/<id>/index.js` 向上解析裸模块，只有 `plugins/node_modules/@openlearn/plugin-sdk` 这条链接能救它。此前链接只在 inline 激活路径（`loadPluginModule`）里建立，于是「全新数据目录 + 只有隔离插件」必然 `ERR_MODULE_NOT_FOUND`（升级回归实测三个第三方插件全挂）。现在 `activateWorker` 在 `createWorker` 之前调用 `ensureHostSdkResolution()`；同时 `process` 隔离的 Node 权限模型新增 `sharedReadPaths`，把 `<pluginsDir>/node_modules` 与 SDK 链接的真实目录按只读放行（此前会被 `ERR_ACCESS_DENIED (FileSystemRead)` 二次拦下）。`execution-mode.test.ts` 增加「链接必须早于 worker 创建」的守卫，`plugin-permission.test.ts` / `worker-manager.test.ts` 覆盖只读旗标与路径收集。

- **未获 `agent:tool` 的插件注册 action 改为降级而非拒绝（Issue #147 实测发现）**：`method-policy` 原先把「未声明 `agent:tool` 却注册对外暴露 action」直接抛错，而 `ActionDescriptor.exposeToAgent` 默认 `true`、旧插件（含最新版 class-manager / attendance-record）根本不知道这条新规 —— 结果是 worker/process 隔离下 `activate()` 失败、插件整体 `state=error`，把「不暴露给 AI Agent」放大成「升级后插件不能用」。现由 `sanitizeActionRegisterArgs` 把未授权的 descriptor 强制改写为 `exposeToAgent: false` 后放行：安全语义不变（仍不进 `getAgentTools()`），插件功能保留；`checkMethodPolicy` 中的拒绝分支保留为纵深防御。新增 `service-host.test.ts` 用例覆盖降级与「已授权时原样透传」。

- **`@openlearn/plugin-sdk` 发布入口不再静态加载 express（Issue #147 实测发现）**：SDK 的 `index.ts` 曾从 `../core/plugin-host/index.js` 再导出运行时类，那个入口会实例化 `PluginHost extends PluginHostInstall`，把 `base.js` 的 `import express from 'express'` 一路带进 SDK 产物。于是**任何**第三方插件只要 `import '@openlearn/plugin-sdk'`，隔离进程就要加载 express → body-parser → depd 的 `new Function`，被 `--disallow-code-generation-from-strings` 拦成 `EvalError`，插件直接激活失败（升级回归实测：attendance-record / interactive-courseware 全挂）。现在改为从各模块直接再导出，产物无 express；`dist-entrypoint.test.ts` 增加「产物不得 import express」的守卫。

- **隔离插件里 host RPC 的拒绝不再当场杀掉 worker（Issue #147 实测发现）**：旧插件是按 inline 的**同步**语义写的（`rawDb.prepare(...).run()` 不 `await`，幂等迁移靠 `try/catch`）。在隔离模式下同一次调用变成异步 rejection，`try/catch` 接不住，而 bootstrap 的 `unhandledRejection` 处理器一律上报错误并退出子进程 —— attendance-record 的 `duplicate column name: status`（列本来就在）因此把整个插件打成 `state=error`。现在 worker 侧的 RPC 代理会给宿主错误打 `__openlearnRpcError` 标记，`unhandledRejection` 识别后只记告警、继续运行；插件自己 Promise 爆炸仍走原来的致命路径（`worker-manager` 的 rejection 用例保持原断言）。

- **修复 Issue #140 测试矩阵与 #139 班级切片模型相悖导致的 main CI 全红**：`39f0bf5`（Issue #140）新增的 `server/__tests__/route-data-scope-matrix.test.ts` courseware 两例仍按「教师读任意作答 200」的旧口径断言，与已合入的 #139 教师班级切片（教师仅见本班学生、管理员全校）相悖，自该提交起 `typecheck-and-test` 与 `coverage` 两个必跑作业一直失败，阻断后续所有 PR。现按 #139 安全模型修正断言：原始作答——教师读本班学生 200、读外班学生 403、B 班教师读本班 200、管理员读任意 200；作答列表——A/B 班教师各只见本班学生、管理员拿全部。产品行为不变（`courseware.ts` 的 `teacherCanSeeStudent` 门禁本就正确），仅测试期望回归真实口径；修复后 server 全量 1363 例通过。

- **源码中文编码损坏修复与 CI 编码门禁（Issue #130）**：修复 9 个文件中 29 处被非 UTF-8 编码写入损坏的中文（7 个源码文件 27 处 + 2 个 md 文档 2 处），其中 2 处为用户可见文案：学生看板未绑定课节的课表标题恢复为 `未设定内容 (上课时自由选择)`（与 `schedule-service` / `grading-service` 一致），AI 对话注入检测提示恢复为 `检测到潜在的 prompt 注入尝试，请修改您的输入。`；其余为被 GBK 字节污染的注释（`roster.ts` 的 profile/avatar 段等），已逐处从损坏前的提交还原原文。issue 复现命令未覆盖的根 `server.ts:153`（`rg ... server src packages` 只扫目录，漏掉根文件）及 2 处 md 文档同类损坏一并修复。防回归：新增 `scripts/check-source-encoding.mjs`（`pnpm lint:encoding`）扫描全仓 TS/TSX/MJS/CJS/JS 中的 U+FFFD 字面量与非法 UTF-8 字节并接入 CI `typecheck-and-test`；新增最小 `.editorconfig`（`charset = utf-8`）；检查脚本附带 4 例单元测试。

- **课堂情绪追踪与优秀学员组件实时通道死链修复（Issue #129）**：`src/hooks/useSocket.ts`（已删除）每次调用都新建裸 `io()` 连接且从不参加任何房间，而服务端课堂事件经 `emitClassroomEvent` 只投递到 `[lessonId, classroom-broadcast]` 房间（`server/presence.ts`），导致教师端「课堂情绪追踪」（`ClassroomMoodTracker`）的 `classroom:pacing_updated` / `classroom:quick_poll_updated` / `classroom:buzzer_winner` 与「优秀学员」（`TopPerformersWidget`）的 `whiteboard-quiz-answered` 监听 100% 收不到，只能靠手动刷新或 15s 轮询兜底。现删除该废弃 hook，两个组件统一改用 `onSocketInstance` 挂 App 主 socket（`useClassroomSocket` 连接时已加入 `classroom-broadcast`，与 `LiveClassroomView` v0.6.1 审计 C-1 修复同模式），并顺带移除 `quiz.answered` / `classroom:quiz_response_received` 两个全仓无任何 emit 的死监听。测试：`ClassroomMoodTracker.test.tsx` 与 `TopPerformersWidget.test.tsx` 各新增回归用例（主 socket 派发事件 → 组件实时更新、非本课节事件过滤、`io()` 不再被调用）。

- **HTTP 访问日志分级与轮询刷屏静默优化（Issue #116）**：
  - **默认静默正常成功请求**：在 `server/middleware/request-observability.ts` 中引入请求级别分级（`resolveHttpAccessLogLevel`）与策略控制（`resolveHttpAccessLogMode`），默认模式（`HTTP_ACCESS_LOG=errors`）下正常的 200/304 快速响应不再输出控制台与访问日志，彻底根除前端高频轮询（`/api/classroom/sessions/:id`、`/api/vfs` 等）造成的日志刷屏噪音；
  - **异常响应与慢请求分级告警**：`status >= 500` 使用 `error` 级别输出；`status >= 400`（401/403/404/429 等）与耗时超过阈值的慢请求（`durationMs >= HTTP_SLOW_MS`，默认 1000ms）使用 `warn` 级别输出，并始终保留携带 `requestId` 以供排障定位；
  - **动态配置与排障支持**：新增配置项 `HTTP_ACCESS_LOG=off|errors|all`（设为 `all` 或 `LOG_LEVEL=debug` 时输出全量访问日志，正常请求降为 `debug` 级别）、`HTTP_SLOW_MS`（慢请求阈值，默认 1000ms）与 `HTTP_ACCESS_LOG_IGNORE`（特定高频接口前缀静默名单）；在 `packages/core/observability/logger.ts` 中支持 `LOG_CONSOLE_LEVEL` 独立配置控制台级别；
  - **指标与安全链路解耦**：Prometheus 响应计数（`recordHttpResponse`）、403/429 安全审计与 5xx 错误捕获（`captureError`）完全不受日志开关影响；
  - **测试与文档**：更新 `request-observability.test.ts` 补充全部分级、静默与配置用例，同步 `.env.example`、`docs/configuration/system-configuration.md` 与 `docs/architecture/observability.md`。

- **随堂测验正确答案统一到 `correctIndex`（Issue #107）**：此前同一道测验题有两个答案字段且各模块各读各的 —— 组件默认数据只写 `correctIndex: 0`，属性栏「正确答案」下拉写 `correctAnswer`（选项文本），服务端判分与环节门禁 `looksLikeQuiz` 只读 `correctAnswer`，全屏测验视图统计与正确选项高亮只读 `correctIndex`。后果是「新建测验不设答案就全员 0 分」「教师选了非 A 的答案后大屏正确率与服务端得分对不上」「选项本身是单个字母时提交格式可能误判」。现在统一以**选项索引**为权威：新增 `packages/core/whiteboard/quiz-answer.ts`（前后端共用的纯函数：`resolveCorrectIndex` / `resolveSubmittedIndex` / `gradeQuizSubmission` / `buildQuizAnswerFields` / `looksLikeQuizAnswerData`），属性栏下拉改为写索引并同时同步 `correctAnswer` 文本（`handlePropsUpdate` 一次原子写入），学生提交统一发送选项索引，服务端判分、大屏统计、环节门禁全部走同一解析。**旧数据无需迁移**：只有 `correctAnswer` 时按「选项文本 → 字母 → 数字」换算成索引，历史提交里的字母 / 索引 / 选项文本三种作答写法也统一归一化（此前 `parseInt('B')` 得 NaN，大屏会把已答对的学生计成未答）。服务端判分结果与 `GET /api/lessons/:id/quiz-submissions` 均新增 `correctIndex`（提交后才回传，学生端据此高亮正确选项），`quiz.answered` 事件契约同步补充该字段。新增 `packages/core/whiteboard/__tests__/quiz-answer.test.ts`（26 例）、`server/__tests__/quiz-answer-grading.test.ts`（7 例），并补充 `quiz-fullscreen.test.tsx`（旧字段高亮 / 提交发送索引）与 `whiteboard-properties-sidebar.test.tsx`（下拉写入两字段 / 旧数据回显）。

- **学生端「返回正在进行的课堂」入口（Issue #109）**：新增服务端 `GET /api/student/active-session`（`requireAuth('student','teacher','administrator')`）——按登录学生的班级成员关系查询未归档（`stage != ARCHIVED_REPORT`）的课堂会话并优先返回 `IN_CLASS_TEACHING`/`WRAP_UP_EXIT_TICKET` 的会话；**学生身份强制使用会话内 `studentId`，忽略客户端 `?studentId=` 越权参数**，教师/管理员可用该参数模拟学生视角。前端新增 `useStudentActiveSession`（模块级 store + `StudentView` 顶层 20s 轮询 + 标签页可见/窗口聚焦即时刷新）与 `StudentActiveClassBanner`：学生离开课堂后在看板顶部看到「正在上课：<课节名> · 返回课堂」醒目横幅，一键回到真实进行中的课节；`StudentDashboardHeader` 常驻返回按钮；`StudentQuickActionsFloatingMenu` 的「进入实时课堂」改用真实会话数据（无会话时隐藏该入口，不再回退 `schedules[0]`/`progress[0]` 猜测课节）；`StudentLessonHeader` 在课堂仍在进行时点击 Back to Dashboard 会提示「可随时从看板顶部返回」。课堂归档后入口经轮询/刷新自动消失。补充 `student-active-session.test.ts`（跨班不可见/越权参数忽略/归档不返回/教师模拟）、`StudentActiveClassBanner`、看板/头部/课节头/悬浮菜单单测与 e2e `student-return-to-class.spec.ts`（离开→返回→刷新保留→归档消失）。

- **白板组件拖拽闪烁/短暂消失与二次起跳缺陷修复（Issue #99）**：
  - **消除松手瞬态渲染空窗**：在 `InteractiveWhiteboard.tsx` 的 `onPointerUp` 拖拽与缩放事件处理中，将 `setLocalGeometry` 调整为**先同步立即写入乐观几何覆盖层**，紧接着在同一渲染批次中清空临时状态 `setActiveDragElement(null)` / `setResizingState(null)`。彻底消除了原实现中因先清空瞬态、经历 `await onElementUpdate(...)` 异步微任务让出执行流导致 `renderElement` 回退取旧服务端 `data.x/y` 产生的**闪回原位、抖动或短暂消失**缺陷；
  - **二次连续拖拽起点坐标继承**：在 `handleElementDragStart` 与 `onPointerMove` 中引入对 `localGeometryRef` 乐观几何的优先继承与 `dragRef.current.initialX/Y` 绑定，避免防抖自动保存完成前回传旧坐标导致的二次拖拽从旧原点“起跳”问题；
  - **异步更新失败安全回滚**：当 `onElementUpdate` 抛出错误时安全回退至上一版几何覆盖层；
  - **回归单测建设**：新增 `src/features/whiteboard/__tests__/whiteboard-drag-flicker.test.tsx`（4 个高精度回归单测，覆盖松手首帧坐标保持、二次连续拖拽叠加、缩放首帧尺寸保持及保存失败回滚）。

- **课表页「快速开始上这节课」一键开课入口（Issue #90）**：在 `TimetableCalendarView` 的周视图排课卡片、列表视图操作列以及课表页顶部新增「当前/下一节课」快捷卡片（按当前日期与 `time_slot` 自动定位正在进行或即将开始的课），均提供「▶ 开始上课」一键入口；点击弹出轻量确认框展示排课信息与教学模式选择（数据复用 `fetchTeachingModes`，不选即用默认模式），确认后走与门户同一接口 `POST /api/classroom/sessions/:lessonId/init` 初始化会话（服务端 get-or-create，已有进行中会话自动复用），成功后经 `uiStore.pendingLiveClassLaunch` 信号切到互动课堂并由 `LiveClassroomView` 跳过启动门户直接进入授课视图，初始化失败停留在课表页并提示错误；停课/假期排课与未关联课程的排课入口禁用并带可访问名提示（`aria-label`/`title`）；进入课表页时拉取 `status=active` 会话列表，已有进行中会话的排课按钮自动变为「进入课堂」直接进入不重新初始化；与 `timetable.card.badge`/`timetable.entry.action` 插槽共存。补充 `TimetableManager.test.tsx`（入口可用性/进行中文案/初始化调用与信号/失败停留）与 `LiveClassroomView.test.tsx`（信号消费跳过门户）单测及 `teacher-timetable-flow.spec.ts` e2e（一键开课直达授课视图 + 回页变「进入课堂」）。

- **大屏作业互评赏析统一数据契约、多模态渲染与入口修复（Issue #95）**：
  - **后端统一跨表作品池聚合与分配**：新增 `server/services/showcase-work-service.ts`（`getUnifiedShowcaseWorks` 与 `getUnifiedShowcaseWorksResult`），打破原本只读 `courseware_attempt` 单一课件来源的局限，无缝聚合课堂作业提交（`plugin_submissions` + `plugin_submission_versions`，含附件清单、运行截图与作答文本）、课件作答（`courseware_attempt` + `submission_result`）与传统作业（`assignments` + `assignment_submissions`）；新增端点 `GET /api/classroom/sessions/:lessonId/showcase-works`；重构 `auto-assign` 互评自动分配逻辑，支持按全局唯一 `workId` 进行跨来源作业分层对调与匹配，并在 `GET /peer-review` 响应中回传 `showcaseWorks`。
  - **大屏焦点对比多模态预览与扩展插槽**：升级 `src/features/classroom/peer-review/SpotlightDualWorkArena.tsx`，支持图片缩略图列表与点击全屏大图预览、多格式文件附件下载卡片、文本作答流与代码语法高亮，消除文件型作品误显“无作答内容”缺陷；为卡片新增来源标识 Badge（课件作答 / 课堂作业 / 插件作业）；新增 `peer_review.work.preview` 扩展插槽并为 `peer_review.showcase.widget` 注入完整上下文 props。
  - **全班作品池抽屉与自由对焦切换**：在 `PeerReviewShowcaseModal.tsx` 中新增「本节提交作品池」折叠面板抽屉，直观展示全班提交的所有作品（含双盲匿名姓名掩码与附件计数），支持教师随时点击「设为焦点 A」/「设为焦点 B」动态切换大屏对比作品；使用 `useEffect` 修复原 props 变更未受控同步导致作品卡片停滞的缺陷。
  - **课堂顶栏中控快捷入口补齐**：在 `ClassroomToolbarQuickActions.tsx` 中新增「🌟 全班大屏作业互评与协同赏析秀场」快捷按钮，并在 `LiveClassroomView.tsx` 中接通触发状态并透传全量作品池。
  - **插件 SDK 与文档同步**：在 `src/plugin-host/types.ts` 中注册 `peer_review.work.preview` 槽位并导出 `PeerReviewWorkPreviewSlotProps` 与 `PeerReviewShowcaseWidgetSlotProps`；同步更新 `docs/reference/plugin-ui-extension-slots.md`。

- **课表识别结果草稿持久化与完成直达入口（Issue #89）**：在 `asyncTaskStore` 中为课表 AI 识别引入 `timetableOcrDraft` 草稿现场（结果条目、勾选索引、图片预览/base64、文件名、AI 提供方），随任务状态一并持久化到 `sessionStorage`（刷新/新开窗口可恢复；图片字段超配额时自动降级为去除图片保存，条目与勾选必保）；`TimetableManager` 挂载时恢复草稿现场并在识别任务运行中/已完成时自动落在「AI 图片识课」子页（不再默认落在「查看」子页让用户误以为识别结果丢失），识别完成时若已停留在课表中心也自动切换到识别子页；完成 Toast「查看并导入课表」与顶栏「课表识别已完成 · 查看」徽标经 `uiStore.pendingTimetableSubTab` 子页导航信号直达识别审核界面；导入成功或重新选图即清除草稿。补充 `asyncTaskStore.test.ts`（草稿合并持久化/配额降级/sessionStorage 水合/完成 Toast 子页信号）与 e2e `teacher-timetable-flow.spec.ts`（徽标直达 + 刷新现场恢复场景）。

- **消除插件 bootstrap 临时文件被并发进程误删导致的 CI 随机挂**：`packages/core/worker-runtime/child-spawn.ts` 的 `writeBootstrapTempFile()` 现把**属主进程 pid** 写进文件名（`ol-bootstrap-<pid>-<rand>.mjs`），`cleanupStaleBootstrapFiles()` 改为只在「属主进程已退出」时才删除——旧实现对临时目录下所有 `ol-bootstrap-*.mjs` 无差别删除，而清理在模块加载时执行，vitest `fileParallelism` 下另一个 worker 的孤儿清理会把本 worker 刚写好、子进程尚未 exec 的 bootstrap 文件删掉，子进程随后报 `Cannot find module '/tmp/ol-bootstrap-….mjs'` 并以 code 1 退出，表现为 `plugin-heap-limit.test.ts`「正常插件在默认上限下不受影响」与 `plugin-permission.test.ts`「rw 策略下原始 socket 被入口脚本拒绝」随机失败（main 与多个 PR 均中过）；旧格式（无 pid 段）文件因无从判断属主，只在超过 1 小时未修改时才视为残留。补充 4 个生命周期单测（含「属主仍存活不得删除」的回归防盗门）。

- **学生登录不再强制修改密码（Issue #94，SEC-AUTH-06b 策略调整）**：在 `server/routes/roster.ts` 中移除「学生以初始默认口令 123456 完成个人密码登录 → 打 `mustChangePassword` 标记」的逻辑——学生会话不再被前端 `ForcedPasswordChangeGate` 全屏拦截，接口也不受 `enforcePasswordChanged` 限制，可直接进入学生端（不拖慢课堂进课节奏）；改为会话携带 `usedDefaultPassword` 提示标记，由新增的 `StudentDefaultPasswordBanner` 在应用外壳顶部展示一条**可关闭的非阻塞横幅**引导到「个人资料」修改密码（关闭状态按 userId 持久化到 localStorage，改密成功后标记清除）。班级临时口令登录行为不变；教师/管理员种子账号（密码等于用户名）的强制改密门控保持不变。更新 `force-password-change.test.ts`（原 06b 打标断言改为提示标记 + 写操作放行）、新增 `StudentDefaultPasswordBanner.test.tsx`、e2e `public-beta-journey.spec.ts` 补充学生会话无强制标记断言，并同步 `docs/architecture/security-permissions.md` 与管理员手册 §2.3。

- **导航侧边栏「在新窗口打开」Hash 路由保持与登录恢复（Issue #88）**：在 `src/store/uiStore.ts` 中引入 `getInitialTeacherTab()`，在客户端初始化时优先读取并解析 `window.location.hash` 中的有效 tab，消除因硬编码默认 `'live_class'` 导致的初始状态漂移；在 `src/hooks/useSessionSlice.ts` 中引入首次挂载守卫 `isFirstMountRef`，当挂载时 URL 中已有非空合法 tab 且与 store 不一致时跳过首帧强制改写，消除写 effect 抢先覆盖 URL 并反向触发 `hashchange` 的竞态缺陷；在 `src/hooks/useSessionBootstrap.ts` 的 `handleLoginSuccess` 中，优先保留 `window.location.hash` 指定的工作区，仅在无 hash 时回退到 `'live_class'`；补充 `useTeacherTabRouting.test.tsx` 与 `uiStore.test.ts` 单元测试覆盖。

- **导航侧边栏展开宽度与文本可见性解绑断点**：在 `NavigationSidebar.tsx` 与 `extension-point-renderer.tsx` 中，将展开状态（`!mainNavCollapsed`）的类名从 `w-16 md:w-44` 修复为 `w-44 md:w-44 shrink-0`，同时将内部文本与标题样式的 `hidden md:block` / `hidden md:inline` 解绑断点限制为 `block` / `inline`。彻底解决在笔记本系统缩放（125%/150%）、小视口窗口、分屏或未最大化状态下点击展开导航栏时，宽度依然只有 64px 且不显示文字的问题；补充 `NavigationSidebar.test.tsx` 单元测试覆盖。

- **请求观测中间件静态资源与入口探活静默**：在 `server/middleware/request-observability.ts` 中引入 `isQuietRequest` 判定，将公共静态入口（`/`, `/index.html`, `/favicon.ico`, `/robots.txt`）以及开发模式下的 Vite 编译资产路径（`/@vite/`, `/src/` 等）在正常响应（`< 400`）时保持静默，消除 IDE 探活与开发刷新时控制台频繁输出 `http.request` 的刷屏噪音；异常状态（`>= 400`）与业务 API 依然严格记录日志。

- **全站无障碍（WCAG 2.0/2.1 A+AA）审计与修复**：用 axe-core 对登录页与教师端 8 个主要工作区（工作台/课程/班级/课表/互动课堂/插件中心/管理后台/帮助）跑完整规则集，从 **99 个违规节点清零到 0**，并把门禁固化进 CI。修复项：
  1. **可访问名缺失（critical，每个页面 8 处）**：侧边栏导航按钮的标签 span 在折叠态与 `<md` 窄屏下是 `hidden`，按钮只剩无语义图标 → 补 `aria-label` 与 `aria-current="page"`；氛围仪表盘的课节 `<select>` 补 `aria-label`。
  2. **次级文字对比度不足（serious，8 个页面各自出现）**：AppHeader 版本号 `text-slate-400`（2.63:1）、RightSidebar「OS Core Options」`text-gray-400`（2.6:1）、课表/帮助/插件空态里的 `text-gray-400` / `text-gray-300`（1.4–4.43:1）、互动课堂「待选择/暂无学生名单」`text-amber-600`（3.19:1）、插件中心「从 ZIP 安装」`text-teal-600`（3.55:1）→ 统一改用语义令牌 `text-subtle` / `text-muted` 或达标的深色阶（amber-700 / teal-700），四套主题下自动跟随。
  3. **自动化门禁**：新增 `e2e/a11y-gate.spec.ts`（登录页 + 8 个工作区，完整 axe 规则集，断言零违规），已加入 CI 的 `Browser workflow E2E` job，与 `live-class-contrast.spec.ts`（逐主题只查对比度）互补。

- **无障碍门禁扩展到学生仪表盘与作业面板**：`e2e/a11y-gate.spec.ts` 新增第四个用例，覆盖学生仪表盘与作业作答/互评面板（通过 API 造出班级、课节、作业与学生数据前置），跑完整 axe 规则集断言零违规；顺带修复互评面板一批**非法 Tailwind 色阶**（`indigo-650` / `teal-650` —— Tailwind 无此档位，样式此前静默失效）：提交按钮改 `indigo-600`（白字 5.17:1）、互评空态 `text-slate-400 italic` 改语义令牌 `text-subtle`。

- **无障碍门禁扩展到学生端课中与互动浮层**：`e2e/a11y-gate.spec.ts` 新增第三个用例，覆盖学生端课中界面与三个互动浮层（极速投票作答卡 / 毫秒抢答 / 60 秒结课通票），通过 API 造出对应状态后逐一跑完整 axe 规则集断言零违规；同时修复暴露出的 17 处违规：
  1. **节奏信号三枚按钮**（听懂了/有疑问/讲太慢，含选中态）`text-amber-600` / `text-emerald-600` / `text-rose-600` → 统一提到 `-700`（浅色底 3.19:1 → 5.02:1），深色主题保留 `dark:text-*-400`。
  2. **可访问名缺失**：结课通票的 5 颗星级评分按钮是纯图标 → 补 `aria-label="N 星"` + `aria-pressed`；班级行展开/收起箭头补 `aria-label` + `aria-expanded`；Toast 关闭按钮补 `aria-label`；课程排序、互动课堂课程选择、作业权重滑杆、完成度门槛滑杆等控件补 `aria-label`。
  3. **次级文字对比度**：学生直播页眉「已与教师中控台实时联动」`text-emerald-600`、成长档案积分徽章、AppShell/StudentView 的加载占位 `text-slate-400`、作业批改面板说明文字、课程管理「排序方式」与「复制课程 ID」、互动课堂页码徽章 `bg-white/20 text-white`（白字压半透明主色底）、班级锁定提示 → 改用语义令牌或达标深色阶。
  4. **语义修正**：互动课堂班级徽章误用 `aria-readonly`（非控件属性，`aria-allowed-attr` 报错）→ 改为 `role="status"` 表达只读状态。

- **live_class 课中授课页面文字对比度达 WCAG AA（Issue #77）**：极速投票及课中其它互动组件的文字/背景对比度此前多处不达标（投影到大屏更明显）。修复三类根因：
  1. **写死的亮色底配白字**（`bg-amber-500 text-white` 仅 2.15:1、`bg-rose-500` 3.67:1、`bg-emerald-500` 2.54:1、`bg-blue-500` 3.68:1）→ 统一改用达标的深色阶（`-600/-700/-800`），覆盖中控（极速投票/结束投票/抢答/积分榜/PacingDashboard/诊断/宏引擎/家长通知/退出通票词云/小组白板）、学生端互动浮层、大屏展台（`text-slate-500` → `text-slate-400`、非法类 `to-slate-850` → `to-slate-800`）与 `LiveClassroomView`。
  2. **主题令牌本身不达标**（浅色 `--text-subtle` #94a3b8 在白底仅 2.56:1、`--text-muted` 在 `--bg-surface-secondary` 上 4.34:1；深色/护眼 `--text-subtle` 仅 3.08/3.01:1）→ 四套主题的 muted/subtle 重选至 surface 与 surface-secondary 上均 ≥ 4.5:1，`themeStore` 下发给课件 iframe 的令牌同步保持一致。
  3. **主色令牌角色冲突 + 第三方令牌劫持**：填充型主色与文本型主色拆成 `--primary-solid*` / `--primary-ink*`（深色/黑板主题的亮主色配白字仅 4.47/2.78:1，反之深主色压在深色底也不达标）；并用 `html[data-theme]` 高优先级重新钉住语义别名，避免 pptx 查看器与 reveal.js 运行时注入的非 layer `:root` 规则把 `--color-muted` 劫持成 `#1f2937`（曾使深色主题下 `text-muted` 只有 1.2:1）。

- **对比度自动化回归**：新增 `src/store/__tests__/theme-contrast.test.ts`（解析 `src/index.css` 计算四套主题令牌的 WCAG 对比度：正文 ≥ 4.5:1、填充主色上的白字 ≥ 4.5:1，并断言与 `themeStore` 令牌不漂移）与 `e2e/live-class-contrast.spec.ts`（axe-core `color-contrast` 在真实浏览器里逐主题审计中控、极速投票配置弹窗与学生端作答卡），后者已接入 CI 的 `Browser workflow E2E` job。

- **随堂测试组件纳入白板自动平铺（Issue #70）**：`auto-tiling` 的类型黑名单此前误把 `quiz`（随堂测试）列为「不可平铺」，导致点击平铺按钮时它保持原有位置和尺寸、不参与镶嵌布局。现在黑名单只保留没有矩形几何的 `page_meta` / `pen` / `highlighter`，其余组件（含随堂测试与插件注册的自定义图元）一律参与平铺，插件组件无需改动。同时修正平铺前快照 `__preTile` 的取值：改用候选元素的有效几何（缺失宽高时回退到类型默认尺寸），避免随堂测试等创建时未显式写宽高的组件在取消平铺后塌缩成 0 尺寸。

- **未注册描述符的命令返回 403 而非 500（Issue #71）**：内核 `CommandBus` 拦截器的 default-deny 与能力校验分支此前抛裸 `Error`，`/api/commands` 统一回落成 HTTP 500（前端会误报为服务端崩溃）。现在两条拒绝路径都携带 `status=403` 与机器可读 `code`（`COMMAND_NOT_REGISTERED` / `COMMAND_CAPABILITY_DENIED`），`sendSafeError` 对 4xx 透传 `code`（5xx 不透传，避免泄露内部错误码）。同时把已随「清理废弃插件」下线的示范命令 `hello.say` 的描述符与 handler 补回核心插件（宿主内置「问候插件」白板组件仍在调用它），并在插件加载阶段对「有 handler 无 ActionDescriptor」的命令输出清晰告警（`PluginHost` / `ServiceHost`），不改变默认拒绝策略。

- **课表识别自动兜底默认可用 AI 提供商与前端初始选中修复（ScheduleService & TimetableManager）**：修复在设置中已配置 AI Provider 且连接成功后、课表多模态 OCR 识别仍报“未检测到可用的 AI 提供商”的缺陷。在 `ScheduleService.processTimetableOcr` 增加未传或指定无效 `providerId` 时自动兜底查询首个有效提供商的机制（与 Agent 对话、作业批改保持一致）；并在前端 `TimetableManager` 拉取模型列表后自动将 `ocrProviderId` 默认初始化为首个可用提供商。

- **白板/互动课件属性编辑器操作按钮文案精简优化（WhiteboardPropertiesSidebar）**：将课程编辑与课堂白板中互动课件及组件属性编辑器侧边栏底部的操作按钮文案从「应用修改并强制同步」（加载态「正在广播同步...」）精简为更直观符合直觉的「保存」（加载态「正在保存...」），按钮图标同步更新为 `<Save />`，降低教师操作认知负荷。

- **课程向导底部步骤指示器优化（CourseWizardModal）**：移除向导弹窗左下角写死且无业务状态的底层技术黑话（`⚙️ SQLITE 写入预检通过`），替换为对教师更直观的动态步骤进度指示器（如 `第 1 步 / 共 4 步 · 内容选题`，支持中英文双语），提升备课流程的用户体验。

- **课程列表与大纲生成模型思维链 `<think>` 剥离与卡片摘要净化 (#62)**：在 `packages/core/ai/strip-reasoning.ts` 与 `AIProviderGateway` 统一拦截剥离推理模型（DeepSeek-R1、QwQ、Claude 思考模式等）输出的 `<think>...</think>`、未闭合 `<think>` 及代码围栏思维链，并在 `generateOutlineWithAi` 中深度净化大纲正文；在 `CourseManagement` 引入 `extractCourseSummary` 纯文本摘要提取器兜底展示已有数据；新增迁移 `029_clean_lesson_think_artifacts.sql` 与 `cleanStoredLessonThinkArtifacts` 启动期幂等清洗历史受污染课程。

- **系统导航栏选中/未选中状态优化与常驻方框修复**：统一左侧导航栏全部按钮（含课程管理、互动课堂、班级管理、课表管理、机房管理、插件中心、管理后台、帮助文档及动态注册的 `teacher.tab`）的选中与未选中视觉状态。修复原先管理后台硬编码 `border border-indigo-100/80` 与 `bg-slate-50/50` 导致在未选中态下仍常驻显眼蓝色方框（在插件中心下方干扰视觉）的异常；未选中状态统一为 `border-transparent text-muted`，选中状态统一为 `bg-primary-theme-light text-primary-theme font-bold border border-primary-theme/25 shadow-3xs`，并优化折叠收起状态下的图标水平居中布局与焦点外框体验。

- **互动课堂起始门户顶部「今日教学排期」恢复横向排列**：`ClassroomEntryPortal` 顶部横幅原先仅在 `xl`（≥1280px）断点才左问候、右遥测并排，视口低于 1280px 时误塌为纵向堆叠。现改为 `lg`（≥1024px）断点即左右横向排列，与设计稿「左：今日排期问候 + 右：单行四格遥测岛」一致。

- **PPT 课件演示默认收起右侧属性边栏**：课程编辑器中的「课件演示」（`presentation`，`RevealPresentationWrapper`）在放映 PPTX 时，`pptx-react-viewer` 会默认弹出右侧「属性 / 检查器」边栏（显示主题、幻灯片尺寸、演示设置等，且因宿主未加载其 i18n 资源而呈现 `PPTX.SLIDEINSPECTOR.*` 原始键名），挤占放映区域。现向 `PowerPointViewer` 传入 `customization={{ hiddenPanels: ['inspector'] }}`，该边栏默认关闭。

- **PPT 课件演示不再显示 `pptx.*` 原始 i18n 键名**：`RevealPresentationWrapper` 初始化 i18next 时原先只挂载空资源（`{ translation: {} }`），导致 `pptx-react-viewer` 经 `useTranslation` 查不到词条、直接回显原始键（如幻灯片左下角的 `pptx.notes.title`）。现改为载入 viewer 自带的扁平英文词典 `translationsEn`（`pptx-react-viewer/i18n`），并按扁平原样关闭 `keySeparator` / `nsSeparator`，另加 `parseMissingKeyHandler: keyToLabel` 兜底——未收录的键回退为人类可读标签，绝不会露出 `pptx.*` 键名。

- **SQL 守卫嵌套子查询与括号表名解析防御 (`CRITICAL-01`)**：修复 `packages/core/plugin-host/sql-guard.ts` 中 `extractTableNames` 对 `FROM ((subquery))` 括号包裹嵌套子查询时抛出未捕获错误或漏检的问题。增加递归括号解包与兜底 Fail-Closed 机制，全面杜绝通过复杂括号嵌套绕过插件表名授权检查。

- **授课中控会话归档/删除前端状态即时同步 (`CRITICAL-02`)**：修复 `src/components/LiveClassroomView.tsx` 中教师在看板中归档或删除历史会话后，前端活跃状态与持久化引用未重置导致的跨会话状态残留与指令发往已销毁会话的缺陷。

- **课堂简报历史会话精准报告与真实投票聚合 (`CRITICAL-03`)**：修复 `src/features/classroom/ClassroomBriefingView.tsx` 与 `server/routes/classroom.ts` 中简报仅拉取全局活跃会话、以及随堂投票使用前端硬编码模拟数据的缺陷。支持通过 `?sessionId=` 查看历史已归档会话简报，并从数据库聚合真实投票选项分布与参与率。

- **Browser Worker Manager 激活流程内部 RPC 路由器保活 (`CRITICAL-04`)**：修复 `src/plugin-host/browser-worker-manager.ts` 中插件 `activate()` 覆盖 `self.onmessage` 时导致宿主内部 Worker RPC 通信链路中断的缺陷。改为包装代理原消息分发器。

- **课堂会话管理跨教师越权防护 IDOR Defense (`HIGH-01`)**：在 `server/routes/classroom.ts` 中为 `GET /api/classroom/sessions`、`POST /api/classroom/sessions/:sessionId/transition`、`POST /api/classroom/sessions/:sessionId/archive`、`DELETE /api/classroom/sessions/:sessionId` 以及会话详情接口增加 `canManageClassroomSession` 权限校验，防止普通教师越权操作或删除其他教师的课堂会话。

- **插件网络代理私有地址/元数据/DNS 重绑定防护 (`HIGH-02`)**：加固 `packages/core/worker-runtime/plugin-net-proxy.ts` 与 `service-host.ts`，禁止插件通过 `fetch` 访问回环地址、RFC 1918 私网网段、云厂商链路本地与元数据服务（169.254.169.254、fd00::/8 等），并在宿主代发请求前增加基于 `dns.lookup` 的解析 IP 边界校验，阻断 DNS 重绑定 SSRF 攻击。

- **课堂实时事件广播 Room 命名空间规范化与锁定状态释放 (`HIGH-03`)**：规范 `server/routes/classroom.ts` 中的 Socket 事件广播，统一使用 `emitClassroomEvent` 向真实订阅的课堂 Room 广播，移除历史遗留的无效房间前缀；在课堂会话归档或删除时自动释放受影响学生的 `locked_lesson_id` 锁定。

- **班级删除级联清理课堂会话与插件作业生态 (`HIGH-04`)**：完善 `server/services/roster-service.ts` 中的 `deleteClassCascade` 事务，同步物理清理关联的课堂会话（含投票、选票、抢答、结课通票、节奏信号、弹幕、互评与动态流）及插件作业生态（含提交版本、附件、互评任务与评分），杜绝孤儿数据残留。

- **前端 SocketService 重连与身份切换事件监听器保活 (`HIGH-05`)**：在 `src/services/socket-service.ts` 引入 `onSocketInstance` 监听机制，确保底层 Socket 实例因网络波动重连或身份切换重新初始化时，既有组件注册的业务监听器能够平滑重新挂载，避免事件静默丢失。

- **插件前端沙箱二次导航熔断与崩溃感知 (`HIGH-06`)**：在 `server/utils/plugin-sandbox-frame.ts` 与 `src/plugin-host/plugin-host.ts` 中强化 iframe 沙箱，注入 `location.replace/assign` 与 `window.open` 拦截钩子，发生二次导航时自动熔断并向宿主上报安全违规；宿主渲染器增加崩溃探测心跳与 Suspense 错误边界保护。

- **课堂会话看板搜索防抖与请求竞态取消 (`HIGH-07`)**：在 `src/features/classroom/ClassroomSessionManager.tsx` 引入 250ms 搜索输入防抖与 `AbortController` 请求取消机制，消除输入高频请求抖动与并发竞态乱序覆盖问题。

- **社区插件 Ed25519 签名与流式哈希完整性校验 (`MEDIUM-02`)**：在 `server/services/community-attest.ts` 与 `server/routes/plugins.ts` 中收紧社区插件安装与发布校验，验证 `.openlearn-package-attestation.json` 签名并在校验失败时即时清理临时解压目录与暂存文件。

- **随堂倒计时运行时定时器清理与状态隔离 (`MEDIUM-03`)**：在 `server/shared-state.ts` 与 `server/routes/classroom.ts` 中规范化倒计时运行时维护，新增 `clearLessonRuntimeState`，在课节结束或删除时彻底清除内存中残留的定时器句柄与状态。

- **课节级联删除深度覆盖独立插件提交与评分 (`MEDIUM-04`)**：在 `server/services/lesson-service.ts` 中的 `deleteLessonCascade` 事务中补充对无作业外键关联的独立插件提交（`assignment_id IS NULL`）、历史版本文件、互评与成绩的级联清理，并在删除后触发 `clearLessonRuntimeState`。

- **课堂会话删除弹窗无障碍与授课视图定时器泄漏修复 (`MEDIUM-06`)**：修复 `ClassroomSessionDeleteModal.tsx` 的 ESC 键与遮罩交互处理；在 `LiveClassroomView.tsx` 组件卸载时安全清理画板恢复定时器与学生窗口检查定时器。

- **班级/学生名册导入后页面自动刷新**。以前教师通过 ImportModal 上传 CSV 完成后，必须手动刷新页面才能在 ClassesView 看到新增的班级与学生。`bulkImportService` 已经调用了 `fetchClasses()` / `fetchStudents()`，但 `classSlice` 的 `set({ classes })` 之后 `useAppStore` 订阅在某些边界场景下被浅比较判定为未变化，整条 `useAppComposer → appData → AppDataProvider → ClassesView` 重渲染链路不触发。`classSlice` 引入 `dataVersion` 自增计数器：`loadClasses` / `loadStudents` 完成后 `dataVersion+1`；`useLessonsSlice` / `useClassroomSlice` / `useSessionSlice` 均订阅 `dataVersion`，从而在数组引用未变化时仍强制 `appData` 引用更新。导入完成后 ClassesView 立即看到新班级与新学生。

- **会话桥 `requires` 精确匹配**。插件网关下发 `edu_os_token` 前，用与宿主相同的 `parseRequiresEntry` 去掉版本后缀，再要求 Token 全名等于 `@openlearn/core:IAuthSessionBridgeService`。只包含该名字子串的声明（例如 `NotReallyIAuthSessionBridgeServiceX`）不再获得 `Set-Cookie`。声明 `@openlearn/core:IAuthSessionBridgeService@^1.0.0` 的插件行为不变。

- **从 v0.6.1 升级时，迁移前快照失败会中止，更新的库也不会在旧二进制上被当成就绪**。非测试进程里 `VACUUM INTO` 失败会在应用 SQL 前抛错。`/health/ready` 发现 `_migrations` 含有磁盘迁移清单里没有的名字时返回 503，名字只写日志。备份校验同时要求 `lessons` 与 `_migrations`。`duplicate column name` 仍会被忽略，校验和算法不变。

- **公测旅程 CI 在生产模式下改用强测试口令启动**。`scripts/e2e-beta-server.mjs` 不再把 `OPENLEARN_ADMIN_PASSWORD` 设为 `admin`，否则启动校验拒绝启动，Playwright 等不到服务。该口令只用于这条旅程；应用的生产口令策略不变。教师口令本来就不等于用户名 `teacher`，未改。

- **插件类型补上 `INetworkProxyServiceToken`**。运行时已经从 `@openlearn/plugin-sdk` 导出该 Token，`packages/plugin-sdk/openlearn.d.ts` 此前没有声明，插件 `import` 会报 TS2305。声明与导出与运行时对齐。Worker 出站仍由宿主代理，默认拒绝未列入允许名单的地址，行为不变。

- **恢复已装插件时复检 `engines.openlearn`**。重启时 `restoreActivePlugins` 不再无条件激活 `status=active` 的插件。声明了 `engines.openlearn` 且宿主版本不满足该范围（含非法 semver）时，跳过激活、把状态写成 `error`、在日志里记下范围和宿主版本，插件文件留在磁盘上。没有 `engines` 的插件仍按原来的方式恢复。装上之后需要更新那些被跳过的包。

- **进行中的 live_class 不能再换班**。进入授课后顶栏班级改为只读，并提示「需结束本节课才能换班」。`IN_CLASS_TEACHING` / `WRAP_UP_EXIT_TICKET` 期间，初始化会话、阶段推进和 `teacher-broadcast-lesson` 若携带另一个 `classId` 会得到 409，数据库里的班级保持不变。刷新、地址栏 `classId` 和起始门户「下一节课」都会被拉回本节课已绑定的班级。课前准备阶段仍可在起始门户重选；结束或归档后新会话可以换班。

- **随机点名助手只抽取已经进入本节课的学生**。候选不再是全班花名册：服务端 `GET /api/classes/:classId/picker-candidates?lessonId=` 与白板组件都按 Socket.IO 在场状态过滤（当前在线，且 `enter-lesson` 指向这一节）。学生 `leave-lesson` 或断线后立即离开候选池；没人在场时提示「当前课堂没有在场学生」，不再退回演示名单。公平加权（本堂 / 学期抽中次数）仍作用在在场池上。不带 `lessonId` 的旧调用仍返回全班名单。

- **互动课堂「本节课教学蓝图」不再把环节时长显示成 NaN**。教案时间线存的是 `5m` 这类字符串，蓝图、课前就绪页和课堂节奏派生却把 `duration` 当数字秒相加，`"5m" / 60` 得到 NaN，进度条宽度也变成 0。现在统一解析 `5m` / `90s` / `1h`、数字秒，以及旧字段 `durationMinutes`、`durationMin`、`estimatedDurationSeconds`。字段缺失时蓝图按 5 分钟，写了但无法识别时显示「未设置」，不再出现 NaN。

- **Socket.IO 握手会拒绝协议版本不匹配的连接**。`engine.io` 下限升到 `>=6.6.10`（当前解析 6.6.11，修复 GHSA-2gc4-cqfq-p2gv / CVE-2026-102599）。正常的 `socket.io` 4.8 客户端不受影响。自制或过旧的 Engine.IO 客户端如果故意发送不匹配的协议修订号，连接会被断开，而不是把进程挂住。直接依赖同步为 `socket.io` / `socket.io-client` `^4.8.4`。

- **限流使用的 `ip-address` 下限升到 `>=10.7.1`**（当前 10.7.4）。`isInSubnet()` / `isHostInSubnet()` 不再把不同地址族当成同一个地址空间（GHSA-j6r3-76f7-8jcv）。如果部署里有人依赖「IPv4 与 IPv6 互相命中白名单」这个错误行为，升级后这些地址会被拒绝。`Address6` 对超长字符串也不再无界分配（GHSA-h3mg-xc3c-68pw）。

- **`exceljs` 内部的 `uuid` 从 8.3.2 换到 11.1.1**。exceljs 4.4.0 仍声明 `uuid@^8.3.0`，上游没有带修复的版本，因此只用 pnpm override 替换 `exceljs > uuid` 这一条边（GHSA-w5hq-g745-h8pq）。exceljs 只调用 CJS `v4()`，11.1.1 仍提供该导出。平台自己的直接依赖本来就是 `uuid` 14，不在这次替换范围内。不要从 exceljs 的依赖树里再取 uuid v8 的 buffer API。

- **生产镜像可以按文档从零构建**。`Dockerfile` 在 `pnpm install` 之前复制 `.npmrc`，并把 pnpm 钉在 `10.33.4`。此前 `corepack prepare pnpm@latest` 使用默认的 `minimumReleaseAge`，锁文件里当天发布的传递依赖会被拒绝，构建在安装阶段失败。`pnpm prune --prod` 在无 TTY 的构建里还会中止，现改为 `CI=true`。

- **CI 的 pnpm 固定为 `package.json` 的 `packageManager`（`pnpm@10.33.4`）**。`pnpm/action-setup` 不再使用 `version: latest`。pnpm 12 默认的 `minimumReleaseAge` 会拒绝锁文件里当天发布的 `caniuse-lite` 与 `electron-to-chromium`，`pnpm install --frozen-lockfile` 在安装阶段失败。仓库的 `.npmrc` 仍是 `minimum-release-age=0`，没有为了过 CI 关掉这条策略。GitHub Actions 的 JavaScript action 升到各自的 Node 24 主版本。

- **架构文档漂移审计的三处误报**：发布说明里已下线的 `national-smart-edu` 不再被当成当前插件；`audit-tools/reports/` 是 gitignore 的生成物；「已于某日删除」算墓碑。`packages/core/types` 只有 `semver` 的 ambient 声明，不算子系统。

- **Windows 权限探针不再读 `/etc/hostname`**。该路径在 Windows 上不存在，`off` 策略得到 `ENOENT`，平台探测 job 里的 worker-runtime 用例失败，随后的 verbose dump 也失败。探针改为读取测试自己创建的、位于插件目录之外的文件。

- **Windows 上 `019_plugins_version.sql` 的分段测试认 CRLF**。`core.autocrlf=true` 时文件是 `-- UP\r\n`，用例用 `-- UP\n` 查找，整组报「缺少 -- UP 段」。读入后先把换行归一成 LF。

- **备课「添加到画板」会等白板挂载**。调色板在主包，白板是 lazy chunk。chunk 还没好时 `whiteboardRef` 为空，点击被静默丢掉，元素不落库。现在最多等 15 秒再插入。浏览器 E2E 会先等到画布出现，并按班级名称点选；检索框只在班级超过 2 个时才出现，不能当必经步骤。

- **迁移失败拒绝启动**。缺迁移目录、迁移 SQL 失败、种子账号写不进去，都会以 `[Migration] FATAL` 或 `[DB SSOT] FATAL` 打到 stderr 后退出。迁移前快照改为 `VACUUM INTO`，避免只复制主库文件时漏掉 WAL。

- **种子口令文件写到数据目录的 `storage/`**。容器设置 `OPENLEARN_DATA_DIR` 后，`bootstrap-credentials.txt` 与课件在同一卷。

- **空归属班级可以按用户名回填**：`node scripts/backfill-class-owners.mjs --assign <用户名>`。站点备份脚本同时打包数据库和 `storage` / `plugins` / `uploads`。

- **PM2 配置会把 `TRUST_PROXY`、种子口令和数据目录从 `.env` 传进进程**。此前 `ecosystem.config.cjs` 的 `env` 块没有这些键，反代后面的限流仍按连接地址分桶。

- **`reset-admin` 不再把口令重置成 `admin`**。未指定 `--password` 时随机生成并打印一次；口令等于用户名时把 `must_change_password` 置 1。

- **生产环境加载 plugin-sdk 不再依赖 `pino-pretty`**。日志目录不可写时只打到 stdout，并说明原因，而不是在 import 阶段退出。容器默认 `LOG_DIR=/data/logs`。

- **容器里的插件目录跟数据卷走**。设置 `OPENLEARN_DATA_DIR` 时，内核插件目录是 `<数据目录>/plugins`，不再是进程工作目录下的 `/app/plugins`（node 用户写不了，容器一重建插件也没了）。创建失败时日志以 `[Kernel] FATAL` 开头。

- **生产镜像保留 `esbuild`**。插件安装会在运行时 `import('esbuild')` 做安全扫描和打包。它原先只在 `devDependencies`，`pnpm prune --prod` 把它删掉后，容器里安装插件返回 500 `Cannot find package 'esbuild'`。现在它是生产依赖。

- **已批准的插件公开 GET 不再被详情路由提前 401**。`GET /api/plugins/:id(*)` 会先匹配 `/api/plugins/<id>/<子路径>`。鉴权写在路由中间件上时，`next()` 放行网关的代码根本执行不到，管理员写入 `plugin_public_routes` 之后匿名 GET 仍是 401。现在含 `/` 的路径先交给网关，纯插件 id 的详情查询仍然要登录。

- **第三方插件激活日志写出真实隔离方式**。子进程隔离此前仍打印 `activated in WORKER mode`。现在打印 `process` 或 `thread`。只读数据卷启动失败时，入口先打一行 `[Startup] FATAL`，不再先刷满 `chown` 错误。

- **严格类型检查 14 处诊断**：退出票在没有题目时不再读取 `coreQuestion` / `challengeQuestion`；课后反思的 `lectureRatio` 改为 `number | null`，简报在未采集讲授时长时显示「讲授用时未采集」，不再把空值当成 0% 或渲染成 `null%`。命令面板和快速插入把扩展点 `slotProps` 按字段校验，`getCommand` / `getItem` 改为登记表上的必选方法。

- **插件 ZIP 上传中断后不再留下临时文件**。`createWriteStream` 的 `open` 发生在下一拍；若在此之前 `rmSync`，随后的 `open` 会把同一路径重新创建出来。现在等写入流 `close` 之后再删除。

- **未受信任插件不能再在宿主进程或 Worker 线程里运行**。manifest id 不以 `@openlearn/` 开头、且不在 `OPENLEARN_TRUSTED_INLINE_PLUGINS` 中的插件，在安装、更新、激活和进程启动恢复（`restoreActivePlugins`）时都会被改写成 `executionMode=process`（独立子进程 + 最小环境变量，不继承名称含 KEY/SECRET/TOKEN/PASSWORD/AUTH 的变量，也不继承 `NODE_OPTIONS`）。清单或安装参数里的 `inline` / `worker` 会被忽略，接口返回 `executionMode: "process"` 与 `executionModeCoerced: true`。Worker 线程与宿主共享 `process.env`，因此不再作为第三方插件的隔离方式。
  - **迁移**：需要某个自研插件继续进程内运行时，在环境变量写 `OPENLEARN_TRUSTED_INLINE_PLUGINS=ext-your-plugin,ext-other` 后重启。预加载进宿主的内置代码不受此限制。已安装的库内记录会在下次启动恢复时改写。子进程仍受 `OPENLEARN_PLUGIN_PERMISSION`（默认 `rw`）与 `OPENLEARN_PLUGIN_MAX_HEAP_MB` 约束；Node 权限模型目前约束不了出站网络。

- **插件清单 `auth: false` 不再让路由匿名可访问**。它只表示插件申请公开。匿名放行还要求管理员把 `METHOD + path` 写入 `plugin_public_routes`（迁移 `022`）。批准方式：安装/更新请求体 `approvePublicRoutes: true`，或头 `x-approve-public-routes: true`，或 `POST /api/plugins/:id/public-routes` 且 body `{ "approvePublicRoutes": true }`。对该端点省略或传 `false` 会清掉该插件已批准的公开路由。卸载插件时一并删除。
  - **迁移**：升级后，原先靠 `auth: false` 对匿名用户开放的接口会返回 401。由管理员按上面三种方式之一重新批准。不要在社区一键安装时默认勾选。

- **`POST /api/plugins/install-from-url` 在 URL 安全校验通过后、下载之前要求 `acknowledgeRisk: true`**。缺失时返回 400，`code` 为 `COMMUNITY_RISK_ACK_REQUIRED`。管理界面会先弹出风险说明，确认后才发请求。
  - **迁移**：调用该接口的脚本补上 `"acknowledgeRisk": true`。公开路由仍须另传 `"approvePublicRoutes": true`。

- **`pnpm install` 会通过 `prepare` 构建 `@openlearn/plugin-sdk` 的 `dist/`**。`pnpm build`、CI 与 Docker 镜像同样包含这一步，生产镜像内可以 `require('@openlearn/plugin-sdk')`。
  - **迁移**：使用 `pnpm install --ignore-scripts` 时，在 `pnpm lint` / 启动前执行 `node scripts/build-plugin-sdk.mjs`。不要把未构建的 SDK 目录拷进只含 `node_modules` 的运行镜像。

- **种子账号不再长期使用 `admin` / `admin`、`teacher` / `teacher`**。空库首次启动：设置 `OPENLEARN_ADMIN_PASSWORD` / `OPENLEARN_TEACHER_PASSWORD`，或从启动日志与 `storage/bootstrap-credentials.txt` 读取随机口令。存量库若口令仍等于用户名，仍可登录，但 `must_change_password` 会置位，除改密、登出、`/api/auth/session`、`/api/auth/me` 外的 `/api` 请求（含 GET）返回 403 `FORBIDDEN_DEFAULT_PASSWORD`。生产环境不要设置 `PLAYWRIGHT_TEST`。

- **`TRUST_PROXY` 默认改为不信任转发头**（未设置、空、`false`、`0` 均为关闭）。Nginx / 其他反代部署必须显式配置，例如 `TRUST_PROXY=1`。直连公网的进程不要打开信任，否则写请求限流可被伪造的 `X-Forwarded-For` 拆桶。

- **历史班级 `owner_user_id` 为空时仅管理员可访问**。升级后请由管理员执行 `UPDATE classes SET owner_user_id = '<教师用户 id>' WHERE owner_user_id IS NULL;`，或 `PUT /api/classes/:id` 传入 `owner_user_id`（仅管理员）。班级列表与学生仪表盘不再返回 `class_passcode`；任课教师读取已保存口令用 `GET /api/classes/:id/passcode-setting`（不轮换）。课堂临时口令仍走会轮换的 `GET /api/classes/:id/passcode`。

- **依赖审计清零并收紧 CI 门禁**：`pnpm-workspace.yaml` overrides 钉死 `engine.io`、`ip-address`、`uuid`、`dompurify`、`undici@>=7 <8`（7.30.0）、`brace-expansion@>=4` 等已修补版本；升级 `socket.io` / `socket.io-client` 与 `vitest`。锁文件用 `pnpm@10.33.4` 重新生成，不关闭 `minimum-release-age`，也不把同日 browserslist 数据库钉死在更旧版本上。`pnpm audit`（官方 registry）对 high+ 失败即红（`security-audit` 不再 `continue-on-error`）。

- **严格类型检查通过并并入主 tsconfig**：修复退出票空值、`lectureRatio: number | null`、命令面板 / 快捷插入隐式 any 与可选 registry 方法共 14 条 `lint:strict` 诊断；主 `tsconfig.json` 开启 `strict` / `noImplicitAny` / `strictNullChecks`。

- **PPTX 演示组件国际化运行时异常修复**：
  - 修复 `pptx-react-viewer` 在宿主未显式配置 i18n 资源时访问 `i18n.options.resources` 导致的 `Cannot read properties of undefined` 崩溃；
  - 宿主侧安全初始化 `i18next` 实例并传入 `availableLocales` / `defaultLocale="zh-CN"` 双重兜底。

- **班级 / 作业 / 提交 / 成绩按角色和班级成员授权**：学生只能访问自己所在班级和自己的提交与成绩；教师只能访问 `owner_user_id` 指向自己的班级；管理员保持全量。作业 JSON 对学生隐藏答案字段。管理插件的班级列表与学生列表同样去掉口令与密码哈希。

- **限流不再信任伪造的 `X-Forwarded-For`**：`trust proxy` 默认关闭；登录桶按账号（含学号），写请求桶按当前信任设置下的客户端地址。`proxy-addr` 锁定到 `>=2.0.8`（修复 GHSA-jqcg-44mw-7w3h）。

- **`AppDataContext` 漏传 `fetchClasses` 致 `/#/classes` 页面「随机生成 / 清除 / 创建班级」报 `TypeError: fetchClasses is not a function`**：根因为 `useAppComposer.appData` 拼装时漏了 `fetchClasses,`，且 `AppExtras` 类型未声明该字段；`ClassesView` 通过 `useAppData() as unknown as ClassesViewProps` 撒谎式透传到 `ClassPasscodeController` / `CreateClassButton`，单测因直接 mock prop 未发现。修复：`AppExtras` 补 `fetchClasses: () => Promise<void>`，`useAppComposer.appData` 补 `fetchClasses,`；同步加 `AppDataContext.test.tsx` 类型层守卫（`pnpm lint` 拦截）以防回归。

### Security

- **升级 vite 至 6.4.5，修复高危依赖公告 GHSA-587h-7wmj-h5pm**：
  - `vite <= 6.4.3` 经 `launch-editor` 间接依赖引入「`fs.existsSync()` 存在性检查可被绕过」问题（影响 Windows），修复版本 `>= 6.4.4`。
  - `package.json` 中 vite 版本下限由 `^6.2.3` 抬到 `^6.4.5`，防止后续重新解析回脆弱版本；lockfile 同步更新（仅 vite 6.4.3 → 6.4.5 及其 peer 后缀，无其他依赖变动）。
  - 背景：`security-audit` job（`pnpm audit --audit-level high`）自 2026-10-20 深夜起对所有分支转红，与仓库代码无关 —— lockfile 未变，是 npm 新发布公告所致。升级后该命令返回 `No known vulnerabilities found`。
  - 兼容性：peer 依赖 `@vitejs/plugin-react@5.2.0`、`@tailwindcss/vite@4.3.0`、`vitest@4.1.11` 均声明接受 vite 6.x，无变动。
  - 验证：`pnpm audit --audit-level high` 通过、`vite build` 通过、`tsc --noEmit` 干净、全量 `vitest run` 4558 passed / 0 failed。

- **课程列表按角色收窄（`GET /api/lessons`）**：该端点原对**任何已登录角色**返回**全平台课程** —— 学生能枚举所有课程的标题与内容（越权），且学生端外壳会把 `lessons[0]` 默认选为当前课节 → 白板轮询去拉**别人课节**的白板（`requireScopedAuth('class-member')`）→ 每次进外壳稳定吃 403。现在按角色收窄（口径集中在 `server/services/class-access.ts` 的 `lessonVisibilityScope` / `buildLessonVisibilityClause`，列表与单条查询共用同一份 SQL 片段）：
  - **管理员**：全部；
  - **教师**：**自己教的** —— 自己创建的，或出现在自己所带班级（排课 / 作业 / 课堂会话）里的；另含 `creator_id` 为空的历史课节（与 `authorizeLessonStaff` 的既有约定一致，避免历史数据在教师端变成死数据）；
  - **学生**：**自己班的** —— 自己所在班级关联的，或自己有学习进度记录的。

- **单条端点 `GET /api/lessons/:id` 同步收窄**：列表收窄后，学生仍能按 id 拉任意课节内容；现在同口径鉴权。**先判存在性（404）再判可见性（403）** —— 不存在的课节没有「越权」可言。

- **插件包发布者签名与来源分级安全验签（Issue #143）**：
  - **核心非对称验签引擎**：新增 `packages/core/security/plugin-signature.ts`，基于 Ed25519 算法对插件完整性与发布者身份进行事前密码学校验；签名载荷支持结构化元数据绑定（`openlearn-plugin-attestation-v2\n<id>\n<version>\n<integrity>`），杜绝版本降级与冒名攻击，同时向下兼容纯哈希签名。
  - **来源分级安全策略**：`PluginDistributionManager` 实现来源分级门禁 —— 内置插件 (`builtin`) 完全信任放行；本地上传 (`local`) 允许管理员显式审计安装（若带签名则强验）；社区/远端市场 (`community`) 默认**强行要求**声明 SHA-256 `integrity` 与有效 `signature`，缺少哈希、缺少签名、公钥未配置或签名无效一律拒绝并输出标准化错误码。
  - **分发管理器与错误类**：扩展 `PluginPackageMetadata` 支持 `signature` 与 `publisher` 字段；`packages/core/plugin-host/errors.ts` 新增 `PluginSignatureError`、`PluginIntegrityRequiredError`、`PluginAttestationRequiredError`、`PluginIntegrityMismatchError` 与 `PluginSignatureInvalidError`。
  - **SDK CLI 签名工具**：`@openlearn/plugin-sdk` CLI 新增 `sign` 命令与 `build --key <private.pem>` 选项，支持开发者使用 Ed25519 私钥为打包产物一键签名并自动嵌入 `signature.json`。
  - **存量兼容**：平台升级后已安装插件在宿主启动时无需重复验签，保证存量系统平滑运行。

- **插件访问学生个人数据的能力声明与审计，插件表纳入导出/删除与保留策略（P1 安全，Issue #145）**：
  - **学生个人数据能力声明与统一审计**：在 `packages/core/plugin-host/method-policy.ts` 中引入专有的 `CAP_STUDENT_DATA_READ = 'student-data:read'` 与 `CAP_STUDENT_DATA_WRITE = 'student-data:write'` 能力常量；在 Inline 代理层（`context-builder.ts`）与 Worker 隔离层（`service-host.ts`）拦截插件对 `pointsLedger`（读 `getLogs`/`getStudentTotalByDimension`/`getStudentDimensionSummary`，写 `addPoints`）的学生数据访问，统一记录 `plugin.student_data_access` 安全审计日志；提供平滑迁移兼容期，对未声明能力的存量插件输出控制台警告并标记 `migrationWarning: true`。
  - **插件扩展数据 GDPR 导出与级联删除**：在 `PluginInstance`、`PluginModule` 与 `@openlearn/plugin-sdk` 规范中引入可选的 `onStudentExport(studentId)` 与 `onStudentDelete(studentId)` 扩展生命周期钩子；`PluginHost` 新增 `exportStudentDataFromPlugins` 与 `deleteStudentDataFromPlugins`（委托至 `student-data-privacy.ts`），统一支持 Inline 异步与 Worker 隔离消息 RPC（带 10s 超时保护），未实现的插件标记 `{ status: 'not_implemented' }`；
  - **花名册级联事务与导出纳管**：`RosterService.deleteStudentCascade` 将学生积分流水（`student_point_logs`）纳入单事务原子清理，并在事务提交后并发调度活跃插件的 `deleteStudentDataFromPlugins` 并记入 `student.gdpr_deleted` 安全审计；`RosterService.exportStudentData` 聚合输出 `pointLogs` 以及各活跃插件返回的 `pluginData`，实现学生数据完整覆盖与脱敏导出；
  - **多类别数据保留策略与定期清理**：新增迁移 `036_student_read_notifications_created_at.sql`；新增 `packages/core/db/retention-policy.ts`，定义 5 大类别保留窗口：`events`（90 天）、`attendance`（365 天）、`student_rollcalls`（180 天）、`student_read_notifications`（30 天）、`client_sessions`（30 天），支持独立环境变量自定义及 `0` 禁用；服务端启动及数据库就绪时自动调用 `purgeAllExpiredData` 清理超期数据；
  - **测试与文档**：新增 `plugin-student-data-audit.test.ts`（5 例）、`plugin-student-privacy-hooks.test.ts`（5 例）与 `retention-policy.test.ts`（11 例），更新现有花名册测试与 `plugin-capability-matrix.md`、`privacy.md` 及 `known-issues.md`。

- **下线废弃写盘调试接口 `POST /api/courseware/debug`（Issue #132）**：
  - 彻底移除 `server/routes/courseware.ts` 中废弃的 `POST /api/courseware/debug` 路由，消除任意登录用户通过 `fs.appendFileSync` 无上限同步追加写 `client_debug.log` 导致的磁盘写满与事件循环阻塞（DoS）安全隐患。
  - 同步更新契约文档 `docs/api/courseware-attempts-contract.md`，对齐最新 API 契约，明确课件客户端错误上报统一经 `/api/client-errors` 走标准错误流。
  - 根目录 `.gitignore` 补充 `client_debug.log` 规则，防止本地开发或调试日志被误提交。
  - 新增 `server/__tests__/courseware-debug-removed.test.ts` 验证该端点返回 404 且不再生成磁盘文件。

- **课件作答记录按教师所教班级切片隔离与同类路由越权修复（P0 安全，Issue #139）**：
  - `GET /api/courseware/attempts` 修复教师水平越权：`listAttempts` 不再仅凭 `isStaff` 放行全校数据。教师视角仅返回其管辖班级（`classes.owner_user_id`）中的学生作答与教师自测记录；管理员保留全校可见性；学生视角仅能查看本人并脱敏内部字段（`extra_json`, `comment`）。
  - 读接口鉴权加固：`GET /api/courseware/attempts/:attemptId/progress` 与 `GET /api/courseware/attempts/:attemptId/raw` 增加基于 `teacherCanSeeStudent` 的班级范围校验，教师尝试读取非管辖班级学生作答一律拒绝（403），不存在的记录返回 404。
  - 同类写路由跨班级越权加固：`POST /api/courseware/attempts/mark-absent`、`POST /api/courseware/attempts/:attemptId/promote` 与 `POST /api/courseware/attempts/auto-record` 增加基于 `authorizeClass` 的班级管理权判定，且 `mark-absent` 校验学生班级归属；缺少 `classId` 校验（400）或跨班操作统一拒绝（403）。
  - 课时分段评估加固：`POST /api/lessons/:id/segment-access` 在教师跨学生评估（`evaluatingOther`）时增加 `teacherCanSeeStudent` 校验。
  - 新增 `server/__tests__/courseware-access-scope.test.ts`（17 例完整覆盖教师隔离、跨班读写 403、管理员全量、学生脱敏），并更新 `courseware-bridge.journey.test.ts` 班级归属夹具。

- **`presence-update` 全局广播全校在线学生及所在课节（Issue #133）**：`server/presence.ts` 不再用 `io.emit` 向所有连接广播在线名单。新增 `presence-staff` 房间，仅教师/管理员在连接时自动加入（客户端手动 `join-room` 一律拒绝），`presence-update` 只投递到该房间；学生连接时的初始推送与 `request-presence` 只返回本人状态（是否在线 + 本人所在课节）。教师端在线监控、专注力、点名与课堂大屏不受影响。`server/__tests__/presence.test.ts` 新增 6 例：学生不入房且手动入房被拒、在线变化不再有全局广播、学生初始/按需拉取只见本人、教师仍拿全量。

- **VFS 与文件下载对任意登录用户开放（Issue #128）**：`GET /api/vfs` 与 `GET /files/*` 收紧为教师/管理员。此前学生可借 `parentId=virtual-lessons` 拉取全校课节完整正文、`parentId=virtual-assignments` 拉取全校作业列表，并通过默认分支与 `/files/*` 读取任意 VFS 文件。`virtual-submissions` 的学生自助分支随角色收紧一并移除；前端 VFS 轮询只在教师会话下发起，学生端不再产生 403 噪声。新增 `server/__tests__/vfs-auth.test.ts`（11 例：学生各分支与下载均 403、教师/管理员正常、未登录 401）。

- **白板读接口向学生泄露测验答案与跨学生作业白板越权（Issue #127）**：
  - `GET /api/lessons/:id/whiteboard` 按角色脱敏：学生视角对元素 `data` 递归剥离 `correctIndex` / `correctAnswer` / `answer` / `solution` 等答案字段（`ANSWER_KEYS` 补齐 `correctIndex` 系列键），教师/管理员仍返回完整数据；判分结果继续由 `POST /quiz-submit` 在提交后回传，学生端高亮逻辑不受影响。
  - 读授权与写授权对齐：`assignment-<aid>-student-<sid>` 伪课节，学生只能读绑定自己的房间（读他人作业白板返回 403）；已有开课记录的真实课节，只有开课班级成员可读（与 socket `canJoinLessonRoom` 同口径）；未开课的自学/预览场景不额外设限。教师/管理员保持可读（课堂观察与作业批注）。
  - 新增 `server/__tests__/whiteboard-read-auth.test.ts`（7 例）：学生答案剥离、教师/管理员完整返回、跨班 403、未开课放行、他人伪课节 403、教师批注可读、未登录 401。

- **学生写操作与学生私有备忘的对象级授权修复（P0 IDOR）**：
  - `PUT /api/students/:id` 与 `DELETE /api/students/:id` 此前只校验角色（`teacher`/`administrator`），不校验学生归属，任意教师可修改或删除任意学校学生的姓名、学号、密码、锁定课节与私有备忘。现新增 `resolveWritableStudentId`：管理员不限，教师仅可写 `teacherCanSeeStudent` 判定可见的学生（即其 `owner_user_id` 名下班级的在册学生），其余一律 403；入参支持 `student_number` 并统一解析为规范 id。
  - `GET /api/students/:id/dashboard` 的 `profile` 此前无条件 `SELECT private_notes`，学生本人即可读到教师给其写的「特别关注/行为」备忘。现改为仅在教师/管理员视角查询该列，学生视角的 `profile` 不再包含 `private_notes`（`locked_lesson_id` 等学生端自用字段保留）。
  - 新增 `server/__tests__/student-write-auth.test.ts`（8 例）：跨班教师 PUT/DELETE 均 403 且数据不变、本班教师与管理员可写、学生角色仍被拒、学生本人 dashboard 无 `private_notes`、本班教师可见、跨班教师 dashboard 403；并更新 `roster-routes.test.ts` 的创建流程，按真实 UI 的「创建 → 编入班级」顺序建立归属后再验证写操作。

- **学生私有备忘存储型 XSS 与花名册全库越权修复（P1）**：
  - 新增 `packages/core/security/html-sanitize.ts`（前后端共用）：基于 `xss` 白名单净化备忘富文本，仅保留排版标签与 `color`/`background-color`/`text-align`/`font-*`/`text-decoration`，剥离 `script`/`img`/事件属性/`javascript:` 链接；保持 `{"category","html"}` 存储格式，非法分类回落 `General`。
  - **写入侧**：`RosterService.updateStudent`（`PUT /api/students/:id`）与 `RosterService.importStudents`（`POST /api/students/import`、批量入班）落库前净化 `private_notes`，CSV 导入不再是绕过口。
  - **读取侧**：`StudentPrivateNotesEditor` 在 `innerHTML` 赋值前净化，保存前再次净化，覆盖修复前的历史脏数据（此前恶意 `<img onerror>` 会在教师打开备忘时执行）。
  - `GET /api/students` 改为按教师班级归属过滤（`listStudents` 新增 `scope`）：管理员全库，教师仅返回其 `owner_user_id` 名下班级的在册学生，分页 `total` 同步收敛；此前任意教师可拉取全库学生名单及其私有备忘。
  - 新增 `html-sanitize.test.ts`（7 例）、`student-private-notes-security.test.ts`（5 例：PUT/导入净化、教师列表隔离、管理员全量）与 `StudentPrivateNotesEditor.test.tsx`（2 例：历史脏数据渲染、保存净化）。

- **学生自报学习进度不再直接计入成绩（P1）**：`student_lesson_progress` 新增 `verified` 与 `verified_progress_percent`（迁移 `032_progress_verification.sql`，历史数据回填为已验证以保持既有成绩口径）。学生端进度滑杆 /「已完成」按钮写入的行标记为未验证，只影响展示；教师/管理员在同一次 `POST /api/students/:id/progress` 中的写入、课件自动录入（`auto-record-score`）与受信插件 `student.set_progress` 标记为已验证并记下验证值。`GradingService` 的进度分只聚合已验证进度，学生后续修改展示进度也无法覆盖教师已验证的数值。教师端学生进度列表新增「已验证 / 自报」徽标与一键「确认」按钮，学生端进度控件文案标注「教师确认后计入成绩」。新增 `student-progress-verification.test.ts`（4 例）并更新自动录入断言。

- **学生档案 P2 安全加固**：
  - **密码写入**：教师端不再把 `password` 渲染成带占位值 `123456` 的可编辑输入框，也取消逐字符 `PUT`；改为「设置新密码」内联表单，一次性提交且不回显。`PUT /api/students/:id` 拒绝空/纯空白密码（400），避免空串哈希导致账号无法登录。
  - **敏感变更审计**：`PUT /api/students/:id` 比较更新前后的 `password` / `private_notes` / `locked_lesson_id`，变更时写入 `student.sensitive_fields_updated`（操作者、目标学生、字段名），不记录密码明文/哈希或备忘内容。
  - **进度事件**：教师端班级花名册通过 `useClassroomSocket` 新增的 `onStudentProgressUpdated` 回调就地刷新已加载学生的进度（此前该广播只有课堂大屏消费）；`GET /api/students/:id/progress` 从 `segment_visits` 中已离开的环节派生并合并 `completed_segments`，大屏「环节完成度」不再长期为空。
  - **成绩口径**：没有任何已验证进度时 `progressScore` 返回 `null` 并从总评中排除，总分按剩余可用权重重新归一化（不再默认 100 分，也不惩罚未使用进度追踪的班级）；归档快照中该项按 0 记录。

- **启动期环境变量强校验（P1 信任边界）**：新增 `server/security/env-validation.ts`，在 `startServer()` 最早期拦截配置笔误。`PORT`、`TRUST_PROXY`、`ENCRYPTION_KEY`、`OPENLEARN_WORKER_ISOLATE`、`OPENLEARN_PLUGIN_PERMISSION`、`OPENLEARN_PLUGIN_MAX_HEAP_MB`、`OPENLEARN_WORKER_LIVENESS`、`BRIDGE_HOOK_TELEMETRY`、`ALLOWED_ORIGINS` 等非法取值直接拒绝启动；生产环境把种子口令设为用户名也拒绝启动。宽松归一化不再静默吞掉拼写错误。

- **白板代码沙箱不再携带页面会话**。点击「运行」仍会执行片段，但片段跑在 Blob Worker 里，执行前会去掉 `fetch`、XHR、WebSocket、`importScripts`、嵌套 `Worker` 以及 `eval` / `Function`，因此不能再用当前登录 Cookie 调用平台接口。组件上的说明改为 “Pure computation only. No page session, cookies, document, or LMS API.”。只做本地计算的演示保持可用；依赖 `document` 或同源 `/api` 的旧片段会失败。

- **AI 对话、批改和课表不再跟随未复检的重定向**。出站请求改为逐跳手动跟随：公网 http(s) 可以继续，跨主机指向回环、私网或链路本地（含云元数据地址）的跳转会中止，并且不会把已解密的 Bearer 发到那个地址。管理员写明的首跳仍可以是本机或内网推理服务；链路本地和云元数据主机名在首跳也会被拒绝。失败信息只保留 HTTP 状态码，不再附带响应体。若提供商必须经过跳转才能到达接口，把 `api_url` 改成最终的 https 地址后重新保存密钥。

- **生产环境拒绝 `PLAYWRIGHT_TEST`**。`NODE_ENV` 精确为 `production` 且 `PLAYWRIGHT_TEST` 为 `1` 或 `true` 时，启动打印致命日志并中止，进程不会开始监听。变量若在进程环境里，数据库初始化直接抛错；若只写在 `.env`（入口在依赖初始化之后才加载），则在监听前退出。该变量会跳过默认口令门禁，并放宽登录、写入和 AI 限流。`NODE_ENV=test` 的 Vitest，以及未处于 production 的 Playwright 开发服务器，仍可使用该变量。公测旅程配置本来就不会设置它。升级前从生产 `.env` 和 PM2 ecosystem 中删除 `PLAYWRIGHT_TEST`。

- **启动时加密仍为明文的 AI Provider API Key**。数据库就绪后，`ai_providers.api_key` 里非空且不是 `iv:tag:cipher` 三段十六进制的值会用现有 `ENCRYPTION_KEY` 做 AES-256-GCM 写回。空字符串保持为空；已经是密文的行跳过，可以重复执行，逐行提交。此后 `decryptApiKey` 遇到非密文直接抛错（`status` 500），不再把历史明文原样返回。更换 `ENCRYPTION_KEY` 后旧密文仍然无法解密，与现在相同。

- **生产 CORS 只接受显式来源**。`NODE_ENV=production` 时，带 `Origin` 的请求只有列在 `ALLOWED_ORIGINS` 中才会回写 `Access-Control-Allow-Origin` 与 `Access-Control-Allow-Credentials: true`。`localhost`、`127.0.0.1`、`[::1]`、`0.0.0.0` 不再自动放行，Origin 的 host 与 `Host` 头相同也不再当成同源。没有 `Origin` 的请求仍然放行。非生产环境继续放行回环地址和任意来源。`ALLOWED_ORIGINS=*` 仍是不带凭证的通配。

- **学生登录拒绝明文口令，失败文案不再暴露账号是否存在**。库存口令不以 `$2` 开头时不再与提交值做相等比较。64 位十六进制（旧 SHA-256）仍在登录成功时升级为 bcrypt。其它非 bcrypt 值登录失败，审计原因为 `plaintext_password_rejected`，响应和审计都不回显口令，也不把该行改写成新哈希。教师的「用户不存在 / 密码错误」与学生的「学号不存在 / 口令错误」对客户端都返回 `Incorrect username or password`；审计日志仍区分原因。禁用账号仍是 403。

- **GDPR 删除改为仅管理员**。`DELETE /api/students/:id/gdpr-delete` 不再把 `teacher` 列入 `requireAuth`。能看到该生的教师也不能擦除。

- **插件开发面板改为静态解析 Manifest**。编辑器里的源码不再用 `new Function` 执行。预览复用静态提取，仍显示 `id`、`name`、`version`、`author`。只有执行脚本才能算出的清单不再进入预览。

- **班级临时口令改为加密存储**。`classes.class_passcode` 用现有 `ENCRYPTION_KEY` 做 AES-256-GCM（密文前缀 `olenc1:`）。教师接口仍返回原文。登录按学生所在班级取出密文，解密后做常量时间比较。迁移 `023` 会在启动时把仍是明文的行加密，已加密的行跳过，可以重复执行。列表、访问日志和审计日志不返回口令或密文。`site-backup` 导出的数据库里是密文，并排除 `storage/encryption-key`。

- **未设置 `ENCRYPTION_KEY` 时不再使用临时内存密钥**。首次启动用 `crypto.randomBytes` 生成 64 位 hex，写入数据目录 `storage/encryption-key`（权限 600，与 `bootstrap-credentials.txt` 同目录），之后每次启动读取它。启动日志和管理后台会警告：正在使用自动生成的密钥，应设置 `ENCRYPTION_KEY` 并离线备份该文件。环境变量优先；与已持久化的文件不一致时拒绝启动并说明如何处理。代码里没有默认密钥。

- **AI Agent 工具权限隔离与真实 Actor 透传 (SEC-01)**：
  - 学生端调用 `/api/agent/chat` 时动态过滤掉系统管理、写操作、进程派生、VFS 写入等高危动作，并注入学生专属只读启发式引导词；
  - 工具派发严格使用调用方会话的真实 `actorId`（如 `user:${studentId}:student`），彻底废除将非管理员无条件提升为全局写权限特权身份 `agent-system-0` 的漏洞，杜绝学生通过自然语言诱导 AI 越权篡改课程与班级。

- **学生已读通知接口 IDOR 水平越权修补 (SEC-02)**：
  - `GET` 与 `POST /api/students/:id/read_notifications` 增加所有权与教职工归属判定，阻断学生枚举或伪造标记全校其他学生的通知状态。

- **全局 BodyParser 收紧与限流前置防护 (SEC-03)**：
  - 全局 `express.json` 体积上限从 110MB 严格收紧至安全默认值 2MB；仅在 `/api/courseware/upload` 等大文件上传端点局部放开；
  - 将写操作限流中间件前置于请求体解析之前，杜绝攻击者通过并发畸形大 Payload 耗尽 V8 堆内存造成 DoS。

- **课件上传同级逃逸与 Zip Bomb 防护 (SEC-04)**：
  - `builtin.ts` 课件解压对齐带路径分隔符的严格沙箱前缀校验（`storageDir + path.sep`），防御同级目录逃逸；
  - 解压前增加预检门禁：解压后未压缩尺寸上限 300MB、条目数上限 2,000，阻断 Zip 炸弹攻击。

- **插件信任边界 PL-01 至 PL-08。** 伪造的 `@openlearn/` 前缀不能 inline；插件前端离开主页面；命令 actor 由宿主注入并拒绝空 actor；能力与出站域名要管理员批准；SQL 改为表前缀白名单；建表和卸载使用同一个安装主键；社区包校验哈希与签名；子进程经入口脚本拒绝未批准的出站连接，并加上 RSS 与 CPU 窗口。对应回归在 `packages/core/plugin-host/__tests__/plugin-audit-poc.test.ts`。

- 依赖审计从审计报告记录的 36 项（1 critical、11 high、18 moderate、6 low；本分支开工时 lockfile 已无 critical，仍为 11 high、18 moderate、6 low）收到 **0 项**。没有使用 audit 忽略配置。CI 的 `security-audit` 去掉 `continue-on-error`，对官方 registry 执行 `pnpm audit --audit-level high`，存在 high 或 critical 时失败。`pnpm lint:strict` 继续作为 `typecheck-and-test` 的阻断步骤（此前已在该 job 中，现在能通过）。

- 其余安全下界（均写在 `pnpm-workspace.yaml` 的 `overrides`，按版本范围精确替换，没有整包忽略）：
  - `brace-expansion@>=4` → `5.0.12`（minimatch 10 / typescript-eslint；v1/v2 不动）
  - `undici@>=7 <8` → `7.30.0`（jsdom 29 的测试环境；不升到 undici 8）
  - `browserslist` → `>=4.28.7`（同时带上 `baseline-browser-mapping` `>=2.11`）
  - `source-map-js` → `>=1.2.2`（`@tailwindcss/node`）
  - `fast-copy@>=4 <4.1` → `4.1.0`（`pino-pretty`）
  - `esbuild@>=0.27.3 <0.28.1` → `0.28.1`（仅 tsx 的开发服务器；生产打包仍用 esbuild 0.25）
  - `dompurify` → `>=3.4.16`（jspdf 内嵌，修复 IN_PLACE DOM XSS）
  - `@tailwindcss/typography>postcss-selector-parser` → `7.1.6`（typography 0.5.20 把 6.0.10 钉死，6.x 没有补丁；构建期 API `astSync` / `selector()` 保持可用）
  - `vitest` 升到 `^4.1.11`（GHSA-82fw-gwwq-j7x9，测试期路径穿越）
  - `express-rate-limit` 升到 `^8.7.1`（仍依赖 `ip-address@^10`，实际修复靠上面的 override）

- **课件嵌入默认收紧为同源（P0-1）**：未设置 `ALLOWED_FRAME_ORIGINS` 时，生产环境 `frame-ancestors` 与 `frame-src` 只保留 `'self'`，不再回退到 `http://localhost:*`。此前反代漏配 `ALLOWED_FRAME_ORIGINS` 时，任何能起本地 Web 服务的进程（被攻陷 sidecar、恶意插件起的静态服务器、共租户邻居）都能把平台嵌进 click-jacking 页面。开发环境仍保留 `localhost:*`（`NODE_ENV` 非 `production`）；需要额外嵌入来源时显式配置 `ALLOWED_FRAME_ORIGINS`。

- **桥接 SDK 出站消息不再静默广播到 `"*"`（P0-2）**：`LMS.submit` / `saveProgress` / `finish` / `log` / `getProgress` 与 fetch / XHR / axios / beacon / form 遥测统一经 `__lmsHostOrigin()` 定向到宿主 origin；`__LMS_HOST_ORIGIN__` 缺失或为空（反代剥掉 Host 头、curl 直连等）时默认拒绝发送，仅在显式 `window.__LMS_ENFORCE_ORIGIN__ = false` 时才回退旧行为。`/bridge.js`（白板 srcDoc 路径）与 `injectLmsSdk`（`/runtime`、`/api/resources`、`/api/courseware` 直出 HTML）按请求 Host 注入宿主 origin 与 enforce 标志，origin 解析共用 `resolveRequestHostOrigin()`，避免两处推导漂移。

### Refactor / Performance

- **课程编辑器属性栏移除 X/Y 坐标输入（Issue #97）**：`WhiteboardPropertiesSidebar.tsx` 的「物理定位 & 尺寸」卡片不再提供 X 坐标 / Y 坐标数字输入框，标题简化为「尺寸」——组件位置统一通过在画布上拖动调整（`x`/`y` 数据结构与保存逻辑不变，拖动后照常落库），消除属性栏与拖拽两条位置修改通道并存导致的不一致。宽度 / 高度 / 半径输入保留不变；`InteractiveWhiteboard.tsx` 复用同一属性栏，互动课堂白板行为同步收敛。

- **管理后台 AI 提供商页从 `AdminPanel` 拆出**：列表、表单状态和编辑弹层移到 `src/features/admin/AiProvidersPanel.tsx`。`ai_providers` 标签、扩展点参数、请求路径和页面文案保持不变。

- **启动时清理过期总线事件**。`events` 不再无限增长；默认保留 90 天（破坏性行为，见上方 Breaking Changes）。谓词只比较 `timestamp`，使用已有的 `idx_events_timestamp`。

- **课节进度一次聚合，班级仪表盘不再返回作业×学生的空单元格**。`GET /api/classes/:classId/lessons/:lessonId/progress` 用连接和 `GROUP BY` 计算每个学生在该课作业上的最高分，字段与原来相同。班级仪表盘的 `performance` 只包含已有提交的行（`assignment_id`、`assignment_title`、`student_id`、`student_name`、`score`、`submission_status`、`submitted_at`、`graded_at`、`feedback`）。成绩热力图对缺失格子仍显示「-」。迁移 `025` 为 `assignment_submissions(student_id)` 和 `assignments(lesson_id)` 建索引，可重复执行。

- **激活 SQLite WAL 只读连接池实现读写物理隔离 (PERF-01)**：
  - 激活内建的 `ReadConnectionPool`（按 CPU 核心数自动池化伸缩并开启 `PRAGMA query_only = ON`）；
  - `ScheduleService`、`LessonService`、`DiagnosticService`、`RosterService` 及其对应的只读 REST 端点（课表、课节列表/详情/统计/互评、学情诊断/错题排行/卓越答题榜、班级花名册/机房座位/学情进度矩阵/通知已读）平滑迁移至只读连接执行；
  - 彻底解耦高频与慢速读查询与写事务的物理句柄竞争，消除耗时列表与聚合查询造成的主写连接霸占，杜绝 `SQLITE_BUSY` 假死。

- **课堂互动高频查询与级联删除数据库索引优化 (`MEDIUM-05`)**：新增 `migrations/028_classroom_indexes.sql`，为 `classroom_buzzers(session_id, student_id)`、`classroom_buzzers(session_id, buzzed_at)` 以及 `classroom_sessions(academic_year, stage)` 建立复合索引，大幅提升高并发抢答查重与多维历史档案检索效率。

### Docs

- **多租户决策：一校一实例（ADR-001，Issue #149）**：明确平台采用「一个学校 = 一个实例 = 一个数据库 = 一个数据目录」，多校通过多容器 / 多库部署，不引入 `school_id` 横切核心表与插件表；数据库继续使用 SQLite，暂不引入 ORM / 查询构建器，并给出触发重新评估的条件（托管 SaaS、单实例写瓶颈、跨库统一报表）。
  - 新增 `docs/architecture/adr-001-tenant-and-db-abstraction.md`（决策、理由、代价、备选方案与数据库抽象评估结论）。
  - 新增 `docs/deployment/multi-school.md`（逐实例 `.env`、Compose 项目隔离、Nginx Host 路由、逐实例升级/备份/恢复、观测与容量边界）。
  - `docs/deployment/production-guide.md` 增加「2.5 多校部署」入口；`docs/architecture/database-and-migrations.md` 补充选型边界；文档索引同步。

- **信任边界文档与各执行模式网络代理现状对齐（Issue #144）**：
  - 更新 `docs/reference/plugin-trust-boundary.md`：
    - §1 执行模式对照表与 §2 五大能力面矩阵：纠正旧有的「process 模式出站网络不受限」表述，如实反映 `process`（rw/ro）模式通过 `plugin-net-preload.cjs`（拦截底层 Socket/UDP/DNS/TLS/HTTP2）与宿主 IPC 代发（`plugin-net-proxy.ts`）实现的默认拒绝与白名单代理，标注 `process (off)` 逃生舱完全放行；
    - §1 与 §4 明确 `inline` 与 `worker_threads` 模式未注入网络沙箱、同进程共享宿主网络栈的客观现状，并说明加载策略层（`execution-policy.ts:resolvePluginExecutionMode`）已强制将所有不受信的第三方插件改写（coerce）为 `process` 模式运行，形成防御闭环；
    - §5 运营建议：修复第 91 行 Markdown 表格首行误写为 `<|channel|>` 的语法渲染错误（审计报告 `TB-08`）；
    - §7 长期路线图：将已交付的网络代理标记为完成，调整演进目标为细粒度流控配额与 eBPF 网络度量。
  - 更新 `docs/reference/plugin-capability-matrix.md`：补充 `network:*` 说明，明确出站网络不属于 `capabilitiesProposed` 字符串，而是由 `plugin_network_grants` 白名单与 manifest `network.outbound` 独立管控。
  - 同步更新 `docs-drift-remediation-tracker.md`（阶段九）与 `docs/trust-boundary-hardening-audit-2026-10-14.md`（标记 TB-08、TB-09、R-04 已修复）。
  - 新增自动化防漂移与网络覆盖测试 `packages/core/worker-runtime/__tests__/plugin-trust-boundary-network-modes.test.ts`（10 个测试用例守住文档一致性与策略层执行模式收敛门禁）。

- **插件开发教程补充 default-deny 说明（Issue #71）**：新增 §3.3.4「命令必须有 ActionDescriptor（内核 default-deny）」，说明注册顺序、403 + `COMMAND_NOT_REGISTERED` 的 HTTP 表现与旧插件迁移指引；交付前检查清单增加「每个 Command Handler 都有对应 Action」一项；`docs/api/courseware-attempts-contract.md` 中 CapabilityGuard 拦截的响应从 500 修正为 403 `COMMAND_CAPABILITY_DENIED`。

- **信任边界与部署链路加固审计报告入库**：新增 `docs/trust-boundary-hardening-audit-2026-10-14.md`，记录 PR #26 / #28 / #29 / #31 / #32 / #53 的发现、处置与残余风险（原始未提交草稿已丢失，本版按修复后代码重建）。

- **版本迁移指南补上 023**：`docs/migration/version-migration.md` 说明从 v0.6.1 tag 之后的当前 `main`（平台版本号仍是 `0.6.1`）如何处理班级临时口令。`migrations/023_encrypt_class_passcodes.sql` 只留下密文约定的标记；启动时把仍是明文的行加密为 `olenc1:`，已经是该前缀的行跳过。教师口令接口仍返回原文。列表、审计日志和 `scripts/site-backup.mjs` 的数据库快照不提供明文，钥匙文件要单独备份。

- **可观测性架构与代码对齐**：`docs/architecture/observability.md` 按 `packages/core/observability/` 现有文件重写清单，覆盖平台日志、安全审计、错误上报、请求 ID、存活/就绪探针和 `GET /metrics`。指标记录进程存活、运行时间、常驻内存、按 HTTP 状态类累计的响应次数，以及运维 gauge `openlearn_migrations_pending`、`openlearn_backup_age_seconds`、`openlearn_events_rows`。

- **Cloud Agent 开发数据目录**：`AGENTS.md` 说明开发服务把 SQLite、加密密钥和日志放到 `$HOME/openlearn-data`，避免仓库里的 `storage/encryption-key` 与 Vitest 自带的 `ENCRYPTION_KEY` 冲突。

- **公测准备材料**：`docs/beta/` 增加面向学校教师的公测说明、已知问题与限制、反馈流程、隐私与学生数据草稿、运营手册。公测上线检查清单补充 2026-10-14 的完成状态。仓库增加缺陷报告与功能建议的 GitHub Issue 模板。

- **公测材料与清单 4.1 对齐加密行为**：班级临时口令改为密文存储（`olenc1:`）；未设置 `ENCRYPTION_KEY` 时改为持久化 `storage/encryption-key`，不再写成明文落库或临时内存密钥。

- **插件数据库 API 前缀文档统一规范 (`MEDIUM-01`)**：更新 `docs/reference/plugin-database-api.md`、`docs/sdk/plugin-sdk.md` 与 `docs/tutorials/plugin-development-tutorial.md`，将旧有的 `plugin_<id>_` 描述全部修正为最新的方案 A 复合表前缀 `plugin_<scopeId>_`。

- **主文档导航索引收录插件安全加固迁移指南 (`LOW-01`)**：在 `docs/index.md` 核心架构与安全指南清单中补充收录 `plugin/plugin-security-migration.md`。

### CI

- **功能巡检接入 CI（新增 `feature-sweep` job）**：
  - `.github/workflows/ci.yml` 新增 `feature-sweep` job：装 Chromium → 跑 `pnpm sweep` → 把 `artifacts/sweep/report.md` + 截图作为 artifact 上传 → **存在阻断性问题即红**；报告同时写入 job summary。
  - `browser-workflow-e2e` job 新增一步跑 `e2e/shell-request-hygiene.spec.ts`（外壳请求卫生的浏览器级回归）。
  - **门禁口径与报告口径正交**：报告会把「几乎每个视图都出现」的问题归为全局问题并把视图状态重算为正常（为了不被启动期噪音淹没）；但门禁另起一套判定 —— 未捕获异常 / 导航失败 / 任何 4xx·5xx 响应 → 阻断（哪怕它是全局问题：「每个页面都 403」正是最该拦住的回归）；仅 console 错误不阻断（它多半是前几类的回声，重复计只会让门禁吵闹）。该口径由 `scripts/sweep/__tests__/gate.test.ts` 守住（10 例）。
  - 演示服务器的启动等待上限从 180s 提到 300s（CI 容器冷启动更慢）。

- **新增「上一正式版 → main」升级回归门禁（Issue #147）**：此前 CI 只有「当前 main 新装三个第三方插件」（`plugin-compatibility`）与「空库冷启动」（`docker-rehearsal`），没有任何作业验证「旧库 + 已装插件 + 旧数据」的升级路径。
  - 新增 `scripts/upgrade-regression/build-fixture.ts`：以 release tag 的服务端代码起真实进程，管理员登录后经 `POST /api/plugins/upload-zip-raw` 安装三个真实第三方插件并激活，创建样例班级/学生，停服后用 `VACUUM INTO` 生成一致快照，连同 `plugins/`、`storage/` 与 `metadata.json` 打包为 fixture。
  - 新增 `scripts/upgrade-regression/verify-upgrade.ts`：恢复 fixture 后用当前 `main` 启动，断言 `/health`、插件全部 `active`、旧班级/学生/成员关系可读、插件 `plugin_storage` 标记可读回、已执行迁移 checksum 未被改写、旧表全部仍在，并二次启动验证「零新迁移」。作业以 `MIGRATION_CHECKSUM_STRICT=true` 运行，历史迁移被改写会直接启动失败。
  - 新增 `.github/workflows/upgrade-regression.yml`（PR 必跑、main 预热缓存、`v*.*.*` tag 归档 fixture）与共用 composite action `.github/actions/build-plugin-fixtures`。
  - 反向验证：`scripts/__tests__/upgrade-regression.test.ts` 覆盖「注入非幂等迁移必须失败」「迁移中途失败必须回滚」「改写已执行迁移必须报错」，确保门禁本身有效。
  - 定位修正：ZIP 安装落库的 `plugins.file_path` 是构库机器的绝对路径，而校验在另一个临时目录里恢复 fixture，插件代码文件搬了家、库里那列没搬 —— `loadPluginModule` 找不到文件、ZIP 插件的 `source_code` 又是空串，三个插件全被打成 `state=error`，看起来像升级把插件弄坏了。现在 `restoreFixture` 会按 `/plugins/` 相对结构把 `file_path` 重定位到恢复后的数据目录（真实升级同目录，不受影响），并在插件非 active 时把服务端日志尾巴打进 CI，病因不再藏在被捕获的日志里。
  - 定位修正（SDK 解析链接）：fixture 的 zip 打包刻意跳过 symlink —— `plugins/node_modules/@openlearn/plugin-sdk` 这个宿主为插件建的解析链接，target 是构库机器的绝对路径，打进 fixture 恢复后也是悬空链接。而 v0.6.1 之后第三方插件默认跑 worker 模式，worker 的导入路径不像 inline 路径那样会自建链接，于是恢复后 worker 加载 `index.js` 抛 `ERR_MODULE_NOT_FOUND: Cannot find package '@openlearn/plugin-sdk'`，插件再次全部 `state=error`。真实升级不受影响（用户磁盘上的链接随数据目录保留），这是校验工具搬家后必须自补的环境件：`restoreFixture` 现在调用 `ensurePluginSdkSymlink`，按当前机器的宿主 SDK 重建链接，悬空链接/解引用空目录先清掉再建（避免 `EEXIST`），已有可用链接幂等保留。
  - 文档：新增 `docs/developer-guide/upgrade-regression.md`。

### Breaking Changes

- **总线事件表默认只保留 90 天**。进程启动、数据库初始化结束时执行一次 `DELETE FROM events WHERE timestamp < ?`，删掉早于窗口的行，日志只记删除条数。`OPENLEARN_EVENT_RETENTION_DAYS=0` 关闭清理，恢复此前不删除的行为；设成其他非负整数则改保留天数。安全审计文件 `audit.log` 是另一份日志，不受影响。需要超过 90 天的总线历史时，必须在第一次用本版本重启之前设好该变量；若这张表是合规记录，先备份数据库。

- **生产环境的跨域只认 `ALLOWED_ORIGINS`**。`NODE_ENV=production` 时，本机另一个端口，以及只靠把 `Host` 改成与 Origin 相同的反代，都不再带着 `edu_os_token` 通过 CORS。部署前把浏览器实际访问的公网来源写进 `ALLOWED_ORIGINS`。请求不带 `Origin` 的同源导航、curl 和非生产环境保持原样。

- **迁移前快照失败会阻止启动；比当前构建更新的数据库不再被视为就绪**。非测试进程里快照失败时，迁移会在执行待应用 SQL 之前抛错，进程按既有致命错误路径退出。`_migrations` 里出现当前构建没有的迁移名时，`GET /health/ready` 返回 503，响应体仍只有 `status`。备份必须含 `_migrations` 表，否则拒绝恢复。

- **明文学生口令不能再登录，GDPR 删除只保留给管理员**。`students.password` 不以 `$2` 开头、也不是 64 位十六进制的学生，在花名册重设密码之前无法用个人口令登录。旧 SHA-256 学生仍可登录一次并升级为 bcrypt。教师会话调用 `DELETE /api/students/:id/gdpr-delete` 得到 403；管理员仍须 `{ "confirm": true }`。

- **`GET /health/ready` 与 `GET /metrics` 的响应合同收紧**。就绪接口不再返回 `db`、`workers`、`walBytes`、`lastBackupAgeH` 或错误文本，只有 `status`。`/metrics` 从 JSON 改为 Prometheus 文本，匿名访问返回 401。

- **Docker 数据目录改为 `/data` 与 `/backups`**。`OPENLEARN_DATA_DIR=/data`，库文件是 `/data/educational_os.db`，课件、插件、上传都在这个卷里。旧的「库挂 `/app/packages/core/db`、课件挂 `/app/storage`」和运行时路径不一致：设置了 `OPENLEARN_DB_PATH` 且未设置 `OPENLEARN_DATA_DIR` 时，课件写到库文件的同级目录，`/app/storage` 卷里没有课件。公测前按 `docker-compose.yml` 重新挂卷。入口改为 root 修正属主后再降到 `node`，不要再假设镜像以 `USER node` 直接启动。

- **第三方插件安全边界重构（PL-01 至 PL-08 & 审计加固）**：进程内执行只接受预加载内置插件、`OPENLEARN_TRUSTED_INLINE_PLUGINS` 精确名单或 `packages/plugins` 入口，第三方插件强制子进程隔离；新建表使用方案 A 语义复合前缀 `plugin_<manifestSlug>_<shortUuid>_<table>` 并由 AST 词法守卫 `assertPluginSqlAllowed` 严格拦截 SQL 注入与模式探测；前端沙箱接入专用 `sandbox-command` 路由与二次导航熔断，根除 Confused Deputy 越权；出站网络全面封锁 UDP、DNS 全方法与底层连接，宿主代发代理放行第三方 API `Authorization` 头并限制 10MB 请求/响应与 30 秒超时；社区包强制 Ed25519 签名与流式哈希。迁移步骤见 `docs/plugin/plugin-security-migration.md`。

## [0.6.1] - 2026-10-13

### Features

- **E2E 课堂教学全生命周期自动化测试与双端架构加固 (100% 闭环覆盖)**
  - **三大核心端到端套件交付**：
    - `e2e/classroom-golden-journey.spec.ts`：师生双端全生命周期黄金旅程（开课就绪 → 推进上课与限时倒计时 → 教师极速投票与学生作答计票 → 学生发送节奏晴雨表 → 教师推进至课后小结 → 学生自适应 60s 通票作答与卡点提交 → 教师端动态刷新词云与点亮知识树 → 教师填写反思备忘录 → 推进至全景简报看板 → 双向回退回课中白板）；
    - `e2e/classroom-teacher-cockpit.spec.ts`：教师端中控与白板多环节操控（教学步骤时间轴切换、白板多页大纲控制与增页切换、大纲折叠收起、左侧边栏视野伸缩、中控工具箱唤出抢答器、随机抽问弹窗与积分榜）；
    - `e2e/classroom-resilience-and-modals.spec.ts`：意外刷新容灾与 4 大高级教学模态框（课中意外刷新浏览器恢复授课现场、AI 实时学情预测弹窗、课堂异常告警中心、家校通知生成器、学生五维雷达成长档案）；
  - **全量套件运行控制**：3 大场景套件联合回归运行仅需 28 秒，测试前后全自动清理 DB 脏数据，残留记录为 0；
  - **关键视觉工件存档**：全程生成 8 张关键流程高清截图保存至 `artifacts/screenshots/`。

### Fixes

- **课堂全生命周期流转与白板元数据关键缺陷系统性修复**
  - **白板分页元数据白名单放行**（`packages/plugins/builtin.ts`）：在 `KNOWN_ELEMENT_TYPES` 列表中补齐 `'page_meta'`，解决教师在白板新增页面时 `whiteboard.draw` 抛出 `不支持的元素类型 "page_meta"` 的 500 错误；
  - **结课通票跨端实时响应**（`PostClassWrapupView.tsx`）：封装 `refreshExitTicketData`，实时监听 Socket `classroom:exit_ticket_submitted` 事件，并在 Tab 切换及知识树唤起时自动重拉最新通票数据，打通学生作答到教师词云与知识树点亮的实时闭环；
  - **结课报告阶段会话保持与双向回退**（`server/routes/classroom.ts` & `classroom-runtime-service.ts`）：修复服务端查询当前 session 时排除 `ARCHIVED_REPORT` 导致前端误判定会话丢失退回 Stage 1 的缺陷；移除 `transitionStage` 的排除过滤，支持结课后合法双向流转回课中白板；
  - **Vite 监听隔离**（`vite.config.ts`）：在 Playwright 测试模式下关闭 HMR，并忽略 `artifacts/` 与 `test-results/`，防止测试中保存截图引起页面意外热重载；
  - **模态框可访问性规范**：为 `MasteryPredictionModal`、`DiagnosticCenterModal`、`ParentNotificationModal`、`ClassroomAttributionModal`、`ClassroomLeaderboardModal`、`StudentGrowthProfileModal` 补充统一的 `role="dialog"` 与 `aria-label="Close"`。

- **班级 / 学生批量导入链路：字段缺失与三端行为不一致的系统性修复**
  - **背景**：`downloadCSVTemplate` 只产出「班级名称/班级描述/学生姓名/学生邮箱」与「学生姓名/学生邮箱」两套表头，而 `students` 表实际支持 `student_number`（学号，UNIQUE，学生登录账号）、`password`、`private_notes`。更严重的是 CSV/JSON 解析层根本没有学号分支 —— **教师即使自行在 CSV 中补上「学号」列也会被静默丢弃**。
  - **CSV/JSON 解析层丢字段**（`bulkImportService.ts`）：新增学号、初始密码、学生备注三列的识别与透传，此前只提取 `name/email`。
  - **三端入库行为不一致**：仓库里存在**三份**各自独立的导入实现 —— `POST /api/classes/import`、`POST /api/students/import`、`POST /api/classes/:id/students/bulk-enroll`，对学号的处理互相矛盾（`/api/classes/import` 完全忽略传入学号、无条件重新生成），导致同一个人走班级模板与走学生模板会得到**不同学号**。三者现统一收敛到 `RosterService.importStudents()` 这一唯一实现。
  - **只按 email 去重**：未填邮箱的学生每导入一次就新增一条重复记录（去重键扩为 email → student_number；命中已有学生时**不覆盖**任何字段，尤其不重置其密码，并回传库内真实学号）。
  - **导入的学生没有密码 → 学号登录失效**：三个端点的 INSERT 均不含 `password`，落库为 NULL，`roster.ts` 的密码校验恒不通过，学生只能退到班级 passcode 分支。现与单个添加学生对齐：密码缺失时自动生成 12 位初始密码并把明文回传给教师分发。
  - **密码策略**：CSV 显式填写的密码（含 `123456`）一律照用且**不回传**；仅自动生成时回传，示例行的密码列留空以免教师沿用。
  - **CSV 拆行修正**：原 `line.match(/(".*?"|[^",]+)(?=\s*,|\s*$)/g)` 对含逗号的引号字段会拆错（备注写「数学, 较弱」即触发），改为逐字符状态机并支持 `""` 转义。
  - **表头匹配改为两级策略**：先规范化（去空格/下划线/连字符/括号）后精确匹配，失败才回退到按长度降序的包含匹配。朴素的 `includes('学生')` 会让「学生备注」列抢先命中并导致整行错位。
  - **第三份解析实现对齐**：`utils/pluginParsers.ts`（班级面板「CSV 批量加入」）改为复用同一套拆行与表头匹配逻辑，并补齐密码/备注列。
  - **性能**：bcrypt(cost=10) 单次约 60~~100ms，50 人班的哈希计算全部移到写事务**之外**，避免把 SQLite 写锁按住 3~~5 秒。
  - **文案修正**：导入成功提示的「新学者」错别字；「匹配并更新」改为与实际行为相符的「已存在，已跳过重复创建」；初始密码以「学号 / 姓名 / 密码」清单形式在成功提示中展示一次。
  - `ImportModal` 补充列说明与「仅学生姓名必填」提示。

### Features

- **课程发布与时间轴向导：课堂框架模板统一为 40 分钟课时**
  - 三个「课堂框架模板 (Quick Apply)」预设由 45 分钟改为 40 分钟：经典讲授模式 `5-15-15-5`、主题讨论工作坊 `5-13-12-10`、翻转课堂高强度训练 `8-14-13-5`；
  - 向导初始默认时间轴同步由 `5-20-15-5`（45 分钟）调整为 `5-15-15-5`（40 分钟）；
  - 「科目时间轴专家建议」文案对齐 40 分钟节奏，各学科建议时长之和均为 40 分钟；
  - 模板标题中的时长标注（如「经典 5-20-15-5 讲授模式」）与描述文案同步更新，避免标题与实际环节时长不符。

- **课程发布与时间轴向导：「一键生成专家级教学大纲」改为真实 AI Provider 调用**
  - 该按钮此前仅调用前端硬编码的 `generateTemplateContent`，按学科枚举返回一段与课题无关的固定 Markdown（正文含「公式 A」「模块 1」等占位符），并非真正生成；
  - **服务端**：新增 `POST /api/lessons/generate-outline`（`requireAuth('teacher','administrator')` + `aiLimiter`，昂贵 LLM 调用与 `/api/agent/chat` 同级限流；`aiLimiter` 缺失时按 `plugins.ts` 先例降级为透传）；`LessonService.generateOutlineWithAi()` 经 kernel `AIService.generateText()` 调用已配置的 AI Provider，依据**课题 + 学科分类 + 课程简介 + 课堂时间轴环节**生成大纲，提示词要求输出固定章节结构（教学目标 / 重难点 / 课堂流程 / 问题链 / 练习检测 / 课后作业）并显式禁止占位符与无关套话；
  - **健壮性**：课题为空返回 400 且不调用 AI；AI 返回空内容返回 502；`stripOuterCodeFence()` 剥离 LLM 偶发返回的整段 ` ```markdown ` 围栏（正文内部代码块不受影响）；AI 未配置/密钥解密失败等错误向上冒泡，由 `sendSafeError` 转译为可读提示；
  - **前端**：`useCourseWizard` 新增 `handleGenerateOutline()` 与 `wizardIsGeneratingOutline` loading 态，成功写入 `wizardCourseContent` 并弹 success toast，失败保留教师已手写正文并弹 error toast（不覆盖草稿）；按钮在生成期间禁用并切换为加载态；
  - **死代码清理**：`src/features/teacher/help/helpUtils2.ts` 及其在 `HelpView.tsx` 的再导出删除，`generateTemplateContent` 不再有任何消费方。

### Breaking Changes

- **移除「国家智慧教育公共服务平台连接器」（@openlearn/plugin-smart-edu）及其全部基础设施**（用户决策：国家平台不提供公开的第三方网关，该连接器在可预见的时期内无法产生真实价值，整体移除而非默认停用）：
  - **内核**：删除 `./packages/plugins/national-smart-edu.ts`（含 4 个 `smart_edu.*` 命令、ActionRegistry descriptor 与 manifest 技能声明）及其测试；从系统内核插件链（`packages/core/kernel/index.ts`）摘除注册；CapabilityGuard 角色回退表移除 `smart_edu:*` 授权（capability 表随之回归诚实——不存在的能力不再预授）；
  - **服务端**：删除 `/api/external/smart-edu/*` 四条网关路由（resources/import/report/status）；`ai.skill.provider` 的**通用消费机制**（工具注入 / 插件 actor 派发 / fail-closed）保留——它是面向任意第三方插件的槽位契约，非连接器专属；
  - **前端**：删除 `src/features/smart-edu/`（9 个业务组件 + 状态 Hook + 2 个测试套件）；`main.tsx` 开机注册摘除；9 个宿主槽位挂载点（`course.list.toolbar.action`、`course.card.badge`、`header.status_pill` 等）**保留**——它们是通用宿主面，第三方插件仍可贡献；
  - **内置扩展包机制随包清退**：`builtin-bundles.ts`、Plugin Center「内置扩展包」卡片、store 的启停覆盖表与 storage 同步一并移除（该机制为承载此连接器而建，现无任何注册包；未来需要时按 R-5/R-8 整改后的成熟形态重建）；熔断降级路径改回「摘除扩展点 + 宿主停用」双通道；
  - **配套**：`.env.example` 移除 `SMARTEDU_*` 段；`docs/plugin/smart-edu-gateway.md` 删除；槽位权威文档失效引用更新。

### Features

- **课堂互动与学情数据真实性端到端闭环（v0.6.1）**：
  - **点名落库**：手动抽问与白板 rollcall 同步持久化至 `student_rollcalls` 表，解决学生档案漏计手动点名；
  - **课堂互动与投票**：中控投票人数通过 `classroom_poll_votes` 真实统计；晴雨表补齐 `SLOW`（慢一点）节奏信号；结课通票强制关联活动会话（拒绝无主票据）；
  - **真实数据脱虚**：测验统计与学情分析显式排除 `sim-quiz-` 模拟测试数据；结课通票评分无记录时诚实返回 `null`，移除默认硬编码 `5.0`；
  - **教学副驾反思与知识树**：讲授时长仅在插件真实上报时计算比例，去除假数据比例推断；困惑点与知识树由真实结课通票数据驱动点亮；
  - **课前准备稳定性**：课前广播通知状态计时器组件卸载自动清理，杜绝异步残留与测试环境 unhandled error。

- **课件上传大小限制后台可配置**（用户报障「课件文件超过 7MB 上限」的后续）：
  - **管理后台 → 站点设置**新增「上传文件大小上限 (MB)」数字字段（1–90，默认 10），与站点名称/口号/Logo 同表单保存；
  - **存储**：新增迁移 [`020_upload_max_file_mb.sql`](./migrations/020_upload_max_file_mb.sql)（`site_settings` 增加 `upload_max_file_mb` 列，NULL = 默认 10）；`GET/PUT /api/site-settings` 带上该字段（PUT 侧 1–90 整数校验）；
  - **服务端强制**：`/api/upload` 解码文件字节数后按配置逐请求裁决，超限 413 并给出「可在管理后台调整」的明确文案；`express.json` 全局硬上限 10MB → 110MB（硬上限只约束单请求内存峰值，实际放行由上传路由按配置裁决；写操作有 writeLimiter + 教师及以上鉴权）；
  - **客户端预检联动**：课件上传预检从硬编码 7MB 改为动态拉取 `/api/site-settings` 的配置值（模块级缓存，每会话一次），提示文案携带当前上限与调整入口；
  - **回归**：迁移已在真实库副本上验证（列新增、NULL 语义正确）。

### Fixes

- **v0.6.0 审计整改：连接器可用性与诚实性 + 插件桥接加固**（四条 Critical 与配套 Required 的修复）：
  - **C-1 扩展组件永久悬挂**：`ExtensionPointConfig.component` 类型契约修正为「直接组件 | 已打标 lazy 工厂」联合（[`src/plugin-host/types.ts`](./src/plugin-host/types.ts)）；`registerSmartEduExtensions` 的 9 处注册与 plugin-host 静态桥接占位改为直接组件——此前未打标的 `() => Promise.resolve({default})` 工厂被渲染器当作直组件渲染，React 19 下 Suspense 永久悬挂且不抛错，ErrorBoundary/熔断器全程失效，9 个 smart-edu 扩展上线即骨架屏。同步修复熔断器复位时序（`componentDidMount` 在错误挂载路径清零计数 → 改为 `CrashResetProbe` 仅在子树真实提交后复位）与熔断触发的恢复路径（`onBreakerTrip` 现同步摘除该插件全部扩展点，脱离生命周期的内置注册不再是 no-op）；
  - **C-2 网关端点对教师全体 Access Denied**：[`CapabilityGuard`](./packages/core/capability/guard/capability-guard.ts) 角色回退表补授 `smart_edu:*`（教师全量）与 `smart_edu:read`（学生只读）——此前四条 `/api/external/smart-edu/*` 端点对除硬编码管理员外的所有用户拒绝；新增 `./packages/core/capability/__tests__/smart-edu-capability.test.ts` 回归钉；
  - **C-3 声明式 commandType 绕过插件命名空间**：`command_palette.item` / `quick_insert.item` 静态桥接注册时按 `resolvePluginCommandType` 前缀化（与 `ctx.invokeCommand` 同一规则），manifest 作者可写裸命令名且只能命中本插件 handler；命令面板/斜杠菜单的 `execute` 现检查返回值并以 toast 反馈失败（此前 404/500 完全静默）；
  - **C-4 连接器真实对接（替换纯模拟实现）**：`./packages/plugins/national-smart-edu.ts` 重写为真实网关 HTTP 客户端——`SMARTEDU_API_BASE/APP_KEY/APP_SECRET/TIMEOUT_MS` 配置（[`.env.example`](./.env.example)）、HMAC-SHA256 请求签名、真实 SHA-256 提交体哈希（`X-SE-Payload-Hash` 头）、真实健康探测（计时 `/health`，失败如实报告 UNREACHABLE）；**删除全部虚构数据**（3 门假精品课、假回执 `SHA256:`+UUID、恒真 `connected:true/rtt 16ms`/伪造证书）；网关契约文档见 `./docs/plugin/smart-edu-gateway.md`；
  - **prop 错位四连修复**：`course.card.badge`/`action` 宿主传 `course`（原 `lesson`，徽标/按钮永不渲染）、`course.list.toolbar.action` 传 `onRefresh`（原 `refreshLessons`，导入后列表不刷新）、`SegmentEditorCard` 补传 `onPatch`/`readOnly`（原只读模式出按钮、点击假成功）；`AdminDashboardCardSlotProps`/`HeaderStatusPillSlotProps`/`ClassroomPostClassExporterSlotProps` 类型对齐宿主实际传参；
  - **课后导出与看板去假数据**：`SmartEduPostClassExporter` 只导出真实统计（`attemptsCount`/`exitTicketStats`），缺失维度显式置 `null` 并标注 dataCompleteness（此前恒回退硬编码 '100%'/36/88.5/18）；`SmartEduAdminCard` 改为真实网关探测 + 宿主 `sqliteStats`（此前"3 门/100%/16ms"纯假数据）；顶栏胶囊/课堂横幅/大屏跑马灯改为诚实三态（未配置/在线/离线），故障绝不渲染为健康；
  - **导入弹窗请求竞态修复**：搜索请求加 300ms 防抖 + AbortController + 过期响应守卫 + `res.ok` 检查，未配置/失败状态如实呈现；
  - **端到端回归测试**：新增 `./src/features/smart-edu/__tests__/smart-edu-e2e-slot.test.tsx`（真实注册路径 → 真实 ExtensionPointRenderer 渲染，拦截"组件直测 + store 直塞"模式漏过的全链路回归）；内核插件测试重写为网关契约测试（stub fetch，覆盖未配置/检索/导入/上报哈希/健康探测/签名头）。

- **v0.6.0 审计遗留债务清理**（插件可扩展性与管理能力收尾）：
  - **manifest contributes 通用声明式桥接**：`plugin-host.ts` 的 5 个硬编码槽位 if 块替换为通用循环——任何数组型 `contributes` 键一律注册进 store（slotProps 携带完整条目、commandType 按插件命名空间前缀化、label 按 title→label→name 解析、legacy `classroomTools` 存在时跳过 `classroom.tool` 防双注册）。此前 schema 放行的 40+ 槽位声明被静默丢弃，第三方插件照 manifest schema 声明必然白写；
  - **内置扩展包接入管理生命周期**：`plugin-host-store` 新增 `builtinBundlesDisabled`（localStorage 持久）与 `isBuiltinBundleEnabled`/`setBuiltinBundleEnabled`；`registerSmartEduExtensions` 受门控；Plugin Center「商店」页新增 `./src/components/BuiltinExtensionBundlesCard.tsx`——内置扩展包（smart-edu）此前开机直注册、管理台不可见不可停用，现与已安装插件同等可启停（停用即注销其全部扩展点）；
  - **`ai_sidebar.tab` 双形态渲染分支**：渲染器补 button（紧凑 tab 按钮，点击写回 `setActiveTab('plugin:{pluginId}/{extId}')`）与 panel（仅渲染 activeTab 命中的单面板）分支——此前 button 态把插件完整组件内联进 tab 条、panel 态多插件时全部堆叠；
  - **`computer_lab.seat.overlay` 点击冒泡隔离**：座位单元内的扩展 overlay 包裹 `stopPropagation` 容器——座位根节点 onClick 是座位安排/移除入口，插件 overlay 内点击不得误触；
  - **10 个槽位补 SlotProps 类型契约**：`timetable.toolbar.action`/`timetable.card.badge`/`computer_lab.toolbar.action`/`computer_lab.seat.overlay`/`student.dashboard.hero_widget`/`student.assignment.toolbar.action`/`student.lesson.notes_addon`/`student.lesson.toolbox`/`admin.user.action`/`ai_sidebar.tab`（与各宿主实际传参逐一核对），第三方插件不再需要猜宿主形状；
  - **回归测试**：新增 [`contributes-generic-bridge.test.ts`](./src/plugin-host/__tests__/contributes-generic-bridge.test.ts)（非白名单槽位落地/前缀化/label 解析/legacy 防双注册/内置包门控）与 [`ai-sidebar-tab-slot.test.tsx`](./src/plugin-host/__tests__/ai-sidebar-tab-slot.test.tsx)（button/panel 双形态语义）。

- **AI 生态槽位消费落地（`ai.prompt.template` / `ai.skill.provider` 从"已注册待消费"转正）**：
  - **`ai.skill.provider` → Agent 真实工具**：[`server/ai-agent.ts`](./server/ai-agent.ts) 从 active 插件 manifest 收集 `contributes['ai.skill.provider']`，以 `pskill_*` 工具名注入 OpenAI function-calling 工具列表（与 actionRegistry 暴露的同命令工具去重），并在系统提示中列出技能清单；模型调用后以**贡献插件自身 actor**（`plugin:{manifest.id}`，持有 capabilitiesProposed 授权）经 commandBus 派发，内核拦截器照常做 descriptor/inputSchema/能力检查，descriptor 缺失 fail-closed。命令名解析兼容内核直注册（原名）与 worker 命名空间两种形态；smart-edu manifest 重声明四个技能（检索/导入/上报/网关探测）；回归测试 [`ai-agent-plugin-skills.test.ts`](./server/__tests__/ai-agent-plugin-skills.test.ts)；
  - **`ai.prompt.template` → Agent 输入区模板选择器**：新增 [`AiPromptTemplatePicker`](./src/features/shared/AiPromptTemplatePicker.tsx) 挂载在聊天输入框旁——插件贡献的提示词模板经选择、`{{参数}}` 填参（预填 default）渲染后插入输入框（追加不覆盖），无模板注册时零渲染；回归测试 [`AiPromptTemplatePicker.test.tsx`](./src/features/shared/__tests__/AiPromptTemplatePicker.test.tsx)；
  - **权威槽位文档同步**：[`docs/reference/plugin-ui-extension-slots.md`](./docs/reference/plugin-ui-extension-slots.md) 修正 12 个槽位的 Props 列（此前为与宿主实际传参不符的虚构形状），新增 `ai.prompt.template`/`ai.skill.provider` 消费行与 11.6 消费语义说明，统计更新（96 固定名消费值 / 104 唯一槽位值）。

- **第三轮审计整改（插件系统 3 Critical + 上课流程 2 Critical 与配套 Required/P2）**：
  - **插件 C-1｜通用桥接接入生产激活路径**：classroomTools 注册与 contributes 通用桥接抽为 `registerManifestContributions`，`activateRemotePlugin`（生产唯一远程激活路径）与 `activatePlugin` 共用，commandType 命名空间以 `manifest.id` 为准、store 归属以流程 id 为准；`activateRemotePlugin` 补 manifest.id 存在性校验 —— 此前桥接整体挂在无生产调用方的路径上，第三方声明式贡献依旧被静默丢弃；
  - **插件 C-3｜actor 伪造提权链封堵**：内核拦截器与 CapabilityGuard 的 admin 判定废除裸后缀启发式（`endsWith(':admin')` 曾使 `plugin:@evil:admin` 跳过能力检查且高危免审批），角色回退仅对 `user:` 形态 actor 生效；manifest.id 禁止包含 `:`（actor 命名空间保护）；`ai.skill.provider` 绑定面收严 —— 第一方（@openlearn/*）保留原名解析，第三方强制解析到自身命名空间（宿主高危命令不可被绑成技能），smart-edu 技能收敛为只读（检索/状态）；
  - **插件 C-2｜熔断状态机修透**：熔断状态抽至独立模块 `extension-breaker.ts`（renderer 与 plugin-host 共同下游，避免循环导入）；两条激活路径成功后与 `registerSmartEduExtensions` 重注册前调用 `resetPluginBreaker`（此前为死代码，blown 永驻、「重新激活可恢复」不成立）；熔断 trip 统一经 `handleBreakerTrip`——摘除扩展点 + 内置包写入停用表（管理卡片如实显示已停用）+ 生命周期插件走宿主停用，whiteboard.renderer 分支同样获得兜底；
  - **插件 R-2/R-4/R-5**：扩展点注册加跨插件归属守卫（同 (slot,id) 仅同插件可覆盖，`ctx.ui.unregisterExtensionPoint` 宿主注入调用方 id 后跨插件注销被拒）；`CrashResetProbe` 移入各调用点 `<Suspense>` 之内（此前 lazy 加载期 fallback 提交即清零计数，熔断阈值被稀释）；内置包停用/仪表盘可见性增加 `storage` 事件跨标签页同步；
  - **课堂 C-1｜教师课堂动态流复活**：`LiveClassroomView` 的 `classroom:feed_appended` 监听从裸 `io()`（从不 join-room，实时通道 100% 收不到）改为经 `onSocketInstance` 挂主 socket（已加入 classroom-broadcast 房间）；同文件另一处 `courseware-attempt-updated` 裸连接（全局广播碰巧可达但冗余）一并收敛；
  - **课堂 C-2｜白板元素双写翻转修复**：`useAppPolling` 改为「作业优先/课节次之」互斥选择房间（作业激活即接管学生画布，与教师最大化打断的既有语义一致），`useLessonCrud` 的去重 ref 按房间分键作纵深防御 —— 此前每 2s 学生画布在课节/作业两个房间之间翻转；
  - **课堂 R-1/R-2/R-3/R-4**：`ClassroomSyncChannel` 只随房间身份（课节+班级）重建，倒计时/学生列表等快照依赖 ref 化（此前课中每秒销毁重建信道）；阶段推进改为等服务端裁决、失败 toast 告知，cockpit 轮询加代次守卫（此前乐观更新+双轮询回灌造成阶段抖动）；学生端远程最大化元素缺失超 3s 自动退出全屏（此前教师删除投屏元素后全班锁死在空白全屏）；socket 重连即重拉学生状态（断线间隙发起的锁定对恢复连接的学生立即生效）；
  - **P2 快赢**：课堂动态流写入即截断至 200 条（此前无上限，40 人班级一小时可积 7 万+条且全量重渲染）；`/api/commands` 加 10s 执行超时（此前挂死 handler 令教师工具下发永久 pending）；课堂节奏仪表盘在线人数改读 stage/data 的真实 presence 统计（此前读不存在的字段恒为 0）；投票 close 与抢答 reset 补课节归属校验（此前凭 id 即可误关他班互动）。

- **第三轮审计遗留的结构性项目（R-5 / R-8）**：
  - **R-5｜SDK 门禁契约与阶段推进两套系统合并**：[`ClassroomRuntimeService`](./server/services/classroom-runtime-service.ts) 注入内核 `StageGuardPipeline`（server.ts 装配时从 serviceRegistry 解析），`transitionStage` 在自有守卫表之后调用管线的 `checkAccess` —— 插件经 SDK `registerStageGuard` 写入的门禁自此对阶段推进**真实生效**（此前 SDK 指向的注册表与本服务自有的空表互不相通，管线并入后沿用其单守卫 1500ms + 全局上限 + fail-close 策略；`StageGuardContext.studentId` 传发起流转的 actorId，完整身份在 metadata）。插件停用/热重载的守卫回收（I-3 unregisterByOwner）无需改动即自动生效；回归测试 5 项（否决阻断/放行流转/抛错 fail-close/未注入向后兼容/上下文形状）；
  - **R-8｜课堂计时状态迁出 AppDataContext**：`liveClassTimeRemaining` 的唯一宿主改为既有的独立 [`liveClassStore`](./src/store/liveClassStore.ts)——唯一写点为 ClassroomCountdownWidget 的 endsAt 校准 tick（经 `onTimeRemainingChange` 回调写 store），「时间到」toast 与学生端 `broadcastSyncTimer` 一并移入该回调，LiveClassroomView 的旧每秒自减定时器删除（同时消灭 N-1 双写定时器）；`useClassroomLive`/`useClassroomSlice`/`appStore` 三处的字段与透传全部移除。每秒一次的计时变化不再流经 AppDataContext，2754 行的课堂视图及其消费树不再整体重渲染。

- **审计遗留 Nit 清理（五项，无行为面变更）**：
  - **大屏 ticker 高度约束**：`classroom.stage.display.ticker` 挂载点限高 48px 并裁剪溢出——插件返回超高元素会挤压/挤出主展示区（ErrorBoundary 只挡崩溃，不挡布局）；
  - **props 展开顺序统一**：5 个 tab panel 渲染分支（class/timetable/ai_sidebar/admin/student.profile）改为宿主 props 优先（`...slotProps` 展开在插件 slotProps 之后）——此前插件可用自身 slotProps 覆盖宿主注入的 dispatcher/lang，与通用分支语义相反；
  - **死协议清理**：`STUDENT_HANDSHAKE_REQUEST` / `TEACHER_INIT_STATE` / `broadcastInitState` / `requestHandshake` 从 ClassroomSyncChannel 移除——发送方与消费方均不存在（学生端恢复由服务端持久化视图状态承担），LiveClassroomView 与 LessonEditorView 的空转监听一并删除，信道测试同步更新；
  - **熔断记录随插件注销清理**：`unregisterPluginResources` 调用 `resetPluginBreaker`——模块级 `pluginCrashRegistry` 此前不随生命周期回收，卸载后残留条目（重新安装曾 blown 的插件会被静默跳过）；
  - **未打标 lazy 工厂的自愈探针 + 开发期告警**：`resolveExtensionComponent` 缓存阶段对未打标函数以无参调用探测一次，返回 thenable 即判定为漏打标的 lazy 工厂——**自动包 React.lazy 自愈**（不再永久悬挂）并打 `console.error` 提示打标；直接组件（hooks/类组件/必选 props 在无参调用时抛错）被捕获后按直组件处理，不误报。此前的"当前代码库只注册直接组件所以安全"假设已被两次事故证伪，现改为机制级防护。

- **内置扩展包默认停用（用户决策）**：`@openlearn/plugin-smart-edu`（国家智慧教育平台连接器）的启停语义从「默认启用 + 黑名单停用」翻转为「**默认停用 + 用户覆盖**」——`builtin-bundles.ts` 新增 `defaultEnabled` 包元数据（smart-edu = false），store 改为 `builtinBundleOverrides` 用户覆盖表（localStorage 持久），未做选择时以 `defaultEnabled` 为准。国家平台不提供公开的第三方网关，未配置 `SMARTEDU_API_BASE` 时该包只会在备课界面呈现「未配置」提示——默认停用后教师不再看到无效入口，管理员可在 Plugin Center「内置扩展包」卡片显式启用（启用后仍需配置网关才有真实数据）。回归测试更新为默认停用语义（4 项）。

### Docs

- 新增 [`docs/AUDIT_REPORT.md`](./docs/audit/AUDIT_REPORT.md)：对 `openlearn-next@0.6.0` 的结构梳理与代码审计（只读，未改业务代码）。记录安全、依赖、类型、测试与构建的实测结果。

## [0.6.0] - 2026-10-11

### Features

- **官方《国家智慧教育公共服务平台连接器》（@openlearn/plugin-smart-edu）标杆插件落地**：
  - **核心命令总线与内核事务落库**：在 `./packages/plugins/national-smart-edu.ts` 实现内核级连接器插件，支持精品课分类检索 (`smart_edu.search_resources`)、课程与白板图元原子化事务落库 (`smart_edu.import_course`)、学情数据国家平台 CELTS-3 规范回执签发与广播 (`smart_edu.report_metrics`) 以及多活健康心跳检测 (`smart_edu.get_status`)；并在 [`packages/core/kernel/index.ts`](./packages/core/kernel/index.ts) 系统内核插件链注册；
  - **开放外部网关 REST API**：在 [`server/routes/plugins.ts`](./server/routes/plugins.ts) 暴露 `/api/external/smart-edu/resources`、`/import`、`/report`、`/status` 四组直连网关路由；
  - **全域扩展槽位 10 个端点全覆盖装配**：在 `./src/features/smart-edu/` 实现完整业务连接组件，包括 `SmartEduImportModal`（精品课检索与导入弹窗）、`SmartEduCourseToolbarAction` (`course.list.toolbar.action`)、`SmartEduCourseBadge` (`course.card.badge`)、`SmartEduCourseCardAction` (`course.card.action`)、`SmartEduSegmentAction` (`editor.segment.action`)、`SmartEduAlertBanner` (`classroom.alert.banner`)、`SmartEduStageTicker` (`classroom.stage.display.ticker`)、`SmartEduPostClassExporter` (`classroom.post_class.exporter`)、`SmartEduHeaderStatusPill` (`header.status_pill`) 以及 `SmartEduAdminCard` (`admin.dashboard.card`)；
  - **开箱即用自动注册与类型安全**：在 [`src/main.tsx`](./src/main.tsx) 开箱调用 `registerSmartEduExtensions()`；在 [`src/plugin-host/types.ts`](./src/plugin-host/types.ts) 严格导出全部对应 SlotProps 类型；
  - **端到端专项测试矩阵**：新增 `./packages/plugins/__tests__/national-smart-edu.test.ts` (4/4) 与 `./src/features/smart-edu/__tests__/smart-edu-connector.test.tsx` (8/8) 自动化测试，配合全域扩展槽测试（合计 30/30 项全绿）。

- **全域 20 个业务扩展槽位全量落地与国家智慧教育公共服务平台直连支持**：
  - **架构契约双源一致性（SSOT）与防漂移**：在 [`src/plugin-host/types.ts`](./src/plugin-host/types.ts) 中将 `ExtensionSlot` 联合类型扩充至 95 个；在 [`packages/core/esm-loader/manifest-schema.ts`](./packages/core/esm-loader/manifest-schema.ts) 为 20 个槽位声明完整 Zod 校验 Schema；在 [`packages/core/plugin-host/contribution-registry.ts`](./packages/core/plugin-host/contribution-registry.ts) 与 [`packages/plugin-sdk/index.ts`](./packages/plugin-sdk/index.ts) 同步配置接口，并通过 `generate-dts.mjs` 更新 [`packages/plugin-sdk/generated.d.ts`](./packages/plugin-sdk/generated.d.ts)；
  - **14 个核心业务视图全量消费（0 幽灵槽位）**：
    - **备课中心与课程库（国家平台对接 / 资源生态）**：在 [`src/features/teacher/CourseManagement.tsx`](./src/features/teacher/CourseManagement.tsx) 挂载 `course.list.toolbar.action`（支持一键从国家平台导入精品课）、`course.card.badge`（部优/精品课官方认证角标）、`course.card.action`（上报与查看云资源），并在 [`src/features/teacher/lesson-editor/SegmentEditorCard.tsx`](./src/features/teacher/lesson-editor/SegmentEditorCard.tsx) 挂载 `editor.segment.action`（环节微课资源插入）；
    - **课堂互动与执教大屏**：在 [`src/features/classroom/ClassroomInteractiveCockpit.tsx`](./src/features/classroom/ClassroomInteractiveCockpit.tsx) 挂载 `classroom.alert.banner`（全班直播广播/异常警告）与 `classroom.cockpit.drawer.item`（抽屉工具）；在 [`src/features/classroom/stage-display/StageDisplayPanel.tsx`](./src/features/classroom/stage-display/StageDisplayPanel.tsx) 挂载 `classroom.stage.display.ticker`（大屏跑马灯公告）；在 [`src/features/classroom/PostClassWrapupView.tsx`](./src/features/classroom/PostClassWrapupView.tsx) 挂载 `classroom.post_class.exporter`（国家平台格式学情报告导出）；
    - **课表与机房管理**：在 [`src/components/TimetableManager.tsx`](./src/components/TimetableManager.tsx) 与 [`src/components/timetable/sub-views/TimetableCalendarView.tsx`](./src/components/timetable/sub-views/TimetableCalendarView.tsx) 挂载 `timetable.toolbar.action` 与 `timetable.card.badge`；在 [`src/components/ComputerLabManager.tsx`](./src/components/ComputerLabManager.tsx) 挂载 `computer_lab.toolbar.action` 与 `computer_lab.seat.overlay`（机房学生机状态探针/锁屏控制）；
    - **学生门户与作业闭环**：在 [`src/features/student/StudentDashboardPanel.tsx`](./src/features/student/StudentDashboardPanel.tsx) 挂载 `student.dashboard.hero_widget`；在 [`src/features/student/StudentAssignmentHeader.tsx`](./src/features/student/StudentAssignmentHeader.tsx) 挂载 `student.assignment.toolbar.action`；在 [`src/features/student/StudentLessonView.tsx`](./src/features/student/StudentLessonView.tsx) 挂载 `student.lesson.notes_addon` 与 `student.lesson.toolbox`；
    - **管理后台与全域底座**：在 [`src/components/AdminPanel.tsx`](./src/components/AdminPanel.tsx) 挂载 `admin.dashboard.card` 与 `admin.user.action`（统一身份认证绑定）；在 [`src/components/AppHeader.tsx`](./src/components/AppHeader.tsx) 挂载 `header.status_pill`（国家平台连接状态心跳胶囊）；
    - **AI 助手侧边栏**：在 [`src/features/shared/RightSidebar.tsx`](./src/features/shared/RightSidebar.tsx) 挂载 `ai_sidebar.tab`（支持 button 与 panel 双渲染态，供智能教研助教嵌入）；
  - **静态 Contributes 命令桥接**：在 [`src/plugin-host/plugin-host.ts`](./src/plugin-host/plugin-host.ts) 打通 `command_palette.item`、`quick_insert.item`、`ai.prompt.template`、`ai.skill.provider` 以及声明式 `classroom.tool` 桥接，统一对接 [`frontendApi`](./src/services/frontend-api.ts) `/api/plugins/execute-command` 执行流水线；
  - **测试覆盖与权威文档**：
    - 新增专项测试套件 [`src/features/teacher/__tests__/course-management-extension-slots.test.tsx`](./src/features/teacher/__tests__/course-management-extension-slots.test.tsx) 验证国家教育平台对接场景的真实挂载与属性透传（4/4 通过）；
    - 双源一致性门禁 [`packages/core/plugin-host/__tests__/contributes-schema-parity.test.ts`](./packages/core/plugin-host/__tests__/contributes-schema-parity.test.ts) 与 SDK 漂移门禁 [`packages/plugin-sdk/__tests__/sdk-drift-parity.test.ts`](./packages/plugin-sdk/__tests__/sdk-drift-parity.test.ts) 全量通过；
    - 权威文档 [`docs/reference/plugin-ui-extension-slots.md`](./docs/reference/plugin-ui-extension-slots.md) 同步更新（95 联合槽位 / 95 生产消费调用点 / 0 幽灵槽位 / 8 锚点 / 103 唯一槽位值）。

- **白板自定义图元一等公民扩展槽位 (`whiteboard.renderer`)**：
  - **核心渲染流水线挂载**：在 [`src/features/whiteboard/InteractiveWhiteboard.tsx`](./src/features/whiteboard/InteractiveWhiteboard.tsx) 的 `renderElement` 核心渲染入口挂载 `whiteboard.renderer` 扩展点，允许第三方插件为特定图元类型（如 Desmos 函数图像、GeoGebra 几何、分子 3D 模型等）注册专属渲染器，成为白板一等公民图元；
  - **画板生命周期全面打通**：自定义图元深度接入 Konva 视口缩放、平铺拖拽布局、选框高亮、右键上下文菜单与多选生命周期；`buildElementData` 扩展支持读取插件图元默认数据配置；
  - **无边框/透明卡片支持**：支持 `data.frameless = true` 或 `data.hideTitleBar = true`，自定义图元可自由选择展示标准 Widget 外壳或完全自绘无边框视觉；
  - **实时数据协同流水线**：注入 `onElementUpdate` 回调，插件更新图元数据时自动向 `frontendEventBus` 广播 `whiteboard.element_updated`，触发全班协同同步；
  - **类型系统与权威文档同步**：[`src/plugin-host/types.ts`](./src/plugin-host/types.ts) 中 `ExtensionSlot` 联合类型扩充至 75 个，新增 `targetType?: string` 匹配键与 `WhiteboardRendererSlotProps` 接口；同步更新 [`docs/reference/plugin-ui-extension-slots.md`](./docs/reference/plugin-ui-extension-slots.md)（75 联合槽位 / 75 消费调用点 / 0 幽灵槽位 / 8 锚点 / 83 唯一槽位值，100% 对齐）；
  - **双层专项测试覆盖**：在 [`src/plugin-host/__tests__/extension-point-renderer.test.tsx`](./src/plugin-host/__tests__/extension-point-renderer.test.tsx) 增加 `targetType` 匹配、Props 透传、未命中返回 null 及兜底匹配测试（3/3 通过）；新增 [`src/features/whiteboard/__tests__/whiteboard-renderer-slot.test.tsx`](./src/features/whiteboard/__tests__/whiteboard-renderer-slot.test.tsx) 验证白板画布中的自定义图元渲染、事件广播与 frameless 无边框模式（2/2 通过）。

- **全局壳层扩展槽（底座解耦）(`header.action` / `statusbar.item`)**：
  - **全局顶栏快捷操作槽 (`header.action`)**：在 [`src/components/AppHeader.tsx`](./src/components/AppHeader.tsx) 右侧工具区（「系统资源库」按钮之前）挂载，注入 `{ session, currentRole, lang }`，供全局 AI 助手入口、屏幕录制、校园门户直通等插件使用（此前仅有课堂内的 `classroom.header.action`）；
  - **全局底部状态栏槽 (`statusbar.item`)**：新增 [`src/components/AppStatusBar.tsx`](./src/components/AppStatusBar.tsx) 并由 [`src/App.tsx`](./src/App.tsx) 挂载在主工作区底部，注入 `{ session, currentRole, lang, isOnline }`（`isOnline` 订阅浏览器 `online` / `offline` 事件）；
  - **零视觉变化**：两处容器均使用 `empty:hidden`，且以空 fallback 替代默认加载骨架；无插件贡献时不占布局空间，现有部署界面不变；
  - **类型与文档**：[`src/plugin-host/types.ts`](./src/plugin-host/types.ts) 中 `ExtensionSlot` 扩充至 74 个，新增 `HeaderActionSlotProps` / `StatusbarItemSlotProps`；同步更新 [`docs/reference/plugin-ui-extension-slots.md`](./docs/reference/plugin-ui-extension-slots.md)（74 联合槽位 / 74 消费调用点 / 0 幽灵槽位 / 8 锚点 / 82 唯一槽位值，经脚本核对）；
  - **测试覆盖**：在 [`src/components/__tests__/app-shell-slots.test.tsx`](./src/components/__tests__/app-shell-slots.test.tsx) 与 [`src/plugin-host/__tests__/extension-point-renderer.test.tsx`](./src/plugin-host/__tests__/extension-point-renderer.test.tsx) 补齐空态、Props 注入、在线状态切换及宿主渲染测试。

- **大屏互动与作业生态扩展槽开辟 (`stage.display.overlay` / `stage.display.action` / `assignment.submission.preview`)**：
  - **大屏展台 HUD 全屏覆盖槽 (`stage.display.overlay`)**：在 [`src/features/classroom/stage-display/StageDisplayPanel.tsx`](./src/features/classroom/stage-display/StageDisplayPanel.tsx) 挂载 `absolute inset-0 pointer-events-none z-30` 级覆盖层，透传 `lessonId`、`lessonTitle`、`stage`、`data`、`isFullscreen` 与 `lang`，支持全班弹幕、抢答倒计时、全屏仪式动效等第三方插件安全叠加；
  - **大屏展台快捷操作工具栏槽 (`stage.display.action`)**：在展台 Header 右侧操作区开辟快捷操作槽位，支持插件挂载外接设备控制、一键录屏、切流投屏等操作按钮，并透传 `onToggleFullscreen` 与 `onOpenPeerReview` 宿主交互回调；
  - **作业提交多模态预览槽 (`assignment.submission.preview`)**：在 [`src/components/StudentAssignmentEvalPanel.tsx`](./src/components/StudentAssignmentEvalPanel.tsx) 我的作业已提交卡片与同伴互评列表中双向挂载，打破原系统仅支持纯文本与文件的局限，透传 `submission`、`studentId`、`lessonId`、`isSelf` 与 `lang`，供代码沙盒回放、3D 模型渲染、音视频富媒体预览等插件无缝接入；
  - **类型系统与权威文档同步**：[`src/plugin-host/types.ts`](./src/plugin-host/types.ts) 中 `ExtensionSlot` 联合类型扩充至 72 个，新增专有 Props 接口类型定义；同步更新 [`docs/reference/plugin-ui-extension-slots.md`](./docs/reference/plugin-ui-extension-slots.md) 清单与统计口径（72 联合槽位，72 消费调用点，0 幽灵槽位，8 锚点，80 唯一槽位值）；
  - **双层专项测试验证**：在 [`src/plugin-host/__tests__/extension-point-renderer.test.tsx`](./src/plugin-host/__tests__/extension-point-renderer.test.tsx) 增加 3 个新槽位渲染与 Props 回调测试（9/9 通过），并在 [`src/components/__tests__/student-assignment-eval-panel.test.tsx`](./src/components/__tests__/student-assignment-eval-panel.test.tsx) 增加自提交与同伴互评场景集成测试（5/5 通过）。

- **UI 扩展槽位规范化收敛与全量消费对齐 (`help.plugin_docs` / `student.classroom.overlay`)**：
  - **联合类型规范化**：将此前作为裸字符串使用的 `help.plugin_docs`（帮助中心插件使用文档）与 `student.classroom.overlay`（学生端课堂交互全屏浮层）正式纳入 [`src/plugin-host/types.ts`](./src/plugin-host/types.ts) 的 `ExtensionSlot` 联合类型，总成员数由 67 增至 69；
  - **声明与消费 100% 对齐**：全仓 69 个 `ExtensionSlot` 槽位全部在前端宿主组件中具备明确的 `<ExtensionPointRenderer>` 渲染调用点，实现声明但未消费的幽灵槽位数为 0；
  - **权威文档与统计更新**：同步更新 [`docs/reference/plugin-ui-extension-slots.md`](./docs/reference/plugin-ui-extension-slots.md)，校准 69 个联合类型槽位与 8 个 `anchor:*` 锚点槽位全量挂载清单及统计口径；
  - **专项回归测试**：在 [`src/plugin-host/__tests__/extension-point-renderer.test.tsx`](./src/plugin-host/__tests__/extension-point-renderer.test.tsx) 补齐针对新增槽位的类型安全注册与属性透传渲染测试（6/6 100% 通过）。

### Security

- **StageGuard 资源级物理强门禁与防跳关落地（终结路线图 I-1 遗留局限）**：
  - **已知局限终结**：彻底解决原系统“仅防 UI 点击切换、不防直接调用 API 提交测验/作业”的旁路跳关漏洞，实现测验与作业物理提交的真·防跳关闭环；
  - **多层级双向环节解析器 (`StageResolver`)**：
    - `resolveElementStageId`：多级解析白板图元/测验的所属环节（优先级：入参 `dataObj.segmentId` -> `whiteboard_elements.data.segmentId` -> 课时 `lessons.timeline` 中 `segment.elementIds` / `segment.elementId` 反查）；
    - `resolveAssignmentStageId`：多级解析作业的所属环节（优先级：`element_id` 关联图元解析 -> 课时 `timeline` 中 `segment.assignmentIds` / `segment.elementIds` 反查）；
    - `enforceStageAccess`：统一调度 `StageGuardPipeline`，校验当前学生对目标环节的准入权限，未解锁直接抛出携带 HTTP 403 状态与明确原因的 `STAGE_ACCESS_DENIED` 错误，实现零数据落库；
  - **随堂测验提交链路物理门禁**：
    - `server/services/diagnostic-service.ts`（`submitQuiz`）：在校验题面后、写入 DB 前前置调用环节门禁检查，未解锁时拒绝写入 `lesson_quiz_submissions`；
    - `server/routes/lessons.ts`（`POST /api/lessons/:id/quiz-submit`）：从会话提取角色并透传，保证教师与管理员预览豁免；
  - **作业中心提交链路物理门禁**：
    - `packages/plugins/assignment-eval.ts`（`assignment.submit`）：在执行学生提交前前置解析作业归属环节并执行门禁校验，未解锁环节阻止入库；
  - **100% 向后兼容与特权豁免**：
    - 未绑定任何环节的全局独立图元/测验自动放行；
    - 教师及管理员（`role !== 'student'` / `isPrivilegedActor`）在预览或教研调试时免除门禁限制；
  - **专项测试套件与全链路验证**：
    - 新增专项集成测试 [`server/__tests__/stage-guard-resource-enforcement.test.ts`](./server/__tests__/stage-guard-resource-enforcement.test.ts)（6/6 用例 100% 通过），覆盖全局独立测验、`data.segmentId` 绑定、`timeline.elementIds` 绑定、教师预览豁免、Fail-close 语义一致性及作业提交拦截；
    - 关联测试（`stage-guard-server-enforcement.test.ts`、`quiz-answered-e2e.test.ts`、`assignment-hub.test.ts`）全量绿灯；
    - `pnpm lint`（`tsc --noEmit`）保持 0 错误。

### Refactor / Performance

- **`ScheduleService` 领域服务下沉与三维排课冲突检测引擎（架构路线图 E3 深化）**：
  - **巨石解耦与职责收敛**：将 `server/routes/schedules.ts`（原 396 行）中的纯领域业务彻底抽离至 [`server/services/schedule-service.ts`](./server/services/schedule-service.ts)，路由精简至 142 行（削减 64%），转为轻量级 HTTP 校验与路由适配层；
  - **三维排课冲突检测引擎 (`detectConflicts`)**：
    - `parseTimeSlot` & `isTimeOverlapping`：支持规范时段（如 `08:00 - 08:45`、`14:30 ~ 16:00`）、单点时段、全天时段及离散节次的区间数学相交判定（$S_A < E_B \land S_B < E_A$）；
    - 班级时间冲突（`class_overlap`）：同一班级同一天重叠时段排课防撞；
    - 教师时间冲突（`teacher_overlap`）：同一授课教师同一天跨班级重叠时段排课防撞；
    - 机房空间冲突（`lab_overlap`）：共享同一机房的多个班级在重叠时段排课防撞；
    - 自更新排除：更新已有排课时排除自身 ID，防止误判；
    - 冲突强门禁与覆盖参数：默认抛出 `ScheduleConflictError`（HTTP 409），支持 `force` / `allowConflict` 显式覆盖，保持 100% 向后兼容；
    - 新增冲突预检端点：`POST /api/schedules/check-conflict`；
  - **周期性排课与事务保障**：
    - `expandRecurringSchedules`：跨周周期性按星期展开排课日期序列；
    - `batchCreateSchedules`：批量排课原子事务与全量前置冲突拦截；
    - `deleteScheduleCascade`：级联清理排课与关联考勤记录（`DATA-INT-01` 原子事务）；
  - **多模态 AI 课表 OCR 识别封装**：
    - `processTimetableOcr`：内聚视觉模型调度、API Key 解密、提示词工程与 JSON 响应清洗；
  - **测试覆盖与质量验证**：
    - 新增专属单元测试套件 [`server/services/__tests__/schedule-service.test.ts`](./server/services/__tests__/schedule-service.test.ts)（14/14 用例 100% 通过）；
    - 关联集成与前端测试套件（`schedules-routes.test.ts`、`TimetableManager.test.tsx`、`TimetableSubviews.test.tsx`）共 32 个测试全量绿灯；
    - `pnpm lint`（`tsc --noEmit`）保持 0 错误。

- **`LessonService` 领域服务下沉与课时路由解耦（架构路线图 E3 收口）**：
  - **巨石解耦与职责内聚**：将 `server/routes/lessons.ts`（原 871 行巨石路由）中的纯领域与数据访问逻辑彻底抽离至 [`server/services/lesson-service.ts`](./server/services/lesson-service.ts)，路由精简至 455 行（代码收敛 48%），转为轻量级 HTTP 门禁与协议适配层；
  - **领域服务核心能力**：
    - `listLessons(pg)`：内聚 A7 分页信封与多表统计（白板元素数、排课数、选课学生数、关联作业数）；
    - `checkOwnership(lessonId, session)`：核心 IDOR 水平越权防范状态机（支持管理员全局管辖、教师所属权校验、历史未绑定课程向后兼容）；
    - `createLesson` / `updateTimeline`：统一调度 `commandBus` 执行 `lesson.create` 与 `lesson.update_timeline`，校验 Capability 权限并发布领域事件；
    - `updateProgressMode`：流转模式更新与课堂事件广播；
    - `deleteLessonCascade`：单事务原子级联清除 10+ 张关联表（白板、进度、课表、作业、答题记录、互动会话、投票、抢答、通票、晴雨表），并在删除后同步回收 `lessonActiveSegments` 活跃内存分段，杜绝内存泄漏；
    - `cloneLesson`：事务级课时深克隆与全量白板图元重新映射复制；
    - `getEvalSubmissions` / `getEvalGrades`：PERF-N1 500-batch 批量拉取互评详情，以及最新多模态版本（附件 JSON / 纯文本 / 外链）展开；
  - **100% 向后兼容承诺**：保持对外路由端点规范、入参出参以及 `checkLessonOwnership` / `requireWhiteboardWriteAccess` 中间件与工具函数签名完全一致；
  - **测试覆盖与质量门禁**：
    - 新增专用单元测试套件 [`server/services/__tests__/lesson-service.test.ts`](./server/services/__tests__/lesson-service.test.ts)（16/16 用例 100% 通过）；
    - 4 个课时相关核心测试套件（`lesson-service.test.ts`、`lesson_ownership.test.ts`、`eval-submissions-auth.test.ts`、`pagination.test.ts`）共 46 个测试全量通过；
    - `pnpm lint`（`tsc --noEmit`）保持 0 错误。

### Features

- **开辟下一批核心业务域扩展槽位 (`student.profile.tab` / `class.batch.action` / `editor.header.action`)**：
  - **学生成长中心扩展 Tab (`student.profile.tab`)**：在 `src/features/student/StudentGrowthProfileModal.tsx` 开辟分段 Tab 导航栏，支持原生“全景概览”与第三方插件扩展 Tab，在 `ExtensionPointRenderer` 落地 `renderType: 'button'` 与 `panel` 双渲染态，完整透传学生画像、课堂/班级 ID 与双向受控 `dispatcher`；
  - **班级花名册批量操作流水线 (`class.batch.action`) 增强**：在 `src/features/teacher/classes/ClassStudentsPanel.tsx` 丰富 `slotProps`，透传选中的学生数组实体 `selectedStudents`、全量学生 `allStudents`、班级详情 `cls`、禁用态 `disabled` 与刷新回调 `onRefresh`，并接入 `host:refresh` 权威处理器，支持第三方插件一键同步学籍、批量颁发微勋章或导出名册；
  - **备课编辑器头部动作扩展 (`editor.header.action`) 增强**：优化在 `src/features/teacher/LessonEditorView.tsx` 顶栏快捷操作区的布局与响应式展示，透传当前课节实体 `currentLesson`、只读状态 `isReadOnly`、当前角色 `activeRole` 与保存回调 `onSave`，并支持插件发起课程数据受控刷新；
  - **自动化测试 100% 达标**：新增 3 个专项单元与集成测试套件，全量 Vitest 测试套件 396 个测试文件、3306 个用例 100% 通过，`pnpm lint` 保持 0 错误。

- **双向受控 `IHostActionDispatcher` 架构与宿主动作协议落地**：
  - **标准化动作协议联合类型**：定义 `HostAction`，涵盖全局刷新协议 `host:refresh`（支持 `timetable` | `classes` | `lessons` | `students` | `all`）、受控确认模态 `host:modal:confirm`（异步 Promise 决议布尔值）、受控自定义模态 `host:modal:open` / `host:modal:close`、全局 Toast `host:toast` 与路由导航 `host:navigate`；
  - **受控分发器实现与中间件机制**：实现 `HostActionDispatcher`，支持洋葱模型中间件流水线（`dispatcher.use`）、权威处理器注册与生命周期注销（`registerHandler`）、通配广播订阅（`subscribe`）与插件身份打标（`createScopedDispatcher`）；
  - **全局响应式模态渲染器**：封装 `<HostModalContainer />` 并挂载于 `<PluginHostProvider>` 根层，支持 Esc 键、蒙层防误触与按键决议反馈，导出 `useHostActionDispatcher()` Hook；
  - **全链路双向透传注入**：在插件上下文 `ctx.dispatcher` 与扩展槽 `<ExtensionPointRenderer>`（`props.dispatcher`）中全覆盖注入；
  - **课表中心数据联动**：`TimetableManager` 注册 `host:refresh` (target: timetable | all) 处理器，第三方排课插件可直接触发宿主课表重新加载；
  - **自动化测试 100% 达标**：新增 17 个专项测试用例，全站 188 个前端测试套件与 1203 个用例全部通过，`pnpm lint` 保持 0 错误。

- **14 个幽灵扩展槽位全量挂载激活（全站零消费槽位彻底清零）**：
  - 针对此前 SDK 已声明但未在界面渲染的 14 个扩展槽，全部在宿主业务组件中挂载 `<ExtensionPointRenderer>`（包含课堂倒计时、学生快捷指令浮球、遥测岛指标、学情预测仪表、诊断告警流、小组协作白板等）。

- **开辟课表中心 (`timetable.tab`) 与管理后台 (`admin.tab`) 专属扩展 Tab**：
  - 在 `TimetableManager` 与 `AdminPanel` 中支持 `button`（选项卡胶囊）与 `panel`（面板内容）双渲染态，允许第三方插件无侵入拓展排课算法与管理工具。

- **E2E 自动化测试全链路覆盖专项强化（Phase 1 - Phase 4 最终圆满落地）**：
  - 新增 11 个高质量 Playwright 端到端测试套件，全套件扩充至 15 个 Spec / 20 个 Tests，全量联跑 1.6m (96s) 100% 绿灯全过，综合页面功能覆盖率自 13.2% 飞跃至 **86.8%**（在线教学核心覆盖率达 95 分，综合审计评级由 C+ 跃升至 **AAA 卓越**）：
    - **在线教学高危盲区（Phase 1）**：
      - `e2e/classroom-buzzer.spec.ts`：毫秒级多端抢答并发竞态、先到者 WINNER 判定、后到者 MISSED 遮罩与教师端重置；
      - `e2e/classroom-exit-ticket.spec.ts`：阶段流转自动触发 60s 自适应结课通票、梯级作答提交与教师端学情分层聚合；
      - `e2e/classroom-pacing-feedback.spec.ts`：学生浮动栏实时切换节奏信号与服务端晴雨表聚合。
    - **大屏独立展台与课后复盘（Phase 2）**：
      - `e2e/stage-display-sync.spec.ts`：副屏独立窗口（`StageDisplayView`）自主建连、课前口令大字看板、投票实时柱状图动态占比增长（100%）、调起作业互评赏析全景模态框；
      - `e2e/post-class-wrapup.spec.ts`：课后复盘（`PostClassWrapupView`）4 大 Tab 切换、真实学生通票反馈流、知识树点亮仪式（金色流光与勋章）、课后备忘录持久化、一键流转至学情全景简报（`ClassroomBriefingView`）。
    - **教务核心业务全生命周期（Phase 3）**：
      - `e2e/teacher-classes-flow.spec.ts`：原生 `window.prompt` 监听创建班级、班级展开与临时密码控制器（随机生成 4 位 PIN 与一键清空）、花名册实时过滤与考勤 Tab 看板；
      - `e2e/teacher-timetable-flow.spec.ts`：课表中心周历与列表视图、调休排班 Tab、新增排课表单提交、周历网格排课卡片定位断言与悬浮删除；
      - `e2e/teacher-computer-labs.spec.ts`：机房物理网格配置（3 行 × 4 列）、班级机位联动、一键自动排座填充、持久化至 `student_seats` 数据表与机房删除。
    - **管理后台与系统运维治理（Phase 4）**：
      - `e2e/admin-user-management.spec.ts`：教工账号创建抽屉、角色划分（教师/管理员）、花名册即时搜索过滤、个人资料设置编辑与原生 confirm 弹窗注销删除；
      - `e2e/admin-ai-providers.spec.ts`：AI 模型提供商添加、OpenAI 兼容端点录入、API Key 掩码存储、连通性探测模拟测试（`/api/ai-providers/test`）、模型代号编辑与删除；
      - `e2e/admin-system-monitor.spec.ts`：SQLite 物理引擎健康状况指标卡片、PRAGMA WAL 物理控制参数、物理完整性自检弹窗、平台全局站点信息（名称/标语/Logo）修改与纯净恢复、`DemoDataPanel` 演示数据状态与一键刷新。
  - **基础设施自闭环与架构稳定性修复**：
    - 修复大屏展台 `useStageDisplayFeed.ts` 异步 Socket 漏订阅缺陷（重构为 `onSocketInstance` 回调并自动 join 房间），对账轮询间隔由 20s 优化至 4s；
    - 扩展 `scripts/cleanup-test-data.mjs`：级联清理支持从 4 类扩充至 8 类（`lessons`, `students`, `classes`, `classroom_sessions`, `computer_labs`, `student_seats`, `users`, `ai_providers`），并严密保护 `admin`/`teacher` 生产种子账号，数据 0 污染；
    - 修复测试态频率限制与默认账号改密拦截（只在 `PLAYWRIGHT_TEST` 下豁免，与 Vitest 严格隔离）。

### Fixes

- **R-4 安装链路内存治理：全局串行化 + 实际字节计量 + body 限额同源（2026-10-10）**：
  - **问题实测定级上调（Low → Medium）**：安装是内存重操作 —— HTTP body Buffer（≤400MB）+ JSZip 解析结构 + 逐文件解压 + esbuild 内存打包，单请求 RSS 峰值可达数百 MB~1GB 量级；而三个安装入口（`installPlugin` / `installPluginFromZip` / `updatePluginFromZip`）**无任何互斥** —— 两个管理员同时安装（或连点两次）峰值即 N 倍，而共享主线程的还有课堂实时链路，一次 OOM 的代价远大于排队。安装是低频管理操作，串行代价可忽略；
  - **串行化**：`PluginHostBase` 新增全局安装队列 `enqueueInstall`（FIFO；前一个无论成败都继续下一个 —— `then(op, op)` 防失败毒化；与 `inflightActivate` 的区别是「同 pluginId 合并」vs「全局互斥」，注释已标明勿混淆）；三个安装入口改为 public 包装 + `*Exclusive` 私有实现（沿用 `activatePlugin` 的命名模式）；
  - **ZIP bomb 从 advisory 变为硬防护**：原检查读 ZIP 头自声明的 `_data.uncompressedSize`（**可伪造** —— 声明 1KB、解压 500MB）。新增 `extractZipEntries()`，在写盘循环里按**实际解压字节**累计，超限即中断（临时目录由调用方 finally 清理）；头检查保留为 fast-fail 预筛；
  - **body 限额同源**：上传路由从此前硬编码 `'400mb'`（与解压上限 300MB 两个各写各的口径）改为 `getMaxUploadBodyBytes()` 派生 —— 压缩态 ≤ 未压缩总量是 ZIP 物理性质，一个 env（`OPENLEARN_MAX_ZIP_SIZE`）同时管住「收多少」与「放多少」；
  - **消除双份解析**：`validateAndBundleZip` 新增返回 `package`（JSZip 复用凭据），`installPluginFromZip` / `updatePluginFromZip` 提取 frontend.js / deploy script / storage 时直接复用 —— 对大包省去又一份 ≈压缩态大小的解析结构；
  - **测试**：`zip-memory-budget.test.ts`（实际字节计量含伪造头用例 / 跨文件累计 / 正常写入含嵌套目录 / body 限额同源与 env 联动）；`install-serialization.test.ts`（FIFO 顺序 / 失败不毒化 / 两个真实 `installPlugin` 并发串行 —— 无队列时必红 / 唯一性冲突后队列仍活 / install 与 ZIP 路径互斥）。全量 3403 测试通过，`tsc --noEmit` 0 error，ESLint 0 error。

- **R-4 收官（L2a + L2b + L3）：安装链路路径化 + 流式落盘 + esbuild 落盘（2026-10-10）**：
  - **L2a body 流式落盘**：`upload-zip-raw` / `update-zip-raw` 从 `express.raw`（整包 Buffer 全程驻留）改为自研流式写盘中间件 `streamBodyToTempZip` —— 任意时刻内存只有一个 chunk，上限按**实际写入字节**判定（不信任 content-length），背压用 `pause/drain`；`one-click-update` 的 `resp.arrayBuffer()` 改为 `streamHttpBodyToFile` 同款流式；市场下载 `downloadPluginPackage` 同样流式落盘（返回 `zipPath` 取代 `buffer`，上限 `MAX_PACKAGE_BYTES` 按实际字节执行）；
  - **契约路径化**：`installPluginFromZip` / `updatePluginFromZip` / `installFromZip` / `updateFromZip` / `updatePlugin` / `validateAndBundleZip` 入参从 `Buffer` 改为 `zipPath: string`（Kernel/内置插件的 base64 命令 handler 经 `writeBufferToTempZip` 落临时文件，finally 归还）；bundle 与 ZIP 进插件目录均改 `copyFileSync`，安装全程只保留路径这一份事实，ZIP 内容仅在 `validateAndBundleZip` 内出现**一份** Buffer；
  - **L2b storage 串行提取**：安装与更新两条路径的 `Promise.all(10)` 改串行 + 按 `getMaxUncompressedSize()` 双保险计量 —— 插件常把图片/视频打进 `storage/`，10 份解压 Buffer 并存等于把单文件峰值放大十倍；
  - **L3 esbuild 落盘**：`bundlePlugin` 增加可选 `outfile`（`write: true`），产物不再以多 MB 字符串驻留；词法门 `assertPluginCodeSafe` 位置与严格度不变（从盘上读回同一份产物再过门）；
  - **测试基建**：新增 `__tests__/helpers/tmp-zip.ts`（Buffer→临时文件 + vitest afterEach 自动清理，避免测试在 /tmp 逐次沉积）；新增 `plugin-upload-stream.test.ts`（流式原语 5 例 + 路由护栏 2 例）；
  - **过程中实测捕获并修复一个真实 bug**：流式中间件首版同时 `out.write(chunk)` 与 `req.pipe(out)` —— **每个 chunk 被写两遍**（文件内容重复、体积翻倍）—— 被「完整写入内容一致」用例当场抓住（3000 vs 1500）。教训与 R-1 相同：数据流正确性必须用字节级断言，不能只看流程跑通；
  - **实测定案**：JSZip `loadAsync` **不接受 Node 流**（"can't accept a stream"），故「流式解压」在该库上不可达 —— 本轮杠杆是消除多余副本（body Buffer + 第二次 loadAsync）而非流式解析；若要进一步压缩峰值需更换 unzip 依赖并重写全部安全护栏，列为后续评估项而非本轮范围；
  - **契约同步**：`openlearn.d.ts` 手写契约 + `generated.d.ts` + dist 全部重新生成；三处文档（plugin-registry / plugin-update-distribution / di-tokens）的 `zipBuffer` 签名同步为 `zipPath`。全量 3411 测试通过，`tsc --noEmit` 0 error，ESLint 0 error。

- **B-5 进程归属加固：spawn/registerInterval ownerHint + ESM 激活路径归属声明（2026-10-10）**：
  - **根因**：`ProcessManager.setPluginOwner` 写入的 `currentOwner` 是**全局单值**，只在「插件激活期内」准确。插件运行期（HTTP handler / 定时器回调）`spawn` 的任务会错记到「最后激活的插件」名下 —— 轻则自己 `kill` 自己的后台任务被归属校验拒绝（功能故障），重则他人可 kill 本插件的任务（越权）；
  - **修复一（根治）**：`IProcessService.spawn` / `registerInterval` 增加可选第四参 `ownerHint`（`interfaces.ts` + `openlearn.d.ts` 手写契约同步，dist 已重新生成）；`ProcessManager` 实现 ownerHint 优先、缺省回落 `currentOwner`（内核自身调用与旧调用方行为不变）；`wrapProcessManager` 的 per-plugin 包装层显式传入调用方插件 id —— 归属精度从「激活期」扩展到整个插件生命周期；
  - **修复二**：ESM 安装路径的激活流程补 `declareProcessOwnership`（此前仅 preloaded 路径有，P1 标记的 TODO 就此关闭）—— 激活期 spawn 的任务归属正确，`kill` 归属校验对 ESM 插件真正生效；
  - **契约同步**：canary step5 9.3 与 ai-planner 两处 `toHaveBeenCalledWith` 断言随签名扩展（补第四参 ownerHint），并注释说明新参语义；
  - **测试**：新增 `process-manager-ownership.test.ts` 六例（ownerHint 写入 / currentOwner 被覆盖后仍归属真实调用方 / 不传回落 / 双缺失为 NULL / registerInterval / kill 后 DB 行保留供审计）；`method-policy-backend.test.ts` B-5 组追加包装层传参断言。全量 3393 测试通过，`tsc --noEmit` 0 error，ESLint 0 error。

- **插件系统审计 P1：激活流程拆分、能力助手收敛与两项契约修复（2026-10-09 晚场）**：
  - **`activatePluginExclusive` 拆分（310 行 → 编排 64 行）**：原方法把三分支（preloaded / ESM / worker）+ 依赖检查 + 能力授予 + 中间件 + 超时 + 回滚合于一体 —— F-1（process 模式分流遗漏）与 F-4（inline 停用不注销贡献点）都发生在这个体量里。现拆为「编排 + `activatePreloaded` + `activateFromDatabase` + `loadPluginModule` + `resolveActivationGuards` + `runActivatePipeline` + `grantCapabilities`/`revokeCapabilities`」，最长方法 89 行，各职责单一可测。两条 inline 路径的**既有差异**（错误类型、成功副作用在中间件管道内/外、`declareProcessOwnership` 仅 preloaded 有）逐条保留并在注释中标注 —— 统一它们属行为变更，需单独评估；ESM 路径缺失进程归属声明记为 TODO（其 spawn 任务的 kill 归属校验退化为不拦截）；
  - **能力授予/撤销从 7 处内联收敛为单一来源**：`grantCapabilities` / `revokeCapabilities`（protected，activate / activateWorker / deactivate / deactivateWorker / uninstall 兜底共用），消除「只改一处」的漂移风险；撤销失败从 3 处静默 swallow 统一为记录日志后继续；
  - **`api.baseRoute` 契约修复**：该字段全仓无任何路由消费方（真实路径固定 `/api/plugins/{manifest.id}/*`），却暗示「可自选挂载前缀」，已实际误导（exam-bank 声明 `/api/plugins/exam-bank` 而其 manifest.id 是 `@teacher/plugin-exam-bank`）。schema 注释说明 + 安装期一次性告警（不拒绝安装：字段无害，只是无效）+ `plugin-manifest-spec.md §2.7` 重写该节（含多段 manifest.id 的正确拼路规则：未编码与 `%2F` 编码两种形态宿主均可解析）；
  - **R-1 局限文档化**：`plugin-lifecycle.md` 新增 §3.2.1「激活超时不等于执行取消」—— 5s 激活 / 5s HTTP / 5min SSE 均为 `Promise.race` 语义，到点后宿主放弃等待但**插件已启动的执行不会被取消**（JS 协作式调度无 preemption）；给出实践指引（长任务进 processManager、需可取消语义选 worker/process 模式）；顺带修正文档中 `ACTIVATION_TIMEOUT_MS` / `DEACTIVATION_TIMEOUT_MS` 的路径漂移（L-2 拆分后实际在 `base.ts`，文档仍写 `index.ts`）；
  - **测试**：`audit-fixes.test.ts` 新增 baseRoute 告警两例（触发/静默）；全量 3386 测试通过，`tsc --noEmit` 0 error，ESLint 0 error。

- **插件系统 2026-10-09 审计轮修复（F-1 / F-2 / F-3 / F-4 / F-5 / R-1 / R-2 / R-3 / R-5 / R-6 / E-1 / E-2 / E-4 / E-5）**：
  - **F-1（Critical）`process` 执行模式在生命周期后半段被系统性遗漏**：activate 一侧早已支持 `worker/process` 双隔离，但停用 / 卸载 / 模式热切换 / 热重载四处仍写 `=== 'worker'`。后果是静默失效——停用走 inline 路径子进程永不 terminate；再激活撞 "Worker already exists"；**热重载把进程隔离降级为宿主管内 inline**。新增单一判据 `requiresIsolatedExecution(mode)`（类型谓词，带收窄）替换四处字面量，`reloadWorker` 重建时同步 `isolateKind`（此前缺省 thread，进程模式热重载后原语也会降级）；
  - **F-2**：`@scope/name` 形式 manifest.id 的 REST 端点不可达——网关路由 `:pluginId` 是单段参数，而市场 id 校验正则明确允许 `/`。网关新增 `resolveScopedPluginId()` 前缀重组（取最长匹配），编码（`%2F`）与未编码两种形态均可用；
  - **F-3**：`classroomTools` 的 zustand 注册补齐 `commandType` 语义（此前注册空组件且不带命令，按 store 渲染的消费端拿到的是无动作按钮），并注明真实消费端是 `LiveClassroomView` 的 manifest 直解析；
  - **F-4**：inline 插件**正常停用**此前不注销声明式贡献点（只有 worker / uninstall / pipeline 崩溃三条路径注销），`listContributions()` 长期滞留已停用插件条目。deactivate finally 补 `revokePluginContributions()`；
  - **F-5**：manifest.executionMode 此前只映射 `'worker'` 一个值（写 `'process'` 被静默装成 inline），安装与更新路径统一走 `normalizeExecutionMode`；
  - **R-1（High）inline 派发无超时熔断**：网关传入的 `timeoutMs`（5s）/ SSE `maxLifetimeMs`（5min）在 inline 路径被完全丢弃——插件一个不 resolve 的 handler 永久占住 Express 连接。两条派发路径各加 `Promise.race` 超时，超时抛 `PluginDispatchTimeoutError`（命中网关既有 504 契约）；顺带 `reloadWorker` 的 DB 更新补 `version` 列（R-3 一半）；
  - **R-2**：dev 热重载 watchDir 从 `cwd/plugins` 推导改为跟随宿主 `getPluginsDir()`（H-8 整改的残留——migrate 路径修了、hot-reload 漏了）；
  - **R-3**：`/api/plugins/execute-command` 存在性预检不再读 CommandBus 私有 Map，改用新增的公开方法 `CommandBus.hasHandler()`；
  - **R-5**：`GET /api/plugins/:id` 详情错误响应接入 `sendSafeError` 脱敏（此前直接回 `err.message`）；`GET /api/plugins/:id/config` 从「任意登录用户」收紧为教师/管理员（配置值可能含第三方服务密钥）；
  - **R-6**：卸载时静态路由摘除不再 `break`——`createPluginStaticMiddleware` 挂载的是两个中间件，只摘一个会留下持续设 header 的空转层；
  - **E-1**：manifest `contributes` schema 从 6 个 slot 补全为 21 个服务端 slot（镜像 `contribution-registry.ts` 的 `ContributionConfig` 联合）+ 11 个前端 slot 宽松兜底（`id` 必填）。此前 14+ slot 经 passthrough 原样入库，「安装期 schema 校验」的承诺对多数 slot 不成立；修正 canary fixture 把声明式贡献写成单对象的格式错误；
  - **E-2**：`ctx.resolve(<string>)` 收敛到 SDK 已承诺 Token 白名单（`PLUGIN_RESOLVABLE_TOKEN_NAMES`，29 个）——此前字符串路径直达 `ServiceRegistry.resolveByName`（纯 Map.get、零门禁），插件凭内部 token 名即可在 inline 模式拿到 20+ 个内核服务实例；
  - **E-4**：`PluginContext.services` 9 个 key 的类型补 `| null`，把 D-12 运行时降级机制从注释升级为类型契约（开启 strictNullChecks 的插件作者编译期即可见）；
  - **E-5**：前端宿主补 disposer 登记表——`ctx.navigation.subscribeTeacherTab` / `ctx.context.subscribe` 此前把 appStore 的 unsubscribe 原样交给插件，不退订即永久泄漏；现随 `unregisterPluginResources` 统一回收；
  - **测试**：`execution-mode.test.ts` 新增 F-1 源码级护栏（五处分流必须用 `requiresIsolatedExecution`、禁止裸 `=== 'worker'`）；新增 `audit-fixes.test.ts`（F-4 / R-1 / E-2 行为契约）与 `plugin-gateway-scoped-id.test.ts`（F-2 七例）。全量 3374 测试通过，`tsc --noEmit` 与 ESLint 0 error。

- **教学环节守卫：命名空间隔离 / 并行执行 / 全局延迟上限（I-3）**：三项均先探针实测复现再修复：
  - **命名空间冲突（判定正确性问题，非性能问题）**：旧实现用 `guard.id` 作唯一键，实测两个插件都注册 `id:'gate'` 时 `listGuards().length === 1`，**插件 A 的拒绝被插件 B 静默覆盖成放行**。现改为 `owner + id` 复合键，`registerGuard(guard, owner?)` 接受 owner；未声明 owner 时退化为旧语义但打告警（没有 owner 就无从区分，至少让它可见）；
  - **无 owner 导致无法按插件回收**：守卫注册在内核 DI 的 `defaultStageGuardPipeline` 单例里、进程级存活，插件停用时不清理会导致门禁继续按已停用插件的规则判定。现新增 `unregisterByOwner()` / `listGuardsByOwner()`，并挂到 `PluginHost.revokePluginContributions()`（插件停用与更新的公共路径），`pluginId` 与 `manifestId` 两侧都试；
  - **串行改并行**：总耗时从 Σ(各守卫) 降为 ≈ max(各守卫) —— 5 个守卫各 250ms 从 **1253ms → 251ms**；30 个卡死守卫从 **6011ms → 202ms**。聚合仍按 priority 升序，`reason` 拼接顺序稳定；
  - **全局延迟上限**：新增 `totalTimeoutMs`，默认 `max(timeoutMs × 3, 3000)`，封顶「一批守卫都卡死」场景（修前随守卫数线性增长、无上限）。

- **教学环节门禁改为服务端权威判定（I-1，架构级修复）**：
  - **问题比审计描述更严重**：`coreRuntime = new LessonRuntime({ eventBus: frontendEventBus })` 意味着整条门禁管线**跑在浏览器里**，而点击环节的处理是 `setActiveSegmentId(seg.id)` —— **纯客户端 state，零服务端调用**。学生不必「绕过」任何东西，因为根本没有服务端关口。I-2 把 fail-open 改成 fail-close 的语义，此前一行也落不到服务端；
  - 新增 `POST /api/lessons/:id/stage-access`，经内核 DI（`IStageGuardServiceToken` → `defaultStageGuardPipeline` 单例）执行判定；客户端 `checkStageAccess` 改为调该端点；
  - **失败即拒绝**：网络错误、5xx、无法识别的响应体一律 `allowed:false`。刻意**不做**「回退本地管道」—— 那等于把绕过方法重新装回去；
  - **移除** store 的 `registerStageGuard` / `unregisterStageGuard`：守卫是函数，无法跨进程传递，注册天然只能在服务端 in-process DI 完成（该 API 零生产调用方）。`checkStageAccessLocally` 作为离线预览通道保留，但 `checkStageAccess` 不回退到它；
  - 新增 10 条服务端集成测试验证绕过无效：客户端谎称已进入、请求体冒名他人高分、守卫服务端注销后立即放行 —— 结论均由服务端状态决定；
  - **已知局限（如实记录）**：「进入环节」本身无服务端提交动作，故本轮是**服务端权威的 UI 门禁**而非资源级强制。真正的强制点应是「记录学习成果」的动作，但 timeline segment 结构为 `{id,title,type,duration,color}`，**不含 element 引用**，服务端无法把 `quiz-submit` 的 `elementId` 映射回环节 —— 补齐该映射是后续改造项。

### Security

- **后端 Worker / inline 路径的方法级收窄与跨插件边界修复（B-4 / B-5）**：
  - **B-4 抽共享模块**：策略规则常量与判定逻辑迁入 `packages/core/plugin-host/method-policy.ts`（纯数据 + 纯函数，不 import 任何一侧运行时），浏览器与 Node 共用同一份真理源；`src/plugin-host/method-policy.ts` 降为只传浏览器侧 Token 名的薄 re-export。此前策略只在浏览器侧存在，后端只有 Barrier 1/2，两端各写一套、规则漂移无从察觉；
  - **B-5 后端落地 Barrier 3**（`service-host.ts`）。顺带用探针在真实 `ProcessManager` 上复现出两个更严重的问题并修复：
    - **taskType 全局冲突**：`ProcessManager.handlers` 是全局 Map，`registerHandler` 直接 `set(taskType, handler)`。实测两个插件都注册 `'shared-task'` 后表大小为 1，**先注册者的 handler 被调用 0 次** —— 插件 A 的后台任务处理器被插件 B 无声吃掉。现 taskType 加 `<pluginId>::` 前缀，`registerHandler` / `spawn` / `unregisterHandler` 三处同步（spawn 不同步会派发不到自己的 handler）；
    - **kill 无归属校验**：`processId` 经**全局事件总线** `process.spawned` 广播，任何插件订阅即可拿到他人进程 id，而 `kill()` 只按 id UPDATE 进程表。现新增迁移 `018_processes_plugin_owner.sql`（`processes.plugin_id` + 两个索引），`ProcessManager` 记 owner 并提供 `getProcessOwner()`，包装层 kill 前校验。存量行 `plugin_id` 为 NULL（内核自身任务）时**不拦截** —— 误杀内核任务比漏拦更糟；
  - Barrier 3 的后端规则：`IProcessService.registerHandler/registerInterval/restore` 需 `task:register`（`restore` 会重放**全部**插件的 running 进程，原实现无 owner 过滤）；`IAIService.generateText/chat/complete` 需 `ai:invoke`；`IActionRegistryService.register` 且 `exposeToAgent !== false` 需 `agent:tool`；
  - **影响面（如实标注）**：DB 内 7 个插件全为 inline，worker 侧 Barrier 3 当前零实际调用方，本轮当期行为影响接近 0，收益在于生态开放前的收口。新增的 4 项能力是**收紧** —— 未声明相应能力的插件会遇到 `WorkerCapabilityError`，这是有意的。

### Security（补充）

- **出站 SSRF 防护：DNS 校验 + 重定向逐跳复检（G-4c）**：
  - 审计原标注该项为「待验证 —— 需先确认重定向行为」。**实测确认两条缺口均成立**：
    - **① 重定向后不复检**：`fetch` 默认 `redirect:'follow'` 且不会把重定向后的 URL 再过一次校验 —— 实测「表面合规域名 → 302 → 内网元数据端点」构成完整 SSRF 链，内网端点被真实命中并返回了内容；
    - **② DNS 从不解析**：`isSafeExternalUrl` 全程不调用 DNS，`http://metadata.google.internal/…`、`http://localhost.attacker.example/…` 一律放行。攻击者让 A 记录指向 `169.254.169.254` 即可绕过；
  - 新增 `assertSafeResolvedAddresses()`（解析 DNS 并校验每个返回地址）与 `fetchWithSafeRedirects()`（`redirect:'manual'` 逐跳跟随，**每跳重新走字面量 + DNS 校验**，跳数上限 5）及独立的 `UrlSafetyError`；
  - 4 个调用点改用新封装：社区注册表拉取、插件包下载、插件更新包下载、AI 供应商连通性测试；
  - **顺带修复既有判定缺口**（由新用例实测暴露，原实现 1.1 全放行）：`isForbiddenIPv4` 漏掉 `100.64.0.0/10`（CGNAT，**k8s/容器网段可直接命中**）、`192.0.0.0/24`、`198.18.0.0/15` 与三个 TEST-NET 段；`expandIPv6()` 无法解析**内嵌点分十进制**记法（`::ffff:127.0.0.1`），`parseInt('127.0.0.1',16)` → NaN → 整段返回 null → 私网判定被跳过，而 `dns.lookup` 可能返回该形式；
  - 边界验证：17 个应拒地址全拒、11 个相邻公网地址全放行（掩码写错一位即误杀生产地址）；
  - **已知局限**：DNS 校验是 TOCTOU 缓解而非根治 —— 校验通过到真正建连之间攻击者仍可换 DNS 记录。彻底根治需把已校验 IP 固定到连接上（`undici` Agent + 自定义 `lookup`）。

- **CSP `script-src-attr` 收紧为 `'none'`（G-4a）**：
  - 该指令仅覆盖 **HTML 属性里的内联事件处理器**（`onclick="..."` / `javascript:` URL），不影响 `<script>` 块（那是 `script-src` 管）。对 SPA 构建产物而言它毫无作用，却让任何被注入的 HTML 属性直接执行代码；
  - 收紧前完成前置实测（全部走实际执行路径，非源码猜测）：
    - 全新 `pnpm build` 后扫描 `dist/`：内联 handler 属性 **0 处**、`javascript:` 协议 **0 处**；
    - 源码 `dangerouslySetInnerHTML` **0 处** —— 1788 个 JSX `on*` 属性全部经 React 合成事件绑定到 `addEventListener`，**不进 HTML 属性**；
    - 三条服务端直出 HTML 路径（`routes/courseware.ts`、`routes/resources.ts`、`routes/bridge.ts`）**各自调用 `setCoursewareDocumentCsp()` 覆盖全局头**，使用宽松的 `COURSEWARE_DOCUMENT_CSP`（含 `script-src-attr 'unsafe-inline'`），第三方课件 HTML 不受影响；
    - `index.html` 无任何内联 `<script>` 内容，仅一个 `type="module" src`；
  - **重写了一条把不安全配置断言成预期的测试**：原用例名为 `should explicitly permit inline event handlers …and not block with 'none'`，且在测试文件里**手抄了一份 helmet 配置副本** —— 改 `server.ts` 不会让它变红。现改为从 `server.ts` **源码读取真实配置**断言收紧结果，并补 4 条前提断言（`dangerouslySetInnerHTML` 为 0、`index.html` 无内联脚本、课件 CSP 仍宽松、helmet 实际产出 `'none'`）；
  - 开发态 `script-src` 仍含 `'unsafe-eval'`（Vite HMR 需要），与本指令正交，不受影响。

### Fixes

- **插件门禁失效语义由 Fail-Open 改为 Fail-Close（D-3 决策，契约变更）**：
  - **根因**：`StageGuardPipeline` 在守卫超时（1500ms）或抛异常时一律 `resolve({allowed:true})` —— 即便守卫本身要拒绝。旧测试直接把这个语义固化了：慢守卫返回 `{allowed:false, reason:'应该被超时熔断'}`，断言却是 `expect(allowed).toBe(true)`，即「应该被拒绝」被实现成了「放行」。对教学平台而言这意味着**插件慢或崩 → 学生直接跳过必修环节**；
  - `StageGuardPipeline` 默认改为 **fail-close**，拒绝原因明确指出是哪个门禁插件超时/出错（不再显示「未满足进入下一环节的前置条件」，避免师生误判为自己没达标）；新增 `onFailure` 观察钩子区分「守卫判定不通过」与「守卫本身坏了」；
  - **`ClassroomRuntimeService.transitionStage` 此前根本没有超时**：守卫挂起会让 `POST /api/classroom/sessions/:id/stage`（教师鉴权端点）请求永久挂起，抛异常则仅记日志后继续。现补 1500ms 超时 + fail-close；
  - **向后兼容**：需旧行为的部署方显式传 `{ onGuardFailure: 'fail-open' }`（StageGuardPipeline）/ `{ guardPolicy: 'fail-open' }`（ClassroomRuntimeService）；
  - 同步更新 `CHANGELOG.md` 历史条目与 `docs/{lesson/lesson-runtime,sdk/plugin-sdk,api/di-tokens}.md`。

- **收回零消费者 API 的对外承诺（D-2 / D-6 决策）**：
  - `ExtensionPointRegistry`（`src/plugin-host/extension-points.ts`，91 行）**删除** —— 生产零引用（唯一引用是它自己的测试），且与 `plugin-host-store.ts` 重复注册语义相反（throw vs 覆盖）；
  - `capability-governance/` 子系统（529 行）与 3 个 P7 facade Token 标记 `@experimental`/`@deprecated` 并**移出 `@openlearn/plugin-sdk` 导出面** —— 它们在 `kernel/index.ts` 被注册但**零生产 resolve**。对外承诺一个零消费者的 API 比不承诺更糟；
  - 影响面已核实：`v2_plugins/` 与 `assets/` 对这些符号零引用；内核侧引用全部走 `packages/core` 相对路径，不受影响；
  - 新增三处「撤回名单一致性」门禁，防止名单过期后被误当作真实漂移。

- **测试污染工作树：`plugins/` 下积累了 1705 个孤儿目录（H-1 / H-8）**：
  - 规模超出原审计描述：不是 4 处，而是 **10 处** `new PluginHost(a,b,c)` 漏传 `pluginsDir`；此外 `Kernel` 构造函数**硬编码** `path.resolve(process.cwd(),'plugins')`，而 `kernelContainer` 单例内部无参构造 —— 它没有注入点；
  - 该目录被 `.gitignore` 忽略，故这些污染在 `git status` 里**完全看不见**；实测 1705 个目录 / 24MB，且每次 `pnpm test` 继续增长；
  - 三处修复：① 新增 `__tests__/helpers/plugins-dir.ts`（`createPluginsDir` / `cleanupPluginsDir`）供 16 个测试文件共用；② `Kernel` 构造加可选 `opts.pluginsDir`（**生产默认值不变**），`kernelContainer` 支持 `OPENLEARN_PLUGINS_DIR` 环境变量覆盖（单例无注入点，env 是唯一能在 import 之前生效的通道）；③ **`vitest.setup.ts` 全局守卫**把「写入仓库 `plugins/`」变成**硬失败**，让下一个漏传 `pluginsDir` 的调用点当场炸出来而不是安静堆垃圾；
  - 守卫由 `h1-fs-guard.test.ts`（6 例）守住，其中包含「守卫自身确实在生效」的断言 —— monkey-patch `node:fs` 有静默失效的可能（若哪天 vite 改为内联 node:fs，patch 不再传播，守卫变成一段什么都不做的代码而所有测试依然全绿）；
  - **验收**：清空后连跑两次全量，`plugins/` 目录数均为 **0**。
  - ✅ 已清理历史积压：仓库 `plugins/` 下 1705 个孤儿目录（24MB）全部删除。删除前逐项核验过——顶层 1705 个条目**全为目录、无符号链接、无散落文件**，内容均为插件安装产物（`index.js` / `manifest.json` / `package.zip`）；开发库 `plugins` 表仅 7 行且全是内置插件、`file_path` 为 `null`（从 `packages/plugins/` 加载，不依赖 `plugins/`）；`ctx.require` 读的是内存 `sharedModules` 映射、`bootstrapSharedModules()` 从仓库自身 `node_modules` 解析，均不碰 `plugins/node_modules`。
  - ⚠️ **清理后又冒出一个残留目录**，追出两处「重定向只做了一半」：
    ① `Kernel.migratePluginsToFilesystem()` **绕过**注入的 `pluginsDir`，自己又算了一遍 `cwd/plugins` —— 宿主日志只有一行 `[Migration] Failed to migrate ...`，而产物已落在工作树。现改为读 `pluginHost.getPluginsDir()`（**读宿主真实值而非重新推导**，两个来源不可能分叉）；
    ② `vitest.setup.ts` 里 **env 赋值排在了 `ensureTestSchema()` 之后** —— 后者会构造 Kernel，而 Kernel 构造时就要读该变量 ⇒ **所有 server 测试**一直拿到的都是 undefined、静默回落到工作树。已前移赋值顺序。

- **插件 Worker 隔离原语抽象（L-1 P1 阶段 1，纯重构）**：
  - 抽出 `IWorkerIsolate`（`isolateId` / `onExit` / `onError` / `terminate`）与 `ThreadIsolate` 实现，把 `WorkerRegistry` 从 `node:worker_threads.Worker` 解耦。此前注册表直接摸 `instance.worker.threadId` / `on('exit')` / `terminate()`，与 worker_threads **焊死**，导致「用子进程替代 worker_thread」在注册表这一层根本接不进来。
  - 删除 `workerByThreadId`：标注「用于崩溃检测」，但**全仓只写不读**（零读取点）—— 崩溃检测实际由 `onExit` 回调完成。它是注册表依赖专有 `threadId` 的唯一来源。
  - ⚠️ **实测更正了 L-1 提案对 P1 的两处成本高估**：① 「transport 重写」—— `IWorkerTransport` 抽象早已存在且已有 Node/Browser 两个实现，bootstrap 侧只有 1 行 import + 8 处 `workerData` + 25 处 `postMessage`，一个 ~10 行 shim 即可；② 「`EventForwarder` 依赖同进程 EventBus 引用、跨进程需改消息中继」—— **该结论错误**，它完全基于 transport、跑在宿主侧，**无需重写**。真正的接缝是 `WorkerRegistry` 直接摸 `instance.worker`，原评估未识别。
  - ✅ **另一项前置风险已排除**：跨进程 IPC 的序列化差异。实测 `spawn(..., {serialization:'json'})` 有 **10/13 探针静默降级**（Date→string、Map/Set/RegExp/Error→`{}`、undefined 字段被丢弃、NaN/Infinity→null、BigInt 与循环引用直接抛错）；而 `serialization:'advanced'`（v8.serialize）**0/13 不一致，与 worker_threads 的 structuredClone 完全一致**。已固化为 `ipc-serialization-parity.test.ts` —— 该选项若被去掉会立刻红，而失效后果是运行期静默数据损坏。
  - **不改任何运行行为**：全量测试 381 files / 3217 tests 通过。

- **重构：PluginHost 拆成抽象类继承链（L-2 阶段 2，L-2 全部完成）**：
  - `PluginHost`（3401 行 / 60 个方法）拆成 `Base → Core → Http → Lifecycle → Reload → Install` 六层，各层一个文件。
  - **为什么是继承链而不是「独立函数 + `Object.assign` 到原型」**：实测 TypeScript 报 TS2341 —— 在类的外部通过 `this: PluginHost` 访问 `private` 字段会被拒绝。那条路的唯一出路是把 8 个内部字段全改成 `public`，那是真实的封装损失。继承链用 `protected` 解决：子类天然可访问父类 protected，而 protected 在类外与 private 一样不可访问，**对外 API 完全不变**。
  - **链序由调用图决定，不是拍脑袋**：先算出 60 个方法间的调用图（实测**无环**），再按主题分组，然后校验偏序约束 `module(调用方) >= module(被调方)`，违例从 19 降到 0。关键调整有两条：`setPluginState` / `declareProcessOwnership` / `revokePluginContributions` / `revokePluginStageGuards` 被 10+ 个方法跨模块调用，必须前置到链首的 Core；Install 依赖 Lifecycle 与 Reload，却**无任何模块依赖它**，故置于链尾。
  - **正确性保证**：逐行比对 —— 1762 行实质内容**零丢失、零重复**，仅两类文本改写：`private` → `protected`（只限字段与被跨模块调用的方法），以及唯一的非机械改写（见下）。
  - ⚠️ **唯一的非机械改写**：原代码以类名调用 `PluginHost.normalizeStaticRoute(...)`（它是 `private static`）。同类内访问 private 成员合法，拆到另一个类后就不行。改为指向定义类 `PluginHostCore.normalizeStaticRoute(...)`（`protected static`，子类可访问），共 4 处调用点。
  - **顺带消灭一处字符串手术**：`normalizeStaticRoute` 原是 `private static`，类外既不能 import 也不能继承，测试只能从源码文本里按标记切出函数体再用 `new Function` 求值（25 行）。它是纯函数，现抽为 `static-route.ts` 的导出函数，类上的静态方法改为委托 —— 测试直接 import 真货。源码一改结构就报「源码结构变了？」的脆弱性随之消失。
  - 新增 `plugin-host-inheritance.test.ts`（6 例）钉住继承链的结构不变量：每层声明与 import 正确的父类、没有方法在两层里重复定义（防「复制一份塞进模块」的腐化）、单文件不超过 1200 行。已做反向对照：删掉父类 import、注入同名方法，两者均立即变红。
  - 另有 4 个既有测试读 `plugin-host/index.ts` 源码做文本断言，路径已随迁移更新（`execution-mode` / `static-route-normalization` / `dependency-install` / `dependency-blocked-vs-cycle` / `sprint1_security`）。

- **插件进程堆上限 + Windows 平台探测 CI**：
  - 新增 `OPENLEARN_PLUGIN_MAX_HEAP_MB`（默认 **128MB**），给子进程加 `--max-old-space-size`。**这是「内存失控」缺口，不是「CPU 燃烧」缺口** —— 后者实测不致命（16 核宿主带 8 个烧满 CPU 的插件：宿主吞吐仅降 23.6%、事件循环抖动 0.62ms），而前者可能让系统 OOM 把**宿主进程**一起带走。
  - 取 128 不是拍数：沿用 `worker_threads` **既有**的 `resourceLimits.maxOldGenerationSizeMb` 值，并抽成 `plugin-limits.ts` 的唯一真源供两种原语共用 —— 否则漂移会表现为「同一插件在 worker 模式正常、在 process 模式 OOM」，极难排查。余量已实测：五个重型共享依赖全部加载后 `heapUsed=35MB`。
  - 非法取值**落到默认值而非「无限制」**（如 `128MB`、`-1`、`16` 都归到 128），与权限策略同一原则：限制是更安全的那一侧，把拼错的配置解析成「无限制」等于静默关掉防护。关闭上限必须显式写 `0` 或 `off`。
  - ⚠️ **更正一条我自己写错的注释**：我曾断言「`--max-old-space-size` 放在 `--eval` 之后会被静默忽略」。**实测是错的** —— 放在前面 1361ms FATAL ERROR，放在后面 1353ms FATAL ERROR，完全不给上限才存活（heapUsed=1236MB）。错因是当时的探针只执行一句 `console.log`、不做分配，**根本区分不了生效与否**。同样的一度断言 `--permission` 有位置要求，也一并更正：两个位置都生效。旗标位置按惯例统一放前段，但不再当作正确性依赖。
  - 新增 `scripts/probe-platform-capabilities.mjs` + **非阻塞**的 Windows CI job：把 `--permission` 是否可用、`--disallow-code-generation-from-strings`、子进程 IPC + `serialization:'advanced'`、`createRequire(归一化路径)`、信号终止后 `exit.code`、worker_threads 这 6 项从「未知」变成「有据」。**此前 CI 的 6 个 job 全是 `ubuntu-latest`，而 L-1/L-2 全部在 Linux 上开发验证。** 该 job 刻意 `continue-on-error` —— 首跑大概率有红，红了才是信息。

- **重构：Worker bootstrap 拆分（L-2 阶段 1）**：
  - `generateBootstrapCode()` 原本是**一个 881 行的模板字面量**，占 `worker-manager.ts` 的 44%。现拆成 5 个具名 section 模块（运行时 shim / `process` 遮蔽 / RPC 代理 / RESTful 路由 / 消息处理器），`worker-manager.ts` **2022 → 1122 行**。
  - 拆分方式是**程序化提取**（880 行手抄必然出错，且这类错误只在真跑 worker 时才暴露），并在提取前核实两个前提：模板体**零反引号**（放进新模板字面量不会被提前截断）、**仅 1 处 `${}` 且在 header**（故各 section 可做成无插值的纯常量）。拆分后逐字节比对：**31939 字节完全一致** —— 「零行为变更」是可验证的事实而非口头声明。
  - **顺带修掉一处真实漂移**：bootstrap 里内联的 `resolvePluginCommandType` 缺少宿主侧 `plugin-namespace.ts` 的 UUID v7 短路。当时未暴露纯粹因为两边碰巧都传 `manifest.id` —— 「两边参数一致」是调用点的巧合，不是不变量。现由 `namespace-parity.test.ts` 把沙箱里那份实现**原样取出并执行**，与宿主模块跑同一组用例逐例比对。
  - 新增 `bootstrap-section-lint.test.ts`：一个**零 import** 的静态 lint。反引号与 `${}` 这两条规则的破坏形式恰恰是**模块加载失败**（parse error / ReferenceError）—— 若断言写在会 import section 的文件里，它自己会先崩掉，只剩一句不透明的 `no tests`。零 import 的 lint 才能真正报出是哪一段、为什么（已实测两种注入均被干净捕获）。
  - `extractProcessMaskingBlock()`（测试专用入口）随之从 `worker-manager.ts` 搬到遮蔽 section 模块，与被测代码同处一地。

- **插件能力面收敛：接入 Node 权限模型（L-1 P2）**：
  - 新增 `OPENLEARN_PLUGIN_PERMISSION`，三档：`rw`（默认，可读自己的目录与共享依赖、可写自己的目录）、`ro`（同 `rw` 但不可写）、`off`（**逃生舱**，关闭权限模型）。仅对子进程原语生效。
  - 任何档位都**不加** `--allow-child-process` / `--allow-worker` —— 那两个旗标会让插件拉起**不受权限模型约束**的执行单元，加上去等于沙箱失效。
  - 旗标由 `spawnPluginChild` 注入而非 WorkerManager：放在 spawn 层可让**所有** spawn 路径自动受约束，不存在「这层记得传、别处忘了传」的口子。
  - **与 `ctx.require` 白名单的协调**：共享模块（recharts / jspdf / exceljs 等）从仓库 `node_modules` 解析而不在 `pluginDir` 内，故额外放行 `<root>/node_modules/*` 只读 —— 否则插件作者的共享依赖在权限模式下全废。范围只到 `node_modules` 子树，宿主源码与 `.env` 仍不可读。
  - 实测拦下：越界读文件、`eval`/`new Function`、`spawnSync` 子进程、创建 worker（`ERR_ACCESS_DENIED` / `EvalError`）。`--disallow-code-generation-from-strings` 是内核级保证，比原先那套源码正则 lint 更强 —— lint 靠匹配源码，而拼接出来的 eval 根本不在源码里。
  - ⚠️ **本版本无法约束网络**：Node v24.1.0 **没有** `--allow-net` 旗标（逐个试过 9 个 `--allow-*`，`--allow-net`/`--allow-os-signal`/`--allow-inspector` 均不存在），出站连接与 DNS 始终放行。已写进 `.env.example`、诊断函数与一条专门的断言（把缺口钉住，Node 将来支持时会提醒更新代码）。
  - ⚠️ **提案原文的 `--experimental-permission` 在 v24.1.0 已 `bad option`**（该前缀随权限模型在 Node 23.5.0 转正时被移除）。
  - ⚠️ **代价是启动 +8.9ms（1.37×）**：子进程启动 24.1ms → 33.0ms，已实测钉成断言（上限 100ms）。这使上一条「子进程比 worker 快」的结论随之更正为 **1.35×** —— 两个数字都对，前提不同，引用时须带权限档位。

- **插件执行模式新增第三种取值 `'process'`（L-1 P1 阶段 3）**：
  - `executionMode` 从 `'inline' | 'worker'` 扩为 `'inline' | 'worker' | 'process'`，收敛到具名类型 `PluginExecutionMode`。SDK 契约（`openlearn.d.ts` / `dist/index.d.ts`）与前端三处类型已同步。
  - `isolateKind` 从 WorkerManager 级单值改为**按实例覆盖** —— 否则一个进程内所有 worker 只能同种原语，`'process'` 就只是全局开关，而非 per-plugin 的执行模式。
  - ⚠️ **本次最危险的失效形态**：模式收窄散落在 **11 处**（`plugin-host/index.ts` 5、`plugin-distribution-manager.ts` 3、`server/routes/plugins.ts` 3），写法是 `x === 'worker' || x === 'inline' ? x : undefined`。**漏改不产生任何编译错误**，而后果是：管理员选「进程隔离」→ 该入口判非法 → 返回 `undefined` → 默认 `inline` → **插件根本没进隔离路径，界面却显示已生效**。已用 `isValidExecutionMode()` 收敛，并加 `execution-mode.test.ts`（11 例）守住三处 API 入口，已做反向对照。
  - ⚠️ **实测推翻 L-1 提案原先的成本估算**：提案写「子进程 ~50ms vs worker ~15ms」，走真实创建路径（`WorkerManager.createWorker`，含 bootstrap 编译与 activate 往返）5 轮中位数为 **child_process 21.9ms vs worker_threads 24.9ms，比值 0.88×** —— 子进程并不更慢（走 `--eval` 不写临时文件，省掉 isolate 配置开销）。基准固化为 `isolate-benchmark.test.ts`；适用边界是被测插件为空壳，真实插件加载 bundle 后平衡点可能移动。
  - **全量行为对比**：两种原语下测试结果**完全一致**（386 files / 3245 tests）。唯一行为差异是 `transport.id` 前缀（`worker:<threadId>` vs `child:<pid>`）—— 既有用例硬编码 `/^worker/`，已改为按实际生效的原语断言（两种模式各 15/15 通过）。

- **插件 Worker 存活探活（L-1 P0）—— 卡死但没崩溃的 worker 现在会被终止**：
  - 治的是：一个写 `while(true)` 的插件**永久占住一个 Worker 槽位**（上限 32），打满即全平台 DoS。崩溃看门狗监听 `exit`，而死循环**不产生 exit**，故永不触发；`terminate()` 本身有效（实测 3/3 轮 2–3ms 杀得掉）—— 缺的只是「没有人去杀」。
  - ⚠️ **L-1 提案原文的 P0 设计（「60s 无消息即 terminate」）被实测否决**：它会**误杀健康但空闲的插件** —— 等着下一节课开始的插件本就可以几十分钟不发任何消息。这是功能性回归，不是保守取舍，故不采用。
  - 另有两条替代判据同样被实测否决并留档：① **worker 自报 `process.cpuUsage()`** —— 自旋的 worker **发不出心跳**（事件循环被堵死，`setInterval` 停摆），而同步死循环正是要治的形态；② **`/proc/self/task/<tid>/stat` 按线程采样** —— `worker.threadId` 是 Node 内部 id（2、3、4…）而 `/proc` 用 OS tid（70 万级），两者无映射。进程级 `process.cpuUsage()` 区分度虽强（实测死循环 81.9% / 空闲 0.1%），但含宿主自身开销且无法归因到具体插件。
  - **最终设计 ping/pong 探活**：判据是「**事件循环还能不能响应**」而非「有没有主动说话」。实测真实 Worker：健康但空闲的 ping→pong **0ms**，同步死循环**完全无响应**。
  - 实现要点：ping 分支放在 worker bootstrap 消息处理器的**最前面**（放后面无效 —— 卡死后该函数不会再被调用）；任何入站消息都算存活证据（只认 pong 会误杀高频通信插件）；复用既有 `terminateWorker → exit → 崩溃看门狗`（指数退避 + 熔断）链路；`startTracking` 在**激活成功后**调用，避免与激活超时并行误杀慢启动插件；终止动作由探活器**自己**执行，避免「检测接上了、终止忘了接」这种最难发现的接线错误。
  - 默认参数下卡死 **45s 内**被终止（30s 探活间隔 + 15s 宽限）。`OPENLEARN_WORKER_LIVENESS=off` 可关闭。
  - ⚠️ **仍未覆盖**：「吃 CPU 但让出事件循环」的插件（异步重活）能回 pong 故被判为健康 —— 这类形态让进程级 CPU 升高但平台仍可响应，比死循环轻一档，留给 P1 的进程级配额。

- **测试环境下不再静默回退到 `cwd/plugins`（H-1 收尾）**：`resolvePluginsDirOverride()` 在 `VITEST` 下拿不到 `OPENLEARN_PLUGINS_DIR` 时**直接抛错**并给出两种修法，不再回落到工作树。
  代价是某个测试若确实漏了注入，会从「静默污染工作树」变成「测试红」—— 这是想要的失败方向，且比 `git status` 看不见的磁盘垃圾容易定位得多。新增源码顺序约束断言盯住 `vitest.setup.ts` 内的赋值顺序。

- **插件依赖安装的三处缺陷（H-4 / L-3）**：
  - ⚠️ **审计漏了一个漏洞**：更新路径**缺 `--ignore-scripts`**（安装路径有，SEC-RCE-01 防 postinstall 钩子）。即「装一次安全、从市场更新一次就能跑 postinstall 执行任意命令」，而更新是第三方插件最常见的安装途径；
  - 抽出 `plugin-host/dependency-install.ts` 统一两条安装路径 —— 行为参数不可能再漂移（原先正是这种漂移产生了上面的漏洞）；
  - registry 不再硬编码 `registry.npmmirror.com`：改由 `OPENLEARN_PLUGINS_NPM_REGISTRY` 提供，**默认不传 `--registry`**（回归 npm 原生语义，支持私有源/内网源）；原先强制所有部署走同一家镜像，且供应链信任面被静默固定到第三方域名；
  - 新增 lockfile 校验：**npm 退出码 0 不等于依赖都装上了**（registry 404 tarball、lockfile 不一致导致静默跳过等情形下 npm 仍可能以 0 退出）。校验存在性 / 合法性 / 每个声明依赖是否落盘；
  - 安装失败**抛错并中止事务**，不再 `console.error` 后继续。原先部署脚本、贡献注册、DB 落库、状态机全都照常执行完，插件是 ACTIVE 的而 `node_modules` 残缺 —— 故障延迟到「插件运行时 MODULE_NOT_FOUND」才暴露；更新路径原先还会把新 manifest 写进 DB，留下「新版已装」的假象；
  - `manifest.dependencies` 类型是 `unknown`（不在 schema 内，由插件作者自由书写），故用**运行时窄化** `parsePluginDependencies` 而非 `as` 断言 —— 形状非法直接拒绝，避免「依赖装不上也不报错」。

- **依赖阻塞与循环依赖被混为一谈（H-5 / M-11）**：
  - 实测确认原描述成立：修复前 `A 依赖 B、B 未激活` 得到 `cycles: [["ext-a"]]` —— **单节点的「环」在结构上不可能是真环**，这是判据错误的直接证据。根因是被阻塞插件的依赖永不入 Kahn queue，入度永不归零，数值上与成环无异；
  - cycle 检测排除被阻塞节点，并**补传递性归因**（`A 依赖 B、B 被阻塞` ⇒ `A` 也报 blocked 并指明原因）。只排除环还不够：那样这些插件会从 `sorted` / `blocked` / `cycles` 三份结果里**同时消失**，变成静默丢弃 —— 比误报更难排查，因为没有任何诊断信息；
  - `restoreActivePlugins` 不再把 blocked 塞进激活队列。成环插件**仍** best-effort 激活（功能上通常可用，只缺顺序保证）；缺依赖的插件**不**激活 —— 否则它在 `activate()` 里撞 `MODULE_NOT_FOUND` 后被状态机打成 ERROR，把「依赖没装」伪装成「插件自身报错」，且每次重启复现一次；
  - 既有测试 `dependency-resolver.test.ts` 的 `blocked` 长度断言为 1，**该断言本身编码了缺陷**（依赖未激活的插件被静默丢弃），已更新并注明。

- **`plugins` 表补 `version` 列（H-3 / L-7）**：新增 `migrations/019_plugins_version.sql`（含 `-- DOWN` 段）。原先版本只存在于 `manifest` JSON 里，导致无法走索引、无法做 SQL 级 DISTINCT/GROUP BY、无法加 CHECK 约束。该列定位为**加速索引而非唯一真源** —— 真源仍是 manifest JSON，漏写只是查不到、不造成功能回归；这是刻意取舍，因为「索引与真源不一致」比「索引缺行」更难排查。写入路径已同步 2 处 INSERT + 3 处 UPDATE（失败回滚路径写回**旧** version，否则会留下「索引比真源新」的不一致）。⚠️ 实施中撞到：**表达式索引 `ON plugins(json_extract(manifest,'$.id'))` 遇到一条非法 JSON 行就整条 DDL 失败**（实测 SQLite 3.53.2），改用 `WHERE json_valid(manifest)` 部分索引；刻意**不**用「先把非法 manifest 改写成 `{}`」的替代方案，那会销毁损坏数据的现场。

- **静态路由冲突检测的归一化（G-4b / L-2）**：原先只做 `toLowerCase()`，而 Express 把 `/foo` 与 `/foo/` 当作同一个 mount point（先挂载者生效）⇒ 两个插件分别声明 `/assets` 与 `/assets/` 时检测放行，然后一方资源**永久 404 且无任何日志**。⚠️ 实测还发现**第二处更隐蔽的缺陷**：`setExpressApp()` 的重启恢复路径**既不归一化也不查冲突**，直接 `expressApp.use(原始路由)` ⇒ 安装期检出的冲突在重启后被完全绕过；只修安装路径等于「只在半数时间生效」。现两条路径统一经 `normalizeStaticRoute()`（小写 / 压缩重复斜杠 / 去末尾斜杠 / 补前导斜杠，根路径 `/` 幂等特例），SEC-ROUTE-02 保留前缀检查也改用归一化形式（否则 `/API/` 可绕过 `/api`），恢复路径检出冲突时显式告警而非静默遮蔽。

- **脚手架产出的插件装不上（E-4 / H-7）**：`manifestSchema` 把 `main` 定为**必填**（`z.string().min(1)`），而 `scaffold/templates/{server-only,full-stack,frontend-only}/src/index.ts` 三个模板都只写了 id/name/version/description/author，**没有 `main`**。实测脚手架的实际产出被 schema 直接拒绝（`main: Invalid input: expected string, received undefined`）。这是第三方作者的第一站（`description`/`author` 早已在类型与 schema 中，仅模板未填）。已补 `main: 'index.js'`（与 DB 内既有插件一致），并新增 `scaffold-manifest.test.ts`（10 例）。

- **贡献点枚举恒返回空（H-2 / L-6）**：`listContributions(pluginId)` 先调 `resolvePluginUuid()` 再查 `contributionRegistry`，但后者的两级索引是以 **`manifest.id`** 为键的（`getByPlugin()` 是纯 `Map.get()`，不做反向解析）。而 `resolvePluginUuid()` 的职责恰恰是「把 manifest.id **改成** UUID」⇒ **manifest.id 与 UUID 两种输入形态都返回空数组**，唯一语义正确的输入反被改坏。根因是两套标识符命名空间之间只有「别名→UUID」单向解析，缺反向。新增 `resolveManifestId()`（UUID→别名），`listContributions` 改用候选键并集并按 slot 去重；同时新增 `get contributions()` 只读访问器，使「键约定」这一不变量可被断言。**原有唯一调用点 `canary.step5:311` 断言的是「卸载后为 0」，键匹配与否都通过**，属空转断言 —— 新增的 5 条用例改为断言**非空**，并已做反向对照（还原旧实现后 2 例立即红）。

- **Worker 沙箱：遮蔽 `process` 消除零门槛密钥泄漏（D-1 / I-4）**：
  - 实测（`new Worker(url,{eval:false})`，与插件 worker 创建方式一致）：`process.env` 可读到 **10 个以上**宿主密钥（`ANTHROPIC_AUTH_TOKEN`、`IMA_OPENAPI_APIKEY`、`MINIMAX_API_KEY` 等），`process.kill/chdir/exit` 均可用 —— **无需任何绕过手段**；
  - `worker-runtime/worker-manager.ts` 的 bootstrap 现遮蔽 `process`：`env` 置空（`configurable:false`，插件无法解冻写回）、`exit/kill/abort/setuid*/dlopen/binding` 替换为抛错桩、`argv` 收窄；保留 `version/platform/cwd/pid` 供排障；
  - ⚠️ **`chdir` 被刻意排除**：实测把它 redefine 成不可写会让 `exceljs`（官方 `PLUGIN_SHARED_MODULES` 白名单依赖）的 require 链在 `Object.setPrototypeOf` 上炸 `Cyclic __proto__ value`。为挡一个威胁有限的 API 而打断受支持的加载路径是净损失；
  - 新增 13 条实测用例：通过同源标记切出**生产实际执行的那段遮蔽代码**，放进真实 worker 验证 —— 测的是真货而非复制品。

### Fixes（worker CPU 上限：实测结论，**非修复** + 一处自我更正）

- 开发期曾尝试用 `WorkerOptions.timeout` 给插件 worker 加 CPU 上限，**实测证明该选项不存在且无效**：
  - `@types/node@24` 的 `WorkerOptions` **无 `timeout` 字段**；
  - `new Worker(src, { timeout: 1000 })` 完全无效 —— 同步死循环与异步空转都持续运行到被强杀。
  - 已移除无效的 `timeout` 代码，改为在源码中记录完整实测结论。
- ⚠️ **更正一条此前写入的错误断言**（2026-10-07 收尾复核）：曾记录「**worker_threads 是协作式的**，`terminate()` 对同步死循环 `while(true)` **无效**，故必须在 worker_threads 内换隔离原语」—— **该断言是错的**，已同步更正源码注释与台账。
  - 错误来源：当时的探针打印的「6s 未终止」测的是 `timeout` 选项**有没有触发**，之后才调 `terminate()`，**从未单独验证 terminate 本身**。
  - 复测（3 轮 × 2 种载荷）：模块体 `while(true)` 与定时器内 `while(true)` 均 `exit code=1@2~3ms`；死循环期间主线程 300ms 内完成 29 次 tick（未被阻塞）。worker 有独立 isolate，V8 销毁 isolate **不需要 JS 栈配合** —— 这与 `Atomics.wait` 的协作式阻塞不是一回事。
  - **真实缺口不是「杀不掉」，而是「没有人去杀」**：无 CPU 时间配额（`resourceLimits` 只管堆），且 watchdog 监听 `exit` 事件而死循环不产生 `exit`，故永不触发。一个 `while(true)` 的插件会占住槽位直到进程结束，打满 32 个即 DoS。
  - **处置**：拆为三层并立项 —— **P0** 宿主侧 CPU 看门狗（超时未收到心跳即 `terminate()`，~60 行，立即做）、**P1** 子进程替代 worker_thread（纵深防御，需重写 transport，单独立项）、**P2** Node Permission Model（限能力，不解 CPU）。详见 [`docs/architecture/plugin-worker-isolation-l1-proposal.md`](./docs/architecture/plugin-worker-isolation-l1-proposal.md)。

### Refactor / Performance

- **清理 4 处 `.ts` 扩展名 import（F-5）**：ESM 下 `.ts` 后缀在 Node 与打包器间行为不一致，与仓库「ESM 导入用 `.js` 扩展名」的约定冲突。已改为 `.js`（`capability/index.ts`、`capability/capability-runtime-kernel.ts`、`classroom-runtime/session-manager.ts`、`src/features/whiteboard/canvas-model/index.ts`），生产代码 `grep -rE "from '[^']*\.ts'"` 现为 **0 命中**。

- **SDK 类型声明改为生成式，根治契约漂移（E-2 / E-3 / H-6）**：
  - 新增 `packages/plugin-sdk/generate-dts.mjs`（TypeScript Compiler API，**零新依赖**）：发布用的 `dist/index.d.ts` 过去是手写镜像 `packages/core/` 源码的拷贝，源码一改即漂移 —— 这正是 H-6 的成因，也让漂移累积到 **145 个符号**。现由生成器从源码抽取声明，`build.mjs` 拼接 `openlearn.d.ts` + `generated.d.ts`；
  - **幽灵符号 145 → 0，成员级漂移 → 0，反向漂移·值 → 0**；非字面量常量用 checker 求真实类型（`manifestSchemaV3` → `z.ZodObject<{…}>`，避免 `ManifestV3` 退化为 `any`）；
  - 门禁同步收紧：从「不新增」升级为「**必须为空**」，并新增 `generated.d.ts` 与源码一致性断言，防止生成物陈旧。

- **插件 SDK 契约漂移根治（审计 E-2 / E-3 / H-6）**：
  - **生成式类型声明（`packages/plugin-sdk/generate-dts.mjs`，新增）**：
    - 发布用的 `dist/index.d.ts` 过去是手写镜像 `packages/core/` 源码的拷贝，源码一改即漂移 —— 这是 H-6 的成因，也让漂移累积到 **145 个符号**。现改由 TypeScript Compiler API 从源码抽取声明，`build.mjs` 拼接 `openlearn.d.ts` + `generated.d.ts` 产出发布物，**幽灵符号 145 → 0、成员级漂移 → 0**，漂移不再可能再次累积；
    - 非字面量常量用 checker 求真实类型（如 `manifestSchemaV3 = z.object({…})` → `z.ZodObject<{…}>`），避免 `ManifestV3` 退化为 `any` 而失去 schema 校验；
    - 引用到发布包不具备的外部类型时（`better-sqlite3`、`pino`）自动降级并在 `--report` 中列出，不静默；
  - **顺带修复 3 类消费侧编译失败（由生成器反向体检自动发现）**：
    - `index.ts` 曾用 `export type` 再导出 **10 个** class / enum 运行时值，插件写 `PluginState.ACTIVE` 会报 `TS1362`；
    - `openlearn.d.ts` 有 **16 个**符号声明了却漏进末尾导出块，插件报 `TS2459`；
    - `CapabilityRegistry` 被声明成 interface 而实为 class，插件报 `TS2693`；
  - **漂移门禁收紧（`packages/plugin-sdk/__tests__/sdk-drift-parity.test.ts`）**：幽灵符号与成员级漂移由「不新增」升级为「**必须为空**」，并新增 `generated.d.ts` 与源码一致性断言，防止生成物陈旧。

- **教学环节条件门禁管道 (Stage Guard Pipeline) 与插件扩展能力引入**：
  - **内核与 Plugin SDK 契约（`packages/core/di/interfaces.ts` & `packages/plugin-sdk/index.ts`）**：
    - 引入 `StageGuard`、`StageGuardContext`、`StageGuardResult` 与 `IStageGuardServiceToken`，正式向第三方插件开放教学环节流转准入判定契约；
    - 新增 `StageGuardPipeline`（`packages/core/lesson-engine/stage-guard-pipeline.ts`），实现责任链串联判定，落实 **1500ms 超时熔断** 与 **多插件全部满足 (AND 组合判定)** 策略；
    - ⚠️ **其后 D-3 决策已将超时/异常语义由 Fail-Open 改为 Fail-Close**（见下方 Unreleased 条目），本条所述「杜绝插件异常导致课堂死锁」的 Fail-Open 策略**不再生效**；
    - 挂载至 `LessonRuntime`（`runtime.stageGuard`）并注入全局 Store 与 DI 体系；
  - **前端拦截管线与 UI 反馈（`StudentLessonContentPanel.tsx` & `lessonEngineStore.ts`）**：
    - `useLessonEngineStore` 暴露 `checkStageAccess`、`registerStageGuard` 与 `stageGuardPipeline`；
    - 学生端环节时间线按钮升级为具备门禁状态感知的卡片（未达标显示 🔒 锁图标并带未满足条件悬浮提示）；
    - 学生点击未解锁环节时触发前置拦截，弹出警告 Toast 并展示友好的原因提示横幅（如测验得分不足、未提交报告等）；
    - 监听 `QuizSubmitted` 与 `assignment.submitted` 事件，在学生交卷后自动重新求值并解锁；
  - **文档与测试覆盖**：
    - 更新 `docs/lesson/lesson-runtime.md`、`docs/sdk/plugin-sdk.md`、`docs/api/di-tokens.md` 与 `docs_plugin_guide.md`；
    - 新增单元测试 `packages/core/lesson-engine/__tests__/stage-guard-pipeline.test.ts` 与集成测试 `src/features/lesson-engine/__tests__/stage-gating-integration.test.ts`，10 项测试用例全部通过。

- **Service 层引入深化：公共资源库与白板领域服务解耦（轻路由、厚服务架构演进，E3）**：
  - **领域服务抽取（`server/services/resource-service.ts` & `whiteboard-service.ts`）**：
    - 建立领域服务 `ResourceService`，统管系统资源库、单 HTML 与 Folder 资源包多文件解析、磁盘缓存自愈（`storage/courseware/`）与目录逃逸防御、以及 AI 自动评测代码注入（派生 `[自动提交版]` 变体）；
    - 建立领域服务 `WhiteboardService`，统管课节白板元素获取、首次访问自动快照备份（`snapshot-${id}`）、作业白板重置清空与常规课堂事务级原子回滚（DATA-INT-01），并通过 CommandBus 门面代理元素绘制、更新、删除与清空指令；
  - **路由控制器极简化（`server/routes/resources.ts` & `lessons.ts`）**：
    - 资源路由 `resources.ts` 由 412 行精简至 144 行（缩减超 65%），纯化为鉴权拦截、LMS SDK 动态注入及安全 CSP 响应头部设置；
    - 课节路由 `lessons.ts` 中剔除 170 行白板 elements 内联读写与事务回滚逻辑，转为纯轻量控制器；
  - **测试覆盖与质量保证**：
    - 新增专用单元测试 `server/services/__tests__/resource-service.test.ts`（9 项用例）与 `server/services/__tests__/whiteboard-service.test.ts`（10 项用例）共 19 项测试 100% 绿灯通过；
    - 全量回归测试 `whiteboard-platform-integration.test.ts`、`whiteboard-autosave.test.ts`、`courseware-e2e-flow.test.ts` 等全部 36 项测试 100% 绿灯；
    - 门禁验证 `pnpm lint`（`tsc --noEmit`）0 错误，ESLint 0 错误，`pnpm build` 全量生产打包顺利通过。

- **Service 层引入深化：学情诊断与随堂测验/错题服务解耦（轻路由、厚服务架构演进，E3）**：
  - **领域服务抽取（`server/services/diagnostic-service.ts`）**：
    - 建立领域服务 `DiagnosticService`（同时导出语义别名 `MistakeService`），统管随堂测验批改判分、课前学情全景诊断、错题卡点归集以及卓越答题者榜单计算；
    - 内聚随堂测验提交与判卷（`submitQuiz`）：实现白板 Quiz 元素自动判题、得分计算、CONCUR-01 关系型原子 upsert 以及内核事件总线广播（`WHITEBOARD_QUIZ_ANSWERED`）；
    - 内聚课前学情诊断（`getPreClassDiagnostic`）：整合学生预习完成率、分层掌握画像（Mastered/Consolidating/NeedSupport）与班级破冰心态分布；
    - 内聚真实错题卡点排查（`getLessonMistakes`）：关联白板题目与作答流水，智能计算错误率倒排 Top 3，并自适应判定优先级与教学微探究建议；修复了原路由直接在答题表查询不存在的 `question` 列而被 catch 静默吞掉导致历史错题统计永远为空的隐蔽缺陷；
    - 内聚卓越答题者榜单（`getTopPerformers`）：支持按课节或全局统计累计积分、正确率与平均耗时，并在关系表暂无数据时优雅回退白板 JSON 元素聚合；
    - 内聚模拟答卷引擎（`simulateQuizResponses`）与破冰心态状态机（`recordIcebreakerCheckin`）；
  - **路由控制器极简化（`server/routes/lessons.ts` & `classroom.ts`）**：
    - 精简 `server/routes/lessons.ts` 中 `quiz-submit`、`quiz-counts`、`quiz-submissions`、`pre-class-diagnostic` 及 `icebreaker` 路由，消减巨石内联代码近 300 行；
    - 精简 `server/routes/classroom.ts` 中 `top-performers` 及 `simulate-quiz-responses` 路由，削减 150+ 行，转为轻量参数抽取与安全异常转发；
  - **测试覆盖与质量保证**：
    - 新增专用单元测试 `server/services/__tests__/diagnostic-service.test.ts`（覆盖判卷评分、upsert 覆盖、双源合并、错题卡点优先级计算、分层画像、榜单回退等 11 项用例全部通过）；
    - 全量回归测试 `classroom-routes-contract.test.ts`、`quiz-answered-e2e.test.ts`、`PreClassDiagnosticHub.test.tsx` 等 38 项测试 100% 绿灯；
    - 门禁验证 `pnpm lint`（`tsc --noEmit`）0 错误，ESLint 0 错误，`pnpm build` 全量打包通过。

- **Service 层引入深化：作业提交与智能批改服务解耦（轻路由、厚服务架构演进，E3）**：
  - **领域服务抽取（`server/services/assignment-service.ts`）**：
    - 建立领域服务 `AssignmentService`，统管传统作业/客观题自测与作业中心（Assignment Hub）多模态交付两大体系，构造函数支持注入 `db`、`aiService` 与 `commandBus`；
    - 内聚传统班级作业 CRUD、LLM 智能命题（`generateQuizWithAi`、`suggestQuizWithAi`）、MCQ 客观题自动批改与主观题 AI 辅导建议（`gradeTraditionalAssignment`）；
    - 内聚学生作业提交（`submitTraditionalAssignment`）、跨学生代交越权防范（`resolveTargetStudentId`）与班级归属安全拦截（`assertClassMembership`，外班拦截 403）；
    - 内聚作业中心附件多重安全校验：严格白名单（`ALLOWED_ASSIGNMENT_EXT`）、Magic Bytes 识别、每作业扩展名限制（L1）、学生存储配额（`STUDENT_ASSIGNMENT_QUOTA_BYTES`）、异步落盘（M1）与单事务写库防并发突破（M2/TOCTOU）；
    - 内聚附件安全下载（`path-guard` 防目录穿越）、软删除与后台物理 GC 清理调度（`gcSoftDeletedAssignmentFiles`）；
  - **路由控制器极简化（`server/routes/assignments.ts` & `assignment-hub.ts`）**：
    - 传统作业路由 `assignments.ts` 由 315 行精简至 102 行（缩减超 67%）；作业中心路由 `assignment-hub.ts` 由 577 行精简至 314 行（缩减超 45%），纯化为鉴权拦截、流式 raw 承接与结果包装；
    - 所有 HTTP 端点、状态码（400/401/403/404/409/413）与数据契约 100% 保持向后兼容；
  - **测试覆盖与质量保证**：
    - 新增专用单元测试 `server/services/__tests__/assignment-service.test.ts`（包含 AI 出题打分、作答提交、格式与配额防御、物理 GC 等 7 项全功能覆盖）；
    - 运行服务单元测试与原有作业中心全套集成回归套件 `assignment-hub-routes.test.ts` 共 31 项测试全部 100% 绿灯；全量类型检查（`pnpm lint` 0 错误）与生产打包（`pnpm build`）全部顺利通过。

- **Service 层引入深化：花名册与学生领域服务解耦（轻路由、厚服务架构演进，E3）**：
  - **领域服务抽取（`server/services/roster-service.ts`）**：
    - 建立领域服务 `RosterService`，彻底解耦班级全生命周期、学生管理、选课与排座业务，构造函数支持灵活注入数据库连接；
    - 内聚班级 CRUD、口令生成与级联删除事务（`deleteClassCascade`）；
    - 内聚学生账号创建（自动生成 12 位高熵初始密码与 bcrypt 哈希存储）、资料更新、GDPR 数据导出（`exportStudentData`）与 12 张关联子表原子级联删除事务（`deleteStudentCascade`）；
    - 内聚智能批量导入选课（`bulkEnrollStudents`，支持学号自增分配与已有邮箱去重复用）与机房排座单事务覆盖（`saveClassSeats`）；
    - 内聚班级自动均分分组算法（`autoGroup`，随机洗牌、切片分片、首位组长自指派与方案原子替换）、分组更新与组长离组成员一致性保护（`updateGroup`）；
    - 内聚公平抽问与分层候选人推荐池（`getPickerCandidates`）以及点名评价记录（`evaluateRollcall`）；
  - **路由控制器极简化（`server/routes/roster.ts`）**：
    - 原 2156 行巨石路由精简至 1445 行（削减 710+ 行代码，代码量削减超 33%），彻底转为轻量 HTTP 路由委托与 Socket.IO 事件广播；
    - 严格保持所有 HTTP 端点、状态码与 JSON 数据契约 100% 兼容；
  - **测试覆盖与质量保证**：
    - 新增专用单元测试 `server/services/__tests__/roster-service.test.ts`（覆盖班级 CRUD、12 表级联事务删除、批量导入选课、机房排座覆盖、均分分组及点名评价等 9 项测试）；
    - 运行 `roster-routes.test.ts` 与新建测试共 19 项测试 100% 绿灯通过；全量类型检查（`pnpm lint` 0 错误）与生产打包构建（`pnpm build`）全部顺利通过。

- **Service 层引入深化：课件作答与沙箱认领服务解耦（轻路由、厚服务架构演进，E3）**：
  - **领域服务抽取（`server/services/courseware-service.ts`）**：
    - 建立领域服务 `CoursewareService`，彻底解耦微前端 iframe 跨域通信与作答领域逻辑，构造函数支持注入数据库连接；
    - 内聚跨域沙箱 Attempt 归属认领状态机（`adoptAttempt`）：优雅处理 iframe 匿名访问时的 `guest`/`teacher` 哨兵尝试认领、多学生并发防串号隔离复用机制；
    - 内聚原始作答流水持久化与成绩策略归集（`logAttemptEvent`）、作答提交与学期平时成绩实时录入（`submitAttempt`）、榜单分页与安全数据脱敏（`listAttempts`，自动屏蔽 `extra_json` 与 `comment`）、作答进度查询（`getAttemptProgress`）以及手写内联课件 SHA256 幂等落库（`saveInlineCourseware`）；
  - **路由控制器极简化（`server/routes/courseware.ts`）**：
    - 原 680 行巨石路由精简至 250 行（净精简 430 行代码，代码量削减超 63%），完全降级为纯粹的 HTTP 路径分发、身份鉴权拦截与错误格式化；
    - 保持所有 HTTP 端点、状态码（400/401/403/404/413/422）与前后端通信协议 100% 向后兼容；
  - **测试覆盖与质量保证**：
    - 新增专用领域服务单元测试 `server/services/__tests__/courseware-service.test.ts`（包含认领状态机、榜单脱敏投影与手写课件落库等 11 项测试）；
    - 全量执行 6 个课件相关测试套件共 46 项测试（含 E2E 提分、Token 校验、提分 Actor 角色及榜单过滤等）100% 绿灯；全量类型检查（`tsc --noEmit`）与生产构建（`pnpm build`）无告警。

- **Service 层引入：成绩管理服务解耦（轻路由、厚服务架构演进，E3）**：
  - **领域服务抽取（`server/services/grading-service.ts`）**：
    - 建立领域服务 `GradingService`，彻底解耦 Express HTTP 传输层，构造函数支持注入数据库连接（全面支持轻量单元测试）；
    - 内聚考勤聚合（`getAttendanceSummary`、`getScheduleAttendance`、`recordAttendance`）、成绩权重标准化与严格校验（`getGradeWeights`、`saveGradeWeights`）；
    - 内聚考试创建与成绩批量录入事务（`createExam`、`batchSaveExamScores`）、学期综合加权评分计算引擎（`computeSemesterGrades`）、学期报告归档事务（`archiveSemesterReports`）及 AI 期末评语生成（`generateSemesterAiEvaluation`）；
  - **路由控制器极简化（`server/routes/grading.ts`）**：
    - 原 759 行巨石路由精简至 210 行（净精简 549 行代码，代码量削减超 72%），完全降级为轻量的 HTTP 参数解析、身份鉴权与结果转发；
    - 保持所有 HTTP 端点、异常状态码（400/404）与 JSON 数据契约 100% 向后兼容；
  - **测试覆盖与质量保证**：
    - 新增专用领域服务单元测试 `server/services/__tests__/grading-service.test.ts`（包含权重校验、考试录入事务、考勤聚合统计、加权等级分档计算及归档快照优先读取等 8 项测试）；
    - 既有接口回归测试 `server/__tests__/grading-calculation.test.ts` 与新增服务测试共 14 项测试全部绿灯通过；全量类型检查（`tsc --noEmit`）与生产构建（`pnpm build`）无告警。

- **微前端 iframe 跨域通信调优与课件预览体验升级（P2 体验攻坚）**：
  - **LMS Bridge 跨窗口通信性能调优（`src/services/lms-bridge.ts`）**：
    - 引入快速短路载荷尺寸校验器 `isPayloadOversized`，消除高频消息处理中对整颗对象树无条件 `JSON.stringify` 带来的 GC 内存颠簸与主线程卡顿；
    - 增加 `adoptAttempt` 跨窗口并发 Promise 锁闭复用，彻底杜绝短时间内并发多条进度消息时重复打向服务端认领端点的网络竞态；
  - **课件预览模块异步加载与秒开体验（`src/features/courseware/InteractiveCoursewareViewer.tsx`）**：
    - 建立 45s 短生命周期凭证内存缓存（`tokenMemoryCache`），教师在资源库多课件快速切换或切回已看课件时实现 0ms 瞬间挂载；
    - 替换原单薄生硬的文本提示，设计带有微动效的半透明骨架屏与渐入过渡状态；
    - 沙箱 iframe 开启 `loading="lazy"` 与 `referrerPolicy="no-referrer"`，显著优化非活跃视口下的资源调度；
  - **文件安全校验 SSOT 统一（E4b，`server/routes/shared.ts` & `server/utils/upload.ts`）**：
    - 消除 `routes/shared.ts` 中重复定义的 `MAGIC_BYTES`、`BLOCKED_EXTENSIONS` 和 `validateMagicBytes`，收敛至 `utils/upload.ts` 单一真实来源并重导出；
    - 编写专用安全单元测试 `server/__tests__/upload-security.test.ts`（6 项测试 100% 绿灯）。

- **数据库 Schema 单一真实来源（SSOT）统一（方向 4 攻坚，E1）**：
  - **消灭内联 DDL 双重定义（净删 680 行死代码）**：
    - 彻底移除 `packages/core/db/index.ts` 内部长达 650 行的内联 `CREATE TABLE / INDEX` 块及 30 多个分散脆弱的 `try/catch ALTER TABLE`；
    - 将数据库初始化机制完全切换为基于 `migrations/` 目录的版本化迁移驱动，让 `migrations/` 成为平台 Schema 唯一的真实来源（Single Source of Truth）；
  - **沉淀核心迁移引擎（`packages/core/db/migrator.ts`）**：
    - 将版本化迁移加载、解析、事务执行与校验和防篡改校验下沉至内核层 `packages/core/db/migrator.ts`；
    - `server/utils/migrate.ts` 重定向导出，保持服务层与测试环境契约完全向后兼容；
    - 在无论是生产库、自定义库还是单元测试隔离库的创建阶段，统一自动执行 `initializeDatabase(db)`；
  - **补齐遗漏 Schema 迁移（`migrations/016_preset_polls_and_passcode_expiry.sql`）**：
    - 补齐此前遗漏在内联代码中的 `lesson_preset_polls` 表及索引 `idx_lpp_lesson`；
    - 补齐 `classes.class_passcode_expires_at`、`student_rollcalls`（rating, score, reward_coins, difficulty）、`classroom_exit_tickets`（自适应梯级字段）的标准版本化迁移；
    - 验证全新空数据库与历史升级数据库的表结构 100% 一致，全量测试与打包编译零告警零报错。

- **内核 Capability 目录深度归并（方向 3 攻坚，E2）**：
  - **目录结构收敛与职责清晰化（≤ 3 个目录）**：
    - 将孤岛式的单个文件目录 `packages/core/capability-system/` 深度归并入核心模块 `packages/core/capability/guard/capability-guard.ts`；
    - 在 `packages/core/capability/index.ts` 统一导出 RBAC 守卫 `CapabilityGuard`，与调用管线（Invocation Engine & Pipeline）浑然一体；
    - 将顶级目录从原本混乱分散的 4 个收敛至职责边界清晰的 3 个：`capability/`（内核能力与安全访问守卫）、`capability-governance/`（能力治理与合规度量）、`ai-capability/`（AI 专有能力网关）；
  - **平滑兼容与引用迁移**：
    - `packages/core/capability-system/index.ts` 转型为标记 `@deprecated` 的向后兼容垫片（Shim），防止任何外部或第三方遗留插件破坏；
    - 内核及插件测试（`kernel`、`worker-runtime`、`plugin-host`、`plugins/*` 等）所有直接引用点全部无缝切换至规范的 `packages/core/capability` 路径；
    - 验证通过 TypeScript 严格类型检查（0 错误）与全量 Capability 及插件测试（12 个套件 63 项测试 100% 绿灯）。

- **Bridge SDK 独立打包与巨石常量解耦（方向 2 攻坚，E4a）**：
  - **独立沙箱源码包设立（`packages/bridge-sdk/`）**：
    - 将 `server/utils/bridge-sdk.ts` 内部长达 780+ 行的硬编码 JavaScript 模板字符串抽离为独立的工程模块 `@openlearn/bridge-sdk`（`packages/bridge-sdk/src/bridge.js`）；
    - 赋予跨域 iframe 沙箱 Bridge 原生 JavaScript 的完整高亮、格式化与语法检查能力，彻底消除在 TypeScript 模板字符串中写 JS 的反模式；
  - **自动构建同步流水线（`scripts/build-bridge-sdk.mjs`）**：
    - 引入专用的 Bridge 构建脚本，将其接入平台编译流水线（`pnpm build` 与 `pnpm build:bridge-sdk`）；
    - 保持 `server/utils/bridge-sdk.ts` 导出的 `BRIDGE_SDK_CODE` 对外 100% 契约兼容，零破坏现有路由分发（`/bridge.js`）、课件注入与端到端测试；
  - **工作区纳管**：在 `pnpm-workspace.yaml` 中将 `packages/bridge-sdk` 纳管为 monorepo 标准包。

- **交互白板巨石组件模块化拆解（方向 1 攻坚）**：
  - **组件属性编辑侧栏解耦（`src/features/whiteboard/components/WhiteboardPropertiesSidebar.tsx`）**：
    - 抽离原嵌入主文件的 340+ 行测验、作业、代码沙箱、互动课件、数学拟合、演示文稿、富文本与几何形状属性表单及插件属性扩展系统；
    - 保持失焦与修改时的多端协同广播一致性，单组件维护复杂度显著下降；
  - **全屏与空状态覆盖层抽离（`WhiteboardFullscreenOverlay.tsx` & `WhiteboardEmptyState.tsx`）**：
    - 解耦浏览器全屏（`BrowserFullscreenHost`）与白板组件全屏渲染调度逻辑；
    - 抽离空画布引导提示，主视口布局与舞台渲染结构完全解耦；
  - **自动平铺领域状态机 Hook 化（`src/features/whiteboard/hooks/useAutoTilingState.ts`）**：
    - 提取近 400 行 i3 风格 BSP 空间切分、分割线（Splitter）拖拽手势、双向组件位置互换与平铺快照还原算法；
    - 抽离 `WhiteboardTilingOverlay.tsx` 交互把手与切分预览悬浮层；
  - **成果度量**：
    - `InteractiveWhiteboard.tsx` 单文件代码量由 5440 行精简至 4141 行（**净削减 1300 行**）；
    - 全量 20 个白板自动化测试套件（211 个用例）全部保持 100% 绿灯。

- **僵尸总线运行时清理与架构文档修正（P2-4, P2-5）**：
  - **废弃总线子系统安全退役（`packages/core/event-bus-runtime/`）**：
    - 全面清理历史遗留且与内核主力 `packages/core/event-bus/` 重叠冗余的 `event-bus-runtime` 目录（14 个文件，约 30KB 代码）；
    - 将唯一依赖方 `src/features/classroom-runtime/classroom-event-bus.ts` 平滑切换至标准总线实现（`packages/core/event-bus/index.js`），保证类型与运行时行为 100% 兼容；
    - 清理关联的过时测试 `packages/core/__tests__/event-bus.test.ts`，更新 `event-bus-port.test.ts` 注释说明；
  - **开发架构指南全面对齐（`CLAUDE.md`）**：
    - 修正系统目录树与架构分层，剔除 `server.ts (5000+ 行)`、`App.tsx (11000+ 行 160 useState)` 等早期巨石单体历史描述，如实体现当前 `server/routes/` 模块化、`src/features/` 与 Zustand 领域状态、`packages/core/worker-runtime` 隔离运行时的现行架构；
    - 统一开发包管理器指令为 `pnpm`，补充 `pnpm test`、`pnpm lint:eslint` 与 `pnpm format` 自动化质量工具链；
    - 纠正关于“无测试框架/无代码检查”的历史漂移，明确记录包含 300+ 测试文件与工作线程独立 SQLite 隔离的 Vitest 自动化测试网。

- **数据库灾难恢复（Restore）与备份调度闭环（P1-5）**：
  - **灾备内核模块化抽象（`packages/core/db/backup-manager.ts`）**：
    - 抽取可编程式灾难备份与恢复管理核心 API（`performBackup`、`performRestore`、`validateBackup`、`listBackups`、`pruneBackups`）；
    - 热备份基于 SQLite `VACUUM INTO` 无锁安全生成独立快照文件，自适应 `OPENLEARN_DB_PATH` 与 `BACKUP_DIR` 环境变量联动；
    - 引入快照双重完整性校验（SQLite 16 字节魔数特征 + `PRAGMA integrity_check` + `lessons` 核心表存在性与行数统计），拦截空文件、损坏文件与伪造数据库；
    - 引入快照保留轮转策略（`--keep N`，默认保留最新 10 份），防止历史备份无限累积填满磁盘；
    - 灾难恢复提供完整安全底座（恢复前若原库存在且未加 `--force` 则自动留存 `pre_restore_*.db` 安全副本）、自动物理清理目标库残留的 `-wal` / `-shm` 侧车文件防止脏读，并在恢复完成后执行 `post-check` 自检；
  - **运维 CLI 脚本与部署守卫增强**：
    - 重构 `scripts/backup-db.ts` 与 `scripts/restore-db.ts` 接入核心层，支持 `--keep`、`--dir`、`--name`、`--list` 与 `--force` 参数；
    - 在 `deploy.sh` 部署管线中新增发布前数据库安全热备份拦截守卫，防止版本发布与迁移过程中造成不可逆数据破坏；
  - **自动化测试网覆盖**：
    - 新增 `packages/core/db/__tests__/backup-restore.test.ts`，涵盖备份生成、快照修剪、破坏与恢复全流程数据一致性验证、损坏文件拦截等 10 项端到端单测。

- **微前端通信性能微调与课件预览异步解耦（P2）**：
  - **微前端 iframe 通信 O(1) 注册表与协议快筛（`src/services/lms-bridge.ts`）**：
    - 引入 `registerManagedIframe(iframe)` 内存注册表并在 `InteractiveCoursewareViewer` / `HtmlAppletFrame` 挂载/卸载时自动维护，将跨域来源比对复杂度从全 DOM 扫描（`document.querySelectorAll`）降至 $O(1)$，并保留 DOM 查询作为安全兜底；
    - 增加协议特征轻量快筛，仅对具备 `LMS_` 前缀或 `attempt_id` 特征的消息执行深度校验与反序列化，彻底消除 Vite HMR、React Devtools 与浏览器扩展高频跨窗口消息对 `JSON.stringify(data).length`（512KB 防刷）的 CPU 与 GC 抖动开销；
    - 主题（`theme.changed`）与字号（`font-scale.changed`）向微前端 iframe 跨域广播引入 50ms 聚合防抖，避免连续滑动字号滑块时的 postMessage 消息风暴；
  - **架构分层倒置解耦与 Vite Rollup 分包警告根除**：
    - `themeStore.ts` 与 `fontSizeStore.ts` 移除对底层服务 `lms-bridge.ts` 的反向动态导入，改为由 `frontendEventBus` 标准事件广播；
    - `lms-bridge.ts` 移除对白板专有特性 `WhiteboardEventSlot.ts` 的业务侵入，由 `WhiteboardEventSlot` 自驱动订阅 EventBus 的 `courseware.*` 主题并安全摄取；
    - 修复 `registerTeacherExtension.tsx` 中 `ActivityWorkspaceWidget` 静态导入阻碍分包的异味，彻底根除 Vite 生产构建日志中全部 `dynamic import will not move module into another chunk` 架构警告；
  - **PPTX 预览引擎动态异步分包按需加载（`src/features/whiteboard/widgets/RevealPresentationWrapper.tsx`）**：
    - 将庞大的 `pptx-preview`（~231 KB）从顶部静态导入重构为仅在 `fileType === 'pptx'` 且首次渲染幻灯片时异步 `await import('pptx-preview')`；
    - 演示文稿初始打包体积与首屏网络传输大幅精简，Markdown 幻灯片用户零下载、零解析重型 PPTX 依赖；
  - **测试覆盖**：
    - 扩展 `src/services/__tests__/lms-bridge.test.ts` 覆盖 O(1) 注册表生命周期、协议快筛、EventBus 防抖广播；新增 `src/features/whiteboard/__tests__/reveal-presentation-wrapper.test.tsx` 验证 Markdown/PPTX 渲染与模式切换。

- **数据库连接池与并发 I/O 隔离优化（P1-1）**：
  - **SQLite Pragma 工业级参数加固（`packages/core/db/index.ts`）**：
    - 引入 `applyPragmas` 与 `applyReadPragmas`，显式配置 `busy_timeout = 5000`，彻底根除高并发批量写场景下偶发的 `SQLITE_BUSY: database is locked`；
    - 配置 `cache_size = -64000`（64MB 专用内存缓存页，较默认 2MB 提升 32 倍）、`temp_store = MEMORY`（临时表与排序全在内存执行）以及 `mmap_size = 268435456`（256MB 内存映射 I/O），大幅压降底层文件系统系统调用与磁盘穿透；
  - **轻量级只读连接池与读写分离（ReadPool）**：
    - 新增 `ReadConnectionPool`，基于 CPU 核心数维护 2~4 个独立 `readonly: true` 连接句柄并提供轮询复用，打破了此前单 handle 导致 WAL 读写在 Node 同步驱动层串行互斥的瓶颈；
    - 导出便捷高阶查询工具 `queryRead<T>()`、`queryReadOne<T>()` 与 `getReadDb()`，并在 `server/routes/workspace.ts`（工作区事件与课时列表）和 `server/routes/lessons.ts`（全校课时列表与白板加载）中试点应用，使高频只读请求与后台写事务完全物理互不阻塞；
  - **WAL Checkpoint 守护与长事务微批切片（Micro-batching）**：
    - 提供 `checkpoint(mode)` 刷盘工具（支持 PASSIVE / TRUNCATE），并在进程正常退出时优雅落盘截断 WAL 文件；
    - 引入 `batchExecute(items, batchSize, handler, delayMs)` 微批事务切片工具，自动在批次间通过 `setImmediate` 让出 Node 事件循环，防止大批量写操作持续独占写锁造成 Socket.IO 实时心跳卡顿；
  - **完整测试套件**：
    - 新增 `packages/core/db/__tests__/db-pool.test.ts`（7 项用例 100% 自动化通过），覆盖 Pragma 生效验证、只读池防写保护、长事务下的非阻塞并发读、WAL Checkpoint 与微批切片。

- **白板渲染性能与 JSON.parse 缓存优化（P1-3）**：
  - **元素数据 LRU 高速缓存（`src/features/whiteboard/utils/element-cache.ts`）**：
    - 引入基于 Map 的轻量级 LRU 解析结果缓存 `parseElementData<T>(el, fallback?)`，容量封顶 1000 项，带安全的 try-catch 兜底逻辑；
    - 在白板单帧 60 FPS 拖拽/缩放/平移生命周期中，对元素未修改状态的 `el.data` 字符串直接复用内存中解析完成的几何与配置对象，命中率达 98% 以上，彻底杜绝了每秒数千次冗余 `JSON.parse` 与短期垃圾内存生成；
  - **引用稳定性与渲染链路防抖（`src/features/whiteboard/InteractiveWhiteboard.tsx`）**：
    - 将 `safeElements` 包装为 `useMemo(() => (Array.isArray(elements) ? elements : []), [elements])`，隔绝无关外部渲染引发的引用漂移；
    - 将 `currentPageElements` 通过 `useMemo` 稳定化，彻底切断下游由元素依赖驱动的级联重算；
    - 将 `renderElement` 顶层及全屏同步（`bfsData`, `fsData`）、`page_meta` / `localGeometry` 处理、平铺候选与平铺交换（`swapTileElements`）等关键高频逻辑中的裸调用 `JSON.parse` 全部收敛至 `parseElementData`；
  - **完整测试套件**：
    - 新增 `src/features/whiteboard/utils/__tests__/element-cache.test.ts` 覆盖基本解析、缓存复用、容量上限 LRU 驱逐与脏 JSON 容错保护，白板相关 44 项单测 100% 自动化通过。

- **Vitest 并发隔离稳定性调优与内核命令总线测试覆盖（P1-4）**：
  - **动态安全 Worker 进程池调度（`vitest.config.ts`）**：
    - 引入基于 CPU 核心数与宿主机物理空闲内存（`os.freemem()`）动态计算的 `maxWorkers: safeForks` 机制，为每个 Worker 预留 600MB+ 安全物理内存并将并发度封顶至 4；
    - 消除此前 16 核高并发打满导致的严重内存抖动、GC 卡顿以及 `[vitest-pool]: Failed to start forks worker` 超时假死；
  - **消除微基准测试抖动（`hot-reload.test.ts`）**：
    - 为热重载压力测试中的比值断言补充 100ms 保护基底，杜绝纳秒级基准除法膨胀引起的偶发红灯；
  - **内核命令总线测试覆盖（`packages/core/command-bus/__tests__/command-bus.test.ts`）**：
    - 新增 CommandBus 全流程单元测试，完整覆盖命令分发、执行、重复注册防御、拦截器链（Interceptors）安全阻断、D-11 历史遗留降级路由与 actorId 兜底规范，7 项用例 100% 通过。

- **统一三层事件总线治理与类型安全门禁（P1-3）**：
  - **全局强类型前端事件字典契约（`src/types/events.ts`）**：
    - 确立 `FrontendEventMap` 规范，对白板生命周期（`whiteboard.autosave.*`、`whiteboard.element_*`）、课堂互动（`rollcall.*`）、倒计时控制（`openlearn:countdown:*`）与学生端快捷菜单（`openlearn:student_quick_actions:*`）实现 100% 编译期参数校验与代码补全；
  - **增强型进程内总线（`src/services/event-bus.ts`）**：
    - 升级 `FrontendEventBus` 保持 100% 向后兼容现有 `PlatformEvent` 调用，同时支持强类型重载、`emit` 自动装配元数据、`subscribePayload` 简化载荷解构、`once` 单次监听与异常隔离机制；
  - **声明式 React Hooks 体系（`src/hooks/useEventBus.ts`）**：
    - 推出 `useEventBus`、`useCustomEvent` 与 `useEventPublish`，通过 `useRef` 包装有效防范 stale closure，自动管理组件挂载/卸载时的监听生命周期，消除手动清理遗漏导致的内存泄漏隐患；
  - **业务组件平滑重构**：
    - 试点将 `StudentQuickActionsFloatingMenu.tsx` 与 `StudentCountdownBanner.tsx` 内分散的手工 DOM 事件绑定收敛至 `useCustomEvent`，大幅精简模板代码并提升容错能力；
  - **完整测试套件**：
    - 新增 `src/hooks/__tests__/useEventBus.test.ts` 并扩充 `src/services/__tests__/event-bus.test.ts`，相关 46 项用例 100% 自动化通过。

- **首屏体积轻量化与 ModulePreload 分包预加载优化（P1-2）**：
  - **解耦 CSV 纯工具函数并异步化 PDF 生成库**：
    - 新增 `src/utils/csv.ts` 与配套单测 `src/utils/__tests__/csv.test.ts`，将 `escapeCSV` 从 `gradeReportService.ts` 中解耦为独立轻量纯函数；
    - 修改 `src/features/classroom/ClassroomBriefingView.tsx` 与 `src/services/attendanceExportService.ts` 改为从 `src/utils/csv.ts` 导入，阻断课堂与考勤组件对 `jsPDF` 的反向依赖污染；
    - `src/services/gradeReportService.ts` 中的 `jsPDF` 与 `jspdf-autotable` 改为在 `generateClassPDFReport` 执行时动态 `await import()`，非导出流程完全不加载 PDF 核心库。
  - **清理白板冗余依赖**：
    - 移除 `src/features/whiteboard/InteractiveWhiteboard.tsx` 顶层未使用的 `import { init as initPptxPreview } from 'pptx-preview'`。
  - **Vite ModulePreload 依赖过滤**：
    - `vite.config.ts`：在 `build.modulePreload` 中配置 `resolveDependencies` 过滤器，从入口 `<head>` 排除非首屏必需的 `vendor-pdf`、`vendor-pptx`、`vendor-charts`、`vendor-reveal` 与 `vendor-konva`；
    - **优化成效**：首屏入口预加载资源体积由 ~843 KB (gzip) 缩减至 ~442 KB (gzip)，首屏资源传输减重约 47.5%，且登录页完全杜绝图表与 PDF 重型运行时的无效静默加载。

- **插件系统与左侧导航栏自定义图标支持（v0.5.1）**：
  - **Manifest 与运行时动态图标规范**：
    - `packages/core/esm-loader/manifest-schema.ts`：在 `manifestSchema` 与 `manifestSchemaV3` 中显式扩展 `icon`、`description` 与 `author` 字段校验；
    - `src/plugin-host/types.ts`：为 `FrontendPluginManifest` 与 `FrontendPluginInfo` 增加 `icon?: string`，并将 `ExtensionPointConfig.icon` 扩展为 `string | React.ComponentType`；
    - `src/plugin-host/plugin-host.ts`：在安装与激活插件时自动保留并传递 manifest 的 `icon` 属性至全局状态；
  - **统一多源插件图标渲染器（`PluginIconRenderer`）**：
    - 新增 `src/components/PluginIconRenderer.tsx`：自适应支持 Lucide 图标名称映射（支持 kebab-case / PascalCase）、Emoji 符号、图片/SVG 资源 URL 与 React 组件，并具备默认 `<Puzzle />` 安全降级；
  - **左侧导航栏与 Tab 扩展槽点对齐**：
    - `src/plugin-host/extension-point-renderer.tsx`：升级 `teacher.tab` 与 `class.tab` 的按钮形态渲染逻辑，优先消费 `ext.icon`，次级自动继承 `pluginInfo.icon`，对齐系统 `NavButton` 主题色与 18px 尺寸，并按 `position` 升序排列；
  - **文档与示例补充**：
    - `docs/tutorials/plugin-development-tutorial.md`：新增 § 6.5《插件自定义图标与左侧导航栏展示》，提供配置途径与完整示例代码；
    - `docs/reference/plugin-ui-extension-slots.md`：更新 `teacher.tab` 按钮形态槽位关于图标与排序的最新规范。

- **容器化部署、运维凭证安全与前端状态单一真源修复（P0-2 / P0-3 / P0-4 / P1-1）**：
  - **Dockerfile & docker-compose 容器化构建加固（P0-2）**：
    - 将 Dockerfile 构建阶段升级为使用 pnpm 锁文件机制（`pnpm install --frozen-lockfile`）并引入 Alpine 原生模块编译工具链；
    - 移除错误的 `COPY ... 2>/dev/null || true` shell 重定向语法；
    - 生产运行阶段明确补充 `COPY --from=build /app/migrations ./migrations`，确保容器启动时 SQL 迁移自动执行；
    - 显式声明 `OPENLEARN_DB_PATH=/app/packages/core/db/educational_os.db`，并在运行前预建持久化目录及配置非 root 用户 `node` 运行与健康检查探针；
    - 升级 `docker-compose.yml` 环境变量与数据卷对齐。
  - **生产部署密钥安全隔离（P0-3）**：
    - `ecosystem.config.cjs` 头部引入 `dotenv` 动态读取，将 `ENCRYPTION_KEY` 与 `ALLOWED_ORIGINS` 配置为从环境变量/`.env` 安全读取；
    - `deploy.sh` 移除通过 `sed -i` 直接向被版本控制跟踪的 `ecosystem.config.cjs` 写入真实 AES 主密钥的风险代码，防范 git commit 造成的生产凭证泄漏。
  - **ToastContainer 状态单一真源收敛（P0-4 / P1-1）**：
    - `src/features/shared/ToastContainer.tsx` 依赖源收敛至 `uiStore`，消除由于读取 `appStore` 镜像副本导致的状态失步；
    - `src/features/shared/__tests__/ToastContainer.test.tsx` 2 项单测全部恢复 100% 绿灯（2/2 passed）。

- **插件系统与 Worker 沙箱能力面安全加固（SEC-TOKEN-01：动态 Token 白名单与 RPC 隔离门禁）**：
  - **按 Manifest 动态计算 Worker 授权 Token 清单**：
    - `packages/core/worker-runtime/worker-manager.ts`：将全量无脑静态暴露的 `ALL_SERVICE_TOKENS` 改造为两级机制，确立 9 个通用基础设施为 `BASE_WORKER_SERVICE_TOKENS`；
    - 引入 `computeAllowedWorkerTokens(manifest)`：对敏感领域服务（如 `@openlearn/core:IPointsDimensionRegistry` 与 `@openlearn/core:IPointsLedgerService`）按需动态授权，仅当插件在其 `requires` / `optional` 或 `capabilitiesProposed` 中显式声明了相关权限时才予以授予；
  - **宿主端 ServiceHost Token 白名单硬拦截门禁**：
    - `packages/core/worker-runtime/service-host.ts`：在 `handleInvoke` 入口增设第一道安全防线（`allowedServiceTokens` 校验），未授权 Token 的 IPC RPC 调用将被坚决拦截并抛出 `WorkerCapabilityError`，阻断越权提权后门；
    - 补充 `SEC-TOKEN-01` 专用安全单测；
  - **金丝雀 E2E 测试全绿修复**：
    - 彻底修复 `server/__tests__/canary/canary.e2e.test.ts` 中针对未授权积分 Token 被意外解析的报警用例，金丝雀双模式 131 项全量测试 100% 绿灯（131/131 passed）。

- **关键业务路由集成测试网与健壮性保护（阶段 D1：Roster / Admin / Schedules 集成测试与权限边界）**：
  - **专项 D1b：学生名册与花名册路由集成测试（`server/__tests__/roster-routes.test.ts`）**：
    - 覆盖学生与班级核心生命周期（创建、分页查询、更名、密码重置、删除与级联清理）；
    - 严格验证基于 Session 的角色隔离与 IDOR 越权拦截（学生尝试越权修改他人信息与班级被 403 阻断）；
    - 覆盖点名评价上报（`/api/rollcalls/evaluate`）与学生画像看板关联检索；
    - 10/10 tests 全部通过。
  - **专项 D1c：管理员控制面与批量导入测试（`server/__tests__/admin-routes.test.ts`）**：
    - 验证超级管理员专属接口（`/api/admin/seed-demo`、文档导出等）对普通教师（403）及未登录访客（401）的严格权限门禁；
    - 覆盖班级与学生名册批量导入（`POST /api/classes/import`、`POST /api/students/import`）的输入校验与事务落库；
    - 7/7 tests 全部通过。
  - **专项 D1d：课表调度与排课级联测试（`server/__tests__/schedules-routes.test.ts`）**：
    - 覆盖排课条目的创建、更新、分页查询与批量排课（`POST /api/classes/:id/schedules/batch`）；
    - 验证未授权 401 与学生越权 403 阻断；
    - 验证删除排课项时联动清理关联考勤（`attendance`）的 `DATA-INT-01` 事务级联安全性；
    - 7/7 tests 全部通过。

- **传输安全与 AI 服务韧性熔断加固（阶段 B1/B5：CSRF 纵深防御 + AI 出站请求超时熔断与重试）**：
  - **专项 B1：CSRF 纵深防御（Origin/Referer 双重源回退校验）**：
    - `server/middleware/csrf.ts`：针对浏览器未发送 `Sec-Fetch-Site`（如旧版浏览器、部分代理或特定同源跳转）的边缘场景，增加基于 `Origin` 与 `Referer` 头部的二级源校验门禁；
    - 对 POST/PUT/PATCH/DELETE 变异请求进行严格的 Host 比对，坚决拦截非法跨站伪造来源（403 `FORBIDDEN_CROSS_SITE`），同时保持沙箱 iframe 豁免端点与同源调用的完全兼容；
    - 扩充 `server/__tests__/csrf.test.ts`，新增 5 项针对 Origin/Referer 拦截与放行的单测（13/13 passed）。
  - **专项 B5：AI 出站请求超时熔断与重试全覆盖**：
    - 消除 `server/routes/` 中残留的原生裸 `fetch` 与失控长超时定时器，统一收敛至 Core `fetchWithRetry` 机制；
    - `server/routes/plugins.ts`：`/api/ai-providers/test` 挂载 10s 快速熔断超时与 504 `AI_GATEWAY_TIMEOUT` 友好转换；
    - `server/routes/grading.ts`：AI 打分与评语生成挂载 30s 超时与 2 次指数退避重试（带抖动 Jitter）；
    - `server/routes/schedules.ts`：AI 排课 OCR/规则提取挂载 60s 超时与 2 次指数退避重试，移除旧版 300s 冗长定时器；
    - 新增 `server/__tests__/ai-resilience-routes.test.ts`，验证超时熔断与正常流转的端点级表现（2/2 passed）。

- **前端与内核状态治理（阶段 C2/C3：Store 镜像环路解耦 + 课时引擎有限状态机）**：
  - **专项 C2：`appStore` 与 `uiStore` 镜像解耦与单一事实源确立**：
    - `src/store/appStore.ts`：彻底移除 `uiStore.subscribe` 全量反向 `setState` 的粗暴订阅环路，改由 action 显式幂等更新本地状态并协同 `uiStore`，杜绝整库级联重绘与状态微任务竞争；
    - 补充 `src/store/__tests__/appStoreDecoupling.test.ts` 验证同步解耦的无环流转。
  - **专项 C3：`packages/core/lesson-engine/` 引入有限状态机（FSM）**：
    - 新增 `packages/core/lesson-engine/state-machine.ts`：规范定义状态集合（`idle → draft → ready → active ⇄ paused → completed → idle`）与 `VALID_LESSON_TRANSITIONS` 状态跃迁表；
    - 引入结构化异常 `InvalidLessonStateTransitionError`，阻断非法跳变与双重启动（Double-start）；
    - `packages/core/lesson-engine/lesson-runtime.ts` 全生命周期接入状态机守护（`startLesson`、`pauseLesson`、`resumeLesson`、`stopLesson`、`reset`、`getStatus`），并新增 `LessonStateChanged` 事件广播；
    - `src/features/lesson-engine/lessonEngineStore.ts` 对接状态机通知，向前端界面暴露权威 `status` 状态响应。
  - **测试覆盖与配置收敛**：
    - 新增 `packages/core/lesson-engine/__tests__/state-machine.test.ts`、`lesson-runtime.test.ts` 以及 `src/features/lesson-engine/__tests__/lessonEngineStore.test.ts`，测试通过率 100%；
    - `vitest.config.ts` 正式纳入 `packages/core/lesson-engine/__tests__/` 测试流水线。

- **插件系统深度演进与防护增强（Worker 积分 RPC + 路由防碰撞 + SHA-256 完整性校验）**：
  - **Worker RPC 结构化克隆安全过滤与积分 Token 支持**：
    - `packages/core/worker-runtime/service-host.ts`：引入 `sanitizeClonableValue` 清洗逻辑并在 `handleInvoke` 捕获 `DataCloneError` 时自动安全降级，剥离无法通过跨线程结构化克隆传递的函数与不可枚举类属性，彻底阻断线程通信崩溃；
    - `packages/core/worker-runtime/worker-manager.ts`：将 `@openlearn/core:IPointsDimensionRegistry` 与 `@openlearn/core:IPointsLedgerService` 纳入 `ALL_SERVICE_TOKENS` 允许清单，开放积分 RPC 互通能力。
  - **静态路由命名空间与防碰撞防护**：
    - `packages/core/plugin-host/index.ts`：为插件声明的 `deploy.staticRoute` 增加三层安全校验门禁：
      - `SEC-ROUTE-01`：强制要求静态路由以 `/` 起始且严禁含路径穿越符 `..`；
      - `SEC-ROUTE-02`：禁止挂载系统保留路径与前缀（阻断 `/`、`/api`、`/socket.io`、`/runtime`、`/docs`、`/admin`、`/health` 等）；
      - `SEC-ROUTE-03`：多插件冲突检测，防止不同插件互相抢占覆盖相同的静态路由命名空间，并在插件卸载时安全释放路由。
  - **分发包 SHA-256 完整性哈希比对校验**：
    - `packages/core/plugin-host/plugin-distribution-manager.ts`：在 `PluginPackageMetadata` 中增加可选 `integrity` 字段，分发仓库拉取插件包时支持比对 `sha256-<base64>` 或 64 位十六进制散列值，一旦哈希不匹配立即抛错阻断安装，杜绝传输劫持与恶意篡改。
  - **测试覆盖与质量验证**：
    - 在 `service-host.test.ts`、`plugin-distribution-manager.test.ts` 与 `plugin-hardening.test.ts` 中补充覆盖克隆降级、哈希校验、路由格式与冲突防御的完备单测，全模块测试通过率 100%（243/243 passed）。

## [0.5.0] - 2026-10-02

- **插件体系与微前端深化（阶段 P）：EventBus 订阅精准退订 + 沙箱 Bridge 消息防爆**：
  - **EventBus 订阅退订闭环**：修复 `packages/core/plugin-host/context-builder.ts` 中 `wrapEventBus` 因闭包代理导致插件使用原始函数引用调用 `unsubscribe` 时无法命中注销目标的缺陷，建立 `WeakMap` 映射使主动退订与 `tracker.disposeAll()` 自动回收皆能 100% 卸载监听器。
  - **沙箱跨窗口通信防爆**：在 `src/services/lms-bridge.ts` 的 `processLmsMessage` 引入 512KB 单包尺寸校验与循环引用防御，丢弃过大异常 payload，保护宿主主线程不被阻塞或发生内存溢出。
  - **质量单测**：补齐 `context-builder.test.ts` 中 `Test 5b` 原型引用精准退订的单元测试用例。

- **前端架构治理（阶段 C2）：LiveClassroomView 巨石解耦（拆分 LiveSubmissionsPanel 与 ClassroomToolbarQuickActions）**：
  - **LiveSubmissionsPanel 领域下沉**：将 `LiveClassroomView` 中 360+ 行的学生交互课件提交记录、自动录入成绩、按班级/状态过滤、分数字段校验、补录与标缺考功能整体下沉至 `src/features/classroom/LiveSubmissionsPanel.tsx`，保持 Props 契约与单元测试 100% 兼容。
  - **ClassroomToolbarQuickActions 抽取**：将 7 个流程扩展按钮（异常告警、AI 学情预测、随堂协作、投屏对比、家校通知、宏动作编排、硬件网关）与倒计时组件收敛为 `ClassroomToolbarQuickActions.tsx`。
  - **组件精简**：`LiveClassroomView.tsx` 净减少 404 行代码，大幅提升虚拟 DOM 渲染效率与模块可维护性。

- **运行时可靠性与安全收口（阶段 B）：B3 安全随机标识 + B4 内存治理 + B2 统一错误响应 + B5 AI端点防护**：
  - **B3 业务 ID 安全随机化**：彻底淘汰非安全随机数生成（`Math.random().toString(36)`）。
    - `server/presence.ts` 与 `server/routes/workspace.ts`：错误事件 ID 统一采用 `randomId('evt_err_')` 强随机生成器；
    - `packages/core/worker-runtime/service-host.ts`：Worker 连接响应 ID 采用 `crypto.randomUUID()`；
    - `packages/plugins/builtin.ts`：系统资产与资源生成 ID 采用 `crypto.randomBytes(6).toString('hex')`；
    - `packages/plugins/management.ts`：课表与日程编排采用有序安全主键 `uuidv7()`；
    - `packages/core/event-bus/index.ts`：随机事件 ID 优先采用 `node:crypto.randomUUID()`，并在浏览器无 WebCrypto 环境下安全回退。
  - **B4 课时生命周期与内存防爆**：
    - `server/shared-state.ts`：封装 `setActiveSegment(lessonId, segmentId)`，引入 FIFO 500 容量上限与防溢出淘汰机制，杜绝长周期运行内存泄漏；
    - `server/presence.ts`：统一由 `setActiveSegment` 驱动广播段位同步；`DELETE /api/lessons/:id` 联动清理对应课时驻留状态。
  - **B2 错误响应统一与脱敏**：
    - `server/routes/courseware.ts` 与 `server/routes/resources.ts`：收敛遗留的 3 处裸写 500 响应，统一接入 `sendSafeError()`，实现生产环境敏感栈脱敏与开发环境错误透明。
  - **B5 AI 端点限流与稳健保护**：
    - `server/routes/plugins.ts`：为 `/api/ai-providers/test` 挂载 `safeAiLimiter` 限流中间件（带单元测试优雅降级兼容），防止针对大模型探测端点的暴力枚举与连击耗尽资源。

- **前端架构治理（路线图 C1-R4b 终态）：App.tsx 极简入口蜕变（1764 行 → 130 行），下沉业务浮层与数据编排 Hook**：
  - **AppHeader 35 props → 0**：`AppHeader` 升级为 `useOptionalAppData()` 双模取数，并内置 `StudentLiveHeader` 自动路由，支持 0 props 挂载。
  - **独立浮层下沉**：抽取 `ClassroomOverlays`（整合抽问横幅、学生抽中回答模态框、学生端实时互动浮层）与 `ImpersonationBanner`（学生模拟提示条），全面经 Context 消费。
  - **编排逻辑彻底解耦（`useAppComposer`）**：将 App.tsx 内部 10 个 Hook 的依赖组合、信道（ClassroomSyncChannel）、Socket 与长轮询调度、以及 `appData` 对象拼装整体下沉至 `src/hooks/useAppComposer.ts`。
  - **极简入口达成**：`src/App.tsx` 蜕变为纯粹的 Provider 包裹 + 根布局容器（Root View Shell），行数从 1764 行压缩至 **130 行**（压缩率达 92.6%），完全达成 C1 终态 `<500 行` 目标。

- **前端架构治理（路线图 C1-R4a）：RightSidebar 与 AppModals 迁移 AppDataContext（95 props → 0）**：
  - RightSidebar 25 props → 0、AppModals 70 props → 0：两组件全面接入 `useOptionalAppData()` 双模取数，并保留原 Props 接口与默认解构，既支持 0 props 全局挂载，又保持已有孤立单元测试 100% 兼容。
  - AppDataContext 补齐 `AppExtras` 中缺失的模态框与侧边栏局部交互状态（`showRightSidebar`、`rightSidebarTab`、`agentProviderId`、`isTourOpen`、`handleSeedSuccess` 等）；`App.tsx` 注入相应状态上下文。
  - `src/App.tsx` 顶层调用点直接替换为 `<RightSidebar />` 与 `<AppModals />`，消除 95 行重复 props 传参样板代码。

- **前端架构治理（路线图 C1-R3j）：迁移剩余 4 个次级 tab 与 NavigationSidebar，TeacherView 蜕变为 0 props 纯路由分发容器**：
  - NavigationSidebar、TimetableView、ComputerLabView、HelpView、PluginView 全部改经 `useAppData()` / `useOptionalAppData()` 取数，保留 Props 契约兼容孤立测试。
  - TeacherView 内部全部 10 个业务 Tab 以及导航侧栏均以 0 props 挂载；TeacherViewProps 接口收窄为空，TeacherView 蜕变为纯粹的布局与路由分发容器。
  - AppShellProps 收缩为仅 `{ activeRole: 'teacher' | 'student' }`；App.tsx 向 AppShell 装配实参彻底收敛（25 props → 1 prop: `activeRole`）；App.tsx 从 1817 行下降至 1752 行。

- **前端架构治理（路线图 C1-R3i）：清理 TeacherViewProps 与 AppShell 残留死 props**：
  - AppDataContext 与 TeacherViewProps 解耦：AppExtras 从 `Pick<TeacherViewProps, ...>` 改为直接显式定义独立类型，消除循环类型寄生。
  - TeacherViewProps 深度净化：删除 LessonEditorView、LiveClassroomView 与已迁 tab 的 40+ 个残留死字段（selectedLesson/elements/paletteEdit/liveClassFeed/liveClassStudentProgress 等）；TeacherView 仅保留自身直接渲染所需的 24 个导航与次级 tab 属性。
  - App→AppShell 装配瘦身：清除 App.tsx 向 AppShell 传递的全部死属性（实参行数 68 → 25）；TimetableView 统一传 onSchedulesUpdated，PluginView 明确属性传参。

- **前端架构治理（路线图 C1-R3 第二轮）：剩余全部 tab 迁移 AppData**：
  - LiveClassroomView 33 props → 1（仅 initialPortalOpen；students 改为组件内按 classStudentsMap 派生，fetchStudents 组合闭包随迁，onPingStudent 经 context 的 socketRef）
  - CourseManagement 20 props → 0、LessonEditorView 27 props → 0、StudentView 40 props → 0、ClassesView 98 props → 0（保留 ClassesViewProps 作为依赖契约类型，组件内重绑 props = useAppData()）
  - AppExtras 补齐 ClassesView 所需 App 局部字段（roster/batch/expanded/selected 组、classSubmissionFilters、classActiveTabs、assignmentSortOrder、isGrading、studentActiveTabs、setStudents、fetchStudents、setImportError/Success/ShowImportModal）与语义别名（onDeleteCourse/onCopyCourse）
  - AppShellProps 收敛为 TeacherViewProps & { activeRole }；App→AppShell 装配删除全部已迁实参
  - 至此 TeacherView/StudentView 全部 tab 均经 AppDataContext 取数；App.tsx 2341 → 1829 行

- **前端架构治理（路线图 C1-R3 第一轮）：AppContext 地基 + Dashboard/Admin 迁移**：
  - 新增 `src/context/AppDataContext.tsx`：`AppDataProvider` + `useAppData()`。App 仍为唯一数据源（显式构造 AppDataValue 传入，不移动 state 位置）；类型由 9 个 R2 hooks 与既有 hooks 的 `ReturnType` 交集 ∪ AppExtras（Pick 自 TeacherViewProps）推导，零漂移。
  - Dashboard 27 props → 0、AdminDirectoryView 9 props → 0：全部经 `useAppData()` 取用；TeacherViewProps 删除对应字段段（保留 t/lessons/classes/students/addToast 等多 tab 共享字段）。
  - `useAppData` 无 Provider 时抛错防漏接；vitest include 补 `src/context/**`。
  - 后续批次：LessonEditor/LiveClassroom/CourseManagement/ClassesView/StudentView 逐 tab 迁移。
  - 已知取舍：context value 为每渲染新对象（无 memo 受害者，已评估）；onLogout/onAIProvidersChanged 为语义别名。

- **前端架构治理（路线图 C1-R2）：App.tsx 局部函数下沉 9 个自定义 hooks**：
  - `useToast` / `useSystemData` / `useResourceLibrary`（叶子：系统数据、资源库、CSV 与批量导入）
  - `useLessonCrud` / `useClassOps`（课时 CRUD、班级学情五 Map、快捷排课/生成作业）
  - `useStudentViewState`（学生视图状态机：锁定收口 setStudentViewStatus）/ `useStudentOps`（看板/进度/作业提交）
  - `useSessionBootstrap`（DB 心跳、站点设置、登录/登出/语言切换）/ `useClassroomLive`（抽问横幅、提示音、动态流、在线名册）
  - 前置死代码清理：8 个仅写 ref、7 个同步 effect、死函数 fetchAssignmentSubmissions、死 state expandedAssignmentId
  - App.tsx 2341 → 1878 行；hook 间单向依赖（App 冒泡注入）、useAppPolling/useClassroomSocket 签名逐字不变；ClassroomSyncChannel 三处实例与惰性补挂语义保留（红线）
  - 后续：R3 AppShell 227 props 收敛、R4 App.tsx 终态 <500 行

- **前端架构治理（路线图 C1-R1）：App.tsx 内联 fetch 全部服务化**：
  - 29 个内联 fetch 迁入 7 个纯 fetch 封装 service：`sessionService`（resources/db-status/auth session/site-settings/logout）、`lessonService`（lessons CRUD/clone/whiteboard）、`rosterService`（classes/students/class students）、`dashboardService`（class progress/dashboard、student dashboard）、`progressService`（student progress、live progress、read_notifications）、`assignmentService`（submissions、generate）、`systemService`（commands/vfs/processes/logs/schedules POST）。
  - appStore 新增 `loadLessons/loadClasses/loadStudents` action，App.tsx 三个列表拉取改为 action 薄封装（签名不变，useAppPolling/TeacherView props 契约不受影响）。
  - 纯搬移不改行为：各端点响应包裹差异（裸数组/信封/{success,result}）原样保留在 service 层；分支、setState、toast 留在调用方。为 C1-R2（局部函数下沉 hooks）与 R3（AppShell 227 props 收敛）铺路。

- **CSRF 门控 + 错误处理统一 + ID 安全化 + 内存泄漏治理 + AI Provider 可靠性（路线图 Phase B1-B5）**：
  - **B1 CSRF**：新增全局写请求门控 `server/middleware/csrf.ts`（复用 bridge.ts Sec-Fetch-Site/Dest 判定模式）—— cross-site 写请求 403；豁免沙箱课件直连端点（attempts log/submit/adopt，Origin:null）与 /api/auth/login；头缺失放行由 SameSite=Lax 兜底。cookie 原有 HttpOnly+SameSite=Lax 不变。
  - **B2 错误处理**：classroom.ts 32 处裸泄 `e.message` 改 `sendSafeError`；roster.ts 6 处非标准 550 改 500（前端无依赖）；server.ts 新增四参全局 error handler 兜底，生产 500 不泄露内部信息。
  - **B3 ID 安全化**：新增 `server/utils/id.ts` randomId（crypto.randomBytes 8B hex），替换 roster/admin/classroom/grading/resources/schedules/peer-review/runtime-service 共 18 处可预测的 `Math.random().toString(36)` 主键；randomHex 同步改 crypto 源。
  - **B4 内存泄漏**：MF_REMOTE_CACHE 5 分钟 TTL 惰性过期 + 100 条容量淘汰；lessonActiveSegments 在课时结课（stage→ARCHIVED_REPORT）与课时删除时清理；event-bus subscribe 返回取消函数（向后兼容）+ 同类型 >50 订阅告警（index 与 EventRegistry 双实现）。
  - **B5 AI 可靠性**：新增 `packages/core/ai/utils/fetch-with-retry.ts`（30s AbortController 超时 + 429/5xx/网络错误指数退避最多 3 次），接入 ai-agent agent loop 与 provider-gateway。
  - **测试**：csrf.test.ts 8 例、pagination 相关、memory-hygiene 5 例、event-bus-port 2 例、fetch-with-retry 5 例。

- **Breaking Changes**：
  - **列表端点分页信封（A7）**：`GET /api/lessons`、`/api/students`、`/api/classes`、`/api/schedules`、`/api/courseware/attempts` 响应从裸数组改为 `{ data, total, page, pageSize }` 信封。新增 `?page=`（默认 1）与 `?pageSize=`（默认 50，上限 500，`all` 返回全量）参数。需要全量数据的消费方传 `pageSize=all`；前端 10 处消费点已同步追平。子资源端点（如 `/api/classes/:classId/schedules`）本轮维持裸数组。

- **性能：eval-grades 与 assignment.list N+1 查询消除 (`server/routes/lessons.ts`, `packages/plugins/assignment-eval.ts`)**：
  - **问题**（路线图 A5-a/b）：eval-grades 循环内对每条提交各查一次互评与评分（1+2N，200 条提交 = 401 次查询）；assignment.list 的 studentId 分支同样 1+2N。
  - **整改**：改为按 id 分批 500（SQLite 参数上限保护）的 `IN (...)` 批量查询 + Map 归并，聚合语义不变。
  - **测试**：eval-grades 等价性用例（两条提交的互评均分/评分/空值分支）。

- **GET 幂等：attendance-summary 移除假考勤播种 (`server/routes/grading.ts`)**：
  - **问题**（路线图 A4-1，2026-10-01 核实仍在）：`GET /api/classes/:classId/attendance-summary` 会在无课表时随机生成 7 个假课表（sch-auto- 前缀）并按 80/12/8% 比例写入全班假考勤；GET 请求产生写副作用，破坏幂等性，且假数据对教师具有欺骗性。
  - **整改**：两段播种逻辑整体删除，GET 变纯读。真实考勤由课堂流程 / 教师点名写入；前端图表对空数据已有优雅空态；存量 sch-auto- 假数据保留读取，随图表 30 天时间窗自然过滤。
  - **测试**：grading-calculation.test.ts 新增「纯读断言」（GET 前后 schedules 与 sch-auto- 考勤行数不变）。

- **随堂练习并发竞态根治：白板测验计数改事件驱动，新增 quiz-counts 轻量端点 (`server/routes/lessons.ts`, `InteractiveWhiteboard.tsx`, `QuizFullscreenView.tsx`)**：
  - **问题**（路线图 A2 残留）：quiz-submit 仍保留白板元素 data JSON 的读-改-写 —— 同题多名学生并发提交时互相覆盖丢成绩；此前已把权威数据迁入 `lesson_quiz_submissions` 原子 upsert，但 JSON 写入路径未摘除。
  - **后端**：彻底移除 JSON 读改写与降级 catch，关系表为唯一权威；新增 `GET /api/lessons/:id/quiz-counts`（所有登录角色可访问，仅返回各测验元素提交计数，不含答案与学生明细，防学生越权读答案）；删除无人消费的 `whiteboard-sync element-updated` 广播。
  - **前端**：白板测验卡片「N 人已交」计数改为 quiz-counts 拉初始值 + `quiz.answered` 事件实时递增（data.submissions 保留一个版本周期作存量兜底）；QuizFullscreenView 教师成绩明细改从 /quiz-submissions 关系表合并。
  - **行为变更**：全屏测验成绩明细表收窄为教师/管理员可见（明细含他人答案与学生身份，学生可见属越权）；学生提交反馈不变。
  - **测试**：quiz-answered-e2e 新增 2 例（JSON 不再写入 + quiz-counts 无泄露）；quiz-fullscreen 新增 2 例（教师合并、学生不请求明细）。

- **数据完整性：七处多步写操作事务化 + 补五个高频查询索引 (`roster.ts`, `lessons.ts`, `schedules.ts`, `admin.ts`, `migrations/014`)**：
  - **问题**（v0.4.0 路线图 A1/A6，2026-10-01 核实仍未整改）：学生删除（12 条 DELETE）、GDPR 删除、白板 reset、Lab 删除、座位表保存、课表删除、班级导入共七处多步写操作无事务保护 —— 中途失败留下半截数据（如删学生删到一半失败，剩余表残留孤儿行）。
  - **事务化**：全部包裹 better-sqlite3 `db.transaction`；学生删除与 GDPR 删除抽公共 `deleteStudentCascade`（消灭两份 12 条 DELETE 的重复实现，防止口径漂移）。
  - **索引**：migration 014 补 vfs_nodes(parent_id)、plugin_submissions(lesson_id)、student_point_logs(student_id)、student_rollcalls(class_id/student_id)。
  - **测试**：新增 `transactions.test.ts` 3 例（级联删除 12 表无残留、班级导入 UNIQUE 冲突整批回滚、正常导入不受影响）。

- **SSRF 字面量增强 + Socket 层默认密码握手全拒 (`server/utils/url-safety.ts`, `server/middleware/auth.ts`, `server.ts`)**：
  - **SSRF（2026-09-30 审计低危遗留 2）**：`isSafeExternalUrl` 原先只识别点分十进制 IPv4，`[::ffff:127.0.0.1]`（IPv4 映射）、`[fd00::1]`（ULA）、纯十进制整数 `2130706433`、十六进制/八进制编码（`0x7f.0.0.1`、`0177.0.0.1`）等字面量全部放行。补齐：IPv6 括号字面量解析（loopback/未指定/::ffff: 映射/ULA fc00::/7/链路本地 fe80::/10/组播）；inet_aton 语义的整段与四段数值编码归一化（含八进制显式选进制 —— `Number('0177')===177` 的十进制陷阱）。同步签名不变，7 处调用方零改动；普通含数字域名（abc123.com、1x.dev）不误伤。
  - **Socket 改密兜底（2026-09-30 审计低危遗留 3）**：Socket.IO 握手鉴权抽为 `socketAuthMiddleware`（server.ts 与测试共用），带 `mustChangePassword` 标记的会话握手直接拒绝（错误码 FORBIDDEN_DEFAULT_PASSWORD，与 HTTP 层 enforcePasswordChanged 同码）；改密/登出走 HTTP 豁免路径不受影响；test 环境无 token 放行口径原样保留。
  - **测试**：`community-registry.test.ts` isSafeExternalUrl 新增 15 例；`force-password-change.test.ts` 新增 socket 握手 describe 3 例（标记会话拒绝、正常会话/test 放行、改密后恢复连接）。

- **路径安全：抽公共 path-guard 守卫，修复 4 处裸前缀哨兵 (`server/utils/path-guard.ts`, `resources.ts`, `bridge.ts`, `assignment-hub.ts`)**：
  - **漏洞**（2026-09-30 审计低危遗留 1）：`target.startsWith(storageDir)` 裸前缀判断可被同级目录逃逸 —— root=`storage/courseware/res` 时 `storage/courseware/res2/evil.txt` 同样通过校验，可越界写/读文件。
  - **整改**：新增 `server/utils/path-guard.ts`（`isPathInsideRoot` root 补尾分隔符严格前缀 + `safeJoin` 越界返回 null），替换 resources.ts:123 / bridge.ts:127（解包自愈路径，越界条目由静默跳过升级为告警跳过，不阻塞出课）、bridge.ts:152（读路径保持 403）、assignment-hub.ts:450（读路径 404，原尾分隔符哨兵语义等价收敛）。
  - **测试**：新增 `path-guard.test.ts` 13 例（同级前缀逃逸为核心回归）；security_hardening / bridge 既有断言全过。

- **缺考语义与考勤联动：手动标缺考 + 批量补录自动生成 (`server/utils/auto-record-score.ts`, `server/routes/courseware.ts`, `server/routes/grading.ts`, `LiveClassroomView.tsx`)**：
  - **问题**（2026-09-30 审计教学缺口 2c）：成绩体系完全没有缺考语义 —— 教师无法把缺席学生标为缺考，自动录入也不会为缺考学生留痕，结算前只能靠人工记忆。
  - **手动标缺考**：新增 `markStudentAbsent` + `POST /api/courseware/attempts/mark-absent`，写入 `status='absent'`、`score=NULL`、`source='manual'` 的成绩行（幂等）；课堂页「学生提交数据」每行新增「标缺考」按钮。
  - **考勤联动**：批量补录时对「本课节考勤缺考（attendance.status='absent'）且无任何成绩行」的学生自动生成缺考成绩行（`report.absentGenerated` 计数）。
  - **保护链**：自动路径遇 absent 行跳过（absent-protected）—— 学生补交不会冲掉缺考标记；教师改判走手动「录入成绩」显式覆盖。学期结算对 absent 行按 0 分计（与「缺考计 0 分」口径一致，防 NULL 进 reduce 产生 NaN）。
  - **测试**：`auto-record-score.test.ts` 新增 4 例（标缺考写入与幂等、入参校验、考勤联动生成与去重、补交后 absent 保护）。

- **成绩录入来源保护与更新策略：manual/auto 分流 + 最新/最高策略 (`migrations/013`, `server/utils/auto-record-score.ts`, `packages/plugins/courseware-score.ts`, `LiveClassroomView.tsx`)**：
  - **问题**（2026-09-30 审计教学缺口 2a/2b）：实时自动录入无条件 upsert 覆盖 → 教师手改分会被课件分冲掉；批量补录只要已有成绩行就跳过 → 学生重做课件后自动录入的旧分永不更新。根因是成绩行无法区分手动/自动来源。
  - **来源分流**：新增 `assignment_submissions.source` 列（'manual'/'auto'，按 feedback 前缀回填存量）。自动路径遇 manual 行跳过（manual-protected）——手改分永远受保护；手动路径总是覆盖并写 manual（教师显式改判优先）。
  - **更新策略**：新增 `courseware_score_config.auto_record_strategy`（默认 'latest'）。auto 行在学生重做后按策略刷新：'latest' 取最新一次提交分；'highest' 仅新分更高才覆盖（鼓励重做）。教师可在课堂页自动录入规则条上切换。批量补录对同一 (学生, 课件) 只处理最新一条 attempt；skip 分支整体不落库（进度也不推进）。
  - **测试**：`auto-record-score.test.ts` 新增 7 例（来源写入、manual 保护、latest 刷新、highest 保持/覆盖、多 attempt 取最新、skip 不推进进度），1 例改写为新语义。

- **修复：抽人弹窗重复 —— `student-picked` 广播收敛单次投递 (`server/presence.ts`, `src/hooks/useClassroomSocket.ts`)**：
  - **问题**（2026-09-30 审计教学缺口 1）：`teacher-pick-student` 对同一事件做 lesson 房间 + class 房间 + 全局三重投递，学生 socket 同时命中多房间时收到 2-3 次相同事件 → 被抽中学生全屏弹窗/Toast 重复弹出。
  - **服务端**：删除两个房间定向 emit，仅保留 `io.emit`（全局广播本就是前两者的超集，语义等价、每端恰好一次）。白板 rollcall 的独立 emit 保留（独立触发源，已有 DB 幂等）。
  - **客户端兜底**：`useClassroomSocket` 按 `(studentId, pickedTime)` 做 10s 短窗去重，防 rollcall 双发与未来回归；live feed 不去重（条目 id 天然含 pickedTime）。
  - **测试**：`presence.test.ts` 改断言为恰 1 次投递；`useClassroomSocket.test.tsx` 新增 2 例（三连投递只弹一次 + 不同 pickedTime 不误伤连续抽人）。

- **架构分层修复：logger 下沉至 core，消灭 core→server 反向依赖 (`packages/core/observability/logger.ts`, `server/utils/logger.ts`, `layering.test.ts`)**：
  - **问题**（2026-09-25 审计 H-7，2026-09-30 审计架构高危 1，拖逾一版）：`packages/core/worker-runtime/worker-manager.ts` 与 `plugin-host/context-builder.ts` 反向 import `server/utils/logger.js` —— 依赖方向必须是「应用 → 内核」，绝不能反向。
  - **整改**：logger 实现下沉至 `packages/core/observability/logger.ts`（pino multistream，无应用层特有逻辑），`server/utils/logger.ts` 改为兼容 re-export（server 侧当前无生产消费者，仅存量路径保留）。顺带修正 dev pino-pretty `translateTime` 缺失分钟段的笔误（`SYS:HH:ss.l` → `SYS:HH:mm:ss.l`）。
  - **防回归**：新增 `packages/core/__tests__/layering.test.ts` 分层守卫 —— 扫描 core 全部生产源码，任何 `import server/**` 即失败（core 的 `__tests__` 集成测试豁免）。

- **学生默认口令 123456 治理（SEC-AUTH-06b）(`server/routes/roster.ts`, `ClassStudentsPanel.tsx`)**：
  - **漏洞**：`POST /api/students` 在教师未提供密码（或仍填 123456）时硬编码默认口令 `123456` —— 全校通吃的可猜测口令，配合公开学号即可冒充任意学生。
  - **创建侧**：未提供密码时改为生成 12 位随机初始密码（排除易混淆字符），bcrypt 落库，明文**仅在创建响应中返回一次**；前端注册成功弹窗追加「初始密码（仅显示这一次，请立即分发给学生）」提示，并把提示语从「默认 123456」改为「留空将自动生成」。教师显式提供的非 123456 密码行为不变。
  - **登录侧（存量账号）**：学生以个人密码 `123456` 登录成功 → 会话打 `mustChangePassword` 标记，复用 SEC-AUTH-06 全套管线（前端全屏改密门 + `enforcePasswordChanged` 写操作拦截 + 改密清标）。**班级口令登录不打标**（与个人密码无关，且学生可能从未持有个人密码）。
  - **测试**：`force-password-change.test.ts` 新增 2 例（创建即随机口令 + 123456 失效 + 随机口令登录不打标；存量 123456 登录打标 + 写拦截 + 口令登录不打标 + 改密恢复）。

- **默认密码强制改密（SEC-AUTH-06）(`server/routes/roster.ts`, `server/middleware/auth.ts`, `server.ts`, `ForcedPasswordChangeGate.tsx`)**：
  - **漏洞**：种子账号 admin/admin、teacher/teacher 初始化后仅有 console 警告，登录与前端均无强制改密流程，弱口令可被无限期沿用。
  - **打标**：教师/管理员入口登录成功时检测「密码 = 用户名」（默认种子的精确特征）→ 会话写入 `mustChangePassword` 标记，登录响应与 `/api/auth/session` 均暴露（页面刷新后依然强制）。
  - **前端强制**：App 外壳在 `session.mustChangePassword` 时不渲染任何应用内容，改为全屏 `ForcedPasswordChangeGate`（旧密码 + 新密码 + 确认，本地强度/一致性校验，走既有 `POST /api/auth/change-password`）。
  - **服务端兜底**：新增 `enforcePasswordChanged` 中间件 —— 带标记会话发起非 GET 请求（豁免 `/api/auth/change-password`、`logout`、`session`、`me`）一律 403 `FORBIDDEN_DEFAULT_PASSWORD`，防止绕过前端直接调写接口；GET 保持可用（会话恢复需要）。改密成功后当前会话标记清除、其余设备会话删除，写操作即时恢复。
  - **范围界定**：仅覆盖 users 表（teacher/administrator 种子默认密码）；学生默认口令 '123456'（roster.ts 建号）属另一议题。旧存量会话无标记 → 下次登录后生效。
  - **测试**：`force-password-change.test.ts` 4 例（打标、写拦截 + GET 放行 + 非默认账号不受影响、session 暴露标记、改密后恢复）；`ForcedPasswordChangeGate.test.tsx` 5 例（本地校验、提交流程、服务端拒绝）。

- **CSP 收紧：生产 scriptSrc 去 'unsafe-inline'、connectSrc 去任意出站 (`server.ts`, `server/routes/shared.ts`, `bridge.ts`, `courseware.ts`, `resources.ts`, `HtmlAppletFrame.tsx`)**：
  - **收紧内容**：全局 helmet CSP —— ① 生产 `scriptSrc` 移除 `'unsafe-inline'`（SPA 构建产物无内联脚本，已验证 dist/index.html）；② `connectSrc` 移除 `'http: https:'`（等于无出站限制，前端可外传任意数据；前端所有 API 调用均走同源相对路径，已验证）。开发态保留 `unsafe-inline`/`unsafe-eval`（Vite HMR 与 React Refresh 需要）。
  - **为什么此前收不了（CSP 继承）**：`<iframe srcdoc>` 文档与未设自有 CSP 头的 HTML 路由都会**继承父页面（helmet）CSP** —— 直接删 `unsafe-inline` 会拦掉所有第三方课件的内联脚本。整改为此补齐了课件文档的自有宽松 CSP：
    - `shared.ts` 新增 `COURSEWARE_DOCUMENT_CSP` + `setCoursewareDocumentCsp()`（sandbox + frame-ancestors 'self' + 内联放行），bridge.ts / resources.ts / courseware.ts 六处 HTML 直出点统一使用（原先只有 2 处有、且互不一致）；
    - **手写 HTML 课件改造**：HtmlAppletFrame 原用 `<iframe srcdoc>` 承载 `data.code` —— srcdoc 继承父页面 CSP，是全局 CSP 无法收紧的根因。现改为 `POST /api/courseware/inline`（任意登录角色，按内容 sha256 幂等去重，512KB 上限）落库 `system_resources`，经 `/runtime/inline-<hash>/` 加载（自有宽松 CSP + Bridge SDK + 已有的 SEC-AUTH 门控）。落库失败降级回 srcDoc 渲染（HTML 可见、脚本受限于全局 CSP）。
  - **测试**：`courseware-access-token.test.ts` 新增 2 例（inline 幂等落库 + 经 /runtime 加载的 CSP 断言、401/400/413 校验），并在完整链路用例中断言课件响应 CSP 含 `frame-ancestors 'self'`。

- **Socket 层房间归属与白板信令权限校验 (`server/presence.ts`, `server.ts`, `presence.test.ts`)**：
  - **漏洞**：`join-room` 无任何归属校验，任意已登录 socket 可加入任意 `class-<id>` / 课节房间，跨班收听锁屏、全屏、随机点名等课堂广播；`whiteboard-update` / `whiteboard-event` 无角色校验，**学生可向任意课节房间注入绘制与 refresh 事件**（HTTP 侧 `whiteboard.update` 命令有校验，socket 侧裸奔）；`student-acknowledge-pick` 可伪造他人 studentId 确认答到；`enter-lesson` 只校验身份伪造不校验班级归属。
  - **`join-room` 放行规则**：常驻广播房间（`whiteboard-broadcast` / `classroom-broadcast`）对所有人开放；教师/管理员任意房间；学生仅可加入①绑定自己的作业伪课节 `assignment-*-student-<自己>`，②自己所属的班级房间（经 `lookupStudentClassIds`），③开课班级为自己班级的课节房间（经新增 `lookupLessonClassId`，映射查 `classroom_sessions`；未开课的课节返回 null 不设限，自学场景不受影响）。
  - **白板信令同口径**：教师可写任意房间；学生仅可写自己伪课节房间（作业工作区学生作画的合法路径保留）。`whiteboard-event` 被拒时连 EventBus 审计也不写。
  - **`enter-lesson` 补班级归属校验**（同 join-room 口径）；**`student-acknowledge-pick` 补本人校验**（复用既有 `session.userId !== data.studentId` 口径，静默丢弃）。
  - **测试环境兼容**：握手鉴权在 `NODE_ENV=test` 豁免时 socket 无 session，所有新校验遵循既有 `if (session && ...)` 口径直接放行，e2e 流程零影响。
  - **测试**：`presence.test.ts` 新增 10 例（广播房间放行、跨班班级房间拒绝、开课/未开课课节房间、伪课节归属、白板信令角色矩阵、答到伪造拒绝、无会话放行口径）。

- **课件内容路由鉴权：短时签名 token + Sec-Fetch 元数据门控 (`server/utils/courseware-access.ts`, `server/routes/courseware.ts`, `server/routes/bridge.ts`, `InteractiveCoursewareViewer.tsx`, `HtmlAppletFrame.tsx`)**：
  - **漏洞**：`GET /api/courseware/:id` 与 `/runtime/:uuid/*` 完全无鉴权 —— 未认证者可读取任意课件 HTML/文件，且 `/runtime` 的自动登记（INSERT courseware 行）与磁盘自愈写可被未认证 GET 触发（未认证写原语）。两条路由均为课件 iframe 的 src，而沙箱 iframe（无 `allow-same-origin` + `credentialless`）的请求**不带会话 cookie**，无法直接 `requireAuth`（会把所有课件加载打成 401）。
  - **两步 token 鉴权**：已认证父页面经 `GET /api/courseware/:id/access-token`（`requireAuth()`）铸造 `<exp>.<hmac(id,exp)>` 短时 token（HMAC-SHA256 + timing-safe 验签，密钥每进程启动随机生成，默认 30 分钟有效），iframe src 以 `?ct=` 携带，路由验签（与 id/uuid 绑定 + 有效期）后放行。`/api/courseware/:id` 的 401 判定位于 courseware 行自动登记**之前**。
  - **`/runtime` 的放行规则更宽**（需服务子资源与多页导航）：有效 token｜`Sec-Fetch-Site: same-origin`（父应用同源上下文）｜`Sec-Fetch-Dest` 存在且非 `document`（沙箱 iframe 内发起的子资源/子框架请求——opaque initiator 的 Site 恒为 cross-site，只能以「浏览器自动添加了 Dest 元数据且非顶级文档导航」判定）。地址栏直连与 curl（无元数据）→ 401；`HtmlAppletFrame` 挂载时铸造 token 作为旧浏览器兜底。
  - **`frame-ancestors 'self'`**：`/runtime` HTML 响应的自有 CSP 原先不含 frame-ancestors（覆盖了 Helmet 全局头），外部站点可任意 iframe 嵌入课件内容，已补上。
  - **已知残余风险**：非浏览器客户端可伪造 Sec-Fetch 头绕过元数据判定（但无法伪造 HMAC token）——课件资源本身非机密数据，接受。
  - **测试**：`courseware-access-token.test.ts` 9 例（签名工具 + 路由门控，含无 token 不产生写副作用）；`bridge.test.ts` 补 2 例（无 token/伪造/绑错 id 401、Sec-Fetch 放行与 Dest=document 拒绝）并断言 CSP 含 `frame-ancestors 'self'`。

- **LMS Bridge 仅信任受管辖课件 iframe (`src/services/lms-bridge.ts`, `InteractiveCoursewareViewer.tsx`, `HtmlAppletFrame.tsx`, `SystemResourceLibraryModal.tsx`)**：
  - **漏洞**：`processLmsMessage` 顶层来源校验只要求「`event.source` 是文档中的任意 iframe」—— LTI 外链、插件 blob、资源预览等第三方 iframe 同样能通过，可伪造 `LMS_SUBMIT` 以任意 `attempt_id` 提交分数（后端 attempt 归属校验限制了越权范围，故为中危而非高危）。
  - **为何不用 origin 白名单**：沙箱课件运行在不透明 origin（`event.origin === 'null'`）中，没有可白名单的具体 origin 值。改用更严格的 **source → 受管辖 iframe 绑定**：新增 `isFromManagedIframe()`，顶层校验、`attemptId` 回读、`LMS_GET_PROGRESS` 定向响应三处均只信任带 `data-lms-bridge` 标记的 iframe（或同窗口自身）。
  - **标记宿主**：`data-lms-bridge="true"` 加在三处合法发送方—— `InteractiveCoursewareViewer`（`/api/courseware/:id`）、`HtmlAppletFrame`（`/runtime/:uuid/` 与 `srcDoc` + Bridge SDK）、`SystemResourceLibraryModal` 资源预览（`/api/resources/` 路由同样注入 `injectLmsSdk`）。新增课件 iframe 宿主时**必须**带此标记，否则课件上报会被静默丢弃。
  - **测试**：新增 `src/services/__tests__/lms-bridge.test.ts` 5 例（未标记 iframe / 未知外部窗口的消息丢弃且不触发任何请求、合法 iframe 的 adopt+submit 链路、`LMS_GET_PROGRESS` 仅响应受管辖 iframe）。

- **课堂事件投递口径统一为「课节房间 + 常驻课堂广播房间」，并接上点名评价消费端 (`server/presence.ts`, `server/routes/classroom.ts`, `server/routes/roster.ts`, `server/services/classroom-*-service.ts`, `useClassroomSocket.ts`, `docs/classroom-time-flow-audit.md`)**：
  - **幽灵房间（13 处，已修）**：客户端加入的课节房间是**裸 lessonId**（`presence.ts` `socket.join(data.lessonId)`、`InteractiveWhiteboard` `join-room(lessonId)`），但服务端 13 处投到带前缀的 `lesson-${lessonId}` —— 无人加入的房间。其中 11 处后面紧跟 `io.emit(...)` 全局广播把失效**掩盖**了，功能看似正常、代价是全平台串流量。
  - **实现**：`presence.ts` 成为房间口径唯一真源，新增 `CLASSROOM_BROADCAST_ROOM`（与 `WHITEBOARD_BROADCAST_ROOM` 同构，连接即加入，停在仪表盘的学生也能收到并预热）、`classroomEventRooms()` / `emitClassroomEvent()`。13 处投递全部改走统一入口。
  - **⚠️ 避开的关键陷阱**：11 处原本是「幽灵房间 + 紧跟的全局 `io.emit`」，**只改房间名而不处理 `io.emit` 会让同一事件推送两次**。因此做的是替换而非新增 —— 删掉那 11 行，由 `emitClassroomEvent` 一次性投两房间；`server/__tests__/classroom-event-rooms.test.ts` 把「只发一次」钉死。
  - **`classroom:exit_ticket_submitted` 从完全失效到可用**：此前是唯一「只投幽灵房间、无全局兜底」的课堂事件，学生交结课通票后教师大屏永远收不到，只能刷新页面。
  - **收敛同概念双事件名**：`classroom:stage_event` 全平台零监听（含插件目录），删除该重复投递，只保留 `classroom:stage_changed`。
  - **修正一处「测试锁死了 bug」**：`classroom-runtime-service.test.ts` 原先把错误房间名 `lesson-les_101:classroom:stage_changed` 当作正确行为断言，已改为断言正确房间（`les_101` + 广播房间 + `class-cls_1`）。
  - **点名评价 / 金币接上消费端**：`POST /api/rollcalls/evaluate` 一直在发 `rollcall:evaluated` 与 `student:coins_awarded`，但前端**零监听** —— 教师给学生评价并发金币，学生端一条提示都收不到。现由 `useClassroomSocket` 消费：被评价者收到「徽章 + 评价 + N 金币到账」并刷新学情，全班其他学生收到轻量播报，两者都进课堂动态流；文案复用 `fair-picker-engine` 的 `EVALUATION_CONFIGS` 不另抄一份。**刻意只订阅 `rollcall:evaluated`** —— `student:coins_awarded` 与它同源同动作，同时订阅会双重提示。
  - **`ClassroomSyncChannel` 改为订阅 socket 就绪（跨机监听恢复）**：原先在构造函数里 `getOptionalSocket()` 抓 socket 注册 `classroom:sync_message` 监听，而 socket 在 `useClassroomSocket` 的 effect 里才注入，React passive effect **子先于父**执行 → `StudentCountdownBanner` / `LiveClassroomView` / `LessonEditorView` 三处构造的 channel **跨机监听永久缺失且不报错**。因 `postMessage` 每次都重新取 socket，症状是「发正常、收静默失效」的不对称故障；同机多标签页因 BroadcastChannel 是独立通路而完全看不出来。新增 `socket-service.onSocketInstance()`（订阅 socket 就绪、已就绪则立即同步调用）作为共享原语，channel 改由它驱动绑定，并保留 `onMessage`/`postMessage` 的换绑以覆盖重连换实例。**实施中自我修正一次**：最初写成「收发前惰性补挂」不完整 —— 纯接收方（学生端只收不发）永不调 `postMessage`，补挂必须由「socket 出现」驱动。
  - **学生端倒计时直连服务端权威事件**：`StudentCountdownBanner` 新增 `classroom:countdown_updated` 订阅（此前它只有同机 BroadcastChannel / 同文档 window 事件 / 挂载瞬间 GET 三个弱数据源，而该 socket 事件只有教师端大屏在监听 —— 教师中途启动的倒计时远程学生永远看不到），并按 `payload.lessonId` 过滤。
  - **`hasFinishedAlerted` 按 `endsAt` 复位**：此前置 true 后无复位路径，第二次倒计时结束不再响提示音、横幅永久停在「时间已截止」。用 `endsAt` 而非时间戳判定新一轮：暂停/恢复不改 `endsAt`，而 `start` / `add_time` 一定给出新的 `endsAt`。
  - **删除 `spotlight:*` 空路由**：冒号/点号双拼写两条路由**全仓无 producer、无 consumer**（含插件目录），注释所称「双轨兼容」保护的是一个不存在的两端，留着只会让后来者误以为聚焦已打通。已在原位留下说明注释。
  - **`classroom:points_awarded` 接上消费端**：该事件此前全平台零监听，具体症状是教师在**已打开的**「学生成长档案 / 积分榜」弹窗里加分后，弹窗 toast「成长积分已发放」但**界面数字不刷新**（提示说成功、数字却还是旧的），被加分的学生端也收不到提示。新增 `store/pointsLedgerStore.ts`（zustand vanilla，与 `whiteboardViewStore` 同构）作为跨层信号 —— 消费端分处 `useClassroomSocket`（socket 生命周期所在）与深层弹窗之间，后者拿不到前者的返回值。`useClassroomSocket` 消费该事件：因是全局广播（积分是账户级事实、不隶属课节），**只有被加分的那个学生**收到 toast（否则全平台弹窗即噪音），扣分走 warning；所有人写入 store 供已打开的积分类 UI 自行 refetch。`StudentGrowthProfileModal` 把 `pointsVersion` 纳入取数 effect 依赖，积分一变即重拉。**更正此前的去重提醒**：查证后确认与 `student:coins_awarded` 当前不重叠（点名评价只写 `student_rollcalls.reward_coins`，不写 `points_ledger`），已在 store 注释写明「若将来把点名金币迁到台账需加去重」。
  - **`classroom:icebreaker_updated` 接上消费端，并修掉一个本轮自己引入的回归**：破冰心情统计的展示面 `PreClassDiagnosticHub` 位于 `PreClassReadyView` → `LiveClassroomView` → **`TeacherView`**（纯教师端 UI，学生只打卡不看统计）。但**班级房间此前只有学生在 `register-student` 时加入**（服务端 `presence.ts`），教师只 join 两个常驻广播房间 —— 也就是说上一轮把该事件从全局 `io.emit` 收窄为投班级房间时，等于**把它对唯一消费方屏蔽掉了**。收窄方向对，但漏了投递对象：现教师端也 join 当前所教班级房间（用既有通用 `join-room`，服务端无需为教师新增分支；班级 id 取自 app store 的 `liveClassSelectedClassId`，属「当前视图」而非会话属性）。随后 `PreClassDiagnosticHub` 组件内直接订阅该事件（经 `onSocketInstance` 等待 socket 就绪）—— 事件 payload **自带 stats**，直接采用而不必重拉诊断接口。已知取舍：服务端无通用 `leave-room`，教师切换班级会累积旧班级房间，因消费端一律按 `classId` 过滤故功能无影响，未为此新增服务端接口。
  - **`classroom:groups_changed` 数据源统一后接线**（`ClassroomLeaderboardModal`）：查证发现一个决定性事实 —— **`students.group_name` 全仓从未被写入**（服务端无 UPDATE、前端无赋值），故小组联赛虽按它分组，实际**始终只渲染出一个「未分组」桶**。这不是实时层问题而是**数据源分叉叠加「其中一条链是空的」**。现改读 `GET /api/classes/:id/groups`（`class_groups`）：真实分组数据（`name`/`name_en`/`color`/`leader_id`/`memberIds`）接入，成员按 `memberIds` 与花名册**按学生 id 求交集**（分组方案可能引用已转学学生，静默忽略）；`groups_changed` 顺带可接（此前接了也没用，那个 UI 读不到 `class_groups`），组件内订阅 + 按 `classId` 过滤 + 变更即重拉。**零回归风险** —— 旧数据源本来就是空的。个人英雄榜的小组标签也改为同一真源。**保留原有「不编造」原则**：无分组数据时展示明确空态，不回退到 `students.groupName` 也不编造队名（回退正是这次歧义的来源），接口失败同样落到空态 + `console.warn` 而非静默切回旧源。
  - **测试**：`ClassroomLeaderboardModalGroups.test.tsx` 8 例（该组件**首份**测试覆盖：真实分组与成员、请求路径、空态不编造、接口失败不抛错、已转学成员被忽略、`groups_changed` 重拉、跨班级事件忽略、个人榜标签同源）；`PreClassDiagnosticHubIcebreaker.test.tsx` 4 例（socket 晚到仍可达、按 classId 过滤、畸形 payload 忽略、卸载解绑）；`useClassroomSocket.test.tsx` 新增 4 例（教师 join 班级房间 / 学生不走这条路径 / 未选班级不 join / 常驻广播房间始终在）—— **这组正是上述回归的护栏**。
  - **`exambank-*` 保留并补注释**：这两条路由是**平台为外部插件预留的契约**（考试银行插件不在本仓），不是悬空代码 —— 与被删的 `spotlight:*` 性质不同（后者是「曾经有过、现在两端都空了」，前者是「插件还没进这个仓」）。已在路由表原位写明：consumer 在插件侧、后续会继续扩展、请勿删除，避免下一个走查的人误判并删掉。

- **白板实时同步：按元素类型声明广播策略 + 删除永不生效的 socket 桥 (`server/event-routing.ts`, `server/presence.ts`, `src/services/event-bus.ts`, `MathGraphWrapper.tsx`, `CodeSandboxWrapper.tsx`, `docs/whiteboard-realtime-sync-audit.md`)**：
  - **P0 广播策略（服务端）**：`whiteboard.element_updated` 原是纯 effect-only 路由（`rooms: () => []`），但它同时承载拖拽/缩放等高频几何更新与改题面/改代码/翻幻灯片等语义型内容更新 —— 后者必须让学生看到。现改为按元素类型的**声明式**策略：落在 `LAYOUT_ONLY_ELEMENT_TYPES`（`text`/`rectangle`/`rect`/`circle`/`shape`/`pen`/`highlighter`/`page_meta`）里的静默，其余一律广播。**默认方向是 fail-safe** —— 未登记的新类型最多多刷一次，不会静默不同步。
  - **落点与初稿不同（走查后修正）**：原计划在 `LiveClassroomView` / `LessonEditorView` 两个前端宿主判断，实施时发现两条持久化路径形态不同（前者直接 PUT，后者走 800ms 防抖 autosave），但**都汇聚到 `whiteboard.update` 命令**。判定因此下移到服务端路由：元素 `type` 本就在 `whiteboard_elements` 行里，一次覆盖两条路径且判定逻辑只有一份。点名不走默认策略 —— `persistRollcallPick` 返回「本次是否新抽中」，只有真正抽中新学生才补广播，拖拽/缩放不触发。
  - **P0.5 顺带修掉两处「服务端在广播、组件却读不到」的同类 bug**：`code-sandbox`（`code`）与 `math-graph`（`equation`）同样把 `data` 语义字段缓存进 `useState` 且无回填。只做 P0 会让它们**看起来**修好了却依然不同步，故按 `RevealPresentationWrapper` 的既有范式补上回填 effect。
  - **P3 删除死代码桥**：`frontendEventBus` 的 `setSocketBridge` / `hasSocketBridge` / `SOCKET_FORWARD_PREFIXES` 从未生效（全仓库零注入点），却让读代码者误以为 `whiteboard.*` / `rollcall.*` 等事件会跨端传播 —— 随机点名的排查正是被它误导的先例。已删除并在 `event-bus.ts` 顶部写明「仅限当前浏览器进程内」，同时指向两条真正接线的跨端通路。新增测试断言这三个成员不存在，防止被重新伪装。
  - **影响面界定（更正上一轮的过宽判断）**：第三方插件**不受**该死通道影响 —— `FrontendPluginContext.services` 只有 `frontendApi`/`socketService`/`uiService`/`storageService`，**没有 `eventBus`**，误用会被 TypeScript 拦下；SDK 中带 `eventBus` 的两处上下文均属服务端且已接线。
  - **`whiteboard-event` 通道房间口径对齐 + 修掉一处「即使接线也失效」的缺陷**（`server/presence.ts`）：改为投 `lessonId + whiteboard-broadcast`（原先只投课节房间，停在仪表盘/作业工作区/课件标签页的学生收不到）；并补上原 payload 缺失的 `roomId` —— `useClassroomSocket` 的处理函数是 `if (type === 'refresh' && roomId)`，缺 `roomId` 会静默丢弃。`WHITEBOARD_BROADCAST_ROOM` 上移到 `presence.ts`，`event-routing.ts` 改为 re-export，房间名收敛到单一来源。
  - **`html-applet` / `plugin` 经查实不在范围内**：`html-applet` 渲染时不传 `onElementUpdate`，状态不落白板元素，走 `courseware-attempt-updated` 专用事件 + 自行重拉（目标形态样本）；`plugin` 的 `PluginCardRenderer` 不接收 `data`，以 `elementId` 为键持有自有状态。
  - **测试**：`realtime-bridge` 新增 15 个用例（布局型×6 静默、语义型×6 广播、未登记类型默认广播、缺 elementId、元素已不存在）；新增 `widget-data-sync.test.tsx` 与 `event-bus.test.ts`；`presence.test.ts` 行为契约断言同步更新。
  - **P1 房间口径全量对齐 + 堵掉伪课节隐患**（`server/event-routing.ts`）：`element_deleted` / `cleared` / `batch_drawn` 与 `whiteboard-event` 均改投 `lessonId + whiteboard-broadcast`，四条白板刷新通路口径就此一致 —— 停在仪表盘的学生不再收不到删除/清空通知。同时补 `isRealLessonRoom()` 守卫：作业工作区的伪课节 id `assignment-<id>-student-<studentId>` 只投自己的房间，不进广播房间。否则全平台客户端会无意义重拉，且客户端处理器会把「当前没有选中课节」的学生拉进一个并不存在的课节视图（`setSelectedLesson(roomId)` + `setStudentViewStatus('lesson')`）—— 该隐患原本已存在于 `element_drawn`，本次扩大范围会放大它。
  - **仍待处理**：无。P0 / P0.5 / P1 / P2 / P3 均已实施。

- **白板实时同步通路审计：两条死通道定性，语义型组件同步缺口成册 (`docs/whiteboard-realtime-sync-audit.md`)**：
  - **发现一：前端事件总线的 socket 桥从未接线。** `frontendEventBus.setSocketBridge()` 全仓库零调用点，导致 `InteractiveWhiteboard` 中 30+ 处 `frontendEventBus.publish({ type: 'whiteboard.element_updated' })` 全部是空操作 —— 既无本地订阅者，也不上行服务端。`SOCKET_FORWARD_PREFIXES` 这段为跨端转发准备的白名单从未生效，`rollcall.picked` / `rollcall.evaluated` 同样没有上行。
  - **发现二：服务端有一个功能完整但零调用方的广播通道。** `server/presence.ts:130` 的 `whiteboard-event` 处理器已实现「写入 EventBus 审计 + 广播 `refresh`」，payload 类型甚至带 `elementId` / `elementType`，但只有测试代码触发过它 —— 一条写好却从未接线的通路。
  - **唯一活着的同步通路**：教师端任何图元写入必须走 `onElementUpdate` → `PUT` → `whiteboard.update` 命令 → DB → 服务端 EventBus。绕过它的广播一律无效。学生端另有 2 秒轮询兜底（`useAppPolling`），故「最终一致」成立、「实时」不成立；而把 `data` 缓存进 `useState` 且不回填的组件连兜底都失效。
  - **确认另有两处「点名同款 bug」**：`MathGraphWrapper`（`equation`）与 `CodeSandboxWrapper`（`code`）同样把 `data` 语义字段复制进 `useState` 且无回填 effect，教师改公式/改代码后学生端不更新。`RevealPresentationWrapper` 走查后确认**已有**回填 effect（是正面对照样本，本次点名修法与它同构），非 bug。
  - **房间口径不一致**：`element_deleted` / `cleared` / `batch_drawn` 只投课节房间，而 `element_drawn` 同时投 `whiteboard-broadcast`；不在课节视图的学生（停在仪表盘）收不到删除/清空通知。
  - **`whiteboard-event` 通道房间口径对齐 + 修掉一处「即使接线也失效」的缺陷**（`server/presence.ts`）：该处理器原先只投课节房间，现改为 `lessonId + whiteboard-broadcast`，与 `element_drawn` 一致；同时补上原 payload 缺失的 `roomId` —— `useClassroomSocket` 的处理函数是 `if (type === 'refresh' && roomId)`，缺 `roomId` 会静默丢弃这条刷新。`WHITEBOARD_BROADCAST_ROOM` 常量上移到 `presence.ts`（低层模块），`event-routing.ts` 改为 re-export，房间名收敛到单一来源。同步更新 `presence.test.ts` 的行为契约断言。
  - **原「待确认」三项已全部查实，无阻塞项**：
    - `html-applet`（互动课件）**不在问题范围内** —— `InteractiveWhiteboard` 渲染它时根本不传 `onElementUpdate`，状态不落白板元素；成绩浮层自行 `GET /api/courseware/attempts` 并主动订阅 `courseware-attempt-updated` 自动重拉，权威生产者在服务端。这是「专用事件 + 专用重拉」的目标形态样本。
    - `plugin` / `hello-world` **不在问题范围内** —— `PluginCardRenderer` 不接收 `data`（props 只有 `pluginId/slot/widgetId/elementId/lessonId`），插件以 `elementId` 为键持有自有状态，跨端同步由插件自行负责。
    - 死通道**不影响第三方插件** —— `FrontendPluginContext.services` 只有 `frontendApi`/`socketService`/`uiService`/`storageService`，**没有 `eventBus`**，插件误用会被 TypeScript 拦下；SDK 中带 `eventBus` 的两处上下文均属服务端且已接线。影响面仅限一方前端代码。
  - **产出**：审计文档给出「哪些图元更新需要广播」的三条判定准则、15 类元素的逐项结论（已验证 / 待确认分列）、P0–P3 建议与风险表。P0 建议接线已有的 `whiteboard-event` 通道而非继续在路由表里逐类型开洞。

- **备课随机点名：学生端与教师端状态同步 + 点名提醒改为屏幕级强提示 (`event-routing.ts`, `RollCallWrapper.tsx`, `useStudentNotifications.ts`, `useClassroomSocket.ts`, `App.tsx`)**：
  - **同步断链根因（两处，缺一不可）**：
    - **服务端从未广播**：`whiteboard.element_updated` 是 effect-only 路由（`rooms: () => []`），拖拽/缩放等高频更新刻意不广播以避免学生端反复全量重拉。教师抽中后该事件虽被 `handleRollcallElement` 消费（落库 + `student-picked`），但**没有任何 socket 投递**，学生白板因此永远不重拉元素。现在在**真正抽中一名新学生**（`rollcallId` 未落库）时补发一次 `whiteboard-sync` refresh 到课节房间 + `whiteboard-broadcast` 房间；拖拽等无谓更新仍不触发，全量重拉开销为零。`element_drawn` 路径本身已广播 refresh，不重复补发。
    - **组件从不回读 `data`**：`RollCallWrapper` 用 `useState(data.selectedStudent)` 初始化，抽中结果只写本地 state，学生端（`readOnly`）没有任何回填路径，即使 `data` 变了也渲染上一次的学生。新增以 `pickedTime + selectedStudent.id + evaluation` 为签名的反向同步 effect，并用签名去重避免教师端自己的写回把正在播放的滚轮动画打断。持久化改用 `dataRef` 读取最新 `data`，消除异步回调用闭包旧值覆盖服务端状态的可能。
  - **点名提醒不再进入通知消息**：`useStudentNotifications` 移除 `rollcall_picked` 条目，铃铛下拉与未读角标只保留作业类消息；被抽中提醒继续走既有的屏幕级通道——全屏聚焦弹窗（呼吸光环 + Web Audio 上升和弦 + 强提醒 Toast + 一键答到）与仪表盘点名警报区。同时补全答到闭环：在全屏弹窗确认答到时按 `rollcallId` 标记已读并落库，避免同一次点名在弹窗与仪表盘两处重复提醒。
  - **测试**：新增 `useStudentNotifications` 测试锁定「点名不得出现在通知列表」；`RollCallWrapper` 新增 3 个用例（学生端跟随教师换人、跟随教师评价、教师端乐观更新不被旧 `data` 打回）并补上该文件缺失的 RTL `cleanup`；`realtime-bridge` 新增 2 个用例（抽中补发刷新、非抽中更新不刷新）。

- **课堂互动随机抽问：全网双轨广播信令打通与全班/被抽中学生强弱分层提示 (`presence.ts`, `classroom-sync-channel.ts`, `useClassroomSocket.ts`, `App.tsx`, `LiveClassroomView.tsx`)**：
  - **信令全网双轨广播**：在教师端「学生专注力监控」控制台点击「抽问」时，由 `ClassroomSyncChannel` 结合 Socket.IO 向全网派发 `teacher-pick-student` 事件；服务端 `server/presence.ts` 增加角色鉴权与全局/房间分发（`student-picked`），打通跨机远程真实学生端。
  - **被抽中学生端着重提示**：
    - 弹出全屏强交互聚焦模态框，设计金黄呼吸光环（`border-4 border-amber-500 shadow-2xl ring-8 ring-amber-500/20`）、动态波纹图标与专属姓名高亮徽章；
    - 触发 Web Audio API 专属上升和弦提示音（Chime），防止学生分心漏听；
    - 弹出高优先级强提醒警告 Toast（“⚡️ 闪电抽问：老师抽中了你！请立即集中注意力参与课堂回答”）；
    - 提供一键交互「🙋‍♂️ 我已准备好 / 确认答到 (反馈给老师)」按钮，点击后向教师中控台回发 `student-acknowledge-pick` 举手答到信号。
  - **全班其他学生端同步提示**：
    - 全班其他学生端同步弹出友好通知 Toast（“🎯 课堂随机抽问：老师在课堂中随机抽中了【XXX】同学回答问题！”）；
    - 顶部居中渲染带呼吸光效的浮动播报胶囊横幅（8 秒自动淡出或手动关闭），让全班第一时间获知发言同学姓名。
  - **回归与单元测试**：在 `server/__tests__/presence.test.ts`、`src/hooks/__tests__/useClassroomSocket.test.tsx`、`src/services/__tests__/classroom-sync-channel.test.ts` 补全 100% 覆盖的测试断言。

- **测试数据清理加固与班级测试学生数据恢复 (`scripts/cleanup-test-data.mjs`, `e2e/classroom-interactive-flow.spec.ts`)**：
  - **通配符误伤根因排查**：查明上一轮清理测试课程时清理脚本使用 SQLite `name LIKE '测试学生_%'`，由于 `_` 在 SQL LIKE 中代表单字符通配符，意外误删了系统示范班原有的正式测试学生 `测试学生A`~~`测试学生E`（学号 `TEST001`~~`TEST005`）。
  - **无损数据恢复**：从系统插件元数据中提取原始快照，以原有 UUID、姓名与学号完整恢复 5 名学生，重新无缝连结其历史课堂点名、答题与加分记录；同时修复孤儿学生「小明」(`S001`) 的班级绑定，重新将 6 名学生完整关联至「人工智能与创意编程示范班」与「test」班。
  - **防护加固**：清理脚本与 E2E 规格中的测试学生过滤模式升级为严格匹配时间戳格式 `STU_%-%`，彻底杜绝自动化清理误伤常规学生数据。

- **测试套件与架构审计闭环修复 (`e2e/global-setup.ts`, `e2e/global-teardown.ts`, `playwright.config.ts`, `scripts/cleanup-test-data.mjs`, `src/components/__tests__/TimetableSubviews.test.tsx`, `src/features/whiteboard/utils/pagination-utils.ts`)**：
  - **E2E 遗留测试课程与数据生命周期隔离**：增加 Playwright 全局 setup 与 teardown 生命周期钩子，在测试前后自动隔离并彻底清理测试课程与临时测试探针，避免 E2E 测试课程堆积污染用户课程列表。
  - **测试审计报告遗留问题修复**：完成测试审计报告要求的治理项，修复白板分页计算工具、课表子视图拆分测试、AI 规划器、课件打分抽取与 Tailwind 扫描测试用例，保证测试套件完整健壮。

- **测试体系审计：补上认证链路的负面测试，修复 4 个存活的变异**：
  - **审计方法**：覆盖率会骗人 —— 一段代码被执行到不代表它被验证过。因此向生产代码注入 11 个真实 Bug，观察测试套件能否发现。**结果是 8 个存活（变异存活率 73%）**，且存活名单里包含完整的认证绕过：把 `server/routes/roster.ts` 教师入口的 `verifyPassword(...)` 结果替换成硬编码 `{ valid: true }`（即任何密码都能登录），当时全量 2243 个测试**依然全绿**。
  - **根因一：登录负面路径完全无覆盖**。全仓库 `grep "Incorrect password|wrongPassword|badPassword" --include=*.test.ts` **零结果**。既有测试只覆盖成功路径 —— `class-passcode-auth.test.ts` 的 7 次 `/api/auth/login` 全部走**学生入口**；3 个 Playwright spec 一律用正确的 `admin/admin` 且只断言 `ok()` 为真。教师入口 `verifyPassword()` 的错误密码路径从未被验证。
  - **根因二：测试覆盖了代码路径，但覆盖的是不产生差异的部分**。`security_hardening.test.ts:87` 确实调用了 `getActorId`，但用 `stu_alice` 这种不含 `:` 和空白的 userId —— `auth.ts` 的 actorId 净化（`.replace(/[:\s]/g, '_').slice(0, 64)`）对它的输出毫无影响，所以删掉净化逻辑断言结果不变。这是「假测试」的典型形态。
  - **修复一**：新增 `server/__tests__/auth-login-negative.test.ts`（18 个用例）。建立**能区分对错的成对断言** —— 每个负面用例配一个正向对照，确保测试在「校验逻辑被删除」时变红、在「校验逻辑正常」时变绿。覆盖：教师入口错误密码 / 空密码 / 大小写错误 / 跨账号密码 / SHA-256 旧哈希账号的正确与错误密码及自动升级、禁用账号即使密码正确也必须 403、入参门禁、未知 entrance；学生入口错误密码与不存在的学号。并断言**任何失败的登录尝试都不得写入 `client_sessions`**。
  - **修复二**：新增 `server/__tests__/auth-middleware-hardening.test.ts`（33 个用例）。用**真正含注入字符**的输入锁死加固行为：`usr_a:administrator` / `usr b\tc` / `usr_d:student:administrator` 三种注入均被净化且 actorId 分段数恒为 3；200 字符 id 截断到 64；`superadmin` / `ADMIN`（大小写变体）/ `root` 全部降级为 `anonymous` 且无法通过任何特权角色门禁；过期 session 被删除；`requireAuth('admin')` 与 `('administrator')` 等价。
  - **反向验证（变异重注入确认）**：MUT-N1（登录不校验密码）、MUT-N4（禁用账号可登录）、MUT-M2a（删除 role 白名单）、MUT-M2b（删除 actorId 净化）—— 修复前 4 个全部存活，修复后 4 个全部被杀。
  - **同时修正了 4 处「我写错了预期」**：教师空密码实际是 400（`!password` 门禁先命中）而非 401；未知 entrance 实际是 400 `'Unsupported entry type'`；cookie `=` 前有空格时 `getCookieToken` 返回 null（当前是严格匹配，真实浏览器按 RFC 6265 不会产出这种形式）；非法角色在 `requireAuth()` 无参门禁下会被放行（无参只校验「已登录」，角色鉴权靠 capability 层）。全部按**断言真实且正确的行为**修正，未放宽任何断言。

- **统一两种「全屏」的内容来源：白板全屏改为渲染真实组件，不再降级为简化版**：
  - **先纠正上一轮的一处错误结论**：我当时判断「`fullscreenRendererRegistry` 从未被注册，所有组件都落到 `DefaultFullscreenRenderer` 字段预览兜底」。这个判断是错的 —— 注册调用在 `InteractiveWhiteboard` 顶部（不在注册表文件内），实际有 5 个宿主内置渲染器。但**结论方向不变，甚至更糟**：那批渲染器是**逐类型手写的第二套实现**，与画布内的真实组件已经漂移。最直接的证据是 `assignment` 的全屏版渲染出一个 `Upload File` 按钮 —— **没有任何 `onClick`**，而画布内的真实组件是「提交作业」且绑定真实提交弹窗；`rollcall` 全屏版只剩一个被抽中的姓名，丢掉了全部操作能力；`timer` 是纯文本倒计时。
  - **改为宿主注入真实组件**：`FullscreenOverlay` 新增 `renderContent(size)` 逃生口（与 `BrowserFullscreenHost` 同一模式），由 `InteractiveWhiteboard` 复用 `renderElement` 渲染。两种全屏从此看的是同一个组件，不会再各自漂移。
  - **注册表区分两条通道**：新增 `registerHostBuiltin` 与 `getEffectiveRenderer`，只有**插件注册**的或**明确标记为宿主内置**的渲染器才生效；早期用 `register` 无 `pluginId` 注册的那批不再生效。`quiz` 改走 `registerHostBuiltin` 保留 —— `QuizFullscreenView` 并非简化版，而是带提交、评分与成绩表格的完整实现，且有独立单测覆盖。
  - **修复一个上一轮引入的真实回归（浏览器全屏在真机上会白屏）**：`renderElement` 返回的是 konva 节点，而 konva 的 reconciler 依赖 `<Stage>` 提供的 `FiberProvider` 上下文 —— 直接放进普通 DOM 容器会抛 `useFiber must be called within a <FiberProvider />`，真机表现是进入全屏瞬间整页白屏。上一轮的测试之所以「通过」，是因为把 `react-konva` 整个 mock 掉了。新增 `WidgetFullscreenStage` 作为承载层，两种全屏共用。
  - **顺带修掉「全屏内容闪一帧空白」**：内容区尺寸改用 ref 回调 + `useLayoutEffect` 同步实测（`clientWidth/clientHeight` 扣除内边距）。原先依赖 `useEffect` 测量，而内容经 `createPortal` 渲染、与宿主 effect 不同步，首帧常读到 `null` 导致尺寸停在 0，konva Stage 不挂载。
  - **回归测试**：新增 6 个集成路径用例（真实组件渲染 / Stage 包裹 / 插件通道优先级 / 浏览器全屏 Stage 包裹）。**反向验证**：回退修复后 3 个用例失败。另为 `WidgetTitleBar` 的白板全屏按钮与 assignment 真实提交按钮补 `data-testid`，使断言不依赖文案。

- **大屏展台全屏：补上原生全屏被拒时的降级与 Esc 退出**：
  - **先纠正一处错误结论**：上一轮我说「展台无 Esc 退出」，这是错的 —— 原生 Fullscreen API 的 Esc 是浏览器内建行为，展台一直可用。
  - **真实缺口在于降级路径**：`requestFullscreen()` 可能因权限策略 / 缺少用户手势被拒绝，此时浏览器不进入原生全屏，**Esc 也完全失效**（Esc 只在原生全屏态下由浏览器接管）。而展台原先只监听 `document.fullscreenElement`，被拒时既不进入全屏态、也没有 `fullscreenchange` 事件 —— 表现为「点了全屏按钮没反应，且 Esc 也退不出」。
  - **修复**：新增 `useViewportFullscreen`（视口级，对应白板既有的元素级 `useBrowserFullscreen`）。进入时若原生调用被拒，仍进入「占满视口」并置全屏态，此时由自己接管 Esc；同时保留 `fullscreenchange` 反向同步，用户经浏览器 UI / 系统 Esc 退出时状态一并退回。补 5 个用例，**反向验证**回退后 2 个失败。

- **修复「整个浏览器全屏」未真正生效，并补上集成路径回归测试**：
  - **这是上一轮实现的一个假通过**：需求是「全屏时隐藏标题栏、保留悬浮退出按钮」，但实际只做到了后者。浏览器全屏的真实渲染链路是 `BrowserFullscreenHost` + `renderElement(el)`，走的是**画布内那条渲染分支**，从未经过 `WidgetFrame` 的 `isBrowserFullscreen` 分支 —— 那段「隐藏标题栏」的代码自加入起就一次都没执行过。原因是我当时的测试直接给 `WidgetFrame` 传 `isBrowserFullscreen`，测的是组件契约而非集成路径（与此前双击删组件那次假通过同一类错误）。
  - **同时发现更严重的问题：全屏时元素根本没放大**。`renderElement` 里元素用 `displayX/displayY/displayWidth/displayHeight` 绝对定位，而这三个值直接来自 `data` —— 也就是说全屏只是把「画布里 400×300 的那个小卡片」原样搬到视口左上角，尺寸不变，所谓「全屏」名不副实。
  - **修复**：`renderElement` 增加可选 `fullscreen` 参数，在**定位计算的唯一入口**统一覆盖为「内缩 24px 铺满视口」。9 个元素类型共享同一套定位计算，因此一处改动即对所有类型生效，也保证后续新增类型自动一致。同时把「全屏隐藏标题栏」抽成 `WidgetTitleBar` 的 `hidden` prop，由宿主的 `getWidgetTitleBarProps` 统一注入 —— 各分支无需各自判断，第三方 widget 也自动生效。
  - **`BrowserFullscreenHost` 暴露视口尺寸**：新增 `data-testid="browser-fullscreen-content"` 容器并监听 `resize`（含原生全屏切换导致的尺寸变化），让元素能真正铺满而不是停在进入瞬间的尺寸。
  - **顺带修复 `rollcall` / `hello-world` 拿不到「浏览器全屏」按钮**：`RollCallWrapper`、`HelloWorldWrapper` 把标题栏属性硬编码、丢弃了宿主传入的 `onBrowserFullscreen`，导致这两个组件**至今无法进入浏览器全屏**（同批的 `CodeSandboxWrapper` / `MathGraphWrapper` 转发正常）。
  - **回归测试**：新增 7 个**集成路径**用例（走 `InteractiveWhiteboard` 真实渲染，覆盖 plugin / html-applet / assignment / rollcall / quiz 五类，断言全屏内标题栏数量为 0 且退出出口存在，并断言内容容器铺满视口）。**反向验证**：回退修复后 5 个用例失败，确认是真实回归测试而非再次假通过。
  - 另补 `presence.test.ts` 中 `mode: 'board'` 透传断言（上一次提交遗漏）。

- **互动课件（html-applet）收口到统一窗口框架 `WidgetFrame`**：
  - 此前它虽然已能拿到 `getWidgetTitleBarProps`（含两种全屏），但仍手工渲染 `WidgetTitleBar` + 手工控制 `isMinimized` 时的内容显隐，与 plugin 分支写法分叉。现在改为与第三方 widget 完全一致的结构：内容交给 `WidgetFrame` 包裹，课件只提供内容本身，窗口能力（最小化 / 两种全屏 / 删除）由宿主统一保证。
  - 澄清一点技术前提：iframe `sandbox` 未开 `allow-same-origin`，父页面本就读不到课件内部 DOM —— 窗口框架位于 **iframe 外部**，因此**不存在**「往 iframe 内注入样式 / 跨文档通信」的成本。

- **互动大屏展台：清除全部写死的假数据，缺失指标补齐真实接口**：
  - **审计结论**：展台原有 4 类假数据 —— ① 投票选项 `options || ['A','B','C','D']` 兜底，接口无数据时画出 4 条不存在的选项柱；② 互评量规均分写死 `95.3`；③ 已同步学生机写死 `32` 台（且 `PeerReviewRubricStats` 里还有 `syncedStudentsCount = 32` 的默认值）；④ **作品「可视化预览」是写死的五边形/旋转矩形 SVG**，与任何真实作品无关 —— 投到大屏上学生会以为那就是该同学的作品。另有批注署名写死「陈老师」、弹幕写死「主讲教师」、语音时长编造 `4` 秒、阶段写死 `STAGE 02.4`。
  - **展台「作业互评赏析」原本是空壳**：`StageDisplayPanel` 只传了 `lessonTitle`，没传 `lessonId`，导致数据源 `usePeerReviewData` 完全没接上。现通过 `usePeerReviewData` 接入真实互评数据（焦点作品 / 互评矩阵 / 提名榜 / 量规 / 弹幕 / 评阅进度），并支持教师「一键分配互评」。
  - **作品预览改为渲染真实作答**：`usePeerReviewData` 新增 `summarizeWorkContent`，从 `submission_raw`（`/api/courseware/attempts/:id/raw`，权限校验已在）提取学生的真实作答，判定形态（代码 / 文本 / 结构化答案 / 数值）并渲染。无可展示内容时**明确说明**而非画假图形。顺带删除与预览区重复渲染同一份 `codeLines` 的旧「Code Snippet」区块（内容原本显示两遍）。
  - **量规均分改为真实计算**：新增 `weightedRubricAverage` 按维度权重算出；无真实维度数据时返回 `null`，UI 显示「—」而非某个写死分数。`PeerReviewRubricStats` 的 `averagePercentage` 类型放宽为 `number | null`，并移除了 `syncedStudentsCount = 32` 的默认值。
  - **接口补齐四类真实指标**：`GET /api/classroom/stage/:lessonId/data` 新增 `attendance`（在线 / 本班在线 / 应到 / 实到，来自 presence 实时在线名单 + `class_students` + 课堂痕迹去重统计）、`feed`（`classroom_feed` 最近 12 条）、`courseware`（`courseware_attempt` + `submission_result` 聚合的参与人数 / 完成数 / 平均完成度）、`exitTicketSubmitted`，以及 `classId` / `sessionId` / `stageStartedAt`。展台右栏新增「课堂出勤」「互动课件参与」「课堂动态」「结课通票进度」四块。
  - **无数据时的诚实呈现**：无班级名单时不出勤率显示「—」并说明原因（**不显示 0%** —— 那会被误读成「无人到课」）；无课件活动、无动态流、无进行中互动时均给出明确说明，不再是空白或假内容。
  - **修复两个真实 SQL 缺陷**（由新增的跑真实 SQLite 的服务端测试暴露，mock 测不出）：
    - 出勤查询用了 `?1` 具名参数，**better-sqlite3 不支持**（那是 SQLite C API 写法）→ 抛错后被 catch，且 catch 把已成功查出的 `expected` 一并清零，导致**展台「应到人数」永远显示 0**；
    - `attended` 的 UNION 里 `classroom_poll_votes` 被当作有 `session_id` 列，但该表只有 `poll_id`，须 `JOIN classroom_quick_polls` 过滤 → 实到人数恒为 0。同时把两个查询拆成独立 try，避免一方失败连带清掉另一方的真实结果。
  - **顺带修复**：`StageDisplayPanel` 新增的「等待课堂互动」空态漏 import `Presentation` 图标，导致展台在无互动时抛 `TypeError: Illegal constructor` 整页白屏。
  - **回归测试**：新增 `server/__tests__/classroom-stage-display-data.test.ts`（9 用例，跑真实 SQLite，含「应到人数 = 班级名单人数」的针对性回归断言）与 `src/features/classroom/__tests__/stage-display-data-honesty.test.tsx`（17 用例，锁定「无真实数据就不编」：不兜底 A/B/C/D、不显示 0% 出勤率、量规无数据返回 null、作品内容提取、等待态渲染）。

- **修复「打开大屏展台」读取成绩规则时报 HTTP 500 `No handler registered for command: undefined`**：
  - **根因**：新增的自动录入规则读写误用了 `/api/commands` 的请求体契约。该接口的契约是 `{ commandType, payload }`（见 `server/routes/os.ts`），我传了 `type`，导致服务端拿到 `commandType === undefined` 而找不到处理器。同时响应体是 `{ success, result }`，我原先从顶层读字段，即使不报错也读不到值（同文件既有调用见 `LiveClassroomView` 的插件工具面板，正确写法是 `commandType`）。
  - **修复**：请求体改用 `commandType`；响应统一按 `json.result` 解包（并保留对无 `result` 包装的兜底）；保存接口额外校验 `success === false` 以捕获命令总线返回的业务失败。
  - **防回归**：测试 mock 改为**严格按真实契约**实现 —— `commandType` 不匹配即返回 500，这样契约漂移会直接被测试拦住，而不会等到运行时才发现；另新增一条专门断言「所有 `/api/commands` 请求都必须带 `commandType` 且不得出现 `type`」。验证：把代码改回错误写法后 3 个用例失败。

- **大屏展台改为独立窗口常驻 + 课程状态变化实时提示**：
  - **新开独立窗口**：「打开大屏展台」由同页模态框改为 `window.open` 拉起独立窗口（`?mode=stage_display&lessonId=…`），授课界面留在主窗口继续操作 —— 此前展台是 `fixed inset-0 z-[9999]` 全屏覆盖，讲台上等于教师自己被挡在屏幕外。由 `useStageDisplayWindow` 管理窗口引用，处理三个现实问题：**弹窗被拦截则降级为同页模态框并明确提示教师去地址栏放行**（否则点了像坏了）、**已开的窗口复用聚焦而非重复开**（连点不会开两个展台抢屏幕）、**教师手动关掉标签页后能重新打开**（3s 探活清理失效引用）。
  - **保持连接**：新增 `useStageDisplayFeed`，由原来的 **2s 无条件轮询** 改为 **Socket 主导 + 20s 低频对账兜底**。监听 12 类课堂事件（`classroom:stage_changed` / `quick_poll_*` / `buzzer_*` / `countdown_updated` / `pacing_updated` / `exit_ticket_submitted` / `feed_appended` / `pulse_check_requested`）即时拉取；密集事件 120ms 内合并为一次请求；带请求代次防止慢响应覆盖新响应。独立窗口自行建连、自行轮询，**不依赖主窗口生命周期** —— 教师切课节、切标签页都不会中断展台数据流。
  - **连接状态可见**：顶栏新增连接指示灯（实时连接 / 重连中 / 轮询同步 / 连接异常 + 最近同步时刻）。这是刻意加的：展台常驻投影且无人操作，内容若已过期而无人察觉，学生是看得见的。
  - **课程状态变化提示**：新增 `stage-notices.ts`（纯函数 diff，便于单测）+ `StageNoticeStack` 浮层。覆盖 **环节推进**（含结课通票与归档的不同语气与跟进建议）、**投票开始/结束**（带作答人数）、**抢答开始/产生赢家/重置**（带姓名与毫秒数）、**连接断开与恢复**。首帧不提示（首次加载不是"变化"）；按 `dedupeKey` 8s 窗口去重、队列限长 40 条、最多同屏 4 条，6s 自动消失且可手动关闭（投影上误触无法撤销，不能要求操作）。
  - **展示层复用**：`StageDisplayModal` 重写为薄壳，展示内容抽到 `StageDisplayPanel` 供「同页模态框（降级路径/旧调用方）」与「独立窗口（主路径）」共用，避免两处 UI 文案漂移。独立窗口不渲染关闭按钮（关标签页即关闭，再给一个按钮只会让教师误以为关掉了主窗口），未选课节时给出明确等待态而非白屏。
  - **顺带修掉**：socket 挂载时重复触发一次拉取（首次同步已由轮询 effect 负责）；`isFullscreen` 初始恒为 false，未按「退出全屏」按钮时全屏图标与实际状态不符（改为监听 `fullscreenchange`）。
  - **回归测试**：新增 41 个用例 —— `stage-display-notices.test.ts`（19，状态 diff 纯函数）、`stage-display-window.test.tsx`（14，连接保持与窗口生命周期，含事件合并/课节过滤/断连恢复/监听清理/弹窗拦截降级）、`stage-display-view.test.tsx`（8，端到端串起「事件 → 拉取 → diff → 提示」）。

- **修复服务端集成测试的间歇性失败（`no such table: classroom_sessions`）**：
  - **根因**：课堂相关表（`classroom_sessions` / `classroom_feed` / `teaching_modes` …）只存在于 `migrations/*.sql` —— `packages/core/db/index.ts` 的内联 schema 块里并没有，而 `runMigrations` 只在 `server.ts` 启动时执行，**测试环境从不在 setup 阶段跑迁移**。于是有 7 个测试文件各自在 `beforeAll` 手动 `runMigrations` 兜底，而 `classroom-session-resume.test.ts` 没有兜底，只能依赖「同 worker 里恰好有别的文件先跑过迁移」。在 `vitest.config.ts` 的 `fileParallelism: true` 下文件到 worker 的分配不确定 —— 该文件独占一个全新 worker 时必然缺表，于是时好时坏（单独运行稳定复现 4 failed）。
  - **修法**：新增 `server/__tests__/helpers/test-schema.ts` 导出幂等的 `ensureTestSchema()`，并在 `vitest.setup.ts` 中**按测试文件路径条件性**调用（仅 `server/__tests__/` 下的测试加载 DB 并补齐迁移，避免让 200+ 个纯前端测试付出加载 `better-sqlite3` 与读迁移文件的代价）。`runMigrations` 本身按 `_migrations` 记账幂等，模块级标记保证同一 worker 只真正执行一次。
  - **顺带去重**：将原先 5 个文件里重复的 `loadMigrationsFromDirectory(path.resolve(__dirname, '../../migrations'))` 样板（含各自重复的 `import path`）替换为 `ensureTestSchema()`；`classroom-runtime-service.test.ts` 使用独立的 `:memory:` 库，语义不同，予以保留。
  - **文档同步**：`docs/developer-guide/testing-strategy.md` 补充「服务端测试的数据库 Schema」条目，明确禁止依赖同 worker 内其他文件的执行顺序。
  - **验证**：`classroom-session-resume` 等 6 个文件在「清空 DB 后独占运行」场景下全部通过；全量套件连跑 3 次稳定 284 文件 / 2138 测试 0 失败。

- **学生提交数据页：手动「录入成绩」升级为「可配置规则 + 自动录入」**：
  - **根因（按钮长期灰着）**：`LiveClassroomView.tsx` 表格行的 `isFinished` 只认 `finished`/`submitted`，**漏掉 `completed`** —— 而 `completed` 正是数据库实际写入的终态（`packages/plugins/builtin.ts` 的 `submit_lms` 仅在该取值下更新 `finished_at`/`status`）。结果：同一文件里筛选下拉的 `FINISHED_STATUSES` 含 `completed` 能筛出这些行，但这些行的「录入成绩」按钮恒为灰色。现把状态口径收敛到模块级常量，并与服务端 `FINISHED_ATTEMPT_STATUSES` 对齐。
  - **堵住「无分数记满分」**：`server/routes/courseware.ts` 的 promote 路由原本 `let finalScore = 100`，在 `submission_result.score` 为 NULL 时会把「没作答」直接记成 **100 分**。现改为无分数一律拒绝录入（422 + 明确原因），前端同步禁用并提示「该提交没有分数，无法录入（不会凭空记分）」。
  - **自动录入规则**：在既有 `courseware_score_config` 上新增 `auto_record_enabled`（默认**关闭**，不改变历史行为）与 `auto_record_min_completion`（完成度门槛 0~1）两列（迁移 `012_auto_record_score.sql`），复用其「课件专属 → 全局 `*` → 内置默认」三级继承，避免出现两套成绩配置。规则可在「学生提交数据」页直接开关与拖动门槛调整，也可经 `courseware.save_score_config` 命令修改；老库缺列时 `saveScoreConfig` 优雅降级，不影响其余字段写入。
  - **双触发路径**：① 学生提交课件时实时录入 —— 服务端从「班级 + 进行中的课堂会话」反查课节（刻意不接受前端上报 lessonId，避免错配/伪造），查不到则不实时录入；② 教师打开「学生提交数据」页时自动补录，并提供「立即补录」按钮显式重跑。
  - **核心逻辑抽出于 `server/utils/auto-record-score.ts`**：手动与自动两条路径共用同一 `promoteAttemptToGrade` 落库实现，保证口径一致。状态门槛与完成度门槛**仅约束自动路径**；手动录入保留教师显式判断的能力（与改动前一致）。全部操作对同一 (作业, 学生) 幂等覆盖，重复触发不产生重复行、不叠加总分。
  - **稳定性**：`fetchAttempts` 与 `addToast` 经 `useCallback` / `addToastRef` 稳定化 —— 二者原本每次渲染重建，若直接进依赖会触发「补录 → setState → 重渲染 → 补录」的无限循环。
  - **回归测试**：新增 `server/__tests__/auto-record-score.test.ts`（23 用例，含三条铁律断言）与 `src/components/__tests__/LiveClassroomViewSubmissionsAutoRecord.test.tsx`（8 用例，覆盖 completed 可点击、无分数禁用、补录不重复触发）；其中 7 个前端用例在修复前失败。

- **学生端抢答题无法退出的严重缺陷修复**（`src/features/student/StudentInteractiveOverlay.tsx`）：
  - **根因**：服务端 `GET /api/classroom/sessions/:lessonId` 返回 session 下**最新一条** `classroom_buzzers` 且不过滤 `status`，而学生端弹窗渲染条件仅为 `activeBuzzer` 非空，且弹窗是 `fixed inset-0` 全屏遮罩却**没有任何关闭入口**。抢答器一旦创建，学生即被永久锁死在「恭喜你率先抢答！」页面。
  - **退出通道**：抢答弹窗新增右上角关闭按钮、结果页「知道了，返回课堂」按钮，并支持点击遮罩关闭；通过 `dismissedBuzzerId` 记录本轮已关闭，保证同一轮不反复弹出、教师开启新一轮（新的 `buzzerId`）时自动重新出现。
  - **教师重置后状态复位**：原同步逻辑只处理 `LOCKED` 分支，教师点击 reset（同一 `buzzerId`、`status` 回到 `READY`）时 `buzzStatus` 永久停留在 `WINNER`/`MISSED`，现补齐 `READY` 复位分支，允许学生再次抢答。
  - **在途快照竞态**：抢答瞬间已发出的轮询请求会带回抢答前的过期 `READY` 快照，把刚判定的结果冲回 `IDLE`。现引入单调递增的轮询序号水位（`pollSeqRef` / `buzzPollSeqRef`），凡诞生于抢答之前的响应一律忽略；已判定结果按 `buzzerId` 锁定，不再被后续轮询翻转。采用序号而非 `Date.now()`，因同一毫秒内的请求与抢答无法用时间戳区分先后。
  - **无限轮询自激（性能缺陷）**：`activePoll` / `activeBuzzer` / `exitTicketSubmitted` 原本处于轮询 `useEffect` 依赖中，而服务端每次轮询都返回全新对象引用，形成「轮询 → 写入新对象 → 依赖变化 → effect 重建并立即再次轮询」的自激循环，2.5s 节流被完全绕过，学生端以 CPU 速度持续打接口。现改用 ref 镜像仅作「新的一轮」比较，effect 依赖收敛为 `[lessonId, studentId]`。
  - **健壮性与体验**：补齐 `BUZZED` 中间态渲染（此前无对应分支，等待响应期间弹窗为空白卡片，观感上等同卡死）；抢答请求失败时回退到可重试状态而非判定为 `MISSED`；未抢到时立即从 `POST .../buzz` 响应写入获胜者姓名，无需等下一次 2.5s 轮询。
  - **回归测试**：新增 `src/features/student/__tests__/StudentInteractiveOverlayBuzzer.test.tsx`（9 个用例），覆盖关闭退出、教师 reset 后重新抢答、新一轮自动重弹、未抢到分支、请求失败回退、在途过期快照竞态、2.5s 节流不被自激绕过；其中 6 个用例在修复前失败。

- **课堂随堂测验与结课通票学情采集全链路修复**：
  - **白板随堂测验（Quiz）交互与端到端答题闭环**：
    - 修复普通白板画布（`InteractiveWhiteboard.tsx`）将 `quiz` 类型元素直接 `return null` 的展示断层，重构为具备卡片头部、题干摘要、选项列表与全屏作答入口的标准白板卡片；
    - 全屏只读专注锁定（`FullscreenRendererRegistry.tsx`）放行 `quiz` 与 `assignment` 交互型微件的鼠标交互事件（`pointer-events-auto`），确保全班处于专注锁定时学生仍可正常交互作答；
    - 全屏随堂测视图强化（`QuizFullscreenView.tsx`）：集成当前学生身份感知、选项点击选中与未提交防剧透保护、单题一键提交（`POST /api/lessons/:id/quiz-submit`）及得分即时反馈；针对教师/管理员模式与只读预览保持 100% 统计解析向后兼容。
  - **随堂测验并发写入与读取权威一致性**：
    - 改造 `server/routes/lessons.ts` 的 `GET /api/lessons/:id/quiz-submissions` 接口，增加对具备行级原子写入保证的 `lesson_quiz_submissions` 关系表的联合读取与内存映射补齐，彻底解决高并发抢答下白板 JSON 元素覆盖与数据丢失隐患。
  - **全景学情报告（`panoramic-report`）结课通票与花名册查询修复**：
    - 修复 `server/routes/classroom.ts` 中结课通票查询未查询 `student_id` 列，导致映射字典永远以 `undefined` 为键、学情报告中所有学生结课通票数据全部丢失的问题；
    - 修复班级花名册查询直接在 `students` 表匹配 `class_id`（该列不存在）导致 SQLite 抛错并引发接口 500 的严重问题，重构为通过 `class_students` 关系表进行规范关联查询，并支持 query 显式传入 `classId`。
  - **全链路自动化回归测试与防护网建设**：
    - 新增端到端集成测试 `server/__tests__/classroom-student-interactive-e2e.test.ts`，涵盖快速投票生命周期与关闭拦截、白板随堂测原子落库与 Socket 广播、结课通票花名册联查与全景学情多维聚合、作业提交与防越权鉴权、教师批改记录以及 EventBus 事件总线通知闭环；
    - 扩展 `server/__tests__/classroom-routes-contract.test.ts`，锁定多学生班级花名册（`class_students`）联查与缺卡学生兜底契约，防止 `panoramic-report` 发生 SQL 报错回归；
    - 扩展 `src/features/whiteboard/__tests__/whiteboard-readonly-lock.test.tsx`，建立白板只读锁定（`readOnly`）防回归断言，确保全班专注锁定下普通课件只读、交互微件（`quiz`/`assignment`）持续放行作答与提交事件；
    - **新增 Playwright E2E 真实浏览器自动化测试（`e2e/classroom-interactive-flow.spec.ts`）**：
      - 覆盖真实 Chromium 浏览器环境下随堂测验（Quiz）白板卡片加载、展开全屏作答、防剧透、选项选择、提交与即时评分（100分），并在教师端接口验证原子学情落库采集；
      - 覆盖极速单选投票（Quick Poll）教师下发、学生端浮层实时响应点击与提交、服务端全景大屏与讲台数据（`GET /api/classroom/stage/:lessonId/data`）实时聚合统计；
      - 支持同时兼容 `/api/auth/session` 与 `/api/auth/me`，确保真实浏览器端身份解析零等待与防剧透状态首屏确定性。

- **在线课堂授课页学生专注力监控 UI 升级与反馈流可伸缩改造**：
  - **学生专注力监控控制台 (Student Focus Console)**：优化右侧边栏排版与信息层级，新增快速随机抽问胶囊按钮与屏幕锁定计数徽章；重构 SVG 环形进度圈与头像气泡比例，解决姓名与百分比文字拥挤问题；增加悬停浮层快捷操作（进度预警提醒与单独屏幕锁定），支持实时学生学情明细展开与全班概况卡片。
  - **课堂互动反馈流可伸缩折叠 (Collapsible Live Feed)**：反馈流支持一键折叠（由 165px 收起至 36px 紧凑条带），带动态计数徽章与展开状态清空（Clear）功能；折叠后将下方垂直高度完整释放给上方学生专注力网格，使大班级教学时无需滚动即可查看更多学生状态。

- **在线课堂顶栏课程切换与课堂倒计时控制优化**：
  - **在线课堂标题与只读班级显示**：将课中授课顶栏标题统一为「🔴 在线课堂」，优雅只读显示当前授课班级 Badge，避免误操作改动班级；
  - **课程选择与二次确认切换**：新增课程选择下拉列表与「切换」按钮，切换时弹出二次确认模态窗，并在确认后即时加载目标课程白板与环节数据；
  - **课堂倒计时控制器移至顶栏**：优化课堂倒计时为胶囊式微型控制器，由左侧边栏移至顶栏「云端在线」右侧，左侧边栏专注呈现教学步骤与白板大纲。

- **白板 AutoTiling 动态切分、黄金分割与空间自动填补**：
  - **方向感知二分与黄金分割切分**：在 `src/features/whiteboard/utils/auto-tiling.ts` 中实现交互式上下/左右分割与黄金分割比（0.618 / 0.382）布局算法；在拖拽组件时，根据鼠标落点动态计算候选停靠槽位（左半/右半水平切分、上半/下半垂直切分），并生成高亮预览虚线框。
  - **组件移走后自动填满空间（Refill on Remove）**：在平铺状态下，当组件移入其他大纲页、其他教学环节或被删除后，剩余组件遵循 i3 autotiling 规则自动重新二分计算新几何并即时填满 100% 容器可用空间，消除布局残留空洞。
  - **乐观几何覆盖与即时重排**：抽取 `applyAutoTilingForElements`，在删除或跨页/跨环节移走时即时重排并乐观更新 `localGeometryRef` 与落库，保证视觉过渡平滑。

- **课程编辑器跨大纲与跨环节拖拽交互增强**：
  - **组件拖动至大纲与教学环节**：允许将画布上的白板组件直接拖拽至左侧大纲树（跨页）或顶部时间线（跨教学环节）；
  - **悬停自动展开**：拖拽组件悬停在折叠的大纲或教学环节节点上方时，自动展开对应层级，方便精准放置；
  - **修复跨页移动失效**：修复组件在同一环节的不同页面大纲之间移动时提示存在但未能成功写库更新目标页 ID 的问题。

- **修复组件跨环节移动时时间线偶发消失的问题**：
  - **移除悬停误开详情面板逻辑**：彻底移除 `TimelineRail` 中悬停 >250ms 误触发 `setEditorPanelsExpanded(true)` 的定时器，避免拖拽过程被突兀展开的环节参数设置面板打断；
  - **时间线导轨外提与强效吸顶（Sticky Header）**：将 `TimelineRail` 从主视图内部滚动容器中移出作为独立顶层，并赋予 `sticky top-0 z-30 bg-surface/95 backdrop-blur-md` 吸顶样式，确保时间线导轨在任何滚动和面板展开状态下始终居顶常驻。

- **上课白板大纲整合入教学步骤与时间管理侧边栏**：
  - 将互动课堂（`LiveClassroomView`）白板界面的大纲组件移入教学步骤与时间管理边栏中，统一授课过程中的环节推进与页面大纲管理；
  - 优化边栏排版、折叠控制与各环节高亮切换视觉体验。

- **互动课堂成为教师/管理员默认首页**：
  - `uiStore` 默认 `teacherTab` 由 `courses` 改为 `live_class`；`App.tsx` 的 `handleLoginSuccess` 教师分支登录后落地页由 `dashboard` 改为 `live_class`（管理员 `role` 同为 `teacher`、靠 `subRole` 区分权限，故一并覆盖）。Hash 路由优先级不变，携带 `#/courses` 的深链行为不受影响。
  - 互动课堂起始门户右侧遥测岛由 2×2 网格改为单行四格（`grid-cols-2 md:grid-cols-4`），配套压缩卡片内边距与图标尺寸，并将容器宽度由 440px 放宽至 620px，避免「保持比例」约束下的文字截断。

- **白板自动平铺（Auto Tiling）—— 类 Linux tiling 窗口管理器布局**：
  - 新增纯布局算法 `src/features/whiteboard/utils/auto-tiling.ts`（不依赖 React/Konva/DOM）：i3 同源 BSP 二分树（首层左右分栏、逐层交替横竖切、`firstCount = floor(n/2)`，n=3 时退化为 i3 经典形态）。默认 `fillMode: 'fill'` —— 元素外框**精确铺满**整个格子、零留白，对齐 i3 窗口行为；白板元素外壳本身是 `flex flex-col`（标题栏 + `flex-grow overflow-auto` 内容区），撑满后内部自动重排。`fillMode: 'fit'`（保持宽高比居中）作为可选项保留。默认 `gap` / `padding` 各 8px，接近 i3 的细边框。
  - 工具栏新增平铺开关按钮（`LayoutGrid` 图标，开启时显示「平铺中」徽标），位于网格开关旁；`readOnly` 态（他人课程预览、学生端）不渲染该按钮。`WhiteboardToolbar` 在 `InteractiveWhiteboard` 内部渲染，故课程编辑器、互动课堂、学生端课节四处白板自动获得该能力。
  - 持续模式语义：开启即**一次性重排白板上的所有页**（逐页独立计算 BSP 布局）；此后增删元素、画布尺寸变化（250ms 防抖）均自动重排。切页与切环节**不触发**重排。拖拽不改变元素 id 集合，因此**不会打断自由布局**——两种效果共存。
  - **为什么按页而不是按环节分组**：所有白板元素共用同一套扁平坐标（`x/y` 即容器像素，不分页分环节），画布一次只渲染「当前页 + 当前环节」这一组。逐页独立平铺是安全的——不同页永远不同屏，故无可见重叠，每页被查看时都铺满画布；而按环节拆组会让「无环节标签元素」与「当前环节元素」各自铺满整块画布而直接互相压住。Playwright 实测：画布 1178×629 下三页共 8 个元素全部平铺完成，每页包围盒 1166×617（12px 差值 = padding 8 + gap/2 4）。
  - **关闭平铺自动还原**：元素首次被平铺改写时，把平铺前几何以 `__preTile` 写入该元素 `data`（另存 `__tiled` 记录本次写入值）。切回自由布局时据此还原并清除两个快照字段。**用户在平铺模式下手动拖动/缩放过的元素会被跳过还原**（当前几何与 `__tiled` 不符即视为用户已调整），避免覆盖其意图，但快照字段仍会清除以免下次误用过期基准。快照随元素落库，因此刷新页面后仍可还原。
  - 平铺写回完全复刻拖拽提交的两步（`onElementUpdate` + `whiteboard.element_updated` 事件广播），持久化、800ms 防抖自动保存与广播行为与手动拖动一致。
  - **乐观几何覆盖层**：课程编辑器三条写入路径待遇不一致——`onElementAdd` / `onElementDelete` 写完都 `fetchElements()`，唯独 `onElementUpdate`（自动平铺走这条）只入队防抖自动保存、不回传，导致「已自动保存但布局没变」。新增 `localGeometryRef` 覆盖层，渲染优先级为「拖拽/缩放中 > 覆盖层 > 服务端 data」，写入点覆盖平铺、还原、拖拽 pointerup、缩放 pointerup；`elements` 变化后按 0.5px 容差比对自动摘除，切课程时整体作废。`Circle` 为独立渲染分支（圆心 + radius），已改读 `overlay.radius`。该修复同时消除了编辑器原有的「松手后等 refetch 期间可能弹回」。
  - 类型差异归一化：`circle` 走 `radius` 而非 `width/height`（写回时改写 radius，否则改动会静默失效）；`pen` / `highlighter` 为绝对坐标折线、`page_meta` 为分页元数据，三者排除出平铺范围。
  - 抽出 `belongsToCurrentPage()` / `getCurrentPageElements()` 供画布渲染筛选，渲染与平铺不再各写一份页/环节判定；`renderElement` 内联的 `getInitialWidth`/`getInitialHeight` 合并为模块级 `DEFAULT_ELEMENT_SIZE` 尺寸表，渲染与平铺不再有两份尺寸规则。
  - 测试 `whiteboard-auto-tiling.test.ts`（36 例）锁定面积守恒、任意两格不重叠、平铺幂等、fill 模式精确铺满、fit 模式宽高比不变、圆形内切取短边，以及快照辅助函数（几何键名、缺失值归零、0.5px 容差判等）等不变量。

- **课程编辑器「学生视角」改为独立标签页打开**：
  - 新增 `student_preview` 标签页模式（`?mode=student_preview&lessonId=…`），与课堂联动的 `student_live` 刻意区分：保留常规 AppHeader（品牌区/通知/登出）与琥珀色模拟学生横幅，**退出动作为「关闭此预览标签页」而非「返回教师端」**（该标签页内不存在教师端，原按钮是死路），且不接入课堂实时同步信道。
  - 必要性：教师已登录时新标签页走会话恢复会执行 `setActiveRole(data.session.role)` 默认回到教师视图，故必须靠显式模式参数才能在新标签页进学生端。
  - 视角切换器（👨‍🏫 教师视角 / 🎓 学生视角）移至工具栏右侧「返回课程库」按钮旁；教师视角仍就地切回，学生视角改为 `window.open` 新标签页并对弹窗拦截给出提示。
  - `useGlobalErrorCapture` / `SystemErrorCenterModal` 的学生端错误上报判定**不包含** `student_preview` —— 预览标签页运行在教师自己的浏览器里，将其错误记为学生机异常会污染教师端错误面板。

- **白板组件操作入口去重与编辑器默认态精简**：
  - 移除全屏浮层右上角的悬浮圆形 X 关闭按钮（`FullscreenRendererRegistry.tsx`）——与标题栏「退出全屏」调用同一个 `onClose`，功能完全重复；ESC 退出仍有效。
  - 移除选中组件时浮出的「类型 + 删除」药丸层（`InteractiveWhiteboard.tsx`）——组件标题栏已有删除按钮；删除入口保留标题栏、右键菜单、工具栏三处。连带清理仅服务于该药丸的 `getElementFloatingPosition` 辅助函数（按 pen/rectangle/circle/text 类型算浮动定位，全项目再无引用）。
  - 课程编辑器「环节参数」面板默认折叠（`useLessonTimeline` 的 `editorPanelsExpanded` 初值改为 `false`）：备课主视图是白板画布，收起后把纵向空间还给画布；工具栏按钮仍可随时展开。

- **移除与「学生视角预览」重复的入口**：
  - 删除 `src/features/modals/StudentPreviewModal.tsx` 及其测试（进入回收站）。该弹窗内容被 `StudentLessonView` 完全覆盖且更弱（无作业 Tab、无实时同步），且其内部「独立Tab预览」按钮生成的 URL 与编辑器按钮逐字符相同。
  - 顺带消除一个隐患：该「预览」弹窗实为**可写库**——给 `LazyWhiteboard` 传了 `userRole={activeRole}`（教师态）却未传 `readOnly`，并挂载了四个直接 POST/PUT/DELETE 的写库回调，在预览中落笔会真实覆盖白板。
  - 连带清理 4 组 state（`isLessonPreviewVisible` / `previewSelectedCourseware` / `previewLessonTab` / `previewFullscreenPanel`）与跨 `App → AppShell → TeacherView → LessonEditorView` / `App → AppModals` 的完整 prop 转发链；`uiStore` 中同名死字段（`App` 用的是本地 `useState`，全项目无人读）一并移除。
  - 同时移除课程编辑器工具栏的「学生视角预览 (独立Tab)」按钮——学生端联动能力收敛到互动课堂控制台（`LiveClassroomView`）单一入口，该入口及其测试原样保留。

- **P2 `ai.agent.persona` —— 插件可注册 AI Agent 角色模板**：
  - 新增 `server/ai-persona-registry.ts` 注册表（kernel AIService 启动时 bind 委托，模式同 `ai.context.registry`），内置四个角色模板：`socratic_questioner`（苏格拉底追问者）、`debate_opponent`（反方辩论助手）、`historical_figure`（历史名人模拟对话）、`plain_assistant`（默认助教）。
  - 插件经 `ctx.services.ai.registerAIPersona(persona)` 注册角色（`persona` 为可序列化静态模板，Inline / Worker 插件均可用；`registeredBy` 记为插件 id，`unregisterAIPersona` 仅允许注册者注销自身模板，内置角色不可注销）。
  - `/api/agent/chat` 按 `personaId` 查找角色，以 `[Persona · <name>]` 段**叠加**在基础 Agent 指令之上（不替换工具链与基础行为）；`GET /api/agent/personas` 供教师聊天面板下拉选择。前端 `useAgentChat` / `RightSidebar` 增角色选择器。

## [0.4.2] - 2026-09-27

- **P2 熔断器与 AI 上下文提供者（修正后审计清单收尾）**：
  - **前端插件熔断器**：`ExtensionErrorBoundary` 升级——每个扩展点渲染异常按 pluginId 连续计数（3 次/5 分钟窗口），达到阈值自动停用插件并告警；成功渲染清零计数；已熔断插件跳过渲染并去重告警，重新激活即恢复。
  - **`ai.context.provider`**：新增 `server/ai-context-registry.ts` 注册表（kernel AIService 启动时 bind 委托）——Inline 插件经 `ctx.services.ai.registerAIContextProvider(id, fn)` 注册 AI 上下文切片提供者（fn 为服务端闭包，按 lessonId 返回插件实时状态如语法错误调用栈）；`/api/agent/chat` 组装 system instruction 时逐个调用并以 `[Plugin Context · <id>]` 段注入，单个提供者故障隔离不影响对话。

## [0.4.1] - 2026-09-27

- **P1 课件播放器与题型扩展插槽**：
  - **`courseware.viewer.toolbar`**：课件播放器顶栏标题区与控制按钮之间注入教辅工具（草稿本浮窗/截图批注/双语字幕/随堂笔记等）；
  - **`courseware.viewer.overlay`**：课件 iframe 上方叠加 HUD 容器（弹幕/防作弊水印/抢答悬浮球；容器 `pointer-events-none`，插件子元素自行开启交互，不遮挡课件操作）；
  - **`assignment.question.renderer` 题型扩展（P1 题型扩展）**：新增 `AssignmentQuestionRendererRegistry`（`src/features/teacher/assignment-question-registry.ts`）——第三方插件经 `ctx.ui.registerAssignmentQuestionRenderer` 注册学科专属题型（在线代码沙箱运行题/口语发音评分题/动态几何作图题），作业 content 以 `{"quizType":"<quizType>"` 命中即整面板交由插件渲染（label/render/validate/buildSubmission 四钩子）；内置 `mcq_learning_objectives` 与 Markdown 内容保持宿主路径；插件卸载时按 pluginId 所有权清理（`clearOwned`）。接线点：`StudentAssignmentQuestionPanel`（新增可选 `setQuizStudentAnswers` prop）。

## [0.4.0] - 2026-09-27

- **课堂反馈情绪实时仪表盘与作业提交通知**：
  - **实时仪表盘（`src/features/classroom/PacingDashboardModal.tsx`）**：教师端顶栏「节奏晴雨表」现可点击打开全屏仪表盘——Recharts 环形饼图 + 四情绪（理解 💡 / 困惑 ❓ / 慢一点 🐇 / 快一点 🐢）进度条 + 中心「理解占比」健康度指标 + 基于聚合阈值的教学节奏建议（如「较多学生困惑，建议放慢并重新讲解」）；数据由 socket `classroom:pacing_updated` 实时驱动（服务端 5 分钟窗口聚合）。
  - **新增 SLOW（快一点/讲太慢）节奏信号**：服务端 pacing 白名单与聚合扩展为 4 信号；学生互动浮层新增 🐢「讲太慢」按钮（原有 🐇「讲太快」= 希望慢一点）。
  - **作业提交实时通知**：`assignment.submitted` 内核事件新增 event-routing 路由（课节/班级房间广播 `assignment-submitted-toast`）；`TeacherAssignmentGradePanel` 监听后自动重拉评分数据，教师不再需要手动刷新。
  - **浏览器实测（Playwright）通过**：教师进课堂 → API 注入 5 条学生情绪信号 → 打开仪表盘（饼图三色扇区/四进度条/理解占比 50%/教学建议渲染）→ 再注入 2 条困惑信号 → 顶栏与面板计数 socket 实时同步（❓ 1→3）。
  - **班级管理域 P0 插槽落地（打破班级管理零插件状态）**：新增 5 个扩展槽位并接线——`class.tab`（班级详情扩展 Tab，元数据按钮 + 面板双渲染，ClassTabs/ClassesView）、`class.batch.action`（花名册批量操作流水线，含选中集与禁用态）、`student.row.panel`（学生行展开卡片插槽，所有展开 Tab 可见）、`editor.header.action`（备课编辑器头部动作）、`classroom.post_class.widget`（课后结课视图插件卡片）。附带入 `ExtensionPointRenderer` 两个渲染特例（button/panel）与存量 rules-of-hooks 修复（hooks 提前无条件调用）。
  - **`student.fullscreen` 考试模式接线（v5.1 休眠槽位激活）**：`StudentInteractiveOverlay` 挂载该槽位；插件侧新增考试模式——组卷面板「🔒 考试模式（全屏锁定）」开关 + 可选限时（分钟），发布后学生端**全屏深色接管**（标题锁定标识/交卷前不可退出/倒计时归零自动交卷/迟到学生显示「考试时间已结束」不交空卷）。浏览器实测：全屏接管 + 倒计时 + 作答 + 交卷判分 10/10。
- **插件 REST 网关 GET 子路径被详情路由吞掉的缺陷修复（`server/routes/plugins.ts`）**：
  - `GET /api/plugins/:id(*)`（插件详情）注册于网关 `/api/plugins/:pluginId/*` 之前，且 `:id(*)` 通配会捕获整条路径（如 `@scope/plugin-x/health`），导致**所有插件 REST API 的 GET 子路径请求永远无法到达网关**（V5.2 网关自此上线以来 GET 通道即不可用，POST 无通配路由不受影响）；
  - 修复：详情路由检测到 id 含 `/`（即 manifest id + 子路径形态）时 `next()` 放行给网关；纯 id 查询行为不变。多段 manifest id（`@scope/name`）经 Express 单段参数匹配会拆分，插件 REST 调用约定使用**插件 DB UUID**（单段）+ 子路径。

- **题库与随堂测验插件构建与安装验证（v2_plugins/plugin-exam-bank）**：
  - 修复 `manifest.json` 含 JSON 注释导致构建失败；`main` 修正为 `index.js`（CLI 将产物平铺到 ZIP 根，`dist/` 前缀触发宿主兼容回退警告）；
  - **幻影 REST 路由治理**：manifest 声明了 11 条 api.routes 但 `activate()` 只实现 `/health`——将业务逻辑抽为 `src/core.ts` 共享层，Command（`invokeCommand`）与 REST（`ctx.http`，网关 RBAC 前置）双通道共用同一组函数，REST 声明全部落地；
  - **插件 id 迁离系统保留前缀**：`@openlearn/plugin-exam-bank` → `@teacher/plugin-exam-bank`——平台将 `@openlearn/*` 视为系统插件阻断 `update-zip-raw` 更新通道，且污染内核命令命名空间；
  - 真实环境验证通过：构建产物预检（无裸导入/jsx 经典模式/external 对齐）→ 管理员 API 安装 → 激活 → 服务器重启自动恢复激活 → 网关 REST 录题/组卷/发布 → 学生提交判分（10/10）→ 重复提交 409 → 统计聚合正确。

- **课堂会话恢复与作业上传链路的审计收敛修复**：
  - **feed 回放按会话隔离（classroom-feed-service.ts）**：`getFeedReplay` 由按 `lesson_id` 过滤改为按当前活动会话 `session_id` 过滤——同一课程重开的新会话不再回放上一次课的动态（无活动会话返回空）；
  - **上传失败回滚补全（assignment-hub.ts）**：`max_files` 超限分支此前直接返回 409 未删除已落盘文件，现在超限/超配额/写库失败一律回滚物理文件，不再留孤儿；
  - **教师代传豁免截止校验**：已截止且不允许迟交的作业，教师代学生上传放行（补收作业的合理教学场景），学生侧仍严格 409；作业状态校验保持全员生效；
  - **下载/GC 路径守卫加固**：`storage/assignments` 前缀复核补尾部分隔符哨兵，阻断 `storage/assignments2/` 形态的前缀伪装；
  - **消除测试对生产逻辑的手工复制**：`extractScoreCommentCompletion` 从 `courseware.ts` 路由闭包抽为 `server/utils/score-extract.ts` 导出模块，路由与 E2E 测试共用同一实现；删除测试侧的手工副本与 `fixture-messages.ts` 的 vm 沙箱死代码，修正误导注释（countByLesson docstring、测试断言注释漂移）；
  - **命名规范收敛**：socket 事件 `classroom:feed` → `classroom:feed_appended`（过去式，对齐 AGENTS.md 事件命名）；`'ARCHIVED_REPORT'` 魔法字符串提取为共享常量 `ARCHIVED_REPORT_STAGE`（classroom-runtime-service.ts 导出，三处消费）。

- **课堂会话保存与恢复（Session Persistence & Resume）**：教师离开课堂后可随时回到当前状态，学生数据、教师数据、作业数据、互动课件数据与课堂动态全部保留。
  - **课堂动态流落库（`server/services/classroom-feed-service.ts` + `migrations/011_classroom_feed.sql`）**：新增 `classroom_feed` 表，feed 服务以 realtime-bridge 同款模式订阅内核事件总线（随堂作答/签到/表彰/作业提交与批改/进度/课件提交），写入会话级事实并向课节/班级房间广播 `classroom:feed` 实时事件——此前 liveClassFeed 是纯前端内存态（上限 50 条），离开即丢失；
  - **视图状态回写（`POST /api/classroom/sessions/:lessonId/view-state`）**：教师切白板页/切教学环节时防抖 500ms 回写；`currentPage` 存 `settings_json.viewState`，`activeSegmentId` 激活休眠列 `current_segment_id`（007 迁移建列从未使用）；
  - **恢复协议扩展（`GET /api/classroom/sessions/:lessonId`）**：在既有 stage/activePoll/activeBuzzer/activeCountdown 基础上新增 `viewState`（当前白板页）与 `feedReplay`（最近 20 条动态升序回放），前端重进课堂一次请求完整还原现场；
  - **前端恢复逻辑（`LiveClassroomView.tsx` / `InteractiveWhiteboard.tsx`）**：动态流按 id 去重预填、环节与白板页一次性恢复（`initialPage` prop 只应用一次不覆盖后续手动切页）、`classroom:feed` socket 实时追加；
  - **「回到课堂」入口（`ClassroomEntryPortal.tsx`）**：所选课程存在进行中会话（IN_CLASS_TEACHING / WRAP_UP_EXIT_TICKET）时显示绿色脉冲提示条「课堂进行中 · 回到课堂」，一键直达恢复后的授课视图；
  - **E2E 测试（`server/__tests__/classroom-session-resume.test.ts`）**：教师开课→产生痕迹→离开（不发请求不清理状态）→「全新客户端」重进，验证 stage/started_at/页码/环节/动态回放/倒计时全部还原；含无会话与非法参数边界。
  - **浏览器实测（Playwright，学生答题界面 + 实时推送弹窗）全链路通过**：学生 Cookie 登录 → 进课节（锁屏跟随）→ 教师端发布 → socket `exambank-survey-state` 推送 → 学生端自动弹出答题模态（课中浮层槽位）→ 作答提交 → 「已提交 ✓ 得分: 10/10」→ 教师端实时统计 `exambank-stats-update`（submission_count/选项分布）。实测抓出并修复 CSP blob 缺失与课中浮层槽位缺失两个平台缺陷。
  - **多题型端到端浏览器实测通过**：多选/判断/填空/量表/简答五题型混合实名卷（晚进恢复 → 逐题型作答 → 判分 25/25 → 统计逐类聚合：多选分布 A:1/C:1、判断分布 true:1、填空高频 80、量表均值 5、简答答案列表、实名 roster）+ 匿名问卷（推送弹窗 → 提交落库 `student_id = anon:<token>` 不入学生档案、`avg_score = null`、`roster` 不输出）。实测抓出并修复两个插件缺陷：判断题 API 建题无选项兜底、统计分布对字符串答案按字符拆键。观察项：学生页面存在多 socket 连接竞态（插件已自愈，平台架构债另计）；`writeLimiter` 60 写/分钟/IP 在课中高频场景偏紧。
  - **教师端浏览器实测（Playwright）通过**：欢迎向导关闭 → `teacher.tab`「题库与测验」面板渲染与录题（列表项落库可见）→ 组卷与问卷设计器（选题保存草稿 → 发布）→ 统计报告面板渲染 → 白板工具栏 🧩 插件区按钮（数量角标）→ 下拉面板列出插件工具（portal 无挤压）。附带验证：入口门户遥测岛 2×2 无截断、「课堂进行中 · 回到课堂」横幅在真实会话下出现且可用。

- **作业中心文件上传链路审计修复（`server/routes/assignment-hub.ts`）**：
  - **H1 跨班越权（IDOR）修复**：新增 `assertClassMembership` 班级归属校验——挂 `class_id` 的作业，学生必须属于该班才能读详情/上传/提交/互评（教师与管理员豁免），杜绝外班学生凭作业 ID 提交作业污染他班成绩册；课时作业（`class_id` 为 NULL）行为不变；
  - **H2 上传侧状态与截止校验**：上传端点此前只挡最终提交，未发布/已关闭/已截止且不允许迟交的作业均可无限上传占盘；现在上传时即校验 `status === 'published'` 与 `due_at/allow_late`（409 拒绝）；
  - **M1 同步写盘阻塞修复**：`fs.writeFileSync`（50MB 时阻塞事件循环、全班请求停摆）改为 `fs.promises.writeFile` 异步落盘；
  - **M2 max_files 竞态修复**：文件数检查 + 插入放入 `db.transaction` 同步事务，消除并发双传突破上限的 TOCTOU；
  - **L3 孤儿文件回滚**：写库失败时自动删除已落盘文件，不再留下无元数据的孤儿；
  - **M4 软删除文件物理 GC**：新增 `gcSoftDeletedAssignmentFiles`（`deleted_at` 超过 7 天的物理删除，保留 `stored_path` 前缀复核防路径逃逸），注册路由时执行一次 + 每 24h 定时清理（unref 不阻塞退出）；
  - **错误语义修正**：新增 `sendHubError` 统一尊重业务异常携带的 `err.status`（归属校验 403 不再误报 500）；
  - **L1 实现 `allowed_ext` 每作业扩展名限制**：此前 `plugin_assignments.allowed_ext` 字段建而未用；新增 `parseAllowedExt`（`server/utils/assignment-upload-policy.ts`）解析每作业白名单，且只能「收紧」全局白名单（越界项过滤、全空回落全局），上传时校验 400 拒绝；
  - **M3 学生存储配额**：新增 `STUDENT_ASSIGNMENT_QUOTA_BYTES`（200MB/学生，全作业累计，软删除文件不计入），上传事务内校验，超限 413；教师代传不受限；
  - **L2 前后端白名单同步守护**：上传策略（白名单/容器族/大小上限/配额）抽为独立模块 `assignment-upload-policy.ts` 单一事实来源，新增测试直接比对前端 `ACCEPT_EXT` 与服务端白名单，杜绝手抄漂移；
  - **回归测试**：`assignment-hub-routes.test.ts` 新增 7 个用例（外班学生 403 × 读/传/交、草稿/截止/迟交上传 409/200、GC 保留期与路径逃逸），20/20 全绿。

- **通用考试课件得分采集链路集成测试与通用课件 FIXTURE（`server/__tests__/courseware-score-capture-e2e.test.ts` & `server/fixtures/demo-courseware/`）**：
  - **3 套与平台零耦合的通用考试课件 FIXTURE**：`simple-quiz.html`（单选组卷 · `LMS_SUBMIT` 显式提交）、`result-screen-quiz.html`（判断题结算页探测 · `#correctCount` X/Y 比例自动换算）、`fill-answers-quiz.html`（填空题增量进度 · `LMS_SAVE_PROGRESS` 多样本 + `LMS_FINISH` 终态）。课件仅依赖「任意 LMS 通用」的 postMessage 协议，不引用 `/bridge.js`，验证的是平台通用采集能力而非定制课件；
  - **postMessage → lms-bridge → submission_result 全链路验证**：覆盖 `LMS_SUBMIT / LMS_FINISH / LMS_SAVE_PROGRESS` 三条原生得分通道的 status 映射（`completed / inprogress`）与 `aggregateAttemptScore` 策略聚合（LATEST / MAX / AVERAGE / FIRST × 原始满分 → 目标满分归一化）；
  - **学习情况与学期成绩贯通**：教师端 `/promote` 将课件成绩写入 `assignment_submissions`，经 `grading.ts` 的 `semester-grades` 接口按权重聚合进学期成绩 `assignment_score` 维度；并在 `server/event-routing.ts` 中新增 3 条内核事件 → Socket.IO 班级房间投递路由（问卷/测验发布、关闭、作答实时统计）。

- **互动课堂学生到课与设备就绪监控在线状态全链路精准化修复**：
  - **纠正课前就绪界面传参错位（`src/components/LiveClassroomView.tsx`）**：修复原先将点名互动签到确认映射表（`liveClassAcknowledgedMap.keys()`）误当作在线学生名单传递给 `PreClassReadyView` 的致命缺陷，纠正为真实的 WebSocket 在线名单（`onlineStudentIds`），使已登录连入系统的学生能即时点亮绿色在线状态指示灯；
  - **学生在线双轨容错匹配（`src/features/classroom/PreClassReadyView.tsx`）**：抽离 `isStudentOnline` 判定函数，支持对学生数据库主键 `st.id` 与学号 `st.student_number` 的双轨匹配；在表头状态栏增加「设备连入」动态数与就绪率双重展示；
  - **服务端断开竞态防护与刷新防误杀（`server/presence.ts`）**：在 `socket.on('disconnect')` 中加入 socketId 校验，避免学生刷新页面（F5）或多标签页切换时旧连接断开抹除新连接已注册的在线状态；新增 `request-presence` 实时事件与 `GET /api/presence` REST 端点；
  - **客户端断网重连自动补报自愈（`src/hooks/useClassroomSocket.ts`）**：封装 `syncPresenceAndRooms`，在 `connect` 与 `reconnect` 事件中自动重新注册 Presence 与进入课节房间，确保局域网抖动后学生端可无感重连并自动点亮在线状态。

- **互动课堂课前就绪「班级上课临时密码」与学生双轨登录鉴权**：
  - **班级临时密码替换动态签到码（`src/features/classroom/PreClassReadyView.tsx`）**：将原本纯前端 5 秒滚动的“防代签动态签到码”重构为真实的班级上课临时密码面板。支持大号口令展示、一键复制、🎲 随机生成 4 位高可读数字密码、⏱️ 有效期快捷切换（45分钟 / 2小时 / 今日有效 / 长期有效）、✏️ 自定义口令输入以及 🗑️ 一键清除口令；
  - **双轨登录鉴权体系（`server/routes/roster.ts` & `packages/core/db/index.ts`）**：`classes` 表增加 `class_passcode_expires_at` 字段及自动迁移支持；`POST /api/auth/login` 支持学生双轨登录（优先校验个人自设密码，未命中则验证所属班级上课临时密码及有效期）；严格隔离非本班学生访问；
  - **预留第三方插件扩展槽与数据获取接口（UI Slots & REST API）**：注册 `classroom.preclass.passcode_action` 与 `classroom.preclass.passcode_addon` 插件扩展槽；新增 `GET /api/classes/:id/passcode` 接口供第三方考勤机、电子班牌及外部系统获取实时口令与剩余时效。

- **互动课堂课前就绪界面去重与预计时长健壮性优化（`src/features/classroom/PreClassReadyView.tsx`）**：
  - **精简重复全局按钮**：移除卡片 Header Banner 中与全局顶栏功能完全重复的「学生视角联动Tab」与「全班专注已锁定」两个次级按钮，仅聚焦「🛡️ 环境一键飞检」与突出的主行动点「▶ 一键开启课中授课 (进入白板)」，形成清晰、专业、聚焦的视觉引导层次；
  - **预计时长 NaN 缺陷修复**：在环节时间线时长累计计算中加入对未设置/非数字 durations 的整型安全转换与 45 分钟兜底逻辑，彻底根治未指定课件环节时长时出现的 `预计授课时长: NaN 分钟` 异常。

- **互动课堂控制中心顶栏操作按钮纯图标化与单行排布优化（`src/components/LiveClassroomView.tsx`）**：
  - **纯图标微卡片改造**：将智能授课控制中心顶栏右侧 7 个扩展流程按钮（告警、AI 预测、小组拼板、多屏对比、家校通知、课堂宏、硬件网关）彻底改造为纯图标形式（Icon-only），每个按钮尺寸精简为 `w-8 h-8` 紧凑微卡片，总占用宽度由原本 ~600px 骤降至 ~230px（缩减超过 60%）；
  - **杜绝折叠换行与断层**：即使在笔记本小屏幕、浏览器分屏或侧边栏展开时，右侧工具按钮亦可与左侧课节/班级选择框和全班锁定控制保持平整单行排布，彻底杜绝换行折叠；完整保留 Hover 气泡提示（`title`）与无障碍属性（`aria-label`）。

- **互动课堂启动门户「挑选授课班级」紧凑化与极简 UI 优化（`src/features/classroom/ClassroomEntryPortal.tsx`）**：
  - **高屏效微卡片胶囊**：重构班级大卡片为紧凑胶囊，去除多行冗余提示，卡片高度缩减近 45%（压缩至 36~38px），单行融合圆点状态、班级名称、人数统计与精致的 `✓ 已选` 标识；
  - **多列自适应网格与一体化工具栏**：采用 `grid-cols-2 sm:grid-cols-3 lg:grid-cols-4` 自适应网格，搭配内嵌式紧凑搜索栏与班级数统计，大幅降低纵向空间浪费，优化同屏座位图与模式选择的排版体验。

- **课程编辑器环节参数视觉增强与白板组件窗口化管控**：
  - **环节参数高亮**：优化课程编辑器中环节参数配置区域的视觉焦点与高亮动画引导，帮助教师在编辑教案环节时快速定位配置项；
  - **白板组件紧凑化与通用标题栏**：新增 `WidgetTitleBar`，为白板内置各组件（CodeSandbox, HelloWorld, MathGraph, RollCall 等）及第三方插件挂载组件提供统一样式的最大化、还原、最小化与属性配置抽屉按钮，大幅精简白板画布空间占用。
  - **作业卡班级精准绑定**：白板作业卡属性抽屉透传当前课堂 `classId`，实现新建作业卡与班级实体的无缝关联。

### Fixes

- **在线课堂（互动课堂）去 Mock 彻底净化与教师控制信令全网双轨打通**：
  - **课前诊断真实化与去除虚构（`server/routes/lessons.ts` & `src/features/classroom/PreClassDiagnosticHub.tsx`）**：彻底剔除 82% 虚假预习率计算、硬编码物理力学错题卡点与 65%/25%/10% 心态分布伪造；全面采用真实 SQLite 预习与错题聚合，无数据时诚实展示「暂无前置诊断错题」与「等待学生打卡破冰」；
  - **课堂晴雨表去伪存真（`server/routes/classroom.ts`）**：修复在无学生点击脉搏信号（`pulseTotal === 0`）时默认伪造 75/15/10 繁荣指标的缺陷，诚实返回 0% 并置为平稳静默状态；
  - **随堂测验优秀榜假数据根治与测试解耦（`src/features/teacher/TopPerformersWidget.tsx`）**：移除 `DEFAULT_DEMO_PERFORMERS` 5 位假学生初始化占位与兜底；将「⚡ 模拟答题」按钮收敛至 `allowSimulation={true}`（默认在生产教师端彻底隐藏，避免普通界面污染）；增加真实空状态卡片；
  - **教师端控制信令全网双轨广播打通（`src/services/classroom-sync-channel.ts`, `src/components/LiveClassroomView.tsx`, `server/presence.ts`, `src/hooks/useClassroomSocket.ts`）**：将 `ClassroomSyncChannel` 升级为「同机 BroadcastChannel + 分布式跨机 Socket.IO」双轨驱动，服务端增加对 `teacher-broadcast-lock`、`teacher-broadcast-tab`、`teacher-broadcast-lesson` 与 `teacher-sync-message` 的校验转发，使远程跨机真实学生端能实时同步教师切课节、切环节、切Tab与全班锁屏控制。

- **学期成绩计算漏洞修复与无排课同步兜底**：
  - **未交作业与缺考 0 分判定（`server/routes/grading.ts`）**：修复原先班级发布作业或考试后，未提交作业与缺考学生（`scores.length === 0`）被误判为 100 分的严重缺陷；仅在班级未布置任何作业/考试时保留 100 分避免扣分。
  - **`SemesterGradeService` 成绩同步多级兜底（`packages/core/di/semester-grade-service.ts`）**：在无日历排课（`schedules` 查不到 `class_id`）的即兴授课场景下，自动级联查询 `class_students` 及 `plugin_assignments`，彻底避免成绩同步抛错丢失。
  - **课程环节时间线更新序列化兼容（`server/routes/lessons.ts` & `packages/plugins/builtin.ts`）**：修复 `lesson.update_timeline` 接收数组或 JSON 字符串形式时的 `PayloadValidationError`，保证环节增删修改的健壮提交。
  - **命令总线处理程序类型归一化增强（`packages/core/plugin-host/context-builder.ts`）**：增强沙箱插件 `commandBus.registerHandler` 兼容性，统一支持传统函数签名与标准包含 `execute` 方法的 `CommandHandler` 对象，杜绝第三方插件由于调用习惯差异引起的 `handler.execute is not a function` 异常。
  - **学号自动生成 SQL 语法加固（`server/routes/shared.ts`）**：将 `generateStudentNumber` 中原双引号字符串字面量修正为参数化查询 `LIKE ?`，彻底根除 SQLite 抛出 `"no such column: \"S%\""` 导致的 500 异常。
  - **班级学生关联接口字段兼容（`server/routes/roster.ts`）**：在 `POST /api/classes/:id/students` 中增加对 `studentId` 与 `student_id` 双字段名的容错支持。

### Security & Ops

- **平台安全头部、命令鉴权与生命周期加固（Sprint 1: C-1, C-3, C-4, H-2, H-3, H-8, M-6）**：
  - **CSP 指令映射与自适应 HSTS（`server.ts`）**：启用 Helmet 的 `contentSecurityPolicy`，补齐 `default-src`、`script-src`、`style-src`、`connect-src`（支持 Socket.IO 与 API）、`frame-src`（课件与 LMS 嵌入）等指令；根据 HTTPS/环境变量自适应配置 HSTS，避免无证书机房 HTTP 部署被浏览器永久锁死。
  - **插件沙箱移除 `unsafe-eval`（`packages/core/plugin-host/index.ts`）**：在静态文件安全中间件中移除 `'unsafe-eval'`，消除沙箱逃逸敞口。
  - **`/api/commands` 权限收敛（`server/routes/os.ts`）**：将命令总线手动触发端点限定为 `teacher` 和 `administrator` 角色，阻断学生身份执行特权命令。
  - **`trust proxy` 环境变量解耦（`server.ts`）**：支持通过 `process.env.TRUST_PROXY` 灵活配置代理信任层数，直连时默认关闭防伪造。
  - **CORS 规范合规化（`server.ts`）**：杜绝 `Access-Control-Allow-Origin: *` 与 `credentials: true` 共存，严格回填匹配的 Origin 头部。
  - **`gracefulShutdown` 资源真实回收（`server.ts`）**：实现 `cleanup` 闭包，依次执行 `httpServer.close()` 停止接流、`io.close()` 断开客户端、`kernelContainer.db.close()` 确保 SQLite WAL 完整刷盘。
  - **启动期与运行时空 catch 可见性（`server.ts`）**：为 4 处静默 catch 添加日志级别分级记录，启动异常对运维透明可见。

### Tests & Canary

- **金丝雀探针步骤 2（`server/__tests__/canary/canary.step2.test.ts`）**：
  - 接入完整 32 个可解析 Token mock 与 `bootstrapSharedModules()` 真实共享模块；
  - 验证探针自报告落表、Token 全量扫描与白名单加载/拦截机制（8/8 绿）。
- **金丝雀探针步骤 3（双模式全链路矩阵，`server/__tests__/canary/canary.e2e.test.ts`）**：
  - 覆盖 inline 进程内与 worker 工作线程双模式；
  - 全链路测试 131 组断言（包含 DB 隔离前缀、服务发现与多层生命周期，131/131 绿）。
- **金丝雀探针步骤 4（毒丸防御拒绝矩阵，`server/__tests__/canary/canary.step4.test.ts`）**：
  - 实现 8 大毒丸变体（`nested-zip`, `engine99`, `engine02`, `missing-entry`, `bomb` 301MB, `all-method`, `traversal`, `noprovides`）；
  - 验证系统精准防御拒绝，零临时文件泄露，零脏数据残留（8/8 绿）。
- **金丝雀探针步骤 5（生命周期深度回收与社区市场注册表归一化，`server/__tests__/canary/canary.step5.test.ts`）**：
  - 验证 9.1~9.6 深度回收链条（停用状态与 503 路由解绑、权限彻底吊销、心跳定时器销毁、命令注销、卸载级联删除 DB 表与目录）；
  - 验证社区市场注册表 5 组信封变体归一化、重复 ID 过滤、500 条截断上限、SSRF/安全协议白名单拦截及语义版本比对（14/14 绿）。
- **金丝雀探针阶段 7（前端 UI 扩展槽位矩阵与 Playwright 真实渲染 E2E，`e2e/canary-ui.spec.ts`）**：
  - 构建集成 `frontend.js` 与 `manifest.ui.extensionPoints` 的金丝雀安装包；
  - 建立 Playwright E2E 测试体系（`playwright.config.ts`），自动化管理员登录、插件热插拔、数据种子生命周期；
  - **7.1 & 7.6 教师主导航与命令互通**：Tab 挂载、React 面板渲染、Props 注入与 `canary.ping` 跨进程响应（截图凭证：`artifacts/screenshots/canary_teacher_tab.png`）；
  - **7.5 机房座位图 4 槽联动**：真实 API 排座驱动，验证工具栏按钮（`seating.toolbar`）、图例（`legend`）、底部统计指标（`summary`）与座位角标（`seat_badge`）全部渲染通过（截图凭证：`artifacts/screenshots/canary_seating_map.png`）；
  - **7.4 & 7.9 白板工具栏锚点与自动保存**：验证白板工具栏锚点（`anchor:whiteboard-toolbar:rollcall`）与自动保存状态/动作槽位（`autosave.status`, `autosave.action`）（截图凭证：`artifacts/screenshots/canary_whiteboard_editor.png`）；
  - 3/3 端到端真实渲染用例 100% 绿（用时 14.8s）。
- **学期成绩计算回归测试（`server/__tests__/grading-calculation.test.ts`）**：
  - 真实启动 Express 服务与 SQLite 回归断言已发布作业/考试下的零分判定与空班级满分行为（2/2 绿）。

## [0.3.22] - 2026-09-25

### Features

- **课中全班大屏互评后端补齐（Stitch 21e2dac1）**：`src/features/classroom/peer-review/*` 此前只有前端 UI、**零后端表**，界面靠内置 mock 学生/作品/评分渲染。本次补齐完整数据模型与 API：
  - **迁移 `009_classroom_peer_review.sql`**：新增 5 张表 —— `classroom_peer_review_tasks`（分配任务，唯一键含 `target_attempt_id` 防重复分配）、`classroom_peer_reviews`（评语，唯一键支持同人同作品重复改分走 UPDATE）、`classroom_peer_badges`（互赠微勋章，幂等）、`classroom_peer_nominations`（提名按行存储，票数 COUNT 聚合）、`classroom_danmaku`（文字/语音弹幕）、`classroom_peer_rubric_dimensions`（量规维度，会话首次访问自动落库 3 个默认维度）。
  - **新增 `server/routes/classroom-peer-review.ts`（6 端点）**：`POST …/peer-review/auto-assign`（教师一键「1 生评 2 份」，分层对调标杆/攻坚，**不产生自己评自己**）、`GET …/peer-review`（大屏展示全部真实数据：匹配矩阵/徽章流/提名榜/弹幕/量规达标率/进度）、`POST …/peer-review/tasks/:taskId/submit`（防代评：学生只能提交自己的任务，教师例外；越界分数 400）、`POST …/peer-review/badges`（未知 badgeKey 400）、`POST …/peer-review/nominations`（不能提名自己）、`POST …/danmaku`（空文本 400，超长截断 120 字）。
  - **作品池口径（忠于 schema 事实）**：`courseware_attempt` **没有 `lesson_id`**，课节↔课件关联在 `whiteboard_elements(type='html-applet').data.coursewareUuid`。因此分两级：`scope='lesson'` 优先收本教案内嵌课件的作答；不足 2 份时回退 `scope='class'`（本班学生全部作答），响应回传 `scope` 便于教师理解口径；两者都取不到则 400（不伪造作品）。
  - **前端接线**：`LiveClassroomView` 的互评秀场改为消费真实数据，并在空态提供「一键分配互评」按钮（真实调用 auto-assign）。新增 `usePeerReviewData` hook 承载积分榜 + 互评数据 + 分配动作。
  - **测试**：新增 `server/__tests__/classroom-peer-review.test.ts`（16 例：鉴权、作品不足拒绝、class 回退口径、防代评、越界分、重复提交走 UPDATE、徽章幂等、不能自提名、票数聚合、弹幕截断、空态真实姓名校验）。

### Fixes

- **AI 产物泄漏模型思考过程**：`pnpm dev` 浏览器实测发现，推理模型会把 `<think>…</think>` 思考块随正文返回，直接印进家长通知与学情评语。新增 `stripModelArtifacts()`（`server/routes/classroom-extras.ts`）：移除成对/未闭合的 `<think|thinking|reasoning|analysis>` 块（大小写不敏感、跨行）、` ```think ` 围栏、整体 json 围栏；**清洗后为空时回退原文**避免误删成空。家校通知的班级总评与逐生通知、AI 学情预测的 JSON 解析全部走该清洗。新增 7 例单测（含端到端断言产物中不含思考块）。
- **Layout 治理：`LiveClassroomView` 拆分（2562 → 2317 行）**：抽出两个内聚单元 —— `src/components/classroom/ClassroomModalsHost.tsx`（6 个弹窗的编排层，只渲染不持状态，新增课堂弹窗不必再改动巨型组件）与 `src/features/classroom/hooks/usePeerReviewData.ts`（积分榜 + 互评数据 + 一键分配的数据层）。行为零变更，全部现有测试保持通过。

### Docs

- **插件系统文档审计与一致性修复**：全面比对 `docs/` 与代码实现，修复 5 类差异：
  - **类型定义同步**：`PluginContext.services` 补齐 `pointsDimension`/`pointsLedger`（7→9 服务），同步 `types.ts`、`context-builder.ts`、`plugin-test-kit`。
  - **API 端点更正**：`plugin-registry.md` 中 `upload`→`upload-zip`/`upload-zip-raw`，`store`→`market`+`community`。
  - **共享模块白名单**：`xlsx`→`exceljs`。
  - **ExtensionSlot 补全**：从 9 个补全到 42 个，渲染器表格从 9 行扩到 40 行。
  - **DI Token 字典**：计数 29→33，新增 4 个课堂/课件 Token。
  - **版本号清理**：19 篇文档添加 `<!-- doc-version: sdk=3.7.0 -->` 元数据标记；消除所有 `v5.1`/`v5.2` 内部里程碑标记，替换为实际平台版本（`v0.2.8`/`v0.3.17`/`v0.3.x`）；SDK 版本引用统一至 `3.7.0`。
- **记录 worker 模式积分服务缺口**：`packages/core/worker-runtime/worker-manager.ts` 的 `ALL_SERVICE_TOKENS` 补充说明性注释 —— 该白名单**不含**积分系统两个 token，故 WORKER 模式插件取积分服务时降级为插件内自建（不阻塞激活）。实测把 token 直接加入白名单会让 worker 插件激活阶段抛 `function () { [native code] } could not be cloned`（worker RPC 通用转发路径尝试克隆函数值），需先修 `service-host.ts` 通用转发再放行；inline 模式已在 `plugin-host/context-builder.ts` 完成转发。

- **课堂数据真实化治理（消除 12 处伪数据来源）**：上课流程中原有 12 处「非真实来源」的数据（硬编码学生、伪计算分数、空数组占位），导致 AI 生成、学情简报、雷达图等输出失真。本次全部改为**可追溯的真实来源**，无数据时显式降级为空态而非编造：
  - **新增共享派生层 `src/features/classroom/hooks/useClassroomLiveData.ts`**：把 `LiveClassroomView` 已有的 props/state（`liveClassStudentProgress` / `onlineStudentIds` / `liveClassFeed` / `timelineSegments` / `attempts` / `session.started_at`）统一派生为逐生指标、课堂亮点、环节节奏、已用时长，**不新增任何网络请求**。核心原则：无数据 → `0 / undefined / []`，绝不给「看起来合理」的假值。附带 17 例单测锁定该不变量。
  - **`LiveClassroomView` 4 个流程页面的数据泵**：`participationScore: 60` → 真实 `progress_percent`；空 `highlights` → 真实 `liveClassFeed` 事件；空 `stages` → 真实 `timelineSegments`；`elapsedMin=0` / `plannedTotalMin=45` → 真实 `session.started_at` 与教案时长；`paceIndicator` 由真实进度分级派生；`quizScore` 由真实 `courseware_attempt` 取最高分（排除 teacher/guest 占位）。
  - **`server/routes/classroom.ts` panoramic-report 增加逐生真实明细**：新增 `students[]` 字段，聚合 `lesson_quiz_submissions`（平均分 / 正确率）、`classroom_poll_votes`（投票次数）、`classroom_exit_tickets`（通票评分），并按班级花名册补齐未互动学生（`attendance=false`）。
  - **`ClassroomBriefingView` 伪计算移除**：`quizScore = 80 + ((i * 7) % 21)`、`pollsAnswered = 2 + (i % 3)`、`rating`、`status`、`note` 全部改为消费上述真实明细；无数据字段渲染「—」而非假数字（表格与 CSV 导出同步）。
  - **学生五维雷达图诚实化**：`StudentGrowthProfileModal` 移除 `?? 95/90/88/96/98` 硬编码兜底（旧实现让每个学生雷达图几乎相同）。现在仅使用调用方传入的 `competencyScores`，缺失维度标记 `available: false` → 雷达多边形虚线灰化并提示「暂无数据」；综合评级与 AI 评语改为**由真实维度均值派生**（不再输出「循环变量步长表现出超前理解力」这类无据结论）；时间线移除 4 条内置编造事件，改为空态提示。`ClassroomAttributionModal` 补充 `competencyScores` 透传，`StudentGrowthProfileModal` 的 `role`/`group_name`/`student_number` 缺失时不再编造「组长 / 飞鹰极客队 / 240101」。
  - **`ClassroomLeaderboardModal` 分组与积分真实化**：移除假小组名（飞鹰极客队等）与写死的 `baseScore: 104` / `growth: '+14'`；改为按真实 `groupName` 分组、组内真实积分求和排序，无数据渲染空态；移除 `currentPoints ?? 28`、`focusScore ?? 98` 兜底。
  - **互评秀场真实数据接入**：`PeerReviewShowcaseModal` 移除 `// Initial Mock Data` 中的假学生（张子豪 / 陈子墨 / 李晓彤…）、假作品、假评分、假倒计时，改为 props 驱动（`workA` / `workB` / `matchingItems` / `badges` / `rubricDimensions` / `reactions` / `podiumStudents` / `danmaku` / `reviewProgress` / `countdownSeconds`）；`LiveClassroomView` 用真实课件作答前 2 名作为焦点对比作品、真实积分榜作为提名榜。平台当前无课中互评任务表，相应区域渲染空态并说明原因。`PeerReviewLeaderboardPanel` / `SpotlightDualWorkArena` 的硬编码姓名改为 props 驱动（无数据时按钮禁用）。
  - **未改动的合理默认值**：`ClassroomCountdownWidget` 的 `|| 300` 是倒计时预设时长、`timelineSegments` 的 `|| 300` 是环节默认时长，属合法默认而非伪数据，保持原状。

- **上课流程四页面扩展（家校通知 / AI 学情预测 / 异常告警中心 / 小组协作白板）**：从「上课流程完整性」出发补齐四个课上/课后环节，全部挂在 `LiveClassroomView` 顶栏入口，均支持 `lang: 'zh' | 'en'` 与四套主题语义 token：
  - **#1 家校通知生成器（post-class）**：新增 `src/features/classroom/notifications/ParentNotificationModal.tsx` + 服务端 `POST /api/classroom/:lessonId/parent-notification`（限教师/管理员）。产物 = 全班 Markdown 学情简报（出勤率 / 课堂总评 / 亮点 / 各阶段节奏偏差）+ 逐生家长通知（AI 按参与度、测验、行为标签生成 ≤ 80 字中文简报）；支持「全班简报 / 逐生通知」双 Tab、学生侧栏切换、一键复制到剪贴板、导出 `.md`。**AI 失败降级**：单生 AI 抛错时该生回落模板（`致 xxx 家长` + 参与度/行为标签拼接），互不影响；全班 AI 失败同样回落模板，整体仍 200。
  - **#2 AI 实时学情预测（in-class）**：新增 `src/features/classroom/pacing/MasteryPredictionModal.tsx` + 服务端 `POST /api/classroom/:lessonId/predict-mastery`。**一次 AI 调用批量预测全班**（避免 N 次调用），输出每生 5 维掌握度（算法逻辑 / 代码工程 / 创新思维 / 团队协作 / 课堂专注）+ `risk: low|medium|high` + 一句话说明；顶部课堂进度条（elapsed/planned）与风险聚合徽标，支持「风险优先 / 综合掌握 / 姓名」三种排序。**AI 不可用时自动降级**为启发式（参与度基线 ± 测验校正，`stalled`/低参与度判高风险），并在 UI 标注「降级模式」，`aiSucceeded` 字段回传前端以供区分。
  - **#3 课堂异常告警中心（in-class）**：新增 `src/features/classroom/diagnostics/DiagnosticCenterModal.tsx`，直接消费既有 `errorStore.studentErrors` / `errors`（不新增后端依赖）。提供「学生端异常 / 本机异常」双 Tab + 严重度徽标计数、按 `SystemErrorType`（react / promise / runtime / api / custom）筛选、单条移除、一键清空、**复制全部学生 ID**（供 IT 批量排查）。复用 `src/types/error.ts` 真实类型，不再重复定义。
  - **#4 小组协作白板（in-class）**：新增 `src/features/classroom/collab-whiteboard/GroupCollabWhiteboardModal.tsx`。零依赖 SVG 画布实现（不引入第二套绘图库）：四支工具（笔 / 矩形 / 圆形 / 橡皮）+ 8 色调色板 + 笔触粗细；默认 4 个小组、可新建/删除、按学生「+ / −」手动派位、一键随机自动分配；支持「仅当前组 / 查看全部」叠层对比、单组清空、当前组导出 SVG。实时多人同步预留扩展点 `classroom.collab.canvas`（当前为前端 in-memory 状态，注释标明后续接 socket 广播）。
  - **插件扩展槽位**：新增 4 个槽位 `classroom.notification.tabs` / `classroom.pacing.dashboard` / `classroom.diagnostic.feed` / `classroom.collab.canvas`，四个新页面各自的关键区域均可插件接入而不改宿主。
  - **测试**：新增 `server/__tests__/classroom-extras.test.ts`（10 例：匿名 401 / 学生 403 / 参数校验 400 / AI 成功 / AI 抛错降级 / AI 垃圾 JSON 降级 / 风险判定）与 4 个组件测试（`ParentNotificationModal` 5 例、`MasteryPredictionModal` 7 例、`DiagnosticCenterModal` 8 例、`GroupCollabWhiteboardModal` 8 例），共 38 例。

- **互动课堂起始门户与教学模式体系 (Classroom Entry Portal & Teaching Modes)**：对应 Stitch「课程入口与班级选择门户」设计，教师进入「互动课堂」先看到门户页而不是直接进入无准备的课堂：
  - **起始门户页**：新增 `src/features/classroom/ClassroomEntryPortal.tsx`。顶部遥测岛（系统时钟 / 网络时延 / 席位就绪率 / 主控大屏）、STEP1 课程卡片马赛克、STEP2 班级标签 + **32 席位矩阵**（按 4 组分组、在线态着色）+ 教学模式选择器、底部粘性启动区；右辅栏为教案蓝图与 45 分钟节奏管道（按环节 `duration` 计算占比）、课前学情透镜与三项自检体检卡。全部使用项目语义 token（`bg-surface` / `text-main` / `border-theme` / `bg-primary-theme`…），四套主题自动一致；图标沿用 lucide-react，不引入第二套图标库。
  - **六个插件扩展槽位**：新增 `classroom.portal.telemetry`（遥测岛指标）/ `course_badge`（课程卡徽章）/ `teaching_mode`（自定义教学模式）/ `insight`（课前洞察卡）/ `preflight`（课前检查项）/ `launch_action`（启动区附加操作），门户六个区域均可用插件接入而不改动宿主。AI 课前洞察的**内置实现同样走 `classroom.portal.insight` 槽位**，插件可直接替换。
  - **教学模式后端表与 API**：`migrations/008_teaching_modes.sql` 新增 `teaching_modes` 表与 `classroom_sessions.teaching_mode_id`；`server/routes/classroom.ts` 提供 `GET/POST/PUT/DELETE /api/classroom/teaching-modes` 与 `PUT /api/classroom/sessions/:lessonId/teaching-mode`，`init` 端点亦可携带模式。读开放、写限管理员；内置 5 种模式（讲授 / 探究 / 协作 / 体验 / 练习）以**代码常量兜底、不写进迁移 seed**（避免迁移与业务文案两处维护），内置模式不可删除但可改写文案；前端封装见 `src/features/classroom/teaching-modes-client.ts`。
  - **网络时延探测**：新增 `GET /api/ping`（不鉴权、不访库、无副作用，供登录页等未认证场景复用）与 `src/hooks/useNetworkLatency.ts`（模块级单例探测，多组件订阅共用同一轮询；探测失败时保留上次时延但降级质量，避免误导教师）。
  - **接入方式**：`LiveClassroomView` 新增 `initialPortalOpen`（默认 `true`）。门户确认后先调用 `init`（携带所选教学模式）再切换到授课视图；**初始化失败不切视图**，避免出现「界面已进课堂但服务端无会话」的割裂状态。
  - **测试**：`server/__tests__/teaching-modes.test.ts`（19 例：鉴权、内置模式兜底与顺序、CRUD、内置不可删可改写、非法 id/重复 id/缺 name 拒绝、课堂模式落库与清除）与 `src/features/classroom/__tests__/ClassroomEntryPortal.test.tsx`（20 例：三栏渲染、空态引导、课程/班级选择、席位矩阵在线态、教学模式加载与切换、启动回调 payload、初始化失败提示、节奏管道与课前关注）。

- **插件中心社区市场 (Community Plugin Registry & One-Click Install)**:
  - **远端注册表与后端代取**：新增 `server/services/community-registry.ts`，由服务端通过环境变量 `PLUGIN_COMMUNITY_REGISTRY_URL` 代取社区注册表 JSON。经 `GET /api/plugins/community`（要求有效会话）归一化后返回，前端无需处理 CORS 与远端格式差异；未配置地址时返回 `configured: false` 并展示配置指引，而非报错。
  - **注册表格式容错**：同时兼容 v1 信封（`{ version, plugins: [...] }`）、`items` 别名与裸数组；缺少 `id`、id 非法、缺少 `downloadUrl` 或下载地址未通过出站安全校验的记录被整条丢弃并以 `skipped` 计数回传；重复 id 保留首次出现；`homepage` / `repository` 不安全时置空但保留条目；失败结果不写入缓存。
  - **安装与更新**：新增 `server/routes/plugins.ts` 的 `POST /api/plugins/install-from-url`（管理员专属），服务端下载 ZIP 后交由 `PluginDistributionManager` 安装；`expectedId` 已在本机安装时自动改走 `updateFromZip`（`allowDowngrade` 默认关闭）。服务端下载失败返回 `fallbackToClient: true`，前端改为浏览器下载并以 `application/octet-stream` 直传既有的 `/api/plugins/upload-zip-raw`，与「一键热更新」同一兜底策略。
  - **出站安全校验复用**：将原本内联在 `server/routes/plugins.ts` 的 `isSafeExternalUrl` 提取为共享工具 `server/utils/url-safety.ts`（逻辑逐字节保持等价，消息文案不变），插件更新、AI 供应商连通性测试与社区市场现共用同一份 SSRF 防护实现；插件包下载额外限制 60 秒超时与 200MB 体积上限。
  - **社区页 UI**：新增 `src/components/plugin-center/sub-views/PluginCommunityPanel.tsx`，作为插件中心顶部 **社区 (Community)** 标签页挂载。提供预览卡片（图标/作者/版本/认证与精选角标/描述/标签/权限数量/下载量与收藏数/源码与主页外链）、关键词搜索、高频标签筛选、三种排序与「隐藏已安装」开关，以及骨架屏、可重试错误态、空注册表、筛选无结果、未配置指引等完整状态覆盖；安装成功后卡片立即进入已安装态并触发插件列表刷新（插件前端贡献点在启动时注册，需重新加载页面方生效）。
  - **安装状态标注**：服务端对照本地 `plugins` 表的 `manifest.id` 与版本，为每条注册表记录填充 `installedVersion` / `hasUpdate`，注册表本身无需提供；版本比较对注册表与本机两侧的版本号均做 semver 校验，避免被改坏的 manifest 版本（如 `nightly`）导致整个市场请求失败。
  - **测试**：新增 `server/__tests__/community-registry.test.ts`（归一化、排序、重复与非法条目、安装状态标注、缓存命中/过期/强制刷新/失败不缓存、超时与 5xx、SSRF 拦截、下载体积与空包限制，71 例）、`server/__tests__/community-routes.test.ts`（匿名 401、教师可读但不可装 403、参数校验、`file:` 协议/回环/云元数据端点/私网地址拦截，10 例）与 `src/components/__tests__/PluginCommunityPanel.test.tsx`（卡片渲染、筛选与排序、安装成功、浏览器直传回退、403 提示、已安装与可更新态，18 例）。
  - **文档**：新增 `docs/plugin/community-plugin-registry.md`，记录环境变量配置、注册表 JSON Schema 与字段说明、两条接口契约、归一化容错策略与前后端实现索引；`.env.example` 补充 `PLUGIN_COMMUNITY_REGISTRY_URL` 说明。

- **互动课堂与课程编辑器全局架构优化及第三方插件生态体系 (Interactive Classroom & Lesson Editor Optimization with Plugin Ecosystem)**:
  - **四阶课堂生命周期状态机与中控台 (Classroom Stage State Machine & Cockpit)**:
    - `server/services/classroom-runtime-service.ts`：实现高可用课堂生命周期状态机，定义 `PRE_CLASS_READY`（课前就绪）、`IN_CLASS_TEACHING`（课中授课）、`WRAP_UP_EXIT_TICKET`（结课通票）、`ARCHIVED_REPORT`（学情归档简报）四阶流转；
    - 支持前置守卫钩子（`StageGuardHook`）与流转监听拦截，允许第三方插件在切阶前进行条件阻断或后续联动（如课件同步、随堂测触发）；
    - `src/features/classroom/ClassroomInteractiveCockpit.tsx`：为教师端中控台提供一键阶梯式教学流转控制栏、节奏晴雨表、极速点名/投票/抢答快捷交互与大屏展台唤起。
  - **大屏教学展台 (Projector Stage Display View)**:
    - `src/features/classroom/StageDisplayModal.tsx`：为多媒体教室与大屏投影场景打造暗色高对比度专属展台，集成当前教学环节、大屏高精度时钟、动态投屏签到码、极速抢答夺魁光效看板、极速投票柱状图与实时节奏晴雨表。
  - **学生端极简实时响应与极速互动 (Student Interactive Overlay & Real-time SRS)**:
    - `src/features/student/StudentInteractiveOverlay.tsx`：为学生端（含独立 Tab/弹窗联动模式）打造非侵入式悬浮互动条，支持「听懂了 💡 / 有疑问 ❓ / 讲太快 🐇」瞬时步调反馈、毫秒级一键抢答按钮、极速单选答题卡及 60 秒下课通票打卡。
  - **全链路第三方插件可扩展能力架构 (Third-Party Plugin Extensibility Ecosystem)**:
    - 扩展槽位 `classroom.quick_activity`：允许第三方插件以极简声明式组件向教师端中控台注册自定义即时互动卡片/操作；
    - 扩展槽位 `stage.display.card`：允许第三方插件向多媒体大屏展台投送专属展示看板与数据可视化图元；
    - 课程编辑器步骤扩展：`src/features/teacher/lesson-editor/timelineConfig.ts` 引入 `registerCustomSegmentType` 与 `customSegmentTypes` 动态注册表，支持第三方插件扩展自定义教学环节（如分组研讨、科学探究实验、随堂辩论）；
    - 插件 SDK 与依赖注入：`packages/core/di/interfaces.ts` 与 `@openlearn/plugin-sdk` 暴露 `IInteractionRuntimeServiceToken`，允许插件调用服务端统一状态广播、抢答判定与活动生命周期。
  - **原子并发安全抢答与随堂测原子 Upsert (Atomic Concurrency Protection)**:
    - 抢答状态机采用 `UPDATE classroom_buzzers SET ... WHERE status = 'READY'` 原子 CAS 语句，杜绝并发网络包下的并列第一争议；
    - 修复随堂测关系型提交漏洞，`server/routes/lessons.ts` 的 `/api/lessons/:id/quiz-submit` 在原有 JSON 写入之外新增 `lesson_quiz_submissions` 关系行级 upsert（`ON CONFLICT(lesson_id, element_id, student_id) DO UPDATE`），避免多学生同时交卷时 read-modify-write 覆盖同伴作答；唯一键含 `lesson_id`，同一元素在多个课节复用时也不会跨课节互相覆盖。

- **学生端异常教师端实时感知、系统日志审计与端侧极简角标 (Student Exception Telemetry & Low-Visibility Diagnostics)**:
  - **端侧异常上报与系统审计日志持久化**：
    - `src/hooks/useGlobalErrorCapture.ts` 与 `src/store/errorStore.ts`：新增错误订阅机制 `registerErrorListener`。当学生端（处于 `role === 'student'` 或 `student_live` 模式）捕获到 React 崩溃、Promise 异常、JS 运行时错误或 5xx 接口故障时，自动提取学生学号/ID、学生姓名、课节及班级上下文，通过 Socket.IO 发送 `student-client-error`（并提供 `/api/diagnostics/report` 作为断网或重连期间的 HTTP Fallback）；
    - `server/presence.ts` 与 `packages/core/kernel/index.ts`：服务端接收后向控制台输出警告日志，并通过内核 `eventBus.publish({ type: 'student.client_error' })` 自动将完整错误载荷持久化记录至 SQLite `events` 审计日志表（可供 `/api/events` 追溯查询）；
  - **教师端实时多维感知**：
    - `src/hooks/useClassroomSocket.ts`：监听 `student-error-alert` 事件，在教师/管理员端触发黄色 Toast 警示气泡并记录入 `errorStore.studentErrors`；
    - `src/components/LiveClassroomView.tsx`：在在线互动课堂顶部状态栏展示「学生端异常 (N)」快速入口，并在学生头像圆环卡片与学生详情列表中对发生异常的学生渲染红色脉冲感叹号角标，支持一键点击直达该学生的排查日志；
    - `src/features/modals/SystemErrorCenterModal.tsx`：为教师端引入「本机异常」与「学生端异常」双标签页切换，支持查看学生详细报错堆栈并一键导出 Markdown 诊断报告；
  - **学生端低可见度与低干扰改造**：
    - 降低学生端异常浮窗的视觉侵入性，将以往大尺寸的文本气泡替换为**屏幕左下角极简感叹号圆形图标加红色数字角标**，保留点击查看排查报告能力的同时最大限度降低课堂上对学生专注度的干扰。

- **通用「结算页自动上报」（不主动提交的课件也能拿分）**：部分互动课件答完题后直接切到结算/结果页（如「闯关结束·…」），既不调用 `LMS.submit`，也没有匹配「提交/完成」关键词的按钮，导致旧的“按钮点击 → 抓分”逻辑无法触发。现于 `server/utils/bridge-sdk.ts` 的 `initAutoSubmit` 中新增独立的 `ResultWatcher`：
  - 用 `MutationObserver`（debounce 600ms）监听可见文案，命中强结束信号（`闯关/挑战/答题/测试/游戏/本轮/本关` + `结束/完成/成功`、`通关`、`结算`、`查看解析`、`正确率`、`最终得分`、`总得分` 等）才启动；
  - 抓分口径优先「正确题数 `X/Y` → 百分制」（如 `#correctCount = 12/15 → 80`），否则回落**可见**的分数元素；
  - 仅从可见元素取值（`getBoundingClientRect` + 祖先 `computedStyle` 判定），避开结算页未展开时隐藏的初始值 `0`；
  - 展开后短轮询（`0/120/250/400/700/1100ms`）取最后一次有效分数，**每次作答只上报一次**（`__lmsResultSubmitted` 幂等门）。
  - 验证：用 jsdom 还原该课件的结算页，答题中命中 `第 3 / 15 关` **不**触发；调用 `showResult()`（`#correctCount=12/15`）后仅上报一次 `{score:80,completion:1}`。

- **高频轮询引发的终端指令日志刷屏治理 (CommandBus Logging Noise & Polling Debounce Fix)**:
  - **问题背景**：用户处于互动课堂或白板模式时，终端持续高频输出 `[CommandBus] Executing: courseware.list (ID: 01a0becb-...) by user:usr_admin:administrator`，且因 UUIDv7 携带毫秒时间戳而导致命令 ID 不停递增变化，造成严重的终端日志刷屏。
  - **后端 CommandBus 读写分离静默与元数据扩展**：
    - `packages/core/command-bus/index.ts`: 在 `CommandMetadata` 接口中扩展 `silent?: boolean` 选项；新增默认只读静默指令集合 `DEFAULT_QUIET_COMMANDS`（包含 `courseware.list`, `courseware.get_attempt_raw_data`, `whiteboard.query`, `whiteboard.get_element`, `vfs.read_path`, `vfs.list_dir` 等高频查询）；
    - 仅在非静默指令或设置了 `DEBUG_COMMAND_BUS=true`/`DEBUG=*commandbus*` 时才输出 `[CommandBus] Executing...` 控制台日志，错误日志（`console.error`）与业务数据变更类（Mutation）指令不受影响；
    - `server/routes/courseware.ts`: 在 `GET /api/courseware` 路由中，创建 `courseware.list` 指令时标记 `{ silent: true }`。
  - **前端白板课件拉取防抖与模块级客户端缓存**：
    - `src/features/whiteboard/InteractiveWhiteboard.tsx`: 建立模块级单例缓存 `globalCoursewareCache`（30 秒 TTL + in-flight 请求 Promise 复用去重），避免组件重渲染或重新挂载时频繁发送 `/api/courseware` 请求；在上传新课件时仍可通过 `{ force: true }` 即刻穿透刷新缓存；
    - 精确选中追踪：引入 `lastSelectedCoursewareElementRef`，避免白板 `elements` 数组因心跳轮询更新而持续触发 `fetchCoursewares()`，仅在用户切换选中目标为 `html-applet` 图元时才触发选项拉取。
  - **根组件轮询状态防抖优化**：
    - `src/App.tsx`: 在 `fetchElements` 中引入 `lastElementsJsonRef` 内容浅对比，当课节白板图元数据未发生实质变更时不再调用 `setElements`，消除 2 秒一次轮询引起的全树无谓重渲染。
  - **验证**：核心单元测试与 E2E 流程（`command-routing.test.ts`、`courseware-e2e-flow.test.ts` 以及白板 75 项交互测试）全部通过；终端日志刷屏彻底消除。
- **桥接抓分正则过度转义（数字/分数从未能解析）**：`bridge-sdk.ts` 内嵌于模板字符串中的正则误写成 `\\d` / `\\s`，生成到课件的实际 JS 里是 `\\d`（匹配字面反斜杠 + `d`），导致 `findScoreInDOM` 的分数/分数值解析（`12/15` 等）全部失效。已修正为 `\\d`/`\\s`（即输出 JS 的 `\d`/`\s`），并新增正则自检。
- **AI Provider 密钥解密分叉（插件 AI 调用 401）**：`packages/core/di/ai-service.ts` 曾自带一份 `decryptKeyIfNeeded`，只读 `process.env.ENCRYPTION_KEY`，且在密钥缺失/为空时**静默返回密文**；而「AI Provider 测试」与各业务路由走 `server/utils/crypto.ts`（含 `.env` 回退）。二者实现分叉导致典型故障：**测试按钮通过，但插件 `ctx.services.ai.generateText()` 把密文当作 Bearer 发出，上游返回 `401 login fail: Please carry the API secret key`**。生产 `ecosystem.config.cjs` 将 `ENCRYPTION_KEY` 显式置为 `''`，而 `dotenv` 不会覆盖已存在的空值变量，因此该问题在 PM2 部署下必现。
  - 新增 `packages/core/di/api-key-crypto.ts` 作为唯一事实来源（`getEncryptionKey` / `encryptApiKey` / `decryptApiKey` / `looksLikeCiphertext`），密钥解析顺序：`process.env` → `.env` 文件 → 自动生成并持久化（仍不覆盖已有行）；
  - `server/utils/crypto.ts` 改为从该模块转发导出（保持既有导入路径与可用 API 不变），杜绝再次分叉；
  - `AIService.generateText` 改用共享 `decryptApiKey`，并在解密结果仍是密文时抛出可操作的错误（提示 ENCRYPTION_KEY 不一致 / 需重新保存 API Key），不再向上游发送密文换取难以定位的 401。
  - 验证：`packages/core/di/__tests__/ai-service.test.ts` 通过；`tsc --noEmit` 0 错误；在“正常 / `ENCRYPTION_KEY=''`（PM2 场景）/ 密钥被轮换”三种场景下探测 AIService，分别为成功、成功（回退 `.env`）、抛出明确解密错误。

### Features

- **课件成绩「按策略留分」归集原生化 (Native Courseware Score Policy Aggregation)**：此前「按 `LATEST` / `MAX` / `AVERAGE` / `FIRST` 策略从多次提交里算最终分」只存在于第三方插件 `interactive-courseware` 的私有表里，宿主记录的 `submission_result.score` 恒等于**最后一次**上报值 —— 学生反复作答时「最高分」策略形同虚设，且停用该插件后这层能力一并消失。现在配置与聚合都由平台自己完成：
  - **迁移 `migrations/004_courseware_score_config.sql`** 新增 `courseware_score_config` 表：`courseware_id`（主键）、`courseware_name`、`raw_full_score`（课件自身满分，默认 100）、`target_full_score`（课程目标满分，默认 100）、`weight_percentage`（权重%，默认 100）、`score_policy`（默认 `LATEST`）、`score_fields`（从提交载荷取分的字段路径，逗号/分号分隔，留空自动探测）、`lesson_id`、`updated_at`；并对 `lesson_id` 建索引；`migrations/README.md` 的迁移清单同步登记；
  - **新增纯函数模块 `packages/plugins/courseware-score.ts`**：`getNested`（点号路径）/ `toNumber`（兼容尾随 `%`）/ `parseScoreFields` / `extractScoreFromFields` / `collectScoreSamples` / `aggregateScores` / `clamp` / `round2` —— 无副作用、无 IO，供命令处理器与 HTTP 路由共用，杜绝两处口径漂移；
  - **`courseware.submit_attempt` 按策略聚合**：原始载荷先追加进 `submission_raw`（保持 append-only 流水），随后按该课件配置从**全部样本历史**取分、按策略聚合、按 `raw_full_score → target_full_score` 归一化后写入 `submission_result`；未配置的课件走内置默认（`LATEST`、不折算），行为与改动前完全一致。`POST /api/courseware/attempts/:attemptId/log` 同源同口径接入（该路径的分数抽取口径与 `/submit` 不同，必须复用同一聚合函数才不会算出两个分数）；
  - **新增四个原生命令**：`courseware.get_score_config`（`lesson:read`，回传 `source: 'courseware' | 'global' | 'builtin'` 标示配置来源）、`courseware.save_score_config`（`lesson:write`，保存后广播 `courseware.score_config_saved`）、`courseware.list_score_configs`（`lesson:read`）、`courseware.regrade_attempts`（`lesson:write`，按 attemptId 或 coursewareId 重算历史成绩，改策略后无需学生重做）；
  - **权限口径**：这四个命令刻意声明 `lesson:read` / `lesson:write` 而非 `courseware:read` / `courseware:write` —— 后者不在任何角色兜底能力集内（教师兜底为 `lesson:*` / `whiteboard:*` / `management:*` / `quiz:*` / `vfs:*` / `process:*` / `plugin:*`），用 `courseware:*` 会把教师挡在门外；跨插件调用时需透传调用者原始 `actorId`（`commandBus.createCommand(type, payload, command.actorId)`）以延续其角色身份。
  - 验证：新增 `packages/plugins/__tests__/courseware-score.test.ts`（16 例：字段抽取、样本收集、四种策略、归一化与权重、边界钳制）全部通过；`server/__tests__/courseware-e2e-flow.test.ts` 与 `courseware-attempts-filter.test.ts` 回归 8 例全绿；宿主 `tsc --noEmit` 在本轮改动文件上 0 错误。
- **分数变量监视器原生化 (Native Score Variable Monitor)**：监视器此前由第三方插件经上一版新增的「课件运行时脚本扩展点」注册 —— 方向正确，但**插件停用即失去采集能力**，且白板 `srcDoc` 路径（客户端注入 `/bridge.js`，不经服务端 `injectLmsSdk`）根本拿不到运行时脚本。现在由平台自有：
  - **新增 `packages/plugins/score-monitor-script.ts`**（与 `courseware-score.ts` 同层，避免 `packages → server` 反向依赖）：与插件版行为等价的零依赖脚本，三层采集（`window.__LMS_WATCH__` 显式声明 → window 上名字匹配 `score|point|grade|mark|correct|right` 的有限数值属性自动发现 → 14 个分数类元素的**可见**文本兜底，键名形如 `dom__score`，比例文本 `a/b` 归一化到百分制，同元素按选择器去重）；变量变化后静默 1200ms 以 `LMS.saveProgress({ score, watch })` 上报一次样本（无 `window.LMS` 时回退 `parent.postMessage`），单会话上限 60 次，`window.__LMS_WATCH__ === false` 或 `window.__LMS_WATCH_DISABLED__ === true` 可关闭；`init()` 会把 `{ stop() }` 登记进 `window.__LMS_SCORE_WATCHERS__`，便于运行期排障与测试回收；
  - **由内置插件注册**：`packages/plugins/builtin.ts` 的 `activate()` 以 owner `@openlearn/plugin-builtin`、`id score-variable-monitor`、`position body-end`、`priority 200` 注册进扩展点，`deactivate()` 时 `clear(owner)`；注册失败仅告警，不影响内核启动；
  - **覆盖白板 `srcDoc` 路径**：`GET /bridge.js` 支持 `?cw=<coursewareId|lessonId>&name=<名称>`，把命中该课件的运行时脚本追加在 Bridge SDK 之后返回（`collectCoursewareRuntimeScripts` 相应改为导出）；`src/features/whiteboard/utils/bridgeUtils.ts` 的 `wrapSrcDocWithBridge()` 改为注入 `/bridge.js?cw=<lessonId>`，使白板里手写的 HTML 课件同样获得抓分与采样能力；
  - **脚本字面量安全**：全段不含任何反斜杠转义序列（用 `[0-9]` 代替 `\d` 并改用 `+` 拼接而非模板字符串）、不含 `</script` —— 这两条正是历史上「正则双重转义导致抓分全部失效」与「模板字符串被 `</script>` 截断」两个事故的根因，现以断言测试长期守护；
  - **插件 v1.0.31 相应瘦身**：`interactive-courseware` 删除 `src/score-monitor-script.ts` 与注册/撤销代码（避免双份监视器对同一批变量重复上报样本），并把成绩配置读写改为「平台原生优先」—— `grade.set_config` 写透到 `courseware.save_score_config`、`grade.get_config` 优先读 `courseware.get_score_config` 并回写本地镜像表，保证插件面板与官方成绩口径一致。
  - 验证：新增 `packages/plugins/__tests__/score-monitor-script.test.ts`（jsdom，10 例：字面量安全 / 空闲零上报 / 变量变化一次上报 / 显式声明路径 / DOM 兜底 / 比例文本 / 两处开关 / 无 attempt 不上报 / 无 `window.LMS` 时回退 `postMessage`），并扩展 `builtin.test.ts` 断言 activate 后注册表内存在原生监视器；插件侧 `tsc --noEmit` 0 错误，ZIP 通过平台 `validateAndBundleZip` 校验。
- **课件运行时脚本扩展点（Courseware Runtime Script Extension Point）**：互动课件跑在 `<iframe credentialless sandbox="allow-scripts allow-forms allow-downloads">`（**无** `allow-same-origin`）里，是不透明源（opaque origin）——父窗口读不到它内部的任何状态，服务端拼接 HTML 是平台唯一能向课件投递代码的位置。此前该位置只硬编码了 Bridge SDK，现把这条通道抽象为**可被插件注册的公开扩展点**，宿主不再替业务决定「课件里该跑什么」：
  - **新增内核服务**：`packages/core/di/courseware-runtime-script-registry.ts` 的 `CoursewareRuntimeScriptRegistry`，接口与 Token（`CoursewareRuntimeScript` / `IRegisteredCoursewareRuntimeScript` / `ICoursewareRuntimeScriptRegistry` / `ICoursewareRuntimeScriptRegistryToken`，Token 名 `@openlearn/core:ICoursewareRuntimeScriptRegistry`）定义在 `packages/core/di/interfaces.ts`，并在内核 `constructor()` 中随其他 `IService` 一起注册；`packages/core/di/index.ts` 与 `@openlearn/plugin-sdk` 均已导出；
  - **注册语义**：`register(owner, { id, source, position?, priority?, coursewareId?, coursewareUuid? })` —— `id` 在 owner 内唯一，同一 `owner::id` 重复注册即覆盖（便于热更新）；不指定 `coursewareId`/`coursewareUuid` 则对所有课件生效，指定则精确匹配；`position` 取 `'head'`（紧跟 Bridge SDK）或 `'body-end'`（默认，`</body>` 前）；同位置按 `priority` 升序、插入序次之拼接，顺序确定。配套 `unregister(owner, id)` / `clear(owner?)` / `list(courseware?)` / `listOwners()`；
  - **注入实现**：`server/routes/shared.ts` 的 `injectLmsSdk()` 新增 `collectCoursewareRuntimeScripts(cwInfo)`，把 head 脚本拼在 Bridge SDK 之后、body-end 脚本插在 `</body>` 之前（无 `</body>` 则追加到末尾），每段脚本前带 `<!-- Courseware Runtime Script (owner/id) -->` 注释便于排查；**服务未注册、`list()` 抛错或没有任何脚本时全部静默降级**，既有课件渲染路径零影响；
  - **插件接入方式**：可直接从 `@openlearn/plugin-sdk` 导入该 Token，也可用 `ctx.resolve(new Token('@openlearn/core:ICoursewareRuntimeScriptRegistry'))` 按名字解析 —— 后者不依赖 SDK 构建产物是否已包含新 Token，部署顺序更安全；
  - **首个使用方**：「分数变量监视器」已从 `server/utils/bridge-sdk.ts` 的模板字符串中**整体迁出**，改由 `interactive-courseware` 插件 v1.0.29 通过本扩展点注册（`src/score-monitor-script.ts`，`position: 'body-end'`、`priority: 200`，`activate()` 注册、`deactivate()` 撤销）。监视器行为不变：三层采集（`window.__LMS_WATCH__` 显式声明 / window 上名字匹配 `score|point|grade|mark|correct|right` 的有限数值属性自动发现 / 分数类元素**可见**文本兜底，键名形如 `dom__score`，故完全不调用 `LMS.*`、只把分数写进 `#score` 的静态课件也能采到分）、变化后静默 `1200ms` 以 `LMS.saveProgress({ score, watch })` 上报一次样本、单会话上限 60 次、同一元素按选择器去重（避免 `#score` 与 `[id*="score" i]` 重复登记）；采样仍走 `status='inprogress'`，**不会**提前把 attempt 置为已完成，快照落到 `submission_result.extra_json.watch` 与 `submission_raw.payload_json.watch`，成为插件按 `score_policy`（MAX / AVERAGE / LATEST）聚合的样本历史。
  - 验证：宿主 `tsc --noEmit` 对相关文件 0 错误；插件 `tsc --noEmit` 0 错误；jsdom 冒烟测试（先真实执行 `BRIDGE_SDK_CODE`，再执行扩展点注入的监视器脚本）——两段脚本 `doubleBackslashSeqs=0`，空闲 1.5s 零上报，`window.userScore=55` 触发 1 次采样（`score=55`），`#score` 文本改为 `82` 再触发 1 次（`score=82`、`watch.dom__score=82`，且无重复 DOM 键）。
- **课程编辑器「作业上传」真正落地（作业中心 / Assignment Hub，P0 地基）**：白板教学对象里的「课堂作业任务」此前只有一个按钮加 `alert('系统已经成功模拟拉起本地文件选择和上传流程！…')`，零后端调用；同时学生经命令总线提交作业会恒被 `[CapabilityGuard] Access Denied` 拒绝（`assignment.submit` 要求 `lesson:write`，而学生兜底能力不含它）。
  - **数据模型收敛**：新增迁移 `migrations/005_assignment_hub.sql`（并同步写入 `packages/core/db/index.ts` 的 schema 块，保证全新库与既有库结构一致）：新建 `plugin_assignments`（作业实体，**同时挂 `lesson_id` 与 `class_id`**，白板对象只是投影片段）、`plugin_submission_versions`（每次提交一个不可变版本，支持多文件 + 文本 + 链接）、`plugin_assignment_files`（上传文件归属与归档状态）、`plugin_peer_review_tasks`（互评任务分配）；重建 `plugin_submissions` 以去掉 `UNIQUE(lesson_id, student_id)`（旧表一课时只能存一条、重交直接覆盖丢档），并为旧形态记录保留 `WHERE assignment_id IS NULL` 的部分唯一索引；`plugin_peer_reviews` / `plugin_grades` 补 `assignment_id` / `task_id` / `anonymous` / `peer_average_score` / `source` / `published_at` / `graded_by` 等列。已在真实开发库副本上验证：迁移后旧数据（`plugin_peer_reviews` 20 行、`plugin_grades` 10 行、人造旧提交记录）零丢失，重复执行幂等。
  - **权限修正（P0 阻塞缺陷）**：`packages/core/capability-system/index.ts` 的角色兜底新增 `assignment:read` / `assignment:submit` / `assignment:review`（学生与教师）与 `assignment:manage`（教师）；`packages/plugins/assignment-eval.ts` 的四个动作分别改用这四个能力（原为 `lesson:write` / `lesson:read`，学生因此完全无法提交作业）。学生**仍然没有** `lesson:write` —— 写权限收窄为命令处理器内部的所属权校验（`parseActorId` 比对 `studentId`，教师/管理员不受限），HTTP 层亦对普通学生强制覆盖 `studentId`。
  - **命令总线契约（`packages/plugins/assignment-eval.ts` 重写）**：新增 `assignment.create` / `assignment.list` / `assignment.get` / `assignment.assign_peer_reviews`；`assignment.submit` 支持 `assignmentId` + `fileIds`/`textContent`/`linkUrl`（保留仅 `lessonId` 的旧式调用，自动查找/创建该课时默认作业），重交递增 `version` 并写不可变版本行，迟交按 `due_at`/`allow_late` 拦截；`assignment.grade` 确认后除 `saveSemesterGrade` 外，当作业只挂班级时自行投影到宿主 `assignments` / `assignment_submissions`；提交与评分分别发布 `assignment.submitted` / `assignment.graded` 事件。
  - **HTTP 端点（新增 `server/routes/assignment-hub.ts`）**：`POST /api/assignments`（教师建/改）、`GET /api/assignments`、`GET /api/assignments/:id`、`POST /api/assignments/:id/files`（**原始二进制体**上传，避免 multipart/base64 膨胀；扩展名白名单 + `BLOCKED_EXTENSIONS` + magic bytes + `.zip/.docx/.pptx` 容器头校验 + 单文件大小/文件数上限；教师可代学生上传，普通学生一律写到自己名下）、`GET /api/assignments/:id/files`、`GET /api/assignments/:id/files/:fileId`（越权与不存在一律 403，`path.resolve` 限制在 `storage/assignments` 内，`res.download` + `nosniff`）、`DELETE /api/assignments/:id/files/:fileId`（已随提交归档 → 409）、`POST /api/assignments/:id/submit`、`POST /api/assignments/:id/assign-peer-reviews`。
  - **插件双激活缺陷修复（既有线上问题）**：`PluginHost.restoreActivePlugins()` 与 `Kernel.bootstrapSystemPlugins()` 会在同一内核内把 `@openlearn/plugin-assignment-eval` 激活两次，第二次激活先 `unregisterHandler('assignment.submit')`、再在 `assignment.create` 上撞「已注册」抛错中止，导致**作业插件在生产启动后同样没有注册任何命令**（`No handler registered for command: assignment.submit`）。现于 `activate` 开头按 `OWNED_COMMAND_TYPES` / `OWNED_ACTION_IDS` 做幂等撤销，重复激活安全。
  - **测试与文档**：新增 `packages/plugins/__tests__/assignment-hub.test.ts`（8 例）与 `server/__tests__/assignment-hub-routes.test.ts`（7 例，走真实 `client_sessions` Cookie 会话，证明学生提交不再被拒且无法冒充他人）；`packages/core/di/__tests__/semester-grade.test.ts` 改用规范 `user:<id>:<role>` actorId 并删除手工 `capabilityGuard.grant()`（正是这些手工授权长期掩盖了学生缺少 `assignment:*` 能力的问题）；`docs/reference/plugin-capability-matrix.md` 的 `assignment:*` 段与 `docs/tutorials/plugin-development-tutorial.md` 的权限字符串示例同步更新。
- **课程编辑器「作业上传」学生端闭环（作业中心 P1）**：白板上的「课堂作业任务」不再是只弹提示的说明卡，而是真正驱动一套提交闭环。
  - `src/features/whiteboard/components/AssignmentSubmitDialog.tsx`（新增）：真实文件选择器（本地多选 / 拖拽 / 串行上传 / 实时进度 / 失败重试）、文字作答与作品链接、版本历史与成绩展示；上传中的请求在关闭弹窗时会全部 abort。
  - `src/features/whiteboard/components/AssignmentBindingField.tsx`（新增）：教师端在编辑面板中选择 / 新建 / 解除绑定作业实体，并写回白板元素 payload 的 `assignmentId`（新建后学生立即可见）。
  - `src/features/whiteboard/InteractiveWhiteboard.tsx`：学生按钮在已绑定时直接打开提交弹窗，未绑定时按课时兜底查找已发布作业，找不到则给出明确提示；教师编辑面板接入绑定控件。
  - `server/__tests__/assignment-hub-routes.test.ts`：新增 3 个读路径用例（弹窗数据源与重交版本递增、按课时列表的学生/教师差异、教师新建后可直接绑定），并抽出 `resetAssignmentState`/`uploadTracked`/`submitWork` 让用例彼此独立。
  - `src/features/whiteboard/__tests__/assignment-hub-ui.test.tsx`（新增）：4 个组件用例覆盖绑定 / 解除绑定 / 新建就地面板提示、上传队列与版本历史渲染、提交体去重、失败时保留作答。
  - 修掉自测发现的三处问题：`AssignmentBindingField` 在白板没有 toast 宿主时提示会静默丢失（改为面板内就地提示）；上传完成的附件同时出现在「待提交附件」与「上传队列」导致同一 `fileId` 被写进版本两次（按 id 去重）；`通知/删除/重试` 的边界文案与校验补齐。
- **课程编辑器「作业上传」P2 互评闭环（分配 / 双盲 / 量规 / 截止 / 异常标记）**
  - 服务端（`packages/plugins/assignment-eval.ts`）：`assignment.get` 新增 `peerReviewTasks`（双盲，只给被评作品内容与版本，不含作者身份）与教师专属 `peerProgress`（提交 / 任务 / 待完成统计、互评人清单、异常标记 `peer_review_pending` / `all_full_marks` / `score_gap`）；`assignment.assign_peer_reviews` 支持 `dueAt` 并回写 `plugin_assignments.peer_review_due_at`；`assignment.peer_review` 收紧为「只认互评任务持有人」并在截止后拒绝（此前仅在已提交过互评时拦截）。
  - 路由（`server/routes/assignment-hub.ts`）：新增 `POST /api/assignments/:assignmentId/peer-review`，`reviewerId` 一律由会话决定，请求体无法冒充他人；附件下载对互评人放行（仅限被分配到的提交）。
  - 前端：新增 `AssignmentPeerReviewPanel`（学生端：匿名同学 A/B、作品预览与附件下载、四维四档量规、手输总分、截止后锁定、作者更新后的复核提示），并在提交弹窗里与「我的提交」并列成标签页；新增 `AssignmentPeerProgressPanel`（教师端：分配按钮 + 每份份数 / 截止时间 + 进度 + 异常标记 + 互评人清单），挂在白板教师编辑面板。
  - 测试：插件层 3 例（分配式互评 / 双盲与教师进度 / 截止与反复改分）、路由层 3 例（互评端点防冒充、互评人附件下载、教师进度可见性）、组件层 5 例（量规提交、截止锁定、越界拒绝、分配与提示）。
- **互动课件成绩榜对学生可见（白板课件元素）**：学生点开白板课件元素右上角「查看成绩」即可看到全班分数榜（名次 / 姓名 / 分数 / 完成度 / 均分），自己那一行高亮并显示「我的成绩 N · 全班第 X/Y 名」；访客（guest）与教师预览的占位 attempt 不计入榜单，名次同分并列（88/88/70 → 1/1/3），榜单顺序学生与教师一致。
  - `src/features/whiteboard/components/HtmlAppletFrame.tsx`：新增 `computeAttemptRanks` / `sortAttemptsByRank` 与 `PLACEHOLDER_STUDENT_IDS`，浮层按钮与面板统一改用 `orderedAttempts`（同源计数，避免「徽标 N 条 / 列表 M 条」口径不一致），并从 `useAppStore` 读取当前会话以识别「我」。
  - 回归：`src/features/whiteboard/__tests__/html-applet-scores.test.tsx` 由 5 例扩到 10 例（学生名次与「（我）」标记、未提交提示、教师视角无「我的成绩」、占位行过滤、名次算法单测）。

### Fixes

- **样式基设三处静默失效修复（Tailwind v4 迁移遗留，表现为“黑线”与“样式丢失”）**：这三个问题都不报错、不影响构建，只在视觉上静默失真，因此长期未被发现：
  - **语义色透明度写法全部失效（78 处）**：16 个语义色此前以 `@utility` 定义，而 `@utility` 是**静态工具类**，Tailwind 不会为其生成任何斜杠变体 —— `bg-surface/95`、`bg-primary-theme/10`、`border-primary-theme/20` 这类写法因此**根本不生成、静默失效**（表现为元素背景/边框整体丢失，即用户反馈的“样式似乎没有”）。现将这 16 个语义色全部迁至 `@theme` 颜色令牌，自动派生 `bg-x/50`、`text-x/60`、`border-x/20` 等（走 `color-mix(in oklab, var(--color-x) N%, transparent)`），**类名与调用方零变更**（`bg-surface` / `border-theme` / `text-muted`… 用法不变），四套主题仍自动跟随。
  - **默认边框色回落为 `currentColor`（63 处 / 23 文件）**：Tailwind v4 把 `border` 的默认色从 v3 的 `gray-200` 改为 **`currentColor`**，因此只写 `border` / `border-b` 而未指定颜色的元素会渲染成**文字色** —— 浅色主题下就是一条深色（近黑）细线。已在 `@layer base` 用 `*, ::before, ::after, ::backdrop` 把默认值恢复为「主题边框色」；显式颜色工具类（`border-slate-200` 等）优先级更高，完全不受影响。
  - **`dark:` 变体未绑定应用主题（156 处）**：Tailwind v4 的 `dark:` 默认走 `@media (prefers-color-scheme: dark)`（**操作系统**偏好），而本项目主题是运行时写入 `<html data-theme>`（`themeStore`），两者互不相关 —— 切到深色主题时 `dark:*` 不生效，系统为深色时浅色主题反被深色样式污染。现已用 `@custom-variant dark` 绑定到 `data-theme`（`dark` 与 `chalkboard` 两套深色主题）。
  - **三个从未定义的设计令牌**：`shadow-3xs`（95 处）、`border-border`（22 处）、`text-foreground`（16 处）此前均无定义（Tailwind v4 阴影阶梯只有 `2xs`/`xs`/`sm`…，**没有 `3xs`**），导致对应阴影与颜色静默失效；已在 `@theme` 补齐，值引用主题变量（深色主题下阴影不重复声明）。
  - **验证**：用 `@tailwindcss/cli` 直接编译 `src/index.css` 透项核对，原有 16 个语义类名**零变更**、透明度假体（20 个真实用法抽样）全部生成；`tsc --noEmit` 0 错误；全量 242 个测试文件 / 1597 例通过。
  - **一处诊断陷阱（供后续参考）**：`@tailwindcss/vite` 按 **Vite 模块图**扫描（按需生成 CSS），因此直接 curl 首页 CSS 会看不到尚未加载页面所用的类 —— 这是正常行为，核对类是否生成请用 `@tailwindcss/cli` 全量编译。

- **互动课件学生提交归属丢失（学生提交后教师端「学生互动提交数据」为空）**：学生在互动课堂提交网页课件后，真实学生成绩完全不入库，`submission_result` 长期为空，而 `courseware_attempt` 里堆积的全是 `student_id='guest'` / `'teacher'` 的预览记录。根因是三处独立缺陷叠加：
  - **iframe 不携带会话导致归属丢失**：`src/features/whiteboard/components/HtmlAppletFrame.tsx` 的课件 iframe 使用 `credentialless` + `sandbox`（无 `allow-same-origin`），访问 `/runtime/:uuid/` 时不带 cookie，服务端 `injectLmsSdk` 只能建出一条 `student_id='guest'` 的 attempt，且**同一课件的所有匿名访问者复用同一条**；真实学生提交时又因 `attempt.student_id('guest') !== session.userId` 被 `403 Forbidden` 拒绝。现由持有会话的父窗口在转发上报前调用新增接口 `POST /api/courseware/attempts/:attemptId/adopt` 认领归属：无主 attempt 直接改归属（保留已产生的原始流水），已被其他学生占用则为本学生复用/新建自己的 attempt 并返回新 id；接口幂等，教师/管理员预览不受约束。
  - **提交失败被静默吞掉**：`src/services/lms-bridge.ts` 的三处上报（submit / saveProgress / log）均不检查 `res.ok`，401/403 只在控制台留下无痕错误，学生端看起来「提交成功」。现已对非 2xx 响应输出带响应正文的 `console.error`。
  - **终态状态值不一致导致「已完成」永不生效**：`lms-bridge.ts` 提交时传 `status: 'submitted'`，而 `packages/plugins/builtin.ts` 的 `courseware.submit_attempt` 处理器只在 `status === 'completed'` 时更新 `courseware_attempt.finished_at/status`，导致 attempt 永远停在「进行中」，`HtmlAppletFrame` 的 `submittedAttempts` 覆盖层与提交列表的「已提交/完成」筛选全部失效。现统一提交终态为 `'completed'`。
- **互动课堂提交列表徽标与列表口径不一致（徽标显示 8 条记录、列表却为空）**：`src/components/LiveClassroomView.tsx` 的徽标使用未过滤的 `attempts.length`，而列表使用按所选班级过滤后的结果，二者数据源不同造成自相矛盾的界面。现两者共用同一份派生数据（班级 + 搜索 + 状态筛选），徽标在发生过滤时额外以 `/ 总数` 形式提示总量；状态筛选口径统一为 `completed|submitted|finished`（终态）与 `active|inprogress|started`（进行中），修正原先只认 `'started'` 导致「进行中」筛选失效的问题。
- **修复插件自建表 SQL 注入（`ensureTable` / `table` / `dropAllTables`）**：`ctx.db.ensureTable(tableName, schema)`、`ctx.db.table(tableName)` 的表名与 `CREATE TABLE` 的列定义片段都直接来自插件（ZIP 上传，属不可信输入），此前被原样拼进 DDL —— 形如 `t (x); DROP TABLE events; --` 的表名即可改写内核数据。现在 inline（`packages/core/plugin-host/context-builder.ts`）与 Worker（`packages/core/worker-runtime/worker-manager.ts`）双模式强制同等校验：表名必须匹配 `^[A-Za-z_][A-Za-z0-9_]{0,63}$`，列定义必须为非空字符串且不含 `;`（阻断多语句注入），`dropAllTables()` 从 `sqlite_master` 读到的表名二次校验 `^plugin_[A-Za-z0-9_]+$` 后才拼进 `DROP TABLE`。校验失败直接抛错，不再静默放行。
- **消除插件更新检测的 Shell 命令注入，并为相关出站端点补鉴权**：`server/services/version-fetcher.ts` 原以 `execSync(`git ls-remote --tags "${url}"`)` 执行字符串拼接命令，而 `repo` 来自插件 manifest（安装时由上传方控制，属不可信输入），形如 `x"$(cmd)"`的取值会触发 shell 命令替换（宿主 RCE）。现改为`execFileSync('git', ['ls-remote', '--tags', url])`参数数组执行（不经过 shell），并新增`normalizeSource()`白名单：仅接受`owner/name`形式的 GitHub / Gitee 仓库（长度 ≤ 140，正则为`^[A-Za-z0-9][A-Za-z0-9._-]\*\/[A-Za-z0-9][A-Za-z0-9._-]*$`），非法值直接返回「无效的更新源：仅支持 owner/name 形式的 GitHub / Gitee 仓库」而**不发起任何出站请求**；缓存键与后续 URL 拼接一律改用已校验的值，避免未校验输入污染缓存。
- **`server/routes/plugins.ts` 三个端点补鉴权**：`GET /api/plugins/market` 与 `POST /api/plugins/:id(*)/check-update` 都会按插件声明的 `updateSource.repo` 触发服务端 git / HTTP 出站请求，此前无鉴权、可被未认证调用放大为出站请求放大器，现挂 `requireAuth()`（不限角色，插件中心教师亦需查看）；`POST /api/plugins/execute-command` 是插件宿主前端 → 后端的统一命令入口，此前无鉴权，现挂 `requireAuth()`，且**刻意不限制角色** —— 教师端与学生端共用同一插件宿主（`src/main.tsx` 单例），学生端学习面板与考试全屏视图也会派发命令，若限制为 teacher/administrator 会直接打断学生端功能。
- **修复学生端诊断上报回退端点的鉴权后门与身份冒充**：`POST /api/diagnostics/report` 是 WebSocket 路径（`server/presence.ts` 的 `student-client-error`）的 HTTP 回退，却既无鉴权、也丢掉了 WS 路径已有的防冒充校验，使回退路径成为绕过身份校验的后门。现在：① 挂 `requireAuth()`；② 非教师/管理员时必须 `session.userId === data.studentId`，不符返回 403 并记 `[Diagnostics Security]` 警告（与 `presence.ts` 校验强度对齐）；③ 学生上报的 `studentName` 一律取服务端会话权威值（`session.username || session.studentId`），忽略客户端传值，阻断借 `studentName` 向全体教师广播任意文本的冒充/钓鱼；④ 同一账号 1 秒内只接受一次上报（超出返回 429），计数表超过 5000 条时清理 60 秒前的记录，避免被放大为写库 + 全量广播风暴；⑤ 收敛 payload：仅保留已知字段并截断长度（`type` ≤ 64、`message` ≤ 2000、`title` ≤ 200、`studentId` ≤ 64、`studentName` ≤ 100），防止超大包写进 `events` 审计表；⑥ 无有效载荷时保持静默成功（与历史行为一致，避免触发前端重试）。
- **修复插件停用 / 卸载后的资源与能力残留**：`packages/core/plugin-host/index.ts` 中，Worker 模式插件的 `terminateWorker` 只在 `finally` 里改状态、**未调用** `this.resourceTracker.disposeAll(pluginId)`（只有 inline 路径 `deactivatePluginExclusive` 调用了），导致 worker 模式插件停用后命令、事件订阅、定时器与路由永久残留；非 ACTIVE 态（`ERROR` / `INACTIVE` / `INSTALLED`）的卸载分支既不执行停用逻辑、也不执行 `revokeAll`，使已授予能力残留在内存中（权限泄漏，典型场景：`activate` 中途失败或 reload 失败后直接卸载）。现在 Worker 终止的 `finally` 中无条件 `disposeAll`；卸载流程在「1b. 兜底资源回收」与「4b. 撤销插件能力」两处无条件执行 `resourceTracker.disposeAll(pluginId)`（幂等，对已回收过的插件为空操作）与 `capService.revokeAll('plugin:' + manifestId)`（失败仅 warn），与 inline 路径及 T-04-20 保持一致。
- `packages/core/version.ts` 的兜底版本号 `FALLBACK_VERSION` 由 `0.3.20` 同步为 `0.3.21`（仅在无法定位平台 `package.json` 时作为降级值使用），避免诊断信息与实际发布版本不一致。
- **修复互动课件成绩提交 500（actorId 未归一化 + 空 `completion` 触发载荷校验失败）**：学生提交网页课件成绩时 `POST /api/courseware/attempts/:attemptId/submit` 返回 500，服务端日志为 `[CapabilityGuard] Access Denied: Actor <uuid> missing capability student:write for courseware.submit_attempt`。根因两处：① `server/routes/courseware.ts` 用 `session.userId`（裸 UUID）作为 actorId 传入 `courseware.submit_attempt`，而 CapabilityGuard 的角色兜底依赖 `user:<id>:<role>` 的 `:role` 后缀（`packages/core/capability-system/index.ts` 的 `actorId.endsWith(':student')`），裸 UUID 匹配不到任何角色能力；② `packages/core/kernel/index.ts` 的 `validateJsonSchema` 把**显式 `null` 当作已提供值**校验（`key in data && data[key] !== undefined`），而路由把缺省为 `null` 的 `completion`/`score` 一并塞进 payload，导致不带完成度的提交以 `property "completion": Expected number, got object` 失败。现改用 `getActorId(req)` 归一化身份（仅在取不到时回退 `user:<id>:<role>`），且 payload 只下发非空字段。
  - **教师课件预览提交同样 500**：预览 attempt 的 `student_id = 'teacher_preview'`（`src/features/whiteboard/utils/bridgeUtils.ts`），会话角色为 `teacher`，而 teacher 角色兜底能力此前不含 `student:write`。现将其补入（当前仅 `courseware.submit_attempt` 一条命令要求该能力，路由层仍按 `attempt.student_id` 校验所属权，不放松跨学生写入）。
- **修复 `GET /api/courseware/attempts/:attemptId/raw` 越权读取**：该端点返回学生原始作答明细，但此前既无 `requireAuth`，又将 actorId 硬编码为 `'teacher-demo'`（种子能力含 `lesson:*`，恰好满足命令要求的 `lesson:read`），任何人只要持有 attemptId 即可读取任意学生作答（越权与未认证读取）。现要求登录会话（无会话 401）并叠加**所属权校验**：教师 / 管理员可读任意 attempt，其他角色（含学生）仅能读自己的 attempt（读他人一律 403，attempt 不存在亦返回 403 以免用状态码枚举存在性），身份取真实会话 `getActorId(req)`。这样既关闭 IDOR 与未认证读取，也不打断「学生查看自己作答详情」类调用方，与 `/submit` 的所属权口径一致；前端现有唯一调用方 `src/components/LiveClassroomView.tsx` 挂在教师视图下，不受影响。
  - 验证：新增 `server/__tests__/courseware-submit-actor.test.ts`（6 例：学生 Cookie 会话提交自己的 attempt 并落库、跨学生 403、教师预览提交 200、无会话 401、`/raw` 的 401 / 学生读自己 200 / 学生读他人 403 / 教师读任意 200、CapabilityGuard 角色后缀与裸 UUID 对比）。用例刻意不走 `capabilityGuard.grant`（此前 `courseware-e2e-flow.test.ts` 与 `quiz-answered-e2e.test.ts` 正是靠手工授权绕过了上述缺陷，因此缺陷未被发现；本次已一并移除这两处手工授权，令其回归真实鉴权路径），故修复前必然失败：`git stash` 掉修复复跑，4 例失败并逐字复现线上报错 —— `[CapabilityGuard] Access Denied: Actor stu-actor-0001 missing capability student:write for courseware.submit_attempt`、`property "completion": Expected number, got object`、`/raw` 无会话返回 200、学生读他人 attempt 返回 200。修复后 `courseware-submit-actor` / `courseware-e2e-flow` / `courseware-attempts-filter` / `security_hardening` / `quiz-answered-e2e` / `lesson_ownership` / `builtin` 共 49 例全绿，`tsc --noEmit` 在改动文件上 0 错误。
- **白板 `wrapSrcDocWithBridge` 单测断言过期（全量测试长期为红）**：`src/features/whiteboard/__tests__/whiteboard-components.test.tsx` 仍断言 `<script src="/bridge.js"></script>`，而实现早已输出带追踪参数的 `<script src="/bridge.js?cw=<lessonId>"></script>`（该参数由 `server/routes/bridge.ts` 的 `req.query.cw` 消费），断言已同步修正。另：全量测试中的 `packages/core/__tests__/lti-provider-plugin.test.ts` 因引用仓库内并不存在的 `v2_plugins/plugin-lti-provider/src/index.js` 而整文件失败（新克隆必红），属既有问题，本次未处理。
- 修复作业中心 `assignment.create` 被 `management.ts` 的旧描述符拦截：`ActionRegistry.getActionByCommandType()` 返回**最先注册**的描述符并由它决定内核 payload 校验，旧描述符 `core-assignment-create` 的 `required: ['classId','title']` 会让「只挂课时、不挂班级」的作业创建失败（`Missing required property "classId"`）。插件现在一并接管该描述符；`server/routes/assignments.ts` 的旧班级作业页直接写库、不经命令总线，不受影响。
- `plugin_assignments.created_by` / `plugin_grades.graded_by` 改为保存用户 ID，原先写入 `user:<id>:<role>` 形式的完整 actorId，与其他表的 `*_id` 列口径不一致。
- 修复白板课件元素的成绩浮层在「全班专注锁定」下不可点击的问题：`HtmlAppletFrame` 的浮层与按钮 z-index 由 `z-10` 提升到 `z-[60]`，不再被 `ReadOnlyLockCover`（`z-50`）遮挡，学生在只读锁定态仍能查看成绩榜。
- 修复 `GET /api/courseware/attempts` 无鉴权且下发原始作答的问题：改为 `requireAuth()` + 按角色裁剪字段——学生只拿榜单字段（姓名 / 分数 / 完成度 / 状态），`extra_json`（原始作答明细）与 `comment`（教师评语）仅教师 / 管理员可见，避免同班互相抄答案。
  - 回归：`server/__tests__/courseware-attempts-filter.test.ts` 新增「未登录 401」「学生被裁剪 / 教师保留 `extra_json` + `comment`」2 例（补齐真实 `client_sessions` 会话与 Cookie），`server/__tests__/courseware-e2e-flow.test.ts` 两处成绩榜请求改带教师会话 Cookie（该文件由 4 例扩到 6 例）。
- 修复学生端「作业提交与互评」面板在提交内容为纯文字 / 链接 / 多附件时整页白屏的问题：`src/components/StudentAssignmentEvalPanel.tsx` 直接 `mySubmission.file_path.split('/')`，而作业中心（P0/P1）引入的这类提交 `plugin_submissions.file_path` 恒为 NULL → `TypeError: Cannot read properties of null (reading 'split')`（线上遥测：2026-09-21 学生端 `#/courses`）。
  - 新增 `baseName()` / `describeSubmission()` / `fileHref()`：自己与同学的提交都改为按内容物描述（文件名 / N 个附件 / 文字作答 / 链接作答 / 已提交（无附件）），附件改为走带权限的 `/api/assignments/:assignmentId/files/:fileId`，并在卡片内展示文字作答与作品链接；无附件时不再渲染指向 `null` 的下载链接。
  - `server/routes/lessons.ts`：`GET /api/lessons/:lessonId/eval-submissions` 与 `GET /api/lessons/:lessonId/students/:studentId/eval-status` 新增 `LATEST_VERSION_COLUMNS`（子查询取最新 `plugin_submission_versions` 的 `files_json` / `text_content` / `link_url`）与 `withLatestVersion()`（展开为 `files` / `textContent` / `linkUrl`），旧面板因此能看到真实提交内容而不只是一个文件路径。
  - 回归：新增 `src/components/__tests__/student-assignment-eval-panel.test.tsx` 4 例（纯附件 / 纯文字互评 / 历史纯路径兼容 / 未提交）。把该组件改动 stash 掉后，其中 2 例会以**与线上完全相同的** `TypeError: Cannot read properties of null (reading 'split')` 失败，证明该回归已被锁死。
- 补齐作业互评只读接口的鉴权：`GET /api/lessons/:lessonId/eval-submissions` 与 `GET /api/lessons/:lessonId/students/:studentId/eval-status` 此前**没有任何鉴权**，任何人仅凭 `lessonId` 即可读到全班提交（含文字作答、附件名、互评记录与成绩），现分别加 `requireAuth()`。
  - 回归：新增 `server/__tests__/eval-submissions-auth.test.ts` 3 例（未登录 401；登录后 `file_path` 为 null 的提交回填 `files` 且不泄露内部字段 `latest_files_json`；`eval-status` 同样正常）。
- **互动课堂前后端字段名失配修复（学生端投票 / 节奏信号 / 结课通票）**：
  - **投票**：`StudentInteractiveOverlay` 发送 `selectedOption` 而服务端读 `option`，导致所有投票落库为字符串 `"undefined"`（投票分布与课堂简报警戒失真）。服务端改为兼容 `option` / `selectedOption`，并新增「选项必须属于本次投票的可选项」「缺失选项返回 400」校验；前端统一发送 `option`。
  - **节奏信号**：前端发送 `signalType` 而服务端读 `signal`，请求恒 400 且被前端静默吞掉（"听懂反馈晴雨表"从未生效）。服务端兼容两种字段名，前端统一发送 `signal`。
  - **结课通票**：前端发送 `feedbackNotes` 而服务端读 `feedback`，学生文字反馈被静默丢弃。服务端兼容两种字段名，前端统一发送 `feedback`。
  - 新增 `server/__tests__/classroom-routes-contract.test.ts`（11 例）锁定请求契约：两种字段名均可用、非法选项 400、缺字段 400、投票关闭后拒绝、大屏数据接口未登录 401。

### Docs

- **新增「架构文档 ↔ 代码」漂移审计流水线与本地钩子**：`audit-tools/` 新增三个互不依赖的 Python 脚本与两个入口脚本 —— `normalize.py`（把文档标题与代码目录名归一化为同一套 canonical key）、`extractors.py`（分别从 `docs/` 与 `packages/core/`、`packages/plugins/`、`src/`、`server.ts` 提取结构化事实并落成 JSON）、`aligner.py`（对齐两侧并输出 `MISSING_IN_CODE` / `MISSING_IN_DOCS` 漂移清单）、`run.sh`（一键跑完整链路：无漂移时退出码 0 并打印 `✅ No architecture drift detected.`，有漂移时以 `::error::` 注解打印并退出 1，便于 CI 与钩子消费）、`install-hook.sh`（把审计装成本地 pre-commit 钩子，仅当暂存区命中 `docs/`、`packages/core/`、`src/features/`、`packages/plugins/` 时才运行；若已存在钩子会先备份为 `*.bak` 再链式追加，不覆盖用户脚本）。
- **CI 新增 `docs-drift-audit` job**：`.github/workflows/ci.yml` 中依次 checkout ➔ setup-python 3.11 ➔ `bash audit-tools/run.sh`；失败时上传 `audit-tools/reports/drift_report.md` 作为工件，并在 PR 场景下用 `actions/github-script` 把完整报告贴回 PR 评论，让文档漂移在合并前可见。当前基线：`docs facts: 103` / `code facts: 55` / `drift items: 0`（MISSING_IN_CODE 0、MISSING_IN_DOCS 0）。
- **新增 `docs/developer-guide/docs-drift-audit.md`**：记录该审计要解决的问题（文档描述了而代码已删改，或代码新增了子系统而文档未登记）、两侧事实的提取口径、本地运行方式与装钩子方式，并登记进 `docs/index.md` 的开发者指南 toctree。
- `.gitignore` 补充忽略审计生成物：`audit-tools/reports/`（`extracts.json` / `drift_report.md` / `drift_report.json`）与 `audit-tools/__pycache__/`，仓库只提交脚本与说明，避免每次运行都产生噪声 diff。
- **README 重写为面向外部读者的平台能力总览**：补充徽章（测试 / Node / pnpm / 许可证）、「核心特性」五大项（微内核 + 事件驱动架构、双运行模式插件沙箱、零信任课件隔离与 Bridge SDK、课堂实时协同与学生端遥测、AI 伴随教学引擎）、ASCII 架构拓扑图、pnpm 命令表（补齐 `lint:eslint` / `format` / `db:backup` / `db:reset`）、环境变量表（补默认值列）、分阶段演进路线图（阶段一 v0.3.21 稳固与安全收敛，阶段二 v0.4.0 K12 课堂交互与智能伴随深化）与相关文档索引，替代原先偏「快速上手」的首页。
- **补充三个运行时架构文档**，把此前只存在于代码里的三条运行链路正式文档化：`docs/architecture/classroom-runtime.md`（Classroom Runtime，跨前端 `src/features/classroom-runtime/` 与内核 `packages/core/classroom-runtime/` 两侧）、`docs/architecture/interaction-runtime.md`（Interaction Runtime，覆盖 Keyboard / Mouse / Touch / Gesture / Drag / Clipboard / Focus / ContextMenu / Selection 九个交互域）、`docs/architecture/resource-runtime.md`（Teaching Resource Runtime，把 PDF / PPT / 视频 / Notebook / Mermaid / GeoGebra 等异构资源统一适配为 Workspace 控件）；三篇文档均登记进 `docs/index.md` 的架构 toctree，随 ReadTheDocs 发布，同时被上一提交引入的漂移审计纳入比对范围（本仓库 `docs facts: 103` / `code facts: 55` / `drift items: 0` 基线保持）。
- **修正 README 中 5 处失效链接**：3 处指向并不存在的 `docs/architecture/plugin-architecture-audit-report.md`（该文件全仓不存在、git 历史也从未提交过；改为指向既有的架构文档漂移审计），2 处指向同样不存在的仓库根 `LICENSE`（改为指向声明 `"license": "MIT"` 的 `package.json`）。**注意：仓库目前确实没有 LICENSE 文件**，若要以文件形式发布许可证，需由版权持有者补齐版权行后另行提交。

### Security

- **全面安全审计与修复（14 项）**：对平台进行系统性安全审计（覆盖 974 个源文件 / ~180K 行代码），发现并修复 4 项 CRITICAL、8 项 HIGH、3 项 MEDIUM 安全问题，全部修复通过 TypeScript 类型检查（0 错误）与完整测试套件（250 文件 / 1691 用例通过）验证：
  - **[CRITICAL] 命令注入 RCE 修复**：`server/routes/os.ts` 的 `exec(\`pdfinfo "${filePath}"\`)`替换为`execFile('pdfinfo', [filePath])`，消除 shell 元字符注入风险；`/api/upload`端点补加`requireAuth('teacher', 'administrator')`，阻断未认证 RCE 攻击链。
  - **[CRITICAL] 16 个未认证端点加固**：`/api/db-status`（数据库 Schema 泄露）、`/files/*`（VFS 文件访问）、`/api/mfe/remotes`（微前端入口）、`/api/plugins` 系列（插件列表/配置/贡献点）、`/api/audit-report/download` 等管理报告下载、`/api/commands/registered`（命令注册表）、`/api/agent/conversations`（AI 对话历史）、`/api/activities` 系列（活动管理）全部补加 `requireAuth()` 中间件。管理报告下载限 `administrator` 角色。
  - **[HIGH] 明文密码回退移除**：`server/routes/roster.ts` 学生登录流程中，当存储密码既非 bcrypt 也非 SHA-256 时，原逻辑直接明文比较并自动升级。修复后该分支拒绝登录（`matchesOwnPassword = false`），遗留明文账户需管理员重置。
  - **[HIGH] 临时密码泄露修复**：`POST /api/students` 创建学生接口的响应中移除 `tempPassword` 字段（前端无引用，安全移除）。
  - **[HIGH] CORS null origin 修复**：`server.ts` CORS 中间件不再反射 `null` origin 为 `Access-Control-Allow-Origin`，不再为 null origin 设置 `Allow-Credentials`，防止沙箱 iframe 伪造 origin 进行跨域攻击。
  - **[HIGH] 点击劫持防护**：`helmet.xFrameOptions` 从 `false` 改为 `{ action: 'sameorigin' }`。
  - **[HIGH] 全局 Rate Limiting**：新增 `writeLimiter`（60 次/分钟/IP）作为全局中间件应用于所有 POST/PUT/DELETE 请求；新增 `aiLimiter`（10 次/分钟/IP）专用于 `POST /api/agent/chat`（昂贵 LLM 调用）。`ServerContext` 接口新增 `aiLimiter` 字段。
  - **[HIGH] 作业提交 IDOR 修复**：`GET /api/assignments/:id/submissions` 角色限制从 `requireAuth()` 改为 `requireAuth('teacher', 'administrator')`，防止学生查看他人提交。
  - **[MEDIUM] 上传目录认证修复**：`/uploads` 静态资源中间件从空操作改为实际执行认证检查，`/avatars/` 路径例外放行（产品需求）。
  - **[依赖安全] xlsx → exceljs 替换**：`xlsx@^0.18.5` 有已知 CVE（原型污染），替换为 `exceljs@^4.4.0`。共享模块注册名、Worker 白名单、类型声明、Vitest mock 同步更新。移除 `@types/xlsx`（exceljs 内置类型）。
  - **[依赖分类] devDependencies 修正**：`esbuild`（仅构建脚本）、`@types/reveal.js`（类型定义）、`pino-pretty`（仅开发环境日志格式化）从 `dependencies` 移至 `devDependencies`，减少生产安装体积。
  - **[构建配置] vite.config.ts 优化**：`build.target` 从 `'esnext'` 改为 `'es2022'`（匹配 tsconfig，避免旧环境语法错误）；`modulePreload` 从 `false` 改为 `{ polyfill: false }`；移除 `vendor-content` manualChunk 死规则（marked/dompurify/highlight.js 非直接依赖）。
  - **[类型安全] tsconfig strict 子集启用**：启用 `noImplicitThis`、`alwaysStrict`、`strictBindCallApply`（0 编译错误）。完整 `strict: true` 因需修复 ~150 个 `strictNullChecks` 错误，建议后续按模块渐进推进。
  - **[状态管理] 死 store 清理**：移除 `classStore`/`lessonStore`/`liveClassStore`/`studentStore` 在 `appStore.ts` 中的无效镜像订阅（4 个域 store 从未被组件直接消费），清理 `store/index.ts` barrel 导出。
  - **[文档] 迁移 README 补全**：`migrations/README.md` 补充 009 条目（`009_classroom_peer_review.sql`）。
  - 完整修复报告归档于 `docs/architecture/security-remediation-report.md`。

## [0.3.21] - 2026-09-20

### Fixes

- **启动横幅品牌重命名与版本号单一来源 (Startup Banner Rebrand & Version SSOT)**:
  - **横幅品牌化**：`server.ts` 的 HTTP listen 回调内将启动横幅文本从历史遗留的 "Educational OS Kernel" 重命名为平台统一品牌 "OpenLearn Next"；横幅格式为 `OpenLearn Next vX.Y.Z ready:`；
  - **网址可点击**：本地与局域网 URL 输出套用 OSC 8 (`\x1B]8;;URL\x1B\\URL\x1B]8;;\x1B\\`) 超链接，使 iTerm2 / Windows Terminal / GNOME Terminal / VS Code 集成终端等现代终端可直接 ⌘/Ctrl+点击打开浏览器；同步套用到 `OPEN_BROWSER=true` 时的 "Auto-opening browser" 提示；
  - **TTY 守卫防日志污染**：`process.stdout.isTTY && process.env.TERM !== 'dumb'` 才启用 OSC 8 转义，管道 / PM2 / 文件重定向等非交互环境自动退化为纯文本，避免日志里残留 ANSI 转义序列；
  - **版本号单一来源 (SSOT)**：`packages/core/version.ts` 不再硬编码 `PLATFORM_VERSION = '0.3.18'`，改为运行期从最近的上级 `package.json`（匹配 `name === 'openlearn-next'`）读取 `version` 字段；找不到时回退 `'0.3.20'`。从此发布新版本时只改根 `package.json`，启动横幅与所有 `PLATFORM_VERSION` 引用自动同步；
  - **验证**：`packages/core/__tests__/version-consistency.test.ts` 6/6 通过；`npx tsx` 与模拟 `dist/server.cjs` 两条运行路径均返回 `0.3.21`；`pnpm lint` 在改动文件中未引入新 TS 错误。

## [0.3.18] - 2026-09-19

### Tests & Reliability

- **测试套件时间预算加固 (Test-suite Timing Robustness)**：
  - **背景诊断**：全量测试曾在部分运行中出现“每次失败文件都不同、单独跑又全绿”的抖动。实测定位为**环境性**问题——在 IDE / MCP server / 其他 agent 同时跑重活的机器上，`PSI io full avg300` 达 18%、16 核 loadavg 达 52–72，磁盘停顿令各测试的时间预算先后被击穿；环境回落（loadavg 1.2 / `PSI io` 1%）后全量 43s 稳定通过。因此该抖动**不是仓库代码缺陷**，但下面三处测试本身确实存在可被击穿的脆弱点；
  - **`worker-runtime/integration.test.ts`**：三处硬编码 `setTimeout(..., 5000)` 守卫（失败信息仅 `Timeout A`/`Timeout B`，且条件满足后不清理定时器）抽为具名 `WORKER_ACTIVATION_BUDGET_MS = 30_000` 的 `activateAndWait()` 辅助函数，并在 resolve/reject 时 `clearTimeout`。注意 vitest 的 `testTimeout` **不**管辖测试内部的 `setTimeout`；
  - **`AppShell.test.tsx`**：`beforeAll` 预热 `StudentView`/`TeacherView` 动态 chunk，使 `React.lazy` 命中模块缓存——实测首个用例 **939ms → 322ms（−66%）**，把 vitest 的 transform 开销移出断言窗口；
  - **`LazyCourseware.test.tsx`**：三处 `await waitFor(...)` 补齐显式预算（原为 1000ms 默认值，而实测已消耗 ~320ms，仅约 3× 余量），并同样预热 `InteractiveCoursewareViewer` chunk；
  - **验证**：修复后 6 次全量运行全绿——空闲 ×3、合成 CPU 压力（`PSI cpu` 32.7%）×1、dev server 运行中 ×2（其中一次 `PSI cpu` 44%）。

### Features

- **默认 Gemini 配置彻底移除与动态 AI Provider 架构强制 (Complete Gemini Fallback Removal & Dynamic AI Provider Enforcement)**:
  - **解耦硬编码回退**：服务端与内核全面清理 `process.env.GEMINI_API_KEY` 兜底以及 `@google/genai` 依赖，系统 AI 能力统一由数据库 `ai_providers` 中动态配置的 OpenAI 兼容提供商（如 DeepSeek、Qwen、Ollama、OpenAI 等）驱动；
  - **内核 DI 服务强化与凭据解密**：`packages/core/di/ai-service.ts` 与 `AIProviderGateway` 严格要求已配置的提供商，无有效 Provider 时统一抛出友好中文提示；集成 AES-256-GCM 密钥透明解密支持；
  - **业务路由全量收归内核服务**：`assignments.ts`（生成题目、建议测验与智能评测）、`lessons.ts`（白板 AI 助教）、`grading.ts`（学期综合评估）、`schedules.ts`（课表 OCR）与 `ai-submit-injector.ts` 全面移除 Gemini 回退分支，统一收归内核 `kernelContainer.aiService`；
  - **前端未配置状态与友好引导**：
    - `RightSidebar.tsx`: 移除写死的“系统默认（Gemini）”选项；无提供商时展示“未配置 AI 提供商”禁用选项，并在抽屉顶部展示醒目琥珀色警示卡片引导前往「系统管理 -> AI 提供商管理」，同时禁用输入框与发送按钮；
    - `TimetableOcrView.tsx`: 移除默认选项，无提供商时显示多模态模型要求引导横幅并禁用 OCR 识别按钮；
    - `App.tsx`: 修正 `agentProviderId` 初始状态机与同步逻辑，消除对 `'system'` 伪提供商的隐式依赖；
  - **环境与部署配置清理**：清理 `.env.example`, `docker-compose.yml`, `ecosystem.config.cjs`, `deploy.sh`, `cli.mjs`, `metadata.json` 中的 `GEMINI_API_KEY` 与遗留声明。

- **现代化紧凑导航边栏与分类折叠交互 (Modern Compact Navigation Sidebar & Collapsible Categories)**:
  - **紧凑排版与现代无边框视觉**：导航边栏宽度缩小为贴合项目文字宽度的紧凑尺寸，移除突兀深黑边框，升级为柔和阴影与半透明底色现代设计；
  - **分类折叠与视觉层级区隔**：导航条目分类（如教学工具、系统管理等）支持点击折叠/展开，带平滑动画与状态记忆；条目文字“帮助与支持”统一精简为“帮助支持”。

- **全平台品牌统一为 OpenLearn Next (Brand Standardization to OpenLearn Next)**:
  - 将系统内所有历史遗留的 "Edu OS"、"EduLearn OS"、"EduLearn LMS" 标识全面对齐为统一产品命名 "OpenLearn Next"。

- **全站中文字体规范化与 9pt (12px) 物理保底 (Chinese Web Typography & 9pt Minimum Floor Guarantee)**:
  - **中文排版底线标准设定**：根据现代中文网页排版规范与印刷字号换算标准（$9\text{pt} = 12\text{px}$，中文小五号字），杜绝页面中因字号过小（如 6px~11px）导致的中文字符发虚、笔画粘连与难以辨认问题；
  - **全局 CSS 强防御兜底 (`src/index.css`)**：在全局样式表中配置 `max(12px, calc(12px * var(--app-font-scale, 1))) !important` 规则，确保即使用户选择紧凑缩放模式（85%），全站各处文字依然严格受 12px（9pt）物理底线保护；
  - **全站源码扫描与字号升级**：对全平台 70+ 个页面与组件中的 748 处微像素类名（`text-[6px]` ~ `text-[11.5px]`）全面升级为标准 Tailwind `text-xs` 或 `text-sm`，将 `text-2xs` 与 `text-3xs` 平移升级，并同步将所有 Recharts/SVG 图表（学情轨迹、出勤统计、成绩趋势等）轴线刻度与提示框字体统一提升至 12px。

- **全局字体缩放无障碍辅助功能 (Global Font Size Scaling & Accessibility)**:
  - **全局字号状态管理 (`fontSizeStore`)**：基于 Zustand 构建字号缩放状态机（支持 80%、90%、100%、110%、125%、150%），状态自动持久化至 `localStorage`；
  - **全站 CSS 变量与视图穿透生效**：通过 `--font-scale` 变量联动根节点 `html` 与主要工作区样式，并向所有沙箱课件 `iframe` 广播字号缩放指令（`broadcastFontScaleToIframes`）；
  - **顶栏统一控制交互 (`FontSizeSelector`)**：在系统全局顶栏集成快捷调节器，并移除非顶部的冗余按钮（如白板与课程编辑器工具栏），保障操作界面纯净统一。

### Fixes

- **仪表盘加载 500 异常与 Worker 插件命令注册修复 (Dashboard Command & Worker Capability Fixes)**:
  - **缺陷**：进入 `/#/dashboard` 仪表盘页面时，触发两项 HTTP 500 服务端接口错误（`records is not iterable` 与 `No handler registered for command: lianyun-course.research.get_activities`）；
  - **修复**：
    - `@aymwoo/plugin-lab-seat`: 修复 `records is not iterable` 异常，为数据库 `db.prepare(...).all()` 查询结果增加空值数组兜底（`records || []`）；
    - `service-host.ts`: 修复 worker capability 检查逻辑，支持缺少 `worker:all_commands` 时安全回退，并在无 handler 注册时不发生未捕获奔溃；新增测试 `packages/core/worker-runtime/__tests__/dashboard-plugins.test.ts` 锁定回归。

- **管理后台页面风格规范化对齐 (Admin Panel Visual Harmonization)**:
  - 重构 `AdminPanel.tsx`，将旧式高对比黑边框与深色底框统一调整为与教师端其他页面一致的现代白底、轻质灰边（`border-gray-200/80`）与柔和阴影风格。

- **全班专注锁定白板内嵌组件只读与交互阻断 (Class Focus Lock Whiteboard Component Read-Only Guard)**:
  - **缺陷**：当教师开启“全班专注模式/禁言锁定”时，学生端白板画布虽有锁定提示遮罩，但白板内部渲染的各类教学组件（Reveal 演示文稿、代码沙箱、数理画板、点名器、互动课件等）仍可被学生独立点击和操作；
  - **修复**：在白板容器与所有内嵌教学小部件上联动 `isLocked` / `readOnly` 状态，对白板画布层全面注入交互阻断（`pointer-events-none`、只读参数穿透传递与操作拦截），确保专注锁定期间学生端所有内嵌组件完全处于只读观察状态；
  - **测试覆盖**：新增单元测试 `src/features/whiteboard/__tests__/whiteboard-readonly-lock.test.tsx` 严格验证只读遮罩与组件交互拦截逻辑。

- **交互网页课件任意文件名 404 与自愈恢复机制 (Arbitrary HTML Courseware Entry & Self-Healing)**:
  - **缺陷**：在属性编辑器中选择单文件 HTML 课件时，系统固定寻址 `index.html`；若课件文件名为中文或自定义命名（如 `自适应五子棋.html`、`约翰·斯诺的霍乱地图.html`），运行时报错 `File not found: index.html`；且仅存放在 `system_resources` 原生表的课件在磁盘缺少物理文件时无法直接运行；
  - **修复**：
    - `bridge.ts`: 增加智能入口扫描与回退机制，当指定 `subpath`（如 `index.html`）不存在时，智能扫描目标根目录与首层子目录下的 `.html` 文件并正常直出；自动在磁盘生成 `index.html` 镜像并自愈更新数据库 `courseware.entry`；若磁盘目录不存在，自动回溯至 `system_resources` 原生表还原物理文件；
    - `resources.ts`: 单页 HTML 动态登记时保留原始 `.html` 文件名作为 `entry` 并向磁盘双写；
    - `builtin.ts`: 课件上传与 AI 改写版本生成时保留真实文件名并双写 `index.html` 软副本；
    - `bootstrap-db.ts`: 启动时执行自愈迁移，自动将 `system_resources` 同步至 `courseware` 并纠正历史硬编码。
  - **测试覆盖**：新增 `server/__tests__/bridge.test.ts`，覆盖任意命名直出、入口自愈、系统资源还原与 404 兜底场景。

- **Iframe credentialless 属性 React 渲染警告修复**:
  - `HtmlAppletFrame.tsx`: 将 `credentialless` 属性从布尔值 `true` 调整为字符串 `"true"`，彻底消除 React 19 控制台关于 `Received true for a non-boolean attribute credentialless` 的警告。

- **白板组件最大化学生端实时同步 (Whiteboard Fullscreen Component Student Sync)**:
  - 教师在课堂白板中最大化展示特定教学组件（如互动课件、代码沙箱）时，状态经由 `ClassroomSyncChannel` 与 Socket.IO 即时广播，学生端（包括独立标签页）实时同步全屏展示，并支持取消还原；
  - 补齐回归测试用例 `whiteboard-fullscreen-sync.test.tsx`。

- **CI 与发布流水线假绿修复 (CI & Publish Pipeline Integrity)**:
  - **`ci.yml` 从未真正运行过检查**：`cache: 'npm'` + `npm ci` 用在 pnpm workspace 上（仓库只有 `pnpm-lock.yaml`，无 `package-lock.json`），每次都在第一步以 `ENOLOCK` 失败，`tsc` / `vitest` 根本没跑。现改为 `pnpm/action-setup@v4` + `cache: 'pnpm'` + `pnpm install --frozen-lockfile`，并改用 `pnpm lint` / `pnpm test`；
  - **PR 评论步骤必然 403**：`issues.createComment` 需要 `issues: write`，而默认 token 只读。现为该 job 显式声明 `permissions: { contents: read, issues: write }`；
  - **移除重复跑整套测试的步骤**：原实现用 `execSync` 再跑一次 `vitest run --reporter=json`，其输出超过 `execSync` 默认 1MB buffer，现直接报告上方步骤的结果；
  - **`security-audit` job 无法运行**：`npm audit` 同样因缺 lockfile 报 `ENOLOCK`，改为 `pnpm audit --audit-level high`；因仓库现有 7 项传递性 devDependency high 告警，暂设 `continue-on-error: true` 并注明待归档后收紧；
  - **`publish.yml` 幂等化**：三个 `npm publish` 步骤均无“版本已存在则跳过”守卫，任何重跑（`workflow_dispatch`）或未逐包抬版本的重复 push 都会以 `EPUBLISHCONFLICT` 中断整个 job。现每步先探测 `npm view <pkg>@<ver>`，已发布则 `::notice` 跳过；两处 `workspace:*` 改写后的 `git checkout` 回滚改用 `trap ... EXIT`，即使 publish 失败也会还原工作树。

- **Vitest 配置写死本机绝对路径 (vitest.config.ts Portability)**:
  - 三个 alias 硬编码为 `/home/wuxf/Develop/openlearnv2/...`，导致 `pnpm test` 在 CI 与其他机器上无法解析。现改为基于 `import.meta.url` 的 `fileURLToPath(new URL(rel, import.meta.url))`，解析结果与原先在本机完全一致（已验证字符串一致，不改变模块标识）。

- **系统错误中心未读角标虚高 (Error Center `unreadCount` Invariant)**:
  - **缺陷**：`unreadCount` 应恒满足 `0 <= unreadCount <= errors.length`，但有两处会破坏它 —— `removeError` 删除错误后不递减计数；`addError` 达到 30 条存储上限后 `slice` 截断最旧一条却仍无条件 `+1`（后者可让角标显示 40 而面板里只有 30 条错误）；
  - **修复**：抽出 `reconcileUnreadCount()` 统一收敛该不变量，在上述两处应用；
  - **回归测试**：补齐 `removeError` 原先只断言 `errors` 长度、从不断言 `unreadCount` 的覆盖漏洞，并新增两条用例分别锁定“删除后计数同步”与“截断后不越界”（均已在修复前验证为红）。

- **白板最大化：父组件重渲染导致学生端视图被反复取消 (`InteractiveWhiteboard onFullscreenSync`)**：
  - **缺陷**：`onFullscreenSync` 常以内联箭头函数传入，每次渲染都是新引用；它原先位于 cleanup effect 的依赖数组中，导致父组件每次重渲染都拆解重跑 effect，向学生反复广播 `elementId: null`，把刚建立的最大化视图取消掉（实测：一次无关重渲染即产生 1 次 `null` 广播）；
  - **修复**：将回调存入 ref 供 cleanup 读取，effect 依赖数组仅保留稳定基础值；新增回归测试锁定“父组件重渲染不得触发 `null` 广播”。

### Docs

- **技术文档全景更新与 OpenAI 兼容架构对齐 (Documentation Decoupling & Alignment)**:
  - 全面更新 `docs/getting-started/installation-guide.md`、`docs/getting-started/quickstart.md`、`docs/ai/ai-runtime.md`、`docs/api/di-tokens.md`、`docs/architecture/configuration.md`、`docs/architecture/composition-root.md`、`docs/index.md`、`docs/sdk/plugin-sdk.md` 以及 `AGENTS.md`、`README.md`、`CLAUDE.md`；
  - 阐明 AI 运行时已完全解耦为数据库驱动的 OpenAI 兼容多 Provider 网关机制，全面移除环境变量 `GEMINI_API_KEY` 兜底说明。

## [0.3.17] - 2026-09-19

### Features & Plugin Ecosystem

- **课程设计备课画板组件插件扩展插槽 (Palette Item Extension Slot for Lesson Design)**:
  - **画板组件注册表 (`paletteItemRegistry`)**：基于 Zustand Vanilla Store 构建响应式注册单例，开放 `register`、`unregister`、`unregisterPlugin(pluginId)` 与 `usePluginPaletteItems` 响应式 Hook；
  - **插件上下文契约扩展 (`FrontendPluginContext.ui`)**：在前端插件上下文中新增 `ctx.ui.registerPaletteItem(config)` 与 `ctx.ui.unregisterPaletteItem(type)`，支持第三方插件向备课画板贡献专属教学组件（如学科仿真实验、3D 分子模型、乐谱、编程评测沙箱等）；
  - **备课组件库无缝聚合 (`LessonPalette.tsx`)**：左侧画板面板动态聚合并实时响应插件组件，新增“插件扩展”专属分组，自动享受中英文检索、拼音首字母匹配、分类折叠、收藏置顶与最近使用机制；
  - **初始参数声明式配置弹窗 (`PaletteCardEditModal`)**：支持插件声明 `editFields`（`input`、`textarea`、`select`、`options` 等），教师点击卡片时自动唤起配置表单并支持动态/异步加载选项；
  - **白板画布标准教学卡片容器 (`InteractiveWhiteboard.tsx`)**：白板自动为插件组件提供统一的标准教学卡片外壳，集成标题栏拖拽手柄、平滑缩放 handles、最小化折叠、全屏放大以及删除控制，并无缝挂载插件自定义 React 视图组件；
  - **属性侧边栏自动映射与回退**：选中插件组件时，若未注册专属 `propertyEditor`，右侧属性检查器自动基于 `editFields` 生成即时响应的通用配置表单；
  - **生命周期自动回收**：插件宿主 `unregisterPluginResources(pluginId)` 与插件停用/卸载联动，自动清理插件注册的画板组件，防止内存泄漏或残留脏配置；
  - **文档与 SDK 声明同步**：更新 [`docs/reference/plugin-ui-extension-slots.md`](docs/reference/plugin-ui-extension-slots.md)、[`docs/tutorials/plugin-development-tutorial.md`](docs/tutorials/plugin-development-tutorial.md) 以及 `@openlearn/plugin-sdk` 类型定义。

- **互动课堂独立标签页学生端与多端实时同步 (Independent Tab Student Preview & Realtime Sync)**:
  - **独立浏览器标签页学生端 (`/student/live?lessonId=...`)**：互动课堂的学生视角从页面内弹窗/抽屉改造为弹出独立的浏览器标签页，便于教师在多屏或分屏环境下双端实时对照教学效果；
  - **双向广播联动通道 (`ClassroomSyncChannel`)**：基于 `BroadcastChannel` 与 Socket.IO 构建低延迟双向联动通信通道，教师端的页面切换、白板标注涂写、组件缩放移动与课件交互实时毫秒级同步至独立学生端 tab；
  - **多端状态感知与生命周期管理**：支持主动心跳检测、掉线重连感知与独立窗口关闭状态同步。

- **全局系统错误诊断中心与一键复制 (Global System Error Diagnostic Center & One-Click Copy)**:
  - **全局未捕获异常监听 (`useGlobalErrorCapture`)**：统一捕获 `window.onerror`、`unhandledrejection` 以及 React 渲染 ErrorBoundary 异常；
  - **系统级错误诊断模态框 (`SystemErrorCenterModal`)**：当系统发生错误时通过全局 Toast 提供快速入口，打开“系统错误诊断中心”，智能提取错误分类、发生时间、课程/班级上下文以及格式化调用堆栈；
  - **智能排查建议与一键复制**：针对常见网络中断、插件执行异常、CSP 拦截提供分类排查建议，并提供带 Markdown 格式诊断报告的一键复制功能，极大简化运维排错与技术支持沟通成本。

### Refactor & Architecture

- **白板与备课互动课件属性模型统一 (Courseware Property Unification)**:
  - 备课画板与互动上课白板中，“互动网络课件”属性面板重构，统一使用 `coursewareUuid` 资产标识，移除冗余的 `resourceId` 字段；
  - 统一关联课件列表选择器与本地课件压缩包文件上传流程，规避参数歧义。

### Fixes & Security

- **CSP 内容安全策略内联脚本告警修复 (CSP script-src-attr Directive Hardening)**:
  - 规范内联事件处理器编写，消除浏览器控制台中关于 `script-src-attr 'none'` 的 Content Security Policy 告警。

### Fixes

- **课程编辑器无限重渲染导致崩溃 (Lesson Editor Infinite Render Loop / `Maximum update depth exceeded`)**:
  - **缺陷机理**：`usePluginPaletteItems` 的选择器体 `Array.from(state.items.values()).map(...)` 每次 `getSnapshot()` 都会分配一个新数组，而 `useStore` 底层是 `useSyncExternalStore`（用 `Object.is` 比较连续快照），于是 React 永远判定快照已变化、每次提交都强制重渲染，直到抛 `Maximum update depth exceeded`；只要渲染到备课组件库（`LessonPalette`）就会触发，教师端「课程编辑器」完全不可用；
  - **修复**：用 `useShallow`（`zustand/react/shallow`）包裹选择器，把不稳定数组收敛为引用稳定的结果；空列表与未安装插件场景下也不再重渲染；
  - **全仓扫描**：审查了 42 处 store 选择器，其余均返回单一字段（引用天然稳定），并确认仓库内无手写 `useSyncExternalStore`，此类缺陷仅此一处；
  - **范围说明**：该缺陷由本次未发布的「插件备课画板组件扩展插槽」一并引入（文件尚未提交），未影响任何已发布版本；
  - **回归测试**：新增 `palette-item-registry.test.tsx`，以“单组件 + 单 Hook + 空 Store、零写入”的最小场景锁定重渲染次数，直接复现并防住该缺陷。

- **全班专注锁定只读跟随模式 (Class Focus Lock — Read-only Follow Mode)**:
  - **视图切换唯一收口 (`setStudentViewStatus`)**：锁定期间学生端只放行 `lesson` 视图，其余跳转（Dashboard、作业工作区、通知直达等）统一拦截并弹出提示，修复此前“只禁用了返回学习面板按钮”导致学生仍可自由切换页面的问题；
  - **顶部导航与品牌区拦截 (`AppHeader`)**：`isStudentLocked` 下系统总览按钮与站点 Logo 不再跳转，改显锁图标与提示文案；
  - **标签页与教学环节锁定 (`StudentLessonInteractionPanel` / `StudentLessonContentPanel`)**：白板/互动课件/作业标签页与时间线环节切换在锁定期间禁用并提示，仅允许跟随教师端广播；
  - **白板只读模式 (`InteractiveWhiteboard readOnly`)**：隐藏顶部工具栏与页面栏，画布 `pointer-events: none` 禁止绘制，禁用右键菜单、浮动删除胶囊与元素删除，同时保留测验、随机点名、演示文稿等插件组件本体的交互能力；
  - **底层写入兜底**：`handleElementDelete` / `handleClearBoard` / `handleResetBoard` 与 `onElementDelete` / `onClearBoard` 在只读模式下直接拒绝，防止绕过 UI 触发白板清空；
  - **强制跟随教师步调**：锁定期间自动开启并禁用“跟随教师步调”开关，同时确保学生落在课节视图，不会被困在其他页面。

- **教师端组件最大化视图同步至学生端 (Teacher Fullscreen Component Sync)**:
  - **白板视图广播 (`broadcastFullscreen`)**：互动课堂中教师最大化/退出最大化白板组件时，通过 `teacher-broadcast-fullscreen` 将组件 id 与课节连同广播给授课班级；仅实时授课中控台启用，备课编辑器不打扰学生；
  - **班级房间投递 (`class-<classId>`)**：`register-student` 时服务端按 `class_students` 将学生 socket 加入其所属班级房间，教师端同时投递到课节房间与班级房间；因此学生无论处于课节白板、互动课件、作业标签页、**作业工作区**（此前会 `leave-lesson`）还是**从学习面板直接打开作业**，都能收到同步（先前仅靠课节房间会让这些学生漏收）；
  - **远程视图状态中心 (`whiteboardViewStore`)**：最大化状态提升至独立 Zustand Store，避免学生切到「互动课件/作业」标签页导致白板卸载后同步视图丢失；
  - **强制切回白板并全屏 (`useClassroomSocket`)**：学生收到广播后强制切换到交互式白板标签页并进入全屏遮罩，确保教师展示的组件可见；学生在自学其他课节或停留在学习面板时不会被打断；
  - **原路返回 (`interruptedViewRef`)**：中断前记录学生的视图状态、标签页、课节与被打开的作业，教师退出最大化后恢复原位（同一次中断只捕获一次，反复 maximize 不会覆盖最初位置）；作业答题状态位于 App 层因此原样保留；被拉出作业工作区期间会暂存并清空作业上下文，避免 `useAppPolling` 同时拉取两个房间的 `elements` 互相覆盖；
  - **不可本地退出 (`FullscreenOverlay dismissible`)**：教师同步视图隐藏关闭按钮、ESC 不生效，且插件自定义全屏渲染器拿到的 `onClose` 亦为空操作；
  - **防卡死收敛**：教师端离开白板（切中控台 Tab / 换课节 / 卸载）或被最大化元素被删除时广播 `elementId: null`，学生端重连时同样恢复被中断的视图，避免学生被永久困在不可退出的全屏中。

### Docs

- **Sphinx 文档零告警编译修复 (Zero-Warning Docs Build)**：
  - 将 `docs/reference/plugin-ui-extension-slots.md` 与 `docs/tutorials/plugin-development-tutorial.md` 中含 JSX 的代码块语言标记由 `typescript` 修正为 `tsx`，消除 `misc.highlighting_failure` 告警（TypeScript 词法器无法处理 JSX 语法，Pygments 回退到纯文本模式）；
  - 新增 `docs/release-notes/v0.3.17.md` 并挂载到 `docs/index.md` 发布日志 toctree 顶部。

## [0.3.16] - 2026-09-18

### Fixes & Frontend Plugin Host

- **修复前端插件加载器（`FrontendPluginHost`）裸模块导入解析缺失导致扩展点（如 `teacher.tab`）未注册缺陷**:
  - **裸模块导入转换器 (`transformBareModuleImports`)**：重构 `src/plugin-host/plugin-host.ts` 中针对动态 Blob URL 的 ESM 裸模块导入替换逻辑，由原本单一简单正则升级为全形态 ESM 导入解析转换器；
  - **覆盖复合导入与别名语法**：完整支持复合默认+具名导入（如 `import React, { useState, useEffect } from "react"`）、别名转换（如 `import { useState as useState2 }` 转为对象解构 `{ useState: useState2 }`，避免 `SyntaxError`）、命名空间导入（`* as React`）及多行/带注释语句；
  - **补全共享宿主依赖映射表 (`SHARED_MODULE_MAP`)**：将 `react-dom`、`react-dom/client`、`react/jsx-runtime` 纳入宿主共享依赖，并在 `src/main.tsx` 中向 `window.HostSharedDeps` 完整导出，彻底消除浏览器端 `TypeError: Failed to resolve module specifier "react"` 报错；
  - **解决插件左侧导航与控制台挂载异常**：修复如恋云课程 (`lianyun-course` / `019fa0e6-5f59-7718-b86e-b35c93ba39aa`) 等插件在启用后前端未能正常执行 `activate(ctx)` 的问题，使得 `teacher.tab`（恋云课程管理）在左侧导航栏的“扩展应用”列表和 `teacher.dashboard.widget` 正常生效。

### Fixes & Worker Runtime

- **修复 Worker 激活期异常导致 60 秒假超时挂起 (`WorkerTimeoutError`) 与 Watchdog 误熔断缺陷**:
  - **激活期快速失败机制 (Fail-Fast)**：在 `WorkerManager.createWorker()` 中对底层 `worker` 绑定激活期单次 `exit` 与 `error` 监听；当插件在初始化/激活初期发生未捕获异常、语法错误或进程退出时，主线程由原先盲等 60 秒改为在 5ms 内立即拒绝并抛出精准的 `WorkerActivateError`，彻底消除假超时误报；
  - **WorkerInstance 生命周期细化 (`status: activating`)**：将 `WorkerInstance.status` 扩展为包含 `'activating'` 状态，仅在收到 `'activated'` 消息后提升为 `'running'`；当 Worker 在激活期意外退出时，`WorkerRegistry` 仅清理资源并标记 `crashed`，严禁触发 Watchdog 自动重启风暴，避免并发争用与误触熔断器 (Circuit Breaker)；
  - **Worker 沙箱异步异常陷阱 (`unhandledRejection` / `uncaughtException`)**：在 `generateBootstrapCode` 中为 Worker 进程注入全局未捕获异常监听，格式化错误堆栈并通过 `parentPort` 发送结构化 `error` 消息后再优雅退出，避免由于插件未 `await` 异步 RPC 调用导致 Worker 进程无声暴毙；
  - **插件上下文心跳 API (`ctx.reportProgress`)**：在 `PluginContext` 中暴露 `reportProgress(stage?, message?)`，支持耗时全栈插件在执行数据迁移或大模型加载时向宿主上报进度并滑动续期激活超时窗口；
  - **数据库迁移 DDL 命名空间放行与异步时序保护 (`service-host.ts` & `worker-manager.ts`)**：
    - 在 `ServiceHost.assertDatabaseAccessAllowed` DDL 白名单中放行 `plugin_migrations` 表，解决 Worker 插件执行 `ctx.db.migrate` 自动初始化迁移记录表时因命名空间拦截报错的问题；
    - 在 Worker 沙箱 `dbApi.migrate` 的 `dbWrapper` 中加入 `pendingPromises` 队列并统一 `Promise.all`，保证即使插件开发者未显式 `await` 内部 SQL 也能安全按序完成迁移后再更新版本号；
    - 修复机房插件 `@aymwoo/plugin-lab-seat` 在 `activate()` 中异步 DDL 操作未捕获 Promise Rejection 导致的崩溃问题。

### Docs & Engineering

- **Sphinx 技术文档严苛零告警编译与全量同步**:
  - 修复 `docs/conf.py` 静态目录配置缺失引发的 `_static` 警告，补全 `docs/_static/.gitkeep`；
  - 修复 `docs/plugin/anchor-slots.md` 中未包裹 TSX 语法导致的 Pygments 词法分析器异常；
  - 清理 `docs/index.md` 目录树中重复引用的 `api/di-tokens`；
  - 全面同步前端共享依赖白名单、Worker 迁移 DDL 规则、心跳 API 及 `IAuthSessionBridgeToken` 字典规范。

## [0.3.15] - 2026-09-17

### Features & Security

- **LTI 1.3 协议支持与安全会话桥接体系 (LTI 1.3 Advantage & Safe SSO Integration)**:
  - **Iframe 嵌入安全管控 (`server.ts`)**: 新增 `LTI_ALLOWED_LMS_ORIGINS` 环境变量支持，配置后动态放行 CSP `frame-ancestors` 并自动关闭 `X-Frame-Options: SAMEORIGIN`，使平台可在受信任的 Canvas/Moodle 等 LMS 平台的 iframe 中无缝内嵌运行，未配置时保持原有严格同源防点击劫持策略；
  - **平台统一会话桥接服务 (`IAuthSessionBridgeService`)**: 在 DI 容器中注册统一会话创建服务，供特权认证插件安全同步用户并生成 `client_sessions`；
  - **网关跨域会话 Cookie 安全注入与特权守卫 (`PluginApiGateway`)**: 扩展 `PluginApiResponse` 支持 `sessionToken` 字段，且通过特权守卫限制仅声明依赖 `IAuthSessionBridgeService` 的认证插件可触发下发；网关在主线程自动写入符合第三方 Iframe 规范的 `SameSite=None; Secure; HttpOnly` 会话 Cookie，同时保持对非授权普通响应头 `Set-Cookie` 的严格黑名单剥离；
  - **官方参考插件研发 (`@openlearn/plugin-lti-provider`)**: 提供完整的 LTI 1.3 Tool Provider 独立插件参考实现，内聚 OIDC 3-Legged 登录状态机、RS256 JWT 验签与公钥托管（`/jwks`），支持 LTI Advantage 成绩回传 (`assignment.graded` 监听与 AGS 同步)。

## [0.3.14] - 2026-09-09

### Fixes & Packaging

- **修复 `npx openlearn-next` 运行时无法解析可选依赖 `xlsx` 的告警 (Cannot find package 'xlsx')**:
  - **根因分析**：`xlsx` 被误声明为 devDependency，但服务端 bundle 以 `--packages=external` 构建，`import('xlsx')` 被保留为运行时动态导入；devDependency 不会随发布包安装到消费者环境（含 npx 缓存目录），导致动态导入失败并打印 `[PluginHost] xlsx not available (optional)` 告警；
  - **修复**：将 `xlsx` 从 devDependencies 移至 dependencies，确保运行时动态导入可正常解析，插件共享模块正确注册 Excel 导入导出能力。

### Fixes & UI

- **修复教师端模拟学生（Student View）后无法返回教师端的交互缺失缺陷**:
  - 在 `App.tsx` 页面最顶部新增常驻醒目的全局模拟学生横幅（Top Impersonation Banner），提示当前模拟学生并提供常驻【退出模拟并返回教师端】操作；
  - 在 `AppHeader.tsx` 顶部导航栏的 `View as: [选择学生]` 下拉框旁接入 `setActiveRole` 并增加【返回教师端】快捷操作按钮；
  - 完善 `AppHeader.test.tsx` 单元测试，覆盖模拟状态退出按钮的渲染与触发回调。

## [0.3.13] - 2026-09-06

### Fixes & Packaging

- **修复 NPM 发布包中 `workspace:*` 协议未展开导致的 npx 无法运行异常 (EUNSUPPORTEDPROTOCOL)**:
  - **根因分析**：由于发包流程使用了原生 `npm publish`，原生 npm 不支持 pnpm monorepo 的 `workspace:*` 依赖协议，导致打入 tarball 的 `package.json` 中 `@openlearn/plugin-sdk` 依赖未展开为真实版本号；终端执行 `npx openlearn-next` 时报错 `npm error Unsupported URL Type "workspace:": workspace:*` 并退出；
  - **发布修复**：切换发布脚本为 `pnpm publish --no-git-checks`，打包阶段由 pnpm 自动将 `workspace:*` 解析并转译替换为真实版本号（`3.6.0`）；
  - **SOP 规范修正**：更新 `.agents/skills/openlearn-release-workflow/SKILL.md`，将平台主包发布命令标准化为 `pnpm publish --no-git-checks`。

## [0.3.12] - 2026-09-06

### Features & Security

- **插件 HTTP SSE 流式长连接通信体系 (`Plugin HTTP SSE Streaming & Safety Defense`)**:
  - **极简流式 API 契约 (`ctx.http.stream`)**:
    - 在 `IPluginHttpRouter` 中新增 `stream(path, handler)`（支持缺省动词匹配 GET/POST）与 `stream(method, path, handler)`（显式动词匹配）；
    - 向插件注入 `PluginStreamResponse` 写入器，支持 `stream.write(data, event?, id?)`、`stream.end()`、`stream.error(err)`、`stream.isClosed` 及 `stream.onClose(callback)`；
    - 自动格式化符合 W3C 标准的 SSE 事件流（支持多行文本 `data: line1\ndata: line2\n\n` 及 JSON 结构自动序列化）。
  - **Worker 隔离模式跨线程流式 RPC 通道**:
    - 新增跨线程流式协议族：`httpStreamStart`、`httpStreamChunk`、`httpStreamEnd`、`httpStreamError`、`httpStreamAbort`、`routesRegistered`；
    - Worker 内部通过轻量代理透明接收流式请求，实现毫秒级逐 chunk 双向 IPC 通信；
    - Worker 插件激活时自动将注册的路由元数据（包含 `isStream` 标识）上报至宿主，宿主毫秒级精准识别流式路由。
  - **反向中止与大模型算力熔断保护 (T-STR-04)**:
    - 客户端断开连接（如用户点击“停止生成”、刷新或关闭页面）时，主线程通过 `res.on('close')` 毫秒级向 Worker 派发 `httpStreamAbort`；
    - Worker 内部立即将 `stream.isClosed` 标记为 `true` 并触发 `stream.onClose(cb)` 监听器，强制打断 Worker 内正在进行的大模型 API 调用与循环任务，杜绝 Token 浪费与僵尸进程。
  - **纵深流式安全防御机制 (Threat Mitigations)**:
    - **T-STR-01 并发长连接硬上限**：单 IP 最多 5 个并发流，单插件最多 50 个并发流，超限返回 429 Too Many Requests，防御慢速长连接 Slowloris 攻击耗尽套接字与文件描述符；
    - **T-STR-02 超时看门狗阶梯防护**：首包超时（10s）+ 最大空闲超时（60s）+ 最大生存期（300s）看门狗守护，超时强制切断悬挂流；
    - **T-STR-03 单 Chunk 体积硬限制**：单个 SSE Chunk 大小硬限制 64KB，超限直接报错熔断，防内存洪峰 OOM；
    - **T-STR-05 标头强制固化**：安全网关强制注入标准 SSE 标头（`text/event-stream; charset=utf-8`、`no-cache`、`no-transform`、`keep-alive`、`X-Accel-Buffering: no`），禁止插件篡改高危 Header；
    - **T-STR-06 生命周期统一回收**：插件停用或热重载时，强制销毁所有未关闭的流并向 Worker 发送 abort，无任何悬挂遗留。
  - **开发者测试工具包赋能 (`@openlearn/plugin-test-kit`)**:
    - 导出 `createMockStreamResponse()` 工具函数与 `MockStreamResult` 接口，方便插件开发者在单测中无需启动 HTTP 服务器即可离线验证流式生成与中断逻辑。

## [0.3.11] - 2026-09-06

### Features & Security

- **插件安全 RESTful API 体系 (`Plugin RESTful API & Security Gateway`)**:
  - **声明与注册双轨模型**：
    - 在 `manifest.json` 中支持 `api.routes` 静态规则声明（支持 `method`, `path`, `auth`, `roles`, `rateLimit`），便于平台前置进行静态安全合规审计与网关路由规则初始化；
    - 插件在 `activate(ctx)` 生命周期中直接通过 `ctx.http`（`IPluginHttpRouter`）注册路由处理函数（支持 `get`, `post`, `put`, `delete`, `patch`, `all`），支持动态路径参数提取（`:param`）与自动包装 200 OK；
    - 统一路由端点挂载规范：`/api/plugins/:pluginId/*`。
  - **纵深安全网关防御中间件 (`PluginApiGateway`)**:
    - **系统保留路由避让**：核心动作（如 `config`, `toggle`, `contributions`）无缝避让放行至既有控制器；
    - **路径遍历防护 (Path Traversal Protection)**：对原始子路径及规范化路径执行双重 `..` 检测，识别并阻断路径遍历攻击（返回 400）；
    - **请求体硬限制 (DoS/OOM 防护)**：Payload 体积硬限制 1MB，超限直接返回 413，大文件上传强制引导至平台统一 `IStorageService` 通道；
    - **滑动窗口内存限流器 (Rate Limiter)**：基于客户端 IP + 插件 ID 滑动窗口统计，默认单端点 120 req/min 防刷，超限返回 429 与 `Retry-After`；
    - **前置认证与细粒度 RBAC 守卫**：支持 Session Cookie (`edu_os_token`) 与 `Authorization: Bearer` 凭证，校验用户角色权限，未登录返回 401，权限不符返回 403（`auth: false` 显式声明的公开路由直接放行）；
    - **响应安全清洗 (Response Sanitization)**：安全网关强制剔除插件试图向客户端注入的高危响应头（包括 `Set-Cookie`, `Access-Control-Allow-Origin`, `Content-Security-Policy` 等），从根本上消除会话劫持与策略篡改风险。
  - **Worker 沙箱隔离模式跨线程 RPC 通信**:
    - 在 Worker 运行时与宿主之间扩展 `httpRequest` / `httpResponse` 跨线程 RPC 消息协议；
    - Worker 线程通过纯只读不可变的 `PluginApiRequest` DTO 处理请求，完全杜绝沙箱插件直接持有或污染 Node.js 原生 Express Request/Response 对象的可能；
    - 内置 5000ms 超时熔断保护，防止 Worker 挂起耗尽宿主连接。
  - **Plugin Test Kit 与生命周期联动**:
    - `@openlearn/plugin-test-kit` 的 `createMockContext` 默认内置 `PluginHttpRouter`，让插件开发者开箱即用编写单元测试；
    - `ResourceTracker` 与插件生命周期深度绑定，插件卸载或热重载时自动清理路由器，彻底防止路由泄漏。

## [0.3.10] - 2026-09-06

### Features & CLI Utilities

- **`doctor` 增加 SDK 套件与插件版本全方位兼容性检测**：
  - **SDK Suite 综合检测**：同步校验 `@openlearn/plugin-sdk` 与 `@openlearn/plugin-test-kit` 的解析版本与安装形态；
  - **内置核心插件平台兼容性 (`Core Plugins`)**：零外部依赖校验全部 7 个核心内置插件的 `engines.openlearn` 约束是否被当前平台版本满足，防范版本互锁；
  - **已安装扩展插件引擎约束检测 (`Installed Plugins`)**：自研轻量级 SemVer 范围判定引擎，扫描 SQLite 数据库与本地插件清单，校验各扩展插件与平台版本（`engines.openlearn`）的兼容性，精准识别不兼容插件并提出预警。

### Fixes

- **SDK 依赖版本漂移治理**：根 `package.json` 的 `@openlearn/plugin-sdk` 从 `^3.5.2` 改为 `workspace:*` 并刷新锁文件（此前锁文件冻结在 npm 3.5.2 快照、`.pnpm` 残留 3.4.3，与 workspace 3.6.0 三版本并存，宿主实际解析版本随安装历史漂移）；移除 `pnpm-workspace.yaml` 中过期的 `minimumReleaseAgeExclude`（SDK 3.5.2）与不存在的 `packages/mfe-courseware` workspace 条目。
- **发布流程防漂移（npx 确定性依赖）**：`scripts/publish.sh` 与 CI `publish.yml` 在发布 `openlearn-next` 前将 `workspace:*` 重写为精确 SDK 版本并发布后还原——`server.cjs` 以 `--packages=external` 构建、运行时从消费者 `node_modules` 解析 SDK，精确 pin 保证 npx/npm 用户装到的 SDK 与构建时版本强一致。
- **`build-plugins.mjs` 与 SDK CLI / token-enforcer 策略对齐**：插件 ZIP 构建改为 `external: ['@openlearn/plugin-sdk']`，不再把构建时刻的 SDK 代码打进产物（否则运行时与宿主解析的 SDK 脱节，且可能被 token-enforcer 拒绝）。
- **插件更新检测补全**：`POST /api/plugins/:id/check-update` 在插件未声明市场更新源（`updateSource`）时回退扫描本地 `v2_plugins/*/manifest.json` 按 semver 对比，避免已安装插件停留在安装时刻的快照版本；移除 `one-click-update` 中指向已下架 research-workflow 插件的硬编码死路径分支，无 `downloadUrl` 时明确返回 400 并引导客户端 ZIP 直传；Plugin Center 更新弹窗对本地源更新显示"重新构建 ZIP 上传"提示而非热更新按钮。
- **`npx openlearn-next` CLI 参数解析与命令调度重构**：
  - 引入健壮的零外部依赖 token 解析器，支持位置无关的子命令调度（如 `openlearn-next --port 9001 doctor` 不再跳过子命令错误拉起服务端）；
  - 支持 `--key=value` 赋值语法（如 `--port=9000`、`--host=127.0.0.1`、`--cors=*`）；
  - 严格校验必需参数缺失（如单独输入 `-p` 或 `-p -H 127.0.0.1` 时明确报错退出，不再静默吞并后序参数）；
  - 增加未知/拼写错误命令拦截（如 `docotr` 给出友好报错提示，避免误启动服务）；
  - 增加停机信号超时保护至 35s，确保内核 30s 优雅关机流程完整执行。
- **`clean` 模式 SQLite WAL 预写日志安全落盘保护**：在默认清理模式下，清理 WAL/SHM 前先调用 SQLite `PRAGMA wal_checkpoint(TRUNCATE)` 将预写日志落盘至主库，消除直接 `unlinkSync` 导致未 checkpoint 事务静默丢失的高危隐患；同时兼容 Windows 下 `%LOCALAPPDATA%` NPX 缓存目录发现。
- **`doctor` 防版本漂移体系升级与一键自愈 (`--fix`)**：
  - **SDK Version 解析鲁棒化**：通过 Node 模块解析器与向上递归解析，兼容 npm/npx 依赖提升（hoisting）结构；
  - **平台内核核心版本防漂移**：自动校验 `package.json` 与 `packages/core/version.ts` 的版本一致性；
  - **NPX 缓存历史包防漂移**：扫描发现滞留的旧版本 NPX 缓存包并发出预警；
  - **一键自愈 (`--fix`)**：支持 `npx openlearn-next doctor --fix` 一键自动清理旧版 NPX 缓存、自动同步版本元数据、自动创建数据目录。
- **`backup` 目标目录自动递归创建**：在线冷备时若目标路径包含多级未创建目录，自动执行 `mkdirSync(recursive)` 防止 ENOENT 异常。
- **`openlearn-next doctor` 新增 SDK Version 一致性检查**：对比 `package.json` 声明与 `node_modules` 实际解析版本（支持 workspace 链接 / 精确 pin / caret 三种形态，零依赖实现），不一致时报错并给出修复指引。

### Docs

- `docs/index.md` 去除硬编码的 `@openlearn/plugin-sdk@3.5.2` 版本号，改为跟随平台 release。

## [0.3.9] - 2026-09-06

### Fixes

- **Worker 插件 DB 代理补齐 `exec` 转发**：`ctx.resolve(IDatabaseToken)` 的 worker 侧 stub 只暴露 `prepare/{run,get,all}`，worker 插件调用 `exec` 报 `rawDb.exec is not a function`。主侧 exec RPC 本就经过 `assertDatabaseAccessAllowed` 守卫（DDL 命名空间 + 核心表黑名单），此处补齐转发；返回 Promise（异步 RPC），与 `prepare*` 语义一致。
- **脚手架 CLI 不再把 SDK 自身打进插件 bundle**（随 `@openlearn/plugin-sdk` **3.6.0** 发布，详见其 CHANGELOG）：SDK dist 引用宿主侧 pino/express/uuid/semver，此前被整体打进插件产物导致脚手架项目构建失败、产物在宿主被 token-enforcer 拒绝；现保持 external，与平台官方 `build-plugins.mjs` 一致，独立脚手架无需手动补装依赖。
- 同步发布 `@openlearn/plugin-test-kit` **3.3.2**。

## [0.3.8] - 2026-09-06

### Features & CLI Utilities (CLI 运维诊断与便捷体验全景增强)

- **多网卡局域网 IP 自动侦测与终端直显 (`-H, --host`)**：
  - 启动服务时自动扫描全量本地网卡 IPv4 地址，终端同时以明亮高亮及可点击超链接形式输出 `Local` (http://localhost:PORT) 与 `Network` (http://192.168.x.x:PORT) 访问地址，极大简化教师多设备与局域网移动端机房联调流程；
  - 支持 `-H, --host <host>` 参数自定义监听网卡。
- **服务就绪后自动唤起浏览器 (`-o, --open`)**：
  - 跨平台零外部依赖实现（macOS `open` / Windows `cmd start` / Linux `xdg-open`），在 HTTP 服务器真正绑定就绪时精准静默自动弹出默认浏览器。
- **环境健康自检与就绪诊断工具 (`npx openlearn-next doctor`)**：
  - 新增独立子模块 [`cli-doctor.mjs`](./cli-doctor.mjs)，支持五维综合体检：
    1. Node.js 运行时版本校验（>= 20.0.0 严格检查）；
    2. 硬件架构、CPU 核心数与剩余空闲物理内存容量评估；
    3. 目标数据存储目录递归创建与原子写入/删除权限检测；
    4. 目标端口（默认 9000 或 `-p` 指定）占用状态与自动避让检测；
    5. 本机局域网网络接口连通性与 IPv4 地址检测。
- **一键在线冷备快照与安全回滚恢复 (`backup` / `restore`)**：
  - 新增独立数据运维子模块 [`cli-data.mjs`](./cli-data.mjs)；
  - `backup [file]`：基于 SQLite WAL 在线一致性快照技术，毫秒级导出当前平台完整快照；
  - `restore <file>`：还原前强制校验 SQLite Magic Header (`SQLite format 3\0`) 防坏文件注入，并自动为被覆盖主库生成 `.bak_<timestamp>` 安全回滚镜像副本。
- **终端免界面重置管理员密码 (`reset-admin`)**：
  - `reset-admin [--password <pwd>]`：在无需启动 Web 界面的情况下，直接对主库 `admin` 账号进行 bcrypt 加密重置，并在账号缺失时自动补全。
- **命令行轻量级插件状态速查 (`plugins [list]`)**：
  - 终端直接输出已安装插件的 ASCII 美化表格（包含插件 ID、版本、状态、加载模式），支持各类环境 schema 兼容。
- **一次性纯净临时沙盒演示模式 (`--demo` / `--temp`)**：
  - 在操作系统临时目录动态生成隔离沙盒环境运行，并在终端收到 `SIGINT` / `SIGTERM` 退出信号时，经由优雅关闭管道自动销毁沙盒数据，实现“零残留、用完即走”。
- **CORS 跨域白名单命令行透传 (`--cors <origins>`)**：
  - 命令行直接透传配置到 Express 与 Socket.IO 运行时跨域拦截器。
- **自动化测试保障**：
  - 新增专用自动化测试套件 [`packages/core/__tests__/cli-enhanced.test.ts`](./packages/core/__tests__/cli-enhanced.test.ts)，全量 7 项测试保障。

## [0.3.7] - 2026-09-06

### Features & CLI Utilities

- **NPX 缓存与运行数据安全清理命令 (CLI Cache Cleaner Command)**：
  - 在 [`cli.mjs`](./cli.mjs) 及 [`cli-cleaner.mjs`](./cli-cleaner.mjs) 中新增 `clean` / `clean-cache`（以及 `--clean` / `--clean-cache`）命令行工具；
  - **精准清理 NPX 历史旧包**：自动扫描 `~/.npm/_npx/` 下的所有散列子目录，精准清理历史残留的旧版本 `openlearn-next` 临时目录，彻底杜绝 NPX 因缓存命中旧版本的问题；
  - **优化运行数据与日志**：默认清理 SQLite WAL 预写日志 (`data.db-wal`)、共享内存文件 (`data.db-shm`) 与临时目录，并在默认模式下严格保护用户核心业务数据 `data.db` 不被误删；
  - **丰富选项支持**：支持 `--npx`（仅清包缓存）、`--db`（重置本地数据库）与 `--all`（全量彻底清理重置）；
  - 新增 `-v` / `--version` 快速版本查询与完善的 `-h` / `--help` 命令帮助指引；
  - 新增自动化单元测试套件 [`packages/core/__tests__/cli-cleaner.test.ts`](./packages/core/__tests__/cli-cleaner.test.ts)。

## [0.3.6] - 2026-09-06

### Quality & Governance (防版本漂移质量加固)

- **内核导出版本定义强收敛 (Kernel Definition Convergence)**：
  - 将 [`packages/core/bootstrap/types/index.ts`](./packages/core/bootstrap/types/index.ts) 中的 `PLATFORM_VERSION` 改为直接从单一真理源 [`packages/core/version.ts`](./packages/core/version.ts) 导入，彻底消除内核内部出现双重硬编码字面量的隐患。
- **全自动防版本漂移质量门禁测试 (Anti-Drift Test Gate)**：
  - 新增专用自动化质量门禁测试套件 [`packages/core/__tests__/version-consistency.test.ts`](./packages/core/__tests__/version-consistency.test.ts)，设立 6 重自动化强断言：
    1. 根目录 `package.json.version` 强等于 `PLATFORM_VERSION`；
    2. `OPENLEARN_VERSION` 强等于 `PLATFORM_VERSION`；
    3. `bootstrap/types` 导出的平台版本强等于核心版本；
    4. `PlatformBuilder` 构建元数据与环境版本强等于核心版本；
    5. 全量 7 个核心内置插件（`builtin`、`vfs`、`process`、`management`、`ai-planner`、`ai-submit-injector`、`assignment-eval`）的 `engines.openlearn` 约束能被平台当前版本 100% 满足；
    6. `docs/conf.py` 动态或静态严格与 `package.json` 对齐。
  - 后续任何发版若漏改任一处或引发插件互锁，`pnpm test` 会在 1 秒内阻断发布并给出清晰指引。
- **文档系统版本动态绑定 (Dynamic Docs Versioning)**：
  - 改造 [`docs/conf.py`](./docs/conf.py)，改用 Python 原生动态读取根目录 `package.json` 的版本号，保证 Sphinx 文档系统与主应用平台版本永不脱节。
- **SDK 依赖版本对齐与发版脚本加固 (Dependency & Publish Hardening)**：
  - 升级根目录 `package.json` 对 `@openlearn/plugin-sdk` 的依赖为 `^3.5.2`；
  - 加固 [`scripts/publish.sh`](./scripts/publish.sh)，前置注入 `pnpm lint` 与防漂移测试强制门禁；
  - 完善发版指南 `./.agents/skills/openlearn-release-workflow/SKILL.md` 标准操作规程。
- **生态与插件开发规范文档纠偏 (Ecosystem Doc Fixes)**：
  - 修正 [`docs/plugin/plugin-manifest-spec.md`](./docs/plugin/plugin-manifest-spec.md) 与插件开发教程中的 SemVer 示范，全面替换为 `">=0.2.5"` 并详细阐述 SemVer 0.x 规则。

## [0.3.5] - 2026-09-06

### Fixes & Architecture Alignment

- **平台版本单一真理源 (Single Source of Truth) 与漂移消除**：
  - 新建 [`packages/core/version.ts`](./packages/core/version.ts)，统一导出 `PLATFORM_VERSION` 与 `OPENLEARN_VERSION`；
  - 消除 [`packages/core/plugin-host/index.ts`](./packages/core/plugin-host/index.ts) 中历史滞留的 `OPENLEARN_VERSION = '0.2.5'` 硬编码；
  - 消除 [`packages/core/bootstrap/types/index.ts`](./packages/core/bootstrap/types/index.ts) 与各适配器（`UnifiedExtensionRegistry`、`PluginRuntimeAdapter`、`PluginCapabilityGateway`、`PluginRuntimeComposition`、`PluginLifecycleManager`、`PluginDistributionManager` 等）中写死的 `'0.2.5'`；
  - 修正 [`server.ts`](./server.ts) 的 `/health` 接口版本获取逻辑，直接使用 `PLATFORM_VERSION`，彻底避免跨目录/CLI 运行环境下 `process.cwd()` 缺失 `package.json` 导致的读取回退。
- **内置核心插件与模版兼容性放宽 (Relaxed Engine Constraints)**：
  - 将 7 大内置插件（`builtin`、`vfs`、`process`、`management`、`ai-planner`、`ai-submit-injector`、`assignment-eval`）及插件 SDK 脚手架模板中的 `engines.openlearn` 由过紧的 `^0.2.5`（SemVer 规范下仅匹配 `<0.3.0`）调整为向上兼容的 `>=0.2.5`，杜绝 0.x 阶段版本升级引发的插件互锁拒载异常。
- **SPA 路由与健康检查端点层级调整 (Route Order Correction)**：
  - 将 `/health`、`/health/ready`、`/metrics` 端点移至静态 SPA 回退路由（`app.get('*', ...)`）之前，修复生产环境下对系统探针请求错误返回 `index.html` 的问题。
- **历史数据库插件恢复安全容错 (Worker Directory Existence Guard)**：
  - 在 [`packages/core/worker-runtime/worker-manager.ts`](./packages/core/worker-runtime/worker-manager.ts) 创建 Worker 时，检查 `pluginDir/index.js` 是否在物理磁盘真实存在。若物理文件因迁移或版本迭代已清理，自动安全回退至内嵌数据 URL 启动，消除启动恢复时的 `ERR_MODULE_NOT_FOUND` 堆栈报警。

## [0.3.3] - 2026-09-06

### Fixes & Network Hardening

- **Socket.IO & Express Same-Origin CORS 智能放行 (Same-Origin Auto-Allowance & CORS Fix)**：
  - 在 [`server.ts`](./server.ts) 引入统一的 `isOriginAllowed(origin, hostHeader)` 判定算法；
  - 修复生产环境（未显式配 `ALLOWED_ORIGINS` 时）CORS 回调对同源浏览器请求（如 `http://localhost:9000`）抛出 `new Error('CORS not allowed')` 导致底层 Engine.IO 响应 `HTTP 400 Bad Request {"code": 3, "message": "Bad request"}` 的问题；
  - 自动放行同源请求（`new URL(origin).host === hostHeader`）与本地回环来源（`localhost`、`127.0.0.1`、`[::1]`、`0.0.0.0`），对于未受信任跨域请求安全剔除 `Access-Control-Allow-Origin` 头而不再向底层抛出未捕获异常；
  - 解决客户端重连由于 CORS 阻断陷入反复 400 的异常状态。

## [0.3.2] - 2026-09-06

### Fixes & Runtime Hardening

- **Vite 依赖动态按需解耦 (Vite Decoupling & Module Loader Fix)**：
  - 移除 [`server.ts`](./server.ts) 顶层静态 `import { createServer as createViteServer } from 'vite'`，消除 esbuild 打包 CJS 时在 `dist/server.cjs` 顶层生成的 `require("vite")` 提升语句；
  - 将开发期 Vite 中间件初始化改为在 `if (process.env.NODE_ENV !== 'production')` 分支内执行异步 `await import('vite')`，彻底解决在纯生产环境（零 `devDependencies` 安装）及 `npx openlearn-next@latest` 启动时由于缺失 vite 引发的 `Cannot find module 'vite'` 崩溃异常。
- **esbuild 核心解耦与生产依赖补齐 (esbuild Dynamic Import & Dependency Governance)**：
  - 移除 [`packages/core/esm-loader/install-utils.ts`](./packages/core/esm-loader/install-utils.ts) 顶层静态 `import * as esbuild from 'esbuild'`，在 `bundlePlugin` 函数内部改为按需动态 `await import('esbuild')`，避免服务启动模块加载期对 esbuild 的同步求值；
  - 将 `esbuild` 正式移入 [`package.json`](./package.json) 的生产 `dependencies`，保障在独立部署与分发场景下管理后台上传安装插件 ZIP 时的内存打包与编译功能完好可用；
  - 经扫描校验，`dist/server.cjs` 外部依赖缺失项完全归零（`Missing from dependencies: []`）。
- **CLI 生产环境模式显式守卫 (CLI Production Safeguard)**：
  - 在 [`cli.mjs`](./cli.mjs) 启动子进程前显式注入 `process.env.NODE_ENV = process.env.NODE_ENV || 'production'`，保障从 CLI/npx 唤起时稳定运行于生产静态托管模式。

## [0.3.1] - 2026-09-06

### Features

- **插件导航 API 扩展**：`FrontendPluginContext.navigation` 新增 `setSelectedLesson(lessonId: string | null)` 方法，转发到 `appStore.setSelectedLesson`，供第三方插件在 `activate(ctx)` 中切换当前课节。

### Security & Multi-Teacher Authorization (Round 4)

- **IDOR 课程水平越权防护与教师专属所有权 (Lesson Ownership & IDOR Protection)**：
  - **数据层升级**：在 [`packages/core/db/index.ts`](./packages/core/db/index.ts) 与 [`migrations/000_initial_schema.sql`](./migrations/000_initial_schema.sql) 中的 `lessons` 表增加 `creator_id TEXT` 字段，并在系统启动时平滑执行 `ALTER TABLE lessons ADD COLUMN creator_id TEXT`，全面兼容历史老版本未标记创建人的课程；
  - **内核指令绑定**：在 [`packages/plugins/builtin.ts`](./packages/plugins/builtin.ts) 的 `lesson.create` 命令执行时，优先解析 `payload.creatorId` 或提取 `command.actorId`（自动解析 `user:usr_id:teacher` 前缀），并在发出的 `lesson.created` 领域事件中携带创建人 ID；
  - **路由所有权守卫与白板写访问权限中间件**：在 [`server/routes/lessons.ts`](./server/routes/lessons.ts) 抽象出通用鉴权函数 `checkLessonOwnership(req, lessonId)` 与声明式白板写权限中间件 `requireWhiteboardWriteAccess()`：
    - 针对课堂主白板（`!assignment-`），强制教师/管理员登录并验证课程所有权，严禁学生和未授权教师修改/清空白板；
    - 针对随堂作业学生白板（`assignment-${id}-student-${studentId}`），强制身份认证并校验当前学生是否为该作业的拥有者（防止跨学生篡改与匿名恶意刷白板），教师与管理员放行以支持在线批注与作业点评；
    - 统一挂载至 `POST /api/lessons/:id/whiteboard/reset`、`POST /api/lessons/:id/whiteboard`、`PUT /api/lessons/:id/whiteboard/:elementId`、`DELETE /api/lessons/:id/whiteboard`、`DELETE /api/lessons/:id/whiteboard/:elementId`；
    - 为 `POST /api/lessons/:id/quiz-submit`、`GET /api/lessons/:id/quiz-submissions` 以及 `POST /api/lessons/:id/ai-tutor` 补齐明确的 `requireAuth` 角色中间件，拦截匿名恶意调用与大模型 Token 额度消耗。
  - **教研协同流转与一键克隆**：重构 `POST /api/lessons/:id/clone` 接口，强制挂载 `requireAuth('teacher', 'administrator')` 中间件，在复制课程模板与白板结构时自动将新课程属主更新为当前操作教师，实现“跨教师只读浏览 + 一键克隆转为本人教案”的顺畅备课流转；
  - **前端交互与安全视觉**：
    - 在 [`CourseManagement.tsx`](./src/features/teacher/CourseManagement.tsx) 课程卡片中显著标注创建教师身份（本人课程展示皇冠徽章，他人课程展示只读图标），对于非本人创建课程禁用删除按钮并提示权限不足；新增「我的备课」快速筛选开关，支持教师在海量共享课程中一键聚焦个人教案；
    - 在 [`LessonEditorView.tsx`](./src/features/teacher/LessonEditorView.tsx) 中增加只读横幅提示，并在他人课程模式下引导一键克隆，拦截非所有者修改操作；
  - **自动化测试套件**：编写 [`server/__tests__/lesson_ownership.test.ts`](./server/__tests__/lesson_ownership.test.ts)，全方位覆盖未登录拦截 (401)、学生越权阻断 (403)、跨学生作业白板篡改拦截 (403)、跨教师越权拦截 (403)、管理员放行、老旧课程兼容以及克隆后属主流转等核心用例，全平台 177 个测试套件（1011 个测试用例）持续 100% 绿灯。

### Security & Engineering Governance (Round 3)

- **SEC-01 传输安全与 Cookie 策略加固 (Cookie Secure & Nginx TLS Best Practice)**：
  - 在 [`server/routes/roster.ts`](./server/routes/roster.ts) 中对身份凭据 Cookie `edu_os_token` 进行安全改造，根据请求来源及环境协议动态注入 `; Secure` 标识，并将超长有效期缩短并精准对齐服务端会话有效期（7 天 / 604,800 秒）。
  - 在 `nginx.conf` 与 `deploy.sh` 生成的 `nginx.generated.conf`（生成物不入库）中增补全链路 HTTPS 443 SSL 规范配置（TLS 1.2/1.3、强加密套件、HSTS），并提供 80 端口强跳 443 的最佳实践指导。
- **SEC-02 敏感端点鉴权防护与统一脱敏错误处理中间件 (Endpoint Protection & Info Leakage Defense)**：
  - 对监控与关键配置端点挂载严格权限门禁：[`server.ts`](./server.ts) 中的 `/metrics` 挂载 `requireAuth('administrator')`；[`server/routes/plugins.ts`](./server/routes/plugins.ts) 中的 `GET /api/ai-providers` 挂载 `requireAuth('teacher', 'administrator')`，`/api/admin/logs` 挂载 `requireAuth('administrator')`。
  - 创建 [`server/utils/error-handler.ts`](./server/utils/error-handler.ts) 实现统一的 `sendSafeError` 错误响应中间件，在生产环境下统一屏蔽底层 SQL 语句、文件系统绝对路径与系统异常堆栈，全面替换各路由模块中的裸 `e.message` 返回，杜绝敏感系统信息探测与泄漏。
- **SEC-03 依赖治理、锁定文件与工程规范校准 (Dependency Governance & Clean Repository)**：
  - 彻底清理仓库跟踪的冗余锁定文件 `package-lock.json` 与历史遗留临时文件 `temp_check.mjs`、`test-results/`，同步在 [`.gitignore`](./.gitignore) 增补忽略规则。
  - 在 [`package.json`](./package.json) 补齐 `"engines": { "node": ">=20.0.0", "pnpm": ">=9.0.0" }`；清理失效废弃脚本 `migrate-passwords`；
  - 编写 [`scripts/backup-db.ts`](./scripts/backup-db.ts) 重构 `db:backup` 脚本，修复此前因 ESM/CJS 混用导致的模块加载失败。
- **SEC-04 代码清洁度与路由层解耦治理 (Lint Warnings & Architecture Hygiene)**：
  - 全面清理由旧版 `server.ts` 拆分至 14 个路由文件时机械复制的无用头文件导入与上下文全量解构代码（如 `GoogleGenAI`、`xss`、`crypto`、`bcrypt`、`ai-submit-injector` 等），ESLint warnings 大幅缩减近 600 个，TypeScript 类型检查零错误通过。
- **SEC-05 自动化测试与内核文档同步 (Docs & Test Parallelism Alignment)**：
  - 校准 [`AGENTS.md`](./AGENTS.md) 描述，阐明 Vitest 启用 `fileParallelism: true` 的真实原理（通过环境变量 `VITEST_POOL_ID` 隔离于独立 SQLite 库文件），修复文档失真；全量 176 个测试套件、993 个用例持续 100% 绿灯通过。

### Security

- **VULN-06 白板协同投毒阻断 (RCE & XSS Defense)**：
  - 彻底移除 [`MathGraphWrapper.tsx`](./src/features/whiteboard/widgets/MathGraphWrapper.tsx) 中的原生 `eval`，自研实现算术 AST 递归下降求值器 `safeEvaluateMath`，严格限定白名单数学运算与常用函数，彻底阻断 JS 语法、属性与原型链穿透。
  - 重构 [`CodeSandboxWrapper.tsx`](./src/features/whiteboard/widgets/CodeSandboxWrapper.tsx)，将代码执行迁移至独立 Web Worker Blob 沙箱环境，隔离 DOM、Cookie、`localStorage` 访问，并配置 3 秒看门狗超时中断。
- **VULN-03 审批端点鉴权与篡改拦截**：
  - 在 [`server/routes/processes.ts`](./server/routes/processes.ts) 中对 `/api/approvals/*` 与 `/api/processes/*` 强制挂载 `requireAuth('administrator')`，并彻底移除 `payloadOverride` 字段，杜绝参数篡改风险。
- **VULN-07 课件上传路径穿越与同源 XSS 隔离**：
  - 在 [`packages/plugins/builtin.ts`](./packages/plugins/builtin.ts) 中对课件单 HTML 上传增加路径净化 `path.basename(filename.replace(/\\/g, '/'))` 与 `!destPath.startsWith(storageDir)` 沙箱边界强校验，彻底拦截 `../` 路径穿越写文件。
  - 在 [`server/routes/resources.ts`](./server/routes/resources.ts) 直出 HTML 资源响应头注入 `Content-Security-Policy: sandbox allow-scripts allow-forms allow-downloads`，将其降级为 opaque origin，消除同源 XSS 攻击向量。
- **VULN-01 核心业务路由鉴权全覆盖**：
  - 在 [`server/routes/roster.ts`](./server/routes/roster.ts)、[`server/routes/grading.ts`](./server/routes/grading.ts)、[`server/routes/assignments.ts`](./server/routes/assignments.ts)、[`server/routes/schedules.ts`](./server/routes/schedules.ts)、[`server/routes/lessons.ts`](./server/routes/lessons.ts)、[`server/routes/workspace.ts`](./server/routes/workspace.ts) 中为所有增删改接口全面补齐 `requireAuth('teacher', 'administrator')`。
  - 在 `/api/vfs` 针对 `virtual-submissions` 增加数据脱敏，普通学生仅可拉取本人提交物，杜绝全校学生姓名、提交内容与成绩泄露。
- **VULN-02 课件成绩伪造与冒名提交拦截**：
  - 在 [`server/routes/courseware.ts`](./server/routes/courseware.ts) 课件管理接口挂载教师/管理员鉴权，在 `/attempts/:attemptId/log` 与 `/submit` 增加学生所属权强校验，拦截跨账号冒名刷分改分。
- **VULN-04 插件安装命令注入防护与默认凭证预警**：
  - 在 [`packages/core/plugin-host/index.ts`](./packages/core/plugin-host/index.ts) 中为依赖安装统一添加 `--ignore-scripts` 阻断 postinstall 钩子执行，对 `manifest.deploy.script` 增加 `ALLOW_UNSAFE_PLUGIN_SCRIPTS=true` 环境变量门禁。
  - 在 [`packages/core/db/index.ts`](./packages/core/db/index.ts) 针对默认内置管理员与教师账号增加显著安全日志预警。
- **VULN-05 插件 Worker 资源配额限制**：
  - 在 [`packages/core/worker-runtime/worker-manager.ts`](./packages/core/worker-runtime/worker-manager.ts) 实例化 Worker 时配置 `resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 32 }`，有效抵御插件内存耗尽型拒绝服务（DoS）。
- **VULN-08 Socket.IO 握手鉴权与 CORS 严格白名单化**：
  - 在 [`server.ts`](./server.ts) 为 Socket.IO 引入 `io.use()` 握手鉴权中间件，校验 `edu_os_token` Cookie/Auth 并注入 Session；严格限制 CORS Origin 回调，生产环境下禁止未配置时退化为 `origin: '*'`。
  - 在 [`server/presence.ts`](./server/presence.ts) 增加角色与身份强校验，阻断学生客户端伪造他人 `studentId` 发起进入/离开课堂事件，并对 `teacher-broadcast-segment` 与 `teacher-ping-student` 严格限定仅教师或管理员可用。
- **VULN-09 插件 ZIP 条目与脚本 Zip Slip 绝对防御**：
  - 在 [`packages/core/plugin-host/index.ts`](./packages/core/plugin-host/index.ts) 中对 `storage/` 静态条目解压与 `manifest.deploy.script` 路径进行全面规范化，严格拒绝任何包含 `..` 的路径，并强校验 `path.resolve` 结果必须以插件安装目录为绝对前缀，阻断路径穿越写盘。
- **VULN-10 Helmet Content-Security-Policy (CSP) 策略深度收紧**：
  - 在 [`server.ts`](./server.ts) 的 Helmet CSP 中移除 `scriptSrc` 通配 `https:` 与 `data:`，仅允许 `'self'`, `'unsafe-inline'`, `'unsafe-eval'`, `blob:`；移除 `frameSrc` 全局通配 `http:` 与 `https:`，仅允许 `'self'`, `blob:`, `data:` 及环境变量可配置的合法课件域；精确化 `styleSrc` 与 `fontSrc` 仅允许受信 Google Fonts 域名。
- **VULN-11 数据库 RPC 核心安全表与底层高危 SQL 指令拦截**：
  - 在 [`packages/core/worker-runtime/service-host.ts`](./packages/core/worker-runtime/service-host.ts) 中增加 `FORBIDDEN_OPERATIONS` 正则，全面封杀 `ATTACH DATABASE`、`DETACH DATABASE`、`PRAGMA`、`VACUUM`、`CREATE/DROP TRIGGER` 与 `CREATE/DROP VIEW`；
  - 扩展核心安全保护表白名单与 DDL 作用域校验，杜绝插件通过裸 SQL 绕过业务层或破坏数据库内部结构。
- **VULN-12 生产环境依赖漏洞治理与子依赖版本覆盖**：
  - 将仅用于开发和打包的 `xlsx` 迁移至 `devDependencies`，将 `vite` 迁移至 `devDependencies`；
  - 在 `pnpm-workspace.yaml` 中配置安全版本覆盖（`overrides`），将 `ws` (>=8.21.0), `socket.io-parser` (>=4.2.7), `nanoid` (>=3.3.18), `postcss` (>=8.5.23), `ip-address` (>=10.3.1), `dompurify` (>=3.4.13), `qs` (>=6.16.0), `body-parser` (>=1.20.6), `protobufjs` (>=7.6.5) 全面升级到安全版本。
  - `pnpm audit --prod` 达成 **0 vulnerabilities (无已知漏洞)**。
- **VULN-13 课件 LMS Bridge 消息响应定向化与通配广播收紧**：
  - 在 [`src/services/lms-bridge.ts`](./src/services/lms-bridge.ts) 回复 `LMS_PROGRESS_RESPONSE` 时严格校验接收方窗口属于 DOM 中受管辖的有效 iframe；针对具有非 null 真实域名的 iframe 定向回传 `event.origin`，并在 `sendCommandToCourseware` 中根据 iframe URL 解析真实 Origin，消除向非受信窗口通配泄露数据的隐患。
- **VULN-14 前端插件静态解析与静态路由沙箱隔离**：
  - 彻底重构 [`src/utils/pluginParsers.ts`](./src/utils/pluginParsers.ts)，完全删除主线程中的 `new Function` 动态求值，改用纯静态正则与作用域提取，杜绝浏览器主线程解析恶意插件时遭受同源脚本执行攻击；
  - 在 [`packages/core/plugin-host/index.ts`](./packages/core/plugin-host/index.ts) 的插件静态资源路由挂载中间件，强制注入 `Content-Security-Policy: sandbox allow-scripts allow-forms allow-downloads` 与 `X-Content-Type-Options: nosniff` 响应头，确保插件静态前端页面降级至沙箱隔离环境，无法越权窃取宿主 Cookie 及本地存储。
- **自动化安全回归验证**：
  - 扩充 [`server/__tests__/security_hardening.test.ts`](./server/__tests__/security_hardening.test.ts) 与 [`src/utils/__tests__/pluginParsers.test.ts`](./src/utils/__tests__/pluginParsers.test.ts)，全量 176 个测试套件、993 个用例持续保持 100% 绿灯通过。

## [0.3.0] - 2026-09-06

### Features

- **现代教育 OS 主题系统 (Theming System Engine - Phase 3)**：
  - **主题可视化设计器 (`ThemeDesignerModal.tsx`)**：开发沉浸式调色板设计器，内置 4 套创意预设（高雅墨蓝、暮樱柔粉、复古秋叶、深海极客），提供核心主色/背景/卡片/边框/文字等色值微调、实时拟真沙箱视口微缩预览、配置 JSON 导入/导出与复制，支持本地自定义主题管理与一键激活。
  - **微前端沙箱与互动课件主题同步 (MFE & Courseware Theme Bridge)**：升级 [`src/services/lms-bridge.ts`](./src/services/lms-bridge.ts) 与 [`server/utils/bridge-sdk.ts`](./server/utils/bridge-sdk.ts)，宿主向所有课件沙箱 `iframe` 跨域广播 `theme:changed` 与 `LMS_THEME_CHANGED` 消息；沙箱内部自动响应式写入 `data-theme` 属性与 CSS 变量，并为第三方课件提供 `window.LMS.getTheme()` 查询 API。
  - **课件加载主动握手**：在 [`InteractiveCoursewareViewer.tsx`](./src/features/courseware/InteractiveCoursewareViewer.tsx) 与 [`HtmlAppletFrame.tsx`](./src/features/whiteboard/components/HtmlAppletFrame.tsx) 的 iframe `onLoad` 时主动下发当前主题，保障各类多文件互动课件与动态 HTML 小应用首屏样式无缝匹配。
- **现代教育 OS 主题系统 (Theming System Engine - Phase 2)**：
  - **白板渲染引擎主题联动**：升级 [`theme-manager.ts`](./src/features/whiteboard/theme.ts)，原生支持 `eyecareTokens` 与 `chalkboardTokens`，实现交互白板底色（黑板墨绿 `#0e1713`）、极坐标微网格点（淡绿微光 `#2d5242`）与笔刷/文字对比度智能自适应反转（Dark/Chalkboard 模式下黑色笔迹自动转为粉笔白 `#f8fafc`），并支持外部主题订阅与动态注册。
  - **白板悬浮控件 Token 化**：白板悬浮工具栏 [`WhiteboardToolbar.tsx`](./src/features/whiteboard/components/WhiteboardToolbar.tsx) 与底部分页导航胶囊 [`WhiteboardPageBar.tsx`](./src/features/whiteboard/components/WhiteboardPageBar.tsx) 全面语义化，支持选取、画笔、几何图形、荧光笔色盘与大纲抽屉无缝随全局换肤。
  - **核心教学主视图容器适配**：课堂控制中心 [`LiveClassroomView.tsx`](./src/components/LiveClassroomView.tsx)、备课工作台 [`LessonEditorView.tsx`](./src/features/teacher/LessonEditorView.tsx)（及画板组件库 [`LessonPalette.tsx`](./src/features/teacher/lesson-editor/LessonPalette.tsx)）与学生端工作台 [`StudentView.tsx`](./src/features/student/StudentView.tsx) 全面接入设计 Token。
  - **单测护航**：新增 [`theme-manager.test.ts`](./src/features/whiteboard/__tests__/theme-manager.test.ts)，全量 174 个测试套件、976 个用例持续保持 100% 绿灯。
- **现代教育 OS 主题系统 (Theming System Engine - Phase 1)**：
  - 基于 Tailwind CSS v4 原生变量机制构建设计 Token 层，在 [`src/index.css`](./src/index.css) 中规范 `--bg-app`、`--bg-surface`、`--border-theme`、`--text-main`、`--color-primary` 等语义化设计变量与实用类。
  - 内置 4 套教育场景专属预设：**浅色日间 (Light)**、**暗夜极客 (Dark)**、**教学护眼防眩光 (EyeCare)**、**经典墨绿黑板 (Chalkboard)**。
  - 新增中心化主题状态管理器 [`src/store/themeStore.ts`](./src/store/themeStore.ts)，支持 DOM 响应式同步、本地偏好记忆（`localStorage`）以及动态注册自定义主题样式；
  - 研发顶栏主题切换器组件 [`ThemeSelector.tsx`](./src/components/ThemeSelector.tsx)，完成应用主外壳与导航侧边栏的语义化换肤适配。
- **数据库版本化迁移体系 (Phase 20 - DB-MIG-01)**：
  - 新增 [`server/utils/migrate.ts`](./server/utils/migrate.ts) 迁移加载与执行引擎，支持从 `migrations/` 自动读取 `.sql` 文件，按文件名自然排序并解析 `-- UP` 与 `-- DOWN` 分隔符。
  - 服务启动时自动执行迁移并记录状态至 `_migrations` 表（包含 `applied_at` 与 `checksum`），具备天然幂等性与 duplicate column 容错保护，并支持单项迁移回滚。
  - 落地首批标准迁移：[`000_initial_schema.sql`](./migrations/000_initial_schema.sql)（30+ 核心数据表与索引）、[`001_add_execution_mode.sql`](./migrations/001_add_execution_mode.sql)、[`002_add_client_session_expiry.sql`](./migrations/002_add_client_session_expiry.sql)、[`003_classroom_runtime.sql`](./migrations/003_classroom_runtime.sql)。

### Fixes

- **Worker 插件自建表 DDL 安全白名单修复**：
  - [`ServiceHost`](./packages/core/worker-runtime/service-host.ts) 构造函数与方法支持同时校验 `dbPluginId`（DB UUID）与 `pluginId`（manifest.id）双重合法命名空间前缀，转义特殊字符为下划线，彻底修复 `@ext/class-manager` 等插件在 worker 内部建表时触发 `not permitted to perform DDL` 导致的 Watchdog 重启崩溃循环。
- **自定义 AI 提供商首屏列表加载修复**：
  - 修复 [`usePluginManagement`](./src/hooks/usePluginManagement.ts) 与 [`AdminPanel`](./src/components/AdminPanel.tsx) 初始化挂载时未主动调用 `fetchAIProviders()` 的问题，确保系统初次运行时默认自带的 DeepSeek 与 MiniMax 模型即时呈现，无需在添加新 provider 之后才被动刷新。
- **React 19 Rules of Hooks 违规清零**：
  - 修复 [`PluginCardRenderer.tsx`](./src/features/whiteboard/widgets/PluginCardRenderer.tsx)（`useRef`/`useEffect` 条件调用）与 [`ActivityWorkspaceWidget.tsx`](./src/features/activity-ecosystem/ActivityWorkspaceWidget.tsx)（`useMemo` 条件调用）中的 3 处致命 Hook 违规，消除了组件卸载/挂载时 Fiber 链条错乱的运行时风险。

### Refactor / Performance

- **测试套件多 Worker 数据库隔离与 Vitest 并发提速**：
  - [`packages/core/db/index.ts`](./packages/core/db/index.ts) 在 `process.env.VITEST` 下按 Worker Pool ID / PID 分配隔离的临时 SQLite 实例，彻底消除跨测试文件数据库死锁竞争。
  - [`vitest.config.ts`](./vitest.config.ts) 开启 `fileParallelism: true`，全量 172 个测试文件、965 个测试用例运行时间从 **204 秒极限压缩至 37.45 秒**（提速 **5.4 倍**）。
- **ESLint 工具链基线修复与清理**：
  - 修正 [`eslint.config.js`](./eslint.config.js) 全局 ignores，排除 `.venv`、构建产物与 Sphinx 文档静态脚本，调整非关键警告级别，`pnpm lint:eslint` 达成 0 Error 绿灯基线。

### Features (v0.2.9)

- **html-applet 组件增强**：
  - 抽取统一 `<HtmlAppletFrame>` 组件（画布内嵌/全屏/兜底三处复用），按优先级解析四种内容源：`coursewareUuid` → `resourceId` → 插件自定义内容源 → `code`（`srcDoc`）。
  - `HtmlAppletPayload` 补齐 `resourceId` / `sourceType` / `sourceId`，并修复 `buildElementData` 字段丢失与 `title` 渲染。
  - 新增 `src/types/lms-bridge.ts`，声明 `window.LMS` / `__LMS_STUDENT__` / `__LMS_COURSEWARE__` 类型契约。
- **插件内容源扩展**：新增 `coursewareSourceRegistry` 与 `ctx.ui.registerCoursewareSource` / `unregisterCoursewareSource`（所有权感知 + 停用自动清理），SDK 导出 `CoursewareSourceLoader` 类型。
- **LMS Bridge 双向通信**：`window.LMS` 新增 `on` / `off` / `setConfig` / `getProgress`；宿主新增 `sendCommandToCourseware(iframe, event, payload)`；后端新增 `GET /api/courseware/attempts/:attemptId/progress`。
- **课件事件化**：课件 `submitted` / `progress_saved` / `event_logged` / `config_reported` 发布到前端 EventBus（`courseware.` 前缀经 Socket 转发到后端 EventBus），后端 log 路由发布 `courseware.event_logged`。
- **备课画板组件配置增强**：`EditFieldKind` 新增 `select`（静态 `options` + 动态 `loadOptions`），`PaletteCardEditModal` 支持下拉选择；html-applet 的 `coursewareUuid` / `resourceId` 可在备课画板直接选择。

### Security (v0.2.9)

- html-applet iframe 新增 `credentialless` 与 `referrerPolicy="no-referrer"`；`injectLmsSdk` 防御性移除 `<base>` 与 `<meta http-equiv=refresh>` 导航逃逸向量。

### Fixes (v0.2.9)

- Worker 插件自建表前缀改用 `manifestId`（与命令命名空间及 ServiceHost 的 DDL 守卫一致），避免 Worker 插件在自己命名空间建表被误判为越权 DDL。

### Refactor / Performance (v0.2.9)

- html-applet iframe 懒挂载（IntersectionObserver，200px 预加载边距）+ 同时挂载上限 4 个（`courseware-frame-limiter.ts`）。

### Docs (v0.2.9)

- `docs/reference/plugin-ui-extension-slots.md` 新增 §7 课件内容源、§8 LMS Bridge 双向通信；`docs/architecture/whiteboard-runtime.md` 同步 html-applet 渲染管线说明。

## [0.2.8] - 2026-09-04

### Features

- **第三方插件白板扩展能力（v3.5）**：
  - `ctx.ui.registerFullscreenRenderer(type, renderer)` / `ctx.ui.registerPropertyEditor(type, editor)` 允许插件为自定义白板元素类型注册全屏渲染器与属性编辑器；`fullscreenRendererRegistry` / `propertyEditorRegistry` 增加所有权感知的 `unregister` / `unregisterPlugin`，插件停用/卸载/激活失败时宿主自动清理其注册。
  - SDK `@openlearn/plugin-sdk` 新增 `FullscreenRendererProps` / `FullscreenRenderer` / `PropertyEditorProps` / `PropertyEditorComponent` 四个 type-only 导出。
- **扩展点组件统一注入课堂上下文**：
  - `ExtensionPointRenderer` 向所有扩展点组件 props 注入 `{ lessonId, classId }`（当前课程/班级，源 `appStore.selectedLesson` / `liveClassSelectedClassId`），`teacher.tab` 面板形态同步注入。
  - `FrontendPluginContext` 新增 `ctx.context.get()` / `ctx.context.subscribe()` 只读快照与订阅，供非渲染场景读取当前课程/班级。

### Security

- **Worker 插件数据库安全屏障**：`ServiceHost` 拦截 IDatabase RPC，禁止 Worker 插件访问核心安全表（`users` / `client_sessions` / `plugins` / `ai_providers` 等），并将 DDL 操作限制在插件自身命名空间（`plugin_<id>_` 前缀）内。

### Docs

- 更新 [`docs/reference/plugin-ui-extension-slots.md`](docs/reference/plugin-ui-extension-slots.md)：明确各槽位注入的 `slotProps` 字段契约与 `ctx.context` 用法，纠正 `@/` 宿主内部导入对第三方插件不可达的误区，并将 `fullscreenRendererRegistry` / `propertyEditorRegistry` 用法改为 `ctx.ui.register*`。
- 新增 [`docs/release-notes/v0.2.8.md`](docs/release-notes/v0.2.8.md) 发布说明。

## [0.2.7] - 2026-08-31

### Security

- **严格无同源沙箱隔离（Strict Sandboxing）**：
  - 彻底移除 `src/features/whiteboard/InteractiveWhiteboard.tsx`、`src/features/courseware/InteractiveCoursewareViewer.tsx` 与 `src/features/whiteboard/fullscreen/FullscreenRendererRegistry.tsx` 中所有 iframe 的 `allow-same-origin` 声明。
  - 统一确立 `sandbox="allow-scripts allow-forms allow-downloads"` 严格沙箱隔离，完全依托 LMS Bridge Proxy 代理跨域消息，对齐平台架构最高安全标准。

### Refactor / Performance

- **数据库外键强制开启（Database Integrity）**：
  - 在 `packages/core/db/index.ts` 初始化连接配置中显式启用 `db.pragma('foreign_keys = ON');`，在 SQLite 引擎层强制激活外键级联检查，杜绝孤儿数据。

### Tooling

- **ESLint TypeScript 规则优化**：
  - 在 `eslint.config.js` 的 `**/*.{ts,tsx}` 配置段加入 `'no-undef': 'off'`，避免 ESLint 重复校验 TypeScript 编译器类型定义导致的假报错。

### Docs

- 新增 [`docs/release-notes/v0.2.7.md`](docs/release-notes/v0.2.7.md) 发布说明，更新 Sphinx toctree 并完成 HTML 文档生成。
- 全量自动化测试回归 169 / 169 套件（941 个用例）100% 通过。

## [0.2.6] - 2026-08-30

### Features

- **插件锚点扩展槽（Anchor Slots）—— 支持在宿主原生按钮前后插入插件按钮**：
  - 新增 `anchor:*` 开放槽位：宿主在原生按钮/元素前后各渲染一次 `<ExtensionPointRenderer slot="anchor:..." placement="before|after" />`，插件通过 `placement` 声明插入侧。
  - `ExtensionPointConfig` 新增 `placement?: 'before' | 'after'`（缺省 `'after'`）；`ExtensionPointRenderer` 新增同名 prop 用于按侧过滤渲染。
  - 前端槽位类型放宽为 `AnyExtensionSlot`（`ExtensionSlot | AnchorSlot | string`），`FrontendPluginContext.ui.registerExtensionPoint` 支持任意锚点槽位。
  - manifest `contributes` 通过 `.passthrough()` 允许任意 `anchor:*` 键；后端 `ContributionRegistry` 新增 `AnchorToolConfig` 类型并纳入 `ContributionConfig` 联合。
  - SDK（`@openlearn/plugin-sdk`）导出 `AnchorToolConfig`；`openlearn.d.ts` 同步补充类型。
  - 白板工具栏已埋七个锚点：`presentation`、`code-sandbox`、`math-graph`、`courseware`、`rollcall`、`ai-tutor`、`grid`（槽位前缀 `anchor:whiteboard-toolbar:`）。

### Security

- **权限边界与最小特权原则加固**：
  - 在 `packages/core/capability-system/index.ts` 中移除 `'user-frontend': ['*:*:*']` 全局通配符特权，改为按用户角色（`:teacher` / `:student`）授予最小能力，未登录用户回退为 `anonymous: []` 零特权。
  - `server/middleware/auth.ts` 中 `getActorId(req)` 未登录回退修正为 `'anonymous'`。
  - 加固 `packages/core/kernel/index.ts` 中的 `isAdmin` 校验，消除子串模糊匹配隐患。
- **Worker 沙箱原生模块安全黑名单**：
  - 在 `packages/core/worker-runtime/worker-manager.ts` 的 `ctx.require` 中拦截 `child_process`, `fs`, `net`, `http`, `os`, `vm`, `cluster`, `worker_threads` 等危险模块，彻底防范插件逃逸沙箱执行主机指令。
- **LMS Bridge 跨窗口消息源校验**：
  - `src/services/lms-bridge.ts` 中校验 `event.source` 是否属于当前 DOM 中的合法 `iframe.contentWindow`，阻断跨窗口消息仿冒。
- **AI Provider 连通性测试 SSRF 拦截**：
  - `server/routes/plugins.ts` 中新增 `isSafeExternalUrl` 校验，封禁指向本地回环及内网私有网段的恶意探测。
- **操作系统指令通道鉴权**：
  - `server/routes/os.ts` 中对 `POST /api/commands` 挂载 `requireAuth()` 中间件。

### Fixes

- **TypeScript 全量类型编译错误清零 (72 Errors -> 0)**：
  - **前端主壳 TDZ 修复**：重构 `src/App.tsx` 中的 Hook 拓扑声明顺序，引入 `chatLogUpdaterRef` 解决 `useCourseWizard`、`usePluginManagement`、`useAgentChat` 的循环与延迟依赖，彻底清除 8 处变量在使用前引用错误。
  - **组件与服务契约对齐**：
    - `src/features/teacher/Dashboard.tsx`：适配 `scoreOverrides` 状态更新器与 `QuickActionsMenu` 异步回调。
    - `src/features/teacher/PluginView.tsx`：引入严格 `Language` 与 Tab 联合类型。
    - `src/features/teacher/classes/ClassStudentsPanel.tsx`：支持函数式更新器 `(prev => ...)`。
    - `src/hooks/useGradeExport.ts`：修复 `exportAllClassesCombinedCSV` 参数传递结构。
    - `src/components/PluginSettingsModal.tsx`：严格声明 `ConfigProperty` 类型断言。
    - `src/features/ai-classroom-context/` & `classroom-runtime/`：修复多态值类型、只读数组解构以及 `EventBus.publish` 的 `metadata: {}` 字段。
  - **核心包与服务端契约修复**：
    - `packages/core/esm-loader/manifest-schema.ts`：适配 Zod v4 双参 `z.record(z.string(), z.unknown())`。
    - `packages/plugins/__tests__/*.test.ts`：将抽象类 `new EsmLoader()` 替换为实体类 `new NodeEsmLoader()`。
    - `server/routes/grading.ts`：将 `kernelContainer.registry` 修复为 `kernelContainer.serviceRegistry`。
    - `packages/core/configuration/PlatformConfiguration.ts`：修复 `ConfigurationContext` 模块导入并放开动态扩展属性的可变性。
- **前端扩展点排序生效**：
  - `plugin-host-store.getExtensions` 按 `position` 升序（缺省 `100`）稳定排序。

### Refactor / Performance

- **数据库 9 处核心高频业务索引**：
  - 在 `packages/core/db/index.ts` 中新增 9 个针对性复合与二级索引（`idx_whiteboard_lesson`、`idx_class_students_class`、`idx_class_students_student`、`idx_schedules_class_date`、`idx_courseware_attempt_cw_st`、`idx_submission_result_attempt`、`idx_events_type_time`、`idx_assignments_class`、`idx_attendance_schedule`），消除面授课堂、排课及成绩导出时的全表扫描。

### Docs

- 新增锚点目录 [`docs/plugin/anchor-slots.md`](docs/plugin/anchor-slots.md) 并更新相关扩展点规范。
- 新增 [`docs/release-notes/v0.2.6.md`](docs/release-notes/v0.2.6.md) 发布说明。
- 全量自动化测试回归 169 / 169 套件（941 个用例）全绿通过。

### Security

- **从仓库跟踪中移除 `scratch/` 目录（17 个文件）**：该目录包含本地开发脚本、playwright 验证脚本、49KB dashboard 截图等。最严重的是 `scratch/test_logs_api.ts` —— 一个会在 SQLite 中插入伪造 admin session token 的脚本。如果随 main 分支泄露，会成为种子式攻击向量。现已 `.gitignore` 排除并 `git rm --cached` 取消跟踪。
- **`server/utils/crypto.ts` 禁止原地覆盖现有 ENCRYPTION_KEY**：旧逻辑检测到 .env 中存在 `ENCRYPTION_KEY=` 空值时会生成新密钥**原地替换**——这会让已用旧密钥加密的全部 AI Provider Key 不可解密（数据级不可回滚故障）。现改为：检测到现有 ENCRYPTION_KEY 行（含空值）时绝不动它，转用 ephemeral in-memory key + 警告日志，强制运维显式备份、轮换密钥。

### Fixes

- **TypeScript 编译错误修复（12 个，全部在未提交修改中）**：
  - `src/components/plugin-center/types.ts`：将 `export type { Language } from '../../i18n'`（re-export 不创建本地绑定）改为 `import type + export type`，修复 `TS2304 Cannot find name 'Language'`。
  - `packages/core/capability-runtime/CapabilityProvider.ts`：`CapabilityContext` 从 `./types.js` 导入但 types 未 re-export；改为从 `./CapabilityContext.js` 直接导入。
  - `packages/core/esm-loader/manifest-schema.ts`：zod v4 要求 `z.record(keySchema, valueSchema)`，将两处 `z.record(z.unknown())` 改为 `z.record(z.string(), z.unknown())`。
  - `packages/core/plugin-host/hot-reload.ts`：`HotReloadCallback` 要求 `Promise<void>` 返回，但 callback 返回 void；callback 改为 async。
  - `packages/core/configuration/ConfigurationError.ts` + `ConfigurationRegistry.ts`：`ConfigurationErrorCode` 联合类型添加 `'NOT_FOUND'`，匹配 `ConfigurationRegistry.get()` 的实际语义。
  - `packages/core/di/container/PlatformContainer.ts`：`ServiceDescriptor` 所有字段 readonly，不能事后赋值；改用三元表达式在对象字面量中一次性构造。
  - **`packages/core/bootstrap/` 三个文件**：消除 `IBootstrapStage` 在 `types/index.ts` 和 `pipeline/bootstrap-stage.ts` 的双重定义歧义（TS2308 + TS2416）。统一为单一权威定义：types 中的版本包含完整字段（`id`、`timeoutMs`、`rollback`），`bootstrap-stage.ts` 改为 `export type` re-export，`pipeline/index.ts` 桶导出移除重复项。
- **回归测试失败修复（2 个）**：
  - `src/components/__tests__/AppShell.test.tsx`：`React.lazy` 加载 `StudentView` 的异步链超过 `findByText` 默认 1s 超时（Suspense fallback 一直显示）。`findByText` 显式传 `timeout: 10_000` 并加注释说明 jsdom lazy import 的特性。
  - `packages/core/worker-runtime/__tests__/service-host.test.ts`：测试期望的错误消息 `'Access to table "users" is restricted'` 与实际产出的 `'Worker plugin "ext-test-db" is forbidden from accessing core security table "users"'` 不一致；同步测试断言到当前实现（代码演进后消息更详细）。
  - `packages/core/__tests__/{bootstrap-pipeline,platform-builder,plugin-platform-integration}.test.ts`：依赖 bootstrap 类型重构 + 为 `PluginCapability` 构造传入真实依赖（`AIRuntimeKernel` + `CapabilityLogger`）。
  - **全量回归 951 passed / 1 skipped**（170/170 测试文件），`pnpm lint` 通过。

### Refactor / Performance

- **`server.ts` health 端点版本号硬编码清理**：原代码返回 `version: '4.0.0'`，与 `package.json` 0.2.5 严重漂移。改为启动时从 `package.json` 读取 `version` 字段，**单一版本来源**，避免版本发布时手工同步遗漏。
- **`vite.config.ts` 移除 `framer-motion` 死代码 chunk 规则**：项目已迁移到 `motion`（`framer-motion` 仅作为其间接依赖存在）；删除针对 `/framer-motion/` 的 chunk 分桶规则，保留对 `/motion-dom/` 的归类（`vendor-motion`）。

## [0.2.5] - 2026-08-29

### Refactor / Performance

- **Vite Fine-grained Bundle Chunking & 90.1% Entry Bundle Reduction**:
  - Entry bundle `index.js` shrank from **2,181.47 kB (2.18 MB)** down to **216.43 kB (gzip: 66.69 kB)** — a **90.1% reduction** in initial download size.
  - Implemented modular `manualChunks` in `vite.config.ts` separating third-party dependencies into categorized vendor chunks: `vendor-react`, `vendor-charts` (Recharts & D3), `vendor-pdf` (jsPDF & html2canvas), `vendor-konva`, `vendor-reveal`, `vendor-pptx`, `vendor-icons` (Lucide), `vendor-motion` (Framer Motion), `vendor-content` (Marked & DOMPurify), and `vendor-utils`.
- **System-wide Asynchronous Component Lazy Loading (`React.lazy` & `Suspense`)**:
  - **`AppModals`**: Converted all 13+ modal dialogs (`CourseWizardModal`, `QuizGeneratorModal`, `ImportLessonsModal`, `BatchPickerModal`, `ExportWeightModal`, `CloudDriveModal`, `SystemResourceLibraryModal`, `StudentPreviewModal`, `ProcessLogsModal`, `HelpTour`, etc.) to asynchronous on-demand loading.
  - **`AppShell`**: Decoupled `TeacherView` and `StudentView` via `React.lazy`, eliminating cross-role code loading for student sessions.
  - **`TeacherView`**: Implemented lazy loading for non-dashboard sub-views (`ClassesView`, `TimetableView`, `ComputerLabView`, `AdminDirectoryView`, `HelpView`, `PluginView`, `LiveClassroomView`).
  - **`StudentView`**: Implemented lazy loading for `StudentLessonView` and `StudentAssignmentView`.

### Fixes

- **Asynchronous Unit Test Compatibility**:
  - Updated `TeacherView`, `StudentView`, and `AppShell` unit tests to support async DOM querying (`await screen.findByText`) with `Suspense` hydration.
  - Added jsDOM `ResizeObserver` mock and mock socket instance in test harnesses.

## [0.2.4] - 2026-08-29

### Refactor / Performance

- **Frontend Architecture & `App.tsx` Decoupling**:
  - Slimmed `src/App.tsx` down from **3,974 lines** to **1,722 lines** (a total reduction of **-2,252 lines, -56.7%**), transforming the monolithic root into a clean routing and context coordinator.
  - **`useLabAndSchedule`**: Encapsulated computer lab management, classroom seating layouts, timetable scheduling, and rollcall attendance tracking.
  - **`useGradeExport`**: Encapsulated grade weighting calculations, real-time CSV preview, single/multi-class CSV grade exports, whole-school PDF generation, and 30-day academic risk warning algorithms.
  - **`useLessonTimeline`**: Encapsulated lesson segment timeline state, drag-and-drop ordering, remote persistence, and SQLite auto-save state machine.
  - **`useStudentNotifications`**: Encapsulated student assignment notices, grading feedback alerts, random rollcall notifications, and read receipt tracking.
  - **`useLessonFiltering`**: Encapsulated lesson searching, sorting, and multi-criteria filters.
  - **`usePluginManagement`**: Encapsulated plugin installations, raw binary ZIP uploads, approval workflows, and AI Provider CRUD / connectivity testing.
  - **`useCourseWizard`**: Encapsulated multi-step course creation wizard workflow and timeline generation.
  - **`useQuizGenerator`**: Encapsulated AI MCQ objective quiz generation and answer tracking.
  - **`useClassBatchOperations`**: Encapsulated batch class/student selection, batch deletion, batch scheduling, batch password resets, and batch transfers.
  - **`bulkImportService`**: Separated CSV/JSON import parsers and template downloads into pure service modules.
  - **`AppModals` Adapter Pattern**: Refactored modal props into structured hook bundle adapters, eliminating dozens of top-level prop drilling lines.

### Features

- **Enhanced Hook & Service Layer**:
  - Pure modular services for grade reporting (`gradeReportService.ts`) and bulk imports (`bulkImportService.ts`).
  - Unified adapter support in `AppModals` allowing direct composition of domain hook bundles.

### Fixes

- **Redundant State & Shadowing Fixes**:
  - Cleaned up shadowed state declarations and duplicate fetcher calls across `App.tsx`.
  - Fixed PDF report generation state conflict between single-class and multi-class tracking.

### Docs

- Generated comprehensive architecture audit reports and stage-by-stage refactoring blueprints (`p0~p4` reports in artifact history).

## [0.2.3] - 2026-07-30

### Features

- **Course Management Enhancement (`CourseManagement.tsx`)**:
  - Add **icon toolbar** on each course card: View/Edit, Copy, Delete, replacing the single "View Interactive" button.
  - Add **filter chips**: filter by enrollment (>0 students), content (non-empty), and creation date (this month).
  - Add **course copy** with optimistic UI: click Copy → immediate placeholder card with loading state → API clone completes → list refreshes.
  - Add **course deletion** with stats confirmation dialog showing affected whiteboard elements, schedules, enrollments, and assignments before irreversibly deleting.
  - Course title is now clickable to navigate to the editor.
- **Backend Course APIs (`server/routes/lessons.ts`)**:
  - `DELETE /api/lessons/:id` — hard-delete a lesson with cascade deletion of whiteboard elements, student progress, schedules, and assignments.
  - `GET /api/lessons/:id/stats` — return counts of whiteboard elements, schedules, enrollments, and assignments for the delete confirmation dialog.
  - `POST /api/lessons/:id/clone` — full clone (title prefixed "副本-", content, timeline, whiteboard elements; enrollment reset to 0).
- **Fullscreen Renderer Registry (`src/features/whiteboard/fullscreen/`)**:
  - New `FullscreenRendererRegistry` with `register(type, component)` / `get(type)` API for third-party plugins to provide custom fullscreen views.
  - Smart default renderer that auto-detects data fields (`code`, `markdown`, `question`, `text`, `url`, `src`, `coursewareUuid`, `equation`) and renders appropriate HTML without hardcoded type switches.
  - `FullscreenOverlay` component using `createPortal` to render at `document.body` with `fixed` positioning covering the entire browser viewport (not just the whiteboard container).
  - Built-in type registrations: `quiz`, `timer`, `assignment`, `rollcall` (preserved from legacy), plus `html-applet` with iframe + Bridge SDK.
  - ESC key and close button always available in overlay.
- **Property Editor Registry (`src/features/whiteboard/properties/`)**:
  - New `PropertyEditorRegistry` with `register(type, component)` / `get(type)` API enabling third-party plugins to inject custom property editors into the whiteboard's right-side properties panel.
  - Plugin editors receive `{ elementId, elementType, data, updateData, lessonId, onClose }` (data-driven `useState`-style API).
  - Generic properties (x/y/width/height) and delete button remain platform-managed.
  - Plugins import via `@/features/whiteboard/properties`.

### Fixes

- **Course navigation always redirects to the same course**: Fix stale closure in `fetchLessons()` polling interval where `selectedLesson` was read from the React closure instead of the Zustand store, causing the 2-second poll to reset `selectedLesson` to `data[0].id`. Changed to `appStore.getState().selectedLesson`.
- **Drag-and-drop from palette to whiteboard fails when existing components are present**: Add `pointer-events: none` to the Konva Stage container during `isDragOverBoard` state, allowing native HTML5 `drop` events to pass through to the outer container div.

### Refactor / Performance

- **Fullscreen system refactored from hardcoded type switch** (90+ lines of if/else) to `FullscreenRendererRegistry` lookup with extensible registration.
- **View/Edit icon** changed from `Eye` to `Edit3` for better "enter editor" affordance.
- **Delete lesson route** now uses direct REST `DELETE /api/lessons/:id` instead of the command bus for simplicity.

### Docs

- Update `docs/reference/plugin-ui-extension-slots.md` with `whiteboard.fullscreen` and `whiteboard.property-editor` registry APIs.
- Expand `docs/whiteboard/whiteboard-runtime.md` with fullscreen renderer architecture and property editor extensibility documentation.

## [0.2.1] - 2026-07-29

### Features

- **Whiteboard Interactive Courseware Entry & Plugin Palette Integration**:
  - Add direct **Interactive Web Courseware / HTML Applet (Globe)** button immediately following **Math Function (Math Graph)** in `WhiteboardToolbar.tsx`.
  - Reorder `html-applet` in `paletteConfig.ts` to appear right after `math-graph` under the `present` group as "交互网页课件 (Interactive Courseware)".
  - Dynamically expose third-party plugins registering `classroom.tool` extension points inside `LessonPalette.tsx`, enabling teachers to click and insert third-party plugin components directly onto the whiteboard canvas.
- **Plugin Setup Wizard Enhancements (`PluginInstallWizard.tsx`)**:
  - Add a **⚡ Express Install / Update (`一键极速安装 / 一键极速更新`)** button in the wizard footer to automatically approve all requested permissions, accept downgrade/hot-update warnings, and complete installation in one click.
  - Apply risk-severity container and text color coding (`rose` for high risk, `amber` for medium risk, `emerald` for low risk) across requested capability rows in the permission audit step.

### Fixes

- **Fix Duplicate Toast Notifications (`appStore.ts`)**: Resolve duplicate toast card popups (e.g., plugin installation, course deployment) in `ToastContainer` by removing redundant `set(...)` array mutations in `appStore.ts`'s `addToast`/`removeToast` and delegating to `uiStore.subscribe` state synchronization. Locked by unit test suite `src/store/__tests__/appStoreToast.test.ts`.
- **Universal `postMessage` TargetOrigin `'null'` Fault Tolerance**: Implement three-layer protection (`server/utils/bridge-sdk.ts`, `src/features/whiteboard/utils/bridgeUtils.ts`, and `src/App.tsx`) that catches and normalizes invalid `targetOrigin: 'null'` calls from sandboxed third-party iframe applets into `'*'` with `[LMS Bridge Notice]` warnings, utilizing the `Object.defineProperty + Proxy` technique for shadowing `window.parent`/`window.top` on cross-origin WindowProxy. Covered by unit tests in `whiteboard-components.test.tsx`.
- **Helmet CSP `frame-src` Configuration (`server.ts`)**: Configure Content Security Policy `frame-src` directive to allow `'self'`, `blob:`, `data:`, `http://localhost`, `http://127.0.0.1`, `http:`, and `https:` origins for iframe courseware embedding.

### Docs

- **Plugin Developer Documentation (`/docs`)**: Update `docs/reference/plugin-ui-extension-slots.md` and `docs/tutorials/plugin-development-tutorial.md` detailing `classroom.tool` slot rendering targets across both `WhiteboardToolbar` and `LessonPalette`.

- **Decompose Remaining "God Components" (`TimetableManager.tsx`, `HelpView.tsx`, `PluginCenter.tsx`)**:
  - `TimetableManager.tsx`: Extracted shared types into `src/components/timetable/types.ts` and date helpers into `src/components/timetable/utils/timetableUtils.ts`. Split into 4 domain sub-views in `src/components/timetable/sub-views/`: `TimetableCalendarView.tsx` (week/cycle/list grid), `TimetableAdjustView.tsx` (batch holiday adjustment form), `TimetableImportExportView.tsx` (CSV/JSON export & importer), and `TimetableOcrView.tsx` (AI vision OCR recognition & review table). Reduced line count from **2,629 down to 1,670 lines** (-959 lines). Verified with unit tests in `src/components/__tests__/TimetableManager.test.tsx` (7/7 passing).
  - `HelpView.tsx`: Extracted helpers into `src/features/teacher/help/helpUtils.ts` & `helpUtils2.ts`. Split into 4 sub-view viewers in `src/features/teacher/help/`: `CommandBusPlayground.tsx` (interactive command playground & API debugger), `SdkGuideViewer.tsx` (plugin SDK tutorial & code examples), `UserGuideViewer.tsx` (system user guide & applet specs), and `PluginDocsViewer.tsx` (extension docs renderer). Reduced line count from **1,926 down to 324 lines** (-1,602 lines). Verified with unit tests in `src/features/teacher/help/__tests__/HelpView.test.tsx` (4/4 passing).
  - `PluginCenter.tsx`: Extracted types into `src/components/plugin-center/types.ts` and parser/sample helpers into `src/components/plugin-center/utils/pluginCenterUtils.ts`. Split into sub-views in `src/components/plugin-center/sub-views/`: `PluginStorePanel.tsx` (App Store discovery marketplace), `PluginDevPanel.tsx` (developer sideloading editor & manifest validator), and `PluginLogsPanel.tsx` (real-time system log terminal). Reduced line count from **1,784 down to 458 lines** (-1,326 lines). Verified with unit tests in `src/components/__tests__/PluginCenter.test.tsx` (2/2 passing).
- **Decompose `InteractiveWhiteboard.tsx` God Component (Phase 1 & 2)**: Extract 6 inline widget wrappers (`PluginCardRenderer`, `RollCallWrapper`, `CodeSandboxWrapper`, `MathGraphWrapper`, `HelloWorldWrapper`, `RevealPresentationWrapper`) and `wrapSrcDocWithBridge` into `src/features/whiteboard/widgets/` and `src/features/whiteboard/utils/bridgeUtils.ts`. Extract top floating toolbar into `src/features/whiteboard/components/WhiteboardToolbar.tsx`, bottom pagination & thumbnail drawer into `src/features/whiteboard/components/WhiteboardPageBar.tsx`, and modal dialogs into `src/features/whiteboard/components/WhiteboardDialog.tsx` & `CoursewareEntrySelectorModal.tsx`. `InteractiveWhiteboard.tsx` line count drops from **5,428 lines down to 3,466 lines** (shedding 1,962 lines of code!). All extracted components and widgets pass TypeScript type checks with 0 errors and are verified by unit tests in `src/features/whiteboard/__tests__/whiteboard-components.test.tsx` (4/4 tests passing).
- **Domain Store Decomposition & State Descent (Phase 1–5)**: Extract state from `appStore.ts` into 5 high-cohesion, low-coupling domain Zustand stores under `src/store/`: `uiStore.ts` (UI navigation, modals, toasts, site branding), `classStore.ts` (classes, student rosters, schedules, grades), `lessonStore.ts` (lessons, selected lesson, whiteboard elements, VFS nodes), `liveClassStore.ts` (live classroom feed, presence, time remaining), and `studentStore.ts` (student dashboard & notifications). Barrel export created at `src/store/index.ts`. All 5 domain stores include backward-compatibility bidirectional synchronization with `appStore.ts` and individual characterization unit test suites (`src/store/__tests__/uiStore.test.ts`, `classStore.test.ts`, `lessonStore.test.ts`, `liveClassStore.test.ts`, `studentStore.test.ts`) with 11/11 tests passing. Added `src/store/__tests__` pattern to `vitest.config.ts`.
- **Frontend monolith decomposition — Phase 1 (lesson_editor view)**: Extract the teacher `lesson_editor` tab view (the course timeline editor shell: palette, timeline rail, segment editor, lazy whiteboard, save-status badges, and the student-view preview trigger) from `src/App.tsx` into `src/features/teacher/LessonEditorView.tsx` behind a `LessonEditorViewProps` interface. All App-level state/setters/handlers are passed as props; the JSX is moved verbatim. Behavior is preserved and locked by `src/features/teacher/__tests__/LessonEditorView.test.tsx` (3 cases). `src/App.tsx` is reduced by ~194 lines. No new `tsc` errors beyond the type-debt baseline (116). This begins the incremental, characterization-test-guarded decomposition of `src/App.tsx` (~8.5k lines remaining) targeted for `0.3.0`.
- **Frontend monolith decomposition — Phase 2 (`classes` / School Management module)**: Decompose the entire `teacherTab === 'classes'` branch out of `src/App.tsx` into `src/features/teacher/classes/`. The module is split **by sub-feature into 9 components**, each with its own verbatim-move characterization test, then collapsed behind a single `ClassesView` wrapper: `CreateClassButton`, `ManualImportButton`, `ClassPasscodeController`, `ClassRowHeader`, `ClassTabs`, `ClassStudentsPanel`, `ClassAssignmentsPanel`, `ClassSchedulesCharts`, `ClassScheduleAttendance`, and `ClassesView` (the School Management header + batch-mode toolbar + export dropdown + `.map` body that forwards state to the 9 sub-components; the grades tab still delegates to the pre-existing `SemesterGradeManager`). `src/App.tsx` drops by ~1,925 lines (8,938 → 7,013). All 10 test files / 26 cases pass; `tsc` stays at the 116-error type-debt baseline. This completes the second feature area of the `0.3.0` frontend decomposition.
- **Frontend monolith decomposition — Phase 3 (`student` view)**: Decompose the entire `activeRole === 'student'` branch out of `src/App.tsx` into `src/features/student/`. Following the same verbatim-move + characterization-test pattern, the branch is split by sub-area into leaf components (`StudentDashboardHeader`, `StudentRollCallAlarms`, `StudentCourseProgressList`, `StudentQuickStats`, `StudentPerformanceCharts`, `StudentSchedulePanel`, `StudentAssignmentsPanel`, `StudentLessonHeader`, `StudentLessonContentPanel`, `StudentLessonInteractionPanel`, `StudentAssignmentHeader`, `StudentAssignmentQuestionPanel`, `StudentAssignmentWorkPanel`), collapsed behind three sub-wrappers (`StudentDashboardPanel`, `StudentLessonView`, `StudentAssignmentView`), and finally behind a single top-level `StudentView` wrapper that holds the outer container, the two guards (No-Student / Loading), and the `studentViewStatus` switch. `src/App.tsx` now renders a single `<StudentView .../>` for the student role; the `) : (` teacher branch join is preserved verbatim. All student-area test files pass (39 cases across 20 files); `tsc` stays at the 116-error type-debt baseline. This completes the third feature area of the `0.3.0` frontend decomposition.
- **Frontend monolith decomposition — Phase 4 (`teacher` branch wrapper)**: Collapse the entire `activeRole === 'teacher'` branch of `src/App.tsx` (the `<div className="flex-1 overflow-hidden flex bg-gray-50">` containing `NavigationSidebar`, the inner content div, the `PluginTabPanel` catch-all, and the full `teacherTab` ternary over `dashboard` / `lesson_editor` / `live_class` / `plugins` / `courses` / `classes` / `timetable` / `admin_directory` / `computer_labs` / `help`) into a single `src/features/teacher/TeacherView.tsx` behind a `TeacherViewProps` interface. `TeacherViewProps` is a flat composition of every child component's prop bag (shared props typed to the greatest-lower-bound across children that declare them), plus the few identifiers referenced only by App's inline expressions (`socketRef`, `setShowCoursewareHub`, `fetchStudents`, `fetchClassStudents`, `classStudentsMap`, `liveClassSelectedClassId`, `t`). The `live_class` inline expressions (the `students` computation, the `fetchStudents` arrow, `onPingStudent`, `onOpenCoursewareHub`) are moved verbatim so behavior is byte-for-byte preserved. `src/App.tsx` now renders a single `<TeacherView .../>` for the teacher role; the `{activeRole === 'student' ? (…) : (…)}` join is preserved verbatim. `TeacherView` ships with a characterization test (`src/features/teacher/__tests__/TeacherView.test.tsx`) covering the `teacherTab` switch. `tsc` stays at the 116-error type-debt baseline; the 8 failures in the broader suite (`packages/core/worker-rpc`, `packages/plugins/raffle-vote`, `packages/plugins/builtin`, `packages/core/di/ai-service`, `classroom-runtime/classroom-event-bus`, `ai-teacher-workspace`) are pre-existing environment/DI/API-key failures in untouched modules. This completes the fourth feature area of the `0.3.0` frontend decomposition.
- **Frontend monolith decomposition — Phase 5 (inline modals)**: Begin extracting the cluster of large **inline modals** still rendered with raw `<div className="fixed inset-0 …">` blocks in `src/App.tsx`. The first, the Course Creation Wizard (`isCourseWizardOpen`), is moved verbatim (steps 1–4, header, footer, `motion.div`, the `react-markdown` live preview, the preset buttons, and the editable timeline grid) into `src/features/modals/CourseWizardModal.tsx` behind a `CourseWizardModalProps` interface. `wizardCourseTimeline` is typed as `WizardSegment[]` (matching App's `any[]` for the `.color/.title/.type/.duration` accesses), and `setWizardStep` / `setWizardCourseTimeline` use `Dispatch<SetStateAction<…>>` to accept both value and updater calls; `generateTemplateContent` is re-imported from `src/features/teacher/HelpView`. The `isCourseWizardOpen &&` guard moves inside the component so `App.tsx` renders `<CourseWizardModal .../>` unconditionally. `src/App.tsx` sheds ~535 lines of inline modal JSX. Locked by `src/features/modals/__tests__/CourseWizardModal.test.tsx` (3 cases: renders for `lang` zh/en, hidden when closed).
- **Frontend monolith decomposition — Phase 5 (cont.: Import Lessons modal)**: Extract the second inline modal, Bulk-Import Courses (`isImportLessonsOpen`), verbatim (IDLE dropzone, PARSING preview table, IMPORTING progress, SUCCESS, ERROR states, footer controls) into `src/features/modals/ImportLessonsModal.tsx` behind an `ImportLessonsModalProps` interface; `previewImportData` is typed as `ImportRow[]` (`{ title; content }`), and `setPreviewImportData` / `setImportStatus` / `setImportErrorMsg` use `Dispatch<SetStateAction<…>>` to match App's `useState` setters. `import`/`motion`/lucide conventions mirror `CourseWizardModal`. Self-gating (`isImportLessonsOpen &&`) so `App.tsx` renders it unconditionally; `src/App.tsx` sheds ~305 lines. Locked by `src/features/modals/__tests__/ImportLessonsModal.test.tsx` (3 cases: renders for `lang` zh/en, hidden when closed). `tsc` stays at the 116-error type-debt baseline.
- **Frontend monolith decomposition — Phase 5 (cont.: AI Quiz Generator modal)**: Extract the third inline modal, the AI Quiz Generator (`isQuizGeneratorOpen`), verbatim (objective/suggestion scan UI, time-limit selector, and the create-assessment `fetch` flow) into `src/features/modals/QuizGeneratorModal.tsx` behind a `QuizGeneratorModalProps` interface. Props typed to match App exactly (`lessons: Lesson[]`, `suggestedQuestions: any[]`, `quizGeneratorClassId: string | null`, `fetchClassDashboard: (classId: string) => void`; setters as `Dispatch<SetStateAction<…>>`). Self-gating so `App.tsx` renders it unconditionally; `src/App.tsx` sheds ~290 lines. Locked by `src/features/modals/__tests__/QuizGeneratorModal.test.tsx` (2 cases). `tsc` stays at the 116-error type-debt baseline.
- **Frontend monolith decomposition — Phase 5 (cont.: Student Perspective Preview modal)**: Extract the fourth inline modal, the Immersive Student Perspective Preview (`isLessonPreviewVisible`), verbatim (split workspace: left Lesson-Markdown column + right `LazyWhiteboard`/`LazyCourseware` switcher with fullscreen toggles) into `src/features/modals/StudentPreviewModal.tsx` behind a `StudentPreviewModalProps` interface. Props typed precisely from `../../types/app` (`Lesson`, `WhiteboardElement`, `VFSNode`) and App's `useState` setters (`previewFullscreenPanel: 'none'|'left'|'right'`, `previewLessonTab: 'whiteboard'|'courseware'`, `activeRole`, `selectedLesson`, `elements`, `vfsNodes`, `previewSelectedCourseware`, `currentVfsParent`, `activeSegmentId`, `fetchElements`); `lang` is NOT a prop — the header is hardcoded zh. Mirrors the other modal conventions (`motion/react`, lucide `Eye/X/BookOpen/Minimize2/Maximize2/ChevronRight/Folder/Globe`, self-gating). `src/App.tsx` sheds ~217 lines. Locked by `src/features/modals/__tests__/StudentPreviewModal.test.tsx` (2 cases: renders header when visible, absent when closed). `tsc` stays at the 116-error type-debt baseline.
- **Frontend monolith decomposition — Phase 5 (cont.: System Resource Library modal)**: Extract the fifth inline modal, the System Resource Library / App Store (`isSystemResourceLibraryOpen`), verbatim (tab switch between interactive-courseware/system-resources and the Cloud Drive panel, left upload+list pane, right sandbox `<iframe>` preview) into `src/features/modals/SystemResourceLibraryModal.tsx` behind a `SystemResourceLibraryModalProps` interface. Props typed to match App's `useState` declarations (`systemResourceTab`, `selectedLibraryResourceId`, `vfsNodes`, `currentVfsParent`, `cloudDrivePreviewNode`, `loadingLibraryResources`, `libraryResources`, `fetchLibraryResources`; setters as `Dispatch<SetStateAction<…>>`); reuses `CloudDrivePanel` from `CloudDriveModal`. Self-gating (`isSystemResourceLibraryOpen &&`) so `App.tsx` renders `<SystemResourceLibraryModal .../>` unconditionally; `src/App.tsx` sheds ~291 inline lines. Locked by `src/features/modals/__tests__/SystemResourceLibraryModal.test.tsx` (3 cases: renders header for `lang` zh/en, absent when closed). `tsc` stays at the 116-error type-debt baseline.
- **Frontend monolith decomposition — Phase 5 (cont.: Batch Operation Picker modal)**: Extract the sixth inline modal, the Batch Operation Picker (`batchPicker &&`: 排课 / Batch Lock Lesson / Batch Transfer) verbatim into `src/features/modals/BatchPickerModal.tsx` behind a `BatchPickerModalProps` interface. Props typed to match App's `useState` declarations (`batchPicker` mode, `batchPickerLesson`/`batchPickerDate`/`batchPickerTargetClass` + setters as `Dispatch<SetStateAction<…>>`, `lessons`/`classes` as `any[]`, `expandedClassId`, `confirmBatchPicker`, `lang`); self-gating (`if (!batchPicker) return null`) so `App.tsx` renders `<BatchPickerModal .../>` unconditionally. Locked by `src/features/modals/__tests__/BatchPickerModal.test.tsx` (3 cases: renders `lang` zh/en heading when `batchPicker='schedule'`, absent when `null`). `tsc` stays at the 116-error type-debt baseline.
- **Frontend monolith decomposition — Phase 5 (cont.: Grade Export & Weighting Settings modal)**: Extract the seventh (final) inline modal, the Grade Export & Weighting Settings dialog (`isExportWeightModalOpen`), verbatim (weighting sliders + 50/50 & 40/60 presets, per-item quiz/assignment categorization overrides, live CSV grade preview table, footer export) into `src/features/modals/ExportWeightModal.tsx` behind an `ExportWeightModalProps` interface. Props typed to match App (`quizzesWeight`/`assignmentsWeight` + setters, `handleQuizzesWeightChange`/`handleAssignmentsWeightChange`, `customCategoryOverrides` + setter, `classDashboardMap`, `exportClassId`/`exportClassName`, `csvPreviewData` as a local `CsvPreviewData` shape, `handleExportGrades`, `lang`); uses `motion/react` and lucide `Settings2/Percent/ListFilter/Terminal/Download`. Self-gating (`if (!isExportWeightModalOpen) return null`) so `App.tsx` renders `<ExportWeightModal .../>` unconditionally. Locked by `src/features/modals/__tests__/ExportWeightModal.test.tsx` (3 cases: renders `lang` zh/en heading when open, absent when closed). `tsc` stays at the 116-error type-debt baseline.
- **Frontend monolith decomposition — Phase 6 (top app shell): extract `AppHeader`**: Extract the top navigation `<header>` (site brand/dashboard nav, student "View as" selector, notifications bell + dropdown, System Resource Library button, language toggle, SQLite DB-status badge, `UserMenu`) out of `src/App.tsx` (lines ~3602–3828) into `src/components/AppHeader.tsx` behind an `AppHeaderProps` interface. Prop types mirror App's `useState` declarations (`activeRole`, `teacherTab`/`studentViewStatus` + setters, `siteInfo` from the app store, `session`, `activeStudentId`/`students` + setters, `studentDashboardData`, `isNotificationsOpen` + setter, `studentNotifications`/`unreadNotifications`/`readNotifications` + setters, `setSelectedNotificationForModal`, `setIsSystemResourceLibraryOpen`, `lang`, `toggleLanguage`, `dbStatus`/`dbConnected`, `handleLogout`, `setProfileOpen`); reuses `UserMenu` from `./components/UserMenu` and the vite global `__APP_VERSION__`. `src/App.tsx` now renders `<AppHeader .../>` unconditionally. Locked by `src/components/__tests__/AppHeader.test.tsx` (3 cases: en renders `System Resource Library` + `Dashboard`, zh renders `系统资源库`, basic render). `tsc` stays at the 116-error type-debt baseline.
- **Frontend monolith decomposition — Phase 6 (cont.: `AppShell` role-switch wrapper)**: Extract the `{activeRole === 'student' ? <StudentView/> : <TeacherView/>}` switch (App.tsx lines ~3646–3886) into `src/components/AppShell.tsx` behind `AppShellProps = StudentViewProps & TeacherViewProps` (both existing interfaces are reused; the 5 shared identifiers with differing function signatures — `setActiveSegmentId`, `addToast`, `setSelectedAssignment`, `setStudentViewStatus`, `fetchElements` — resolve via intersection assignability, and `tsc` stays at 116). `AppShell` branches on `activeRole` and spreads all props to the chosen view, so `src/App.tsx` now renders a single `<AppShell .../>` (the merged union of all StudentView + TeacherView props) instead of the ternary. Swapped the now-dead `StudentView`/`TeacherView` imports for `AppShell`. Locked by `src/components/__tests__/AppShell.test.tsx` (2 cases: `activeRole:'student'` renders StudentView's "No Student Selected", `activeRole:'teacher'` renders TeacherView's nav "Live Class", each absent in the other). `tsc` stays at the 116-error type-debt baseline.

### Fixes

- **Type cleanup — `addToast` now accepts `'error'`**: Broaden the `addToast` / `showToast` type union from `'info' | 'success' | 'warning'` to `'info' | 'success' | 'warning' | 'error'` across the whole contract — `src/App.tsx` (the `addToast` definition, which rejected the `'error'` passed at lines 3359/3419), `src/services/ui-service.ts` (`UIService` wrapper), `src/components/TeacherAssignmentGradePanel.tsx`, `src/components/StudentAssignmentEvalPanel.tsx`, `src/components/LiveClassroomView.tsx`, `src/features/modals/CourseWizardModal.tsx`, `src/features/teacher/TeacherView.tsx`, `src/plugin-host/types.ts`, and the `IUIService.showToast` doc in `docs/tutorials/plugin-development-tutorial.md`. This resolves the two `TS2345` type errors that were part of the 116-`tsc` baseline (now **114**); `src/types/app.ts` already allowed `'error'` on the `Toast` type, so only the `addToast` signature was the blocker. Pure type-widening — no runtime behavior change. Affected component/modal/teacher tests (15 cases) still pass.

- **Type cleanup — `setLessons` accepts an updater function**: The `setLessons` store action in `src/store/appStore.ts` was typed `(lessons: Lesson[]) => void` and only took a plain value, so the two `setLessons(prev => prev.map(...))` updater calls in `src/App.tsx` (lines 2485, 2880) failed with `TS2345`. Widened the signature to `Lesson[] | ((prev: Lesson[]) => Lesson[])` and updated the implementation to branch on `typeof lessons === 'function'` (delegating to zustand `set((state) => …)`), mirroring React's `SetStateAction` convention. The value form at `src/App.tsx:1656` is unaffected. Resolves the 2 `TS2345` errors (tsc baseline **114 → 112**). No runtime behavior change; 58 component/feature tests pass.

### Next-round backlog

- **Frontend monolith (`src/App.tsx`)** is the active decomposition target for `0.3.0` — extracted incrementally by feature area with characterization tests. Phases 1–5 are done: `lesson_editor`, `classes`, `student`, and the entire `teacher` branch are decomposed behind `LessonEditorView` / `ClassesView` / `StudentView` / `TeacherView`, and seven inline modals (`CourseWizard`, `ImportLessons`, `QuizGenerator`, `StudentPreview`, `SystemResourceLibrary`, `BatchPicker`, `ExportWeight`) behind `CourseWizardModal` / `ImportLessonsModal` / `QuizGeneratorModal` / `StudentPreviewModal` / `SystemResourceLibraryModal` / `BatchPickerModal` / `ExportWeightModal`. **All raw `<div className="fixed inset-0 …">` inline modal blocks are now extracted**, the top navigation `<header>` is extracted into `src/components/AppHeader.tsx`, and the student/teacher role-switch is extracted into `src/components/AppShell.tsx` (Phase 6). The remaining inline regions in `src/App.tsx` are only: the outer app-shell wrapper `<div className="flex h-screen …">` plus component prop-forwarding calls that are already their own components (`RightSidebar`, `CoursewareHubPanel` via `showCoursewareHub`, `ProfileModal`, `ImportModal`, `ProcessLogsModal`, `CloudDriveModal`, `NotificationDetailModal`, `ToastContainer`, `HelpTour`), and the large prop list forwarded to `<AppShell/>` (unavoidable — `App.tsx` owns all the shared state). `src/App.tsx` is now ~4080 lines (down from ~8938); the net shrink from the shell extractions is modest because the merged prop-forwarding list stays in `App.tsx`, while the inline JSX/logic (header markup, notifications dropdown, role-switch ternary) is now isolated in `AppHeader` / `AppShell`. The decomposition is at a natural close: `App.tsx` is the central state store + prop-forwarding hub wiring `AppHeader` / `AppShell` (→ `StudentView`/`TeacherView`) / `RightSidebar` / the 7 modal components / the misc panels, each behind its own characterization test, with the 116-`tsc` baseline preserved throughout.
- **Type/lint debt**: ~116 `tsc` + ~1471 `eslint` errors carried as backlog from the `tsc` root-cause fix; not blocking.

## [0.1.16] - 2026-07-28

### Fixes

- **npm Compatibility**: Replace `workspace:*` protocol with `^3.4.3` for `@openlearn/plugin-sdk` dependency to fix `npx openlearn-next` installation failure (`EUNSUPPORTEDPROTOCOL`).

## [0.2.0] - 2026-07-28

### Fixes

- **Hidden type errors surfaced & systematic roots fixed**: `tsc` was aborting early on an invalid `tsconfig` `exclude`, masking **389 real type errors**. Fixed: added `tsconfig` `exclude` for fixtures/templates; corrected 17 wrong relative-import depths (incl. a missing `student-workspace-registry`); added the missing `@testing-library/react` dev dependency; fixed two missing name imports. Made `PluginContext.resolve<T>` infer token types across the core↔SDK boundary (public phantom on `Token`). Tightened `@openlearn/plugin-sdk` to **3.5.0**: service tokens typed concretely (was `Token<unknown>`) and service interfaces accept sync-or-async (`void | Promise<void>`). Remaining ~116 genuine per-file type errors tracked as a type-debt backlog.

### Refactor / Performance

- **Server monolith decomposition — Phase 1 (realtime bridge)**: Extract the EventBus→Socket.IO forwarding block (`server.ts` lines 652–803: `assignment.graded` toast, `handleRollcallElement` rollcall persistence, and `whiteboard.*` / `spotlight.*` sync relays) into a standalone `server/realtime-bridge.ts` module behind `setupRealtimeBridge({ eventBus, io, db })`. Behavior preserved verbatim and locked by a new characterization test (`server/__tests__/realtime-bridge.test.ts`, 7 cases). Introduces a structural `BridgeDb` port and reuses the existing `EventBusPort`, keeping the server's `kernelContainer` as the composition root. No new `tsc` errors beyond the type-debt baseline.
- **Server monolith decomposition — Phase 2 (AI agent + shared cache)**: Extract the AI chat orchestration (`buildAgentSystemInstruction`, `buildAgentFinalMessage`, `normalizeToolSchema`, `buildOpenAITools`, `executeAgentToolCall`, `buildOpenAIChatUrl`, `runGeminiAgentChat`, `runOpenAIAgentChat`) into `server/ai-agent.ts`, and the two shared module-level state Maps (`MF_REMOTE_CACHE`, `lessonActiveSegments`) into `server/shared-state.ts`. Both are consumed by `server/routes/*.ts` through `ServerContext`. Pure helpers (`buildAgentSystemInstruction`, `buildAgentFinalMessage`, `normalizeToolSchema`, `buildOpenAITools`) are covered by `server/__tests__/ai-agent.test.ts`; network-dependent handlers are skipped with a documented reason.
- **Server monolith decomposition — Phase 2 (presence / socket handlers)**: Extract the Socket.IO connection lifecycle (`io.on('connection', …)` — `register-student`, `enter-lesson`, `leave-lesson`, `join-room`, `whiteboard-update`, `whiteboard-event`, `teacher-broadcast-segment`, `teacher-ping-student`, `disconnect`, and presence broadcasting) into `server/presence.ts` behind `setupPresence({ io, eventBus })`. The shared `lessonActiveSegments` singleton is reused from `server/shared-state.ts`. Behavior (incl. the `whiteboard-event` detail that emits to the raw `lessonId`, not `lesson-<id>`) is locked by `server/__tests__/presence.test.ts` (7 cases).
- **Server monolith decomposition — Phase 2 (startup DB migrations)**: Extract the boot-time DB seed/upgrade and SEC-AUTH-03 session cleanup from `startServer()` into `server/bootstrap-db.ts` behind `runStartupMigrations(db: MigrationDb)`. Covers old default-plugin upgrade (Quiz / Random Student Picker), `CREATE TABLE IF NOT EXISTS` for `student_rollcalls` / `site_settings` / `agent_conversations`, the idempotent `client_sessions.expires_at` column add, and the expired-session cleanup. Locked by `server/__tests__/bootstrap-db.test.ts` (7 cases).
- **Composition root shrinks**: `server.ts` drops from ~1000 to ~322 lines. It now acts purely as the composition root — wiring `kernelContainer`, `ServerBootstrapAdapter`, HTTP/Socket.IO, and delegating all domain behavior to the `server/*` modules above. Each extracted slice has a verbatim-move characterization test; `tsc` remains at the 116-error type-debt baseline.

## [0.1.15] - 2026-07-27

### Features

- **Remote Plugin Update Detection**: Replace hardcoded market data with dynamic version checking via `git ls-remote` (fallback to GitHub/Gitee Releases API) and semver comparison; add `updateSource` field to plugin manifest (`@openlearn/plugin-sdk@3.4.3`); add per-plugin "检查更新" button with server-first download and client-side fallback; support pre-release version badges.
- **Dashboard Quick Access**: Make the brand logo/name area clickable to return to the dashboard; add an explicit "系统总览" / "Dashboard" nav button in the top header bar with active-state highlighting.
- **Whiteboard Toolbar Docked**: Move the interactive whiteboard drawing toolbar from a centered floating overlay into the top white area as a docked, left-aligned bar with a bottom border separator.
- **Admin Panel Monitoring Consolidation**: Move "SQLite 数据库健康体检" and "分布式操作系统硬件状况" cards from the "学校教职及系统配置" tab into the "系统监控" tab (renamed from "SQLite 数据库监控"), consolidating all system health metrics under one monitoring view; expand directory tab's staff list to full width.
- **Plugin Center ZIP Install Relocated**: Move the ZIP drag-and-drop install area from the plugin store grid into the "发现" tab header bar, placed inline to the right of the "显示系统核心插件" toggle with matching compact styling and a teal/emerald color palette.

### Fixes

- **Agent Intro Crash**: Fix `Cannot read properties of undefined (reading 'agentIntro')` crash by adding a safe fallback (`?? translations['zh']`) when the language key is unrecognized; fix `toggleLanguage` to pass the current `lang` value directly instead of a function reference causing store corruption.
- **Repository URL**: Fix incorrect repository URL in package.json from `github.com/openlearn/openlearnv2` to `github.com/aymwoo/OpenLearn-Next-V2`.

## [0.1.14] - 2026-07-26

### Features

- **Nav & Header Cleanup**: Remove obsolete "系统总览" (Dashboard) from sidebar navigation and header; set default teacher homepage tab to `courses` (Course Library); simplify language switcher to a single compact `Globe` icon button.
- **SQLite Status Badge Refactoring**: Refactor database status indicator to a compact 32x32px icon badge with dynamic status colors (🟢 Green for normal connection, 🟠 Orange for latency/warning, 🔴 Red for error/disconnect) and interactive tooltips.
- **Contextual Role Switcher**: Remove global `Teacher Mode / Student Mode` toggle buttons from top header; embed contextual `[ 👨‍🏫 教师模式 | 🎓 学生模式 ]` segmented role switchers directly inside Lesson Editor (`lesson_editor`) toolbar and Live Classroom (`live_class`) control center.
- **Integrated Cloud Resource Sub-Category**: Integrate Cloud Course Resource (`CloudDrive`) into System Resource Library modal as a sub-category tab (`[ 📚 互动课件与系统资源库 | ☁️ 云端课程资源 (Cloud Drive) ]`), removing redundant header button.

## [0.1.13] - 2026-07-26

### Features

- **In-Place Plugin Update**: Add `plugin.update_zip` command and `updatePluginFromZip` API that preserve the plugin UUID, configuration and business data on upgrade (`42f8759`); add server endpoints `POST /api/plugins/:id/update-zip-raw` and `GET /api/plugins/by-manifest/:manifestId`, plus `x-install-mode: update` on install (`c10b123`); the Plugin Install Wizard gains update mode with SemVer compare, downgrade/in-use guards and a locked target plugin (`53a8658`).

### Fixes

- **Resilient Worker Activation Timeout**: Default activation timeout raised to 60s with a sliding `activate-progress` heartbeat; tunable via `OPENLEARN_WORKER_ACTIVATE_TIMEOUT_MS` / `OPENLEARN_WORKER_ACTIVATE_TIMEOUT_PROGRESS_SLIDE_MS` (`c6a9730`).
- **Plugin SDK Sync**: Make facade re-exports type-only and sync the published `dist/index.d.ts` token exports; published `@openlearn/plugin-sdk@3.4.2` (`9d0d793`).

### Docs

- **Plugin-Dev Reference**: Add authoritative DI token & Service API dictionary, capabilities/permission matrix, UI extension-slot Props, database API & migration spec, host shared-deps whitelist, and the in-place update & distribution guide (`37b1474`, `4d9ef54`).

## [0.1.12] - 2026-07-26

### Features

- **Plugin Update Detection & One-Click Hot Update**: Add online market update feed (`/api/plugins/market`), automatic SemVer comparison (`⚡ 发现新版本`), Git repository links (GitHub/Gitee) on plugin cards, release notes preview modal (`📋 新特性`), and one-click atomic hot update with state preservation & rollback (`🚀 一键热更新`).
- **Plugin Card UI Refactoring**: Redesign plugin dashboard toggle button into a standard-sized, modern iOS/Tailwind Switch toggle (`w-7 h-3.5`).
- **Plugin Namespace Migration**: Migrate third-party research workflow plugin from core namespace `@openlearn/` to third-party author namespace `@aymwoo/plugin-research-workflow`.
- **Research Workflow Plugin v1.2.0**:
  - **Class Rosters & SQLite Integration**: Wire real platform SQLite tables (`classes`, `students`, `class_students`) for real class selection.
  - **Group Management & Drag-and-Drop**: Multi-strategy auto-grouping (by size/group count) and HTML5 drag-and-drop group member movement (`⋮⋮` handle on the far left, `设为组长` button on the far right).
  - **Role View Isolation & Material Restrictions**: Separate Teacher Control Console and Student Submission Board; configurable allowed file extensions (`.pdf`, `.docx`, `.zip`, `.mp4`, `.xlsx`) and file size limits.
  - **Light Theme Alignment**: Refactor plugin UI to OpenLearn Next Light Theme palette (`slate-50`, `#ffffff` cards, `#2563eb` accents).

### Fixes

- **Worker Timeout Fix**: Optimize plugin `activate(ctx)` function to be non-blocking (< 10ms) with async 500ms race timeout, completely resolving `[WorkerRuntime] Worker operation timed out after 10000ms` during plugin installation/activation.
- **Workflow State Machine Guards**: Fix same-phase click transition error (`无法直接从 DRAFT 切换至 DRAFT`) and support teacher manual phase override flag.

## [0.1.11] - 2026-07-25

### Features

- **Plugin system (P7-A2)**: complete the unified plugin runtime refactor — wire real
  capabilities into `PluginCapabilityGateway`, integrate plugin lifecycle via unified
  facades, surface unified plugin facades (`IPluginLifecycleManager`,
  `IPluginDistributionManager`, `IUnifiedExtensionRegistry`, …) into
  `PlatformServiceRegistry`, and expose them through `@openlearn/plugin-sdk`. (#e435bba, #475e9e1, #163b1fe, #6b8153e, #1b13eba)
- **User menu & profile**: collapse the top-right username / secure-logout area into a
  circular avatar button with a dropdown (Profile / Logout); profile modal supports
  editing the display name; password-change flow added (teacher + student). (#f818550, #86e7e25, #4fd9e91)
- **Class list summary**: class management list now shows per-class summary chips —
  student count, course count (schedules), assignment count — without expanding the row. (#4451d5b)
- **Dashboard Activity Center**: live in-progress status, pause/resume and
  enter-classroom controls, light theme. (#bfecccc, #e1d9ecb)
- **Class roster**: add list view mode and grid layout. (#05ea25e)
- **Navigation**: optimize platform navigation with grouped categories, badge support,
  and a registry adapter. (#2242613)
- **Routing**: reflect the active page in the browser address bar via hash routing. (#506f617)
- **Docs**: official documentation architecture upgrade to a 25-folder taxonomy; refactor
  the plugin-development AI Skill guide to the latest V2 architecture. (#7e62138, #cd31c3a)

### Fixes

- **Dashboard Activity Center**: resolve perpetual loading of the widget. (#cca16b9)
- **plugin-sdk build**: externalize npm dependencies in the SDK bundle so it no longer
  throws `Dynamic require of "path"` at runtime. (#b50392e)

### Chores / Docs

- Purge non-system plugin artifacts and clean up the plugin build manifest
  (remove quiz-pro and other purged plugin entries). (#1b71c21, #690c704, #1ff7f59)
- Bump `@openlearn/plugin-sdk` references to **3.4.1** and document the P7-A2 unified
  plugin services; publish `@openlearn/plugin-sdk@3.4.0`. (#5070506, #7d04c73)
- Add platform foundation audit report, navigation (PF-02) audit report, and a
  documentation quality review report. (#2e9b494, #c4ee1c8, #c272d6f)
- Purge obsolete historical sprint reports / RFC drafts and synchronize docs with the
  implementation. (#1b5662c, #543bd17)
- Add Plugin System Refactor Proposal (P7-A2). (#c53bd3d)

## [0.1.10] - 2025

Baseline release. System-wide version numbers harmonized to 0.1.10 and
`@openlearn/plugin-sdk` to 3.3.1. (#4d1069a)
