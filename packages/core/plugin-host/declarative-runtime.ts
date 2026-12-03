/**
 * 声明式运行时扩展（Issue IKZWW7 · P1）。
 *
 * 插件在 manifest 里声明「什么时候做什么」，宿主按 `commandType` 派发命令 ——
 * 纯数据、可跨隔离模式（inline / worker / process 行为一致），不需要插件在
 * activate 里手写 `subscribe` / `registerInterval` / `actionRegistry.register`。
 *
 * 三类贡献：
 *   - `contributes.schedules`：周期任务（`intervalMs`），每次 tick 派发一次命令；
 *   - `contributes.automations`：事件触发（`on` + 可选 `if` 浅匹配），命中后派发命令；
 *   - `contributes.ai_tools`：把一条命令暴露成 AI Agent 工具（能力门禁 `agent:tool`）。
 *
 * 回收：全部经 `buildContext` 传入的**包装层**注册，`ResourceTracker` 在插件停用时
 * 自动注销，本模块不持有额外状态。
 */

import crypto from 'node:crypto';
import type {
  IActionRegistryService,
  ICommandBusService,
  IEventBusService,
  IProcessService,
} from '../di/interfaces.js';
import type { Manifest } from '../esm-loader/manifest-schema.js';
import type { PlatformCommand } from '../command-bus/index.js';
import type { PlatformEvent } from '../event-bus/index.js';
import { CAP_AGENT_TOOL } from '../capability/catalog.js';

export interface DeclarativeRuntimeDeps {
  pluginId: string;
  manifest: Manifest | null | undefined;
  commandBus: Pick<ICommandBusService, 'execute'>;
  eventBus: Pick<IEventBusService, 'subscribe'>;
  actionRegistry: Pick<IActionRegistryService, 'register'>;
  processManager: Pick<IProcessService, 'registerInterval'> | null | undefined;
  log?: { warn: (message: string) => void };
}

interface ScheduleDecl {
  id: string;
  commandType: string;
  intervalMs?: number;
  cron?: string;
  payload?: Record<string, unknown>;
}

interface AutomationDecl {
  id: string;
  on: string;
  run: string;
  if?: Record<string, unknown>;
  payload?: Record<string, unknown>;
}

interface AiToolDecl {
  id: string;
  commandType: string;
  description: string;
  inputSchema?: Record<string, unknown>;
}

/** 最小间隔，避免插件声明 1ms 把事件循环打满（schema 已限，这里再兜一层）。 */
const MIN_INTERVAL_MS = 1_000;

function commandEnvelope(type: string, payload: Record<string, unknown> | undefined): PlatformCommand {
  return {
    id: crypto.randomUUID(),
    type,
    actorId: '',
    payload: payload ?? {},
    timestamp: Date.now(),
  };
}

/** `if` 为浅匹配：事件 `payload` 上同名键全等才算命中。 */
function matchesCondition(condition: Record<string, unknown> | undefined, event: PlatformEvent): boolean {
  if (!condition) return true;
  const payload = (event as { payload?: unknown }).payload;
  if (!payload || typeof payload !== 'object') return false;
  return Object.entries(condition).every(([key, expected]) => (payload as Record<string, unknown>)[key] === expected);
}

export async function applyDeclarativeExtensions(deps: DeclarativeRuntimeDeps): Promise<void> {
  const contributes = (deps.manifest?.contributes ?? {}) as Record<string, unknown>;
  const warn = deps.log?.warn ?? ((message: string) => console.warn(message));
  const pluginLabel = deps.manifest?.id ?? deps.pluginId;

  // ── schedules ────────────────────────────────────────────────────────
  const schedules = Array.isArray(contributes.schedules) ? (contributes.schedules as ScheduleDecl[]) : [];
  for (const entry of schedules) {
    if (!deps.processManager) {
      warn(`schedules "${entry.id}" 已跳过：当前运行模式未注入 ProcessManager`);
      continue;
    }
    if (!entry.intervalMs || entry.intervalMs < MIN_INTERVAL_MS) {
      // cron 解析需要额外依赖，本轮不引入；显式提示而不是静默不跑。
      warn(`schedules "${entry.id}" 已跳过：目前只支持 intervalMs（>=${MIN_INTERVAL_MS}），cron 尚未实现`);
      continue;
    }
    try {
      await deps.processManager.registerInterval(
        `plugin:${pluginLabel}:${entry.id}`,
        entry.intervalMs,
        () => {
          void deps.commandBus.execute(commandEnvelope(entry.commandType, entry.payload)).catch((error: unknown) => {
            warn(`schedules "${entry.id}" 命令执行失败：${String(error)}`);
          });
        },
        deps.pluginId,
      );
    } catch (error) {
      warn(`schedules "${entry.id}" 注册失败：${String(error)}`);
    }
  }

  // ── automations ──────────────────────────────────────────────────────
  const automations = Array.isArray(contributes.automations) ? (contributes.automations as AutomationDecl[]) : [];
  for (const entry of automations) {
    try {
      await deps.eventBus.subscribe(entry.on, (event: PlatformEvent) => {
        if (!matchesCondition(entry.if, event)) return;
        void deps.commandBus.execute(commandEnvelope(entry.run, entry.payload)).catch((error: unknown) => {
          warn(`automations "${entry.id}" 命令执行失败：${String(error)}`);
        });
      });
    } catch (error) {
      warn(`automations "${entry.id}" 订阅失败：${String(error)}`);
    }
  }

  // ── ai_tools ─────────────────────────────────────────────────────────
  const aiTools = Array.isArray(contributes.ai_tools) ? (contributes.ai_tools as AiToolDecl[]) : [];
  for (const entry of aiTools) {
    try {
      await deps.actionRegistry.register({
        id: `${pluginLabel}:${entry.id}`,
        commandType: entry.commandType,
        description: entry.description,
        // 无 schema 时给一个空对象 schema，避免模型侧拿到 undefined 参数定义。
        inputSchema: entry.inputSchema ?? { type: 'object', properties: {} },
        capabilityRequired: CAP_AGENT_TOOL,
      });
    } catch (error) {
      warn(`ai_tools "${entry.id}" 注册失败：${String(error)}`);
    }
  }
}
