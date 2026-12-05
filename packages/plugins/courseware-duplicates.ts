/**
 * courseware-duplicates — 存量「疑似重复课件」分组（Issue IL0AY5 P3-b）。
 *
 * 定位：**只做建议，不自动合并**。父单要求「同名即重复」不成立 —— 不同 res_* / cw_*
 * 行可能来自多次上传、不同课节或课程包复制，引用与历史作答相互独立，因此这里只把
 * 内容或元数据相同的行聚在一起，并在行上附带 P2 的引用/作答摘要，供人工判断。
 *
 * 分组口径（与父单一致，优先强证据）：
 * 1. 有 `content_sha256` 的行按哈希分组，≥2 行才算一组（依据：内容哈希）。
 * 2. 其余行按 `original_name + size_bytes` 兜底，要求 `size_bytes > 0` 且
 *    `original_name` 非空，≥2 行才算一组（依据：文件名+大小）。
 * 3. 已在「哈希组」中的行不再参与兜底分组，避免同一行在两处重复出现。
 * 4. 兜底组里若出现 ≥2 个不同的非空哈希，标记 `hashConflict=true`：说明这些行
 *    文件名与大小相同但内容不同，证据较弱，界面上要明确提示。
 *
 * 只读，无副作用；旧库缺表缺列时逐项降级。
 */
import { collectCoursewareUsage, resolveCoursewareUsage, type CoursewareUsage } from './courseware-usage.js';
import type { CoursewareUsageDb } from './courseware-usage.js';

export type DuplicateBasis = 'hash' | 'name_size';

export interface CoursewareDuplicateRow {
  id: string;
  uuid: string;
  name: string;
  type: string;
  entry: string;
  created_at: number;
  original_name: string;
  size_bytes: number;
  uploader_name: string;
  content_sha256: string | null;
  usage: CoursewareUsage;
}

export interface CoursewareDuplicateGroup {
  /** `hash:<sha256>` 或 `name_size:<original_name>\0<size>`，便于前端做 key。 */
  key: string;
  basis: DuplicateBasis;
  /** 仅 name_size 组有意义：组内存在多个不同非空哈希。 */
  hashConflict: boolean;
  rows: CoursewareDuplicateRow[];
}

export interface CoursewareDuplicateReport {
  groups: CoursewareDuplicateGroup[];
  totalGroups: number;
  totalRows: number;
}

export interface CoursewareDuplicateInfo {
  groupKey: string;
  basis: DuplicateBasis;
  hashConflict: boolean;
}

interface RawRow {
  id: string;
  uuid: string;
  name: string;
  type: string;
  entry: string;
  created_at: number;
  original_name: string | null;
  size_bytes: number | null;
  uploader_name: string | null;
  content_sha256: string | null;
}

const MIN_GROUP_SIZE = 2;

function hasColumn(db: CoursewareUsageDb, table: string, column: string): boolean {
  try {
    const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: string }>;
    return rows.some((row) => row?.name === column);
  } catch {
    return false;
  }
}

function loadRows(db: CoursewareUsageDb): RawRow[] {
  const hasHash = hasColumn(db, 'courseware', 'content_sha256');
  try {
    return db
      .prepare(
        `SELECT id, uuid, name, type, entry, created_at, original_name, size_bytes, uploader_name${
          hasHash ? ', content_sha256' : ''
        }
           FROM courseware`,
      )
      .all() as RawRow[];
  } catch {
    return [];
  }
}

