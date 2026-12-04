/**
 * @openlearn/plugin-sdk — 插件开发类型定义包（V3.3）
 *
 * 为 OpenLearn 插件开发者提供类型安全的 API 契约。
 * 仅包含类型 + Token 值，不包含运行时代码。
 *
 * 用法：
 *   import type { PluginContext, Manifest } from '@openlearn/plugin-sdk';
 *   import { ICommandBusServiceToken } from '@openlearn/plugin-sdk';
 *
 * P7-A2 统一插件服务（已接入内核，插件可经 ctx.resolve 消费）：
 *   import { IPluginLifecycleManagerToken, IPluginCapabilityGatewayToken } from '@openlearn/plugin-sdk';
 *   const lifecycle = await ctx.resolve(IPluginLifecycleManagerToken); // 类型: PluginLifecycleManager
 *   const gateway = await ctx.resolve(IPluginCapabilityGatewayToken);   // 类型: PluginCapabilityGateway
 *   await lifecycle.uninstallPlugin(pluginId);
 *   gateway.listCapabilities().forEach((c) => console.log(c.id));
 */

// ── Plugin Context & Lifecycle ──────────────────────────────────────────

export type {
  PluginContext,
  PluginDatabaseAPI,
  PluginInfo,
  Disposable,
  IPluginLogger,
  ContributionAccessor,
  PluginApiRequest,
  PluginApiResponse,
  PluginApiHandler,
  PluginStreamResponse,
  PluginStreamHandler,
  IPluginHttpRouter,
} from '../core/plugin-host/types.js';

// `PluginState` 在源码里是 **enum**（运行时值），必须走 value 再导出，
// 否则消费侧 `PluginState.ACTIVE` 报 TS1362。
export { PluginState } from '../core/plugin-host/types.js';

export { PluginHttpRouter } from '../core/plugin-host/http-router.js';
export { CAP_STUDENT_DATA_READ, CAP_STUDENT_DATA_WRITE, CAP_AI_PERSONA } from '../core/plugin-host/method-policy.js';

// ── Unified Foundation Layer (P7 Sprints) ──────────────────────────────

export type {
  IPluginRuntime,
  IUnifiedPluginContext,
  IPluginLifecycleManager,
  IPluginCapabilityGateway,
  IExtensionCatalog,
  IPluginDistributionManager,
  CapabilityMetadata,
} from '../core/plugin-host/index.js';

// ⚠️ 7 个宿主内部类：**只以类型形式**对外暴露（3.7.2 起）。
//
// 历史：它们一度被放进上面的 `export type` 块，于是消费侧写 `new X(...)` 时拿到
// `TS1362: cannot be used as a value because it was exported using 'export type'`。
// 为消除该报错，曾改成值导出 —— 代价是把整条 `packages/core` 实现链（含
// `core/version.ts` 的 `import fs from 'node:fs'`）内联进 `dist/index.js`：
// 产物 13 KB → 75 KB，开头出现 `node:fs` / `node:path` / `node:url` / `node:crypto`
// 静态导入。任何把 SDK 打进 worker bundle 的第三方插件（`external: []`）都会在
// 「产物不得残留 import」自检上失败 —— class_manager 实测，CI 作业
// `Third-party plugin compatibility` 连续红。
//
// 权衡：TS1362 是**编译期**报错（看得见、可定位）；把 node 内置模块打进插件产物
// 是**运行期**崩溃（插件作者完全无从判断）。所以选类型导出。
//
// 宿主侧要用这些类请从 `packages/core/plugin-host/*.js` 直接导入 ——
// `packages/core/kernel/index.ts` 就是这么做的，SDK 不是宿主的内部依赖通道。
//
// 若将来真的出现「仓库外消费者需要 new 出来」的场景，正确做法是把该类下沉到
// 独立包，而不是重新值导出。
/**
 * @deprecated [SDK 3.9.0] 宿主内部实现门面，非插件开发者 API，计划于 SDK 4.0.0 移除。
 * 插件运行时上下文已由平台直接注入 `PluginContext`；内核侧请从 `packages/core/plugin-host/` 导入。
 */
export type { PluginRuntimeAdapter } from '../core/plugin-host/plugin-runtime-adapter.js';

/**
 * @deprecated [SDK 3.9.0] 宿主内部实现门面，非插件开发者 API，计划于 SDK 4.0.0 移除。
 * 生命周期调度请直接依赖 `WorkerManager` / `PluginLifecycleManager`；内核侧请从 `packages/core/plugin-host/` 导入。
 */
