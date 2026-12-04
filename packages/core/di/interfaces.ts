/**
 * IService interfaces and Token instances — centralized service contract definitions.
 *
 * This file defines the type-safe service interfaces (IService) and corresponding
 * Token instances for all 7 core subsystems. Plugin developers import from a single
 * entry point to get both the interface type and the DI Token.
 *
 * ## Design decisions
 *
 * - **All methods return Promise<T>** (D-10): Even currently-synchronous operations
 *   are wrapped in async signatures so the interface stays consistent across local
 *   and remote (Worker Thread) implementations in future phases (D-17).
 * - **No dispose/cleanup lifecycle** (D-05): IService interfaces are pure capability
 *   contracts; lifecycle management belongs to the DI container layer.
 * - **Return types tightened** (D-11): `any` narrowed to `unknown` or concrete types
 *   (e.g. `getAgentTools(): Promise<unknown[]>` instead of `Promise<any[]>`).
 *   Payload/params retain `unknown` where the caller defines the shape.
 * - **Token naming format `IServiceNameToken`** (D-13): Identifier `@openlearn/core:IServiceName`,
 *   validated at construction time by Token's TOKEN_NAME_RE regex.
 *
 * ## Usage
 *
 * ```ts
 * import { ICommandBusService, ICommandBusServiceToken } from './interfaces.js';
 * // In a plugin's activate(ctx):
 * const cmdBus = await ctx.resolve(ICommandBusServiceToken);
 * await cmdBus.execute(...);
 * ```
 */

import { Token } from './token.js';
import type { SubmissionRegistry, SubmissionAggregator } from '../submission-adapter/registry.js';
import type { CoursewareProtocol } from '../../courseware-adapters/types.js';
import type { PlatformCommand, CommandHandler, CommandMetadata } from '../command-bus/index.js';
import type { PlatformEvent, EventSubscriber } from '../event-bus/index.js';
import type { ActionDescriptor } from '../registry/index.js';
import type { ProcessHandler } from '../process-manager/index.js';
import type { GradeWriteResult } from '../db/assignment-grade-writer.js';
import type {
  CustomIndicatorDefinition,
  CustomInsightRule,
  CustomMetricDefinition,
} from '../analytics-engine/types.js';

export type { CommandHandler, CommandMetadata } from '../command-bus/index.js';
export type { EventSubscriber } from '../event-bus/index.js';

// ── 1. ICommandBusService ─────────────────────────────────────────────────

export interface ICommandBusService {
  /**
   * Execute a command through the full interceptor pipeline.
   * Corresponds to CommandBus.execute().
   */
  execute<T extends PlatformCommand>(command: T): Promise<unknown>;

  /**
   * Register a handler for a command type.
   * Corresponds to CommandBus.registerHandler() — made async for cross-runtime compatibility.
   */
  registerHandler(commandType: string, handler: CommandHandler): void | Promise<void>;

  /**
   * Unregister a handler for a command type.
   * Corresponds to CommandBus.unregisterHandler() — made async for cross-runtime compatibility.
   */
  unregisterHandler(commandType: string): void | Promise<void>;

  /**
   * Create a command envelope with metadata.
   * Corresponds to CommandBus.createCommand() — made async for cross-runtime compatibility.
   */
  createCommand<T>(
    type: string,
    payload: T,
    actorId: string,
    metadata?: CommandMetadata,
  ): PlatformCommand<T> | Promise<PlatformCommand<T>>;

  /**
   * Set a command interceptor (capability check, high-risk approval, etc.).
   * Corresponds to CommandBus.setInterceptor() — made async for cross-runtime compatibility.
   */
  setInterceptor(interceptor: (command: PlatformCommand) => Promise<void>): void | Promise<void>;
}

// ── 2. IEventBusService ───────────────────────────────────────────────────

export interface IEventBusService {
  /**
   * Publish an event to all matching subscribers (including wildcard `*`).
   * Corresponds to EventBus.publish() — already async, kept async.
   */
  publish(event: PlatformEvent): Promise<void>;

  /**
   * Subscribe to events of a given type.
   * Corresponds to EventBus.subscribe() — made async for cross-runtime compatibility.
   */
  subscribe(eventType: string, subscriber: EventSubscriber): EventSubscriber | void | Promise<void>;

  /**
   * Unsubscribe from events of a given type.
   * Corresponds to EventBus.unsubscribe() — made async for cross-runtime compatibility.
   */
  unsubscribe(eventType: string, subscriber: EventSubscriber): void | Promise<void>;
}

// ── 3. IActionRegistryService ─────────────────────────────────────────────

export interface IActionRegistryService {
  /**
   * Register an action descriptor (tool) discoverable by the AI Agent.
   * Corresponds to ActionRegistry.register() — made async for cross-runtime compatibility.
   */
  register(descriptor: ActionDescriptor): void | Promise<void>;

  /**
   * Unregister an action by its id.
   * Corresponds to ActionRegistry.unregister() — made async for cross-runtime compatibility.
   */
  unregister(id: string): void | Promise<void>;

  /**
   * Get all registered action descriptors.
   * Corresponds to ActionRegistry.getAllActions() — made async for cross-runtime compatibility.
   */
  getAllActions(): ActionDescriptor[] | Promise<ActionDescriptor[]>;

  /**
   * Get tools formatted for @google/genai functionDeclarations.
   * Corresponds to ActionRegistry.getAgentTools() — made async for cross-runtime compatibility.
   * Return type tightened from `any[]` to `unknown[]` per D-11.
   */
  getAgentTools(): unknown[] | Promise<unknown[]>;

  /**
   * Find an action descriptor by its tool name (sanitized command type).
   * Corresponds to ActionRegistry.getActionByToolName() — made async for cross-runtime compatibility.
   */
  getActionByToolName(toolName: string): ActionDescriptor | undefined | Promise<ActionDescriptor | undefined>;

  /**
   * Find an action descriptor by its exact command type string.
   * Corresponds to ActionRegistry.getActionByCommandType() — made async for cross-runtime compatibility.
   */
  getActionByCommandType(commandType: string): ActionDescriptor | undefined | Promise<ActionDescriptor | undefined>;

  /**
   * 已登记描述符覆盖的 commandType（去重）。
   * 供插件自检「注册了 handler 但忘了登记描述符」（Issue #369）。
   */
  listRegisteredCommandTypes?(): string[] | Promise<string[]>;

  /**
   * 给定命令类型里**没有** ActionDescriptor 的那些 —— 命令总线 default-deny 会以 403 拒绝。
   * 插件 smoke test 可直接断言返回空数组。
   */
  listMissingDescriptors?(commandTypes: Iterable<string>): string[] | Promise<string[]>;
}

// ── 4. ICapabilityService ─────────────────────────────────────────────────

export interface ICapabilityService {
  /**
   * Grant a capability to an actor.
   * Corresponds to CapabilityGuard.grant() — made async for cross-runtime compatibility.
   */
  grant(actorId: string, cap: string): void | Promise<void>;

  /**
   * Revoke all capabilities from an actor.
   * Corresponds to CapabilityGuard.revokeAll() — made async for cross-runtime compatibility.
   */
  revokeAll(actorId: string): void | Promise<void>;

  /**
   * Check whether an actor has a required capability (supports wildcard matching).
   * Corresponds to CapabilityGuard.check() — made async for cross-runtime compatibility.
   */
  check(actorId: string, requiredCap: string): boolean | Promise<boolean>;
}

// ── 5. IProcessService ────────────────────────────────────────────────────

export interface IProcessService {
  /**
   * 查询进程归属（B-5）。
   *
   * 存在的理由：`processId` 经**全局事件总线** `process.spawned` 广播，
   * 任何插件订阅即可拿到他人进程 id；而 `kill()` 在修复前只按 id UPDATE、
   * 无归属校验。判定归属需要这层查询。
   *
   * 可选：mock 实现或旧部署可缺省，缺省时归属校验退化为「不拦截」。
   */
  getProcessOwner?(processId: string): string | undefined;

  /**
   * 声明调用方对 ProcessManager 的所有权（B-5）。
   *
   * spawn / registerInterval 会把 owner 写入 `processes.plugin_id`（内存另有副本），
   * 供 kill() 的归属校验使用。因 spawn 的签名不能加参数，故用同步注入而非逐次传参。
   * 必须在插件激活、构建上下文**之前**调用。
   */
  setPluginOwner?(pluginId: string): void;

  /**
   * Spawn a new background process.
   * Corresponds to ProcessManager.spawn() — made async for cross-runtime compatibility.
   * Payload tightened from `any` to `unknown` per D-11.
   *
   * @param ownerHint 显式归属（B-5）。`wrapProcessManager` 的 per-plugin 包装层
   *   传入调用方插件 id —— `setPluginOwner` 的 `currentOwner` 是**全局单值**，
   *   只保证「激活期内 spawn」归属正确；插件运行期（HTTP handler / 定时器回调）
   *   spawn 的任务会错记到「最后激活的插件」名下。ownerHint 让 per-plugin 包装层
   *   显式携带归属，把归属精度从「激活期」扩展到整个插件生命周期。
   *   缺省回落 currentOwner（旧调用方行为不变）。
   */
  spawn(name: string, taskType: string, payload: unknown, ownerHint?: string): string | Promise<string>;

