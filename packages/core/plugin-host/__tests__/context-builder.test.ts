/**
 * context-builder 单元测试。
 *
 * 覆盖 buildContext() 和 createSafeFunction 的行为：
 *
 * Test 1: buildContext 返回正确的 PluginContext 形状（7 个 services 键）
 * Test 2: PluginContext.services 被 Object.freeze() 冻结
 * Test 3: createSafeFunction 切断原型链并阻止 constructor
 * Test 4: 包装的 commandBus.registerHandler 自动调用 tracker.track() 注册 dispose
 * Test 5: 包装的 eventBus.subscribe 自动调用 tracker.track() 注册 dispose
 * Test 6: 包装的 processManager.registerHandler 自动调用 tracker.track() 注册 dispose
 * Test 7: 包装的 processManager.registerInterval 自动调用 tracker.track() 注册 dispose
 * Test 8: capability 服务方法经过 createSafeFunction 包装但不注册 dispose
 */
import { describe, it, expect, vi } from 'vitest';
import { ServiceRegistry } from '../../di/service-registry.js';
import { ResourceTracker } from '../resource-tracker.js';
import { buildContext, createSafeFunction } from '../context-builder.js';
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
  IProgressReadServiceToken,
  ICoursewareRuntimeScriptRegistryToken,
} from '../../di/interfaces.js';
import { Token } from '../../di/token.js';
import type { ActionDescriptor } from '../../registry/index.js';
import type { Manifest } from '../../esm-loader/manifest-schema.js';
import type { PluginContext } from '../types.js';

// ── 辅助工具 ──────────────────────────────────────────────────────────────

/** 构建最小化有效 Manifest */
const testManifest: Manifest = {
  id: 'test-plugin',
  name: 'Test Plugin',
  version: '1.0.0',
  main: 'index.js',
};

/** 创建 mock DB 对象 */
function mockDb() {
  return {
    prepare: vi.fn().mockReturnValue({
      get: vi.fn().mockReturnValue(null),
      run: vi.fn(),
    }),
  };
}

/**
 * 构建最小化有效 ServiceRegistry，注册全部 7 个 IService mock。
 *
 * 每个 mock 服务实现 IxxxService 接口的全部方法，返回解析为 undefined 的 Promise。
 */
async function setupRegistry(): Promise<ServiceRegistry> {
  const registry = new ServiceRegistry();

  // Mock 服务：所有方法都是 vi.fn().mockResolvedValue(undefined)
  const mockCmd = {
    execute: vi.fn().mockResolvedValue(undefined),
    registerHandler: vi.fn().mockResolvedValue(undefined),
    unregisterHandler: vi.fn().mockResolvedValue(undefined),
    createCommand: vi.fn().mockResolvedValue(undefined),
    setInterceptor: vi.fn().mockResolvedValue(undefined),
  };
  const mockEvent = {
    publish: vi.fn().mockResolvedValue(undefined),
    subscribe: vi.fn().mockResolvedValue(undefined),
    unsubscribe: vi.fn().mockResolvedValue(undefined),
  };
  const mockAction = {
    register: vi.fn().mockResolvedValue(undefined),
    unregister: vi.fn().mockResolvedValue(undefined),
    getAllActions: vi.fn().mockResolvedValue([]),
    getAgentTools: vi.fn().mockResolvedValue([]),
    getActionByToolName: vi.fn().mockResolvedValue(undefined),
    getActionByCommandType: vi.fn().mockResolvedValue(undefined),
  };
  const mockCap = {
    grant: vi.fn().mockResolvedValue(undefined),
    revokeAll: vi.fn().mockResolvedValue(undefined),
    check: vi.fn().mockResolvedValue(true),
  };
  const mockProc = {
    spawn: vi.fn().mockResolvedValue('proc-1'),
    kill: vi.fn().mockResolvedValue(undefined),
    registerHandler: vi.fn().mockResolvedValue(undefined),
    unregisterHandler: vi.fn().mockResolvedValue(undefined),
    registerInterval: vi.fn().mockResolvedValue('interval-456'),
    restore: vi.fn().mockResolvedValue(undefined),
  };
  const mockStore = {
    get: vi.fn().mockResolvedValue(null),
    set: vi.fn().mockResolvedValue(undefined),
    delete: vi.fn().mockResolvedValue(undefined),
  };
  const mockAi = {
    generateText: vi.fn().mockResolvedValue('AI response'),
  };
  const mockPointsDimension = {
    registerDimension: vi.fn(),
    getDimension: vi.fn().mockReturnValue(undefined),
    listDimensions: vi.fn().mockReturnValue([]),
  };
  const mockRoster = {
    listClasses: vi.fn().mockResolvedValue([]),
    listClassStudents: vi.fn().mockResolvedValue([]),
    getStudent: vi.fn().mockResolvedValue(null),
  };
  const mockLessonOutline = {
    getOutline: vi.fn().mockResolvedValue({ id: 'les-1', title: '牛顿定律', segments: [] }),
  };
  const mockProgressRead = {
    listLessonProgress: vi.fn().mockResolvedValue([]),
    listActivityProgress: vi.fn().mockResolvedValue([]),
    listLessonAttempts: vi.fn().mockResolvedValue([]),
    getMyProgress: vi
      .fn()
      .mockResolvedValue({ lessonId: 'les-1', progressPercent: 0, completed: false, activities: [] }),
  };
  const mockPointsLedger = {
    addPoints: vi.fn().mockResolvedValue({
      studentId: '',
      classId: '',
      dimensionId: '',
      deltaPoints: 0,
      reason: '',
      timestamp: 0,
    }),
    getLogs: vi.fn().mockResolvedValue([]),
    getStudentTotalByDimension: vi.fn().mockResolvedValue(0),
    getStudentDimensionSummary: vi.fn().mockResolvedValue({}),
  };

  await registry.register(ICommandBusServiceToken, mockCmd as any);
  await registry.register(IEventBusServiceToken, mockEvent as any);
  await registry.register(IActionRegistryServiceToken, mockAction as any);
  await registry.register(ICapabilityServiceToken, mockCap as any);
  await registry.register(IProcessServiceToken, mockProc as any);
  await registry.register(IStorageServiceToken, mockStore as any);
  await registry.register(IAIServiceToken, mockAi as any);
  await registry.register(IPointsDimensionRegistryToken, mockPointsDimension as any);
  await registry.register(IPointsLedgerServiceToken, mockPointsLedger as any);
  await registry.register(IClassRosterServiceToken, mockRoster);
  await registry.register(ILessonOutlineServiceToken, mockLessonOutline);
  await registry.register(IProgressReadServiceToken, mockProgressRead);

  return registry;
}

