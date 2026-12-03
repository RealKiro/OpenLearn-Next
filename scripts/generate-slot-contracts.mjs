#!/usr/bin/env node
/**
 * 生成槽位 props 契约：`src/plugin-host/types.ts` → `packages/core/extension-registry/slot-contracts.generated.ts`
 *
 * 为什么需要：`ExtensionSlot` 与各 `*SlotProps` 只存在于前端源码里，第三方作者与
 * 插件中心/脚手架/AI 都只能读源码猜字段。本脚本用 TypeScript AST 把
 *   「槽位 id → props 类型名 → 字段名 / 类型 / 是否可选 / 说明」
 * 抽成一份可被服务端 import 的静态契约，`GET /api/system/extension-points`
 * 直接对外返回（Issue IKZWW7 · P0-3）。
 *
 * 约定：只有 JSDoc 里写了 `Props passed to <slot> extensions` 的 interface 会被收录，
 * 没有该注释的槽位在目录里 `props` 为 null。
 *
 * 用法：
 *   node scripts/generate-slot-contracts.mjs           # 写入生成物
 *   node scripts/generate-slot-contracts.mjs --check   # 仅校验是否最新（漂移则退出码 1）
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import prettier from 'prettier';
import ts from 'typescript';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const SOURCE = path.join(REPO_ROOT, 'src/plugin-host/types.ts');
const TARGET = path.join(REPO_ROOT, 'packages/core/extension-registry/slot-contracts.generated.ts');

const SLOT_COMMENT_RE = /Props passed to ([a-z][a-z0-9_.]+) extensions/;

function readSource() {
  return ts.createSourceFile(SOURCE, fs.readFileSync(SOURCE, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

function extractSlotUnion(source) {
  const slots = [];
  source.forEachChild((node) => {
    if (!ts.isTypeAliasDeclaration(node) || node.name.text !== 'ExtensionSlot') return;
    if (!ts.isUnionTypeNode(node.type)) return;
    for (const member of node.type.types) {
      if (ts.isLiteralTypeNode(member) && ts.isStringLiteral(member.literal)) slots.push(member.literal.text);
    }
  });
  return [...new Set(slots)];
}

function jsdocText(node) {
  const blocks = ts.getJSDocCommentsAndTags(node);
  return blocks
    .map((block) => (ts.isJSDoc(block) ? block.getText() : ''))
    .join('\n')
    .replace(/\/\*\*|\*\//g, '')
    .trim();
}

function extractContracts(source) {
  const contracts = new Map();

  source.forEachChild((node) => {
    if (!ts.isInterfaceDeclaration(node)) return;
    const doc = jsdocText(node);
    const match = SLOT_COMMENT_RE.exec(doc);
    if (!match) return;
    const slot = match[1];
    if (contracts.has(slot)) return; // 一个槽位只认第一个（重复会在清单测试里暴露）

    const fields = [];
    for (const member of node.members) {
      if (!ts.isPropertySignature(member) || !member.name) continue;
      const fieldDoc = jsdocText(member);
      fields.push({
        name: member.name.getText(source),
        type: member.type ? member.type.getText(source) : 'unknown',
        optional: Boolean(member.questionToken),
        ...(fieldDoc ? { description: fieldDoc.split('\n')[0].trim() } : {}),
      });
    }

    const heritage = [];
    for (const clause of node.heritageClauses ?? []) {
      for (const type of clause.types) heritage.push(type.getText(source));
    }

    contracts.set(slot, {
      propsType: node.name.text,
      ...(heritage.length > 0 ? { extends: heritage } : {}),
      fields,
    });
  });

  return contracts;
}

function render(contracts, slots) {
  const sorted = [...contracts.entries()].sort(([a], [b]) => a.localeCompare(b));
  const covered = sorted.map(([slot]) => slot);

  const body = sorted
    .map(([slot, contract]) => {
      const fields = contract.fields
        .map(
          (f) =>
            `    { name: ${JSON.stringify(f.name)}, type: ${JSON.stringify(f.type)}, optional: ${f.optional}` +
            `${f.description ? `, description: ${JSON.stringify(f.description)}` : ''} },`,
        )
        .join('\n');
      const heritage = contract.extends ? `\n    extends: ${JSON.stringify(contract.extends)},` : '';
      return `  ${JSON.stringify(slot)}: {\n    propsType: ${JSON.stringify(contract.propsType)},${heritage}\n    fields: [\n${fields}\n    ],\n  },`;
    })
    .join('\n');

  return `/**
 * AUTO-GENERATED — 不要手改。
 *
 * 由 \`node scripts/generate-slot-contracts.mjs\` 从 \`src/plugin-host/types.ts\` 生成，
 * 校验：\`node scripts/generate-slot-contracts.mjs --check\`（已接入 audit-tools/run.sh）。
 *
 * 来源注释约定：\`/** Props passed to <slot> extensions ... *\\/\`。
 * 无该注释的槽位不在此表中，目录 API 会返回 \`props: null\`。
 */

export interface SlotPropFieldContract {
  name: string;
  type: string;
  optional: boolean;
  description?: string;
}

export interface SlotPropsContract {
  propsType: string;
  extends?: string[];
  fields: SlotPropFieldContract[];
}

/** 槽位总数（\`ExtensionSlot\` 联合类型成员数，用于目录 API 的自描述）。 */
export const SLOT_TOTAL = ${slots.length};

/** 有 props 契约的槽位数。 */
export const SLOT_WITH_PROPS_CONTRACT = ${covered.length};

export const SLOT_PROPS_CONTRACTS: Readonly<Record<string, SlotPropsContract>> = {
${body}
};
`;
}

async function main() {
  const source = readSource();
  const slots = extractSlotUnion(source);
  const contracts = extractContracts(source);
  // 生成物也要过仓库的 Prettier 配置，否则 `pnpm format:check` 会红，
  // 且 `--check` 与仓库实际落盘内容会永远对不上。
  const prettierConfig = (await prettier.resolveConfig(TARGET)) ?? {};
  const rendered = await prettier.format(render(contracts, slots), { ...prettierConfig, parser: 'typescript' });

  if (process.argv.includes('--check')) {
    const existing = fs.existsSync(TARGET) ? fs.readFileSync(TARGET, 'utf8') : '';
    if (existing !== rendered) {
      console.error(`[slot-contracts] 契约漂移：请运行 node scripts/generate-slot-contracts.mjs（目标 ${TARGET}）`);
      process.exit(1);
    }
    console.log(`[slot-contracts] 一致（${slots.length} 个槽位，${contracts.size} 个有 props 契约）`);
    return;
  }

  fs.writeFileSync(TARGET, rendered, 'utf8');
  console.log(
    `[slot-contracts] wrote ${path.relative(REPO_ROOT, TARGET)} — ${slots.length} slots, ${contracts.size} with props`,
  );
}

main().catch((error) => {
  console.error('[slot-contracts] 生成失败：', error);
  process.exit(1);
});
