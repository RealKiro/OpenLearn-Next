import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COURSEWARE_LIST_LIMIT, listCoursewareRows, normalizeCoursewareListQuery } from '../courseware-list.js';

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
        uploader_name TEXT,
        content_sha256 TEXT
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

  function insertRow(row: {
    id: string;
    uuid: string;
    name: string;
    createdAt: number;
    autoSubmit?: 'on' | 'off';
    network?: 'self' | 'https';
    hash?: string | null;
  }) {
    db.prepare(
      `INSERT INTO courseware (id, uuid, name, type, entry, created_at, auto_submit_policy, network_policy, content_sha256)
       VALUES (?, ?, ?, 'html', 'index.html', ?, ?, ?, ?)`,
    ).run(row.id, row.uuid, row.name, row.createdAt, row.autoSubmit ?? 'off', row.network ?? 'self', row.hash ?? null);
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

  it('query 命中 name / id / uuid，忽略大小写与首尾空格', () => {
    insertRow({ id: 'res_math_1', uuid: 'uuid-math-1', name: '数学闯关.html', createdAt: 1 });
    insertRow({ id: 'res_typing_2', uuid: 'uuid-typing-2', name: '打字版金山画王.html', createdAt: 2 });

    const byName = listCoursewareRows(db, { query: ' 数学 ' }) as { data: Array<{ id: string }> };
    expect(byName.data.map((row) => row.id)).toEqual(['res_math_1']);

    const byId = listCoursewareRows(db, { query: 'RES_TYPING_2' }) as { data: Array<{ id: string }> };
    expect(byId.data.map((row) => row.id)).toEqual(['res_typing_2']);

    const byUuid = listCoursewareRows(db, { query: 'uuid-math' }) as { data: Array<{ id: string }> };
    expect(byUuid.data.map((row) => row.id)).toEqual(['res_math_1']);
    expect((listCoursewareRows(db, { query: '不存在的课件' }) as { total: number }).total).toBe(0);
  });

  it('query 中的 % 与 _ 按字面匹配，不当作通配符', () => {
    insertRow({ id: 'res_a', uuid: 'uuid-a', name: '进度 100%完成.html', createdAt: 1 });
    insertRow({ id: 'res_b', uuid: 'uuid-b', name: '进度 1000完成.html', createdAt: 2 });

    const result = listCoursewareRows(db, { query: '100%' }) as { data: Array<{ id: string }> };
    expect(result.data.map((row) => row.id)).toEqual(['res_a']);
  });

  it('policyFilter 支持 autoSubmitOn / networkHttps / nonDefault', () => {
    insertRow({ id: 'res_default', uuid: 'uuid-default', name: '默认策略', createdAt: 1 });
    insertRow({ id: 'res_auto', uuid: 'uuid-auto', name: '自动提交', createdAt: 2, autoSubmit: 'on' });
    insertRow({ id: 'res_https', uuid: 'uuid-https', name: '允许外网', createdAt: 3, network: 'https' });

    const ids = (filter: 'all' | 'autoSubmitOn' | 'networkHttps' | 'nonDefault') =>
      (listCoursewareRows(db, { policyFilter: filter }) as { data: Array<{ id: string }> }).data.map((row) => row.id);

    expect(ids('all')).toEqual(['res_https', 'res_auto', 'res_default']);
    expect(ids('autoSubmitOn')).toEqual(['res_auto']);
    expect(ids('networkHttps')).toEqual(['res_https']);
    expect(ids('nonDefault')).toEqual(['res_https', 'res_auto']);
  });

  it('limit / offset 分页：total 为过滤后总数，hasMore 按偏移计算', () => {
    insertRows(120);
    const first = listCoursewareRows(db, { limit: 50 }) as {
      data: Array<{ id: string }>;
      total: number;
      limit: number;
      offset: number;
      hasMore: boolean;
    };
    expect(first).toMatchObject({ total: 120, limit: 50, offset: 0, hasMore: true });
    expect(first.data).toHaveLength(50);
    expect(first.data[0].id).toBe('cw-119');

    const third = listCoursewareRows(db, { limit: 50, offset: 100 }) as {
      data: Array<{ id: string }>;
      hasMore: boolean;
      offset: number;
    };
    expect(third).toMatchObject({ offset: 100, hasMore: false });
    expect(third.data).toHaveLength(20);
    expect(third.data[third.data.length - 1].id).toBe('cw-0');
  });

  it('limit 超过单页上限时收敛到 500，非法偏移回落到 0', () => {
    insertRows(3);
    const result = listCoursewareRows(db, { limit: 9999, offset: -5 }) as { limit: number; offset: number };
    expect(result).toMatchObject({ limit: COURSEWARE_LIST_LIMIT, offset: 0 });
  });

  it('显式 limit 时即使没有 includeTotal 也返回分页元数据', () => {
    insertRows(3);
    const result = listCoursewareRows(db, { limit: 2 });
    expect(Array.isArray(result)).toBe(false);
    expect(result).toMatchObject({ total: 3, limit: 2, offset: 0, hasMore: true });
  });

  it('duplicatesOnly 只返回疑似重复行，并附带 duplicate 依据与 usage', () => {
    insertRow({ id: 'res_a', uuid: 'uuid-a', name: 'A.html', createdAt: 1, hash: 'hash-1' });
    insertRow({ id: 'res_b', uuid: 'uuid-b', name: 'B.html', createdAt: 2, hash: 'hash-1' });
    insertRow({ id: 'res_c', uuid: 'uuid-c', name: 'C.html', createdAt: 3 });

    const result = listCoursewareRows(db, { duplicatesOnly: true }) as {
      data: Array<{
        id: string;
        duplicate?: { groupKey: string; basis: string; hashConflict: boolean };
        usage?: { cleanable: boolean };
      }>;
      total: number;
    };
    expect(result.total).toBe(2);
    expect(result.data.map((row) => row.id).sort()).toEqual(['res_a', 'res_b']);
    for (const row of result.data) {
      expect(row.duplicate).toMatchObject({ groupKey: 'hash:hash-1', basis: 'hash', hashConflict: false });
      expect(row.usage?.cleanable).toBe(true);
    }
  });

  it('duplicatesOnly 没有疑似重复时返回空页，而不是退回全量列表', () => {
    insertRow({ id: 'res_a', uuid: 'uuid-a', name: 'A.html', createdAt: 1 });
    insertRow({ id: 'res_b', uuid: 'uuid-b', name: 'B.html', createdAt: 2, hash: 'hash-1' });

    const result = listCoursewareRows(db, { duplicatesOnly: true, limit: 50 }) as {
      data: unknown[];
      total: number;
      hasMore: boolean;
    };
    expect(result).toMatchObject({ total: 0, hasMore: false });
    expect(result.data).toEqual([]);
  });

  it('非法 policyFilter 抛出 400', () => {
    expect(() => normalizeCoursewareListQuery({ policyFilter: 'unknown' as never })).toThrowError(/不支持的策略筛选/);
    try {
      normalizeCoursewareListQuery({ policyFilter: 'unknown' as never });
    } catch (error) {
      expect((error as { status?: number }).status).toBe(400);
    }
  });
});
