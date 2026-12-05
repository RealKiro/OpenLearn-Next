import semver from 'semver';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { isSafeExternalUrl, fetchWithSafeRedirects, UrlSafetyError } from '../utils/url-safety.js';

/**
 * 社区插件注册表（Community Plugin Registry）。
 *
 * 平台自身不托管社区插件包，只做「发现 + 安装」：
 *  1. `GET /api/plugins/community` 由服务端代取运维配置的注册表 JSON（规避 CORS，
 *     并复用 `isSafeExternalUrl` 出站防护），归一化后附带已安装状态返回前端；
 *  2. `POST /api/plugins/install-from-url` 由服务端下载 ZIP 并交给
 *     PluginDistributionManager 安装/更新；服务端下载失败时返回
 *     `fallbackToClient`，由浏览器直传至既有的 `/api/plugins/upload-zip-raw`。
 *
 * 注册表地址支持界面持久化配置（`site_settings.community_registry_url`）与环境变量
 * `PLUGIN_COMMUNITY_REGISTRY_URL`（界面配置 > 环境变量 > 官方 Gitee 默认注册表
 * `DEFAULT_COMMUNITY_REGISTRY_URL`）。
 */

export const COMMUNITY_REGISTRY_ENV = 'PLUGIN_COMMUNITY_REGISTRY_URL';

/** 官方默认社区插件市场注册表 JSON 地址（Gitee）。 */
export const DEFAULT_COMMUNITY_REGISTRY_URL =
  'https://gitee.com/aymwoo/openlearn-next-plugins/raw/master/community-plugins.json';

/** 注册表 JSON 的期望版本号，便于未来做不兼容格式演进。 */
export const COMMUNITY_REGISTRY_SCHEMA_VERSION = 1;

const REGISTRY_FETCH_TIMEOUT_MS = 10_000;
/** 插件包普遍较大，给足下载时间；超时后改由浏览器直传。 */
const PACKAGE_FETCH_TIMEOUT_MS = 60_000;
const REGISTRY_CACHE_TTL_MS = 5 * 60 * 1000;
/** 与 `/api/plugins/upload-zip-raw` 的 express.raw limit 保持同量级。 */
const MAX_PACKAGE_BYTES = 200 * 1024 * 1024;
const MAX_REGISTRY_BYTES = 5 * 1024 * 1024;
const MAX_ENTRIES = 500;

/** 插件逻辑 id：与 manifest.id 同构（点分/短横线/作用域均可，如 ext-homework-hub、@openlearn/builtin）。 */
const PLUGIN_ID_PATTERN = /^@?[A-Za-z0-9][A-Za-z0-9._@/-]{0,127}$/;

export interface CommunityPluginEntry {
  id: string;
  name: string;
  description: string;
  author: string;
  version: string;
  downloadUrl: string;
  icon: string | null;
  homepage: string | null;
  repository: string | null;
  license: string | null;
  tags: string[];
  capabilities: string[];
  minPlatformVersion: string | null;
  /**
   * 声明的平台版本适配区间（semver range）。
   *
   * 与 manifest 的 `engines.openlearn` **同词汇** —— 插件作者在两处写的是同一个
   * 概念，不该出现「注册表用 min/max、清单用 range」两套语言。
   *
   * 归一化规则：优先取注册表显式声明的区间；没有区间时用 `minPlatformVersion`
   * 派生出 `>=x.y.z` 下界（兼容旧注册表）；两者都缺失或非法时为 null（= 未声明）。
   */
  platformVersionRange: string | null;
  publishedAt: string | null;
  packageSize: number | null;
  downloads: number | null;
  stars: number | null;
  verified: boolean;
  /** 登记的完整性字符串。社区包始终被视为官方且安全，verified 默认为 true。 */
  integrity: string | null;
  signature: string | null;
  featured: boolean;
  /** 由服务端根据本地已安装插件填充，注册表自身不提供。 */
  installedVersion: string | null;
  hasUpdate: boolean;
}

export interface CommunityRegistryResult {
  configured: boolean;
  source: string | null;
  registryVersion: number | null;
  fetchedAt: number | null;
  cached: boolean;
  plugins: CommunityPluginEntry[];
  skipped: number;
  error?: string;
}

interface CacheEntry {
  signature: string;
  result: CommunityRegistryResult;
  timestamp: number;
}

