/**
 * 学情诊断与随堂测验/错题分析领域服务 (DiagnosticService / MistakeService)
 *
 * 承载随堂测验判定与原子提交流水、课前错题卡点归集与自适应教学建议、
 * 分层掌握画像（Mastered/Consolidating/NeedSupport）、课堂卓越答题者榜单计算（支持优雅降级回退），
 * 以及结课通票（Exit Ticket）困惑概念分析与破冰心态统计。
 * 独立于 Express HTTP 传输层，可直接注入内存/隔离 SQLite 进行无状态单元测试。
 */
import { randomUUID } from 'crypto';
import type Database from 'better-sqlite3';
import { kernelContainer } from '../../packages/core/kernel/index.js';
import { CLASSROOM_EVENTS, publishClassroomEvent } from '../classroom-events.js';
import { resolveElementStageId, enforceStageAccess } from '../../packages/core/lesson-engine/stage-resolver.js';
import { defaultStageGuardPipeline } from '../../packages/core/lesson-engine/stage-guard-pipeline.js';
import { IStageGuardServiceToken } from '../../packages/core/di/interfaces.js';
import { gradeQuizSubmission, resolveCorrectIndex } from '../../packages/core/whiteboard/quiz-answer.js';
import { TtlReadCache, type CacheStats, invalidateClassroomReadCache } from '../utils/ttl-cache.js';

export const VALID_ICEBREAKER_MOODS = ['fullPower', 'needCoffee', 'needHelp'] as const;
export type IcebreakerMood = (typeof VALID_ICEBREAKER_MOODS)[number];

export interface TopMistakeItem {
  rank: number;
  concept: string;
  mistakeRate: number;
  sampleQuestion: string;
  pedagogicalAdvice: string;
  status: 'high_priority' | 'medium_priority' | 'low_priority';
}

export interface PreClassDiagnosticResult {
  lessonId: string;
  lessonTitle: string;
  prepSummary: {
    totalStudents: number;
    completedCount: number;
    pendingCount: number;
    completionRate: number;
    /** 白板事件流没有真实用时数据：无值时为 null（前端显示「—」），绝不编造 */
    averageTimeSpentMins: number | null;
  };
  topMistakes: TopMistakeItem[];
  studentDistribution: {
    tierA_mastered: number;
    tierB_consolidating: number;
    tierC_needSupport: number;
  };
  icebreakerStats: IcebreakerStats;
}

export interface IcebreakerStats {
  fullPower: number;
  needCoffee: number;
  needHelp: number;
}

export interface QuizSubmitParams {
  lessonId: string;
  elementId: string;
  studentId: string;
  studentName?: string | null;
  answer: any;
  timeSpentMs?: number;
  role?: string;
  skipStageGuard?: boolean;
}

export interface QuizSubmitResult {
  success: boolean;
  isCorrect: boolean;
  score: number;
  studentId: string;
  /**
   * 该题正确答案的选项索引（Issue #107）。`null` 表示题目还没设置正确答案、无法判分。
   * 只在**提交之后**回传：学生端据此高亮正确选项，不必从元素 payload 里读答案。
   */
  correctIndex?: number | null;
}

export interface QuizCountItem {
  elementId: string;
  submissionCount: number;
}

export interface QuizDetailSubmission {
  answer: any;
  score: number;
  time: number;
  studentName: string | null;
  isCorrect: boolean;
  timeSpentMs: number;
}

export interface QuizDetailItem {
  elementId: string;
  question: string;
  options: any[];
  correctAnswer: any | null;
  submissions: Record<string, QuizDetailSubmission>;
  submissionCount: number;
}

export interface TopPerformerStudent {
  rank: number;
  studentId: string;
  studentName: string;
  cumulativeScore: number;
  totalQuizzesAnswered: number;
  correctCount: number;
  accuracy: number;
  avgTimeSpentMs: number;
  lastSubmittedAt: number;
}

export interface TopPerformersResult {
  success: boolean;
  lessonId?: string;
  topPerformers: TopPerformerStudent[];
  summary: {
    totalParticipants: number;
    totalResponses: number;
    averageScore: number;
  };
}

export class DiagnosticService {
  private readonly classIcebreakerMap = new Map<string, IcebreakerStats>();
  private readonly cache: TtlReadCache<any>;

  constructor(
    private readonly db: Database.Database = kernelContainer.db,
    private readonly eventPublisher: typeof publishClassroomEvent = publishClassroomEvent,
    private readonly readDb?: Database.Database,
    cacheOptions?: { defaultTtlMs?: number; maxEntries?: number },
  ) {
    this.cache = new TtlReadCache<any>({
      defaultTtlMs: cacheOptions?.defaultTtlMs ?? 3000,
      maxEntries: cacheOptions?.maxEntries ?? 1024,
    });
  }