/** 辅助：构建 PluginContext */
async function setupContext(overrides?: {
  registry?: ServiceRegistry;
  tracker?: ResourceTracker;
  pluginId?: string;
  manifest?: Manifest;
}): Promise<PluginContext> {
  const registry = overrides?.registry ?? (await setupRegistry());
  const tracker = overrides?.tracker ?? new ResourceTracker();
  const pluginId = overrides?.pluginId ?? 'plugin-id-123';
  const manifest = overrides?.manifest ?? testManifest;
  const db = mockDb();
  return buildContext(registry, tracker, pluginId, manifest, db);
}

// ── 测试 ─────────────────────────────────────────────────────────────────

describe('buildContext', () => {
  // ── Test 1 ──────────────────────────────────────────────────────────

  it('Test 1: buildContext 返回 PluginContext 形状 — 包含 { services, pluginId, manifest } 且 services 有 7 个键', async () => {
    const ctx = await setupContext();

    expect(ctx).toBeDefined();
    expect(ctx.services).toBeDefined();
    expect(ctx.pluginId).toBe('plugin-id-123');
    expect(ctx.manifest).toBe(testManifest);

    // 验证 services 键（7 个核心 + 2 个积分 + 受管名册 + 课节标题 + 4 个 P0 服务 + 进度只读）
    const keys = Object.keys(ctx.services);
    expect(keys).toHaveLength(16);
    expect(keys).toContain('commandBus');
    expect(keys).toContain('eventBus');
    expect(keys).toContain('actionRegistry');
    expect(keys).toContain('capability');
    expect(keys).toContain('processManager');
    expect(keys).toContain('storage');
    expect(keys).toContain('ai');
    expect(keys).toContain('pointsDimension');
    expect(keys).toContain('pointsLedger');
    expect(keys).toContain('roster');
    expect(keys).toContain('lessonOutline');
    expect(keys).toContain('assignmentSubmission');
    expect(keys).toContain('xueanActivityProgress');
    expect(keys).toContain('progressRead');
    expect(keys).toContain('lessonReport');
    expect(keys).toContain('classroomSelfMessage');
  });

  // ── 受管名册（Issue #366）─────────────────────────────────────────────

  describe('services.roster', () => {
    it('声明 management:read 后可读，且只拿到最小字段', async () => {
      const manifest: Manifest = { ...testManifest, capabilitiesProposed: ['management:read'] };
      const ctx = await setupContext({ manifest });

      expect(ctx.services.roster).not.toBeNull();
      await expect(ctx.services.roster!.listClasses()).resolves.toEqual([]);
      await expect(ctx.services.roster!.getStudent('stu-1')).resolves.toBeNull();
    });

    it('未声明 management:read 时拒绝，并落 ERROR 日志', async () => {
      const ctx = await setupContext();
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        await expect(ctx.services.roster!.listClassStudents('class-1')).rejects.toThrow(/management:read/);
        expect(error.mock.calls.some((call) => String(call[0]).includes('roster.listClassStudents'))).toBe(true);
      } finally {
        error.mockRestore();
      }
    });
  });

  describe('services.lessonOutline', () => {
    it('声明 lesson:read 后可以调用 getOutline', async () => {
      const manifest: Manifest = { ...testManifest, capabilitiesProposed: ['lesson:read'] };
      const ctx = await setupContext({ manifest });

      await expect(ctx.services.lessonOutline!.getOutline('les-1')).resolves.toEqual({
        id: 'les-1',
        title: '牛顿定律',
        segments: [],
      });
    });

    it('未声明 lesson:read 时拒绝', async () => {
      const ctx = await setupContext();
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        await expect(ctx.services.lessonOutline!.getOutline('les-1')).rejects.toThrow(/lesson:read/);
        expect(error.mock.calls.some((call) => String(call[0]).includes('lessonOutline.getOutline'))).toBe(true);
      } finally {
        error.mockRestore();
      }
    });
  });

  describe('services.progressRead', () => {
    it('声明 progress:read 后可读逐生明细', async () => {
      const manifest: Manifest = { ...testManifest, capabilitiesProposed: ['progress:read'] };
      const ctx = await setupContext({ manifest });

      await expect(ctx.services.progressRead!.listLessonProgress({ lessonId: 'les-1' })).resolves.toEqual([]);
      await expect(
        ctx.services.progressRead!.listActivityProgress({ lessonId: 'les-1', activityId: 'xuean:act-1' }),
      ).resolves.toEqual([]);
    });

    it('未声明 progress:read 时 list* 拒绝，getMyProgress 不受门禁', async () => {
      const ctx = await setupContext();
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        await expect(ctx.services.progressRead!.listLessonProgress({ lessonId: 'les-1' })).rejects.toThrow(
          /progress:read/,
        );
        expect(error.mock.calls.some((call) => String(call[0]).includes('listLessonProgress'))).toBe(true);
        await expect(ctx.services.progressRead!.getMyProgress({ lessonId: 'les-1' })).resolves.toMatchObject({
          lessonId: 'les-1',
          activities: [],
        });
      } finally {
        error.mockRestore();
      }
    });
  });

  describe('services.eventBus 进度订阅门禁', () => {
    it('只声明能力、未在 subscribes 里列出事件时拒绝', async () => {
      const ctx = await setupContext({
        manifest: { ...testManifest, capabilitiesProposed: ['progress:read'] },
      });
      await expect(ctx.services.eventBus!.subscribe('activity.progress_updated', () => {})).rejects.toMatchObject({
        code: 'PROGRESS_SUBSCRIPTION_DENIED',
        reason: 'not-declared',
      });
    });

    it('只声明 subscribes、没有 progress:read 能力时拒绝', async () => {
      const ctx = await setupContext({
        manifest: { ...testManifest, subscribes: ['student.progress_updated'] },
      });
      await expect(ctx.services.eventBus!.subscribe('student.progress_updated', () => {})).rejects.toMatchObject({
        code: 'PROGRESS_SUBSCRIPTION_DENIED',
        reason: 'missing-capability',
      });
    });

    it('能力 + 白名单同时满足才放行，且不波及其它事件', async () => {
      const ctx = await setupContext({
        manifest: {
          ...testManifest,
          capabilitiesProposed: ['progress:read'],
          subscribes: ['student.progress_updated'],
        },
      });
      await expect(ctx.services.eventBus!.subscribe('student.progress_updated', () => {})).resolves.toBeUndefined();
      // 非进度事件不受白名单约束（存量插件行为不变）
      await expect(ctx.services.eventBus!.subscribe('lesson.created', () => {})).resolves.toBeUndefined();
      // 未列进白名单的另一个进度事件仍拒绝
      await expect(ctx.services.eventBus!.subscribe('activity.progress_updated', () => {})).rejects.toMatchObject({
        reason: 'not-declared',
      });
    });
  });

  // ── Test 2 ──────────────────────────────────────────────────────────

  it('Test 2: PluginContext.services 被 Object.freeze() 冻结', async () => {
    const ctx = await setupContext();
    expect(Object.isFrozen(ctx.services)).toBe(true);
  });

  // ── Test 3 ──────────────────────────────────────────────────────────

  it('Test 3: createSafeFunction 切断原型链并阻止 constructor 访问', () => {
    const originalFn = () => 'hello';
    const safeFn = createSafeFunction(originalFn);

    // 原型链应被切断
    expect(Object.getPrototypeOf(safeFn)).toBeNull();

    // constructor 属性应被阻止
    expect((safeFn as any).constructor).toBeUndefined();

    // 函数应仍可正常调用
    expect(safeFn()).toBe('hello');
  });

  // ── Test 4 ──────────────────────────────────────────────────────────

  it('Test 4: 包装的 commandBus.registerHandler 在 tracker 中注册 dispose', async () => {
    const tracker = new ResourceTracker();
    const registry = await setupRegistry();
    const rawCommandBus = await registry.resolve(ICommandBusServiceToken);
    const ctx = await setupContext({ registry, tracker });

    // 调用 registerHandler — 应自动 registerHandler + tracker.track()
    const handler = { execute: vi.fn().mockResolvedValue(undefined) };
    await ctx.services.commandBus!.registerHandler('plugin-id-123.testcommand', handler);

    // 验证原始 registerHandler 被调用
    expect(rawCommandBus.registerHandler).toHaveBeenCalled();

    // 验证 disposeAll 会调用 unregisterHandler
    tracker.disposeAll('plugin-id-123');
    expect(rawCommandBus.unregisterHandler).toHaveBeenCalledWith('plugin-id-123.testcommand');
  });

  // ── Test 4b / 4c：Issue #71 — 缺描述符的 load-time 告警 ────────────────

  it('Test 4b: registerHandler 时若没有匹配的 ActionDescriptor，输出清晰告警（不改变默认拒绝策略）', async () => {
    const registry = await setupRegistry();
    const ctx = await setupContext({ registry });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await ctx.services.commandBus!.registerHandler('missing.cmd', { execute: async () => undefined });
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('without a matching ActionDescriptor'));
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('default-deny'));
    } finally {
      warn.mockRestore();
    }
  });

  it('Test 4c: 已声明 ActionDescriptor 的命令不产生告警', async () => {
    const registry = await setupRegistry();
    const actionRegistry = await registry.resolve(IActionRegistryServiceToken);
    (actionRegistry.getActionByCommandType as any).mockImplementation(async (type: string) =>
      type === 'known.cmd' ? { commandType: 'known.cmd' } : undefined,
    );
    const ctx = await setupContext({ registry });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await ctx.services.commandBus!.registerHandler('known.cmd', { execute: async () => undefined });
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  // ── Test 5 ──────────────────────────────────────────────────────────

  it('Test 5: 包装的 eventBus.subscribe 在 tracker 中注册 dispose', async () => {
    const tracker = new ResourceTracker();
    const registry = await setupRegistry();
    const rawEventBus = await registry.resolve(IEventBusServiceToken);
    const ctx = await setupContext({ registry, tracker });

    // 订阅事件 — 应自动 tracker.track()
    await ctx.services.eventBus!.subscribe('test.event', vi.fn());

    // 验证原始 subscribe 被调用
    expect(rawEventBus.subscribe).toHaveBeenCalled();

    // 验证 disposeAll 会清理资源（通过调用 unsubscribe）
    tracker.disposeAll('plugin-id-123');
    expect(rawEventBus.unsubscribe).toHaveBeenCalled();
  });

  it('Test 5b: 包装的 eventBus.unsubscribe 能够使用原始函数引用成功退订', async () => {
    const tracker = new ResourceTracker();
    const registry = await setupRegistry();
    const rawEventBus = await registry.resolve(IEventBusServiceToken);
    const ctx = await setupContext({ registry, tracker });

    const originalListener = vi.fn();
    await ctx.services.eventBus!.subscribe('test.event', originalListener);

    // 取得注册给 rawEventBus 的 safeSubscriber 引用
    const registeredWrapper = (rawEventBus.subscribe as any).mock.calls[0][1];
    expect(typeof registeredWrapper).toBe('function');
    expect(registeredWrapper).not.toBe(originalListener);

    // 调用 ctx.services.eventBus.unsubscribe 并传入 originalListener
    await ctx.services.eventBus!.unsubscribe('test.event', originalListener);

    // rawEventBus.unsubscribe 必须接收到 registeredWrapper，确保底层成功卸载
    expect(rawEventBus.unsubscribe).toHaveBeenCalledWith('test.event', registeredWrapper);
  });

  // ── Test 6 ──────────────────────────────────────────────────────────

  it('Test 6: 包装的 processManager.registerHandler 在 tracker 中注册 dispose', async () => {
    const tracker = new ResourceTracker();
    const registry = await setupRegistry();
    const rawProcess = await registry.resolve(IProcessServiceToken);
    const ctx = await setupContext({ registry, tracker });

    // 注册 process handler — 应自动 tracker.track()
    await ctx.services.processManager!.registerHandler('test.task', vi.fn());

    // 验证原始 registerHandler 被调用，且 taskType 已被加上插件命名空间前缀（B-5）。
    // 不加前缀时 ProcessManager.handlers 是全局 Map、后者顶掉前者 ——
    // 实测两个插件都 registerHandler('shared-task') 后 handlers 表大小为 1，
    // 先注册者的 handler 被调用 0 次。
    expect(rawProcess.registerHandler).toHaveBeenCalledWith('plugin-id-123::test.task', expect.any(Function));

    // 验证 disposeAll 会清理资源，且用**同一个**带前缀的 key
    tracker.disposeAll('plugin-id-123');
    expect(rawProcess.unregisterHandler).toHaveBeenCalledWith('plugin-id-123::test.task');
  });

  // ── Test 7 ──────────────────────────────────────────────────────────

  it('Test 7: 包装的 processManager.registerInterval 在 tracker 中注册 dispose', async () => {
    const tracker = new ResourceTracker();
    const registry = new ServiceRegistry();

    // 为 processService 的 registerInterval 提供返回 processId 的 mock
    const mockProcessService = {
      spawn: vi.fn().mockResolvedValue('proc-1'),
      kill: vi.fn().mockResolvedValue(undefined),
      registerHandler: vi.fn().mockResolvedValue(undefined),
      unregisterHandler: vi.fn().mockResolvedValue(undefined),
      registerInterval: vi.fn().mockResolvedValue('interval-456'),
      restore: vi.fn().mockResolvedValue(undefined),
    };

    await registry.register(IProcessServiceToken, mockProcessService as any);
    await registry.register(ICommandBusServiceToken, {
      execute: vi.fn().mockResolvedValue(undefined),
      registerHandler: vi.fn().mockResolvedValue(undefined),
      unregisterHandler: vi.fn().mockResolvedValue(undefined),
      createCommand: vi.fn().mockResolvedValue(undefined),
      setInterceptor: vi.fn().mockResolvedValue(undefined),
    } as any);
    await registry.register(IEventBusServiceToken, {
      publish: vi.fn().mockResolvedValue(undefined),
      subscribe: vi.fn().mockResolvedValue(undefined),
      unsubscribe: vi.fn().mockResolvedValue(undefined),
    } as any);
    await registry.register(IActionRegistryServiceToken, {
      register: vi.fn().mockResolvedValue(undefined),
      unregister: vi.fn().mockResolvedValue(undefined),
      getAllActions: vi.fn().mockResolvedValue([]),
      getAgentTools: vi.fn().mockResolvedValue([]),
      getActionByToolName: vi.fn().mockResolvedValue(undefined),
      getActionByCommandType: vi.fn().mockResolvedValue(undefined),
    } as any);
    await registry.register(ICapabilityServiceToken, {
      grant: vi.fn().mockResolvedValue(undefined),
      revokeAll: vi.fn().mockResolvedValue(undefined),
      check: vi.fn().mockResolvedValue(true),
    } as any);
    await registry.register(IStorageServiceToken, {
      get: vi.fn().mockResolvedValue(null),
      set: vi.fn().mockResolvedValue(undefined),
      delete: vi.fn().mockResolvedValue(undefined),
    } as any);
    await registry.register(IAIServiceToken, {
      generateText: vi.fn().mockResolvedValue('AI response'),
    } as any);
    await registry.register(IPointsDimensionRegistryToken, {
      registerDimension: vi.fn(),
      getDimension: vi.fn().mockReturnValue(undefined),
      listDimensions: vi.fn().mockReturnValue([]),
    } as any);
    await registry.register(IPointsLedgerServiceToken, {
      addPoints: vi.fn().mockResolvedValue({
        studentId: '',
        classId: '',
        dimensionId: '',
        deltaPoints: 0,
        reason: '',
        timestamp: 0,
      }),
      getLogs: vi.fn().mockResolvedValue([]),
      getStudentTotalByDimension: vi.fn().mockResolvedValue(0),
      getStudentDimensionSummary: vi.fn().mockResolvedValue({}),
    } as any);

    const ctx = await setupContext({ registry, tracker });

    // 注册 interval — 应自动 tracker.track()
    const processId = await ctx.services.processManager!.registerInterval('test-interval', 1000, vi.fn());

    expect(processId).toBe('interval-456');
    expect(mockProcessService.registerInterval).toHaveBeenCalled();

    // 验证 disposeAll 会 kill 进程
    tracker.disposeAll('plugin-id-123');
    expect(mockProcessService.kill).toHaveBeenCalledWith('interval-456');
  });

  // ── Test 8 ──────────────────────────────────────────────────────────

  it('Test 8: capability 服务方法经过 createSafeFunction 包装但不在 tracker 中注册 dispose', async () => {
    const tracker = new ResourceTracker();
    const registry = await setupRegistry();
    const rawCapability = await registry.resolve(ICapabilityServiceToken);
    const ctx = await setupContext({ registry, tracker });

    // 插件不能自己授予或撤销能力。check 仍然是只读代理，且不登记清理。
    expect(() => ctx.services.capability!.grant('actor-1', 'test:read')).toThrow(/cannot grant/);
    ctx.services.capability!.check('actor-1', 'test:read');
    expect(() => ctx.services.capability!.revokeAll('actor-1')).toThrow(/cannot revoke/);

    expect(rawCapability.grant).not.toHaveBeenCalled();
    expect(rawCapability.check).toHaveBeenCalledWith('actor-1', 'test:read');
    expect(rawCapability.revokeAll).not.toHaveBeenCalled();

    // 验证 capability 方法不注册 dispose（disposeAll 不应有副作用）
    // 不应抛出错误 — capability 不注册资源
    expect(() => tracker.disposeAll('plugin-id-123')).not.toThrow();
  });

  // ── Test 9 ──────────────────────────────────────────────────────────

  it('Test 9: ctx.provide(token, instance) 使用 Token.version 注册服务并验证 manifest.provides', async () => {
    const tracker = new ResourceTracker();
    const registry = await setupRegistry();

    // 创建声明 provides 的 manifest
    const manifestWithProvides: Manifest = {
      id: 'ext-my-service',
      name: 'My Service',
      version: '1.0.0',
      main: 'index.js',
      provides: ['ext-my-service:IMyService'],
    };

    const ctx = await setupContext({ registry, tracker, pluginId: 'ext-my-service', manifest: manifestWithProvides });

    // 定义接口和 Token（模拟插件 contracts/ 中的定义）
    interface IMyService {
      doWork(): number;
    }
    const MyToken = new Token<IMyService>('ext-my-service:IMyService', '2.3.1');

    const instance: IMyService = { doWork: () => 42 };

    // 调用 ctx.provide(token, instance)
    await ctx.provide(MyToken, instance);

    // 验证 ServiceRegistry 中有注册，且版本为 2.3.1（非硬编码 1.0.0）
    const resolved = await registry.resolve(MyToken);
    expect(resolved).toBe(instance);

    // 验证版本号
    const storedVersion = registry.getVersion('ext-my-service:IMyService');
    expect(storedVersion).toBe('2.3.1');

    // 验证 dispose 清理
    tracker.disposeAll('ext-my-service');

    // 清理后不应再能 resolve
    await expect(registry.resolve(MyToken)).rejects.toThrow(
      'No provider registered for token: ext-my-service:IMyService',
    );
  });

  it('Test 9b: ctx.provide 拒绝未在 manifest.provides 中声明的 token', async () => {
    const tracker = new ResourceTracker();
    const registry = await setupRegistry();

    // manifest 没有 provides 字段
    const ctx = await setupContext({ registry, tracker });

    interface IMyService {
      doWork(): void;
    }
    const MyToken = new Token<IMyService>('ext-something:IMyService', '1.0.0');
    const instance: IMyService = { doWork: () => {} };

    await expect(ctx.provide(MyToken, instance)).rejects.toThrow('not declared in manifest.provides');
  });

  // ── Test 10 ──────────────────────────────────────────────────────────

  it('Test 10: 跨插件服务 provide → resolve 闭环（V3.2 E2E）', async () => {
    // 模拟提供方插件
    const providerTracker = new ResourceTracker();
    const registry = await setupRegistry();

    interface IScoringService {
      getScore(): number;
    }
    const ScoringToken = new Token<IScoringService>('ext-provider:IScoringService', '1.0.0');

    const providerManifest: Manifest = {
      id: 'ext-provider',
      name: 'Provider Plugin',
      version: '1.0.0',
      main: 'index.js',
      provides: ['ext-provider:IScoringService'],
    };

    const ctxProvider = await buildContext(registry, providerTracker, 'ext-provider', providerManifest, mockDb());

    const scoringInstance: IScoringService = { getScore: () => 95 };
    await ctxProvider.provide(ScoringToken, scoringInstance);

    // 模拟消费方插件
    const consumerTracker = new ResourceTracker();
    const ctxConsumer = await buildContext(registry, consumerTracker, 'ext-consumer', testManifest, mockDb());

    // V3.2: 类型安全的 resolve
    const resolved = await ctxConsumer.resolve(ScoringToken);
    // 类型推断：resolved 类型为 IScoringService
    const score: number = resolved.getScore();
    expect(score).toBe(95);
    expect(resolved).toBe(scoringInstance); // 同一个实例

    // 验证版本号正确存储
    const version = registry.getVersion('ext-provider:IScoringService');
    expect(version).toBe('1.0.0');

    // 清理
    providerTracker.disposeAll('ext-provider');

    // 提供方卸载后，消费方应无法解析
    await expect(ctxConsumer.resolve(ScoringToken)).rejects.toThrow(
      'No provider registered for token: ext-provider:IScoringService',
    );
  });
});