  /**
   * Kill a running process by its id.
   * Corresponds to ProcessManager.kill() — made async for cross-runtime compatibility.
   */
  kill(processId: string): void | Promise<void>;

  /**
   * Register a handler for a task type.
   * Corresponds to ProcessManager.registerHandler() — made async for cross-runtime compatibility.
   */
  registerHandler(taskType: string, handler: ProcessHandler): void | Promise<void>;

  /**
   * Unregister a handler for a task type.
   * Corresponds to ProcessManager.unregisterHandler() — made async for cross-runtime compatibility.
   */
  unregisterHandler(taskType: string): void | Promise<void>;

  /**
   * Register a recurring interval process.
   * Corresponds to ProcessManager.registerInterval() — made async for cross-runtime compatibility.
   *
   * @param ownerHint 同 spawn —— per-plugin 包装层显式携带归属（B-5）。
   */
  registerInterval(
    name: string,
    intervalMs: number,
    tickFn: (log: (msg: string) => void) => void,
    ownerHint?: string,
  ): string | Promise<string>;

  /**
   * Restore running processes from DB after server restart.
   * Corresponds to ProcessManager.restore() — made async for cross-runtime compatibility.
   */
  restore(): void | Promise<void>;
}

// ── 6. IStorageService ────────────────────────────────────────────────────

/**
 * Kernel-level persistent key-value storage.
 *
 * Based on the wrappedStorage API from PluginRuntime (D-12).
 * Uses SQLite `plugin_storage` table with `'__kernel__'` namespace;
 * per-plugin isolation is enforced by the PluginRuntime wrapper layer.
 */
export interface IStorageService {
  /** Get a value by key. Returns `null` if the key does not exist. */
  get(key: string): Promise<unknown>;

  /** Set a value by key. Overwrites existing values. */
  set(key: string, value: unknown): Promise<void>;

  /** Delete a value by key. No-op if the key does not exist. */
  delete(key: string): Promise<void>;
}

// ── 7. IAIService ─────────────────────────────────────────────────────────

/**
 * 插件可见的 AI 提供商元数据（Issue #561）。
 *
 * 字段与 `GET /api/ai-providers` 的列表项一致，但**永不包含** `api_key`
 * （包括掩码后的密钥片段）。`is_shared` 与该 HTTP 接口一样是布尔值。
 * 这不是 `ActivityRegistry.listProviders()`（活动生态注册表）。
 */
export interface AIProviderSummary {
  id: string;
  name: string;
  api_url: string;
  model_name: string;
  owner_id: string | null;
  /** 平台共享，或没有 owner 的预设行（与 `resolveAccessibleAiProvider` 的可用判定一致）。 */
  is_shared: boolean;
  created_at: number;
  updated_at: number;
}

/**
 * Kernel-level AI text generation.
 *
 * Based on the wrappedAI.generateText API from PluginRuntime (D-12).
 * Delegates to the active third-party AI provider configured in the database.
 */
export interface IAIService {
  /**
   * Generate text via the configured OpenAI-compatible AI provider.
   *
   * @param prompt - The user message / prompt text.
   * @param options - Optional system instruction and temperature.
   * @returns The trimmed response text.
   */
  generateText(prompt: string, options?: { systemInstruction?: string; temperature?: number }): Promise<string>;

  /**
   * 枚举当前调用方可用的 AI 提供商元数据。
   *
   * 可选成员：旧插件与旧 mock 不必实现。返回值不含凭据。
   * 需 manifest 声明 `ai:invoke`（与 `generateText` 同级）。无参数；
   * 插件不能传入 userId，可见范围只由宿主绑定的当前登录用户决定。
   */
  listProviders?(): Promise<AIProviderSummary[]>;

  /**
   * 注册插件 AI 上下文切片提供者（P2: ai.context.provider）。
   * fn 为服务端闭包（Inline 插件直接传函数），Agent 对话时按 lessonId 调用。
   * 仅 Inline 插件可用（Worker 序列化边界无法传递函数）。
   */
  registerAIContextProvider?(id: string, fn: (lessonId: string | null) => string | null): void;
  unregisterAIContextProvider?(id: string): void;

  /**
   * P2: ai.agent.persona —— 注册 AI Agent 角色模板（教师聊天面板可选择）。
   * persona 为可序列化静态模板，Inline / Worker 插件均可注册；宿主内置角色亦可被同名覆盖。
   */
  registerAIPersona?(persona: AIPersonaDefinition): void;
  /** 列出全部角色模板（builtin + plugin）。 */
  listAIPersonas?(): AIPersonaDefinition[];
  /** 注销插件注册的角色（builtin 不可注销；仅注册者可注销自身模板）。 */
  unregisterAIPersona?(id: string): void;
}

export type AIPersonaRole = 'administrator' | 'teacher' | 'student';

export interface AIPersonaToolPolicy {
  allow?: string[];
  deny?: string[];
}

/** P2: ai.agent.persona —— 角色模板定义（可序列化，跨 Worker 边界安全）。 */
export interface AIPersonaDefinition {
  id: string;
  nameZh: string;
  nameEn: string;
  instructionZh: string;
  instructionEn: string;
  icon?: string;
  /** 'overlay' 在宿主基础系统提示上追加；'replace' 替换角色人格（配合 basePolicy 决定是否保留内置基础指令）。 */
  mode?: 'overlay' | 'replace';
  /** replace 时是否继承或丢弃内置基础指令（overlay 默认 'inherit'，replace 默认 'drop'）。 */
  basePolicy?: 'inherit' | 'drop';
  /** 允许看到并使用此 Persona 的用户角色；未指定时默认对所有已认证角色可见。 */
  visibility?: AIPersonaRole[];
  /** 指定哪些角色在未显式选择 Persona 时默认启用此 Persona。 */
  defaultForRole?: AIPersonaRole[];
  /** 相对于 ActionRegistry / 技能导出工具集的放行或拒绝清单（只可收窄，不可扩大权限）。 */
  toolPolicy?: AIPersonaToolPolicy;
  /** Agent 工具推理最大循环轮次（默认 5）。 */
  maxTurns?: number;
}

// ── Token instances (D-13) ────────────────────────────────────────────────

/**
 * Token for ICommandBusService.
 * Identifier: @openlearn/core:ICommandBusService
 */
export const ICommandBusServiceToken = new Token<ICommandBusService>('@openlearn/core:ICommandBusService');

/**
 * Token for IEventBusService.
 * Identifier: @openlearn/core:IEventBusService
 */
export const IEventBusServiceToken = new Token<IEventBusService>('@openlearn/core:IEventBusService');

/**
 * Token for IActionRegistryService.
 * Identifier: @openlearn/core:IActionRegistryService
 */
export const IActionRegistryServiceToken = new Token<IActionRegistryService>('@openlearn/core:IActionRegistryService');

/**
 * Token for ICapabilityService.
 * Identifier: @openlearn/core:ICapabilityService
 * Capability ID: cap_plugin_management
 */
export const ICapabilityServiceToken = new Token<ICapabilityService>('@openlearn/core:ICapabilityService');

/**
 * Token for IProcessService.
 * Identifier: @openlearn/core:IProcessService
 */
export const IProcessServiceToken = new Token<IProcessService>('@openlearn/core:IProcessService');

/**
 * Token for IStorageService.
 * Identifier: @openlearn/core:IStorageService
 */
export const IStorageServiceToken = new Token<IStorageService>('@openlearn/core:IStorageService');

/**
 * Token for IAIService.
 * Identifier: @openlearn/core:IAIService
 */
export const IAIServiceToken = new Token<IAIService>('@openlearn/core:IAIService');

// Self-contained SQLite surface so consumers (plugins) get a concrete type
// without needing `better-sqlite3` type declarations reachable in their package.
export interface SqliteStatement {
  run(...params: unknown[]): unknown;
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
  iterate(...params: unknown[]): IterableIterator<unknown>;
}
export interface SqliteDatabase {
  prepare(sql: string): SqliteStatement;
  // `any` (not `T`) because the real better-sqlite3 `Database.transaction`
  // returns a `Transaction<T>` wrapper; this keeps real `Database` assignable.
  transaction<T extends (...args: unknown[]) => unknown>(fn: T): any;
  exec(sql: string): unknown;
  pragma(source: string, options?: unknown): unknown;
  close(): void;
}

/**
 * Token for Database.
 * Identifier: @openlearn/core:IDatabase
 */
