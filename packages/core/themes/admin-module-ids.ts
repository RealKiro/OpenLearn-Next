/**
 * 管理后台模块 id 的唯一真源（Phase 0 契约先行）。
 *
 * 与 `docs/agent/contracts/admin-modules.json` 逐字对账，由
 * `packages/core/themes/__tests__/admin-module-ids.test.ts` 守住。
 * 这里只定义结构标识，不参与任何鉴权：页面的可见性仍由服务端门禁决定。
 */

/** 当前 AdminPanel 中真实存在的管理后台模块（含主题管理动作入口）。 */
export const ADMIN_MODULE_IDS = [
  'directory',
  'ai_providers',
  'sqlite',
  'site_settings',
  'courseware_policy',
  'courseware_diagnostics',
  'themes',
] as const;

export type AdminModuleId = (typeof ADMIN_MODULE_IDS)[number];

/**
 * 旧主题契约 `layouts.admin.sectionOrder` 使用的 5 个抽象分区 → 当前模块 id。
 * `overview` 与 `diagnostics` 都落到 `sqlite`（系统监控），保持历史主题可解析。
 */
export const LEGACY_ADMIN_SECTION_ALIASES: Readonly<Record<string, AdminModuleId>> = {
  overview: 'sqlite',
  users: 'directory',
  'site-settings': 'site_settings',
  themes: 'themes',
  diagnostics: 'sqlite',
};

/** 不允许被主题或插件隐藏/替换的管理后台模块。 */
export const PROTECTED_ADMIN_MODULE_IDS: readonly AdminModuleId[] = ['directory', 'site_settings', 'themes'];

/** 不允许被插件隐藏/替换的导航出口，避免把用户锁在界面里。 */
export const PROTECTED_NAV_ITEM_IDS: readonly string[] = ['help', 'admin_directory'];

/** 插件贡献的管理后台 tab 使用的 id 前缀（沿用 AdminPanel 现有约定）。 */
export const PLUGIN_ADMIN_TAB_NAMESPACE = 'plugin:';

/** 解析模块 id：接受当前 id 或旧 section id 别名，未知返回 null。 */
export function resolveAdminModuleId(raw: string): AdminModuleId | null {
  if ((ADMIN_MODULE_IDS as readonly string[]).includes(raw)) return raw as AdminModuleId;
  return LEGACY_ADMIN_SECTION_ALIASES[raw] ?? null;
}

/** 是否为受保护模块。 */
export function isProtectedAdminModule(id: string): boolean {
  return (PROTECTED_ADMIN_MODULE_IDS as readonly string[]).includes(id);
}

/** 是否为受保护导航项。 */
export function isProtectedNavItem(id: string): boolean {
  return PROTECTED_NAV_ITEM_IDS.includes(id);
}
