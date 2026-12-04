/**
 * manifest-schema.ts — manifest.json 的 zod schema 运行时校验。
 *
 * Phase 3 schema (D-04, D-10):
 *   必需字段 id、name、version、main
 *   可选字段 requires、optional、capabilitiesProposed（纯字符串数组）
 *
 * Phase 6 扩展 (D-09, D-10):
 *   requires/optional 条目支持 @scope:IServiceName@^version 格式
 *   旧版 manifestSchemaV3 导出供 Phase 3-5 遗留代码继续使用
 *
 * 在插件安装/激活时校验 manifest.json，早失败并提供精确错误消息。
 */
import { z } from 'zod';
import { allowedSensitiveFields, isSensitiveField } from '../assessment/extension-sensitivity.js';

// ── V3.0: Contribution schemas ───────────────────────────────────────────

const classroomToolSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  icon: z.string().optional(),
  description: z.string().optional(),
  commandType: z.string().min(1),
  payload: z.record(z.string(), z.unknown()).optional(),
});

// ── V5.x：与 contribution-registry.ts 的 ContributionConfig 联合类型一一对应 ──
//
// 审计 E-1：此前本 schema 只枚举 6 个 slot，其余全部落到顶层 `.passthrough()`
// 原样入库 —— 「安装期 schema 校验、而非运行时」的设计承诺对多数 slot 不成立：
// 插件 manifest 里写坏形状的 timeline.segments / palette.items / peer_review.*
// 不会在安装时被拒，而要等到前端渲染对应组件时才炸，排查时现象与病因离得很远。
//
// 下面补全 contribution-registry.ts 已定义的全部 slot。**新增 slot 时请同步
// 两处**（此处校验 + registry 的 Config 接口），并优先在本文件加 zod schema。
// anchor:* 为开放命名空间（宿主公布锚点 id），继续由 passthrough 透传。

const helpDocSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string().optional(),
  markdownUrl: z.string().optional(),
});

const quickActivitySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  icon: z.string().optional(),
  description: z.string().optional(),
  category: z.string().optional(),
  commandType: z.string().optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
});

const timelineSegmentSchema = z.object({
  id: z.string().min(1),
  labelZh: z.string().min(1),
  labelEn: z.string().min(1),
  icon: z.string().optional(),
  color: z.string().optional(),
  defaultDurationMin: z.number().optional(),
});

const paletteItemSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  labelZh: z.string().min(1),
  labelEn: z.string().min(1),
  icon: z.string().optional(),
  category: z.enum(['media', 'interactive', 'container', 'custom']).optional(),
  defaultData: z.record(z.string(), z.unknown()).optional(),
});

const cockpitWidgetSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  icon: z.string().optional(),
  position: z.number().int().optional(),
  width: z.enum(['full', 'half', 'third']).optional(),
});

const stageCardSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  icon: z.string().optional(),
  theme: z.enum(['dark', 'light', 'accent']).optional(),
});

const classroomTopbarActionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  icon: z.string().optional(),
  description: z.string().optional(),
  badge: z.union([z.string(), z.number()]).optional(),
  commandType: z.string().optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
});

const classroomAttributionAwardSchema = z.object({
  id: z.string().min(1),
  dimensionId: z.string().min(1),
  name: z.string().min(1),
  description: z.string().min(1),
  icon: z.string().optional(),
  defaultDeltaPoints: z.number(),
});

const studentCompetencyDimensionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  key: z.string().min(1),
  maxScore: z.number().optional(),
  defaultWeight: z.number().optional(),
  icon: z.string().optional(),
  category: z.enum(['cognitive', 'practice', 'collaboration', 'focus', 'custom']).optional(),
});

const studentProfileWidgetSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string().optional(),
  placement: z.enum(['sidebar', 'content', 'footer']).optional(),
  order: z.number().int().optional(),
});

const canvasWidgetSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  component: z.string().min(1),
  description: z.string().optional(),
  icon: z.string().optional(),
  defaultWidth: z.number().optional(),
  defaultHeight: z.number().optional(),
  resizable: z.boolean().optional(),
});

const barometerMetricSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
  valueSource: z.string().optional(),
  color: z.string().optional(),
  tooltip: z.string().optional(),
});

const peerReviewRubricSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional(),
  maxScore: z.number().optional(),
  weight: z.number().optional(),
  icon: z.string().optional(),
  targetMetric: z.string().optional(),
});

const peerReviewBadgeSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  emoji: z.string().optional(),
  description: z.string().optional(),
  color: z.string().optional(),
  points: z.number().optional(),
});

const preclassPasscodeActionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
  order: z.number().int().optional(),
  command: z.string().optional(),
});

const preclassPasscodeAddonSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string().optional(),
  order: z.number().int().optional(),
});

const commandPaletteItemSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  category: z.string().optional(),
  description: z.string().optional(),
  keywords: z.array(z.string()).optional(),
  commandType: z.string().optional(),
  shortcut: z.string().optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
});

const quickInsertItemSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  category: z.string().optional(),
  description: z.string().optional(),
  icon: z.string().optional(),
  keywords: z.array(z.string()).optional(),
  commandType: z.string().optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
});

const aiPromptTemplateSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string().optional(),
  category: z.string().optional(),
  prompt: z.string().min(1),
  parameters: z
    .array(
      z.object({
        name: z.string().min(1),
        label: z.string().min(1),
        default: z.string().optional(),
      }),
    )
    .optional(),
});

const aiSkillSurfaceSchema = z.enum(['lesson_prep', 'admin_settings', 'classroom_live']);
const aiSkillRoleSchema = z.enum(['administrator', 'teacher', 'student']);

const aiSkillToolSchema = z.object({
  commandType: z.string().min(1),
  requiresConfirm: z.boolean().optional(),
});

const aiSkillScriptSchema = z.object({
  language: z.literal('javascript').optional(),
  /** 沙箱内执行的函数体；必须 `return` 与 outputKind 匹配的 JSON 产物。 */
  source: z.string().min(1).max(32768),
  timeoutMs: z.number().int().min(50).max(3000).optional(),
});

/**
 * `ai.skill.provider` 条目。
 *
 * 兼容说明：旧条目只需要 `id/name/description/commandType`，会被宿主归一为
 * 「单工具技能」；新增字段全部可选，用于把技能从「工具声明」升级为
 * 「技能包」（指令 + 适用场景 + 产物 + 确认策略）。
 */
const aiSkillProviderSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().min(1),
  parametersSchema: z.record(z.string(), z.unknown()).optional(),
  commandType: z.string().optional(),
  version: z.string().optional(),
  whenToUse: z.string().optional(),
  instructions: z.string().optional(),
  resources: z.array(z.string().min(1)).optional(),
  surfaces: z.array(aiSkillSurfaceSchema).optional(),
  scopes: z.array(z.string().min(1)).optional(),
  roles: z.array(aiSkillRoleSchema).optional(),
  tools: z.array(aiSkillToolSchema).optional(),
  script: aiSkillScriptSchema.optional(),
  outputKind: z.string().optional(),
  latencyClass: z.enum(['interactive', 'background']).optional(),
  maxTurns: z.number().int().min(1).max(20).optional(),
  requiresConfirm: z.boolean().optional(),
});

const aiPersonaRoleSchema = z.enum(['administrator', 'teacher', 'student']);

const aiPersonaProviderSchema = z.object({
  id: z.string().min(1),
  nameZh: z.string().min(1),
  nameEn: z.string().min(1),
  instructionZh: z.string().min(1),
  instructionEn: z.string().min(1),
  icon: z.string().optional(),
  mode: z.enum(['overlay', 'replace']).optional(),
  basePolicy: z.enum(['inherit', 'drop']).optional(),
  visibility: z.array(aiPersonaRoleSchema).optional(),
  defaultForRole: z.array(aiPersonaRoleSchema).optional(),
  toolPolicy: z
    .object({
      allow: z.array(z.string().min(1)).optional(),
      deny: z.array(z.string().min(1)).optional(),
    })
    .optional(),
  maxTurns: z.number().int().min(1).max(20).optional(),
});

const classTabSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
  position: z.number().int().optional(),
  // 可视沙箱 HTML 相对路径（同 teacherPanelSchema）：zod 默认 strip 未声明键，
  // 漏声明会让声明式 class.tab 的面板在 parse() 后丢失 view —— 表现为
  // 「Tab 按钮可点、面板渲染为 null」且无任何报错（Issue IKYMS2）。
  view: z.string().min(1).optional(),
});

const classBatchActionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
  commandType: z.string().optional(),
});

const classListToolbarActionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
  commandType: z.string().optional(),
});

const studentEnrollSourceSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
  commandType: z.string().optional(),
});

const studentRowActionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
  commandType: z.string().optional(),
});

const studentRowBadgeSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
});

const classListBatchActionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
  commandType: z.string().optional(),
});

const classCardBadgeSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
});

const studentSettingsAddonSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  icon: z.string().optional(),
});

const studentRowTabSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
  position: z.number().int().optional(),
  // 同 classTabSchema：zod strip 语义下必须显式声明 view，声明式沙箱面板才能保留。
  view: z.string().min(1).optional(),
});

const studentRosterFilterSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  icon: z.string().optional(),
});

const studentRosterSummarySchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  icon: z.string().optional(),
});

const classCreateSourceSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
  commandType: z.string().optional(),
});

const studentRowPanelSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  icon: z.string().optional(),
});

const editorHeaderActionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
  commandType: z.string().optional(),
});

const postClassWidgetSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  icon: z.string().optional(),
  position: z.number().int().optional(),
});

const coursewareViewerToolbarSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
  commandType: z.string().optional(),
});

const coursewareViewerOverlaySchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  icon: z.string().optional(),
});

// courseware.host：插件接管课件宿主。安装期即校验「要么 view、要么 entry」，
// 避免坏配置拖到运行时才发现渲染不出任何东西。
const coursewareHostSchema = z
  .object({
    id: z.string().min(1),
    label: z.string().min(1),
    description: z.string().optional(),
    replaces: z.literal('builtin').optional(),
    priority: z.number().int().optional(),
    view: z.string().min(1).optional(),
    entry: z.string().min(1).optional(),
    capabilities: z.array(z.string()).optional(),
  })
  .refine((value) => !!value.view || !!value.entry, {
    message: 'courseware.host 需要 view 或 entry',
  });

const portalTelemetrySchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
  valueSource: z.string().optional(),
});

const portalCourseBadgeSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
});

const portalTeachingModeSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string().optional(),
  icon: z.string().optional(),
});

const portalInsightSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string().optional(),
});

const portalPreflightSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  description: z.string().optional(),
});

const portalLaunchActionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
  commandType: z.string().optional(),
});

const countdownWidgetSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  icon: z.string().optional(),
});

const countdownActionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
  commandType: z.string().optional(),
});

const studentCountdownSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
});

const studentQuickActionsItemSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
  commandType: z.string().optional(),
});

const studentQuickActionsActionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
  commandType: z.string().optional(),
});

const studentQuickActionsFabSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
});

const notificationTabsSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
});

const pacingDashboardSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  icon: z.string().optional(),
});

const diagnosticFeedSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  icon: z.string().optional(),
});

const collabCanvasSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
});

const topbarPillSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
});

const attributionActionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
  commandType: z.string().optional(),
});

const leaderboardActionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
  commandType: z.string().optional(),
});

const studentProfileActionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
  commandType: z.string().optional(),
});

const studentProfileTimelineItemSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  icon: z.string().optional(),
});

const classroomHeaderActionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
  commandType: z.string().optional(),
});

const classroomAgendaActionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
  commandType: z.string().optional(),
});

const whiteboardDockPluginSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  icon: z.string().optional(),
});

const classroomAuditEventSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  icon: z.string().optional(),
});

const peerReviewActionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
  commandType: z.string().optional(),
});

const peerReviewShowcaseWidgetSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  icon: z.string().optional(),
});

const seatingToolbarSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
  commandType: z.string().optional(),
});

const seatingLegendSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  color: z.string().optional(),
  icon: z.string().optional(),
});

const seatingSeatBadgeSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
});

const seatingSeatActionsSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
  commandType: z.string().optional(),
});

const seatingSummarySchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  icon: z.string().optional(),
});

const whiteboardAutosaveStatusSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
});

const whiteboardAutosaveActionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
  commandType: z.string().optional(),
});

const teacherPanelSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  icon: z.string().optional(),
  // v0.7.6 双轨制 UI：第三方 ZIP 插件在 process 模式下无法传 React 组件，
  // 只能声明可视沙箱 HTML 的相对路径。此处必须显式列出 —— zod 的 object
  // 默认 strip 未声明键，漏声明会让 view 在 parse() 后被静默丢弃，
  // 宿主便退回「占位空态」，插件作者看到的是空白面板且无任何报错。
  view: z.string().min(1).optional(),
});

const studentFullscreenSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  icon: z.string().optional(),
});

const globalSettingSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string().optional(),
  icon: z.string().optional(),
});

const navUserMenuSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string().optional(),
  commandType: z.string().optional(),
});

