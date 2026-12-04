# UI 扩展槽位 Context / Props 上下文定义

<!-- doc-version: sdk=3.8.0 -->

> **适用范围**：`@openlearn/plugin-sdk@3.8.0`
> 本页说明宿主在渲染各 UI 扩展槽位时**实际注入**给插件 React 组件的 Props，纠正 "宿主会自动注入 `lessonId` / `userId` / `role` / `socket`" 的常见误解。

---

## 1. 完整扩展槽位清单

### 前端 `ExtensionSlot` 联合类型（`src/plugin-host/types.ts` 的 `ExtensionSlot`，共 **189** 个字符串字面量成员，2026-12-03 复核；`anchor:*` 是**另一套**开放命名空间，见 `AnchorSlot`。本节代码块与 `types.ts` 逐条对齐）

> 计数口径（可复跑）：取 `export type ExtensionSlot =` 到其结尾 `;` 之间的所有 `  | '...'` 行去重计数。**不要**用 `grep -c "^  | '" src/plugin-host/types.ts` —— 该文件里还有别的联合类型用了同样的缩进，会把数字虚高。
>
> 权威口径由 `python3 audit-tools/extract_slots.py --repo .` 生成（写入 `audit-tools/reports/slots_inventory.json`），本页清单再与之比对：`python3 audit-tools/slots_coverage.py --repo .`。两个脚本都已接入 `bash audit-tools/run.sh`，新增槽位若没写进本页，门禁会直接报错。
>
> 旧文档写 55 个、且把 `palette.item` 列为合法槽位名——**`palette.item` 不是合法槽位名**。备课画板组件扩展的真实槽位名是 **`editor.palette_item`**，已于 `SegmentEditorCard` 与 `LessonPalette` 中完整挂载并与 `paletteItemRegistry` 协同。

```typescript
export type ExtensionSlot =
  // ── 基础槽位 ──
  | 'teacher.tab'
  | 'nav.item' // 声明式导航项（数据型，由 navigation registry 消费）
  | 'student.view'
  | 'classroom.tool'
  | 'teacher.dashboard.widget'
  | 'student.lesson.tool'
  | 'teacher.panel' // v5.1: 教师独立全宽管理面板
  | 'student.fullscreen' // v5.1: 学生全屏视图（考试模式）
  | 'global.setting' // v5.1: 全局设置页扩展
  | 'nav.user_menu' // v5.2: 顶部 Header 用户菜单扩展
  // ── 课堂互动扩展 ──
  | 'classroom.quick_activity' // 极速课堂互动扩展
  | 'stage.display.card' // 大屏展台卡片扩展
  | 'stage.display.overlay' // 大屏展台全屏 HUD 覆盖扩展（全班弹幕/倒计时/仪式动效等）
  | 'stage.display.action' // 大屏展台操作工具栏快捷操作扩展
  | 'editor.timeline_segment' // 环节编辑附加面板；含 labelZh+labelEn 的 contributes 同时桥接为环节类型
  | 'editor.palette_item' // 声明式画板图元（桥接 paletteItemRegistry）；命令式用 registerPaletteItem
  // ── 倒计时扩展 ──
  | 'classroom.countdown.widget'
  | 'classroom.countdown.action'
  | 'student.classroom.countdown'
  // ── 学生端快捷指令 ──
  | 'student.quick_actions.item'
  | 'student.quick_actions.action'
  | 'student.quick_actions.fab'
  // ── 课堂启动门户（Classroom Entry Portal）──
  | 'classroom.portal.telemetry'
  | 'classroom.portal.course_badge'
  | 'classroom.portal.teaching_mode'
  | 'classroom.portal.insight'
  | 'classroom.portal.preflight'
  | 'classroom.portal.launch_action'
  // ── 课堂流程扩展页面 ──
  | 'classroom.notification.tabs'
  | 'classroom.pacing.dashboard'
  | 'classroom.diagnostic.feed'
  | 'classroom.collab.canvas'
  // ── 统一顶栏 / 归因 / 积分榜 ──
  | 'classroom.topbar.action'
  | 'classroom.topbar.pill'
  | 'classroom.attribution.award'
  | 'classroom.attribution.action'
  | 'classroom.leaderboard.action'
  // ── 学生多维素养 / 成长档案 ──
  | 'student.profile.tab'
  | 'student.profile.dimension'
  | 'student.profile.card'
  | 'student.profile.action'
  | 'student.profile.timeline_item'
  // ── 全局顶栏 / 晴雨表 / 环节 ──
  | 'classroom.header.action'
  | 'classroom.barometer.metric'
  | 'classroom.agenda.action'
  // ── 白板扩展 ──
  | 'whiteboard.dock.plugin'
  | 'whiteboard.canvas.widget'
  // ── 审计 ──
  | 'classroom.audit.event'
  // ── 全班大屏互评 ──
  | 'peer_review.rubric.dimension'
  | 'peer_review.badge'
  | 'peer_review.action'
  | 'peer_review.showcase.widget'
  | 'peer_review.work.preview'
  // ── 机房座位图（v0.3.22）──
  | 'classroom.seating.toolbar'
  | 'classroom.seating.legend'
  | 'classroom.seating.seat_badge'
  | 'classroom.seating.seat_actions'
  | 'classroom.seating.summary'
  // ── 白板自动保存（v0.3.22 末 / 阶段1）──
  | 'whiteboard.autosave.status'
  | 'whiteboard.autosave.action'
  // ── 课前班级临时密码（互动课堂）──
  | 'classroom.preclass.passcode_action'
  | 'classroom.preclass.passcode_addon'
  // ── 班级与学生管理域（v0.4.1）──
  | 'class.tab'
  | 'class.batch.action'
  | 'student.row.panel'
  // ── 班级与学生管理域 P0 补全（Issue IKYMS2）──
  | 'class.list.toolbar.action'
  | 'student.enroll.source'
  | 'student.row.action'
  // ── 班级与学生管理域 P1/P2 补全（Issue IKYOXD）──
  | 'student.row.badge'
  | 'class.list.batch.action'
  | 'class.card.badge'
  | 'student.settings.addon'
  | 'student.row.tab'
  | 'student.roster.filter'
  | 'student.roster.summary'
  | 'class.create.source'
  // ── 备课与课后闭环 ──
  | 'editor.header.action'
  | 'classroom.post_class.widget'
  // ── 课件播放器扩展槽位（P1）──
  | 'courseware.viewer.toolbar'
  | 'courseware.viewer.overlay'
  | 'courseware.attempt.answer_details'
  | 'courseware.host'
  // ── 课表中心与管理后台扩展（双渲染态）──
  | 'timetable.tab'
  | 'admin.tab'
  // ── 帮助中心与通用扩展槽位 ──
  | 'help.plugin_docs'
  // ── 学生端课堂交互浮层扩展槽位 ──
  | 'student.classroom.overlay'
  // ── 作业评估与多模态预览扩展槽位 ──
  | 'assignment.submission.preview'
  | 'assignment.submission.actions'
  | 'assignment.file.preview'
  // ── 全局壳层扩展槽位（底座解耦）──
  | 'header.action'
  | 'statusbar.item'
  // ── 白板画布核心图元与交互扩展槽位（一等公民图元 / 选中 / 右键 / 分页 / 属性）──
  | 'whiteboard.renderer'
  | 'whiteboard.selection.toolbar'
  | 'whiteboard.context_menu'
  | 'whiteboard.pagebar.action'
  | 'whiteboard.page_drawer.action'
  | 'whiteboard.properties.addon'
  // ── 备课中心与课程库（国家智慧教育平台对接 / 资源生态）──
  | 'course.list.toolbar.action'
  | 'course.card.badge'
  | 'course.card.action'
  | 'editor.segment.action'
  // ── 课堂互动与执教大屏 ──
  | 'classroom.alert.banner'
  | 'classroom.cockpit.drawer.item'
  | 'classroom.stage.display.ticker'
  | 'classroom.post_class.exporter'
  // ── 课表与机房管理 ──
  | 'timetable.toolbar.action'
  | 'timetable.card.badge'
  | 'computer_lab.toolbar.action'
  | 'computer_lab.seat.overlay'
  | 'computer_lab.seating.toolbar'
  | 'computer_lab.unassigned.item'
  | 'computer_lab.seating.sidebar'
  | 'computer_lab.seating.save_hook'
  // ── 学生学习门户与作业闭环 ──
  | 'student.dashboard.hero_widget'
  | 'student.assignment.toolbar.action'
  | 'student.lesson.notes_addon'
  | 'student.lesson.toolbox'
  // ── 管理后台与全域底座 ──
  | 'admin.dashboard.card'
  | 'admin.user.action'
  | 'header.status_pill'
  // ── AI 助手侧边栏 ──
  | 'ai_sidebar.tab'
  // ── 全局命令面板与快捷插入（数据型槽位，宿主渲染入口）──
  | 'command_palette.item'
  | 'quick_insert.item'
  // ── AI 智能体生态 ──
  | 'ai.prompt.template'
  | 'ai.skill.provider'
  // ── 课程向导 ──
  | 'course.wizard.quick_apply'
  // ── 测评子系统（Issue #183 / 扩展提案）──
  | 'assessment.list.card'
  | 'assessment.attempt.toolbar'
  | 'assessment.stats.card'
  | 'assessment.attempt.question.addon'
  | 'assessment.bank.filter'
  | 'assessment.bank.import.source'
  | 'assessment.bank.item.action'
  | 'assessment.bank.item.preview'
  | 'assessment.bank.toolbar.action'
  | 'assessment.editor.item.addon'
  | 'assessment.editor.settings.addon'
  | 'assessment.grading.answer.addon'
  | 'assessment.grading.toolbar.action'
  | 'assessment.publish.preflight'
  | 'assessment.result.item.addon'
  | 'assessment.stats.item.addon'
  // ── 教师作业批改面板 ──
  | 'assignment.grade.toolbar.action'
  | 'assignment.grade.item.addon'
  | 'assignment.grade.rubric.addon'
  // ── 备课端与学生端教学环节 ──
  | 'editor.segment.type_config'
  | 'editor.timeline.node_badge'
  | 'student.segment.badge'
  | 'student.segment.gate_fallback'
  | 'student.academic_year.metric_card'
  // ── 课堂主工作区接管与课表导入 ──
  | 'classroom.active_segment.main'
  | 'classroom.active_segment.student_main'
  | 'classroom.prep'
  | 'classroom.prep.addon'
  | 'classroom.outline'
  | 'classroom.outline.page_action'
  | 'classroom.outline.activity_action'
  | 'timetable.import.source'
  | 'timetable.entry.action'
  // ── 全局壳层后台任务 ──
  | 'header.async_task.item'
  // ── 互动课堂顶栏与课中高级教学弹窗扩展槽（Pure Additive）──
  | 'classroom.toolbar.quick_action' // 课堂顶部右侧快捷工具栏扩展（与告警/学情/协作按钮并排）
  | 'classroom.monitor.header_action' // 右侧「学生专注力监控」栏头部操作扩展
  | 'classroom.submissions.toolbar' // 课中「实时提交数据」工具栏扩展
  | 'classroom.top_performers.action' // 「随堂测验榜 (Top Performers)」顶部动作区扩展
  | 'classroom.showcase_diff.action' // 「多屏对比投屏批注」模态窗顶栏动作扩展
  | 'classroom.macro_runner.action' // 「课堂宏动作编排中枢」动作区扩展
  | 'classroom.hardware_bridge.addon' // 「硬件教具生态网关」设置与监控面板扩展
  | 'classroom.sessions.action' // 「课堂会话与档案管理」顶栏动作扩展
  // ── 学案编辑器活动类型扩展 ──
  | 'xuean.activity.type' // 声明新的学案活动类型（进入教师端类型下拉）
  | 'xuean.activity.editor' // 活动类型的教师端编辑器（按 activityType 分发）
  | 'xuean.activity.student' // 活动类型的学生端渲染器（按 activityType 分发）
  | 'xuean.activity.teacher' // 活动类型的教师课中实时视图（按 activityType 分发）
  // ── 学案编排与学习过程扩展 ──
  | 'xuean.editor.toolbar' // 教师活动编排器工具栏
  | 'xuean.activity.card.action' // 教师活动卡片操作区
  | 'xuean.activity.card.badge' // 教师活动卡片状态角标
  | 'xuean.activity.editor.footer' // 活动编辑弹窗底部操作栏（按 activityType 分发）
  | 'xuean.activity.editor.section' // 活动编辑弹窗的单个分组内追加字段（按 sectionId 分发）
  | 'xuean.courseware.card.action' // 已选课件卡操作区（课件元数据旁的动作）
  | 'xuean.activity.student.addon' // 学生活动卡片附加区（按 activityType 分发）
  | 'xuean.progress.summary' // 学生学案进度摘要区
  | 'xuean.home.block' // 学生学案首页块区域（聚合卡片 / 推荐内容）
  // ── 学期总评 / 通知中心 / 教师作业列表（Issue IKZWW7 · P0-2）──
  | 'gradebook.toolbar.action' // 学期总评顶栏操作
  | 'gradebook.column.addon' // 学期总评成绩表追加列（逐行）
  | 'notification.item' // 通知条目附加区
  | 'assignment.list.toolbar.action' // 教师班级作业列表工具栏
  | 'assignment.card.action' // 教师作业卡片操作区
  // ── 插件中心（Issue IKZWW7 · P2）──
  | 'plugin.center.tab' // 插件中心自定义子标签页
  // ── 课件库（Issue IKZWW7 · P2）──
  | 'courseware.hub.toolbar' // 课件库顶栏操作
  | 'courseware.card.action'; // 课件卡片操作区

// v0.2.6: 锚点槽位（开放命名空间）
export type AnchorSlot = `anchor:${string}`;
export type AnyExtensionSlot = ExtensionSlot | AnchorSlot | (string & {});
```

> `src/plugin-host/types.ts` 中另有一条注释说明 `student.quick_actions.compact_addon` **已移除**（无消费者），因此它不在上述成员内。

### 后端 manifest `contributes` 键（`packages/core/plugin-host/contribution-registry.ts`，镜像 `packages/plugin-sdk/openlearn.d.ts`）

> **一致性不变量（Issue IKZWW7）**：`CONTRIBUTES_SLOT_KEYS` 现为 **201** 个键 —— 其中 **189** 个是与上文 `ExtensionSlot` 同名的槽位键（A 组严格 79 + B 组宽松 109，两组不相交），另有 **12** 个非槽位声明键：`locales`、`timeline.segments`、`palette.items`、`teacher.cockpit.widget`、`workspace.view`、`assessment.question_type`、`learning.surface`、`mode.pack`、`ai.persona.provider`、`schedules`、`automations`、`ai_tools`。
> 此前有 31 个槽位只存在于联合类型、未进 manifest 白名单：第三方声明后安装期不校验，且注册链在 `assertSlotExists` 中判为未知 slot（`OPENLEARN_EXTENSION_STRICT_SLOTS=strict` 下直接抛错）。现已全部补齐，并由 `scripts/__tests__/extension-points-parity.test.ts` 直接解析 `types.ts` 联合类型与 `CONTRIBUTES_SLOT_KEYS` 比对，漂移即红。分组明细见 `docs/agent/contracts/contributes-groups.json`。

- `classroom.tool` → `ClassroomToolConfig`
- `teacher.tab` → `TeacherTabConfig`
- `teacher.dashboard.widget` → `DashboardWidgetConfig`
- `student.view` → `StudentViewConfig`
- `student.lesson.tool` → `StudentLessonToolConfig`
- `classroom.quick_activity` → `QuickActivityConfig`
- `anchor:*` → `AnchorToolConfig`（v0.2.6+，开放命名空间，锚点 id 见 `docs/plugin/anchor-slots.md`）
- `help.plugin_docs` → `HelpDocConfig`（V3.2 新增）
- **全域扩展槽位贡献配置**（镜像 `packages/core/plugin-host/contribution-registry.ts`）：
  - `course.list.toolbar.action` → `CourseListToolbarActionConfig`
  - `course.card.badge` → `CourseCardBadgeConfig`
  - `course.card.action` → `CourseCardActionConfig`
  - `editor.segment.action` → `EditorSegmentActionConfig`
  - `classroom.alert.banner` → `ClassroomAlertBannerConfig`
  - `classroom.cockpit.drawer.item` → `ClassroomCockpitDrawerItemConfig`
  - `classroom.stage.display.ticker` → `ClassroomStageDisplayTickerConfig`
  - `classroom.post_class.exporter` → `ClassroomPostClassExporterConfig`
  - `timetable.toolbar.action` → `TimetableToolbarActionConfig`
  - `timetable.card.badge` → `TimetableCardBadgeConfig`
  - `computer_lab.toolbar.action` → `ComputerLabToolbarActionConfig`
  - `computer_lab.seat.overlay` → `ComputerLabSeatOverlayConfig`
  - `computer_lab.seating.toolbar` → `ComputerLabSeatingToolbarConfig`
  - `computer_lab.unassigned.item` → `ComputerLabUnassignedItemConfig`
  - `computer_lab.seating.sidebar` → `ComputerLabSeatingSidebarConfig`
  - `computer_lab.seating.save_hook` → `ComputerLabSeatingSaveHookConfig`
  - `student.dashboard.hero_widget` → `StudentDashboardHeroWidgetConfig`
  - `student.assignment.toolbar.action` → `StudentAssignmentToolbarActionConfig`
  - `student.lesson.notes_addon` → `StudentLessonNotesAddonConfig`
  - `student.lesson.toolbox` → `StudentLessonToolboxConfig`
  - `admin.dashboard.card` → `AdminDashboardCardConfig`
  - `admin.user.action` → `AdminUserActionConfig`
  - `header.status_pill` → `HeaderStatusPillConfig`
  - `ai.prompt.template` → `AIPromptTemplateConfig`（消费端：Agent 输入区模板选择器，见 11.6）
  - `ai.skill.provider` → `AISkillProviderConfig`（消费端：服务端 AI Agent 工具注入，见 11.6）
  - `ai_sidebar.tab` → `AISidebarTabConfig`

> **注意两套命名空间**：`contributes` 的键**不全是** `ExtensionSlot` 成员。以下 4 个键是**声明式贡献键**，只存在于 manifest schema / `ContributionRegistry`，没有同名渲染槽位：
>
> | contributes 键           | 类型                      | 落点                                                                                 |
> | ------------------------ | ------------------------- | ------------------------------------------------------------------------------------ |
> | `timeline.segments`      | `TimelineSegmentConfig[]` | 桥接为备课端**环节类型**（等价于命令式 `ctx.ui.registerSegmentType`）                |
> | `palette.items`          | `PaletteItemConfig[]`     | 桥接为备课画板**图元**（等价于命令式 `ctx.ui.registerPaletteItem`，见 §9）           |
> | `teacher.cockpit.widget` | `CockpitWidgetConfig[]`   | **当前无任何前端消费点**（schema 与类型已定义，宿主不渲染）—— 写进 manifest 不会生效 |
> | `workspace.view`         | `FrontendSlotEntry[]`     | 仅在 `PluginInstallWizard` 的槽位白名单里出现，无渲染器                              |
>
> 反过来也不等价：`editor.timeline_segment` / `editor.palette_item` 是**渲染槽位**，与上面两个声明式键是同一业务能力的两条不同入口，不要混用。若插件只需要「让组件出现在画板里」，用 `palette.items`；若还需要自定义 UI 交互，用 `editor.palette_item` 槽位。

#### 已实际挂载渲染器（存在 `ExtensionPointRenderer` 调用点）的槽位

实测口径：遍历 `src/**/*.tsx`（排除 `__tests__`），解析 `<ExtensionPointRenderer ... slot="…">`。

- 生产调用点上的**固定名槽位值随版本增长**（当前联合类型 189 个成员，以 `docs/agent/contracts/slots.json` 为准；`command_palette.item` / `quick_insert.item` / `ai.prompt.template` / `ai.skill.provider` 等是**数据型或服务端消费**槽位，不经过渲染器，契约见 §12.7。消费率口径见文末统计节，复核命令见下）；
- 另有 **8 个** `anchor:*` 锚点槽位（见 §1.1 附注）。

