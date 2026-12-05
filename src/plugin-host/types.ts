/**
 * Frontend PluginHost type definitions.
 *
 * Mirrors backend PluginHost types (PluginState, Disposable) and adds
 * frontend-specific types (ExtensionSlot, FrontendPluginContext, etc.).
 *
 * D-03: PluginState enum — 7 values matching backend lifecycle state machine
 * D-04: ExtensionSlot — 5 slot types for UI extension point registration
 * D-05: ExtensionPointConfig — React.lazy component registration config
 */

import type React from 'react';
import type { FullscreenRenderer } from '../features/whiteboard/fullscreen/FullscreenRendererRegistry';
import type { PropertyEditorComponent } from '../features/whiteboard/properties/PropertyEditorRegistry';
import type { CoursewareSourceLoader } from '../features/whiteboard/courseware/courseware-source-registry';
import type { PaletteItemConfig } from '../features/teacher/lesson-editor/paletteConfig';
import type { SegmentTypeMeta } from '../features/teacher/lesson-editor/timelineConfig';

// ── Token name constants (frontend namespace) ────────────────────────────

export const FRONTEND_API_TOKEN = '@openlearn/frontend:IFrontendAPI';
export const SOCKET_SERVICE_TOKEN = '@openlearn/frontend:ISocketService';
export const UI_SERVICE_TOKEN = '@openlearn/frontend:IUIService';
export const STORAGE_SERVICE_TOKEN = '@openlearn/frontend:IStorageService';
export const SEMESTER_GRADE_SERVICE_TOKEN = '@openlearn/frontend:ISemesterGradeService';
export const HOST_ACTION_DISPATCHER_TOKEN = '@openlearn/frontend:IHostActionDispatcher';

// ── Core types ───────────────────────────────────────────────────────────

export enum PluginState {
  INSTALLED = 'installed',
  ACTIVATING = 'activating',
  ACTIVE = 'active',
  DEACTIVATING = 'deactivating',
  INACTIVE = 'inactive',
  ERROR = 'error',
  UNINSTALLED = 'uninstalled',
}

export interface Disposable {
  dispose(): void;
}

// ── Manifest & Plugin Info ───────────────────────────────────────────────

export interface FrontendPluginManifest {
  id: string;
  name: string;
  version: string;
  description?: string;
  author?: string;
  icon?: string;
  capabilitiesProposed?: string[];
  /**
   * 插件**自己声明**的执行模式（manifest.json 原样落库，见 install.ts）。
   *
   * ⚠️ 这不是信任依据：服务端 `resolvePluginExecutionMode` 会把未受信包的
   * `inline` / `worker` 改写成 `process`，但改写只落 DB 的 `execution_mode`
   * 列，manifest JSON 仍是作者原文。前端判断「要不要进 iframe 沙箱」必须用
   * 服务端求值后的 `PluginType.execution_mode`（store 里的
   * `FrontendPluginInfo.executionMode`），**不要**读本字段。
   */
  executionMode?: 'inline' | 'worker' | 'process' | 'legacy';
  classroomTools?: Array<{
    id: string;
    name: string;
    icon: string;
    commandType: string;
    payload?: any;
  }>;
}

export interface FrontendPluginInfo {
  id: string;
  name: string;
  version: string;
  state: PluginState;
  /** L-1 P1 阶段 3：新增 'process'（子进程隔离）。'legacy' 是 vm 时代的残留取值。 */
  executionMode: 'inline' | 'worker' | 'process' | 'legacy';
  icon?: string;
  /** 是否包含独立前端 bundle（frontend.js）。无前端 bundle 的纯 view 插件设为 false */
  hasFrontend?: boolean;
  /**
   * 插件 manifest 声明的 `capabilitiesProposed`（字符串数组）。
   *
   * 该字段是 worker 模式 Security Barrier 2（`service-host.ts`）的唯一输入：
   * 缺失或为空数组时该插件在 Worker 内只能调用 `get*` 只读方法。
   * 数据来源见 `./capabilities.ts` 的 `resolveDeclaredCapabilities`。
   */
  capabilitiesProposed?: string[];
}

// ── Extension Points ─────────────────────────────────────────────────────

