/**
 * context-builder.ts — 从 ServiceRegistry 构建安全的 PluginContext。
 *
 * 直接迁移自 PluginRuntime.evaluateAndActivateEsm() (lines 252–585) 的
 * wrapped* 安全包装器代码，将 `this.kernel.xxx` 调用替换为通过 DI 容器
 * 获取的服务实例方法调用。
 *
 * D-04: buildContext 异步构建 PluginContext（9 个 IService 各 1 个包装函数）
 * D-05: 每个 register/subscribe 方法通过 ResourceTracker 注册清理
 * D-06: ctx.services 被 Object.freeze() 冻结
 * D-07: ResourceTracker 按插入顺序管理 cleanup
 */

import crypto from 'node:crypto';
import type { CommandHandler } from '../command-bus/index.js';
import type { ActionDescriptor } from '../registry/index.js';
import type { Manifest } from '../esm-loader/manifest-schema.js';
import type { PluginContext, PluginDatabaseAPI, IPluginLogger, ContributionAccessor } from './types.js';
import { PLUGIN_SHARED_MODULES } from './types.js';
import type { ContributionRegistry } from './contribution-registry.js';
import { ConfigService } from './config-service.js';
import { PluginHttpRouter } from './http-router.js';
import { applyDeclarativeExtensions } from './declarative-runtime.js';
import type { Token } from '../di/token.js';
import type { ResourceTracker } from './resource-tracker.js';
import type { ServiceRegistry } from '../di/service-registry.js';
import { createLogger } from '../observability/logger.js';
import { recordSecurityAudit } from '../observability/audit-log.js';
import {
  CAP_AI_INVOKE,
  CAP_AI_PERSONA,
  CAP_STUDENT_DATA_READ,
  CAP_STUDENT_DATA_WRITE,
  hasCapability,
} from './method-policy.js';
import { PluginCapabilityDeniedError } from './errors.js';
import {
  assertProgressSubscription,
  createProgressCallbackRateLimiter,
  isProgressEventType,
} from './progress-event-policy.js';
import { createGuardedPluginDatabase, isSqlGuardAllModesEnabled } from './inline-db-guard.js';
import { warnDeprecation } from '../extension-points/index.js';
import {
  ICommandBusServiceToken,
  IEventBusServiceToken,
  IActionRegistryServiceToken,
  ICapabilityServiceToken,
  IProcessServiceToken,
  IStorageServiceToken,
  IAIServiceToken,
  IPointsDimensionRegistryToken,
  IPointsLedgerServiceToken,
  IClassRosterServiceToken,
  ILessonOutlineServiceToken,
  IClassroomLifecycleServiceToken,
  IClassroomActivityCatalogToken,
  IInteractionRuntimeServiceToken,
  IClassroomMessageServiceToken,
  IAssignmentSubmissionServiceToken,
  IXueanActivityProgressServiceToken,
  IProgressReadServiceToken,
  IAssessmentReadServiceToken,
  ILessonReportServiceToken,
  IClassroomSelfMessageServiceToken,
  ISubmissionRegistryToken,
  ICoursewareRuntimeScriptRegistryToken,
  ICoursewareAdapterRegistryToken,
  PLUGIN_RESOLVABLE_TOKEN_NAMES,
} from '../di/interfaces.js';
import type {
  ICommandBusService,
  IEventBusService,
  IActionRegistryService,
  ICapabilityService,
  IProcessService,
  IStorageService,
  IAIService,
  AIPersonaDefinition,
  IPointsDimensionRegistry,
  IPointsLedgerService,
  IClassRosterService,
  ILessonOutlineService,
  PointsDimensionSpec,
  IClassroomLifecycleService,
  IClassroomActivityCatalog,
  IClassroomMessageService,
  IAssignmentSubmissionService,
  IAssessmentReadService,
  IXueanActivityProgressService,
  IProgressReadService,
  ILessonReportService,
  IClassroomSelfMessageService,
  ClassroomStageGuard,
  ClassroomLifecycleStage,
  QuickActivityDescriptor,
} from '../di/interfaces.js';
import { bindPluginCommand, pluginActorIdFor } from '../command-bus/plugin-command.js';
import { resolvePluginCommandType, stripPluginCommandPrefix } from './plugin-namespace.js';
import { pluginTablePrefix } from './plugin-tables.js';

// ── SEC: 插件自建表 SQL 注入防护 ─────────────────────────────────────────

/** 允许的 SQL 标识符：字母/下划线开头，后接字母/数字/下划线，最长 64 字符 */
const SQL_IDENTIFIER_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

/**
 * 校验插件提供的 SQL 标识符（表名）。
 * 插件通过 ZIP 上传，属不可信输入；若直接拼进 DDL，形如
 * `t (x); DROP TABLE events; --` 的表名即可改写内核数据。
 */
function assertSafeSqlIdentifier(value: unknown, label: string): string {
  if (typeof value !== 'string' || !SQL_IDENTIFIER_PATTERN.test(value)) {
    throw new Error(`[SEC] Invalid SQL identifier for ${label}: ${JSON.stringify(value)}`);
  }
  return value;
}

/**
 * 校验 CREATE TABLE 的列定义片段。
 * 列定义中不需要分号，禁止后可阻断多语句注入（`…); DROP TABLE x; --`）。
 */
function assertSafeCreateTableSchema(schema: unknown): string {
  if (typeof schema !== 'string' || schema.length === 0 || schema.length > 4000) {
    throw new Error('[SEC] createTable schema must be a non-empty string (max 4000 chars)');
  }
  if (schema.includes(';')) {
    throw new Error('[SEC] createTable schema must not contain ";" (multiple statements are not allowed)');
  }
  return schema;
}

// ── 共享模块注册表 ──────────────────────────────────────────────────────

const sharedModules: Record<string, any> = {};

export function registerSharedModule(name: string, mod: any): void {
  sharedModules[name] = mod;
}

/** 注册所有白名单共享模块（由 Kernel 在启动时调用） */
export async function bootstrapSharedModules(): Promise<void> {
  // 服务端共享模块：排除前端专属库（konva/react-konva 是 Canvas 2D 库，CJS bundle 无法加载 ESM 模块）
  const modules = await Promise.allSettled([
    import('recharts').then((m) => ({ name: 'recharts', mod: m })),
    import('react-markdown').then((m) => ({ name: 'react-markdown', mod: m })),
    import('jspdf').then((m) => ({ name: 'jspdf', mod: m })),
    import('jspdf-autotable').then((m) => ({ name: 'jspdf-autotable', mod: m })),
    import('lucide-react').then((m) => ({ name: 'lucide-react', mod: m })),
    import('uuid').then((m) => ({ name: 'uuid', mod: m })),
    // exceljs 按需可选，失败不阻塞
    import('exceljs')
      .then((m) => ({ name: 'exceljs', mod: m }))
      .catch((err) => {
        console.warn('[PluginHost] exceljs not available (optional):', err.message);
        return null;
      }),
  ]);
  for (const result of modules) {
    if (result.status === 'fulfilled' && result.value !== null) {
      sharedModules[result.value.name] = result.value.mod;
    } else if (result.status === 'rejected') {
      console.warn(`[PluginHost] Failed to register shared module:`, result.reason?.message);
    }
  }
}

// ── createSafeFunction ──────────────────────────────────────────────────────

/**
 * 创建一个安全的函数代理：切断原型链并阻止 constructor 属性访问。
 *
 * 直接迁移自 PluginRuntime line 252-264。
 * 防止插件通过 fn.constructor 访问全局 Function constructor 进行原型污染攻击。
 *
 * @param fn - 原始函数
 * @returns 被安全包装的函数
 */
export function createSafeFunction(fn: Function): Function {
  const safeFn = (...args: any[]) => {
    return fn(...args);
  };
  Object.setPrototypeOf(safeFn, null);
  Object.defineProperty(safeFn, 'constructor', {
    value: undefined,
    writable: false,
    configurable: false,
  });
  return safeFn;
}

// ── 包装函数（从 PluginRuntime 迁移，DI 驱动）──────────────────────────

/**
 * Issue #71：登记 command handler 时校验是否已有匹配的 ActionDescriptor。
 *
 * kernel 的 default-deny 只放行「在 actionRegistry 里登记过描述符」的命令。
 * 旧插件若只 `registerHandler()` 而没 `actionRegistry.register()`，命令会在
 * 派发时被拒绝（且历史上表现为 HTTP 500）。这里在插件加载阶段就给出清晰告警，
 * 便于作者按迁移指引补齐，而**不改变默认拒绝策略本身**。
 *
 * 命名空间差异：非内核插件的 handler 会被自动加 `<manifestId>.` 前缀，而描述符
 * 通常按作者书写的原始 commandType 登记，因此两种形态都要查一遍，避免误报。
 *
 * 尽力而为：任何异常都不应影响 handler 注册结果。
 */
async function warnOnMissingActionDescriptor(
  actionRegistry: IActionRegistryService,
  rawCommandType: string,
  registeredType: string,
  pluginId: string,
  manifestId?: string,
): Promise<void> {
  try {
    const candidates = new Set<string>([registeredType, rawCommandType]);
    const stripped = stripPluginCommandPrefix(rawCommandType, manifestId || pluginId);
    if (stripped) candidates.add(stripped);
    for (const type of candidates) {
      const found = await actionRegistry.getActionByCommandType(type);
      if (found) return;
    }
    console.warn(
      `[PluginHost] Plugin "${pluginId}" registered command "${registeredType}" without a matching ActionDescriptor ` +
        `(commandType: "${rawCommandType}"). The kernel default-deny policy will reject this command. ` +
        `Register one via ctx.services.actionRegistry.register({ commandType: "${rawCommandType}", capabilityRequired, inputSchema }) ` +
        `before registering the handler.`,
    );
  } catch {
    // 预检仅为提示，失败不得阻断注册
  }
}

/**
 * 包装 ICommandBusService：对 registerHandler 自动调用 tracker.track()。
 *
 * 迁移自 PluginRuntime lines 298-324。
 */