export const IDatabaseToken = new Token<SqliteDatabase>('@openlearn/core:IDatabase');

import type { PluginHost } from '../plugin-host/index.js';
import type { PluginRuntimeComposition } from '../plugin-host/plugin-runtime-composition.js';
import type { PluginDistributionManager } from '../plugin-host/plugin-distribution-manager.js';
import type { PluginCapabilityGateway } from '../plugin-host/plugin-capability-gateway.js';
import type { ExtensionCatalog } from '../plugin-host/extension-catalog.js';
import type { PluginLifecycleManager } from '../plugin-host/plugin-lifecycle-manager.js';
import type { CapabilityRegistry } from '../ai-capability/registry/capability-registry.js';

/**
 * Token for PluginHost.
 * Identifier: @openlearn/core:IPluginHost
 */
export const IPluginHostToken = new Token<PluginHost>('@openlearn/core:IPluginHost');

/**
 * Token for Unified Plugin Lifecycle Manager (P7-A2 Stage 3).
 * Identifier: @openlearn/core:IPluginLifecycleManager
 */
export const IPluginLifecycleManagerToken = new Token<PluginLifecycleManager>(
  '@openlearn/core:IPluginLifecycleManager',
);

/**
 * Token for Unified Plugin Distribution Manager (P7-A2 Stage 3).
 * Identifier: @openlearn/core:IPluginDistributionManager
 */
export const IPluginDistributionManagerToken = new Token<PluginDistributionManager>(
  '@openlearn/core:IPluginDistributionManager',
);

/**
 * Token for Plugin Runtime Composition (P7-A2 Stage 3).
 * Identifier: @openlearn/core:IPluginRuntimeComposition
 */
export const IPluginRuntimeCompositionToken = new Token<PluginRuntimeComposition>(
  '@openlearn/core:IPluginRuntimeComposition',
);

/**
 * Token for the read-only Extension Catalog.
 * Identifier: @openlearn/core:IExtensionCatalog
 */
export const IExtensionCatalogToken = new Token<ExtensionCatalog>('@openlearn/core:IExtensionCatalog');

/**
 * Token for Plugin Capability Gateway (P7-A2 Stage 3).
 * Identifier: @openlearn/core:IPluginCapabilityGateway
 */
export const IPluginCapabilityGatewayToken = new Token<PluginCapabilityGateway>(
  '@openlearn/core:IPluginCapabilityGateway',
);

/**
 * Token for Capability Registry (P7-A2 Stage 3).
 * Identifier: @openlearn/core:ICapabilityRegistry
 */
export const ICapabilityRegistryToken = new Token<CapabilityRegistry>('@openlearn/core:ICapabilityRegistry');

/**
 * 用户会话桥接数据传输对象
 */
export interface AuthBridgeUser {
  userId: string;
  username: string;
  role: 'administrator' | 'teacher' | 'student';
  name?: string;
  email?: string;
  avatar?: string | null;
  classId?: string;
}

/**
 * 平台统一安全会话桥接服务接口
 */
export interface IAuthSessionBridgeService {
  createSession(user: AuthBridgeUser): Promise<{ token: string; maxAge: number }>;
}

/**
 * Token for Auth Session Bridge Service (LTI 1.3 / SSO).
 * Identifier: @openlearn/core:IAuthSessionBridgeService
 */
export const IAuthSessionBridgeToken = new Token<IAuthSessionBridgeService>(
  '@openlearn/core:IAuthSessionBridgeService',
  '1.0.0',
);

/**
 * Interface for SemesterGradeService.
 * Handles syncing final calculated regular scores into the host's semester grades system.
 */
export interface SemesterGradeWriteOptions {
  /** 操作者（`user:<id>:<role>` 或 system），写入成绩历史 */
  actorId?: string | null;
  actorRole?: string | null;
  /** 成绩来源，默认 'plugin'（插件确认的平时成绩） */
  source?: 'manual' | 'plugin' | 'ai' | 'system';
  /**
   * 是否允许覆盖教师手动分/缺考标记。
   * 默认 false：插件同步不得静默冲掉教师在学期成绩页的改判。
   */
  overrideProtected?: boolean;
}

export interface ISemesterGradeService {
  /**
   * Sync calculated regular score to host database structures.
   * Internal implementation handles mapping lessonId -> classId, ensuring the
   * representative assignment exists, and inserting/updating assignment_submissions.
   *
   * 返回值描述本次写入结果（被手动分/缺考保护拒绝时 ok=false），调用方据此决定
   * 是否提示教师；为兼容旧调用方，返回值可忽略。
   */
  saveSemesterGrade(
    lessonId: string,
    studentId: string,
    grade: number,
    options?: SemesterGradeWriteOptions,
  ): Promise<GradeWriteResult | void>;
}

/**
 * Token for ISemesterGradeService.
 * Identifier: @openlearn/core:ISemesterGradeService
 */
export const ISemesterGradeServiceToken = new Token<ISemesterGradeService>('@openlearn/core:ISemesterGradeService');

/**
 * Specification for a Student Learning Points Dimension.
 */
export interface PointsDimensionSpec {
  id: string; // e.g. 'attendance', 'assignment', 'interactive_quiz', 'ai_practice'
  name: string; // e.g. '课堂互动打卡', 'AI练习积分'
  category: 'builtin' | 'plugin';
  defaultWeight: number; // e.g. 0.15 (15%)
  maxScore?: number; // e.g. 100
  description?: string;
  pluginId?: string;
}

/**
 * Interface for PointsDimensionRegistry.
 */
export interface IPointsDimensionRegistry {
  registerDimension(spec: PointsDimensionSpec): void;
  /**
   * 注销一个维度（审计 D-1）。
   *
   * 此前注册表只有增/查，插件停用后其维度永久留存 ——
   * `server/routes/grading.ts` 的 `listDimensions()` 会把已停用插件的维度
   * 一并计入学生档案雷达。**内置维度受保护，不可被插件注销**。
   */
  unregisterDimension(id: string): boolean;
  getDimension(id: string): PointsDimensionSpec | undefined;
  listDimensions(): PointsDimensionSpec[];
}

export const IPointsDimensionRegistryToken = new Token<IPointsDimensionRegistry>(
  '@openlearn/core:IPointsDimensionRegistry',
);

/**
 * Point Audit Log Item
 */
export interface PointLogItem {
  id: string;
  studentId: string;
  classId: string;
  dimensionId: string;
  pluginId?: string | null;
  deltaPoints: number;
  reason: string;
  createdAt: number;
}

/**
 * Interface for PointsLedgerService.
 */