/** Mode Pack（交付引擎）声明：与门户 teachingModeId 风格标签正交。 */
const modePackSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  labelEn: z.string().optional(),
  segmentTypes: z.array(z.string().min(1)).min(1),
  isDefault: z.boolean().optional(),
  prepContributionId: z.string().optional(),
  teacherWorkspaceId: z.string().optional(),
  studentWorkspaceId: z.string().optional(),
  adapterIds: z.array(z.string().min(1)).optional(),
  channels: z.array(z.string().min(1)).optional(),
  outlineContributionId: z.string().optional(),
});

/**
 * 前端专属 / 演进中的 slot。
 *
 * 这些 slot 的条目不进服务端 ContributionRegistry（由前端
 * `registerExtensionPoint` 消费），但同样声明在 manifest.contributes 里。
 * 校验保持宽松：`id` 必填、其余透传 —— 前端的 ExtensionPointConfig
 * 校验发生在注册时，此处只拦「缺 id」这类结构性错误。
 * 与上方固定 slot 的分工：服务端消费的严格校验，前端消费的宽松兜底。
 *
 * 显式列出而不 spread Object.fromEntries —— spread 进来的值是
 * `ZodArray | undefined`，不满足 zod shape（ZodRawShape）的类型约束。
 */
const frontendSlotEntrySchema = z
  .object({
    id: z.string().min(1),
  })
  .passthrough();

/**
 * 声明式导航项（`nav.item`）：只描述入口数据，不挂载 React 组件。
 * `hide` / `replaces` 作用于内置导航项 id，但受保护 id 不可被隐藏或替换。
 */
const navItemSchema = z
  .object({
    id: z.string().min(1),
    label: z.string().min(1),
    labelEn: z.string().optional(),
    icon: z.string().optional(),
    // `admin` 表示管理后台模块：由 AdminPanel 消费，不进入教师工作区侧边栏
    group: z.enum(['teaching', 'system', 'extensions', 'support', 'admin']),
    position: z.number().int().optional(),
    tab: z.string().min(1),
    view: z.string().min(1).optional(),
    visibility: z.object({ roles: z.array(z.enum(['teacher', 'administrator'])).optional() }).optional(),
    hide: z.array(z.string().min(1)).optional(),
    replaces: z.string().min(1).optional(),
  })
  .passthrough();

/**
 * 学案活动类型扩展（`xuean.activity.type`）。
 *
 * 插件可声明新的活动形式；服务端会校验 id 是否带 `<manifest.id>:` 命名空间前缀。
 */
const xueanActivityTypeSchema = z
  .object({
    id: z.string().min(1).max(128),
    label: z.string().min(1).max(120),
    labelEn: z.string().max(120).optional(),
    description: z.string().max(500).optional(),
    icon: z.string().max(128).optional(),
  })
  .passthrough();

/**
 * 学案活动编辑器 / 学生端渲染器扩展（`xuean.activity.editor` / `xuean.activity.student`）。
 *
 * 按 `activityType` 与活动行匹配；`view` 沿用插件沙箱视图约定。
 */
const xueanActivityRendererSchema = z
  .object({
    id: z.string().min(1).max(128),
    activityType: z.string().min(1).max(128),
    label: z.string().max(120).optional(),
    view: z.string().min(1).max(256).optional(),
  })
  .passthrough();

/** 插件静态目录下的相对页面路径（拒穿越、协议与绝对路径）。 */
const pluginViewPathSchema = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => {
    const trimmed = value.trim();
    return (
      !trimmed.includes('..') &&
      !trimmed.includes('://') &&
      !trimmed.startsWith('/') &&
      !trimmed.startsWith('\\') &&
      /^[a-zA-Z0-9_\-./]+$/.test(trimmed)
    );
  }, 'view 必须是插件目录下的相对路径');

/**
 * 声明式题型 UI（`assessment.question_type`）。
 *
 * manifest 只声明「编辑器 / 作答 / 复盘」三个沙箱页面；判分实现仍必须由插件
 * 服务端在 activate 时调用 `registerQuestionType` 注册（两段式注册）。
 */
const assessmentQuestionTypeSchema = z
  .object({
    id: z.string().min(1).max(128),
    label: z.string().min(1).max(120),
    labelEn: z.string().max(120).optional(),
    category: z.enum(['objective', 'subjective', 'survey', 'custom']),
    supports: z
      .array(z.enum(['quiz', 'exam', 'survey']))
      .min(1)
      .optional(),
    autoGradable: z.boolean().optional(),
    editorView: pluginViewPathSchema,
    answerView: pluginViewPathSchema.optional(),
    reviewView: pluginViewPathSchema.optional(),
    defaultConfig: z.record(z.string(), z.unknown()).optional(),
    defaultAnswerKey: z.unknown().optional(),
  })
  .passthrough();

/** 声明式周期任务（Issue IKZWW7 · P1）：宿主按 `commandType` 派发，跨隔离模式可用。 */
const pluginScheduleSchema = z
  .object({
    id: z.string().min(1).max(128),
    commandType: z.string().min(1).max(200),
    intervalMs: z
      .number()
      .int()
      .min(1000)
      .max(24 * 60 * 60 * 1000)
      .optional(),
    /** 预留：本轮只支持 `intervalMs`，声明 `cron` 会在激活时告警并跳过。 */
    cron: z.string().min(1).max(64).optional(),
    payload: z.record(z.string(), z.unknown()).optional(),
  })
  .refine((value) => Boolean(value.intervalMs || value.cron), {
    message: 'schedules 条目必须声明 intervalMs 或 cron',
  });

/** 声明式事件触发器：事件名 + 可选浅匹配条件 + 要执行的命令。 */
const pluginAutomationSchema = z.object({
  id: z.string().min(1).max(128),
  on: z.string().min(1).max(120),
  run: z.string().min(1).max(200),
  if: z.record(z.string(), z.unknown()).optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
});

/** 声明式 AI 工具：把一条命令暴露给 AI Agent（能力门禁 `agent:tool`）。 */
const pluginAiToolSchema = z.object({
  id: z.string().min(1).max(128),
  commandType: z.string().min(1).max(200),
  description: z.string().min(1).max(500),
  inputSchema: z.record(z.string(), z.unknown()).optional(),
});