  private get reader(): Database.Database {
    return this.readDb || kernelContainer.getReadDb({ priority: 'heavy' }) || this.db;
  }

  /**
   * 获取当前缓存统计与命中率（供运维与压测观测）
   */
  public getCacheStats(): CacheStats {
    return this.cache.getStats();
  }

  /**
   * 失效课节级相关聚合与学情只读缓存（写事件主动失效）
   */
  public invalidateLessonCache(lessonId: string): void {
    this.cache.invalidatePrefix(`tp:${lessonId}:`);
    this.cache.invalidatePrefix('tp:global:');
    this.cache.invalidate(`quiz-counts:${lessonId}`);
    this.cache.invalidate(`quiz-subs:${lessonId}`);
    this.cache.invalidatePrefix(`preclass:${lessonId}:`);
    this.cache.invalidate(`mistakes:${lessonId}`);
    invalidateClassroomReadCache(lessonId);
  }

  /**
   * 清空全部只读缓存
   */
  public clearCache(): void {
    this.cache.clear();
  }

  /**
   * 重置只读缓存计数器
   */
  public resetCacheStats(): void {
    this.cache.resetStats();
  }

  // ── 1. 课前学情诊断与错题卡点归集 (Pre-Class Diagnostic & Top Mistakes) ────────

  /**
   * 获取课前学情诊断综合报表（课前完成度、错题排行、分层掌握、破冰心态）
   */
  public getPreClassDiagnostic(lessonId: string, classId?: string): PreClassDiagnosticResult {
    const cacheKey = `preclass:${lessonId}:${classId || 'all'}`;
    return this.cache.getOrCompute(cacheKey, () => {
      const lesson = this.reader.prepare('SELECT id, title, content FROM lessons WHERE id = ?').get(lessonId) as
        { id: string; title: string; content?: string } | undefined;

      if (!lesson) {
        const err = new Error('Lesson not found') as any;
        err.status = 404;
        throw err;
      }

      // 获取班级总学生数：无 classId 或班级无名单时分母为 0，完成率随之 0 ——
      // 不再凭空回退 32 人（Issue #244，编造分母会让完成率呈现貌似真实的统计）
      let totalStudents = 0;
      if (classId) {
        const countRow = this.reader
          .prepare('SELECT COUNT(*) as count FROM class_students WHERE class_id = ?')
          .get(classId) as { count: number } | undefined;
        if (countRow && countRow.count > 0) {
          totalStudents = countRow.count;
        }
      }

      // 查询学生真实预习进度记录
      let completedCount: number;
      try {
        const progRows = this.reader
          .prepare(
            `
        SELECT COUNT(*) as completed
        FROM student_lesson_progress
        WHERE lesson_id = ? AND progress_percent >= 80
      `,
          )
          .get(lessonId) as { completed?: number } | undefined;
        completedCount = Math.min(totalStudents, Number(progRows?.completed) || 0);
      } catch {
        completedCount = 0;
      }

      const completionRate = totalStudents > 0 ? Math.round((completedCount / totalStudents) * 100) : 0;

      // 真实聚合该课节对应的前置答题错题卡点（无错题则返回空数组）
      const topMistakes = this.getLessonMistakes(lessonId);

      // 班级真实破冰心态统计
      const icebreakerStats = this.getIcebreakerStats(classId, lessonId);

      // 真实分层分布统计
      let tierA_mastered = 0;
      let tierB_consolidating = 0;
      let tierC_needSupport = 0;
      try {
        const tiers = this.reader
          .prepare(
            `
        SELECT 
          SUM(CASE WHEN progress_percent >= 90 THEN 1 ELSE 0 END) as tier_a,
          SUM(CASE WHEN progress_percent >= 60 AND progress_percent < 90 THEN 1 ELSE 0 END) as tier_b,
          SUM(CASE WHEN progress_percent < 60 THEN 1 ELSE 0 END) as tier_c
        FROM student_lesson_progress
        WHERE lesson_id = ?
      `,
          )
          .get(lessonId) as { tier_a?: number; tier_b?: number; tier_c?: number } | undefined;
        tierA_mastered = Number(tiers?.tier_a) || 0;
        tierB_consolidating = Number(tiers?.tier_b) || 0;
        tierC_needSupport = Number(tiers?.tier_c) || 0;
      } catch {
        // 容错默认 0
      }

      return {
        lessonId,
        lessonTitle: lesson.title,
        prepSummary: {
          totalStudents,
          completedCount,
          pendingCount: Math.max(0, totalStudents - completedCount),
          completionRate,
          // 白板事件流没有真实用时来源：置 null 而非写死 15 分钟（Issue #244）
          averageTimeSpentMins: null,
        },
        topMistakes,
        studentDistribution: {
          tierA_mastered,
          tierB_consolidating,
          tierC_needSupport,
        },
        icebreakerStats,
      };
    });
  }