export type ExtensionSlot =
  | 'teacher.tab'
  | 'nav.item' // 声明式导航项贡献（Phase 1）：数据型，不挂载 React 组件
  | 'student.view'
  | 'classroom.tool'
  | 'teacher.dashboard.widget'
  | 'student.lesson.tool'
  | 'teacher.panel' // v5.1: 教师独立全宽管理面板
  | 'student.fullscreen' // v5.1: 学生全屏视图（考试模式）
  | 'global.setting' // v5.1: 全局设置页扩展
  | 'nav.user_menu' // v5.2: 顶部 Header 用户菜单扩展
  | 'classroom.quick_activity' // 极速课堂互动扩展
  | 'stage.display.card' // 大屏展台卡片扩展
  | 'stage.display.overlay' // 大屏展台全屏 HUD 覆盖扩展（全班弹幕/倒计时/仪式动效等）
  | 'stage.display.action' // 大屏展台操作工具栏快捷操作扩展
  | 'editor.timeline_segment' // 环节编辑附加面板；含 labelZh+labelEn 的 contributes 同时桥接为环节类型
  | 'editor.palette_item' // 声明式画板图元（桥接 paletteItemRegistry）；命令式用 registerPaletteItem
  // ── 本地新增槽位 ──
  | 'classroom.countdown.widget' // 课堂倒计时挂件扩展
  | 'classroom.countdown.action' // 课堂倒计时快捷操作扩展
  | 'student.classroom.countdown' // 学生端倒计时通知扩展
  | 'student.quick_actions.item' // 学生端快捷指令菜单项扩展
  | 'student.quick_actions.action' // 学生端快捷指令操作扩展
  | 'student.quick_actions.fab' // 学生端快捷指令悬浮球扩展
  // 注：student.quick_actions.compact_addon 已移除（无消费者；本地 12 个槽位中其余均有宿主消费方）
  // ── 课堂启动门户（Classroom Entry Portal）扩展槽位 ──────────────
  // 门户是教师进入互动课堂的起始页（选课程 / 班级 / 教学模式）。以下槽位
  // 让第三方插件接入门户各区域，无需改动宿主组件。
  | 'classroom.portal.telemetry' // 顶部遥测岛指标（网络、设备、考勤等）
  | 'classroom.portal.course_badge' // 课程卡片徽章与补充信息
  | 'classroom.portal.teaching_mode' // 自定义教学模式（与 teaching_modes 表合并展示）
  | 'classroom.portal.insight' // 课前学情洞察卡（AI 洞察为内置默认实现）
  | 'classroom.portal.preflight' // 课前检查项
  | 'classroom.portal.launch_action' // 启动区附加操作
  // ── 上课流程扩展：4 个新页面（家校通知/AI 预测/异常告警/小组协作） ──
  | 'classroom.notification.tabs' // 家校通知生成器标签页扩展
  | 'classroom.pacing.dashboard' // AI 学情预测仪表扩展（注入卡片）
  | 'classroom.diagnostic.feed' // 课堂异常告警实时流扩展
  | 'classroom.collab.canvas' // 小组协作白板工具扩展
  // ── 远端新增槽位（Stitch 1219a481 / 21e2dac1 规范） ──
  | 'classroom.topbar.action' // 统一顶栏快捷操作扩展
  | 'classroom.topbar.pill' // 统一顶栏状态胶囊扩展
  | 'classroom.attribution.award' // 课堂归因加分维度扩展
  | 'classroom.attribution.action' // 课堂表现归因动作扩展
  | 'classroom.leaderboard.action' // 班级积分榜操作扩展
  | 'student.profile.tab' // 学生成长档案扩展 Tab（如 AI 错题分析 / 综合素质评价 / 阶段性发展对比）
  | 'student.profile.dimension' // 学生多维素养雷达维度扩展
  | 'student.profile.card' // 学生成长档案扩展卡片
  | 'student.profile.action' // 学生成长档案操作动作扩展
  | 'student.profile.timeline_item' // 学生答题与互动轨迹项扩展
  | 'classroom.header.action' // 全局顶栏右侧快捷动作扩展
  | 'classroom.barometer.metric' // 课堂节奏晴雨表指标扩展
  | 'classroom.agenda.action' // 教学环节步骤卡片动作扩展
  | 'whiteboard.dock.plugin' // 白板主画板左下角活跃插件悬浮坞扩展
  | 'whiteboard.canvas.widget' // 白板画布动态可拖拽任务卡片扩展
  | 'classroom.audit.event' // 课堂互动分级审计流扩展
  | 'peer_review.rubric.dimension' // 全班大屏互评量规维度扩展
  | 'peer_review.badge' // 全班大屏互评微勋章扩展
  | 'peer_review.action' // 全班大屏互评操作扩展
  | 'peer_review.showcase.widget' // 大屏焦点作品对比分析组件扩展
  | 'peer_review.work.preview' // 大屏焦点作品自定义多模态预览扩展（如 3D/仿真器/特定文件播放器）
  // ── 机房座位图扩展槽位 ──────────────────────────────────────────────
  // 座位图读取已有的 computer_labs + student_seats 表，展示班级学生在机房的物理座位分布。
  | 'classroom.seating.toolbar' // 座位图工具栏右侧按钮（如"远程开机"、"锁屏"）
  | 'classroom.seating.legend' // 座位图底部图例区追加（插件自定义状态图例）
  | 'classroom.seating.seat_badge' // 每个座位卡片内叠加徽章/图标
  | 'classroom.seating.seat_actions' // 座位右键/长按菜单项
  | 'classroom.seating.summary' // 座位图底部汇总区追加统计卡片
  // ── 白板自动保存扩展槽位 ──────────────────────────────────────────────
  | 'whiteboard.autosave.status' // 白板自动保存状态指示区扩展（插件可展示同步状态、第三方云备份等）
  | 'whiteboard.autosave.action' // 白板自动保存附加操作区扩展（如立即同步到外部网盘、版本快照打标）
  // ── 互动课堂课前班级临时密码扩展槽位 ──────────────────────────────────────
  | 'classroom.preclass.passcode_action' // 临时密码操作工具栏扩展按钮（如一键推送电子班牌、微校通知等）
  | 'classroom.preclass.passcode_addon' // 临时密码卡片附加面板（如第三方考勤门禁状态集成等）
  // ── 班级与学生管理域扩展槽位（v0.4.1，打破班级管理零插件状态） ──
  | 'class.tab' // 班级详情扩展 Tab（如综合素质评价 / 心理健康档案 / 班级积分商城）
  | 'class.batch.action' // 花名册批量操作流水线扩展（如一键同步学籍系统 / 批量导出名册）
  | 'student.row.panel' // 学生行展开面板扩展（知识图谱雷达 / 多维评价勋章等卡片）
  // ── 班级与学生管理域扩展槽位 P0 补全（Issue IKYMS2）──
  | 'class.list.toolbar.action' // 班级列表顶部工具栏扩展（学籍系统一键同步 / 年级模板批量建班）
  | 'student.enroll.source' // 花名册学生来源扩展（二维码自助报到 / 名单 OCR / 第三方学籍同步）
  | 'student.row.action' // 学生行内快捷操作扩展（单独转班 / 家校通知 / 加入分组）
  // ── 班级与学生管理域扩展槽位 P1/P2 补全（Issue IKYOXD）──
  | 'student.row.badge' // 学生行徽章扩展（素养徽章 / 健康档案标识，与内置备忘、成绩预警徽章并排）
  | 'class.list.batch.action' // 班级批量操作栏扩展（批量归档 / 批量推送电子班牌，与删除/导出/设密码/排课并排）
  | 'class.card.badge' // 班级行头徽章扩展（电子班牌绑定状态 / 第三方班级编号）
  | 'student.settings.addon' // 学生「教学控制」Tab 设置项附加扩展（分组归属 / 座位号 / 奖惩积分）
  | 'student.row.tab' // 学生展开区附加 Tab（德育档案 / 心理健康问卷；button/panel 双形态，同 class.tab 模式）
  | 'student.roster.filter' // 花名册筛选维度扩展（按分组 / 标签 / 健康档案过滤，与备忘分类 chips 并排）
  | 'student.roster.summary' // 花名册底部统计区扩展（出勤率 / 小组分布）
  | 'class.create.source' // 建班来源扩展（教务系统导入班级 / 年级模板建班）
  // ── 备课与课后闭环扩展槽位 ──
  | 'editor.header.action' // 备课编辑器头部动作扩展（导入教案库 / AI 合规审查 / 导出 PDF）
  | 'classroom.post_class.widget' // 课后结课视图扩展卡片（分层作业 / 勋章仪式 / 专注度报告）
  // ── 课件播放器扩展槽位（P1） ──
  | 'courseware.viewer.toolbar' // 课件播放器工具栏扩展（草稿本/批注/字幕/随堂笔记等）
  | 'courseware.viewer.overlay' // 课件浮层 HUD 扩展（弹幕/防作弊水印/抢答悬浮球等）
  | 'courseware.host' // 课件宿主接管（替换内置 CoursewareHost，需 replaces: 'builtin'）
  | 'courseware.attempt.answer_details' // 逐题作答明细的题级附加区（AI 错因分析 / 知识点标注 / 同题对比）
  // ── 课表中心扩展槽位 ──
  | 'timetable.tab' // 课表中心扩展 Tab（如：智能排课排班 / 考勤日历同步 / 考务监考编排）
  // ── 管理后台扩展槽位 ──
  | 'admin.tab' // 管理后台扩展 Tab（如：数据备份与容灾 / 审计日志导出 / 教师绩效与学分报表）
  // ── 帮助中心与通用扩展槽位 ──
  | 'help.plugin_docs' // 帮助中心插件使用文档扩展
  // ── 学生端课堂交互浮层扩展槽位 ──
  | 'student.classroom.overlay' // 学生端课堂全屏交互浮层扩展（弹幕、防作弊水印、抢答悬浮球等）
  // ── 作业评估与多模态预览扩展槽位 ──
  | 'assignment.submission.preview' // 作业提交多模态预览扩展（沙盒运行/富媒体播放/3D模型等）
  | 'assignment.submission.actions' // 作业提交卡片操作扩展（重新提交 / 分享 / 导出 / 第三方评分等）
  | 'assignment.file.preview' // 作业**附件**预览扩展（按扩展名/MIME 声明能处理的文件类型，如 docx/pptx/3D 模型）
  // ── 全局壳层扩展槽位（底座解耦）──
  | 'header.action' // 全局顶栏右侧快捷操作（全局 AI 助手入口 / 屏幕录制 / 校园门户直通等）
  | 'statusbar.item' // 全局底部状态栏条目（网络状态 / 离线同步 / 后台任务计数等；无扩展时状态栏不渲染）
  // ── 白板画布核心图元扩展槽位（一等公民图元渲染）──
  | 'whiteboard.renderer' // 白板自定义图元渲染器扩展（如 Desmos 函数图像、分子 3D 结构等自定义一等公民图元）
  | 'whiteboard.selection.toolbar' // 选中白板图元时附近浮现的上下文快捷操作条扩展
  | 'whiteboard.context_menu' // 白板画布与图元右键上下文菜单扩展（支持组件与数据型 commandType）
  | 'whiteboard.pagebar.action' // 白板顶部浮动页面导航栏动作扩展
  | 'whiteboard.page_drawer.action' // 白板页面大纲与预览抽屉顶部操作扩展
  | 'whiteboard.properties.addon' // 白板右侧属性面板通用叠加扩展区（跨图元附加配置）
  // ── 全局命令面板与快捷插入扩展槽位 ──
  | 'command_palette.item' // 全局命令面板（Ctrl+K）扩展命令
  | 'quick_insert.item' // 斜杠菜单（/）快速插入项
  // ── AI 智能体生态扩展槽位 ──
  | 'ai.prompt.template' // AI 提示词工程模板扩展
  | 'ai.skill.provider' // AI 工具与能力提供者扩展
  // ── 备课与课程工程域扩展槽位 ──
  | 'course.list.toolbar.action' // 课程库顶部操作栏扩展（国家智慧教育平台课件同步等）
  | 'course.card.action' // 课程卡片操作扩展（推送到国家平台/微课生成等）
  | 'course.card.badge' // 课程卡片徽章扩展（国家精品课认证角标等）
  | 'course.wizard.quick_apply' // 课程向导 Quick Apply 课堂框架模板扩展（插件可贡献模板按钮，接收 setWizardCourseTimeline/wizardCourseTimeline/wizardCourseCategory/addToast/lang 上下文）
  | 'editor.segment.action' // 环节时间线卡片操作扩展（国家课标对齐/配时预测等）
  // ── 在线课堂与大屏中控域扩展槽位 ──
  | 'classroom.cockpit.drawer.item' // 课堂中控台活动抽屉项目扩展
  | 'classroom.alert.banner' // 课堂中控台顶部横幅通知扩展
  | 'classroom.stage.display.ticker' // 大屏展台跑马灯通知扩展
  | 'classroom.post_class.exporter' // 课后复盘导出通道扩展（智慧教育大数据直报等）
  // ── 测评子系统扩展槽位（Issue #183 / 扩展提案）──
  | 'assessment.list.card' // 测评列表卡片扩展（教师/学生视图按 viewer 判别）
  | 'assessment.attempt.toolbar' // 作答页工具条扩展（计算器、草稿、插件题型工具）
  | 'assessment.stats.card' // 统计页卡片扩展（自定义图表、导出入口）
  // 题库（P1）
  | 'assessment.bank.toolbar.action' // 题库面板顶部操作扩展（批量导入 / AI 生成 / 打标）
  | 'assessment.bank.item.action' // 题库条目行操作扩展（加入试卷 / 复制 / 来源）
  | 'assessment.bank.import.source' // 题库导入源扩展（对齐 timetable.import.source）
  | 'assessment.bank.filter' // 题库筛选维度扩展（知识点 / 标签 / 难度）
  | 'assessment.bank.item.preview' // 题库条目预览扩展（插件题型自定义预览）
  // 组卷与发布（P1）
  | 'assessment.editor.item.addon' // 组卷逐题附加区扩展（知识点 / 难度 / AI 改编）
  | 'assessment.editor.settings.addon' // 测评设置附加区扩展（抽题规则 / 防作弊）
  | 'assessment.publish.preflight' // 发布前检查扩展（题库余量 / 题型未安装）
  // 批改 / 统计 / 学生端（P2）
  | 'assessment.grading.toolbar.action' // 批改面板顶部操作扩展（AI 批量初评 / 报告导出）
  | 'assessment.grading.answer.addon' // 逐题批改卡片附加区扩展（代码运行 / 查重 / 回放）
  | 'assessment.stats.item.addon' // 逐题统计行内附加区扩展（难度 / 区分度 / 错因）
  | 'assessment.attempt.question.addon' // 学生每题作答区附加工具（草稿纸 / 计算器）
  | 'assessment.result.item.addon' // 学生结果页逐题解析附加区扩展（知识点 / 错题本）
  // ── 现代教务与排课调度域扩展槽位 ──
  | 'timetable.toolbar.action' // 课表中心工具栏操作扩展（外部日历同步等）
  | 'timetable.card.badge' // 周历卡片状态角标扩展
  | 'computer_lab.toolbar.action' // 机房管理顶部操作扩展（批量网络唤醒等）
  | 'computer_lab.seat.overlay' // 机房机位硬件图层扩展（occupied 与 empty 座位均渲染）
  | 'computer_lab.seating.toolbar' // 机房排座工具栏扩展（按学号/成绩自动排座、座位表导入导出）
  | 'computer_lab.unassigned.item' // 未排座学生列表项扩展（身体状况/分组标签等）
  | 'computer_lab.seating.sidebar' // 机房排座统计区扩展（排座统计、规则校验结果）
  | 'computer_lab.seating.save_hook' // 机房排座保存前校验钩子（声明式 commandType，result.ok=false 否决保存）
  // ── 学生端自主学习与作业域扩展槽位 ──
  | 'student.dashboard.hero_widget' // 学生仪表盘激励挂件扩展
  | 'student.assignment.toolbar.action' // 学生作业详情顶部工具扩展
  | 'student.lesson.notes_addon' // 学生随堂笔记增强挂件扩展
  | 'student.lesson.toolbox' // 学生随堂浮动工具箱扩展
  // ── 系统运维与管理后台域扩展槽位 ──
  | 'admin.dashboard.card' // 管理后台系统监控指标卡片追加
  | 'admin.user.action' // 管理后台教工列表操作扩展
  // ── 全局框架与智能中枢域扩展槽位 ──
  | 'header.status_pill' // 全局顶栏状态指示胶囊扩展
  | 'ai_sidebar.tab' // AI 助手右侧边栏专属 Tab 扩展
  // ── 教师作业批改与评估扩展槽位 ──
  | 'assignment.grade.toolbar.action' // 教师作业批改面板工具栏操作扩展（如 AI 批量初评、报告导出等）
  | 'assignment.grade.item.addon' // 教师作业批改学生作答卡片内部扩展（如代码测试报告、AI 评语推荐、反剽窃分析）
  | 'assignment.grade.rubric.addon' // 教师作业批改评分细则/量规扩展
  // ── 教学环节与门禁交互扩展槽位 ──
  | 'student.segment.gate_fallback' // 学生端教学环节未解锁时的交互引导扩展（补测卡片/补签到/解锁任务）
  | 'editor.segment.type_config' // 备课端自定义教学形态专属配置面板扩展（探究实验器材配置/代码沙盒模板等）
  // ── 课表多源导入与排课扩展槽位 ──
  | 'timetable.import.source' // 课表多源导入扩展（如 Excel/CSV 导入、第三方教务同步等）
  | 'timetable.entry.action' // 排课卡片动作扩展（如一键备课、调课申请等）
  // ── 课堂教学环节主工作区接管槽位 ──
  | 'classroom.active_segment.main' // 当前活跃教学环节主工作区自定义接管面板（探究仿真实验、代码竞技等）
  | 'classroom.active_segment.student_main' // 学生端对称的活跃环节主工作区接管（与教师端按 segment.type 路由，学案/Moodle 学生视图）
  | 'classroom.prep' // 第三方 Mode Pack 的备课面（按 prepContributionId / segment.type 分发）
  | 'classroom.prep.addon' // 内置备课面（白板 / 学案编辑器）的追加扩展区（不替换编辑器）
  | 'classroom.outline' // 第三方 Mode Pack 的课中侧栏大纲（按 outlineContributionId / segment.type 分发）
  | 'classroom.outline.page_action' // 课中侧栏白板页大纲的行级操作（页备注 / 页级工具等）
  | 'classroom.outline.activity_action' // 课中侧栏学案活动大纲的行级操作（重新派发 / 跳转批阅等）
  // ── 学生端学业对比扩展槽位 ──
  | 'student.academic_year.metric_card' // 学生端多学年综合学业对比自定义指标卡扩展
  // ── 环节节点与学生端徽标微扩展槽位 ──
  | 'editor.timeline.node_badge' // 备课端时间线环节导轨节点微徽章扩展（器材标识、AI评估就绪等）
  | 'student.segment.badge' // 学生端环节导航/卡片微徽章扩展（素养徽标、探究难度标识等）
  // ── 全局后台长任务指示项扩展槽位 ──
  | 'header.async_task.item' // 全局顶栏后台异步任务状态/操作项扩展
  // ── 互动白板上课页补充扩展槽位（增量扩展，兼容保留既有槽位） ──
  | 'classroom.toolbar.quick_action' // 课堂顶部右侧快捷工具栏扩展（与告警/学情/协作按钮并排）
  | 'classroom.monitor.header_action' // 右侧「学生专注力监控」栏头部操作扩展
  | 'classroom.submissions.toolbar' // 课中「实时提交数据」工具栏扩展
  | 'classroom.top_performers.action' // 「随堂测验榜 (Top Performers)」顶部动作区扩展
  | 'classroom.showcase_diff.action' // 「多屏对比投屏批注」模态窗顶栏动作扩展
  | 'classroom.macro_runner.action' // 「课堂宏动作编排中枢」动作区扩展
  | 'classroom.hardware_bridge.addon' // 「硬件教具生态网关」设置与监控面板扩展
  | 'classroom.sessions.action' // 「课堂会话与档案管理」顶栏动作扩展
  // ── 学案编辑器扩展槽位：第三方插件新增活动形式 ──
  | 'xuean.activity.type' // 声明新的学案活动类型（并进入教师端活动类型下拉）
  | 'xuean.activity.editor' // 该类型活动的教师端编辑器（按 activityType 分发）
  | 'xuean.activity.student' // 该类型活动的学生端渲染器（按 activityType 分发）
  | 'xuean.activity.teacher' // 该类型活动的教师课中实时视图（讨论内容 / 调查结果 / 实时状态）
  // ── 学案编排与学习过程扩展槽位 ──
  | 'xuean.editor.toolbar' // 教师活动编排器工具栏（批量导入 / AI 生成活动 / 模板）
  | 'xuean.activity.card.action' // 教师活动卡片操作区（复制 / 导出 / 预览）
  | 'xuean.activity.card.badge' // 教师活动卡片状态角标（覆盖度预警 / 未交提醒）
  | 'xuean.activity.editor.footer' // 活动编辑弹窗底部操作栏（按 activityType 分发）
  | 'xuean.activity.editor.section' // 活动编辑弹窗的单个分组内追加字段（按 sectionId 分发）
  | 'xuean.courseware.card.action' // 已选课件卡操作区（课件元数据旁的动作，如 AI 分析 / 换封面）
  | 'xuean.activity.student.addon' // 学生活动卡片附加区（笔记 / 提问 / AI 辅导）
  | 'xuean.progress.summary' // 学生学案进度摘要区（完成度分析 / 学习路径）
  | 'xuean.home.block' // 学生学案首页块区域（聚合卡片 / 推荐内容）
  // ── 学期总评 / 通知中心 / 教师作业列表（Issue IKZWW7 · P0-2）──
  | 'gradebook.toolbar.action' // 学期总评顶栏操作（教务格式导出 / 评语模板 / 批量重算）
  | 'gradebook.column.addon' // 学期总评成绩表追加列（逐行渲染，宿主按贡献存在性决定是否出列）
  | 'notification.item' // 通知条目附加区（插件长任务结果 / 外发状态）
  | 'assignment.list.toolbar.action' // 教师班级作业列表工具栏（批量布置 / 模板 / 同步外部系统）
  | 'assignment.card.action' // 教师作业卡片操作区（卡片底部动作，与「模拟提交」并排）
  // ── 插件中心（Issue IKZWW7 · P2）──
  | 'plugin.center.tab' // 插件中心自定义子标签页（私有源市场 / 许可证 / 企业签名）
  // ── 课件库（Issue IKZWW7 · P2）──
  | 'courseware.hub.toolbar' // 课件库顶栏操作（批量导入 / 转码状态 / 版权登记）
  | 'courseware.card.action'; // 课件卡片操作区（单条课件的扩展动作）