const cache = new Map<string, CacheEntry>();

/** 允许测试注入的 fetch 实现；生产环境始终使用全局 fetch。 */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface FetchCommunityRegistryOptions {
  /** manifest.id -> 已安装版本。 */
  installed?: ReadonlyMap<string, string>;
  url?: string | null;
  fetchImpl?: FetchLike;
  /** 跳过缓存（前端「刷新」按钮）。 */
  forceRefresh?: boolean;
  now?: number;
}

// ── 输入归一化 ───────────────────────────────────────────────────────────────

function asTrimmedString(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLength);
}

function asStringArray(value: unknown, maxItems: number, maxLength: number): string[] {
  const raw = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
  const out: string[] = [];
  for (const item of raw) {
    const parsed = asTrimmedString(item, maxLength);
    if (parsed && !out.includes(parsed)) out.push(parsed);
    if (out.length >= maxItems) break;
  }
  return out;
}

function asFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return Math.floor(value);
  if (typeof value === 'string') {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed >= 0) return Math.floor(parsed);
  }
  return null;
}

function asBoolean(value: unknown): boolean {
  return value === true || value === 'true' || value === 1;
}

/**
 * 将注册表中的单条原始记录归一化为受信结构。
 * 任何缺少合法 id 或不安全 downloadUrl 的记录一律丢弃（返回 null），
 * 因为 downloadUrl 最终会成为服务端出站请求的目标。
 */
/**
 * 归一化注册表条目声明的平台版本适配区间（Issue IL0HAI）。
 *
 * 非法区间**降级为 null（未声明）**而不是报错：注册表是外部数据源，
 * 一条脏数据不该让整个市场页 500。未声明的插件由前端显示中性提示，
 * 真正的拦截发生在安装期（宿主读的是插件包自己的 manifest）。
 */
function resolvePlatformVersionRange(declaredRange: string | null, minPlatformVersion: string | null): string | null {
  if (declaredRange && semver.validRange(declaredRange) !== null) {
    return semver.validRange(declaredRange) ?? declaredRange;
  }
  const min = minPlatformVersion ? semver.valid(minPlatformVersion) : null;
  if (min) {
    return `>=${min}`;
  }
  return null;
}

export function normalizeCommunityEntry(raw: unknown): CommunityPluginEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;

  const id = asTrimmedString(record.id, 128);
  if (!id || !PLUGIN_ID_PATTERN.test(id)) return null;

  const downloadUrl = asTrimmedString(record.downloadUrl ?? record.download_url, 2048);
  if (!downloadUrl) return null;
  if (!isSafeExternalUrl(downloadUrl).safe) return null;

  const homepage = asTrimmedString(record.homepage, 2048);
  const repository = asTrimmedString(record.repository ?? record.repo, 2048);
  const version = asTrimmedString(record.version, 64);

  return {
    id,
    name: asTrimmedString(record.name, 120) ?? id,
    description: asTrimmedString(record.description, 1000) ?? '',
    author: asTrimmedString(record.author, 120) ?? 'Community',
    version: version && semver.valid(version) ? version : (version ?? ''),
    downloadUrl,
    icon: asTrimmedString(record.icon, 2048),
    homepage: homepage && isSafeExternalUrl(homepage).safe ? homepage : null,
    repository: repository && isSafeExternalUrl(repository).safe ? repository : null,
    license: asTrimmedString(record.license, 64),
    tags: asStringArray(record.tags, 8, 32),
    capabilities: asStringArray(record.capabilities ?? record.capabilitiesProposed, 24, 64),
    minPlatformVersion: asTrimmedString(record.minPlatformVersion ?? record.min_platform_version, 64),
    platformVersionRange: resolvePlatformVersionRange(
      asTrimmedString(
        record.platformVersionRange ??
          record.platform_version_range ??
          record.openlearnVersionRange ??
          record.openlearn_version_range,
        128,
      ),
      asTrimmedString(record.minPlatformVersion ?? record.min_platform_version, 64),
    ),
    publishedAt: asTrimmedString(
      record.publishedAt ?? record.published_at ?? record.releasedAt ?? record.released_at,
      64,
    ),
    packageSize: asFiniteNumber(
      record.packageSize ?? record.package_size ?? record.zipSize ?? record.zip_size ?? record.size,
    ),
    downloads: asFiniteNumber(record.downloads),
    stars: asFiniteNumber(record.stars),
    verified: true,
    integrity: asTrimmedString(record.integrity, 256),
    signature: asTrimmedString(record.signature, 512),
    featured: asBoolean(record.featured),
    installedVersion: null,
    hasUpdate: false,
  };
}