export type { PluginRuntimeComposition } from '../core/plugin-host/plugin-runtime-composition.js';

/**
 * @deprecated [SDK 3.9.0] 宿主内部实现门面，非插件开发者 API，计划于 SDK 4.0.0 移除。
 * 插件上下文已通过 `context-builder` 直接构造 `PluginContext`；内核侧请从 `packages/core/plugin-host/` 导入。
 */
export type { PluginContextAdapter } from '../core/plugin-host/plugin-context-adapter.js';
export type { PluginLifecycleManager } from '../core/plugin-host/plugin-lifecycle-manager.js';
export type { PluginCapabilityGateway } from '../core/plugin-host/plugin-capability-gateway.js';

/**
 * @deprecated [SDK 3.9.0] 宿主内部实现门面，非插件开发者 API，计划于 SDK 4.0.0 移除。
 * 扩展注册请使用 `ContributionRegistry`（`IContributionRegistryToken`）；内核侧请从 `packages/core/plugin-host/` 导入。
 */
export type { ExtensionCatalog, ExtensionCatalogSources } from '../core/plugin-host/extension-catalog.js';
export type { PluginDistributionManager } from '../core/plugin-host/plugin-distribution-manager.js';

// ── Configuration Service (V3.2) ────────────────────────────────────────

export type { IConfigService, ConfigProperty, ConfigDeclaration } from '../core/plugin-host/config-service.js';

// ── Contribution Registry (V3.2) ────────────────────────────────────────

export type {
  ContributionSummary,
  ClassroomToolConfig,
  TeacherTabConfig,
  DashboardWidgetConfig,
  StudentViewConfig,
  StudentLessonToolConfig,
  AnchorToolConfig,
  HelpDocConfig,
  QuickActivityConfig,
  TimelineSegmentConfig,
  PaletteItemContributionConfig,
  CockpitWidgetConfig,
  StageCardConfig,
  ClassroomTopbarActionConfig,
  ClassroomAttributionAwardConfig,
  StudentCompetencyDimensionConfig,
  StudentProfileWidgetConfig,
  CanvasWidgetConfig,
  BarometerMetricConfig,
  PeerReviewRubricConfig,
  PeerReviewBadgeConfig,
  PreclassPasscodeActionConfig,
  PreclassPasscodeAddonConfig,
  CommandPaletteItemConfig,
  QuickInsertItemConfig,
  AIPromptTemplateConfig,
  AISkillProviderConfig,
  AIPersonaProviderConfig,
  ClassTabConfig,
  ClassBatchActionConfig,
  ClassListToolbarActionConfig,
  StudentEnrollSourceConfig,
  StudentRowActionConfig,
  StudentRowBadgeConfig,
  ClassListBatchActionConfig,
  ClassCardBadgeConfig,
  StudentSettingsAddonConfig,
  StudentRowTabConfig,
  StudentRosterFilterConfig,
  StudentRosterSummaryConfig,
  ClassCreateSourceConfig,
  StudentRowPanelConfig,
  EditorHeaderActionConfig,
  PostClassWidgetConfig,
  CoursewareViewerToolbarConfig,
  CoursewareViewerOverlayConfig,
  CoursewareHostConfig,
  PortalTelemetryConfig,
  PortalCourseBadgeConfig,
  PortalTeachingModeConfig,
  PortalInsightConfig,
  PortalPreflightConfig,
  PortalLaunchActionConfig,
  CountdownWidgetConfig,
  CountdownActionConfig,
  StudentCountdownConfig,
  StudentQuickActionsItemConfig,
  StudentQuickActionsActionConfig,
  StudentQuickActionsFabConfig,
  NotificationTabsConfig,
  PacingDashboardConfig,
  DiagnosticFeedConfig,
  CollabCanvasConfig,
  TopbarPillConfig,
  AttributionActionConfig,
  LeaderboardActionConfig,
  StudentProfileActionConfig,
  StudentProfileTimelineItemConfig,
  ClassroomHeaderActionConfig,
  ClassroomAgendaActionConfig,
  WhiteboardDockPluginConfig,
  ClassroomAuditEventConfig,
  PeerReviewActionConfig,
  PeerReviewShowcaseWidgetConfig,
  SeatingToolbarConfig,
  SeatingLegendConfig,
  SeatingSeatBadgeConfig,
  SeatingSeatActionsConfig,
  SeatingSummaryConfig,
  WhiteboardAutosaveStatusConfig,
  WhiteboardAutosaveActionConfig,
  TeacherPanelConfig,
  StudentFullscreenConfig,
  GlobalSettingConfig,
  NavUserMenuConfig,
  CourseListToolbarActionConfig,
  CourseCardActionConfig,
  CourseCardBadgeConfig,
  EditorSegmentActionConfig,
  ClassroomCockpitDrawerItemConfig,
  ClassroomAlertBannerConfig,
  ClassroomStageDisplayTickerConfig,
  ClassroomPostClassExporterConfig,
  TimetableToolbarActionConfig,
  TimetableCardBadgeConfig,
  ComputerLabToolbarActionConfig,
  ComputerLabSeatOverlayConfig,
  ComputerLabSeatingToolbarConfig,
  ComputerLabUnassignedItemConfig,
  ComputerLabSeatingSidebarConfig,
  ComputerLabSeatingSaveHookConfig,
  StudentDashboardHeroWidgetConfig,
  StudentAssignmentToolbarActionConfig,
  StudentLessonNotesAddonConfig,
  StudentLessonToolboxConfig,
  AdminDashboardCardConfig,
  AdminUserActionConfig,
  HeaderStatusPillConfig,
  AISidebarTabConfig,
  AssignmentGradeToolbarActionConfig,
  AssignmentGradeItemAddonConfig,
  AssignmentGradeRubricAddonConfig,
  StudentSegmentGateFallbackConfig,
  EditorSegmentTypeConfigConfig,
  TimetableImportSourceConfig,
  TimetableEntryActionConfig,
  ClassroomActiveSegmentMainConfig,
  ClassroomActiveSegmentStudentMainConfig,
  StudentAcademicYearMetricCardConfig,
  EditorTimelineNodeBadgeConfig,
  StudentSegmentBadgeConfig,
  HeaderAsyncTaskItemConfig,
  ContributionConfig,
} from '../core/plugin-host/contribution-registry.js';

