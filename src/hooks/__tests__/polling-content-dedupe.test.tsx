// @vitest-environment jsdom
/**
 * 回归：2s 轮询返回同一份数据时，各 hook 必须保留上一份引用。
 *
 * 全局轮询（`useAppPolling`）每 2 秒把 events / approvals / plugins / labs /
 * schedules / vfs / processes / 名册等重新拉一遍。此前这些 `setX(...)` 每次
 * 都写入一个新数组 / 新对象，导致所有以它为依赖的 effect 与下游组件被周期性
 * 击穿（历史症状：课堂「学生提交数据」列表闪动、机房管理整表重算）。
 * 现在统一用 `contentEqual` 就地去重：内容没变就返回旧引用。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useLabAndSchedule } from '../useLabAndSchedule';
import { useSystemData } from '../useSystemData';
import { usePluginManagement } from '../usePluginManagement';
import { useClassOps } from '../useClassOps';

/**
 * 按 URL 前缀返回固定响应；每次 `json()` 都深拷贝一份，模拟「内容相同但
 * 引用全新的网络响应」。
 */
function stubFetch(routes: Record<string, unknown>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const url = String(input);
      const hit = Object.keys(routes).find((prefix) => url.startsWith(prefix));
      const payload = hit ? routes[hit] : null;
      return {
        ok: true,
        headers: { get: () => 'application/json' },
        json: async () => JSON.parse(JSON.stringify(payload)),
      };
    }),
  );
}

async function callTwice(fn: () => Promise<void>) {
  await act(async () => {
    await fn();
  });
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('轮询数据的引用去重', () => {
  it('useLabAndSchedule：内容未变的机房/今日课表/班级课表保留原引用', async () => {
    const labs = [{ id: 'lab-1', name: '机房一' }];
    const schedules = [{ id: 'sch-1', class_id: 'c1' }];
    stubFetch({
      '/api/labs': labs,
      '/api/schedules/today': { success: true, schedules },
      '/api/classes/c1/schedules': schedules,
    });

    const { result } = renderHook(() => useLabAndSchedule());

    await act(async () => {
      await result.current.fetchLabs();
      await result.current.fetchTodaySchedules();
    });
    const firstLabs = result.current.computerLabs;
    const firstTodaySchedules = result.current.todaySchedules;

    await act(async () => {
      await result.current.fetchClassSchedules('c1');
    });
    const firstClassSchedules = result.current.classSchedulesMap;

    await act(async () => {
      await result.current.fetchLabs();
      await result.current.fetchTodaySchedules();
      await result.current.fetchClassSchedules('c1');
    });

    expect(result.current.computerLabs).toBe(firstLabs);
    expect(result.current.todaySchedules).toBe(firstTodaySchedules);
    expect(result.current.classSchedulesMap).toBe(firstClassSchedules);
  });

  it('useLabAndSchedule：内容变化时仍然更新，且不再暴露 loadingLabs', async () => {
    stubFetch({ '/api/labs': [{ id: 'lab-1' }] });
    const { result } = renderHook(() => useLabAndSchedule());

    await act(async () => {
      await result.current.fetchLabs();
    });
    const firstLabs = result.current.computerLabs;

    stubFetch({ '/api/labs': [{ id: 'lab-1' }, { id: 'lab-2' }] });
    await act(async () => {
      await result.current.fetchLabs();
    });

    expect(result.current.computerLabs).not.toBe(firstLabs);
    expect(result.current.computerLabs).toHaveLength(2);
    expect('loadingLabs' in result.current).toBe(false);
  });

  it('useSystemData：VFS / 进程 / 注册命令内容未变时保留原引用', async () => {
    const nodes = [{ id: 'n1', name: 'root' }];
    const processes = [{ id: 'p1', status: 'running' }];
    const commands = [{ name: 'lesson.create' }];
    stubFetch({
      '/api/vfs': nodes,
      '/api/processes': processes,
      '/api/commands/registered': commands,
    });

    const { result } = renderHook(() => useSystemData({ role: 'teacher' }));

    await act(async () => {
      await result.current.fetchVfs(null);
      await result.current.fetchProcesses();
      await result.current.fetchRegisteredCommands();
    });
    const first = {
      vfsNodes: result.current.vfsNodes,
      processes: result.current.processes,
      commands: result.current.registeredCommands,
    };

    await act(async () => {
      await result.current.fetchVfs(null);
      await result.current.fetchProcesses();
      await result.current.fetchRegisteredCommands();
    });

    expect(result.current.vfsNodes).toBe(first.vfsNodes);
    expect(result.current.processes).toBe(first.processes);
    expect(result.current.registeredCommands).toBe(first.commands);
  });

  it('usePluginManagement：插件/事件/审批内容未变时保留原引用', async () => {
    stubFetch({
      '/api/plugins': [{ id: 'pl-1', enabled: true }],
      '/api/ai-providers': [],
      '/api/events': [{ id: 'ev-1', type: 'lesson.created' }],
      '/api/approvals': [{ id: 'ap-1' }],
    });

    const { result } = renderHook(() =>
      usePluginManagement({
        session: { role: 'administrator', username: 'admin', userId: 'usr_admin' } as never,
        host: {},
        lang: 'zh',
        addToast: vi.fn() as never,
        setChatLog: vi.fn() as never,
        setTeacherTab: vi.fn(),
        fetchLessons: async () => {},
      }),
    );

    await act(async () => {
      await result.current.fetchPlugins();
      await result.current.fetchEvents();
      await result.current.fetchApprovals();
    });
    const first = {
      plugins: result.current.plugins,
      events: result.current.events,
      approvals: result.current.approvals,
    };

    await act(async () => {
      await result.current.fetchPlugins();
      await result.current.fetchEvents();
      await result.current.fetchApprovals();
    });

    expect(result.current.plugins).toBe(first.plugins);
    expect(result.current.events).toBe(first.events);
    expect(result.current.approvals).toBe(first.approvals);
  });

  it('useClassOps：班级名册内容未变时不重建映射表', async () => {
    stubFetch({ '/api/classes/c1/students': [{ id: 's1', name: '张三' }] });

    const { result } = renderHook(() => useClassOps({ fetchClassSchedules: async () => {} }));

    await act(async () => {
      await result.current.fetchClassStudents('c1');
    });
    const firstMap = result.current.classStudentsMap;
    expect(firstMap.c1).toHaveLength(1);

    await act(async () => {
      await result.current.fetchClassStudents('c1');
    });
    expect(result.current.classStudentsMap).toBe(firstMap);

    stubFetch({
      '/api/classes/c1/students': [
        { id: 's1', name: '张三' },
        { id: 's2', name: '李四' },
      ],
    });
    await act(async () => {
      await result.current.fetchClassStudents('c1');
    });
    expect(result.current.classStudentsMap).not.toBe(firstMap);
    expect(result.current.classStudentsMap.c1).toHaveLength(2);
  });
});
