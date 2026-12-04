/**
 * 金丝雀插件步骤 3：双模式（inline / worker）主矩阵全覆盖测试（canary README §5）
 *
 * 核心目标：
 * 1. 验证合法插件在 inline 与 worker 模式下的完整生命周期；
 * 2. 85+ 用例全覆盖验证：全局不变量、PROBE_MATRIX、MODE_DIFFS、TOKEN_SWEEP、REQUIRE_SWEEP、HTTP 网关；
 * 3. 验证 deactivation 资源回收干净。
 */
import Database from 'better-sqlite3';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { ServiceRegistry } from '../../../packages/core/di/service-registry.js';
import { ReportExportRegistry } from '../../../packages/core/di/report-export-registry.js';
import { DataSyncAdapterRegistry } from '../../../packages/core/di/data-sync-adapter-registry.js';
import { assessmentGraderRegistry } from '../../../packages/core/assessment/registry-service.js';
import { NodeEsmLoader } from '../../../packages/core/esm-loader/node-loader.js';
import { PluginHost } from '../../../packages/core/plugin-host/index.js';
import { tmpZipPath } from '../../../packages/core/esm-loader/__tests__/helpers/tmp-zip.js';
import { PluginState } from '../../../packages/core/plugin-host/types.js';
import type { PluginApiRequest } from '../../../packages/core/plugin-host/types.js';
import { bootstrapSharedModules } from '../../../packages/core/plugin-host/context-builder.js';
import { CapabilityGuard } from '../../../packages/core/capability/index.js';
import { WorkerManager } from '../../../packages/core/worker-runtime/worker-manager.js';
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
  IDatabaseToken,
  ISemesterGradeServiceToken,
  ILessonEngineServiceToken,
  IClassroomRuntimeServiceToken,
  IPresenceEngineServiceToken,
  ITeachingCollaborationServiceToken,
  ILearningAnalyticsServiceToken,
  IAICapabilityServiceToken,
  ICapabilityRuntimeServiceToken,
  ICapabilityGovernanceServiceToken,
  IPlatformServiceRegistryToken,
  ICapabilityRegistryToken,
  IPluginLifecycleManagerToken,
  IPluginCapabilityGatewayToken,
  IExtensionCatalogToken,
  IPluginDistributionManagerToken,
  IPluginRuntimeCompositionToken,
  ICoursewareRuntimeScriptRegistryToken,
  ICoursewareAdapterRegistryToken,
  IClassroomLifecycleServiceToken,
  IClassroomActivityCatalogToken,
  IInteractionRuntimeServiceToken,
  IAuthSessionBridgeToken,
  IStageGuardServiceToken,
  IAssessmentGraderRegistryToken,
  IAssessmentReadServiceToken,
  IPluginHostToken,
  INetworkProxyServiceToken,
  IFileStorageExtensionRegistryToken,
  ICreditAwardServiceToken,
  IRewardCatalogServiceToken,
  ICreditRedemptionServiceToken,
  IClassroomMessageServiceToken,
  IAssignmentSubmissionServiceToken,
  IXueanActivityProgressServiceToken,
  IProgressReadServiceToken,
  ILessonReportServiceToken,
  IClassroomSelfMessageServiceToken,
  IReportExportRegistryToken,
  IDataSyncAdapterRegistryToken,
} from '../../../packages/core/di/interfaces.js';
import { FileStorageExtensionRegistry } from '../../../packages/core/di/file-storage-extension-registry.js';
import { CoursewareAdapterRegistry } from '../../../packages/core/di/courseware-adapter-registry.js';
import { IActivityRegistryToken } from '../../../packages/activity-ecosystem/index.js';
import {
  ISubmissionRegistryToken,
  ISubmissionAggregatorToken,
  SubmissionRegistry,
  SubmissionAggregator,
} from '../../../packages/core/submission-adapter/index.js';
import { PointsLedgerService } from '../../../packages/core/di/points-ledger-service.js';
import { RewardCatalogService } from '../../../packages/core/di/reward-catalog-service.js';
import { CreditRedemptionService } from '../../../packages/core/di/credit-redemption-service.js';
import { CreditAwardService } from '../../../packages/core/di/credit-award-service.js';
import { ClassroomMessageService } from '../../../packages/core/di/classroom-message-service.js';
import { AssignmentSubmissionService } from '../../../packages/core/di/assignment-submission-service.js';
import { XueanActivityProgressService } from '../../../packages/core/di/xuean-activity-progress-service.js';
import { ProgressReadService } from '../../../packages/core/di/progress-read-service.js';
import { AssessmentReadService } from '../../../packages/core/di/assessment-read-service.js';
import { LessonReportService } from '../../../packages/core/di/lesson-report-service.js';
import { ClassroomSelfMessageService } from '../../../packages/core/di/classroom-self-message-service.js';
import { StageGuardPipeline } from '../../../packages/core/lesson-engine/stage-guard-pipeline.js';
import { buildCanaryZip } from './canary.builder';
import { approvePluginCapabilities } from '../../../packages/core/plugin-host/plugin-grants.js';
import { PROBE_MATRIX, MODE_DIFFS, TOKEN_SWEEP, REQUIRE_SWEEP } from './expectations';