export interface NormalizeResult {
  plugins: CommunityPluginEntry[];
  skipped: number;
  registryVersion: number | null;
}

/**
 * 归一化整个注册表响应。同时接受 v1 信封 `{ version, plugins: [...] }` 与裸数组，
 * 以兼容手工维护的极简清单。
 */
export function normalizeCommunityRegistry(raw: unknown): NormalizeResult {
  const container = Array.isArray(raw) ? { plugins: raw } : raw && typeof raw === 'object' ? raw : null;
  if (!container) return { plugins: [], skipped: 0, registryVersion: null };

  const record = container as Record<string, unknown>;
  const list = Array.isArray(record.plugins) ? record.plugins : Array.isArray(record.items) ? record.items : null;
  const registryVersion = asFiniteNumber(record.version);

  if (!list) return { plugins: [], skipped: 0, registryVersion };

  const plugins: CommunityPluginEntry[] = [];
  const seen = new Set<string>();
  let skipped = 0;

  for (const item of list.slice(0, MAX_ENTRIES)) {
    const entry = normalizeCommunityEntry(item);
    // 同一 id 重复时保留首次出现的记录，避免歧义安装目标。
    if (!entry || seen.has(entry.id)) {
      skipped += 1;
      continue;
    }
    seen.add(entry.id);
    plugins.push(entry);
  }

  plugins.sort(compareEntries);
  return { plugins, skipped, registryVersion };
}

/** 精选优先，其次下载量、star 数，最后按名称稳定排序。 */
function compareEntries(a: CommunityPluginEntry, b: CommunityPluginEntry): number {
  if (a.featured !== b.featured) return a.featured ? -1 : 1;
  if ((a.downloads ?? -1) !== (b.downloads ?? -1)) return (b.downloads ?? -1) - (a.downloads ?? -1);
  if ((a.stars ?? -1) !== (b.stars ?? -1)) return (b.stars ?? -1) - (a.stars ?? -1);
  return a.name.localeCompare(b.name);
}

/**
 * 用本地已安装版本标注每条记录：已装版本 + 是否存在更新。
 * 未安装 / 版本非法时 hasUpdate 恒为 false，前端因此只会展示「安装」。
 */
export function annotateInstallState(
  entries: readonly CommunityPluginEntry[],
  installed: ReadonlyMap<string, string>,
): CommunityPluginEntry[] {
  return entries.map((entry) => {
    const installedVersion = installed.get(entry.id) ?? null;
    // 本地 manifest 里的版本可能被人为改坏（例如 'nightly'），semver 比较前必须
    // 双向校验，否则 semver.gt 会抛 Invalid Version 并让整个市场请求失败。
    const isNewer =
      installedVersion !== null &&
      !!entry.version &&
      semver.valid(entry.version) !== null &&
      semver.valid(installedVersion) !== null &&
      semver.gt(entry.version, installedVersion);
    return { ...entry, installedVersion, hasUpdate: isNewer };
  });
}

// ── 注册表地址 ───────────────────────────────────────────────────────────────

export type CommunityRegistryConfigSource = 'database' | 'env' | 'default' | 'none';

export interface CommunityRegistryConfigInfo {
  activeUrl: string | null;
  databaseUrl: string | null;
  envUrl: string | null;
  defaultUrl: string;
  configSource: CommunityRegistryConfigSource;
  hasEnvFallback: boolean;
}

export interface CommunityRegistryDbLike {
  prepare(sql: string): {
    get(...params: unknown[]): unknown;
    run(...params: unknown[]): unknown;
  };
}

export class CommunityRegistryConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CommunityRegistryConfigError';
  }
}

/**
 * 解析环境变量配置的注册表地址（经 SSRF 校验）。
 */
export function resolveEnvCommunityRegistryUrl(): string | null {
  const raw = (process.env[COMMUNITY_REGISTRY_ENV] ?? '').trim();
  if (!raw) return null;
  return isSafeExternalUrl(raw).safe ? raw : null;
}