const frontendSlotsShape = {
  'header.action': z.array(frontendSlotEntrySchema).optional(),
  'statusbar.item': z.array(frontendSlotEntrySchema).optional(),
  'stage.display.overlay': z.array(frontendSlotEntrySchema).optional(),
  'stage.display.action': z.array(frontendSlotEntrySchema).optional(),
  'assignment.submission.preview': z.array(frontendSlotEntrySchema).optional(),
  // 作业提交卡片操作（重新提交 / 分享 / 导出 / 第三方评分）。与 preview 同一数据域，
  // 但语义是「动作按钮」而非「内容预览」。
  'assignment.submission.actions': z.array(frontendSlotEntrySchema).optional(),
  // 作业**附件**预览：插件声明自己能处理的文件类型（extensions / mimeTypes），
  // 宿主在预览对话框里按类型匹配后给出入口。数据型贡献（远程插件可用）。
  'assignment.file.preview': z.array(frontendSlotEntrySchema).optional(),
  'student.classroom.overlay': z.array(frontendSlotEntrySchema).optional(),
  'student.profile.tab': z.array(frontendSlotEntrySchema).optional(),
  'whiteboard.renderer': z.array(frontendSlotEntrySchema).optional(),
  'whiteboard.selection.toolbar': z.array(frontendSlotEntrySchema).optional(),
  'whiteboard.context_menu': z.array(frontendSlotEntrySchema).optional(),
  'whiteboard.pagebar.action': z.array(frontendSlotEntrySchema).optional(),
  'whiteboard.page_drawer.action': z.array(frontendSlotEntrySchema).optional(),
  'whiteboard.properties.addon': z.array(frontendSlotEntrySchema).optional(),
  'timetable.tab': z.array(frontendSlotEntrySchema).optional(),
  'admin.tab': z.array(frontendSlotEntrySchema).optional(),
  'nav.item': z.array(navItemSchema).optional(),
  'workspace.view': z.array(frontendSlotEntrySchema).optional(),
  // ── 新增 20 个全域业务扩展槽 ──
  'course.list.toolbar.action': z.array(frontendSlotEntrySchema).optional(),
  'course.card.action': z.array(frontendSlotEntrySchema).optional(),
  'course.card.badge': z.array(frontendSlotEntrySchema).optional(),
  'editor.segment.action': z.array(frontendSlotEntrySchema).optional(),
  'classroom.cockpit.drawer.item': z.array(frontendSlotEntrySchema).optional(),
  'classroom.alert.banner': z.array(frontendSlotEntrySchema).optional(),
  'classroom.stage.display.ticker': z.array(frontendSlotEntrySchema).optional(),
  'classroom.post_class.exporter': z.array(frontendSlotEntrySchema).optional(),
  'timetable.toolbar.action': z.array(frontendSlotEntrySchema).optional(),
  'timetable.card.badge': z.array(frontendSlotEntrySchema).optional(),
  'computer_lab.toolbar.action': z.array(frontendSlotEntrySchema).optional(),
  'computer_lab.seat.overlay': z.array(frontendSlotEntrySchema).optional(),
  'computer_lab.seating.toolbar': z.array(frontendSlotEntrySchema).optional(),
  'computer_lab.unassigned.item': z.array(frontendSlotEntrySchema).optional(),
  'computer_lab.seating.sidebar': z.array(frontendSlotEntrySchema).optional(),
  // 排座保存前校验钩子（Issue IKYMRY）：commandType 必填，result.ok === false 否决保存
  'computer_lab.seating.save_hook': z
    .array(
      z.object({
        id: z.string().min(1),
        label: z.string().min(1),
        commandType: z.string().min(1),
      }),
    )
    .optional(),
  'student.dashboard.hero_widget': z.array(frontendSlotEntrySchema).optional(),
  'student.assignment.toolbar.action': z.array(frontendSlotEntrySchema).optional(),
  'student.lesson.notes_addon': z.array(frontendSlotEntrySchema).optional(),
  'student.lesson.toolbox': z.array(frontendSlotEntrySchema).optional(),
  'admin.dashboard.card': z.array(frontendSlotEntrySchema).optional(),
  'admin.user.action': z.array(frontendSlotEntrySchema).optional(),
  'header.status_pill': z.array(frontendSlotEntrySchema).optional(),
  'ai_sidebar.tab': z.array(frontendSlotEntrySchema).optional(),
  // ── 测评子系统扩展槽（Issue #183 / 扩展提案）──
  'assessment.list.card': z.array(frontendSlotEntrySchema).optional(),
  'assessment.attempt.toolbar': z.array(frontendSlotEntrySchema).optional(),
  'assessment.stats.card': z.array(frontendSlotEntrySchema).optional(),
  // 题库（P1）
  'assessment.bank.toolbar.action': z.array(frontendSlotEntrySchema).optional(),
  'assessment.bank.item.action': z.array(frontendSlotEntrySchema).optional(),
  'assessment.bank.import.source': z.array(frontendSlotEntrySchema).optional(),
  'assessment.bank.filter': z.array(frontendSlotEntrySchema).optional(),
  'assessment.bank.item.preview': z.array(frontendSlotEntrySchema).optional(),
  // 组卷与发布（P1）
  'assessment.editor.item.addon': z.array(frontendSlotEntrySchema).optional(),
  'assessment.editor.settings.addon': z.array(frontendSlotEntrySchema).optional(),
  'assessment.publish.preflight': z.array(frontendSlotEntrySchema).optional(),
  // 批改 / 统计 / 学生端（P2）
  'assessment.grading.toolbar.action': z.array(frontendSlotEntrySchema).optional(),
  'assessment.grading.answer.addon': z.array(frontendSlotEntrySchema).optional(),
  'assessment.stats.item.addon': z.array(frontendSlotEntrySchema).optional(),
  'assessment.attempt.question.addon': z.array(frontendSlotEntrySchema).optional(),
  'assessment.result.item.addon': z.array(frontendSlotEntrySchema).optional(),
  // ── 学案编辑器扩展槽：插件可新增活动类型并提供编辑 / 学生端渲染 ──
  'xuean.activity.type': z.array(xueanActivityTypeSchema).optional(),
  'xuean.activity.editor': z.array(xueanActivityRendererSchema).optional(),
  'xuean.activity.student': z.array(xueanActivityRendererSchema).optional(),
  // ── 学案编排与学习过程扩展槽 ──
  'xuean.editor.toolbar': z.array(frontendSlotEntrySchema).optional(),
  'xuean.activity.card.action': z.array(frontendSlotEntrySchema).optional(),
  'xuean.activity.card.badge': z.array(frontendSlotEntrySchema).optional(),
  // 按活动类型分发：与 editor/student 同一渲染器形状
  'xuean.activity.editor.footer': z.array(xueanActivityRendererSchema).optional(),
  'xuean.activity.student.addon': z.array(xueanActivityRendererSchema).optional(),
  'xuean.progress.summary': z.array(frontendSlotEntrySchema).optional(),
  'xuean.home.block': z.array(frontendSlotEntrySchema).optional(),
  // 活动编辑弹窗的分组级扩展与已选课件卡操作区（按 sectionId 分发，宽松兜底）
  'xuean.activity.editor.section': z.array(frontendSlotEntrySchema).optional(),
  'xuean.courseware.card.action': z.array(frontendSlotEntrySchema).optional(),
  // ── Issue IKZWW7：宿主编译期已有、manifest 白名单漏登记的槽位 ──
  // 这些槽位在 `src/plugin-host/types.ts` 的 ExtensionSlot 联合类型里已存在，
  // 但没进本白名单 —— 后果是第三方声明时安装期不校验，且注册链在
  // `assertSlotExists` 里被判为「未知 slot」：warn 模式只告警，
  // OPENLEARN_EXTENSION_STRICT_SLOTS=strict 下直接抛错。
  // 与既有前端槽位同样走宽松兜底（id 必填，其余字段透传）。
  // 作业批改
  'assignment.grade.toolbar.action': z.array(frontendSlotEntrySchema).optional(),
  'assignment.grade.item.addon': z.array(frontendSlotEntrySchema).optional(),
  'assignment.grade.rubric.addon': z.array(frontendSlotEntrySchema).optional(),
  // 课堂主工作区 / 备课 / 大纲
  'classroom.active_segment.main': z.array(frontendSlotEntrySchema).optional(),
  'classroom.active_segment.student_main': z.array(frontendSlotEntrySchema).optional(),
  'classroom.prep': z.array(frontendSlotEntrySchema).optional(),
  'classroom.prep.addon': z.array(frontendSlotEntrySchema).optional(),
  'classroom.outline': z.array(frontendSlotEntrySchema).optional(),
  'classroom.outline.page_action': z.array(frontendSlotEntrySchema).optional(),
  'classroom.outline.activity_action': z.array(frontendSlotEntrySchema).optional(),
  // 互动课堂顶栏与课中高级弹窗
  'classroom.toolbar.quick_action': z.array(frontendSlotEntrySchema).optional(),
  'classroom.monitor.header_action': z.array(frontendSlotEntrySchema).optional(),
  'classroom.submissions.toolbar': z.array(frontendSlotEntrySchema).optional(),
  'classroom.top_performers.action': z.array(frontendSlotEntrySchema).optional(),
  'classroom.showcase_diff.action': z.array(frontendSlotEntrySchema).optional(),
  'classroom.macro_runner.action': z.array(frontendSlotEntrySchema).optional(),
  'classroom.hardware_bridge.addon': z.array(frontendSlotEntrySchema).optional(),
  'classroom.sessions.action': z.array(frontendSlotEntrySchema).optional(),
  // 备课端环节与画板
  'editor.palette_item': z.array(frontendSlotEntrySchema).optional(),
  'editor.timeline_segment': z.array(frontendSlotEntrySchema).optional(),
  'editor.segment.type_config': z.array(frontendSlotEntrySchema).optional(),
  'editor.timeline.node_badge': z.array(frontendSlotEntrySchema).optional(),
  // 学生端环节与学业对比
  'student.segment.badge': z.array(frontendSlotEntrySchema).optional(),
  'student.segment.gate_fallback': z.array(frontendSlotEntrySchema).optional(),
  'student.academic_year.metric_card': z.array(frontendSlotEntrySchema).optional(),
  // 课表与课程向导
  'timetable.import.source': z.array(frontendSlotEntrySchema).optional(),
  'timetable.entry.action': z.array(frontendSlotEntrySchema).optional(),
  'course.wizard.quick_apply': z.array(frontendSlotEntrySchema).optional(),
  // 全局壳层
  'header.async_task.item': z.array(frontendSlotEntrySchema).optional(),
  // 学案教师端实时视图（按 activityType 分发，与 editor / student 同一渲染器形状）
  'xuean.activity.teacher': z.array(xueanActivityRendererSchema).optional(),
  // 互评
  'peer_review.work.preview': z.array(frontendSlotEntrySchema).optional(),
  // ── P0-2：学期总评 / 通知中心 / 教师作业列表（同 Issue IKZWW7）──
  'gradebook.toolbar.action': z.array(frontendSlotEntrySchema).optional(),
  'gradebook.column.addon': z.array(frontendSlotEntrySchema).optional(),
  'notification.item': z.array(frontendSlotEntrySchema).optional(),
  'assignment.list.toolbar.action': z.array(frontendSlotEntrySchema).optional(),
  'assignment.card.action': z.array(frontendSlotEntrySchema).optional(),
  // ── P2：插件中心自定义子标签页（同 Issue IKZWW7）──
  'plugin.center.tab': z.array(frontendSlotEntrySchema).optional(),
  // ── P2：课件库顶栏与卡片动作 ──
  'courseware.hub.toolbar': z.array(frontendSlotEntrySchema).optional(),
  'courseware.card.action': z.array(frontendSlotEntrySchema).optional(),
} as const;