// ── actionRegistry 命名空间前缀化 ────────────────────────────────────────

/**
 * `wrapActionRegistry` 的前缀化行为。
 *
 * 为什么重要：`wrapCommandBus.registerHandler` 一直会自动给第三方插件的命令
 * 加 `manifest.id.` 前缀，但 action **描述符**此前原样入库。于是内核拦截器
 * `getActionByCommandType(实际派发名)` 命不中描述符 —— `inputSchema` 校验与
 * `capabilityRequired` 静默失效，AI 侧第三方技能（强制前缀化）也拿不到
 * 描述符，报 `Command not registered`。
 */
describe('actionRegistry 命名空间前缀化（wrapActionRegistry）', () => {
  const remoteManifest: Manifest = {
    id: 'openlearn-plugin-demo',
    name: 'Demo',
    version: '1.0.0',
    main: 'index.js',
  };

  async function setupWithActionMock(manifest: Manifest = remoteManifest) {
    const registry = await setupRegistry();
    const actionRegistry = await registry.resolve(IActionRegistryServiceToken);
    const ctx = await buildContext(registry, new ResourceTracker(), 'db-uuid-1', manifest, mockDb());
    return { ctx, register: actionRegistry.register as unknown as ReturnType<typeof vi.fn> };
  }

  const descriptor: ActionDescriptor = {
    id: 'demo-list',
    commandType: 'grade.list_configs',
    description: 'list',
    inputSchema: { type: 'OBJECT', properties: {} },
    capabilityRequired: 'lesson:read',
  };

  it('第三方插件的 commandType 自动加 manifest.id 前缀', async () => {
    const { ctx, register } = await setupWithActionMock();

    await ctx.services.actionRegistry!.register(descriptor);

    expect(register).toHaveBeenCalledTimes(2);
    expect(register.mock.calls[0][0]).toMatchObject({
      id: 'demo-list',
      commandType: 'openlearn-plugin-demo.grade.list_configs',
    });
  });

  it('同时注册裸名兼容别名，且别名不进 AI 工具箱（exposeToAgent: false）', async () => {
    const { ctx, register } = await setupWithActionMock();

    await ctx.services.actionRegistry!.register(descriptor);

    const alias = register.mock.calls[1][0];
    expect(alias).toMatchObject({
      id: 'demo-list__raw_alias',
      commandType: 'grade.list_configs',
      // 裸名在 commandBus 里没有 handler，模型选中只会拿到「命令未注册」
      exposeToAgent: false,
    });
  });

  it('已带前缀的 commandType 不重复加前缀，也不注册别名', async () => {
    const { ctx, register } = await setupWithActionMock();

    await ctx.services.actionRegistry!.register({
      ...descriptor,
      commandType: 'openlearn-plugin-demo.grade.list_configs',
    });

    expect(register).toHaveBeenCalledTimes(1);
    expect(register.mock.calls[0][0].commandType).toBe('openlearn-plugin-demo.grade.list_configs');
  });

  it('内核插件（@openlearn/*）保持全局命名空间，不加前缀也不加别名', async () => {
    const kernelManifest: Manifest = {
      id: '@openlearn/plugin-demo',
      name: 'Kernel Demo',
      version: '1.0.0',
      main: 'index.js',
    };
    const { ctx, register } = await setupWithActionMock(kernelManifest);

    await ctx.services.actionRegistry!.register(descriptor);

    expect(register).toHaveBeenCalledTimes(1);
    expect(register.mock.calls[0][0]).toMatchObject({ id: 'demo-list', commandType: 'grade.list_configs' });
  });

  it('dispose 时前缀描述符与裸名别名一并反注册', async () => {
    const registry = await setupRegistry();
    const actionRegistry = await registry.resolve(IActionRegistryServiceToken);
    const unregister = actionRegistry.unregister as unknown as ReturnType<typeof vi.fn>;
    const tracker = new ResourceTracker();
    const ctx = await buildContext(registry, tracker, 'db-uuid-1', remoteManifest, mockDb());

    await ctx.services.actionRegistry!.register(descriptor);
    tracker.disposeAll('db-uuid-1');

    expect(unregister.mock.calls.map((c) => c[0])).toEqual(
      expect.arrayContaining(['demo-list', 'demo-list__raw_alias']),
    );
  });
});