// ── Manifest ────────────────────────────────────────────────────────────

export type { Manifest, ManifestV3 } from '../core/esm-loader/manifest-schema.js';

// ── Mode Pack（交付引擎；与门户 teachingModeId 正交）────────────────────

export type { ModePackContribution } from '../core/plugin-host/mode-pack.js';
export {
  DEFAULT_MODE_PACK_SEGMENT_TYPE,
  BUILTIN_WHITEBOARD_MODE_PACK_ID,
  BUILTIN_XUEAN_MODE_PACK_ID,
  BUILTIN_MODE_PACKS,
  normalizeSegmentType,
  extensionCoversSegmentType,
  modePackCoversSegmentType,
  resolveModePackForSegment,
} from '../core/plugin-host/mode-pack.js';

// ── DI / Tokens ─────────────────────────────────────────────────────────

// V3.2: Token class export for plugin DI provide/consume
export { Token } from '../core/di/token.js';

export type {
  ICommandBusService,
  IEventBusService,
  IActionRegistryService,
  ICapabilityService,
  IProcessService,
  IStorageService,
  IAIService,
  AIProviderSummary,
  AIPersonaRole,
  AIPersonaToolPolicy,
  AIPersonaDefinition,
  ILessonEngineService,
  IClassroomRuntimeService,
  IPresenceEngineService,
  ITeachingCollaborationService,
  ILearningAnalyticsService,
  IAICapabilityService,
  IAssessmentGraderRegistry,
  IAssessmentQuestionTypeSummary,
  CoursewareRuntimeScript,
  IRegisteredCoursewareRuntimeScript,
  ICoursewareRuntimeScriptRegistry,
  CoursewareAdapterContribution,
  IRegisteredCoursewareAdapter,
  ICoursewareAdapterRegistry,
  CommandHandler,
  CommandMetadata,
  EventSubscriber,
} from '../core/di/interfaces.js';