export const pluginLocalesSchema = z
  .record(
    z.string().min(1, { error: '语言代码不能为空' }),
    z.union([z.string().min(1, { error: '语言包文件路径不能为空' }), z.record(z.string().min(1), z.string())]),
  )
  .optional();

/**
 * LearningSurface 插件渲染器（设计见 docs/architecture/learning-surface.md §6.1）。
 *
 * 第三方渲染器一律 sandbox：声明 inline 在安装期就被拒绝。
 * `view` 必填且必须是插件静态目录下的相对路径，安装期就拒绝穿越与协议注入。
 */
const learningSurfaceRendererSchema = z
  .object({
    id: z.string().min(1).max(128),
    label: z.string().min(1).max(120),
    execution: z.enum(['inline', 'sandbox']).optional(),
    view: z
      .string()
      .min(1)
      .max(256)
      .refine((value) => {
        const trimmed = value.trim();
        return (
          !trimmed.includes('..') &&
          !trimmed.includes('://') &&
          !trimmed.startsWith('/') &&
          !trimmed.startsWith('\\') &&
          /^[a-zA-Z0-9_\-./]+$/.test(trimmed)
        );
      }, 'view 必须是插件目录下的相对路径'),
    // 兼容旧 manifest 的被忽略字段：运行时只认 view，安装期要求 view 必填。
    entry: z.string().min(1).max(256).optional(),
    capabilities: z.array(z.string().min(1).max(40)).max(20).optional(),
    sourceKinds: z.array(z.enum(['courseware', 'resource', 'assignment', 'activity', 'inline'])).min(1),
    defaultSize: z
      .object({ width: z.number().positive().max(10000), height: z.number().positive().max(10000) })
      .optional(),
    minSize: z.object({ width: z.number().positive().max(10000), height: z.number().positive().max(10000) }).optional(),
    aspectRatio: z
      .string()
      .regex(/^\d{1,5}:\d{1,5}$/)
      .optional(),
  })
  .strict()
  .refine((value) => value.execution !== 'inline', '第三方 learning.surface 渲染器只能声明 sandbox 执行');

