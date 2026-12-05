/**
 * AdminCoursewarePolicyPanel — 「课件策略」管理页（迁移 086）。
 *
 * 课件策略是课件行的元数据，只有管理员能改：
 * - 自动提交默认关闭；课件 HTML 的显式声明优先于这里的开关（HTML 可以自行打开）。
 * - 网络范围默认 self；改成 https 才会在课件 CSP 的 connect-src 里放行外网。
 * 存量课件升级后一律落到收紧默认值，需要恢复旧行为请用
 * `node scripts/backfill-courseware-policies.mjs --apply --auto-submit on --network https`。
 */
import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { AlertTriangle, BookOpen, Check, Loader2, RefreshCw, Search, X } from 'lucide-react';
import { listFromEnvelope } from '../../utils/listEnvelope';

type Lang = 'zh' | 'en';
type AutoSubmit = 'on' | 'off';
type Network = 'self' | 'https';

interface CoursewareRow {
  id: string;
  uuid: string;
  name: string;
  type?: string;
  created_at?: number | string | null;
  original_name?: string | null;
  uploader_name?: string | null;
  auto_submit_policy?: string;
  network_policy?: string;
}

interface PolicyDraft {
  autoSubmit: AutoSubmit;
  network: Network;
}

interface CoursewareListMeta {
  total: number;
  limit: number;
  hasMore: boolean;
}

export type CoursewarePolicyFilter = 'all' | 'autoSubmitOn' | 'networkHttps' | 'nonDefault';

export function filterCoursewareRows(
  rows: CoursewareRow[],
  query: string,
  filter: CoursewarePolicyFilter,
): CoursewareRow[] {
  const keyword = query.trim().toLowerCase();
  return rows.filter((row) => {
    if (keyword) {
      const searchable = [row.name, row.id, row.uuid].join('\n').toLowerCase();
      if (!searchable.includes(keyword)) return false;
    }
    // 始终按已保存策略筛选，避免管理员在筛选状态下修改草稿后整行突然消失。
    const autoSubmit = toAutoSubmit(row.auto_submit_policy);
    const network = toNetwork(row.network_policy);
    if (filter === 'autoSubmitOn' && autoSubmit !== 'on') return false;
    if (filter === 'networkHttps' && network !== 'https') return false;
    if (filter === 'nonDefault' && autoSubmit !== 'on' && network !== 'https') return false;
    return true;
  });
}

function toAutoSubmit(value: unknown): AutoSubmit {
  return String(value ?? '').toLowerCase() === 'on' ? 'on' : 'off';
}

function toNetwork(value: unknown): Network {
  return String(value ?? '').toLowerCase() === 'https' ? 'https' : 'self';
}

/** 辨认信息的统一占位符：缺失或非法时显示，避免把空串或 id 当成姓名/时间。 */
export const COURSEWARE_META_PLACEHOLDER = '-';