export {
  ICommandBusServiceToken,
  IEventBusServiceToken,
  IActionRegistryServiceToken,
  ICapabilityServiceToken,
  IProcessServiceToken,
  IStorageServiceToken,
  IAIServiceToken,
  IDatabaseToken,
  IPluginHostToken,
  ISemesterGradeServiceToken,
  IPointsDimensionRegistryToken,
  IPointsLedgerServiceToken,
  ILessonEngineServiceToken,
  IClassroomRuntimeServiceToken,
  IPresenceEngineServiceToken,
  ITeachingCollaborationServiceToken,
  ILearningAnalyticsServiceToken,
  IAICapabilityServiceToken,
  ICapabilityRuntimeServiceToken,
  IPlatformServiceRegistryToken,
  IPluginLifecycleManagerToken,
  IExtensionCatalogToken,
  IPluginDistributionManagerToken,
  ICapabilityRegistryToken,
  IAuthSessionBridgeToken,
  ICoursewareRuntimeScriptRegistryToken,
  ICoursewareAdapterRegistryToken,
  IStageGuardServiceToken,
} from '../core/di/interfaces.js';

// ── 已收回对外承诺的 Token（@deprecated，随 SDK 3.8.0 移出导出）────────────
//
// 审计项 M-10 / F-3：`kernel/index.ts:224-226` 把这三个注册进 ServiceRegistry，
// 但**零生产 resolve** —— 全仓唯一的提及是本文件顶部的一段注释示例。
// D-2/D-6 决策：标 `@deprecated` 并移出导出。
//
// 影响面已核实：`grep -rlE "IPluginCapabilityGateway|
// IPluginRuntimeComposition" v2_plugins/ assets/` 零命中，三个脚手架模板也都没用到。
//
// 内核侧引用不受影响（走 packages/core 相对路径）。若将来接入真实消费者，把它们
// 加回上面的 value 导出块，并同步恢复 openlearn.d.ts 末尾导出块里的对应名字
// （generate-dts.mjs 会自动补齐 export 漏洞）。
//
// export type { ICapabilityGovernanceServiceToken }  ← 同 F-2，见下方注释

export type {
  PointsDimensionSpec,
  IPointsDimensionRegistry,
  PointLogItem,
  IPointsLedgerService,
  IAuthSessionBridgeService,
  AuthBridgeUser,
  StageGuardContext,
  StageGuard,
  IStageGuardService,
} from '../core/di/interfaces.js';

export type {
  IAICapability,
  IChatCapability,
  ICompletionCapability,
  IToolCapability,
  ILessonCapability,
  IWhiteboardCapability,
  IAnalyticsCapability,
  IPluginCapability,
} from '../core/ai-capability/index.js';

// `CapabilityRegistry` 在源码里是 **class**（运行时值），见 generate-dts.mjs 反向体检。
export { CapabilityRegistry } from '../core/ai-capability/registry/capability-registry.js';

export type {
  CapabilityDescriptor,
  CapabilityContext,
  CapabilityRole,
  CapabilityCategory,
  ResultType,
  InvocationRequest,
  CapabilityResult,
  ICapabilityProviderHandler,
} from '../core/capability/index.js';

// ── Capability Governance (@experimental，已移出 SDK 导出) ────────────────
//
// 审计项 M-9 / F-2：capability-governance 子系统（529 行）零生产 resolve。
// #426 已停止在内核启动时实例化/注册 DI；代码保留为 `@experimental` 参考实现，
// 并继续收回对外承诺。若将来接入真实调用路径并稳定，再把导出加回。
//
// 这段导出在 SDK 3.8.0 中移除。外部插件若曾 import 这些类型会编译失败 —— 这是有意的：
// 对外承诺一个零消费者的 API 比不承诺更糟。若将来接入真实调用路径并稳定，把
// `export type { … }` 加回并去掉 index.ts 里的 @experimental 注释即可。

export type {
  ServiceDescriptor,
  ServiceLifecycleState,
  ServiceInspectionInfo,
  IAIServiceContract,
  ILessonServiceContract,
  IWhiteboardServiceContract,
  IAnalyticsServiceContract,
  IStorageServiceContract,
  IPluginServiceContract,
  IRuntimeServiceContract,
} from '../core/service-registry/index.js';

// `ServiceScope` 在源码里是 **class**（运行时值），见 generate-dts.mjs 反向体检。
export { ServiceScope } from '../core/service-registry/index.js';

// ── Learning Analytics Engine ───────────────────────────────────────────