function wrapCommandBus(
  commandBus: ICommandBusService,
  tracker: ResourceTracker,
  pluginId: string,
  manifestId?: string,
  actionRegistry?: IActionRegistryService,
): ICommandBusService {
  // V3.0: non-kernel plugins get auto-prefixed commands. Kernel plugins
  // (@openlearn/*) keep global namespace for backward compatibility.
  const isKernelPlugin = pluginId.startsWith('@openlearn/');
  const hostActor = pluginActorIdFor(manifestId, pluginId);

  /** Resolve the registered command type — delegates to resolvePluginCommandType
   *  for the unified namespace rule (manifest.id prefix, '.' separator). */
  const resolveType = (commandType: string): string => {
    if (isKernelPlugin) return commandType;
    if (commandType.startsWith(pluginId + '.')) return commandType;
    if (manifestId && commandType.startsWith(manifestId + '.')) return commandType;
    return resolvePluginCommandType(commandType, manifestId || pluginId);
  };

  return {
    registerHandler: createSafeFunction((commandType: string, handler: CommandHandler) => {
      const prefixed = resolveType(commandType);

      // Namespace guard: reject only commands that start with a different plugin's UUID prefix.
      // This prevents rogue plugins from hijacking another plugin's sandboxed namespace.
      // Short-form semantic namespaces like "quiz.create" or "vote.create" are intentional
      // and are always allowed — they are just registered with an auto-prepended UUID prefix.
      const UUID_V7_PREFIX = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}\./i;
      if (!isKernelPlugin && UUID_V7_PREFIX.test(commandType) && !commandType.startsWith(pluginId + '.')) {
        throw new Error(
          `[PluginHost] Plugin "${pluginId}" attempted to register command "${commandType}" ` +
            `which belongs to another plugin's UUID namespace.`,
        );
      }

      const safeHandler: CommandHandler = {
        execute: async (command) => {
          try {
            if (typeof (handler as any) === 'function') {
              return await (handler as any)(command);
            }
            if (typeof handler?.execute === 'function') {
              return await handler.execute(command);
            }
            throw new Error(`Invalid command handler for ${prefixed}: must be a function or provide execute()`);
          } catch (e) {
            console.error(`[Plugin:${pluginId}] Error executing command ${prefixed}:`, e);
            throw e;
          }
        },
      };
      return Promise.resolve(commandBus.registerHandler(prefixed, safeHandler)).then(() => {
        tracker.track(pluginId, {
          dispose: () => {
            Promise.resolve(commandBus.unregisterHandler(prefixed)).catch(() => {});
          },
        });
        if (actionRegistry) {
          return warnOnMissingActionDescriptor(actionRegistry, commandType, prefixed, pluginId, manifestId);
        }
        return undefined;
      });
    }),
    createCommand: createSafeFunction((type: string, payload: any, _actorId: string, metadata?: any) => {
      const clean = metadata && typeof metadata === 'object' ? { ...metadata } : {};
      delete clean.approved;
      return commandBus.createCommand(resolveType(type), payload, hostActor, clean);
    }),
    execute: createSafeFunction(async (command: any) => {
      // Normalize command type: plugins may use either 'type' or 'commandType'
      const rawType = command.type || command.commandType;
      const prefixedCmd = bindPluginCommand({ ...command, type: resolveType(rawType) }, hostActor);
      try {
        return await commandBus.execute(prefixedCmd as never);
      } catch (e: any) {
        // If the prefixed type doesn't exist in CommandBus, try fallback to the unprefixed type
        // (e.g. kernel system commands like whiteboard.draw, vfs.write_file that plugins call)
        const isNoHandler =
          typeof e?.message === 'string' && e.message.startsWith('No handler registered for command:');
        if (isNoHandler) {
          const unprefixedType = stripPluginCommandPrefix(rawType, manifestId || pluginId);
          if (unprefixedType !== prefixedCmd.type) {
            return await commandBus.execute(
              bindPluginCommand({ ...command, type: unprefixedType }, hostActor) as never,
            );
          }
        }
        throw e;
      }
    }),
    setInterceptor: createSafeFunction((_interceptor: any) => {
      throw new Error('[Security] setInterceptor cannot be configured from PluginContext');
    }),
    unregisterHandler: createSafeFunction((commandType: string) => {
      return commandBus.unregisterHandler(resolveType(commandType));
    }),
  } as ICommandBusService;
}

/**
 * 包装 IEventBusService：对 subscribe 自动调用 tracker.track()。
 *
 * 另外两道进度类事件闸（契约 §4.4 / §8，见 progress-event-policy.ts）：
 * - 订阅 `activity.progress_updated` / `student.progress_updated` 需 manifest 同时声明
 *   `subscribes` 与 `progress:read`，否则 `PROGRESS_SUBSCRIPTION_DENIED`；
 * - 单插件对进度事件的回调 ≤ 50 次/秒，超限丢弃并告警（不影响宿主写路径）。
 *
 * 迁移自 PluginRuntime lines 266-296。
 */
function wrapEventBus(
  eventBus: IEventBusService,
  tracker: ResourceTracker,
  pluginId: string,
  manifest?: Pick<Manifest, 'capabilitiesProposed' | 'subscribes'>,
): IEventBusService {
  const subscriberMap = new WeakMap<any, any>();
  const allowProgressCallback = createProgressCallbackRateLimiter(pluginId);

  return {
    subscribe: createSafeFunction(async (eventType: string, subscriber: any) => {
      // 在注册进总线之前先拒绝，避免「订阅成功但永远收不到」这种更难排查的形态
      assertProgressSubscription(pluginId, manifest, eventType);
      const gatedSubscriber = (event: any) => {
        // 配额只作用于进度类事件：其它事件（如课件 attempt）的突发量由总线自身的
        // 超时与错误隔离兜底，不能在这里一刀切，否则大班课堂会误伤存量插件。
        if (isProgressEventType(eventType) && !allowProgressCallback(eventType)) return;
        try {
          return subscriber(event);
        } catch (e) {
          console.error(`[Plugin:${pluginId}] Error in event subscriber for ${eventType}:`, e);
        }
      };
      if (typeof subscriber === 'function') {
        subscriberMap.set(subscriber, gatedSubscriber);
      }
      await eventBus.subscribe(eventType, gatedSubscriber);
      tracker.track(pluginId, {
        dispose: () => {
          Promise.resolve(eventBus.unsubscribe(eventType, gatedSubscriber)).catch(() => {});
        },
      });
    }),
    unsubscribe: createSafeFunction((eventType: string, subscriber: any) => {
      const targetSubscriber =
        typeof subscriber === 'function' && subscriberMap.has(subscriber) ? subscriberMap.get(subscriber) : subscriber;
      return eventBus.unsubscribe(eventType, targetSubscriber);
    }),
    publish: createSafeFunction(async (event: any) => {
      const enrichedEvent = {
        id: event.id || globalThis.crypto.randomUUID(),
        timestamp: event.timestamp || Date.now(),
        ...event,
        source: event.source ? `plugin:${pluginId}.${event.source}` : `plugin:${pluginId}`,
      };
      return eventBus.publish(enrichedEvent);
    }),
  } as IEventBusService;
}

/**
 * 包装 IProcessService：对 registerHandler/registerInterval 自动调用 tracker.track()。
 *
 * 迁移自 PluginRuntime lines 326-358。
 */
/**
 * 导出原因：B-5 的跨插件边界（taskType 命名空间前缀 + kill 归属校验）需要被
 * 直接断言，而这两条逻辑只在包装层、不在 ProcessManager 里。
 * 未导出的包装层等于无法单测 —— 只能靠 e2e 间接观察。
 */
export function wrapProcessManager(
  processService: IProcessService,
  tracker: ResourceTracker,
  pluginId: string,
  /** 用于归属校验的进程查询（可注入以便测试）；缺省走进程表 */
  processOwnerLookup?: (processId: string) => string | undefined,
): IProcessService {
  /**
   * 任务类型加插件命名空间前缀（B-5）。
   *
   * 修复前的实测漏洞：`ProcessManager.handlers` 是**全局 Map**，`registerHandler`
   * 直接 `set(taskType, handler)` —— 后注册者完全顶掉先注册者。
   * 实测两个插件都 `registerHandler('shared-task')` 后：
   *   handlers 表大小 = 1；spawn 派发时先注册者的 handler 调用 **0 次**。
   * 即插件 A 的后台任务处理器被插件 B 无声吃掉。
   *
   * 加前缀后各插件的 taskType 互不冲突。派发侧（`spawn`）同样要加前缀，
   * 否则自己 spawn 的任务会找不到自己的 handler —— 已在下方 spawn 处同步处理。
   */
  const scopedTaskType = (taskType: string) => `${pluginId}::${taskType}`;

  // 归属查询默认走 IProcessService.getProcessOwner —— 不要求调用方显式传入，
  // 否则直接调用本包装层的代码路径会静默退化成「不拦截」，等于把校验关掉了。
  const ownerLookup =
    processOwnerLookup ??
    (typeof processService.getProcessOwner === 'function'
      ? (processId: string) => processService.getProcessOwner!(processId)
      : undefined);

  /** 该进程是否属于本插件。无法判定归属时**保守放行自己创建的**（见下方注释）。 */
  const isOwnProcess = (processId: string): boolean => {
    if (!ownerLookup) return true;
    const owner = ownerLookup(processId);
    // 查不到归属时按「不属于自己」处理会误杀插件自己的进程（进程表已被清理等场景），
    // 故仅在**明确查到他人 owner** 时拒绝。
    return owner === undefined || owner === pluginId;
  };

  return {
    registerHandler: createSafeFunction((taskType: string, handler: any) => {
      const safeHandler = async (processId: string, payload: any, state: any, log: any, updateState: any) => {
        try {
          await handler(processId, payload, state, log, updateState);
        } catch (e: any) {
          console.error(`[Plugin:${pluginId}] Error in process handler ${taskType}:`, e);
          throw e;
        }
      };
      const scoped = scopedTaskType(taskType);
      return Promise.resolve(processService.registerHandler(scoped, safeHandler)).then(() => {
        tracker.track(pluginId, {
          dispose: () => {
            Promise.resolve(processService.unregisterHandler(scoped)).catch(() => {});
          },
        });
      });
    }),
    registerInterval: createSafeFunction((name: string, intervalMs: number, tickFn: any) => {
      return Promise.resolve(
        // ownerHint 传本插件 id（B-5 加固）：currentOwner 是全局单值，
        // 插件运行期注册的 interval 若不显式携带归属，会错记到最后激活者名下。
        processService.registerInterval(
          name,
          intervalMs,
          (log) => {
            try {
              tickFn(log);
            } catch (e) {
              console.error(`[Plugin:${pluginId}] Error in interval task ${name}:`, e);
            }
          },
          pluginId,
        ),
      ).then((processId) => {
        tracker.track(pluginId, {
          dispose: () => {
            Promise.resolve(processService.kill(processId)).catch(() => {});
          },
        });
        return processId;
      });
    }),
    /**
     * B-5：kill 增加**归属校验**。
     *
     * 修复前的实测漏洞：`ProcessManager.kill(processId)` 只按 id UPDATE 进程表，
     * **无 owner 校验**；而 processId 经**全局事件总线** `process.spawned` 广播，
     * 任何插件订阅即可拿到他人进程 id —— 于是可以杀掉别的插件的后台任务。
     */
    kill: createSafeFunction((processId: string) => {
      if (!isOwnProcess(processId)) {
        return Promise.reject(new Error(`[Plugin:${pluginId}] 无权终止不属于本插件的进程 ${processId}`));
      }
      return processService.kill(processId);
    }),
    /**
     * B-5：spawn 的 taskType 同样加命名空间前缀，与 registerHandler 对齐 ——
     * 否则自己 spawn 的任务会派发不到自己的 handler（前缀只在 register 时加了）。
     *
     * 传入的 taskType 若已带本插件前缀则不重复加。
     *
     * ownerHint 传**本插件 id**（B-5 加固）：`setPluginOwner` 的 currentOwner
     * 是全局单值，只在激活期内准确；插件运行期（HTTP handler、定时器回调）
     * spawn 的任务若不加 hint，会错记到「最后激活的插件」名下 —— 轻则自己
     * kill 被归属校验拒绝，重则他人可 kill 本插件的后台任务。
     */
    spawn: createSafeFunction((name: string, taskType: string, payload: unknown) => {
      const scoped = taskType.startsWith(`${pluginId}::`) ? taskType : scopedTaskType(taskType);
      return processService.spawn(name, scoped, payload, pluginId);
    }),
    unregisterHandler: createSafeFunction((taskType: string) => {
      return processService.unregisterHandler(scopedTaskType(taskType));
    }),
    restore: createSafeFunction(() => {
      return processService.restore();
    }),
  } as IProcessService;
}

