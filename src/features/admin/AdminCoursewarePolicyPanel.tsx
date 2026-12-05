/**
 * AdminCoursewarePolicyPanel — 「课件策略」管理页（迁移 086）。
 *
 * 课件策略是课件行的元数据，只有管理员能改：
 * - 自动提交默认关闭；课件 HTML 的显式声明优先于这里的开关（HTML 可以自行打开）。
 * - 网络范围默认 self；改成 https 才会在课件 CSP 的 connect-src 里放行外网。
 * 存量课件升级后一律落到收紧默认值，需要恢复旧行为请用
 * `node scripts/backfill-courseware-policies.mjs --apply --auto-submit on --network https`。
 */
import React, { useCallback, useEffect, useId, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { listFromEnvelope } from '../../utils/listEnvelope';

type Lang = 'zh' | 'en';
type AutoSubmit = 'on' | 'off';
type Network = 'self' | 'https';

interface CoursewareUsage {
  lessonCount: number;
  classCount: number;
  attemptCount: number;
  lastAttemptAt: number | null;
  cleanable: boolean;
  lessonRefs?: Array<{ lessonId: string; lessonTitle: string | null; classNames: string[] }>;
}

interface CoursewareDuplicateInfo {
  groupKey: string;
  basis: 'hash' | 'name_size';
  hashConflict: boolean;
}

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
  usage?: CoursewareUsage;
  duplicate?: CoursewareDuplicateInfo;
}

interface PolicyDraft {
  autoSubmit: AutoSubmit;
  network: Network;
}