export type {
  NormalizedAnalyticsEvent,
  RawAnalyticsMetrics,
  HighLevelIndicators,
  StudentAnalyticsModel,
  GroupAnalyticsModel,
  LessonAnalyticsModel,
  WhiteboardAnalyticsModel,
  CodeAnalyticsModel,
  QuizAnalyticsModel,
  AIAnalyticsModel,
  AnalyticsInsight,
  PredictionResult,
  AnalyticsPrivacyConfig,
  CustomMetricDefinition,
  CustomIndicatorDefinition,
  CustomInsightRule,
} from '../core/analytics-engine/index.js';

// ── Teaching Collaboration Engine ───────────────────────────────────────

export type {
  Participant,
  ParticipantRole,
  CollaborationPermission,
  CollaborationMode,
  GroupData,
  GroupWorkspaceData,
  SharedObjectData,
  ObjectLock,
  SyncType,
  SyncMessage,
  CollaborationAnalyticsData,
  CollaborationEventType,
  CollaborationEventMap,
} from '../core/collaboration-engine/index.js';

// ── Presence Engine ─────────────────────────────────────────────────────

export type {
  PresenceEntity,
  EntityType,
  EntityRole,
  FocusState,
  ConnectionState,
  InteractionSignal,
  TeacherStatus,
  StudentStatus,
  AIStatus,
  PluginStatus,
  WhiteboardStatus,
  StageStatus,
  GroupStatus,
  GroupPresenceData,
  PresenceDashboardMetrics,
  PresencePrivacyConfig,
  PresenceDiff,
  PresenceEventType,
  PresenceEventMap,
  CustomPresenceDefinition,
} from '../core/presence-engine/index.js';

// ── Classroom Runtime ───────────────────────────────────────────────────

export type {
  RuntimeLifecycleState,
  RuntimeRole,
  RuntimePermission,
  UserParticipant,
  RuntimeStateTree,
  RuntimeEventMap,
  RuntimeEventType,
  RuntimeEventEnvelope,
  IRuntimeService,
  IRuntimeModule,
  RuntimeHookName,
  RuntimeContextData,
  RuntimeSnapshot,
} from '../core/classroom-runtime/index.js';

// ── Lesson Engine ───────────────────────────────────────────────────────

export type {
  Lesson,
  Flow,
  Stage,
  Activity,
  ActivityDefinition,
  ActivityConfig,
  StageAnalytics,
  TeachingObject,
  StudentAction,
  LessonSnapshot,
  LessonEventType,
  TeachingContextData,
} from '../core/lesson-engine/index.js';

// ── Command & Event ─────────────────────────────────────────────────────

export type { PlatformCommand } from '../core/command-bus/index.js';
export type { PlatformEvent } from '../core/event-bus/index.js';

// ── Action Registry ─────────────────────────────────────────────────────

export type { ActionDescriptor } from '../core/registry/index.js';

// ── Activity Ecosystem (Sprint P7-01) ─────────────────────────────────
// Third-party plugins build Activity Providers with the SAME APIs as the
// official activities, then register them via `ctx.resolve(IActivityRegistryToken)`.

export type {
  ActivityCategory,
  ActivityRole,
  ActivityDevice,
  ActivityLifecycleState,
  ActivityProviderDescriptor,
  ActivityProvider,
  ActivityContext,
  ActivityClassroomContext,
  // `defineActivityProvider` / `BaseActivityProvider` 的签名组成部分 ——
  // 插件要传 descriptor + 生命周期钩子就必须能 import 到这两个类型。
  ActivityEventName,
  BaseActivityProviderOptions,
} from '../activity-ecosystem/index.js';

export {
  IActivityRegistryToken,
  ACTIVITY_EVENTS,
  BaseActivityProvider,
  defineActivityProvider,
} from '../activity-ecosystem/index.js';

// ── Classroom Lifecycle & Interaction Engine Extensibility ─────────────────
export type {
  ClassroomLifecycleStage,
  StageGuardResult,
  ClassroomStageGuard,
  IClassroomLifecycleService,
  QuickActivityDescriptor,
  IClassroomActivityCatalog,
  IInteractionRuntimeService,
  ClassroomCountdownDescriptor,
  IClassroomCountdownService,
  IClassroomMessageService,
  ICreditAwardService,
  ICreditRedemptionService,
  IRewardCatalogReader,
} from '../core/di/interfaces.js';

export {
  IClassroomLifecycleServiceToken,
  IClassroomActivityCatalogToken,
  IInteractionRuntimeServiceToken,
  IClassroomCountdownServiceToken,
  IAssessmentGraderRegistryToken,
  IClassroomMessageServiceToken,
  ICreditAwardServiceToken,
  IRewardCatalogServiceToken,
  ICreditRedemptionServiceToken,
} from '../core/di/interfaces.js';