/**
 * 包装 IActionRegistryService：对 register 自动调用 tracker.track()。
 *
 * 迁移自 PluginRuntime lines 360-380。
 */
function wrapActionRegistry(
  actionRegistry: IActionRegistryService,
  tracker: ResourceTracker,
  pluginId: string,
  manifestId?: string,
): IActionRegistryService {
  const prefix = manifestId || pluginId;
  const isKernel = prefix.startsWith('@openlearn/');
  return {
    register: createSafeFunction((descriptor: ActionDescriptor) => {
      const commandType = descriptor.commandType;
      const prefixed =
        isKernel || !commandType || commandType.startsWith(`${prefix}.`) ? commandType : `${prefix}.${commandType}`;
      const effectiveDescriptor = prefixed !== commandType ? { ...descriptor, commandType: prefixed } : descriptor;
      return Promise.resolve(actionRegistry.register(effectiveDescriptor)).then(() => {
        if (prefixed !== commandType) {
          // 裸名兼容别名：只服务「按原始 commandType 查描述符」的调用方
          // （`getActionByCommandType('grade.list_configs')`）。
          //
          // `exposeToAgent: false` 是必需的：别名与原描述符的 commandType 不同
          // （一个裸名、一个前缀名），不加这个标志就会把**同一个能力**在 AI 工具
          // 列表里出成两条 —— 而裸名在 commandBus 里没有 handler（handler 只按
          // 前缀名注册），模型选中它只会拿到「命令未注册」。
          Promise.resolve(
            actionRegistry.register({
              ...descriptor,
              id: `${descriptor.id}__raw_alias`,
              exposeToAgent: false,
            }),
          ).catch(() => {});
        }
        tracker.track(pluginId, {
          dispose: () => {
            Promise.resolve(actionRegistry.unregister(effectiveDescriptor.id)).catch(() => {});
            if (prefixed !== commandType) {
              Promise.resolve(actionRegistry.unregister(`${descriptor.id}__raw_alias`)).catch(() => {});
            }
          },
        });
      });
    }),
    unregister: createSafeFunction((id: string) => {
      return Promise.resolve(actionRegistry.unregister(id));
    }),
    getAllActions: createSafeFunction(() => {
      return actionRegistry.getAllActions();
    }),
    getAgentTools: createSafeFunction(() => {
      return actionRegistry.getAgentTools();
    }),
    getActionByToolName: createSafeFunction((toolName: string) => {
      return actionRegistry.getActionByToolName(toolName);
    }),
    getActionByCommandType: createSafeFunction((commandType: string) => {
      return actionRegistry.getActionByCommandType(commandType);
    }),
  } as IActionRegistryService;
}

/**
 * 包装 ICapabilityService：纯代理，不注册资源。
 *
 * 迁移自 PluginRuntime 的能力管理模型。
 * 能力授予/撤销由 PluginHost 直接管理，此处仅提供安全代理。
 */
function wrapCapability(capabilityService: ICapabilityService): ICapabilityService {
  return {
    grant: createSafeFunction((_actorId: string, _cap: string) => {
      throw new Error('[Security] Plugins cannot grant capabilities');
    }),
    revokeAll: createSafeFunction((_actorId: string) => {
      throw new Error('[Security] Plugins cannot revoke capabilities');
    }),
    check: createSafeFunction((actorId: string, requiredCap: string) => {
      return capabilityService.check(actorId, requiredCap);
    }),
  } as ICapabilityService;
}

/**
 * 包装 IPointsDimensionRegistry：透传注册表查询操作。
 *
 * 这是点维度注册表本身的能力；插件调用 registerDimension 会被 CapabilityGuard
 * 另行校验（不是在这里拦截）。
 *
 * 审计 D-1：原注释称「注册表是单例、无需按插件维度清理」——**该判断是错的**。
 * `server/routes/grading.ts:148` 的 `listDimensions()` 会把结果计入学生档案雷达，
 * 而单例意味着插件停用后其维度永久留存。现在 registerDimension 会登记一个
 * disposer 到 ResourceTracker，停用/卸载时精确移除该插件注册的维度
 * （内置维度受 `unregisterDimension` 保护，不受影响）。
 */
function wrapPointsDimensionRegistry(
  registry: IPointsDimensionRegistry,
  tracker: ResourceTracker,
  pluginId: string,
): IPointsDimensionRegistry {
  return {
    registerDimension: createSafeFunction((spec: PointsDimensionSpec) => {
      const dimensionId = spec?.id;
      registry.registerDimension(spec);
      if (dimensionId) {
        tracker.track(pluginId, {
          dispose: () => {
            registry.unregisterDimension(dimensionId);
          },
        });
      }
    }),
    getDimension: createSafeFunction((id: string) => {
      return registry.getDimension(id);
    }),
    listDimensions: createSafeFunction(() => {
      return registry.listDimensions();
    }),
  } as IPointsDimensionRegistry;
}

/**
/**
 * 包装 IClassroomLifecycleService：拦截课堂阶段门禁的注册，使它随插件停用而回收。
 *
 * 为什么必须在 `ctx.resolve` 层拦截（Issue #327）：这个服务**不在 `ctx.services` 里**
 * （那 9 个键里没有它），插件拿它的唯一途径是 `ctx.resolve(token)` ——
 * 所以 `ctx.services` 层的包装对它完全无效，唯一的拦截点就是 resolve。
 *
 * 为什么不能「停用时猜 owner」：`registerStageGuard(owner, guard)` 的 owner 是
 * **插件自选**的字符串（不像题型注册表的 pluginId 由宿主注入），宿主无法枚举
 * 「这个插件注册了哪些 owner」。拦截后我们记下插件**实际传进来的** owner，清理零漏网。
 *
 * 已知歧义（owner 语义本身带来的，不是本包装引入）：两个插件若用了同一个 owner 字符串，
 * 后注册者会覆盖先注册者；先注册者停用时会把后者的门禁一并注销。
 */
function wrapClassroomLifecycleService(
  service: IClassroomLifecycleService,
  tracker: ResourceTracker,
  pluginId: string,
): IClassroomLifecycleService {
  return {
    getStage: createSafeFunction((lessonId: string) => service.getStage(lessonId)),
    transitionStage: createSafeFunction(
      (lessonId: string, toStage: ClassroomLifecycleStage, actorId: string, classId?: string) =>
        service.transitionStage(lessonId, toStage, actorId, classId),
    ),
    registerStageGuard: createSafeFunction((owner: string, guard: ClassroomStageGuard) => {
      service.registerStageGuard(owner, guard);
      tracker.track(pluginId, {
        dispose: () => {
          service.unregisterStageGuard(owner);
        },
      });
    }),
    unregisterStageGuard: createSafeFunction((owner: string) => {
      service.unregisterStageGuard(owner);
    }),
  } as IClassroomLifecycleService;
}

/**
 * 包装 IClassroomActivityCatalog：拦截互动提供者的注册，使它随插件停用而回收。
 *
 * 这里的难点比阶段门禁更硬：内部键是 `${owner}:${id}`，但
 * **`QuickActivityDescriptor` 不带 owner 字段**，`listActivityProviders()` 只返回
 * descriptor 值 —— 宿主拿到它**无法反查归属**。所以「停用时按 owner 批量清」
 * 在当前公开 API 下根本做不到，这也是 #327 迟迟未修的原因。
 *
 * 拦截后记下插件实际传入的 (owner, id)，dispose 时精确注销。
 */