export interface IPointsLedgerService {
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

export const IPointsLedgerServiceToken = new Token<IPointsLedgerService>('@openlearn/core:IPointsLedgerService');

/**
 * 班级摘要（受管名册，Issue #366）。刻意只含插件真正需要的字段。
 */
export interface RosterClassSummary {
  id: string;
  name: string;
  studentCount: number;
}

/**
 * 学生引用（受管名册）。**不含** email / private_notes / password ——
 * 插件没有理由拿到这些字段，直查 students 表也正因如此被 sql-guard 禁止。
 */
export interface RosterStudentRef {
  id: string;
  name: string;
  studentNumber: string | null;
}

/**
 * 受管名册读取服务（Issue #366）。
 *
 * 为什么需要：`classes` / `students` / `class_students` 在 sql-guard 的
 * `FORBIDDEN_CORE_TABLES` 里，插件不许直查，但此前又没有任何替代读取接口 ——
 * 「不许走这条路，也没给桥」。本服务就是那座桥：只暴露 id / 姓名 / 学号 / 班级规模。
 *
 * 门禁：调用方 manifest 必须声明 `management:read`（教师角色默认具备）；
 * 拒绝时抛 `PluginCapabilityDeniedError`，与 pointsLedger 同口径。
 */
export interface IClassRosterService {
  listClasses(): Promise<RosterClassSummary[]>;
  listClassStudents(classId: string): Promise<RosterStudentRef[]>;
  getStudent(studentId: string): Promise<RosterStudentRef | null>;
}

export const IClassRosterServiceToken = new Token<IClassRosterService>('@openlearn/core:IClassRosterService');

/**
 * 时间线环节标题。只含 id / title，不含 notes、元素或其它课节字段。
 */
export interface LessonSegmentTitle {
  id: string;
  title: string;
}

/**
 * 课节标题只读视图（`lessons.title` + `lessons.timeline` 的环节标题）。
 * 不含 content、creator_id 或其它列。
 */
export interface LessonOutline {
  id: string;
  title: string;
  segments: LessonSegmentTitle[];
}

/**
 * 课节标题只读服务。
 *
 * `lessons` 在 sql-guard 的禁读表里，进程插件不能直查。本服务按 lessonId
 * 返回标题与时间线环节标题。门禁：manifest 声明 `lesson:read`，并且当前调用
 * 必须带有宿主绑定的登录用户；可见性与 `GET /api/lessons/:id` 的 `canSeeLesson` 相同。
 * 课节不存在返回 null；用户看不见则拒绝。插件不能传入 viewer。
 */
export interface ILessonOutlineService {
  getOutline(lessonId: string): Promise<LessonOutline | null>;
}

export const ILessonOutlineServiceToken = new Token<ILessonOutlineService>('@openlearn/core:ILessonOutlineService');

// ── ClassroomFlowServer：统一学分发放 / 目录 / 兑换服务（Q8/Q7/Q6）─────────
// 结构接口在此声明以避免 interfaces → service → interfaces 循环依赖；
// 具体实现见 credit-award-service.ts / reward-catalog-service.ts / credit-redemption-service.ts。

/** 统一学分发放结果（与 CreditAwardService 的 AwardResult 同形） */
export interface CreditAwardResult {
  ok: boolean;
  code?: string;
  message?: string;
  pointLogId?: string;
  awardId?: string;
  deltaPoints?: number;
  balanceAfter?: number;
  idempotentHit?: boolean;
}
export interface CreditAwardInput {
  studentId: string;
  classId: string;
  dimensionId: string;
  deltaPoints: number;
  source: string;
  idempotencyKey: string;
  reason: string;
  actorId?: string | null;
}
export interface ICreditAwardService {
  award(input: CreditAwardInput): CreditAwardResult;
}
export const ICreditAwardServiceToken = new Token<ICreditAwardService>('@openlearn/core:ICreditAwardService');

/** 奖励目录读取端口（供门面/其它服务消费；完整 CRUD 见 RewardCatalogService 类） */
export interface IRewardCatalogReader {
  getById(id: string): unknown;
  listAvailable(now?: number): unknown[];
}
export const IRewardCatalogServiceToken = new Token<IRewardCatalogReader>('@openlearn/core:IRewardCatalogService');

/** 学分兑换端口 */
export interface RedeemInput {
  studentId: string;
  classId: string;
  rewardId: string;
  costPoints?: number;
  idempotencyKey: string;
  actorId?: string | null;
  role?: string | null;
  reason?: string | null;
  dimensionId?: string;
}
export interface RedeemResultView {
  ok: boolean;
  code?: string;
  message?: string;
  redemptionId?: string;
  pointLogId?: string;
  balanceBefore?: number;
  balanceAfter?: number;
  costPoints?: number;
  idempotentHit?: boolean;
}
export interface ICreditRedemptionService {
  redeem(input: RedeemInput): RedeemResultView;
  getBalance(studentId: string, classId: string, dimensionId?: string): number;
}
export const ICreditRedemptionServiceToken = new Token<ICreditRedemptionService>(
  '@openlearn/core:ICreditRedemptionService',
);

/** 通讯协议可靠投递服务（ClassroomMessageService 的结构端口） */
export interface IClassroomMessageService {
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
    staffView?: boolean;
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
  /** 补投分页：返回逐条消息、扫描游标与是否还有下一批 */
  replayPage(query: {
    lessonId?: string | null;
    classId?: string | null;
    sinceSeq: number;
    viewerId: string;
    staffView?: boolean;
    limit?: number;
  }): {
    messages: Array<{
      seq: number;
      id: string;
      channel: string;
      msgType: string;
      correlationId: string | null;
      payload: unknown;
      status: string;
      createdAt: number;
    }>;
    cursor: number;
    hasMore: boolean;
  };
  /** 注册 channel（owner 由宿主按 pluginId 注入，插件不可自报） */
  registerChannel(desc: {
    name: string;
    shared?: boolean;
    rolesAllowed?: string[];
    requiredPayloadFields?: string[];
  }): { ok: boolean; code?: string; message?: string };
  listChannels(): ReadonlyArray<{ name: string; owner: string; shared?: boolean }>;
}
export const IClassroomMessageServiceToken = new Token<IClassroomMessageService>(
  '@openlearn/core:IClassroomMessageService',
);

// ── P0 第三方插件安全扩展（作业提交 / 学案进度 / 课后报告 / 学生自发消息）──

/**
 * 单条传统作业提交的只读视图。
 *
 * `assignment_submissions` 在 sql-guard 的禁读表里，插件不能直查；本服务是宿主侧
 * 的替代通道。返回体只含提交本身的字段，不含学生姓名 / 联系方式等名册信息。
 */
export interface AssignmentSubmissionView {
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
 * 作业提交只读服务（P0）。
 *
 * 数据来源同时覆盖传统作业（`assignments` / `assignment_submissions`）与作业中心
 * （`plugin_assignments` / `plugin_submissions` / `plugin_submission_versions`）。
 * 身份由宿主从当前会话派生，插件不能自报 viewer / studentId：
 * - `getMySubmission` 只返回调用者本人的提交；
 * - `getSubmissionForViewer` 按角色裁剪（学生仅本人；教师仅自己班级；管理员不限）；
 * - `canShareSubmission` 复用同一套可见性判定，仅当提交存在且内容非空时返回 true。
 *
 * 门禁：manifest 声明 `assignment:read`（学生与教师角色默认具备）。
 */
export interface IAssignmentSubmissionService {
  getMySubmission(assignmentId: string): Promise<AssignmentSubmissionView | null>;
  getSubmissionForViewer(assignmentId: string, studentId: string): Promise<AssignmentSubmissionView | null>;
  canShareSubmission(assignmentId: string, studentId: string): Promise<boolean>;
}

export const IAssignmentSubmissionServiceToken = new Token<IAssignmentSubmissionService>(
  '@openlearn/core:IAssignmentSubmissionService',
);

/** 学案活动进度只读视图。`submission` 为解析后的学生提交内容。 */
export interface XueanActivityProgressView {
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

/**
 * 学案活动进度只读服务（P0）。
 *
 * `activity_progress` 属于学案运行数据，第三方插件没有写入口；本服务只让当前登录
 * 学生读取**自己**的进度与提交。课节可见性与 `canSeeLesson` 同口径。
 * 门禁：manifest 声明 `lesson:read`。
 */
export interface IXueanActivityProgressService {
  getMyActivityProgress(activityId: string): Promise<XueanActivityProgressView | null>;
  listMyActivityProgress(lessonId: string): Promise<XueanActivityProgressView[]>;
}

export const IXueanActivityProgressServiceToken = new Token<IXueanActivityProgressService>(
  '@openlearn/core:IXueanActivityProgressService',
);

/** 课节级进度只读视图（教师/管理员视角，逐生一行）。 */
export interface LessonProgressView {
  studentId: string;
  lessonId: string;
  /** 学生自报展示值 */
  progressPercent: number;
  completed: boolean;
  /** 是否为教师验证值 */
  verified: boolean;
  verifiedProgressPercent: number | null;
  lastActivityAt: number | null;
  /** 行版本号：插件据此做 `sinceRevision` 增量对账 */
  revision: number;
}

/** 学案活动进度只读视图（教师/管理员视角，逐生一行）。 */
export interface ActivityProgressView {
  /** `xuean:<activityId>`，与 activity-contract 的命名空间一致 */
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

/**
 * attempt 聚合只读视图（P5，逐生一行）。
 *
 * 契约 §5.4 的「聚合量 + 最新一次」：不返回 `state_json` / 答题正文，
 * 需要内容请走 `courseware_attempt` 的既有成绩入口。
 *
 * **口径：`learning_surface_attempts` 为权威，`courseware_attempt` 只补 legacy。**
 * 已用 `courseware_attempt_id`（迁移 085）关联到 Surface 的课件作答不重复计数，
 * 也不再参与「最新一次」竞选——否则同一份作答会被两张表各算一次，
 * 并被课件侧的 `finished_at` 顶掉 Surface 的权威时刻。
 */
export interface AttemptProgressView {
  lessonId: string;
  studentId: string;
  /**
   * **legacy** 课件 attempt 次数（`courseware_attempt`）：只算没关联到 Surface 的历史作答，
   * 并排除 teacher / guest 等哨兵身份。
   */
  coursewareAttempts: number;
  /** Surface attempt 次数（`learning_surface_attempts`，排除 `is_preview = 1`）—— 权威计数 */
  surfaceAttempts: number;
  /** 两表合计次数（两集合互斥，不会重复计同一次作答） */
  totalAttempts: number;
  /** 最新一次来自哪张表；两表都没有记录时为 null */
  latestSource: 'courseware' | 'learning_surface' | null;
  /** 最新一次的 attempt id（插件可据此跳详情，不含作答内容） */
  latestAttemptId: string | null;
  /** 最新一次的状态 */
  latestStatus: string | null;
  /** 最新一次的得分（Surface 侧 `COALESCE(score, auto_score)`；legacy 课件侧无分为 null） */
  latestScore: number | null;
  /** 最新一次的满分（同上） */
  latestMaxScore: number | null;
  /** 最新一次的发生时刻（毫秒） */
  latestAt: number | null;
  /** 历史最高分（Surface 权威分 ∪ legacy 课件分取大者；均未评分为 null） */
  bestScore: number | null;
}

/** 学生本人的进度汇总视图。 */
export interface MyProgressView {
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
 * 进度只读服务（P2）。
 *
 * 契约见 `docs/architecture/progress-plugin-extension-contract.md` §5：
 * `list*` 面向教师/管理员（逐生明细），`getMyProgress` 面向任意登录角色（本人）。
 * `viewer` 一律由宿主从会话派生，插件不得传 `studentId`。
 * 门禁：`list*` 需 manifest 声明 `progress:read`；`getMyProgress` 学生上下文免声明。
 */
export interface IProgressReadService {
  /** 教师/管理员：课节下逐生进度（与教师端面板同一口径） */
  listLessonProgress(input: {
    lessonId: string;
    classId?: string | null;
    /** 只返回该版本之后变化的行，用于事件后的增量对账 */
    sinceRevision?: number;
  }): Promise<LessonProgressView[]>;