/** `courseware.created_at` 是毫秒时间戳，按当前语言格式化成本地可读时间；缺失或非法显示占位符。 */
export function formatCoursewareCreatedAt(value: unknown, lang: Lang = 'zh'): string {
  const ms = typeof value === 'string' ? Number(value) : value;
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return COURSEWARE_META_PLACEHOLDER;
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return COURSEWARE_META_PLACEHOLDER;
  return date.toLocaleString(lang === 'zh' ? 'zh-CN' : 'en-US', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** 上传者只认 `uploader_name`：缺失时显示占位符，不拿 `uploader_id` 冒充姓名。 */
export function coursewareUploaderLabel(row: CoursewareRow): string {
  const name = typeof row.uploader_name === 'string' ? row.uploader_name.trim() : '';
  return name || COURSEWARE_META_PLACEHOLDER;
}

/** 原始文件名与课件名相同则不重复展示，仅在两者有差异时返回。 */
export function coursewareOriginalName(row: CoursewareRow): string | null {
  const original = typeof row.original_name === 'string' ? row.original_name.trim() : '';
  return original && original !== row.name ? original : null;
}

export function AdminCoursewarePolicyPanel({ lang }: { lang: Lang }) {
  const zh = lang === 'zh';
  const [rows, setRows] = useState<CoursewareRow[]>([]);
  const [listMeta, setListMeta] = useState<CoursewareListMeta | null>(null);
  const [drafts, setDrafts] = useState<Record<string, PolicyDraft>>({});
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [policyFilter, setPolicyFilter] = useState<CoursewarePolicyFilter>('all');
  const [resultAnnouncement, setResultAnnouncement] = useState('');
  const searchId = useId();
  const filterId = useId();
  const resultCountId = useId();
  const resultListId = useId();
  const filteredRows = useMemo(() => filterCoursewareRows(rows, query, policyFilter), [rows, query, policyFilter]);
  const hasFilters = query.trim() !== '' || policyFilter !== 'all';
  // 新服务端返回精确 hasMore；旧服务端没有元数据时，达到 500 只能保守提示「可能不完整」。
  const listMayBeTruncated = listMeta?.hasMore ?? rows.length >= 500;
  const totalCount = listMeta?.total ?? rows.length;
  const truncationText = listMeta?.hasMore
    ? zh
      ? `课件库共 ${listMeta.total} 条，当前仅加载最近 ${rows.length} 条；搜索和策略筛选也只覆盖这 ${rows.length} 条。`
      : `${listMeta.total} courseware items in total; only the latest ${rows.length} are loaded, and search/filters cover only those.`
    : zh
      ? `当前已加载 ${rows.length} 条（达到列表上限），较早课件可能未加载；搜索和策略筛选仅覆盖已加载内容。`
      : `Loaded ${rows.length} items (the list limit); older courseware may be missing. Search and filters cover loaded items only.`;

  const clearFilters = () => {
    setQuery('');
    setPolicyFilter('all');
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/courseware?include=total');
      const body = res.ok ? await res.json() : null;
      if (!res.ok) throw new Error(zh ? '课件列表加载失败' : 'Failed to load courseware');
      const list = listFromEnvelope<CoursewareRow>(body);
      setRows(list);
      setListMeta(
        body && !Array.isArray(body) && Number.isFinite(Number(body.total))
          ? {
              total: Number(body.total),
              limit: Number(body.limit ?? 500),
              hasMore: body.hasMore === true,
            }
          : null,
      );
      setDrafts(
        Object.fromEntries(
          list.map((row) => [
            row.id,
            {
              autoSubmit: toAutoSubmit(row.auto_submit_policy),
              network: toNetwork(row.network_policy),
            },
          ]),
        ),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [zh]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (loading) return;
    const timer = window.setTimeout(() => {
      setResultAnnouncement(
        hasFilters
          ? zh
            ? `筛选结果 ${filteredRows.length} 个课件，共已加载 ${rows.length} 个`
            : `${filteredRows.length} matching courseware items, ${rows.length} loaded in total`
          : '',
      );
    }, 300);
    return () => window.clearTimeout(timer);
  }, [filteredRows.length, rows.length, loading, zh, hasFilters]);

  const save = async (row: CoursewareRow) => {
    const draft = drafts[row.id];
    if (!draft) return;
    setSavingId(row.id);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/courseware/${encodeURIComponent(row.id)}/policy`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoSubmit: draft.autoSubmit, network: draft.network }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(body?.error || (zh ? '保存失败' : 'Failed to save'));
      }
      setRows((prev) =>
        prev.map((item) =>
          item.id === row.id ? { ...item, auto_submit_policy: draft.autoSubmit, network_policy: draft.network } : item,
        ),
      );
      setNotice(zh ? `已保存：${row.name}` : `Saved: ${row.name}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSavingId(null);
    }
  };

  return (
    <section className="bg-white border border-gray-200 rounded-xl shadow-sm">
      <div className="px-5 py-4 border-b border-gray-100 flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BookOpen size={16} className="text-indigo-600 mt-0.5" />
          <div>
            <h3 className="text-sm font-bold text-gray-800">{zh ? '课件策略' : 'Courseware Policy'}</h3>
            <p className="text-xs text-gray-500 mt-0.5 leading-relaxed">
              {zh
                ? '自动提交默认关闭（课件 HTML 的显式声明优先）；网络范围默认 self，只有改成 https 才允许课件连接外网。两者都只改元数据，不影响课件文件本身。'
                : 'Auto-submit is off by default (an explicit HTML declaration wins); network scope defaults to self and only https allows external requests. Both are metadata only.'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading || savingId !== null}
          className="px-3 py-2 text-xs font-semibold border border-gray-200 rounded-lg hover:bg-gray-50 disabled:opacity-60 cursor-pointer flex items-center gap-1.5"
        >
          {loading ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
          {zh ? '刷新' : 'Refresh'}
        </button>
      </div>

      <div className="p-5 space-y-4 text-left">
        {error && (
          <p role="alert" className="text-xs text-rose-600 flex items-center gap-1.5">
            <AlertTriangle size={12} /> {error}
          </p>
        )}
        {notice && !error && (
          <p role="status" className="text-xs text-emerald-700">
            {notice}
          </p>
        )}

        {!loading && rows.length > 0 && (
          <search className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(15rem,0.8fr)]">
              <div className="text-xs font-semibold text-gray-600 space-y-1">
                <label htmlFor={searchId}>{zh ? '搜索课件' : 'Search courseware'}</label>
                <span className="relative block">
                  <Search
                    size={13}
                    aria-hidden="true"
                    className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400"
                  />
                  <input
                    id={searchId}
                    type="search"
                    name="coursewareQuery"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder={zh ? '按名称、id 或 uuid 搜索' : 'Search by name, id, or uuid'}
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    aria-controls={resultListId}
                    aria-describedby={resultCountId}
                    className="w-full rounded-lg border border-gray-200 bg-white py-1.5 pl-8 pr-8 text-xs font-normal text-gray-800 placeholder:text-gray-400 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery('')}
                      aria-label={zh ? '清除搜索关键词' : 'Clear search query'}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600 cursor-pointer"
                    >
                      <X size={12} aria-hidden="true" />
                    </button>
                  )}
                </span>
              </div>

              <label htmlFor={filterId} className="text-xs font-semibold text-gray-600 space-y-1">
                <span>{zh ? '策略筛选' : 'Policy filter'}</span>
                <select
                  id={filterId}
                  name="policyFilter"
                  value={policyFilter}
                  onChange={(event) => setPolicyFilter(event.target.value as CoursewarePolicyFilter)}
                  aria-controls={resultListId}
                  aria-describedby={resultCountId}
                  className="w-full rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-xs font-normal text-gray-800 cursor-pointer focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                >
                  <option value="all">{zh ? '全部课件' : 'All courseware'}</option>
                  <option value="autoSubmitOn">{zh ? '仅看自动提交开启' : 'Auto-submit on'}</option>
                  <option value="networkHttps">{zh ? '仅看允许 https 外网' : 'External https allowed'}</option>
                  <option value="nonDefault">{zh ? '仅看非默认策略' : 'Non-default policy'}</option>
                </select>
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <p id={resultCountId} className="text-xs text-gray-500" aria-live="off">
                {zh
                  ? `当前显示 ${filteredRows.length} / 已加载 ${rows.length} 条${
                      listMeta?.hasMore ? `（课件库共 ${totalCount} 条）` : ''
                    }`
                  : `Showing ${filteredRows.length} of ${rows.length} loaded${
                      listMeta?.hasMore ? ` (${totalCount} total)` : ''
                    }`}
              </p>
              {hasFilters && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 cursor-pointer"
                >
                  {zh ? '清除筛选' : 'Clear filters'}
                </button>
              )}
            </div>
            <p role="status" aria-live="polite" className="sr-only">
              {resultAnnouncement}
            </p>
            {listMayBeTruncated && (
              <p
                role="status"
                data-testid="courseware-list-truncation-warning"
                className="flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800"
              >
                <AlertTriangle size={13} aria-hidden="true" className="mt-0.5 shrink-0" />
                <span>{truncationText}</span>
              </p>
            )}
          </search>
        )}

        {loading ? (
          <p className="text-xs text-gray-400 flex items-center gap-1.5">
            <Loader2 size={12} className="animate-spin" /> {zh ? '加载中...' : 'Loading...'}
          </p>
        ) : rows.length === 0 ? (
          <p className="text-xs text-gray-400">{zh ? '暂无已登记的课件。' : 'No registered courseware yet.'}</p>
        ) : filteredRows.length === 0 ? (
          <div
            id={resultListId}
            className="rounded-lg border border-dashed border-gray-200 px-4 py-8 text-center space-y-3"
          >
            <div className="space-y-2">
              <p className="text-xs text-gray-500">
                {zh
                  ? '没有匹配的课件。请检查关键词或调整策略筛选。'
                  : 'No matching courseware. Try a different keyword or policy filter.'}
              </p>
              {listMayBeTruncated && <p className="text-xs leading-relaxed text-amber-800">{truncationText}</p>}
            </div>
            <button
              type="button"
              onClick={clearFilters}
              className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 cursor-pointer"
            >
              {zh ? '清除搜索与筛选' : 'Clear search and filters'}
            </button>
          </div>
        ) : (
          <ul id={resultListId} className="space-y-3">
            {filteredRows.map((row) => {
              const draft = drafts[row.id] ?? { autoSubmit: 'off' as AutoSubmit, network: 'self' as Network };
              const dirty =
                draft.autoSubmit !== toAutoSubmit(row.auto_submit_policy) ||
                draft.network !== toNetwork(row.network_policy);
              const saving = savingId === row.id;
              const uploader = coursewareUploaderLabel(row);
              const createdAt = formatCoursewareCreatedAt(row.created_at, lang);
              const originalName = coursewareOriginalName(row);
              return (
                <li key={row.id} className="border border-gray-100 rounded-lg p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-gray-800 truncate">{row.name}</p>
                      <p className="text-xs text-gray-400 truncate">
                        {row.id}
                        {row.type ? ` · ${row.type}` : ''}
                      </p>
                      <dl className="mt-1 grid grid-cols-[minmax(0,1fr)] gap-x-4 gap-y-1 text-xs text-gray-500 sm:grid-cols-[repeat(2,minmax(0,1fr))]">
                        <div className="flex min-w-0 items-baseline gap-1.5">
                          <dt className="shrink-0 text-gray-400">{zh ? '上传者' : 'Uploaded by'}</dt>
                          <dd className="min-w-0 truncate text-gray-600">{uploader}</dd>
                        </div>
                        <div className="flex min-w-0 items-baseline gap-1.5">
                          <dt className="shrink-0 text-gray-400">{zh ? '创建时间' : 'Created'}</dt>
                          <dd className="min-w-0 truncate text-gray-600">{createdAt}</dd>
                        </div>
                        <div className="flex min-w-0 items-baseline gap-1.5">
                          <dt className="shrink-0 text-gray-400">uuid</dt>
                          <dd className="min-w-0 truncate font-mono text-gray-600" title={row.uuid}>
                            {row.uuid}
                          </dd>
                        </div>
                        {originalName && (
                          <div className="flex min-w-0 items-baseline gap-1.5">
                            <dt className="shrink-0 text-gray-400">{zh ? '原始文件名' : 'Original file'}</dt>
                            <dd className="min-w-0 truncate text-gray-600" title={originalName}>
                              {originalName}
                            </dd>
                          </div>
                        )}
                      </dl>
                    </div>
                    <button
                      type="button"
                      onClick={() => void save(row)}
                      disabled={saving || !dirty}
                      className="shrink-0 px-3 py-1.5 text-xs font-semibold rounded-lg text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex items-center gap-1.5"
                    >
                      {saving ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                      {zh ? '保存' : 'Save'}
                    </button>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="text-xs font-semibold text-gray-600 space-y-1">
                      <span>{zh ? '自动提交' : 'Auto-submit'}</span>
                      <select
                        value={draft.autoSubmit}
                        onChange={(e) =>
                          setDrafts((prev) => ({
                            ...prev,
                            [row.id]: { ...draft, autoSubmit: e.target.value as AutoSubmit },
                          }))
                        }
                        disabled={saving}
                        className="w-full px-2 py-1.5 text-xs border border-gray-200 rounded-lg bg-white cursor-pointer"
                      >
                        <option value="off">{zh ? '关闭（推荐）' : 'Off (recommended)'}</option>
                        <option value="on">{zh ? '开启' : 'On'}</option>
                      </select>
                    </label>

                    <label className="text-xs font-semibold text-gray-600 space-y-1">
                      <span>{zh ? '网络范围' : 'Network scope'}</span>
                      <select
                        value={draft.network}
                        onChange={(e) =>
                          setDrafts((prev) => ({
                            ...prev,
                            [row.id]: { ...draft, network: e.target.value as Network },
                          }))
                        }
                        disabled={saving}
                        className="w-full px-2 py-1.5 text-xs border border-gray-200 rounded-lg bg-white cursor-pointer"
                      >
                        <option value="self">{zh ? "仅同源（'self'）" : "Same origin ('self')"}</option>
                        <option value="https">{zh ? '允许 https 外网' : 'Allow external https'}</option>
                      </select>
                    </label>
                  </div>

                  {row.auto_submit_policy === 'on' && (
                    <p className="text-xs text-amber-700 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2">
                      {zh
                        ? '该课件允许自动提交：宿主会在检测到成绩时替学生提交。仅对信任的课件开启。'
                        : 'Auto-submit is enabled: the host may submit on behalf of students when it detects a score. Enable only for trusted courseware.'}
                    </p>
                  )}
                  {draft.network === 'https' && (
                    <p className="text-xs text-rose-700 bg-rose-50 border border-rose-100 rounded-lg px-3 py-2">
                      {zh
                        ? '该课件的 CSP 会放行 https 外网请求，学生作答数据可能离开本平台。'
                        : 'This courseware CSP allows external https requests; student data may leave the platform.'}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        <p className="text-xs text-gray-400 leading-relaxed border-t border-gray-100 pt-3">
          {zh
            ? '存量课件升级后为「关闭 + 仅同源」。如需保持升级前的行为，运行 node scripts/backfill-courseware-policies.mjs --apply --auto-submit on --network https（脚本默认 dry-run）。'
            : 'Existing courseware is set to off + self after the upgrade. To keep the old behavior, run node scripts/backfill-courseware-policies.mjs --apply --auto-submit on --network https (dry-run by default).'}
        </p>
      </div>
    </section>
  );
}
