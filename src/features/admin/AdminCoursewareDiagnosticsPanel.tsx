/**
 * AdminCoursewareDiagnosticsPanel — 「课件诊断」历史页（迁移 086）。
 *
 * 只展示最近 7 天的白名单事件（legacy_fallback / submit_failed / ack_timeout /
 * host_command_timeout / idempotency_conflict）。表里没有作答内容：detail 由服务端
 * 按白名单键裁剪后入库。管理员看全部班级；教师只能在课堂异常中心看自己班级。
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { listFromEnvelope } from '../../utils/listEnvelope';

type Lang = 'zh' | 'en';

interface BridgeEventRow {
  id: string;
  courseware_id: string | null;
  courseware_name: string | null;
  attempt_id: string | null;
  student_id: string | null;
  lesson_id: string | null;
  lesson_name: string | null;
  class_id: string | null;
  class_name: string | null;
  event_type: string;
  error_code: string | null;
  detail_json: string | null;
  created_at: number;
}

const EVENT_TYPES = [
  'legacy_fallback',
  'submit_failed',
  'ack_timeout',
  'host_command_timeout',
  'idempotency_conflict',
] as const;

const EVENT_LABEL: Record<string, { zh: string; en: string }> = {
  legacy_fallback: { zh: '旧协议回落', en: 'Legacy fallback' },
  submit_failed: { zh: '提交失败', en: 'Submit failed' },
  ack_timeout: { zh: '回执超时', en: 'Ack timeout' },
  host_command_timeout: { zh: '指令超时', en: 'Host command timeout' },
  idempotency_conflict: { zh: '幂等冲突', en: 'Idempotency conflict' },
};

const PAGE_SIZE = 50;

function formatTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function shortId(value: string | null): string {
  return value ? value.slice(-6) : '—';
}

export function AdminCoursewareDiagnosticsPanel({ lang }: { lang: Lang }) {
  const zh = lang === 'zh';
  const [rows, setRows] = useState<BridgeEventRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [eventType, setEventType] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ days: '7', page: String(page), pageSize: String(PAGE_SIZE) });
      if (eventType) params.set('eventType', eventType);
      const res = await fetch(`/api/courseware/bridge-events?${params.toString()}`);
      const body = res.ok ? await res.json() : null;
      if (!res.ok) throw new Error(body?.error || (zh ? '诊断事件加载失败' : 'Failed to load events'));
      setRows(listFromEnvelope<BridgeEventRow>(body));
      setTotal(Number(body?.total ?? 0));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setRows([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [eventType, page, zh]);

  useEffect(() => {
    void load();
  }, [load]);

  const lastPage = useMemo(() => Math.max(1, Math.ceil(total / PAGE_SIZE)), [total]);

  return (
    <section className="bg-white border border-gray-200 rounded-xl shadow-sm">
      <div className="px-5 py-4 border-b border-gray-100 flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <Activity size={16} className="text-indigo-600 mt-0.5" />
          <div>
            <h3 className="text-sm font-bold text-gray-800">{zh ? '课件诊断' : 'Courseware Diagnostics'}</h3>
            <p className="text-xs text-gray-500 mt-0.5 leading-relaxed">
              {zh
                ? '最近 7 天的桥接链路事件。只记录事件名与白名单诊断字段，不保存作答内容；教师端在课堂异常中心只看自己班级。'
                : 'Bridge events from the last 7 days. Only whitelisted event names and diagnostic fields are stored; teachers see their own classes in the classroom diagnostic center.'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="px-3 py-2 text-xs font-semibold border border-gray-200 rounded-lg hover:bg-gray-50 disabled:opacity-60 cursor-pointer flex items-center gap-1.5"
        >
          {loading ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
          {zh ? '刷新' : 'Refresh'}
        </button>
      </div>

      <div className="p-5 space-y-4 text-left">
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs font-semibold text-gray-600 flex items-center gap-1.5">
            {zh ? '事件类型' : 'Event type'}
            <select
              value={eventType}
              onChange={(e) => {
                setPage(1);
                setEventType(e.target.value);
              }}
              className="px-2 py-1.5 text-xs border border-gray-200 rounded-lg bg-white cursor-pointer"
            >
              <option value="">{zh ? '全部' : 'All'}</option>
              {EVENT_TYPES.map((type) => (
                <option key={type} value={type}>
                  {zh ? EVENT_LABEL[type].zh : EVENT_LABEL[type].en}
                </option>
              ))}
            </select>
          </label>
          <span className="text-xs text-gray-400">{zh ? `共 ${total} 条` : `${total} events`}</span>
        </div>

        {error && (
          <p role="alert" className="text-xs text-rose-600 flex items-center gap-1.5">
            <AlertTriangle size={12} /> {error}
          </p>
        )}

        <div className="overflow-x-auto border border-gray-100 rounded-lg">
          <table className="min-w-full text-xs text-left">
            <thead className="bg-gray-50 text-gray-500">
              <tr>
                <th className="px-3 py-2 font-semibold">{zh ? '时间' : 'Time'}</th>
                <th className="px-3 py-2 font-semibold">{zh ? '事件' : 'Event'}</th>
                <th className="px-3 py-2 font-semibold">{zh ? '课件' : 'Courseware'}</th>
                <th className="px-3 py-2 font-semibold">{zh ? '班级 / 课节' : 'Class / Lesson'}</th>
                <th className="px-3 py-2 font-semibold">{zh ? '学生' : 'Student'}</th>
                <th className="px-3 py-2 font-semibold">{zh ? 'attempt（末 6 位）' : 'Attempt (last 6)'}</th>
                <th className="px-3 py-2 font-semibold">{zh ? '错误码' : 'Code'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center text-gray-400">
                    <Loader2 size={12} className="animate-spin inline-block mr-1.5" />
                    {zh ? '加载中...' : 'Loading...'}
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center text-gray-400">
                    {zh ? '最近 7 天没有诊断事件。' : 'No diagnostic events in the last 7 days.'}
                  </td>
                </tr>
              ) : (
                rows.map((row) => (
                  <tr key={row.id} className="hover:bg-gray-50/60">
                    <td className="px-3 py-2 text-gray-500 whitespace-nowrap">{formatTime(row.created_at)}</td>
                    <td className="px-3 py-2 font-semibold text-gray-700 whitespace-nowrap">
                      {EVENT_LABEL[row.event_type]?.[zh ? 'zh' : 'en'] ?? row.event_type}
                    </td>
                    <td className="px-3 py-2 text-gray-600 max-w-[14rem] truncate" title={row.courseware_id ?? ''}>
                      {row.courseware_name || row.courseware_id || '—'}
                    </td>
                    <td className="px-3 py-2 text-gray-600 max-w-[14rem] truncate">
                      {[row.class_name || row.class_id, row.lesson_name || row.lesson_id].filter(Boolean).join(' / ') ||
                        '—'}
                    </td>
                    <td className="px-3 py-2 text-gray-600 whitespace-nowrap">{row.student_id || '—'}</td>
                    <td className="px-3 py-2 text-gray-500 font-mono whitespace-nowrap">{shortId(row.attempt_id)}</td>
                    <td className="px-3 py-2 text-gray-500 whitespace-nowrap">{row.error_code || '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            disabled={page <= 1 || loading}
            className="px-3 py-1.5 text-xs font-semibold border border-gray-200 rounded-lg hover:bg-gray-50 disabled:opacity-40 cursor-pointer"
          >
            {zh ? '上一页' : 'Prev'}
          </button>
          <span className="text-xs text-gray-500">
            {page} / {lastPage}
          </span>
          <button
            type="button"
            onClick={() => setPage((p) => Math.min(lastPage, p + 1))}
            disabled={page >= lastPage || loading}
            className="px-3 py-1.5 text-xs font-semibold border border-gray-200 rounded-lg hover:bg-gray-50 disabled:opacity-40 cursor-pointer"
          >
            {zh ? '下一页' : 'Next'}
          </button>
        </div>
      </div>
    </section>
  );
}
