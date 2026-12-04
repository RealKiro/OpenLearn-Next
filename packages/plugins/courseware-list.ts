/**
 * courseware-list — 课件列表查询与可选截断元数据（IL0BHV）。
 *
 * `courseware.list` 的既有契约是裸数组，AI/插件/前端多处直接消费，因此默认不变。
 * 只有显式 `includeTotal` 时才返回 `{ data, total, limit, hasMore }`，供管理页提示
 * 「当前只加载了最近 N 条」。本模块不做分页，LIMIT 仍是原来的 500。
 */
import path from 'node:path';
import { resolveProtocolForStorageDir } from '../courseware-adapters/node.js';
import { resolveDataDir } from '../core/db/backup-paths.js';

export const COURSEWARE_LIST_LIMIT = 500;

export interface CoursewareListRow {
  id: string;
  uuid: string;
  name: string;
  type?: string;
  entry?: string;
  created_at?: number;
  auto_submit_policy?: string;
  network_policy?: string;
  [key: string]: unknown;
}

interface CoursewareListDb {
  prepare(sql: string): {
    all(...params: unknown[]): unknown[];
    get(...params: unknown[]): unknown;
  };
}

export interface CoursewareListPayload {
  includeTotal?: boolean;
}

export function wantsCoursewareListMeta(payload: unknown): boolean {
  return Boolean(payload && typeof payload === 'object' && (payload as CoursewareListPayload).includeTotal === true);
}

export function listCoursewareRows(
  db: CoursewareListDb,
  payload?: unknown,
): CoursewareListRow[] | { data: CoursewareListRow[]; total: number; limit: number; hasMore: boolean } {
  const includeTotal = wantsCoursewareListMeta(payload);
  const rows = db
    .prepare(
      `SELECT id, uuid, name, type, entry, created_at, auto_submit_policy, network_policy,
              original_name, size_bytes, mime, uploader_id, uploader_name
       FROM courseware ORDER BY created_at DESC LIMIT ${COURSEWARE_LIST_LIMIT}`,
    )
    .all() as CoursewareListRow[];

  const dataDir = resolveDataDir();
  const data = rows.map((row) => {
    let protocol: string;
    try {
      protocol = resolveProtocolForStorageDir(path.resolve(dataDir, 'storage', 'courseware', row.uuid));
    } catch {
      protocol = 'html';
    }
    return { ...row, protocol };
  });

  if (!includeTotal) return data;

  const countRow = db.prepare('SELECT COUNT(*) AS total FROM courseware').get() as { total?: number } | undefined;
  const total = Number(countRow?.total ?? 0);
  return {
    data,
    total,
    limit: COURSEWARE_LIST_LIMIT,
    hasMore: total > data.length,
  };
}
