import Database from 'better-sqlite3';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  MAX_DETAILS_PER_EVENT,
  applyQuestionGrades,
  isAnswerDetailEvent,
  normalizeAnswerDetailPayload,
  normalizeGradePayload,
  readAnswerDetails,
  splitCollector,
  upsertAnswerDetails,
  type AnswerDetailRow,
  type AttemptAnswerSummary,
} from '../courseware-answer-details.js';

/**
 * 逐题作答明细的归一化与存储（Issue IL07DM · P1）。
 *
 * 重点守住三件事：
 *   1. 载荷形态多样（items 数组 / 单条 / 脏数据），归一化必须**丢猜测**而不是丢数据；
 *   2. 同一题反复上报只更新一行，改答次数取较大值（重试不能把计数改回去）；
 *   3. `is_correct` 允许 NULL —— 平台不猜判分。
 */
describe('courseware-answer-details', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = new Database(':memory:');
    db.exec(`
      CREATE TABLE courseware_answer_details (
        id TEXT PRIMARY KEY,
        attempt_id TEXT NOT NULL,
        qid TEXT NOT NULL,
        item_id TEXT,
        kind TEXT,
        stem TEXT,
        response_json TEXT,
        label TEXT,
        is_correct INTEGER,
        score REAL,
        max_score REAL,
        elapsed_ms INTEGER,
        changes INTEGER NOT NULL DEFAULT 0,
        source TEXT,
        first_at INTEGER NOT NULL,
        last_at INTEGER NOT NULL,
        UNIQUE(attempt_id, qid)
      );
    `);
  });

  afterEach(() => {
    db.close();
  });

  describe('isAnswerDetailEvent', () => {
    it('识别前缀，忽略大小写与首尾空白，允许子类型', () => {
      expect(isAnswerDetailEvent('answer_detail')).toBe(true);
      expect(isAnswerDetailEvent('  ANSWER_DETAIL  ')).toBe(true);
      expect(isAnswerDetailEvent('answer_detail:q1')).toBe(true);
      expect(isAnswerDetailEvent('progress')).toBe(false);
      expect(isAnswerDetailEvent('submit_lms')).toBe(false);
      expect(isAnswerDetailEvent(undefined)).toBe(false);
    });
  });

  describe('normalizeAnswerDetailPayload', () => {
    it('支持契约 v1 的 items 数组', () => {
      const out = normalizeAnswerDetailPayload({
        schema: 'openlearn.answer_detail.v1',
        collector: 'x:y',
        items: [
          { qid: 'q1', kind: 'single', response: 'B', isCorrect: true, elapsedMs: 1200, changes: 1 },
          { qid: 'q2', kind: 'multiple', response: ['1', '2'], stem: '选出偶数' },
        ],
      });

      expect(out).toHaveLength(2);
      expect(out[0]).toMatchObject({
        qid: 'q1',
        kind: 'single',
        response: 'B',
        isCorrect: true,
        elapsedMs: 1200,
        changes: 1,
      });
      expect(out[1].response).toEqual(['1', '2']);
      expect(out[1].stem).toBe('选出偶数');
      // 未标注对错 → null（不是 false）
      expect(out[1].isCorrect).toBeNull();
    });

    it('接受单条形态（等价于单元素 items）', () => {
      const out = normalizeAnswerDetailPayload({ qid: 'q9', response: 'A' });
      expect(out).toHaveLength(1);
      expect(out[0].qid).toBe('q9');
    });

    it('丢弃无题号的条目，其余字段缺失即为 null（不猜）', () => {
      const out = normalizeAnswerDetailPayload({
        items: [{ response: 'A' }, { qid: '   ', response: 'B' }, { qid: 'q1' }, null, 42],
      });
      expect(out).toHaveLength(1);
      expect(out[0]).toMatchObject({
        qid: 'q1',
        kind: null,
        stem: null,
        response: null,
        label: null,
        isCorrect: null,
        score: null,
        elapsedMs: null,
      });
    });

    it('非对象/数组载荷返回空', () => {
      expect(normalizeAnswerDetailPayload(null)).toEqual([]);
      expect(normalizeAnswerDetailPayload('answer_detail')).toEqual([]);
      expect(normalizeAnswerDetailPayload([{ qid: 'q1' }])).toEqual([]);
    });

    it('布尔/数字/字符串三种对错写法都能归一', () => {
      const out = normalizeAnswerDetailPayload({
        items: [
          { qid: 'a', isCorrect: true },
          { qid: 'b', isCorrect: 1 },
          { qid: 'c', isCorrect: 'true' },
          { qid: 'd', isCorrect: false },
          { qid: 'e', isCorrect: 0 },
        ],
      });
      expect(out.map((o) => o.isCorrect)).toEqual([true, true, null, false, false]);
    });
  });

  describe('upsertAnswerDetails', () => {
    it('首次写入按题各一行', () => {
      const res = upsertAnswerDetails(
        db,
        'att-1',
        [
          {
            qid: 'q1',
            kind: 'single',
            stem: null,
            response: 'B',
            label: null,
            isCorrect: true,
            score: null,
            maxScore: null,
            elapsedMs: 100,
            changes: 1,
            itemId: null,
            firstAt: 1000,
            lastAt: 1000,
          },
          {
            qid: 'q2',
            kind: 'text',
            stem: '简答',
            response: '答案',
            label: null,
            isCorrect: null,
            score: null,
            maxScore: null,
            elapsedMs: 200,
            changes: 1,
            itemId: null,
            firstAt: 1100,
            lastAt: 1100,
          },
        ],
        { source: 'probe:test' },
      );

      expect(res).toEqual({ inserted: 2, updated: 0 });
      const rows = db
        .prepare('SELECT qid, is_correct, source FROM courseware_answer_details ORDER BY qid')
        .all() as Array<{
        qid: string;
        is_correct: number | null;
        source: string;
      }>;
      expect(rows.map((r) => r.qid)).toEqual(['q1', 'q2']);
      expect(rows[0].is_correct).toBe(1);
      // NULL 必须保持 NULL（平台不猜），不能变成 0
      expect(rows[1].is_correct).toBeNull();
      expect(rows[0].source).toBe('probe:test');
    });

    it('同题重复上报只更新一行，改答次数取较大值，响应取最新', () => {
      const base = {
        kind: 'single',
        stem: null,
        label: null,
        isCorrect: null,
        score: null,
        maxScore: null,
        elapsedMs: 100,
        itemId: null,
        firstAt: 1000,
        lastAt: 1000,
      };
      upsertAnswerDetails(db, 'att-1', [{ qid: 'q1', response: 'A', changes: 3, ...base }], { source: 'p' });
      const res = upsertAnswerDetails(db, 'att-1', [{ qid: 'q1', response: 'B', changes: 1, ...base, lastAt: 2000 }], {
        source: 'p',
      });

      expect(res).toEqual({ inserted: 0, updated: 1 });
      const row = db
        .prepare('SELECT response_json, changes, first_at, last_at FROM courseware_answer_details')
        .get() as {
        response_json: string;
        changes: number;
        first_at: number;
        last_at: number;
      };
      expect(JSON.parse(row.response_json)).toBe('B');
      // 重试把 changes 改回 1 不应生效
      expect(row.changes).toBe(3);
      expect(row.first_at).toBe(1000);
      expect(row.last_at).toBe(2000);
    });

    it('不同 attempt 的同名题号互不影响', () => {
      const detail = {
        qid: 'q1',
        kind: null,
        stem: null,
        response: 'A',
        label: null,
        isCorrect: null,
        score: null,
        maxScore: null,
        elapsedMs: null,
        changes: 1,
        itemId: null,
        firstAt: null,
        lastAt: null,
      };
      upsertAnswerDetails(db, 'att-1', [detail], { source: 's' });
      upsertAnswerDetails(db, 'att-2', [detail], { source: 's' });
      const count = db.prepare('SELECT COUNT(*) AS n FROM courseware_answer_details').get() as { n: number };
      expect(count.n).toBe(2);
    });

    it('单次事件超过上限被截断（防御畸形载荷）', () => {
      const details = Array.from({ length: MAX_DETAILS_PER_EVENT + 25 }, (_, i) => ({
        qid: `q${i}`,
        kind: null,
        stem: null,
        response: 'x',
        label: null,
        isCorrect: null,
        score: null,
        maxScore: null,
        elapsedMs: null,
        changes: 1,
        itemId: null,
        firstAt: null,
        lastAt: null,
      }));
      const res = upsertAnswerDetails(db, 'att-big', details, { source: 's' });
      expect(res.inserted).toBe(MAX_DETAILS_PER_EVENT);
    });
  });

  describe('readAnswerDetails', () => {
    it('按首次作答顺序返回，并给出可判/答对/未判定/已作答统计', () => {
      const mk = (qid: string, extra: Record<string, unknown>) => ({
        qid,
        kind: 'single',
        stem: null,
        response: 'A',
        label: null,
        isCorrect: null,
        score: null,
        maxScore: null,
        elapsedMs: 10,
        changes: 1,
        itemId: null,
        firstAt: null,
        lastAt: null,
        ...extra,
      });
      upsertAnswerDetails(
        db,
        'att-read',
        [
          mk('q2', { firstAt: 2000, isCorrect: false }),
          mk('q1', { firstAt: 1000, isCorrect: true }),
          mk('q3', { firstAt: 3000, response: '' }),
        ],
        { source: 'probe:t' },
      );

      const summary = readAnswerDetails(db, 'att-read');
      expect(summary.attemptId).toBe('att-read');
      expect(summary.questions.map((q) => q.qid)).toEqual(['q1', 'q2', 'q3']);
      expect(summary.total).toBe(3);
      expect(summary.judged).toBe(2);
      expect(summary.correct).toBe(1);
      expect(summary.unknown).toBe(1);
      // q3 的 response 是空串 → 未作答
      expect(summary.answered).toBe(2);
      expect(summary.questions[0].isCorrect).toBe(true);
      expect(summary.questions[2].isCorrect).toBeNull();
    });

    it('表不存在时按「无明细」降级（迁移未跑的旧库）', () => {
      const bare = new Database(':memory:');
      try {
        const summary = readAnswerDetails(bare, 'att-x');
        expect(summary).toMatchObject({ attemptId: 'att-x', questions: [], total: 0 });
      } finally {
        bare.close();
      }
    });

    it('数组型 response 原样解析回数组', () => {
      upsertAnswerDetails(
        db,
        'att-multi',
        [
          {
            qid: 'q1',
            kind: 'multiple',
            stem: null,
            response: ['A', 'C'],
            label: null,
            isCorrect: null,
            score: null,
            maxScore: null,
            elapsedMs: 5,
            changes: 1,
            itemId: null,
            firstAt: 1,
            lastAt: 1,
          },
        ],
        { source: 's' },
      );
      expect(readAnswerDetails(db, 'att-multi').questions[0].response).toEqual(['A', 'C']);
    });
  });
});