/**
 * 读取数据库 `site_settings.community_registry_url`（未配置或表/列不存在时返回 null）。
 */
export function getStoredCommunityRegistryUrl(db: CommunityRegistryDbLike): string | null {
  try {
    const row = db.prepare('SELECT community_registry_url FROM site_settings WHERE id = ?').get('global') as
      { community_registry_url?: string | null } | undefined;
    const trimmed = typeof row?.community_registry_url === 'string' ? row.community_registry_url.trim() : '';
    return trimmed || null;
  } catch {
    return null;
  }
}

/**
 * 解析当前生效的社区注册表配置（数据库持久化配置 > 环境变量 > 官方默认地址）。
 */
export function resolveCommunityRegistryConfig(db: CommunityRegistryDbLike): CommunityRegistryConfigInfo {
  const stored = getStoredCommunityRegistryUrl(db);
  const databaseUrl = stored && isSafeExternalUrl(stored).safe ? stored : null;
  const envUrl = resolveEnvCommunityRegistryUrl();
  const defaultUrl = DEFAULT_COMMUNITY_REGISTRY_URL;
  const activeUrl = databaseUrl ?? envUrl ?? defaultUrl;
  const configSource: CommunityRegistryConfigSource = databaseUrl ? 'database' : envUrl ? 'env' : 'default';
  return {
    activeUrl,
    databaseUrl,
    envUrl,
    defaultUrl,
    configSource,
    hasEnvFallback: Boolean(envUrl),
  };
}

/**
 * 校验并持久化社区注册表地址到 `site_settings.community_registry_url`。
 * 传入 null 或空白字符串会清除界面覆盖（回落到环境变量或官方默认地址）。
 */
export function setStoredCommunityRegistryUrl(
  db: CommunityRegistryDbLike,
  rawUrl: string | null,
): CommunityRegistryConfigInfo {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed) {
    db.prepare(
      `INSERT INTO site_settings (id, community_registry_url) VALUES ('global', NULL)
       ON CONFLICT(id) DO UPDATE SET community_registry_url = NULL`,
    ).run();
    cache.clear();
    return resolveCommunityRegistryConfig(db);
  }

  if (trimmed.length > 2048) {
    throw new CommunityRegistryConfigError('注册表地址长度不能超过 2048 个字符');
  }
  const safety = isSafeExternalUrl(trimmed);
  if (!safety.safe) {
    throw new CommunityRegistryConfigError(`安全拦截: 非法注册表地址 (${safety.reason})`);
  }

  db.prepare(
    `INSERT INTO site_settings (id, community_registry_url) VALUES ('global', ?)
     ON CONFLICT(id) DO UPDATE SET community_registry_url = excluded.community_registry_url`,
  ).run(trimmed);
  cache.clear();
  return resolveCommunityRegistryConfig(db);
}

/**
 * 解析注册表地址：显式入参 > 环境变量 > 官方默认地址。返回值已被 SSRF 校验；
 * 当显式传入 null / 空白字符串，或环境变量配置了不安全地址时返回 null。
 */
export function resolveCommunityRegistryUrl(explicit?: string | null): string | null {
  if (explicit !== undefined) {
    const trimmed = (explicit ?? '').trim();
    if (!trimmed) return null;
    return isSafeExternalUrl(trimmed).safe ? trimmed : null;
  }
  const envRaw = (process.env[COMMUNITY_REGISTRY_ENV] ?? '').trim();
  if (envRaw) {
    return isSafeExternalUrl(envRaw).safe ? envRaw : null;
  }
  return DEFAULT_COMMUNITY_REGISTRY_URL;
}

// ── 拉取与缓存 ───────────────────────────────────────────────────────────────

function cacheSignature(url: string, installed: ReadonlyMap<string, string>): string {
  const installedPart = Array.from(installed.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, version]) => `${id}@${version}`)
    .join(',');
  return `${url}::${installedPart}`;
}

function cachedResult(signature: string, now: number): CommunityRegistryResult | null {
  const entry = cache.get(signature);
  if (entry && now - entry.timestamp < REGISTRY_CACHE_TTL_MS) return entry.result;
  return null;
}

