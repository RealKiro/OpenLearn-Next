import { describe, it, expect } from 'vitest';
import { ReportExportRegistry } from '../report-export-registry.js';
import { DataSyncAdapterRegistry } from '../data-sync-adapter-registry.js';

describe('报表导出格式注册表（Issue IKZWW7 · P1）', () => {
  it('注册 / 列表 / 按 owner 撤销', () => {
    const registry = new ReportExportRegistry();
    registry.register('ext-grade', {
      id: 'ext-grade:edu-csv',
      labelZh: '教务 CSV',
      labelEn: 'Edu CSV',
      mime: 'text/csv',
      extension: 'csv',
      commandType: 'ext-grade.export_csv',
    });

    expect(registry.list()).toHaveLength(1);
    expect(registry.list()[0].owner).toBe('ext-grade');

    // 别的插件踢不掉
    expect(registry.unregister('ext-grade:edu-csv', 'ext-other')).toBe(false);
    expect(registry.unregister('ext-grade:edu-csv', 'ext-grade')).toBe(true);
    expect(registry.list()).toHaveLength(0);
  });

  it('拒绝无命名空间或缺少命令的格式', () => {
    const registry = new ReportExportRegistry();
    expect(() =>
      registry.register('ext-a', {
        id: 'edu-csv',
        labelZh: 'x',
        labelEn: 'x',
        mime: 'text/csv',
        extension: 'csv',
        commandType: 'ext-a.export',
      }),
    ).toThrow(/命名空间/);

    expect(() =>
      registry.register('ext-a', {
        id: 'ext-a:bad',
        labelZh: 'x',
        labelEn: 'x',
        mime: 'text/csv',
        extension: 'csv',
        commandType: '',
      }),
    ).toThrow(/commandType/);
  });
});

describe('外部数据同步适配器注册表（Issue IKZWW7 · P1）', () => {
  it('按 kind 过滤，且撤销受 owner 约束', () => {
    const registry = new DataSyncAdapterRegistry();
    registry.register('ext-sync', {
      id: 'ext-sync:timetable',
      kind: 'timetable',
      labelZh: '教务课表',
      labelEn: 'Timetable',
      commandType: 'ext-sync.pull_timetable',
    });
    registry.register('ext-sync', {
      id: 'ext-sync:roster',
      kind: 'roster',
      labelZh: '花名册',
      labelEn: 'Roster',
      commandType: 'ext-sync.pull_roster',
    });

    expect(registry.list()).toHaveLength(2);
    expect(registry.list('timetable')).toHaveLength(1);
    expect(registry.list('grade')).toHaveLength(0);

    expect(registry.unregister('ext-sync:roster', 'ext-other')).toBe(false);
    expect(registry.unregister('ext-sync:roster', 'ext-sync')).toBe(true);
    expect(registry.list('roster')).toHaveLength(0);
  });

  it('拒绝未知 kind 与非命名空间 id', () => {
    const registry = new DataSyncAdapterRegistry();
    expect(() =>
      registry.register('ext-a', {
        id: 'ext-a:x',
        kind: 'unknown' as never,
        labelZh: 'x',
        labelEn: 'x',
        commandType: 'ext-a.sync',
      }),
    ).toThrow(/未知 kind/);

    expect(() =>
      registry.register('ext-a', {
        id: 'plain',
        kind: 'grade',
        labelZh: 'x',
        labelEn: 'x',
        commandType: 'ext-a.sync',
      }),
    ).toThrow(/命名空间/);
  });
});