/**
 * Anchor slot — 锚点扩展槽（v0.2.6）。
 *
 * 与固定槽位不同，锚点槽位由「宿主在某个原生按钮/元素前后各渲染一次」实现：
 *   <ExtensionPointRenderer slot="anchor:whiteboard-toolbar:rollcall" placement="before" />
 *   <button ...原生按钮... />
 *   <ExtensionPointRenderer slot="anchor:whiteboard-toolbar:rollcall" placement="after" />
 *
 * 插件通过 `placement: 'before' | 'after'` 声明按钮插在锚点的哪一侧。
 * 命名约定：`anchor:{页面或区域}:{锚点 id}`，锚点 id 由宿主定义并对外公布。
 */
export type AnchorSlot = `anchor:${string}`;

/** 所有可注册的槽位：固定槽位 + 锚点槽位 + 任意字符串（向前兼容）。 */
export type AnyExtensionSlot = ExtensionSlot | AnchorSlot | (string & {});

export interface ExtensionPointConfig {
  id: string;
  label: string;
  icon?: string | React.ComponentType<{ size?: number; className?: string }>;
  /**
   * 扩展组件。两种合法形态（extension-point-renderer 的 resolveExtensionComponent 按此解析）：
   * 1. 直接组件 —— 同 bundle 内置扩展用这种（零异步，永不悬挂）；
   * 2. lazy 工厂 `() => Promise<{ default: Comp }>` —— 仅远程/代码分割扩展使用，
   *    且**必须**在工厂函数上设置 `__isLazyFactory = true` 标记，否则会被
   *    当作直接组件渲染：React 拿到返回的 Promise 会永久悬挂最近的 Suspense
   *    边界且不抛错，ErrorBoundary 与熔断器全部失效（v0.6.0 smart-edu 事故）。
   */
  component: React.ComponentType<any> | (() => Promise<{ default: React.ComponentType<any> }>);
  position?: number;
  pluginId: string;
  /** v5.2: 导航分组 (teaching | management | analytics | extension) */
  group?: 'teaching' | 'management' | 'analytics' | 'extension' | string;
  /** v5.2: 动态徽标 (数字或小文本) */
  badge?: number | string;
  /** v5.2: 显隐角色防护 */
  rolesAllowed?: ('admin' | 'teacher' | 'student')[];
  /** v5.1: 可选子路由 */
  route?: string;
  /** 自定义扩展类型匹配键（如 whiteboard.renderer 中的图元类型 'desmos' | '3d-molecule'） */
  targetType?: string;
  /** v5.1: 额外 props */
  slotProps?: Record<string, any>;
  /** v0.2.6: 锚点槽位专用 —— 相对宿主锚点按钮的位置（默认 'after'） */
  placement?: 'before' | 'after';
  /** v3: 可选自定义渲染函数（返回 React 节点，用于非组件式扩展点） */
  render?: (props?: Record<string, any>) => React.ReactNode;
  /** 可选自定义沙箱 HTML 页面相对路径（如 'index.html' 或 'dashboard.html'），用于独立可视沙箱渲染 */
  view?: string;
  /**
   * 敏感字段声明（仅测评 L2 槽位有效）。
   *
   * 声明 ≠ 授予：宿主还会校验槽位 allowlist、viewer 角色与安装期授予集合。
   * 未声明 / 未授予时扩展仍渲染，只是拿到 `sensitiveAccess: false` 且不含敏感字段。
   * 学生可见槽位声明任何敏感字段都不生效。
   */
  requiresSensitive?: import('../../packages/core/assessment/extension-sensitivity.js').SensitiveField[];
  /**
   * 注册来源。决定「插件前端出问题时该扩展点是否被摘除」：
   *
   * - `'manifest'` —— manifest **声明式**贡献（`contributes` / `classroomTools`）。
   *   贡献本体是**数据**（标题、图标、commandType），其执行后端在服务端插件宿主
   *   里，与前端 bundle 无关。因此插件前端加载失败或崩溃时**必须保留**：摘掉它
   *   会让 Tab「闪现后消失」，用户无从得知插件出了什么事（v0.7.0 熔断越权修复）。
   * - `'runtime'` —— 插件运行时通过 `ctx.ui.registerExtensionPoint` 等命令式 API
   *   注册的扩展点。承载插件自己的渲染逻辑，随插件前端健康度生死。
   *
   * 缺省视为 `'runtime'`（历史注册路径均为命令式注册）。
   */
  origin?: 'manifest' | 'runtime';
}

// ── Frontend Service Interfaces ──────────────────────────────────────────

export interface FrontendApiResponse<T = unknown> {
  success: boolean;
  result?: T;
  error?: string;
  /** 机器可读业务错误码（服务端 4xx 透传，如 `COMMAND_CAPABILITY_DENIED`）。 */
  code?: string;
  /** HTTP 状态码。此前被 fetch 包装层丢弃，插件无法区分 4xx / 5xx。 */
  status?: number;
}

