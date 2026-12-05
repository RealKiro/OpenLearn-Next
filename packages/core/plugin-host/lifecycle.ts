/**
 * PluginHost · lifecycle 层（L-2 阶段 2）。
 *
 * `PluginHostLifecycle` 继承 `PluginHostHttp`。链序约束见 `base.ts` 的说明。
 */

import crypto from 'node:crypto';
import { PluginHostHttp } from './http.js';
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'node:url';
import { EsmLoader } from '../esm-loader/esm-loader.js';
import type { PluginModule } from '../esm-loader/esm-loader.js';
import { EsmLoadTimeoutError, EsmActivationError } from '../esm-loader/errors.js';
import { manifestSchema } from '../esm-loader/manifest-schema.js';
import type { Manifest } from '../esm-loader/manifest-schema.js';
import { ResourceTracker } from './resource-tracker.js';
import { buildContext } from './context-builder.js';
import { runPluginDeclarativeMigrations } from './declarative-migrator.js';
import { pluginTablePrefix } from './plugin-tables.js';
import {
  normalizeExecutionMode,
  requiresIsolatedExecution,
  requiresProcessIsolation,
  type PluginExecutionMode,
} from './types.js';
import { compose } from './middleware.js';
import { PluginState } from './types.js';
import type { PluginContext, MiddlewareContext } from './types.js';
import { IllegalStateTransitionError, PluginActivateError, PluginDeactivateTimeoutError } from './errors.js';
import { assertPlatformCompatibility } from './platform-compat.js';
import {
  IActionRegistryServiceToken,
  IAIServiceToken,
  ICapabilityServiceToken,
  ICommandBusServiceToken,
  IEventBusServiceToken,
} from '../di/interfaces.js';
import type { IAIService, ICapabilityService, IEventBusService } from '../di/interfaces.js';
import { isTrustedInProcessPlugin } from './execution-policy.js';
import { isBlockedPluginCapability, isCapabilityApproved } from './plugin-grants.js';
import { CAP_AI_PERSONA, validateManifestCapabilities } from '../capability/catalog.js';
import { recordSecurityAudit } from '../observability/audit-log.js';
import { WorkerManager } from '../worker-runtime/worker-manager.js';
import { ACTIVATION_TIMEOUT_MS, DEACTIVATION_TIMEOUT_MS } from './base.js';
import type { PluginHost } from './index.js';

export abstract class PluginHostLifecycle extends PluginHostHttp {
  /**
   * 激活插件。
   *
   * 方法 2: activatePlugin(pluginId: string): Promise<void>
   *
   * D-10, D-11, D-12：完整激活流程，含超时保护和失败回滚。
   *
   * 遵循 RESEARCH.md lines 446-514 的精确数据流：
   * 1. 验证状态转换 INSTALLED/INACTIVE/ERROR → ACTIVATING
   * 2. 设置状态为 ACTIVATING
   * 3. 从 DB 加载插件源码
   * 4. EsmLoader.load() 获取模块导出
   * 5. 提取 manifest、activate（支持 default export 和具名导出）
   * 6. manifestSchema.parse() 校验 schema
   * 7. buildContext() 构建 PluginContext
   * 8. capabilityService.grant() 授予能力
   * 9. Promise.race([activate(ctx), timeout]) 5 秒超时
   * 10. 成功：状态 → ACTIVE，存储实例，DB UPDATE
   * 11. 失败（D-12）：状态 → ERROR，disposeAll 回滚，revokeAll 撤销能力，重新抛出错误
   *
   * @param pluginId - 插件标识符
   * @throws PluginActivateError / EsmActivationError / IllegalStateTransitionError
   */
  async activatePlugin(pluginId: string, options?: { mode?: PluginExecutionMode }): Promise<void> {
    pluginId = this.resolvePluginUuid(pluginId);

    // Join in-flight activation instead of throwing activating → activating
    const inflight = this.inflightActivate.get(pluginId);
    if (inflight) return inflight;

    const task = this.activatePluginExclusive(pluginId, options);
    this.inflightActivate.set(pluginId, task);
    try {
      await task;
    } finally {
      if (this.inflightActivate.get(pluginId) === task) {
        this.inflightActivate.delete(pluginId);
      }
    }
  }

