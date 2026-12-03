#!/usr/bin/env node
// @ts-nocheck
/**
 * 课件元数据回填（迁移 089 配套的一次性管理脚本，Issue IL00IP）。
 *
 * 089 只给 courseware 加了 original_name / size_bytes / mime / uploader_id / uploader_name
 * 五列，不做 IO。存量课件需要跑一次本脚本补齐可推导的部分：
 *
 *   node scripts/backfill-courseware-meta.mjs            # dry-run：只打印将要写入的值
 *   node scripts/backfill-courseware-meta.mjs --apply    # 真正写库
 *   node scripts/backfill-courseware-meta.mjs --apply --uuid <uuid>
 *
 * 能恢复什么、不能恢复什么：
 * - size_bytes   ← 递归统计 storage/courseware/<uuid>/ 的落盘字节数
 * - mime         ← 按 entry 后缀 + courseware.type 推断
 * - original_name← 尽量复用 name；name 无后缀时按 type 补 .html / .zip
 * - uploader_*   ← **无法恢复**，保持空串，前端展示为「历史导入」
 *
 * 只写空值（幂等）：已有 original_name / size_bytes 的行不会被覆盖，除非显式 --force。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { resolveDataDir, resolveDbPath } from './site-backup.mjs';

const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');

const REQUIRED_COLUMNS = ['original_name', 'size_bytes', 'mime', 'uploader_id', 'uploader_name'];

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
  const names = new Set(
    db
      .prepare('PRAGMA table_info(courseware)')
      .all()
      .map((col) => col.name),
  );
  const missing = REQUIRED_COLUMNS.filter((name) => !names.has(name));
  if (missing.length) {
    db.close();
    throw new Error(`courseware 表缺少列 ${missing.join(', ')}。请先把服务升级到包含迁移 089 的版本并成功启动一次。`);
  }
  return db;
}

/** 递归统计目录字节数；跳过符号链接，单个文件失败不阻断整轮。 */
export function measureDirBytes(dir) {
  let total = 0;
  const walk = (current) => {
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const dirent of entries) {
      const target = path.join(current, dirent.name);
      if (dirent.isSymbolicLink()) continue;
      if (dirent.isDirectory()) {
        walk(target);
        continue;
      }
      try {
        total += fs.statSync(target).size;
      } catch {
        /* 跳过 */
      }
    }
  };
  walk(dir);
  return total;
}

export function inferMime(originalName, type) {
  const ext = path.extname(String(originalName || '')).toLowerCase();
  if (type === 'folder' || ext === '.zip') return 'application/zip';
  if (ext === '.htm' || ext === '.html' || type === 'html') return 'text/html';
  return 'application/octet-stream';
}

/** name 没有扩展名时按课件二态补一个，避免展示层出现「无后缀文件名」。 */
export function inferOriginalName(row) {
  const name = String(row.name || '').trim();
  if (/\.(html?|zip)$/i.test(name)) return name;
  return `${name}${row.type === 'folder' ? '.zip' : '.html'}`;
}

/**
 * 计算单个课件的回填值。
 * @param {{ id: string, uuid: string, name: string, type: string, entry: string, original_name?: string, size_bytes?: number }} row
 * @param {string} coursewareRoot storage/courseware 根目录
 */
export function buildBackfillValues(row, coursewareRoot) {
  const originalName = row.original_name || inferOriginalName(row);
  const sizeBytes = row.size_bytes > 0 ? row.size_bytes : measureDirBytes(path.join(coursewareRoot, row.uuid));
  return { originalName, sizeBytes, mime: inferMime(originalName, row.type) };
}

/**
 * 回填课件元数据。默认只覆盖空值（幂等），force=true 时全量重算。
 * @param {import('better-sqlite3').Database} db
 * @param {{ dataDir?: string, uuid?: string | null, dryRun?: boolean, force?: boolean }} [options]
 */
export function applyCoursewareMeta(db, options = {}) {
  const { dataDir = resolveDataDir(), uuid = null, dryRun = true, force = false } = options;
  const coursewareRoot = path.join(path.resolve(dataDir), 'storage', 'courseware');
  const where = uuid ? 'WHERE id = ? OR uuid = ?' : '';
  const whereArgs = uuid ? [uuid, uuid] : [];
  const rows = db
    .prepare(
      `SELECT id, uuid, name, type, entry, original_name, size_bytes FROM courseware ${where} ORDER BY created_at`,
    )
    .all(...whereArgs);

  const updates = [];
  for (const row of rows) {
    if (!force && row.original_name && row.size_bytes > 0) continue;
    updates.push({ row, values: buildBackfillValues(row, coursewareRoot) });
  }

  if (!dryRun && updates.length) {
    const stmt = db.prepare('UPDATE courseware SET original_name = ?, size_bytes = ?, mime = ? WHERE id = ?');
    const tx = db.transaction((items) => {
      for (const item of items) {
        stmt.run(item.values.originalName, item.values.sizeBytes, item.values.mime, item.row.id);
      }
    });
    tx(updates);
  }

  return { dryRun, force, scanned: rows.length, updates };
}

function isCli() {
  const entry = process.argv[1] ? path.resolve(process.argv[1]) : '';
  return entry === fileURLToPath(import.meta.url);
}

if (isCli()) {
  const argv = process.argv.slice(2);
  const dbPath = readFlag(argv, '--db') || resolveDbPath();
  const dataDir = readFlag(argv, '--data-dir') || resolveDataDir();
  const uuid = readFlag(argv, '--uuid') ?? null;
  const dryRun = !has(argv, '--apply');
  const force = has(argv, '--force');
  let db;
  try {
    if (!fs.existsSync(dbPath)) throw new Error(`数据库不存在：${dbPath}`);
    db = openDb(dbPath);
    const result = applyCoursewareMeta(db, { dataDir, uuid, dryRun, force });
    const verb = result.dryRun ? '将回填' : '已回填';
    console.log(
      `${verb} ${result.updates.length} / ${result.scanned} 个课件` +
        `${result.force ? '（force：全量重算）' : '（仅补空值）'}；课件根目录 ${path.join(dataDir, 'storage', 'courseware')}`,
    );
    for (const { row, values } of result.updates) {
      console.log(`  ${row.id}  ${row.uuid}  ${values.originalName}  ${values.sizeBytes}B  ${values.mime}`);
    }
    if (!result.updates.length) console.log('  （没有需要回填的行）');
    if (result.dryRun) console.log('dry-run：加 --apply 才会写库。');
  } catch (err) {
    console.error(`✗ 回填失败：${err?.message ?? err}`);
    process.exitCode = 1;
  } finally {
    db?.close();
  }
}