| 槽位                                    | 渲染调用点（`src/` 下）                                                                                                                 | 调用点传入的 `slotProps`                                                                                                                                                                                                                                  |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `student.view`                          | `src/features/student-workspace/widgets/student-default-widgets.tsx`、`src/features/student/StudentDashboardPanel.tsx`                  | 前者无；后者 `{ studentId }`                                                                                                                                                                                                                              |
| `teacher.tab`（button 形态）            | `src/features/shared/NavigationSidebar.tsx`                                                                                             | `{ renderType: 'button' }`（组件被绕过，见 §2）                                                                                                                                                                                                           |
| `teacher.tab`（panel 形态）             | `src/components/PluginTabPanel.tsx`（由 `src/features/teacher/TeacherView.tsx` 挂载）                                                   | `{ renderType: 'panel', lessonId, classId }`                                                                                                                                                                                                              |
| `teacher.dashboard.widget`              | `src/features/teacher/Dashboard.tsx`                                                                                                    | 无（仅 `route?`）                                                                                                                                                                                                                                         |
| `teacher.panel`                         | `src/features/teacher/Dashboard.tsx`                                                                                                    | `{ lang, lessons, classes, students }`                                                                                                                                                                                                                    |
| `global.setting`                        | `src/features/teacher/SettingsView.tsx`                                                                                                 | `{ lang }`                                                                                                                                                                                                                                                |
| `nav.user_menu`                         | `src/components/UserMenu.tsx`                                                                                                           | `{ session, lang, closeMenu }`                                                                                                                                                                                                                            |
| `classroom.tool`                        | `src/features/whiteboard/components/WhiteboardToolbar.tsx`                                                                              | 无（仅 `route?`）                                                                                                                                                                                                                                         |
| `help.plugin_docs`                      | `src/features/teacher/help/PluginDocsViewer.tsx`                                                                                        | 无（仅 `route?`）                                                                                                                                                                                                                                         |
| `stage.display.card`                    | `src/features/classroom/stage-display/StageDisplayPanel.tsx`                                                                            | `{ lessonId, lessonTitle, stage, data, isFullscreen, lang }`                                                                                                                                                                                              |
| `stage.display.overlay`                 | `src/features/classroom/stage-display/StageDisplayPanel.tsx`                                                                            | `{ lessonId, lessonTitle, stage, data, isFullscreen, lang }`                                                                                                                                                                                              |
| `stage.display.action`                  | `src/features/classroom/stage-display/StageDisplayPanel.tsx`                                                                            | `{ lessonId, lessonTitle, stage, data, isFullscreen, lang, onToggleFullscreen, onOpenPeerReview }`                                                                                                                                                        |
| `classroom.quick_activity`              | `src/features/classroom/ClassroomInteractiveCockpit.tsx`                                                                                | `{ stage, lessonId, classId }`                                                                                                                                                                                                                            |
| `classroom.topbar.action`               | `src/features/classroom/ClassroomInteractiveCockpit.tsx`                                                                                | `{ stage }`                                                                                                                                                                                                                                               |
| `classroom.topbar.pill`                 | `src/features/classroom/ClassroomInteractiveCockpit.tsx`                                                                                | `{ stage }`                                                                                                                                                                                                                                               |
| `classroom.header.action`               | `src/features/classroom/ClassroomInteractiveCockpit.tsx`                                                                                | `{ lessonId, classId, stage }`                                                                                                                                                                                                                            |
| `classroom.countdown.widget`            | `src/features/classroom/ClassroomCountdownWidget.tsx`                                                                                   | 无（仅 `route?`）                                                                                                                                                                                                                                         |
| `classroom.countdown.action`            | `src/features/classroom/ClassroomCountdownWidget.tsx`                                                                                   | `{ onStart, onPause, onReset, onAddTime }`                                                                                                                                                                                                                |
| `classroom.portal.telemetry`            | `src/features/classroom/ClassroomHome.tsx`                                                                                              | `{ lang, dateLabel }`（另传 `lang`）                                                                                                                                                                                                                      |
| `classroom.portal.course_badge`         | `src/features/classroom/ClassroomHome.tsx`                                                                                              | `{ lessonId, classId, lang }`                                                                                                                                                                                                                             |
| `classroom.portal.teaching_mode`        | `src/features/classroom/ClassroomHome.tsx`                                                                                              | `{ selectedModeId, modes, registerHint, lang }`                                                                                                                                                                                                           |
| `classroom.portal.insight`              | `src/features/classroom/ClassroomHome.tsx`                                                                                              | `{ lessonId, classId, lang }`                                                                                                                                                                                                                             |
| `classroom.portal.preflight`            | `src/features/classroom/ClassroomHome.tsx`                                                                                              | `{ lessonId, classId, teachingModeId, lang }`（另传 `lang`）                                                                                                                                                                                              |
| `classroom.portal.launch_action`        | `src/features/classroom/ClassroomHome.tsx`                                                                                              | `{ lessonId, classId, teachingModeId, lang }`                                                                                                                                                                                                             |
| `classroom.notification.tabs`           | `src/features/classroom/notifications/ParentNotificationModal.tsx`                                                                      | 无（仅 `route?`）                                                                                                                                                                                                                                         |
| `classroom.pacing.dashboard`            | `src/features/classroom/pacing/MasteryPredictionModal.tsx`                                                                              | 无（仅 `route?`）                                                                                                                                                                                                                                         |
| `classroom.barometer.metric`            | `src/features/classroom/PacingDashboardModal.tsx`                                                                                       | `{ lessonId, signals, total, health, lang }`                                                                                                                                                                                                              |
| `classroom.diagnostic.feed`             | `src/features/classroom/diagnostics/DiagnosticCenterModal.tsx`                                                                          | 无（仅 `route?`）                                                                                                                                                                                                                                         |
| `classroom.audit.event`                 | `src/features/classroom/diagnostics/DiagnosticCenterModal.tsx`                                                                          | `{ activeTab, totalCount, lang }`                                                                                                                                                                                                                         |
| `classroom.collab.canvas`               | `src/features/classroom/collab-whiteboard/GroupCollabWhiteboardModal.tsx`                                                               | `{ lessonId, classId, activeGroupId, activeTool, activeColor, activeWidth, lang }`                                                                                                                                                                        |
| `classroom.agenda.action`               | `src/components/LiveClassroomView.tsx`                                                                                                  | `{ segment, isActive, idx, lessonId, lang }`                                                                                                                                                                                                              |
| `classroom.attribution.award`           | `src/features/classroom/ClassroomAttributionModal.tsx`                                                                                  | `{ student, onAwardPoints }`                                                                                                                                                                                                                              |
| `classroom.attribution.action`          | `src/features/classroom/ClassroomAttributionModal.tsx`                                                                                  | `{ student }`                                                                                                                                                                                                                                             |
| `classroom.leaderboard.action`          | `src/features/classroom/ClassroomLeaderboardModal.tsx`                                                                                  | 无（仅 `route?`）                                                                                                                                                                                                                                         |
| `classroom.preclass.passcode_action`    | `src/features/classroom/PreClassReadyView.tsx`                                                                                          | `{ classId, classPasscode, expiresAt, isExpired, onRefresh }`                                                                                                                                                                                             |
| `classroom.preclass.passcode_addon`     | `src/features/classroom/PreClassReadyView.tsx`                                                                                          | `{ classId, classPasscode, expiresAt, isExpired, onRefresh }`                                                                                                                                                                                             |
| `classroom.post_class.widget`           | `src/features/classroom/PostClassWrapupView.tsx`                                                                                        | `{ lessonId }`                                                                                                                                                                                                                                            |
| `classroom.seating.toolbar`             | `src/features/classroom/ComputerLabSeatingMap.tsx`                                                                                      | `{ classId, lab, stats }`                                                                                                                                                                                                                                 |
| `classroom.seating.legend`              | `src/features/classroom/ComputerLabSeatingMap.tsx`                                                                                      | `{ classId, stats }`                                                                                                                                                                                                                                      |
| `classroom.seating.summary`             | `src/features/classroom/ComputerLabSeatingMap.tsx`                                                                                      | `{ classId, stats, onlineStudentIds }`                                                                                                                                                                                                                    |
| `classroom.seating.seat_badge`          | `src/features/classroom/ComputerLabSeatingMap.tsx`（每个座位内渲染）                                                                    | `{ seat, student, isOnline, classId, lang }`                                                                                                                                                                                                              |
| `classroom.seating.seat_actions`        | `src/features/classroom/ComputerLabSeatingMap.tsx`                                                                                      | `{ seat, student, isOnline, classId, lang }`                                                                                                                                                                                                              |
| `student.classroom.countdown`           | `src/features/student/StudentCountdownBanner.tsx`                                                                                       | 无（仅 `route?`）                                                                                                                                                                                                                                         |
| `student.classroom.overlay`             | `src/features/student/StudentInteractiveOverlay.tsx`                                                                                    | `{ studentId, lessonId }`                                                                                                                                                                                                                                 |
| `student.fullscreen`                    | `src/features/student/StudentInteractiveOverlay.tsx`                                                                                    | `{ studentId, lessonId }`                                                                                                                                                                                                                                 |
| `student.lesson.tool`                   | `src/features/student/StudentLessonInteractionPanel.tsx`（白板壳）、`XueanStudentClassroom.tsx`（学案壳，两模式同一个槽）               | `{ lessonId, studentId, activeSegmentId, lang }`                                                                                                                                                                                                          |
| `student.quick_actions.item`            | `src/features/student/components/StudentQuickActionsFloatingMenu.tsx`                                                                   | `{ studentId, lessonId, closeMenu }`                                                                                                                                                                                                                      |
| `student.quick_actions.action`          | `src/features/student/components/StudentQuickActionsFloatingMenu.tsx`                                                                   | `{ studentId }`                                                                                                                                                                                                                                           |
| `student.quick_actions.fab`             | `src/features/student/components/StudentQuickActionsFloatingMenu.tsx`                                                                   | `{ urgentCount }`                                                                                                                                                                                                                                         |
| `student.profile.tab`（button 形态）    | `src/features/student/StudentGrowthProfileModal.tsx`                                                                                    | `{ renderType: 'button', studentActiveTab, setStudentActiveTab, student, lessonId, classId, lang, progressHistory }`                                                                                                                                      |
| `student.profile.tab`（panel 形态）     | `src/features/student/StudentGrowthProfileModal.tsx`                                                                                    | `{ renderType: 'panel', studentActiveTab, student, lessonId, classId, lang, progressHistory }`                                                                                                                                                            |
| `student.profile.dimension`             | `src/features/student/StudentGrowthProfileModal.tsx`                                                                                    | `{ student, dimensions }`                                                                                                                                                                                                                                 |
| `student.profile.card`                  | `src/features/student/StudentGrowthProfileModal.tsx`                                                                                    | 无（仅 `route?`）                                                                                                                                                                                                                                         |
| `student.profile.action`                | `src/features/student/StudentGrowthProfileModal.tsx`                                                                                    | `{ student, lessonId, classId }`                                                                                                                                                                                                                          |
| `student.profile.timeline_item`         | `src/features/student/StudentGrowthProfileModal.tsx`                                                                                    | 无（仅 `route?`）                                                                                                                                                                                                                                         |
| `class.tab`（button 形态）              | `src/features/teacher/classes/ClassTabs.tsx`                                                                                            | `{ renderType, classId, classActiveTab, setClassActiveTab }`                                                                                                                                                                                              |
| `class.tab`（panel 形态）               | `src/features/teacher/classes/ClassesView.tsx`                                                                                          | `{ renderType, classId, students, lang, classActiveTab }`                                                                                                                                                                                                 |
| `class.batch.action`                    | `src/features/teacher/classes/ClassStudentsPanel.tsx`                                                                                   | `{ classId, cls: ClassRosterSummary, lang, selectedStudentIds, selectedStudents: StudentRosterSummary[], allStudents: StudentRosterSummary[], disabled, onRefresh }`（Issue IKYMS2 起实体为白名单投影，不含 `password`/`private_notes`/`class_passcode`） |
| `student.row.panel`                     | `src/features/teacher/classes/ClassStudentsPanel.tsx`                                                                                   | `{ studentId, studentName, classId, lang }`                                                                                                                                                                                                               |
| `class.list.toolbar.action`             | `src/features/teacher/classes/ClassesView.tsx`                                                                                          | `{ classes: ClassRosterSummary[], selectedClassIds, lang, onRefresh, dispatcher }`                                                                                                                                                                        |
| `student.enroll.source`                 | `src/features/teacher/classes/ClassStudentsPanel.tsx`                                                                                   | `{ classId, classInfo: ClassRosterSummary, lang, onRefresh, dispatcher }`                                                                                                                                                                                 |
| `student.row.action`                    | `src/features/teacher/classes/ClassStudentsPanel.tsx`                                                                                   | `{ student: StudentRosterSummary, classId, lang, onRefresh, dispatcher }`                                                                                                                                                                                 |
| `student.row.badge`                     | `src/features/teacher/classes/ClassStudentsPanel.tsx`                                                                                   | `{ student: StudentRosterSummary, classId, lang }`                                                                                                                                                                                                        |
| `student.row.tab`（button 形态）        | `src/features/teacher/classes/ClassStudentsPanel.tsx`                                                                                   | `{ renderType, studentId, classId, lang, studentActiveTab, setStudentActiveTab }`                                                                                                                                                                         |
| `student.row.tab`（panel 形态）         | 同上                                                                                                                                    | `{ renderType, studentId, classId, student: StudentRosterSummary, lang, studentActiveTab }`                                                                                                                                                               |
| `student.settings.addon`                | 同上（「教学控制」Tab 尾部）                                                                                                            | `{ student: StudentRosterSummary, classId, lang, onRefresh, dispatcher }`                                                                                                                                                                                 |
| `student.roster.filter`                 | 同上（备忘分类过滤条右侧）                                                                                                              | `{ students: StudentRosterSummary[], rosterTagFilter, setRosterTagFilter, lang }`                                                                                                                                                                         |
| `student.roster.summary`                | 同上（花名册底部统计区）                                                                                                                | `{ classId, cls: ClassRosterSummary, students: StudentRosterSummary[], lang }`                                                                                                                                                                            |
| `class.list.batch.action`               | `src/features/teacher/classes/ClassesView.tsx`                                                                                          | `{ selectedClassIds, selectedClasses: ClassRosterSummary[], disabled, lang, onRefresh, dispatcher }`                                                                                                                                                      |
| `class.card.badge`                      | `src/features/teacher/classes/ClassRowHeader.tsx`                                                                                       | `{ cls: ClassRosterSummary, lang }`                                                                                                                                                                                                                       |
| `class.create.source`                   | `src/features/teacher/classes/ClassesView.tsx`（创建班级按钮旁）                                                                        | `{ lang, onRefresh, dispatcher }`                                                                                                                                                                                                                         |
| `editor.header.action`                  | `src/features/teacher/LessonEditorView.tsx`                                                                                             | `{ lessonId, currentLesson, lang, isReadOnly, onSave }`                                                                                                                                                                                                   |
| `editor.timeline_segment`               | `src/features/teacher/lesson-editor/SegmentEditorCard.tsx`                                                                              | `{ segment, lang, readOnly, onPatch }`（UI 附加面板）；`labelZh`+`labelEn` 的数据贡献另桥接环节类型注册表                                                                                                                                                 |
| `editor.palette_item`                   | `src/features/teacher/lesson-editor/LessonPalette.tsx`                                                                                  | `{ lang, onActivate, readOnly }`（自定义 UI）；数据贡献桥接 `paletteItemRegistry` 进入组件网格                                                                                                                                                            |
| `whiteboard.dock.plugin`                | `src/features/whiteboard/InteractiveWhiteboard.tsx`                                                                                     | `{ lessonId, classId, userRole, readOnly }`                                                                                                                                                                                                               |
| `whiteboard.canvas.widget`              | `src/features/whiteboard/InteractiveWhiteboard.tsx`                                                                                     | `{ lessonId, classId, userRole, readOnly }`                                                                                                                                                                                                               |
| `whiteboard.autosave.status`            | `src/features/teacher/LessonEditorView.tsx`                                                                                             | `{ lessonId, status, lastSavedTime }`                                                                                                                                                                                                                     |
| `whiteboard.autosave.action`            | `src/features/teacher/LessonEditorView.tsx`                                                                                             | `{ lessonId, flush }`                                                                                                                                                                                                                                     |
| `courseware.viewer.toolbar`             | `src/features/courseware/InteractiveCoursewareViewer.tsx`                                                                               | 无                                                                                                                                                                                                                                                        |
| `courseware.viewer.overlay`             | `src/features/courseware/InteractiveCoursewareViewer.tsx`                                                                               | 无                                                                                                                                                                                                                                                        |
| `courseware.host`                       | `src/features/courseware/CoursewareHost.tsx`（由 `GET /api/courseware/host` 决议）                                                      | 无（宿主接管：需 `replaces: 'builtin'` + 可选 `priority`；只声明 `entry` 时不接管，回落内置宿主）                                                                                                                                                         |
| `peer_review.rubric.dimension`          | `src/features/classroom/peer-review/PeerReviewRubricModal.tsx`、`src/features/classroom/peer-review/PeerReviewRubricStats.tsx`          | 无（仅 `route?`）                                                                                                                                                                                                                                         |
| `peer_review.badge`                     | `src/features/classroom/peer-review/PeerReviewMatrixPanel.tsx`                                                                          | 无（仅 `route?`）                                                                                                                                                                                                                                         |
| `peer_review.action`                    | `src/features/classroom/peer-review/PeerReviewTelemetryHeader.tsx`、`src/features/classroom/peer-review/PeerReviewLeaderboardPanel.tsx` | 无（仅 `route?`）                                                                                                                                                                                                                                         |
| `peer_review.showcase.widget`           | `src/features/classroom/peer-review/SpotlightDualWorkArena.tsx`                                                                         | `{ workA, workB, annotations, isAnonymous }`                                                                                                                                                                                                              |
| `peer_review.work.preview`              | `src/features/classroom/peer-review/SpotlightDualWorkArena.tsx`                                                                         | `{ work, slot, isAnonymous }`                                                                                                                                                                                                                             |
| `timetable.tab`（button 形态）          | `src/components/TimetableManager.tsx`                                                                                                   | `{ renderType: 'button', timetableActiveTab, setTimetableActiveTab }`                                                                                                                                                                                     |
| `timetable.tab`（panel 形态）           | `src/components/TimetableManager.tsx`                                                                                                   | `{ renderType: 'panel', timetableActiveTab, classes, lessons, lang, onSchedulesUpdated }`                                                                                                                                                                 |
| `admin.tab`（button 形态）              | `src/components/AdminPanel.tsx`                                                                                                         | `{ renderType: 'button', adminActiveTab, setAdminActiveTab }`                                                                                                                                                                                             |
| `admin.tab`（panel 形态）               | `src/components/AdminPanel.tsx`                                                                                                         | `{ renderType: 'panel', adminActiveTab, currentUserId, currentUserRole, lang, siteInfo }`                                                                                                                                                                 |
| `assignment.submission.preview`         | `src/components/StudentAssignmentEvalPanel.tsx`                                                                                         | `{ submission, studentId, lessonId, isSelf, lang }`                                                                                                                                                                                                       |
| `assignment.submission.actions`         | `src/components/StudentAssignmentEvalPanel.tsx`                                                                                         | `{ assignment, submission, studentId, lessonId, isSelf, lang, refresh }`                                                                                                                                                                                  |
| `assignment.file.preview`               | `src/components/AssignmentFilePreview.tsx`                                                                                              | `{ file, fileExtension, assignmentId, downloadUrl, inlineUrl, lang }`                                                                                                                                                                                     |
| `header.action`                         | `src/components/AppHeader.tsx`                                                                                                          | `{ session, currentRole, lang }`                                                                                                                                                                                                                          |
| `statusbar.item`                        | `src/components/AppStatusBar.tsx`（由 `src/App.tsx` 挂载；无插件贡献时不渲染）                                                          | `{ session, currentRole, lang, isOnline }`                                                                                                                                                                                                                |
| `whiteboard.renderer`                   | `src/features/whiteboard/InteractiveWhiteboard.tsx`                                                                                     | `{ element, elementId, elementType, data, width, height, isSelected, readOnly, userRole, lessonId, classId, onElementUpdate }`                                                                                                                            |
| `whiteboard.selection.toolbar`          | `src/features/whiteboard/InteractiveWhiteboard.tsx`                                                                                     | `{ element, elementId, elementType, data, lessonId, classId, readOnly, userRole, onElementUpdate, onOpenProperties, onDelete }`                                                                                                                           |
| `whiteboard.context_menu`               | `src/features/whiteboard/InteractiveWhiteboard.tsx`                                                                                     | `{ target, element, elementId, elementType, data, point, lessonId, classId, readOnly, userRole, onElementUpdate, onClose }`                                                                                                                               |
| `whiteboard.pagebar.action`             | `src/features/whiteboard/components/WhiteboardPageBar.tsx`                                                                              | `{ pages, currentPage, activeSegmentId, onSwitchPage }`                                                                                                                                                                                                   |
| `whiteboard.page_drawer.action`         | `src/features/whiteboard/components/WhiteboardPageBar.tsx`                                                                              | `{ pages, currentPage, activeSegmentId, onCloseDrawer }`                                                                                                                                                                                                  |
| `whiteboard.properties.addon`           | `src/features/whiteboard/components/WhiteboardPropertiesSidebar.tsx`                                                                    | `{ elementId, elementType, data, updateData, lessonId, isSyncing }`                                                                                                                                                                                       |
| `course.list.toolbar.action`            | `src/features/teacher/CourseManagement.tsx`                                                                                             | `{ selectedCourseIds, courses, lang, onRefresh }`                                                                                                                                                                                                         |
| `course.card.badge`                     | `src/features/teacher/CourseManagement.tsx`                                                                                             | `{ course, lang }`                                                                                                                                                                                                                                        |
| `course.card.action`                    | `src/features/teacher/CourseManagement.tsx`                                                                                             | `{ course, lang, onRefresh }`                                                                                                                                                                                                                             |
| `editor.segment.action`                 | `src/features/teacher/lesson-editor/SegmentEditorCard.tsx`                                                                              | `{ segment, lang, readOnly, onPatch, segmentId }`                                                                                                                                                                                                         |
| `classroom.alert.banner`                | `src/features/classroom/ClassroomInteractiveCockpit.tsx`                                                                                | `{ lessonId, classId, stage, lang }`                                                                                                                                                                                                                      |
| `classroom.cockpit.drawer.item`         | `src/features/classroom/ClassroomInteractiveCockpit.tsx`                                                                                | `{ lessonId, classId, stage, lang }`                                                                                                                                                                                                                      |
| `classroom.stage.display.ticker`        | `src/features/classroom/stage-display/StageDisplayPanel.tsx`                                                                            | `{ lessonId, lessonTitle, stage, data, lang }`                                                                                                                                                                                                            |
| `classroom.post_class.exporter`         | `src/features/classroom/PostClassWrapupView.tsx`                                                                                        | `{ lessonId, classId, summaryData, lang }`                                                                                                                                                                                                                |
| `timetable.toolbar.action`              | `src/components/TimetableManager.tsx`                                                                                                   | `{ schedules, currentWeekMonday, lang, onRefresh }`                                                                                                                                                                                                       |
| `timetable.card.badge`                  | `src/components/timetable/sub-views/TimetableCalendarView.tsx`                                                                          | `{ schedule, lang }`                                                                                                                                                                                                                                      |
| `computer_lab.toolbar.action`           | `src/components/ComputerLabManager.tsx`                                                                                                 | `{ activeLab, computerLabs, onRefresh, lang }`                                                                                                                                                                                                            |
| `computer_lab.seat.overlay`             | `src/components/ComputerLabManager.tsx`（occupied 与 empty 座位均渲染）                                                                 | `{ labId, row, col, seat, isOccupied, lang }`（空座位 `seat` 为 `null`）                                                                                                                                                                                  |
| `computer_lab.seating.toolbar`          | `src/components/ComputerLabManager.tsx`                                                                                                 | `{ labId, classId, assignedSeats, setAssignedSeats, lang }`                                                                                                                                                                                               |
| `computer_lab.unassigned.item`          | `src/components/ComputerLabManager.tsx`                                                                                                 | `{ student, classId, labId, lang }`                                                                                                                                                                                                                       |
| `computer_lab.seating.sidebar`          | `src/components/ComputerLabManager.tsx`                                                                                                 | `{ labId, classId, assignedSeats, unassignedStudents, lang }`                                                                                                                                                                                             |
| `computer_lab.seating.save_hook`        | `src/components/ComputerLabManager.tsx`（保存排座前命令式校验，不渲染）                                                                 | 命令 payload：`{ labId, classId, seats }`；`result.ok === false` 否决保存                                                                                                                                                                                 |
| `student.dashboard.hero_widget`         | `src/features/student/StudentDashboardPanel.tsx`                                                                                        | `{ studentId, students, studentDashboardData, lang }`                                                                                                                                                                                                     |
| `student.assignment.toolbar.action`     | `src/features/student/StudentAssignmentHeader.tsx`                                                                                      | `{ assignment }`                                                                                                                                                                                                                                          |
| `student.lesson.notes_addon`            | `src/features/student/StudentLessonView.tsx`                                                                                            | `{ lessonId, studentId, activeSegmentId, lang }`                                                                                                                                                                                                          |
| `student.lesson.toolbox`                | `src/features/student/StudentLessonView.tsx`                                                                                            | `{ lessonId, studentId, lang }`                                                                                                                                                                                                                           |
| `admin.dashboard.card`                  | `src/components/AdminPanel.tsx`                                                                                                         | `{ sqliteStats, lang }`                                                                                                                                                                                                                                   |
| `admin.user.action`                     | `src/components/AdminPanel.tsx`                                                                                                         | `{ users, filteredUsers, lang, onRefresh }`                                                                                                                                                                                                               |
| `header.status_pill`                    | `src/components/AppHeader.tsx`                                                                                                          | `{ dbConnected, dbStatus, lang }`                                                                                                                                                                                                                         |
| `ai_sidebar.tab`（button 形态）         | `src/features/shared/RightSidebar.tsx`                                                                                                  | `{ renderType: 'button', activeTab, setActiveTab, lang }`                                                                                                                                                                                                 |
| `ai_sidebar.tab`（panel 形态）          | `src/features/shared/RightSidebar.tsx`                                                                                                  | `{ renderType: 'panel', activeTab, lang }`                                                                                                                                                                                                                |
| `ai.prompt.template`                    | `src/features/shared/AiPromptTemplatePicker.tsx`（Agent 输入区模板选择器）                                                              | `{ title, description, category, prompt, parameters[{name,label,default}] }`（slotProps 即完整模板配置）                                                                                                                                                  |
| `ai.skill.provider`                     | `server/ai-agent.ts`（Agent 工具注入，非渲染槽位）                                                                                      | `{ id, name, description, commandType, parametersSchema? }`（经 commandBus 以插件 actor 派发）                                                                                                                                                            |
| `course.wizard.quick_apply`             | `src/features/modals/CourseWizardModal.tsx`                                                                                             | `{ lang, wizardCourseTitle, wizardCourseCategory, wizardCourseTimeline, setWizardCourseTimeline, addToast }`                                                                                                                                              |
| `assessment.list.card`                  | 教师 `AssessmentCenter.tsx` / 学生 `StudentAssessmentsView.tsx`（按 `viewer` 判别）                                                     | `viewer='teacher'`：`{ assessment, lang }`；`viewer='student'`：`{ assessment, attempt, lang }`                                                                                                                                                           |
| `assessment.attempt.toolbar`            | `src/features/assessment/student/StudentAssessmentsView.tsx`（顶部头部条）                                                              | `{ assignmentId, attemptId, lang }`                                                                                                                                                                                                                       |
| `assessment.stats.card`                 | `src/features/assessment/StatsPanel.tsx`                                                                                                | `{ assignmentId, stats, lang }`                                                                                                                                                                                                                           |
| `assessment.bank.toolbar.action`        | `src/features/assessment/QuestionBankPanel.tsx`                                                                                         | `{ filters, lang }`                                                                                                                                                                                                                                       |
| `assessment.bank.item.action`           | `QuestionBankPanel.tsx`（每条目行）                                                                                                     | `{ item: BankItemSummary, lang }`                                                                                                                                                                                                                         |
| `assessment.bank.import.source`         | `QuestionBankPanel.tsx`（新增题目卡片底部）                                                                                             | `{ lang }`                                                                                                                                                                                                                                                |
| `assessment.bank.filter`                | `QuestionBankPanel.tsx`（筛选栏）                                                                                                       | `{ activeFilters, onChange, lang }`                                                                                                                                                                                                                       |
| `assessment.bank.item.preview`          | `QuestionBankPanel.tsx`（条目预览展开区）                                                                                               | `{ item: BankItemSummary, lang }`                                                                                                                                                                                                                         |
| `assessment.editor.item.addon`          | `src/features/assessment/AssessmentEditor.tsx`（逐题卡片底部）                                                                          | `{ sensitiveAccess, assessmentId, item, sensitive?, lang }`（L2）                                                                                                                                                                                         |
| `assessment.editor.settings.addon`      | `AssessmentEditor.tsx`（测评设置底部）                                                                                                  | `{ assessmentId, kind, settings, readOnly, onPatch, lang }`                                                                                                                                                                                               |
| `assessment.publish.preflight`          | `AssessmentEditor.tsx`（发布区）                                                                                                        | `{ assessmentId, classId, itemCount, totalScore, onResult, lang }`                                                                                                                                                                                        |
| `assessment.grading.toolbar.action`     | `src/features/assessment/GradingPanel.tsx`（顶部）                                                                                      | `{ assignmentId, attempts, refresh, lang }`                                                                                                                                                                                                               |
| `assessment.grading.answer.addon`       | `GradingPanel.tsx`（逐题批改卡片底部）                                                                                                  | `{ sensitiveAccess, attemptId, item, sensitive?, onScoreChange, lang }`（L2）                                                                                                                                                                             |
| `assessment.stats.item.addon`           | `StatsPanel.tsx`（逐题统计行展开区）                                                                                                    | `{ assignmentId, item, lang }`                                                                                                                                                                                                                            |
| `assessment.attempt.question.addon`     | `StudentAssessmentsView.tsx`（每题作答区下方）                                                                                          | `{ assignmentId, attemptId, itemId, itemType, index, lang }`                                                                                                                                                                                              |
| `assessment.result.item.addon`          | `StudentAssessmentsView.tsx`（结果页逐题）                                                                                              | `{ sensitiveAccess, assignmentId, attemptId, item, sensitive?, lang }`                                                                                                                                                                                    |
| `assignment.grade.toolbar.action`       | `src/components/TeacherAssignmentGradePanel.tsx`                                                                                        | `{ lessonId, submissions, refresh, lang }`                                                                                                                                                                                                                |
| `assignment.grade.item.addon`           | `src/components/TeacherAssignmentGradePanel.tsx`（每个学生作答卡片内）                                                                  | `{ submission, studentId, lessonId, score, comment, isConfirmed, onScoreChange, onCommentChange, lang }`                                                                                                                                                  |
| `assignment.grade.rubric.addon`         | `src/components/TeacherAssignmentGradePanel.tsx`（评分权重区）                                                                          | `{ lessonId, defaultTeacherWeight, defaultPeerWeight, onTeacherWeightChange, lang }`                                                                                                                                                                      |
| `editor.segment.type_config`            | `src/features/teacher/lesson-editor/SegmentEditorCard.tsx`                                                                              | `{ segmentType, segment, lang, readOnly, onPatch }`                                                                                                                                                                                                       |
| `editor.timeline.node_badge`            | `SegmentEditorCard.tsx`（`isActive` 恒 `true`）、`TimelineRail.tsx`                                                                     | `{ segment, lang, isActive, isCompleted }`（`TimelineRail` 另传 `idx`）                                                                                                                                                                                   |
| `student.segment.badge`                 | `src/features/student/StudentLessonContentPanel.tsx`（白板）/ `src/features/student/mode-classroom/XueanStudentClassroom.tsx`（学案）   | `{ segment, idx, isActive, isLocked, studentId, lessonId, progressPercent, lang }`（学案壳不传 `idx`；`progressPercent` 为本人课节进度）                                                                                                                  |
| `student.segment.gate_fallback`         | `src/features/student/StudentLessonInteractionPanel.tsx`                                                                                | `{ lessonId, activeSegmentId, studentId, contentSegmentId, lang }`                                                                                                                                                                                        |
| `student.academic_year.metric_card`     | `src/features/student/StudentAcademicYearComparison.tsx`                                                                                | `{ studentId, comparisonData, selectedYears, lang }`                                                                                                                                                                                                      |
| `classroom.active_segment.main`         | `src/components/LiveClassroomView.tsx`（活跃环节主工作区，含兜底分支）                                                                  | `{ segment, lessonId, classId, lang, onRefresh, flow }`                                                                                                                                                                                                   |
| `classroom.active_segment.student_main` | `src/features/student/StudentLessonView.tsx`（学生端对称工作区，按 segment.type 路由）                                                  | `{ segment, lessonId, classId, lang, flow, studentId, studentName }`                                                                                                                                                                                      |
| `classroom.prep`                        | `src/features/classroom/mode-pack/ModePackPrepShell.tsx`（**仅第三方模式包**整块备课面；内置编辑器改用 `classroom.prep.addon`）         | `{ packId, prepContributionId, segment, lessonId, lang }`                                                                                                                                                                                                 |
| `classroom.prep.addon`                  | `src/features/teacher/LessonEditorView.tsx` / `src/features/teacher/xuean/XueanEditor.tsx`（内置备课面顶栏追加）                        | `{ packId, prepContributionId, segment, lessonId, isReadOnly?, lang }`                                                                                                                                                                                    |
| `classroom.outline`                     | `src/features/classroom/ClassroomTimelineSidebar.tsx`（第三方模式包课中大纲**替换**；内置白板页列表 / 学案活动大纲**追加**渲染）        | `{ packId, outlineContributionId, segment, lessonId, lang }`                                                                                                                                                                                              |
| `classroom.outline.page_action`         | `src/features/classroom/ClassroomTimelineSidebar.tsx`（白板页大纲**每行**页级操作，点击不切页）                                         | `{ page, pageIndex, isActive, segment, lessonId, segmentProgress, lang }`（`segmentProgress` 为所在环节的班级完成度，无数据时 `null`）                                                                                                                    |
| `classroom.outline.activity_action`     | `src/features/classroom/ClassroomTimelineSidebar.tsx`（学案活动大纲**每行**操作）                                                       | `{ activity, activityIndex, segment, lessonId, lang }`                                                                                                                                                                                                    |
| `timetable.import.source`               | `src/components/timetable/sub-views/TimetableOcrView.tsx`                                                                               | `{ lang, onImportEntries }`                                                                                                                                                                                                                               |
| `timetable.entry.action`                | `src/components/timetable/sub-views/TimetableCalendarView.tsx`（周历卡片 + 列表行两处）                                                 | `{ schedule, lang, onEdit }`                                                                                                                                                                                                                              |
| `header.async_task.item`                | `src/components/AppHeader.tsx`                                                                                                          | `{ lang, activeRole, teacherTab, setTeacherTab }`                                                                                                                                                                                                         |
| `command_palette.item`                  | `src/features/command-palette/command-palette.tsx`（数据型，宿主渲染命令项）                                                            | `{ title, description, category, keywords, commandType, payload, shortcut }`                                                                                                                                                                              |
| `quick_insert.item`                     | `src/features/quick-insert/quick-insert-menu.tsx`（数据型，宿主渲染斜杠菜单项）                                                         | `{ title, description, category, keywords, commandType, payload }`                                                                                                                                                                                        |
| `classroom.toolbar.quick_action`        | `src/features/classroom/ClassroomToolbarQuickActions.tsx`                                                                               | `{ lessonId, lang }`                                                                                                                                                                                                                                      |
| `classroom.monitor.header_action`       | `src/components/LiveClassroomView.tsx`（右侧「学生专注力监控」栏标题区）                                                                | `{ lessonId, classId, studentCount, onlineCount, lang }`                                                                                                                                                                                                  |
| `classroom.submissions.toolbar`         | `src/features/classroom/LiveSubmissionsPanel.tsx`                                                                                       | `{ lessonId, classId, count, lang }`                                                                                                                                                                                                                      |
| `classroom.top_performers.action`       | `src/features/teacher/TopPerformersWidget.tsx`                                                                                          | `{ lessonId, classId, performersCount, lang }`                                                                                                                                                                                                            |
| `classroom.showcase_diff.action`        | `src/features/classroom/showcase-diff/ShowcaseDiffModal.tsx`                                                                            | `{ selectedIds, layout, worksCount, isAnonymous, lang }`                                                                                                                                                                                                  |
| `classroom.macro_runner.action`         | `src/features/classroom/ecosystem/macro-engine/ClassroomMacroRunnerModal.tsx`                                                           | `{ selectedMacroId, status, lessonId, classId }`                                                                                                                                                                                                          |
| `classroom.hardware_bridge.addon`       | `src/features/classroom/ecosystem/hardware-bridge/HardwareBridgeSettingsModal.tsx`                                                      | `{ simEnabled, eventCount }`                                                                                                                                                                                                                              |
| `classroom.sessions.action`             | `src/features/classroom/ClassroomSessionManager.tsx`                                                                                    | `{ totalSessions, lang }`                                                                                                                                                                                                                                 |
| `xuean.activity.editor`                 | `src/features/teacher/xuean/XueanActivitiesPanel.tsx`（活动编辑弹窗内，仅当 `activityType` 命中插件类型）                               | `{ activityType, activity, lessonId, onSaved }`                                                                                                                                                                                                           |
| `xuean.activity.student`                | `src/features/student/xuean/StudentXueanView.tsx`（学生学案活动卡片，仅当 `activity.type` 命中插件类型）                                | `{ activity, activityType, lessonId, progress, studentId, classId, lang }`                                                                                                                                                                                |
| `xuean.activity.teacher`                | `src/features/teacher/xuean/ProgressPanel.tsx`（教师课中展开某个活动时，仅当 `activityType` 命中插件类型）                              | `{ activity, activityType, lessonId, classId, summary, expanded, progress, revision }`（`progress` 为逐生进度快照，含未上报学生的空行）                                                                                                                   |
| `xuean.editor.toolbar`                  | `XueanActivitiesPanel.tsx`（编排器标题行右侧）                                                                                          | `{ lessonId, activities, refresh, lang }`                                                                                                                                                                                                                 |
| `xuean.activity.card.action`            | `XueanActivitiesPanel.tsx`（活动卡片操作区）                                                                                            | `{ activity, index, lang, commandPayload }`                                                                                                                                                                                                               |
| `xuean.activity.card.badge`             | `XueanActivitiesPanel.tsx`（活动卡片状态角标行）                                                                                        | `{ activity, index, lang }`                                                                                                                                                                                                                               |
| `xuean.activity.editor.footer`          | `XueanActivitiesPanel.tsx`（活动编辑弹窗底部操作栏，按 `activityType` 分发）                                                            | `{ activityType, activity, lessonId, onSaved, commandPayload, lang }`                                                                                                                                                                                     |
| `xuean.activity.editor.section`         | `XueanActivitiesPanel.tsx` 的 `FormSection`（编辑弹窗的 6 个分组内，按 `sectionId` 分发）                                               | `{ sectionId, activityType, activity, lessonId, onSaved, commandPayload, lang }`                                                                                                                                                                          |
| `xuean.courseware.card.action`          | `SelectedCoursewareCard.tsx`（已选课件卡的操作区，紧邻「更换 / 解绑」）                                                                 | `{ coursewareUuid, coursewareName, activityId, lessonId, lang, commandPayload }`                                                                                                                                                                          |
| `xuean.activity.student.addon`          | `StudentXueanView.tsx`（学生活动卡片底部，按 `activityType` 分发）                                                                      | `{ activity, activityType, lessonId, progress, lang }`                                                                                                                                                                                                    |
| `xuean.progress.summary`                | `StudentXueanView.tsx`（学案头部进度条旁）                                                                                              | `{ lessonId, completedCount, total, percent, lang }`                                                                                                                                                                                                      |
| `xuean.home.block`                      | `StudentXueanView.tsx`（学案首页块区域，整块渲染一次）                                                                                  | `{ lessonId, blocks, lang }`                                                                                                                                                                                                                              |

