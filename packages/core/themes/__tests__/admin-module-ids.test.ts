import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REQUIRED_ADMIN_SECTIONS } from '../theme-spec';
import {
  ADMIN_MODULE_IDS,
  LEGACY_ADMIN_SECTION_ALIASES,
  PLUGIN_ADMIN_TAB_NAMESPACE,
  PROTECTED_ADMIN_MODULE_IDS,
  PROTECTED_NAV_ITEM_IDS,
  isProtectedAdminModule,
  isProtectedNavItem,
  resolveAdminModuleId,
} from '../admin-module-ids';

interface AdminModulesContract {
  modules: Array<{ id: string }>;
  legacySectionAliases: Record<string, string>;
  protectedAdminModuleIds: string[];
  protectedNavItemIds: string[];
  pluginTabNamespace: string;
}

const contract: AdminModulesContract = JSON.parse(
  readFileSync(resolve(process.cwd(), 'docs/agent/contracts/admin-modules.json'), 'utf-8'),
);

describe('管理后台模块契约（Phase 0：账本与源码常量对账）', () => {
  it('docs/agent/contracts/admin-modules.json 与 TS 常量逐字一致', () => {
    expect(contract.modules.map((m) => m.id)).toEqual([...ADMIN_MODULE_IDS]);
    expect(contract.legacySectionAliases).toEqual(LEGACY_ADMIN_SECTION_ALIASES);
    expect(contract.protectedAdminModuleIds).toEqual([...PROTECTED_ADMIN_MODULE_IDS]);
    expect(contract.protectedNavItemIds).toEqual([...PROTECTED_NAV_ITEM_IDS]);
    expect(contract.pluginTabNamespace).toBe(PLUGIN_ADMIN_TAB_NAMESPACE);
  });

  it('别名完整覆盖 theme-spec 的 5 个旧 section id', () => {
    expect(Object.keys(LEGACY_ADMIN_SECTION_ALIASES).sort()).toEqual([...REQUIRED_ADMIN_SECTIONS].sort());
  });

  it('受保护模块必须是已注册模块，受保护导航项非空', () => {
    for (const id of PROTECTED_ADMIN_MODULE_IDS) {
      expect(ADMIN_MODULE_IDS as readonly string[]).toContain(id);
      expect(isProtectedAdminModule(id)).toBe(true);
    }
    expect(PROTECTED_NAV_ITEM_IDS.length).toBeGreaterThan(0);
    expect(isProtectedNavItem('help')).toBe(true);
    expect(isProtectedNavItem('not-protected')).toBe(false);
  });

  it('解析当前 id 与旧别名，未知 id 返回 null', () => {
    for (const id of ADMIN_MODULE_IDS) expect(resolveAdminModuleId(id)).toBe(id);
    expect(resolveAdminModuleId('users')).toBe('directory');
    expect(resolveAdminModuleId('site-settings')).toBe('site_settings');
    expect(resolveAdminModuleId('overview')).toBe('sqlite');
    expect(resolveAdminModuleId('diagnostics')).toBe('sqlite');
    expect(resolveAdminModuleId('unknown-module')).toBeNull();
  });
});
