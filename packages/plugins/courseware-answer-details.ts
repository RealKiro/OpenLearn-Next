/**
 * 互动课件逐题作答明细的归一化与存储（Issue IL07DM · P1）。
 *
 * 为什么单独成模块：
 * - 明细事件的形状由**课件/插件**决定（`collector` 可能是平台原生探针，也可能是第三方探针），
 *   服务端必须先归一化再落库，否则 `courseware_answer_details` 会变成各插件载荷的垃圾场；
 * - 归一化是纯函数（无 IO、无时间依赖），可直接单测，不必起 HTTP 或 DB。
 *
 * 与成绩管道的关系：本模块**只碰** `courseware_answer_details`，绝不写
 * `submission_result`。明细里的数字不是成绩 —— 这一点由
 * `packages/plugins/courseware-score.ts` 的 `isNonScoringEventType` 与
 * `server/services/courseware-service.ts` 的 `logAttemptEvent` 共同保证。
 */
import crypto from 'crypto';
import type { SqliteLike } from './courseware-score.js';

/** 明细事件类型前缀（与 courseware-score 的排除口径保持一致）。 */
export const ANSWER_DETAIL_EVENT_PREFIX = 'answer_detail';

/** 归一化后的一条逐题明细（与 `courseware_answer_details` 列一一对应）。 */
export interface NormalizedAnswerDetail {
  qid: string;
  kind: string | null;
  stem: string | null;
  response: unknown;
  label: string | null;
  /** true / false / null（null = 课件未标注，平台不猜） */
  isCorrect: boolean | null;
  score: number | null;
  maxScore: number | null;
  elapsedMs: number | null;
  changes: number;
  itemId: string | null;
  firstAt: number | null;
  lastAt: number | null;
}

/** 已落库的一行（读取侧返回形状，`response` 已解析）。 */
export interface AnswerDetailRow {
  qid: string;
  itemId: string | null;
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
  firstAt: number;
  lastAt: number;
}

export interface AttemptAnswerSummary {
  attemptId: string;
  questions: AnswerDetailRow[];
  total: number;
  /** 有明确对错判定的题数（`is_correct` 非 NULL） */
  judged: number;
  correct: number;
  /** 未判定（课件没标注 / 插件未判分）的题数 */
  unknown: number;
  /** 学生实际动过的题数（有作答值） */
  answered: number;
}

/** 该事件类型是否是逐题明细（前缀匹配，允许 `answer_detail:xxx` 这类子类型）。 */
export function isAnswerDetailEvent(eventType: unknown): boolean {
  const value = String(eventType ?? '')
    .trim()
    .toLowerCase();
  return value.startsWith(ANSWER_DETAIL_EVENT_PREFIX);
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
  }
  return null;
}

function toTrimmedString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

/**
 * 把上报载荷归一化为若干条逐题明细。
 *
 * 支持两种形态：
 *   - `{ items: [ { qid, response, … } ] }`（契约 v1，平台探针与推荐写法）；
 *   - 单条 `{ qid, response, … }`（插件图省事时也接受，等价于单元素 items）。
 *
 * 容错策略：无法确定题号（`qid` 空）的条目**丢弃**，其余字段缺失即留 null ——
 * 宁可少一个字段，也不要把猜测写进教师看到的表。
 */
export function normalizeAnswerDetailPayload(payload: unknown): NormalizedAnswerDetail[] {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return [];
  const body = payload as Record<string, unknown>;

  const rawItems = Array.isArray(body.items) ? body.items : body.qid !== undefined ? [body] : [];
  const out: NormalizedAnswerDetail[] = [];

  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const item = raw as Record<string, unknown>;
    const qid = toTrimmedString(item.qid);
    if (!qid) continue;

    const isCorrectRaw = item.isCorrect;
    const isCorrect =
      isCorrectRaw === true || isCorrectRaw === 1 ? true : isCorrectRaw === false || isCorrectRaw === 0 ? false : null;

    out.push({
      qid,
      kind: toTrimmedString(item.kind),
      stem: toTrimmedString(item.stem),
      response: item.response === undefined ? null : item.response,
      label: toTrimmedString(item.label),
      isCorrect,
      score: toFiniteNumber(item.score),
      maxScore: toFiniteNumber(item.maxScore),
      elapsedMs: toFiniteNumber(item.elapsedMs),
      changes: toFiniteNumber(item.changes) ?? 0,
      itemId: toTrimmedString(item.itemId),
      firstAt: toFiniteNumber(item.firstAt),
      lastAt: toFiniteNumber(item.lastAt),
    });
  }
  return out;
}

/** 批量合并上限：防御畸形载荷把事务撑爆（正常课件不会超过几百题）。 */
export const MAX_DETAILS_PER_EVENT = 500;

export interface UpsertAnswerDetailsResult {
  inserted: number;
  updated: number;
}