#### 1.1 锚点槽位（`anchor:*`，8 个）

`ExtensionPointRenderer` 在锚点按钮前后各渲染一次，用 `placement` prop 过滤：

| 锚点                                     | 调用点                                                                                             |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `anchor:whiteboard-toolbar:rollcall`     | `src/features/whiteboard/components/WhiteboardToolbar.tsx`                                         |
| `anchor:whiteboard-toolbar:presentation` | 同上                                                                                               |
| `anchor:whiteboard-toolbar:math-graph`   | 同上                                                                                               |
| `anchor:whiteboard-toolbar:code-sandbox` | 同上                                                                                               |
| `anchor:whiteboard-toolbar:courseware`   | 同上                                                                                               |
| `anchor:whiteboard-toolbar:ai-tutor`     | 同上                                                                                               |
| `anchor:whiteboard-toolbar:grid`         | 同上                                                                                               |
| `anchor:classroom-attribution:awards`    | `src/features/classroom/ClassroomAttributionModal.tsx`（`slotProps={{ student, onAwardPoints }}`） |

#### 1.2 历史幽灵槽位激活与归零记录（记录时点：120 个声明 / 116 个有渲染调用点）

平台在早期版本中曾存在 14 个在 `ExtensionSlot` 中声明但未挂载渲染的幽灵槽位，现已全部挂载；本次全域扩展另新增 20 个业务扩展槽位（含与国家智慧教育平台直连的能力）。当前 120 个声明槽位中，116 个有 `<ExtensionPointRenderer>` 生产调用点，剩余 4 个是数据型 / 服务端消费槽位（`command_palette.item` / `quick_insert.item` / `ai.prompt.template` / `ai.skill.provider`），不经过渲染器：