  protected async activatePluginExclusive(pluginId: string, options?: { mode?: PluginExecutionMode }): Promise<void> {
    // 进入新的生命周期：清除 ResourceTracker 的「已关闭」标记（审计 H-3）。
    //
    // 必须在此处（而非仅首次安装）调用 —— 上一次 activate 若因 5s 超时被 disposeAll，
    // 该标记会保留；若不重置，本次 activate 注册的所有资源都会被立即 dispose，
    // 插件将永远无法正常启动。
    this.resourceTracker.reopen(pluginId);

    // Recover orphaned transient state left by a crashed/aborted previous attempt
    if (this.pluginStates.get(pluginId) === PluginState.ACTIVATING) {
      console.warn(`[PluginHost] Recovering stuck ACTIVATING state for "${pluginId}" → ERROR before retry`);
      this.setPluginState(pluginId, PluginState.ERROR, { persistDb: true });
    }

    // Phase 5: Dual-mode activation — check if worker mode is requested
    // L-1 P1 阶段 3：mode 归一化后再分流。
    //
    // 归一化是必要的：mode 有三个来源（调用参数、DB 的 execution_mode 列、
    // manifest.executionMode），后两者都是任意字符串。归一化把未知值收敛到
    // 'inline'，避免一个脏字符串让插件悄悄走错隔离路径。
    const requestedMode = normalizeExecutionMode(options?.mode ?? this.getExecutionMode(pluginId));
    const decision = this.resolveRuntimeExecutionMode(pluginId, requestedMode);
    if (decision.coerced) {
      console.warn(`[PluginHost] ${decision.reason}`);
      this.persistExecutionMode(pluginId, decision.mode);
    }
    const mode = decision.mode;
    // 'worker' 与 'process' 都走隔离路径，区别在 WorkerManager 选哪种原语。
    // 刻意合成一个分支而不是各写一条：两条路径的激活前检查、能力授予、
    // serviceHost 装配完全相同，拆开必然产生漂移。
    //
    // 判据用 requiresIsolatedExecution 而不是字面量 `=== 'worker'`（审计 F-1）：
    // 停用/卸载/热切换/热重载四处曾只认 'worker'，导致 process 模式的插件
    // 停用后子进程泄漏、热重载后降级为 inline —— 全是不报错的静默失效。
    if (requiresIsolatedExecution(mode)) {
      return this.activateWorker(pluginId, mode);
    }

    // 1. 获取当前状态并验证转换
    const currentState = this.pluginStates.get(pluginId) ?? PluginState.INSTALLED;
    this.validateTransition(pluginId, currentState, PluginState.ACTIVATING);

    // 2. 设置状态为 ACTIVATING
    this.setPluginState(pluginId, PluginState.ACTIVATING);

    // Phase 8: preloaded（内置插件）与 DB（安装插件）两条 inline 路径分派。
    //
    // 审计 P1：本方法原约 310 行，把三分支（preloaded / ESM / worker）+ 依赖
    // 检查 + 能力授予 + 中间件 + 超时 + 回滚合于一体 —— F-1（process 模式
    // 分流遗漏）与 F-4（inline 停用不注销贡献点）都发生在这个体量里。
    // 现拆为「编排（本节）+ activatePreloaded + activateFromDatabase +
    // loadPluginModule + resolveActivationGuards + runActivatePipeline +
    // grant/revokeCapabilities」，各方法单一职责、独立可测。
    // Issue #369：命令契约自检。只有 inline 路径的 handler 才注册在宿主 CommandBus 上，
    // 所以 worker / process 路径不做（那里的 handler 在隔离进程内，看不见也不必看）。
    // 激活前拍快照，激活后做差集 —— 这样动态注册（循环、对象表、包装函数）也能被抓到。
    const commandTypesBefore = this.listHostCommandTypes();

    const preloaded = this.preloadedPlugins.get(pluginId);
    if (preloaded) {
      await this.activatePreloaded(pluginId, preloaded);
      this.auditMissingActionDescriptors(pluginId, commandTypesBefore);
      return;
    }

    await this.activateFromDatabase(pluginId, currentState);
    this.auditMissingActionDescriptors(pluginId, commandTypesBefore);
  }

  /** 宿主 CommandBus 当前注册的命令类型；解析失败返回空集（自检不能影响激活）。 */
  private listHostCommandTypes(): Set<string> {
    try {
      const bus = this.serviceRegistry.resolve(ICommandBusServiceToken) as unknown as {
        listRegisteredCommandTypes?: () => string[];
      };
      return new Set(bus.listRegisteredCommandTypes?.() ?? []);
    } catch {
      return new Set();
    }
  }

  /**
   * 插件激活后的命令契约自检（Issue #369）。
   *
   * 命令总线是 default-deny：handler 有、ActionDescriptor 没有的命令会在用户点击时
   * 403 `COMMAND_NOT_REGISTERED`。静态扫描抓不到循环注册 / 对象表 / `regHandler()` 包装，
   * 所以改为激活后做一次运行时差集，把缺口提前打成立即可见的 WARN。
   *
   * 自检只服务可观测性：任何异常都不能影响激活结果，故整体 try/catch 且只打日志。
   */
  private auditMissingActionDescriptors(pluginId: string, before: Set<string>): void {
    try {
      // 并发激活时差集会把别的插件的 handler 算到本插件头上，直接跳过（顺序重启不受影响）。
      if (this.inflightActivate.size > 1) return;
      const added = Array.from(this.listHostCommandTypes()).filter((type) => !before.has(type));
      if (added.length === 0) return;
      const registry = this.serviceRegistry.resolve(IActionRegistryServiceToken) as unknown as {
        listMissingDescriptors?: (types: Iterable<string>) => string[];
      };
      const missing = registry.listMissingDescriptors?.(added) ?? [];
      if (missing.length === 0) return;
      console.warn(
        `[PluginHost] 插件 "${pluginId}" 有 ${missing.length} 个命令 handler 没有 ActionDescriptor：` +
          `${missing.join(', ')}。这些命令会被 default-deny 以 403 COMMAND_NOT_REGISTERED 拒绝，` +
          `请为每个 registerHandler 同时注册 actionRegistry.register(...)。`,
      );
    } catch {
      /* 自检失败不影响激活 */
    }
  }

  /**
   * preloaded 插件的激活（Phase 8，内置插件路径）。
   *
   * 与 ESM 路径的**有意差异**（拆分时逐条保留，勿「顺手统一」）：
   * - 失败时抛 `EsmActivationError`（包装原错误），ESM 路径原样 rethrow；
   * - 成功副作用（实例入库 + ACTIVE）在中间件管道**之后**执行，
   *   ESM 路径在管道内（afterActivate 中间件之前）；
   * - 声明进程归属（B-5）只在此路径 —— ESM 路径缺失是一项**已知不对称**，
   *   见下方 TODO。
   */
  private async activatePreloaded(
    pluginId: string,
    preloaded: {
      manifest: any;
      activate: (ctx: PluginContext) => Promise<void>;
      deactivate?: () => Promise<void>;
      onStudentExport?: (studentId: string) => Promise<unknown> | unknown;
      onStudentDelete?: (studentId: string) => Promise<void> | void;
      migrationsDir?: string;
    },
  ): Promise<void> {
    const manifest = preloaded.manifest;
    const activate = preloaded.activate;
    const deactivate = preloaded.deactivate;
    const actorId = `plugin:${manifest.id}`;

    try {
      manifestSchema.parse(manifest);

      if (preloaded.migrationsDir && fs.existsSync(preloaded.migrationsDir)) {
        runPluginDeclarativeMigrations(this.db, pluginId, preloaded.migrationsDir, {
          tablePrefix: pluginTablePrefix(pluginId),
        });
      }

      const { skipTokens } = this.resolveActivationGuards(manifest, pluginId);
      // B-5：在构建上下文**之前**声明进程归属，否则本插件 spawn 的任务会被
      // 记到上一个声明者名下（归属列/内存 Map 都是同步写入，见 setPluginOwner 注释）。
      await this.declareProcessOwnership(pluginId);
      const ctx = await buildContext(
        this.serviceRegistry,
        this.resourceTracker,
        pluginId,
        manifest,
        this.db,
        skipTokens,
        this.contributionRegistry,
      );

      await this.grantCapabilities(actorId, manifest.capabilitiesProposed ?? [], {
        official: true,
        keys: [pluginId, manifest.id],
      });

      await this.runActivatePipeline(pluginId, manifest, activate, ctx);
      await this.registerDeclarativePersonas(pluginId, manifest);

      this.pluginInstances.set(pluginId, {
        manifest,
        activate,
        deactivate,
        onStudentExport: typeof preloaded.onStudentExport === 'function' ? preloaded.onStudentExport : undefined,
        onStudentDelete: typeof preloaded.onStudentDelete === 'function' ? preloaded.onStudentDelete : undefined,
        context: ctx,
      });
      this.setPluginState(pluginId, PluginState.ACTIVE, { persistDb: true });
    } catch (err: any) {
      console.error('[PluginHost] Preloaded plugin activation error stack:', err.stack);
      this.setPluginState(pluginId, PluginState.ERROR, { persistDb: true });
      this.resourceTracker.disposeAll(pluginId);
      await this.revokeCapabilities(actorId);
      throw new EsmActivationError(pluginId, err.message);
    }
  }