  /**
   * 聚合课节答题错题卡点 Top 3
   */
  public getLessonMistakes(lessonId: string): TopMistakeItem[] {
    return this.cache.getOrCompute(`mistakes:${lessonId}`, () => {
      try {
        const mistakeRows = this.reader
          .prepare(
            `
        SELECT 
          s.element_id,
          we.data as element_data,
          COUNT(*) as total_attempts,
          SUM(CASE WHEN s.is_correct = 0 THEN 1 ELSE 0 END) as wrong_count
        FROM lesson_quiz_submissions s
        LEFT JOIN whiteboard_elements we ON s.element_id = we.id AND s.lesson_id = we.lesson_id
        WHERE s.lesson_id = ? AND s.id NOT LIKE 'sim-quiz-%'
        GROUP BY s.element_id
        HAVING wrong_count > 0
        ORDER BY (wrong_count * 1.0 / total_attempts) DESC
        LIMIT 3
      `,
          )
          .all(lessonId) as Array<{
          element_id: string;
          element_data: string | null;
          total_attempts: number;
          wrong_count: number;
        }>;

        if (!Array.isArray(mistakeRows) || mistakeRows.length === 0) {
          return [];
        }

        return mistakeRows.map((r, idx) => {
          let concept = `难点题 #${idx + 1}`;
          if (r.element_data) {
            try {
              const parsed = JSON.parse(r.element_data);
              if (parsed.question && typeof parsed.question === 'string') {
                concept = parsed.question;
              }
            } catch {
              // fallback
            }
          }

          const mistakeRate = Math.round((r.wrong_count / r.total_attempts) * 100);
          return {
            rank: idx + 1,
            concept,
            mistakeRate,
            sampleQuestion: `前置测验错题（共 ${r.total_attempts} 人作答，${r.wrong_count} 人出错）`,
            pedagogicalAdvice:
              mistakeRate >= 50
                ? '建议课中开篇安排 3-5 分钟微探究直击前置卡点'
                : '建议在讲解对应环节利用白板进行针对性答疑',
            status: mistakeRate >= 50 ? 'high_priority' : mistakeRate >= 30 ? 'medium_priority' : 'low_priority',
          };
        });
      } catch {
        return [];
      }
    });
  }

  /**
   * 记录学生课前破冰心态打卡（数据库持久化，按学生+课次/日期幂等去重覆盖）
   */
  public recordIcebreakerCheckin(
    classId: string,
    mood: string,
    studentId?: string,
    lessonId?: string,
  ): IcebreakerStats {
    if (!VALID_ICEBREAKER_MOODS.includes(mood as IcebreakerMood)) {
      const err = new Error(`Invalid mood: ${mood}. Expected one of: ${VALID_ICEBREAKER_MOODS.join(', ')}`) as any;
      err.status = 400;
      throw err;
    }

    const now = Date.now();
    const checkinDate = new Date().toISOString().slice(0, 10);
    const resolvedLessonId = lessonId?.trim() || null;
    const resolvedStudentId = studentId?.trim() || randomUUID();
    const scopeKey = resolvedLessonId ? `lesson:${resolvedLessonId}` : `date:${checkinDate}`;

    try {
      const id = randomUUID();
      this.db
        .prepare(
          `INSERT INTO icebreaker_checkins (
            id, class_id, lesson_id, scope_key, student_id, mood, checkin_date, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(class_id, scope_key, student_id) DO UPDATE SET
            mood = excluded.mood,
            lesson_id = COALESCE(excluded.lesson_id, icebreaker_checkins.lesson_id),
            updated_at = excluded.updated_at`,
        )
        .run(id, classId, resolvedLessonId, scopeKey, resolvedStudentId, mood, checkinDate, now, now);
    } catch {
      // 容错降级回退到内存 Map
      const current = this.classIcebreakerMap.get(classId) || { fullPower: 0, needCoffee: 0, needHelp: 0 };
      if (mood === 'fullPower') current.fullPower += 1;
      else if (mood === 'needCoffee') current.needCoffee += 1;
      else if (mood === 'needHelp') current.needHelp += 1;
      this.classIcebreakerMap.set(classId, current);
      if (resolvedLessonId) {
        this.cache.invalidatePrefix(`preclass:${resolvedLessonId}:`);
      }
      return { ...current };
    }

    if (resolvedLessonId) {
      this.cache.invalidatePrefix(`preclass:${resolvedLessonId}:`);
    }
    return this.getIcebreakerStats(classId, resolvedLessonId || undefined);
  }