- **基础与课堂历史槽位全面激活**：`nav.user_menu`（顶部用户菜单）、`student.lesson.tool`（学生随堂工具）、`teacher.panel`（教师独立全宽面板）、`global.setting`（全局设置页）、`classroom.header.action`（中控顶栏动作）、`classroom.collab.canvas`（小组协作画布工具）、`classroom.barometer.metric`（晴雨表指标）、`classroom.agenda.action`（环节操作卡片）、`whiteboard.dock.plugin`（白板左下悬浮坞）、`whiteboard.canvas.widget`（白板画布任务卡片）、`classroom.audit.event`（审计事件流）、`classroom.seating.seat_actions`（机房座位右键菜单）、`editor.timeline_segment`（步骤形态扩展）、`editor.palette_item`（白板扩展图元卡片）；
- **全域 20 个业务槽位全新落地（含国家智慧教育平台直连）**：
  - 备课中心与课程库：`course.list.toolbar.action`、`course.card.badge`、`course.card.action`、`editor.segment.action`；
  - 课堂互动与执教大屏：`classroom.alert.banner`、`classroom.cockpit.drawer.item`、`classroom.stage.display.ticker`、`classroom.post_class.exporter`；
  - 课表与机房管理：`timetable.toolbar.action`、`timetable.card.badge`、`computer_lab.toolbar.action`、`computer_lab.seat.overlay`；
  - 学生学习门户与作业闭环：`student.dashboard.hero_widget`、`student.assignment.toolbar.action`、`student.lesson.notes_addon`、`student.lesson.toolbox`；
  - 管理后台与全域底座：`admin.dashboard.card`、`admin.user.action`、`header.status_pill`；
  - AI 助手侧边栏：`ai_sidebar.tab`；
- **无渲染调用点的 `ExtensionSlot` 成员：4 个**（记录时点）：均为数据型或服务端消费槽位，契约见 §12.7；其余 116 个均具备前端宿主消费方、Props 透传与上下文隔离。

---

## 1.1 扩展槽位的宿主布局上下文与容器契约（Layout & Container Contracts）

在开发第三方插件 UI 或沙箱视图（`view`）时，**必须严格遵守目标槽位的宿主布局上下文与容器契约**。若忽略宿主 Flex/Grid 布局环境，直接编写默认块级样式，会导致宿主关键工作区被挤压坍塌（例如白板宽度被压缩至 0px）或多插件组件相互遮挡。

### 1.1.1 槽位容器语义分类（layoutVariant）

平台将扩展槽位（当前 177 个，以 `docs/agent/contracts/slots.json` 为准）按照挂载上下文的容器模型划分为 4 种语义类型：

| 容器语义分类 (`layoutVariant`)                           | 核心特征与宿主环境                                                                                                    | 典型槽位                                                                                          | 插件视图样式规范与禁止项                                                                                                                                                                                                                                                                                                                                                                           |
| :------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`Panel`（页面级 / Tab 内部面板）**                     | 独占 Tab 视口或宿主主展示区，宿主提供外层滚动容器与尺寸约束                                                           | `teacher.tab`<br/>`teacher.panel`<br/>`admin.tab`<br/>`class.tab`<br/>`timetable.tab`             | • **规范**：占满容器视口（`w-full h-full`），推荐使用 `flex flex-col min-h-0` 组织内部滚动。<br/>• **沙箱视图**：沙箱 iframe 自带 `w-full h-full` 挂载。                                                                                                                                                                                                                                           |
| **`WhiteboardWidget`（白板画布卡片挂件）**               | 挂载于白板画布内的图元卡片，必须由白板外框 `WidgetFrame` 承载                                                         | `teacher.dashboard.widget`<br/>`student.view`<br/>`whiteboard.canvas.widget`                      | • **规范**：内部尺寸由卡片图元配置或用户拖拽拉伸决定，必须适配不同缩放级别。<br/>• **沙箱视图**：从 v0.7.7+ 起由 `PluginCardRenderer` 自动渲染为 `<PluginSandboxIframeView variant="panel" />`，第三方 process 模式插件无需加入白名单即可原生呈现。                                                                                                                                                |
| **`FloatingOverlay`（视口浮层 / HUD / 抽屉）**           | 悬浮于当前视口之上的辅助窗口，与主工作区（白板/课件）处于并列 DOM 树（如 `App.tsx` 的横向 Flex 容器 `flex h-screen`） | `student.classroom.overlay`<br/>`stage.display.overlay`<br/>`student.quick_actions.fab`           | • **铁律约束**：**严禁**写撑满整行/整列的块级面板（如 `w-full h-full`、`flex-1`）！作为 Flex Item 会将并列的主白板工作区挤占至 0 宽度（恶性 Bug：“学生端一弹浮层，白板就消失了”）。<br/>• **规范**：**必须**使用固定定位（`position: fixed`，如 `fixed right-4 bottom-4 z-50`），彻底脱离常规 Flex 流。<br/>• **多插件避让**：同槽位挂载多个插件时，视图应设计为收起态/小浮标，提供展开/拖拽避让。 |
| **`ActionItem` / `Badge` / `Toolbar`（行内工具与徽章）** | 行内或工具栏 Flex 容器内部的小型操作按钮、指示徽章或胶囊                                                              | `classroom.topbar.action`<br/>`header.action`<br/>`course.card.badge`<br/>`editor.segment.action` | • **规范**：保持紧凑内联尺寸（如 `h-8 px-2 flex items-center`），避免破坏工具栏高度与折行。                                                                                                                                                                                                                                                                                                        |

> **白板布局与槽位的关系（IKVM1N）**：白板工具栏、分页器、大纲抽屉与属性检查器的容器层停靠位置可由主题包 `layouts.whiteboard` 声明（见 [`docs/architecture/theming-system.md`](../architecture/theming-system.md) §6.2.1），可选值为工具栏 `top / left / floating`、分页条 `top / bottom / hidden`、大纲 `overlay / docked`、属性栏 `side / bottom / hidden`。槽位名称、`slotProps` 与挂载点均不随布局键改变；插件视图不得假定自己固定出现在顶部或右侧，应保持紧凑内联尺寸并让宿主容器决定方向。

### 1.1.2 浮层页面高度通信契约（window.OpenLearnPluginBridge.ui.resize）

沙箱视图（`view`）运行在独立的不透明源 `<iframe>` 中，宿主无法直接根据 iframe 内部 DOM 树计算其自适应高度。为了防止浮层内容出现截断或内外双重滚动条，浮层视图必须遵循如下高度伸缩契约：

1. **高度通信调用**：当浮层从折叠态展开、切换 Tab、或列表条目动态增减时，插件在视图中调用：
   ```javascript
   // 参数为像素数值（例如 180、360、520）
   window.OpenLearnPluginBridge.ui.resize(heightInPixels);
   ```
2. **宿主响应机制**：宿主 `PluginSandboxIframeView` 监听 `ol-plugin-view` 通道派发的 `resize` 消息后，动态同步更新外层 iframe 容器的 `containerStyle.height`（默认保底 180px）。
3. **最佳实践**：
   - 浮层折叠为微型按钮或胶囊时，调用 `resize(40)` 或 `resize(48)`；
   - 浮层展开为便签面板或答题面板时，调用 `resize(420)`；
   - 折叠时恢复高度，实现与宿主界面的流畅响应式契约。

---

## 2. 各槽位组件收到的 Props（实际注入）

渲染机制（`src/plugin-host/extension-point-renderer.tsx`）：

```typescript
React.createElement(resolveExtensionComponent(ext), {
  route: ext.route || route,
  lessonId,
  classId, // 宿主统一注入的课堂上下文（v0.2.8+）
  ...ext.slotProps,
  ...slotProps,
});
```

组件始终收到（合并顺序，后者覆盖前者）：

1. `route?: string` —— 来自 `ext.route` 或渲染器 `route` prop
2. `lessonId` / `classId` —— 宿主统一注入的当前课程/班级（`string | null`，见 §3）
3. `...ext.slotProps` —— 插件注册时声明的任意额外 props
4. `...slotProps` —— 宿主在调用点传入的 props

组件类型为 `React.ComponentType<any>`（`src/plugin-host/types.ts`）。

### 各槽位实际 props

所有经 `ExtensionPointRenderer` 渲染的槽位组件都收到 `{ lessonId, classId, route? }`（v0.2.8 起由渲染器统一注入），此外：

- **`student.view`**：`src/features/student/StudentDashboardPanel.tsx` 调用点额外注入 `{ studentId }`（注意 `src/features/student-workspace/widgets/student-default-widgets.tsx` 的 `StudentPluginWidgets` 调用点不注入 `studentId`）。
- **`teacher.tab`**：
  - `renderType === 'button'`（`src/plugin-host/extension-point-renderer.tsx`）：渲染器**不渲染插件主面板组件**，而是自行合成与系统内置 `NavButton` 视觉一致的侧边栏导航按钮。v0.5.1 起通过 `PluginIconRenderer` 解析并呈现插件自定义图标（优先取 `ext.icon`，次取 manifest `icon`，支持 Lucide 图标名、Emoji 符号、图片 URL 与 React 组件），且按 `position` 升序排列。
  - `renderType === 'panel'`（`src/components/PluginTabPanel.tsx`）：组件收到 `{ renderType: 'panel', lessonId, classId }`。
- **`nav.item`**（数据型贡献，不经 `ExtensionPointRenderer`；`src/features/navigation/navigation-registry.ts` 的 `resolveNavigationItems` 消费）：条目声明 `{ id, label, labelEn?, icon?, group, position?, tab, view?, visibility?: { roles? }, hide?, replaces? }`。`NavigationSidebar` 从 `usePluginHostStore.extensionPoints.get('nav.item')` 读取并合并进统一导航；`hide` / `replaces` 作用于内置项 id，但 `PROTECTED_NAV_ITEM_IDS`（Phase 0 契约）中的出口不可隐藏或替换。`visibility` 只做 UI 视角求交，**不授予任何权限**，服务端门禁仍是唯一授权来源。
  - `group: 'admin'` 的条目由 `AdminPanel` 的 `resolveAdminModules()` 消费，作为管理后台模块出现在页内目录（不进入教师工作区侧边栏）；其 tab 自动取 `plugin:<pluginId>/<id>`，面板内容仍由既有 `admin.tab` 的 `renderType: 'panel'` 通道提供，受 `PROTECTED_ADMIN_MODULE_IDS` 保护。
- **`classroom.tool`**（`src/features/whiteboard/components/WhiteboardToolbar.tsx`）：`{ lessonId, classId, route? }`。
- **`teacher.dashboard.widget`**（`src/features/teacher/Dashboard.tsx`）：`{ lessonId, classId, route? }`（可见性由 `dashboardVisibility` store 按插件控制）。
- **`help.plugin_docs`**（`src/features/teacher/help/PluginDocsViewer.tsx`）：`{ lessonId, classId, route? }`。

### 注册配置形态（即插件声明时的类型，`src/plugin-host/types.ts` 的 `ExtensionPointConfig`）

```typescript
interface ExtensionPointConfig {
  id: string;
  label: string;
  icon?: string;
  component: () => Promise<{ default: React.ComponentType<any> }>;
  position?: number;
  pluginId: string;
  group?: 'teaching' | 'management' | 'analytics' | 'extension' | string;
  badge?: number | string;
  rolesAllowed?: ('admin' | 'teacher' | 'student')[];
  route?: string;
  slotProps?: Record<string, any>; // 合并进组件的任意额外 props
  placement?: 'before' | 'after'; // v0.2.6: 锚点槽位专用，相对宿主锚点按钮的位置（默认 'after'）
  render?: (props?: Record<string, any>) => React.ReactNode; // v3: 可选自定义渲染函数（非组件式扩展点）
}
```

### manifest `contributes` 配置形态（**仅元数据，不挂载组件**）

```typescript
interface ClassroomToolConfig {
  id: string;
  name: string;
  icon?: string;
  description?: string;
  commandType: string;
  payload?: Record<string, unknown>;
}
interface TeacherTabConfig {
  id: string;
  label: string;
  icon?: string;
  position?: number;
}
interface DashboardWidgetConfig {
  id: string;
  label: string;
  icon?: string;
  position?: number;
}
interface StudentViewConfig {
  id: string;
  label: string;
  icon?: string;
  route?: string;
}
interface StudentLessonToolConfig {
  id: string;
  label: string;
  icon?: string;
}
interface AnchorToolConfig {
  id: string;
  label: string;
  icon?: string;
  placement?: 'before' | 'after';
}
interface HelpDocConfig {
  id: string;
  title: string;
  description?: string;
  markdownUrl?: string;
}
```

> `manifest.contributes` 仅存入 `ContributionRegistry` 供管理端预览，前端 `ExtensionPointRenderer` 读取的是 zustand `usePluginHostStore`（`src/plugin-host/plugin-host-store.ts`），**不是** contribution registry。

---

## 3. 宿主注入了哪些上下文？（如何获取 user/role/lessonId/classId/socket）

**没有**包裹插件组件的 per-slot Provider 注入 `userId` / `role` / `socket`。自 v0.2.8 起，宿主**统一注入**以下课堂上下文：

1. **React Props（渲染时）** —— 见 §2。所有扩展点组件收到 `lessonId`（当前课程，`string | null`，源 `appStore.selectedLesson`）与 `classId`（当前班级，`string | null`，源 `appStore.liveClassSelectedClassId`）；`student.view` 调用点额外注入 `studentId`；`teacher.tab` panel 形态额外收到 `renderType: 'panel'`。
2. **`ctx.context`（激活时 / 非渲染场景）** —— `FrontendPluginContext` 新增只读快照 + 订阅（v0.2.8）：
   ```typescript
   context?: {
     get(): { lessonId: string | null; classId: string | null };
     subscribe(cb: (ctx: { lessonId: string | null; classId: string | null }) => void): () => void;
   };
   ```
   用于事件回调、命令处理等非 React 组件场景读取当前课程/班级。
3. **React Context `PluginHostProvider`** —— `src/main.tsx` 包裹整个应用。组件内调用 `usePluginHost()`（`src/plugin-host/plugin-host-context.tsx`）获取 `FrontendPluginHost`。
4. **`FrontendPluginContext`**（即 `activate` 收到的 `ctx`，也是 `usePluginHost()` 暴露的内容，`src/plugin-host/types.ts`）：
   ```typescript
   interface FrontendPluginContext {
     services: {
       frontendApi: IFrontendAPI;       // get/post/del 访问后端
       socketService: ISocketService;   // emit/on/off/disconnect（非原生 socket.io Socket）
       uiService: IUIService;           // showToast/showModal/closeModal/downloadFile
       storageService: IStorageService; // get/set/delete/clear（字符串 KV）
     };
     pluginId: string;
     manifest: FrontendPluginManifest;
     ui: { registerExtensionPoint; unregisterExtensionPoint; registerFullscreenRenderer; registerPropertyEditor; registerCoursewareSource; unregisterCoursewareSource; registerPaletteItem; unregisterPaletteItem; registerSegmentType; unregisterSegmentType; /* ... */ };
     invokeCommand<T>(type: string, payload?: unknown): Promise<T>;
     navigation: { getTeacherTab; setTeacherTab; subscribeTeacherTab };
     context: { get; subscribe };        // v0.2.8 课堂上下文
     registerPanel? / registerMenu? / registerToolbarButton?; // 兼容 shim
   }
   ```
   `ISocketService` 为 `emit/on/off/disconnect` 的薄封装（`src/plugin-host/types.ts`），**不是**原生 `Socket`。`FrontendPluginContext` 上**没有** `auth` / `user` / `role` 字段。

**结论**：当前课程/班级由宿主统一注入——渲染场景读 `props.lessonId` / `props.classId`，非渲染场景用 `ctx.context.get()` / `ctx.context.subscribe()`。当前用户/角色/原生 `socket` 仍**不注入**：插件需通过 `usePluginHost()` → `services` 或 `ctx.services` 自行获取（**不要**尝试 `import { useAppStore } from '@/...'`——`@/` 别名是宿主内部路径，第三方插件打包时不可解析）。唯一的身份门控是声明式 `rolesAllowed`（`src/plugin-host/types.ts`），在**渲染时**按当前 `activeRole` 过滤，而非注册时。注意 `activeRole` 只有 `teacher` / `student` 两个取值：只声明 `['admin']` 的扩展当前不会被任何界面渲染。

---

## 4. 插件如何声明目标槽位

存在**两套机制**：

### A. 命令式 React 组件注册（真正挂载 UI）

前端插件模块导出形状（`src/plugin-host/plugin-host.ts` 的 `PluginModule`）：

```typescript
export interface PluginModule {
  default?: {
    manifest: FrontendPluginManifest;
    activate: (ctx: FrontendPluginContext) => Promise<void>;
    deactivate?: () => Promise<void>;
  };
  manifest?: FrontendPluginManifest;
  activate?: (ctx: FrontendPluginContext) => Promise<void>;
  deactivate?: () => Promise<void>;
}
```

在 `activate(ctx)` 内调用 `ctx.ui.registerExtensionPoint(slot, config)`（签名见 `src/plugin-host/types.ts` 的 `FrontendPluginContext.ui`，实现在 `src/plugin-host/plugin-host.ts` 的 `activate`）。兼容 shim：

- `ctx.registerPanel(config)` → 槽位 `config.slot || 'teacher.dashboard.widget'`
- `ctx.registerMenu(config)` → 槽位 `config.slot || 'teacher.panel'`
- `ctx.registerToolbarButton(config)` → 槽位硬编码为 `classroom.tool`（不接受 `config.slot`）

此外 `manifest.classroomTools` 项在激活时**自动注册**为 `classroom.tool` 扩展点（`src/plugin-host/plugin-host.ts` 的 `activate` 内的 classroomTools 桥接段），但组件为 `() => null` 占位——它们是命令触发的工具栏按钮，而非 React 面板。

### B. 声明式 manifest `contributes`（仅元数据层）

`packages/plugin-sdk/openlearn.d.ts` 的 `Manifest.contributes?: Record<string, any>`，经 `packages/core/esm-loader/manifest-schema.ts` 的 `contributesSchema` 校验为按槽位名索引的对象（每个值是该槽位专属的 Zod 对象数组）。存入 `ContributionRegistry` 供管理端预览，**不挂载 React 组件**。

> 最后更新：2026-07-26

---

## 5. 白板全屏渲染器注册表 (`fullscreenRendererRegistry`)

**注册表位置**：`src/features/whiteboard/fullscreen/FullscreenRendererRegistry.tsx`