  /**
   * 已安装插件（DB 行 + 文件系统产物）的激活。
   *
   * @param currentState 进入 ACTIVATING **之前**的状态 —— 仅用于加载失败时
   *   恢复原位（不落在 transient 态）。必须由编排层传入：此刻内存状态已是
   *   ACTIVATING，本方法无法自行还原「之前是什么」。
   */
  private async activateFromDatabase(pluginId: string, currentState: PluginState): Promise<void> {
    // 3. 从 DB 加载插件
    const row = this.db.prepare('SELECT file_path, source_code, manifest FROM plugins WHERE id = ?').get(pluginId) as
      { file_path?: string; source_code: string; manifest: string } | undefined;
    if (!row) {
      this.setPluginState(pluginId, currentState);
      throw new PluginActivateError(pluginId, 'plugin not found in database');
    }

    // 解析已存储的 manifest（用于 actorId 和能力撤销）
    let storedManifest: Manifest;
    try {
      storedManifest = JSON.parse(row.manifest);
    } catch {
      this.setPluginState(pluginId, currentState);
      throw new PluginActivateError(pluginId, 'invalid manifest JSON in database');
    }

    const actorId = `plugin:${storedManifest.id}`;

    try {
      // 4-6. 加载模块、提取导出、合并 manifest、schema 校验
      const {
        manifest: codeManifest,
        activate,
        deactivate,
        onStudentExport,
        onStudentDelete,
      } = await this.loadPluginModule(pluginId, row);

      // Merge stored package manifest (from DB) with code-level manifest to ensure
      // all required fields (e.g. main, requires) are present
      const mergedManifest = { ...storedManifest, ...codeManifest } as Manifest;

      manifestSchema.parse(mergedManifest);

      // 声明式版本化迁移（Issue #142）
      const pluginDir = this.getPluginDir(pluginId);
      const migrationsDir = path.join(pluginDir, 'migrations');
      if (fs.existsSync(migrationsDir)) {
        runPluginDeclarativeMigrations(this.db, pluginId, migrationsDir, {
          tablePrefix: pluginTablePrefix(pluginId),
        });
      }

      const { skipTokens } = this.resolveActivationGuards(mergedManifest, pluginId);

      // B-5：声明进程归属 —— 与 preloaded 路径对齐（P1 收尾）。
      //
      // 此前仅 preloaded 路径调用，ESM 安装的插件激活期 spawn 的任务无归属
      // （currentOwner 是上一个声明者的值或 undefined）⇒ kill 归属校验对它们
      // 退化为不拦截。必须早于 buildContext / activate：归属是同步写入的单值，
      // activate 里 spawn 时它必须已经指向本插件。
      //
      // 注意：这一声明只覆盖「激活期内 spawn」。插件运行期（HTTP handler /
      // 定时器回调）的 spawn 由 wrapProcessManager 显式传 ownerHint=pluginId
      // 保证归属（B-5 加固），不依赖 currentOwner。
      await this.declareProcessOwnership(pluginId);

      // 7. 构建安全的 PluginContext — skipTokens 中指定的可选服务 key 将被设为 null（D-12）
      const ctx = await buildContext(
        this.serviceRegistry,
        this.resourceTracker,
        pluginId,
        mergedManifest,
        this.db,
        skipTokens, // Phase 6 — incompatible optional token names
        this.contributionRegistry,
      );

      // 8. 授予能力。官方插件自动授予非通配能力；第三方只授予管理员已确认的项。
      await this.grantCapabilities(actorId, mergedManifest.capabilitiesProposed ?? [], {
        official: isTrustedInProcessPlugin(mergedManifest.id, process.env, row.file_path),
        keys: [pluginId, mergedManifest.id],
      });

      // 9-11. 中间件管道 + 5s 超时 + 成功副作用（实例入库、ACTIVE、热重载接线）
      // 副作用放在管道内（afterActivate 中间件之前）—— 与 preloaded 路径
      // 「管道之后」的差异是既有行为，拆分时保留。
      await this.runActivatePipeline(pluginId, mergedManifest, activate, ctx, () => {
        this.pluginInstances.set(pluginId, {
          manifest: mergedManifest,
          activate,
          deactivate: typeof deactivate === 'function' ? deactivate : undefined,
          onStudentExport: typeof onStudentExport === 'function' ? onStudentExport : undefined,
          onStudentDelete: typeof onStudentDelete === 'function' ? onStudentDelete : undefined,
          context: ctx,
        });
        this.setPluginState(pluginId, PluginState.ACTIVE, { persistDb: true });

        // 热重载接线：注册到 FileWatcher
        if (this._hotReloadController) {
          const filePath = this.getPluginFilePath(pluginId);
          if (fs.existsSync(filePath)) {
            this._hotReloadController.registerPlugin(pluginId, filePath);
            console.log(`[PluginHost] Hot reload registered for "${pluginId}"`);
          }
        }

        console.log(`[PluginHost] Plugin "${mergedManifest.id}" activated (${pluginId})`);
      });
      await this.registerDeclarativePersonas(pluginId, mergedManifest);
    } catch (err) {
      // D-12: 失败回滚 —— ERROR + disposeAll + 撤销能力 + 原样 rethrow
      this.setPluginState(pluginId, PluginState.ERROR, { persistDb: true });
      this.resourceTracker.disposeAll(pluginId);
      this.pluginInstances.delete(pluginId);
      await this.revokeCapabilities(actorId);

      console.error(`[PluginHost] Plugin "${pluginId}" activate failed:`, err);
      throw err;
    }
  }

