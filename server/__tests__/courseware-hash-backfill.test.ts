import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { kernelContainer } from '../../packages/core/kernel/index.js';
import { hashCoursewareDirectory } from '../../packages/core/db/courseware-hash.js';
import { applyCoursewareHashes } from '../../scripts/backfill-courseware-hashes.js';

/**
 * 迁移 092 的存量回填：脚本必须与上传链路用同一套树哈希，
 * 且「目录缺失 / 空目录」保持 NULL，不写空哈希。
 */
describe('backfill-courseware-hashes', () => {
  const db = kernelContainer.db;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-hash-backfill-'));
  const withDir = 'cw-hash-backfill-with-dir';
  const missingDir = 'cw-hash-backfill-missing-dir';
  const emptyDir = 'cw-hash-backfill-empty-dir';

  beforeAll(() => {
    const insert = db.prepare(
      `INSERT OR REPLACE INTO courseware (id, uuid, name, type, entry, created_at, content_sha256)
       VALUES (?, ?, ?, 'html', 'index.html', ?, NULL)`,
    );
    insert.run(withDir, 'uuid-hash-with-dir', '有目录课件', Date.now());
    insert.run(missingDir, 'uuid-hash-missing-dir', '缺目录课件', Date.now());
    insert.run(emptyDir, 'uuid-hash-empty-dir', '空目录课件', Date.now());

    const root = path.join(dataDir, 'storage', 'courseware');
    fs.mkdirSync(path.join(root, 'uuid-hash-with-dir'), { recursive: true });
    fs.writeFileSync(path.join(root, 'uuid-hash-with-dir', 'index.html'), '<html>backfill</html>');
    fs.mkdirSync(path.join(root, 'uuid-hash-empty-dir'), { recursive: true });
    fs.writeFileSync(path.join(root, 'uuid-hash-empty-dir', '.DS_Store'), 'junk');
  });

  afterAll(() => {
    db.prepare('DELETE FROM courseware WHERE id IN (?, ?, ?)').run(withDir, missingDir, emptyDir);
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const readHash = (id: string) =>
    (
      db.prepare('SELECT content_sha256 FROM courseware WHERE id = ?').get(id) as {
        content_sha256: string | null;
      } | null
    )?.content_sha256 ?? null;

  it('dry-run 只统计不写库', () => {
    const result = applyCoursewareHashes(db, { dataDir, uuid: withDir, dryRun: true });
    expect(result.updates).toHaveLength(1);
    expect(result.dryRun).toBe(true);
    expect(readHash(withDir)).toBeNull();
  });

  it('--apply 写入与上传链路一致的树哈希', () => {
    const result = applyCoursewareHashes(db, { dataDir, uuid: withDir, dryRun: false });
    expect(result.updates).toHaveLength(1);
    const expected = hashCoursewareDirectory(path.join(dataDir, 'storage', 'courseware', 'uuid-hash-with-dir'));
    expect(readHash(withDir)).toBe(expected);
  });

  it('目录缺失或只有垃圾文件时保持 NULL 并列入 skipped', () => {
    const result = applyCoursewareHashes(db, { dataDir, dryRun: false });
    expect(readHash(missingDir)).toBeNull();
    expect(readHash(emptyDir)).toBeNull();
    const skippedIds = result.skipped.map((item) => item.row.id);
    expect(skippedIds).toContain(missingDir);
    expect(skippedIds).toContain(emptyDir);
  });

  it('已有哈希默认不重算，force 才覆盖', () => {
    const first = applyCoursewareHashes(db, { dataDir, uuid: withDir, dryRun: false });
    expect(first.updates).toHaveLength(0);

    const forced = applyCoursewareHashes(db, { dataDir, uuid: withDir, dryRun: false, force: true });
    expect(forced.updates).toHaveLength(1);
  });
});