插件在 `activate(ctx)` 内通过 `ctx.ui.registerFullscreenRenderer(type, renderer)` 为白板组件类型注册自定义全屏视图。白板中点击组件的最大化按钮时，`FullscreenOverlay` 优先查询注册表；若无匹配，自动使用智能默认渲染器。

> ⚠️ **第三方可达性（v3.5）**：`fullscreenRendererRegistry` 单例是**宿主内部对象**，第三方插件**不能** `import { fullscreenRendererRegistry } from '@/features/whiteboard/fullscreen'`（`@/` 是宿主 Vite 别名，插件打包时无法解析，且运行时无此全局）。唯一正确入口是 `activate(ctx)` 注入的 `ctx.ui.registerFullscreenRenderer`。类型 `FullscreenRendererProps` 从 `@openlearn/plugin-sdk` 导入（type-only）。

### 使用方式

```tsx
import type { FullscreenRendererProps } from '@openlearn/plugin-sdk';

async function activate(ctx) {
  ctx.ui.registerFullscreenRenderer(
    'ext-my-plugin/widget',
    ({ data, onClose, containerSize, lessonId }: FullscreenRendererProps) => (
      <div className="flex flex-col items-center justify-center h-full">
        <h2>{data.title}</h2>
        <p>{data.content}</p>
      </div>
    ),
  );
}
```

同理可调用 `ctx.ui.unregisterFullscreenRenderer(type)`；插件停用/卸载时宿主自动清理其注册，无需手动注销。

### Props 类型 (`FullscreenRendererProps`)

```typescript
{
  elementType: string;
  data: Record<string, any>;
  onClose: () => void;
  containerSize: { width: number; height: number };
  lessonId: string;
}
```

### 默认兜底渲染

未注册的类型自动使用 `src/features/whiteboard/fullscreen/FullscreenRendererRegistry.tsx` 中的 `DefaultFullscreenRenderer`，按优先级检测 `data` 字段：
`code` → 代码编辑器 / `markdown` → Markdown 预览 / `question` + `options` → 测验视图 / `text` → 文本展示 / `url` → 外链 / `src` → 图片 / `coursewareUuid` → iframe 课件 / `equation` → 公式 / 无可识别字段 → JSON 摘要。

全屏 overlay 通过 `createPortal` 渲染到 `document.body`，使用 `fixed` 定位覆盖整个浏览器视口，支持 ESC 键和右上角关闭按钮退出。

---

## 6. 白板属性编辑器注册表 (`propertyEditorRegistry`)

**注册表位置**：`src/features/whiteboard/properties/PropertyEditorRegistry.tsx`

插件在 `activate(ctx)` 内通过 `ctx.ui.registerPropertyEditor(type, editor)` 为白板组件类型注册自定义属性编辑器，在白板右侧属性面板中渲染。

> ⚠️ **第三方可达性（v3.5）**：同 §5，`propertyEditorRegistry` 是宿主内部单例，第三方插件不能 `import`。唯一正确入口是 `ctx.ui.registerPropertyEditor`。类型 `PropertyEditorProps` 从 `@openlearn/plugin-sdk` 导入（type-only）。

### 使用方式

```tsx
import type { PropertyEditorProps } from '@openlearn/plugin-sdk';

async function activate(ctx) {
  ctx.ui.registerPropertyEditor(
    'ext-my-plugin/widget',
    ({ data, updateData, elementId, lessonId }: PropertyEditorProps) => (
      <div className="space-y-3">
        <label className="block text-[10px] text-slate-400 font-semibold mb-1">标题</label>
        <input
          value={data.title || ''}
          onChange={(e) => updateData({ title: e.target.value })}
          className="w-full p-2 border border-slate-200 rounded-lg text-xs"
        />
      </div>
    ),
  );
}
```

### Props 类型 (`PropertyEditorProps`)

```typescript
{
  elementId: string;
  elementType: string;
  data: Record<string, any>;          // 当前元素属性（可读写副本）
  updateData: (partial: Record<string, any>) => void;  // 更新属性，自动同步到后端
  lessonId: string;
  onClose: () => void;
}
```

调用 `updateData(partial)` 会立即触发本地状态更新 + 持久化到 SQLite。通用属性（x 坐标、y 坐标、宽度、高度）和删除按钮由平台统一渲染，插件无需关心。

---

## 7. 课件内容源扩展 (`coursewareSourceRegistry`)

插件可以为白板 `html-applet` 组件接入自定义内容后端（如 OAuth 授权的第三方课件平台、私有资源网关）。

### 使用方式

```typescript
import type { CoursewareSourceLoader } from '@openlearn/plugin-sdk';

async function activate(ctx) {
  ctx.ui.registerCoursewareSource({
    id: 'ext-moodle/courseware',
    resolve: (data, { lessonId }) =>
      data.sourceType === 'moodle' ? `https://moodle.example.com/course/${data.sourceId}?lesson=${lessonId}` : null,
  } satisfies CoursewareSourceLoader);
}
```

- `resolve(data, { lessonId })` 返回 iframe 的 `src` URL；无法处理时返回 `null`。
- 内容源优先级：`coursewareUuid` > `resourceId` > **插件自定义内容源** > `code`（`srcDoc`）。
- 停用/卸载时宿主自动清理插件注册的 loader；`ctx.ui.unregisterCoursewareSource(id)` 可手动注销。
- `HtmlAppletPayload` 约定字段 `sourceType` / `sourceId` 供插件 loader 识别。

## 8. LMS Bridge 双向通信

课件运行在沙箱 iframe 内，通过注入的 `window.LMS` 与宿主双向通信：

| 方法                                   | 方向      | 说明                                            |
| -------------------------------------- | --------- | ----------------------------------------------- |
| `LMS.submit(data)` / `finish(data)`    | 课件→宿主 | 提交成绩/终态（status=completed），返回 Promise |
| `LMS.saveProgress(data)`               | 课件→宿主 | 保存进度（status=inprogress），返回 Promise     |
| `LMS.log(event, data)`                 | 课件→宿主 | 遥测日志，返回 Promise                          |
| `LMS.setConfig(config)`                | 课件→宿主 | 上报配置/元数据，返回 Promise                   |
| `LMS.getProgress()`                    | 课件→宿主 | 请求恢复上次进度（Promise）                     |
| `LMS.on(event, cb)` / `off`            | 宿主→课件 | 订阅宿主下发指令                                |
| `LMS.getStudent()` / `getCourseware()` | 同步      | 读取上下文                                      |
| `LMS.getContext()`                     | 同步      | 读取宿主下发的课堂上下文                        |
| `LMS.version` / `LMS.capabilities`     | 只读      | 协议版本与能力清单                              |
| `LMS.ready()`                          | 课件→宿主 | 手动重发握手（SDK 初始化时自动发送）            |

宿主侧 `sendCommandToCourseware(iframe, event, payload)`（`src/services/lms-bridge.ts`）可向指定 iframe 下发 `LMS_HOST_COMMAND`。课件事件（`courseware.submitted` / `progress_saved` / `event_logged` / `config_reported`）发布到前端 `EventBus`，并写入 `WhiteboardEventSlot` 供 TeacherPanel / 调试面板实时订阅。成绩提交等关键事件由服务端 HTTP 路由处理后，再经 Socket 广播 `courseware-attempt-updated` 回来；**不存在**“前端 `courseware.*` 事件按前缀原样经 Socket 转发到后端 EventBus”的通道。

### 8.1 协议 v2：握手、回执与可靠性

1. **握手**：SDK 初始化后发送 `LMS_READY`（`protocolVersion: 2`、`capabilities`）。宿主记录能力并冲刷排队中的下行指令；未发送 `LMS_READY` 的旧课件在 iframe `onLoad` 宽限 800ms 后按旧协议直接下发。
2. **回执**：`submit` / `saveProgress` / `finish` / `log` / `setConfig` 均返回 Promise。宿主处理完上报后回 `LMS_ACK`（`{ requestId, action, ok, status, attemptId, error, duplicate }`）；10s 未回执时 Promise 以 `{ ok: false, error: 'timeout' }` 结束（旧课件忽略返回值不受影响）。
3. **重试与幂等**：宿主对网络错误 / 5xx 自动重试 3 次（指数退避），4xx 不重试；SDK 为每条上报生成 `messageId`，宿主会话内去重。服务端以 `courseware_idempotency` 账本按 `(attempt_id, message_id)` 保证：同请求 hash 重放首次响应，不同 hash 返回 `409`（`code: idempotency_conflict`），记录保留 7 天后由启动/每日任务清理。
4. **下行指令**：`sendCommandToCourseware` 返回 `Promise<{ ok, handled?, error? }>`，等待课件 `LMS_HOST_ACK`，5s 超时。`broadcastCoursewareContextToIframes({ lessonId, classId, studentId, role })` 用于换班/换课热更新，相同上下文自动去重。
5. **主题 / 字号**：`LMS.on('theme:changed')` 每次真实变化只触发一次（宿主与 SDK 双层去重）；字号变化由 SDK 自动写入 `--ol-font-scale` 与 `data-font-scale`，并派发 `openlearn:fontscalechange`。
6. **自动提交（默认关闭）**：解析顺序为「课件 HTML 显式声明 > 宿主注入的 `window.__LMS_POLICY__.autoSubmit` > 默认关闭」。HTML 可用 `window.__LMS_AUTO_SUBMIT__`、`<meta name="lms-auto-submit" content="on|off">` 或根元素 `data-lms-auto-submit` 显式开关；课件可以自行打开自动提交，但**不能**放大网络策略。抓不到可见分数时不会以 0 分兜底，已完成的 attempt 也不会因刷新重复提交。`LMS.isAutoSubmitEnabled()` 可查询当前生效值。
7. **沙箱与网络策略**：课件 iframe 允许 `allow-scripts allow-forms allow-downloads allow-modals`、`autoplay` 与全屏，但**仍不授予** `allow-same-origin` / `allow-popups`。课件文档 CSP 的 `connect-src` 由 `courseware.network_policy` 决定：默认 `self`（仅同源 + `blob:` + `data:`），管理员改成 `https` 才追加 `https:`；HTML 响应同时带 `Cache-Control: no-store`。
8. **诊断事件**：`legacy_fallback`（旧协议回落）、`submit_failed`、`ack_timeout`、`host_command_timeout`、`idempotency_conflict` 通过 `POST /api/courseware/bridge-events` 上报，服务端补学生/班级并按白名单裁剪 `detail`，**不落作答内容**；管理员在「课件诊断」页、教师在本课节异常中心查看最近 7 天记录。

---

## 9. 备课画板组件扩展 (`paletteItemRegistry` / 课程设计组件插槽)

自 v0.3.17 起，课程设计（备课画板）与白板画布开放了**组件扩展插槽 (Palette Item Extension)**。插件不仅能在课堂工具栏添加按钮，还可以向左侧备课画板组件面板（`LessonPalette`）注入专属教学组件（如学科仿真实验、3D 分子结构、乐谱互动、特定编程评测沙箱等）。

### 核心特性

1. **左侧画板自动归类与检索**：插件注册的组件会自动出现在备课组件面板中，支持按分组分类（可置于默认分组或自定义全新分组）、关键词拼音与中英文检索、收藏置顶。
2. **初始配置弹窗 (PaletteCardEditModal)**：教师在备课面板点击插件卡片时，宿主自动根据声明的 `editFields`（支持 input、textarea、select、options 等）弹出参数配置浮层，支持静态选项或异步加载，配置后自动将组件置于画板中央。
3. **白板画布标准卡片容器**：白板画布自动为插件组件提供统一的标准教学卡片外壳，包含组件标题栏、自由拖拽移动、四角平滑缩放、最小化折叠、全屏展示与删除控制。
4. **属性侧边栏自动映射**：教师在画布中选中插件组件时，宿主右侧属性面板自动识别：若插件未注册定制的 `propertyEditor`，平台自动根据 `editFields` 生成即时响应的通用配置表单。
5. **生命周期自动回收**：当插件热重载或停用卸载时，宿主按 `pluginId` 自动从画板移除对应组件，防止内存泄漏或脏配置。

### 注册 API

```tsx
import type { PaletteItemConfig } from '@openlearn/plugin-sdk';

async function activate(ctx) {
  ctx.ui.registerPaletteItem({
    type: 'ext-chemistry/molecule-viewer',
    labelZh: '3D 分子结构探究',
    labelEn: '3D Molecule Viewer',
    descriptionZh: '支持 PDB 格式高保真 3D 分子轨道与化学键可视化演示',
    descriptionEn: 'Interactive 3D molecule model viewer',
    color: 'emerald',
    group: 'media', // 或指定 'extension' / 自定义分组
    defaultData: {
      title: '乙醇分子模型 (Ethanol)',
      moleculeCode: 'CCO',
      displayMode: 'ball-and-stick',
    },
    editFields: [
      {
        key: 'title',
        labelZh: '模型名称',
        labelEn: 'Title',
        kind: 'input',
        placeholderZh: '输入分子模型名称...',
      },
      {
        key: 'moleculeCode',
        labelZh: 'SMILES / PDB 编码',
        labelEn: 'Molecule Code',
        kind: 'input',
        placeholderZh: '例如 CCO、C6H12O6...',
      },
      {
        key: 'displayMode',
        labelZh: '渲染样式',
        labelEn: 'Display Mode',
        kind: 'select',
        options: [
          { value: 'ball-and-stick', label: '球棍模型 (Ball & Stick)' },
          { value: 'space-filling', label: '比例模型 (CPK)' },
          { value: 'wireframe', label: '线框模型 (Wireframe)' },
        ],
      },
    ],
    // 白板画布渲染视图组件
    component: ({ elementId, lessonId, data, userRole, onElementUpdate }) => {
      return (
        <div className="w-full h-full flex flex-col items-center justify-center p-4 bg-slate-900 text-white">
          <div className="text-sm font-bold text-emerald-400">{data.title}</div>
          <div className="text-xs text-slate-300 mt-1">
            模式: {data.displayMode} | 编码: {data.moleculeCode}
          </div>
          {/* 这里可以嵌入 3D Canvas / 仿真引擎 */}
        </div>
      );
    },
  });
}
```

### Component Props 规范

```typescript
interface PaletteItemComponentProps {
  elementId: string;
  lessonId: string;
  data: Record<string, any>;
  userRole?: 'teacher' | 'student';
  onElementUpdate?: (elementId: string, data: Record<string, any>) => Promise<void>;
}
```

---

## 10. 白板自定义图元渲染器扩展 (`whiteboard.renderer`)

**槽位名称**：`whiteboard.renderer`  
**挂载位置**：`src/features/whiteboard/InteractiveWhiteboard.tsx`（白板画布核心渲染流水线）

与传统备课小组件或局部浮层不同，`whiteboard.renderer` 为白板引入**自定义一等公民图元渲染**能力。第三方插件可为特定的图元类型（如 Desmos 函数图像、GeoGebra 几何、分子 3D 结构等）注册专属图元渲染器，深度接入白板的缩放、平铺拖拽、选框高亮、右键上下文菜单以及实时事件同步流水线。

### 注册方式

在插件激活阶段调用 `ctx.ui.registerExtensionPoint('whiteboard.renderer', ...)`：

```tsx
// WhiteboardRendererSlotProps 是宿主类型（src/plugin-host/types.ts），
// `@/` 别名在插件打包时不可解析，SDK 也未导出该类型。
// 需要类型提示时，把下方「Props 规范」的接口声明复制进插件自己的类型文件。

async function activate(ctx) {
  ctx.ui.registerExtensionPoint('whiteboard.renderer', {
    id: 'desmos-graph-renderer',
    label: 'Desmos 图形计算器',
    targetType: 'desmos', // 匹配图元类型 el.type === 'desmos'
    component: () => import('./DesmosGraphComponent'),
  });
}
```

### Props 规范 (`WhiteboardRendererSlotProps`)

```typescript
export interface WhiteboardRendererSlotProps {
  element: any; // 原始白板图元对象
  elementId: string; // 图元 ID
  elementType: string; // 图元类型
  data: Record<string, any>; // 元素已解析的数据 payload
  width: number; // 当前视口计算宽度
  height: number; // 当前视口计算高度
  isSelected?: boolean; // 是否当前选中
  readOnly?: boolean; // 是否处于只读锁定态
  userRole?: 'teacher' | 'student'; // 当前用户角色
  lessonId?: string; // 课程/课节 ID
  classId?: string | null; // 班级 ID（可选）
  onElementUpdate?: (elementId: string, patch: Record<string, any>) => Promise<void>; // 更新回调
  dispatcher?: IHostActionDispatcher; // 宿主动作派发器
}
```

### 特性支持

1. **一等公民画布生命周期**：参与自动平铺布局、缩放定位、层级变换与双击全屏；
2. **外观、容器查询与令牌响应式**：支持 `data.frameless = true` 无壳呈现；外层包裹 `.wb-widget-container`（`container-type: inline-size`）且画布根节点暴露 `data-wb-readonly` / `data-wb-layout` 与 `--wb-readonly` / `--wb-layout` / `--wb-density` 自定义属性；
3. **沙箱 `view` 直出与实时协同**：在无 React/DOM 实现时支持通过 manifest / runtime 声明 `view` 沙箱 HTML（`<PluginSandboxIframeView variant="panel" />`）；调用 `onElementUpdate` 自动广播 `whiteboard.element_updated`。

### 扩展交互槽位组（选中 / 右键 / 分页 / 属性）

除画布图元渲染外，白板围绕高频 authoring 交互额外开放以下 5 个细粒度槽位（均支持 `manifest.contributes` 声明，其中前两者支持 `targetType` 过滤与无前端组件的声明式 `commandType` 动作）：

#### `whiteboard.selection.toolbar`（选中图元浮动操作栏）

- **挂载位置**：`src/features/whiteboard/InteractiveWhiteboard.tsx`（选中图元上方/下方自动避让边界浮出；`readOnly` 或全屏态下自动隐藏）。
- **过滤规则**：读取扩展的 `targetType`（或 `slotProps.targetType`），设为 `'*'` 或缺省时匹配任意图元，否则仅在 `slotProps.elementType === targetType` 时显示；无 React/DOM/`view` 时若配置了 `slotProps.commandType`，宿主自动渲染动作按钮并调用 `POST /api/plugins/execute-command`。

```tsx
async function activate(ctx) {
  ctx.ui.registerExtensionPoint('whiteboard.selection.toolbar', {
    id: 'desmos-reset-view',
    label: '重置坐标系',
    targetType: 'desmos',
    render: (props) => (
      <button type="button" onClick={() => props?.onElementUpdate?.(props.elementId, { viewport: null })}>
        重置视角
      </button>
    ),
  });
}
```

`WhiteboardSelectionToolbarSlotProps`：

```typescript
export interface WhiteboardSelectionToolbarSlotProps {
  element: any;
  elementId: string;
  elementType: string;
  data: Record<string, any>;
  lessonId: string;
  classId?: string | null;
  onElementUpdate?: (elementId: string, patch: Record<string, any>) => Promise<void>;
  onOpenProperties?: () => void;
  onDelete?: (elementId: string) => void | Promise<void>;
  dispatcher?: IHostActionDispatcher;
}
```

#### `whiteboard.context_menu`（白板画布 / 图元右键上下文菜单）

- **挂载位置**：`src/features/whiteboard/InteractiveWhiteboard.tsx`（内置组件/画布右键菜单底部的可折叠分区）。
- **过滤规则**：支持按 `targetType`（图元类型）与 `slotProps.target`（`'element' | 'canvas' | '*'`）过滤；同样支持声明式 `commandType`，点击后自动触发 `onClose()` 收起菜单。

```json
{
  "contributes": {
    "whiteboard.context_menu": [
      {
        "id": "export-snapshot",
        "label": "导出图元快照",
        "slotProps": {
          "target": "element",
          "commandType": "ext-snapshot.capture"
        }
      }
    ]
  }
}
```

`WhiteboardContextMenuSlotProps`：

```typescript
export interface WhiteboardContextMenuSlotProps {
  target: 'element' | 'canvas';
  element: any | null;
  elementId: string | null;
  elementType: string | null;
  data: Record<string, any> | null;
  point: { x: number; y: number };
  lessonId: string;
  classId?: string | null;
  onElementUpdate?: (elementId: string, patch: Record<string, any>) => Promise<void>;
  onClose: () => void;
  dispatcher?: IHostActionDispatcher;
}
```

#### `whiteboard.pagebar.action` 与 `whiteboard.page_drawer.action`（分页条与页面大纲动作）

- **挂载位置**：`src/features/whiteboard/components/WhiteboardPageBar.tsx`（分页条右侧扩展区，以及页面大纲抽屉右上角动作区）。

```tsx
async function activate(ctx) {
  ctx.ui.registerExtensionPoint('whiteboard.pagebar.action', {
    id: 'page-notes-sync',
    label: '同步分页批注',
    component: () => import('./PageNotesSyncButton'),
  });

  ctx.ui.registerExtensionPoint('whiteboard.page_drawer.action', {
    id: 'export-pages-outline',
    label: '导出大纲',
    component: () => import('./ExportOutlineButton'),
  });
}
```

`WhiteboardPagebarActionSlotProps` / `WhiteboardPageDrawerActionSlotProps`：

```typescript
export interface WhiteboardPagebarActionSlotProps {
  pages: Array<{
    id: string;
    title: string;
    order: number;
    segmentIds?: string[];
    segmentId?: string | null;
    excludedSegmentIds?: string[];
  }>;
  currentPage: number;
  activeSegmentId?: string | null;
  onSwitchPage: (idx: number) => void;
  dispatcher?: IHostActionDispatcher;
}

