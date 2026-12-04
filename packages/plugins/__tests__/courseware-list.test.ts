import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listCoursewareRows, COURSEWARE_LIST_LIMIT } from '../courseware-list.js';

describe('listCoursewareRows', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = new Database(':memory:');
    db.exec(`
      CREATE TABLE courseware (
        id TEXT PRIMARY KEY,
        uuid TEXT NOT NULL,
        name TEXT NOT NULL,
        type TEXT NOT NULL,
        entry TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        auto_submit_policy TEXT NOT NULL DEFAULT 'off',
        network_policy TEXT NOT NULL DEFAULT 'self',
        original_name TEXT,
        size_bytes INTEGER,
        mime TEXT,
        uploader_id TEXT,
        uploader_name TEXT
      );
    `);
  });

  afterEach(() => db.close());

  function insertRows(count: number) {
    const insert = db.prepare(
      `INSERT INTO courseware (id, uuid, name, type, entry, created_at)
       VALUES (?, ?, ?, 'html', 'index.html', ?)`,
    );
    const transaction = db.transaction((total: number) => {
      for (let index = 0; index < total; index += 1) {
        insert.run(`cw-${index}`, `uuid-${index}`, `课件 ${index}`, index);
      }
    });
    transaction(count);
  }

  it.each([499, 500, 501])('total=%s 时默认仍返回裸数组且最多 500 条', (total) => {
    insertRows(total);
    const result = listCoursewareRows(db, {});
    expect(Array.isArray(result)).toBe(true);
    expect((result as unknown[]).length).toBe(Math.min(total, COURSEWARE_LIST_LIMIT));
  });

  it('499 条：includeTotal 返回 hasMore=false', () => {
    insertRows(499);
    const result = listCoursewareRows(db, { includeTotal: true }) as {
      total: number;
      limit: number;
      hasMore: boolean;
      data: unknown[];
    };
    expect(result).toMatchObject({ total: 499, limit: 500, hasMore: false });
    expect(result.data).toHaveLength(499);
  });

  it('500 条：精确知道没有更多，避免达到 LIMIT 就误报', () => {
    insertRows(500);
    const result = listCoursewareRows(db, { includeTotal: true }) as {
      total: number;
      limit: number;
      hasMore: boolean;
      data: unknown[];
    };
    expect(result).toMatchObject({ total: 500, limit: 500, hasMore: false });
    expect(result.data).toHaveLength(500);
  });

  it('501 条：返回 total=501、hasMore=true，且只返回最近 500 条', () => {
    insertRows(501);
    const result = listCoursewareRows(db, { includeTotal: true }) as unknown as {
      total: number;
      limit: number;
      hasMore: boolean;
      data: Array<{ id: string; protocol: string }>;
    };
    expect(result).toMatchObject({ total: 501, limit: 500, hasMore: true });
    expect(result.data).toHaveLength(500);
    expect(result.data[0].id).toBe('cw-500');
    expect(result.data.every((row) => row.protocol === 'html')).toBe(true);
  });
});
