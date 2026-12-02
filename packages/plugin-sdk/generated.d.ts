/**
 * @openlearn/plugin-sdk — **自动生成，请勿手工编辑**
 *
 * 由 packages/plugin-sdk/generate-dts.mts 从 packages/core/ 源码抽取。
 * 手写契约请改 openlearn.d.ts —— 本文件会在 build 时被覆盖。
 *
 * 覆盖符号：313 个（入口导出但手写 d.ts 未声明的 313 项及其类型引用闭包）
 */

/** @see packages/core/analytics-engine/types.ts */
interface AIAnalyticsModel {
    readonly callCount: number;
    readonly generatedContentCount: number;
    readonly teacherAdoptionRate: number;
    readonly studentUsageRate: number;
    readonly averageResponseTimeMs: number;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the ai.persona.provider slot (declarative AI persona templates). */
interface AIPersonaProviderConfig {
    id: string;
    nameZh: string;
    nameEn: string;
    instructionZh: string;
    instructionEn: string;
    icon?: string;
    mode?: 'overlay' | 'replace';
    basePolicy?: 'inherit' | 'drop';
    visibility?: Array<'administrator' | 'teacher' | 'student'>;
    defaultForRole?: Array<'administrator' | 'teacher' | 'student'>;
    toolPolicy?: {
        allow?: string[];
        deny?: string[];
    };
    maxTurns?: number;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the ai.prompt.template slot (AI prompt engineering templates). */
interface AIPromptTemplateConfig {
    id: string;
    title: string;
    description?: string;
    category?: string;
    prompt: string;
    parameters?: Array<{
        name: string;
        label: string;
        default?: string;
    }>;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the ai_sidebar.tab slot. */
interface AISidebarTabConfig {
    id: string;
    label: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the ai.skill.provider slot (AI tool & function calling capabilities). */
interface AISkillProviderConfig {
    id: string;
    name: string;
    description: string;
    parametersSchema?: Record<string, unknown>;
    commandType?: string;
}

/** @see packages/core/presence-engine/types.ts */
type AIStatus = 'Idle' | 'Thinking' | 'Generating' | 'Explaining' | 'Evaluating' | 'Waiting' | 'Unavailable';

/** @see packages/core/security/plugin-signature.ts */
declare const ATTESTATION_V2_PREFIX: 'openlearn-plugin-attestation-v2';

/** @see packages/core/lesson-engine/types.ts */
interface Activity {
    id: string;
    type: string; // e.g. 'video', 'image', 'python', 'quiz', 'discussion', 'ai_question', 'web_browse', 'geogebra'
    title: string;
    config: ActivityConfig;
    status: ActivityStatus;
    teachingObjects: TeachingObject[];
    metadata?: Record<string, unknown>;
}

/** @see packages/core/activity-contract/types.ts */
type ActivityActorRole = 'teacher' | 'student' | 'administrator' | 'assistant';

/** @see packages/core/lesson-engine/types.ts */
interface ActivityConfig {
    autoAdvance?: boolean;
    timeoutSeconds?: number;
    allowStudentInteraction?: boolean;
    customProps?: Record<string, unknown>;
}

/** @see packages/core/lesson-engine/types.ts */
interface ActivityDefinition {
    type: string;
    name: string;
    description: string;
    category: 'media' | 'coding' | 'assessment' | 'collaboration' | 'simulation' | 'ai' | 'custom';
    icon?: string;
    defaultConfig?: ActivityConfig;
    onStart?: (activity: Activity, context: TeachingContextData) => void | Promise<void>;
    onPause?: (activity: Activity, context: TeachingContextData) => void | Promise<void>;
    onEnd?: (activity: Activity, context: TeachingContextData) => void | Promise<void>;
}

/** @see packages/core/activity-contract/types.ts */
/** 所有活动体系共享的“定义”元数据。 */
interface ActivityDescriptorBase {
    readonly kind: ActivityKind;
    readonly activityId: ActivityId;
    readonly title: string;
    readonly category: string;
    readonly icon?: string;
    readonly description?: string;
    readonly roles?: ReadonlyArray<ActivityActorRole>;
    readonly capabilities?: ReadonlyArray<string>;
    readonly deprecated?: {
        readonly since: string;
        readonly removedIn?: string;
        readonly replacement?: string;
    };
}

/** @see packages/core/activity-contract/types.ts */
/** 形如 `provider:official_quiz` / `xuean:9f3c...` / `lesson-engine:quiz` */
type ActivityId = `${ActivityKind}:${string}`;

/** @see packages/core/activity-contract/types.ts */
/**
 * OpenLearn Activity Contract — 跨活动体系的共享类型与 ID 命名空间。
 *
 * 该包只允许包含类型与纯函数，禁止 import `server/`、`packages/core/` 的运行时模块，
 * 以免在 kernel / plugin-host / activity-ecosystem 之间形成环。
 */
type ActivityKind = 'provider' | 'xuean' | 'lesson-engine' | 'classroom-legacy';

/** @see packages/core/lesson-engine/types.ts */
type ActivityStatus = 'idle' | 'active' | 'paused' | 'completed' | 'skipped';

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the admin.dashboard.card slot. */
interface AdminDashboardCardConfig {
    id: string;
    title: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the admin.user.action slot. */
interface AdminUserActionConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/analytics-engine/types.ts */
interface AnalyticsInsight {
    readonly id: string;
    readonly title: string;
    readonly description: string;
    readonly severity: InsightSeverity;
    readonly category: 'interaction' | 'completion' | 'duration' | 'mastery' | 'pace';
    readonly recommendation?: string;
    readonly timestamp: number;
}

/** @see packages/core/analytics-engine/types.ts */
// ── Privacy & SDK Extensions ───────────────────────────────────────────────
interface AnalyticsPrivacyConfig {
    readonly anonymousAnalysis: boolean;
    readonly dataMasking: boolean;
    readonly retentionPeriodDays: number;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the assignment.grade.item.addon slot. */
interface AssignmentGradeItemAddonConfig {
    id: string;
    label: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the assignment.grade.rubric.addon slot. */
interface AssignmentGradeRubricAddonConfig {
    id: string;
    label: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the assignment.grade.toolbar.action slot. */
interface AssignmentGradeToolbarActionConfig {
    id: string;
    label: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.attribution.action slot. */
interface AttributionActionConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/plugin-host/mode-pack.ts */
declare const BUILTIN_MODE_PACKS: readonly ModePackContribution[];

/** @see packages/core/plugin-host/mode-pack.ts */
declare const BUILTIN_WHITEBOARD_MODE_PACK: ModePackContribution;

/** @see packages/core/plugin-host/mode-pack.ts */
declare const BUILTIN_WHITEBOARD_MODE_PACK_ID: '@openlearn/mode-whiteboard';

/** @see packages/core/plugin-host/mode-pack.ts */
declare const BUILTIN_XUEAN_MODE_PACK: ModePackContribution;

/** @see packages/core/plugin-host/mode-pack.ts */
declare const BUILTIN_XUEAN_MODE_PACK_ID: '@openlearn/mode-xuean';

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.barometer.metric slot (rhythm barometer metric gauge). */
interface BarometerMetricConfig {
    id: string;
    label: string;
    icon?: string;
    valueSource?: string;
    color?: string;
    tooltip?: string;
}

/** @see packages/core/capability/catalog.ts */
declare const CAP: any; // 初始化器非字面量，未收敛

/** @see packages/core/capability/catalog.ts */
declare const CAPABILITIES: readonly Capability[];

/** @see packages/core/capability/catalog.ts */
declare const CAP_AI_PERSONA: 'ai:persona';

/** @see packages/core/capability/catalog.ts */
declare const CAP_STUDENT_DATA_READ: 'student-data:read';

/** @see packages/core/capability/catalog.ts */
declare const CAP_STUDENT_DATA_WRITE: 'student-data:write';

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the whiteboard.canvas.widget slot (draggable interactive canvas widgets). */
interface CanvasWidgetConfig {
    id: string;
    title: string;
    component: string;
    description?: string;
    icon?: string;
    defaultWidth?: number;
    defaultHeight?: number;
    resizable?: boolean;
}

/** @see packages/core/capability/catalog.ts */
type Capability = (typeof CAP)[keyof typeof CAP];

/** @see packages/core/capability/types/index.ts */
type CapabilityCategory = 'lesson' | 'whiteboard' | 'notebook' | 'plugin' | 'analytics' | 'ai' | string;

/** @see packages/core/capability/types/index.ts */
interface CapabilityContext {
    readonly lessonId?: string;
    readonly whiteboardId?: string;
    readonly studentId?: string;
    readonly teacherId?: string;
    readonly analyticsSessionId?: string;
    readonly conversationId?: string;
    readonly pluginId?: string;
    readonly actorRole: CapabilityRole;
}

/** @see packages/core/capability/types/index.ts */
interface CapabilityDescriptor {
    readonly id: string;
    readonly name: string;
    readonly category: CapabilityCategory;
    readonly provider: string;
    readonly permission: ReadonlyArray<CapabilityRole>;
    readonly inputSchema: Record<string, unknown>;
    readonly outputSchema: Record<string, unknown>;
    readonly metadata: Record<string, unknown>;
    readonly tags: ReadonlyArray<string>;
    readonly version: string;
}

/** @see packages/core/capability/types/index.ts */
interface CapabilityResult<T = unknown> {
    readonly invocationId: string;
    readonly capabilityId: string;
    readonly resultType: ResultType;
    readonly data: T;
    readonly executionTimeMs: number;
    readonly success: boolean;
    readonly error?: string;
}

/** @see packages/core/capability/types/index.ts */
/**
 * OpenLearn Capability Invocation Framework - Strict TypeScript Definitions
 * No `any` types permitted. Uses Interfaces, Generics, and Readonly types throughout.
 */
type CapabilityRole = 'Teacher' | 'Student' | 'Plugin' | 'AI' | 'Observer' | 'System';

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the class.batch.action slot. */
interface ClassBatchActionConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the class.card.badge slot（班级行头徽章，Issue IKYOXD）。 */
interface ClassCardBadgeConfig {
    id: string;
    label: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the class.create.source slot（建班来源扩展，Issue IKYOXD）。 */
interface ClassCreateSourceConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the class.list.batch.action slot（班级批量操作栏，Issue IKYOXD）。 */
interface ClassListBatchActionConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the class.list.toolbar.action slot（班级列表顶部工具栏，Issue IKYMS2）。 */
interface ClassListToolbarActionConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the class.tab slot. */
interface ClassTabConfig {
    id: string;
    label: string;
    icon?: string;
    position?: number;
    /** 可视沙箱 HTML 相对路径；声明后面板经 PluginSandboxIframeView 渲染（Issue IKYMS2）。 */
    view?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.active_segment.main slot. */
interface ClassroomActiveSegmentMainConfig {
    id: string;
    segmentType?: string;
    label: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.active_segment.student_main slot (学生端对称工作区). */
interface ClassroomActiveSegmentStudentMainConfig {
    id: string;
    segmentType?: string;
    label: string;
    icon?: string;
    /** true = 命中该环节时学生端主视图自动切到本工作区（替代原生内容面板） */
    primary?: boolean;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.agenda.action slot. */
interface ClassroomAgendaActionConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.alert.banner slot. */
interface ClassroomAlertBannerConfig {
    id: string;
    label: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.attribution.award slot (custom award criteria in point awarding modal). */
interface ClassroomAttributionAwardConfig {
    id: string;
    dimensionId: string;
    name: string;
    description: string;
    icon?: string;
    defaultDeltaPoints: number;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.audit.event slot. */
interface ClassroomAuditEventConfig {
    id: string;
    title: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.cockpit.drawer.item slot. */
interface ClassroomCockpitDrawerItemConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.header.action slot. */
interface ClassroomHeaderActionConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.post_class.exporter slot. */
interface ClassroomPostClassExporterConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.stage.display.ticker slot. */
interface ClassroomStageDisplayTickerConfig {
    id: string;
    label: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.topbar.action slot (custom action buttons in the unified 48px topbar). */
interface ClassroomTopbarActionConfig {
    id: string;
    name: string;
    icon?: string;
    description?: string;
    badge?: string | number;
    commandType?: string;
    payload?: Record<string, unknown>;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the teacher.cockpit.widget slot (learning radar cards). */
interface CockpitWidgetConfig {
    id: string;
    title: string;
    icon?: string;
    position?: number;
    width?: 'full' | 'half' | 'third';
}

/** @see packages/core/analytics-engine/types.ts */
interface CodeAnalyticsModel {
    readonly runCount: number;
    readonly errorRate: number;
    readonly debugCount: number;
    readonly completionRate: number;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.collab.canvas slot. */
interface CollabCanvasConfig {
    id: string;
    label: string;
    icon?: string;
}

/** @see packages/core/collaboration-engine/types.ts */
interface CollaborationAnalyticsData {
    participationCount: number;
    editCount: number;
    discussionCount: number;
    teacherPatrolCount: number;
    groupSwitchCount: number;
    broadcastCount: number;
}

/** @see packages/core/collaboration-engine/types.ts */
// ── Collaboration Event Map ────────────────────────────────────────────────
interface CollaborationEventMap {
    ParticipantJoined: {
        readonly participant: Participant;
        readonly timestamp: number;
    };
    ParticipantLeft: {
        readonly participantId: string;
        readonly timestamp: number;
    };
    PermissionChanged: {
        readonly role: ParticipantRole;
        readonly permissions: ReadonlyArray<CollaborationPermission>;
        readonly timestamp: number;
    };
    GroupCreated: {
        readonly group: GroupData;
        readonly timestamp: number;
    };
    GroupChanged: {
        readonly groupId: string;
        readonly action: string;
        readonly timestamp: number;
    };
    TeacherPatrol: {
        readonly teacherId: string;
        readonly targetGroupId: string;
        readonly action: 'enter' | 'leave' | 'annotate' | 'takeover';
        readonly timestamp: number;
    };
    BroadcastStarted: {
        readonly broadcastType: string;
        readonly sourceId: string;
        readonly targetGroupIds: ReadonlyArray<string>;
        readonly timestamp: number;
    };
    BroadcastFinished: {
        readonly broadcastId: string;
        readonly timestamp: number;
    };
    WorkspaceMerged: {
        readonly sourceWorkspaceId: string;
        readonly targetWorkspaceId: string;
        readonly timestamp: number;
    };
    ResultCollected: {
        readonly groupResults: ReadonlyArray<Record<string, unknown>>;
        readonly timestamp: number;
    };
}

/** @see packages/core/collaboration-engine/types.ts */
type CollaborationEventType = keyof CollaborationEventMap;

/** @see packages/core/collaboration-engine/types.ts */
type CollaborationMode = 'Teacher Presentation' | 'Teacher + Student' | 'Student Independent' | 'Small Group' | 'Whole Class' | 'Teacher Review' | 'AI Assisted';

/** @see packages/core/collaboration-engine/types.ts */
type CollaborationPermission = 'Whiteboard Edit' | 'Whiteboard View' | 'Comment' | 'Annotation' | 'Run Code' | 'Submit Quiz' | 'Create Object' | 'Delete Object' | 'Broadcast' | 'Group Switch' | 'Teacher Review' | 'AI Operation';

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the command_palette.item slot (global command palette Ctrl+K). */
interface CommandPaletteItemConfig {
    id: string;
    title: string;
    category?: string;
    description?: string;
    keywords?: string[];
    commandType?: string;
    shortcut?: string;
    payload?: Record<string, unknown>;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the computer_lab.seat.overlay slot. */
interface ComputerLabSeatOverlayConfig {
    id: string;
    label?: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/**
 * A contribution to the computer_lab.seating.save_hook slot（Issue IKYMRY）。
 *
 * 纯声明式校验钩子：保存排座前宿主逐个派发 commandType 命令
 * （payload 含 labId / classId / seats），result.ok === false 即否决保存。
 * 该槽位不渲染任何 UI。
 */
interface ComputerLabSeatingSaveHookConfig {
    id: string;
    label: string;
    /** 必填：保存前派发的 namespaced 命令类型 */
    commandType: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the computer_lab.seating.sidebar slot. */
interface ComputerLabSeatingSidebarConfig {
    id: string;
    label?: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the computer_lab.seating.toolbar slot. */
interface ComputerLabSeatingToolbarConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the computer_lab.toolbar.action slot. */
interface ComputerLabToolbarActionConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the computer_lab.unassigned.item slot. */
interface ComputerLabUnassignedItemConfig {
    id: string;
    label?: string;
    icon?: string;
}

/** @see packages/core/presence-engine/types.ts */
type ConnectionState = 'connected' | 'reconnecting' | 'disconnected' | 'offline';

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.countdown.action slot. */
interface CountdownActionConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.countdown.widget slot. */
interface CountdownWidgetConfig {
    id: string;
    title: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the course.card.action slot. */
interface CourseCardActionConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the course.card.badge slot. */
interface CourseCardBadgeConfig {
    id: string;
    label: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the course.list.toolbar.action slot. */
interface CourseListToolbarActionConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/**
 * A contribution to the `courseware.host` slot。
 *
 * 插件可声明一个「课件宿主」，用于接管内置 `CoursewareHost` 的渲染。
 * 只有当 `replaces: 'builtin'` 时才参与接管；多个候选按 `priority` 取最高，
 * 同优先级按插件 id 稳定排序，冲突由服务端记录并回落内置宿主。
 */
interface CoursewareHostConfig {
    id: string;
    label: string;
    description?: string;
    /** 声明接管内置宿主 */
    replaces?: 'builtin';
    /** 优先级，数值越大越优先（默认 0） */
    priority?: number;
    /** 沙箱入口（插件静态目录下的 HTML） */
    view?: string;
    /** 远程模块入口（与 view 二选一） */
    entry?: string;
    /** 宿主能力声明，供课程容器做兼容性判断 */
    capabilities?: string[];
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the courseware.viewer.overlay slot. */
interface CoursewareViewerOverlayConfig {
    id: string;
    title: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the courseware.viewer.toolbar slot. */
interface CoursewareViewerToolbarConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/analytics-engine/types.ts */
interface CustomIndicatorDefinition {
    readonly name: string;
    readonly description: string;
    readonly computeFn: (metrics: RawAnalyticsMetrics) => number;
}

/** @see packages/core/analytics-engine/types.ts */
interface CustomInsightRule {
    readonly id: string;
    readonly evaluateFn: (metrics: RawAnalyticsMetrics, indicators: HighLevelIndicators) => AnalyticsInsight | null;
}

/** @see packages/core/analytics-engine/types.ts */
interface CustomMetricDefinition {
    readonly name: string;
    readonly description: string;
    readonly computeFn: (events: ReadonlyArray<NormalizedAnalyticsEvent>) => number;
}

/** @see packages/core/presence-engine/types.ts */
// ── Plugin SDK Presence Definition ────────────────────────────────────────
interface CustomPresenceDefinition {
    readonly type: EntityType | string;
    readonly name: string;
    readonly defaultStatus: string;
    readonly rolesAllowed: ReadonlyArray<EntityRole>;
    readonly providerFn?: (entityId: string) => Promise<Partial<PresenceEntity>>;
}

/** @see packages/core/plugin-host/mode-pack.ts */
declare const DEFAULT_MODE_PACK_SEGMENT_TYPE: 'whiteboard';

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.diagnostic.feed slot. */
interface DiagnosticFeedConfig {
    id: string;
    title: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the editor.header.action slot. */
interface EditorHeaderActionConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the editor.segment.action slot. */
interface EditorSegmentActionConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the editor.segment.type_config slot. */
interface EditorSegmentTypeConfigConfig {
    id: string;
    segmentType: string;
    label?: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the editor.timeline.node_badge slot. */
interface EditorTimelineNodeBadgeConfig {
    id: string;
    label: string;
    icon?: string;
}

/** @see packages/core/security/plugin-signature.ts */
interface EmbeddedSignatureResult extends PackageSignatureManifest {
    unsignedIntegrity?: string;
}

/** @see packages/core/presence-engine/types.ts */
type EntityRole = 'teacher' | 'student' | 'assistant' | 'ai' | 'plugin' | 'system';

/** @see packages/core/presence-engine/types.ts */
type EntityStatus = TeacherStatus | StudentStatus | AIStatus | PluginStatus | WhiteboardStatus | StageStatus | GroupStatus | string;

/** @see packages/core/presence-engine/types.ts */
/**
 * OpenLearn Presence Engine - Strict TypeScript Type Definitions
 * No `any` types permitted. Uses Interfaces, Generics, and Readonly types throughout.
 */
type EntityType = 'teacher' | 'student' | 'assistant' | 'ai' | 'plugin' | 'whiteboard' | 'teaching_object' | 'lesson' | 'stage' | 'group';

/** @see packages/core/bootstrap/types/index.ts */
/** Environment deployment mode. */
type EnvironmentType = 'development' | 'production' | 'test';

/** @see packages/core/analytics-engine/types.ts */
/**
 * OpenLearn Learning Analytics Engine - Strict TypeScript Type Definitions
 * No `any` types permitted. Uses Interfaces, Generics, and Readonly types throughout.
 */
interface EventActor {
    readonly id: string;
    readonly role: string;
}

/** @see packages/core/analytics-engine/types.ts */
interface EventTarget {
    readonly id: string;
    readonly type: string;
}

/** @see packages/core/plugin-host/extension-catalog.ts */
declare class ExtensionCatalog implements IExtensionCatalog {
  constructor(sources: ExtensionCatalogSources);
  attachActivitySource(source: () => ReadonlyArray<ActivityDescriptorBase>): void;
  listSlots(): ReadonlyArray<ExtensionSlotRef>;
  listHooks(): ReadonlyArray<ExtensionHookRef>;
  listActivities(kind?: ActivityKind): ReadonlyArray<ActivityDescriptorBase>;
  getDeprecations(): ReadonlyArray<ExtensionDeprecationRef>;
  readonly sources: ExtensionCatalogSources;
}

/** @see packages/core/plugin-host/extension-catalog.ts */
interface ExtensionCatalogSources {
    /** ContributionRegistry.listAll() 的扁平化只读投影。 */
    listSlots?: () => ReadonlyArray<ExtensionSlotRef>;
    /** RuntimeHooksManager.listHooks() 的只读投影。 */
    listHooks?: () => ReadonlyArray<ExtensionHookRef>;
}

/** @see packages/core/activity-contract/types.ts */
interface ExtensionDeprecationRef {
    readonly id: string;
    readonly since: string;
    readonly removedIn?: string;
    readonly replacement?: string;
}

/** @see packages/core/activity-contract/types.ts */
interface ExtensionHookRef {
    readonly name: string;
    readonly count: number;
}

/** @see packages/core/activity-contract/types.ts */
interface ExtensionSlotRef {
    readonly slot: string;
    readonly pluginId: string;
    readonly id: string;
}

/** @see packages/core/lesson-engine/types.ts */
interface Flow {
    id: string;
    name: string;
    description: string;
    version: number;
    stages: Stage[];
    isCurrent?: boolean;
    createdAt: number;
    updatedAt: number;
}

/** @see packages/core/presence-engine/types.ts */
type FocusState = 'Focused' | 'Distracted' | 'Inactive' | 'Minimized' | 'Background';

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the global.setting slot. */
interface GlobalSettingConfig {
    id: string;
    title: string;
    description?: string;
    icon?: string;
}

/** @see packages/core/analytics-engine/types.ts */
interface GroupAnalyticsModel {
    readonly groupId: string;
    readonly activityLevel: number;
    readonly collaborationEfficiency: number;
    readonly memberContribution: Readonly<Record<string, number>>;
    readonly completionRate: number;
}

/** @see packages/core/collaboration-engine/types.ts */
interface GroupData {
    readonly id: string;
    readonly name: string;
    readonly memberIds: ReadonlyArray<string>;
    readonly leaderId?: string;
    readonly workspaceId: string;
    readonly createdAt: number;
}

/** @see packages/core/presence-engine/types.ts */
interface GroupPresenceData {
    readonly groupId: string;
    readonly name: string;
    readonly onlineCount: number;
    readonly activeCount: number;
    readonly discussionStatus: 'idle' | 'active' | 'paused';
    readonly taskProgress: number; // 0 to 100
    readonly isCompleted: boolean;
    readonly members: ReadonlyArray<string>;
}

/** @see packages/core/presence-engine/types.ts */
type GroupStatus = 'Active' | 'Idle' | 'Discussing' | 'Finished';

/** @see packages/core/collaboration-engine/types.ts */
interface GroupWorkspaceData {
    readonly workspaceId: string;
    readonly groupId: string;
    readonly canvasState: Record<string, unknown>;
    readonly teachingObjects: ReadonlyArray<Record<string, unknown>>;
    readonly timelinePosition: number;
    readonly pluginState: Record<string, unknown>;
    readonly aiContext: Record<string, unknown>;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the header.async_task.item slot. */
interface HeaderAsyncTaskItemConfig {
    id: string;
    label: string;
    icon?: string;
    taskType?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the header.status_pill slot. */
interface HeaderStatusPillConfig {
    id: string;
    label: string;
    icon?: string;
}

/** @see packages/core/analytics-engine/types.ts */
interface HighLevelIndicators {
    readonly participationIndex: number; // 0 - 100
    readonly focusIndex: number; // 0 - 100
    readonly paceIndex: number; // 0 - 100
    readonly collaborationIndex: number; // 0 - 100
    readonly thinkingActivityIndex: number; // 0 - 100
    readonly knowledgeMasteryIndex: number; // 0 - 100
    readonly teacherPatrolIndex: number; // 0 - 100
    readonly aiAssistanceIndex: number; // 0 - 100
    readonly timestamp: number;
}

/** @see packages/core/service-registry/contracts/service-contracts.ts */
/**
 * OpenLearn Platform Service Contracts
 * Standard interface contracts preventing direct business class coupling.
 */
interface IAIServiceContract {
    generateText(prompt: string, options?: {
        systemInstruction?: string;
        temperature?: number;
    }): Promise<string>;
}

/** @see packages/core/ai-capability/types/index.ts */
interface IAnalyticsCapability extends IAICapability {
    generateInsight(metrics: Record<string, unknown>): Promise<ReadonlyArray<Record<string, unknown>>>;
    generateSuggestion(indicators: Record<string, unknown>): Promise<string>;
    generateReflection(lessonAnalytics: Record<string, unknown>): Promise<string>;
}

/** @see packages/core/service-registry/contracts/service-contracts.ts */
interface IAnalyticsServiceContract {
    getMetrics(): Promise<Record<string, unknown>>;
    publishEvent(eventType: string, payload: Record<string, unknown>): Promise<void>;
}

/** @see packages/core/capability/types/index.ts */
// ── Framework Capability Handler Interface ────────────────────────────────
interface ICapabilityProviderHandler {
    readonly descriptor: CapabilityDescriptor;
    execute(request: InvocationRequest): Promise<unknown>;
}

/** @see packages/core/ai-capability/types/index.ts */
// ── Standard Capability Interfaces ────────────────────────────────────────
interface IChatCapability extends IAICapability {
    chat(message: string, sessionId?: string): Promise<{
        reply: string;
        sessionId: string;
    }>;
}

/** @see packages/core/ai-capability/types/index.ts */
interface ICompletionCapability extends IAICapability {
    complete(prompt: string, options?: {
        systemInstruction?: string;
        temperature?: number;
    }): Promise<string>;
}

/** @see packages/core/bootstrap/integration/integration-types.ts */
interface IIntegrationAdapter {
    readonly id: string;
    readonly name: string;
    readonly version: Version;
    initialize(context: IntegrationContext): Promise<void> | void;
    activate(): Promise<void> | void;
    deactivate(): Promise<void> | void;
    dispose(): Promise<void> | void;
    health(): Promise<IntegrationHealthStatus> | IntegrationHealthStatus;
    metadata(): IntegrationDescriptor;
}

/** @see packages/core/ai-capability/types/index.ts */
interface ILessonCapability extends IAICapability {
    generateLessonPlan(subject: string, grade: string, topic: string): Promise<Record<string, unknown>>;
    generateQuiz(stageTitle: string, knowledgePoints: ReadonlyArray<string>, count?: number): Promise<ReadonlyArray<Record<string, unknown>>>;
    generateSummary(activityTitle: string, activityType: string): Promise<string>;
}

/** @see packages/core/service-registry/contracts/service-contracts.ts */
interface ILessonServiceContract {
    getLesson(lessonId: string): Promise<Record<string, unknown>>;
    createLesson(title: string, subject: string): Promise<Record<string, unknown>>;
}

/** @see packages/core/bootstrap/types/index.ts */
/** Abstract Logger interface contract. */
interface IPlatformLogger {
    info(message: string, ...args: unknown[]): void;
    warn(message: string, ...args: unknown[]): void;
    error(message: string, ...args: unknown[]): void;
    debug(message: string, ...args: unknown[]): void;
}

/** @see packages/core/ai-capability/types/index.ts */
interface IPluginCapability extends IAICapability {
    invokeAI(pluginId: string, prompt: string, options?: Record<string, unknown>): Promise<string>;
}

/** @see packages/core/bootstrap/integration/domain-adapters.ts */
/**
 * Lightweight domain adapter interface for PluginHost.
 * Canonically implemented by IPluginRuntime (@openlearn/core/plugin-host).
 */
interface IPluginHostAdapter extends IIntegrationAdapter {
    getActivePlugins(): Promise<ReadonlyArray<Record<string, unknown>>>;
}

/** @see packages/core/plugin-host/plugin-runtime-adapter.ts */
interface IPluginRuntime extends IPluginHostAdapter {
    readonly pluginHost: PluginHost;
    readonly isInitialized: boolean;
    initialize(context?: IntegrationContext): Promise<void>;
    getActivePlugins(): Promise<ReadonlyArray<Record<string, unknown>>>;
    listPlugins(): ReadonlyArray<unknown>;
    getPluginState(pluginId: string): string | undefined;
    activatePlugin(pluginId: string): Promise<void>;
    deactivatePlugin(pluginId: string): Promise<void>;
    reloadPlugin(pluginId: string, newCode?: string): Promise<void>;
    dispose(): Promise<void>;
}

/** @see packages/core/service-registry/contracts/service-contracts.ts */
interface IPluginServiceContract {
    getActivePlugins(): Promise<ReadonlyArray<Record<string, unknown>>>;
}

/** @see packages/core/classroom-runtime/types.ts */
// ── Module Interface ───────────────────────────────────────────────────────
interface IRuntimeModule {
    readonly id: string;
    readonly name: string;
    readonly version: string;
    initialize(context: RuntimeContextData): Promise<void>;
    start(context: RuntimeContextData): Promise<void>;
    stop(context: RuntimeContextData): Promise<void>;
    dispose(): Promise<void>;
}

/** @see packages/core/classroom-runtime/types.ts */
// ── Service Interfaces ─────────────────────────────────────────────────────
interface IRuntimeService {
    readonly serviceId: string;
    readonly name: string;
    initialize(context: RuntimeContextData): Promise<void>;
    dispose(): Promise<void>;
}

/** @see packages/core/service-registry/contracts/service-contracts.ts */
interface IRuntimeServiceContract {
    getSessionState(): Promise<Record<string, unknown>>;
}

/** @see packages/core/service-registry/contracts/service-contracts.ts */
interface IStorageServiceContract {
    readFile(path: string): Promise<string>;
    writeFile(path: string, content: string): Promise<void>;
}

/** @see packages/core/ai-capability/types/index.ts */
interface IToolCapability extends IAICapability {
    executeToolCall(toolName: string, args: Record<string, unknown>): Promise<{
        success: boolean;
        result?: unknown;
        error?: string;
    }>;
}

/** @see packages/core/plugin-host/plugin-context-adapter.ts */
interface IUnifiedPluginContext {
    readonly pluginId: string;
    readonly manifest: Manifest;
    readonly environment: 'development' | 'production' | 'test';
    // Core Scoped Services
    readonly services: PluginContext['services'];
    readonly log: IPluginLogger;
    readonly db: PluginDatabaseAPI;
    readonly contributions: ContributionAccessor;
    readonly config: IConfigService;
    readonly http: PluginContext['http'];
    readonly i18n: PluginContext['i18n'];
    // Methods
    resolve<T>(token: Token<T>): Promise<T>;
    provide<T>(token: Token<T>, instance: T): Promise<void>;
    require(moduleName: string): unknown;
    getRawContext(): PluginContext;
}

/** @see packages/core/ai-capability/types/index.ts */
interface IWhiteboardCapability extends IAICapability {
    generateDiagram(prompt: string): Promise<Record<string, unknown>>;
    summarizeSelection(selectedElements: ReadonlyArray<Record<string, unknown>>): Promise<string>;
    explainObject(objectData: Record<string, unknown>): Promise<string>;
    beautifyLayout(elements: ReadonlyArray<Record<string, unknown>>): Promise<ReadonlyArray<Record<string, unknown>>>;
}

/** @see packages/core/service-registry/contracts/service-contracts.ts */
interface IWhiteboardServiceContract {
    getElements(whiteboardId: string): Promise<ReadonlyArray<Record<string, unknown>>>;
    createElement(whiteboardId: string, elementData: Record<string, unknown>): Promise<Record<string, unknown>>;
}

/** @see packages/core/analytics-engine/types.ts */
// ── Insight Engine Models ──────────────────────────────────────────────────
type InsightSeverity = 'info' | 'warning' | 'critical';

/** @see packages/core/bootstrap/integration/integration-types.ts */
interface IntegrationContext {
    readonly platformId: string;
    readonly environment: string;
    readonly logger?: IPlatformLogger;
    readonly config?: Partial<PlatformBootstrapConfig>;
    readonly metadata?: Readonly<Record<string, unknown>>;
}

/** @see packages/core/presence-engine/types.ts */
type InteractionSignal = 'Raise Hand' | 'Question' | 'Agree' | 'Disagree' | 'Need Help' | 'Finished' | 'None';

/** @see packages/core/capability/types/index.ts */
interface InvocationRequest {
    readonly id: string;
    readonly capabilityId: string;
    readonly payload: Record<string, unknown>;
    readonly context: CapabilityContext;
    readonly timeoutMs?: number;
}

/** @see packages/core/capability/catalog.ts */
declare const KNOWN_CAPABILITIES: any; // 初始化器非字面量，未收敛

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.leaderboard.action slot. */
interface LeaderboardActionConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/lesson-engine/types.ts */
interface Lesson {
    id: string;
    title: string;
    subject: string;
    grade: string;
    teacher: UserRef;
    durationMinutes: number;
    status: LessonStatus;
    flows: Flow[];
    activeFlowId?: string;
    createdAt: number;
    updatedAt: number;
    metadata?: Record<string, unknown>;
}

/** @see packages/core/analytics-engine/types.ts */
interface LessonAnalyticsModel {
    readonly lessonId: string;
    readonly stageDurationMap: Readonly<Record<string, number>>;
    readonly paceRatio: number;
    readonly peakInteractionTimestamp: number;
    readonly knowledgeCoverageRate: number;
}

/** @see packages/core/lesson-engine/types.ts */
type LessonEventType = 'LessonStarted' | 'LessonPaused' | 'LessonEnded' | 'StageEntered' | 'StageFinished' | 'ActivityStarted' | 'ActivityFinished' | 'ActivitySkipped' | 'TeacherJump' | 'StudentSynced';

/** @see packages/core/lesson-engine/types.ts */
interface LessonSnapshot {
    id: string;
    lessonId: string;
    timestamp: number;
    lessonState: Lesson;
    activeFlowId: string;
    activeStageId: string;
    activeActivityId?: string;
    elapsedSeconds: number;
    whiteboardData?: Record<string, unknown>;
}

/** @see packages/core/lesson-engine/types.ts */
/**
 * OpenLearn Lesson Flow Engine - Domain Types
 */
type LessonStatus = 'idle' | 'draft' | 'ready' | 'active' | 'paused' | 'completed';

/** @see packages/core/esm-loader/manifest-schema.ts */
/**
 * ManifestV3 类型 — 由 manifestSchemaV3 推导的类型，保留供引用。
 */
type ManifestV3 = z.infer<typeof manifestSchemaV3>;

/** @see packages/core/plugin-host/mode-pack.ts */
/** Mode Pack 在 manifest.contributes['mode.pack'] 中的声明形态 */
interface ModePackContribution {
    /** 全局唯一，建议 `@openlearn/mode-*` 或 `ext-*:mode-*` */
    id: string;
    /** 展示名 */
    label: string;
    /** 英文名（可选） */
    labelEn?: string;
    /** 本包认领的环节类型（如 whiteboard / xuean:study）；可多值 */
    segmentTypes: string[];
    /** 是否为缺省无 type 环节的回落包（通常仅白板包为 true） */
    isDefault?: boolean;
    /** 备课面入口（teacher.panel / 专用 prep 槽的贡献 id，可选） */
    prepContributionId?: string;
    /** 教师课中工作区扩展 id（classroom.active_segment.main） */
    teacherWorkspaceId?: string;
    /** 学生课中工作区扩展 id（classroom.active_segment.student_main） */
    studentWorkspaceId?: string;
    /** SubmissionAdapter id 列表（可选） */
    adapterIds?: string[];
    /** ClassroomMessage channel 名列表（可选） */
    channels?: string[];
    /**
     * 课中侧栏大纲贡献（P4）。
     * 宿主按当前环节类型决议后渲染；白板包通常贡献页面列表，学案包贡献活动列表。
     * 不替代 timeline；仅替换/补充「环节抽屉内大纲体」。
     */
    outlineContributionId?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the nav.user_menu slot. */
interface NavUserMenuConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/analytics-engine/types.ts */
interface NormalizedAnalyticsEvent<T = Record<string, unknown>> {
    readonly eventId: string;
    readonly eventType: string;
    readonly timestamp: number;
    readonly actor: EventActor;
    readonly target?: EventTarget;
    readonly lessonId?: string;
    readonly stageId?: string;
    readonly activityId?: string;
    readonly metadata: T;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.notification.tabs slot. */
interface NotificationTabsConfig {
    id: string;
    label: string;
    icon?: string;
}

/** @see packages/core/collaboration-engine/types.ts */
interface ObjectLock {
    readonly objectId: string;
    readonly lockedBy: string;
    readonly lockedAt: number;
    readonly expiresAt: number;
}

/** @see packages/core/version.ts */
declare const PLATFORM_VERSION: string;

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.pacing.dashboard slot. */
interface PacingDashboardConfig {
    id: string;
    title: string;
    icon?: string;
}

/** @see packages/core/security/plugin-signature.ts */
interface PackageSignatureManifest {
    readonly version?: number;
    readonly algorithm?: 'ed25519' | string;
    readonly keyId?: string;
    readonly signature: string;
    readonly publisher?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/**
 * A contribution to `editor.palette_item` (custom lesson-palette / whiteboard widgets).
 * The host bridges data-shaped entries into `paletteItemRegistry` so they appear in the
 * LessonPalette grid (search, favorites, groups). Prefer `ctx.ui.registerPaletteItem` when
 * providing a custom canvas `component`.
 */
interface PaletteItemContributionConfig {
    id: string;
    type: string;
    labelZh: string;
    labelEn: string;
    descriptionZh?: string;
    descriptionEn?: string;
    icon?: string;
    color?: string;
    group?: string;
    category?: 'media' | 'interactive' | 'container' | 'custom';
    defaultData?: Record<string, unknown>;
    editFields?: unknown[];
}

/** @see packages/core/collaboration-engine/types.ts */
interface Participant {
    readonly id: string;
    readonly name: string;
    readonly role: ParticipantRole;
    readonly isOnline: boolean;
    readonly currentGroupId?: string;
    readonly lastActive: number;
    readonly lastHeartbeat: number;
    readonly metadata: Record<string, unknown>;
}

/** @see packages/core/collaboration-engine/types.ts */
/**
 * OpenLearn Teaching Collaboration Engine - Strict TypeScript Type Definitions
 * No `any` types permitted. Uses Interfaces, Generics, and Readonly types throughout.
 */
type ParticipantRole = 'Teacher' | 'Teaching Assistant' | 'Student' | 'Observer' | 'AI Tutor' | 'AI Assistant' | 'Plugin';

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the peer_review.action slot. */
interface PeerReviewActionConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the peer_review.badge slot (custom peer nomination micro-badges). */
interface PeerReviewBadgeConfig {
    id: string;
    title: string;
    emoji?: string;
    description?: string;
    color?: string;
    points?: number;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the peer_review.rubric.dimension slot (custom rubric assessment dimensions). */
interface PeerReviewRubricConfig {
    id: string;
    name: string;
    description?: string;
    maxScore?: number;
    weight?: number;
    icon?: string;
    targetMetric?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the peer_review.showcase.widget slot. */
interface PeerReviewShowcaseWidgetConfig {
    id: string;
    title: string;
    icon?: string;
}

/** @see packages/core/bootstrap/types/index.ts */
/** Default bootstrap configuration values. */
interface PlatformBootstrapConfig {
    readonly environment: EnvironmentType;
    readonly mode: PlatformMode;
    readonly port: number;
    readonly debug: boolean;
    readonly pluginsDir: string;
    readonly dbPath: string;
    readonly metadata?: Record<string, unknown>;
}

/** @see packages/core/bootstrap/types/index.ts */
/** Platform execution mode. */
type PlatformMode = 'standalone' | 'cluster' | 'embedded';

/** @see packages/core/plugin-host/errors.ts */
declare class PluginAttestationRequiredError extends PluginSignatureError {
  constructor(pluginId: string, message: any);
}

/** @see packages/core/plugin-host/plugin-capability-gateway.ts */
declare class PluginCapabilityGateway implements IPluginCapabilityGateway {
  readonly id: any;
  readonly name: any;
  readonly version: any;
  constructor(capabilityRegistry: CapabilityRegistry);
  listCapabilities(): ReadonlyArray<CapabilityMetadata>;
  hasCapability(capabilityId: string): boolean;
  resolveCapability<T extends IAICapability = IAICapability>(capabilityId: string): T;
  executeCapability<T = unknown>(capabilityId: string, methodName: string, ...args: unknown[]): Promise<T>;
  health(): IntegrationHealthStatus;
  metadata(): IntegrationDescriptor;
  readonly capabilityRegistry: CapabilityRegistry;
}

/**
 * @deprecated [SDK 3.9.0] 宿主内部实现门面，当前零生产 resolve；非插件开发者 API，计划于 SDK 4.0.0 移除。若接入真实消费者请移除标记。
 */
/** @see packages/core/plugin-host/plugin-context-adapter.ts */
declare class PluginContextAdapter implements IUnifiedPluginContext {
  readonly environment: 'development' | 'production' | 'test';
  constructor(_context: PluginContext, env?: 'development' | 'production' | 'test');
  get pluginId(): string;
  get manifest(): Manifest;
  get services(): PluginContext['services'];
  get log(): IPluginLogger;
  get http(): PluginContext['http'];
  get i18n(): PluginContext['i18n'];
  get db(): PluginDatabaseAPI;
  get contributions(): ContributionAccessor;
  get config(): IConfigService;
  resolve<T>(token: Token<T>): Promise<T>;
  provide<T>(token: Token<T>, instance: T): Promise<void>;
  require(moduleName: string): unknown;
  getRawContext(): PluginContext;
  readonly _context: PluginContext;
}

/** @see packages/core/plugin-host/orphan-data.ts */
/** 卸载时的数据处理策略。`keep` 为默认，`purge` 必须显式指定。 */
type PluginDataPolicy = 'keep' | 'purge';

/** @see packages/core/plugin-host/plugin-distribution-manager.ts */
declare class PluginDistributionManager implements IPluginDistributionManager {
  readonly id: any;
  readonly name: any;
  readonly version: any;
  constructor(pluginHost: PluginHost);
  registerRepository(repo: IPluginRepositoryAdapter): void;
  listRepositories(): ReadonlyArray<IPluginRepositoryAdapter>;
  listAvailablePackages(): Promise<ReadonlyArray<PluginPackageMetadata>>;
  installFromZip(zipPath: string, executionMode?: PluginExecutionMode, options?: PluginInstallOptions): Promise<{
    pluginId: string;
    manifest: Manifest;
}>;
  installFromRepository(repoId: string, pluginId: string): Promise<{
    pluginId: string;
    manifest: Manifest;
}>;
  updatePlugin(pluginId: string, zipPath?: string): Promise<void>;
  updateFromZip(zipPath: string, options: PluginUpdateOptions): Promise<PluginUpdateResult>;
  uninstallPlugin(pluginId: string): Promise<void>;
  health(): IntegrationHealthStatus;
  metadata(): IntegrationDescriptor;
  readonly pluginHost: PluginHost;
}

/** @see packages/core/plugin-host/types.ts */
/**
 * 插件的执行模式（L-1 P1 阶段 3）。
 *
 * | 值 | 隔离强度 | 说明 |
 * |---|---|---|
 * | `'inline'` | 无 | 与宿主同进程同线程运行。仅受信任插件可用，见 `execution-policy.ts`。 |
 * | `'worker'` | 崩溃隔离 | `worker_threads.Worker` —— 独立 V8 isolate，但**同进程**，共享内存与 `process.env`。 |
 * | `'process'` | **进程隔离** | `child_process` 子进程 + 最小 env 白名单 —— 爆炸半径为一个进程。见 `child-spawn.ts`。 |
 *
 * ## 为什么用具名类型而不是各处内联字面量联合
 *
 * 加第三个取值时，`'inline' | 'worker'` 这个字面量在 `plugin-host/index.ts`
 * 里内联出现 5 处、`plugin-distribution-manager.ts` 3 处、`server/routes/plugins.ts`
 * 3 处（API 层的入参收窄）。逐个改漏一处，那个入口就会**悄悄退回只认两种模式**：
 * `'process'` 在收窄处被判为 `undefined` → 落到默认 `inline` → 插件**根本没进隔离路径**，
 * 而类型系统不会报任何错（因为收窄本身是合法的）。
 *
 * 这个失效形态最坏的地方在于**它不报错**：管理员选了「进程隔离」，插件却跑在
 * inline 里，界面上看着生效了。故收敛到单一来源，并配
 * `execution-mode.test.ts` 守住「三处 API 入口都认得 process」。
 */
type PluginExecutionMode = 'inline' | 'worker' | 'process';

/** @see packages/core/plugin-host/errors.ts */
declare class PluginHostError extends Error {
  constructor(message: string);
}

/** @see packages/core/plugin-host/plugin-distribution-manager.ts */
interface PluginInstallOptions {
    communityOfficial?: boolean;
    onProgress?: (step: string, detail?: string) => void;
}

/** @see packages/core/plugin-host/errors.ts */
declare class PluginIntegrityMismatchError extends PluginSignatureError {
  constructor(pluginId: string, message: any);
}

/** @see packages/core/plugin-host/errors.ts */
declare class PluginIntegrityRequiredError extends PluginSignatureError {
  constructor(pluginId: string, message: any);
}

/** @see packages/core/plugin-host/plugin-lifecycle-manager.ts */
declare class PluginLifecycleManager implements IPluginLifecycleManager {
  readonly id: any;
  readonly name: any;
  readonly version: any;
  constructor(pluginHost: PluginHost);
  getPluginState(pluginId: string): PluginState | undefined;
  listPlugins(): ReadonlyArray<PluginInfo>;
  activatePlugin(pluginId: string): Promise<void>;
  deactivatePlugin(pluginId: string): Promise<void>;
  reloadPlugin(pluginId: string, newCode?: string): Promise<void>;
  uninstallPlugin(pluginId: string, options?: UninstallPluginOptions): Promise<UninstallPluginResult>;
  health(): IntegrationHealthStatus;
  metadata(): IntegrationDescriptor;
  readonly pluginHost: PluginHost;
}

/**
 * @deprecated [SDK 3.9.0] 宿主内部实现门面，当前零生产 resolve；非插件开发者 API，计划于 SDK 4.0.0 移除。若接入真实消费者请移除标记。
 */
/** @see packages/core/plugin-host/plugin-runtime-adapter.ts */
declare class PluginRuntimeAdapter implements IPluginRuntime {
  readonly id: any;
  readonly name: any;
  readonly version: any;
  constructor(pluginHost: PluginHost);
  get isInitialized(): boolean;
  initialize(context?: IntegrationContext): Promise<void>;
  activate(): Promise<void>;
  deactivate(): Promise<void>;
  dispose(): Promise<void>;
  health(): IntegrationHealthStatus;
  metadata(): IntegrationDescriptor;
  getActivePlugins(): Promise<ReadonlyArray<Record<string, unknown>>>;
  listPlugins(): ReadonlyArray<unknown>;
  getPluginState(pluginId: string): string | undefined;
  activatePlugin(pluginId: string): Promise<void>;
  deactivatePlugin(pluginId: string): Promise<void>;
  reloadPlugin(pluginId: string, newCode?: string): Promise<void>;
  readonly pluginHost: PluginHost;
}

/** @see packages/core/plugin-host/errors.ts */
declare class PluginSignatureError extends PluginHostError {
  constructor(pluginId: string, code: string, message: string);
  readonly pluginId: string;
  readonly code: string;
}

/** @see packages/core/plugin-host/errors.ts */
declare class PluginSignatureInvalidError extends PluginSignatureError {
  constructor(pluginId: string, message: any);
}

/** @see packages/core/presence-engine/types.ts */
type PluginStatus = 'Loading' | 'Running' | 'Paused' | 'Error' | 'Finished';

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.portal.course_badge slot. */
interface PortalCourseBadgeConfig {
    id: string;
    label: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.portal.insight slot. */
interface PortalInsightConfig {
    id: string;
    title: string;
    description?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.portal.launch_action slot. */
interface PortalLaunchActionConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.portal.preflight slot. */
interface PortalPreflightConfig {
    id: string;
    label: string;
    description?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.portal.teaching_mode slot. */
interface PortalTeachingModeConfig {
    id: string;
    title: string;
    description?: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.portal.telemetry slot. */
interface PortalTelemetryConfig {
    id: string;
    label: string;
    icon?: string;
    valueSource?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.post_class.widget slot. */
interface PostClassWidgetConfig {
    id: string;
    title: string;
    icon?: string;
    position?: number;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.preclass.passcode_action slot. */
interface PreclassPasscodeActionConfig {
    id: string;
    label: string;
    icon?: string;
    order?: number;
    command?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.preclass.passcode_addon slot. */
interface PreclassPasscodeAddonConfig {
    id: string;
    title: string;
    description?: string;
    order?: number;
}

/** @see packages/core/analytics-engine/types.ts */
// ── Prediction Interface ───────────────────────────────────────────────────
interface PredictionResult {
    readonly targetStudentId?: string;
    readonly predictedCompletionRate: number;
    readonly riskLevel: 'low' | 'medium' | 'high';
    readonly predictedPaceRatio: number;
    readonly timestamp: number;
}

/** @see packages/core/presence-engine/types.ts */
interface PresenceDashboardMetrics {
    readonly onlineCount: number;
    readonly activeCount: number;
    readonly focusCount: number;
    readonly handRaiseCount: number;
    readonly helpRequestCount: number;
    readonly taskCompletionRate: number;
    readonly aiWorkStatus: AIStatus;
    readonly activePluginCount: number;
    readonly timestamp: number;
}

/** @see packages/core/presence-engine/types.ts */
interface PresenceDiff {
    readonly entityId: string;
    readonly changes: Partial<PresenceEntity>;
    readonly timestamp: number;
}

/** @see packages/core/presence-engine/types.ts */
interface PresenceEntity<TStatus extends string = EntityStatus> {
    readonly id: string;
    readonly type: EntityType;
    readonly status: TStatus;
    readonly activity: string;
    readonly focus: FocusState;
    readonly role: EntityRole;
    readonly permission: ReadonlyArray<string>;
    readonly lastActive: number;
    readonly lastHeartbeat: number;
    readonly connectionState: ConnectionState;
    readonly interactionSignal?: InteractionSignal;
    readonly device?: {
        readonly type: string;
        readonly os?: string;
        readonly browser?: string;
    };
    readonly network?: {
        readonly latencyMs?: number;
        readonly quality?: 'good' | 'fair' | 'poor';
    };
    readonly location?: {
        readonly classroomId?: string;
        readonly seatNumber?: string;
    };
    readonly metadata: Record<string, unknown>;
}

/** @see packages/core/presence-engine/types.ts */
// ── Presence Event Map ─────────────────────────────────────────────────────
interface PresenceEventMap {
    PresenceChanged: {
        readonly entityId: string;
        readonly previous: PresenceEntity;
        readonly current: PresenceEntity;
    };
    StudentOnline: {
        readonly studentId: string;
        readonly timestamp: number;
    };
    StudentOffline: {
        readonly studentId: string;
        readonly timestamp: number;
    };
    TeacherChanged: {
        readonly teacherId: string;
        readonly newStatus: TeacherStatus;
        readonly timestamp: number;
    };
    PluginRunning: {
        readonly pluginId: string;
        readonly status: PluginStatus;
        readonly timestamp: number;
    };
    FocusChanged: {
        readonly entityId: string;
        readonly focus: FocusState;
        readonly timestamp: number;
    };
    HelpRequested: {
        readonly studentId: string;
        readonly message?: string;
        readonly timestamp: number;
    };
    HandRaised: {
        readonly studentId: string;
        readonly signal: InteractionSignal;
        readonly timestamp: number;
    };
    HeartbeatTimeout: {
        readonly entityId: string;
        readonly lastHeartbeat: number;
        readonly timestamp: number;
    };
}

/** @see packages/core/presence-engine/types.ts */
type PresenceEventType = keyof PresenceEventMap;

/** @see packages/core/presence-engine/types.ts */
interface PresencePrivacyConfig {
    readonly permissionRequired: boolean;
    readonly anonymousMode: boolean;
    readonly disableCollection: boolean;
    readonly retentionDays: number;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.quick_activity slot (interactive quick tools). */
interface QuickActivityConfig {
    id: string;
    name: string;
    icon?: string;
    description?: string;
    category?: string;
    commandType?: string;
    payload?: Record<string, unknown>;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the quick_insert.item slot (slash insert menu /). */
interface QuickInsertItemConfig {
    id: string;
    title: string;
    category?: string;
    description?: string;
    icon?: string;
    keywords?: string[];
    commandType?: string;
    payload?: Record<string, unknown>;
}

/** @see packages/core/analytics-engine/types.ts */
interface QuizAnalyticsModel {
    readonly accuracyRate: number;
    readonly knowledgeMasteryMap: Readonly<Record<string, number>>;
    readonly averageTimeSeconds: number;
    readonly optionDistribution: Readonly<Record<string, number>>;
}

/** @see packages/core/analytics-engine/types.ts */
interface RawAnalyticsMetrics {
    readonly onlineCount: number;
    readonly activeCount: number;
    readonly participationRate: number; // 0 - 100%
    readonly totalInteractions: number;
    readonly quizAnswerRate: number; // 0 - 100%
    readonly quizAccuracyRate: number; // 0 - 100%
    readonly averageTimeSeconds: number;
    readonly completionRate: number; // 0 - 100%
    readonly codeExecutionCount: number;
    readonly whiteboardEditCount: number;
    readonly aiInvocationCount: number;
    readonly timestamp: number;
}

/** @see packages/core/submission-adapter/types.ts */
interface RegisterAdapterResult {
    ok: boolean;
    code?: 'INVALID_ADAPTER' | 'ADAPTER_EXISTS';
    message?: string;
}

/** @see packages/core/classroom-runtime/types.ts */
type ResourceType = 'image' | 'video' | 'audio' | 'pdf' | 'plugin' | 'ai';

/** @see packages/core/capability/types/index.ts */
type ResultType = 'teaching_object' | 'whiteboard_object' | 'markdown' | 'quiz' | 'code' | 'image' | 'analytics_insight' | 'plugin_data' | 'generic';

/** @see packages/core/classroom-runtime/types.ts */
// ── Context Interface ──────────────────────────────────────────────────────
interface RuntimeContextData {
    readonly runtimeId: string;
    readonly sessionId: string;
    readonly courseId?: string;
    readonly lessonId?: string;
    readonly teacher?: UserParticipant;
    readonly currentUser?: UserParticipant;
    readonly role: RuntimeRole;
    readonly permissions: ReadonlyArray<RuntimePermission>;
    readonly lifecycleState: RuntimeLifecycleState;
}

/** @see packages/core/classroom-runtime/types.ts */
interface RuntimeEventEnvelope<K extends RuntimeEventType = RuntimeEventType> {
    readonly id: string;
    readonly type: K;
    readonly payload: RuntimeEventMap[K];
    readonly source: string;
    readonly timestamp: number;
}

/** @see packages/core/classroom-runtime/types.ts */
// ── Event Bus Channels & Payloads ──────────────────────────────────────────
interface RuntimeEventMap {
    SessionCreated: {
        readonly sessionId: string;
        readonly teacherId: string;
        readonly timestamp: number;
    };
    StudentJoined: {
        readonly student: UserParticipant;
        readonly timestamp: number;
    };
    StudentLeft: {
        readonly studentId: string;
        readonly timestamp: number;
    };
    LessonStarted: {
        readonly lessonId: string;
        readonly timestamp: number;
    };
    StageChanged: {
        readonly fromStageId?: string;
        readonly toStageId: string;
        readonly index: number;
        readonly timestamp: number;
    };
    ObjectUpdated: {
        readonly objectId: string;
        readonly action: 'create' | 'update' | 'delete';
        readonly timestamp: number;
    };
    QuizSubmitted: {
        readonly studentId: string;
        readonly score: number;
        readonly timestamp: number;
    };
    PluginLoaded: {
        readonly pluginId: string;
        readonly name: string;
        readonly timestamp: number;
    };
    AIFinished: {
        readonly prompt: string;
        readonly response: string;
        readonly timestamp: number;
    };
    NetworkDisconnected: {
        readonly actorId: string;
        readonly timestamp: number;
    };
    RuntimePaused: {
        readonly elapsedTime: number;
        readonly timestamp: number;
    };
    LifecycleChanged: {
        readonly from: RuntimeLifecycleState;
        readonly to: RuntimeLifecycleState;
        readonly timestamp: number;
    };
}

/** @see packages/core/classroom-runtime/types.ts */
type RuntimeEventType = keyof RuntimeEventMap;

/** @see packages/core/classroom-runtime/types.ts */
// ── Runtime Hooks ──────────────────────────────────────────────────────────
type RuntimeHookName = 'beforeLessonStart' | 'afterLessonStart' | 'beforeStageChange' | 'afterStageChange' | 'beforePluginLoad' | 'afterPluginLoad' | 'beforeStudentJoin' | 'afterStudentJoin';

/** @see packages/core/classroom-runtime/types.ts */
/**
 * OpenLearn Classroom Runtime - Strict TypeScript Type Definitions
 * No `any` types permitted. Uses Interfaces, Generics, and Readonly types throughout.
 */
type RuntimeLifecycleState = 'Create' | 'Initialize' | 'Prepare' | 'Running' | 'Pause' | 'Resume' | 'Stop' | 'Dispose';

/** @see packages/core/classroom-runtime/types.ts */
type RuntimePermission = 'lesson:control' | 'stage:navigate' | 'whiteboard:draw' | 'quiz:submit' | 'plugin:execute' | 'ai:invoke' | 'session:manage';

/** @see packages/core/classroom-runtime/types.ts */
interface RuntimeResource {
    readonly id: string;
    readonly type: ResourceType;
    readonly url: string;
    readonly sizeBytes?: number;
    readonly status: 'pending' | 'loaded' | 'error';
    readonly cachedAt: number;
}

/** @see packages/core/classroom-runtime/types.ts */
type RuntimeRole = 'Teacher' | 'Assistant' | 'Student' | 'Observer' | 'Plugin' | 'AI';

/** @see packages/core/classroom-runtime/types.ts */
// ── Snapshot & Recovery ────────────────────────────────────────────────────
interface RuntimeSnapshot {
    readonly snapshotId: string;
    readonly timestamp: number;
    readonly stateTree: RuntimeStateTree;
    readonly activeServices: ReadonlyArray<string>;
    readonly loadedModules: ReadonlyArray<string>;
    readonly resources: ReadonlyArray<RuntimeResource>;
}

/** @see packages/core/classroom-runtime/types.ts */
// ── State Tree Definition ──────────────────────────────────────────────────
interface RuntimeStateTree {
    readonly runtime: {
        readonly id: string;
        readonly lifecycle: RuntimeLifecycleState;
        readonly startTime: number;
        readonly elapsedTime: number;
    };
    readonly lesson: {
        readonly activeLessonId?: string;
        readonly title?: string;
        readonly subject?: string;
        readonly status?: string;
    };
    readonly stage: {
        readonly activeStageId?: string;
        readonly index: number;
        readonly title?: string;
        readonly completionStatus?: string;
    };
    readonly activity: {
        readonly activeActivityId?: string;
        readonly type?: string;
        readonly status?: string;
    };
    readonly whiteboard: {
        readonly activeStageViewId?: string;
        readonly objectCount: number;
        readonly isLocked: boolean;
    };
    readonly teachingObjects: ReadonlyArray<{
        readonly id: string;
        readonly type: string;
        readonly title: string;
    }>;
    readonly students: ReadonlyArray<UserParticipant>;
    readonly plugin: ReadonlyArray<{
        readonly id: string;
        readonly name: string;
        readonly status: string;
    }>;
    readonly ai: {
        readonly isGenerating: boolean;
        readonly lastPrompt?: string;
        readonly lastResponse?: string;
    };
    readonly analytics: {
        readonly totalInteractions: number;
        readonly activeStudentCount: number;
        readonly averageScore: number;
    };
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.seating.legend slot. */
interface SeatingLegendConfig {
    id: string;
    label: string;
    color?: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.seating.seat_actions slot. */
interface SeatingSeatActionsConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.seating.seat_badge slot. */
interface SeatingSeatBadgeConfig {
    id: string;
    label: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.seating.summary slot. */
interface SeatingSummaryConfig {
    id: string;
    title: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.seating.toolbar slot. */
interface SeatingToolbarConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/service-registry/types/index.ts */
interface ServiceDescriptor<T = unknown> {
    readonly id: string;
    readonly namespace?: string;
    readonly serviceType?: string;
    readonly version?: string;
    readonly implementation?: new (...args: any[]) => T;
    readonly factory?: (scope?: unknown) => T;
    readonly instance?: T;
    readonly lifetime?: ServiceLifetime;
    readonly scope?: ServiceScopeType;
    readonly singleton?: boolean;
    readonly dependencies?: ReadonlyArray<string>;
    readonly metadata?: Readonly<Record<string, unknown>>;
    readonly description?: string;
}

/** @see packages/core/service-registry/types/index.ts */
interface ServiceInspectionInfo {
    readonly id: string;
    readonly namespace: string;
    readonly serviceType: string;
    readonly version: string;
    readonly scope: ServiceScopeType;
    readonly lifecycleState: ServiceLifecycleState;
    readonly dependencies: ReadonlyArray<string>;
}

/** @see packages/core/service-registry/types/index.ts */
type ServiceLifecycleState = 'Registered' | 'Initialized' | 'Started' | 'Ready' | 'Stopped' | 'Disposed';

/** @see packages/core/service-registry/types/index.ts */
/**
 * OpenLearn Platform Service Registry - Strict TypeScript Definitions (PI-007)
 */
type ServiceLifetime = 'Singleton' | 'Scoped' | 'Transient';

/** @see packages/core/service-registry/service-scope.ts */
declare class ServiceScope {
  readonly scopeId: string;
  constructor(scopeId?: string);
  get<T>(serviceId: string): T | undefined;
  set<T>(serviceId: string, instance: T): void;
  has(serviceId: string): boolean;
  dispose(): void;
}

/** @see packages/core/service-registry/types/index.ts */
type ServiceScopeType = 'Singleton' | 'Session' | 'Lesson' | 'Plugin' | 'Transient' | 'Scoped';

/** @see packages/core/collaboration-engine/types.ts */
interface SharedObjectData {
    readonly id: string;
    readonly sourceGroupId?: string;
    readonly targetGroupIds: ReadonlyArray<string>;
    readonly mode: 'sync' | 'copy' | 'mirror' | 'reference';
    readonly content: Record<string, unknown>;
    readonly version: number;
}

/** @see packages/core/lesson-engine/types.ts */
interface Stage {
    id: string;
    title: string;
    estimatedDurationSeconds: number;
    teachingGoals: string[];
    knowledgePoints: string[];
    completionStatus: StageCompletionStatus;
    assignee: 'teacher' | 'student' | 'group' | string;
    activities: Activity[];
    locked?: boolean;
    metadata?: Record<string, unknown>;
    analytics?: StageAnalytics;
}

/** @see packages/core/lesson-engine/types.ts */
interface StageAnalytics {
    completionRate: number; // 0 to 100
    participantCount: number;
    elapsedTimeSeconds: number;
    interactionCount: number;
    quizScores: Array<{
        studentId: string;
        score: number;
        maxScore: number;
    }>;
    discussionHeat: number; // 0 to 100 rating
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the stage.display.card slot (large projector display cards). */
interface StageCardConfig {
    id: string;
    title: string;
    icon?: string;
    theme?: 'dark' | 'light' | 'accent';
}

/** @see packages/core/lesson-engine/types.ts */
type StageCompletionStatus = 'pending' | 'in_progress' | 'completed' | 'skipped';

/** @see packages/core/presence-engine/types.ts */
type StageStatus = 'Waiting' | 'Running' | 'Completed' | 'Paused' | 'Skipped';

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the student.academic_year.metric_card slot. */
interface StudentAcademicYearMetricCardConfig {
    id: string;
    label: string;
    icon?: string;
}

/** @see packages/core/lesson-engine/types.ts */
interface StudentAction {
    id: string;
    studentId: string;
    studentName: string;
    stageId: string;
    activityId?: string;
    actionType: 'answer' | 'quiz_submit' | 'discussion_post' | 'hand_raise' | 'interaction';
    payload: Record<string, unknown>;
    timestamp: number;
}

/** @see packages/core/analytics-engine/types.ts */
interface StudentAnalyticsModel {
    readonly studentId: string;
    readonly learningTrajectory: ReadonlyArray<StudentTrajectoryPoint>;
    readonly totalQuizSubmits: number;
    readonly correctQuizSubmits: number;
    readonly totalCodeExecutions: number;
    readonly totalWhiteboardEdits: number;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the student.assignment.toolbar.action slot. */
interface StudentAssignmentToolbarActionConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the student.profile.dimension slot (custom competency radar dimensions). */
interface StudentCompetencyDimensionConfig {
    id: string;
    label: string;
    key: string;
    maxScore?: number;
    defaultWeight?: number;
    icon?: string;
    category?: 'cognitive' | 'practice' | 'collaboration' | 'focus' | 'custom';
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the student.classroom.countdown slot. */
interface StudentCountdownConfig {
    id: string;
    title: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the student.dashboard.hero_widget slot. */
interface StudentDashboardHeroWidgetConfig {
    id: string;
    title: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the student.enroll.source slot（花名册学生来源扩展，Issue IKYMS2）。 */
interface StudentEnrollSourceConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the student.fullscreen slot. */
interface StudentFullscreenConfig {
    id: string;
    title: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the student.lesson.notes_addon slot. */
interface StudentLessonNotesAddonConfig {
    id: string;
    label: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the student.lesson.toolbox slot. */
interface StudentLessonToolboxConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the student.profile.action slot. */
interface StudentProfileActionConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the student.profile.timeline_item slot. */
interface StudentProfileTimelineItemConfig {
    id: string;
    title: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the student.profile.card slot (custom widgets inside student growth profile). */
interface StudentProfileWidgetConfig {
    id: string;
    title: string;
    description?: string;
    icon?: string;
    placement?: 'sidebar' | 'content' | 'footer';
    order?: number;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the student.quick_actions.action slot. */
interface StudentQuickActionsActionConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the student.quick_actions.fab slot. */
interface StudentQuickActionsFabConfig {
    id: string;
    label: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the student.quick_actions.item slot. */
interface StudentQuickActionsItemConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the student.roster.filter slot（花名册筛选维度，Issue IKYOXD）。 */
interface StudentRosterFilterConfig {
    id: string;
    title: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the student.roster.summary slot（花名册底部统计区，Issue IKYOXD）。 */
interface StudentRosterSummaryConfig {
    id: string;
    title: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the student.row.action slot（学生行内快捷操作，Issue IKYMS2）。 */
interface StudentRowActionConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the student.row.badge slot（学生行徽章，Issue IKYOXD）。 */
interface StudentRowBadgeConfig {
    id: string;
    label: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the student.row.panel slot. */
interface StudentRowPanelConfig {
    id: string;
    title: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the student.row.tab slot（学生展开区附加 Tab，button/panel 双形态，Issue IKYOXD）。 */
interface StudentRowTabConfig {
    id: string;
    label: string;
    icon?: string;
    position?: number;
    /** 可视沙箱 HTML 相对路径；声明后面板经 PluginSandboxIframeView 渲染。 */
    view?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the student.segment.badge slot. */
interface StudentSegmentBadgeConfig {
    id: string;
    label: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the student.segment.gate_fallback slot. */
interface StudentSegmentGateFallbackConfig {
    id: string;
    label: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the student.settings.addon slot（教学控制 Tab 设置项附加，Issue IKYOXD）。 */
interface StudentSettingsAddonConfig {
    id: string;
    title: string;
    icon?: string;
}

/** @see packages/core/presence-engine/types.ts */
type StudentStatus = 'Online' | 'Offline' | 'Reconnecting' | 'Idle' | 'Listening' | 'Writing' | 'Coding' | 'Answering' | 'Discussing' | 'Watching' | 'Presenting' | 'Finished' | 'Need Help' | 'Away';

/** @see packages/core/analytics-engine/types.ts */
// ── Domain Analytics Models ────────────────────────────────────────────────
interface StudentTrajectoryPoint {
    readonly timestamp: number;
    readonly stageId: string;
    readonly actionType: string;
    readonly score?: number;
}

/** @see packages/core/submission-adapter/types.ts */
/**
 * 提交适配器契约（设计 Q2/Q8 的"成绩采集"闭环）。
 *
 * 第三方教学模式（学案/Moodle）的提交不必写平台 courseware_attempts 表：
 * 插件实现一个 SubmissionAdapter，把自有存储里的作答规范化成 NormalizedSubmission，
 * 注册进 SubmissionRegistry。统一成绩面板经聚合器同时看到内置课件提交与插件提交。
 */
type SubmissionKind = 'assignment' | 'quiz' | 'artifact' | 'participation' | 'custom';

/** @see packages/core/submission-adapter/types.ts */
type SubmissionStatus = 'started' | 'submitted' | 'graded' | 'absent' | 'draft';

/** @see packages/core/collaboration-engine/types.ts */
interface SyncMessage<T = unknown> {
    readonly id: string;
    readonly type: SyncType;
    readonly payload: T;
    readonly senderId: string;
    readonly timestamp: number;
}

/** @see packages/core/collaboration-engine/types.ts */
type SyncType = 'object_sync' | 'selection_sync' | 'viewport_sync' | 'pointer_sync' | 'stage_sync' | 'lesson_sync';

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the teacher.panel slot. */
interface TeacherPanelConfig {
    id: string;
    title: string;
    icon?: string;
}

/** @see packages/core/presence-engine/types.ts */
type TeacherStatus = 'Preparing' | 'Teaching' | 'Explaining' | 'Writing' | 'Observing' | 'Reviewing' | 'Answering' | 'Discussing' | 'Waiting' | 'Offline';

/** @see packages/core/lesson-engine/types.ts */
interface TeachingContextData {
    currentLesson?: Lesson;
    currentFlow?: Flow;
    currentStage?: Stage;
    currentActivity?: Activity;
    teacher?: UserRef;
    currentUser?: UserRef;
    role: UserRole;
    isPresentationMode: boolean;
}

/** @see packages/core/lesson-engine/types.ts */
interface TeachingObject {
    id: string;
    type: string; // e.g., 'whiteboard_element', 'document', 'geogebra_model', 'code_snippet', 'quiz_card'
    title: string;
    content: unknown;
    metadata?: Record<string, unknown>;
    sharedAcrossStages?: string[]; // stage IDs where this object is shared
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/**
 * A contribution to `editor.timeline_segment` that declares a custom lesson segment type.
 * When `labelZh` + `labelEn` are present, the host bridges the entry into the segment-type
 * registry (SegmentEditorCard type dropdown). Pure UI panel plugins should register a
 * React component via `ctx.ui.registerExtensionPoint` instead.
 */
interface TimelineSegmentConfig {
    id: string;
    labelZh: string;
    labelEn: string;
    icon?: string;
    color?: string;
    defaultDurationMin?: number;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the timetable.card.badge slot. */
interface TimetableCardBadgeConfig {
    id: string;
    label: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the timetable.entry.action slot. */
interface TimetableEntryActionConfig {
    id: string;
    label: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the timetable.import.source slot. */
interface TimetableImportSourceConfig {
    id: string;
    label: string;
    icon?: string;
    description?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the timetable.toolbar.action slot. */
interface TimetableToolbarActionConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the classroom.topbar.pill slot. */
interface TopbarPillConfig {
    id: string;
    label: string;
    icon?: string;
}

/** @see packages/core/plugin-host/orphan-data.ts */
interface UninstallPluginOptions {
    /** 默认 `keep`：保留数据；`purge` 需显式指定且调用方必须已完成二次确认。 */
    dataPolicy?: PluginDataPolicy;
    /** purge 归档目录；默认与 pluginsDir 同级的数据目录 `plugin-data-exports`。 */
    exportDir?: string;
    /** 审计日志里的操作者标识。 */
    actorId?: string;
}

/** @see packages/core/plugin-host/orphan-data.ts */
interface UninstallPluginResult {
    pluginId: string;
    manifestId: string;
    dataPolicy: PluginDataPolicy;
    /** keep 策略下继续保留在库中的表（供接口回显/审计）。 */
    keptTables: string[];
    keptRows: number;
    /** purge 策略下实际删除的表数量。 */
    droppedTables: number;
    /** purge 策略下的归档文件路径（先导出后删除；导出失败则中止卸载）。 */
    exportFile?: string;
    orphanRegistered: boolean;
}

/** @see packages/core/classroom-runtime/types.ts */
interface UserParticipant {
    readonly id: string;
    readonly name: string;
    readonly role: RuntimeRole;
    readonly avatar?: string;
    readonly isOnline: boolean;
    readonly joinedAt: number;
}

/** @see packages/core/lesson-engine/types.ts */
interface UserRef {
    id: string;
    name: string;
    role: UserRole;
    avatar?: string;
}

/** @see packages/core/lesson-engine/types.ts */
type UserRole = 'teacher' | 'student' | 'administrator' | 'assistant';

/** @see packages/core/security/plugin-signature.ts */
interface VerifyPluginPackageOptions {
    /** ZIP file path or buffer */
    readonly packageSource: string | Buffer;
    /** Plugin origin: builtin, local (uploaded by admin), or community/remote */
    readonly sourceType: 'builtin' | 'local' | 'community' | 'remote';
    /** Expected plugin metadata from registry or manifest */
    readonly metadata?: {
        readonly id?: string;
        readonly version?: string;
        readonly integrity?: string;
        readonly signature?: string;
        readonly publisher?: string;
    };
    /** List of trusted Ed25519 public keys in PEM format */
    readonly trustedPublicKeys?: string[];
    /** Process environment to resolve fallback keys */
    readonly env?: NodeJS.ProcessEnv;
    /** Whether unsigned packages are allowed for local uploads (defaults to true) */
    readonly allowUnsignedLocal?: boolean;
}

/** @see packages/core/security/plugin-signature.ts */
type VerifyPluginPackageResult = {
    readonly ok: true;
    readonly status: 'trusted_builtin' | 'verified' | 'unverified_local_acknowledged';
    readonly publisher?: string;
    readonly integrity?: string;
    readonly matchedKey?: string;
} | {
    readonly ok: false;
    readonly code: 'COMMUNITY_INTEGRITY_REQUIRED' | 'COMMUNITY_ATTESTATION_REQUIRED' | 'COMMUNITY_PUBKEY_MISSING' | 'COMMUNITY_INTEGRITY_MISMATCH' | 'COMMUNITY_SIGNATURE_INVALID' | 'LOCAL_INTEGRITY_MISMATCH' | 'LOCAL_SIGNATURE_INVALID' | 'PACKAGE_READ_ERROR';
    readonly error: string;
};

/** @see packages/core/bootstrap/types/index.ts */
/** Semantic version string (e.g. '0.2.5'). */
type Version = string;

/** @see packages/core/analytics-engine/types.ts */
interface WhiteboardAnalyticsModel {
    readonly objectCount: number;
    readonly editHeatmaps: ReadonlyArray<{
        readonly x: number;
        readonly y: number;
        readonly intensity: number;
    }>;
    readonly focusRegions: ReadonlyArray<string>;
    readonly presentationDurationSeconds: number;
    readonly annotationFrequency: number;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the whiteboard.autosave.action slot. */
interface WhiteboardAutosaveActionConfig {
    id: string;
    label: string;
    icon?: string;
    commandType?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the whiteboard.autosave.status slot. */
interface WhiteboardAutosaveStatusConfig {
    id: string;
    label: string;
    icon?: string;
}

/** @see packages/core/plugin-host/contribution-registry.ts */
/** A contribution to the whiteboard.dock.plugin slot. */
interface WhiteboardDockPluginConfig {
    id: string;
    title: string;
    icon?: string;
}

/** @see packages/core/presence-engine/types.ts */
type WhiteboardStatus = 'Editing' | 'Presenting' | 'Locked' | 'ReadOnly' | 'Collaborating';

declare function assertValidManifestCapabilities(capabilities: readonly unknown[], pluginId?: string): void;

declare function buildAttestationPayload(integrity: string, metadata?: {
    id?: string;
    version?: string;
}): Buffer;

declare function buildAttestationPayloadString(id: string, version: string, integrityHex: string): string;

declare function buildRedactOptions(env: NodeJS.ProcessEnv): {
    paths: string[];
    censor: string;
} | false;

declare function classroomLegacyDescriptors(): ActivityDescriptorBase[];

declare function computeSha256(input: Buffer | string): {
    hex: string;
    base64: string;
};

/** @see packages/core/db/index.ts */
declare const db: any; // 初始化器非字面量，未收敛

declare function extensionCoversSegmentType(declared: string | null | undefined, segmentType: string | null | undefined): boolean;

declare function extractEmbeddedSignature(zipPathOrBuffer: string | Buffer): Promise<EmbeddedSignatureResult | null>;

declare function hasCapability(caps: readonly string[], name: string): boolean;

declare function hashMatches(input: Buffer | string, integrity: string): boolean;

declare function isKnownCapability(value: unknown): value is Capability;

declare function isRedactionEnabled(env: NodeJS.ProcessEnv): boolean;

/** @see packages/core/observability/logger.ts */
declare const logger: any; // 初始化器非字面量，未收敛

declare function makeActivityId(kind: ActivityKind, localId: string): ActivityId;

/** @see packages/core/esm-loader/manifest-schema.ts */
declare const manifestSchemaV3: z.ZodObject<{ id: z.ZodString; name: z.ZodString; version: z.ZodString; main: z.ZodString; icon: z.ZodOptional<z.ZodString>; description: z.ZodOptional<z.ZodString>; requires: z.ZodOptional<z.ZodArray<z.ZodString>>; optional: z.ZodOptional<z.ZodArray<z.ZodString>>; capabilitiesProposed: z.ZodOptional<z.ZodArray<z.ZodString>>; subscribes: z.ZodOptional<z.ZodArray<z.ZodString>>; network: z.ZodOptional<z.ZodObject<{ outbound: z.ZodOptional<z.ZodArray<z.ZodString>>; }, z.core.$strip>>; }, z.core.$loose>;

declare function modePackCoversSegmentType(pack: ModePackContribution, segmentType: string): boolean;

declare function normalizeSegmentType(type: string | null | undefined): string;

declare function removeTempZip(zipPath: string | undefined): void;

declare function resolveModePackForSegment(packs: readonly ModePackContribution[], segmentType: string | null | undefined): ModePackContribution | null;

declare function resolveTrustedPublicKeys(explicitKeys?: string[], env: NodeJS.ProcessEnv): string[];

declare function validateManifestCapabilities(capabilities: readonly unknown[]): {
    valid: boolean;
    unknown: string[];
};

declare function verifyPluginPackage(options: VerifyPluginPackageOptions): Promise<VerifyPluginPackageResult>;

declare function verifySignature(integrity: string, signature: string, publicKeys: string | string[], metadata?: {
    id?: string;
    version?: string;
}, options?: {
    allowV1Fallback?: boolean;
}): {
    ok: boolean;
    matchedKey?: string;
};

declare function writeBufferToTempZip(buffer: Buffer, prefix: any): string;

declare function xueanDescriptors(): ActivityDescriptorBase[];

export type {
  AIAnalyticsModel,
  AIPersonaProviderConfig,
  AIPersonaRole,
  AIPersonaToolPolicy,
  AIPromptTemplateConfig,
  AISidebarTabConfig,
  AISkillProviderConfig,
  AIStatus,
  Activity,
  ActivityConfig,
  ActivityDefinition,
  AdminDashboardCardConfig,
  AdminUserActionConfig,
  AnalyticsInsight,
  AnalyticsPrivacyConfig,
  AnchorToolConfig,
  AssessmentAssignmentBrief,
  AssessmentAttemptBrief,
  AssessmentBankItemBrief,
  AssessmentBrief,
  AssessmentStatsItemView,
  AssessmentStatsView,
  AssignmentGradeItemAddonConfig,
  AssignmentGradeRubricAddonConfig,
  AssignmentGradeToolbarActionConfig,
  AttributionActionConfig,
  BarometerMetricConfig,
  CanvasWidgetConfig,
  Capability,
  CapabilityCategory,
  CapabilityContext,
  CapabilityDescriptor,
  CapabilityResult,
  CapabilityRole,
  ClassBatchActionConfig,
  ClassCardBadgeConfig,
  ClassCreateSourceConfig,
  ClassListBatchActionConfig,
  ClassListToolbarActionConfig,
  ClassTabConfig,
  ClassroomActiveSegmentMainConfig,
  ClassroomActiveSegmentStudentMainConfig,
  ClassroomAgendaActionConfig,
  ClassroomAlertBannerConfig,
  ClassroomAttributionAwardConfig,
  ClassroomAuditEventConfig,
  ClassroomCockpitDrawerItemConfig,
  ClassroomHeaderActionConfig,
  ClassroomPostClassExporterConfig,
  ClassroomStageDisplayTickerConfig,
  ClassroomToolConfig,
  ClassroomTopbarActionConfig,
  CockpitWidgetConfig,
  CodeAnalyticsModel,
  CollabCanvasConfig,
  CollaborationAnalyticsData,
  CollaborationEventMap,
  CollaborationEventType,
  CollaborationMode,
  CollaborationPermission,
  CommandMetadata,
  CommandPaletteItemConfig,
  ComputerLabSeatOverlayConfig,
  ComputerLabSeatingSaveHookConfig,
  ComputerLabSeatingSidebarConfig,
  ComputerLabSeatingToolbarConfig,
  ComputerLabToolbarActionConfig,
  ComputerLabUnassignedItemConfig,
  ConfigDeclaration,
  ConfigProperty,
  ConnectionState,
  ContributionAccessor,
  ContributionConfig,
  ContributionSummary,
  CountdownActionConfig,
  CountdownWidgetConfig,
  CourseCardActionConfig,
  CourseCardBadgeConfig,
  CourseListToolbarActionConfig,
  CoursewareHostConfig,
  CoursewareViewerOverlayConfig,
  CoursewareViewerToolbarConfig,
  CustomIndicatorDefinition,
  CustomInsightRule,
  CustomMetricDefinition,
  CustomPresenceDefinition,
  DashboardWidgetConfig,
  DiagnosticFeedConfig,
  EditorHeaderActionConfig,
  EditorSegmentActionConfig,
  EditorSegmentTypeConfigConfig,
  EditorTimelineNodeBadgeConfig,
  EntityRole,
  EntityType,
  EventSubscriber,
  ExtensionCatalogSources,
  Flow,
  FocusState,
  GlobalSettingConfig,
  GroupAnalyticsModel,
  GroupData,
  GroupPresenceData,
  GroupStatus,
  GroupWorkspaceData,
  HeaderAsyncTaskItemConfig,
  HeaderStatusPillConfig,
  HelpDocConfig,
  HighLevelIndicators,
  IAIServiceContract,
  IAnalyticsCapability,
  IAnalyticsServiceContract,
  IAssessmentReadService,
  ICapabilityProviderHandler,
  IChatCapability,
  ICompletionCapability,
  IConfigService,
  ILessonCapability,
  ILessonServiceContract,
  IPluginCapability,
  IPluginRuntime,
  IPluginServiceContract,
  IRuntimeModule,
  IRuntimeService,
  IRuntimeServiceContract,
  IStorageServiceContract,
  IToolCapability,
  IUnifiedPluginContext,
  IWhiteboardCapability,
  IWhiteboardServiceContract,
  InteractionSignal,
  InvocationRequest,
  LeaderboardActionConfig,
  Lesson,
  LessonAnalyticsModel,
  LessonEventType,
  LessonSnapshot,
  ManifestV3,
  ModePackContribution,
  NavUserMenuConfig,
  NormalizedAnalyticsEvent,
  NotificationTabsConfig,
  ObjectLock,
  PacingDashboardConfig,
  PaletteItemContributionConfig,
  Participant,
  ParticipantRole,
  PeerReviewActionConfig,
  PeerReviewBadgeConfig,
  PeerReviewRubricConfig,
  PeerReviewShowcaseWidgetConfig,
  PlatformEvent,
  PluginCapabilityGateway,
  PluginContextAdapter,
  PluginDistributionManager,
  PluginLifecycleManager,
  PluginRuntimeAdapter,
  PluginStatus,
  PortalCourseBadgeConfig,
  PortalInsightConfig,
  PortalLaunchActionConfig,
  PortalPreflightConfig,
  PortalTeachingModeConfig,
  PortalTelemetryConfig,
  PostClassWidgetConfig,
  PreclassPasscodeActionConfig,
  PreclassPasscodeAddonConfig,
  PredictionResult,
  PresenceDashboardMetrics,
  PresenceDiff,
  PresenceEntity,
  PresenceEventMap,
  PresenceEventType,
  PresencePrivacyConfig,
  QuickActivityConfig,
  QuickInsertItemConfig,
  QuizAnalyticsModel,
  RawAnalyticsMetrics,
  RegisterAdapterResult,
  ResultType,
  RuntimeContextData,
  RuntimeEventEnvelope,
  RuntimeEventMap,
  RuntimeEventType,
  RuntimeHookName,
  RuntimeLifecycleState,
  RuntimePermission,
  RuntimeRole,
  RuntimeSnapshot,
  RuntimeStateTree,
  SeatingLegendConfig,
  SeatingSeatActionsConfig,
  SeatingSeatBadgeConfig,
  SeatingSummaryConfig,
  SeatingToolbarConfig,
  ServiceDescriptor,
  ServiceInspectionInfo,
  ServiceLifecycleState,
  SharedObjectData,
  Stage,
  StageAnalytics,
  StageCardConfig,
  StageStatus,
  StudentAcademicYearMetricCardConfig,
  StudentAction,
  StudentAnalyticsModel,
  StudentAssignmentToolbarActionConfig,
  StudentCompetencyDimensionConfig,
  StudentCountdownConfig,
  StudentDashboardHeroWidgetConfig,
  StudentEnrollSourceConfig,
  StudentFullscreenConfig,
  StudentLessonNotesAddonConfig,
  StudentLessonToolConfig,
  StudentLessonToolboxConfig,
  StudentProfileActionConfig,
  StudentProfileTimelineItemConfig,
  StudentProfileWidgetConfig,
  StudentQuickActionsActionConfig,
  StudentQuickActionsFabConfig,
  StudentQuickActionsItemConfig,
  StudentRosterFilterConfig,
  StudentRosterSummaryConfig,
  StudentRowActionConfig,
  StudentRowBadgeConfig,
  StudentRowPanelConfig,
  StudentRowTabConfig,
  StudentSegmentBadgeConfig,
  StudentSegmentGateFallbackConfig,
  StudentSettingsAddonConfig,
  StudentStatus,
  StudentViewConfig,
  SubmissionKind,
  SubmissionStatus,
  SyncMessage,
  SyncType,
  TeacherPanelConfig,
  TeacherStatus,
  TeacherTabConfig,
  TeachingContextData,
  TeachingObject,
  TimelineSegmentConfig,
  TimetableCardBadgeConfig,
  TimetableEntryActionConfig,
  TimetableImportSourceConfig,
  TimetableToolbarActionConfig,
  TopbarPillConfig,
  UserParticipant,
  WhiteboardAnalyticsModel,
  WhiteboardAutosaveActionConfig,
  WhiteboardAutosaveStatusConfig,
  WhiteboardDockPluginConfig,
  WhiteboardStatus,
};
export {
  BUILTIN_MODE_PACKS,
  BUILTIN_WHITEBOARD_MODE_PACK_ID,
  BUILTIN_XUEAN_MODE_PACK_ID,
  CAP,
  CAPABILITIES,
  CAP_AI_PERSONA,
  CAP_STUDENT_DATA_READ,
  CAP_STUDENT_DATA_WRITE,
  DEFAULT_MODE_PACK_SEGMENT_TYPE,
  ExtensionCatalog,
  KNOWN_CAPABILITIES,
  ServiceScope,
  assertValidManifestCapabilities,
  extensionCoversSegmentType,
  isKnownCapability,
  modePackCoversSegmentType,
  normalizeSegmentType,
  resolveModePackForSegment,
  validateManifestCapabilities,
};