interface CoursewareListMeta {
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

export type CoursewarePolicyFilter = 'all' | 'autoSubmitOn' | 'networkHttps' | 'nonDefault' | 'duplicatesOnly';

/** P3-c：批量动作与后端 `courseware.batch_update_policy` 的 action 一一对应。 */
export type CoursewarePolicyBatchAction = 'auto-submit-off' | 'network-self' | 'tighten' | 'network-https';

const BATCH_ACTIONS: Array<{ action: CoursewarePolicyBatchAction; zh: string; en: string }> = [
  { action: 'auto-submit-off', zh: '关闭自动提交', en: 'Auto-submit off' },
  { action: 'network-self', zh: '网络仅同源', en: 'Same-origin only' },
  { action: 'tighten', zh: '一键收紧', en: 'Tighten all' },
  { action: 'network-https', zh: '放开 https', en: 'Allow https' },
];

/** 管理页单页条数：搜索、策略筛选与分页全部下沉到服务端，前端不再一次性渲染全部行。 */
export const COURSEWARE_PAGE_SIZE = 50;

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
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [policyFilter, setPolicyFilter] = useState<CoursewarePolicyFilter>('all');
  const [offset, setOffset] = useState(0);
  // P3-b：疑似重复汇总（只做建议，不自动合并）
  const [duplicateSummary, setDuplicateSummary] = useState<{ totalGroups: number; totalRows: number } | null>(null);
  // P3-c：本页多选与批量策略操作
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchAction, setBatchAction] = useState<CoursewarePolicyBatchAction | null>(null);
  const [resultAnnouncement, setResultAnnouncement] = useState('');
  const searchId = useId();
  const filterId = useId();
  const resultCountId = useId();
  const resultListId = useId();
  const hasFilters = debouncedQuery.trim() !== '' || policyFilter !== 'all';
  // 旧服务端会忽略分页参数、仍返回 500 条裸数组：此时没有元数据，只能保守提示「可能不完整」。
  const listMayBeTruncated = listMeta === null && rows.length >= 500;
  const totalCount = listMeta?.total ?? rows.length;
  const pageSize = listMeta?.limit ?? COURSEWARE_PAGE_SIZE;
  const pageCount = listMeta ? Math.max(1, Math.ceil(totalCount / pageSize)) : 1;
  const currentPage = Math.floor(offset / pageSize) + 1;
  const pageStart = listMeta && totalCount > 0 ? offset + 1 : 0;
  const pageEnd = listMeta ? offset + rows.length : rows.length;
  const truncationText = zh
    ? `当前服务未返回分页元数据，只加载了 ${rows.length} 条；更早的课件可能无法在这里访问。`
    : `The server returned no pagination metadata; only ${rows.length} items are loaded and older courseware may be unreachable here.`;

  // 关键词去抖：避免每次按键都请求服务端；关键词变化后回到第一页。
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query);
      setOffset(0);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  const clearFilters = () => {
    setQuery('');
    setDebouncedQuery('');
    setPolicyFilter('all');
    setOffset(0);
  };

  /** 疑似重复汇总只在首屏/回到第一页时拉取，翻页不重复全表扫描。 */
  const loadDuplicateSummary = useCallback(async () => {
    try {
      const res = await fetch('/api/courseware/duplicates');
      if (!res.ok) return;
      const body = (await res.json()) as { totalGroups?: number; totalRows?: number };
      setDuplicateSummary({
        totalGroups: Number(body.totalGroups ?? 0),
        totalRows: Number(body.totalRows ?? 0),
      });
    } catch {
      // 汇总失败不影响主列表
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        include: 'usage',
        limit: String(COURSEWARE_PAGE_SIZE),
        offset: String(offset),
      });
      const keyword = debouncedQuery.trim();
      if (keyword) params.set('query', keyword);
      // P3-b：疑似重复是独立维度，与策略筛选互斥（由同一个下拉表达）。
      if (policyFilter === 'duplicatesOnly') params.set('duplicatesOnly', 'true');
      else if (policyFilter !== 'all') params.set('policyFilter', policyFilter);
      if (offset === 0) void loadDuplicateSummary();
      const res = await fetch(`/api/courseware?${params.toString()}`);
      const body = res.ok ? await res.json() : null;
      if (!res.ok) throw new Error(zh ? '课件列表加载失败' : 'Failed to load courseware');
      const list = listFromEnvelope<CoursewareRow>(body);
      setRows(list);
      setListMeta(
        body && !Array.isArray(body) && Number.isFinite(Number(body.total))
          ? {
              total: Number(body.total),
              limit: Number(body.limit ?? COURSEWARE_PAGE_SIZE),
              offset: Number(body.offset ?? offset),
              hasMore: body.hasMore === true,
            }
          : null,
      );
      // 只补齐尚未见过的行：翻页时不覆盖其他页上未保存的草稿。
      setDrafts((prev) => {
        const next = { ...prev };
        for (const row of list) {
          if (!next[row.id]) {
            next[row.id] = {
              autoSubmit: toAutoSubmit(row.auto_submit_policy),
              network: toNetwork(row.network_policy),
            };
          }
        }
        return next;
      });
      // 选中态只保留本页仍可见的行：翻页/筛选后不允许出现「选了看不见的课件」。
      setSelectedIds((prev) => {
        if (prev.size === 0) return prev;
        const visible = new Set(list.map((row) => row.id));
        const next = new Set([...prev].filter((id) => visible.has(id)));
        return next.size === prev.size ? prev : next;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [debouncedQuery, policyFilter, offset, zh, loadDuplicateSummary]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (loading) return;
    const timer = window.setTimeout(() => {
      setResultAnnouncement(
        zh
          ? `共 ${totalCount} 个课件，当前显示第 ${pageStart}-${pageEnd} 条`
          : `${totalCount} courseware items, showing ${pageStart}-${pageEnd}`,
      );
    }, 300);
    return () => window.clearTimeout(timer);
  }, [loading, totalCount, pageStart, pageEnd, zh]);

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

  const remove = async (row: CoursewareRow) => {
    const usage = row.usage;
    if (usage && !usage.cleanable) return; // 后端会硬拦截，前端不提供入口
    const confirmed = window.confirm(
      zh
        ? `确认删除「${row.name}」？\n\n将同时删除课件记录与 storage/courseware/${row.uuid} 目录，且不可恢复。该课件当前无课节引用、无真实作答。`
        : `Delete "${row.name}"?\n\nThis removes the courseware row and storage/courseware/${row.uuid} recursively. It cannot be undone. This item has no lesson references and no real attempts.`,
    );
    if (!confirmed) return;
    setDeletingId(row.id);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/courseware/${encodeURIComponent(row.id)}`, { method: 'DELETE' });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(body?.error || (zh ? '删除失败' : 'Failed to delete'));
      }
      setNotice(zh ? `已删除：${row.name}` : `Deleted: ${row.name}`);
      // 删除后总数与当前页都可能变化，重新拉取；若当前页已空则退回上一页。
      if (rows.length === 1 && offset > 0) {
        setOffset(Math.max(0, offset - COURSEWARE_PAGE_SIZE));
      } else {
        await load();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setDeletingId(null);
    }
  };

  const toggleSelected = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllVisible = () => setSelectedIds(new Set(rows.map((row) => row.id)));
  const clearSelection = () => setSelectedIds(new Set());

  /**
   * 批量策略写入：服务端全有或全无；成功后清空选中并重拉当前页（以服务端值为准）。
   * 「放开 https」在前端再确认一次，服务端另有 confirmEscalation 硬约束。
   */
  const runBatch = async (action: CoursewarePolicyBatchAction) => {
    const ids = [...selectedIds];
    if (ids.length === 0 || batchAction) return;
    if (action === 'network-https') {
      const confirmed = window.confirm(
        zh
          ? `确认对选中的 ${ids.length} 个课件放开 https？\n\n这些课件的 CSP 将放行外部 https 请求，学生作答数据可能离开本平台。`
          : `Allow external https for ${ids.length} selected courseware item(s)?\n\nTheir CSP will accept external https requests; student data may leave this platform.`,
      );
      if (!confirmed) return;
    }
    setBatchAction(action);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/courseware/policies/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ids,
          action,
          ...(action === 'network-https' ? { confirmEscalation: true } : {}),
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        const missing = Array.isArray(body?.missing) ? `（缺失：${body.missing.join(', ')}）` : '';
        throw new Error(`${body?.error || (zh ? '批量更新失败' : 'Batch update failed')}${missing}`);
      }
      const updated = Number(body?.data?.updatedIds?.length ?? 0);
      const unchanged = Number(body?.data?.unchangedIds?.length ?? 0);
      setNotice(
        zh
          ? `已更新 ${updated} 个课件（${unchanged} 个已是目标值）`
          : `Updated ${updated} item(s) (${unchanged} already at target)`,
      );
      clearSelection();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBatchAction(null);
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

        {!loading && (rows.length > 0 || hasFilters) && (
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
                  onChange={(event) => {
                    setPolicyFilter(event.target.value as CoursewarePolicyFilter);
                    setOffset(0);
                  }}
                  aria-controls={resultListId}
                  aria-describedby={resultCountId}
                  className="w-full rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-xs font-normal text-gray-800 cursor-pointer focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                >
                  <option value="all">{zh ? '全部课件' : 'All courseware'}</option>
                  <option value="autoSubmitOn">{zh ? '仅看自动提交开启' : 'Auto-submit on'}</option>
                  <option value="networkHttps">{zh ? '仅看允许 https 外网' : 'External https allowed'}</option>
                  <option value="nonDefault">{zh ? '仅看非默认策略' : 'Non-default policy'}</option>
                  <option value="duplicatesOnly">{zh ? '仅看疑似重复' : 'Possible duplicates'}</option>
                </select>
              </label>
            </div>

            {duplicateSummary && duplicateSummary.totalGroups > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                <span>
                  {zh
                    ? `疑似重复 ${duplicateSummary.totalGroups} 组 / ${duplicateSummary.totalRows} 个课件（只做建议，不自动合并）`
                    : `${duplicateSummary.totalGroups} possible duplicate group(s) / ${duplicateSummary.totalRows} items (suggestions only, never auto-merged)`}
                </span>
                {policyFilter !== 'duplicatesOnly' ? (
                  <button
                    type="button"
                    onClick={() => {
                      setPolicyFilter('duplicatesOnly');
                      setOffset(0);
                    }}
                    className="font-semibold text-amber-900 underline cursor-pointer"
                  >
                    {zh ? '仅看疑似重复' : 'Show duplicates'}
                  </button>
                ) : (
                  <span>
                    {zh
                      ? '清理前请确认引用，本页不提供合并'
                      : 'Check references before cleanup; merging is not offered here'}
                  </span>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <p id={resultCountId} className="text-xs text-gray-500" aria-live="off">
                {listMeta
                  ? zh
                    ? `共 ${totalCount} 条${rows.length > 0 ? `，当前第 ${pageStart}-${pageEnd} 条` : ''}${
                        pageCount > 1 ? `，第 ${currentPage}/${pageCount} 页` : ''
                      }`
                    : `${totalCount} total${rows.length > 0 ? `, showing ${pageStart}-${pageEnd}` : ''}${
                        pageCount > 1 ? `, page ${currentPage}/${pageCount}` : ''
                      }`
                  : zh
                    ? `已加载 ${rows.length} 条（服务端未返回分页信息）`
                    : `Loaded ${rows.length} items (server returned no pagination metadata)`}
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

        {selectedIds.size > 0 && (
          <div
            data-testid="courseware-batch-toolbar"
            role="group"
            aria-label={zh ? '批量策略操作' : 'Batch policy actions'}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs text-indigo-900"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">
                {zh ? `已选 ${selectedIds.size} 项` : `${selectedIds.size} selected`}
              </span>
              <button
                type="button"
                onClick={selectAllVisible}
                disabled={rows.length === 0 || selectedIds.size === rows.length}
                className="underline cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {zh ? '选择本页全部' : 'Select page'}
              </button>
              <button type="button" onClick={clearSelection} className="underline cursor-pointer">
                {zh ? '清除选择' : 'Clear'}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {BATCH_ACTIONS.map((item) => (
                <button
                  key={item.action}
                  type="button"
                  onClick={() => void runBatch(item.action)}
                  disabled={batchAction !== null || loading || savingId !== null || deletingId !== null}
                  className="flex items-center gap-1 rounded-lg border border-indigo-300 bg-white px-2.5 py-1 font-semibold hover:bg-indigo-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  {batchAction === item.action && <Loader2 size={12} className="animate-spin" />}
                  {zh ? item.zh : item.en}
                </button>
              ))}
            </div>
          </div>
        )}

        {loading ? (
          <p className="text-xs text-gray-400 flex items-center gap-1.5">
            <Loader2 size={12} className="animate-spin" /> {zh ? '加载中...' : 'Loading...'}
          </p>
        ) : rows.length === 0 && !hasFilters ? (
          <p className="text-xs text-gray-400">{zh ? '暂无已登记的课件。' : 'No registered courseware yet.'}</p>
        ) : rows.length === 0 ? (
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
            {rows.map((row) => {
              const draft = drafts[row.id] ?? { autoSubmit: 'off' as AutoSubmit, network: 'self' as Network };
              const dirty =
                draft.autoSubmit !== toAutoSubmit(row.auto_submit_policy) ||
                draft.network !== toNetwork(row.network_policy);
              const saving = savingId === row.id;
              const deleting = deletingId === row.id;
              const uploader = coursewareUploaderLabel(row);
              const createdAt = formatCoursewareCreatedAt(row.created_at, lang);
              const originalName = coursewareOriginalName(row);
              const usage = row.usage;
              const lastAttemptAt = usage?.lastAttemptAt ? formatCoursewareCreatedAt(usage.lastAttemptAt, lang) : null;
              return (
                <li key={row.id} className="border border-gray-100 rounded-lg p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-2">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(row.id)}
                        onChange={() => toggleSelected(row.id)}
                        aria-label={zh ? `选择课件 ${row.name}` : `Select ${row.name}`}
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 cursor-pointer accent-indigo-600"
                      />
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
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {usage?.cleanable && (
                        <button
                          type="button"
                          onClick={() => void remove(row)}
                          disabled={deleting || saving}
                          aria-label={zh ? `删除课件 ${row.name}` : `Delete courseware ${row.name}`}
                          title={
                            zh ? '无引用、无真实作答，可安全删除' : 'No references or real attempts; safe to delete'
                          }
                          className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex items-center gap-1"
                        >
                          {deleting ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
                          {zh ? '删除' : 'Delete'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void save(row)}
                        disabled={saving || !dirty}
                        className="px-3 py-1.5 text-xs font-semibold rounded-lg text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex items-center gap-1.5"
                      >
                        {saving ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                        {zh ? '保存' : 'Save'}
                      </button>
                    </div>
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

                  {row.duplicate && (
                    <p data-testid={`courseware-duplicate-${row.id}`} className="text-xs text-amber-700">
                      {row.duplicate.basis === 'hash'
                        ? zh
                          ? '疑似重复 · 依据内容哈希'
                          : 'Possible duplicate · same content hash'
                        : zh
                          ? '疑似重复 · 依据文件名+大小'
                          : 'Possible duplicate · same file name and size'}
                      {row.duplicate.hashConflict
                        ? zh
                          ? '（哈希不一致，证据较弱）'
                          : ' (hash mismatch, weaker evidence)'
                        : ''}
                    </p>
                  )}

                  {usage && (
                    <div
                      data-testid={`courseware-usage-${row.id}`}
                      className="rounded-lg border border-gray-100 bg-gray-50 px-3 py-2 text-xs text-gray-600 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                        <span>{zh ? `课节引用 ${usage.lessonCount}` : `Lesson refs ${usage.lessonCount}`}</span>
                        <span>{zh ? `历史班级 ${usage.classCount}` : `Classes ${usage.classCount}`}</span>
                        <span>{zh ? `真实作答 ${usage.attemptCount} 次` : `Attempts ${usage.attemptCount}`}</span>
                        <span>
                          {lastAttemptAt
                            ? `${zh ? '最近作答' : 'Last attempt'} ${lastAttemptAt}`
                            : zh
                              ? '暂无作答'
                              : 'No attempts'}
                        </span>
                        {usage.cleanable ? (
                          <span className="font-semibold text-emerald-700">
                            {zh ? '无引用与作答，可清理' : 'Unused and cleanable'}
                          </span>
                        ) : (
                          <span className="font-semibold text-amber-700">
                            {zh ? '有引用 / 作答，禁止物理删除' : 'In use; physical deletion blocked'}
                          </span>
                        )}
                      </div>
                      {usage.lessonRefs && usage.lessonRefs.length > 0 && (
                        <p className="leading-relaxed text-gray-500 break-words">
                          {zh ? '引用课节' : 'Lessons'}：
                          {usage.lessonRefs
                            .slice(0, 5)
                            .map(
                              (ref) =>
                                `${ref.lessonTitle || ref.lessonId}${
                                  ref.classNames.length > 0 ? `（${ref.classNames.join('、')}）` : ''
                                }`,
                            )
                            .join('；')}
                          {usage.lessonCount > 5 ? ` … +${usage.lessonCount - 5}` : ''}
                        </p>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {!loading && listMeta && totalCount > pageSize && (
          <nav
            aria-label={zh ? '课件分页' : 'Courseware pagination'}
            className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-3"
          >
            <p className="text-xs text-gray-500">
              {zh ? `第 ${currentPage} / ${pageCount} 页` : `Page ${currentPage} of ${pageCount}`}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setOffset(Math.max(0, offset - COURSEWARE_PAGE_SIZE))}
                disabled={loading || offset <= 0}
                className="px-3 py-1.5 text-xs font-semibold border border-gray-200 rounded-lg hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex items-center gap-1"
              >
                <ChevronLeft size={13} aria-hidden="true" />
                {zh ? '上一页' : 'Previous'}
              </button>
              <button
                type="button"
                onClick={() => setOffset(offset + COURSEWARE_PAGE_SIZE)}
                disabled={loading || !listMeta.hasMore}
                className="px-3 py-1.5 text-xs font-semibold border border-gray-200 rounded-lg hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex items-center gap-1"
              >
                {zh ? '下一页' : 'Next'}
                <ChevronRight size={13} aria-hidden="true" />
              </button>
            </div>
          </nav>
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
