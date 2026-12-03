/**
 * 报表导出格式注册表（Issue IKZWW7 · P1）。
 *
 * 此前导出能力散落在各业务面板（前端 CSV / `classroom.post_class.exporter` 按钮），
 * 插件无法注册「一种导出格式」。本注册表只存**元数据 + commandType**，纯数据可跨隔离模式；
 * 真正生成文件时由宿主派发命令，命令返回 `{ filename, content, mime? }`。
 */

import type { IReportExportRegistry, ReportExportFormat } from './interfaces.js';

export class ReportExportRegistry implements IReportExportRegistry {
  private readonly formats = new Map<string, ReportExportFormat>();

  register(owner: string, format: ReportExportFormat): void {
    if (!format?.id || !format.commandType) {
      throw new Error('[ReportExportRegistry] format.id 与 commandType 均为必填');
    }
    if (!format.id.includes(':')) {
      throw new Error(`[ReportExportRegistry] format id "${format.id}" 必须带 "<pluginId>:" 命名空间`);
    }
    this.formats.set(format.id, { ...format, owner });
  }

  unregister(id: string, owner?: string): boolean {
    const existing = this.formats.get(id);
    if (!existing) return false;
    // 传 owner 时只允许注销自己的格式，避免插件互相踢掉对方的导出项。
    if (owner && existing.owner !== owner) return false;
    return this.formats.delete(id);
  }

  list(): ReportExportFormat[] {
    return [...this.formats.values()];
  }
}
