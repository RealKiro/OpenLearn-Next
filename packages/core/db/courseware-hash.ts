/**
 * courseware-hash.ts — 课件内容树哈希（Issue IL0AY5 P3-a）。
 *
 * 目标是回答「两个课件是不是同一份内容」，用于上传去重与存量疑似重复分组。
 * 口径（与 migrations/092_courseware_content_hash.sql 注释一致）：
 *
 * 1. 一律按「解包后文件树」计算：条目按相对路径字典序，逐条喂入
 *    `路径\0内容长度\0` + 内容字节，最后取 SHA-256。
 * 2. 单 HTML 视为只含一个条目的树，路径取上传时的文件名 —— 这样它与
 *    「只含同名文件的 ZIP」算出同一哈希，不会因封装方式不同而漏判。
 * 3. 忽略 `__MACOSX/`、`.DS_Store`、`Thumbs.db`、目录条目与空目录；路径统一
 *    `/` 分隔并保留大小写（大小写不同视为不同文件，与文件系统语义一致）。
 * 4. 符号链接跳过，避免打包环节引入的环路与越界读取。
 *
 * 存量课件只剩解包后的目录，没有原始 ZIP 字节 —— 这正是选择树哈希而非
 * 「原始上传字节哈希」的原因：上传与回填能用同一套算法，口径不会分裂。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface CoursewareHashEntry {
  /** 相对路径（调用方负责相对根目录；本模块会再规范化一次）。 */
  path: string;
  content: Buffer;
}

const IGNORED_BASENAMES = new Set(['.ds_store', 'thumbs.db']);
const IGNORED_DIR_PREFIXES = ['__macosx/'];

/** 统一分隔符并剥掉 `./` 前缀；空串表示不可用条目。 */
export function normalizeHashPath(rawPath: string): string {
  const normalized = String(rawPath ?? '')
    .replace(/\\/g, '/')
    .replace(/^\.?\//, '')
    .trim();
  return normalized;
}

/** 打包器产物与系统垃圾文件：不参与内容比对。 */
export function isIgnoredHashPath(normalizedPath: string): boolean {
  if (!normalizedPath) return true;
  const lower = normalizedPath.toLowerCase();
  if (IGNORED_DIR_PREFIXES.some((prefix) => lower.startsWith(prefix))) return true;
  const base = lower.split('/').pop() ?? '';
  if (IGNORED_BASENAMES.has(base)) return true;
  return false;
}

/**
 * 计算内容树哈希。条目会先规范化、过滤并按路径排序，因此调用方传参顺序不影响结果。
 * 所有条目都被忽略时返回 null（无内容可比对，不应写入哈希列）。
 */
export function hashCoursewareEntries(entries: CoursewareHashEntry[]): string | null {
  const usable = entries
    .map((entry) => ({ path: normalizeHashPath(entry.path), content: entry.content }))
    .filter((entry) => !isIgnoredHashPath(entry.path))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  if (usable.length === 0) return null;

  const hash = crypto.createHash('sha256');
  for (const entry of usable) {
    hash.update(`${entry.path}\0${entry.content.length}\0`, 'utf8');
    hash.update(entry.content);
  }
  return hash.digest('hex');
}

/** 单文件课件（HTML）的树哈希：路径取上传文件名，内容取上传字节。 */
export function hashCoursewareFile(uploadFileName: string, content: Buffer): string | null {
  const base = path.basename(String(uploadFileName ?? '').replace(/\\/g, '/'));
  return hashCoursewareEntries([{ path: base, content }]);
}

/**
 * 目录树的树哈希（存量回填用）。目录不存在或无可比对条目时返回 null，
 * 由调用方决定保留 NULL 而不是写入空哈希。
 */
export function hashCoursewareDirectory(dir: string): string | null {
  const entries: CoursewareHashEntry[] = [];
  const walk = (current: string, prefix: string) => {
    let dirents: fs.Dirent[];
    try {
      dirents = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const dirent of dirents) {
      // 符号链接一律跳过：既不跟随（防越界），也不参与哈希。
      if (dirent.isSymbolicLink()) continue;
      const relative = prefix ? `${prefix}/${dirent.name}` : dirent.name;
      if (isIgnoredHashPath(normalizeHashPath(relative))) continue;
      const absolute = path.join(current, dirent.name);
      if (dirent.isDirectory()) {
        walk(absolute, relative);
        continue;
      }
      try {
        entries.push({ path: relative, content: fs.readFileSync(absolute) });
      } catch {
        // 单个文件读取失败（权限 / 竞态）时跳过，不阻断整次计算
      }
    }
  };
  walk(dir, '');
  return hashCoursewareEntries(entries);
}

/**
 * ZIP 解包前的内存树哈希：与写盘后的目录哈希同一口径，用于「命中重复就不落盘」。
 * `files` 为 `[相对路径, 内容]` 列表；目录条目由调用方提前剔除。
 */
export function hashCoursewareZipEntries(files: Array<{ path: string; content: Buffer }>): string | null {
  return hashCoursewareEntries(files);
}