export interface WhiteboardPageDrawerActionSlotProps {
  pages: Array<{
    id: string;
    title: string;
    order: number;
    segmentIds?: string[];
    segmentId?: string | null;
    excludedSegmentIds?: string[];
  }>;
  currentPage: number;
  activeSegmentId?: string | null;
  onCloseDrawer: () => void;
  dispatcher?: IHostActionDispatcher;
}
```

> 页面绑定字段读取优先级：`segmentIds`（含 `[]` 未分配）> `segmentId`（旧单绑）> `excludedSegmentIds`（旧共享页隐藏，仅读取兼容）> 缺省全环节可见。新写入不再产生 `excludedSegmentIds`（按环节移除旧共享页会物化为显式 `segmentIds`），课程包 v4 导出也不再携带。`segmentIds` 是可选新增字段，旧插件忽略即可；显式绑定页上的元素级 `segmentId` 仅作溯源，不再参与画布可见性过滤。完整语义见 [whiteboard-runtime.md](../whiteboard/whiteboard-runtime.md#分页身份与按环节删除)。

#### `whiteboard.properties.addon`（属性编辑侧边栏附加配置面板）

- **挂载位置**：`src/features/whiteboard/components/WhiteboardPropertiesSidebar.tsx`（底部同步提示之前，适用于在不接管整栏的情况下追加 AI 标签、对齐/课标绑定等扩展属性卡片）。

```tsx
async function activate(ctx) {
  ctx.ui.registerExtensionPoint('whiteboard.properties.addon', {
    id: 'curriculum-tag-addon',
    label: '课标关联',
    component: () => import('./CurriculumTagAddon'),
  });
}
```

`WhiteboardPropertiesAddonSlotProps`：

```typescript
export interface WhiteboardPropertiesAddonSlotProps {
  elementId: string;
  elementType: string;
  data: Record<string, any>;
  updateData: (partial: Record<string, any>) => void;
  lessonId: string;
  isSyncing?: boolean;
  dispatcher?: IHostActionDispatcher;
}
```

---

## 10.1 作业附件预览扩展 (`assignment.file.preview`)

**槽位名称**：`assignment.file.preview`
**挂载位置**：`src/components/AssignmentFilePreview.tsx`（作业附件预览对话框）

### 它解决什么问题

学生上传的作业附件过去**只有文件名**，没有任何查看内容的方式。宿主现在内置四种预览形态：

| 文件类型                                                      | 渲染方式                                                                           |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| 图片（png/jpg/gif/webp/bmp/svg/heic）                         | `<img>`                                                                            |
| PDF                                                           | `<iframe>`（服务端以 `inline` 返回，浏览器内置查看器渲染）                         |
| 纯文本 / 代码 / 数据（txt/md/csv/json/xml/html/css/各类源码） | `<pre>`，**按文本渲染，绝不解析成 HTML**                                           |
| 其它（docx/pptx/xlsx/zip/rtf…）                               | 不内置解析 —— 给出「暂不支持预览」+ 下载入口，并展示本插槽里声明能处理该类型的插件 |

docx / pptx / xlsx 这类格式**故意不内置解析**：要么引入重依赖，要么自己写 OOXML
解析器（既是安全面也是维护面）。本插槽就是为此准备的扩展点 —— 平台不猜，插件声明
自己能处理什么类型。

### 契约：数据型插槽（远程插件可用）

远程 / Worker 插件**不能**提供 React 组件，所以本插槽是**数据型**的：插件声明
「我能处理哪些类型」，宿主负责渲染入口。

```tsx
async function activate(ctx) {
  ctx.ui.registerExtensionPoint('assignment.file.preview', {
    id: 'docx-preview',
    label: 'Word 预览器',
    component: () => null, // 数据型贡献：组件位留空
    slotProps: {
      extensions: ['.docx'], // 按扩展名匹配
      mimeTypes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
      commandType: 'ext-docx.preview', // 点击后由宿主派发
    },
  });
}
```

manifest 声明式写法（`packages/core/esm-loader/manifest-schema.ts` 已收录该键）：

```json
{
  "contributes": {
    "frontendSlots": {
      "assignment.file.preview": [
        {
          "id": "docx-preview",
          "label": "Word 预览器",
          "slotProps": { "extensions": [".docx"], "commandType": "ext-docx.preview" }
        }
      ]
    }
  }
}
```

**匹配规则**：宿主拿当前附件的扩展名（`fileExtension`，小写含前导点）去比对贡献声明的
`extensions` / `mimeTypes`，命中其一才渲染 —— 一个只会处理 `.docx` 的预览器不会出现在
`.png` 的预览对话框里。声明 `'*'` 表示**通配**（兜底型预览器，对所有类型都匹配）；
**未声明** `extensions` / `mimeTypes` 的贡献不匹配任何文件 —— 静默出现在每个对话框里的
预览器比不出现更糟。

**命令派发**：命中后宿主向 `/api/plugins/execute-command` 派发 `commandType`，payload：

```typescript
{
  fileId: string; // 附件 id
  assignmentId: string; // 所属作业 id
  fileName: string; // 原始文件名
  downloadUrl: string; // 带鉴权的下载地址（attachment 语义）
  inlineUrl: string; // 带鉴权的预览地址（仅当服务端判定该类型可内联时才会真的内联）
}
```

### Props 规范 (`AssignmentFilePreviewSlotProps`)

```typescript
export interface AssignmentFilePreviewSlotProps {
  file: { id: string; name: string; size: number | null; mime: string | null };
  fileExtension: string; // 小写、含前导点，如 '.docx'
  assignmentId: string;
  downloadUrl: string;
  inlineUrl: string;
  lang?: 'zh' | 'en';
  dispatcher?: IHostActionDispatcher;
}
```

### 安全口径

1. 所有内容都走**带鉴权**的 `/api/learning-surface-assignments/:assignmentId/files/:fileId`，
   不经过任何静态目录（`storage/` 从未被 `express.static` 暴露）。
2. 服务端按**扩展名**推导 Content-Type，绝不采信上传时客户端自报的 mime。
3. `text/html` / `image/svg+xml` 这类**可执行文档**一律强制下载（`attachment`），
   不允许 inline —— inline 回去等于把学生上传的文件变成同源页面。
   SVG 仍可预览，但只走 `<img>`（图片上下文不执行 SVG 脚本）。
4. 文本内容以 `text/plain` 拉取并用 `<pre>` 渲染；预览组件里不出现
   `dangerouslySetInnerHTML`。

判定规则集中在 `packages/core/assignment/file-preview-policy.ts`（前后端共用同一份）。

---

## 11. 全域业务扩展槽位规范与使用指南（含国家智慧教育平台对接）

本次升级新增的 20 个高价值扩展槽位，覆盖备课中心、互动课堂、大屏展台、课表、机房、学生端、管理后台以及 AI 侧边栏，为连接“国家智慧教育公共服务平台”等外部权威平台提供了完整的集成挂载点。

### 11.1 备课中心与课程库（国家平台对接 / 资源生态）

- **`course.list.toolbar.action`**：在 `CourseManagement` 顶部工具栏注入，Props 包含 `{ selectedCourseIds, courses, lang, onRefresh }`。国家教育平台插件可通过此槽位挂载「从国家智慧教育平台导入精品课」或「批量同步课程资源」操作按钮。
- **`course.card.badge`**：在课程卡片标题旁渲染，Props 包含 `{ course, lang }`。插件可基于课程元数据展示「国家级精品课」、「部优课程」等官方认证角标。
- **`course.card.action`**：在课程卡片底部操作区渲染，Props 包含 `{ course, lang, onRefresh }`。插件可挂载「上报至智慧教育平台」或「查看国家云资源链接」等单课操作项。
- **`editor.segment.action`**：在课程备课编辑器 `SegmentEditorCard` 环节卡片工具栏渲染，Props 包含 `{ segment, lang, readOnly, onPatch, segmentId }`。供国家平台微课资源插入、智能教案辅助等教学环节级工具接入。

### 11.2 课堂互动与执教大屏

- **`classroom.alert.banner`**：在交互驾驶舱顶部横幅区域渲染，Props 包含 `{ lessonId, classId, stage, lang }`。用于全班广播、设备异常警告或国家平台直播/推流提醒。
- **`classroom.cockpit.drawer.item`**：在驾驶舱侧边抽屉中渲染，Props 包含 `{ lessonId, classId, stage, lang }`。
- **`classroom.stage.display.ticker`**：在大屏展台底部跑马灯/状态条渲染，Props 包含 `{ lessonId, lessonTitle, stage, data, lang }`。支持全屏展示时滚动国家平台同步信息、全班公告等。
- **`classroom.post_class.exporter`**：在课后总结报告页 `PostClassWrapupView` 导出按钮区渲染，Props 包含 `{ lessonId, classId, summaryData, lang }`（`summaryData` 为本堂课真实统计：`lessonTitle/className/attemptsCount/exitTicketStats`）。支持一键导出符合国家教育平台标准格式的学情分析与教学评价报告。

### 11.3 课表与机房管理

- **`timetable.toolbar.action`**：在课表管理工具栏渲染，Props 包含 `{ schedules, currentWeekMonday, lang, onRefresh }`。用于学期课表一键同步或对接外部排课系统。
- **`timetable.card.badge`**：在日历课表卡片中渲染，Props 包含 `{ schedule, lang }`。展示公开课、国家平台同步直播课等标记。
- **`computer_lab.toolbar.action`**：在机房管理工具栏渲染，Props 包含 `{ activeLab, computerLabs, onRefresh, lang }`。
- **`computer_lab.seat.overlay`**：在机房座位图每个座位单元内渲染浮层，Props 包含 `{ labId, row, col, seat, isOccupied, lang }`。**occupied 与 empty 座位均渲染**（空座位 `seat` 为 `null`，插件按 `isOccupied` 区分，v0.8.0 起生效）——设备资产/硬件状态等扩展信息也适用于空机位。宿主已对座位根节点的 onClick 做了点击冒泡隔离（overlay 内点击不会误触座位安排/移除）。
- **`computer_lab.seating.toolbar`**：在「班级机位联动」工具栏（清空/保存按钮旁）渲染，Props 包含 `{ labId, classId, assignedSeats, setAssignedSeats, lang }`。适用于按学号/成绩/分组自动排座、座位表导入导出等。v0.8.0 起 `setAssignedSeats` 由宿主包装：插件经它修改座位后自动置 `isDirty`，保存按钮随即亮起（此前需宿主操作触发）。
  - **没有 `onSeatMove` 回调**：宿主不会主动通知插件座位变更。插件已拿到响应式的 `assignedSeats`，若需校验或记录，自行与上一次渲染的座位表 diff（`useRef` 保存上一轮快照），发现违规排座（如排到故障机位）时调用 `setAssignedSeats(prev => …)` 回滚。
- **`computer_lab.unassigned.item`**：在未排座学生列表的每个条目旁渲染（与学生选择按钮同级，避免嵌套交互元素），Props 包含 `{ student, classId, labId, lang }`。可显示学生身体状况、分组等标签。
- **`computer_lab.seating.sidebar`**：在座位网格下方的统计区渲染，Props 包含 `{ labId, classId, assignedSeats, unassignedStudents, lang }`。适用于排座统计、规则校验结果展示。
- **`computer_lab.seating.save_hook`**（v0.8.0，声明式校验钩子，**不渲染 UI**）：保存排座前宿主逐个派发 `commandType` 命令（payload `{ labId, classId, seats }`），任一钩子返回 `result.ok === false`（或命令执行失败）即否决保存并展示 `result.message`；全部通过才发起 `POST /api/classes/:classId/seats`。命令必须走插件命名空间（见 `plugin-namespace.ts`）。manifest 声明示例：

  ```json
  {
    "contributes": {
      "computer_lab.seating.save_hook": [
        { "id": "vision-guard", "label": "视力保护校验", "commandType": "ext-vision-guard:validate_seating" }
      ]
    }
  }
  ```

  对应命令处理器返回 `{ ok: boolean, message?: string }`：`ok: false` 阻止本次保存；已熔断/加载失败的钩子插件会被跳过，不阻塞正常保存。配套平台事件（roster-service 发布）：`lab.created` / `lab.updated` / `lab.deleted` / `seat.saved` / `seat.cleared`，审计与行为分析类插件可订阅。

### 11.4 学生学习门户与作业闭环

- **`student.dashboard.hero_widget`**：在学生主页 Hero 区域渲染，Props 包含 `{ studentId, students, studentDashboardData, lang }`。用于展示国家平台自主学习任务流、每日推荐资源等。
- **`student.assignment.toolbar.action`**：在作业详情顶栏渲染，Props 包含 `{ assignment }`。
- **`student.lesson.notes_addon`**：在学生端随堂笔记区域挂载插件工具，Props 包含 `{ lessonId, studentId, activeSegmentId, lang }`。
- **`student.lesson.toolbox`**：在学生端课堂工具箱区域挂载，Props 包含 `{ lessonId, studentId, lang }`。

### 11.5 管理后台与全域底座

- **`admin.dashboard.card`**：在管理员控制台概览区渲染卡片，Props 包含 `{ sqliteStats, lang }`。支持接入国家平台连接状态监控卡片、全校数据上报大屏。
- **`admin.user.action`**：在用户管理操作区渲染，Props 包含 `{ users, filteredUsers, lang, onRefresh }`。支持国家统一身份认证账号绑定与实名校验。
- **`header.status_pill`**：在全局顶栏右侧状态区渲染胶囊徽标，Props 包含 `{ dbConnected, dbStatus, lang }`（连通状态由插件组件自行探测其目标服务并如实呈现）。

### 11.6 AI 助手侧边栏

- **`ai_sidebar.tab`**：在全局右侧侧边栏中渲染，支持 `button`（顶部 Tab 切换按钮，Props `{ renderType: 'button', activeTab, setActiveTab, lang }`）与 `panel`（Tab 激活时的自定义面板，Props `{ renderType: 'panel', activeTab, lang }`）两种渲染态，渲染器按 `activeTab === 'plugin:{pluginId}/{extId}'` 过滤单面板。允许第三方 AI 助手或智能教研 Agent 深度嵌入右侧抽屉。
- **`ai.prompt.template`**：在 Agent 聊天输入框旁的模板选择器（`AiPromptTemplatePicker`）中消费，slotProps 即完整模板配置 `{ title, description?, category?, prompt, parameters?[{name,label,default?}] }`；`{{参数名}}` 占位经填参渲染后插入输入框。无插件注册时选择器零渲染。
- **`ai.skill.provider`**：**非渲染槽位**，由服务端 AI Agent 消费（`server/ai-agent.ts`）：manifest `contributes['ai.skill.provider']` 的命令经 `pskill_*` 工具名注入 OpenAI function-calling 工具列表，模型调用后以**贡献插件自身 actor**（`plugin:{manifest.id}`，持有 capabilitiesProposed 授权）经 commandBus 派发，内核拦截器照常做 descriptor/inputSchema/能力检查；descriptor 缺失时 fail-closed 拒绝派发。

---

## 12. 后续新增槽位的使用说明

> 本节补齐 §1 清单中在 §11 之后新增、但此前没有展开说明的槽位。每个槽位标注**真实调用点**与**实际注入的 props**；props 以 §2 表格和 `src/plugin-host/types.ts` 的 `*SlotProps` 接口为准，本节只解释语义与易踩的坑。
> 前提：除 §12.7 的数据型槽位外，所有经 `ExtensionPointRenderer` 渲染的槽位都额外收到宿主统一注入的 `lessonId` / `classId`（见 §3）。

### 12.1 测评子系统（`assessment.*`，Issue #183 / 扩展提案）

测评槽位全部走**白名单投影**：`answerKey` / 学生身份 / 逐个学生作答默认**永不进入 props**（实现见 `src/features/assessment/extension-slot-props.ts`、`sensitive-props.ts`，回归测试用哨兵字段断言）。新增字段默认不可见。

`assessment.list.card` 现在是**判别联合**：`viewer: 'teacher'` 收到卷面摘要；`viewer: 'student'` 收到 `assignmentId`（字段名仍为 `id`）、`windowState`、`attempt` 摘要等，**不含 `settings`**。

| 分区                | 槽位                                                                                                                                                                           | 适合做什么                                         |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------- |
| 列表 / 作答 / 统计  | `assessment.list.card` / `assessment.attempt.toolbar` / `assessment.stats.card`                                                                                                | 角标、计算器、草稿、自定义图表                     |
| 题库（P1）          | `assessment.bank.toolbar.action` / `assessment.bank.item.action` / `assessment.bank.import.source` / `assessment.bank.filter` / `assessment.bank.item.preview`                 | 批量导入、AI 生成、打标、知识点筛选、预览          |
| 组卷 / 发布（P1）   | `assessment.editor.item.addon` / `assessment.editor.settings.addon` / `assessment.publish.preflight`                                                                           | 难度/知识点标注、抽题规则、发布前检查              |
| 批改 / 学生端（P2） | `assessment.grading.toolbar.action` / `assessment.grading.answer.addon` / `assessment.stats.item.addon` / `assessment.attempt.question.addon` / `assessment.result.item.addon` | AI 初评、代码运行结果、难度/区分度、草稿纸、错题本 |

**敏感字段（L2）**：只有 `assessment.grading.answer.addon`、`assessment.editor.item.addon`、`assessment.result.item.addon` 允许声明 `requiresSensitive`。声明后仍需通过槽位 allowlist、角色与（启用时）安装授予；**未声明时扩展照常渲染，但 `sensitiveAccess: false` 且没有 `sensitive` 对象**。学生侧只允许 `assessment.result.item.addon` 拿「本人」字段，`answerKey` 还受 `showAnalysis` 约束。

```tsx
ctx.ui.registerExtensionPoint('assessment.grading.answer.addon', {
  id: 'ext-code/review',
  label: '代码评审',
  requiresSensitive: ['answerKey', 'config', 'studentAnswer'],
  component: () => import('./Review'),
  // sensitiveAccess=true 时: props.sensitive = { answerKey, config, studentAnswer }
});
```

远程 `view` 插件拿不到 React props，但宿主会把槽位上下文（含标识与摘要）通过 `init.context` 下发；只含 JSON 安全子集且 ≤ 16KB。

`assessment.stats.card` 的 `stats` 结构：

```typescript
{
  attemptCount, submittedCount, gradedCount, needsManualReviewCount,
  averageScore: number | null, averagePercent: number | null, maxScore: number,
  items: Array<{
    itemId, type, stem, maxScore, answered, graded, correct,
    correctRate: number | null, avgScore: number | null, distribution: Record<string, number>
  }>
}
```

`distribution` 是「选项键 → 选择人数」映射，**没有选项文案**；选项 label 需要插件按 `type` 自行推断或让教师配置。

### 12.2 教师作业批改（`assignment.grade.*`）

三个槽位都挂在 `TeacherAssignmentGradePanel`，属于**教师侧**闭环；学生侧的 `assignment.file.preview`（§10.1）与 `assignment.submission.preview` 是另一条链路，别混用。

- **`assignment.grade.toolbar.action`** —— 批改面板顶部操作区、「刷新」按钮左侧。`{ lessonId, submissions, refresh, lang }`。`submissions` 是全量提交数组，适合批量 AI 初评、报告导出。**写完数据后要自己调 `refresh()`**，宿主不会替你重取。
- **`assignment.grade.item.addon`** —— 每个学生作答卡片内部、评分表单下方。`{ submission, studentId, lessonId, score, comment, isConfirmed, onScoreChange, onCommentChange, lang }`。适合代码测试报告、AI 评语推荐、查重诊断。**评分状态由宿主表单持有**：必须调 `onScoreChange(n)` / `onCommentChange(s)` 才生效，直接改 `submission` 无效。
- **`assignment.grade.rubric.addon`** —— 评分权重区（「学生互评: N%」之后）。`{ lessonId, defaultTeacherWeight, defaultPeerWeight, onTeacherWeightChange, lang }`。教师权重只能经 `onTeacherWeightChange` 写入；学生权重当前**没有**对应回调。

```tsx
ctx.ui.registerExtensionPoint('assignment.grade.item.addon', {
  id: 'ext-plagiarism/report',
  label: '查重报告',
  component: () => import('./PlagiarismReport'),
  // 组件收到: { submission, studentId, lessonId, score, comment, isConfirmed, onScoreChange, onCommentChange, lang }
});
```

### 12.3 备课端环节（`editor.segment.type_config` / `editor.timeline.node_badge`）

这两个槽位与已有的两个 `editor.*` 槽位容易混淆，按「在环节卡片的哪一层」区分：

| 槽位                         | 位置                                        | 用途                                        |
| ---------------------------- | ------------------------------------------- | ------------------------------------------- |
| `editor.timeline.node_badge` | 卡片标题右侧（`TimelineRail` 节点导轨复用） | **只读**微徽章：器材标识、AI 就绪、难度标签 |
| `editor.segment.type_config` | 环节类型专属配置区（门禁字段下方）          | 按 `segmentType` 渲染专属配置面板           |
| `editor.segment.action`      | 卡片工具栏                                  | 单次动作按钮（课标对齐、配时预测）          |
| `editor.timeline_segment`    | 卡片底部附加面板                            | 自定义表单 / 资源插入                       |

**`editor.segment.type_config` 不做类型过滤。** 宿主把 `segmentType` 传给你，但该槽位的**每个**扩展都会在**每个**环节上渲染一次——插件必须自己判类型返回 `null`，否则「编程实战预设」会出现在语文朗读环节里。

```tsx
// 注册
ctx.ui.registerExtensionPoint('editor.segment.type_config', {
  id: 'ext-code-sandbox/config',
  label: '代码沙盒配置',
  component: () => import('./SandboxConfig'),
});