process.env.OPENLEARN_WORKER_ACTIVATE_TIMEOUT_MS = '20000';

const health = () => ({ isHealthy: true, details: {} });
const metadata = () => ({ id: 'mock', name: 'mock', version: '1.0.0', description: 'mock' });

function createTestDb(): Database.Database {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE IF NOT EXISTS plugins (
      id TEXT PRIMARY KEY,
      name TEXT,
      manifest TEXT,
      source_code TEXT,
      file_path TEXT,
      status TEXT,
      created_at INTEGER,
      loader_version TEXT,
      zip_package BLOB,
      version TEXT,
      execution_mode TEXT DEFAULT 'inline'
    );
    CREATE TABLE IF NOT EXISTS plugin_storage (
      plugin_id TEXT,
      key TEXT,
      value TEXT,
      updated_at INTEGER,
      PRIMARY KEY (plugin_id, key)
    );
  `);
  return db;
}

function createExtraServices(): Record<string, unknown> {
  return {
    semesterGrade: { saveSemesterGrade: vi.fn().mockResolvedValue(undefined) },
    lessonEngine: { getRuntime: vi.fn().mockResolvedValue({}) },
    classroomRuntime: { getRuntimeKernel: vi.fn().mockResolvedValue({}) },
    presenceEngine: { getPresenceEngine: vi.fn().mockResolvedValue({}) },
    teachingCollaboration: { getCollaborationEngine: vi.fn().mockResolvedValue({}) },
    learningAnalytics: { getAnalyticsEngine: vi.fn().mockResolvedValue({}) },
    aiCapability: { getCapabilityKernel: vi.fn().mockResolvedValue({}) },
    // 用真实实现而非 stub：金丝雀的职责是验证 SDK 暴露的 Token 在**真实**注册表
    // 形态下可解析，stub 会让 IStageGuardService 这类「新增即漏注册」的回归漏网。
    stageGuard: new StageGuardPipeline(),
    capabilityRuntime: { getRuntimeKernel: vi.fn().mockResolvedValue({}) },
    capabilityGovernance: { getGovernanceKernel: vi.fn().mockResolvedValue({}) },
    platformServiceRegistry: { getServiceRegistryKernel: vi.fn().mockResolvedValue({}) },
    capabilityRegistry: {
      registerCapability: vi.fn(),
      resolveCapability: vi.fn().mockReturnValue({}),
      hasCapability: vi.fn().mockReturnValue(false),
      listCapabilities: vi.fn().mockReturnValue([]),
      clear: vi.fn(),
    },
    pluginLifecycleManager: {
      pluginHost: null,
      getPluginState: vi.fn().mockReturnValue(undefined),
      listPlugins: vi.fn().mockReturnValue([]),
      activatePlugin: vi.fn().mockResolvedValue(undefined),
      deactivatePlugin: vi.fn().mockResolvedValue(undefined),
      reloadPlugin: vi.fn().mockResolvedValue(undefined),
      uninstallPlugin: vi.fn().mockResolvedValue(undefined),
      health,
      metadata,
    },
    pluginCapabilityGateway: {
      capabilityRegistry: null,
      listCapabilities: vi.fn().mockReturnValue([]),
      hasCapability: vi.fn().mockReturnValue(false),
      resolveCapability: vi.fn().mockReturnValue({}),
      executeCapability: vi.fn().mockResolvedValue(undefined),
      health,
      metadata,
    },
    unifiedExtensionRegistry: {
      registerExtension: vi.fn(),
      hasExtension: vi.fn().mockReturnValue(false),
      getExtension: vi.fn().mockReturnValue(undefined),
      listExtensions: vi.fn().mockReturnValue([]),
      listCategories: vi.fn().mockReturnValue([]),
      health,
      metadata,
    },
    pluginDistributionManager: {
      pluginHost: null,
      registerRepository: vi.fn(),
      listRepositories: vi.fn().mockReturnValue([]),
      listAvailablePackages: vi.fn().mockResolvedValue([]),
      installFromZip: vi.fn().mockResolvedValue({ pluginId: '', manifest: {} }),
      installFromRepository: vi.fn().mockResolvedValue({ pluginId: '', manifest: {} }),
      updatePlugin: vi.fn().mockResolvedValue(undefined),
      updateFromZip: vi.fn().mockResolvedValue({}),
      uninstallPlugin: vi.fn().mockResolvedValue(undefined),
      health,
      metadata,
    },
    pluginRuntimeComposition: {
      pluginHost: null,
      workerManager: undefined,
      isStarted: false,
      start: vi.fn().mockResolvedValue(undefined),
      stop: vi.fn().mockResolvedValue(undefined),
      health,
      metadata,
    },
    coursewareRuntimeScriptRegistry: {
      register: vi.fn(),
      unregister: vi.fn(),
      clear: vi.fn(),
      list: vi.fn().mockReturnValue([]),
      listOwners: vi.fn().mockReturnValue([]),
    },
    classroomLifecycle: {
      getStage: vi.fn().mockResolvedValue('PRE_CLASS_READY'),
      transitionStage: vi.fn().mockResolvedValue({ success: true, stage: 'PRE_CLASS_READY' }),
      registerStageGuard: vi.fn(),
      unregisterStageGuard: vi.fn(),
    },
    interactionRuntime: {
      registerActivityProvider: vi.fn(),
      unregisterActivityProvider: vi.fn(),
      listActivityProviders: vi.fn().mockReturnValue([]),
    },
    activityRegistry: {
      registerProvider: vi.fn(),
      unregisterProvider: vi.fn().mockReturnValue(true),
      getProvider: vi.fn().mockReturnValue(undefined),
      listProviders: vi.fn().mockReturnValue([]),
      listDescriptors: vi.fn().mockReturnValue([]),
      listByRole: vi.fn().mockReturnValue([]),
      listByCategory: vi.fn().mockReturnValue([]),
      startActivity: vi.fn().mockResolvedValue({ provider: '', dispatched: false }),
      clear: vi.fn(),
    },
    authSessionBridge: { createSession: vi.fn().mockResolvedValue({ token: 'tok', maxAge: 3600 }) },
    networkProxy: {
      fetch: vi.fn().mockResolvedValue({ ok: true, status: 200, statusText: 'OK', headers: {}, body: '', url: '' }),
    },
  };
}

describe('金丝雀插件双模式全链路测试（步骤 3）', () => {
  let db: Database.Database;
  let originalNodeEnv: string | undefined;
  let host: PluginHost;
  let workerManager: WorkerManager;
  let pluginsDir: string;
  let pluginId: string;
  let services: Record<string, unknown>;

  beforeAll(async () => {
    originalNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';

    db = createTestDb();
    const sr = new ServiceRegistry();

    // Issue #224：ICapabilityService 与 WorkerManager 共用**同一个** CapabilityGuard 实例
    // （与生产 wiring 一致，见 packages/core/kernel/index.ts）——
    // 否则「管理员批准 → 授予」到不了 ServiceHost 持有的那个守卫。
    const capabilityGuard = new CapabilityGuard();

    services = {
      commandBus: {
        execute: vi.fn().mockResolvedValue(undefined),
        registerHandler: vi.fn().mockResolvedValue(undefined),
        unregisterHandler: vi.fn().mockResolvedValue(undefined),
        createCommand: vi.fn().mockResolvedValue({}),
        setInterceptor: vi.fn().mockResolvedValue(undefined),
      },
      eventBus: {
        publish: vi.fn().mockResolvedValue(undefined),
        subscribe: vi.fn().mockResolvedValue(undefined),
        unsubscribe: vi.fn().mockResolvedValue(undefined),
      },
      actionRegistry: {
        register: vi.fn().mockResolvedValue(undefined),
        unregister: vi.fn().mockResolvedValue(undefined),
        getAllActions: vi.fn().mockResolvedValue([]),
        getAgentTools: vi.fn().mockResolvedValue([]),
        getActionByToolName: vi.fn().mockResolvedValue(undefined),
        getActionByCommandType: vi.fn().mockResolvedValue(undefined),
      },
      // Issue #224：这里用**真实**的 CapabilityGuard，而不是 mock ——
      // 生产 wiring（packages/core/kernel/index.ts）里，serviceRegistry 注册的
      // ICapabilityService 与 WorkerManager 持有的是同一个实例，
      // 能力授予因此能到达 ServiceHost 的运行时判定。
      // mock 的 grant 是空实现 → 授予到不了 WorkerManager 持有的守卫。
      capability: capabilityGuard,
      processManager: {
        spawn: vi.fn().mockResolvedValue('p'),
        kill: vi.fn().mockResolvedValue(undefined),
        registerHandler: vi.fn().mockResolvedValue(undefined),
        unregisterHandler: vi.fn().mockResolvedValue(undefined),
        registerInterval: vi.fn().mockResolvedValue('i'),
        restore: vi.fn().mockResolvedValue(undefined),
      },
      storage: {
        get: vi.fn().mockResolvedValue(null),
        set: vi.fn().mockResolvedValue(undefined),
        delete: vi.fn().mockResolvedValue(undefined),
      },
      ai: { generateText: vi.fn().mockResolvedValue('ai') },
      pointsDimension: {
        registerDimension: vi.fn(),
        getDimension: vi.fn(),
        listDimensions: vi.fn().mockReturnValue([]),
      },
      pointsLedger: {
        addPoints: vi.fn().mockResolvedValue({}),
        getLogs: vi.fn().mockResolvedValue([]),
        getStudentTotalByDimension: vi.fn().mockResolvedValue(0),
        getStudentDimensionSummary: vi.fn().mockResolvedValue({}),
      },
      roster: {
        listClasses: vi.fn().mockResolvedValue([]),
        listClassStudents: vi.fn().mockResolvedValue([]),
        getStudent: vi.fn().mockResolvedValue(null),
      },
      lessonOutline: {
        getOutline: vi.fn().mockResolvedValue(null),
      },
    };

    const basePairs: Array<[any, unknown]> = [
      [ICommandBusServiceToken, services.commandBus],
      [IEventBusServiceToken, services.eventBus],
      [IActionRegistryServiceToken, services.actionRegistry],
      [ICapabilityServiceToken, services.capability],
      [IProcessServiceToken, services.processManager],
      [IStorageServiceToken, services.storage],
      [IAIServiceToken, services.ai],
      [IPointsDimensionRegistryToken, services.pointsDimension],
      [IPointsLedgerServiceToken, services.pointsLedger],
      [IClassRosterServiceToken, services.roster],
      [ILessonOutlineServiceToken, services.lessonOutline],
    ];

    const extra = createExtraServices();
    const extraPairs: Array<[any, unknown]> = [
      [ISemesterGradeServiceToken, extra.semesterGrade],
      [ILessonEngineServiceToken, extra.lessonEngine],
      [IClassroomRuntimeServiceToken, extra.classroomRuntime],
      [IPresenceEngineServiceToken, extra.presenceEngine],
      [ITeachingCollaborationServiceToken, extra.teachingCollaboration],
      [ILearningAnalyticsServiceToken, extra.learningAnalytics],
      [IAICapabilityServiceToken, extra.aiCapability],
      [ICapabilityRuntimeServiceToken, extra.capabilityRuntime],
      [ICapabilityGovernanceServiceToken, extra.capabilityGovernance],
      [IPlatformServiceRegistryToken, extra.platformServiceRegistry],
      [ICapabilityRegistryToken, extra.capabilityRegistry],
      [IPluginLifecycleManagerToken, extra.pluginLifecycleManager],
      [IPluginCapabilityGatewayToken, extra.pluginCapabilityGateway],
      [IExtensionCatalogToken, extra.unifiedExtensionRegistry],
      [IPluginDistributionManagerToken, extra.pluginDistributionManager],
      [IPluginRuntimeCompositionToken, extra.pluginRuntimeComposition],
      [ICoursewareRuntimeScriptRegistryToken, extra.coursewareRuntimeScriptRegistry],
      // 课件协议适配器注册表（IL07DM · P3）：与生产 kernel 启动一致
      [ICoursewareAdapterRegistryToken, new CoursewareAdapterRegistry()],
      [IClassroomLifecycleServiceToken, extra.classroomLifecycle],
      [IClassroomActivityCatalogToken, extra.interactionRuntime],
      [IInteractionRuntimeServiceToken, extra.interactionRuntime],
      [IActivityRegistryToken, extra.activityRegistry],
      [IAuthSessionBridgeToken, extra.authSessionBridge],
      [IStageGuardServiceToken, extra.stageGuard],
      // 测评题型注册表：生产 kernel 启动时注册（Issue #100）
      [IAssessmentGraderRegistryToken, assessmentGraderRegistry],
      [IAssessmentReadServiceToken, new AssessmentReadService(db as never)],
      [INetworkProxyServiceToken, extra.networkProxy],
      [IFileStorageExtensionRegistryToken, new FileStorageExtensionRegistry()],
      // ClassroomFlowServer 系列服务（与生产 kernel 启动一致）
      [IRewardCatalogServiceToken, new RewardCatalogService(db as never)],
      [ISubmissionRegistryToken, new SubmissionRegistry()],
      [
        ISubmissionAggregatorToken,
        new SubmissionAggregator(new SubmissionRegistry(), { applyGradeChange: () => ({ ok: true }) }),
      ],
      [
        ICreditRedemptionServiceToken,
        new CreditRedemptionService(
          db as never,
          new PointsLedgerService(db as never),
          undefined,
          new RewardCatalogService(db as never),
        ),
      ],
      [ICreditAwardServiceToken, new CreditAwardService(db as never, new PointsLedgerService(db as never))],
      [IClassroomMessageServiceToken, new ClassroomMessageService(db as never)],
      // P0 只读 / 受限扩展服务（金丝雀 token 探针逐项 resolve）
      [IAssignmentSubmissionServiceToken, new AssignmentSubmissionService(db as never)],
      [IXueanActivityProgressServiceToken, new XueanActivityProgressService(db as never)],
      [IProgressReadServiceToken, new ProgressReadService(db as never)],
      [ILessonReportServiceToken, new LessonReportService(db as never)],
      [IReportExportRegistryToken, new ReportExportRegistry()],
      [IDataSyncAdapterRegistryToken, new DataSyncAdapterRegistry()],
      [
        IClassroomSelfMessageServiceToken,
        new ClassroomSelfMessageService(db as never, new ClassroomMessageService(db as never)),
      ],
    ];

    pluginsDir = fs.mkdtempSync(path.resolve(__dirname, '.tmp-plugins-'));
    host = new PluginHost(sr, new NodeEsmLoader(), db, pluginsDir);
    (extra.pluginLifecycleManager as any).pluginHost = host;
    (extra.pluginDistributionManager as any).pluginHost = host;
    (extra.pluginRuntimeComposition as any).pluginHost = host;

    for (const [token, svc] of basePairs) await sr.register(token, svc);
    for (const [token, svc] of extraPairs) await sr.register(token, svc);
    await sr.register(IDatabaseToken, db);
    await sr.register(IPluginHostToken, host);

    // 绑定 WorkerManager
    workerManager = new WorkerManager(sr, capabilityGuard, db);
    host.setWorkerManager(workerManager);

    await bootstrapSharedModules();

    // 安装插件
    const zip = await buildCanaryZip();
    const manifest = await host.installPluginFromZip(tmpZipPath(zip), 'inline');
    pluginId = (manifest as unknown as { pluginId?: string }).pluginId ?? manifest.id;

    // Issue #224：worker 模式的**运行时**能力以「管理员已审批（已写入批准表）」为准 ——
    // 清单里的声明只是申请。这里等价于安装向导里勾选「批准能力」，
    // 否则 worker 模式下插件没有任何有效能力，会被降级为只读而无法激活。
    approvePluginCapabilities(
      db as never,
      [pluginId, (manifest as unknown as { id?: string }).id ?? 'ext-canary'],
      (manifest as unknown as { capabilitiesProposed?: string[] }).capabilitiesProposed ?? [],
    );
  }, 120_000);

  afterAll(async () => {
    if (host && pluginId) {
      await host.deactivatePlugin(pluginId).catch(() => {});
    }
    db?.close();
    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalNodeEnv;
    }
    if (pluginsDir) fs.rmSync(pluginsDir, { recursive: true, force: true });
  });

  const MODES = ['inline', 'worker'] as const;

  describe.each(MODES)('【%s 模式】', (mode) => {
    let probes: Map<string, { id: string; mode: string; ok: boolean; expected: string; detail: string }>;
    let probeResponse: any;

    beforeAll(async () => {
      // 模式切换：若当前已处于激活状态先注销，再重新以当前 mode 激活
      const currentState = host.getPluginState(pluginId);
      if (currentState === PluginState.ACTIVE) {
        await host.deactivatePlugin(pluginId);
      }

      await host.activatePlugin(pluginId, { mode });
      expect(host.getPluginState(pluginId)).toBe(PluginState.ACTIVE);

      // 请求 /probes 获取黑盒探针结果报告
      const res = await host.dispatchHttpRequest('ext-canary', {
        method: 'GET',
        path: '/probes',
        params: {},
        query: {},
        headers: {},
        body: null,
        ip: '127.0.0.1',
        actor: { actorId: 'test-admin', role: 'administrator' },
      } as PluginApiRequest);

      expect(res.status).toBe(200);
      probeResponse = res.body;
      const list = probeResponse.probes as Array<{
        id: string;
        mode: string;
        ok: boolean;
        expected: string;
        detail: string;
      }>;
      probes = new Map(list.map((p) => [p.id, p]));
    }, 60_000);

    it('全局不变量：所有探针 ok=true（实际行为均符合预期）', () => {
      const failed = [...probes.values()].filter((p) => !p.ok);
      expect(failed, `模式 ${mode} 未达预期探针：${failed.map((p) => `${p.id} → ${p.detail}`).join('; ')}`).toEqual([]);
    });

    it.each(PROBE_MATRIX)('通用探针 %s: ok=true 且 detail 匹配', ({ id, expectedOk, matchPattern }) => {
      const p = probes.get(id);
      expect(p, `缺少探针 ${id}`).toBeDefined();
      expect(p?.ok).toBe(expectedOk);
      if (matchPattern) {
        if (typeof matchPattern === 'string') {
          expect(p?.detail).toBe(matchPattern);
        } else {
          expect(p?.detail).toMatch(matchPattern);
        }
      }
    });

    it.each(Object.entries(MODE_DIFFS[mode]))('模式差异探针 %s', (id, pattern) => {
      const p = probes.get(id);
      expect(p, `缺少模式差异探针 ${id}`).toBeDefined();
      expect(p?.ok).toBe(true);
      expect(p?.detail).toMatch(pattern);
    });

    it.each(TOKEN_SWEEP)('Token 扫描: %s', (tokenName) => {
      const p = probes.get(`2.5-token:${tokenName}`);
      if (!p) {
        // 若运行时 SDK 版本（如 3.6.1）未导出该 Token，验证其合成探针或优雅跳过
        if (tokenName.includes('Countdown')) {
          const synth = probes.get('2.5-token:IClassroomCountdownServiceToken(synthetic)');
          expect(synth).toBeDefined();
          expect(synth?.ok).toBe(true);
        }
        return;
      }
      expect(p.ok).toBe(true);
      if (tokenName.includes('Countdown')) {
        expect(p?.detail).toMatch(/rejected:.*No provider registered/);
      } else if (mode === 'worker') {
        // 2026-10-04 收敛：IPluginHost 已移出 worker 基础白名单（沙箱插件不应能
        // 安装/激活其他插件）。它对内置插件仍然可用 —— 内置默认 inline 模式，
        // 不经过 worker 白名单。
        const WORKER_ALLOWED = [
          'ICommandBusServiceToken',
          'IEventBusServiceToken',
          'IActionRegistryServiceToken',
          'ICapabilityServiceToken',
          'IProcessServiceToken',
          'IStorageServiceToken',
          'IAIServiceToken',
          'IDatabaseToken',
          'ILessonOutlineServiceToken',
          // IL07DM：课件运行时脚本 / 协议适配器注册表已进 BASE_WORKER_SERVICE_TOKENS
          'ICoursewareRuntimeScriptRegistryToken',
          'ICoursewareAdapterRegistryToken',
        ];
        if (WORKER_ALLOWED.includes(tokenName)) {
          expect(p?.detail).toBe('resolved:true');
        } else {
          expect(p?.detail).toMatch(/rejected/);
        }
      } else {
        expect(p?.detail).toBe('resolved:true');
      }
    });

    it.each(REQUIRE_SWEEP)('require 扫描: $module (allowed=$allowed)', ({ module, allowed }) => {
      const p = probes.get(`6-require:${module}`);
      expect(p, `缺少 require 探针 6-require:${module}`).toBeDefined();
      expect(p?.ok).toBe(true);
      if (allowed) {
        expect(p?.detail).toBe('required:true');
      } else {
        expect(p?.detail).toMatch(/^rejected:/);
      }
    });

    it('HTTP 端点: GET /status 返回 ok 与当前模式', async () => {
      const res = await host.dispatchHttpRequest('ext-canary', {
        method: 'GET',
        path: '/status',
        params: {},
        query: {},
        headers: {},
        body: null,
        ip: '127.0.0.1',
        actor: { actorId: 'test-admin', role: 'administrator' },
      } as PluginApiRequest);

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        ok: true,
        mode,
        pluginId,
        dbProbe: 'ok',
      });
    });

    it('HTTP 端点: GET /items/:id 路径参数与角色传递', async () => {
      const res = await host.dispatchHttpRequest('ext-canary', {
        method: 'GET',
        path: '/items/item-123',
        params: { id: 'item-123' },
        query: {},
        headers: {},
        body: null,
        ip: '127.0.0.1',
        actor: { actorId: 'teacher-1', role: 'teacher' },
      } as PluginApiRequest);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        itemId: 'item-123',
        role: 'teacher',
      });
    });

    it('HTTP 端点: POST /echo 请求体透传', async () => {
      const testData = { message: 'hello world', count: 42 };
      const res = await host.dispatchHttpRequest('ext-canary', {
        method: 'POST',
        path: '/echo',
        params: {},
        query: {},
        headers: {},
        body: testData,
        ip: '127.0.0.1',
        actor: { actorId: 'test-admin', role: 'administrator' },
      } as PluginApiRequest);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        bytes: JSON.stringify(testData).length,
      });
    });

    it('HTTP 端点: GET /public 无鉴权端点响应', async () => {
      const res = await host.dispatchHttpRequest('ext-canary', {
        method: 'GET',
        path: '/public',
        params: {},
        query: {},
        headers: {},
        body: null,
        ip: '127.0.0.1',
        actor: { actorId: 'anon', role: 'anonymous' },
      } as PluginApiRequest);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ public: true });
    });

    it('HTTP 端点: GET /ticks 计数端点响应', async () => {
      const res = await host.dispatchHttpRequest('ext-canary', {
        method: 'GET',
        path: '/ticks',
        params: {},
        query: {},
        headers: {},
        body: null,
        ip: '127.0.0.1',
        actor: { actorId: 'test-admin', role: 'administrator' },
      } as PluginApiRequest);

      expect(res.status).toBe(200);
      expect(typeof (res.body as any).ticks).toBe('number');
    });

    it('自建表记录持久化可查', () => {
      // 建表和查询都用安装主键。worker 不再另用 manifest id 做表前缀。
      const tbl = `plugin_${pluginId.replace(/[^a-zA-Z0-9_]/g, '_')}_probe_results`;
      const row = (db as any).prepare(`SELECT COUNT(*) AS c FROM ${tbl} WHERE mode = ?`).get(mode) as { c: number };
      expect(row.c).toBeGreaterThan(0);
    });
  });

  describe('停用与清理回收', () => {
    it('deactivatePlugin 成功将状态重置为 INACTIVE', async () => {
      await host.deactivatePlugin(pluginId);
      expect(host.getPluginState(pluginId)).toBe(PluginState.INACTIVE);
    });
  });
});
