/**
 * backfill-courseware-hashes.ts — 课件内容哈希回填（迁移 092 配套，Issue IL0AY5 P3-a）。
 *
 * 092 只给 courseware 加了 content_sha256 列，不做 IO。存量课件需要跑一次本脚本，
 * 用与上传链路**完全相同**的树哈希算法补齐：
 *
 *   pnpm exec tsx scripts/backfill-courseware-hashes.ts              # dry-run：只打印将写入的哈希
 *   pnpm exec tsx scripts/backfill-courseware-hashes.ts --apply      # 真正写库
 *   pnpm exec tsx scripts/backfill-courseware-hashes.ts --apply --uuid <id|uuid>
 *
 * 口径与 packages/core/db/courseware-hash.ts 一致：按相对路径排序的树哈希，忽略
 * __MACOSX/、.DS_Store、Thumbs.db 与空目录。目录缺失或无可比对条目的行保持 NULL，
 * 不写入空哈希（NULL 表示「未计算」，与「算过但无内容」区分）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { hashCoursewareDirectory } from '../packages/core/db/courseware-hash.js';
import { resolveDataDir, resolveDbPath } from './site-backup.mjs';

const require = createRequire(import.meta.url);
const Database = require('better-sqlite3') as typeof import('better-sqlite3');

interface CoursewareHashRow {
  id: string;
  uuid: string;
  name: string;
  original_name?: string | null;
  content_sha256?: string | null;
}

export interface BackfillHashOptions {
  dataDir?: string;
  uuid?: string | null;
  dryRun?: boolean;
  force?: boolean;
}

export interface BackfillHashResult {
  dryRun: boolean;
  force: boolean;
  scanned: number;
  updates: Array<{ row: CoursewareHashRow; contentHash: string }>;
  skipped: Array<{ row: CoursewareHashRow; reason: string }>;
}

function hasColumn(db: import('better-sqlite3').Database, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return rows.some((row) => row.name === column);
}

/**
 * 计算并（可选）写入存量课件的树哈希。默认只补 NULL，force 时全量重算。
 */
export function applyCoursewareHashes(
  db: import('better-sqlite3').Database,
  options: BackfillHashOptions = {},
): BackfillHashResult {
  const { dataDir = resolveDataDir(), uuid = null, dryRun = true, force = false } = options;
  if (!hasColumn(db, 'courseware', 'content_sha256')) {
    throw new Error('courseware 表缺少 content_sha256 列。请先升级到包含迁移 092 的版本并成功启动一次。');
  }
  const coursewareRoot = path.join(path.resolve(dataDir), 'storage', 'courseware');
  const where = uuid ? 'WHERE id = ? OR uuid = ?' : '';
  const rows = db
    .prepare(`SELECT id, uuid, name, original_name, content_sha256 FROM courseware ${where} ORDER BY created_at`)
    .all(...(uuid ? [uuid, uuid] : [])) as CoursewareHashRow[];

  const updates: BackfillHashResult['updates'] = [];
  const skipped: BackfillHashResult['skipped'] = [];
  for (const row of rows) {
    if (!force && row.content_sha256) continue;
    const dir = path.join(coursewareRoot, row.uuid);
    if (!fs.existsSync(dir)) {
      skipped.push({ row, reason: '存储目录不存在' });
      continue;
    }
    const contentHash = hashCoursewareDirectory(dir);
    if (!contentHash) {
      skipped.push({ row, reason: '目录内无可比对文件' });
      continue;
    }
    updates.push({ row, contentHash });
  }

  if (!dryRun && updates.length) {
    const stmt = db.prepare('UPDATE courseware SET content_sha256 = ? WHERE id = ?');
    const tx = db.transaction((items: BackfillHashResult['updates']) => {
      for (const item of items) stmt.run(item.contentHash, item.row.id);
    });
    tx(updates);
  }

  return { dryRun, force, scanned: rows.length, updates, skipped };
}

function isCli(): boolean {
  const entry = process.argv[1] ? path.resolve(process.argv[1]) : '';
  return entry === fileURLToPath(import.meta.url);
}

function readFlag(argv: string[], name: string): string | undefined {
  const idx = argv.indexOf(name);
  if (idx !== -1 && idx + 1 < argv.length) return argv[idx + 1];
  return undefined;
}

if (isCli()) {
  const argv = process.argv.slice(2);
  const dbFlag = readFlag(argv, '--db');
  const dataDirFlag = readFlag(argv, '--data-dir');
  const uuid = readFlag(argv, '--uuid') ?? null;
  const dryRun = !argv.includes('--apply');
  const force = argv.includes('--force');
  const dbPath = dbFlag || resolveDbPath();
  const dataDir = dataDirFlag || resolveDataDir();
  let db: import('better-sqlite3').Database | undefined;
  try {
    if (!fs.existsSync(dbPath)) throw new Error(`数据库不存在：${dbPath}`);
    db = new Database(dbPath);
    db.pragma('busy_timeout = 5000');
    const result = applyCoursewareHashes(db, { dataDir, uuid, dryRun, force });
    console.log(
      `${result.dryRun ? '将回填' : '已回填'} ${result.updates.length} / ${result.scanned} 个课件` +
        `${result.force ? '（force：全量重算）' : '（仅补空值）'}；课件根目录 ${path.join(dataDir, 'storage', 'courseware')}`,
    );
    for (const { row, contentHash } of result.updates) {
      console.log(`  ${row.id}  ${row.uuid}  ${row.name}  ${contentHash.slice(0, 16)}…`);
    }
    for (const { row, reason } of result.skipped) {
      console.warn(`  ! ${row.id}  ${row.uuid}  ${row.name}  跳过：${reason}`);
    }
    if (!result.updates.length) console.log('  （没有需要回填的行）');
    if (result.dryRun) console.log('dry-run：加 --apply 才会写库。');
  } catch (err) {
    console.error(`✗ 回填失败：${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  } finally {
    db?.close();
  }
}
