/**
 * courseware-list — 课件列表查询、策略筛选与服务端分页（IL0BHV / IL0AY5 P1）。
 *
 * `courseware.list` 的既有契约是裸数组，AI/插件/前端多处直接消费，因此**无参数调用默认不变**：
 * 仍返回最多 500 条的裸数组。显式 `includeTotal` 或任一查询参数（`query` / `policyFilter` /
 * `limit` / `offset`）时才返回 `{ data, total, limit, offset, hasMore }` 元数据。
 */
import path from 'node:path';
import { resolveProtocolForStorageDir } from '../courseware-adapters/node.js';
import { resolveDataDir } from '../core/db/backup-paths.js';
import { collectCoursewareUsage, resolveCoursewareUsage, type CoursewareUsage } from './courseware-usage.js';
import {
  buildCoursewareDuplicateIndex,
  collectCoursewareDuplicateGroups,
  type CoursewareDuplicateInfo,
} from './courseware-duplicates.js';

export const COURSEWARE_LIST_LIMIT = 500;

/** 单页上限与默认页大小保持一致；分页由调用方用 limit/offset 表达。 */
const MAX_QUERY_LENGTH = 100;
const MAX_OFFSET = 1_000_000;

export const COURSEWARE_POLICY_FILTERS = ['all', 'autoSubmitOn', 'networkHttps', 'nonDefault'] as const;
export type CoursewarePolicyFilter = (typeof COURSEWARE_POLICY_FILTERS)[number];

export interface CoursewareListRow {
  id: string;
  uuid: string;
  name: string;
  type?: string;
  entry?: string;
  created_at?: number;
  auto_submit_policy?: string;
  network_policy?: string;
  /** 仅 `includeUsage=true` 时返回：课节引用、历史班级、作答统计与可清理标记。 */
  usage?: CoursewareUsage;
  /** 仅 `duplicatesOnly=true` 时返回：该行所在疑似重复组与判定依据。 */
  duplicate?: CoursewareDuplicateInfo;
  [key: string]: unknown;
}

export interface CoursewareListPayload {
  includeTotal?: boolean;
  /** 管理页治理视图：为每行附加 usage（一次性扫描，仅在显式请求时做）。 */
  includeUsage?: boolean;
  /** P3-b：只返回落在疑似重复分组里的行，并为每行附加 duplicate 元数据。 */
  duplicatesOnly?: boolean;
  /** 按 name / id / uuid 模糊匹配（大小写不敏感，最多 100 字符）。 */
  query?: string;
  policyFilter?: CoursewarePolicyFilter;
  limit?: number;
  offset?: number;
}