/**
 * 敏感字段声明的安装期校验。
 *
 * 只允许 L2 槽位（`ASSESSMENT_SENSITIVE_SLOT_ALLOWLIST`）声明，且字段名必须在
 * 合法集合内。学生可见槽位声明任何敏感字段都会被拒 —— 这类配置一旦静默通过，
 * 运行期也拿不到数据，作者会误以为「声明了但没生效」。
 */
function validateSensitiveDeclarations(value: Record<string, unknown>, ctx: z.RefinementCtx): void {
  for (const [slot, entries] of Object.entries(value)) {
    if (!Array.isArray(entries)) continue;
    entries.forEach((entry, index) => {
      if (!entry || typeof entry !== 'object') return;
      const declared = (entry as Record<string, unknown>).requiresSensitive;
      if (declared === undefined) return;
      const path = [slot, index, 'requiresSensitive'];
      if (!Array.isArray(declared)) {
        ctx.addIssue({
          code: 'custom',
          path,
          message: `SENSITIVE_FIELD_INVALID_SHAPE: ${slot} 的 requiresSensitive 必须是字符串数组`,
        });
        return;
      }
      const allowed = new Set<string>(allowedSensitiveFields(slot));
      for (const field of declared) {
        if (!isSensitiveField(field)) {
          ctx.addIssue({
            code: 'custom',
            path,
            message: `SENSITIVE_FIELD_UNKNOWN: ${slot} 声明了未知敏感字段 "${String(field)}"`,
          });
          continue;
        }
        if (!allowed.has(field)) {
          ctx.addIssue({
            code: 'custom',
            path,
            message: `SENSITIVE_FIELD_NOT_ALLOWED_FOR_SLOT: ${slot} 不允许声明敏感字段 "${field}"`,
          });
        }
      }
    });
  }
}

const contributesSchema = z
  .object({
    locales: pluginLocalesSchema,
    'learning.surface': z.array(learningSurfaceRendererSchema).optional(),
    'classroom.tool': z.array(classroomToolSchema).optional(),
    'teacher.tab': z
      .array(
        z.object({
          id: z.string().min(1),
          label: z.string().min(1),
          icon: z.string().optional(),
          position: z.number().int().optional(),
          // 可视沙箱视图（v0.7.6+）。同 teacherPanelSchema.view：漏声明 = 被 strip，
          // 第三方插件的教师页签会退化成空白占位。
          view: z.string().min(1).optional(),
          route: z.string().optional(),
        }),
      )
      .optional(),
    'teacher.dashboard.widget': z
      .array(
        z.object({
          id: z.string().min(1),
          label: z.string().min(1),
          icon: z.string().optional(),
          position: z.number().int().optional(),
          view: z.string().min(1).optional(),
        }),
      )
      .optional(),
    'student.view': z
      .array(
        z.object({
          id: z.string().min(1),
          label: z.string().min(1),
          icon: z.string().optional(),
          route: z.string().optional(),
          // 可视沙箱视图（v0.7.6+）。学生端同理：process 模式只能走 HTML 页面。
          view: z.string().min(1).optional(),
        }),
      )
      .optional(),
    'student.lesson.tool': z
      .array(
        z.object({
          id: z.string().min(1),
          label: z.string().min(1),
          icon: z.string().optional(),
          view: z.string().min(1).optional(),
        }),
      )
      .optional(),
    // E-1：补全 contribution-registry.ts 已定义的全部服务端 slot
    'classroom.quick_activity': z.array(quickActivitySchema).optional(),
    'timeline.segments': z.array(timelineSegmentSchema).optional(),
    'palette.items': z.array(paletteItemSchema).optional(),
    'teacher.cockpit.widget': z.array(cockpitWidgetSchema).optional(),
    'stage.display.card': z.array(stageCardSchema).optional(),
    'classroom.topbar.action': z.array(classroomTopbarActionSchema).optional(),
    'classroom.attribution.award': z.array(classroomAttributionAwardSchema).optional(),
    'student.profile.dimension': z.array(studentCompetencyDimensionSchema).optional(),
    'student.profile.card': z.array(studentProfileWidgetSchema).optional(),
    'whiteboard.canvas.widget': z.array(canvasWidgetSchema).optional(),
    'classroom.barometer.metric': z.array(barometerMetricSchema).optional(),
    'peer_review.rubric.dimension': z.array(peerReviewRubricSchema).optional(),
    'peer_review.badge': z.array(peerReviewBadgeSchema).optional(),
    'classroom.preclass.passcode_action': z.array(preclassPasscodeActionSchema).optional(),
    'classroom.preclass.passcode_addon': z.array(preclassPasscodeAddonSchema).optional(),
    'help.plugin_docs': z.array(helpDocSchema).optional(),
    // 新增核心能力槽位
    'command_palette.item': z.array(commandPaletteItemSchema).optional(),
    'quick_insert.item': z.array(quickInsertItemSchema).optional(),
    'ai.prompt.template': z.array(aiPromptTemplateSchema).optional(),
    'ai.skill.provider': z.array(aiSkillProviderSchema).optional(),
    'ai.persona.provider': z.array(aiPersonaProviderSchema).optional(),
    // 声明式服务端扩展（Issue IKZWW7 · P1）：不是 UI 槽位，由宿主在激活期接管。
    schedules: z.array(pluginScheduleSchema).optional(),
    automations: z.array(pluginAutomationSchema).optional(),
    ai_tools: z.array(pluginAiToolSchema).optional(),
    // 补齐宿主 UI 槽位
    'class.tab': z.array(classTabSchema).optional(),
    'class.batch.action': z.array(classBatchActionSchema).optional(),
    'class.list.toolbar.action': z.array(classListToolbarActionSchema).optional(),
    'student.enroll.source': z.array(studentEnrollSourceSchema).optional(),
    'student.row.action': z.array(studentRowActionSchema).optional(),
    'student.row.badge': z.array(studentRowBadgeSchema).optional(),
    'student.row.tab': z.array(studentRowTabSchema).optional(),
    'student.settings.addon': z.array(studentSettingsAddonSchema).optional(),
    'student.roster.filter': z.array(studentRosterFilterSchema).optional(),
    'student.roster.summary': z.array(studentRosterSummarySchema).optional(),
    'student.row.panel': z.array(studentRowPanelSchema).optional(),
    'class.list.batch.action': z.array(classListBatchActionSchema).optional(),
    'class.card.badge': z.array(classCardBadgeSchema).optional(),
    'class.create.source': z.array(classCreateSourceSchema).optional(),
    'editor.header.action': z.array(editorHeaderActionSchema).optional(),
    'classroom.post_class.widget': z.array(postClassWidgetSchema).optional(),
    'courseware.viewer.toolbar': z.array(coursewareViewerToolbarSchema).optional(),
    'courseware.viewer.overlay': z.array(coursewareViewerOverlaySchema).optional(),
    'courseware.attempt.answer_details': z.array(frontendSlotEntrySchema).optional(),
    'courseware.host': z.array(coursewareHostSchema).optional(),
    'classroom.portal.telemetry': z.array(portalTelemetrySchema).optional(),
    'classroom.portal.course_badge': z.array(portalCourseBadgeSchema).optional(),
    'classroom.portal.teaching_mode': z.array(portalTeachingModeSchema).optional(),
    'classroom.portal.insight': z.array(portalInsightSchema).optional(),
    'classroom.portal.preflight': z.array(portalPreflightSchema).optional(),
    'classroom.portal.launch_action': z.array(portalLaunchActionSchema).optional(),
    'classroom.countdown.widget': z.array(countdownWidgetSchema).optional(),
    'classroom.countdown.action': z.array(countdownActionSchema).optional(),
    'student.classroom.countdown': z.array(studentCountdownSchema).optional(),
    'student.quick_actions.item': z.array(studentQuickActionsItemSchema).optional(),
    'student.quick_actions.action': z.array(studentQuickActionsActionSchema).optional(),
    'student.quick_actions.fab': z.array(studentQuickActionsFabSchema).optional(),
    'classroom.notification.tabs': z.array(notificationTabsSchema).optional(),
    'classroom.pacing.dashboard': z.array(pacingDashboardSchema).optional(),
    'classroom.diagnostic.feed': z.array(diagnosticFeedSchema).optional(),
    'classroom.collab.canvas': z.array(collabCanvasSchema).optional(),
    'classroom.topbar.pill': z.array(topbarPillSchema).optional(),
    'classroom.attribution.action': z.array(attributionActionSchema).optional(),
    'classroom.leaderboard.action': z.array(leaderboardActionSchema).optional(),
    'student.profile.action': z.array(studentProfileActionSchema).optional(),
    'student.profile.timeline_item': z.array(studentProfileTimelineItemSchema).optional(),
    'classroom.header.action': z.array(classroomHeaderActionSchema).optional(),
    'classroom.agenda.action': z.array(classroomAgendaActionSchema).optional(),
    'whiteboard.dock.plugin': z.array(whiteboardDockPluginSchema).optional(),
    'classroom.audit.event': z.array(classroomAuditEventSchema).optional(),
    'peer_review.action': z.array(peerReviewActionSchema).optional(),
    'peer_review.showcase.widget': z.array(peerReviewShowcaseWidgetSchema).optional(),
    'classroom.seating.toolbar': z.array(seatingToolbarSchema).optional(),
    'classroom.seating.legend': z.array(seatingLegendSchema).optional(),
    'classroom.seating.seat_badge': z.array(seatingSeatBadgeSchema).optional(),
    'classroom.seating.seat_actions': z.array(seatingSeatActionsSchema).optional(),
    'classroom.seating.summary': z.array(seatingSummarySchema).optional(),
    'whiteboard.autosave.status': z.array(whiteboardAutosaveStatusSchema).optional(),
    'whiteboard.autosave.action': z.array(whiteboardAutosaveActionSchema).optional(),
    'teacher.panel': z.array(teacherPanelSchema).optional(),
    'student.fullscreen': z.array(studentFullscreenSchema).optional(),
    'global.setting': z.array(globalSettingSchema).optional(),
    'nav.user_menu': z.array(navUserMenuSchema).optional(),
    'mode.pack': z.array(modePackSchema).optional(),
    // 声明式题型 UI：不是渲染槽位，而是题型注册表的数据来源（判分仍走服务端注册）。
    'assessment.question_type': z.array(assessmentQuestionTypeSchema).optional(),
    // 前端专属/演进 slot：宽松兜底（结构性错误仍会被拒）
    ...frontendSlotsShape,
    // v0.2.6: 锚点槽位（anchor:*）为开放命名空间，由宿主公布锚点 id。
    // .passthrough() 保留任意 anchor:* 键（运行时透传），避免被 zod 默认 strip。
    // 锚点条目的运行时校验由前端注册时（ExtensionPointConfig）完成。
  })
  .passthrough()
  .superRefine((value, ctx) => {
    validateSensitiveDeclarations(value as Record<string, unknown>, ctx);
  })
  .optional();