  /**
   * 从 DB 行加载插件模块（拆自分支 4-6）。
   *
   * 优先从文件系统 `file://` URL 导入（使 Node.js 能解析 @openlearn/* 等裸
   * 模块），fallback 到 DB source_code 的 data: URL 加载（向后兼容旧格式）。
   *
   * 注意 `process.env.NODE_ENV !== 'test'` 条件：测试环境下**所有**路径都走
   * esmLoader，否则测试会真实 import 磁盘文件（不可控、慢、且测不到 loader 层）。
   */
  private async loadPluginModule(
    pluginId: string,
    row: { file_path?: string; source_code: string },
  ): Promise<{
    manifest: Manifest;
    activate: (ctx: PluginContext) => Promise<void>;
    deactivate?: () => Promise<void>;
    onStudentExport?: (studentId: string) => Promise<unknown> | unknown;
    onStudentDelete?: (studentId: string) => Promise<void> | void;
  }> {
    let mod: PluginModule;
    if (process.env.NODE_ENV !== 'test' && row.file_path && fs.existsSync(row.file_path)) {
      // 使用 file:// URL 直接导入，Node.js 会基于文件所在目录解析裸模块 specifier
      // 附加 ?t= 查询参数绕过 ESM 缓存，确保重新激活时加载最新代码
      // 宿主以 external 方式提供 SDK，先确保插件目录能解析到它
      this.ensureHostSdkResolution();
      const fileUrl = pathToFileURL(row.file_path);
      mod = await import(`${fileUrl.href}?t=${Date.now()}`);
    } else {
      let sourceCode: string;
      if (row.file_path && fs.existsSync(row.file_path)) {
        sourceCode = fs.readFileSync(row.file_path, 'utf-8');
      } else if (row.source_code) {
        sourceCode = row.source_code;
      } else {
        throw new PluginActivateError(pluginId, 'no source code available (file_path or source_code required)');
      }
      mod = await this.esmLoader.load(sourceCode);
    }

    // 提取 manifest 和 activate（支持 default export 和具名导出两种格式）
    const plugin = mod.default ?? mod;
    const manifest = plugin.manifest ?? (mod as any).manifest;
    const activate = plugin.activate ?? (mod as any).activate;
    const deactivate = plugin.deactivate ?? (mod as any).deactivate;
    const onStudentExport = plugin.onStudentExport ?? (mod as any).onStudentExport;
    const onStudentDelete = plugin.onStudentDelete ?? (mod as any).onStudentDelete;

    if (!manifest || !activate) {
      throw new EsmActivationError(pluginId, 'missing manifest or activate function');
    }

    if (typeof activate !== 'function') {
      throw new EsmActivationError(pluginId, 'activate must be a function');
    }

    return { manifest, activate, deactivate, onStudentExport, onStudentDelete };
  }

  /**
   * 激活前的依赖与兼容性守卫（preloaded / ESM 两条路径共用，审计前各写一遍）。
   *
   * - `pluginDependencies` 缺失或未激活 → PluginActivateError（阻塞激活）
   * - `requires` 里的跨插件服务未在提供方 manifest.provides 声明 → 阻塞
   * - Token 版本不兼容 → required 抛错 / optional 收集进返回的 skipTokens（D-12）
   *
   * 统一后抛错的 message 用 `manifest.id`（拆分前 ESM 路径用 mergedManifest.id，
   * 与 stored/code 合并后的 id 相同，语义一致）。
   */
  private resolveActivationGuards(manifest: Manifest, pluginId: string): { skipTokens: Set<string> } {
    // V3.0: 检查插件依赖是否满足（缺失 → ERROR）
    const depCheck = this.checkPluginDependencies(manifest);
    if (depCheck) {
      throw new PluginActivateError(pluginId, depCheck);
    }

    // V3.2: 检查跨插件服务依赖（阻塞激活）
    const serviceCheck = this.checkCrossPluginServices(manifest);
    if (serviceCheck) {
      const items = serviceCheck.unsatisfied.map((u) => `"${u.required}" from ${u.providerId}`).join(', ');
      throw new PluginActivateError(
        pluginId,
        `Plugin "${manifest.id}" requires cross-plugin services: ${items} (not provided)`,
      );
    }

    // Phase 6: Token version compatibility check (D-05, D-12)
    return { skipTokens: this.checkSemVerCompatibility(manifest, pluginId, 'activate') };
  }