  /** 教师/管理员：某活动的活动级明细 */
  listActivityProgress(input: {
    lessonId: string;
    activityId: string;
    classId?: string | null;
    sinceRevision?: number;
  }): Promise<ActivityProgressView[]>;

  /** 任意登录角色：本人进度（学生上下文只允许此方法） */
  getMyProgress(input: { lessonId: string }): Promise<MyProgressView>;

  /**
   * 教师/管理员：某课节的 attempt 聚合（逐生一行，含「聚合量 + 最新一次」）。
   * 预览一律排除（`is_preview = 1`、课件侧的 teacher / guest 占位身份）；
   * attempt 表没有 `revision` 列，因此不提供 `sinceRevision` 增量。
   */
  listLessonAttempts(input: { lessonId: string; classId?: string | null }): Promise<AttemptProgressView[]>;
}

export const IProgressReadServiceToken = new Token<IProgressReadService>('@openlearn/core:IProgressReadService');

/** 课堂会话报告摘要（不含原始消息 / 学生个人明细）。 */
export interface ClassroomReportSessionSummary {
  sessionId: string;
  classId: string | null;
  stage: string;
  startedAt: number | null;
  endedAt: number | null;
  studentCount: number;
}

/** 课节课后报告摘要：会话、作业与学案活动的聚合计数。 */
export interface LessonReportSummary {
  lessonId: string;
  lessonTitle: string;
  sessions: ClassroomReportSessionSummary[];
  assignments: { total: number; graded: number; averageScore: number | null };
  activities: { total: number; submitted: number; completed: number };
}

/**
 * 课后报告只读服务（P0）。
 *
 * 只返回聚合摘要，不返回 `classroom_sessions` / `assignment_submissions` /
 * `activity_progress` 的原始行。仅教师与管理员可读，且仍受 `canSeeLesson` 约束。
 * 门禁：manifest 声明 `lesson:read`。
 */
export interface ILessonReportService {
  getLessonReport(lessonId: string): Promise<LessonReportSummary | null>;
  getSessionReport(sessionId: string): Promise<ClassroomReportSessionSummary | null>;
}

export const ILessonReportServiceToken = new Token<ILessonReportService>('@openlearn/core:ILessonReportService');

/** 学生以自己身份发送课堂消息的入参（不含 sender 字段，全部由宿主派生）。 */
export interface ClassroomSelfMessageInput {
  channel: string;
  msgType: 'request' | 'response';
  lessonId?: string | null;
  classId?: string | null;
  targetUserIds?: string[] | null;
  correlationId?: string | null;
  payload: unknown;
  ttlMs?: number | null;
  /** 显式 messageId；缺省生成 uuid。用于幂等重发 */
  messageId?: string;
}

/**
 * 学生 self 身份课堂消息服务（P0）。
 *
 * 与 `IClassroomMessageService.send` 的区别：sender 不是 `plugin:<id>`，而是宿主
 * 从当前会话派生出的学生 actor。服务会校验 channel 的 `rolesAllowed`、班级成员关系、
 * `targetUserIds` 同班，并复用底层 messageId 幂等语义。**不要求 `lesson:write`**。
 * 门禁：manifest 声明 `classroom:message:self`。
 */
export interface IClassroomSelfMessageService {
  sendAsSelf(
    input: ClassroomSelfMessageInput,
    /** 宿主注入的插件归属，用于 channel owner 校验；插件不可自报 */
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

export const IClassroomSelfMessageServiceToken = new Token<IClassroomSelfMessageService>(
  '@openlearn/core:IClassroomSelfMessageService',
);

/** 提交适配器注册表/聚合器 Token（声明在此以满足 SDK parity 的 DI 声明点扫描） */
export const ISubmissionRegistryToken = new Token<SubmissionRegistry>('@openlearn/submission-adapter:IRegistry');
export const ISubmissionAggregatorToken = new Token<SubmissionAggregator>('@openlearn/submission-adapter:IAggregator');

/**
 * Interface for LessonEngineService.
 */
export interface ILessonEngineService {
  getRuntime(): Promise<unknown>;
}

/**
 * Token for ILessonEngineService.
 * Identifier: @openlearn/core:ILessonEngineService
 */
export const ILessonEngineServiceToken = new Token<ILessonEngineService>('@openlearn/core:ILessonEngineService');

/**
 * Interface for ClassroomRuntimeService.
 */
export interface IClassroomRuntimeService {
  getRuntimeKernel(): Promise<unknown>;
}

/**
 * Token for IClassroomRuntimeService.
 * Identifier: @openlearn/core:IClassroomRuntimeService
 */
export const IClassroomRuntimeServiceToken = new Token<IClassroomRuntimeService>(
  '@openlearn/core:IClassroomRuntimeService',
);

/**
 * Interface for PresenceEngineService.
 */
export interface IPresenceEngineService {
  getPresenceEngine(): Promise<unknown>;
}

/**
 * Token for IPresenceEngineService.
 * Identifier: @openlearn/core:IPresenceEngineService
 */
export const IPresenceEngineServiceToken = new Token<IPresenceEngineService>('@openlearn/core:IPresenceEngineService');

/**
 * Interface for TeachingCollaborationService.
 */
export interface ITeachingCollaborationService {
  getCollaborationEngine(): Promise<unknown>;
}

/**
 * Token for ITeachingCollaborationService.
 * Identifier: @openlearn/core:ITeachingCollaborationService
 */
export const ITeachingCollaborationServiceToken = new Token<ITeachingCollaborationService>(
  '@openlearn/core:ITeachingCollaborationService',
);

/**
 * 学习分析引擎的插件可见契约（Issue IKZWW7 · P1）。
 *
 * 此前 `getAnalyticsEngine(): Promise<unknown>` —— 能力实现完整，但插件侧拿不到
 * 任何类型，只能自行断言。注册项按「指标名 / 指标项名 / 洞察规则 id」回收，
 * 插件停用时宿主调用对应的 `unregister*`。
 */
export interface IAnalyticsEngine {
  registerMetric(definition: CustomMetricDefinition): void;
  registerIndicator(definition: CustomIndicatorDefinition): void;
  registerInsight(rule: CustomInsightRule): void;
  registerCollector(collectorId: string, collectorInstance: unknown): void;
  /** 返回是否真的撤销了一条（幂等，可重复调用）。 */
  unregisterMetric(name: string): boolean;
  unregisterIndicator(name: string): boolean;
  unregisterInsight(id: string): boolean;
  unregisterCollector(collectorId: string): boolean;
}

/**
 * Interface for LearningAnalyticsService.
 */
export interface ILearningAnalyticsService {
  getAnalyticsEngine(): Promise<IAnalyticsEngine>;
}

// ── 报表导出与外部数据同步（Issue IKZWW7 · P1）────────────────────────────

/** 一种报表导出格式；实际生成文件时由宿主按 `commandType` 派发命令。 */
export interface ReportExportFormat {
  /** 必须带 `<pluginId>:` 命名空间 */
  id: string;
  labelZh: string;
  labelEn: string;
  mime: string;
  extension: string;
  /** 命令应返回 `{ filename, content, mime? }` */
  commandType: string;
  owner?: string;
}

export interface IReportExportRegistry {
  register(owner: string, format: ReportExportFormat): void;
  /** 传 `owner` 时只允许注销自己的格式（防互踢）。 */
  unregister(id: string, owner?: string): boolean;
  list(): ReportExportFormat[];
}

export const IReportExportRegistryToken = new Token<IReportExportRegistry>('@openlearn/core:IReportExportRegistry');

/** 外部数据同步的实体种类。 */
export type DataSyncKind = 'roster' | 'timetable' | 'grade';

/** 一条外部同步能力（课表 / 花名册 / 成绩）。 */
export interface DataSyncAdapter {
  /** 必须带 `<pluginId>:` 命名空间 */
  id: string;
  kind: DataSyncKind;
  labelZh: string;
  labelEn: string;
  description?: string;
  /** 宿主按此命令拉起一次同步任务 */
  commandType: string;
  owner?: string;
}

export interface IDataSyncAdapterRegistry {
  register(owner: string, adapter: DataSyncAdapter): void;
  unregister(id: string, owner?: string): boolean;
  list(kind?: DataSyncKind): DataSyncAdapter[];
}

export const IDataSyncAdapterRegistryToken = new Token<IDataSyncAdapterRegistry>(
  '@openlearn/core:IDataSyncAdapterRegistry',
);

/**
 * Token for ILearningAnalyticsService.
 * Identifier: @openlearn/core:ILearningAnalyticsService
 */
export const ILearningAnalyticsServiceToken = new Token<ILearningAnalyticsService>(
  '@openlearn/core:ILearningAnalyticsService',
);

/**
 * Interface for AICapabilityService.
 */
export interface IAICapabilityService {
  getCapabilityKernel(): Promise<unknown>;
}

/**
 * Token for IAICapabilityService.
 * Identifier: @openlearn/core:IAICapabilityService
 */
export const IAICapabilityServiceToken = new Token<IAICapabilityService>('@openlearn/core:IAICapabilityService');

/**
 * Interface for CapabilityRuntimeService.
 */
export interface ICapabilityRuntimeService {
  getRuntimeKernel(): Promise<unknown>;
}

/**
 * Token for ICapabilityRuntimeService.
 * Identifier: @openlearn/core:ICapabilityRuntimeService
 */
export const ICapabilityRuntimeServiceToken = new Token<ICapabilityRuntimeService>(
  '@openlearn/core:ICapabilityRuntimeService',
);

/**
 * Interface for CapabilityGovernanceService.
 */
export interface ICapabilityGovernanceService {
  getGovernanceKernel(): Promise<unknown>;
}

/**
 * Token for ICapabilityGovernanceService.
 * Identifier: @openlearn/core:ICapabilityGovernanceService
 */
export const ICapabilityGovernanceServiceToken = new Token<ICapabilityGovernanceService>(
  '@openlearn/core:ICapabilityGovernanceService',
);

/**
 * Interface for PlatformServiceRegistryService.
 */
export interface IPlatformServiceRegistryService {
  getServiceRegistryKernel(): Promise<unknown>;
}

/**
 * Token for IPlatformServiceRegistryService.
 * Identifier: @openlearn/core:IPlatformServiceRegistryService
 */
export const IPlatformServiceRegistryToken = new Token<IPlatformServiceRegistryService>(
  '@openlearn/core:IPlatformServiceRegistryService',
);

/**
 * 课件运行时脚本描述 —— 由插件注册、在互动课件 iframe 内部执行的脚本。
 *
 * 互动课件运行在 `credentialless` + `sandbox="allow-scripts allow-forms allow-downloads"`
 * 的 iframe 中（无 `allow-same-origin`，即 opaque origin）：父窗口读不到课件内部状态，
 * 也无法在运行期向其中注入代码。服务端渲染课件时拼接 HTML
 * （`server/routes/shared.ts` 的 `injectLmsSdk()`）是平台唯一能向课件内投递代码的位置，
 * 本接口即该位置的扩展点。
 */
/** 课件运行时脚本的语义类别。 */
export type CoursewareScriptKind =
  /** 通用脚本：宿主只负责注入，不解释其产出（分数监视器等归此类） */
  | 'generic'
  /** 逐题作答明细探针：产出 `answer_detail` 契约事件（Issue IL07DM） */
  | 'answer-probe';

/**
 * 逐题作答明细探针的契约声明（纯数据，跨隔离模式可用）。
 *
 * 平台不猜判分：`isCorrect` 只在课件自己标注（`data-lms-correct`）时才有值，
 * 否则为 null。第三方插件可注册自己的探针（`kind: 'answer-probe'`）并声明
 * 载荷字段映射，使不同课件格式的明细都能归一到同一张表。
 */
export interface CoursewareAnswerProbeSpec {
  /** 契约版本；宿主按此归一化，未知版本拒收 */
  schema: 'openlearn.answer_detail.v1';
  /** 探针原始形状 → 标准字段的点号路径映射；缺省即标准形状 */
  fields?: {
    qid?: string;
    stem?: string;
    response?: string;
    isCorrect?: string;
    elapsedMs?: string;
    seq?: string;
  };
  /** 课件题号 → 题库 item_id（可选，为将来打通题库预留） */
  itemMap?: Record<string, string>;
  /**
   * 插件侧判分命令（可选）。
   *
   * 探针只负责采集原始作答；对错往往需要课件自己的答案键或判分逻辑，而那属于插件领域。
   * 插件声明 `graderCommand` 后，宿主在**读取明细时**调用 `<pluginId>.<graderCommand>`
   * （CommandBus 自动加命名空间前缀），入参 `{ attemptId, items }`，期望返回
   * `{ items: [{ qid, isCorrect?, score?, maxScore?, feedback? }] }`。
   * 调用失败 / 超时 / 返回残缺时**保持原判断**（多半是 `null`），绝不影响读取本身。
   * 命令必须自行注册 ActionDescriptor（命令总线默认拒绝未声明的命令）。
   */
  graderCommand?: string;
  /** 独占：命中后屏蔽同层更低优先级的探针（默认 true） */
  exclusive?: boolean;
}

export interface CoursewareRuntimeScript {
  /** 脚本标识，同一 owner 内唯一；重复注册同一 id 视为覆盖 */
  id: string;
  /** 在课件 iframe 内执行的脚本源码（宿主会包进 `<script>` 标签） */
  source: string;
  /** 仅对指定课件生效（对应 `courseware.id`）；与 coursewareUuid 均缺省时为全局脚本 */
  coursewareId?: string;
  /** 仅对指定课件生效（对应 `courseware.uuid`） */
  coursewareUuid?: string;
  /**
   * 仅对指定课件协议生效（如 `['scorm-2004']`）。
   * 与 coursewareId / coursewareUuid 是「命中任一即生效」的关系，全部缺省时为全局脚本。
   */
  protocols?: CoursewareProtocol[];
  /** 语义类别；缺省为 'generic'（宿主只注入不解释） */
  kind?: CoursewareScriptKind;
  /** `kind === 'answer-probe'` 时的采集契约声明 */
  probe?: CoursewareAnswerProbeSpec;
  /** 注入位置，默认 'body-end'（Bridge SDK 之后，DOM 已可访问） */
  position?: 'head' | 'body-end';
  /** 执行顺序，升序；默认 100 */
  priority?: number;
}

/** 已注册的课件运行时脚本（补全了 owner / position / priority 的默认值） */
export interface IRegisteredCoursewareRuntimeScript extends CoursewareRuntimeScript {
  /** 注册方，通常为 pluginId */
  owner: string;
  position: 'head' | 'body-end';
  priority: number;
}

/**
 * 课件运行时脚本扩展点 —— 让插件拥有「跑在课件 iframe 内部」的代码。
 *
 * 宿主在 `injectLmsSdk()` 渲染课件时调用 `list()` 取出生效脚本并拼接注入；
 * 注册点本身是纯内存服务，无 I/O，故 `list()` 保持同步（渲染路径是同步函数）。
 */
export interface ICoursewareRuntimeScriptRegistry {
  /** 注册（或覆盖）脚本；owner 通常传 `ctx.pluginId` */
  register(owner: string, script: CoursewareRuntimeScript): void;
  /** 注销指定 owner 下的单个脚本 */
  unregister(owner: string, id: string): void;
  /** 清理某个 owner 的全部脚本（插件停用时调用）；省略 owner 则清空全部 */
  clear(owner?: string): void;
  /** 列出对目标课件生效的脚本，已按 priority 升序排序 */
  list(courseware?: {
    id?: string;
    uuid?: string;
    protocol?: CoursewareProtocol;
  }): IRegisteredCoursewareRuntimeScript[];
  /**
   * 按 `owner` + `id` 精确取一条脚本（不论作用域）。
   *
   * 用途：读取逐题明细时需要根据上报里的 `collector`（`<owner>:<id>`）回查探针规格
   * （如 `probe.graderCommand`），而 `list()` 只返回作用于某个课件的子集。
   */
  get(owner: string, id: string): IRegisteredCoursewareRuntimeScript | null;
  /** 列出当前所有注册方 */
  listOwners(): string[];
}

/**
 * Token for ICoursewareRuntimeScriptRegistry.
 * Identifier: @openlearn/core:ICoursewareRuntimeScriptRegistry
 */
export const ICoursewareRuntimeScriptRegistryToken = new Token<ICoursewareRuntimeScriptRegistry>(
  '@openlearn/core:ICoursewareRuntimeScriptRegistry',
);

/** 已注册的协议适配器（补全了 owner / position / priority 的默认值）。 */
export interface IRegisteredCoursewareAdapter {
  id: string;
  protocol: CoursewareProtocol;
  position: 'head' | 'body-end';
  priority: number;
  source: string;
  owner: string;
}

/**
 * 课件协议适配器注册表（Issue IL07DM · P3）。
 *
 * 与「课件运行时脚本扩展点」的边界：运行时脚本是**叠加**的通用探针；协议适配器是
 * **替代**内置适配器来翻译某个协议（SCORM / xAPI / H5P / LTI / 自有格式）。
 * `source` 是纯字符串脚本，worker / process 隔离模式的插件同样可注册。
 */
export interface CoursewareAdapterContribution {
  id: string;
  protocol: CoursewareProtocol;
  position?: 'head' | 'body-end';
  source: string;
  priority?: number;
}

export interface ICoursewareAdapterRegistry {
  /** 注册（或覆盖）一条适配器；owner 通常由宿主注入为 pluginId */
  register(owner: string, adapter: CoursewareAdapterContribution): void;
  unregister(owner: string, id: string): boolean;
  /** 清理某个 owner 的全部适配器；省略 owner 则清空全部 */
  clear(owner?: string): void;
  /** 按 owner + id 精确取一条 */
  get(owner: string, id: string): IRegisteredCoursewareAdapter | null;
  /** 列出某协议的适配器（priority 升序）；省略协议返回全部 */
  list(protocol?: CoursewareProtocol): IRegisteredCoursewareAdapter[];
  /** 该协议是否已有插件接管 */
  hasProtocol(protocol: CoursewareProtocol): boolean;
  listOwners(): string[];
}

export const ICoursewareAdapterRegistryToken = new Token<ICoursewareAdapterRegistry>(
  '@openlearn/core:ICoursewareAdapterRegistry',
);

// ── Classroom Lifecycle & Interaction Engine Extensibility ─────────────────

/**
 * 课堂生命周期阶段
 */
export type ClassroomLifecycleStage =
  'PRE_CLASS_READY' | 'IN_CLASS_TEACHING' | 'WRAP_UP_EXIT_TICKET' | 'ARCHIVED_REPORT';

export interface StageGuardResult {
  allowed: boolean;
  reason?: string;
  guardIds?: string[];
  progress?: {
    current: number;
    target: number;
    unit?: string;
  };
}

export type ClassroomStageGuard = (
  fromStage: ClassroomLifecycleStage,
  toStage: ClassroomLifecycleStage,
  context: { lessonId: string; classId?: string; actorId: string },
) => boolean | StageGuardResult | Promise<boolean | StageGuardResult>;

export interface IClassroomLifecycleService {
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

export const IClassroomLifecycleServiceToken = new Token<IClassroomLifecycleService>(
  '@openlearn/core:IClassroomLifecycleService',
);

/**
 * 课堂活动元数据描述 —— 目录层只存描述，不执行生命周期。
 */
export interface QuickActivityDescriptor {
  id: string;
  name: string;
  category: string;
  icon?: string;
  description?: string;
  supportedRoles?: ('teacher' | 'student')[];
}

/**
 * 课堂活动元数据目录 —— 只登记活动描述（QuickActivityDescriptor），不承载生命周期。
 * 真正的活动执行入口是 activity-ecosystem 的 ActivityRegistry.startActivity。
 */
export interface IClassroomActivityCatalog {
  registerActivityProvider(owner: string, descriptor: QuickActivityDescriptor): void;
  unregisterActivityProvider(owner: string, id: string): void;
  listActivityProviders(): QuickActivityDescriptor[];
}

/**
 * @deprecated 使用 `IClassroomActivityCatalog`。旧名暗示“运行时”，实际只是元数据目录。
 */
export type IInteractionRuntimeService = IClassroomActivityCatalog;

export const IClassroomActivityCatalogToken = new Token<IClassroomActivityCatalog>(
  '@openlearn/core:IClassroomActivityCatalog',
);

/**
 * @deprecated 使用 `IClassroomActivityCatalogToken`。
 */
export const IInteractionRuntimeServiceToken = new Token<IClassroomActivityCatalog>(
  '@openlearn/core:IInteractionRuntimeService',
);

/**
 * 课堂倒计时管理服务接口 —— 支持教师端与第三方插件控制全班倒计时并广播
 */
export interface ClassroomCountdownDescriptor {
  lessonId: string;
  totalDuration: number;
  timeRemaining: number;
  isRunning: boolean;
  isPaused: boolean;
  label: string;
  endsAt: number | null;
}

export interface IClassroomCountdownService {
  getCountdown(lessonId: string): Promise<ClassroomCountdownDescriptor>;
  start(lessonId: string, duration: number, label?: string): Promise<ClassroomCountdownDescriptor>;
  pause(lessonId: string): Promise<ClassroomCountdownDescriptor>;
  resume(lessonId: string): Promise<ClassroomCountdownDescriptor>;
  reset(lessonId: string): Promise<ClassroomCountdownDescriptor>;
  addTime(lessonId: string, seconds: number): Promise<ClassroomCountdownDescriptor>;
}

export const IClassroomCountdownServiceToken = new Token<IClassroomCountdownService>(
  '@openlearn/core:IClassroomCountdownService',
);

/**
 * 教学环节流转门禁上下文与结果定义
 */
export interface StageGuardContext {
  studentId: string;
  lessonId: string;
  currentStageId: string | null;
  targetStageId: string;
  metadata?: Record<string, unknown>;
}

export interface StageGuard {
  readonly id: string;
  readonly name: string;
  /** 优先级：数值越小越优先执行，默认 100 */
  readonly priority?: number;
  /** 核心判定逻辑 */
  canEnterStage(ctx: StageGuardContext): Promise<StageGuardResult>;
}

export interface IStageGuardService {
  /**
   * 注册守卫，返回注销函数。
   *
   * @param owner 注册方（通常是 pluginId）。**强烈建议提供**（I-3）：
   *   守卫按 `owner + id` 复合键存储，跨插件同名不再互相覆盖。
   *   旧实现只用 `guard.id` 作唯一键，实测两个插件都注册 `id:'gate'` 时
   *   后者静默覆盖前者 —— **一个守卫的拒绝被另一个插件无声吃掉**。
   *   省略 owner 时退化为旧语义并打告警。
   */
  registerGuard(guard: StageGuard, owner?: string): () => void;
  /** 注销守卫。省略 owner 时按「无 owner」注销（兼容旧调用）。 */
  unregisterGuard(guardId: string, owner?: string): void;
  /** 按注册方批量注销 —— 插件停用 / 热重载时用（I-3）。 */
  unregisterByOwner?(owner: string): number;
  listGuards(): StageGuard[];
  checkAccess(ctx: StageGuardContext): Promise<StageGuardResult>;
}

/**
 * 测评题型注册表（Issue #100 / #120）。
 *
 * 为什么单开 token 而不走 capability provider：capability 的语义是「可被 AI/教师调用的能力」
 * （descriptor + 输入输出 schema + 角色权限），而判分是**内部同步钩子**——硬塞进去要伪造
 * 一堆 descriptor 字段，还会让每题每次提交多走一层权限与序列化。需要时可以在 P2 再加一层
 * 薄适配把 grader 暴露成 capability。
 *
 * 内置 5 种题型与插件题型走同一个注册路径，避免插件题型成为二等公民。
 */
export interface IAssessmentQuestionTypeSummary {
  type: string;
  label: { zh: string; en: string };
  category: string;
  supports: string[];
  autoGradable: boolean;
  pluginId?: string;
}

/**
 * 测评只读摘要（P0，`assessment:read`）。
 *
 * 教师/管理员：自己名下（管理员为全部）的试卷。
 * 学生：其所在班级的已发布/已关闭试卷。
 */
export interface AssessmentBrief {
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

/** 试卷的发布记录摘要（不含学生名单与作答）。 */
export interface AssessmentAssignmentBrief {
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
export interface AssessmentStatsItemView {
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
export interface AssessmentStatsView {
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

/** 题库条目只读摘要：不含 config / answerKey / ownerId。 */
export interface AssessmentBankItemBrief {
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

/** 作答摘要：不含作答内容、学生身份与匿名键。 */
export interface AssessmentAttemptBrief {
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
 * 测评只读服务（P0）。
 *
 * 为什么需要：`assessments` / `assessment_items` / `question_bank_items` 不在
 * 插件前缀内，sql-guard 直接拒绝；此前插件只有「注册题型」一条通道，无法做
 * 学情联动、错题本或统计看板。
 *
 * 身份由宿主会话派生（`currentLessonViewer()`），插件不能自报 userId/role。
 * 所有返回值走白名单投影：`answerKey` / `answer_key_json` / 逐生作答永不出现。
 * 门禁：manifest 声明 `assessment:read`；未授予时服务为 `null`。
 */
export interface IAssessmentReadService {
  listAssessments(filter?: { kind?: string; status?: string }): Promise<AssessmentBrief[]>;
  getAssessmentBrief(assessmentId: string): Promise<AssessmentBrief | null>;
  listAssignments(assessmentId: string): Promise<AssessmentAssignmentBrief[]>;
  getAssignmentStats(assignmentId: string): Promise<AssessmentStatsView | null>;
  listBankItems(filter?: { type?: string }): Promise<AssessmentBankItemBrief[]>;
  getAttemptSummary(attemptId: string): Promise<AssessmentAttemptBrief | null>;
}

export const IAssessmentReadServiceToken = new Token<IAssessmentReadService>('@openlearn/core:IAssessmentReadService');

export interface IAssessmentGraderRegistry {
  /** 注册题型（含判分实现）。`pluginId` 非空表示插件题型，卸载时按 pluginId 批量清理。 */
  registerQuestionType(
    definition: import('../assessment/question-types/types.js').QuestionTypeDefinition<any, any>,
    options?: { pluginId?: string },
  ): void;
  unregisterQuestionType(type: string, pluginId?: string): boolean;
  clearOwnedQuestionTypes(pluginId: string): number;
  getQuestionType(
    type: string,
  ): import('../assessment/question-types/types.js').QuestionTypeDefinition<any, any> | undefined;
  listQuestionTypes(): IAssessmentQuestionTypeSummary[];
  /** 判一题（宿主内部使用；题型未注册时返回 `score: null` 进人工队列）。 */
  gradeItem(
    item: import('../assessment/types.js').AssessmentItemRecord,
    answer: unknown,
    ctx: Omit<import('../assessment/question-types/types.js').GradeContext, 'maxScore'>,
  ): import('../assessment/types.js').ItemGradeResult;
}

export const IAssessmentGraderRegistryToken = new Token<IAssessmentGraderRegistry>(
  '@openlearn/core:IAssessmentGraderRegistry',
);

export const IStageGuardServiceToken = new Token<IStageGuardService>('@openlearn/core:IStageGuardService');

// ── 插件可解析的 Token 白名单（审计 E-2）─────────────────────────────────
//
// 背景：`ctx.resolve` 接受 `string | Token`。Token 对象路径天然安全 —— 插件必须
// import SDK 导出的常量才拿得到它。但**字符串路径**此前直接落到
// `serviceRegistry.resolveByName(name)`，那里是纯粹的 `registry.get(name)`，
// 没有任何门禁：插件只要知道一个内部 token 名（LessonEngine / ClassroomRuntime /
// Presence / Collaboration / Analytics 等 20+ 个内核服务），就能在 inline 模式下
// 拿到宿主内部服务实例（worker 模式有 computeAllowedWorkerTokens 兜底）。
//
// 本集合 = `packages/plugin-sdk/index.ts` value 导出的全部 Token（对插件作者的
// 公开承诺面）。字符串 resolve 只允许命中本集合；Token 对象路径不受限。
// **新增对外 Token 时同步加到这里**，否则插件用名字解析会被拒（报错信息
// 会指明，属显式失败而非静默降级）。
export const PLUGIN_RESOLVABLE_TOKENS = [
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
  ILessonEngineServiceToken,
  IClassroomRuntimeServiceToken,
  IPresenceEngineServiceToken,
  ITeachingCollaborationServiceToken,
  ILearningAnalyticsServiceToken,
  IAICapabilityServiceToken,
  ICapabilityRuntimeServiceToken,
  IPlatformServiceRegistryToken,
  IPluginLifecycleManagerToken,
  IPluginDistributionManagerToken,
  ICapabilityRegistryToken,
  IAuthSessionBridgeToken,
  ICoursewareRuntimeScriptRegistryToken,
  ICoursewareAdapterRegistryToken,
  IStageGuardServiceToken,
  IClassroomLifecycleServiceToken,
  IClassroomActivityCatalogToken,
  IInteractionRuntimeServiceToken,
  IClassroomCountdownServiceToken,
  IAssessmentGraderRegistryToken,
  IAssessmentReadServiceToken,
  ICreditAwardServiceToken,
  IRewardCatalogServiceToken,
  ICreditRedemptionServiceToken,
  IClassroomMessageServiceToken,
  IAssignmentSubmissionServiceToken,
  IXueanActivityProgressServiceToken,
  IProgressReadServiceToken,
  ILessonReportServiceToken,
  IClassroomSelfMessageServiceToken,
  ISubmissionRegistryToken,
  ISubmissionAggregatorToken,
] as const;

// IActivityRegistryToken 定义在 activity-ecosystem（interfaces.ts import 它会形成
// 反向依赖），故按名字收录 —— 名字必须与 SDK value 导出的常量一致。
export const PLUGIN_RESOLVABLE_TOKEN_NAMES: ReadonlySet<string> = new Set([
  ...PLUGIN_RESOLVABLE_TOKENS.map((t) => t.name),
  '@openlearn/activity-ecosystem:IActivityRegistry',
]);

// -- Plugin Outbound Network Proxy (trust boundary) -----------------------
export interface INetworkProxyService {
  fetch(input: OutboundFetchRequest): Promise<OutboundFetchResponse>;
}
export interface OutboundFetchRequest {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string | null;
}
export interface OutboundFetchResponse {
  ok: boolean;
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: string;
  url: string;
}
export const INetworkProxyServiceToken = new Token<INetworkProxyService>('@openlearn/core:INetworkProxyService');

// -- File Storage Extension Registry (Kernel / Host & Trusted Inline Plugins) --

export type FilePurpose =
  'courseware' | 'avatar' | 'assignment' | 'lesson-asset' | 'theme' | 'attachment' | 'question-image';

/** question = 题库题目私有图片：题主/管理员可读，组卷后关联学生与批改教师可读。 */
export type FileAccessScope = 'public' | 'authenticated' | 'assignment' | 'question';

export interface FileAssetContext {
  purpose: FilePurpose | (string & {});
  accessScope?: FileAccessScope;
  authorId?: string | null;
  courseId?: string | null;
  lessonId?: string | null;
  assignmentId?: string | null;
  classId?: string | null;
  metadata?: Record<string, unknown>;
}

export interface FileStorageBackendCapabilities {
  supportsRange?: boolean;
  supportsPresignedUrl?: boolean;
  externalBacked?: boolean;
  maxFileSizeBytes?: number;
}

export interface FileStorageBackend {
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

export type FileProcessorStage = 'before-store' | 'after-store' | 'before-serve';

export interface FileProcessorContext {
  stage: FileProcessorStage;
  assetId?: string;
  storageKey?: string;
  backendId?: string;
  originalName: string;
  mime: string;
  sizeBytes: number;
  sha256?: string;
  /** Mutable working buffer in `before-store`; read-only / undefined in `after-store` and `before-serve` unless materialized explicitly. */
  buffer?: Buffer;
  /** Mutable working copy of asset context metadata. */
  context: FileAssetContext;
  /** Metadata accumulated so far (read-only snapshot in later stages; patch via return value). */
  metadata: Record<string, unknown>;
  /** Local file path if the active backend is local disk; optional so remote backends work too. */
  localPath?: string;
}

export interface FileProcessorResult {
  /** Only honored in `before-store`. */
  buffer?: Buffer;
  /** Only honored in `before-store`. */
  mime?: string;
  /** Only honored in `before-store`. */
  originalName?: string;
  /** Merged into `file_assets.metadata_json` in `before-store` or `after-store`. */
  metadataPatch?: Record<string, unknown>;
  /** Optional response headers in `before-serve`. */
  headers?: Record<string, string>;
}

export interface FileProcessor {
  id: string;
  displayName?: string;
  stage: FileProcessorStage;
  /** Ascending priority; default 100. */
  priority?: number;
  /** Run asynchronously without blocking store() return (only valid for `after-store`). */
  background?: boolean;
  /** Per-processor timeout in ms (clamped to stage ceiling). */
  timeoutMs?: number;
  match?: {
    mimes?: string[];
    purposes?: string[];
    extensions?: string[];
  };
  run(ctx: FileProcessorContext): Promise<FileProcessorResult | void>;
}

export type FileLayoutTokenResolver = (ctx: FileAssetContext & { originalName: string }) => string | undefined;

export interface IRegisteredFileBackend {
  owner: string;
  backend: FileStorageBackend;
}

export interface IRegisteredFileProcessor {
  owner: string;
  processor: FileProcessor;
}

/**
 * 文件存储三插槽扩展注册表（布局策略 Token 解析器 / 物理存储后端 / 生命周期处理器）。
 * 仅供内核及宿主同进程可信扩展消费；第三方 process 模式插件不通过此接口传递内存流/回调。
 */
export interface IFileStorageExtensionRegistry {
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

export const IFileStorageExtensionRegistryToken = new Token<IFileStorageExtensionRegistry>(
  '@openlearn/core:IFileStorageExtensionRegistry',
);