/**
 * manifest `contributes` 支持的 slot 键集合。
 *
 * 供 `extension-parity` 测试与宿主声明账本对账；`contributesSchema` 被 `.optional()`
 * 包裹，故先 `unwrap()` 再取 shape。
 */
export const CONTRIBUTES_SLOT_KEYS: ReadonlyArray<string> = Object.keys(contributesSchema.unwrap().shape);

/**
 * 非槽位的声明式 `contributes` 键（Issue IKZWW7 · P0-3）。
 *
 * 这些键在 manifest 里合法，但不对应 `src/plugin-host/types.ts` 的 `ExtensionSlot`，
 * 也没有渲染调用点 —— 它们由各自领域消费（语言包 / 题型注册表 / 备课画板 / 视图路由等）。
 * 槽位目录 API 依据本清单把它们与真正的 UI 槽位分开，避免第三方按槽位注册后界面空白。
 */
export const DECLARATIVE_CONTRIBUTES_KEYS: ReadonlyArray<string> = [
  'locales',
  'timeline.segments',
  'palette.items',
  'teacher.cockpit.widget',
  'workspace.view',
  'assessment.question_type',
  'learning.surface',
  'mode.pack',
  'ai.persona.provider',
  'schedules',
  'automations',
  'ai_tools',
];

const deploySchema = z
  .object({
    script: z.string().min(1, { error: 'deploy.script 不能为空' }).optional(),
    staticRoute: z.string().optional(),
    staticDir: z.string().optional(),
  })
  .optional();

// ── V5.2: RESTful API schema ──────────────────────────────────────────

export const apiRouteSchema = z.object({
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
  path: z.string().min(1, { error: 'api route path 不能为空' }),
  auth: z.boolean().optional(),
  roles: z.array(z.string()).optional(),
  rateLimit: z
    .object({
      windowMs: z.number().optional(),
      max: z.number().optional(),
    })
    .optional(),
});