// SandboxConfig.tsx
export default function SandboxConfig({ segmentType, segment, readOnly, onPatch }) {
  if (segmentType !== 'code_lab') return null; // 必须自己判类型
  return <input disabled={readOnly} onBlur={(e) => onPatch({ runtime: e.target.value })} />;
}
```

`editor.timeline.node_badge` 在 `SegmentEditorCard` 里传入的 `isActive` **恒为 `true`**、`isCompleted` **恒为 `false`**（该调用点没有真实进度语义）；只有在 `TimelineRail` 里这两个值才反映真实状态（并额外传 `idx`）。徽章若依赖「是否当前环节」，请在导轨场景使用，或改读 `segment` 自身字段。

### 12.4 学生端环节与学业对比

- **`student.segment.badge`** —— 学生端环节列表每行标题后（白板壳），以及学案课堂当前环节的工具行上方（学案壳，无环节列表）。`{ segment, idx, isActive, isLocked, studentId, lessonId, progressPercent, lang }`。用于素养徽标、探究难度标识。**`isLocked` 为 `true` 时宿主已渲染锁图标**，别再重复「未解锁」语义。`progressPercent` 是**本人课节进度**（与页内进度条同源），不要拿它当环节完成度——环节粒度尚未开放。
- **`student.segment.gate_fallback`** —— 门禁未通过时，兜底提示文案下方。`{ lessonId, activeSegmentId, studentId, contentSegmentId, lang }`。用于补测卡片、补签到、解锁任务。这是「学生卡在门外」时唯一带完整门禁上下文的可交互位置——解锁类按钮放这里，不要放 `student.segment.badge`（那里没有门禁上下文，且可能在锁定态被渲染）。
- **`student.academic_year.metric_card`** —— 多学年对比页的指标卡区。`{ studentId, comparisonData, selectedYears, lang }`。`selectedYears` 是用户当前勾选的学年数组，卡片要跟随它重算，**不要缓存全量结果**。

### 12.5 课堂主工作区接管与课表导入

**`classroom.active_segment.main`** 是本页**最需要谨慎**的槽位：它渲染在活跃教学环节的**主工作区容器**内（`LiveClassroomView` 的 `classroom-active-segment-main-container`），与该容器的内置内容**并列**，不是替换。props `{ segment, lessonId, classId, lang, onRefresh, flow }`。适用于「环节本身就是插件」的形态（探究仿真、代码竞技）。

**`classroom.active_segment.student_main`** 是它的**学生端对称槽**：渲染在 `StudentLessonView` 的主内容区。两槽都按 `segment.type` 分发——注册扩展时声明 `targetType`（或在 `slotProps.segmentType`），经 `extensionCoversSegmentType` 做**精确或前缀**匹配（如声明 `xuean` 可覆盖 `xuean:study`）；未声明者对所有环节可见（向后兼容）。注入的 `flow` 是 `ClassroomFlowController`（`snapshot` 只读快照 + `setActiveSegment`/`advanceStage`/`sendMessage`/`refresh` 动作），插件复用它驱动流程而不自建引擎。若扩展声明 `primary: true`，命中该环节时主视图自动切到工作区（教师端）/替代原生内容面板（学生端），实现「不用白板」的 Mode Pack 接管。灰度见 `docs/reference/classroom-flow-server.md` §1.1。

> 不要把主工作区做成 `h-screen` 全屏——容器是受限高度的 `flex-grow` 区域。需要全屏就用 `ctx.ui.registerFullscreenRenderer`（§5）。

**`classroom.prep` / `classroom.prep.addon` / `classroom.outline`**：`classroom.prep` 是第三方 Mode Pack 的**整块**备课面（替换），按 `prepContributionId` 过滤；内置白板 / 学案编辑器不替换自身，改用 `classroom.prep.addon` **追加**（`packId` 为 `whiteboard` / `xuean`，`prepContributionId` 为 `prep-whiteboard` / `prep-xuean`）。`classroom.outline` 是第三方 Mode Pack 的课中大纲（替换），内置白板页列表 / 学案活动大纲**追加**渲染；行级操作分别用 `classroom.outline.page_action`（白板页）与 `classroom.outline.activity_action`（学案活动）。宿主找不到匹配贡献时不会留白：备课面回退 `LessonEditorView`，大纲回退白板页面列表。

**`timetable.import.source`** —— 课表「AI 识别导入」子页，识别按钮下方的外部导入区。`{ lang, onImportEntries }`。插件解析完 Excel/CSV/第三方教务 API 后调 `onImportEntries(entries)`，宿主把结果灌进识别结果表格交给教师审核——**插件不要自己写库**，统一走审核后导入。

```ts
onImportEntries([{ class_name: '高一(3)班', subject: '信息技术', day_of_week: 2, period: 3, teacher_name: '张老师' }]);
```

**`timetable.entry.action`** —— 周历卡片与列表行右侧的悬浮操作区，**两处调用点都会渲染**。`{ schedule, lang, onEdit }`。用于「一键备课」「调课申请」等单节课操作。同一份 action 会出现两次，组件必须幂等——不要在挂载时触发副作用。

### 12.6 全局壳层与课程向导

**`header.async_task.item`** —— 全局顶栏的后台任务指示区（课表识别进度条右侧）。`{ lang, activeRole, teacherTab, setTeacherTab }`。宿主自身的任务状态在 `useAsyncTaskStore`（`src/store/asyncTaskStore.ts`），**不通过 props 注入**：插件展示自己的任务需自管状态；`setTeacherTab` 可用来跳转到自建的进度页。

**`course.wizard.quick_apply`** —— 建课向导「课堂脉络」步骤、流程时间卡编辑区下方。`{ lang, wizardCourseTitle, wizardCourseCategory, wizardCourseTimeline, setWizardCourseTimeline, addToast }`。插件提供「课堂框架模板」按钮，点击后把模板环节整体写入时间线。

环节对象形状（`WizardSegment`，`src/features/modals/CourseWizardModal.tsx`）：

```typescript
interface WizardSegment {
  id: string;
  title: string;
  type: string; // 对应环节类型
  duration: string; // 如 '10m'
  color: string; // Tailwind class 串，宿主原样用于卡片配色
  notes: string;
}
```

**`setWizardCourseTimeline` 是覆盖式赋值，不是追加。** 想追加要基于传入值自己拼：`setWizardCourseTimeline([...wizardCourseTimeline, ...template])`。`id` 必须唯一，重复会导致 React key 冲突。

### 12.7 命令面板与快捷插入（数据型槽位）

这两个槽位**不由插件提供 React 组件**：插件声明一条命令元数据，宿主渲染成命令项 / 斜杠菜单项。注册时仍要导出 `component: () => null` 占位，宿主只读 `slotProps`。

| 槽位                   | 消费端                                             | 触发方式         |
| ---------------------- | -------------------------------------------------- | ---------------- |
| `command_palette.item` | `src/features/command-palette/command-palette.tsx` | `Ctrl/Cmd + K`   |
| `quick_insert.item`    | `src/features/quick-insert/quick-insert-menu.tsx`  | 编辑器内输入 `/` |

`slotProps` 契约：

```typescript
{
  title?: string; // 缺省回落 ext.label，再回落 ext.id
  description?: string;
  category?: string; // 不在宿主枚举内时归入 'Plugin'
  keywords?: string[];
  commandType?: string; // 命中后 POST /api/plugins/execute-command
  payload?: Record<string, unknown>; // 与运行时 context 二选一，payload 优先
  shortcut?: string; // 仅 command_palette.item 读取
}
```

```tsx
ctx.ui.registerExtensionPoint('command_palette.item', {
  id: 'ext-grade-export/export',
  label: '导出成绩单',
  icon: 'download',
  component: () => null, // 数据型：组件位留空
  slotProps: {
    description: '导出当前班级全部作业成绩为 Excel',
    category: 'Management',
    keywords: ['导出', '成绩', 'export'],
    commandType: 'ext-grade-export.run',
    payload: { format: 'xlsx' },
    shortcut: 'Ctrl+Shift+E',
  },
});
```

执行链路：宿主 POST `/api/plugins/execute-command`，失败时**必定**弹 toast（v0.6.0 审计要求：插件命令失败不静默）。因此 `commandType` 必须在后端注册，否则点击无反应并报错。`shortcut` 只是**展示**——宿主不会真的注册全局快捷键。

manifest 声明式写法同样可用（`contributes` 已收录这两个键）：

```json
{
  "contributes": {
    "command_palette.item": [
      { "id": "export", "title": "导出成绩单", "commandType": "ext-grade-export.run", "category": "Management" }
    ],
    "quick_insert.item": [{ "id": "insert-rubric", "title": "插入评分量规", "commandType": "ext-rubric.insert" }]
  }
}
```

> **远程 / Worker 插件唯一可见的 UI 入口就是这两个槽位。** 它们不渲染插件自己的 UI，因此无法借它们绕过前端沙箱能力边界——宿主只按声明的 `commandType` 派发命令。

### 12.8 互动课堂顶栏与高级教学弹窗扩展槽位

为避免破坏既有课堂扩展点，以下 8 个槽位以纯增量方式挂载于互动白板上课页顶部快捷区、右侧监控栏、实时提交/测验榜面板及高级教学弹窗内部，供插件追加紧凑型操作按钮或面板扩展：

- **`classroom.toolbar.quick_action`**：`ClassroomToolbarQuickActions.tsx`（顶部右侧快捷工具图标区）—— `{ lessonId, lang }`，适合追加轻量级快捷弹窗入口图标按钮。
- **`classroom.monitor.header_action`**：`LiveClassroomView.tsx`（右侧「学生专注力监控」栏标题区）—— `{ lessonId, classId, studentCount, onlineCount, lang }`，适合追加点名、小组监控或专注度统计动作。
- **`classroom.submissions.toolbar`**：`LiveSubmissionsPanel.tsx`（课中「实时提交数据」工具栏）—— `{ lessonId, classId, count, lang }`，适合追加作答导出、筛选或批量点评按钮。
- **`classroom.top_performers.action`**：`TopPerformersWidget.tsx`（随堂测验榜顶部动作区）—— `{ lessonId, classId, performersCount, lang }`，适合追加榜首激励或数据广播动作。
- **`classroom.showcase_diff.action`**：`ShowcaseDiffModal.tsx`（多屏对比投屏批注顶栏）—— `{ selectedIds, layout, worksCount, isAnonymous, lang }`，适合追加AI讲评生成、批注归档等按钮。
- **`classroom.macro_runner.action`**：`ClassroomMacroRunnerModal.tsx`（课堂宏动作编排中枢动作区）—— `{ selectedMacroId, status, lessonId, classId }`，适合注入自定义教学宏步骤扩展或执行后联动触发器。
- **`classroom.hardware_bridge.addon`**：`HardwareBridgeSettingsModal.tsx`（硬件教具生态网关设置与监控面板内）—— `{ simEnabled, eventCount }`，适合追加串口/蓝牙/物联网硬件适配器配置卡。
- **`classroom.sessions.action`**：`ClassroomSessionManager.tsx`（课堂会话与档案管理顶栏动作区）—— `{ totalSessions, lang }`，适合追加批量归档或外部系统同步动作。

```tsx
// 互动课堂顶栏快捷区与高级弹窗增量槽位注册示例
ctx.ui.registerExtensionPoint('classroom.toolbar.quick_action', {
  id: 'ext-quick-tool/toolbar',
  label: '随堂扩展工具',
  component: () => import('./QuickToolbarButton'),
});

ctx.ui.registerExtensionPoint('classroom.monitor.header_action', {
  id: 'ext-quick-tool/monitor-action',
  label: '监控筛选',
  component: () => import('./MonitorHeaderAction'),
});

ctx.ui.registerExtensionPoint('classroom.submissions.toolbar', {
  id: 'ext-quick-tool/submissions-export',
  label: '导出提交',
  component: () => import('./SubmissionsToolbarAction'),
});

ctx.ui.registerExtensionPoint('classroom.top_performers.action', {
  id: 'ext-quick-tool/top-award',
  label: '一键嘉奖',
  component: () => import('./TopPerformersAction'),
});

ctx.ui.registerExtensionPoint('classroom.showcase_diff.action', {
  id: 'ext-quick-tool/diff-ai',
  label: 'AI 对比点评',
  component: () => import('./ShowcaseDiffAction'),
});

ctx.ui.registerExtensionPoint('classroom.macro_runner.action', {
  id: 'ext-quick-tool/macro-addon',
  label: '自定义宏联动',
  component: () => import('./MacroRunnerAction'),
});

ctx.ui.registerExtensionPoint('classroom.hardware_bridge.addon', {
  id: 'ext-quick-tool/serial-bridge',
  label: '串口答题器接入',
  component: () => import('./HardwareBridgeAddon'),
});

ctx.ui.registerExtensionPoint('classroom.sessions.action', {
  id: 'ext-quick-tool/session-sync',
  label: '同步教务归档',
  component: () => import('./SessionsAction'),
});
```

### 12.9 学案活动类型扩展（`xuean.activity.*`）

第三方插件可以给学案编辑器增加新的活动形式，三个槽位分工如下：

| 槽位                     | 消费端                                           | 作用                                                                                                       |
| ------------------------ | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `xuean.activity.type`    | 服务端 `server/services/xuean-activity-types.ts` | 声明活动类型（`id` / `label`），进入教师端「活动类型」下拉并与白名单合并                                   |
| `xuean.activity.editor`  | `XueanActivitiesPanel.tsx`（活动编辑弹窗）       | 该类型活动的教师端配置面板，props `{ activityType, activity, lessonId, onSaved }`                          |
| `xuean.activity.student` | `StudentXueanView.tsx`（学生活动卡片）           | 该类型活动的学生端渲染器，props `{ activity, activityType, lessonId, progress, studentId, classId, lang }` |

**命名空间约束**：`xuean.activity.type.id` 必须写成 `<manifest.id>:<suffix>`（例如 `@acme/virtual-lab:experiment`），否则服务端直接丢弃并打告警。这样可以避免与内置类型（`reading` / `submission` / `quiz` / `survey` / `discussion` / `form` 等）或其它插件冲突。

内置类型由宿主提供编辑器与学生端模块（阅读、作品提交、测验、调查、填表、讨论），插件不能覆盖；自定义类型走上面的三个槽位，活动行仍由宿主接口保存。

```json
{
  "contributes": {
    "xuean.activity.type": [{ "id": "@acme/virtual-lab:experiment", "label": "虚拟实验", "icon": "flask" }],
    "xuean.activity.editor": [
      { "id": "editor", "activityType": "@acme/virtual-lab:experiment", "label": "虚拟实验配置" }
    ],
    "xuean.activity.student": [{ "id": "student", "activityType": "@acme/virtual-lab:experiment", "label": "虚拟实验" }]
  }
}
```

运行时注册方式相同，渲染器按 `activityType` 精确匹配，一个类型只会渲染一个编辑器 / 学生端组件：

```tsx
ctx.ui.registerExtensionPoint('xuean.activity.editor', {
  id: 'ext-virtual-lab/editor',
  label: '虚拟实验配置',
  component: () => import('./ExperimentEditor'),
  // 组件收到: { activityType, activity, lessonId, onSaved }
});