function wrapInteractionRuntimeService(
  service: IClassroomActivityCatalog,
  tracker: ResourceTracker,
  pluginId: string,
): IClassroomActivityCatalog {
  return {
    registerActivityProvider: createSafeFunction((owner: string, descriptor: QuickActivityDescriptor) => {
      service.registerActivityProvider(owner, descriptor);
      const providerId = descriptor?.id;
      if (providerId) {
        tracker.track(pluginId, {
          dispose: () => {
            service.unregisterActivityProvider(owner, providerId);
          },
        });
      }
    }),
    unregisterActivityProvider: createSafeFunction((owner: string, id: string) => {
      service.unregisterActivityProvider(owner, id);
    }),
    listActivityProviders: createSafeFunction(() => service.listActivityProviders()),
  } as IClassroomActivityCatalog;
}

/**
 * `ctx.resolve` 的分派器：只对「插件可注册领域扩展点」的那两个 token 返回代理，
 * 其余 token 原样返回宿主实例。
 *
 * 两条路径（Token 对象 / 字符串名）**必须都走这里** —— 否则按名字解析的插件会绕过代理，
 * 回收拦截形同虚设。
 */
/**
 * 包装 IClassroomMessageService：拦截 registerChannel，使插件停用时按 owner
 * 批量注销其 channel（与 wrapPointsDimensionRegistry 同构）。
 * owner 由宿主注入为 pluginId，插件无法冒用他人 owner 注册。
 */
/**
 * 包装 SubmissionRegistry：拦截 register，把 owner 注入为 pluginId（插件不可冒用），
 * 并在 dispose 时 clearOwner 批量注销该插件注册的适配器。
 */
function wrapSubmissionRegistry(
  registry: {
    register: (a: unknown) => { ok: boolean; code?: string; message?: string };
    unregister: (id: string, owner: string) => boolean;
    clearOwner: (owner: string) => void;
    list: () => ReadonlyArray<unknown>;
  },
  tracker: ResourceTracker,
  pluginId: string,
) {
  return {
    register: createSafeFunction((adapter: { descriptor: { id: string } }) => {
      const result = registry.register({ ...adapter, descriptor: { ...adapter.descriptor, owner: pluginId } });
      if (result.ok) {
        tracker.track(pluginId, { dispose: () => registry.clearOwner(pluginId) });
      }
      return result;
    }),
    unregister: createSafeFunction((id: string) => registry.unregister(id, pluginId)),
    list: createSafeFunction(() => registry.list()),
  };
}

/**
 * 包装 CoursewareRuntimeScriptRegistry：owner 一律由宿主注入为 pluginId（插件不可冒用），
 * 并在 dispose 时按 owner 批量注销该插件注册的脚本。
 *
 * 为什么必须包（Issue IL07DM）：注册表的 key 是 `${owner}::${id}`，且 `register` 直接
 * `set` 覆盖 —— 插件若能自报 owner，就能用 `owner='@openlearn/plugin-builtin'` 覆盖
 * 平台自己的分数监视器脚本（脚本会跑在**每个学生的**课件 iframe 里）。
 * 同时 `clear()` 省略 owner 会清空全部脚本（含别的插件的），一并收紧。
 */
function wrapCoursewareRuntimeScriptRegistry(
  registry: {
    register: (owner: string, script: unknown) => void;
    unregister: (owner: string, id: string) => void;
    clear: (owner?: string) => void;
    list: (courseware?: unknown) => ReadonlyArray<unknown>;
    get?: (owner: string, id: string) => unknown;
    listOwners?: () => ReadonlyArray<string>;
  },
  tracker: ResourceTracker,
  pluginId: string,
) {
  return {
    register: createSafeFunction((_owner: string, script: unknown) => {
      registry.register(pluginId, script);
      tracker.track(pluginId, { dispose: () => registry.clear(pluginId) });
    }),
    unregister: createSafeFunction((_owner: string, id: string) => registry.unregister(pluginId, id)),
    // 只允许清理自己的脚本：省略 owner 会清空全平台（含平台自己的探针）。
    clear: createSafeFunction((_owner?: string) => registry.clear(pluginId)),
    list: createSafeFunction((courseware?: unknown) => registry.list(courseware)),
    get: createSafeFunction((_owner: string, id: string) => registry.get?.(pluginId, id) ?? null),
    listOwners: createSafeFunction(() => registry.listOwners?.() ?? []),
  };
}

/**
 * 包装 CoursewareAdapterRegistry：owner 一律由宿主注入为 pluginId（插件不可冒用）。
 *
 * 为什么必须包（IL07DM · P3）：协议适配器会**替代**平台内置适配器注入课件 iframe，
 * 且 `register` 直接按 (owner, id) 覆盖 —— 插件若能自报 owner，就能替换 SCORM / xAPI
 * 的翻译层（成绩、完成态全部经由它上报）。
 */
function wrapCoursewareAdapterRegistry(
  registry: {
    register: (owner: string, adapter: unknown) => void;
    unregister: (owner: string, id: string) => boolean;
    clear: (owner?: string) => void;
    get?: (owner: string, id: string) => unknown;
    list: (protocol?: unknown) => ReadonlyArray<unknown>;
    listOwners?: () => ReadonlyArray<string>;
  },
  tracker: ResourceTracker,
  pluginId: string,
) {
  return {
    register: createSafeFunction((_owner: string, adapter: unknown) => {
      registry.register(pluginId, adapter);
      tracker.track(pluginId, { dispose: () => registry.clear(pluginId) });
    }),
    unregister: createSafeFunction((_owner: string, id: string) => registry.unregister(pluginId, id)),
    clear: createSafeFunction((_owner?: string) => registry.clear(pluginId)),
    get: createSafeFunction((_owner: string, id: string) => registry.get?.(pluginId, id) ?? null),
    list: createSafeFunction((protocol?: unknown) => registry.list(protocol)),
    listOwners: createSafeFunction(() => registry.listOwners?.() ?? []),
  };
}

function wrapClassroomMessageService(
  service: IClassroomMessageService,
  tracker: ResourceTracker,
  pluginId: string,
): IClassroomMessageService {
  const withOwner = service as IClassroomMessageService & {
    registerChannel?: (d: {
      name: string;
      owner: string;
      shared?: boolean;
      rolesAllowed?: string[];
      requiredPayloadFields?: string[];
    }) => { ok: boolean; code?: string; message?: string };
    clearOwner?: (owner: string) => void;
    listChannels?: () => ReadonlyArray<{ name: string; owner: string }>;
  };
  return {
    send: createSafeFunction((input: Parameters<IClassroomMessageService['send']>[0]) =>
      service.send({
        ...input,
        senderPluginId: pluginId,
        senderRole: 'plugin',
        senderActorId: `plugin:${pluginId}`,
      }),
    ),
    ack: createSafeFunction(() => {
      throw new Error(
        'IClassroomMessageService.ack 不向插件开放。收件人请 POST /api/classroomflowserver/messages/:id/ack',
      );
    }),
    replay: createSafeFunction(() => {
      throw new Error('IClassroomMessageService.replay 不向插件开放。请 GET /api/classroomflowserver/messages');
    }),
    registerChannel: createSafeFunction(
      (d: { name: string; shared?: boolean; rolesAllowed?: string[]; requiredPayloadFields?: string[] }) => {
        const result = withOwner.registerChannel?.({ ...d, owner: pluginId }) ?? {
          ok: false,
          message: 'registerChannel unavailable',
        };
        if (result.ok) {
          tracker.track(pluginId, {
            dispose: () => {
              withOwner.clearOwner?.(pluginId);
            },
          });
        }
        return result;
      },
    ),
    listChannels: createSafeFunction(() => withOwner.listChannels?.() ?? []),
  } as IClassroomMessageService;
}

function wrapPluginRuntimeService<T>(
  raw: T,
  tokenName: string,
  tracker: ResourceTracker,
  pluginId: string,
  manifestId?: string,
  capabilities?: readonly string[],
): T {
  if (tokenName === IClassroomMessageServiceToken.name) {
    return wrapClassroomMessageService(raw as IClassroomMessageService, tracker, pluginId) as T;
  }
  if (tokenName === ISubmissionRegistryToken.name) {
    return wrapSubmissionRegistry(raw as never, tracker, pluginId) as T;
  }
  if (tokenName === ICoursewareRuntimeScriptRegistryToken.name) {
    return wrapCoursewareRuntimeScriptRegistry(raw as never, tracker, pluginId) as T;
  }
  if (tokenName === ICoursewareAdapterRegistryToken.name) {
    return wrapCoursewareAdapterRegistry(raw as never, tracker, pluginId) as T;
  }
  if (tokenName === IClassroomLifecycleServiceToken.name) {
    return wrapClassroomLifecycleService(raw as IClassroomLifecycleService, tracker, pluginId) as T;
  }
  if (tokenName === IClassroomActivityCatalogToken.name || tokenName === IInteractionRuntimeServiceToken.name) {
    return wrapInteractionRuntimeService(raw as IClassroomActivityCatalog, tracker, pluginId) as T;
  }
  // Issue #367：inline 默认不拦 SQL（存量插件会整批炸），打开开关后与 worker 同一口径。
  if (tokenName === '@openlearn/core:IDatabase' && isSqlGuardAllModesEnabled()) {
    return createGuardedPluginDatabase(raw, pluginId, manifestId);
  }
  if (tokenName === ILessonOutlineServiceToken.name) {
    return wrapLessonOutlineService(raw as ILessonOutlineService, pluginId, capabilities) as T;
  }
  if (tokenName === IAssignmentSubmissionServiceToken.name) {
    return wrapAssignmentSubmissionService(raw as IAssignmentSubmissionService, pluginId, capabilities) as T;
  }
  if (tokenName === IAssessmentReadServiceToken.name) {
    return wrapAssessmentReadService(raw as IAssessmentReadService, pluginId, capabilities) as T;
  }
  if (tokenName === IXueanActivityProgressServiceToken.name) {
    return wrapXueanActivityProgressService(raw as IXueanActivityProgressService, pluginId, capabilities) as T;
  }
  if (tokenName === IProgressReadServiceToken.name) {
    return wrapProgressReadService(raw as IProgressReadService, pluginId, capabilities) as T;
  }
  if (tokenName === ILessonReportServiceToken.name) {
    return wrapLessonReportService(raw as ILessonReportService, pluginId, capabilities) as T;
  }
  if (tokenName === IClassroomSelfMessageServiceToken.name) {
    return wrapClassroomSelfMessageService(raw as IClassroomSelfMessageService, pluginId, capabilities) as T;
  }
  return raw;
}