  /**
   * 洋葱模型激活管道：beforeActivate → activate（5s 超时）→ afterActivate。
   *
   * 拆前 preloaded / ESM 各写一份完全相同的 compose + race 代码
   * （约 25 行 ×2），任一侧改超时值或中间件顺序都会造成漂移。
   *
   * @param onActivated 激活成功后的副作用钩子。ESM 路径传入（在 afterActivate
   *   中间件之前执行，保持既有行为）；preloaded 路径不传（在管道返回后执行）。
   */
  private async runActivatePipeline(
    pluginId: string,
    manifest: Manifest,
    activate: (ctx: PluginContext) => Promise<void>,
    ctx: PluginContext,
    onActivated?: () => void,
  ): Promise<void> {
    const middlewareCtx: MiddlewareContext = {
      pluginId,
      manifest,
      phase: 'beforeActivate',
      timestamp: Date.now(),
    };
    const before = this.getMiddleware('beforeActivate');
    const after = this.getMiddleware('afterActivate');

    const activatePipeline = compose([
      ...before,
      async (_ctx, next) => {
        await next(); // 执行实际激活
        // 激活成功后执行 afterActivate 中间件
        const afterCtx: MiddlewareContext = { ...middlewareCtx, phase: 'afterActivate' };
        const afterPipeline = compose(after);
        await afterPipeline(afterCtx, async () => {});
      },
    ]);

    await activatePipeline(middlewareCtx, async () => {
      // 激活带 5 秒超时（D-11, T-04-17）
      await Promise.race([
        activate(ctx),
        new Promise<never>((_, reject) =>
          setTimeout(() => {
            reject(new EsmLoadTimeoutError(ACTIVATION_TIMEOUT_MS));
          }, ACTIVATION_TIMEOUT_MS),
        ),
      ]);
      onActivated?.();
    });
  }

  /**
   * 按 manifest.capabilitiesProposed 授予能力（拆前散布在 5 处）。
   * grant 失败必须向上抛 —— 能力缺失时激活出来的插件是半残状态。
   */
  protected async grantCapabilities(
    actorId: string,
    caps: string[],
    opts?: { official?: boolean; keys?: string[] },
  ): Promise<void> {
    if (caps.length === 0) return;
    try {
      // Issue #368：未知能力串（拼错 / 捏造）不会获得任何约束力，静默批准只会让人
      // 以为「声明了就生效」。这里在授权前把它打成 ERROR，附上合法清单入口。
      const { unknown } = validateManifestCapabilities(caps);
      if (unknown.length > 0) {
        console.error(
          `[PluginHost] "${actorId}" 的 manifest 声明了未知能力：${unknown.join(', ')}。` +
            `这些串不会生效（守卫只认 ActionDescriptor.capabilityRequired）。` +
            `合法清单见 packages/core/capability/catalog.ts 与 docs/reference/plugin-capability-matrix.md。`,
        );
      }
      const capService = await this.serviceRegistry.resolve<ICapabilityService>(ICapabilityServiceToken);
      for (const cap of caps) {
        if (typeof cap !== 'string' || isBlockedPluginCapability(cap)) {
          console.warn(`[PluginHost] Refusing wildcard capability "${cap}" for "${actorId}"`);
          continue;
        }
        if (!opts?.official && !isCapabilityApproved(this.db, opts?.keys ?? [], cap)) {
          console.warn(`[PluginHost] Capability "${cap}" for "${actorId}" awaits administrator approval`);
          continue;
        }
        await capService.grant(actorId, cap);
      }
    } catch (capErr) {
      console.error(`[PluginHost] Failed to grant capabilities for "${actorId}":`, capErr);
      throw capErr;
    }
  }

  /**
   * 撤销某 actor 的全部能力（拆前散布在 5 处，其中 3 处静默 swallow）。
   * 统一为「记录日志后继续」—— 撤销失败不该掩盖原始激活/停用错误，
   * 但完全静默会让「能力残留」类问题无从排查。
   */
  /**
   * 消费 manifest.contributes['ai.persona.provider'] 声明式 AI Persona 贡献点（P2）。
   * 必须具备已授予的 `ai:persona` 能力；停用或异常回滚时由 ResourceTracker 自动注销。
   */
  private async registerDeclarativePersonas(pluginId: string, manifest: Manifest): Promise<void> {
    const entries = manifest.contributes?.['ai.persona.provider'];
    if (!Array.isArray(entries) || entries.length === 0) return;

    const actorId = `plugin:${manifest.id}`;
    const capService = await this.serviceRegistry.tryResolve<ICapabilityService>(ICapabilityServiceToken);
    const hasCap = capService ? await capService.check(actorId, CAP_AI_PERSONA) : false;

    if (!hasCap) {
      recordSecurityAudit('plugin.ai_persona_access', {
        pluginId,
        manifestId: manifest.id,
        method: 'contributes:ai.persona.provider',
        count: entries.length,
        hasCapability: false,
        denied: true,
      });
      console.warn(
        `[PluginHost] Plugin "${manifest.id}" declares contributes['ai.persona.provider'] without approved '${CAP_AI_PERSONA}' capability; skipping.`,
      );
      return;
    }

    const aiService = await this.serviceRegistry.tryResolve<IAIService>(IAIServiceToken);
    if (!aiService || typeof (aiService as any).registerAIPersona !== 'function') return;

    for (const raw of entries) {
      if (!raw || typeof raw !== 'object' || typeof (raw as any).id !== 'string') continue;
      const persona = raw as Record<string, unknown>;
      const personaId = String(persona.id);
      const digest = crypto
        .createHash('sha256')
        .update(`${String(persona.instructionZh ?? '')}\n${String(persona.instructionEn ?? '')}`)
        .digest('hex')
        .slice(0, 16);
      recordSecurityAudit('plugin.ai_persona_access', {
        pluginId,
        manifestId: manifest.id,
        method: 'contributes:ai.persona.provider',
        targetId: personaId,
        mode: typeof persona.mode === 'string' ? persona.mode : 'overlay',
        instructionHash: digest,
        hasCapability: true,
      });
      try {
        (aiService as any).registerAIPersona({ ...persona, registeredBy: pluginId });
        this.resourceTracker.track(pluginId, {
          dispose: () => {
            (aiService as any).unregisterAIPersona?.(personaId, pluginId);
          },
        });
      } catch (err) {
        console.warn(`[PluginHost] Failed to register declarative persona "${personaId}" from "${manifest.id}":`, err);
      }
    }
  }

  protected async revokeCapabilities(actorId: string): Promise<void> {
    try {
      const capService = await this.serviceRegistry.resolve<ICapabilityService>(ICapabilityServiceToken);
      await capService.revokeAll(actorId);
    } catch (capErr) {
      console.error(`[PluginHost] Failed to revoke capabilities for "${actorId}":`, capErr);
    }
  }

  // ── Phase 5: Worker-mode activation ─────────────────────────────────────