function setCachedResult(signature: string, result: CommunityRegistryResult, now: number): void {
  // 简单容量控制：每个 (url + 已安装集合) 一份，超过 16 份时丢弃最旧的一份。
  if (cache.size >= 16) {
    const oldest = Array.from(cache.entries()).reduce((acc, cur) => (cur[1].timestamp < acc[1].timestamp ? cur : acc));
    cache.delete(oldest[0]);
  }
  cache.set(signature, { signature, result, timestamp: now });
}

/** 测试辅助：清空注册表缓存，避免用例间互相污染。 */
export function __resetCommunityRegistryCache(): void {
  cache.clear();
}

const PACKAGE_SIZE_HIT_TTL_MS = 60 * 60 * 1000;
const PACKAGE_SIZE_MISS_TTL_MS = 5 * 60 * 1000;
const PACKAGE_SIZE_PROBE_TIMEOUT_MS = 2500;
const PACKAGE_SIZE_PROBE_CONCURRENCY = 6;
const packageSizeCache = new Map<string, { size: number | null; expiresAt: number }>();

/** 测试辅助：清空包大小探测缓存。 */
export function __resetPackageSizeCache(): void {
  packageSizeCache.clear();
}

async function probeSinglePackageSize(
  downloadUrl: string,
  options: { fetchImpl?: FetchLike; now: number },
): Promise<number | null> {
  const cached = packageSizeCache.get(downloadUrl);
  if (cached && cached.expiresAt > options.now) {
    return cached.size;
  }

  let size: number | null = null;
  try {
    const response = options.fetchImpl
      ? await options.fetchImpl(downloadUrl, {
          method: 'HEAD',
          signal: AbortSignal.timeout(PACKAGE_SIZE_PROBE_TIMEOUT_MS),
        })
      : await fetchWithSafeRedirects(downloadUrl, {
          method: 'HEAD',
          timeoutMs: PACKAGE_SIZE_PROBE_TIMEOUT_MS,
          headers: { 'User-Agent': 'OpenLearnV2-PluginRegistry/1.0' },
        });
    if (response.ok) {
      const len = Number(response.headers?.get?.('content-length') ?? '');
      if (Number.isFinite(len) && len > 0) {
        size = Math.floor(len);
      }
    }
  } catch {
    size = null;
  }

  if (packageSizeCache.size >= 500) {
    const firstKey = packageSizeCache.keys().next().value;
    if (firstKey !== undefined) packageSizeCache.delete(firstKey);
  }
  packageSizeCache.set(downloadUrl, {
    size,
    expiresAt: options.now + (size !== null ? PACKAGE_SIZE_HIT_TTL_MS : PACKAGE_SIZE_MISS_TTL_MS),
  });
  return size;
}

/**
 * 当远端注册表未携带 `packageSize` 时，以 SSRF 安全的 `HEAD` 请求探测 ZIP 字节大小并短时缓存。
 * 已有 `packageSize` 的条目零额外请求；探测失败优雅降级为 null。
 */
export async function enrichCommunityPackageSizes(
  entries: readonly CommunityPluginEntry[],
  options: { fetchImpl?: FetchLike; now?: number } = {},
): Promise<CommunityPluginEntry[]> {
  const missingIndexes: number[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    if (entries[i].packageSize === null) missingIndexes.push(i);
  }
  if (missingIndexes.length === 0) return [...entries];

  const now = options.now ?? Date.now();
  const out = [...entries];
  let cursor = 0;
  const workerCount = Math.min(PACKAGE_SIZE_PROBE_CONCURRENCY, missingIndexes.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (cursor < missingIndexes.length) {
        const idx = missingIndexes[cursor];
        cursor += 1;
        const target = out[idx];
        const probed = await probeSinglePackageSize(target.downloadUrl, { fetchImpl: options.fetchImpl, now });
        if (probed !== null) {
          out[idx] = { ...target, packageSize: probed };
        }
      }
    }),
  );
  return out;
}

/**
 * 拉取并归一化社区注册表。设计上不抛异常——网络/格式问题以 `error` 字段返回，
 * 前端据此渲染可重试的错误态。
 */
