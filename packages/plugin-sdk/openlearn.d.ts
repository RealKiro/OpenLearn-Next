/**
 * @openlearn/plugin-sdk — standalone type declarations (V3.2).
 *
 * Self-contained `.d.ts` for npm publishing. No re-exports from monorepo internals.
 * This is the public API contract for OpenLearn plugin development.
 *
 * Generated from packages/core/ source types. Update when core types change.
 */

// ── Token ────────────────────────────────────────────────────────────────

declare class Token<T> {
  readonly name: string;
  readonly version: string;
  // Public phantom carries the service type so `ctx.resolve(token)` can
  // infer `T` structurally even when the token originates from a different
  // `Token` declaration (e.g. core's Token class).
  readonly __serviceType?: T;
  constructor(name: string, version?: string);
}

// ── Plugin State & Lifecycle ─────────────────────────────────────────────

declare enum PluginState {
  INSTALLED = 'installed',
  ACTIVATING = 'activating',
  ACTIVE = 'active',
  DEACTIVATING = 'deactivating',
  INACTIVE = 'inactive',
  ERROR = 'error',
  UNINSTALLED = 'uninstalled',
}

interface Disposable {
  dispose(): void;
}

// ── Manifest ─────────────────────────────────────────────────────────────

interface Manifest {
  id: string;
  name: string;
  version: string;
  main: string;
  requires?: string[];
  optional?: string[];
  capabilitiesProposed?: string[];
  /** 事件订阅白名单：进度类事件需同时声明 `progress:read`（见进度扩展契约 §8） */
  subscribes?: string[];
  engines?: { openlearn: string };
  pluginDependencies?: string[];
  provides?: string[];
  configuration?: {
    properties?: Record<
      string,
      {
        type: 'string' | 'number' | 'boolean' | 'integer';
        default?: unknown;
        description?: string;
        enum?: unknown[];
        minimum?: number;
        maximum?: number;
      }
    >;
  };
  contributes?: Record<string, any>;
  updateSource?: {
    /** 远端仓库类型：github-release | gitee-release */
    type: 'github-release' | 'gitee-release';
    /** 仓库路径，如 "user/repo-name" */
    repo: string;
  };
  /** RESTful API 路由与安全配置（V5.2） */
  api?: {
    baseRoute?: string;
    routes?: Array<{
      method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
      path: string;
      /**
       * `false` 表示插件希望该路由匿名可访问。宿主不会因此跳过鉴权：
       * 管理员必须在安装时传入 approvePublicRoutes，或调用
       * POST /api/plugins/:id/public-routes 显式批准同一 method + path。
       */
      auth?: boolean;
      roles?: string[];
      rateLimit?: {
        windowMs?: number;
        max?: number;
      };
    }>;
  };
  [key: string]: unknown;
}

// ── Command & Event ──────────────────────────────────────────────────────

interface PlatformCommand<T = unknown> {
  id: string;
  type: string;
  actorId: string;
  payload: T;
  timestamp?: number;
  metadata?: Record<string, unknown>;
}

interface CommandHandler {
  execute(command: PlatformCommand): Promise<unknown>;
}

interface CommandMetadata {
  approved?: boolean;
  [key: string]: unknown;
}

interface PlatformEvent<T = unknown> {
  id: string;
  type: string;
  source: string;
  payload: T;
  timestamp: number;
  correlationId?: string;
}

type EventSubscriber = (event: PlatformEvent) => void | Promise<void>;

// ── Action Registry ──────────────────────────────────────────────────────

interface ActionDescriptor {
  readonly id: string;
  readonly commandType: string;
  readonly description: string;
  readonly inputSchema: unknown;
  readonly capabilityRequired: string;
  readonly isHighRisk?: boolean;
  /**
   * 是否暴露为 AI Agent 工具。默认 `true`；`false` = 仅程序化可达
   * （HTTP 路由 / commandBus / ctx.invokeCommand），不出现在 agent 工具箱。
   *
   * 与 `isHighRisk` 正交：`isHighRisk` 只管人工审批，`exposeToAgent` 只管是否暴露给 AI。
   */
  readonly exposeToAgent?: boolean;
}

// ── Service Interfaces ───────────────────────────────────────────────────

interface ICommandBusService {
  execute<T extends PlatformCommand>(command: T): Promise<unknown>;
  registerHandler(commandType: string, handler: CommandHandler): void | Promise<void>;
  /**
   * @deprecated 注册遗留命令处理器。请使用标准 `registerHandler` 替代。
   */
  registerLegacyHandler?(commandType: string, handler: CommandHandler): void | Promise<void>;
  unregisterHandler(commandType: string): void | Promise<void>;
  createCommand<T>(
    type: string,
    payload: T,
    actorId: string,
    metadata?: CommandMetadata,
  ): PlatformCommand<T> | Promise<PlatformCommand<T>>;
  setInterceptor(interceptor: (command: PlatformCommand) => Promise<void>): void | Promise<void>;
}

interface IEventBusService {
  publish(event: PlatformEvent): Promise<void>;
  subscribe(eventType: string, subscriber: EventSubscriber): EventSubscriber | void | Promise<void>;
  unsubscribe(eventType: string, subscriber: EventSubscriber): void | Promise<void>;
}

interface IActionRegistryService {
  register(descriptor: ActionDescriptor): void | Promise<void>;
  unregister(id: string): void | Promise<void>;
  getAllActions(): ActionDescriptor[] | Promise<ActionDescriptor[]>;
  getAgentTools(): unknown[] | Promise<unknown[]>;
  getActionByToolName(toolName: string): ActionDescriptor | undefined | Promise<ActionDescriptor | undefined>;
  getActionByCommandType(commandType: string): ActionDescriptor | undefined | Promise<ActionDescriptor | undefined>;
  /** 已登记描述符覆盖的 commandType（去重）。用于插件自检 handler / descriptor 缺口。 */
  listRegisteredCommandTypes?(): string[] | Promise<string[]>;
  /** 给定命令类型里没有 ActionDescriptor 的那些 —— default-deny 会以 403 拒绝。 */
  listMissingDescriptors?(commandTypes: Iterable<string>): string[] | Promise<string[]>;
}

interface ICapabilityService {
  grant(actorId: string, cap: string): void | Promise<void>;
  revokeAll(actorId: string): void | Promise<void>;
  check(actorId: string, requiredCap: string): boolean | Promise<boolean>;
}

interface IProcessService {
  /**
   * @param ownerHint 显式归属（B-5）。宿主注入的 per-plugin 代理层会传入调用方
   *   插件 id —— `setPluginOwner` 的 `currentOwner` 是全局单值，只保证「激活期内
   *   spawn」归属正确；插件运行期（HTTP handler / 定时器回调）spawn 的任务若不带
   *   hint，会错记到「最后激活的插件」名下（自己 kill 被拒，或他人可 kill 自己的
   *   后台任务）。宿主已代为传参，插件作者无需关心。
   */
  spawn(name: string, taskType: string, payload: unknown, ownerHint?: string): string | Promise<string>;
  kill(processId: string): void | Promise<void>;
  registerHandler(taskType: string, handler: ProcessHandler): void | Promise<void>;
  unregisterHandler(taskType: string): void | Promise<void>;
  registerInterval(
    name: string,
    intervalMs: number,
    tickFn: (log: (msg: string) => void) => void,
    ownerHint?: string,
  ): string | Promise<string>;
  restore(): void | Promise<void>;
}

type ProcessHandler = (
  processId: string,
  payload: unknown,
  state: unknown,
  log: (msg: string) => void,
  updateState: (newState: unknown) => void,
) => Promise<void>;

interface IStorageService {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
}

type AIPersonaRole = 'administrator' | 'teacher' | 'student';

interface AIPersonaToolPolicy {
  allow?: string[];
  deny?: string[];
}

interface AIPersonaDefinition {
  id: string;
  nameZh: string;
  nameEn: string;
  instructionZh: string;
  instructionEn: string;
  icon?: string;
  mode?: 'overlay' | 'replace';
  basePolicy?: 'inherit' | 'drop';
  visibility?: AIPersonaRole[];
  defaultForRole?: AIPersonaRole[];
  toolPolicy?: AIPersonaToolPolicy;
  maxTurns?: number;
}

/**
 * 插件可见的 AI 提供商元数据。字段与 `GET /api/ai-providers` 的列表项一致，
 * 但永不包含 `api_key`（包括掩码后的密钥片段）。不是活动生态的 `ActivityRegistry.listProviders()`。
 */
interface AIProviderSummary {
  id: string;
  name: string;
  api_url: string;
  model_name: string;
  owner_id: string | null;
  is_shared: boolean;
  created_at: number;
  updated_at: number;
}

interface IAIService {
  generateText(prompt: string, options?: { systemInstruction?: string; temperature?: number }): Promise<string>;
  /**
   * 枚举当前调用方可用的 AI 提供商元数据。可选成员：旧宿主可能没有。
   * 需 `ai:invoke`。无参数，插件不能传入 userId。返回值不含凭据。
   */
  listProviders?(): Promise<AIProviderSummary[]>;
  /**
   * P2: ai.agent.persona —— 注册 AI Agent 角色模板（教师聊天面板可下拉选择）。
   * persona 为可序列化静态模板，Inline / Worker 插件均可注册。
   */
  registerAIPersona?(persona: AIPersonaDefinition): void;
  /** 列出全部角色模板（宿主内置 + 插件注册）。 */
  listAIPersonas?(): AIPersonaDefinition[];
  /** 注销插件注册的角色（宿主内置角色不可注销）。 */
  unregisterAIPersona?(id: string): void;
  /**
   * P2: ai.context.provider —— 注册 AI 上下文切片提供者。
   * 宿主在每次 AI 请求前按 lessonId 调用，返回要注入的上下文文本。
   */
  registerAIContextProvider?(id: string, fn: (lessonId: string | null) => string | null): void;
  /** 注销上下文切片提供者。 */
  unregisterAIContextProvider?(id: string): void;
}

// ── Logger ───────────────────────────────────────────────────────────────

