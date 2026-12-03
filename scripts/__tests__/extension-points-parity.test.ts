// @vitest-environment node
/**
 * 扩展点元数据防漂移测试（Issue #428）
 *
 * CORE_EXTENSION_POINTS 目前有三处副本：
 * - 运行时权威：packages/core/extension-points/metadata.ts
 * - CLI 零依赖副本：cli-doctor.mjs
 * - 判定逻辑：packages/core/extension-points/compatibility-reporter.ts（复用元数据，无独立清单）
 *
 * 本测试把前两者的字段钉成一致，避免只改一边导致升级兼容报告与运行时告警口径分裂。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { CORE_EXTENSION_POINTS as CLI_POINTS } from '../../cli-doctor.mjs';
import { CORE_EXTENSION_POINTS as RUNTIME_POINTS } from '../../packages/core/extension-points/metadata.js';
import { CONTRIBUTES_SLOT_KEYS } from '../../packages/core/esm-loader/manifest-schema.js';

interface Point {
  id: string;
  kind: string;
  since: string;
  deprecated?: string;
  removedIn?: string;
  replacement?: string;
}

function normalize(points: readonly Point[]) {
  return [...points]
    .map((p) => ({
      id: p.id,
      kind: p.kind,
      since: p.since,
      deprecated: p.deprecated ?? null,
      removedIn: p.removedIn ?? null,
      replacement: p.replacement ?? null,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

describe('CORE_EXTENSION_POINTS parity', () => {
  it('cli-doctor 与运行时元数据的条目和生命周期字段完全一致', () => {
    expect(normalize(CLI_POINTS as Point[])).toEqual(normalize(RUNTIME_POINTS as unknown as Point[]));
  });

  it('没有重复 id', () => {
    const ids = (RUNTIME_POINTS as unknown as Point[]).map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

/**
 * 从 `src/plugin-host/types.ts` 解析 `ExtensionSlot` 联合类型的字符串成员。
 *
 * 联合类型无法在运行期枚举，只能读源码；与 `audit-tools/extract_slots.py`
 * 同一口径（逐行匹配 `| '...'`），从声明行读到下一个顶层 `export` 为止。
 */
function readExtensionSlots(): string[] {
  const lines = fs.readFileSync(path.join(REPO_ROOT, 'src/plugin-host/types.ts'), 'utf8').split('\n');
  const start = lines.findIndex((line) => line.startsWith('export type ExtensionSlot ='));
  if (start === -1) throw new Error('未找到 ExtensionSlot 联合类型声明');

  const members: string[] = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^export (type|interface|const|function|class) /.test(lines[i])) break;
    // 只认联合类型成员行，避免把 JSDoc 里 `'before' | 'after'` 这类示例当成槽位名。
    if (!lines[i].trim().startsWith('|')) continue;
    for (const match of lines[i].matchAll(/\|\s*'([^']+)'/g)) members.push(match[1]);
  }
  return members;
}

/**
 * Issue IKZWW7：`ExtensionSlot` 联合类型是前端渲染面的权威清单，
 * `CONTRIBUTES_SLOT_KEYS` 是 manifest 安装期白名单。两者曾经漂移 31 个槽位 ——
 * 第三方声明后安装期不校验，strict 模式下运行期直接抛「未知 slot」。
 */
describe('ExtensionSlot ↔ manifest contributes 白名单对齐（IKZWW7）', () => {
  const HOST_ONLY_SLOT_PATTERNS: ReadonlyArray<RegExp> = [/^anchor:/, /^legacy\./];

  it('解析逻辑本身有效（防止静默解析出空数组）', () => {
    const slots = readExtensionSlots();
    expect(slots.length).toBeGreaterThan(150);
    expect(slots).toContain('teacher.tab');
    expect(slots).toContain('xuean.home.block');
    expect(new Set(slots).size).toBe(slots.length);
  });

  it('每个前端槽位都能在 manifest 中声明（anchor:* / legacy.* 除外）', () => {
    const manifest = new Set(CONTRIBUTES_SLOT_KEYS);
    const missing = readExtensionSlots().filter(
      (slot) => !manifest.has(slot) && !HOST_ONLY_SLOT_PATTERNS.some((pattern) => pattern.test(slot)),
    );

    expect(missing).toEqual([]);
  });
});