/**
 * 课件运行时脚本注册表的归属隔离（Issue IL07DM）。
 *
 * 注册表 key 是 `${owner}::${id}` 且 `register` 直接覆盖 —— 插件若能自报 owner，
 * 就能覆盖平台自己的分数监视器 / 逐题探针（脚本会跑在**每个学生的**课件 iframe 里），
 * 或用 `clear()` 清空全平台脚本。这里把 owner 注入与清理范围钉死。
 */
describe('ctx.resolve(ICoursewareRuntimeScriptRegistry) 归属隔离', () => {
  class FakeRuntimeScriptRegistry {
    entries: Array<{ owner: string; id: string }> = [];
    register(owner: string, script: { id: string }) {
      this.entries.push({ owner, id: script.id });
    }
    unregister(owner: string, id: string) {
      this.entries = this.entries.filter((e) => !(e.owner === owner && e.id === id));
    }
    clear(owner?: string) {
      this.entries = owner ? this.entries.filter((e) => e.owner !== owner) : [];
    }
    list() {
      return this.entries;
    }
    listOwners() {
      return [...new Set(this.entries.map((e) => e.owner))];
    }
  }

  async function setupWithRegistry(fake: FakeRuntimeScriptRegistry, pluginId: string) {
    const registry = await setupRegistry();
    await registry.register(ICoursewareRuntimeScriptRegistryToken, fake as never);
    const tracker = new ResourceTracker();
    const ctx = await buildContext(registry, tracker, pluginId, testManifest, mockDb());
    const resolved = (await ctx.resolve(ICoursewareRuntimeScriptRegistryToken)) as unknown as {
      register: (owner: string, script: { id: string; source?: string }) => void;
      unregister: (owner: string, id: string) => void;
      clear: (owner?: string) => void;
    };
    return { ctx, tracker, resolved, fake };
  }

  it('插件自报 owner 被忽略，一律以 pluginId 归属', async () => {
    const fake = new FakeRuntimeScriptRegistry();
    fake.register('@openlearn/plugin-builtin', { id: 'score-variable-monitor' });
    const { resolved, fake: store } = await setupWithRegistry(fake, 'ext-evil');

    // 插件尝试冒充平台身份覆盖分数监视器
    resolved.register('@openlearn/plugin-builtin', { id: 'score-variable-monitor', source: '/* x */' });

    const builtinEntries = store.entries.filter((e) => e.owner === '@openlearn/plugin-builtin');
    const ownEntries = store.entries.filter((e) => e.owner === 'ext-evil');
    expect(builtinEntries).toHaveLength(1);
    expect(builtinEntries[0].id).toBe('score-variable-monitor');
    expect(ownEntries).toHaveLength(1);
  });

  it('clear() 省略 owner 时只清自己的脚本（平台探针不受影响）', async () => {
    const fake = new FakeRuntimeScriptRegistry();
    fake.register('@openlearn/plugin-builtin', { id: 'answer-detail-probe' });
    const { resolved, fake: store } = await setupWithRegistry(fake, 'ext-a');

    resolved.register('ext-a', { id: 'my-probe', source: '/* x */' });
    resolved.clear();

    expect(store.entries.map((e) => e.id)).toEqual(['answer-detail-probe']);
  });

  it('unregister 只能注销自己的脚本', async () => {
    const fake = new FakeRuntimeScriptRegistry();
    fake.register('@openlearn/plugin-builtin', { id: 'answer-detail-probe' });
    const { resolved, fake: store } = await setupWithRegistry(fake, 'ext-a');

    resolved.unregister('@openlearn/plugin-builtin', 'answer-detail-probe');

    expect(store.entries.map((e) => e.id)).toEqual(['answer-detail-probe']);
  });

  it('插件停用时 ResourceTracker 按 owner 回收其脚本', async () => {
    const fake = new FakeRuntimeScriptRegistry();
    fake.register('@openlearn/plugin-builtin', { id: 'answer-detail-probe' });
    const { resolved, tracker, fake: store } = await setupWithRegistry(fake, 'ext-a');

    resolved.register('ext-a', { id: 'my-probe', source: '/* x */' });
    tracker.disposeAll('ext-a');

    expect(store.entries.map((e) => e.id)).toEqual(['answer-detail-probe']);
  });
});