  /**
   * 获取班级破冰心态统计（基于数据库真实数据聚合）
   */
  public getIcebreakerStats(classId?: string, lessonId?: string): IcebreakerStats {
    if (!classId) {
      return { fullPower: 0, needCoffee: 0, needHelp: 0 };
    }

    try {
      const checkinDate = new Date().toISOString().slice(0, 10);
      let rows: Array<{ mood: string; cnt: number }>;

      if (lessonId) {
        rows = this.reader
          .prepare(
            `SELECT mood, COUNT(*) as cnt
             FROM icebreaker_checkins
             WHERE class_id = ? AND (lesson_id = ? OR (lesson_id IS NULL AND checkin_date = ?))
             GROUP BY mood`,
          )
          .all(classId, lessonId, checkinDate) as Array<{ mood: string; cnt: number }>;
      } else {
        rows = this.reader
          .prepare(
            `SELECT mood, COUNT(*) as cnt
             FROM icebreaker_checkins
             WHERE class_id = ? AND checkin_date = ?
             GROUP BY mood`,
          )
          .all(classId, checkinDate) as Array<{ mood: string; cnt: number }>;
      }

      const stats: IcebreakerStats = { fullPower: 0, needCoffee: 0, needHelp: 0 };
      for (const r of rows) {
        if (r.mood === 'fullPower') stats.fullPower = Number(r.cnt) || 0;
        else if (r.mood === 'needCoffee') stats.needCoffee = Number(r.cnt) || 0;
        else if (r.mood === 'needHelp') stats.needHelp = Number(r.cnt) || 0;
      }
      return stats;
    } catch {
      const current = this.classIcebreakerMap.get(classId);
      return current ? { ...current } : { fullPower: 0, needCoffee: 0, needHelp: 0 };
    }
  }

  // ── 2. 随堂测验提交与批改 (Quiz Submissions & Grading Engine) ───────────────────

