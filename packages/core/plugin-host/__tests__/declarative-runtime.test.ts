import { describe, it, expect, vi } from 'vitest';
import { applyDeclarativeExtensions } from '../declarative-runtime.js';
import type { Manifest } from '../../esm-loader/manifest-schema.js';

function buildDeps(contributes: Record<string, unknown>) {
  const executed: Array<{ type: string; payload: unknown }> = [];
  const intervals: Array<{ name: string; intervalMs: number; tick: () => void }> = [];
  const subscribers: Array<{ eventType: string; handler: (event: unknown) => void }> = [];
  const actions: Array<Record<string, unknown>> = [];
  const warnings: string[] = [];

  const deps = {
    pluginId: 'uuid-1',
    manifest: { id: 'ext-demo', name: 'Demo', version: '1.0.0', main: 'index.js', contributes } as unknown as Manifest,
    commandBus: {
      execute: vi.fn(async (command: { type: string; payload: unknown }) => {
        executed.push({ type: command.type, payload: command.payload });
      }),
    },
    eventBus: {
      subscribe: vi.fn(async (eventType: string, handler: (event: unknown) => void) => {
        subscribers.push({ eventType, handler });
      }),
    },
    actionRegistry: {
      register: vi.fn(async (descriptor: Record<string, unknown>) => {
        actions.push(descriptor);
      }),
    },
    processManager: {
      registerInterval: vi.fn(async (name: string, intervalMs: number, tick: () => void) => {
        intervals.push({ name, intervalMs, tick });
        return `proc-${intervals.length}`;
      }),
    },
    log: { warn: (message: string) => warnings.push(message) },
  };

  return { deps, executed, intervals, subscribers, actions, warnings };
}

describe('声明式运行时扩展（schedules / automations / ai_tools）', () => {
  it('schedules 按 intervalMs 注册，tick 时派发命令', async () => {
    const { deps, executed, intervals } = buildDeps({
      schedules: [{ id: 'daily', commandType: 'ext-demo.sync', intervalMs: 60_000, payload: { scope: 'all' } }],
    });

    await applyDeclarativeExtensions(deps as never);
    expect(intervals).toHaveLength(1);
    expect(intervals[0].name).toBe('plugin:ext-demo:daily');
    expect(intervals[0].intervalMs).toBe(60_000);

    intervals[0].tick();
    await Promise.resolve();
    expect(executed).toEqual([{ type: 'ext-demo.sync', payload: { scope: 'all' } }]);
  });

  it('cron-only 声明被跳过并告警（不静默失效）', async () => {
    const { deps, intervals, warnings } = buildDeps({
      schedules: [{ id: 'cron', commandType: 'ext-demo.sync', cron: '0 8 * * *' }],
    });

    await applyDeclarativeExtensions(deps as never);
    expect(intervals).toHaveLength(0);
    expect(warnings.join('\n')).toContain('cron');
  });

  it('automations 只在 if 浅匹配命中时派发命令', async () => {
    const { deps, executed, subscribers } = buildDeps({
      automations: [{ id: 'on-submit', on: 'assignment.submitted', if: { classId: 'c1' }, run: 'ext-demo.notify' }],
    });

    await applyDeclarativeExtensions(deps as never);
    expect(subscribers).toHaveLength(1);
    expect(subscribers[0].eventType).toBe('assignment.submitted');

    subscribers[0].handler({ payload: { classId: 'c2' } });
    expect(executed).toHaveLength(0);

    subscribers[0].handler({ payload: { classId: 'c1' } });
    await Promise.resolve();
    expect(executed).toEqual([{ type: 'ext-demo.notify', payload: {} }]);
  });

  it('ai_tools 以命名空间 id 注册，并带 agent:tool 能力门禁', async () => {
    const { deps, actions } = buildDeps({
      ai_tools: [
        {
          id: 'sync',
          commandType: 'ext-demo.sync',
          description: '同步外部名单',
          inputSchema: { type: 'object', properties: { scope: { type: 'string' } } },
        },
      ],
    });

    await applyDeclarativeExtensions(deps as never);
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({
      id: 'ext-demo:sync',
      commandType: 'ext-demo.sync',
      description: '同步外部名单',
      capabilityRequired: 'agent:tool',
    });
  });

  it('未注入 ProcessManager 时 schedules 告警跳过，其余仍生效', async () => {
    const { deps, warnings, actions } = buildDeps({
      schedules: [{ id: 'daily', commandType: 'ext-demo.sync', intervalMs: 5_000 }],
      ai_tools: [{ id: 't', commandType: 'ext-demo.sync', description: 'd' }],
    });

    await applyDeclarativeExtensions({ ...deps, processManager: null } as never);
    expect(warnings.join('\n')).toContain('ProcessManager');
    expect(actions).toHaveLength(1);
  });
});