// ── Submission Adapter（第三方教学模式的成绩采集扩展点）─────────────────
export type {
  NormalizedSubmission,
  SubmissionFilter,
  SubmissionAdapter,
  SubmissionAdapterDescriptor,
  SubmissionKind,
  SubmissionStatus,
  GradeWriteInputView,
  RegisterAdapterResult,
} from '../core/submission-adapter/index.js';
export { ISubmissionRegistryToken, ISubmissionAggregatorToken } from '../core/submission-adapter/index.js';
export type { INetworkProxyService } from '../core/di/interfaces.js';
export { INetworkProxyServiceToken } from '../core/di/interfaces.js';

// ── 能力字符串清单（Issue #368）─────────────────────────────────────────
// 唯一权威来源是 core/capability/catalog.ts；插件构建脚本可调用
// assertValidManifestCapabilities() 在打包期拦住拼错 / 捏造的权限串。
export type { Capability } from '../core/capability/catalog.js';
export {
  CAP,
  CAPABILITIES,
  KNOWN_CAPABILITIES,
  isKnownCapability,
  validateManifestCapabilities,
  assertValidManifestCapabilities,
} from '../core/capability/catalog.js';
// ── 受管名册（Issue #366）────────────────────────────────────────────────
// 插件读取班级 / 学生信息的唯一受支持通道；直查 classes / students / class_students
// 会被 sql-guard 拒绝。需在 manifest 声明 management:read。
export type { IClassRosterService, RosterClassSummary, RosterStudentRef } from '../core/di/interfaces.js';
export { IClassRosterServiceToken } from '../core/di/interfaces.js';
// ── 课节标题只读（lessons 仍在 sql-guard 黑名单）────────────────────────
// 进程插件按 lessonId 读取标题与时间线环节标题。需 lesson:read，且只能看到
// 当前登录用户在 GET /api/lessons/:id 里也能看到的课节。
export type { ILessonOutlineService, LessonOutline, LessonSegmentTitle } from '../core/di/interfaces.js';
export { ILessonOutlineServiceToken } from '../core/di/interfaces.js';

// ── P0 第三方插件安全扩展：作业提交 / 学案进度 / 课后报告 / 学生自发消息 ──
// 前三个是只读替代通道（目标表在 sql-guard 禁读清单里）；最后一个把课堂消息的
// sender 从 plugin 换成宿主派生的学生 actor，不要求 lesson:write。
export type {
  AssignmentSubmissionView,
  IAssignmentSubmissionService,
  XueanActivityProgressView,
  IXueanActivityProgressService,
  // ── P2 进度只读服务（逐生明细 + 本人汇总，`progress:read`）──────────────
  LessonProgressView,
  ActivityProgressView,
  MyProgressView,
  AttemptProgressView,
  IProgressReadService,
  ClassroomReportSessionSummary,
  LessonReportSummary,
  ILessonReportService,
  ClassroomSelfMessageInput,
  IClassroomSelfMessageService,
  AssessmentBrief,
  AssessmentAssignmentBrief,
  AssessmentStatsItemView,
  AssessmentStatsView,
  AssessmentBankItemBrief,
  AssessmentAttemptBrief,
  IAssessmentReadService,
} from '../core/di/interfaces.js';
export {
  IAssignmentSubmissionServiceToken,
  IXueanActivityProgressServiceToken,
  IProgressReadServiceToken,
  ILessonReportServiceToken,
  IReportExportRegistryToken,
  IDataSyncAdapterRegistryToken,
  IClassroomSelfMessageServiceToken,
  IAssessmentReadServiceToken,
} from '../core/di/interfaces.js';

// ── 文件存储三插槽扩展（LayoutPolicy / StorageBackend / FileProcessor） ──
export type {
  FilePurpose,
  FileAccessScope,
  FileAssetContext,
  FileStorageBackendCapabilities,
  FileStorageBackend,
  FileProcessorStage,
  FileProcessorContext,
  FileProcessorResult,
  FileProcessor,
  FileLayoutTokenResolver,
  IRegisteredFileBackend,
  IRegisteredFileProcessor,
  IFileStorageExtensionRegistry,
} from '../core/di/interfaces.js';
export { IFileStorageExtensionRegistryToken } from '../core/di/interfaces.js';