  /**
   * 提交随堂测验作答并进行原子判分与落库
   */
  public async submitQuiz(params: QuizSubmitParams): Promise<QuizSubmitResult> {
    const { lessonId, elementId, studentId, studentName, answer, timeSpentMs = 0 } = params;

    if (!elementId || answer === undefined) {
      const err = new Error('Missing elementId or answer') as any;
      err.status = 400;
      throw err;
    }

    // 1. 查询白板测验元素以获取题面和正确答案
    const row = this.db
      .prepare('SELECT data FROM whiteboard_elements WHERE id = ? AND lesson_id = ?')
      .get(elementId, lessonId) as { data: string } | undefined;

    if (!row) {
      const err = new Error('Quiz element not found') as any;
      err.status = 404;
      throw err;
    }

    let dataObj: any;
    try {
      dataObj = JSON.parse(row.data);
    } catch {
      dataObj = {};
    }

    // 1.5 环节门禁校验 (StageGuard 资源级物理强门禁)
    if (!params.skipStageGuard && params.role !== 'teacher' && params.role !== 'administrator') {
      const stageId = resolveElementStageId(this.db, lessonId, elementId, dataObj);
      if (stageId) {
        let pipeline: any;
        try {
          pipeline = await kernelContainer.serviceRegistry.resolve(IStageGuardServiceToken);
        } catch {
          // ignore
        }
        pipeline = pipeline || defaultStageGuardPipeline;
        await enforceStageAccess(pipeline, {
          studentId,
          lessonId,
          stageId,
          elementId,
          action: 'quiz_submit',
        });
      }
    }

    // 2. 判定正误与计算得分（Issue #107：以选项索引 correctIndex 为权威，
    //    旧数据只有 correctAnswer（选项文本 / 字母 / 数字）时自动换算成索引）
    const grade = gradeQuizSubmission(dataObj, answer);
    const { isCorrect, score } = grade;

    // 3. 首次提交即定分（Issue #223）
    //
    //     此前是 upsert 覆盖：学生提交一次即可在响应里拿到 correctIndex（提交后回传
    //     答案解析，是既有的产品设计），再用正确选项重交一次即可把分数改成满分。
    //     改为「首次提交即定分」：已有提交时直接返回落库结果，既不覆盖分数，
    //     也不重复派发作答事件（大屏统计不会被重复提交刷屏）。
    const existingSubmission = this.db
      .prepare(
        'SELECT score, is_correct FROM lesson_quiz_submissions WHERE lesson_id = ? AND element_id = ? AND student_id = ?',
      )
      .get(lessonId, elementId, studentId) as { score: number; is_correct: number } | undefined;

    if (existingSubmission) {
      return {
        success: true,
        isCorrect: existingSubmission.is_correct === 1,
        score: existingSubmission.score,
        studentId,
        // 已提交过的学生仍可查看答案解析（沿用既有设计）
        correctIndex: grade.correctIndex,
      };
    }

    this.db
      .prepare(
        `INSERT INTO lesson_quiz_submissions
           (id, lesson_id, element_id, student_id, student_name, answer, score, is_correct, time_spent_ms, submitted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(lesson_id, element_id, student_id) DO NOTHING`,
      )
      .run(
        `lqs-${lessonId}-${elementId}-${studentId}`,
        lessonId,
        elementId,
        studentId,
        studentName || null,
        typeof answer === 'string' ? answer : JSON.stringify(answer),
        score,
        isCorrect ? 1 : 0,
        Number(timeSpentMs) || 0,
        Date.now(),
      );

    // 写入成功后立即失效当前课节及相关聚合缓存
    this.invalidateLessonCache(lessonId);

    // 4. 派发随堂作答事件
    //
    // Issue #414：whiteboard.quiz_answered 自 v0.6.0 起标为弃用，但平台此前
    // 只发旧事件、从未发布过声明的替代品 quiz.answered —— 按弃用提示迁移的
    // 插件会收不到任何事件。这里在兼容窗口内双发：
    //   - quiz.answered            规范化事件（新插件订阅）
    //   - whiteboard.quiz_answered 旧事件（0.8.0 移除）
    // Socket 投递仍由 event-routing 的旧事件路由负责，客户端不会收到重复推送。
    const quizAnsweredPayload = {
      lessonId,
      elementId,
      studentId,
      studentName: studentName || null,
      answer,
      score,
      isCorrect,
      time: Date.now(),
      // 不下发答案（Issue #223）：该事件投递给**课节房间 + 班级房间**，全班学生都会收到。
      // 带着 correctAnswer / correctIndex 广播，等于把答案实时发给每一个学生 ——
      // 学生只要等别人答完就能拿到正确答案，在自己作答前抢先提交。
      // 教师大屏的「正确答案」高亮来自白板元素 payload（教师端不脱敏），不依赖本事件。
      question: dataObj.question || null,
    };

    for (const eventType of [CLASSROOM_EVENTS.QUIZ_ANSWERED, CLASSROOM_EVENTS.WHITEBOARD_QUIZ_ANSWERED]) {
      try {
        await this.eventPublisher(eventType, quizAnsweredPayload, { correlationId: lessonId });
      } catch (e: any) {
        console.warn(`[DiagnosticService] Failed to publish ${eventType}:`, e?.message);
      }
    }

    return {
      success: true,
      isCorrect,
      score,
      studentId,
      // 已提交后才回传正确答案索引：学生端据此高亮正确选项，无需从 payload 里读
      correctIndex: grade.correctIndex,
    };
  }

  /**
   * 获取课节所有测验题目的作答人数统计（轻量安全查询）
   */
  public getQuizCounts(lessonId: string): QuizCountItem[] {
    return this.cache.getOrCompute(`quiz-counts:${lessonId}`, () => {
      const rows = this.reader
        .prepare(
          'SELECT element_id, COUNT(*) AS n FROM lesson_quiz_submissions WHERE lesson_id = ? GROUP BY element_id',
        )
        .all(lessonId) as Array<{ element_id: string; n: number }>;

      return rows.map((r) => ({
        elementId: r.element_id,
        submissionCount: r.n,
      }));
    });
  }

