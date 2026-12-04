import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, HelpCircle, ListChecks, RefreshCw, Timer, XCircle } from 'lucide-react';
import { ExtensionPointRenderer } from '../../plugin-host/extension-point-renderer';

/**
 * 互动课件逐题作答明细面板（Issue IL07DM · P4）。
 *
 * 数据来自 `GET /api/courseware/attempts/:attemptId/answers`（`courseware.get_attempt_answer_details`），
 * 与 `/raw` 同一归属口径：学生本人、任课教师、管理员可读。
 *
 * 呈现上的三个刻意选择：
 * 1. **三态对错**：正确 / 错误 / 未判定。第三态不是「错误」—— 平台不猜判分，
 *    课件没标注时对错就是未知，显示成红叉会误导教师；
 * 2. **题级扩展槽**：每题右侧渲染 `courseware.attempt.answer_details`，插件可挂
 *    AI 错因分析、知识点标注、同题历史对比；槽位失败不影响表格本身；
 * 3. **懒加载**：只在面板展开时请求，避免教师每次打开轨迹弹窗都多打一次接口。
 */

interface AnswerDetailRowView {
  qid: string;
  kind: string | null;
  stem: string | null;
  response: unknown;
  label: string | null;
  isCorrect: boolean | null;
  score: number | null;
  maxScore: number | null;
  elapsedMs: number | null;
  changes: number;
  source: string | null;
}

interface AnswerSummaryView {
  attemptId: string;
  questions: AnswerDetailRowView[];
  total: number;
  judged: number;
  correct: number;
  unknown: number;
  answered: number;
  gradedBy?: Record<string, string>;
}

function formatResponse(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (Array.isArray(value)) return value.length === 0 ? '—' : value.join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  const text = String(value);
  return text.trim() === '' ? '—' : text;
}

function formatElapsed(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m${Math.round(seconds - minutes * 60)}s`;
}

/** 三态标记：true → 绿勾；false → 红叉；null → 灰问号（未判定，不是错误）。 */
function CorrectnessBadge({ value, zh }: { value: boolean | null; zh: boolean }) {
  if (value === null) {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-muted">
        <HelpCircle size={12} />
        {zh ? '未判定' : 'Unknown'}
      </span>
    );
  }
  return value ? (
    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-600">
      <CheckCircle2 size={12} />
      {zh ? '正确' : 'Correct'}
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-600">
      <XCircle size={12} />
      {zh ? '错误' : 'Wrong'}
    </span>
  );
}

export function CoursewareAnswerDetailsPanel({
  attemptId,
  coursewareId,
  lang,
}: {
  attemptId: string;
  coursewareId?: string | null;
  lang: string;
}) {
  const zh = lang === 'zh';
  const [summary, setSummary] = useState<AnswerSummaryView | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!attemptId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/courseware/attempts/${encodeURIComponent(attemptId)}/answers`);
      if (!res.ok) {
        setError(`HTTP ${res.status}`);
        setSummary(null);
        return;
      }
      setSummary((await res.json()) as AnswerSummaryView);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'network-error');
      setSummary(null);
    } finally {
      setLoading(false);
    }
  }, [attemptId]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between border-b border-theme pb-1.5">
        <h4 className="text-xs font-bold text-main flex items-center gap-1.5">
          <ListChecks size={13} className="text-primary-ink" />
          <span>{zh ? '逐题作答明细' : 'Per-question Answers'}</span>
          {summary && (
            <span className="font-normal text-muted">
              {zh
                ? `（${summary.total} 题 · 已判定 ${summary.judged} · 答对 ${summary.correct} · 未判定 ${summary.unknown}）`
                : `(${summary.total} questions · judged ${summary.judged} · correct ${summary.correct} · unknown ${summary.unknown})`}
            </span>
          )}
        </h4>
        <button
          onClick={() => void load()}
          className="p-1 hover:bg-surface-secondary rounded-lg text-muted hover:text-main transition-colors cursor-pointer"
          title={zh ? '刷新' : 'Refresh'}
        >
          <RefreshCw size={13} className={loading ? 'animate-spin' : undefined} />
        </button>
      </div>

      {loading && !summary ? (
        <div className="py-8 text-center text-xs text-muted">{zh ? '正在加载逐题明细…' : 'Loading answers…'}</div>
      ) : error ? (
        <div className="py-6 text-center text-xs text-rose-600">
          {zh ? `逐题明细加载失败：${error}` : `Failed to load answers: ${error}`}
        </div>
      ) : !summary || summary.questions.length === 0 ? (
        <div className="py-8 text-center text-xs text-muted italic">
          {zh
            ? '该学生未产生逐题作答数据（课件可能不支持逐题采集，或未标注题号）。'
            : 'No per-question data captured for this attempt.'}
        </div>
      ) : (
        <div className="max-h-[38vh] overflow-y-auto pr-1 scrollbar-thin">
          <table className="w-full text-xs">
            <thead className="text-[11px] text-muted">
              <tr className="border-b border-theme">
                <th className="text-left font-bold py-1.5 pr-2">{zh ? '题号' : 'Q'}</th>
                <th className="text-left font-bold py-1.5 pr-2">{zh ? '题干' : 'Stem'}</th>
                <th className="text-left font-bold py-1.5 pr-2">{zh ? '作答' : 'Response'}</th>
                <th className="text-left font-bold py-1.5 pr-2">{zh ? '判定' : 'Result'}</th>
                <th className="text-right font-bold py-1.5 pr-2">{zh ? '耗时' : 'Time'}</th>
                <th className="text-right font-bold py-1.5">{zh ? '改答' : 'Edits'}</th>
              </tr>
            </thead>
            <tbody>
              {summary.questions.map((question) => (
                <tr key={question.qid} className="border-b border-theme/60 align-top">
                  <td className="py-1.5 pr-2 font-mono text-[11px] text-muted">{question.qid}</td>
                  <td className="py-1.5 pr-2 text-main max-w-[16rem]">
                    <div className="line-clamp-2" title={question.stem ?? ''}>
                      {question.stem || '—'}
                    </div>
                    {/* 题级扩展槽：插件可挂 AI 错因分析 / 知识点标注 / 同题对比 */}
                    <ExtensionPointRenderer
                      slot="courseware.attempt.answer_details"
                      slotProps={{ attemptId, coursewareId: coursewareId ?? null, question, lang: zh ? 'zh' : 'en' }}
                    />
                  </td>
                  <td className="py-1.5 pr-2 font-semibold text-main">
                    {formatResponse(question.response)}
                    {question.label && question.label !== formatResponse(question.response) && (
                      <span className="ml-1 text-[11px] font-normal text-muted">（{question.label}）</span>
                    )}
                  </td>
                  <td className="py-1.5 pr-2">
                    <CorrectnessBadge value={question.isCorrect} zh={zh} />
                    {question.score !== null && (
                      <span className="ml-1 text-[11px] text-muted">
                        {question.score}
                        {question.maxScore !== null ? `/${question.maxScore}` : ''}
                      </span>
                    )}
                  </td>
                  <td className="py-1.5 pr-2 text-right text-muted whitespace-nowrap">
                    <span className="inline-flex items-center gap-1">
                      <Timer size={11} />
                      {formatElapsed(question.elapsedMs)}
                    </span>
                  </td>
                  <td className="py-1.5 text-right text-muted">{question.changes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default CoursewareAnswerDetailsPanel;