export interface IFrontendAPI {
  get<T = any>(path: string): Promise<FrontendApiResponse<T>>;
  post<T = any>(path: string, body?: any): Promise<FrontendApiResponse<T>>;
  del<T = any>(path: string): Promise<FrontendApiResponse<T>>;
}

export interface ISocketService {
  emit(event: string, ...args: any[]): void;
  on(event: string, handler: (...args: any[]) => void): void;
  off(event: string, handler: (...args: any[]) => void): void;
  disconnect(): void;
}

export interface IUIService {
  showToast(title: string, message: string, type: 'info' | 'success' | 'warning' | 'error'): void;
  showModal(title: string, content: React.ReactNode): void;
  closeModal(): void;
  /** v5.1: 触发浏览器文件下载 */
  downloadFile(data: Blob | string, filename: string, mimeType?: string): void;
}

export interface IStorageService {
  get(key: string): string | null;
  set(key: string, value: string): void;
  delete(key: string): void;
  clear(): void;
}

export interface ISemesterGradeService {
  saveSemesterGrade(lessonId: string, studentId: string, grade: number): Promise<void>;
}

/** v5.1: 宿主注入的只读课堂上下文快照（课程/班级）。 */
export interface FrontendPluginContextSnapshot {
  lessonId: string | null;
  classId: string | null;
}

// ── Host Action Dispatcher Protocol (v5.3) ──────────────────────────────────

export interface HostRefreshPayload {
  target: 'timetable' | 'classes' | 'lessons' | 'students' | 'all';
  scope?: string;
  reason?: string;
}

export interface HostRefreshResult {
  success: boolean;
  refreshed: string[];
}

export type HostRefreshAction = {
  type: 'host:refresh';
  payload: HostRefreshPayload;
};

export interface HostModalConfirmPayload {
  id?: string;
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  variant?: 'primary' | 'danger' | 'warning';
}

export interface HostModalConfirmResult {
  confirmed: boolean;
}

export type HostModalConfirmAction = {
  type: 'host:modal:confirm';
  payload: HostModalConfirmPayload;
};

export interface HostModalActionItem {
  actionId: string;
  label: string;
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  isClose?: boolean;
}

export interface HostModalOpenPayload {
  id?: string;
  title: string;
  content?: React.ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl' | 'full';
  showCloseButton?: boolean;
  closableByBackdrop?: boolean;
  actions?: HostModalActionItem[];
}

export interface HostModalOpenResult {
  actionId?: string;
  closed: boolean;
}

export type HostModalOpenAction = {
  type: 'host:modal:open';
  payload: HostModalOpenPayload;
};

export interface HostModalClosePayload {
  id?: string;
  result?: any;
}

export type HostModalCloseAction = {
  type: 'host:modal:close';
  payload: HostModalClosePayload;
};

export interface HostToastPayload {
  title: string;
  message: string;
  type?: 'info' | 'success' | 'warning' | 'error';
  duration?: number;
}

export interface HostToastResult {
  delivered: boolean;
}

export type HostToastAction = {
  type: 'host:toast';
  payload: HostToastPayload;
};

/** classes 域深链的班级详情 Tab 合法键（其余 `plugin:{pluginId}/{extId}` 透传给插件 Tab 面板）。 */
export type ClassDetailTabKey = 'students' | 'assignments' | 'schedules' | 'grades';

export interface HostNavigatePayload {
  tab: string;
  /**
   * 目标域的二级 Tab。classes 域（`tab: 'classes'` + `params.classId`）消费
   * `ClassDetailTabKey` 或 `plugin:{pluginId}/{extId}`；其余 tab 域当前未消费
   * （保留字段——传入不会报错，也不会有效果）。
   */
  subTab?: string;
  /**
   * 定位参数（由目标 tab 域的权威处理器消费；无权威处理器的域会忽略）。
   * classes 域已知键（Issue IKYP37）：`classId`（展开该班）、`studentId`（展开学生行，
   * 需属于该班）、`studentSubTab`（学生子 Tab：'progress' | 'settings' | 'notes' |
   * `plugin:{pluginId}/{extId}`）。
   */
  params?: Record<string, unknown>;
}

export interface HostNavigateResult {
  /** tab 切换是否成功（classes 深链中 tab 已切换、仅定位失败时仍为 true，见 reason） */
  navigated: boolean;
  /** navigated:false 或定位失败时的原因（'tab-missing' | 'navigate-failed' | 'class-not-found' | 'student-not-found'） */
  reason?: string;
  /** classes 深链逐项应用结果（权威处理器返回；未出现的键表示未请求） */
  located?: {
    classId?: boolean;
    subTab?: boolean;
    studentId?: boolean;
    studentSubTab?: boolean;
  };
}

export type HostNavigateAction = {
  type: 'host:navigate';
  payload: HostNavigatePayload;
};

export type CustomHostAction<TType extends string = string, TPayload = any> = {
  type: TType;
  payload: TPayload;
};

export type HostAction =
  | HostRefreshAction
  | HostModalConfirmAction
  | HostModalOpenAction
  | HostModalCloseAction
  | HostToastAction
  | HostNavigateAction
  | CustomHostAction;

export interface ActionEnvelope<TAction extends HostAction = HostAction> {
  action: TAction;
  sourcePluginId?: string;
  timestamp: number;
  correlationId: string;
}

export type ActionHandler<TAction extends HostAction = HostAction, TResult = any> = (
  envelope: ActionEnvelope<TAction>,
) => Promise<TResult> | TResult;

export type ActionMiddleware = (envelope: ActionEnvelope, next: () => Promise<any>) => Promise<any>;

export interface DispatchOptions {
  timeoutMs?: number;
  sourcePluginId?: string;
}

export interface IHostActionDispatcher {
  /**
   * 派发受控动作至宿主并等待异步反馈
   */
  dispatch<TResult = any>(action: HostAction, options?: DispatchOptions): Promise<TResult>;

  /**
   * 注册指定 Action 类型的权威处理器（宿主业务模块接管执行）
   */
  registerHandler<TAction extends HostAction = HostAction, TResult = any>(
    type: TAction['type'],
    handler: ActionHandler<TAction, TResult>,
  ): Disposable;

  /**
   * 订阅动作广播（被动观察者模式，用于审计、联动或日志）
   */
  subscribe<TAction extends HostAction = HostAction>(
    type: TAction['type'] | '*',
    listener: (envelope: ActionEnvelope<TAction>, result?: any, error?: Error) => void,
  ): Disposable;

  /**
   * 挂载中间件（前置校验、权限拦截、耗时监控等）
   */
  use(middleware: ActionMiddleware): Disposable;
}

// ── Frontend Plugin Context ──────────────────────────────────────────────

export interface FrontendPluginContext {
  services: {
    frontendApi: IFrontendAPI;
    socketService: ISocketService;
    uiService: IUIService;
    storageService: IStorageService;
  };
  pluginId: string;
  manifest: FrontendPluginManifest;
  /** v5.3: 双向受控宿主动作分发器（全局刷新、受控弹窗、Toast 等） */
  dispatcher: IHostActionDispatcher;
  ui: {
    registerExtensionPoint(slot: AnyExtensionSlot, config: ExtensionPointConfig): void;
    /** 注销扩展点 —— 宿主自动注入调用方 pluginId，跨插件注销被拒绝（v0.6.1 审计 R-2） */
    unregisterExtensionPoint(slot: AnyExtensionSlot, id: string): void;
    /** v3.5: 为第三方白板元素类型注册自定义全屏渲染器（在 activate() 内调用） */
    registerFullscreenRenderer(type: string, renderer: FullscreenRenderer): void;
    unregisterFullscreenRenderer(type: string): void;
    /** v3.5: 为第三方白板元素类型注册自定义属性编辑器（在 activate() 内调用） */
    registerPropertyEditor(type: string, editor: PropertyEditorComponent): void;
    unregisterPropertyEditor(type: string): void;
    /** 为 html-applet 注册自定义内容源 loader（在 activate() 内调用） */
    registerCoursewareSource(loader: CoursewareSourceLoader): void;
    unregisterCoursewareSource(id: string): void;
    /** 为课程设计备课画板注册自定义组件（在 activate() 内调用） */
    registerPaletteItem(item: PaletteItemConfig): void;
    unregisterPaletteItem(type: string): void;
    /** 为备课时间线注册自定义教学环节类型（在 activate() 内调用；会进入 SegmentEditorCard 下拉） */
    registerSegmentType(type: SegmentTypeMeta): void;
    unregisterSegmentType(id: string): void;
    /** 作业题型渲染器注册（P1 题型扩展：代码运行题/口语评测题等，在 activate() 内调用） */
    registerAssignmentQuestionRenderer(
      config: import('../features/teacher/assignment-question-registry').AssignmentQuestionRendererConfig,
    ): void;
    unregisterAssignmentQuestionRenderer(quizType: string): void;
    /**
     * 测评题型出题编辑器注册（Issue #121）。与服务端 `IAssessmentGraderRegistry` 共用同一个
     * `type` 字符串；插件卸载时宿主自动 `clearOwned`。
     */
    registerAssessmentQuestionType(
      config: import('../features/assessment/question-type-ui-registry').AssessmentQuestionTypeUi,
    ): void;
    unregisterAssessmentQuestionType(type: string): void;
  };
  /** 调用后端已注册的 Command Handler，自动添加插件命名空间前缀 */
  invokeCommand<T = any>(type: string, payload?: any): Promise<T>;
  /** 国际化多语言服务 (Issue #148) */
  i18n?: {
    t(key: string, defaultValueOrParams?: string | Record<string, any>, maybeParams?: Record<string, any>): string;
    getLanguage(): string;
  };
  /** 页面导航与 Tab 订阅控制 */
  navigation?: {
    getTeacherTab(): string;
    setTeacherTab(tab: string): void;
    setSelectedLesson?(lessonId: string | null): void;
    subscribeTeacherTab(callback: (tab: string) => void): () => void;
  };
  /** v5.1: 当前课堂上下文只读快照 + 订阅（非渲染场景读取当前课程/班级） */
  context?: {
    get(): FrontendPluginContextSnapshot;
    subscribe(callback: (ctx: FrontendPluginContextSnapshot) => void): () => void;
  };

  // Backward compatibility shims
  registerPanel?(config: any): void;
  registerMenu?(config: any): void;
  registerToolbarButton?(config: any): void;
}

/** Props passed to stage.display.card extensions */
export interface StageDisplayCardSlotProps {
  lessonId: string;
  lessonTitle?: string;
  stage?: string;
  data?: any;
  isFullscreen?: boolean;
  lang?: 'zh' | 'en';
}