  /**
   * 获取课节测验题目的详细作答记录（教师/管理员视角，包含答案与逐生详情）
   */
  public getQuizSubmissions(lessonId: string): QuizDetailItem[] {
    return this.cache.getOrCompute(`quiz-subs:${lessonId}`, () => {
      const elements = this.reader
        .prepare('SELECT id, type, data FROM whiteboard_elements WHERE lesson_id = ? AND type = ?')
        .all(lessonId, 'quiz') as Array<{ id: string; type: string; data: string }>;

      let relationalRows: Array<{
        element_id: string;
        student_id: string;
        student_name: string | null;
        answer: string;
        score: number;
        is_correct: number;
        time_spent_ms: number;
        submitted_at: number;
      }> = [];

      try {
        relationalRows = this.reader
          .prepare(
            `SELECT element_id, student_id, student_name, answer, score, is_correct, time_spent_ms, submitted_at
             FROM lesson_quiz_submissions
             WHERE lesson_id = ?`,
          )
          .all(lessonId) as any[];
      } catch {
        // 容错回退
      }

      const relByElement = new Map<string, typeof relationalRows>();
      for (const row of relationalRows) {
        let list = relByElement.get(row.element_id);
        if (!list) {
          list = [];
          relByElement.set(row.element_id, list);
        }
        list.push(row);
      }

      return elements.map((el) => {
        let parsed: any;
        try {
          parsed = JSON.parse(el.data);
        } catch {
          parsed = {};
        }

        const submissions: Record<string, QuizDetailSubmission> = { ...(parsed.submissions || {}) };
        const rows = relByElement.get(el.id) || [];
        for (const row of rows) {
          let parsedAnswer: any = row.answer;
          try {
            parsedAnswer = JSON.parse(row.answer);
          } catch {
            // 保持原字符串
          }
          submissions[row.student_id] = {
            answer: parsedAnswer,
            score: row.score,
            time: row.submitted_at,
            studentName: row.student_name,
            isCorrect: row.is_correct === 1,
            timeSpentMs: row.time_spent_ms,
          };
        }

        return {
          elementId: el.id,
          question: parsed.question || '',
          options: parsed.options || [],
          // Issue #107：索引为权威，correctAnswer 保持向后兼容（可能由索引推导）
          correctIndex: resolveCorrectIndex(parsed),
          correctAnswer: parsed.correctAnswer || null,
          submissions,
          submissionCount: Object.keys(submissions).length,
        };
      });
    });
  }

  // ── 3. 学情榜单与卓越答题者计算 (Top Performers Engine) ───────────────────────

  /**
   * 查询课节或全局卓越答题者榜单（包含双源摄取与优雅降级，支持班级过滤）
   */
  public getTopPerformers(lessonId?: string, limit = 5, classId?: string): TopPerformersResult {
    const safeLimit = Math.min(20, Math.max(1, limit));
    const cacheKey = `tp:${lessonId || 'global'}:${classId || 'all'}:${safeLimit}`;

    return this.cache.getOrCompute(cacheKey, () => {
      if (lessonId) {
        return this.getLessonTopPerformers(lessonId, safeLimit, classId);
      }
      return this.getGlobalTopPerformers(safeLimit, classId);
    });
  }