export const apiSchema = z
  .object({
    /**
     * 声明式 baseRoute —— **无路由作用**（审计 P1）。
     *
     * 全仓无任何代码按此字段挂载或匹配路由：插件 REST 端点的真实路径固定为
     * `/api/plugins/{manifest.id}/*`（见 `server/routes/plugin-api-gateway.ts`）。
     * 该字段历史上暗示「可自选挂载前缀」，实际不生效 —— 误导插件作者把
     * `baseRoute` 当能力用（如声明 `/api/plugins/exam-bank` 而真实路径是
     * `/api/plugins/@teacher/plugin-exam-bank`）。
     *
     * 安装时宿主会对声明了它的 manifest 输出一次告警。将来若实现「按
     * baseRoute 挂载」，告警与本节注释同步移除；若不再需要，下个 major 移除。
     */
    baseRoute: z.string().optional(),
    routes: z.array(apiRouteSchema).optional(),
  })
  .optional();

// ── Version 4 schema (Phase 6+) ──────────────────────────────────────────

/**
 * requiresItemSchema — requires/optional 条目的 zod 正则校验。
 *
 * 支持两种格式：
 * 1. `@scope:IServiceName`（无版本——Phase 3 格式，向后兼容）
 * 2. `@scope:IServiceName@^1.0.0`（带语义化版本范围——Phase 6 格式）
 *
 * 版本范围支持：^x.y.z, ~x.y.z, x.y.z（精确）, x.y.z-pre（pre-release）
 * 正则模式为线性（无嵌套量词），无 ReDoS 风险。
 */
const requiresItemSchema = z.string().regex(/^@[\w-]+\/[\w-]+:I\w+(?:@[\^~]?\d+\.\d+\.\d+(?:-[\w.]+)?)?$/, {
  message: 'requires/optional 条目格式无效。需要 @scope/domain:IServiceName 或 @scope/domain:IServiceName@^x.y.z',
});

/**
 * manifestSchema — 插件 manifest.json 的 zod 运行时校验 schema（Phase 6+ 增强版）。
 *
 * 与 Phase 3 的 manifestSchemaV3 的区别：
 * - requires/optional 条目通过 requiresItemSchema 正则约束，支持 @version
 * - 其他字段与 V3 完全一致
 */
export const manifestSchema = z
  .object({
    // v0.6.1 审计 C-3：禁止 ':' —— 插件内核 actor 为 `plugin:${manifest.id}`，
    // id 含 ':' 可伪造出 `plugin:@evil:admin` 这类命中 admin 启发式的 actor
    // （角色回退已同时收紧为仅 user: 形态，此处从源头再堵一层）。
    id: z
      .string()
      .min(1, { error: 'manifest.id 不能为空' })
      .refine((v) => !v.includes(':'), { error: 'manifest.id 不能包含 ":"（actor 命名空间保护）' }),
    name: z.string().min(1, { error: 'manifest.name 不能为空' }),
    version: z.string().min(1, { error: 'manifest.version 不能为空' }),
    main: z.string().min(1, { error: 'manifest.main 必须指定入口文件路径' }),
    icon: z.string().optional(),
    description: z.string().optional(),
    author: z.string().optional(),
    requires: z.array(requiresItemSchema).optional(),
    optional: z.array(requiresItemSchema).optional(),
    capabilitiesProposed: z.array(z.string()).optional(),
    /**
     * 事件订阅白名单（契约 §8）。
     *
     * 只对进度/成绩类事件生效：声明 `activity.progress_updated` /
     * `student.progress_updated` 才能订阅，且还需同时声明 `progress:read`。
     * 其它事件保持历史行为（不声明也能订阅），避免一次收紧打掉存量插件。
     */
    subscribes: z.array(z.string().min(1)).optional(),
    network: z
      .object({
        outbound: z.array(z.string().min(1)).optional(),
      })
      .optional(),
    engines: z
      .object({
        openlearn: z.string().min(1),
      })
      .optional(),
    pluginDependencies: z.array(z.string().min(1)).optional(),
    provides: z.array(z.string().min(1)).optional(),
    configuration: z
      .object({
        properties: z
          .record(
            z.string(),
            z.object({
              type: z.enum(['string', 'number', 'boolean', 'integer']),
              default: z.unknown().optional(),
              description: z.string().optional(),
              enum: z.array(z.unknown()).optional(),
              minimum: z.number().optional(),
              maximum: z.number().optional(),
              // Issue #151：允许覆盖该配置项的作用域。缺省只有 platform（老插件行为不变）。
              scope: z.array(z.enum(['platform', 'school', 'class'])).optional(),
            }),
          )
          .optional(),
      })
      .optional(),
    contributes: contributesSchema,
    classroomTools: z.array(z.unknown()).optional(),
    deploy: deploySchema,
    api: apiSchema,
  })
  .passthrough();

/**
 * Manifest 类型 — 由 manifestSchema 推导出的 TypeScript 类型。
 */
export type Manifest = z.infer<typeof manifestSchema>;

// ── Version 3 schema (Phase 3-5 backward compatibility) ──────────────────

/**
 * requiresItemV3Schema — Phase 3-5 格式的 requires 条目正则。
 *
 * 仅匹配 @scope:IServiceName（无 @version 后缀）。
 * 供 Phase 8 迁移完成前的遗留代码使用。
 */
const requiresItemV3Schema = z
  .string()
  .regex(/^@[\w-]+\/[\w-]+:I\w+$/, { message: 'requires/optional 条目格式无效。需要 @scope/domain:IServiceName' });

/**
 * manifestSchemaV3 — Phase 3-5 的旧版 manifest schema（无 @version 支持）。
 *
 * 与 manifestSchema 的唯一区别：requires/optional 使用 requiresItemV3Schema
 * （严格无 @version 后缀格式）。
 *
 * 用途：
 * - Phase 3-5 的代码和测试继续使用此 schema
 * - Phase 8 迁移完成后可移除
 */
export const manifestSchemaV3 = z
  .object({
    id: z.string().min(1, { error: 'manifest.id 不能为空' }),
    name: z.string().min(1, { error: 'manifest.name 不能为空' }),
    version: z.string().min(1, { error: 'manifest.version 不能为空' }),
    main: z.string().min(1, { error: 'manifest.main 必须指定入口文件路径' }),
    icon: z.string().optional(),
    description: z.string().optional(),
    requires: z.array(requiresItemV3Schema).optional(),
    optional: z.array(requiresItemV3Schema).optional(),
    capabilitiesProposed: z.array(z.string()).optional(),
    subscribes: z.array(z.string().min(1)).optional(),
    network: z
      .object({
        outbound: z.array(z.string().min(1)).optional(),
      })
      .optional(),
  })
  .passthrough();

/**
 * ManifestV3 类型 — 由 manifestSchemaV3 推导的类型，保留供引用。
 */
export type ManifestV3 = z.infer<typeof manifestSchemaV3>;