interface IPluginLogger {
  debug(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

// ── Config Service ───────────────────────────────────────────────────────

type ConfigScopeType = 'platform' | 'school' | 'class';

interface ConfigReadOptions {
  /** 按班级解析覆盖值（班级 > 学校 > 平台 > 默认值）。 */
  classId?: string;
  /** 预留给多租户（Issue #149）；当前没有自动来源时可显式传入。 */
  schoolId?: string;
}

interface ConfigWriteScope {
  scopeType?: ConfigScopeType;
  scopeId?: string;
}

interface IConfigService {
  get<T = unknown>(key: string, options?: ConfigReadOptions): T;
  getAll(options?: ConfigReadOptions): Record<string, unknown>;
  set(key: string, value: unknown, scope?: ConfigWriteScope): Promise<void>;
  onChange(callback: (key: string, newValue: unknown, oldValue: unknown) => void): () => void;
}

interface ConfigProperty {
  type: 'string' | 'number' | 'boolean' | 'integer';
  default?: unknown;
  description?: string;
  enum?: unknown[];
  minimum?: number;
  maximum?: number;
  /** 允许覆盖该配置项的作用域；缺省 `['platform']`。 */
  scope?: ConfigScopeType[];
}

interface ConfigDeclaration {
  properties?: Record<string, ConfigProperty>;
}

// ── Plugin Database API ──────────────────────────────────────────────────

interface PluginDatabaseAPI {
  ensureTable(tableName: string, schema: string): Promise<void>;
  table(tableName: string): string;
  dropAllTables(): Promise<void>;
  migrate(targetVersion: number, upgradeFn: (db: unknown) => Promise<void> | void): Promise<void>;
}

// ── Contribution Registry ────────────────────────────────────────────────

interface ContributionSummary {
  slot: string;
  count: number;
  items: Array<{ id: string; label: string }>;
}

interface ContributionAccessor {
  list(): ContributionSummary[];
}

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
type ContributionConfig =
  | ClassroomToolConfig
  | TeacherTabConfig
  | DashboardWidgetConfig
  | StudentViewConfig
  | StudentLessonToolConfig
  | AnchorToolConfig
  | HelpDocConfig;

// ── V5.2: RESTful API Contracts ──────────────────────────────────────────

interface PluginApiRequest<TBody = unknown, TQuery = Record<string, string | string[]>> {
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | string;
  readonly path: string;
  readonly params: Record<string, string>;
  readonly query: TQuery;
  readonly headers: Record<string, string>;
  readonly body: TBody;
  readonly ip: string;
  readonly actor: {
    readonly actorId: string;
    readonly userId?: string;
    readonly username?: string;
    readonly role: 'administrator' | 'teacher' | 'student' | 'anonymous' | string;
    readonly permissions?: string[];
  };
}

interface PluginApiResponse<TBody = unknown> {
  status?: number;
  headers?: Record<string, string>;
  body: TBody;
  sessionToken?: string;
}

type PluginApiHandler<TBody = unknown, TRes = unknown> = (
  req: PluginApiRequest<TBody>,
) => Promise<PluginApiResponse<TRes> | TRes> | PluginApiResponse<TRes> | TRes;

interface PluginStreamResponse {
  write(data: string | Record<string, any>, event?: string, id?: string): boolean;
  end(): void;
  error(err: Error | string): void;
  readonly isClosed: boolean;
  onClose(callback: () => void): void;
}

type PluginStreamHandler<TBody = unknown> = (
  req: PluginApiRequest<TBody>,
  stream: PluginStreamResponse,
) => Promise<void> | void;

interface IPluginHttpRouter {
  get<TRes = unknown>(path: string, handler: PluginApiHandler<unknown, TRes>): void;
  post<TBody = unknown, TRes = unknown>(path: string, handler: PluginApiHandler<TBody, TRes>): void;
  put<TBody = unknown, TRes = unknown>(path: string, handler: PluginApiHandler<TBody, TRes>): void;
  patch<TBody = unknown, TRes = unknown>(path: string, handler: PluginApiHandler<TBody, TRes>): void;
  delete<TRes = unknown>(path: string, handler: PluginApiHandler<unknown, TRes>): void;
  route<TBody = unknown, TRes = unknown>(method: string, path: string, handler: PluginApiHandler<TBody, TRes>): void;
  stream<TBody = unknown>(path: string, handler: PluginStreamHandler<TBody>): void;
  stream<TBody = unknown>(method: string, path: string, handler: PluginStreamHandler<TBody>): void;
  /** 判断该 method+path 是否命中了一个流式（SSE）路由 */
  isStream(method: string, path: string): boolean;
}

declare class PluginHttpRouter implements IPluginHttpRouter {
  get<TRes = unknown>(path: string, handler: PluginApiHandler<unknown, TRes>): void;
  post<TBody = unknown, TRes = unknown>(path: string, handler: PluginApiHandler<TBody, TRes>): void;
  put<TBody = unknown, TRes = unknown>(path: string, handler: PluginApiHandler<TBody, TRes>): void;
  patch<TBody = unknown, TRes = unknown>(path: string, handler: PluginApiHandler<TBody, TRes>): void;
  delete<TRes = unknown>(path: string, handler: PluginApiHandler<unknown, TRes>): void;
  route<TBody = unknown, TRes = unknown>(method: string, path: string, handler: PluginApiHandler<TBody, TRes>): void;
  stream<TBody = unknown>(path: string, handler: PluginStreamHandler<TBody>): void;
  stream<TBody = unknown>(method: string, path: string, handler: PluginStreamHandler<TBody>): void;
  isStream(method: string, path: string): boolean;
  match(
    method: string,
    path: string,
  ): {
    handler?: PluginApiHandler;
    streamHandler?: PluginStreamHandler;
    isStream?: boolean;
    params: Record<string, string>;
  } | null;
  handle(req: PluginApiRequest): Promise<PluginApiResponse>;
  handleStream(req: PluginApiRequest, stream: PluginStreamResponse): Promise<void>;
  getRegisteredRoutes(): Array<{ method: string; pattern: string; isStream?: boolean }>;
  clear(): void;
}

// ── Plugin Context ───────────────────────────────────────────────────────

interface PluginContext {
  services: {
    commandBus: ICommandBusService;
    eventBus: IEventBusService;
    actionRegistry: IActionRegistryService;
    capability: ICapabilityService;
    processManager: IProcessService;
    storage: IStorageService;
    ai: IAIService;
    /** 积分维度注册表（Worker 模式插件恒为 null，见 worker-manager 白名单说明） */
    pointsDimension: IPointsDimensionRegistry | null;
    /** 积分流水服务（Worker 模式插件恒为 null） */
    pointsLedger: IPointsLedgerService | null;
    /**
     * 受管名册读取（Issue #366）。需在 manifest 声明 `management:read`；
     * 这是插件读取班级 / 学生信息的唯一受支持通道（直查核心表会被 sql-guard 拒绝）。
     */
    roster: IClassRosterService | null;
    /**
     * 课节标题只读。需在 manifest 声明 `lesson:read`。
     * 按 lessonId 返回标题与时间线环节标题；可见性跟当前登录用户。
     * 直查 `lessons` 会被 sql-guard 拒绝。
     */
    lessonOutline: ILessonOutlineService | null;
    /**
     * 作业提交只读（`assignment:read`）。学生仅本人；教师仅自己班级。
     * 仅 inline 模式注入；worker / process 隔离模式下该键为 `undefined`。
     */
    assignmentSubmission: IAssignmentSubmissionService | null | undefined;
    /**
     * 学案活动进度只读（`lesson:read`）。学生仅自己的进度与提交。
     * 仅 inline 模式注入；worker / process 隔离模式下该键为 `undefined`。
     */
    xueanActivityProgress: IXueanActivityProgressService | null | undefined;
    /**
     * 进度只读（`progress:read`）。`list*` 给教师/管理员逐生明细，
     * `getMyProgress` 给学生本人（学生上下文不需要 `progress:read`）。
     * 仅 inline 模式注入；worker / process 隔离模式下该键为 `undefined`。
     */
    progressRead: IProgressReadService | null | undefined;
    /**
     * 课节课后报告聚合摘要（`lesson:read`；仅教师 / 管理员）。
     * 仅 inline 模式注入；worker / process 隔离模式下该键为 `undefined`。
     */
    lessonReport: ILessonReportService | null | undefined;
    /**
     * 学生 self 身份课堂消息（`classroom:message:self`）。sender 由宿主派生。
     * 仅 inline 模式注入；worker / process 隔离模式下该键为 `undefined`。
     */
    classroomSelfMessage: IClassroomSelfMessageService | null | undefined;
  };
  pluginId: string;
  manifest: Manifest;
  resolve<T>(token: Token<T>): Promise<T>;
  provide<T>(token: Token<T>, instance: T): Promise<void>;
  db: PluginDatabaseAPI;
  log: IPluginLogger;
  config: IConfigService;
  contributions: ContributionAccessor;
  http: IPluginHttpRouter;
  /** 国际化多语言服务 (Issue #148) */
  i18n: PluginI18nAPI;
  require(moduleName: string): unknown;
}

interface PluginI18nAPI {
  t(key: string, defaultValueOrParams?: string | Record<string, any>, maybeParams?: Record<string, any>): string;
  getLanguage(): string;
}

interface PluginInfo {
  id: string;
  name: string;
  version: string;
  state: PluginState;
  status?: string;
  execution_mode?: string;
  /** 原始 manifest 对象（插件可据此读取 contributes / classroomTools 等声明） */
  manifest?: Record<string, unknown>;
  /** 安装时间戳（epoch ms） */
  created_at?: number;
  /** 是否为前端插件（含 frontend 产物） */
  has_frontend?: boolean;
}

// ── Inlined core service / host types (self-contained copy of kernel contracts) ──
// These mirror the concrete types the kernel registers for each service token,
// so that `ctx.resolve(token)` yields a usable (non-`unknown`) type.

interface PointsDimensionSpec {
  id: string;
  name: string;
  category: 'builtin' | 'plugin';
  defaultWeight: number;
  maxScore?: number;
  description?: string;
  pluginId?: string;
}

interface PointLogItem {
  id: string;
  studentId: string;
  classId: string;
  dimensionId: string;
  pluginId?: string | null;
  deltaPoints: number;
  reason: string;
  createdAt: number;
}

interface SemesterGradeWriteOptions {
  /** 操作者（`user:<id>:<role>` 或 system），写入成绩审计历史 */
  actorId?: string | null;
  actorRole?: string | null;
  /** 成绩来源，默认 'plugin'（插件确认的平时成绩） */
  source?: 'manual' | 'plugin' | 'ai' | 'system';
  /** 是否允许覆盖教师手动分/缺考标记，默认 false */
  overrideProtected?: boolean;
}

interface GradeWriteSummary {
  ok: boolean;
  reason?: string;
  assignmentId: string;
  studentId: string;
  historyId?: string;
  changed?: boolean;
  oldScore?: number | null;
  newScore?: number | null;
}

interface ISemesterGradeService {
  /**
   * 同步平时成绩到宿主学期成绩。
   * 返回写入结果：被手动分/缺考保护拒绝时 ok=false，调用方据此提示教师。
   */
  saveSemesterGrade(
    lessonId: string,
    studentId: string,
    grade: number,
    options?: SemesterGradeWriteOptions,
  ): Promise<GradeWriteSummary | void>;
}

interface IPointsDimensionRegistry {
  registerDimension(spec: PointsDimensionSpec): void;
  /**
   * 注销一个维度。`category === 'builtin'` 的内置维度受保护，不可注销。
   * 宿主在插件停用/卸载时会自动调用，插件一般无需手动调用。
   * @returns 是否真的移除了
   */
  unregisterDimension(id: string): boolean;
  getDimension(id: string): PointsDimensionSpec | undefined;
  listDimensions(): PointsDimensionSpec[];
}

interface IPointsLedgerService {
  addPoints(
    studentId: string,
    classId: string,
    dimensionId: string,
    deltaPoints: number,
    reason: string,
    pluginId?: string,
  ): Promise<PointLogItem>;
  getLogs(studentId: string, classId?: string): Promise<PointLogItem[]>;
  getStudentTotalByDimension(studentId: string, classId: string, dimensionId: string): Promise<number>;
  getStudentDimensionSummary(studentId: string, classId: string): Promise<Record<string, number>>;
}

/** 班级摘要（受管名册）。 */
interface RosterClassSummary {
  id: string;
  name: string;
  studentCount: number;
}

/** 学生引用（受管名册）。不含 email / private_notes / password。 */
interface RosterStudentRef {
  id: string;
  name: string;
  studentNumber: string | null;
}

/**
 * 受管名册读取服务（Issue #366）。
 *
 * `classes` / `students` / `class_students` 是 sql-guard 的禁读表，
 * 插件读取班级与成员信息走这里。门禁：manifest 声明 `management:read`。
 */
interface IClassRosterService {
  listClasses(): Promise<RosterClassSummary[]>;
  listClassStudents(classId: string): Promise<RosterStudentRef[]>;
  getStudent(studentId: string): Promise<RosterStudentRef | null>;
}

/** 时间线环节标题。只含 id / title。 */
interface LessonSegmentTitle {
  id: string;
  title: string;
}

/**
 * 课节标题只读视图。不含 content、creator 或其它列。
 * `segments` 来自 `lessons.timeline`。
 */
interface LessonOutline {
  id: string;
  title: string;
  segments: LessonSegmentTitle[];
}

/**
 * 课节标题只读服务。
 *
 * `lessons` 在 sql-guard 禁读表里。`getOutline(lessonId)` 在宿主内读取标题。
 * 门禁：`lesson:read`，且调用发生在已登录用户的命令或插件 HTTP 请求里。
 * 课节不存在返回 null；当前用户看不见则抛错。插件不能自报 viewer。
 */
interface ILessonOutlineService {
  getOutline(lessonId: string): Promise<LessonOutline | null>;
}

/** 单条作业提交的只读视图（不含名册信息）。 */
interface AssignmentSubmissionView {
  assignmentId: string;
  classId: string | null;
  lessonId: string | null;
  studentId: string;
  content: string;
  score: number | null;
  feedback: string | null;
  submittedAt: number;
  gradedAt: number | null;
  status: string;
  /** 数据来源：legacy = assignments/assignment_submissions；assignment_hub = plugin_assignments/plugin_submissions。 */
  source?: 'legacy' | 'assignment_hub';
  /** 作业中心最新版本的文字作答。 */
  textContent?: string | null;
  /** 作业中心最新版本的链接作答。 */
  linkUrl?: string | null;
  /** 作业中心最新版本的附件元数据（已解析的 files_json）。 */
  files?: unknown[];
}

/**
 * 作业提交只读服务。传统作业与作业中心提交均在 sql-guard 禁读范围内。
 * 身份由当前会话派生：学生仅本人；教师仅自己班级；管理员不限。需 `assignment:read`。
 */
interface IAssignmentSubmissionService {
  getMySubmission(assignmentId: string): Promise<AssignmentSubmissionView | null>;
  getSubmissionForViewer(assignmentId: string, studentId: string): Promise<AssignmentSubmissionView | null>;
  canShareSubmission(assignmentId: string, studentId: string): Promise<boolean>;
}

/** 学案活动进度只读视图。`submission` 为解析后的学生提交内容。 */
interface XueanActivityProgressView {
  activityId: string;
  lessonId: string;
  activityTitle: string;
  studentId: string;
  status: string;
  progressPercent: number;
  verified: boolean;
  score: number | null;
  gradedAt: number | null;
  lastActivityAt: number | null;
  submission: unknown;
}

/** 学案活动进度只读服务：当前学生只能读自己的进度。需 `lesson:read`。 */
interface IXueanActivityProgressService {
  getMyActivityProgress(activityId: string): Promise<XueanActivityProgressView | null>;
  listMyActivityProgress(lessonId: string): Promise<XueanActivityProgressView[]>;
}

/** 课节级进度只读视图（教师/管理员视角，逐生一行）。 */
interface LessonProgressView {
  studentId: string;
  lessonId: string;
  progressPercent: number;
  completed: boolean;
  verified: boolean;
  verifiedProgressPercent: number | null;
  lastActivityAt: number | null;
  /** 行版本号：插件据此做 `sinceRevision` 增量对账 */
  revision: number;
}

/** 学案活动进度只读视图（教师/管理员视角，逐生一行）。 */
interface ActivityProgressView {
  /** `xuean:<activityId>` */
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

/** 学生本人的进度汇总视图。 */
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

/**
 * attempt 聚合只读视图（逐生一行，不含逐次记录与作答正文）。
 *
 * `learning_surface_attempts` 是权威来源；已用 `courseware_attempt_id` 关联到 Surface
 * 的课件作答不重复计数，也不参与「最新一次」竞选。
 */
interface AttemptProgressView {
  lessonId: string;
  studentId: string;
  /** **legacy** 课件 attempt 次数：只算未关联到 Surface 的历史作答 */
  coursewareAttempts: number;
  /** Surface attempt 次数（权威计数，已排除教师预览） */
  surfaceAttempts: number;
  /** 两表合计（两集合互斥，不重复计同一次作答） */
  totalAttempts: number;
  latestSource: 'courseware' | 'learning_surface' | null;
  latestAttemptId: string | null;
  latestStatus: string | null;
  /** Surface 侧为 `COALESCE(score, auto_score)`，legacy 课件侧通常为 `null` */
  latestScore: number | null;
  latestMaxScore: number | null;
  latestAt: number | null;
  /** 历史最高分（Surface 权威分 ∪ legacy 课件分） */
  bestScore: number | null;
}

/**
 * 进度只读服务。`list*` 需 `progress:read`（仅教师/管理员，逐生明细）；
 * `getMyProgress` 学生读本人，不需要声明能力。
 */
interface IProgressReadService {
  listLessonProgress(input: {
    lessonId: string;
    classId?: string | null;
    sinceRevision?: number;
  }): Promise<LessonProgressView[]>;
  listActivityProgress(input: {
    lessonId: string;
    activityId: string;
    classId?: string | null;
    sinceRevision?: number;
  }): Promise<ActivityProgressView[]>;
  getMyProgress(input: { lessonId: string }): Promise<MyProgressView>;
  /**
   * attempt 粒度聚合（逐生一行）：次数 / 最高分 / 最新一次。
   * 只给聚合量与最新一次，**不返回** `state_json` 与答题正文。
   */
  listLessonAttempts(input: { lessonId: string; classId?: string | null }): Promise<AttemptProgressView[]>;
}

/** 测评只读摘要。 */
interface AssessmentBrief {
  id: string;
  kind: string;
  title: string;
  description: string | null;
  status: string;
  itemCount: number;
  totalScore: number;
  academicYear: string | null;
  createdAt: number;
  updatedAt: number;
}

/** 试卷发布记录摘要。 */
interface AssessmentAssignmentBrief {
  id: string;
  assessmentId: string;
  classId: string;
  lessonId: string | null;
  opensAt: number | null;
  closesAt: number | null;
  durationSec: number | null;
  status: string;
  scoreReleased: boolean;
  createdAt: number;
}

/** 逐题聚合统计（不含标准答案与逐生作答）。 */
interface AssessmentStatsItemView {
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
}

/** 单次发布的统计投影。 */
interface AssessmentStatsView {
  assignmentId: string;
  assessmentId: string;
  attemptCount: number;
  submittedCount: number;
  gradedCount: number;
  needsManualReviewCount: number;
  averageScore: number | null;
  averagePercent: number | null;
  maxScore: number;
  items: AssessmentStatsItemView[];
}

/** 题库条目只读摘要（不含 config / answerKey / ownerId）。 */
interface AssessmentBankItemBrief {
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

/** 作答摘要（不含作答内容、学生身份与匿名键）。 */
interface AssessmentAttemptBrief {
  attemptId: string;
  assignmentId: string;
  attemptNo: number;
  status: string;
  submittedAt: number | null;
  score: number | null;
  maxScore: number | null;
  needsManualReview: boolean;
}

/**
 * 测评只读服务。身份由宿主会话派生；返回值不含标准答案。
 * 需 `assessment:read`；未授予时调用被拒。
 */
interface IAssessmentReadService {
  listAssessments(filter?: { kind?: string; status?: string }): Promise<AssessmentBrief[]>;
  getAssessmentBrief(assessmentId: string): Promise<AssessmentBrief | null>;
  listAssignments(assessmentId: string): Promise<AssessmentAssignmentBrief[]>;
  getAssignmentStats(assignmentId: string): Promise<AssessmentStatsView | null>;
  listBankItems(filter?: { type?: string }): Promise<AssessmentBankItemBrief[]>;
  getAttemptSummary(attemptId: string): Promise<AssessmentAttemptBrief | null>;
}

/** 课堂会话报告摘要（聚合值，不含原始消息 / 个人明细）。 */
interface ClassroomReportSessionSummary {
  sessionId: string;
  classId: string | null;
  stage: string;
  startedAt: number | null;
  endedAt: number | null;
  studentCount: number;
}

/** 课节课后报告摘要。 */
interface LessonReportSummary {
  lessonId: string;
  lessonTitle: string;
  sessions: ClassroomReportSessionSummary[];
  assignments: { total: number; graded: number; averageScore: number | null };
  activities: { total: number; submitted: number; completed: number };
}

/** 课后报告只读服务：仅教师 / 管理员，且受 canSeeLesson 约束。需 `lesson:read`。 */
interface ILessonReportService {
  getLessonReport(lessonId: string): Promise<LessonReportSummary | null>;
  getSessionReport(sessionId: string): Promise<ClassroomReportSessionSummary | null>;
}

/** 学生 self 身份课堂消息入参；sender 字段全部由宿主派生。 */
interface ClassroomSelfMessageInput {
  channel: string;
  msgType: 'request' | 'response';
  lessonId?: string | null;
  classId?: string | null;
  targetUserIds?: string[] | null;
  correlationId?: string | null;
  payload: unknown;
  ttlMs?: number | null;
  messageId?: string;
}

/**
 * 学生 self 身份课堂消息服务：sender 是当前会话的学生，不是插件。
 * 校验 channel rolesAllowed、班级成员与 target 同班；messageId 幂等。
 * 需 `classroom:message:self`，**不要求** `lesson:write`。
 */
interface IClassroomSelfMessageService {
  sendAsSelf(
    input: ClassroomSelfMessageInput,
    senderPluginId?: string,
  ): {
    ok: boolean;
    code?: string;
    error?: string;
    messageId?: string;
    seq?: number;
    duplicated?: boolean;
  };
}

interface ILessonEngineService {
  getRuntime(): Promise<unknown>;
}

interface IClassroomRuntimeService {
  getRuntimeKernel(): Promise<unknown>;
}

interface IPresenceEngineService {
  getPresenceEngine(): Promise<unknown>;
}

interface ITeachingCollaborationService {
  getCollaborationEngine(): Promise<unknown>;
}

/**
 * 学习分析引擎的插件可见契约（Issue IKZWW7 · P1）。
 *
 * 注册项按「指标名 / 指标项名 / 洞察规则 id」回收，插件停用时宿主调用 `unregister*`。
 * 数据型定义（`CustomMetricDefinition` 等）由 `generated.d.ts` 从 core 同步。
 */
interface IAnalyticsEngine {
  registerMetric(definition: CustomMetricDefinition): void;
  registerIndicator(definition: CustomIndicatorDefinition): void;
  registerInsight(rule: CustomInsightRule): void;
  registerCollector(collectorId: string, collectorInstance: unknown): void;
  unregisterMetric(name: string): boolean;
  unregisterIndicator(name: string): boolean;
  unregisterInsight(id: string): boolean;
  unregisterCollector(collectorId: string): boolean;
}

interface ILearningAnalyticsService {
  getAnalyticsEngine(): Promise<IAnalyticsEngine>;
}

// ── 报表导出与外部数据同步（Issue IKZWW7 · P1）────────────────────────────

interface ReportExportFormat {
  id: string;
  labelZh: string;
  labelEn: string;
  mime: string;
  extension: string;
  commandType: string;
  owner?: string;
}

interface IReportExportRegistry {
  register(owner: string, format: ReportExportFormat): void;
  unregister(id: string, owner?: string): boolean;
  list(): ReportExportFormat[];
}

declare const IReportExportRegistryToken: Token<IReportExportRegistry>;

type DataSyncKind = 'roster' | 'timetable' | 'grade';

interface DataSyncAdapter {
  id: string;
  kind: DataSyncKind;
  labelZh: string;
  labelEn: string;
  description?: string;
  commandType: string;
  owner?: string;
}

interface IDataSyncAdapterRegistry {
  register(owner: string, adapter: DataSyncAdapter): void;
  unregister(id: string, owner?: string): boolean;
  list(kind?: DataSyncKind): DataSyncAdapter[];
}

declare const IDataSyncAdapterRegistryToken: Token<IDataSyncAdapterRegistry>;

// Activity ecosystem types (referenced by IActivityRegistryToken).
type ActivityCategory = 'assessment' | 'engagement' | 'collaboration' | 'management' | 'ai' | 'media' | 'custom';

type ActivityRole = 'teacher' | 'student' | 'assistant' | 'observer' | 'all';

type ActivityDevice = 'desktop' | 'tablet' | 'mobile' | 'all';

type ActivityLifecycleState = 'registered' | 'initialized' | 'running' | 'paused' | 'finished' | 'disposed';

interface ActivityClassroomContext {
  readonly classroomId?: string;
  readonly sessionId?: string;
  readonly role?: string;
  readonly permissions?: string[];
  readonly lifecycleState?: string;
  readonly raw?: unknown;
}

interface ActivityContext {
  readonly commandBus: ICommandBusService;
  readonly eventBus: IEventBusService;
  readonly actionRegistry: IActionRegistryService;
  readonly capability: ICapabilityService;
  readonly ai: IAIService;
  readonly classroom?: ActivityClassroomContext | null;
}

interface ActivityProviderDescriptor {
  id: string;
  name: string;
  description?: string;
  icon?: string;
  category: ActivityCategory;
  permissions?: string[];
  supportedRoles: ActivityRole[];
  supportedDevices?: ActivityDevice[];
  tags?: string[];
  version: string;
  provider: string;
  commandType?: string;
  aiAction?: ActionDescriptor;
  aiContext?: Record<string, unknown>;
}

interface ActivityProvider {
  readonly descriptor: ActivityProviderDescriptor;
  readonly state: ActivityLifecycleState;
  readonly startedAt?: number;
  initialize(context: ActivityContext): Promise<void> | void;
  start(context: ActivityContext, payload?: Record<string, unknown>): Promise<unknown>;
  pause(context: ActivityContext): Promise<void> | void;
  resume(context: ActivityContext): Promise<void> | void;
  finish(context: ActivityContext): Promise<void> | void;
  dispose(context: ActivityContext): Promise<void> | void;
}

interface StartActivityResult {
  provider: string;
  dispatched: boolean;
  result?: unknown;
}

/** Canonical activity event names published on the (reused) Event Bus. */
declare const ACTIVITY_EVENTS: {
  readonly REGISTERED: 'activity.registered';
  readonly INITIALIZED: 'activity.initialized';
  readonly STARTED: 'activity.started';
  readonly PAUSED: 'activity.paused';
  readonly RESUMED: 'activity.resumed';
  readonly FINISHED: 'activity.finished';
  readonly DISPOSED: 'activity.disposed';
};

type ActivityEventName = (typeof ACTIVITY_EVENTS)[keyof typeof ACTIVITY_EVENTS];

/** Optional lifecycle hooks supplied to `BaseActivityProvider`. */
interface BaseActivityProviderOptions {
  descriptor: ActivityProviderDescriptor;
  onInitialize?: (context: ActivityContext) => void | Promise<void>;
  /**
   * Custom start hook. When provided it fully owns the start behaviour
   * (e.g. call the command bus itself). When omitted, the provider falls back
   * to dispatching `descriptor.commandType` (if set) and publishing the event.
   */
  onStart?: (context: ActivityContext, payload?: Record<string, unknown>) => unknown | Promise<unknown>;
  onPause?: (context: ActivityContext) => void | Promise<void>;
  onResume?: (context: ActivityContext) => void | Promise<void>;
  onFinish?: (context: ActivityContext) => void | Promise<void>;
  onDispose?: (context: ActivityContext) => void | Promise<void>;
}

/**
 * Shared Activity Provider implementation used by BOTH official activities and
 * third-party plugin activities. Implements the full lifecycle
 * (register → initialize → start → pause → resume → finish → dispose) by
 * reusing the existing Classroom Action API (Command Bus) and Event Bus.
 */
declare class BaseActivityProvider implements ActivityProvider {
  constructor(options: BaseActivityProviderOptions);
  readonly descriptor: ActivityProviderDescriptor;
  readonly state: ActivityLifecycleState;
  /** When the activity entered `running` (undefined before first start). */
  readonly startedAt: number | undefined;
  markRegistered(): void;
  initialize(context: ActivityContext): Promise<void>;
  start(context: ActivityContext, payload?: Record<string, unknown>): Promise<unknown>;
  pause(context: ActivityContext): Promise<void>;
  resume(context: ActivityContext): Promise<void>;
  finish(context: ActivityContext): Promise<void>;
  dispose(context: ActivityContext): Promise<void>;
}

/**
 * Convenience factory for defining an Activity Provider. Accepts either a full
 * `ActivityProvider` instance or a descriptor (+ optional hooks) and returns a
 * `BaseActivityProvider`. Used by official activities and third-party plugins
 * alike, so both share the exact same API.
 */
declare function defineActivityProvider(
  input: ActivityProviderDescriptor | BaseActivityProviderOptions,
  hooks?: Omit<BaseActivityProviderOptions, 'descriptor'>,
): BaseActivityProvider;

interface ActivityRegistry {
  registerProvider(provider: ActivityProvider): void;
  unregisterProvider(id: string): boolean;
  getProvider(id: string): ActivityProvider | undefined;
  listProviders(): ReadonlyArray<ActivityProvider>;
  listDescriptors(): ActivityProviderDescriptor[];
  listByRole(role: ActivityRole): ActivityProvider[];
  listByCategory(category: ActivityCategory): ActivityProvider[];
  startActivity(
    id: string,
    context: ActivityContext,
    payload?: Record<string, unknown>,
    actorId?: string,
  ): Promise<StartActivityResult>;
  clear(): void;
}

// PluginHost — public surface of the kernel PluginHost consumed via IPluginHostToken.
interface PluginHost {
  registerPreloadedPlugin(
    pluginId: string,
    plugin: {
      manifest: unknown;
      activate: (ctx: PluginContext) => Promise<void>;
      deactivate?: () => Promise<void>;
      onStudentExport?: (studentId: string) => Promise<unknown> | unknown;
      onStudentDelete?: (studentId: string) => Promise<void> | void;
    },
  ): void;
  listPlugins(): PluginInfo[];
  resolvePluginUuid(idOrManifestId: string): string;
  installPlugin(sourceCode: string): Promise<Manifest>;
  activatePlugin(pluginId: string, options?: { mode?: 'inline' | 'worker' | 'process' }): Promise<void>;
  deactivatePlugin(pluginId: string): Promise<void>;
  togglePlugin(pluginId: string): Promise<string>;
  exportStudentDataFromPlugins(
    studentId: string,
  ): Promise<Record<string, { status: 'ok' | 'not_implemented' | 'error'; data?: unknown; error?: string }>>;
  deleteStudentDataFromPlugins(studentId: string): Promise<Record<string, { success: boolean; error?: string }>>;
}

// ── Capability & Platform Kernel Services (v0.3.17+) ─────────────────────

interface IntegrationHealthStatus {
  readonly isHealthy: boolean;
  readonly details?: Readonly<Record<string, unknown>>;
}

interface IntegrationDescriptor {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly dependencies?: ReadonlyArray<string>;
}

interface IAICapabilityService {
  getCapabilityKernel(): Promise<unknown>;
}

interface ICapabilityRuntimeService {
  getRuntimeKernel(): Promise<unknown>;
}

interface ICapabilityGovernanceService {
  getGovernanceKernel(): Promise<unknown>;
}

interface IPlatformServiceRegistryService {
  getServiceRegistryKernel(): Promise<unknown>;
}

// AI capability registry contracts (referenced by ICapabilityRegistryToken
// and IPluginCapabilityGatewayToken).
interface IAICapability {
  readonly meta: {
    readonly id: string;
    readonly name: string;
    /** 能力类型判别字符串（源类型为含 `| string` 的宽松联合，如 'chat' | 'tool' | …） */
    readonly type: string;
    readonly description: string;
    readonly version: string;
  };
}

// 源码里是 `export class CapabilityRegistry`，因此必须是 class 声明 —— index.ts
// 已按 value 再导出它，interface 声明会让消费侧 `new CapabilityRegistry()` 报 TS2693。
declare class CapabilityRegistry {
  registerCapability(capability: IAICapability): void;
  resolveCapability<T extends IAICapability = IAICapability>(capabilityId: string): T;
  hasCapability(capabilityId: string): boolean;
  listCapabilities(): ReadonlyArray<IAICapability>;
  clear(): void;
}

// ── P7 Unified Plugin Services ───────────────────────────────────────────

interface CapabilityMetadata {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly version: string;
  readonly description: string;
  readonly provider?: string;
  readonly stability?: 'experimental' | 'stable' | 'deprecated';
}

/** 统一插件生命周期管理器（EU-01）：包装 PluginHost 状态机与钩子的协调层 */
interface IPluginLifecycleManager {
  readonly pluginHost: PluginHost;
  getPluginState(pluginId: string): PluginState | undefined;
  listPlugins(): ReadonlyArray<PluginInfo>;
  activatePlugin(pluginId: string): Promise<void>;
  deactivatePlugin(pluginId: string): Promise<void>;
  reloadPlugin(pluginId: string, newCode?: string): Promise<void>;
  uninstallPlugin(pluginId: string): Promise<void>;
  health(): IntegrationHealthStatus;
  metadata(): IntegrationDescriptor;
}

/** 插件能力网关：发现 / 解析 / 路由平台能力调用的单一入口 */
interface IPluginCapabilityGateway {
  readonly capabilityRegistry: CapabilityRegistry;
  listCapabilities(): ReadonlyArray<CapabilityMetadata>;
  hasCapability(capabilityId: string): boolean;
  resolveCapability<T extends IAICapability = IAICapability>(capabilityId: string): T;
  executeCapability<T = unknown>(capabilityId: string, methodName: string, ...args: unknown[]): Promise<T>;
  health(): IntegrationHealthStatus;
  metadata(): IntegrationDescriptor;
}

interface IExtensionCatalog {
  listSlots(): ReadonlyArray<{ slot: string; pluginId: string; id: string }>;
  listActivities(kind?: 'provider' | 'xuean' | 'lesson-engine' | 'classroom-legacy'): ReadonlyArray<unknown>;
  listHooks(): ReadonlyArray<{ name: string; count: number }>;
  getDeprecations(): ReadonlyArray<{
    id: string;
    since: string;
    removedIn?: string;
    replacement?: string;
  }>;
}

interface PluginPackageMetadata {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly repositoryId: string;
  readonly downloadUrl?: string;
  readonly manifest?: Manifest;
  /** 包完整性校验值（形如 `sha256-<hex>`），来自 updateSource 声明 */
  readonly integrity?: string;
}

interface IPluginRepositoryAdapter {
  readonly id: string;
  readonly name: string;
  readonly type: 'official' | 'private' | 'local' | 'offline';
  listPackages(): Promise<ReadonlyArray<PluginPackageMetadata>>;
  getPackage(pluginId: string): Promise<PluginPackageMetadata | undefined>;
  fetchZipBuffer(pluginId: string): Promise<Buffer>;
}

interface PluginUpdateOptions {
  targetPluginId?: string;
  /**
   * 执行模式。'process' 为 L-1 P1 阶段 3 新增的**进程级隔离**（子进程 + 最小 env）。
   * 声明取自 `@openlearn/plugin-sdk` 的 `PluginExecutionMode`，此处手写镜像 ——
   * 改这一处时须同步 `plugin-host/types.ts`，否则 SDK 与内核的模式集合会分叉。
   */
  executionMode?: 'worker' | 'inline' | 'process';
  allowDowngrade?: boolean;
}

interface PluginUpdateResult {
  pluginId: string;
  manifest: Manifest;
  oldVersion: string;
  newVersion: string;
  previousStatus: string;
  wasActive: boolean;
}

/** 插件分发管理器：仓库注册、包元数据、安装 / 更新编排与卸载 */
interface IPluginDistributionManager {
  readonly pluginHost: PluginHost;
  registerRepository(repo: IPluginRepositoryAdapter): void;
  listRepositories(): ReadonlyArray<IPluginRepositoryAdapter>;
  listAvailablePackages(): Promise<ReadonlyArray<PluginPackageMetadata>>;
  /** @param zipPath ZIP 文件路径（R-4：安装链路只持路径，不再接收 Buffer） */
  installFromZip(
    zipPath: string,
    executionMode?: 'worker' | 'inline' | 'process',
  ): Promise<{ pluginId: string; manifest: Manifest }>;
  installFromRepository(repoId: string, pluginId: string): Promise<{ pluginId: string; manifest: Manifest }>;
  updatePlugin(pluginId: string, zipPath?: string): Promise<void>;
  updateFromZip(zipPath: string, options?: PluginUpdateOptions): Promise<PluginUpdateResult>;
  uninstallPlugin(pluginId: string): Promise<void>;
  health(): IntegrationHealthStatus;
  metadata(): IntegrationDescriptor;
}

/**
 * 插件运行时组合：插件宿主与 Worker 管理器的有序启停编排
 * @deprecated [SDK 3.9.0] 宿主内部实现门面，非插件开发者 API，计划于 SDK 4.0.0 移除。生命周期调度请直接依赖 `WorkerManager` / `PluginLifecycleManager`。
 */
declare class PluginRuntimeComposition {
  readonly pluginHost: PluginHost;
  readonly workerManager?: unknown;
  get isStarted(): boolean;
  start(context?: unknown): Promise<void>;
  stop(): Promise<void>;
  health(): IntegrationHealthStatus;
  metadata(): IntegrationDescriptor;
}

// ── Courseware Runtime Script Extension (v0.3.22) ────────────────────────
// 插件注册后、在互动课件 iframe（opaque origin）内部执行的脚本扩展点。
// 服务端渲染课件 HTML 时是唯一投递位置（injectLmsSdk），故 list() 为同步。

/** 课件运行时脚本的语义类别。 */
type CoursewareScriptKind = 'generic' | 'answer-probe';

/**
 * 逐题作答明细探针的契约声明（纯数据，跨隔离模式可用）。
 * 平台不猜判分：`isCorrect` 只在课件自己标注（`data-lms-correct`）时才有值。
 */
interface CoursewareAnswerProbeSpec {
  schema: 'openlearn.answer_detail.v1';
  fields?: {
    qid?: string;
    stem?: string;
    response?: string;
    isCorrect?: string;
    elapsedMs?: string;
    seq?: string;
  };
  itemMap?: Record<string, string>;
  /**
   * 插件侧判分命令（可选）。宿主在**读取明细时**调用 `<pluginId>.<graderCommand>`，
   * 入参 `{ attemptId, items }`，期望返回 `{ items: [{ qid, isCorrect?, score?, maxScore? }] }`。
   * 失败/超时保持原判断（多半是 null），不影响读取本身。命令需自带 ActionDescriptor。
   */
  graderCommand?: string;
  exclusive?: boolean;
}

interface CoursewareRuntimeScript {
  /** 脚本标识，同一 owner 内唯一；重复注册同一 id 视为覆盖 */
  id: string;
  /** 在课件 iframe 内执行的脚本源码（宿主会包进 `<script>` 标签） */
  source: string;
  /** 仅对指定课件生效（对应 `courseware.id`）；与 coursewareUuid 均缺省时为全局脚本 */
  coursewareId?: string;
  /** 仅对指定课件生效（对应 `courseware.uuid`） */
  coursewareUuid?: string;
  /** 仅对指定课件协议生效（如 ['scorm-2004']）；命中任一作用域即生效 */
  protocols?: Array<'html' | 'scorm-12' | 'scorm-2004' | 'xapi' | 'h5p'>;
  /** 语义类别；缺省为 'generic'（宿主只注入不解释） */
  kind?: CoursewareScriptKind;
  /** `kind === 'answer-probe'` 时的采集契约声明 */
  probe?: CoursewareAnswerProbeSpec;
  /** 注入位置，默认 'body-end'（Bridge SDK 之后，DOM 已可访问） */
  position?: 'head' | 'body-end';
  /** 执行顺序，升序；默认 100 */
  priority?: number;
}

interface IRegisteredCoursewareRuntimeScript extends CoursewareRuntimeScript {
  /** 注册方，通常为 pluginId */
  owner: string;
  position: 'head' | 'body-end';
  priority: number;
}

interface CoursewareAdapterContribution {
  id: string;
  protocol: 'html' | 'scorm-12' | 'scorm-2004' | 'xapi' | 'h5p';
  position?: 'head' | 'body-end';
  source: string;
  priority?: number;
}

interface IRegisteredCoursewareAdapter {
  id: string;
  protocol: 'html' | 'scorm-12' | 'scorm-2004' | 'xapi' | 'h5p';
  position: 'head' | 'body-end';
  priority: number;
  source: string;
  owner: string;
}

/**
 * 课件协议适配器注册表（IL07DM · P3）。
 *
 * 与「课件运行时脚本扩展点」的边界：运行时脚本是**叠加**的通用探针；协议适配器是
 * **替代**内置适配器来翻译某个协议。`source` 是纯字符串脚本，worker 模式同样可注册。
 */
interface ICoursewareAdapterRegistry {
  register(owner: string, adapter: CoursewareAdapterContribution): void;
  unregister(owner: string, id: string): boolean;
  clear(owner?: string): void;
  get(owner: string, id: string): IRegisteredCoursewareAdapter | null;
  list(protocol?: 'html' | 'scorm-12' | 'scorm-2004' | 'xapi' | 'h5p'): IRegisteredCoursewareAdapter[];
  hasProtocol(protocol: 'html' | 'scorm-12' | 'scorm-2004' | 'xapi' | 'h5p'): boolean;
  listOwners(): string[];
}

interface ICoursewareRuntimeScriptRegistry {
  register(owner: string, script: CoursewareRuntimeScript): void;
  unregister(owner: string, id: string): void;
  clear(owner?: string): void;
  list(courseware?: {
    id?: string;
    uuid?: string;
    protocol?: 'html' | 'scorm-12' | 'scorm-2004' | 'xapi' | 'h5p';
  }): IRegisteredCoursewareRuntimeScript[];
  /** 按 owner + id 精确取一条脚本（不论作用域），用于按 collector 回查探针规格。 */
  get(owner: string, id: string): IRegisteredCoursewareRuntimeScript | null;
  listOwners(): string[];
}

// ── Classroom Lifecycle & Interaction Extensibility (v0.3.22) ────────────

type ClassroomLifecycleStage = 'PRE_CLASS_READY' | 'IN_CLASS_TEACHING' | 'WRAP_UP_EXIT_TICKET' | 'ARCHIVED_REPORT';

interface StageGuardResult {
  allowed: boolean;
  reason?: string;
  guardIds?: string[];
  progress?: {
    current: number;
    target: number;
    unit?: string;
  };
}

interface StageGuardContext {
  studentId: string;
  lessonId: string;
  currentStageId: string | null;
  targetStageId: string;
  metadata?: Record<string, unknown>;
}

interface StageGuard {
  readonly id: string;
  readonly name: string;
  readonly priority?: number;
  canEnterStage(ctx: StageGuardContext): Promise<StageGuardResult>;
}

interface IAssessmentQuestionTypeSummary {
  type: string;
  label: { zh: string; en: string };
  category: string;
  supports: string[];
  autoGradable: boolean;
  pluginId?: string;
}

/** 测评题型注册表（Issue #100）。插件用它注册自定义题型与判分实现。 */
interface IAssessmentGraderRegistry {
  registerQuestionType(definition: unknown, options?: { pluginId?: string }): void;
  unregisterQuestionType(type: string, pluginId?: string): boolean;
  clearOwnedQuestionTypes(pluginId: string): number;
  getQuestionType(type: string): unknown;
  listQuestionTypes(): IAssessmentQuestionTypeSummary[];
  gradeItem(item: unknown, answer: unknown, ctx: unknown): unknown;
}

interface IStageGuardService {
  registerGuard(guard: StageGuard): () => void;
  unregisterGuard(guardId: string): void;
  listGuards(): StageGuard[];
  checkAccess(ctx: StageGuardContext): Promise<StageGuardResult>;
}

type ClassroomStageGuard = (
  fromStage: ClassroomLifecycleStage,
  toStage: ClassroomLifecycleStage,
  context: { lessonId: string; classId?: string; actorId: string },
) => boolean | StageGuardResult | Promise<boolean | StageGuardResult>;

interface IClassroomLifecycleService {
  getStage(lessonId: string): Promise<ClassroomLifecycleStage>;
  transitionStage(
    lessonId: string,
    toStage: ClassroomLifecycleStage,
    actorId: string,
    classId?: string,
  ): Promise<{ success: boolean; stage: ClassroomLifecycleStage; reason?: string }>;
  registerStageGuard(owner: string, guard: ClassroomStageGuard): void;
  unregisterStageGuard(owner: string): void;
}

interface QuickActivityDescriptor {
  id: string;
  name: string;
  category: string;
  icon?: string;
  description?: string;
  supportedRoles?: ('teacher' | 'student')[];
}

interface IClassroomActivityCatalog {
  registerActivityProvider(owner: string, descriptor: QuickActivityDescriptor): void;
  unregisterActivityProvider(owner: string, id: string): void;
  listActivityProviders(): QuickActivityDescriptor[];
}

/** @deprecated 使用 `IClassroomActivityCatalog`。 */
interface IInteractionRuntimeService extends IClassroomActivityCatalog {}

interface ClassroomCountdownDescriptor {
  lessonId: string;
  totalDuration: number;
  timeRemaining: number;
  isRunning: boolean;
  isPaused: boolean;
  label: string;
  endsAt: number | null;
}

interface IClassroomCountdownService {
  getCountdown(lessonId: string): Promise<ClassroomCountdownDescriptor>;
  start(lessonId: string, duration: number, label?: string): Promise<ClassroomCountdownDescriptor>;
  pause(lessonId: string): Promise<ClassroomCountdownDescriptor>;
  resume(lessonId: string): Promise<ClassroomCountdownDescriptor>;
  reset(lessonId: string): Promise<ClassroomCountdownDescriptor>;
  addTime(lessonId: string, seconds: number): Promise<ClassroomCountdownDescriptor>;
}

/** 通讯协议可靠投递服务：插件经 ctx.resolve(IClassroomMessageServiceToken) 获取。 */
interface IClassroomMessageService {
  send(input: {
    channel: string;
    msgType: 'request' | 'response';
    lessonId?: string | null;
    classId?: string | null;
    targetUserIds?: string[] | null;
    senderActorId: string;
    senderRole: string;
    senderPluginId?: string | null;
    correlationId?: string | null;
    payload: unknown;
    ttlMs?: number | null;
    messageId?: string;
  }): {
    ok: boolean;
    code?: string;
    error?: string;
    messageId?: string;
    seq?: number;
    duplicated?: boolean;
  };
  ack(messageId: string, userId: string): boolean;
  replay(query: {
    lessonId?: string | null;
    classId?: string | null;
    sinceSeq: number;
    viewerId: string;
    limit?: number;
  }): Array<{
    seq: number;
    id: string;
    channel: string;
    msgType: string;
    correlationId: string | null;
    payload: unknown;
    status: string;
    createdAt: number;
  }>;
  /** 注册 channel —— owner 由宿主按 pluginId 注入，插件不可自报 */
  registerChannel(desc: {
    name: string;
    shared?: boolean;
    rolesAllowed?: string[];
    requiredPayloadFields?: string[];
  }): { ok: boolean; code?: string; message?: string };
  listChannels(): ReadonlyArray<{ name: string; owner: string; shared?: boolean }>;
}

/** 统一学分发放服务（教师/管理员经门面或 ctx.resolve 调用） */
interface ICreditAwardService {
  award(input: {
    studentId: string;
    classId: string;
    dimensionId: string;
    deltaPoints: number;
    source: string;
    idempotencyKey: string;
    reason: string;
    actorId?: string | null;
  }): {
    ok: boolean;
    code?: string;
    message?: string;
    pointLogId?: string;
    awardId?: string;
    deltaPoints?: number;
    balanceAfter?: number;
    idempotentHit?: boolean;
  };
}

/** 学分兑换服务 */
interface ICreditRedemptionService {
  redeem(input: {
    studentId: string;
    classId: string;
    rewardId: string;
    costPoints?: number;
    idempotencyKey: string;
    actorId?: string | null;
    role?: string | null;
    reason?: string | null;
    dimensionId?: string;
  }): {
    ok: boolean;
    code?: string;
    message?: string;
    redemptionId?: string;
    pointLogId?: string;
    balanceBefore?: number;
    balanceAfter?: number;
    costPoints?: number;
    idempotentHit?: boolean;
  };
  getBalance(studentId: string, classId: string, dimensionId?: string): number;
}

/** 奖励目录读取端口 */
interface IRewardCatalogReader {
  getById(id: string): unknown;
  listAvailable(now?: number): unknown[];
}

// ── Token Constants ──────────────────────────────────────────────────────

declare const ICommandBusServiceToken: Token<ICommandBusService>;
declare const IEventBusServiceToken: Token<IEventBusService>;
declare const IActionRegistryServiceToken: Token<IActionRegistryService>;
declare const ICapabilityServiceToken: Token<ICapabilityService>;
declare const IProcessServiceToken: Token<IProcessService>;
declare const IStorageServiceToken: Token<IStorageService>;
declare const IAIServiceToken: Token<IAIService>;
// Self-contained SQLite database surface (avoids depending on `better-sqlite3`
// type resolution from consumers that may not have it linked).
interface SqliteStatement {
  run(...params: unknown[]): unknown;
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
  iterate(...params: unknown[]): IterableIterator<unknown>;
}
interface SqliteDatabase {
  prepare(sql: string): SqliteStatement;
  // `any` (not `T`) because the real better-sqlite3 `Database.transaction`
  // returns a `Transaction<T>` wrapper; this keeps real `Database` assignable.
  transaction<T extends (...args: unknown[]) => unknown>(fn: T): any;
  exec(sql: string): unknown;
  pragma(source: string, options?: unknown): unknown;
  close(): void;
}
declare const IDatabaseToken: Token<SqliteDatabase>;
declare const IPluginHostToken: Token<PluginHost>;
declare const ISemesterGradeServiceToken: Token<ISemesterGradeService>;
declare const IPointsDimensionRegistryToken: Token<IPointsDimensionRegistry>;
declare const IPointsLedgerServiceToken: Token<IPointsLedgerService>;
declare const IClassRosterServiceToken: Token<IClassRosterService>;
declare const ILessonOutlineServiceToken: Token<ILessonOutlineService>;
declare const IAssignmentSubmissionServiceToken: Token<IAssignmentSubmissionService>;
declare const IXueanActivityProgressServiceToken: Token<IXueanActivityProgressService>;
declare const IProgressReadServiceToken: Token<IProgressReadService>;
declare const ILessonReportServiceToken: Token<ILessonReportService>;
declare const IClassroomSelfMessageServiceToken: Token<IClassroomSelfMessageService>;
declare const ILessonEngineServiceToken: Token<ILessonEngineService>;
declare const IClassroomRuntimeServiceToken: Token<IClassroomRuntimeService>;
declare const IPresenceEngineServiceToken: Token<IPresenceEngineService>;
declare const ITeachingCollaborationServiceToken: Token<ITeachingCollaborationService>;
declare const ILearningAnalyticsServiceToken: Token<ILearningAnalyticsService>;
declare const IAICapabilityServiceToken: Token<IAICapabilityService>;
declare const ICapabilityRuntimeServiceToken: Token<ICapabilityRuntimeService>;
/**
 * @deprecated 自 SDK 3.8.0 起不再从 `@openlearn/plugin-sdk` 导出。
 * F-2 / M-9：capability-governance 子系统零 resolve。已从 SDK 导出面移除。
 * 内核侧仍可从 `packages/core/di/interfaces.js` 正常 import。
 */
declare const ICapabilityGovernanceServiceToken: Token<ICapabilityGovernanceService>;
declare const IPlatformServiceRegistryToken: Token<IPlatformServiceRegistryService>;
declare const ICapabilityRegistryToken: Token<CapabilityRegistry>;
declare const IPluginLifecycleManagerToken: Token<IPluginLifecycleManager>;
declare const IExtensionCatalogToken: Token<IExtensionCatalog>;
/**
 * @deprecated 自 SDK 3.8.0 起不再从 `@openlearn/plugin-sdk` 导出。
 * F-3 / M-10：kernel 注册但零 resolve。已从 SDK 导出面移除。
 * 内核侧仍可从 `packages/core/di/interfaces.js` 正常 import。
 */
declare const IPluginCapabilityGatewayToken: Token<IPluginCapabilityGateway>;
declare const IPluginDistributionManagerToken: Token<IPluginDistributionManager>;
declare const ICoursewareRuntimeScriptRegistryToken: Token<ICoursewareRuntimeScriptRegistry>;
declare const ICoursewareAdapterRegistryToken: Token<ICoursewareAdapterRegistry>;
declare const IClassroomLifecycleServiceToken: Token<IClassroomLifecycleService>;
declare const IClassroomActivityCatalogToken: Token<IClassroomActivityCatalog>;
declare const IInteractionRuntimeServiceToken: Token<IInteractionRuntimeService>;
declare const IClassroomCountdownServiceToken: Token<IClassroomCountdownService>;
declare const IAssessmentGraderRegistryToken: Token<IAssessmentGraderRegistry>;
declare const IAssessmentReadServiceToken: Token<IAssessmentReadService>;
declare const IClassroomMessageServiceToken: Token<IClassroomMessageService>;
declare const ICreditAwardServiceToken: Token<ICreditAwardService>;
declare const IRewardCatalogServiceToken: Token<IRewardCatalogReader>;
declare const ICreditRedemptionServiceToken: Token<ICreditRedemptionService>;

/** 提交适配器（第三方教学模式的成绩采集扩展点） */
interface NormalizedSubmission {
  id: string;
  source: { pluginId: string; adapterId: string; externalId: string; modeId?: string };
  lessonId: string;
  classId: string;
  segmentId?: string | null;
  studentId: string;
  studentName?: string | null;
  kind: 'assignment' | 'quiz' | 'artifact' | 'participation' | 'custom';
  status: 'started' | 'submitted' | 'graded' | 'absent' | 'draft';
  startedAt?: number | null;
  submittedAt?: number | null;
  score?: number | null;
  completion?: number | null;
  rawRef?: string | null;
  visibility?: 'teacher' | 'student' | 'anonymous';
}
interface SubmissionFilter {
  lessonId?: string;
  classId?: string;
  studentId?: string;
  kinds?: Array<'assignment' | 'quiz' | 'artifact' | 'participation' | 'custom'>;
  since?: number;
  limit?: number;
}
interface SubmissionAdapterDescriptor {
  id: string;
  owner: string;
  kinds: Array<'assignment' | 'quiz' | 'artifact' | 'participation' | 'custom'>;
  modeIds?: string[];
  label?: string;
}
interface GradeWriteInputView {
  assignmentId: string;
  studentId: string;
  score: number | null;
  status?: string;
  feedback?: string | null;
  source: 'manual' | 'auto' | 'ai' | 'plugin' | 'system';
  reason?: string | null;
  overrideProtected?: boolean;
}
interface SubmissionAdapter {
  readonly descriptor: SubmissionAdapterDescriptor;
  listSubmissions(filter: SubmissionFilter): Promise<NormalizedSubmission[]> | NormalizedSubmission[];
  getRaw?(submissionId: string): Promise<unknown> | unknown;
  toGradeInput?(sub: NormalizedSubmission): GradeWriteInputView | null;
}
interface SubmissionRegistry {
  register(adapter: SubmissionAdapter): { ok: boolean; code?: string; message?: string };
  unregister(id: string, owner: string): boolean;
  clearOwner(owner: string): void;
  list(): ReadonlyArray<SubmissionAdapter>;
}
interface SubmissionAggregator {
  list(
    filter: SubmissionFilter,
    modeId?: string,
  ): Promise<{
    submissions: NormalizedSubmission[];
    errors: Array<{ adapterId: string; message: string }>;
    total: number;
  }>;
  writeGrade(
    adapterId: string,
    submissionId: string,
    filter: SubmissionFilter,
    grade: { score: number; feedback?: string | null; overrideProtected?: boolean; reason?: string | null },
  ): Promise<{ ok: boolean; reason?: string; historyId?: string }>;
}
declare const ISubmissionRegistryToken: Token<SubmissionRegistry>;
declare const ISubmissionAggregatorToken: Token<SubmissionAggregator>;

declare const IStageGuardServiceToken: Token<IStageGuardService>;

interface OutboundFetchRequest {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string | null;
}
interface OutboundFetchResponse {
  ok: boolean;
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: string;
  url: string;
}
interface INetworkProxyService {
  fetch(input: OutboundFetchRequest): Promise<OutboundFetchResponse>;
}
declare const INetworkProxyServiceToken: Token<INetworkProxyService>;

// ── Frontend Whiteboard Registries (V3.5) ────────────────────────────────
// Type-only mirrors of the host runtime registries for third-party plugins.
// Plugins receive registration functions via `ctx.ui.registerFullscreenRenderer`
// / `ctx.ui.registerPropertyEditor` — they do NOT import the host singletons.

declare interface FullscreenRendererProps {
  elementType: string;
  data: Record<string, any>;
  onClose: () => void;
  containerSize: { width: number; height: number };
  lessonId: string;
}

declare type FullscreenRenderer = (props: FullscreenRendererProps) => unknown;

declare interface PropertyEditorProps {
  elementId: string;
  elementType: string;
  data: Record<string, any>;
  updateData: (partial: Record<string, any>) => void;
  lessonId: string;
  onClose: () => void;
}

declare type PropertyEditorComponent = (props: PropertyEditorProps) => unknown;

declare interface CoursewareSourceLoader {
  id: string;
  resolve(
    data: {
      title?: string;
      code?: string;
      coursewareUuid?: string;
      resourceId?: string;
      sourceType?: string;
      sourceId?: string;
    },
    context: { lessonId: string },
  ): string | null;
}

// ── Frontend Lesson Palette Registries (V5.1) ───────────────────────────
declare interface PaletteSelectOption {
  value: string;
  label: string;
}

declare interface PaletteEditField {
  key: string;
  labelZh: string;
  labelEn: string;
  kind: 'input' | 'textarea' | 'options' | 'select';
  placeholderZh?: string;
  placeholderEn?: string;
  options?: PaletteSelectOption[];
  loadOptions?: () => Promise<PaletteSelectOption[]>;
}

declare interface PaletteItemComponentProps {
  elementId: string;
  lessonId: string;
  data: Record<string, any>;
  userRole?: 'teacher' | 'student';
  onElementUpdate?: (elementId: string, data: Record<string, any>) => Promise<void>;
}

declare interface PaletteItemConfig {
  type: string;
  labelZh: string;
  labelEn: string;
  descriptionZh: string;
  descriptionEn: string;
  icon?: any;
  color?: 'slate' | 'blue' | 'violet' | 'amber' | 'rose' | 'emerald' | 'cyan' | 'pink' | 'indigo';
  group?: string;
  defaultData?: Record<string, any>;
  editFields?: PaletteEditField[];
  component?: (props: PaletteItemComponentProps) => unknown;
}

/**
 * 插件声明的教学环节进入条件。
 * 宿主读取 `contributes['segment.gate_type']`，再调用 `commandType` 做只读判定。
 * 不要把判定函数注册进宿主：进程隔离后函数过不了边界。
 */
declare interface SegmentGateTypeContribution {
  id: string;
  labelZh: string;
  labelEn: string;
  /** 已注册的命令。建议同时设置 capabilityRequired: 'segment:gate_eval'，且不要 exposeToAgent。 */
  commandType: string;
  paramsSchema?: Record<string, unknown>;
}

/** Teaching segment type contributed via `ctx.ui.registerSegmentType` (lesson editor timeline). */
declare interface SegmentTypeMeta {
  id: string;
  labelZh: string;
  labelEn: string;
  /** Lucide icon component (or host-resolved icon) */
  icon: any;
  pluginId?: string;
}

declare type FilePurpose = 'courseware' | 'avatar' | 'assignment' | 'lesson-asset' | 'theme' | 'attachment';

declare type FileAccessScope = 'public' | 'authenticated' | 'assignment';

declare interface FileAssetContext {
  purpose: FilePurpose | (string & {});
  accessScope?: FileAccessScope;
  authorId?: string | null;
  courseId?: string | null;
  lessonId?: string | null;
  assignmentId?: string | null;
  classId?: string | null;
  metadata?: Record<string, unknown>;
}

declare interface FileStorageBackendCapabilities {
  supportsRange?: boolean;
  supportsPresignedUrl?: boolean;
  externalBacked?: boolean;
  maxFileSizeBytes?: number;
}

declare interface FileStorageBackend {
  id: string;
  displayName: string;
  description?: string;
  capabilities?: FileStorageBackendCapabilities;
  put(key: string, data: Buffer, meta?: { contentType?: string }): Promise<void>;
  exists(key: string): Promise<boolean>;
  stat(key: string): Promise<{ sizeBytes: number } | null>;
  readStream(
    key: string,
    range?: { start: number; end: number },
  ): NodeJS.ReadableStream | Promise<NodeJS.ReadableStream>;
  delete(key: string): Promise<void>;
  copy?(fromKey: string, toKey: string): Promise<void>;
  getSignedUrl?(
    key: string,
    opts?: { expiresInSec?: number; filename?: string; inline?: boolean; contentType?: string },
  ): Promise<string | null>;
}

declare type FileProcessorStage = 'before-store' | 'after-store' | 'before-serve';

declare interface FileProcessorContext {
  stage: FileProcessorStage;
  assetId?: string;
  storageKey?: string;
  backendId?: string;
  originalName: string;
  mime: string;
  sizeBytes: number;
  sha256?: string;
  buffer?: Buffer;
  context: FileAssetContext;
  metadata: Record<string, unknown>;
  localPath?: string;
}

declare interface FileProcessorResult {
  buffer?: Buffer;
  mime?: string;
  originalName?: string;
  metadataPatch?: Record<string, unknown>;
  headers?: Record<string, string>;
}

declare interface FileProcessor {
  id: string;
  displayName?: string;
  stage: FileProcessorStage;
  priority?: number;
  background?: boolean;
  timeoutMs?: number;
  match?: {
    mimes?: string[];
    purposes?: string[];
    extensions?: string[];
  };
  run(ctx: FileProcessorContext): Promise<FileProcessorResult | void>;
}

declare type FileLayoutTokenResolver = (ctx: FileAssetContext & { originalName: string }) => string | undefined;

declare interface IRegisteredFileBackend {
  owner: string;
  backend: FileStorageBackend;
}

declare interface IRegisteredFileProcessor {
  owner: string;
  processor: FileProcessor;
}

declare interface IFileStorageExtensionRegistry {
  registerBackend(owner: string, backend: FileStorageBackend): void;
  unregisterBackend(owner: string, id: string): boolean;
  getBackend(id: string): FileStorageBackend | undefined;
  listBackends(): IRegisteredFileBackend[];
  registerProcessor(owner: string, processor: FileProcessor): void;
  unregisterProcessor(owner: string, id: string): boolean;
  listProcessors(stage?: FileProcessorStage): IRegisteredFileProcessor[];
  registerLayoutToken(owner: string, tokenName: string, resolver: FileLayoutTokenResolver): void;
  unregisterLayoutToken(owner: string, tokenName: string): boolean;
  getLayoutTokenResolvers(): ReadonlyMap<string, { owner: string; resolver: FileLayoutTokenResolver }>;
  clear(owner?: string): void;
  listOwners(): string[];
}

declare const IFileStorageExtensionRegistryToken: Token<IFileStorageExtensionRegistry>;

export type {
  PluginContext,
  PluginDatabaseAPI,
  PluginInfo,
  Disposable,
  IPluginLogger,
  Manifest,
  PlatformCommand,
  CommandHandler,
  ActionDescriptor,
  ICommandBusService,
  IEventBusService,
  IActionRegistryService,
  ICapabilityService,
  IProcessService,
  IStorageService,
  IAIService,
  AIProviderSummary,
  AIPersonaDefinition,
  SqliteDatabase,
  SqliteStatement,
  PointsDimensionSpec,
  PointLogItem,
  ISemesterGradeService,
  SemesterGradeWriteOptions,
  GradeWriteSummary,
  IPointsDimensionRegistry,
  IPointsLedgerService,
  IClassRosterService,
  RosterClassSummary,
  RosterStudentRef,
  ILessonOutlineService,
  LessonOutline,
  LessonSegmentTitle,
  AssignmentSubmissionView,
  IAssignmentSubmissionService,
  XueanActivityProgressView,
  IXueanActivityProgressService,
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
  ILessonEngineService,
  IClassroomRuntimeService,
  IPresenceEngineService,
  ITeachingCollaborationService,
  ILearningAnalyticsService,
  ReportExportFormat,
  IReportExportRegistry,
  DataSyncKind,
  DataSyncAdapter,
  IDataSyncAdapterRegistry,
  IAICapabilityService,
  ICapabilityRuntimeService,
  ICapabilityGovernanceService,
  IPlatformServiceRegistryService,
  IAICapability,
  CapabilityMetadata,
  IPluginLifecycleManager,
  IPluginCapabilityGateway,
  IExtensionCatalog,
  PluginPackageMetadata,
  IPluginRepositoryAdapter,
  PluginUpdateOptions,
  PluginUpdateResult,
  IPluginDistributionManager,
  CoursewareRuntimeScript,
  IRegisteredCoursewareRuntimeScript,
  ICoursewareRuntimeScriptRegistry,
  ICoursewareAdapterRegistry,
  IRegisteredCoursewareAdapter,
  CoursewareAdapterContribution,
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
  IRewardCatalogReader,
  ICreditRedemptionService,
  NormalizedSubmission,
  SubmissionFilter,
  SubmissionAdapterDescriptor,
  GradeWriteInputView,
  SubmissionAdapter,
  SubmissionRegistry,
  SubmissionAggregator,
  StageGuardContext,
  StageGuard,
  IAssessmentQuestionTypeSummary,
  IAssessmentGraderRegistry,
  IStageGuardService,
  IntegrationHealthStatus,
  IntegrationDescriptor,
  ActivityCategory,
  ActivityRole,
  ActivityDevice,
  ActivityLifecycleState,
  ActivityClassroomContext,
  ActivityContext,
  ActivityProviderDescriptor,
  ActivityProvider,
  ActivityEventName,
  BaseActivityProviderOptions,
  StartActivityResult,
  ActivityRegistry,
  PluginHost,
  FullscreenRendererProps,
  FullscreenRenderer,
  PropertyEditorProps,
  PropertyEditorComponent,
  CoursewareSourceLoader,
  PaletteSelectOption,
  PaletteEditField,
  PaletteItemComponentProps,
  PaletteItemConfig,
  SegmentTypeMeta,
  SegmentGateTypeContribution,
  PluginApiRequest,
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
  PluginApiResponse,
  PluginApiHandler,
  PluginStreamResponse,
  PluginStreamHandler,
  IPluginHttpRouter,
  AuthBridgeUser,
  IAuthSessionBridgeService,
  INetworkProxyService,
  // 宿主内部类：只有类型，没有运行时值（3.7.2）。宿主侧请从
  // packages/core/plugin-host/*.js 导入。
  PluginRuntimeComposition,
};

// ⚠️ PluginRuntimeComposition **不在下面这个值块里**（3.7.2 起）：
// 它是宿主内部类，只以类型对外（见 generate-dts.mjs 的 FORCED_TYPE_ONLY）。
// 放进值块会让消费者 `new PluginRuntimeComposition(...)` 编译通过、运行期 undefined，
// 比直接报 TS1362 更难查。
export {
  PluginHttpRouter,
  Token,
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
  IClassRosterServiceToken,
  ILessonOutlineServiceToken,
  IAssignmentSubmissionServiceToken,
  IXueanActivityProgressServiceToken,
  IProgressReadServiceToken,
  IReportExportRegistryToken,
  IDataSyncAdapterRegistryToken,
  ILessonReportServiceToken,
  IClassroomSelfMessageServiceToken,
  ILessonEngineServiceToken,
  IClassroomRuntimeServiceToken,
  IPresenceEngineServiceToken,
  ITeachingCollaborationServiceToken,
  ILearningAnalyticsServiceToken,
  IAICapabilityServiceToken,
  ICapabilityRuntimeServiceToken,
  IPlatformServiceRegistryToken,
  ICapabilityRegistryToken,
  IPluginLifecycleManagerToken,
  IExtensionCatalogToken,
  IPluginDistributionManagerToken,
  ICoursewareRuntimeScriptRegistryToken,
  ICoursewareAdapterRegistryToken,
  IClassroomLifecycleServiceToken,
  IClassroomActivityCatalogToken,
  IInteractionRuntimeServiceToken,
  IClassroomCountdownServiceToken,
  IAssessmentGraderRegistryToken,
  IAssessmentReadServiceToken,
  IClassroomMessageServiceToken,
  ICreditAwardServiceToken,
  IRewardCatalogServiceToken,
  ICreditRedemptionServiceToken,
  ISubmissionRegistryToken,
  ISubmissionAggregatorToken,
  IStageGuardServiceToken,
  IActivityRegistryToken,
  IAuthSessionBridgeToken,
  INetworkProxyServiceToken,
  IFileStorageExtensionRegistryToken,
  // Activity Ecosystem —— 运行时值。index.ts 以具名 value 再导出，,
  // 必须在 d.ts 里同步声明，否则插件 import 即 TS2305 / TS2724。,
  ACTIVITY_EVENTS,
  BaseActivityProvider,
  defineActivityProvider,
  PluginState,
  CapabilityRegistry,
};

declare const IActivityRegistryToken: Token<ActivityRegistry>;
declare const IAuthSessionBridgeToken: Token<IAuthSessionBridgeService>;

interface AuthBridgeUser {
  userId: string;
  username: string;
  role: 'administrator' | 'teacher' | 'student';
  name?: string;
  email?: string;
  avatar?: string | null;
  classId?: string;
}

interface IAuthSessionBridgeService {
  createSession(user: AuthBridgeUser): Promise<{ token: string; maxAge: number }>;
}