  /**
   * Worker 模式激活插件。
   *
   * 通过 WorkerManager.createWorker() 创建一个隔离的 Worker 线程，
   * 在 Worker 中加载并激活插件。激活失败时回滚状态。
   */
  private async activateWorker(pluginId: string, mode: 'worker' | 'process' = 'worker'): Promise<void> {
    const currentState = this.pluginStates.get(pluginId) ?? PluginState.INSTALLED;
    this.validateTransition(pluginId, currentState, PluginState.ACTIVATING);
    this.setPluginState(pluginId, PluginState.ACTIVATING);

    const row = this.db.prepare('SELECT file_path, source_code, manifest FROM plugins WHERE id = ?').get(pluginId) as
      { file_path?: string; source_code: string; manifest: string } | undefined;
    if (!row) {
      this.setPluginState(pluginId, currentState);
      throw new PluginActivateError(pluginId, 'plugin not found in database');
    }

    // 读取源码 — 优先文件系统，fallback DB
    const sourceCode: string =
      row.file_path && fs.existsSync(row.file_path) ? fs.readFileSync(row.file_path, 'utf-8') : row.source_code;

    const manifest: Manifest = JSON.parse(row.manifest);
    const actorId = `plugin:${manifest.id}`;

    try {
      // 声明式版本化迁移（Issue #142）
      const pluginDir = this.getPluginDir(pluginId);
      const migrationsDir = path.join(pluginDir, 'migrations');
      if (fs.existsSync(migrationsDir)) {
        runPluginDeclarativeMigrations(this.db, pluginId, migrationsDir, {
          tablePrefix: pluginTablePrefix(pluginId),
        });
      }

      await this.grantCapabilities(actorId, manifest.capabilitiesProposed ?? [], {
        official: isTrustedInProcessPlugin(manifest.id, process.env, row.file_path),
        keys: [pluginId, manifest.id],
      });

      // Resolve EventBus for event forwarding to Worker
      const eventBus = (await this.serviceRegistry.resolve<IEventBusService>(
        IEventBusServiceToken,
      )) as unknown as import('../event-bus/index.js').EventBus;

      // 'process' → 子进程（最小 env）；'worker' → thread（缺省，保持原行为）。
      const isolateKind = requiresProcessIsolation(mode) ? 'process' : 'thread';

      // 隔离模式下插件代码由子进程/线程从 `<pluginsDir>/<id>/index.js` 直接 import，
      // 裸模块 `@openlearn/plugin-sdk` 只能沿该目录向上解析。此前这条链接**只在
      // inline 激活路径**（loadPluginModule）里建立，于是「全新数据目录 + 只有隔离插件」
      // 的场景必然 ERR_MODULE_NOT_FOUND（实测于 Issue #147 升级回归：三个第三方插件
      // 全部因解析不到 SDK 而 state=error）。激活任何隔离插件前都先补齐链接。
      this.ensureHostSdkResolution();

      const { transport, serviceHost } = await this.workerManager.createWorker(
        pluginId,
        manifest,
        sourceCode,
        (await import('../worker-runtime/worker-manager.js')).ALL_SERVICE_TOKENS,
        eventBus,
        this.getPluginDir(pluginId),
        undefined,
        { isolateKind },
      );

      this.pluginInstances.set(pluginId, {
        manifest,
        activate: undefined,
        deactivate: undefined,
        workerRef: { transport, serviceHost },
      });
      await this.registerDeclarativePersonas(pluginId, manifest);
      this.setPluginState(pluginId, PluginState.ACTIVE, { persistDb: true });
      console.log(`[PluginHost] Plugin "${manifest.id}" activated in ${isolateKind} mode (${pluginId})`);
    } catch (err) {
      this.setPluginState(pluginId, PluginState.ERROR, { persistDb: true });
      this.resourceTracker.disposeAll(pluginId);
      this.pluginInstances.delete(pluginId);
      await this.revokeCapabilities(actorId);
      throw err;
    }
  }

  /**
   * 停用插件。
   * 停用插件。
   *
   * 方法 3: deactivatePlugin(pluginId: string): Promise<void>
   *
   * D-09, D-11：带超时保护的停用流程，无论成功或失败均强制清理资源。
   *
   * 遵循 RESEARCH.md lines 522-548 的精确数据流：
   * 1. 如果 UNINSTALLED 或未找到，静默返回
   * 2. 验证状态转换 ACTIVE → DEACTIVATING
   * 3. 设置状态为 DEACTIVATING
   * 4. 获取 plugin 实例
   * 5. 如果有 deactivate 函数：Promise.race([deactivate(), timeout])
   * 6. finally 块（D-09）：无论成功/超时/错误 — 始终执行：
   *    - resourceTracker.disposeAll(pluginId)
   *    - 状态 → INACTIVE
   *    - DB UPDATE status='inactive'
   *    - capabilityService.revokeAll 撤销能力
   *
   * @param pluginId - 插件标识符
   */
  async deactivatePlugin(pluginId: string): Promise<void> {
    pluginId = this.resolvePluginUuid(pluginId);

    const inflight = this.inflightDeactivate.get(pluginId);
    if (inflight) return inflight;

    const task = this.deactivatePluginExclusive(pluginId);
    this.inflightDeactivate.set(pluginId, task);
    try {
      await task;
    } finally {
      if (this.inflightDeactivate.get(pluginId) === task) {
        this.inflightDeactivate.delete(pluginId);
      }
    }
  }

  /**
   * 等待指定插件当前在飞的生命周期操作（activate / deactivate）结束（审计 H-2）。
   *
   * 只等待、不改变状态。用于 reloadPlugin 这类**不参与 inflight 合并**的入口，
   * 使其与其它入口串行，避免双方各自 `disposeAll` 互相踩踏。
   *
   * 有界等待：单个操作本身已有 5s 超时保护，故这里不会无限挂起；
   * 仍加超时兜底，防止将来新增的入口引入无界 promise 时把 reload 拖死。
   */
  protected async waitForLifecycleIdle(pluginId: string, timeoutMs = 10_000): Promise<void> {
    for (let i = 0; i < 2; i++) {
      const inflight =
        (i === 0 ? this.inflightActivate.get(pluginId) : this.inflightDeactivate.get(pluginId)) ?? undefined;
      if (!inflight) continue;
      await Promise.race([
        inflight.catch(() => undefined),
        new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
      ]);
    }
  }