  private getLessonTopPerformers(lessonId: string, limit: number, classId?: string): TopPerformersResult {
    // 1. 从关系型 lesson_quiz_submissions 表查询当前课节学生的累计得分与作答统计
    // 过滤掉模拟假数据 (id NOT LIKE 'sim-quiz-%')，并支持按 classId 过滤
    let rows: any[] = [];
    const classFilter = classId ? 'AND s.student_id IN (SELECT student_id FROM class_students WHERE class_id = ?)' : '';
    const queryParams = classId ? [lessonId, classId, limit] : [lessonId, limit];

    try {
      rows = this.reader
        .prepare(
          `
        SELECT 
          s.student_id,
          COALESCE(s.student_name, stu.name, s.student_id) as student_name,
          SUM(s.score) as cumulative_score,
          COUNT(s.id) as total_quizzes_answered,
          SUM(s.is_correct) as correct_count,
          ROUND(AVG(s.is_correct) * 100, 1) as accuracy,
          ROUND(AVG(s.time_spent_ms), 0) as avg_time_spent_ms,
          MAX(s.submitted_at) as last_submitted_at
        FROM lesson_quiz_submissions s
        LEFT JOIN students stu ON s.student_id = stu.id
        WHERE s.lesson_id = ? AND s.id NOT LIKE 'sim-quiz-%'
        ${classFilter}
        GROUP BY s.student_id
        ORDER BY cumulative_score DESC, accuracy DESC, correct_count DESC
        LIMIT ?
      `,
        )
        .all(...queryParams) as any[];
    } catch (err: any) {
      console.warn('[DiagnosticService:top-performers] query from lesson_quiz_submissions failed:', err?.message);
    }

    // 2. 如果关系表暂时无作答数据，补充从 whiteboard_elements (type='quiz') 摄取聚合降级
    if (!rows || rows.length === 0) {
      try {
        const quizElements = this.reader
          .prepare("SELECT data FROM whiteboard_elements WHERE lesson_id = ? AND type = 'quiz'")
          .all(lessonId) as Array<{ data: string }>;

        if (quizElements.length > 0) {
          let classStudentSet: Set<string> | null = null;
          if (classId) {
            const classStus = this.reader
              .prepare('SELECT student_id FROM class_students WHERE class_id = ?')
              .all(classId) as Array<{ student_id: string }>;
            classStudentSet = new Set(classStus.map((c) => c.student_id));
          }

          const studentMap: Record<
            string,
            {
              studentId: string;
              studentName: string;
              cumulativeScore: number;
              totalQuizzesAnswered: number;
              correctCount: number;
              lastSubmittedAt: number;
            }
          > = {};

          for (const el of quizElements) {
            try {
              const parsed = JSON.parse(el.data || '{}');
              const subs = parsed.submissions || {};
              for (const [stId, subData] of Object.entries(subs) as [string, any][]) {
                if (classStudentSet && !classStudentSet.has(stId)) {
                  continue;
                }
                if (!studentMap[stId]) {
                  const stRow = this.reader.prepare('SELECT name FROM students WHERE id = ?').get(stId) as any;
                  studentMap[stId] = {
                    studentId: stId,
                    studentName: stRow?.name || stId,
                    cumulativeScore: 0,
                    totalQuizzesAnswered: 0,
                    correctCount: 0,
                    lastSubmittedAt: subData.time || Date.now(),
                  };
                }
                // Issue #107：历史提交可能没写 score，兜底判分同样走索引归一化
                const score =
                  typeof subData.score === 'number' ? subData.score : gradeQuizSubmission(parsed, subData.answer).score;
                studentMap[stId].cumulativeScore += score;
                studentMap[stId].totalQuizzesAnswered += 1;
                if (score > 0) studentMap[stId].correctCount += 1;
                if (subData.time && subData.time > studentMap[stId].lastSubmittedAt) {
                  studentMap[stId].lastSubmittedAt = subData.time;
                }
              }
            } catch {
              // ignore json parse error
            }
          }

          rows = Object.values(studentMap)
            .map((s) => ({
              student_id: s.studentId,
              student_name: s.studentName,
              cumulative_score: s.cumulativeScore,
              total_quizzes_answered: s.totalQuizzesAnswered,
              correct_count: s.correctCount,
              accuracy: s.totalQuizzesAnswered > 0 ? Math.round((s.correctCount / s.totalQuizzesAnswered) * 100) : 0,
              // v0.6.1 数据真实性：白板事件流无真实耗时，置 null（客户端显示 —）
              avg_time_spent_ms: null as number | null,
              last_submitted_at: s.lastSubmittedAt,
            }))
            .sort((a, b) => b.cumulative_score - a.cumulative_score || b.accuracy - a.accuracy)
            .slice(0, limit);
        }
      } catch {
        // ignore fallback errors
      }
    }

    // 3. 统计全班答题总览
    let totalResponses = 0;
    let averageScore = 0;
    try {
      const stats = classId
        ? (this.reader
            .prepare(
              `SELECT COUNT(*) as count, AVG(score) as avg_score 
               FROM lesson_quiz_submissions s 
               WHERE s.lesson_id = ? AND s.id NOT LIKE 'sim-quiz-%' 
                 AND s.student_id IN (SELECT student_id FROM class_students WHERE class_id = ?)`,
            )
            .get(lessonId, classId) as any)
        : (this.reader
            .prepare(
              "SELECT COUNT(*) as count, AVG(score) as avg_score FROM lesson_quiz_submissions WHERE lesson_id = ? AND id NOT LIKE 'sim-quiz-%'",
            )
            .get(lessonId) as any);
      totalResponses = stats?.count || 0;
      averageScore = Math.round(stats?.avg_score || 0);
    } catch {
      // ignore
    }

    return {
      success: true,
      lessonId,
      topPerformers: (rows || []).map((r, index) => ({
        rank: index + 1,
        studentId: r.student_id,
        studentName: r.student_name || `Student ${String(r.student_id).slice(-4)}`,
        cumulativeScore: Number(r.cumulative_score) || 0,
        totalQuizzesAnswered: Number(r.total_quizzes_answered) || 0,
        correctCount: Number(r.correct_count) || 0,
        accuracy: Number(r.accuracy) || 0,
        avgTimeSpentMs: Number(r.avg_time_spent_ms) || 0,
        lastSubmittedAt: Number(r.last_submitted_at) || Date.now(),
      })),
      summary: {
        totalParticipants: rows ? rows.length : 0,
        totalResponses,
        averageScore,
      },
    };
  }

