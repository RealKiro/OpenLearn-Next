/**
 * CoursewareBridgeFeed — 课堂异常中心里的「课件桥接」页签（迁移 086）。
 *
 * 教师视角只看当前课节、最近 7 天的白名单事件：
 * legacy_fallback / submit_failed / ack_timeout / host_command_timeout /
 * idempotency_conflict。attempt 只展示末 6 位；不展示任何作答内容。
 * 新事件通过 socket（lesson 房间）推送后静默刷新。
 */
import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { onSocketInstance } from '../../../services/socket-service';
import { listFromEnvelope } from '../../../utils/listEnvelope';

type Lang = 'zh' | 'en';

interface BridgeEventRow {
  id: string;
  courseware_id: string | null;
  courseware_name: string | null;
  attempt_id: string | null;
  student_id: string | null;
  event_type: string;
  error_code: string | null;
  detail_json: string | null;
  created_at: number;
}

const EVENT_LABEL: Record<string, { zh: string; en: string }> = {
  legacy_fallback: { zh: '旧协议回落', en: 'Legacy fallback' },
  submit_failed: { zh: '提交失败', en: 'Submit failed' },
  ack_timeout: { zh: '回执超时', en: 'Ack timeout' },
  host_command_timeout: { zh: '指令超时', en: 'Host command timeout' },
  idempotency_conflict: { zh: '幂等冲突', en: 'Idempotency conflict' },
};

const EVENT_ACCENT: Record<string, string> = {
  legacy_fallback: 'text-amber-700 bg-amber-50 border-amber-100',
  submit_failed: 'text-rose-700 bg-rose-50 border-rose-100',
  ack_timeout: 'text-amber-700 bg-amber-50 border-amber-100',
  host_command_timeout: 'text-amber-700 bg-amber-50 border-amber-100',
  idempotency_conflict: 'text-rose-700 bg-rose-50 border-rose-100',
};

function formatTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function CoursewareBridgeFeed({ lessonId, lang }: { lessonId?: string; lang: Lang }) {
  const zh = lang === 'zh';
  const [rows, setRows] = useState<BridgeEventRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (silent = false) => {
      if (!lessonId) {
        setRows([]);
        return;
      }
      if (!silent) setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ lessonId, days: '7', pageSize: '100' });
        const res = await fetch(`/api/courseware/bridge-events?${params.toString()}`);
        const body = res.ok ? await res.json() : null;
        if (!res.ok) throw new Error(body?.error || (zh ? '诊断事件加载失败' : 'Failed to load events'));
        setRows(listFromEnvelope<BridgeEventRow>(body));
      } catch (e) {
        if (!silent) {
          setError(e instanceof Error ? e.message : String(e));
          setRows([]);
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [lessonId, zh],
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!lessonId) return;
    let detach: (() => void) | null = null;
    const off = onSocketInstance((socket) => {
      detach?.();
      const handler = (payload: { lessonId?: string } | undefined) => {
        if (!payload?.lessonId || payload.lessonId === lessonId) void load(true);
      };
      socket.on('courseware-bridge-event', handler);
      detach = () => {
        if (typeof socket.off === 'function') socket.off('courseware-bridge-event', handler);
      };
    });
    return () => {
      off();
      detach?.();
    };
  }, [lessonId, load]);

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted">
          {zh
            ? '当前课节最近 7 天的桥接事件；只记录事件名与诊断字段，不保存作答内容。'
            : 'Bridge events for this lesson over the last 7 days; only event names and diagnostic fields are stored.'}
        </p>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading || !lessonId}
          className="px-2.5 py-1 text-xs font-bold rounded-lg border border-theme text-main hover:bg-surface transition-colors flex items-center gap-1.5 disabled:opacity-40"
        >
          {loading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
          {zh ? '刷新' : 'Refresh'}
        </button>
      </div>

      {error && (
        <p role="alert" className="text-xs text-rose-600 flex items-center gap-1.5">
          <AlertTriangle size={12} /> {error}
        </p>
      )}

      {!lessonId ? (
        <p className="text-sm text-muted py-8 text-center">{zh ? '请先进入一个课节。' : 'Open a lesson first.'}</p>
      ) : loading ? (
        <p className="text-xs text-muted flex items-center gap-1.5 py-4">
          <Loader2 size={12} className="animate-spin" /> {zh ? '加载中...' : 'Loading...'}
        </p>
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-12 text-muted">
          <AlertTriangle size={32} className="opacity-30 mb-2" />
          <p className="text-sm">{zh ? '本课节暂无桥接诊断事件' : 'No bridge events for this lesson'}</p>
        </div>
      ) : (
        <ul className="space-y-2">
          {rows.map((row) => (
            <li
              key={row.id}
              className={`rounded-xl border px-3 py-2 text-xs ${EVENT_ACCENT[row.event_type] ?? 'text-main bg-surface-secondary border-theme'}`}
            >
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-bold">{EVENT_LABEL[row.event_type]?.[zh ? 'zh' : 'en'] ?? row.event_type}</span>
                <span className="opacity-70">{formatTime(row.created_at)}</span>
                <span className="opacity-70">{row.student_id || '—'}</span>
                <span className="opacity-70 font-mono">
                  {zh ? 'attempt ' : 'attempt '}
                  {row.attempt_id ? row.attempt_id.slice(-6) : '—'}
                </span>
                {row.error_code && <span className="opacity-70">{row.error_code}</span>}
              </div>
              <p className="opacity-60 mt-0.5 truncate">
                {row.courseware_name || row.courseware_id || '—'}
                {row.detail_json ? ` · ${row.detail_json}` : ''}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