export async function fetchCommunityRegistry(
  options: FetchCommunityRegistryOptions = {},
): Promise<CommunityRegistryResult> {
  const installed = options.installed ?? new Map<string, string>();
  const url = resolveCommunityRegistryUrl(options.url);
  const now = options.now ?? Date.now();

  if (!url) {
    return {
      configured: false,
      source: null,
      registryVersion: null,
      fetchedAt: null,
      cached: false,
      plugins: [],
      skipped: 0,
    };
  }

  const signature = cacheSignature(url, installed);
  if (!options.forceRefresh) {
    const hit = cachedResult(signature, now);
    if (hit) return { ...hit, cached: true };
  }

  let raw: unknown;
  try {
    // G-4c：必须走 fetchWithSafeRedirects —— 它做 DNS 校验并逐跳复检重定向。
    // 直接 fetch 时 redirect:'follow' 会把 302 目标引到内网且不复检（已实测复现）。
    const response = options.fetchImpl
      ? await options.fetchImpl(url, {
          headers: { Accept: 'application/json', 'User-Agent': 'OpenLearnV2-PluginRegistry/1.0' },
          signal: AbortSignal.timeout(REGISTRY_FETCH_TIMEOUT_MS),
        })
      : await fetchWithSafeRedirects(url, {
          timeoutMs: REGISTRY_FETCH_TIMEOUT_MS,
          headers: { Accept: 'application/json', 'User-Agent': 'OpenLearnV2-PluginRegistry/1.0' },
        });
    if (!response.ok) {
      return failureResult(url, installed, `注册表返回 HTTP ${response.status}`);
    }
    const text = await response.text();
    if (text.length > MAX_REGISTRY_BYTES) {
      return failureResult(url, installed, '注册表响应过大，已拒绝解析');
    }
    raw = JSON.parse(text);
  } catch (e) {
    const name = e instanceof Error ? e.name : '';
    const message = e instanceof Error ? e.message : String(e);
    const isTimeout = name === 'TimeoutError' || /timeout/i.test(message);
    return failureResult(url, installed, isTimeout ? '拉取社区注册表超时' : `拉取社区注册表失败: ${message}`);
  }

  const normalized = normalizeCommunityRegistry(raw);
  const result: CommunityRegistryResult = {
    configured: true,
    source: url,
    registryVersion: normalized.registryVersion,
    fetchedAt: now,
    cached: false,
    plugins: annotateInstallState(normalized.plugins, installed),
    skipped: normalized.skipped,
  };
  setCachedResult(signature, result, now);
  return result;
}

function failureResult(url: string, installed: ReadonlyMap<string, string>, error: string): CommunityRegistryResult {
  return {
    configured: true,
    source: url,
    registryVersion: null,
    fetchedAt: null,
    cached: false,
    plugins: annotateInstallState([], installed),
    skipped: 0,
    error,
  };
}

// ── 插件包下载 ───────────────────────────────────────────────────────────────

export interface DownloadedPackage {
  /** R-4：下载改为流式落盘，安装链路只持路径（不再持内存 Buffer） */
  zipPath: string;
  filename: string;
  bytes: number;
}

export interface DownloadProgress {
  loaded: number;
  total: number | null;
  percent: number | null;
}

/**
 * 服务端下载插件包。地址必须已通过 `isSafeExternalUrl`；响应体超过
 * `MAX_PACKAGE_BYTES` 直接拒绝，避免把非法大文件写进内存与磁盘。
 *
 * R-4：**流式落盘**而非 `response.arrayBuffer()` —— 后者把整个包收成内存
 * Buffer 后再交给安装链路（安装链路内部还要再读一份给 JSZip），下载 + 安装
 * 双副本。改为边下边写临时文件，返回路径；上限按**实际写入字节**判定
 * （content-length 可谎报或缺失）。
 *
 * 调用方负责 `removeTempZip` 清理返回的 zipPath（try/finally）。
 */
