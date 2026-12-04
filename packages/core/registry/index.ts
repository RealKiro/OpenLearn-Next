import { stripPluginNamespaceForLookup } from '../plugin-host/plugin-namespace.js';

export interface ActionDescriptor {
  readonly id: string;
  readonly commandType: string;
  readonly description: string;
  readonly inputSchema: any; // JSON Schema directly matching GenAI tool parameters
  readonly capabilityRequired: string;
  readonly isHighRisk?: boolean;
  /**
   * 是否暴露为 AI Agent 的工具。默认 `true`（历史行为）。
   *
   * 设`false` 表示该命令仅程序化可达（HTTP 路由 / commandBus / 插件 ctx.invokeCommand），
   * 但**不出现在 `getAgentTools()` 返回的 functionDeclarations 中**。
   *
   * 与 `isHighRisk` 正交，不可互相替代：
   * - `isHighRisk` 只决定是否需要人工审批，**不影响是否出现在 AI 工具箱**；
   * - `exposeToAgent` 只决定是否出现在 AI 工具箱，**不影响鉴权与审批**。
   *
   * 典型用例：`courseware.save_score_config` 会改写成绩计算规则（满分/权重/多次尝试取哪次），
   * 这类命令不应交给 agent 自主决策。
   */
  readonly exposeToAgent?: boolean;
}

export class ActionRegistry {
  private actions = new Map<string, ActionDescriptor>();

  public register(descriptor: ActionDescriptor): void {
    if (this.actions.has(descriptor.id)) {
      throw new Error(`Action ${descriptor.id} is already registered.`);
    }
    const owner = this.getActionByCommandType(descriptor.commandType);
    if (owner) {
      // 一个 commandType 只能有一个 owner：重复注册会让 `getActionByCommandType()`
      // 按「最先注册」的那条做 payload 校验，并在 `getAgentTools()` 里出两条同名工具。
      // 测试环境直接失败，生产至少留痕，避免这类漂移静默存活到运行期。
      const message = `Command type "${descriptor.commandType}" is already registered by action ${owner.id}; ${descriptor.id} cannot claim it again.`;
      if (process.env.VITEST || process.env.NODE_ENV === 'test') {
        throw new Error(message);
      }
      console.warn(`[ActionRegistry] ${message}`);
    }
    this.actions.set(descriptor.id, descriptor);
  }

  public unregister(id: string): void {
    this.actions.delete(id);
  }

  public getAllActions(): ActionDescriptor[] {
    return Array.from(this.actions.values());
  }

  // Returns tools formatted for @google/genai
  public getAgentTools(): any[] {
    const functionDeclarations = Array.from(this.actions.values())
      // `exposeToAgent === false` 的 action 仅程序化可达，不进入 agent 工具箱
      .filter((a) => a.exposeToAgent !== false)
      .map((action) => {
        // Safely replace non-word chars with underscore for function names
        const SafeName = action.commandType.replace(/[^a-zA-Z0-9_\-]/g, '_');

        return {
          name: SafeName,
          description: action.description,
          parameters: action.inputSchema,
        };
      });

    if (functionDeclarations.length === 0) return [];

    return [
      {
        functionDeclarations,
      },
    ];
  }

  public getActionByToolName(toolName: string): ActionDescriptor | undefined {
    return Array.from(this.actions.values()).find((a) => a.commandType.replace(/[^a-zA-Z0-9_\-]/g, '_') === toolName);
  }

  public getActionByCommandType(commandType: string): ActionDescriptor | undefined {
    return Array.from(this.actions.values()).find((a) => a.commandType === commandType);
  }

  /**
   * Descriptor lookup used by the kernel's command dispatch gate.
   *
   * Exact match wins. When the dispatched command type carries a plugin
   * namespace (`@scope/plugin.foo.bar` / `<uuid-v7>.foo.bar`) but no descriptor
   * is registered under that full name, fall back to the plugin's explicitly
   * registered **bare-name alias** (`foo.bar`, id ending in `__raw_alias`).
   *
   * Issue IL08EQ: a third-party plugin's command is dispatched under the
   * fully-qualified `<manifest.id>.<command>` while its ActionDescriptor may be
   * declared under the bare `<command>`. The wrapped registration paths
   * (`wrapActionRegistry` / `ServiceHost`) already auto-register the bare alias;
   * this resolves it at dispatch time without weakening default-deny.
   *
   * Security: the fallback only accepts descriptors whose id ends in
   * `__raw_alias` — i.e. aliases a plugin declared itself. It never falls back
   * to a platform command descriptor, so a plugin cannot borrow another
   * command's capability by prefixing its own handler with that name.
   */
  public resolveActionForDispatch(commandType: string): ActionDescriptor | undefined {
    const exact = this.getActionByCommandType(commandType);
    if (exact) return exact;

    const bare = stripPluginNamespaceForLookup(commandType);
    if (!bare) return undefined;
    return Array.from(this.actions.values()).find((a) => a.id.endsWith('__raw_alias') && a.commandType === bare);
  }

  /** 已登记描述符覆盖的 commandType（去重、只读）。 */
  public listRegisteredCommandTypes(): string[] {
    return Array.from(new Set(Array.from(this.actions.values()).map((a) => a.commandType))).sort();
  }

  /**
   * 给定命令类型里**没有** ActionDescriptor 的那些。
   *
   * 命令总线是 default-deny：这种命令会在用户点击时被 403 `COMMAND_NOT_REGISTERED` 拒绝。
   * 插件激活后用它把「注册了 handler 却忘了登记描述符」提前打成一条 WARN（Issue #369）。
   */
  public listMissingDescriptors(commandTypes: Iterable<string>): string[] {
    const registered = new Set(Array.from(this.actions.values()).map((a) => a.commandType));
    return Array.from(new Set(commandTypes))
      .filter((type) => !registered.has(type))
      .sort();
  }
}
