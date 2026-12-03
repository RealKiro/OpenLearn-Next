/**
 * 槽位目录（Issue IKZWW7 · P0-3）。
 *
 * 把三处此前互不相通的信息合成一份对外可消费的目录：
 *   - `ALL_EXTENSION_POINTS`：manifest 可声明的槽位白名单（安装期唯一权威）；
 *   - `CORE_EXTENSION_POINTS`：生命周期元数据（since / deprecated / removedIn / replacement）；
 *   - `SLOT_PROPS_CONTRACTS`：由 `scripts/generate-slot-contracts.mjs` 从
 *     `src/plugin-host/types.ts` 抽取的 props 字段契约（未声明的槽位为 `null`）。
 *
 * 消费方：`GET /api/system/extension-points`、插件中心、脚手架与 AI 生成插件。
 */

import { ALL_EXTENSION_POINTS } from './extension-points.js';
import { CORE_EXTENSION_POINTS } from '../extension-points/metadata.js';
import { DECLARATIVE_CONTRIBUTES_KEYS } from '../esm-loader/manifest-schema.js';
import {
  SLOT_PROPS_CONTRACTS,
  SLOT_TOTAL,
  SLOT_WITH_PROPS_CONTRACT,
  type SlotPropsContract,
} from './slot-contracts.generated.js';

export interface SlotCatalogEntry {
  id: string;
  /** 槽位域（id 的第一段，如 `classroom` / `gradebook`） */
  domain: string;
  /** 能否在 plugin manifest 的 `contributes` 中声明 */
  manifestDeclarable: boolean;
  since?: string;
  deprecated?: string;
  removedIn?: string;
  replacement?: string;
  /** 由 types.ts 抽取的 props 字段契约；无 JSDoc 约定的槽位为 null */
  props: SlotPropsContract | null;
}

export interface SlotCatalog {
  total: number;
  withPropsSchema: number;
  domains: string[];
  /** 非槽位的声明式 contributes 键（不能按槽位注册） */
  declarativeKeys: string[];
  slots: SlotCatalogEntry[];
}

/** 生命周期元数据按 id 建索引（只取 kind === 'slot' 的条目）。 */
function lifecycleById(): Map<string, (typeof CORE_EXTENSION_POINTS)[number]> {
  const map = new Map<string, (typeof CORE_EXTENSION_POINTS)[number]>();
  for (const point of CORE_EXTENSION_POINTS) {
    if (point.kind === 'slot') map.set(point.id, point);
  }
  return map;
}

export function buildSlotCatalog(): SlotCatalog {
  const lifecycle = lifecycleById();
  const declarative = new Set(DECLARATIVE_CONTRIBUTES_KEYS);
  const slots: SlotCatalogEntry[] = Object.keys(ALL_EXTENSION_POINTS)
    .filter((id) => !declarative.has(id))
    .sort()
    .map((id) => {
      const meta = lifecycle.get(id);
      const props = SLOT_PROPS_CONTRACTS[id] ?? null;
      return {
        id,
        domain: id.split('.')[0],
        manifestDeclarable: true,
        ...(meta?.since ? { since: meta.since } : {}),
        ...(meta?.deprecated ? { deprecated: meta.deprecated } : {}),
        ...(meta?.removedIn ? { removedIn: meta.removedIn } : {}),
        ...(meta?.replacement ? { replacement: meta.replacement } : {}),
        props,
      };
    });

  return {
    total: SLOT_TOTAL,
    withPropsSchema: SLOT_WITH_PROPS_CONTRACT,
    domains: [...new Set(slots.map((slot) => slot.domain))].sort(),
    declarativeKeys: [...DECLARATIVE_CONTRIBUTES_KEYS].sort(),
    slots,
  };
}