/** Props passed to stage.display.overlay extensions */
export interface StageDisplayOverlaySlotProps {
  lessonId: string;
  lessonTitle?: string;
  stage?: string;
  data?: any;
  isFullscreen?: boolean;
  lang?: 'zh' | 'en';
}

/** Props passed to stage.display.action extensions */
export interface StageDisplayActionSlotProps {
  lessonId: string;
  lessonTitle?: string;
  stage?: string;
  data?: any;
  isFullscreen?: boolean;
  lang?: 'zh' | 'en';
  onToggleFullscreen?: () => void;
  onOpenPeerReview?: () => void;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to assignment.submission.preview extensions */
export interface AssignmentSubmissionPreviewSlotProps {
  submission: any;
  studentId?: string;
  lessonId?: string;
  isSelf?: boolean;
  lang?: 'zh' | 'en';
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to assignment.submission.actions extensions（作业提交卡片操作） */
export interface AssignmentSubmissionActionsSlotProps {
  /** 提交所属作业（仅 id / lessonId，避免把完整作业正文透传给插件）。 */
  assignment: { id?: string | null; lessonId?: string | null } | null;
  submission: any;
  studentId?: string;
  lessonId?: string;
  isSelf?: boolean;
  lang?: 'zh' | 'en';
  /** 宿主提供的数据刷新入口（重新提交 / 评分后调用）。 */
  refresh?: () => void | Promise<void>;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to assignment.file.preview extensions（作业附件预览） */
export interface AssignmentFilePreviewSlotProps {
  /** 当前预览的附件（id / 原始文件名 / 大小）。 */
  file: {
    id: string;
    name: string;
    size: number | null;
    mime: string | null;
  };
  /** 当前附件的扩展名（小写，含前导点；如 `.docx`）。宿主据此过滤贡献。 */
  fileExtension: string;
  /** 所属作业 id。 */
  assignmentId: string;
  /** 带鉴权的下载地址（attachment 语义）。 */
  downloadUrl: string;
  /** 带鉴权的预览地址（仅当服务端判定该类型可内联时才会真的内联）。 */
  inlineUrl: string;
  lang?: 'zh' | 'en';
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to header.action extensions (global AppHeader, right side) */
export interface HeaderActionSlotProps {
  session?: any;
  /** 当前工作台视角（教师账号模拟学生时为 'student'） */
  currentRole: 'teacher' | 'student';
  lang: 'zh' | 'en';
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to statusbar.item extensions (global bottom status bar) */
export interface StatusbarItemSlotProps {
  session?: any;
  currentRole: 'teacher' | 'student';
  lang: 'zh' | 'en';
  /** 浏览器网络在线状态（navigator.onLine + online/offline 事件） */
  isOnline: boolean;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to whiteboard.renderer extensions (custom whiteboard graphical objects) */
export interface WhiteboardRendererSlotProps {
  element: any;
  elementId: string;
  elementType: string;
  data: Record<string, any>;
  width: number;
  height: number;
  isSelected?: boolean;
  readOnly?: boolean;
  userRole?: 'teacher' | 'student';
  lessonId?: string;
  classId?: string | null;
  onElementUpdate?: (elementId: string, patch: Record<string, any>) => Promise<void>;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to whiteboard.selection.toolbar extensions (contextual floating bar near selected element) */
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

/** Props passed to whiteboard.context_menu extensions (canvas/element right-click menu) */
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

/** Props passed to whiteboard.pagebar.action extensions */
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

/** Props passed to whiteboard.page_drawer.action extensions */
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

/** Props passed to classroom.prep.addon extensions */
export interface ClassroomPrepAddonSlotProps {
  /** 内置 Mode Pack id：`whiteboard` / `xuean` */
  packId: string;
  /** 与 `classroom.prep` 同口径的备课贡献 id：`prep-whiteboard` / `prep-xuean` */
  prepContributionId: string;
  /** 当前备课环节（未选择环节时为 null） */
  segment?: { id: string; title?: string; type?: string } | null;
  lessonId?: string | null;
  /** 白板编辑器只读预览时为 true；学案编辑器不传 */
  isReadOnly?: boolean;
  lang?: string;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to classroom.outline.page_action extensions */
export interface ClassroomOutlinePageActionSlotProps {
  /** 该页在本环节大纲中的白板页对象 */
  page: {
    id: string;
    title: string;
    order: number;
    segmentIds?: string[];
    segmentId?: string | null;
    excludedSegmentIds?: string[];
  };
  /** 全局页序号（从 0 开始），与 `whiteboard.pagebar.action` 的 `currentPage` 同口径 */
  pageIndex: number;
  /** 该页是否正在演示（当前环节 + 当前页） */
  isActive: boolean;
  /** 该页所属/正在展示的环节 */
  segment: { id: string; title?: string; type?: string };
  lessonId: string | null;
  /**
   * 该页所在环节的班级完成度（教师视角）：`completed` / `total` 为已解锁该环节 / 全班人数。
   * 课堂大纲没有「单生」上下文，逐生视图请改用 `progressRead.listLessonProgress`。
   */
  segmentProgress?: { segmentId: string; completed: number; total: number; percent: number } | null;
  lang?: string;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to classroom.outline.activity_action extensions */
export interface ClassroomOutlineActivityActionSlotProps {
  /** 该行对应的学案活动（不含 config_json / rubric_json 等重字段） */
  activity: {
    id: string;
    title: string;
    type: string;
    order_index?: number;
    required?: boolean | number;
  };
  /** 活动在课时内的大纲序号（从 0 开始） */
  activityIndex: number;
  /** 正在展示该大纲的环节 */
  segment: { id: string; title?: string; type?: string };
  lessonId: string | null;
  lang?: string;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to whiteboard.properties.addon extensions */
export interface WhiteboardPropertiesAddonSlotProps {
  elementId: string;
  elementType: string;
  data: Record<string, any>;
  updateData: (partial: Record<string, any>) => void;
  lessonId: string;
  isSyncing?: boolean;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to course.list.toolbar.action extensions */
export interface CourseListToolbarActionSlotProps {
  selectedCourseIds?: string[];
  courses?: any[];
  lang?: string;
  onRefresh?: () => void;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to course.card.badge extensions */
export interface CourseCardBadgeSlotProps {
  course?: any;
  lang?: string;
  dispatcher?: IHostActionDispatcher;
}

// ── 测评子系统扩展槽 props（Issue #183 / 扩展提案）──
// 白名单视图：只携带摘要字段，绝不含 answerKey / answer_key_json / 学生身份等敏感数据。

/** 教师侧测评卡摘要（与 AssessmentSummary 同源）。 */
export interface TeacherAssessmentCardSummary {
  id: string;
  kind: string;
  title: string;
  description: string | null;
  status: string;
  itemCount: number;
  totalScore: number;
  settings: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
}

/**
 * 学生侧测评卡摘要。
 *
 * `id` 是 **assignmentId**（不是 assessmentId）；`settings` 刻意不下发，
 * 避免抽题规则 / 防作弊配置泄漏给扩展。
 */
export interface StudentAssessmentCardSummary {
  id: string;
  assessmentId: string;
  kind: string;
  title: string;
  classId: string;
  lessonId: string | null;
  windowState: 'before_open' | 'open' | 'after_close' | 'untimed';
  completed: boolean;
  opensAt: number | null;
  closesAt: number | null;
  durationSec: number | null;
}

export interface StudentAssessmentAttemptSummary {
  attemptNo: number;
  status: string;
  submittedAt: number | null;
  /** 服务端已按可见性置 null；扩展不得据此推断 */
  score: number | null;
  maxScore: number | null;
  needsManualReview: boolean;
}

export interface AssessmentListCardCommon {
  lang?: string;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to assessment.list.card extensions（教师视图） */
export interface TeacherAssessmentListCardProps extends AssessmentListCardCommon {
  viewer: 'teacher';
  assessment: TeacherAssessmentCardSummary;
}

/** Props passed to assessment.list.card extensions（学生视图） */
export interface StudentAssessmentListCardProps extends AssessmentListCardCommon {
  viewer: 'student';
  assessment: StudentAssessmentCardSummary;
  attempt: StudentAssessmentAttemptSummary | null;
}

/** Props passed to assessment.list.card extensions（按 viewer 判别） */
export type AssessmentListCardSlotProps = TeacherAssessmentListCardProps | StudentAssessmentListCardProps;

/** Props passed to assessment.attempt.toolbar extensions */
export interface AssessmentAttemptToolbarSlotProps {
  assignmentId: string;
  attemptId: string;
  lang?: string;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to assessment.stats.card extensions（逐题统计不含标准答案） */
export interface AssessmentStatsCardSlotProps {
  assignmentId: string;
  stats: Record<string, unknown>;
  lang?: string;
  dispatcher?: IHostActionDispatcher;
}

/**
 * Props passed to courseware.attempt.answer_details extensions
 *
 * 逐题作答明细面板里**每题一行**的附加区：插件可在这里渲染错因分析、知识点标注、
 * 同题历史对比等。`question` 是白名单投影（题号 / 作答 / 对错 / 耗时），
 * 不含课件 HTML 正文，也不含其他学生的数据。
 */
export interface CoursewareAnswerDetailSlotProps {
  attemptId: string;
  coursewareId?: string | null;
  question: {
    qid: string;
    kind: string | null;
    stem: string | null;
    response: unknown;
    label: string | null;
    isCorrect: boolean | null;
    score: number | null;
    maxScore: number | null;
    elapsedMs: number | null;
    changes: number;
    source: string | null;
  };
  lang?: 'zh' | 'en';
  dispatcher?: IHostActionDispatcher;
}

/** 题库条目只读投影：不含 config / answerKey / ownerId。 */
export interface BankItemSummary {
  id: string;
  type: string;
  stem: string;
  tags: string[];
  difficulty: number | null;
  visibility: 'private' | 'school';
  ownerIsSelf: boolean;
  createdAt: number;
  updatedAt: number;
}

/** Props passed to assessment.bank.toolbar.action extensions */
export interface AssessmentBankToolbarSlotProps {
  filters: { type?: string };
  lang?: string;
  /** 宿主列表重载入口：插件写入题库后调用，避免「导入成功但列表不更新」。 */
  refresh?: () => void | Promise<void>;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to assessment.bank.item.action extensions */
export interface AssessmentBankItemActionSlotProps {
  item: BankItemSummary;
  lang?: string;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to assessment.bank.import.source extensions */
export interface AssessmentBankImportSourceSlotProps {
  lang?: string;
  /** 宿主列表重载入口：批量导入/AI 生成完成后调用。 */
  refresh?: () => void | Promise<void>;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to assessment.bank.filter extensions */
export interface AssessmentBankFilterSlotProps {
  activeFilters: {
    type?: string;
    tags?: string[];
    difficultyMin?: number;
    difficultyMax?: number;
  };
  lang?: string;
  onChange?: (patch: Record<string, unknown>) => void;
}

/** Props passed to assessment.bank.item.preview extensions */
export interface AssessmentBankItemPreviewSlotProps {
  item: BankItemSummary;
  lang?: string;
}

/** 组卷逐题只读投影（L2 时通过 sensitive 追加 answerKey / config）。 */
export interface AssessmentEditorItemSummary {
  id: string;
  type: string;
  stem: string;
  maxScore: number;
  section: string | null;
  sortOrder: number;
}

/** Props passed to assessment.editor.item.addon extensions */
export type AssessmentEditorItemAddonProps =
  | {
      sensitiveAccess: false;
      assessmentId: string;
      item: AssessmentEditorItemSummary;
      lang?: string;
      dispatcher?: IHostActionDispatcher;
    }
  | {
      sensitiveAccess: true;
      assessmentId: string;
      item: AssessmentEditorItemSummary;
      sensitive: {
        answerKey?: unknown;
        config?: Record<string, unknown>;
      };
      lang?: string;
      dispatcher?: IHostActionDispatcher;
    };

/** Props passed to assessment.editor.settings.addon extensions */
export interface AssessmentEditorSettingsAddonProps {
  assessmentId: string;
  kind: string;
  settings: Record<string, unknown>;
  readOnly: boolean;
  onPatch?: (patch: Record<string, unknown>) => void;
  lang?: string;
}

/** Props passed to assessment.publish.preflight extensions */
export interface AssessmentPublishPreflightSlotProps {
  assessmentId: string;
  classId: string;
  itemCount: number;
  totalScore: number;
  lang?: string;
  onResult?: (result: { level: 'error' | 'warn'; code: string; message: string }) => void;
  /**
   * 清除检查结果：无参清空全部，传 code 只清该条。
   *
   * 插件在条件恢复后（题库余量补足、题型安装完成）必须能解除阻断，
   * 否则一次 error 会让发布按钮永久禁用。
   */
  onClear?: (code?: string) => void;
}

/** Props passed to assessment.grading.toolbar.action extensions */
export interface AssessmentGradingToolbarSlotProps {
  assignmentId: string;
  attempts: Array<{
    id: string;
    attemptNo: number;
    status: string;
    score: number | null;
    needsManualReview: boolean;
    anonymousLabel?: string | null;
  }>;
  refresh: () => void;
  lang?: string;
}

/** 批改逐题视图：基础字段不含敏感内容。 */
export interface AssessmentGradingAnswerItemBase {
  itemId: string;
  type: string;
  stem: string;
  maxScore: number;
  score: number | null;
  isCorrect: boolean | null;
  needsManualReview: boolean;
  feedback: string | null;
  manualOverride: boolean;
}

/** Props passed to assessment.grading.answer.addon extensions（L2 槽位） */
export type AssessmentGradingAnswerAddonProps =
  | {
      sensitiveAccess: false;
      attemptId: string;
      item: AssessmentGradingAnswerItemBase;
      onScoreChange?: (score: number) => void;
      lang?: string;
    }
  | {
      sensitiveAccess: true;
      attemptId: string;
      item: AssessmentGradingAnswerItemBase;
      sensitive: {
        answerKey?: unknown;
        config?: Record<string, unknown>;
        /** 当前学生的作答（声明 studentAnswer 后提供） */
        studentAnswer?: unknown;
        studentId?: string | null;
        studentName?: string | null;
      };
      onScoreChange?: (score: number) => void;
      lang?: string;
    };

/** Props passed to assessment.stats.item.addon extensions */
export interface AssessmentStatsItemAddonProps {
  assignmentId: string;
  item: {
    itemId: string;
    type: string;
    stem: string;
    maxScore: number;
    answered: number;
    graded: number;
    correct: number;
    correctRate: number | null;
    avgScore: number | null;
    distribution: Record<string, number>;
  };
  lang?: string;
}

/** Props passed to assessment.attempt.question.addon extensions */
export interface AssessmentAttemptQuestionAddonProps {
  assignmentId: string;
  attemptId: string;
  itemId: string;
  itemType: string;
  index: number;
  lang?: string;
}

/** 学生结果页逐题视图（基础字段不含标准答案）。 */
export interface AssessmentResultItemBase {
  itemId: string;
  type: string;
  stem: string;
  maxScore: number;
  answer: unknown;
  score: number | null;
  isCorrect: boolean | null;
  feedback: string | null;
}

/**
 * Props passed to assessment.result.item.addon extensions（学生本人）。
 *
 * 与 `AssessmentGradingAnswerAddonProps` 同构：标准答案/学生作答经
 * `sensitive` 注入，`item` 内不再声明 `answerKey`（运行时从来不放）。
 */
export type AssessmentResultItemAddonProps =
  | {
      sensitiveAccess: false;
      assignmentId: string;
      attemptId: string;
      item: AssessmentResultItemBase;
      lang?: string;
    }
  | {
      sensitiveAccess: true;
      assignmentId: string;
      attemptId: string;
      item: AssessmentResultItemBase;
      sensitive: {
        /** 仅 resultVisibility 允许且 showAnalysis 为真时出现 */
        answerKey?: unknown;
        studentAnswer?: unknown;
      };
      lang?: string;
    };

/** Props passed to course.card.action extensions */
export interface CourseCardActionSlotProps {
  course?: any;
  lang?: string;
  onRefresh?: () => void;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to editor.segment.action extensions */
export interface EditorSegmentActionSlotProps {
  segment?: any;
  segmentId?: string;
  lang?: string;
  readOnly?: boolean;
  onPatch?: (patch: any) => void;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to classroom.alert.banner extensions */
export interface ClassroomAlertBannerSlotProps {
  lessonId?: string | null;
  classId?: string | null;
  stage?: any;
  lang?: string;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to classroom.cockpit.drawer.item extensions */
export interface ClassroomCockpitDrawerItemSlotProps {
  lessonId?: string | null;
  classId?: string | null;
  stage?: any;
  lang?: string;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to classroom.stage.display.ticker extensions */
export interface ClassroomStageDisplayTickerSlotProps {
  lessonId?: string | null;
  lessonTitle?: string;
  stage?: any;
  data?: any;
  lang?: string;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to classroom.post_class.exporter extensions（summaryData 为课后总结页真实统计） */
export interface ClassroomPostClassExporterSlotProps {
  lessonId?: string | null;
  classId?: string | null;
  lang?: string;
  summaryData?: {
    lessonTitle?: string;
    className?: string;
    attemptsCount?: number;
    exitTicketStats?: { avgRating: number; count: number; topConcepts: string[] };
  } | null;
  onExport?: (format: string) => void;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to header.status_pill extensions（与 AppHeader.tsx 实际传参一致） */
export interface HeaderStatusPillSlotProps {
  dbConnected?: boolean;
  dbStatus?: string;
  lang?: string;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to admin.dashboard.card extensions（与 AdminPanel.tsx 实际传参一致） */
export interface AdminDashboardCardSlotProps {
  sqliteStats?: {
    status: string;
    type: string;
    pageSize: number;
    pageCount: number;
    diskUsageBytes: number;
    diskUsageFriendly: string;
  } | null;
  lang?: string;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to timetable.toolbar.action extensions（与 TimetableManager.tsx 实际传参一致） */
export interface TimetableToolbarActionSlotProps {
  schedules?: any[];
  currentWeekMonday?: string | null;
  lang?: string;
  onRefresh?: () => void;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to timetable.card.badge extensions（与 TimetableCalendarView.tsx 实际传参一致） */
export interface TimetableCardBadgeSlotProps {
  schedule?: any;
  lang?: string;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to computer_lab.toolbar.action extensions（与 ComputerLabManager.tsx 实际传参一致） */
export interface ComputerLabToolbarActionSlotProps {
  activeLab?: any;
  computerLabs?: any[];
  onRefresh?: () => void;
  lang?: string;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to computer_lab.seat.overlay extensions。渲染于座位单元内（occupied 与 empty 座位均渲染），宿主已做点击冒泡隔离。 */
export interface ComputerLabSeatOverlaySlotProps {
  labId?: string;
  row?: number;
  col?: number;
  /** 有学生时为学生座位分配；空座位为 null（按 isOccupied 区分） */
  seat?: any;
  isOccupied?: boolean;
  lang?: string;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to computer_lab.seating.toolbar extensions（与 ComputerLabManager.tsx 实际传参一致） */
export interface ComputerLabSeatingToolbarSlotProps {
  labId?: string;
  classId?: string | null;
  assignedSeats?: any[];
  setAssignedSeats?: (updater: any[] | ((prev: any[]) => any[])) => void;
  lang?: string;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to computer_lab.unassigned.item extensions（渲染于每个未排座学生条目旁，与宿主按钮同级） */
export interface ComputerLabUnassignedItemSlotProps {
  student?: any;
  classId?: string | null;
  labId?: string;
  lang?: string;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to computer_lab.seating.sidebar extensions（渲染于座位网格下方统计区） */
export interface ComputerLabSeatingSidebarSlotProps {
  labId?: string;
  classId?: string | null;
  assignedSeats?: any[];
  unassignedStudents?: any[];
  lang?: string;
  dispatcher?: IHostActionDispatcher;
}

// ── 课堂座位图 SlotProps（ComputerLabSeatingMap.tsx）──────────────────────

/** 课堂座位图统计摘要（宿主 useMemo 派生，只读投影） */
export interface ClassroomSeatingStats {
  totalSeats: number;
  assignedCount: number;
  onlineCount: number;
  emptySeats: number;
}

/** Props passed to classroom.seating.toolbar extensions（与 ComputerLabSeatingMap.tsx 实际传参一致） */
export interface ClassroomSeatingToolbarSlotProps {
  classId?: string;
  /** 当前机房（含 room_number / rows / cols）；班级未分配机房时整个座位图不渲染，实际恒非空 */
  lab?: any;
  stats?: ClassroomSeatingStats;
  lang?: string;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to classroom.seating.legend extensions（图例区追加） */
export interface ClassroomSeatingLegendSlotProps {
  classId?: string;
  stats?: ClassroomSeatingStats;
  lang?: string;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to classroom.seating.seat_badge extensions（每个有学生的座位内渲染徽章） */
export interface ClassroomSeatingSeatBadgeSlotProps {
  /** 座位分配（student_id / row_idx / col_idx）；无学生的座位不渲染本槽位 */
  seat?: any;
  student?: any;
  isOnline?: boolean;
  classId?: string;
  lang?: string;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to classroom.seating.seat_actions extensions（座位动作菜单项） */
export interface ClassroomSeatingSeatActionsSlotProps {
  seat?: any;
  student?: any;
  isOnline?: boolean;
  classId?: string;
  lang?: string;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to classroom.seating.summary extensions（底部汇总区追加统计卡片） */
export interface ClassroomSeatingSummarySlotProps {
  classId?: string;
  stats?: ClassroomSeatingStats;
  /** WebSocket 实时在线学生 id 列表 */
  onlineStudentIds?: string[];
  lang?: string;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to student.dashboard.hero_widget extensions（与 StudentDashboardPanel.tsx 实际传参一致） */
export interface StudentDashboardHeroWidgetSlotProps {
  studentId?: string | null;
  students?: any[];
  studentDashboardData?: any;
  lang?: string;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to student.assignment.toolbar.action extensions（与 StudentAssignmentHeader.tsx 实际传参一致） */
export interface StudentAssignmentToolbarActionSlotProps {
  assignment?: any;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to student.lesson.notes_addon extensions（与 StudentLessonView.tsx 实际传参一致） */
export interface StudentLessonNotesAddonSlotProps {
  lessonId?: string | null;
  studentId?: string | null;
  activeSegmentId?: string | null;
  lang?: string;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to student.lesson.toolbox extensions（与 StudentLessonView.tsx 实际传参一致） */
export interface StudentLessonToolboxSlotProps {
  lessonId?: string | null;
  studentId?: string | null;
  lang?: string;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to admin.user.action extensions（与 AdminPanel.tsx 实际传参一致） */
export interface AdminUserActionSlotProps {
  users?: any[];
  filteredUsers?: any[];
  lang?: string;
  onRefresh?: () => void;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to ai_sidebar.tab extensions（button/panel 双形态，渲染分支见 extension-point-renderer） */
export interface AiSidebarTabSlotProps {
  renderType?: 'button' | 'panel';
  /** 当前激活的 tab 值（插件 tab 形态为 `plugin:{pluginId}/{extId}`） */
  activeTab?: string;
  setActiveTab?: (tab: string) => void;
  lang?: string;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to peer_review.work.preview extensions */
export interface PeerReviewWorkPreviewSlotProps {
  work?: any;
  slot?: 'A' | 'B';
  isAnonymous?: boolean;
  lang?: string;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to peer_review.showcase.widget extensions */
export interface PeerReviewShowcaseWidgetSlotProps {
  // 作品形状由宿主的互评数据决定（SpotlightWorkItem），插件侧不应假定字段存在；
  // 宿主自身（ClassroomModalsHost）也是按 unknown 传入的，这里与之一致。
  workA?: unknown;
  workB?: unknown;
  annotations?: unknown[];
  isAnonymous?: boolean;
  lang?: string;
  dispatcher?: IHostActionDispatcher;
}

// ── 授课工作区控制器（classroom.active_segment.main 槽位注入）──────────────
// 插件工作区组件通过 slotProps.flow 拿到：只读快照 + 流程动作 + 消息发送。
// 这是"最小授课壳"的核心：插件不自建流程引擎，复用 LiveClassroomView 的现成状态与动作。

/** 工作区可读的课堂快照（由宿主注入，实时值） */
export interface ClassroomFlowSnapshot {
  lessonId: string | null;
  classId: string | null;
  stage: string;
  activeSegmentId: string | null;
  segments: Array<{ id: string; title?: string; type?: string; [key: string]: unknown }>;
  students: Array<{ id: string; name?: string; [key: string]: unknown }>;
  onlineStudentIds: string[];
  attempts: unknown[];
}

/** 工作区可调用的流程动作（委托给宿主现成实现，非插件自建） */
export interface ClassroomFlowController {
  snapshot: ClassroomFlowSnapshot;
  /** 推进到指定环节（走宿主 setActiveSegmentId + 持久化 + 广播） */
  setActiveSegment(segmentId: string): void;
  /** 切换课堂阶段（课前/课中/课后） */
  advanceStage(stage: string): void;
  /** 发送通讯协议可靠消息（走 classroom.sendMessage 命令） */
  sendMessage(input: {
    channel: string;
    msgType: 'request' | 'response';
    payload: unknown;
    targetUserIds?: string[] | null;
    ttlMs?: number | null;
    messageId?: string;
  }): Promise<unknown>;
  /** 刷新课件/提交数据 */
  refresh(): void;
}

/** Props passed to classroom.active_segment.main extensions */
export interface ClassroomActiveSegmentMainSlotProps {
  segment: { id: string; title?: string; type?: string; [key: string]: unknown };
  lessonId: string | null;
  classId: string | null;
  lang?: string;
  flow: ClassroomFlowController;
  onRefresh?: () => void;
  /** 学生端主工作区专用：当前学生身份（教师视角为 null）。 */
  studentId?: string | null;
  /** 学生端主工作区专用：当前学生姓名，便于插件直接展示而无需回查名单。 */
  studentName?: string | null;
}

// ── 学案编排与学习过程扩展槽位 ──────────────────────────────────────

/**
 * 学案活动摘要（提供给插件）。
 *
 * 刻意不含 `config_json` / `rubric_json`：插件需要活动内容时应走活动类型
 * 自己的渲染槽位（`xuean.activity.editor/student`），而不是从摘要里挖。
 */
export interface XueanActivitySummary {
  id: string;
  type: string;
  title: string;
  required: boolean;
  visible: boolean;
  peer_review: boolean;
  order_index: number;
  release_at: number | null;
  due_at: number | null;
  surface_id?: string | null;
}

/** Props passed to xuean.editor.toolbar extensions */
export interface XueanEditorToolbarSlotProps {
  lessonId: string;
  activities: XueanActivitySummary[];
  refresh: () => void | Promise<void>;
  lang?: string;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to xuean.activity.card.action extensions */
export interface XueanActivityCardActionSlotProps {
  activity: XueanActivitySummary;
  index: number;
  lang?: string;
  commandPayload?: { activityId: string; lessonId: string; index: number };
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to xuean.activity.card.badge extensions */
export interface XueanActivityCardBadgeSlotProps {
  activity: XueanActivitySummary;
  index: number;
  lang?: string;
}

/** Props passed to xuean.activity.editor.section extensions（编辑弹窗内按分组追加字段） */
export interface XueanActivityEditorSectionSlotProps {
  /** 分组标识，与弹窗里的 6 个 `FormSection` 一一对应 */
  sectionId: 'basic' | 'config' | 'schedule' | 'flags' | 'grading' | 'surface';
  activityType: string;
  activity: XueanActivitySummary | null;
  lessonId: string;
  lang?: string;
  /** 插件写入自己的字段后，可调用它通知宿主刷新活动列表。 */
  onSaved?: () => void | Promise<void>;
  commandPayload?: { activityId?: string; lessonId: string; activityType: string; sectionId: string };
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to xuean.courseware.card.action extensions（已选课件卡操作区） */
export interface XueanCoursewareCardActionSlotProps {
  coursewareUuid: string;
  coursewareName: string;
  activityId?: string;
  lessonId?: string;
  lang?: string;
  commandPayload: { coursewareUuid: string; activityId?: string; lessonId?: string };
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to xuean.activity.editor.footer extensions */
export interface XueanActivityEditorFooterSlotProps {
  activityType: string;
  activity: XueanActivitySummary | null;
  lessonId: string;
  lang?: string;
  /** 保存成功后通知宿主刷新列表；插件不实现保存时可不调用。 */
  onSaved?: () => void | Promise<void>;
  commandPayload?: { activityId?: string; lessonId: string; activityType: string };
}

/** Props passed to xuean.activity.teacher extensions（教师课中活动实时视图） */
export interface XueanActivityTeacherSlotProps {
  activity: {
    id: string;
    lesson_id: string;
    type: string;
    title: string;
    order_index?: number;
    [key: string]: unknown;
  };
  activityType: string;
  lessonId: string;
  classId: string | null;
  /** 活动完成概览（已交 / 应交 / 待处理），宿主聚合后注入，插件无需自行统计。 */
  summary?: { total: number; done: number; pending: number } | null;
  /** 展开状态：学生明细表是否展开，插件可据此决定是否渲染重型内容。 */
  expanded?: boolean;
  /**
   * 该活动的逐生进度快照（与只读服务 `progressRead.listActivityProgress` 同构）。
   * 仅教师/管理员可见；未上报的学生也会以 `status: 'not_started'` 出现，插件无需自行补空行。
   */
  progress?: ActivityProgressSlotView[];
  /** `progress` 中的最大 `revision`；宿主每次落库都会推进，可用来跳过重复渲染。 */
  revision?: number;
}

/**
 * 活动进度槽位视图：`docs/architecture/progress-plugin-extension-contract.md` §5.2
 * `ActivityProgressView` 的前端镜像（插件包不直接依赖 core 的 DI 类型）。
 */
export interface ActivityProgressSlotView {
  /** `xuean:<activityId>`，与事件信封的 `subjectId` 同一命名空间 */
  activityId: string;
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

/** Props passed to xuean.activity.student extensions（插件活动的学生端主渲染器） */
export interface XueanActivityStudentSlotProps {
  activity: {
    id: string;
    lesson_id: string;
    type: string;
    title: string;
    config_json?: string | null;
    [key: string]: unknown;
  };
  activityType: string;
  lessonId: string;
  /** 当前学生的活动进度；未开始或无记录时为 null。 */
  progress?: {
    status: string;
    progress_percent: number;
    score?: number | null;
    verified?: boolean;
  } | null;
  /** 当前学生身份（宿主注入，插件不应自行从全局 store 推断）。 */
  studentId?: string | null;
  classId?: string | null;
  lang?: string;
}

/** Props passed to xuean.activity.student.addon extensions */
export interface XueanActivityStudentAddonSlotProps {
  activity: {
    id: string;
    lesson_id: string;
    type: string;
    title: string;
    config_json?: string | null;
    [key: string]: unknown;
  };
  activityType: string;
  lessonId: string;
  progress?: {
    status: string;
    progress_percent: number;
    score?: number | null;
    verified?: boolean;
  } | null;
  lang?: string;
}

/** Props passed to xuean.progress.summary extensions */
export interface XueanProgressSummarySlotProps {
  lessonId: string;
  completedCount: number;
  total: number;
  percent: number;
  lang?: string;
}

/** Props passed to xuean.home.block extensions */
export interface XueanHomeBlockSlotProps {
  lessonId: string;
  blocks: Array<{ id: string; block_type: string; order_index: number; [key: string]: unknown }>;
  lang?: string;
}

// ── 班级与学生管理域 SlotProps（Issue IKYMS2）──────────────────────────
//
// 白名单投影原则（与测评域 SlotProps 同一基线）：传给插件的实体是**摘要
// 投影**而非整表对象 —— `StudentType.password` / `private_notes`（教师私密
// 备忘）与 `ClassType.class_passcode` 属敏感字段，一律不下发；确有需要的
// 场景应走 `requiresSensitive` 声明 + 授予集合机制。

/** 学生花名册白名单投影（不含 password / private_notes / lock_mode / lock_target）。 */
export interface StudentRosterSummary {
  id: string;
  name: string;
  student_number?: string;
  email: string;
  /** 性别（课堂专注力监控头像用）；未设置为 null */
  gender?: 'male' | 'female' | null;
  /** 头像 URL；未设置时为 null */
  avatar?: string | null;
  /** 专注模式锁定的课程 id；未锁定为 null */
  locked_lesson_id?: string | null;
  created_at: number;
}

/** 班级白名单投影（不含 class_passcode / class_passcode_expires_at）。 */
export interface ClassRosterSummary {
  id: string;
  name: string;
  description: string;
  student_count?: number;
  course_count?: number;
  assignment_count?: number;
  created_at: number;
}

/** Props passed to class.batch.action extensions（花名册批量操作流水线；实体为白名单投影，Issue IKYMS2 起） */
export interface ClassBatchActionSlotProps {
  classId: string;
  /** 目标班级（白名单投影；不再透传 class_passcode 等敏感字段） */
  cls: ClassRosterSummary;
  lang: 'zh' | 'en';
  /** 已选学生 id 数组 */
  selectedStudentIds: string[];
  /** 已选学生（白名单投影；不再透传 password / private_notes 等敏感字段） */
  selectedStudents: StudentRosterSummary[];
  /** 本班全部学生（白名单投影） */
  allStudents: StudentRosterSummary[];
  /** 未选中任何学生时为 true（与内置批量按钮同一禁用语义） */
  disabled: boolean;
  /** 宿主花名册重载入口：批量写操作完成后调用。 */
  onRefresh?: () => void | Promise<void>;
}

/** Props passed to class.list.toolbar.action extensions（班级列表顶部工具栏，创建班级按钮旁） */
export interface ClassListToolbarActionSlotProps {
  /** 当前可见班级（白名单投影，按学年筛选后的教师班级列表） */
  classes: ClassRosterSummary[];
  /** 批量模式下已选班级 id（未开批量模式为空数组） */
  selectedClassIds?: string[];
  lang?: 'zh' | 'en';
  /** 宿主班级列表重载入口：插件建班 / 同步学籍后调用。 */
  onRefresh?: () => void | Promise<void>;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to student.enroll.source extensions（花名册「添加学生」来源扩展） */
export interface StudentEnrollSourceSlotProps {
  classId: string;
  /** 目标班级（白名单投影） */
  classInfo: ClassRosterSummary;
  lang?: 'zh' | 'en';
  /** 宿主花名册重载入口：学生注册/加入本班后调用。 */
  onRefresh?: () => void | Promise<void>;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to student.row.action extensions（学生行内快捷操作，紧邻「移除班级」按钮） */
export interface StudentRowActionSlotProps {
  /** 目标学生（白名单投影） */
  student: StudentRosterSummary;
  classId: string;
  lang?: 'zh' | 'en';
  /** 宿主花名册重载入口：操作改变了学生归属/属性后调用。 */
  onRefresh?: () => void | Promise<void>;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to student.row.badge extensions（学生行徽章，与内置备忘/成绩预警徽章并排） */
export interface StudentRowBadgeSlotProps {
  /** 目标学生（白名单投影） */
  student: StudentRosterSummary;
  classId: string;
  lang?: 'zh' | 'en';
}

/** Props passed to class.list.batch.action extensions（班级批量操作栏；实体为白名单投影） */
export interface ClassListBatchActionSlotProps {
  /** 已选班级 id 数组 */
  selectedClassIds: string[];
  /** 已选班级（白名单投影） */
  selectedClasses: ClassRosterSummary[];
  /** 未选中任何班级时为 true（与内置批量按钮同一禁用语义） */
  disabled: boolean;
  lang?: 'zh' | 'en';
  /** 宿主班级列表重载入口：批量写操作完成后调用。 */
  onRefresh?: () => void | Promise<void>;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to class.card.badge extensions（班级行头徽章，统计区旁） */
export interface ClassCardBadgeSlotProps {
  /** 目标班级（白名单投影） */
  cls: ClassRosterSummary;
  lang?: 'zh' | 'en';
}

/** Props passed to student.settings.addon extensions（教学控制 Tab 设置项附加） */
export interface StudentSettingsAddonSlotProps {
  /** 目标学生（白名单投影） */
  student: StudentRosterSummary;
  classId: string;
  lang?: 'zh' | 'en';
  /** 宿主花名册重载入口：附加设置写操作完成后调用。 */
  onRefresh?: () => void | Promise<void>;
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to student.row.tab extensions（button/panel 双形态，同 class.tab 模式） */
export interface StudentRowTabSlotProps {
  renderType: 'button' | 'panel';
  studentId: string;
  classId: string;
  lang?: 'zh' | 'en';
  /** button 形态：当前激活 tab（内建 progress/settings/notes 或 `plugin:{pluginId}/{extId}`） */
  studentActiveTab?: string;
  /** button 形态：切换激活 tab */
  setStudentActiveTab?: (tab: string) => void;
  /** panel 形态：目标学生（白名单投影） */
  student?: StudentRosterSummary;
}

/** Props passed to student.roster.filter extensions（花名册筛选维度扩展，与备忘分类 chips 并排） */
export interface StudentRosterFilterSlotProps {
  /** 本班学生（白名单投影） */
  students: StudentRosterSummary[];
  /** 当前激活过滤键（内建 'all'/'General'/'Academic'/'Behavioral'/'SpecialCare' 或插件自定义键） */
  rosterTagFilter: string;
  /** 切换过滤键；插件自定义键需自负责其过滤语义（宿主按同名键收敛） */
  setRosterTagFilter: (v: string) => void;
  lang?: 'zh' | 'en';
}

/** Props passed to student.roster.summary extensions（花名册底部统计区） */
export interface StudentRosterSummarySlotProps {
  classId: string;
  /** 目标班级（白名单投影） */
  cls: ClassRosterSummary;
  /** 本班学生（白名单投影） */
  students: StudentRosterSummary[];
  lang?: 'zh' | 'en';
}

/** Props passed to class.create.source extensions（建班来源扩展，创建班级按钮旁） */
export interface ClassCreateSourceSlotProps {
  lang?: 'zh' | 'en';
  /** 宿主班级列表重载入口：插件建班后调用。 */
  onRefresh?: () => void | Promise<void>;
  dispatcher?: IHostActionDispatcher;
}

// ── 学期总评 / 通知中心 / 教师作业列表（Issue IKZWW7 · P0-2）──────────────

/** 学期总评成绩单行（白名单投影：不含评语正文与档案状态）。 */
export interface SemesterGradeRowView {
  studentId: string;
  studentName: string;
  studentNumber: string;
  attendanceScore: number;
  /** `null` = 无已验证进度，该分项不参与总评 */
  progressScore: number | null;
  assignmentScore: number;
  examScore: number;
  totalScore: number;
  gradeLevel: string;
}

/** Props passed to gradebook.toolbar.action extensions（学期总评顶栏操作区） */
export interface GradebookToolbarActionSlotProps {
  classId: string;
  className: string;
  semesterName: string;
  /** 当前生效的四维权重（0~1 小数，与宿主存储口径一致） */
  weights: { attendance: number; progress: number; assignment: number; exam: number };
  /** 宿主成绩单重载入口：插件改分/改权重后调用。 */
  refresh: () => void | Promise<void>;
  lang?: 'zh' | 'en';
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to gradebook.column.addon extensions（学期总评追加列，逐行渲染） */
export interface GradebookColumnAddonSlotProps {
  classId: string;
  semesterName: string;
  row: SemesterGradeRowView;
  lang?: 'zh' | 'en';
}

/** 通知条目白名单投影（学生端通知由宿主派生，不含收件人之外的任何用户信息）。 */
export interface NotificationView {
  id: string;
  /** `new_assignment` / `graded` / 插件自定义类型 */
  type: string;
  title?: string;
  message?: string;
  /** 关联实体 id（如作业 id） */
  relatedId?: string;
  createdAt?: number;
}

/** Props passed to notification.item extensions（通知条目附加区） */
export interface NotificationItemSlotProps {
  notification: NotificationView;
  lang?: 'zh' | 'en';
}

/** 教师班级作业列表的一张作业卡片（白名单投影）。 */
export interface ClassAssignmentCardView {
  assignmentId: string;
  title: string;
  /** 摘要正文（description 优先，缺失时回落 content） */
  description?: string;
  /** `pending` / `graded` */
  status: string;
  statusLabel: string;
  /** 已评分提交的平均分；无已评分提交时为 null */
  avgScore: number | null;
  pendingGradingCount: number;
  gradedCount: number;
  /** 宿主按 created_at + 7 天推算的截止时间戳（毫秒） */
  dueDateTimestamp: number;
}

/** Props passed to assignment.list.toolbar.action extensions（教师班级作业列表工具栏） */
export interface AssignmentListToolbarActionSlotProps {
  classId: string;
  className: string;
  /** 宿主作业看板重载入口。 */
  refresh: () => void | Promise<void>;
  lang?: 'zh' | 'en';
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to assignment.card.action extensions（教师作业卡片操作区） */
export interface AssignmentCardActionSlotProps {
  classId: string;
  assignment: ClassAssignmentCardView;
  refresh: () => void | Promise<void>;
  lang?: 'zh' | 'en';
  dispatcher?: IHostActionDispatcher;
}

/** Props passed to plugin.center.tab extensions（插件中心自定义子标签页） */
export interface PluginCenterTabSlotProps {
  /** 当前激活的 tab id（内建 tab 不会走到这里，只有贡献 tab 才渲染） */
  activeTab: string;
  lang?: 'zh' | 'en';
}

/** 课件库的一项课件（白名单投影）。 */
export interface CoursewareCardView {
  id: string;
  title: string;
  /** `draft` / `published` / `archived` */
  status: string;
  version: string;
  description?: string;
}

/** Props passed to courseware.hub.toolbar extensions（课件库顶栏操作区） */
export interface CoursewareHubToolbarSlotProps {
  /** 宿主课件列表重载入口。 */
  refresh: () => void | Promise<void>;
  lang?: 'zh' | 'en';
}

/** Props passed to courseware.card.action extensions（课件卡片操作区） */
export interface CoursewareCardActionSlotProps {
  courseware: CoursewareCardView;
  refresh: () => void | Promise<void>;
  lang?: 'zh' | 'en';
}