  private async deactivatePluginExclusive(pluginId: string): Promise<void> {
    // Heal orphaned DEACTIVATING
    if (this.pluginStates.get(pluginId) === PluginState.DEACTIVATING) {
      console.warn(`[PluginHost] Recovering stuck DEACTIVATING state for "${pluginId}" → INACTIVE before retry`);
      this.setPluginState(pluginId, PluginState.INACTIVE, { persistDb: true });
      return;
    }

    // ── 1. 停用请求到达时插件仍在 ACTIVATING：等它跑完再停（审计 H-2）──────────
    //
    // 修复前此处直接落到下面的「非 ACTIVE 静默 return」，导致用户的停用意图被丢弃：
    // 用户点「停用」，插件随后仍变成 ACTIVE。
    //
    // 真实危害场景是卸载竞态：`uninstallPlugin` 发现状态是 ACTIVATING（非 ACTIVE）
    // 就跳过停用、直接 DELETE DB 行，而在飞的 activate 随后完成 → **已删除的插件
    // 仍在 commandBus 上留着一批 handler**。
    //
    // 正确做法是**等**：activate 完成后状态变为 ACTIVE，此时再执行正常停用流程。
    // 这样无论 activate 成功还是失败，下面的状态检查都会给出正确处置。
    const pendingActivate = this.inflightActivate.get(pluginId);
    if (pendingActivate && this.pluginStates.get(pluginId) === PluginState.ACTIVATING) {
      try {
        await pendingActivate;
      } catch {
        /* activate 失败 → 状态已是 ERROR/INSTALLED，下面会按状态正确处置 */
      }
    }

    // 2. 获取当前状态 — UNINSTALLED、未找到、或非 ACTIVE 状态时静默返回
    //
    // 注意：此处「非 ACTIVE 静默 return」在修复后只剩两种正当场景 ——
    // 插件本来就没激活（重复停用，幂等），或已卸载。不再有「掩盖竞态」的作用。
    const currentState = this.pluginStates.get(pluginId);
    if (!currentState || currentState === PluginState.UNINSTALLED || currentState !== PluginState.ACTIVE) {
      return;
    }

    // 2. 验证状态转换
    this.validateTransition(pluginId, currentState, PluginState.DEACTIVATING);

    // 3. 设置状态为 DEACTIVATING
    this.setPluginState(pluginId, PluginState.DEACTIVATING);

    // Phase 5: Check if this is a worker-mode plugin
    // 归一化后再判：DB 的 execution_mode 是任意字符串（审计 C-4）。
    // 判据用 requiresIsolatedExecution：process 模式的停用也必须走
    // deactivateWorker，否则子进程永不 terminate（审计 F-1）。
    const mode = normalizeExecutionMode(this.getExecutionMode(pluginId));
    if (requiresIsolatedExecution(mode)) {
      return this.deactivateWorker(pluginId);
    }

    // 4. 获取实例
    const instance = this.pluginInstances.get(pluginId);

    // 获取 actorId 用于能力撤销
    let actorId: string | undefined;
    if (instance) {
      actorId = `plugin:${instance.manifest.id}`;
    }

    // Phase 7: 中间件管道包裹停用（洋葱模型: beforeDeactivate → deactivate → afterDeactivate）
    const deactManifest = instance?.manifest ?? { id: pluginId, name: pluginId, version: '0.0.0' };
    const deactMiddlewareCtx: MiddlewareContext = {
      pluginId,
      manifest: deactManifest as Manifest,
      phase: 'beforeDeactivate',
      timestamp: Date.now(),
    };
    const beforeDeact = this.getMiddleware('beforeDeactivate');
    const afterDeact = this.getMiddleware('afterDeactivate');

    const deactivatePipeline = compose([
      ...beforeDeact,
      async (_ctx, next) => {
        await next(); // 执行实际停用
        const afterCtx: MiddlewareContext = { ...deactMiddlewareCtx, phase: 'afterDeactivate' };
        const afterPipeline = compose(afterDeact);
        await afterPipeline(afterCtx, async () => {});
      },
    ]);

    try {
      await deactivatePipeline(deactMiddlewareCtx, async () => {
        try {
          // 5. 如果有 deactivate，带超时调用
          if (instance?.deactivate) {
            try {
              await Promise.race([
                instance.deactivate(),
                new Promise<never>((_, reject) =>
                  setTimeout(() => {
                    reject(new PluginDeactivateTimeoutError(pluginId, DEACTIVATION_TIMEOUT_MS));
                  }, DEACTIVATION_TIMEOUT_MS),
                ),
              ]);
            } catch (deactivateErr) {
              // D-11: deactivate 超时或错误 — 记录警告，不重新抛出
              console.error(
                `[PluginHost] Plugin "${pluginId}" deactivate error (continuing forced cleanup):`,
                deactivateErr,
              );
            }
          }
        } finally {
          // 6. D-09: finally 块 — 无论成功/失败/超时，强制清理 (T-04-18)
          this.resourceTracker.disposeAll(pluginId);
          this.pluginInstances.delete(pluginId);
          // D-1/D-2：注销该插件的声明式贡献（审计 F-4）。
          //
          // 此前只有 worker 停用路径、uninstall 与 pipeline 崩溃兜底会调
          // revokePluginContributions —— inline 正常停用这条路漏了，导致
          // contributionRegistry 长期滞留已停用插件的条目，
          // listContributions() 的 allSummaries / stats() 继续把它们算进去。
          this.revokePluginContributions(pluginId);
          // Issue #320：服务端题型注册表是 `ctx.resolve()` 直取的裸注册表，
          // 不进 ResourceTracker，必须在这里显式回收。
          await this.revokePluginQuestionTypes(pluginId, deactManifest.id);
          this.setPluginState(pluginId, PluginState.INACTIVE, { persistDb: true });

          // 热重载注销
          if (this._hotReloadController) {
            this._hotReloadController.unregisterPlugin(pluginId);
          }

          // 撤销能力（T-04-20: finally 中强制撤销）
          if (actorId) {
            await this.revokeCapabilities(actorId);
          }
        }

        console.log(`[PluginHost] Plugin "${pluginId}" deactivated`);
      });
    } catch (pipelineErr) {
      console.warn(
        `[PluginHost] Onion deactivation pipeline crashed for "${pluginId}", executing safety fallback:`,
        pipelineErr,
      );
      this.resourceTracker.disposeAll(pluginId);
      this.pluginInstances.delete(pluginId);
      this.revokePluginContributions(pluginId); // D-1/D-2：注销声明式贡献
      await this.revokePluginQuestionTypes(pluginId, deactManifest.id); // Issue #320
      this.setPluginState(pluginId, PluginState.INACTIVE, { persistDb: true });
      if (actorId) {
        await this.revokeCapabilities(actorId);
      }
      throw pipelineErr;
    }
  }