/**
 * 包装 IClassRosterService：受管名册读取（Issue #366）。
 *
 * 这是插件读取班级 / 学生信息的**唯一受支持通道** —— `classes` / `students` /
 * `class_students` 在 sql-guard 的禁读清单里，直查要么在 worker 下被拒，
 * 要么在 inline 下埋一颗「切执行模式就炸」的雷。
 *
 * 门禁与 pointsLedger 同口径：缺 `management:read` 时先落审计、再 ERROR 日志、最后抛错。
 */
function wrapRosterService(
  service: IClassRosterService,
  pluginId: string,
  capabilities?: readonly string[],
): IClassRosterService {
  const CAP_ROSTER_READ = 'management:read';
  // createSafeFunction 的返回类型是宽泛的 Function，这里收窄回具体签名，免得调用方丢类型
  const safe = <T extends (...args: never[]) => unknown>(fn: T): T => createSafeFunction(fn) as unknown as T;
  const assertReadable = (method: string, detail: Record<string, unknown>) => {
    const hasCap = hasCapability(capabilities ?? [], CAP_ROSTER_READ);
    recordSecurityAudit('plugin.roster_read', {
      pluginId,
      method,
      ...detail,
      hasCapability: hasCap,
      ...(hasCap ? {} : { denied: true }),
    });
    if (hasCap) return;
    console.error(
      `[Security] 插件 "${pluginId}" 调用 roster.${method} 被拒：缺少能力 "${CAP_ROSTER_READ}"。` +
        `请在 manifest.capabilitiesProposed 声明它（教师角色默认具备）。`,
    );
    throw new PluginCapabilityDeniedError(pluginId, CAP_ROSTER_READ, 'read', method);
  };

  return {
    listClasses: safe(async () => {
      assertReadable('listClasses', {});
      return service.listClasses();
    }),
    listClassStudents: safe(async (classId: string) => {
      assertReadable('listClassStudents', { classId });
      return service.listClassStudents(classId);
    }),
    getStudent: safe(async (studentId: string) => {
      assertReadable('getStudent', { studentId });
      return service.getStudent(studentId);
    }),
  };
}

/**
 * 包装课节标题只读服务。能力门禁与名册相同口径；可见性在服务内部按当前登录用户判断。
 */
function wrapLessonOutlineService(
  service: ILessonOutlineService,
  pluginId: string,
  capabilities?: readonly string[],
): ILessonOutlineService {
  const CAP_LESSON_READ = 'lesson:read';
  const safe = <T extends (...args: never[]) => unknown>(fn: T): T => createSafeFunction(fn) as unknown as T;
  const assertReadable = () => {
    const hasCap = hasCapability(capabilities ?? [], CAP_LESSON_READ);
    recordSecurityAudit('plugin.lesson_outline_read', {
      pluginId,
      method: 'getOutline',
      hasCapability: hasCap,
      ...(hasCap ? {} : { denied: true }),
    });
    if (hasCap) return;
    console.error(
      `[Security] 插件 "${pluginId}" 调用 lessonOutline.getOutline 被拒：缺少能力 "${CAP_LESSON_READ}"。` +
        `请在 manifest.capabilitiesProposed 声明它。`,
    );
    throw new PluginCapabilityDeniedError(pluginId, CAP_LESSON_READ, 'read', 'getOutline');
  };

  return {
    getOutline: safe(async (lessonId: string) => {
      assertReadable();
      return service.getOutline(lessonId);
    }),
  };
}

/**
 * 统一的 manifest 能力门禁（P0 只读/受限服务共用）。
 *
 * 与 roster / lessonOutline 同口径：先落审计，缺能力时 ERROR 日志 + 抛错。
 */
function assertManifestCapability(
  pluginId: string,
  capabilities: readonly string[] | undefined,
  required: string,
  auditEvent: string,
  method: string,
): void {
  const hasCap = hasCapability(capabilities ?? [], required);
  recordSecurityAudit(auditEvent, {
    pluginId,
    method,
    hasCapability: hasCap,
    ...(hasCap ? {} : { denied: true }),
  });
  if (hasCap) return;
  console.error(
    `[Security] 插件 "${pluginId}" 调用 ${method} 被拒：缺少能力 "${required}"。` +
      `请在 manifest.capabilitiesProposed 声明它。`,
  );
  throw new PluginCapabilityDeniedError(pluginId, required, 'read', method);
}

/** 包装作业提交只读服务（`assignment:read`）。 */
function wrapAssignmentSubmissionService(
  service: IAssignmentSubmissionService,
  pluginId: string,
  capabilities?: readonly string[],
): IAssignmentSubmissionService {
  const CAP = 'assignment:read';
  const safe = <T extends (...args: never[]) => unknown>(fn: T): T => createSafeFunction(fn) as unknown as T;
  const assert = (method: string) =>
    assertManifestCapability(pluginId, capabilities, CAP, 'plugin.assignment_submission_read', method);

  return {
    getMySubmission: safe(async (assignmentId: string) => {
      assert('getMySubmission');
      return service.getMySubmission(assignmentId);
    }),
    getSubmissionForViewer: safe(async (assignmentId: string, studentId: string) => {
      assert('getSubmissionForViewer');
      return service.getSubmissionForViewer(assignmentId, studentId);
    }),
    canShareSubmission: safe(async (assignmentId: string, studentId: string) => {
      assert('canShareSubmission');
      return service.canShareSubmission(assignmentId, studentId);
    }),
  };
}

/** 包装测评只读服务（`assessment:read`）。 */
function wrapAssessmentReadService(
  service: IAssessmentReadService,
  pluginId: string,
  capabilities?: readonly string[],
): IAssessmentReadService {
  const CAP = 'assessment:read';
  const safe = <T extends (...args: never[]) => unknown>(fn: T): T => createSafeFunction(fn) as unknown as T;
  const assert = (method: string) =>
    assertManifestCapability(pluginId, capabilities, CAP, 'plugin.assessment_read', method);

  return {
    listAssessments: safe(async (filter?: { kind?: string; status?: string }) => {
      assert('listAssessments');
      return service.listAssessments(filter);
    }),
    getAssessmentBrief: safe(async (assessmentId: string) => {
      assert('getAssessmentBrief');
      return service.getAssessmentBrief(assessmentId);
    }),
    listAssignments: safe(async (assessmentId: string) => {
      assert('listAssignments');
      return service.listAssignments(assessmentId);
    }),
    getAssignmentStats: safe(async (assignmentId: string) => {
      assert('getAssignmentStats');
      return service.getAssignmentStats(assignmentId);
    }),
    listBankItems: safe(async (filter?: { type?: string }) => {
      assert('listBankItems');
      return service.listBankItems(filter);
    }),
    getAttemptSummary: safe(async (attemptId: string) => {
      assert('getAttemptSummary');
      return service.getAttemptSummary(attemptId);
    }),
  };
}

/** 包装学案活动进度只读服务（`lesson:read`）。 */
function wrapXueanActivityProgressService(
  service: IXueanActivityProgressService,
  pluginId: string,
  capabilities?: readonly string[],
): IXueanActivityProgressService {
  const CAP = 'lesson:read';
  const safe = <T extends (...args: never[]) => unknown>(fn: T): T => createSafeFunction(fn) as unknown as T;
  const assert = (method: string) =>
    assertManifestCapability(pluginId, capabilities, CAP, 'plugin.xuean_progress_read', method);

  return {
    getMyActivityProgress: safe(async (activityId: string) => {
      assert('getMyActivityProgress');
      return service.getMyActivityProgress(activityId);
    }),
    listMyActivityProgress: safe(async (lessonId: string) => {
      assert('listMyActivityProgress');
      return service.listMyActivityProgress(lessonId);
    }),
  };
}

/**
 * 包装进度只读服务（`progress:read`）。
 *
 * 只有 `list*`（逐生明细）需要声明能力；`getMyProgress` 是学生读本人的唯一通道，
 * 学生上下文不需要 `progress:read`，由服务内部按会话派生本人 id。
 */
function wrapProgressReadService(
  service: IProgressReadService,
  pluginId: string,
  capabilities?: readonly string[],
): IProgressReadService {
  const CAP = 'progress:read';
  const safe = <T extends (...args: never[]) => unknown>(fn: T): T => createSafeFunction(fn) as unknown as T;
  const assert = (method: string) =>
    assertManifestCapability(pluginId, capabilities, CAP, 'plugin.progress_read', method);

  return {
    listLessonProgress: safe(async (input: Parameters<IProgressReadService['listLessonProgress']>[0]) => {
      assert('listLessonProgress');
      return service.listLessonProgress(input);
    }),
    listActivityProgress: safe(async (input: Parameters<IProgressReadService['listActivityProgress']>[0]) => {
      assert('listActivityProgress');
      return service.listActivityProgress(input);
    }),
    listLessonAttempts: safe(async (input: Parameters<IProgressReadService['listLessonAttempts']>[0]) => {
      assert('listLessonAttempts');
      return service.listLessonAttempts(input);
    }),
    getMyProgress: safe(async (input: Parameters<IProgressReadService['getMyProgress']>[0]) => {
      return service.getMyProgress(input);
    }),
  };
}

/** 包装课后报告只读服务（`lesson:read`；服务内部再校验教师/管理员）。 */
function wrapLessonReportService(
  service: ILessonReportService,
  pluginId: string,
  capabilities?: readonly string[],
): ILessonReportService {
  const CAP = 'lesson:read';
  const safe = <T extends (...args: never[]) => unknown>(fn: T): T => createSafeFunction(fn) as unknown as T;
  const assert = (method: string) =>
    assertManifestCapability(pluginId, capabilities, CAP, 'plugin.lesson_report_read', method);

  return {
    getLessonReport: safe(async (lessonId: string) => {
      assert('getLessonReport');
      return service.getLessonReport(lessonId);
    }),
    getSessionReport: safe(async (sessionId: string) => {
      assert('getSessionReport');
      return service.getSessionReport(sessionId);
    }),
  };
}