ctx.ui.registerExtensionPoint('xuean.activity.student', {
  id: 'ext-virtual-lab/student',
  label: '虚拟实验',
  component: () => import('./ExperimentRunner'),
  // 组件收到: { activity, activityType, lessonId }
});
```

**保存仍走宿主接口**：活动行本身（标题 / 必做 / 可见 / 截止时间 / `config_json`）由 `POST /api/lessons/:lessonId/activities` 与 `PUT /api/lesson-activities/:id` 落库。插件编辑器应通过宿主注入的 `onSaved()` 通知刷新，并用 `ctx.services.actionRegistry` / 自定义 REST 端点保存自己的业务数据（`activity.id` 作为外键），不要把大块业务数据塞进 `lesson_activities.config_json`。

**缺省回退**：服务端目录接口 `GET /api/xuean/activity-types` 返回内置 + 已激活插件的类型；插件停用后其类型不再出现在下拉中（历史活动仍保留在库里，学生端渲染区域会提示插件未加载）。

### 12.10 学案编排与学习过程槽位

| 槽位                            | 容器语义   | 用途                                                          |
| ------------------------------- | ---------- | ------------------------------------------------------------- |
| `xuean.editor.toolbar`          | ActionItem | 编排器工具栏：批量导入、AI 生成活动、模板                     |
| `xuean.activity.card.action`    | ActionItem | 活动卡片操作：复制、导出、预览                                |
| `xuean.activity.card.badge`     | 微徽章     | 活动状态角标：覆盖度预警、未交提醒                            |
| `xuean.activity.editor.footer`  | ActionItem | 编辑弹窗底部操作（按 `activityType` 分发）                    |
| `xuean.activity.editor.section` | Panel      | 编辑弹窗分组内追加字段（按 `sectionId` 分发）                 |
| `xuean.courseware.card.action`  | ActionItem | 已选课件卡操作：AI 分析、换封面、打开课件库（声明式可直用）   |
| `xuean.activity.student.addon`  | Panel      | 学生活动附加区：笔记、提问、AI 辅导（按 `activityType` 分发） |
| `xuean.progress.summary`        | Panel      | 学案进度摘要：完成度分析、学习路径                            |
| `xuean.home.block`              | Panel      | 学案首页块区域：聚合卡片、推荐内容                            |

约定：

- `xuean.activity.editor.footer` / `xuean.activity.student.addon` 与 `xuean.activity.editor/student` 共用 `activityType` 精确匹配；未声明 `activityType` 时不会出现在任何活动里。
- ActionItem 槽位推荐声明 `commandType`（远程插件）或内联组件；`view` 会按页面级面板渲染，不适合塞进标题行/操作区。
- 活动卡片位于 `draggable` 容器内，宿主已阻止槽位内的指针事件冒泡；插件仍应避免在按钮上绑定拖拽。
- 编辑弹窗底部槽位位于 `<form>` 内，插件按钮必须显式写 `type="button"`，否则会触发宿主表单提交。
- `xuean.editor.toolbar` 的 `refresh`、`xuean.activity.editor.footer` 的 `onSaved` 是宿主注入的回调，用于写入后刷新列表。

### 12.11 声明式题型 UI（`assessment.question_type`）

远程 ZIP 插件可以通过 manifest 声明题型 UI，让题库/组卷/作答/结果页都识别该题型：

```json
{
  "contributes": {
    "assessment.question_type": [
      {
        "id": "ext-matching:pair",
        "label": "连线题",
        "labelEn": "Matching",
        "category": "objective",
        "supports": ["quiz", "exam"],
        "editorView": "views/question-editor.html",
        "answerView": "views/question-answer.html",
        "reviewView": "views/question-review.html"
      }
    ]
  }
}
```

**两段式注册（必须）**：manifest 只提供 UI；插件服务端仍须在 `activate` 里
`ctx.resolve(IAssessmentGraderRegistryToken).registerQuestionType(def, { pluginId })`
注册判分配置，否则题目无法保存（`validateItemSnapshot` 拒绝）也无法自动判分。
`id` 必须满足服务端题型命名规则 `<prefix>:<name>`（小写字母/数字/下划线/连字符），
且与服务端 `definition.type` 完全一致；scoped manifest id（如 `@acme/lab`）需改用安全别名。

沙箱页面通过 `window.OpenLearnPluginBridge.question` 与宿主交换状态：

| 方法                  | 角色   | 说明                                                                             |
| --------------------- | ------ | -------------------------------------------------------------------------------- |
| `getState()`          | 全部   | 当前 `{ type, role, config, answerKey?, value?, score?, isCorrect?, feedback? }` |
| `onUpdate(cb)`        | 全部   | 宿主状态变化回调（`question.update`）                                            |
| `setConfig(config)`   | editor | 写回题目配置（对象，≤64KB）                                                      |
| `setAnswerKey(value)` | editor | 写回标准答案                                                                     |
| `setValue(value)`     | answer | 写回学生作答                                                                     |

边界：`answerView` 永远收不到 `answerKey`；`reviewView` 只读，所有 setter 都会被拒绝；
`answerKey` 是否进入 `reviewView` 由结果页 `showAnalysis` 决定。题型注册表另有可选的
`Review` 组件位（内联插件用），缺省时结果页退回「作答 / 参考答案」文本。

---

### 12.12 学期总评 / 通知中心 / 教师作业列表（Issue IKZWW7 · P0-2）

五个槽位把「成绩折算、教务导出、家校推送、批量布置」这几条第三方最常定制的链路接出来。
全部为数据型优先：远程 ZIP 插件可只声明 `{ id, label, commandType }` 由宿主派发命令，
inline 插件则拿到下表列出的上下文。

| 槽位                             | 挂载点                                        | 容器       | 远程                   |
| -------------------------------- | --------------------------------------------- | ---------- | ---------------------- |
| `gradebook.toolbar.action`       | `SemesterGradeManager` 顶栏（学期选择器右侧） | ActionItem | `commandType` / inline |
| `gradebook.column.addon`         | 学期总评成绩表格末列（逐行渲染）              | 表格列     | `view` / inline        |
| `notification.item`              | 通知下拉的每条通知正文下方                    | Panel      | `commandType` / `view` |
| `assignment.list.toolbar.action` | 教师「班级作业与测验」看板顶栏                | ActionItem | `commandType` / inline |
| `assignment.card.action`         | 作业卡片底部动作区（与「模拟提交」并排）      | ActionItem | `commandType` / inline |

**Props（白名单投影）**

| 槽位                             | Props                                                                                                      |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `gradebook.toolbar.action`       | `{ classId, className, semesterName, weights: { attendance, progress, assignment, exam }, refresh, lang }` |
| `gradebook.column.addon`         | `{ classId, semesterName, row: SemesterGradeRowView, lang }`                                               |
| `notification.item`              | `{ notification: { id, type, title?, message?, relatedId?, createdAt? }, lang }`                           |
| `assignment.list.toolbar.action` | `{ classId, className, refresh, lang }`                                                                    |
| `assignment.card.action`         | `{ classId, assignment: ClassAssignmentCardView, refresh, lang }`                                          |

`SemesterGradeRowView` = `{ studentId, studentName, studentNumber, attendanceScore, progressScore, assignmentScore, examScore, totalScore, gradeLevel }`，
**不含** `teacherEvaluation` / `aiEvaluation` / `isArchived`。`progressScore` 为 `null` 表示该分项未参与总评。

`ClassAssignmentCardView` = `{ assignmentId, title, description?, status, statusLabel, avgScore, pendingGradingCount, gradedCount, dueDateTimestamp }`，
`avgScore` 无已评提交时为 `null`。

**两条宿主约定**

1. `gradebook.column.addon` 只在确有贡献时出列 —— 宿主读取扩展注册表，无贡献时不渲染表头，
   避免给所有学校的成绩单留一列空白。
2. 两个 `refresh` 回调分别重载成绩单与作业看板；插件改分、改权重、批量布置后调用，
   宿主不提供静默后台刷新通道。

---

### 12.13 插件中心自定义子标签页（`plugin.center.tab`，Issue IKZWW7 · P2）

插件中心的内建 tab（发现 / 社区 / 开发者 / 日志 / 插件数据）是硬编码的，此前第三方无法在
管理界面里增加入口（私有源、许可证、企业签名、市场评分等只能改宿主源码）。

| 项     | 说明                                                  |
| ------ | ----------------------------------------------------- |
| 挂载点 | 插件中心标签栏末尾（内建 tab 之后追加）               |
| Props  | `{ activeTab: string, lang? }`                        |
| 容器   | Panel（`view` 沙箱页或 inline 组件）                  |
| 远程   | `view` 可用；`commandType` 型贡献适合只放一个入口按钮 |

宿主约定：

1. `PluginStoreTab` 已从封闭联合类型改为 `BuiltinPluginStoreTab | (string & {})`，
   贡献 tab 的 id 直接作为 `storeTab` 值流转；内建 tab 仍走原有数据逻辑。
2. 只有**当前激活**的贡献 tab 会渲染 —— 宿主按 `excludeExtensionIds` 排除其余贡献，
   避免所有插件 tab 的内容同时挂在页面上。
3. 贡献 tab 不参与「发现 / 社区」的更新计数与数据加载，需要数据请自行拉取。

缺点（明确记录）：贡献 tab 目前没有持久化 —— 刷新后回到「发现」。

---

### 12.14 课件库顶栏与卡片动作（Issue IKZWW7 · P2）

| 槽位                     | 挂载点                                         | Props                                               | 远程                   |
| ------------------------ | ---------------------------------------------- | --------------------------------------------------- | ---------------------- |
| `courseware.hub.toolbar` | 课件库弹窗顶栏（关闭按钮左侧）                 | `{ refresh, lang }`                                 | `commandType` / inline |
| `courseware.card.action` | 每张课件卡片的操作区（详情 / 发布 / 删除旁边） | `{ courseware: CoursewareCardView, refresh, lang }` | `commandType` / inline |

`CoursewareCardView` = `{ id, title, status, version, description? }`，**不含** `stats`、
`security_warnings` 与 HTML 正文。`refresh` 重载课件列表；发布、转码、版权登记这类动作
建议先派发命令再由插件自己调 `refresh`，宿主不在成功后隐式刷新。

### 12.15 活动编辑弹窗分组扩展与已选课件卡动作（IL00IP）

`xuean.activity.editor.section` 把编辑弹窗拆成 6 个可插槽的分组，插件只出现在它声明的分组里；`xuean.courseware.card.action` 给「已选课件卡」加动作。

| 槽位                            | 分发键                                      | 声明示例                                                                                     |
| ------------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `xuean.activity.editor.section` | `sectionId`（必填）+ `activityType`（可选） | `{ "id": "rubric-helper", "sectionId": "grading", "commandType": "acme.ai_rubric_suggest" }` |
| `xuean.courseware.card.action`  | 无（整卡共享）                              | `{ "id": "analyze", "label": "AI 分析课件", "commandType": "acme.analyze_courseware" }`      |

`sectionId` 取值与弹窗分组一一对应：

| sectionId  | 分组       | 典型用途                       |
| ---------- | ---------- | ------------------------------ |
| `basic`    | 基本信息   | 活动编号 / 关联知识点          |
| `config`   | 内容配置   | 给内置类型的正文追加结构化字段 |
| `schedule` | 提交与时间 | 分段截止、补交通道             |
| `flags`    | 标记       | 额外可见性策略                 |
| `grading`  | 评分       | 量规模板、AI 预评分            |
| `surface`  | 互动组件   | 课件质量检查、封面生成         |

约定：

- `activityType` 不声明 = 所有活动类型通用；声明了则精确匹配（与 `xuean.activity.editor` 同构）。
- 按分组渲染的是**追加**区域，不替换宿主字段；插件自己的数据走 `commandType` 或自己的 REST 端点，不要塞进 `config_json`。
- `xuean.courseware.card.action` 的 `commandPayload` 已带 `coursewareUuid` / `activityId` / `lessonId`，声明式命令可直接读取。
- 编辑弹窗整体在 `<form>` 内，`section` 槽位里的按钮同样要显式写 `type="button"`。

```json
{
  "contributes": {
    "xuean.activity.editor.section": [
      { "id": "rubric-helper", "label": "AI 量规建议", "sectionId": "grading", "commandType": "acme.ai_rubric_suggest" }
    ],
    "xuean.courseware.card.action": [
      { "id": "analyze", "label": "AI 分析课件", "commandType": "acme.analyze_courseware" }
    ]
  }
}
```

---

## 13. 统计口径

| 指标                                                           | 数值                                                                                                                                                                                                      |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ExtensionSlot` 联合类型成员                                   | **188**                                                                                                                                                                                                   |
| 生产调用点（`src/**/*.tsx`，排除 `__tests__`）上的固定名槽位值 | **179**（`99` / `98` / `116` / `121` / `169` 为历史记录）                                                                                                                                                 |
| 其中属于 `ExtensionSlot` 联合类型                              | **179**                                                                                                                                                                                                   |
| 不在联合类型内但有渲染器的字符串槽位                           | **0**                                                                                                                                                                                                     |
| 已挂载的 `anchor:*` 锚点槽位                                   | **8**                                                                                                                                                                                                     |
| 无渲染器的 `ExtensionSlot` 成员（数据型 / 服务端消费）         | **9**（`ai.prompt.template`、`ai.skill.provider`、`command_palette.item`、`quick_insert.item`、`computer_lab.seating.save_hook`、`courseware.host`、`global.setting`、`nav.item`、`xuean.activity.type`） |
| `ExtensionPointRenderer` 唯一槽位值总数（固定名 + 锚点）       | 随版本增长（含 8 个 `anchor:*` 锚点）                                                                                                                                                                     |
| 在本页有使用说明的槽位（含 props 表 / 专项小节 / 代码示例）    | **189 / 189**                                                                                                                                                                                             |

> 复核命令：`python3 audit-tools/extract_slots.py --repo .`（槽位清单真值）与 `python3 audit-tools/slots_coverage.py --repo .`（文档覆盖分级）。两者均已接入 `bash audit-tools/run.sh`：**L0（文档中完全不存在）计为 drift 并阻断门禁**，L1/L2 仅作提示输出。
>
> 统计更新于 v0.6.0 审计整改与 AI 生态槽位消费批次（2026-10-11）：`ai.prompt.template` 新增渲染消费端（Agent 输入区模板选择器）；`ai.skill.provider` 为**服务端消费**槽位（AI Agent 工具注入，非渲染，不计入渲染调用点）。
> 2026-10-27 复核：补齐 20 个此前未进入本页清单的成员（`command_palette.item`、`quick_insert.item`、`ai.prompt.template`、`ai.skill.provider`、`course.wizard.quick_apply`、3 个 `assessment.*`、3 个 `assignment.grade.*`、`editor.segment.type_config`、`editor.timeline.node_badge`、`student.segment.badge`、`student.segment.gate_fallback`、`student.academic_year.metric_card`、`classroom.active_segment.main`、`timetable.import.source`、`timetable.entry.action`、`header.async_task.item`），并新增 §12 使用说明。清单此前只列 100 个，正文却写 115 —— 两处数字都已按代码真值校正。
> 2026-10-17 更新（Issue #86）：机房排座新增 `computer_lab.seating.toolbar` / `computer_lab.unassigned.item` / `computer_lab.seating.sidebar` 3 个槽位，并支持拖拽调座与点击/拖拽交换。
> 2026-10-26 复核（v0.7.4）：`assignment.file.preview` 于 v0.7.4 加入 `ExtensionSlot`，成员数由 119 增至 **120**。该槽位见 §10.1。
> 2026-11-14 更新：白板域新增 `whiteboard.selection.toolbar`、`whiteboard.context_menu`、`whiteboard.pagebar.action`、`whiteboard.page_drawer.action`、`whiteboard.properties.addon` 5 个扩展槽位，`ExtensionSlot` 成员数由 120 增至 **125**（总槽位数含 8 个锚点共 **133** 个），详见 §10。
> 2026-11-15 更新：互动课堂顶栏与高级弹窗新增 `classroom.toolbar.quick_action`、`classroom.monitor.header_action`、`classroom.submissions.toolbar`、`classroom.top_performers.action`、`classroom.showcase_diff.action`、`classroom.macro_runner.action`、`classroom.hardware_bridge.addon`、`classroom.sessions.action` 8 个增量扩展槽位，`ExtensionSlot` 成员数由 125 增至 **133**（总槽位数含 8 个锚点共 **141** 个），详见 §12.8。
> 2026-11-22 更新：学案编辑器新增 `xuean.activity.type`（服务端数据型）、`xuean.activity.editor`、`xuean.activity.student` 3 个扩展槽位，`ExtensionSlot` 成员数由 137 增至 **140**（总槽位数含 8 个锚点共 **148** 个），详见 §12.9。
> 2026-11-23 更新：作业提交卡片新增 `assignment.submission.actions`（操作型：重新提交 / 分享 / 导出 / 第三方评分），`ExtensionSlot` 成员数由 140 增至 **141**（总槽位数含 8 个锚点共 **149** 个）。
> 2026-11-25 更新：学案编排与学习过程新增 7 个槽位（`xuean.editor.toolbar`、`xuean.activity.card.action`、`xuean.activity.card.badge`、`xuean.activity.editor.footer`、`xuean.activity.student.addon`、`xuean.progress.summary`、`xuean.home.block`），并落地声明式题型 UI（`assessment.question_type`），`ExtensionSlot` 成员数增至 **161**（含 8 个锚点共 **169**），详见 §12.10 / §12.11。
> 2026-11-27 更新：新增 `xuean.activity.teacher`（教师课中活动实时视图，按 `activityType` 分发），`ExtensionSlot` 成员数增至 **162**（含 8 个锚点共 **170**）。同批：`classroom.outline` 在内置白板页列表 / 学案活动大纲里改为**追加**渲染（此前仅第三方模式包消费）；`classroom.prep` 仍仅第三方模式包；`student.lesson.tool` 同时挂载到学案学生壳。
> 2026-11-27 更新（续）：新增 `classroom.outline.page_action`（内置白板页大纲的行级操作，`page` / `pageIndex` / `isActive` / `segment` / `lessonId` / `lang`），`ExtensionSlot` 成员数增至 **163**（含 8 个锚点共 **171**）；同批为学案学生壳补挂 `student.segment.badge`，并把 `rolesAllowed: ['admin']` 接入管理员会话。
> 2026-11-28 更新：新增 `classroom.prep.addon`（内置白板 / 学案备课面的追加扩展区，不替换编辑器）与 `classroom.outline.activity_action`（学案活动大纲行级操作），`ExtensionSlot` 成员数增至 **165**（含 8 个锚点共 **172**）。学案活动大纲改为在当前学案环节列出课时级活动并逐行渲染操作槽。
> 2026-11-28 更新（Issue IKYMRY）：机房域新增 `computer_lab.seating.save_hook`（排座保存前声明式校验钩子，`commandType` 必填，`result.ok === false` 否决保存），`ExtensionSlot` 成员数增至 **169**（含 8 个锚点共 **177**；含同批 !39（Issue IKYMS2）合入的 3 个班级域槽位）。同批：`computer_lab.seat.overlay` 放开到空座位渲染（`seat: null`）；`computer_lab.unassigned.item` / `computer_lab.seating.sidebar` / `classroom.seating.seat_badge` 补传 `lang`；roster-service 新增平台事件 `lab.created` / `lab.updated` / `lab.deleted` / `seat.saved` / `seat.cleared`。详见 §11.3。
> 2026-11-28 复核（`a8e5440`）：并入 !40 / !44 / !45 后，`ExtensionSlot` 成员数 **177**、渲染调用点 **169**（含 8 个锚点共 **185**）；此前 165 / 157 是 !37 合并时的口径。
> 2026-12-02 更新（IKZHVA · P4）：**不新增槽位**，只给三个既有槽位补可空进度 props —— `xuean.activity.teacher` 加 `progress` / `revision`，`classroom.outline.page_action` 加 `segmentProgress`（环节级班级完成度），`student.segment.badge` 加 `progressPercent`。契约见 `docs/architecture/progress-plugin-extension-contract.md` §7。
> 2026-12-03 更新（Issue IKZWW7）：**不新增槽位**，把 31 个「联合类型已有、manifest 白名单未登记」的槽位补进 `frontendSlotsShape`（`assignment.grade.*`、`classroom.active_segment.*`、`classroom.outline.*`、`classroom.prep*`、互动课堂顶栏 8 项、备课端 4 项、学生端 3 项、课表与向导 3 项、`header.async_task.item`、`xuean.activity.teacher`、`peer_review.work.preview`）。manifest 的槽位键与 `ExtensionSlot` **178** 项现已一一对应（另有 9 个非槽位声明键），并新增 `scripts/__tests__/extension-points-parity.test.ts` 防漂移护栏。
> 2026-12-03 更新（IKZWW7 · P0-2）：新增 5 个业务闭环槽位 —— `gradebook.toolbar.action`、`gradebook.column.addon`、`notification.item`、`assignment.list.toolbar.action`、`assignment.card.action`，`ExtensionSlot` 成员数增至 **183**，manifest 槽位键同步对齐为 183（当时合计 192 个 contributes 键），契约见 §12.12。
> 2026-12-03 更新（IKZWW7 · P1/P2）：P1 新增 3 个非槽位声明键（`schedules` / `automations` / `ai_tools`）；P2 新增 `plugin.center.tab`，`ExtensionSlot` 成员数增至 **184**，contributes 键合计 **198**；同批新增课件库 `courseware.hub.toolbar` / `courseware.card.action`，成员数 **186**，契约见 §12.13 / §12.14。
> 2026-12-03 更新（IL07DM 课件逐题作答明细）：新增 `courseware.attempt.answer_details` —— 逐题作答明细面板里**每题一行**的附加区（`{ attemptId, coursewareId, question, lang }`），插件可挂 AI 错因分析、知识点标注、同题历史对比。`ExtensionSlot` 成员数增至 **189**，contributes 键合计 **201**，props 契约 **92** 个。数据来源 `GET /api/courseware/attempts/:attemptId/answers`，契约见 `docs/api/courseware-attempts-contract.md` §2b。
> 2026-12-03 更新（IL00IP 后续）：新增 `xuean.activity.editor.section`（编辑弹窗按 `sectionId` 分组分发，`activityType` 可选）与 `xuean.courseware.card.action`（已选课件卡操作区），`ExtensionSlot` 成员数增至 **188**，contributes 键合计 **200**，props 契约 **91** 个，契约见 §12.15。