  // ── Phase 5: Worker-mode deactivation ───────────────────────────────────

  /**
   * Worker 模式停用插件。
   *
   * 委托给 WorkerManager.terminateWorker()。
   * 无论停用成功或失败，finally 块保证清理状态和 DB 记录。
   */
  protected async deactivateWorker(pluginId: string): Promise<void> {
    const currentState = this.pluginStates.get(pluginId);
    if (!currentState || currentState === PluginState.UNINSTALLED) return;
    if (currentState !== PluginState.ACTIVE && currentState !== PluginState.DEACTIVATING) return;

    if (currentState === PluginState.ACTIVE) {
      this.validateTransition(pluginId, currentState, PluginState.DEACTIVATING);
      this.setPluginState(pluginId, PluginState.DEACTIVATING);
    }

    let actorId: string | undefined;
    const instance = this.pluginInstances.get(pluginId);
    if (instance?.manifest?.id) {
      actorId = `plugin:${instance.manifest.id}`;
    }

    try {
      await this.workerManager.terminateWorker(pluginId);
    } catch (termErr) {
      console.error(`[PluginHost] Worker termination error for "${pluginId}":`, termErr);
    } finally {
      // D-09: 与 inline 路径（deactivatePluginExclusive）保持一致 —— 无论成功/失败/超时，
      // 都在 finally 中强制回收资源。此前只有 inline 路径调用 disposeAll，
      // 导致 worker 模式插件停用后命令、事件订阅、定时器、路由永久残留。
      this.resourceTracker.disposeAll(pluginId);
      this.pluginInstances.delete(pluginId);
      this.revokePluginContributions(pluginId); // D-1/D-2：注销声明式贡献
      await this.revokePluginQuestionTypes(pluginId, instance?.manifest?.id ?? pluginId); // Issue #320
      this.setPluginState(pluginId, PluginState.INACTIVE, { persistDb: true });

      if (actorId) {
        await this.revokeCapabilities(actorId);
      }

      console.log(`[PluginHost] Plugin "${pluginId}" deactivated (worker mode)`);
    }
  }

  /**
   * 切换插件激活/停用状态。
   *
   * @param pluginId - 插件标识符
   * @returns 切换后的状态：'active' 或 'disabled'
   */
  async togglePlugin(pluginId: string): Promise<string> {
    pluginId = this.resolvePluginUuid(pluginId);
    const row = this.db.prepare('SELECT status, manifest FROM plugins WHERE id = ?').get(pluginId) as
      { status: string; manifest?: string } | undefined;
    if (!row) {
      throw new Error(`Plugin not found: ${pluginId}`);
    }

    // Wait out any in-flight lifecycle op so we see a stable state
    const pendingActivate = this.inflightActivate.get(pluginId);
    if (pendingActivate) {
      try {
        await pendingActivate;
      } catch {
        /* previous attempt may have failed; continue to toggle based on new state */
      }
    }
    const pendingDeactivate = this.inflightDeactivate.get(pluginId);
    if (pendingDeactivate) {
      try {
        await pendingDeactivate;
      } catch {
        /* ignore */
      }
    }

    let currentState = this.getPluginState(pluginId) ?? PluginState.INSTALLED;

    // Heal stuck transient states (should not linger)
    if (currentState === PluginState.ACTIVATING) {
      console.warn(`[PluginHost] togglePlugin: healing stuck ACTIVATING for "${pluginId}" → ERROR`);
      currentState = PluginState.ERROR;
      this.setPluginState(pluginId, currentState);
    } else if (currentState === PluginState.DEACTIVATING) {
      console.warn(`[PluginHost] togglePlugin: healing stuck DEACTIVATING for "${pluginId}" → INACTIVE`);
      currentState = PluginState.INACTIVE;
      this.setPluginState(pluginId, currentState);
    }

    const newStatus = currentState === PluginState.ACTIVE ? 'disabled' : 'active';

    if (newStatus === 'disabled') {
      await this.deactivatePlugin(pluginId);
    } else {
      // Issue IL0HAI：启用前复查平台版本适配范围。
      //
      // 此前启用路径**完全不查** engines.openlearn：平台升级后，一个声明了
      // `>=0.9.0` 的旧插件仍能被启用，运行时才炸；而重启恢复时它又会被打成
      // ERROR —— 同一份插件在「启用」与「重启」两条路径上结论相反，正是
      // 「难以排查」的根源。这里与安装/恢复路径共用同一判定。
      //
      // manifest 读不出来时**放行**（fail-open）：读不出清单不等于不兼容，
      // 真正的兼容性问题应由 activatePlugin 自身暴露，而不是在这里猜。
      let storedManifest: unknown;
      try {
        storedManifest = row.manifest ? JSON.parse(row.manifest) : null;
      } catch {
        storedManifest = null;
      }
      if (storedManifest) {
        assertPlatformCompatibility(storedManifest, pluginId);
      }

      await this.activatePlugin(pluginId);
    }

    this.db.prepare('UPDATE plugins SET status = ? WHERE id = ?').run(newStatus, pluginId);
    return newStatus;
  }
}