/** 包装学生 self 消息服务：注入插件归属，并要求声明 `classroom:message:self`。 */
function wrapClassroomSelfMessageService(
  service: IClassroomSelfMessageService,
  pluginId: string,
  capabilities?: readonly string[],
): IClassroomSelfMessageService {
  const CAP = 'classroom:message:self';
  const safe = <T extends (...args: never[]) => unknown>(fn: T): T => createSafeFunction(fn) as unknown as T;

  return {
    sendAsSelf: safe((input: Parameters<IClassroomSelfMessageService['sendAsSelf']>[0]) => {
      assertManifestCapability(pluginId, capabilities, CAP, 'plugin.classroom_self_message', 'sendAsSelf');
      return service.sendAsSelf(input, pluginId);
    }),
  };
}

/**
 * 包装 IPointsLedgerService：透传积分账本读写。
 *
 * addPoints 会持久化到 events 表，插件上下文调用的所有写入都需经过此包装。
 * 与 wrap*EventBus 不同，这里不需要 ResourceTracker——账本项不属于“订阅 / 定时器 / 资源”那一类需清理的资源。
 */
function wrapPointsLedgerService(
  service: IPointsLedgerService,
  pluginId: string,
  capabilities?: readonly string[],
): IPointsLedgerService {
  const auditAccess = (studentId: string, method: string, operation: 'read' | 'write', requiredCap: string) => {
    const hasCap = hasCapability(capabilities ?? [], requiredCap);
    // Issue #225：缺能力时**直接拒绝**，不再只告警后放行。
    // 与 worker 侧（worker-runtime/service-host.ts）同一口径 ——
    // inline 与 worker 两条隔离路径不能一个拦一个放。
    // 审计先落再抛：被拒绝的调用同样要留痕。
    recordSecurityAudit('plugin.student_data_access', {
      pluginId,
      studentId,
      method,
      operation,
      hasCapability: hasCap,
      ...(hasCap ? {} : { denied: true }),
    });
    if (!hasCap) {
      // Issue #368 第 4 条：插件侧普遍 try/catch 吞异常，抛错后日志里查不到痕迹。
      // 平台侧再落一条 ERROR，让宿主管理员不用读插件源码就能定位「加分没反应」。
      console.error(
        `[Security] 插件 "${pluginId}" 调用 pointsLedger.${method} 被拒：缺少能力 "${requiredCap}"` +
          `（${operation} / student=${studentId}）。请在 manifest.capabilitiesProposed 声明它。`,
      );
      throw new PluginCapabilityDeniedError(pluginId, requiredCap, operation, method);
    }
  };

  return {
    addPoints: createSafeFunction(
      async (
        studentId: string,
        classId: string,
        dimensionId: string,
        deltaPoints: number,
        reason: string,
        callerPluginId?: string,
      ) => {
        auditAccess(studentId, 'addPoints', 'write', CAP_STUDENT_DATA_WRITE);
        return service.addPoints(studentId, classId, dimensionId, deltaPoints, reason, callerPluginId || pluginId);
      },
    ),
    getLogs: createSafeFunction(async (studentId: string, classId?: string) => {
      auditAccess(studentId, 'getLogs', 'read', CAP_STUDENT_DATA_READ);
      return service.getLogs(studentId, classId);
    }),
    getStudentTotalByDimension: createSafeFunction(async (studentId: string, classId: string, dimensionId: string) => {
      auditAccess(studentId, 'getStudentTotalByDimension', 'read', CAP_STUDENT_DATA_READ);
      return service.getStudentTotalByDimension(studentId, classId, dimensionId);
    }),
    getStudentDimensionSummary: createSafeFunction(async (studentId: string, classId: string) => {
      auditAccess(studentId, 'getStudentDimensionSummary', 'read', CAP_STUDENT_DATA_READ);
      return service.getStudentDimensionSummary(studentId, classId);
    }),
  } as IPointsLedgerService;
}

/**
 * 包装 IStorageService：按 manifestId 隔离键空间。
 *
 * 迁移自 PluginRuntime lines 392-427。
 * 将 `this.kernel.db` 替换为函数参数 `db`。
 */
