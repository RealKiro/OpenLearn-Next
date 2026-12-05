/**
 * courseware-meta.ts — 课件元数据（原始文件名 / 字节大小 / MIME / 上传者快照）。
 *
 * 与 `migrations/089_courseware_metadata.sql` 配套。此前 courseware 的 INSERT 散落在
 * 插件、资源服务与路由共 8 处，每处各写一遍 6 列，新增列必然会漏 —— 因此统一收敛到
 * `insertCoursewareRow()`，上传链路只负责把已知信息传进来。
 */
import fs from 'node:fs';
import path from 'node:path';

/**
 * 只依赖 prepare 的最小接口：插件侧拿到的是 plugin-sdk 的 `SqliteDatabase`，
 * 宿主侧是 better-sqlite3 的 `Database`，两者结构兼容但不共享名义类型。
 */
interface SqliteStatementLike {
  run(...params: unknown[]): unknown;
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}

export interface CoursewareDbLike {
  prepare(sql: string): SqliteStatementLike;
}

export interface CoursewareInsertRow {
  id: string;
  uuid: string;
  name: string;
  /** 'html' | 'folder'（ZIP 解包后仍是二态，不引入第三种） */
  type: string;
  entry: string;
  createdAt: number;
  /** 上传时的原始文件名；缺省时回退 name + 推断后缀 */
  originalName?: string | null;
  /** 落盘字节数：HTML 为文件大小，ZIP 为解包后文件总和 */
  sizeBytes?: number | null;
  /** 上传者用户 ID 与显示名快照（空串表示存量/系统导入） */
  uploaderId?: string | null;
  uploaderName?: string | null;
  /** 内容树哈希（见 courseware-hash.ts）；NULL 表示未计算（存量） */
  contentHash?: string | null;
}

/** 解析 `user:<id>:<role>` 形式的 actorId；系统 / Agent 调用返回空串。 */
export function actorUserId(actorId?: string | null): string {
  const match = /^user:([^:]+):.+$/.exec(String(actorId ?? ''));
  return match ? match[1] : '';
}

/**
 * 上传者显示名快照：优先 users.name，回退 username。
 * 查不到（用户已删除 / 插件测试库缺表）时返回空串，由展示层降级为「历史导入」。
 */
export function resolveUploaderName(db: CoursewareDbLike, userId: string): string {
  if (!userId) return '';
  try {
    const row = db.prepare('SELECT name, username FROM users WHERE id = ?').get(userId) as
      { name?: string | null; username?: string | null } | undefined;
    return (row?.name || '').trim() || (row?.username || '').trim();
  } catch {
    return '';
  }
}

/** 按扩展名与课件二态推断展示用 MIME。 */
export function inferCoursewareMime(originalName: string | null | undefined, type: string): string {
  const ext = path.extname(String(originalName ?? '')).toLowerCase();
  if (type === 'folder' || ext === '.zip') return 'application/zip';
  if (ext === '.htm' || ext === '.html' || type === 'html') return 'text/html';
  return 'application/octet-stream';
}

/** 递归统计目录字节数（存量回填用；跳过符号链接，避免环路与越界）。 */
export function measureCoursewareDirBytes(dir: string): number {
  let total = 0;
  const walk = (current: string) => {
    let entries: fs.Dirent[];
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
        // 单个文件 stat 失败（权限/竞态）时跳过，不阻断整轮回填
      }
    }
  };
  walk(dir);
  return total;
}

/**
 * `content_sha256` 是否存在（迁移 092 之前建的库 / 测试夹具没有该列）。
 * 结果按 db 实例缓存：生产库只探测一次，旧库自动退回 11 列写入。
 */
const contentHashColumnCache = new WeakMap<object, boolean>();

function hasContentHashColumn(db: CoursewareDbLike): boolean {
  const key = db as unknown as object;
  const cached = contentHashColumnCache.get(key);
  if (cached !== undefined) return cached;
  let exists = false;
  try {
    exists = (db.prepare('PRAGMA table_info(courseware)').all() as Array<{ name?: string }>).some(
      (column) => column?.name === 'content_sha256',
    );
  } catch {
    // 探测失败按「没有该列」处理（旧库 / 夹具建表失败）
  }
  contentHashColumnCache.set(key, exists);
  return exists;
}

/** 唯一的 courseware 写入口：一次性写全 12 列（旧库退回 11 列），避免各调用点漏字段。 */
export function insertCoursewareRow(db: CoursewareDbLike, row: CoursewareInsertRow): void {
  const originalName = (row.originalName || '').trim() || row.name;
  const withHash = hasContentHashColumn(db);
  const columns = `(id, uuid, name, type, entry, created_at,
        original_name, size_bytes, mime, uploader_id, uploader_name${withHash ? ', content_sha256' : ''})`;
  const placeholders = withHash ? '?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?' : '?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?';
  const values: unknown[] = [
    row.id,
    row.uuid,
    row.name,
    row.type,
    row.entry,
    row.createdAt,
    originalName,
    Math.max(0, Math.round(row.sizeBytes ?? 0)),
    inferCoursewareMime(originalName, row.type),
    row.uploaderId || '',
    row.uploaderName || '',
  ];
  if (withHash) values.push(row.contentHash ?? null);
  db.prepare(`INSERT INTO courseware ${columns} VALUES (${placeholders})`).run(...values);
}
