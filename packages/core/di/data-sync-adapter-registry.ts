/**
 * 外部数据同步适配器注册表（Issue IKZWW7 · P1）。
 *
 * 课表 / 花名册 / 成绩目前只有点状的前端 `import.source` 槽位，服务端没有适配器契约；
 * 本注册表让插件按 kind 注册一条「同步能力」，宿主按 `commandType` 拉起同步任务。
 * 只存元数据，纯数据可跨隔离模式。
 */

import type { DataSyncAdapter, DataSyncKind, IDataSyncAdapterRegistry } from './interfaces.js';

const VALID_KINDS: ReadonlyArray<DataSyncKind> = ['roster', 'timetable', 'grade'];

export class DataSyncAdapterRegistry implements IDataSyncAdapterRegistry {
  private readonly adapters = new Map<string, DataSyncAdapter>();

  register(owner: string, adapter: DataSyncAdapter): void {
    if (!adapter?.id || !adapter.commandType) {
      throw new Error('[DataSyncAdapterRegistry] adapter.id 与 commandType 均为必填');
    }
    if (!VALID_KINDS.includes(adapter.kind)) {
      throw new Error(`[DataSyncAdapterRegistry] 未知 kind "${adapter.kind}"（可选：${VALID_KINDS.join(' / ')}）`);
    }
    if (!adapter.id.includes(':')) {
      throw new Error(`[DataSyncAdapterRegistry] adapter id "${adapter.id}" 必须带 "<pluginId>:" 命名空间`);
    }
    this.adapters.set(adapter.id, { ...adapter, owner });
  }

  unregister(id: string, owner?: string): boolean {
    const existing = this.adapters.get(id);
    if (!existing) return false;
    if (owner && existing.owner !== owner) return false;
    return this.adapters.delete(id);
  }

  list(kind?: DataSyncKind): DataSyncAdapter[] {
    const all = [...this.adapters.values()];
    return kind ? all.filter((adapter) => adapter.kind === kind) : all;
  }
}
