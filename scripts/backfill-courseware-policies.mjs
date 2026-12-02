#!/usr/bin/env node
// @ts-nocheck
/**
 * 课件桥接策略回填（迁移 086 配套的一次性管理脚本）。
 *
 * 084 把所有既有课件收紧为 auto_submit_policy='off' + network_policy='self'。
 * 希望保持升级前行为（自动提交开启、允许外网请求）的课件必须显式恢复：
 *
 *   node scripts/backfill-courseware-policies.mjs --list
 *   node scripts/backfill-courseware-policies.mjs --apply --auto-submit on --network https
 *   node scripts/backfill-courseware-policies.mjs --apply --uuid <uuid> --network https
 *
 * 不带 --apply 时只打印将被修改的行（dry-run），不写库。
 * 只改传入的维度；没传的维度保持原值。
 */
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { resolveDbPath } from './site-backup.mjs';

const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');

const AUTO_SUBMIT_VALUES = new Set(['on', 'off']);
const NETWORK_VALUES = new Set(['self', 'https']);

function has(argv, flag) {
  return argv.includes(flag);
}

function readFlag(argv, name) {
  const idx = argv.indexOf(name);
  if (idx !== -1 && idx + 1 < argv.length) return argv[idx + 1];
  return undefined;
}

function openDb(dbPath) {
  const db = new Database(dbPath);
  db.pragma('busy_timeout = 5000');
  const cols = db.prepare('PRAGMA table_info(courseware)').all();
  const names = new Set(cols.map((col) => col.name));
  if (!names.has('auto_submit_policy') || !names.has('network_policy')) {
    db.close();
    throw new Error('courseware 表还没有策略列。请先把服务升级到包含迁移 086 的版本并成功启动一次。');
  }
  return db;
}

export function listCoursewarePolicies(db) {
  return db
    .prepare(
      `SELECT id, uuid, name, auto_submit_policy, network_policy
         FROM courseware
        ORDER BY created_at, id`,
    )
    .all();
}

/**
 * 回填策略。autoSubmit / network 为 null 表示不改该维度。
 * 返回实际（或 dry-run 下预期）受影响的行。
 *
 * @param {import('better-sqlite3').Database} db
 * @param {{ autoSubmit?: 'on' | 'off' | null, network?: 'self' | 'https' | null, uuid?: string | null, dryRun?: boolean }} [options]
 */
export function applyCoursewarePolicies(db, options = {}) {
  const { autoSubmit = null, network = null, uuid = null, dryRun = true } = options;
  const sets = [];
  const args = [];
  if (autoSubmit !== null) {
    if (!AUTO_SUBMIT_VALUES.has(autoSubmit)) throw new Error(`--auto-submit 只能是 on 或 off（收到 ${autoSubmit}）`);
    sets.push('auto_submit_policy = ?');
    args.push(autoSubmit);
  }
  if (network !== null) {
    if (!NETWORK_VALUES.has(network)) throw new Error(`--network 只能是 self 或 https（收到 ${network}）`);
    sets.push('network_policy = ?');
    args.push(network);
  }
  if (!sets.length) throw new Error('至少要指定 --auto-submit 或 --network 之一');

  const where = uuid ? 'WHERE id = ? OR uuid = ?' : '';
  const whereArgs = uuid ? [uuid, uuid] : [];
  const targets = db
    .prepare(`SELECT id, uuid, name, auto_submit_policy, network_policy FROM courseware ${where} ORDER BY created_at`)
    .all(...whereArgs);

  if (!dryRun && targets.length) {
    db.prepare(`UPDATE courseware SET ${sets.join(', ')} ${where}`).run(...args, ...whereArgs);
  }
  return { dryRun, targets, autoSubmit, network };
}

function describePolicy(row) {
  return `auto-submit=${row.auto_submit_policy} network=${row.network_policy}`;
}

function isCli() {
  const entry = process.argv[1] ? path.resolve(process.argv[1]) : '';
  return entry === fileURLToPath(import.meta.url);
}

if (isCli()) {
  const argv = process.argv.slice(2);
  const dbPath = readFlag(argv, '--db') || resolveDbPath();
  const autoSubmit = readFlag(argv, '--auto-submit') ?? null;
  const network = readFlag(argv, '--network') ?? null;
  const uuid = readFlag(argv, '--uuid') ?? null;
  const dryRun = !has(argv, '--apply');
  let db;
  try {
    db = openDb(dbPath);
    if (has(argv, '--list') || (!autoSubmit && !network)) {
      console.log(`课件策略（${dbPath}）：`);
      const rows = listCoursewarePolicies(db);
      if (!rows.length) {
        console.log('（没有课件）');
      } else {
        for (const row of rows) {
          console.log(`  ${row.id}  ${row.uuid}  ${row.name}  ${describePolicy(row)}`);
        }
      }
      if (!autoSubmit && !network) {
        console.log('');
        console.log('回填示例：node scripts/backfill-courseware-policies.mjs --apply --auto-submit on --network https');
      }
    }
    if (autoSubmit || network) {
      const result = applyCoursewarePolicies(db, { autoSubmit, network, uuid, dryRun });
      const verb = result.dryRun ? '将修改' : '已修改';
      console.log(
        `${verb} ${result.targets.length} 个课件（auto-submit=${autoSubmit ?? '不变'} network=${network ?? '不变'}）`,
      );
      for (const row of result.targets) {
        console.log(`  ${row.id}  ${row.name}  ${describePolicy(row)}`);
      }
      if (result.dryRun) console.log('dry-run：加 --apply 才会写库。');
    }
  } catch (err) {
    console.error(`✗ 回填失败：${err?.message ?? err}`);
    process.exitCode = 1;
  } finally {
    db?.close();
  }
}