describe('插件判分合并（IL07DM · P2）', () => {
  const mkSummary = (questions: Array<Partial<AnswerDetailRow> & { qid: string }>): AttemptAnswerSummary => {
    const rows: AnswerDetailRow[] = questions.map((q) => ({
      qid: q.qid,
      itemId: q.itemId ?? null,
      kind: q.kind ?? 'single',
      stem: q.stem ?? null,
      response: q.response ?? 'A',
      label: q.label ?? null,
      isCorrect: q.isCorrect ?? null,
      score: q.score ?? null,
      maxScore: q.maxScore ?? null,
      elapsedMs: q.elapsedMs ?? 0,
      changes: q.changes ?? 1,
      source: q.source ?? 'probe:ext-a:probe',
      firstAt: q.firstAt ?? 1,
      lastAt: q.lastAt ?? 1,
    }));
    const judged = rows.filter((r) => r.isCorrect !== null);
    return {
      attemptId: 'att-1',
      questions: rows,
      total: rows.length,
      judged: judged.length,
      correct: judged.filter((r) => r.isCorrect === true).length,
      unknown: rows.length - judged.length,
      answered: rows.length,
    };
  };

  it('normalizeGradePayload 支持 items / 单条，非法条目被丢弃', () => {
    expect(normalizeGradePayload({ items: [{ qid: 'q1', isCorrect: true, score: 10 }] })).toEqual([
      { qid: 'q1', isCorrect: true, score: 10, maxScore: null, itemId: null },
    ]);
    expect(normalizeGradePayload({ qid: 'q2', isCorrect: false })).toHaveLength(1);
    expect(normalizeGradePayload({ items: [{ isCorrect: true }, { qid: '  ' }] })).toEqual([]);
    expect(normalizeGradePayload(null)).toEqual([]);
  });

  it('合并只覆盖有值字段：插件没判出来时保持原判断（null 不被改成 false）', () => {
    const summary = mkSummary([{ qid: 'q1' }, { qid: 'q2', isCorrect: true }]);
    const merged = applyQuestionGrades(
      summary,
      [
        { qid: 'q1', isCorrect: null },
        { qid: 'q2', isCorrect: false },
      ],
      'ext-a',
    );

    expect(merged.questions[0].isCorrect).toBeNull();
    expect(merged.questions[1].isCorrect).toBe(false);
    expect(merged.judged).toBe(1);
    expect(merged.correct).toBe(0);
    expect(merged.gradedBy).toEqual({ q2: 'ext-a' });
  });

  it('未知 qid 的判定被忽略（插件不能凭空造题）', () => {
    const summary = mkSummary([{ qid: 'q1' }]);
    const merged = applyQuestionGrades(summary, [{ qid: 'q-ghost', isCorrect: true }], 'ext-a');
    expect(merged.total).toBe(1);
    expect(merged.questions[0].qid).toBe('q1');
    expect(merged.judged).toBe(0);
  });

  it('不修改入参（避免调用方拿到被就地改写的旧快照）', () => {
    const summary = mkSummary([{ qid: 'q1' }]);
    const merged = applyQuestionGrades(summary, [{ qid: 'q1', isCorrect: true }], 'ext-a');
    expect(summary.questions[0].isCorrect).toBeNull();
    expect(merged.questions[0].isCorrect).toBe(true);
  });

  it('splitCollector 按第一个冒号切分，边界情况返回 null', () => {
    expect(splitCollector('@openlearn/plugin-builtin:answer-detail-probe')).toEqual({
      owner: '@openlearn/plugin-builtin',
      id: 'answer-detail-probe',
    });
    expect(splitCollector('ext-a:p')).toEqual({ owner: 'ext-a', id: 'p' });
    expect(splitCollector(':p')).toBeNull();
    expect(splitCollector('ext-a:')).toBeNull();
    expect(splitCollector('nocolon')).toBeNull();
    expect(splitCollector(undefined)).toBeNull();
  });
});