export interface CoursewareListPage {
  data: CoursewareListRow[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

interface CoursewareListDb {
  prepare(sql: string): {
    all(...params: unknown[]): unknown[];
    get(...params: unknown[]): unknown;
  };
}

interface NormalizedCoursewareListQuery {
  /** 是否使用了任一查询参数；为 true 时调用方需要 total/limit/offset 元数据。 */
  advanced: boolean;
  whereSql: string;
  whereParams: unknown[];
  limit: number;
  offset: number;
}

export function wantsCoursewareListMeta(payload: unknown): boolean {
  return Boolean(payload && typeof payload === 'object' && (payload as CoursewareListPayload).includeTotal === true);
}

function toFiniteInt(value: unknown, fallback: number, max: number): number {
  const num = typeof value === 'string' ? Number(value) : value;
  if (typeof num !== 'number' || !Number.isFinite(num) || num <= 0) return fallback;
  return Math.min(Math.floor(num), max);
}

/** LIKE 通配符转义：避免用户输入的 % / _ 变成通配。 */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/** 迁移 092 之前建的库 / 测试夹具没有 content_sha256，按需拼接列。 */
function contentHashColumnFragment(db: CoursewareListDb): string {
  try {
    const columns = db.prepare('PRAGMA table_info(courseware)').all() as Array<{ name?: string }>;
    return columns.some((column) => column?.name === 'content_sha256') ? ', content_sha256' : '';
  } catch {
    return '';
  }
}

export function normalizeCoursewareListQuery(payload?: unknown): NormalizedCoursewareListQuery {
  const input = (payload && typeof payload === 'object' ? payload : {}) as CoursewareListPayload;
  const advanced =
    input.query !== undefined ||
    input.policyFilter !== undefined ||
    input.limit !== undefined ||
    input.offset !== undefined ||
    // 只有 true 才需要分页信封；显式 false 与不传等价，不能因此改变裸数组契约。
    input.duplicatesOnly === true;

  const query = typeof input.query === 'string' ? input.query.trim().slice(0, MAX_QUERY_LENGTH) : '';
  const filter = input.policyFilter;
  if (filter !== undefined && !COURSEWARE_POLICY_FILTERS.includes(filter)) {
    const error = new Error(`不支持的策略筛选：${String(filter)}`) as Error & { status: number };
    error.status = 400;
    throw error;
  }

  const clauses: string[] = [];
  const whereParams: unknown[] = [];
  if (query) {
    const like = `%${escapeLike(query)}%`;
    clauses.push("(name LIKE ? ESCAPE '\\' OR id LIKE ? ESCAPE '\\' OR uuid LIKE ? ESCAPE '\\')");
    whereParams.push(like, like, like);
  }
  if (filter === 'autoSubmitOn') clauses.push("auto_submit_policy = 'on'");
  if (filter === 'networkHttps') clauses.push("network_policy = 'https'");
  if (filter === 'nonDefault') clauses.push("(auto_submit_policy = 'on' OR network_policy = 'https')");

  return {
    advanced,
    whereSql: clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '',
    whereParams,
    limit: toFiniteInt(input.limit, COURSEWARE_LIST_LIMIT, COURSEWARE_LIST_LIMIT),
    offset: toFiniteInt(input.offset, 0, MAX_OFFSET),
  };
}

export function listCoursewareRows(db: CoursewareListDb, payload?: unknown): CoursewareListRow[] | CoursewareListPage {
  const normalized = normalizeCoursewareListQuery(payload);
  const includeMeta = wantsCoursewareListMeta(payload) || normalized.advanced;
  const duplicatesOnly = Boolean(
    payload && typeof payload === 'object' && (payload as CoursewareListPayload).duplicatesOnly === true,
  );

  // P3-b：疑似重复是聚合结果，先算分组再把 uuid 收敛进 WHERE；没有重复时直接返回空页。
  let whereSql = normalized.whereSql;
  let whereParams = normalized.whereParams;
  let duplicateIndex: Map<string, CoursewareDuplicateInfo> | null = null;
  if (duplicatesOnly) {
    duplicateIndex = buildCoursewareDuplicateIndex(collectCoursewareDuplicateGroups(db));
    const duplicateUuids = [...duplicateIndex.keys()];
    if (duplicateUuids.length === 0) {
      const empty = {
        data: [] as CoursewareListRow[],
        total: 0,
        limit: normalized.limit,
        offset: normalized.offset,
        hasMore: false,
      };
      return includeMeta ? empty : empty.data;
    }
    whereSql = `${whereSql}${whereSql ? ' AND' : ' WHERE'} uuid IN (${duplicateUuids.map(() => '?').join(',')})`;
    whereParams = [...whereParams, ...duplicateUuids];
  }

  const rows = db
    .prepare(
      `SELECT id, uuid, name, type, entry, created_at, auto_submit_policy, network_policy,
              original_name, size_bytes, mime, uploader_id, uploader_name${contentHashColumnFragment(db)}
       FROM courseware${whereSql}
       ORDER BY created_at DESC, id DESC
       LIMIT ? OFFSET ?`,
    )
    .all(...whereParams, normalized.limit, normalized.offset) as CoursewareListRow[];

  const dataDir = resolveDataDir();
  const includeUsage =
    duplicatesOnly ||
    Boolean(payload && typeof payload === 'object' && (payload as CoursewareListPayload).includeUsage === true);
  // 引用与作答是全量扫描：只在管理页显式请求时做，且一次扫描供整页复用。
  const usageByUuid = includeUsage ? collectCoursewareUsage(db) : null;
  const data = rows.map((row) => {
    let protocol: string;
    try {
      protocol = resolveProtocolForStorageDir(path.resolve(dataDir, 'storage', 'courseware', row.uuid));
    } catch {
      protocol = 'html';
    }
    return {
      ...row,
      protocol,
      ...(usageByUuid ? { usage: resolveCoursewareUsage(usageByUuid, row.uuid) } : {}),
      ...(duplicateIndex?.has(row.uuid) ? { duplicate: duplicateIndex.get(row.uuid) } : {}),
    };
  });

  if (!includeMeta) return data;

  const countRow = db.prepare(`SELECT COUNT(*) AS total FROM courseware${whereSql}`).get(...whereParams) as
    { total?: number } | undefined;
  const total = Number(countRow?.total ?? 0);
  return {
    data,
    total,
    limit: normalized.limit,
    offset: normalized.offset,
    hasMore: normalized.offset + data.length < total,
  };
}