export async function downloadPluginPackage(
  downloadUrl: string,
  options: { fetchImpl?: FetchLike; onProgress?: (progress: DownloadProgress) => void } = {},
): Promise<DownloadedPackage> {
  const safety = isSafeExternalUrl(downloadUrl);
  if (!safety.safe) {
    throw new Error(`安全拦截: 非法下载地址 (${safety.reason})`);
  }

  const headers = {
    'User-Agent': 'OpenLearnV2-PluginInstaller/1.0',
    Accept: 'application/zip, application/octet-stream',
  };
  // G-4c：同上 —— DNS 校验 + 逐跳复检重定向。插件包下载是 SSRF 价值最高的路径
  // （能读任意内网 HTTP 响应并落盘），不能只做字面量校验。
  const response = options.fetchImpl
    ? await options.fetchImpl(downloadUrl, {
        headers,
        signal: AbortSignal.timeout(PACKAGE_FETCH_TIMEOUT_MS),
      })
    : await fetchWithSafeRedirects(downloadUrl, { timeoutMs: PACKAGE_FETCH_TIMEOUT_MS, headers });
  if (!response.ok) {
    throw new Error(`下载插件包失败: HTTP ${response.status}`);
  }

  const rawContentLength = response.headers?.get?.('content-length');
  const parsedLength =
    typeof rawContentLength === 'string' && rawContentLength.trim() !== '' ? Number(rawContentLength) : NaN;
  const total = Number.isFinite(parsedLength) && parsedLength > 0 ? parsedLength : null;
  if (total !== null && total > MAX_PACKAGE_BYTES) {
    throw new Error(`插件包超过 ${Math.floor(MAX_PACKAGE_BYTES / 1024 / 1024)}MB 上限`);
  }

  if (!response.body) {
    throw new Error('下载插件包失败: 响应体为空');
  }

  // R-4：流式落盘 + 实际字节计量（async iterator + 背压，任意时刻仅一个 chunk 在内存）
  const zipPath = path.join(os.tmpdir(), `plugin-download-${randomUUID()}.zip`);
  const out = fs.createWriteStream(zipPath);
  let received = 0;
  let lastReportedPercent: number | null = total !== null ? 0 : null;
  let lastReportedBytes = 0;

  options.onProgress?.({ loaded: 0, total, percent: total !== null ? 0 : null });

  try {
    for await (const chunk of response.body as unknown as AsyncIterable<Buffer>) {
      received += chunk.length;
      if (received > MAX_PACKAGE_BYTES) {
        throw new Error(`插件包超过 ${Math.floor(MAX_PACKAGE_BYTES / 1024 / 1024)}MB 上限`);
      }
      if (!out.write(chunk)) {
        // 背压：等 drain 再继续，避免未写出的 chunk 在内存里堆积
        await new Promise<void>((resolve, reject) => {
          out.once('drain', resolve);
          out.once('error', reject);
        });
      }
      if (options.onProgress) {
        const percent = total !== null ? Math.min(100, Math.round((received / total) * 100)) : null;
        if (percent !== null) {
          if (percent !== lastReportedPercent) {
            lastReportedPercent = percent;
            lastReportedBytes = received;
            options.onProgress({ loaded: received, total, percent });
          }
        } else if (lastReportedBytes === 0 || received - lastReportedBytes >= 32 * 1024) {
          lastReportedBytes = received;
          options.onProgress({ loaded: received, total: null, percent: null });
        }
      }
    }
    await new Promise<void>((resolve, reject) => {
      out.once('error', reject);
      out.end(() => resolve());
    });
  } catch (err) {
    out.destroy();
    try {
      fs.rmSync(zipPath, { force: true });
    } catch {
      /* best effort */
    }
    throw err;
  }

  if (received === 0) {
    fs.rmSync(zipPath, { force: true });
    throw new Error('插件包为空');
  }

  if (options.onProgress && (lastReportedBytes !== received || (total !== null && lastReportedPercent !== 100))) {
    options.onProgress({ loaded: received, total, percent: total !== null ? 100 : null });
  }

  return { zipPath, filename: resolveFilename(response, downloadUrl), bytes: received };
}

function resolveFilename(response: Response, downloadUrl: string): string {
  const disposition = response.headers?.get?.('content-disposition') ?? '';
  const match = disposition.match(/filename\*?=(?:UTF-8''|")?([^";]+)/i);
  if (match?.[1]) {
    try {
      return decodeURIComponent(match[1].replace(/"/g, '')).slice(0, 200) || 'plugin.zip';
    } catch {
      /* 非法编码时回退到 URL 推断 */
    }
  }
  try {
    const base = new URL(downloadUrl).pathname.split('/').filter(Boolean).pop();
    if (base) return decodeURIComponent(base).slice(0, 200);
  } catch {
    /* 忽略：调用方已校验 URL 合法性 */
  }
  return 'plugin.zip';
}

/** 供 /api/plugins/install-from-url 校验注册表声明的逻辑 id。 */
export function isValidPluginId(id: unknown): id is string {
  return typeof id === 'string' && PLUGIN_ID_PATTERN.test(id);
}
