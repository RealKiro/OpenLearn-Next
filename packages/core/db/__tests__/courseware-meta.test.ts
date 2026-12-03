/**
 * courseware-meta：课件元数据的推断与唯一写入口（IL00IP）。
 *
 * 重点验证两件事：
 * 1. MIME / 原始文件名的推断口径（存量回填与上传写入共用同一套，不能分叉）；
 * 2. insertCoursewareRow 真的把 11 列写全（此前 8 处 INSERT 各自写 6 列，漏字段是常态）。
 */
import { describe, it, expect } from 'vitest';
import Database from 'better-sqlite3';
import {
  actorUserId,
  inferCoursewareMime,
  insertCoursewareRow,
  measureCoursewareDirBytes,
  resolveUploaderName,
} from '../courseware-meta';

function createDb() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE courseware (
      id TEXT PRIMARY KEY,
      uuid TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      type TEXT,
      entry TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      original_name TEXT NOT NULL DEFAULT '',
      size_bytes INTEGER NOT NULL DEFAULT 0,
      mime TEXT NOT NULL DEFAULT '',
      uploader_id TEXT NOT NULL DEFAULT '',
      uploader_name TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT, name TEXT);
  `);
  return db;
}

describe('courseware-meta', () => {
  it('从 actorId 解析用户 ID，系统/Agent 调用返回空串', () => {
    expect(actorUserId('user:usr_admin:administrator')).toBe('usr_admin');
    expect(actorUserId('plugin:@openlearn/plugin-builtin')).toBe('');
    expect(actorUserId(undefined)).toBe('');
  });

  it('按原始文件名与课件二态推断 MIME', () => {
    expect(inferCoursewareMime('demo.zip', 'folder')).toBe('application/zip');
    expect(inferCoursewareMime('demo.HTML', 'html')).toBe('text/html');
    expect(inferCoursewareMime('', 'folder')).toBe('application/zip');
    expect(inferCoursewareMime('unknown.bin', 'html')).toBe('text/html');
  });

  it('上传者显示名优先 name，回退 username，查不到留空', () => {
    const db = createDb();
    db.prepare('INSERT INTO users (id, username, name) VALUES (?, ?, ?)').run('u1', 'wang', '王老师');
    db.prepare('INSERT INTO users (id, username, name) VALUES (?, ?, ?)').run('u2', 'li', '');

    expect(resolveUploaderName(db, 'u1')).toBe('王老师');
    expect(resolveUploaderName(db, 'u2')).toBe('li');
    expect(resolveUploaderName(db, 'missing')).toBe('');
    expect(resolveUploaderName(db, '')).toBe('');
    db.close();
  });

  it('insertCoursewareRow 写全元数据列', () => {
    const db = createDb();
    insertCoursewareRow(db, {
      id: 'cw_1',
      uuid: 'uuid-1',
      name: '分数演示',
      type: 'html',
      entry: 'index.html',
      createdAt: 1700000000000,
      originalName: 'fractions.html',
      sizeBytes: 2048.4,
      uploaderId: 'u1',
      uploaderName: '王老师',
    });

    const row = db.prepare('SELECT * FROM courseware WHERE id = ?').get('cw_1') as Record<string, unknown>;
    expect(row.original_name).toBe('fractions.html');
    expect(row.size_bytes).toBe(2048);
    expect(row.mime).toBe('text/html');
    expect(row.uploader_id).toBe('u1');
    expect(row.uploader_name).toBe('王老师');
    db.close();
  });

  it('缺省原始文件名时回退 name，并按 type 推断 MIME', () => {
    const db = createDb();
    insertCoursewareRow(db, {
      id: 'cw_2',
      uuid: 'uuid-2',
      name: '几何实验室',
      type: 'folder',
      entry: 'main.html',
      createdAt: 1700000000000,
    });

    const row = db.prepare('SELECT * FROM courseware WHERE id = ?').get('cw_2') as Record<string, unknown>;
    expect(row.original_name).toBe('几何实验室');
    expect(row.size_bytes).toBe(0);
    expect(row.mime).toBe('application/zip');
    expect(row.uploader_name).toBe('');
    db.close();
  });

  it('目录不存在时字节数记为 0（存量回填不至于抛错）', () => {
    expect(measureCoursewareDirBytes('/definitely/not/here')).toBe(0);
  });

  it('递归统计目录字节数', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-meta-'));
    fs.mkdirSync(path.join(dir, 'assets'));
    fs.writeFileSync(path.join(dir, 'index.html'), 'a'.repeat(100));
    fs.writeFileSync(path.join(dir, 'assets', 'app.js'), 'b'.repeat(50));

    expect(measureCoursewareDirBytes(dir)).toBe(150);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('users 表缺失时上传者降级为空串而不是抛错', () => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE courseware (id TEXT PRIMARY KEY)');
    expect(resolveUploaderName(db, 'u1')).toBe('');
    db.close();
  });
});