/**
 * 把一次明细事件写入 `courseware_answer_details`（每题一行，取最新状态）。
 *
 * 幂等语义：同一 attempt 同一 qid 反复上报时只更新，不新增 —— 完整改答轨迹在
 * `submission_raw`，本表是「最新态」。`changes` 取上报值与该题历史值的**较大者**，
 * 避免重试把改答次数改回小数字。
 */
export function upsertAnswerDetails(
  db: SqliteLike,
  attemptId: string,
  details: NormalizedAnswerDetail[],
  options: { source: string | null; now?: number } = { source: null },
): UpsertAnswerDetailsResult {
  const now = options.now ?? Date.now();
  const limited = details.slice(0, MAX_DETAILS_PER_EVENT);
  let inserted = 0;
  let updated = 0;

  const selectSql = 'SELECT id, changes FROM courseware_answer_details WHERE attempt_id = ? AND qid = ? LIMIT 1';
  const insertSql = `INSERT INTO courseware_answer_details
    (id, attempt_id, qid, item_id, kind, stem, response_json, label, is_correct, score, max_score,
     elapsed_ms, changes, source, first_at, last_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
  const updateSql = `UPDATE courseware_answer_details
    SET item_id = COALESCE(?, item_id),
        kind = COALESCE(?, kind),
        stem = COALESCE(?, stem),
        response_json = ?,
        label = COALESCE(?, label),
        is_correct = COALESCE(?, is_correct),
        score = COALESCE(?, score),
        max_score = COALESCE(?, max_score),
        elapsed_ms = COALESCE(?, elapsed_ms),
        changes = ?,
        source = COALESCE(?, source),
        first_at = MIN(first_at, ?),
        last_at = MAX(last_at, ?)
    WHERE attempt_id = ? AND qid = ?`;

  const selectStmt = db.prepare(selectSql);
  const insertStmt = db.prepare(insertSql);
  const updateStmt = db.prepare(updateSql);

  const isCorrectValue = (value: boolean | null): number | null => (value === null ? null : value ? 1 : 0);

  for (const detail of limited) {
    const responseJson = detail.response === null ? null : JSON.stringify(detail.response);
    const firstAt = detail.firstAt ?? now;
    const lastAt = detail.lastAt ?? now;
    const existing = selectStmt.get(attemptId, detail.qid) as { id: string; changes: number } | undefined;

    if (!existing) {
      insertStmt.run(
        'cad_' + crypto.randomBytes(8).toString('hex'),
        attemptId,
        detail.qid,
        detail.itemId,
        detail.kind,
        detail.stem,
        responseJson,
        detail.label,
        isCorrectValue(detail.isCorrect),
        detail.score,
        detail.maxScore,
        detail.elapsedMs,
        detail.changes,
        options.source,
        firstAt,
        lastAt,
      );
      inserted += 1;
      continue;
    }

    const mergedChanges = Math.max(Number(existing.changes) || 0, detail.changes);
    updateStmt.run(
      detail.itemId,
      detail.kind,
      detail.stem,
      responseJson,
      detail.label,
      isCorrectValue(detail.isCorrect),
      detail.score,
      detail.maxScore,
      detail.elapsedMs,
      mergedChanges,
      options.source,
      firstAt,
      lastAt,
      attemptId,
      detail.qid,
    );
    updated += 1;
  }

  return { inserted, updated };
}

/**
 * 读取某个 attempt 的全部逐题明细（按首次作答顺序，便于教师按作答顺序复盘）。
 */
export function readAnswerDetails(db: SqliteLike, attemptId: string): AttemptAnswerSummary {
  let rows: Array<Record<string, unknown>>;
  try {
    rows = db
      .prepare(
        `SELECT qid, item_id, kind, stem, response_json, label, is_correct, score, max_score,
                elapsed_ms, changes, source, first_at, last_at
           FROM courseware_answer_details
          WHERE attempt_id = ?
          ORDER BY first_at ASC, qid ASC`,
      )
      .all(attemptId) as Array<Record<string, unknown>>;
  } catch {
    // 迁移未跑（旧库 / 测试桩）：按「无明细」处理，不阻断读取路径。
    rows = [];
  }

  const questions: AnswerDetailRow[] = rows.map((row) => {
    let response: unknown = null;
    const raw = row.response_json;
    if (typeof raw === 'string' && raw !== '') {
      try {
        response = JSON.parse(raw);
      } catch {
        response = raw;
      }
    } else if (raw !== null && raw !== undefined) {
      response = raw;
    }
    const isCorrectRaw = row.is_correct;
    return {
      qid: String(row.qid ?? ''),
      itemId: (row.item_id as string | null) ?? null,
      kind: (row.kind as string | null) ?? null,
      stem: (row.stem as string | null) ?? null,
      response,
      label: (row.label as string | null) ?? null,
      isCorrect: isCorrectRaw === null || isCorrectRaw === undefined ? null : Number(isCorrectRaw) === 1,
      score: toFiniteNumber(row.score),
      maxScore: toFiniteNumber(row.max_score),
      elapsedMs: toFiniteNumber(row.elapsed_ms),
      changes: toFiniteNumber(row.changes) ?? 0,
      source: (row.source as string | null) ?? null,
      firstAt: toFiniteNumber(row.first_at) ?? 0,
      lastAt: toFiniteNumber(row.last_at) ?? 0,
    };
  });

  const judged = questions.filter((q) => q.isCorrect !== null);
  const answered = questions.filter((q) => {
    const value = q.response;
    if (value === null || value === undefined) return false;
    if (typeof value === 'string') return value.trim() !== '';
    if (Array.isArray(value)) return value.length > 0;
    return true;
  });

  return {
    attemptId,
    questions,
    total: questions.length,
    judged: judged.length,
    correct: judged.filter((q) => q.isCorrect === true).length,
    unknown: questions.length - judged.length,
    answered: answered.length,
  };
}

/** 插件判分命令返回的单题判定。 */
export interface QuestionGrade {
  qid: string;
  isCorrect?: boolean | null;
  score?: number | null;
  maxScore?: number | null;
  itemId?: string | null;
}

/** 插件判分命令的返回形状（`{ items: [...] }`，允许缺字段）。 */
export function normalizeGradePayload(payload: unknown): QuestionGrade[] {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return [];
  const body = payload as Record<string, unknown>;
  const rawItems = Array.isArray(body.items) ? body.items : body.qid !== undefined ? [body] : [];
  const out: QuestionGrade[] = [];
  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const item = raw as Record<string, unknown>;
    const qid = toTrimmedString(item.qid);
    if (!qid) continue;
    const isCorrectRaw = item.isCorrect;
    out.push({
      qid,
      isCorrect:
        isCorrectRaw === true || isCorrectRaw === 1
          ? true
          : isCorrectRaw === false || isCorrectRaw === 0
            ? false
            : null,
      score: toFiniteNumber(item.score),
      maxScore: toFiniteNumber(item.maxScore),
      itemId: toTrimmedString(item.itemId),
    });
  }
  return out;
}

/**
 * 把插件判分结果合并进明细摘要（纯函数，不写库）。
 *
 * 合并规则：
 * - 只覆盖**有值**的字段（`isCorrect === null` 表示插件没判出来，保持原值）；
 * - 未知 qid 的判定被忽略（插件不该凭空造题）；
 * - 不修改入参（浅拷贝 questions 数组与元素）。
 *
 * 不落库是刻意的：判分可能随插件升级变化，读时重算比写时快照更容易纠正；
 * 教师看到的 `source` 保持采集者不变，判分来源由 `gradedBy` 标注。
 */
export function applyQuestionGrades(
  summary: AttemptAnswerSummary,
  grades: QuestionGrade[],
  gradedBy: string | null,
): AttemptAnswerSummary & { gradedBy: Record<string, string> } {
  const byQid = new Map<string, QuestionGrade>();
  for (const grade of grades) byQid.set(grade.qid, grade);

  const gradedBy_ = { ...(summary as AttemptAnswerSummary & { gradedBy?: Record<string, string> }).gradedBy };
  const questions = summary.questions.map((question) => {
    const grade = byQid.get(question.qid);
    if (!grade) return question;
    const next: AnswerDetailRow = {
      ...question,
      isCorrect: grade.isCorrect === null || grade.isCorrect === undefined ? question.isCorrect : grade.isCorrect,
      score: grade.score === null || grade.score === undefined ? question.score : grade.score,
      maxScore: grade.maxScore === null || grade.maxScore === undefined ? question.maxScore : grade.maxScore,
      itemId: grade.itemId ?? question.itemId,
    };
    if (next.isCorrect !== question.isCorrect || next.score !== question.score || next.itemId !== question.itemId) {
      gradedBy_[question.qid] = gradedBy ?? 'plugin';
    }
    return next;
  });

  const judged = questions.filter((q) => q.isCorrect !== null);
  return {
    ...summary,
    questions,
    judged: judged.length,
    correct: judged.filter((q) => q.isCorrect === true).length,
    unknown: questions.length - judged.length,
    gradedBy: gradedBy_,
  };
}

/**
 * 从上报的 `collector`（`<owner>:<id>`）反解出 (owner, id)。
 *
 * owner 是插件 id，理论上可以带 `:`（manifest 未禁止），故不做 split 猜测：
 * 由调用方遍历注册表用 `get(owner, id)` 试命中，这里只提供「按第一个冒号切」的
 * 便捷解析与「完全匹配」的双重校验。
 */
export function splitCollector(collector: unknown): { owner: string; id: string } | null {
  const value = toTrimmedString(collector);
  if (!value) return null;
  const index = value.indexOf(':');
  if (index <= 0 || index === value.length - 1) return null;
  return { owner: value.slice(0, index), id: value.slice(index + 1) };
}