function normalizeHash(value: string | null | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** 组内排序：有课节引用或真实作答的排前（更像「现役副本」），再按上传时间升序。 */
function compareRows(a: CoursewareDuplicateRow, b: CoursewareDuplicateRow): number {
  const aUsed = a.usage.lessonCount > 0 || a.usage.attemptCount > 0 ? 1 : 0;
  const bUsed = b.usage.lessonCount > 0 || b.usage.attemptCount > 0 ? 1 : 0;
  if (aUsed !== bUsed) return bUsed - aUsed;
  if (a.created_at !== b.created_at) return a.created_at - b.created_at;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * 计算全部疑似重复分组。调用方通常是管理页（只读）与 `courseware.list` 的
 * `duplicatesOnly` 过滤；分组结果不会被持久化。
 */
export function collectCoursewareDuplicateGroups(db: CoursewareUsageDb): CoursewareDuplicateReport {
  const rawRows = loadRows(db);
  if (rawRows.length === 0) return { groups: [], totalGroups: 0, totalRows: 0 };
  const usageByUuid = collectCoursewareUsage(db);

  const toRow = (raw: RawRow): CoursewareDuplicateRow => ({
    id: raw.id,
    uuid: raw.uuid,
    name: raw.name,
    type: raw.type,
    entry: raw.entry,
    created_at: Number(raw.created_at) || 0,
    original_name: (raw.original_name || '').trim(),
    size_bytes: Number(raw.size_bytes) || 0,
    uploader_name: raw.uploader_name || '',
    content_sha256: normalizeHash(raw.content_sha256) || null,
    usage: resolveCoursewareUsage(usageByUuid, raw.uuid),
  });

  const groups: CoursewareDuplicateGroup[] = [];
  const groupedUuids = new Set<string>();

  // 1) 强证据：内容哈希分组
  const byHash = new Map<string, RawRow[]>();
  for (const raw of rawRows) {
    const hash = normalizeHash(raw.content_sha256);
    if (!hash) continue;
    const bucket = byHash.get(hash);
    if (bucket) bucket.push(raw);
    else byHash.set(hash, [raw]);
  }
  for (const [hash, bucket] of byHash) {
    if (bucket.length < MIN_GROUP_SIZE) continue;
    const rows = bucket.map(toRow).sort(compareRows);
    for (const row of rows) groupedUuids.add(row.uuid);
    groups.push({ key: `hash:${hash}`, basis: 'hash', hashConflict: false, rows });
  }

  // 2) 兜底：文件名 + 大小（仅未被哈希组收走的行）
  const byNameSize = new Map<string, RawRow[]>();
  for (const raw of rawRows) {
    if (groupedUuids.has(raw.uuid)) continue;
    const originalName = (raw.original_name || '').trim();
    const size = Number(raw.size_bytes) || 0;
    if (!originalName || size <= 0) continue;
    const key = `${originalName}\u0000${size}`;
    const bucket = byNameSize.get(key);
    if (bucket) bucket.push(raw);
    else byNameSize.set(key, [raw]);
  }
  for (const [key, bucket] of byNameSize) {
    if (bucket.length < MIN_GROUP_SIZE) continue;
    const rows = bucket.map(toRow).sort(compareRows);
    const distinctHashes = new Set(rows.map((row) => row.content_sha256).filter((hash): hash is string => !!hash));
    groups.push({
      key: `name_size:${key}`,
      basis: 'name_size',
      hashConflict: distinctHashes.size >= 2,
      rows,
    });
  }

  // 强证据组优先；组间按「最早一行」的创建时间升序，保证输出稳定。
  groups.sort((a, b) => {
    if (a.basis !== b.basis) return a.basis === 'hash' ? -1 : 1;
    const aFirst = Math.min(...a.rows.map((row) => row.created_at));
    const bFirst = Math.min(...b.rows.map((row) => row.created_at));
    if (aFirst !== bFirst) return aFirst - bFirst;
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  });

  return {
    groups,
    totalGroups: groups.length,
    totalRows: groups.reduce((sum, group) => sum + group.rows.length, 0),
  };
}

/** `uuid -> 所在重复组`，供列表按行打标；没有重复的行不在 Map 里。 */
export function buildCoursewareDuplicateIndex(report: CoursewareDuplicateReport): Map<string, CoursewareDuplicateInfo> {
  const index = new Map<string, CoursewareDuplicateInfo>();
  for (const group of report.groups) {
    for (const row of group.rows) {
      index.set(row.uuid, { groupKey: group.key, basis: group.basis, hashConflict: group.hashConflict });
    }
  }
  return index;
}