  private getGlobalTopPerformers(limit: number, classId?: string): TopPerformersResult {
    const classFilter = classId
      ? "WHERE s.id NOT LIKE 'sim-quiz-%' AND s.student_id IN (SELECT student_id FROM class_students WHERE class_id = ?)"
      : "WHERE s.id NOT LIKE 'sim-quiz-%'";
    const queryParams = classId ? [classId, limit] : [limit];

    const rows = this.reader
      .prepare(
        `
      SELECT 
        s.student_id,
        COALESCE(s.student_name, stu.name, s.student_id) as student_name,
        SUM(s.score) as cumulative_score,
        COUNT(s.id) as total_quizzes_answered,
        SUM(s.is_correct) as correct_count,
        ROUND(AVG(s.is_correct) * 100, 1) as accuracy,
        ROUND(AVG(s.time_spent_ms), 0) as avg_time_spent_ms,
        MAX(s.submitted_at) as last_submitted_at
      FROM lesson_quiz_submissions s
      LEFT JOIN students stu ON s.student_id = stu.id
      ${classFilter}
      GROUP BY s.student_id
      ORDER BY cumulative_score DESC, accuracy DESC, correct_count DESC
      LIMIT ?
    `,
      )
      .all(...queryParams) as any[];

    return {
      success: true,
      topPerformers: (rows || []).map((r, index) => ({
        rank: index + 1,
        studentId: r.student_id,
        studentName: r.student_name || `Student ${String(r.student_id).slice(-4)}`,
        cumulativeScore: Number(r.cumulative_score) || 0,
        totalQuizzesAnswered: Number(r.total_quizzes_answered) || 0,
        correctCount: Number(r.correct_count) || 0,
        accuracy: Number(r.accuracy) || 0,
        avgTimeSpentMs: Number(r.avg_time_spent_ms) || 0,
        lastSubmittedAt: Number(r.last_submitted_at) || Date.now(),
      })),
      summary: {
        totalParticipants: rows.length,
        totalResponses: rows.reduce((acc, cur) => acc + (Number(cur.total_quizzes_answered) || 0), 0),
        averageScore:
          rows.length > 0
            ? Math.round(rows.reduce((acc, cur) => acc + (Number(cur.cumulative_score) || 0), 0) / rows.length)
            : 0,
      },
    };
  }

  /**
   * 模拟生成课堂随堂测验作答（供公开课演练或测试调试）
   */
  public async simulateQuizResponses(
    lessonId: string,
    onSimulated?: (eventPayload: any) => void,
  ): Promise<Array<{ studentId: string; name: string; score: number; isCorrect: boolean }>> {
    const studentsList = this.db.prepare('SELECT id, name FROM students LIMIT 8').all() as Array<{
      id: string;
      name: string;
    }>;

    if (studentsList.length === 0) {
      const err = new Error('No students found in system') as any;
      err.status = 400;
      throw err;
    }

    const dummyElementId = `quiz_sim_${Date.now()}`;
    const questions = [
      'Newton Second Law F=ma',
      'Kinetic Energy Formula 1/2mv^2',
      'Gravitational Constant G',
      'Conservation of Momentum',
    ];
    const chosenQuestion = questions[Math.floor(Math.random() * questions.length)];

    const results: Array<{ studentId: string; name: string; score: number; isCorrect: boolean }> = [];
    for (const st of studentsList) {
      const isCorrect = Math.random() > 0.2;
      const score = isCorrect ? Math.floor(Math.random() * 20 + 80) : Math.floor(Math.random() * 40);
      const timeSpent = Math.floor(Math.random() * 15000 + 4000);
      const subId = `sim-quiz-${lessonId}-${st.id}-${Date.now()}`;

      try {
        this.db
          .prepare(
            `
          INSERT INTO lesson_quiz_submissions
            (id, lesson_id, element_id, student_id, student_name, answer, score, is_correct, time_spent_ms, submitted_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(lesson_id, element_id, student_id) DO UPDATE SET
            score = lesson_quiz_submissions.score + excluded.score,
            is_correct = excluded.is_correct,
            time_spent_ms = excluded.time_spent_ms,
            submitted_at = excluded.submitted_at
        `,
          )
          .run(subId, lessonId, dummyElementId, st.id, st.name, 'A', score, isCorrect ? 1 : 0, timeSpent, Date.now());
      } catch {
        // ignore conflict errors
      }

      const eventPayload = {
        lessonId,
        elementId: dummyElementId,
        studentId: st.id,
        studentName: st.name,
        answer: 'A',
        score,
        isCorrect,
        time: Date.now(),
        question: chosenQuestion,
      };

      if (onSimulated) {
        onSimulated(eventPayload);
      }

      results.push({ studentId: st.id, name: st.name, score, isCorrect });
    }

    // 模拟数据写入后失效相关聚合只读缓存
    this.invalidateLessonCache(lessonId);

    return results;
  }
}

export const diagnosticService = new DiagnosticService(
  kernelContainer.db,
  publishClassroomEvent,
  kernelContainer.getReadDb(),
);
export { DiagnosticService as MistakeService };