function wrapStorage(storageService: IStorageService, db: any, manifestId: string): IStorageService {
  return {
    get: createSafeFunction(async (key: string) => {
      try {
        const row = db
          .prepare('SELECT value FROM plugin_storage WHERE plugin_id = ? AND key = ?')
          .get(manifestId, key) as any;
        return row ? JSON.parse(row.value) : null;
      } catch (e) {
        console.error(`[Plugin:${manifestId}] Error getting storage key "${key}":`, e);
        throw e;
      }
    }),
    set: createSafeFunction(async (key: string, value: any) => {
      try {
        const valueStr = JSON.stringify(value);
        db.prepare(
          `INSERT INTO plugin_storage (plugin_id, key, value, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(plugin_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        ).run(manifestId, key, valueStr, Date.now());
      } catch (e) {
        console.error(`[Plugin:${manifestId}] Error setting storage key "${key}":`, e);
        throw e;
      }
    }),
    delete: createSafeFunction(async (key: string) => {
      try {
        db.prepare('DELETE FROM plugin_storage WHERE plugin_id = ? AND key = ?').run(manifestId, key);
      } catch (e) {
        console.error(`[Plugin:${manifestId}] Error deleting storage key "${key}":`, e);
        throw e;
      }
    }),
  } as IStorageService;
}

/**
 * 包装 IAIService：纯代理到 AIService，简化自 PluginRuntime lines 429-508。
 *
 * PluginRuntime 的 ai 包装器内联 AI 提供者逻辑，但 Phase 2 的 AIService
 * 已包含该逻辑，因此此处仅做安全代理。
 */
function wrapAI(
  aiService: IAIService,
  pluginId: string,
  tracker: ResourceTracker,
  capabilities?: readonly string[],
): IAIService {
  const assertInvokeCapability = (method: string) => {
    const hasCap = hasCapability(capabilities ?? [], CAP_AI_INVOKE);
    recordSecurityAudit('plugin.ai_provider_list', {
      pluginId,
      method,
      hasCapability: hasCap,
      ...(hasCap ? {} : { denied: true }),
    });
    if (!hasCap) {
      console.error(
        `[Security] 插件 "${pluginId}" 调用 ai.${method} 被拒：缺少能力 "${CAP_AI_INVOKE}"。请在 manifest.capabilitiesProposed 声明它。`,
      );
      throw new PluginCapabilityDeniedError(pluginId, CAP_AI_INVOKE, 'read', method);
    }
  };

  const assertPersonaCapability = (method: string, targetId: string, extra?: Record<string, unknown>) => {
    const hasCap = hasCapability(capabilities ?? [], CAP_AI_PERSONA);
    recordSecurityAudit('plugin.ai_persona_access', {
      pluginId,
      method,
      targetId,
      hasCapability: hasCap,
      ...(extra ?? {}),
      ...(hasCap ? {} : { denied: true }),
    });
    if (!hasCap) {
      console.error(
        `[Security] 插件 "${pluginId}" 调用 ai.${method} 被拒：缺少能力 "${CAP_AI_PERSONA}"。请在 manifest.capabilitiesProposed 声明它。`,
      );
      throw new PluginCapabilityDeniedError(pluginId, CAP_AI_PERSONA, 'write', method);
    }
  };

  return {
    generateText: createSafeFunction(
      async (prompt: string, options?: { systemInstruction?: string; temperature?: number }) => {
        try {
          return await aiService.generateText(prompt, options);
        } catch (e: any) {
          console.error(`[PluginHost] Error in generateText:`, e);
          throw e;
        }
      },
    ),
    // 枚举提供商：忽略插件入参，避免伪造 userId。底层未实现时返回空列表（可选成员）。
    listProviders: createSafeFunction(async () => {
      assertInvokeCapability('listProviders');
      return (await aiService.listProviders?.()) ?? [];
    }),
    // P2: ai.context.provider —— 插件注册 AI 上下文切片（可选方法）
    //
    // 审计 D-1：这两类注册此前**没有**登记 disposer，停用后永久留存 ——
    //   · persona → server/ai-persona-registry 全局单例 → routes/os.ts:248 返回前端
    //     → 停用插件的 AI 角色模板仍出现在 Agent 面板的角色下拉里；
    //   · context provider → 每次 AI 请求都会被注入已停用插件的上下文。
    // 且 `uninstallPlugin` 也不调注销，故卸载同样不清。
    registerAIContextProvider: createSafeFunction((id: string, fn: (lessonId: string | null) => string | null) => {
      assertPersonaCapability('registerAIContextProvider', id);
      (aiService as any).registerAIContextProvider?.(id, fn, pluginId);
      tracker.track(pluginId, {
        dispose: () => {
          (aiService as any).unregisterAIContextProvider?.(id, pluginId);
        },
      });
    }),
    unregisterAIContextProvider: createSafeFunction((id: string) => {
      return (aiService as any).unregisterAIContextProvider?.(id, pluginId);
    }),
    // P2: ai.agent.persona —— 插件注册角色模板（registeredBy 记为插件 id，便于注销归属）
    registerAIPersona: createSafeFunction((persona: AIPersonaDefinition) => {
      const personaId = persona?.id ?? '';
      const digest = crypto
        .createHash('sha256')
        .update(`${persona?.instructionZh ?? ''}\n${persona?.instructionEn ?? ''}`)
        .digest('hex')
        .slice(0, 16);
      assertPersonaCapability('registerAIPersona', personaId, {
        mode: persona?.mode ?? 'overlay',
        instructionHash: digest,
      });
      (aiService as any).registerAIPersona?.({ ...persona, registeredBy: pluginId });
      if (personaId) {
        tracker.track(pluginId, {
          dispose: () => {
            (aiService as any).unregisterAIPersona?.(personaId, pluginId);
          },
        });
      }
    }),
    listAIPersonas: createSafeFunction(() => (aiService as any).listAIPersonas?.() ?? []),
    unregisterAIPersona: createSafeFunction((id: string) => {
      return (aiService as any).unregisterAIPersona?.(id, pluginId);
    }),
  } as IAIService;
}

// ── buildContext ────────────────────────────────────────────────────────────

/**
 * 从 ServiceRegistry 构建安全的 PluginContext。
 *
 * D-04: 异步构建，接收 ServiceRegistry、ResourceTracker、pluginId、Manifest
 * D-05: 每个 IService 的 register/subscribe 方法自动调用 tracker.track()
 * D-06: ctx.services 被 Object.freeze() 冻结
 * D-07: 包装器函数通过 createSafeFunction 切断原型链
 *
 * @param serviceRegistry - DI 容器，提供 7 个 IService 实例
 * @param tracker - 资源追踪器，管理插件生命周期内的 disposable 资源
 * @param pluginId - 插件标识符（manifest.id）
 * @param manifest - 插件 manifest 元数据
 * @param db - SQLite 数据库实例（用于 storage 包装器的键空间隔离）
 * @returns 完整的、安全包装的 PluginContext
 */
export async function buildContext(
  serviceRegistry: ServiceRegistry,
  tracker: ResourceTracker,
  pluginId: string,
  manifest: Manifest,
  db: any,
  skipTokens?: Set<string>, // Phase 6 (D-12): incompatible optional token names
  contributionRegistry?: ContributionRegistry, // V3.0: 贡献点注册表引用
): Promise<PluginContext> {
  // 1. 从 DI 容器解析 9 个 IService（7 个核心 + 2 个积分 v0.1.12 起的 points 系统）
  const commandBusService = await serviceRegistry.resolve(ICommandBusServiceToken);
  const eventBusService = await serviceRegistry.resolve(IEventBusServiceToken);
  const actionRegistryService = await serviceRegistry.resolve(IActionRegistryServiceToken);
  const capabilityService = await serviceRegistry.resolve(ICapabilityServiceToken);
  const processService = await serviceRegistry.resolve(IProcessServiceToken);
  const storageService = await serviceRegistry.resolve(IStorageServiceToken);
  const aiService = await serviceRegistry.resolve(IAIServiceToken);
  // Points 服务采用 tryResolve：未注册的降级为 null（沿用 D-12 sentinel 设计）。
  // 测试或部分部署可能不启用积分子系统；生产环境 kernel 会注册。
  const pointsDimensionRegistry = await serviceRegistry.tryResolve(IPointsDimensionRegistryToken);
  const pointsLedgerService = await serviceRegistry.tryResolve(IPointsLedgerServiceToken);
  const rosterService = await serviceRegistry.tryResolve(IClassRosterServiceToken);
  const lessonOutlineService = await serviceRegistry.tryResolve(ILessonOutlineServiceToken);
  const assignmentSubmissionService = await serviceRegistry.tryResolve(IAssignmentSubmissionServiceToken);
  const xueanActivityProgressService = await serviceRegistry.tryResolve(IXueanActivityProgressServiceToken);
  const progressReadService = await serviceRegistry.tryResolve(IProgressReadServiceToken);
  const lessonReportService = await serviceRegistry.tryResolve(ILessonReportServiceToken);
  const classroomSelfMessageService = await serviceRegistry.tryResolve(IClassroomSelfMessageServiceToken);

  // 2. 逐个包装 IService — 应用 createSafeFunction + ResourceTracker 集成
  const wrappedCommandBus = wrapCommandBus(commandBusService, tracker, pluginId, manifest.id, actionRegistryService);
  const wrappedEventBus = wrapEventBus(eventBusService, tracker, pluginId, manifest);
  const wrappedProcessManager = wrapProcessManager(
    processService,
    tracker,
    pluginId,
    // 归属查询走 IProcessService.getProcessOwner（内存 Map + processes.plugin_id 列）。
    // 可选方法，mock 或旧部署可缺省 —— 缺省时 isOwnProcess 退化为「不拦截」，与旧行为一致。
    typeof processService.getProcessOwner === 'function'
      ? (processId: string) => processService.getProcessOwner!(processId)
      : undefined,
  );
  const wrappedActionRegistry = wrapActionRegistry(actionRegistryService, tracker, pluginId, manifest.id);
  const wrappedCapability = wrapCapability(capabilityService);
  const wrappedStorage = wrapStorage(storageService, db, manifest.id);
  const wrappedAI = wrapAI(aiService, pluginId, tracker, manifest.capabilitiesProposed);
  // Points 包装仅在服务已注册时生效；未注册则取 null（plugin 可检查 === null 降级）。
  const wrappedPointsDimension = pointsDimensionRegistry
    ? wrapPointsDimensionRegistry(pointsDimensionRegistry, tracker, pluginId)
    : null;
  const wrappedPointsLedger = pointsLedgerService
    ? wrapPointsLedgerService(pointsLedgerService, pluginId, manifest.capabilitiesProposed)
    : null;
  const wrappedRoster = rosterService
    ? wrapRosterService(rosterService, pluginId, manifest.capabilitiesProposed)
    : null;
  const wrappedLessonOutline = lessonOutlineService
    ? wrapLessonOutlineService(lessonOutlineService, pluginId, manifest.capabilitiesProposed)
    : null;
  const wrappedAssignmentSubmission = assignmentSubmissionService
    ? wrapAssignmentSubmissionService(assignmentSubmissionService, pluginId, manifest.capabilitiesProposed)
    : null;
  const wrappedXueanActivityProgress = xueanActivityProgressService
    ? wrapXueanActivityProgressService(xueanActivityProgressService, pluginId, manifest.capabilitiesProposed)
    : null;
  const wrappedProgressRead = progressReadService
    ? wrapProgressReadService(progressReadService, pluginId, manifest.capabilitiesProposed)
    : null;
  const wrappedLessonReport = lessonReportService
    ? wrapLessonReportService(lessonReportService, pluginId, manifest.capabilitiesProposed)
    : null;
  const wrappedClassroomSelfMessage = classroomSelfMessageService
    ? wrapClassroomSelfMessageService(classroomSelfMessageService, pluginId, manifest.capabilitiesProposed)
    : null;

  // 3. 冻结包装对象的原型链（迁移自 PluginRuntime lines 512-518）
  Object.setPrototypeOf(wrappedCommandBus, null);
  Object.setPrototypeOf(wrappedEventBus, null);
  Object.setPrototypeOf(wrappedProcessManager, null);
  Object.setPrototypeOf(wrappedActionRegistry, null);
  Object.setPrototypeOf(wrappedCapability, null);
  Object.setPrototypeOf(wrappedStorage, null);
  Object.setPrototypeOf(wrappedAI, null);

  // 4. 构建 services 容器并冻结（D-06）
  if (manifest) {
    const allTokens = [
      ...(Array.isArray(manifest.requires) ? manifest.requires : []),
      ...(Array.isArray(manifest.optional) ? manifest.optional : []),
    ];
    for (const rawToken of allTokens) {
      const lastAt = rawToken.lastIndexOf('@');
      const tokenName = lastAt > 0 ? rawToken.slice(0, lastAt) : rawToken;
      warnDeprecation('service', tokenName, manifest.id || pluginId);
    }
  }

  const services = {
    commandBus: wrappedCommandBus,
    eventBus: wrappedEventBus,
    actionRegistry: wrappedActionRegistry,
    capability: wrappedCapability,
    processManager: wrappedProcessManager,
    storage: wrappedStorage,
    ai: wrappedAI,
    pointsDimension: wrappedPointsDimension,
    pointsLedger: wrappedPointsLedger,
    roster: wrappedRoster,
    lessonOutline: wrappedLessonOutline,
    assignmentSubmission: wrappedAssignmentSubmission,
    xueanActivityProgress: wrappedXueanActivityProgress,
    progressRead: wrappedProgressRead,
    lessonReport: wrappedLessonReport,
    classroomSelfMessage: wrappedClassroomSelfMessage,
  };

  // === Phase 6: Null out incompatible optional service keys (D-12) =============
  // skipTokens contains token names from checkSemVerCompatibility.
  // Map token names (e.g. '@openlearn/core:ICommandBusService') to services
  // object keys (e.g. 'commandBus') and null them before freeze.
  // Plugin can check: if (ctx.services.thatService === null) { /* degrade */ }
  if (skipTokens && skipTokens.size > 0) {
    const TOKEN_TO_SERVICE_KEY: Record<string, keyof typeof services> = {
      '@openlearn/core:ICommandBusService': 'commandBus',
      '@openlearn/core:IEventBusService': 'eventBus',
      '@openlearn/core:IActionRegistryService': 'actionRegistry',
      '@openlearn/core:ICapabilityService': 'capability',
      '@openlearn/core:IProcessService': 'processManager',
      '@openlearn/core:IStorageService': 'storage',
      '@openlearn/core:IAIService': 'ai',
      '@openlearn/core:IPointsDimensionRegistry': 'pointsDimension',
      '@openlearn/core:IPointsLedgerService': 'pointsLedger',
      '@openlearn/core:IClassRosterService': 'roster',
      '@openlearn/core:ILessonOutlineService': 'lessonOutline',
      '@openlearn/core:IAssignmentSubmissionService': 'assignmentSubmission',
      '@openlearn/core:IXueanActivityProgressService': 'xueanActivityProgress',
      '@openlearn/core:IProgressReadService': 'progressRead',
      '@openlearn/core:ILessonReportService': 'lessonReport',
      '@openlearn/core:IClassroomSelfMessageService': 'classroomSelfMessage',
    };
    for (const tokenName of skipTokens) {
      const serviceKey = TOKEN_TO_SERVICE_KEY[tokenName];
      if (serviceKey) {
        // TypeScript: PluginContext.services types don't include null for each IService.
        // Type assertion is acceptable -- the null is a runtime sentinel for plugin
        // degradation checks (D-12). Plugin code checks with `=== null`.
        services[serviceKey] = null as never;
      } else {
        console.warn(`[PluginHost] Cannot skip unknown token: ${tokenName}`);
      }
    }
  }
  // =============================================================================

  Object.freeze(services);

  // 声明式服务端扩展（Issue IKZWW7 · P1）：schedules / automations / ai_tools。
  // 全部经上面的包装层注册，停用时由 ResourceTracker 统一回收。
  await applyDeclarativeExtensions({
    pluginId,
    manifest,
    commandBus: services.commandBus,
    eventBus: services.eventBus,
    actionRegistry: services.actionRegistry,
    processManager: services.processManager,
    log: {
      warn: (message) => console.warn(`[PluginHost] plugin "${manifest?.id ?? pluginId}" ${message}`),
    },
  });

  // 5. 构建插件自建表 API（v5.1）
  const tablePrefix = pluginTablePrefix(pluginId, manifest?.id);

  const dbApi: PluginDatabaseAPI = {
    async ensureTable(tableName: string, schema: string) {
      // SEC: tableName / schema 由插件提供，属不可信输入，必须先校验再拼接
      assertSafeSqlIdentifier(tableName, 'ensureTable(tableName)');
      assertSafeCreateTableSchema(schema);
      const fullName = tablePrefix + tableName;
      db.exec(`CREATE TABLE IF NOT EXISTS ${fullName} (${schema})`);
    },
    table(tableName: string) {
      assertSafeSqlIdentifier(tableName, 'table(tableName)');
      return tablePrefix + tableName;
    },
    async dropAllTables() {
      const tables = db
        .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name LIKE ?`)
        .all(tablePrefix + '%') as { name: string }[];
      for (const t of tables) {
        // SEC: 表名来自 sqlite_master，仍二次校验后再拼进 DDL
        if (!/^plugin_[A-Za-z0-9_]+$/.test(t.name)) continue;
        db.exec(`DROP TABLE IF EXISTS ${t.name}`);
      }
    },
    async migrate(targetVersion: number, upgradeFn: (db: any) => Promise<void> | void) {
      db.exec(`CREATE TABLE IF NOT EXISTS plugin_migrations (plugin_id TEXT PRIMARY KEY, version INTEGER NOT NULL)`);
      const row = db.prepare(`SELECT version FROM plugin_migrations WHERE plugin_id = ?`).get(pluginId) as
        { version: number } | undefined;
      const currentVersion = row ? row.version : 0;
      if (currentVersion < targetVersion) {
        db.exec('BEGIN IMMEDIATE');
        try {
          await upgradeFn(db);
          db.prepare(`INSERT OR REPLACE INTO plugin_migrations (plugin_id, version) VALUES (?, ?)`).run(
            pluginId,
            targetVersion,
          );
          db.exec('COMMIT');
        } catch (err) {
          try {
            db.exec('ROLLBACK');
          } catch {
            // 忽略 ROLLBACK 在已回滚状态下的异常
          }
          throw err;
        }
      }
    },
  };

  const pluginLogger = createLogger(`Plugin:${manifest.id || pluginId}`);
  const pluginLog: IPluginLogger = {
    debug(message, meta) {
      pluginLogger.debug({ meta }, message);
    },
    info(message, meta) {
      pluginLogger.info({ meta }, message);
    },
    warn(message, meta) {
      pluginLogger.warn({ meta }, message);
    },
    error(message, meta) {
      pluginLogger.error({ meta }, message);
    },
  };

  // 5.6. V3.0: 配置服务
  const configService = new ConfigService(db, manifest);
  configService.loadFromDB();

  // 5.7. 构建贡献点访问器（V3.0）
  const contributionsAccessor: ContributionAccessor = {
    list() {
      if (contributionRegistry) {
        return contributionRegistry.summary(manifest.id);
      }
      // Fallback: 从 manifest 直接构建（无 registry 时，如测试环境）
      const contributes = (manifest as any).contributes as Record<string, any[]> | undefined;
      if (!contributes) return [];
      return Object.entries(contributes)
        .filter(([, configs]) => configs && configs.length > 0)
        .map(([slot, configs]) => ({
          slot,
          count: configs.length,
          items: configs.map((c: any) => ({ id: c.id, label: c.label ?? c.name ?? c.id })),
        }));
    },
  };

  // 5.8. RESTful API 路由支持（V5.2）
  // Issue #140：插件路由数据范围声明的迁移期告警。未声明 scope 的路由只告警、
  // 不拒绝请求，避免已装插件新约束突然失效；下一大版本再默认拒绝。
  const httpRouter = new PluginHttpRouter({
    pluginId: manifest.id,
    onUnscopedRoute: ({ method, pattern }) => {
      pluginLogger.warn(
        { method, pattern, pluginId: manifest.id },
        `[RouteScope] 插件 ${manifest.id} 的路由 ${method} ${pattern} 未声明数据范围（迁移期仅告警）`,
      );
    },
  });
  tracker.track(pluginId, {
    dispose: () => {
      httpRouter.clear();
    },
  });

  // 6. 构建完整的 PluginContext
  return {
    services,
    pluginId,
    manifest,
    http: httpRouter,
    resolve: <T>(token: string | Token<T>): Promise<T> => {
      if (typeof token === 'string') {
        // 审计 E-2：字符串入参只在 SDK 已承诺的 Token 白名单内放行。
        //
        // 修复前这里直接 `resolveByName(token)` —— ServiceRegistry 的
        // resolveByName 是纯粹的 `registry.get(name)`、无门禁。插件知道任意
        // 内部 token 名（LessonEngine / ClassroomRuntime / Presence 等 20+ 个
        // 内核服务）即可拿到实例，inline 模式下没有任何 allowlist
        // （worker 模式有 computeAllowedWorkerTokens 兜底）。
        //
        // Token 对象路径不受影响：插件必须 import SDK 导出的常量才拿得到对象。
        if (!PLUGIN_RESOLVABLE_TOKEN_NAMES.has(token)) {
          throw new Error(
            `[PluginHost] Plugin "${manifest.id}" cannot resolve "${token}" by name. ` +
              `Use the Token object imported from @openlearn/plugin-sdk, or one of the ` +
              `SDK-exported Token names.`,
          );
        }
        // Issue #327：字符串路径也必须过代理 —— 否则按名字解析的插件会绕过回收拦截。
        return serviceRegistry
          .resolveByName(token)
          .then(
            (raw) =>
              wrapPluginRuntimeService(raw, token, tracker, pluginId, manifest.id, manifest.capabilitiesProposed) as T,
          );
      }
      // Issue #327：课堂阶段门禁 / 课堂互动提供者只能经 ctx.resolve 拿到，
      // 它们不进 ResourceTracker —— 在这里做 per-plugin 代理，dispose 时精确注销。
      return serviceRegistry
        .resolve(token)
        .then(
          (raw) =>
            wrapPluginRuntimeService(
              raw,
              token.name,
              tracker,
              pluginId,
              manifest.id,
              manifest.capabilitiesProposed,
            ) as T,
        );
    },
    // V3.2: 插件向 DI 容器提供服务（对应 manifest.provides）
    provide: async <T>(token: Token<T>, instance: T): Promise<void> => {
      // 验证 token.name 在 manifest.provides 中声明
      const declared = (manifest as any).provides as string[] | undefined;
      if (!declared || !declared.includes(token.name)) {
        throw new Error(
          `[PluginHost] Plugin "${pluginId}" attempted to provide "${token.name}" ` +
            `which is not declared in manifest.provides. ` +
            `Add it to manifest.provides: [${declared?.join(', ') ?? ''}]`,
        );
      }
      // V3.2: 使用插件传入的 Token（含 version），不再硬编码 '1.0.0'
      await serviceRegistry.register(token, instance);
      // 跟踪清理
      tracker.track(pluginId, {
        dispose: () => {
          serviceRegistry.unregister(token).catch(() => {});
        },
      });
    },
    db: dbApi,
    log: pluginLog,
    config: configService,
    contributions: contributionsAccessor,
    i18n: {
      t: (key: string, defaultValueOrParams?: string | Record<string, any>, maybeParams?: Record<string, any>) => {
        let defaultValue: string | undefined;
        let params: Record<string, any> | undefined;
        if (typeof defaultValueOrParams === 'string') {
          defaultValue = defaultValueOrParams;
          params = maybeParams;
        } else if (defaultValueOrParams && typeof defaultValueOrParams === 'object') {
          params = defaultValueOrParams;
          if (maybeParams && typeof maybeParams === 'object' && 'defaultValue' in maybeParams) {
            defaultValue = (maybeParams as any).defaultValue;
          }
        }

        let targetPluginId = pluginId;
        let subKey = key;
        if (key.includes(':')) {
          const colonIdx = key.indexOf(':');
          targetPluginId = key.substring(0, colonIdx);
          subKey = key.substring(colonIdx + 1);
        }

        const localesDecl = contributionRegistry?.getLocales(targetPluginId);
        if (localesDecl) {
          const lang = 'zh';
          if (localesDecl[lang] && typeof localesDecl[lang] === 'object') {
            const val = (localesDecl[lang] as Record<string, string>)[subKey];
            if (val !== undefined) {
              return interpolate(val, params);
            }
          }
        }

        if (defaultValue !== undefined && defaultValue !== null) {
          return interpolate(defaultValue, params);
        }

        return friendlyFormatKey(subKey);
      },
      getLanguage: () => 'zh',
    },
    require: (moduleName: string) => {
      if (!PLUGIN_SHARED_MODULES.includes(moduleName as any)) {
        throw new Error(
          `Plugin "${pluginId}" cannot require "${moduleName}". ` +
            `Allowed modules: ${PLUGIN_SHARED_MODULES.join(', ')}`,
        );
      }
      if (!sharedModules[moduleName]) {
        throw new Error(`Shared module "${moduleName}" is not registered.`);
      }
      return sharedModules[moduleName];
    },
  };
}

function interpolate(template: string, params?: Record<string, any>): string {
  if (!template || !params) return template;
  return template.replace(/\{([^{}]+)\}/g, (match, key) => {
    const val = params[key.trim()];
    return val !== undefined && val !== null ? String(val) : match;
  });
}

function friendlyFormatKey(rawKey: string): string {
  if (!rawKey) return '';
  let key = rawKey.replace(/^%+|%+$/g, '').trim();
  if (key.includes(':')) {
    key = key.split(':').slice(1).join(':');
  }
  const segments = key.split('.').filter(Boolean);
  const targetSegment = segments.length > 1 ? segments.slice(-2).join(' ') : segments[0] || key;
  return (
    targetSegment
      .replace(/[_-]+/g, ' ')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .split(/\s+/)
      .filter(Boolean)
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ') || rawKey
  );
}
