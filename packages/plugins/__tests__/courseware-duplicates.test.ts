import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildCoursewareDuplicateIndex, collectCoursewareDuplicateGroups } from '../courseware-duplicates.js';

/**
 * P3-b：疑似重复分组只做建议，不自动合并。
 * 口径：哈希分组成员不再进入文件名+大小兜底组；兜底组要求 size>0 且 original_name 非空。
 */
describe('collectCoursewareDuplicateGroups', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = new Database(':memory:');
    db.exec(`
      CREATE TABLE courseware (
        id TEXT PRIMARY KEY,
        uuid TEXT NOT NULL,
        name TEXT NOT NULL,
        type TEXT NOT NULL DEFAULT 'html',
        entry TEXT NOT NULL DEFAULT 'index.html',
        created_at INTEGER NOT NULL,
        original_name TEXT NOT NULL DEFAULT '',
        size_bytes INTEGER NOT NULL DEFAULT 0,
        uploader_name TEXT NOT NULL DEFAULT '',
        content_sha256 TEXT
      );
      CREATE TABLE lessons (id TEXT PRIMARY KEY, title TEXT);
      CREATE TABLE learning_surfaces (id TEXT PRIMARY KEY, lesson_id TEXT, content_ref_json TEXT, deleted_at INTEGER);
      CREATE TABLE learning_surface_attempts (
        id TEXT PRIMARY KEY, surface_id TEXT, student_id TEXT, is_preview INTEGER DEFAULT 0,
        courseware_attempt_id TEXT, submitted_at INTEGER, updated_at INTEGER, created_at INTEGER
      );
      CREATE TABLE whiteboard_elements (id TEXT PRIMARY KEY, lesson_id TEXT, type TEXT, data TEXT);
      CREATE TABLE lesson_activity_blocks (id TEXT PRIMARY KEY, lesson_id TEXT, content_json TEXT);
      CREATE TABLE courseware_attempt (
        id TEXT PRIMARY KEY, courseware_id TEXT, student_id TEXT, started_at INTEGER, finished_at INTEGER
      );
      CREATE TABLE classroom_sessions (id TEXT PRIMARY KEY, lesson_id TEXT, class_id TEXT);
      CREATE TABLE classes (id TEXT PRIMARY KEY, name TEXT);
    `);
  });

  afterEach(() => db.close());

  const insert = (row: {
    id: string;
    uuid: string;
    name?: string;
    originalName?: string;
    size?: number;
    hash?: string | null;
    createdAt?: number;
  }) =>
    db
      .prepare(
        `INSERT INTO courseware
           (id, uuid, name, original_name, size_bytes, content_sha256, created_at, uploader_name)
         VALUES (?, ?, ?, ?, ?, ?, ?, '王老师')`,
      )
      .run(
        row.id,
        row.uuid,
        row.name ?? row.id,
        row.originalName ?? '同名.html',
        row.size ?? 100,
        row.hash ?? null,
        row.createdAt ?? 1,
      );

  it('相同哈希成组，单行不成组', () => {
    insert({ id: 'a', uuid: 'ua', hash: 'h1' });
    insert({ id: 'b', uuid: 'ub', hash: 'h1' });
    insert({ id: 'c', uuid: 'uc', hash: 'h2' });

    const report = collectCoursewareDuplicateGroups(db);
    expect(report.totalGroups).toBe(1);
    expect(report.totalRows).toBe(2);
    expect(report.groups[0]).toMatchObject({ basis: 'hash', hashConflict: false });
    expect(report.groups[0].rows.map((row) => row.uuid)).toEqual(['ua', 'ub']);
  });

  it('无哈希行按文件名+大小兜底，哈希组成员不重复出现', () => {
    insert({ id: 'h1', uuid: 'u1', hash: 'same', originalName: 'x.html', size: 10 });
    insert({ id: 'h2', uuid: 'u2', hash: 'same', originalName: 'x.html', size: 10 });
    insert({ id: 'n1', uuid: 'u3', hash: null, originalName: 'y.html', size: 20 });
    insert({ id: 'n2', uuid: 'u4', hash: null, originalName: 'y.html', size: 20 });

    const report = collectCoursewareDuplicateGroups(db);
    expect(report.totalGroups).toBe(2);
    const [hashGroup, nameGroup] = report.groups;
    expect(hashGroup.basis).toBe('hash');
    expect(hashGroup.rows.map((row) => row.uuid).sort()).toEqual(['u1', 'u2']);
    expect(nameGroup.basis).toBe('name_size');
    expect(nameGroup.hashConflict).toBe(false);
    expect(nameGroup.rows.map((row) => row.uuid).sort()).toEqual(['u3', 'u4']);
  });

  it('兜底组内哈希不一致时标记 hashConflict', () => {
    insert({ id: 'a', uuid: 'ua', hash: 'h1', originalName: 'z.html', size: 5 });
    insert({ id: 'b', uuid: 'ub', hash: 'h2', originalName: 'z.html', size: 5 });
    const report = collectCoursewareDuplicateGroups(db);
    expect(report.groups).toHaveLength(1);
    expect(report.groups[0]).toMatchObject({ basis: 'name_size', hashConflict: true });
  });

  it('size 为 0 或 original_name 为空的行不参与兜底分组', () => {
    insert({ id: 'a', uuid: 'ua', hash: null, originalName: 'empty-size.html', size: 0 });
    insert({ id: 'b', uuid: 'ub', hash: null, originalName: 'empty-size.html', size: 0 });
    insert({ id: 'c', uuid: 'uc', hash: null, originalName: '', size: 50 });
    insert({ id: 'd', uuid: 'ud', hash: null, originalName: '', size: 50 });

    expect(collectCoursewareDuplicateGroups(db).totalGroups).toBe(0);
  });

  it('有课节引用的行排在组内前面', () => {
    insert({ id: 'old', uuid: 'u-old', hash: 'h', createdAt: 1 });
    insert({ id: 'used', uuid: 'u-used', hash: 'h', createdAt: 99 });
    db.prepare(
      "INSERT INTO learning_surfaces (id, lesson_id, content_ref_json, deleted_at) VALUES ('sf', 'les-1', ?, NULL)",
    ).run(JSON.stringify({ rendererId: 'html_courseware', source: { kind: 'courseware', id: 'u-used' } }));

    const rows = collectCoursewareDuplicateGroups(db).groups[0].rows;
    expect(rows[0].uuid).toBe('u-used');
    expect(rows[0].usage.lessonCount).toBe(1);
    expect(rows[1].uuid).toBe('u-old');
  });

  it('buildCoursewareDuplicateIndex 为每行提供组键与依据', () => {
    insert({ id: 'a', uuid: 'ua', hash: 'h1' });
    insert({ id: 'b', uuid: 'ub', hash: 'h1' });
    insert({ id: 'c', uuid: 'uc', hash: null, originalName: 'n.html', size: 3 });
    insert({ id: 'd', uuid: 'ud', hash: null, originalName: 'n.html', size: 3 });

    const index = buildCoursewareDuplicateIndex(collectCoursewareDuplicateGroups(db));
    expect(index.get('ua')).toMatchObject({ basis: 'hash', hashConflict: false });
    expect(index.get('uc')).toMatchObject({ basis: 'name_size', hashConflict: false });
    expect(index.has('missing')).toBe(false);
  });

  it('旧库没有 content_sha256 列时退化为文件名+大小分组', () => {
    const legacy = new Database(':memory:');
    try {
      legacy.exec(`
        CREATE TABLE courseware (
          id TEXT PRIMARY KEY, uuid TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'html',
          entry TEXT NOT NULL DEFAULT 'index.html', created_at INTEGER NOT NULL,
          original_name TEXT NOT NULL DEFAULT '', size_bytes INTEGER NOT NULL DEFAULT 0,
          uploader_name TEXT NOT NULL DEFAULT ''
        );
      `);
      const stmt = legacy.prepare(
        "INSERT INTO courseware (id, uuid, name, original_name, size_bytes, created_at) VALUES (?, ?, ?, 'k.html', 8, ?)",
      );
      stmt.run('a', 'ua', 'a', 1);
      stmt.run('b', 'ub', 'b', 2);
      const report = collectCoursewareDuplicateGroups(legacy);
      expect(report.totalGroups).toBe(1);
      expect(report.groups[0].basis).toBe('name_size');
      expect(report.groups[0].hashConflict).toBe(false);
    } finally {
      legacy.close();
    }
  });
});
