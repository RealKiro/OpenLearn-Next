/**
 * AdminCoursewarePolicyPanel — 「课件策略」管理页（迁移 086）。
 *
 * 课件策略是课件行的元数据，只有管理员能改：
 * - 自动提交默认关闭；课件 HTML 的显式声明优先于这里的开关（HTML 可以自行打开）。
 * - 网络范围默认 self；改成 https 才会在课件 CSP 的 connect-src 里放行外网。
 * 存量课件升级后一律落到收紧默认值，需要恢复旧行为请用
 * `node scripts/backfill-courseware-policies.mjs --apply --auto-submit on --network https`。
 */
import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, BookOpen, Check, Loader2, RefreshCw } from 'lucide-react';
import { listFromEnvelope } from '../../utils/listEnvelope';

type Lang = 'zh' | 'en';
type AutoSubmit = 'on' | 'off';
type Network = 'self' | 'https';

interface CoursewareRow {
  id: string;
  uuid: string;
  name: string;
  type?: string;
  created_at?: number;
  auto_submit_policy?: string;
  network_policy?: string;
}

interface PolicyDraft {
  autoSubmit: AutoSubmit;
  network: Network;
}

function toAutoSubmit(value: unknown): AutoSubmit {
  return String(value ?? '').toLowerCase() === 'on' ? 'on' : 'off';
}

function toNetwork(value: unknown): Network {
  return String(value ?? '').toLowerCase() === 'https' ? 'https' : 'self';
}

export function AdminCoursewarePolicyPanel({ lang }: { lang: Lang }) {
  const zh = lang === 'zh';
  const [rows, setRows] = useState<CoursewareRow[]>([]);
  const [drafts, setDrafts] = useState<Record<string, PolicyDraft>>({});
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/courseware');
      const body = res.ok ? await res.json() : null;
      if (!res.ok) throw new Error(zh ? '课件列表加载失败' : 'Failed to load courseware');
      const list = listFromEnvelope<CoursewareRow>(body);
      setRows(list);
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

        {loading ? (
          <p className="text-xs text-gray-400 flex items-center gap-1.5">
            <Loader2 size={12} className="animate-spin" /> {zh ? '加载中...' : 'Loading...'}
          </p>
        ) : rows.length === 0 ? (
          <p className="text-xs text-gray-400">{zh ? '暂无已登记的课件。' : 'No registered courseware yet.'}</p>
        ) : (
          <ul className="space-y-3">
            {rows.map((row) => {
              const draft = drafts[row.id] ?? { autoSubmit: 'off' as AutoSubmit, network: 'self' as Network };
              const dirty =
                draft.autoSubmit !== toAutoSubmit(row.auto_submit_policy) ||
                draft.network !== toNetwork(row.network_policy);
              const saving = savingId === row.id;
              return (
                <li key={row.id} className="border border-gray-100 rounded-lg p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-gray-800 truncate">{row.name}</p>
                      <p className="text-xs text-gray-400 truncate">
                        {row.id}
                        {row.type ? ` · ${row.type}` : ''}
                      </p>
                    </div>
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
