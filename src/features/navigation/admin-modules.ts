/**
 * 管理后台模块注册表（Phase 2）。
 *
 * 内置模块来自 Phase 0 的 `admin-modules.json` 契约；插件通过 `nav.item` 且
 * `group: 'admin'` 声明额外模块。这里只描述结构，不授予任何权限：能否进入
 * 管理后台仍由服务端门禁与 AdminDirectoryView 的宿主判断决定。
 */
import React from 'react';
import { Activity, BookOpen, Database, Server, Settings, Sparkles, Users } from 'lucide-react';
import {
  ADMIN_MODULE_IDS,
  PLUGIN_ADMIN_TAB_NAMESPACE,
  PROTECTED_ADMIN_MODULE_IDS,
  type AdminModuleId,
} from '../../../packages/core/themes/admin-module-ids';
import type { NavItemContribution } from './navigation-registry';

export interface AdminModuleDescriptor {
  id: string;
  label: { zh: string; en: string };
  icon: React.ComponentType<{ size?: number; className?: string }>;
  /** tab = 页内模块；action = 按钮（如主题管理）；plugin = 插件声明的模块 */
  kind: 'tab' | 'action' | 'plugin';
  /** AdminPanel 的 activeAdminTab 取值 */
  tab: string;
  pluginIcon?: string;
  pluginId?: string;
  position?: number;
}

const BUILTIN_MODULE_META: Record<
  AdminModuleId,
  {
    label: { zh: string; en: string };
    icon: React.ComponentType<{ size?: number; className?: string }>;
    kind: 'tab' | 'action';
  }
> = {
  directory: { label: { zh: '用户管理', en: 'User Management' }, icon: Users, kind: 'tab' },
  ai_providers: { label: { zh: 'AI 配置', en: 'AI Providers' }, icon: Server, kind: 'tab' },
  sqlite: { label: { zh: '系统监控', en: 'System Monitor' }, icon: Database, kind: 'tab' },
  site_settings: { label: { zh: '站点设置', en: 'Site Settings' }, icon: Settings, kind: 'tab' },
  courseware_policy: { label: { zh: '课件策略', en: 'Courseware Policy' }, icon: BookOpen, kind: 'tab' },
  courseware_diagnostics: { label: { zh: '课件诊断', en: 'Courseware Diagnostics' }, icon: Activity, kind: 'tab' },
  themes: { label: { zh: '主题管理', en: 'Theme Management' }, icon: Sparkles, kind: 'action' },
};

/** 内置模块顺序即 Phase 0 契约的模块顺序。 */
export const BUILTIN_ADMIN_MODULES: readonly AdminModuleDescriptor[] = ADMIN_MODULE_IDS.map((id) => ({
  id,
  ...BUILTIN_MODULE_META[id],
  tab: id,
}));

/**
 * 合并内置模块与 `nav.item` 的 `admin` 组贡献。
 * `hide` / `replaces` 遵循 Phase 0 保护清单；插件模块使用 `plugin:<pluginId>/<id>`
 * 作为 tab，与既有 `admin.tab` 面板渲染通道一致。
 */
export function resolveAdminModules(contributions: readonly NavItemContribution[] = []): AdminModuleDescriptor[] {
  const adminEntries = contributions.filter((entry) => entry.group === 'admin');
  const hidden = new Set<string>();
  const replaced = new Map<string, NavItemContribution>();
  const stale = new Set<NavItemContribution>();

  for (const entry of adminEntries) {
    for (const id of entry.hide ?? []) {
      if (!PROTECTED_ADMIN_MODULE_IDS.includes(id as AdminModuleId)) hidden.add(id);
    }
    const targetId = entry.replaces;
    if (targetId && BUILTIN_ADMIN_MODULES.some((m) => m.id === targetId)) {
      if (!PROTECTED_ADMIN_MODULE_IDS.includes(targetId as AdminModuleId) && !replaced.has(targetId)) {
        replaced.set(targetId, entry);
      } else if (replaced.has(targetId)) {
        stale.add(entry);
      }
    }
  }

  const modules: AdminModuleDescriptor[] = [];
  for (const module of BUILTIN_ADMIN_MODULES) {
    if (hidden.has(module.id) || replaced.has(module.id)) continue;
    modules.push(module);
  }

  const extras = adminEntries
    .filter((entry) => !stale.has(entry))
    .sort((a, b) => (a.position ?? 100) - (b.position ?? 100));
  for (const entry of extras) {
    modules.push({
      id: entry.id,
      label: { zh: entry.label, en: entry.labelEn ?? entry.label },
      icon: Sparkles,
      kind: 'plugin',
      tab: `${PLUGIN_ADMIN_TAB_NAMESPACE}${entry.pluginId ?? 'ext'}/${entry.id}`,
      pluginIcon: entry.icon,
      pluginId: entry.pluginId,
      position: entry.position,
    });
  }

  const seen = new Set<string>();
  return modules.filter((module) => {
    if (seen.has(module.id)) return false;
    seen.add(module.id);
    return true;
  });
}
