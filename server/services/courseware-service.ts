/**
 * 课件管理领域服务 (CoursewareService)
 *
 * 承载微前端课件沙箱 attempt 认领状态机、原始日志归集与成绩策略计算、
 * 作答最终提交与自动成绩录入、榜单分页脱敏与内联手写课件落库。
 * 独立于 HTTP 传输层，可直接进行无状态单元测试。
 */
import crypto from 'crypto';
import type Database from 'better-sqlite3';
import { kernelContainer } from '../../packages/core/kernel/index.js';
import { CLASSROOM_EVENTS, publishClassroomEvent } from '../classroom-events.js';
import {
  aggregateAttemptScore,
  describeAggregation,
  isNonScoringEventType,
  resolveScoreConfig,
} from '../../packages/plugins/courseware-score.js';
import {
  isAnswerDetailEvent,
  normalizeAnswerDetailPayload,
  upsertAnswerDetails,
} from '../../packages/plugins/courseware-answer-details.js';
import {
  normalizeCompletionForDisplay,
  normalizeCompletionRatio,
} from '../../packages/courseware-adapters/completion.js';
import { resolveCoursewareProtocol, toSubmissionProtocol } from '../utils/courseware-protocol.js';
import type { SubmissionProtocolSource } from '../../packages/courseware-adapters/types.js';
import { extractScoreCommentCompletion } from '../utils/score-extract.js';
import { parsePagination, type Pagination } from '../utils/pagination.js';
import {
  autoRecordAttempt,
  autoRecordForLesson,
  describePromoteReason,
  findActiveLessonForStudent,
  markStudentAbsent,
  promoteAttemptToGrade,
  type AutoRecordReport,
} from '../utils/auto-record-score.js';
import { isAdministrator, isTeacher, teacherCanSeeStudent, type AccessSession } from './class-access.js';
import { appendCoursewareLinkedEvent } from './learning-surface-service.js';
import { beginCoursewareRequest, completeCoursewareRequest, hashCoursewareRequest } from './courseware-idempotency.js';

/** 预期内的自动录入跳过：每次提交都打一行会淹没真正需要排查的异常 */
const QUIET_AUTO_RECORD_REASONS = new Set<string>([
  'rule-disabled',
  'not-finished',
  'missing-score',
  'below-min-completion',
  'placeholder-student',
  'already-recorded',
]);

export interface CoursewareSessionInfo extends AccessSession {
  userId?: string;
  studentId?: string;
  username?: string;
  role?: string;
  subRole?: string;
}

export interface AdoptAttemptResult {
  attemptId: string;
  adopted: boolean;
  reused: boolean;
  role?: string;
  reason?: string;
}

export interface SubmitAttemptInput {
  score?: any;
  comment?: string;
  completion?: any;
  status?: string;
  extra?: Record<string, any>;
}

/** 桥接 SDK 的 messageId 可能出现在顶层、extra 或 payload 里（三条上报路径各自成形）。 */
function readBridgeMessageId(value: unknown): string {
  if (!value || typeof value !== 'object') return '';
  const record = value as Record<string, unknown>;
  const nested = (container: unknown): unknown =>
    container && typeof container === 'object' ? (container as Record<string, unknown>).messageId : undefined;
  for (const candidate of [record.messageId, nested(record.extra), nested(record.payload)]) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  return '';
}

function idempotencyConflictError(): Error & { status: number; code: string } {
  const err = new Error('Idempotency conflict: messageId reused with a different request payload') as Error & {
    status: number;
    code: string;
  };
  err.status = 409;
  err.code = 'idempotency_conflict';
  return err;
}

export interface AttemptListItem {
  attemptId: string;
  started_at: number;
  finished_at: number | null;
  status: string;
  coursewareId: string;
  coursewareName: string;
  coursewareUuid: string;
  studentName: string;
  studentId: string;
  score: number | null;
  comment?: string | null;
  completion: number | null;
  extra_json?: string | null;
  isPromoted: number;
}

export interface ListAttemptsResult {
  data: AttemptListItem[];
  total: number;
  page: number;
  pageSize: number;
}

export class CoursewareService {
  constructor(private readonly db: Database.Database = kernelContainer.db) {}

  /** 课件 attempt 变更的统一发布入口（log / submit / adopt 三类） */
  private async publishAttemptUpdated(attemptId: string, type: 'log' | 'submit' | 'adopt'): Promise<void> {
    await publishClassroomEvent(
      CLASSROOM_EVENTS.COURSEWARE_ATTEMPT_UPDATED,
      { attemptId, type },
      { correlationId: attemptId },
    );
  }

  /** attempt → 课件（id/uuid）的唯一查询入口 */
  private loadAttemptCourseware(attemptId: string): { id: string; uuid: string } | null {
    try {
      const row = this.db
        .prepare(
          `SELECT cw.id AS id, cw.uuid AS uuid
             FROM courseware_attempt a
             JOIN courseware cw ON a.courseware_id = cw.id
            WHERE a.id = ?`,
        )
        .get(attemptId) as { id?: string; uuid?: string } | undefined;
      return row?.id && row.uuid ? { id: row.id, uuid: row.uuid } : null;
    } catch {
      return null;
    }
  }

  /**
   * 解析一条成绩样本的真实来源：课件包协议（SCORM / xAPI / H5P / html）
   * 优先采用上报方 payload.protocol，其次按课件包协议推导。
   */
  private resolveAttemptProtocol(attemptId: string, reportedProtocol?: unknown): SubmissionProtocolSource {
    const courseware = this.loadAttemptCourseware(attemptId);
    if (!courseware) return toSubmissionProtocol('html', reportedProtocol);
    return toSubmissionProtocol(
      resolveCoursewareProtocol({ id: courseware.id, uuid: courseware.uuid }),
      reportedProtocol,
    );
  }

  // ── 1. 跨域沙箱 Attempt 归属认领 ──────────────────────────────────────────

  /**
   * 归属认领状态机。
   *
   * 背景：课件 iframe 以 `credentialless` + `sandbox` 加载，不带会话 Cookie，
   * 初始生成的 attempt 归属为 'guest' 哨兵。持有 Cookie 的宿主父窗口通过本方法认领：
   * - 教师/管理员：直接幂等放行；
   * - 已是本人 attempt：直接幂等放行；
   * - 哨兵无主 attempt（guest/teacher）：原子转移至该学生名下；
   * - 已被其他学生占用：为当前学生复用或新建独立的 active attempt，彻底杜绝串号。
   */
  public async adoptAttempt(attemptId: string, session?: CoursewareSessionInfo | null): Promise<AdoptAttemptResult> {
    if (!session) {
      const err: any = new Error('Authentication required to adopt an attempt');
      err.status = 401;
      throw err;
    }

    const attemptRow = this.db
      .prepare('SELECT id, courseware_id, student_id, status FROM courseware_attempt WHERE id = ?')
      .get(attemptId) as { id: string; courseware_id: string; student_id: string; status: string } | undefined;

    if (!attemptRow) {
      const err: any = new Error('Attempt not found');
      err.status = 404;
      throw err;
    }

    // 教师/管理员：预览用，不参与归属约束
    if (session.role === 'teacher' || session.role === 'administrator') {
      return { attemptId, adopted: false, reused: true, role: session.role };
    }

    const studentId = session.userId || session.studentId;
    if (!studentId) {
      const err: any = new Error('Session has no student identity');
      err.status = 400;
      throw err;
    }

    // 已归属当前学生 → 幂等返回
    if (attemptRow.student_id === studentId) {
      return { attemptId, adopted: false, reused: true };
    }

    // 无主 attempt（injectLmsSdk 写入的匿名/预览哨兵）→ 直接认领，保留已产生的原始流水
    const UNOWNED_OWNERS = ['guest', 'teacher', 'teacher_preview', ''];
    if (UNOWNED_OWNERS.includes(attemptRow.student_id)) {
      const info = this.db
        .prepare(
          "UPDATE courseware_attempt SET student_id = ? WHERE id = ? AND student_id IN ('guest','teacher','teacher_preview','')",
        )
        .run(studentId, attemptId);

      if (info.changes > 0) {
        await this.publishAttemptUpdated(attemptId, 'adopt');
        return { attemptId, adopted: true, reused: true };
      }
    }

    // attempt 已被其他真实学生占用 → 为当前学生复用/新建他自己的 active attempt
    let own = this.db
      .prepare('SELECT id FROM courseware_attempt WHERE courseware_id = ? AND student_id = ? AND status = ?')
      .get(attemptRow.courseware_id, studentId, 'active') as { id: string } | undefined;

    if (!own) {
      const newId = 'att_' + crypto.randomBytes(8).toString('hex');
      this.db
        .prepare(
          'INSERT INTO courseware_attempt (id, courseware_id, student_id, started_at, status) VALUES (?, ?, ?, ?, ?)',
        )
        .run(newId, attemptRow.courseware_id, studentId, Date.now(), 'active');
      own = { id: newId };
    }

    await this.publishAttemptUpdated(own.id, 'adopt');
    return {
      attemptId: own.id,
      adopted: false,
      reused: true,
      reason: 'attempt-owned-by-another-student',
    };
  }

  // ── 2. 原始作答日志记录与增量成绩归集 ──────────────────────────────────────

  public async logAttemptEvent(
    attemptId: string,
    session: CoursewareSessionInfo | null | undefined,
    eventType: string,
    payload: any,
  ): Promise<void> {
    if (!session) {
      const err: any = new Error('Authentication required');
      err.status = 401;
      throw err;
    }

    if (session.role !== 'teacher' && session.role !== 'administrator') {
      const attemptRow = this.db.prepare('SELECT student_id FROM courseware_attempt WHERE id = ?').get(attemptId) as
        { student_id: string } | undefined;
      if (attemptRow && attemptRow.student_id !== session.userId) {
        const err: any = new Error('Forbidden: Cannot modify logs for another student');
        err.status = 403;
        throw err;
      }
    }

    // 幂等：宿主网络重试会复用同一 messageId。同请求重放首次结果，
    // 同 ID 不同请求 409（避免客户端复用 ID 时静默丢数据）。
    const messageId = readBridgeMessageId(payload);
    const requestHash = messageId ? hashCoursewareRequest({ eventType, payload }) : '';
    if (messageId) {
      const begin = beginCoursewareRequest(this.db, attemptId, messageId, requestHash);
      if (begin.kind === 'replay') return;
      if (begin.kind === 'conflict') throw idempotencyConflictError();
    }

    const rawId = 'raw_' + crypto.randomBytes(8).toString('hex');
    this.db
      .prepare(
        'INSERT INTO submission_raw (id, attempt_id, event_type, payload_json, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(rawId, attemptId, eventType, JSON.stringify(payload), Date.now());

    // 双写过渡：已关联 Surface attempt 的作答，把逐事件流水同步到新表。
    // 必须在成绩归集之前写入，本次归集才能读到这条样本。
    appendCoursewareLinkedEvent(this.db, attemptId, eventType, payload);

    // 明细 / 轨迹类事件（如 `answer_detail`）：只落原始流水，**不碰** `submission_result`。
    // `extractScoreCommentCompletion` 会把载荷里的 score / points / text / completion 等键
    // 当成成绩与评语；逐题明细载荷一旦撞上这些键，就会改写官方成绩与评语（IL07DM）。
    const isDetailEvent = isNonScoringEventType(eventType);

    // P1：明细事件额外归一到 `courseware_answer_details`（每题一行、取最新态）。
    // 与 `submission_raw` 的分工：raw 是完整改答轨迹，明细表是「每题现在是什么」。
    if (isAnswerDetailEvent(eventType)) {
      const details = normalizeAnswerDetailPayload(payload);
      if (details.length > 0) {
        const collector =
          payload && typeof payload === 'object' && !Array.isArray(payload)
            ? (payload as Record<string, unknown>).collector
            : undefined;
        upsertAnswerDetails(this.db, attemptId, details, {
          source:
            typeof collector === 'string' && collector.trim() ? `probe:${collector.trim()}` : `event:${eventType}`,
        });
      }
    }

    const extracted = isDetailEvent
      ? { score: undefined, comment: undefined, completion: undefined }
      : extractScoreCommentCompletion(payload);
    const comment = extracted.comment;
    // 完成度统一收敛为 0~1 比率；历史数据里的 85 在读取侧再由 normalizeCompletionForDisplay 兜底
    const completion = normalizeCompletionRatio(extracted.completion);
    const reportedProtocol =
      payload && typeof payload === 'object' && !Array.isArray(payload)
        ? (payload as Record<string, unknown>).protocol
        : undefined;
    const protocolSource = this.resolveAttemptProtocol(attemptId, reportedProtocol);

    // 原生成绩归集：按课件成绩配置的策略从样本历史算出官方成绩
    let aggregatedScore: number | null = null;
    let aggregationExtra: Record<string, unknown> = {};
    try {
      const aggregation = aggregateAttemptScore(this.db as any, attemptId);
      if (aggregation.finalScore !== null) aggregatedScore = aggregation.finalScore;
      aggregationExtra = { score_aggregation: describeAggregation(aggregation) };
    } catch (aggErr) {
      console.warn('[courseware.log] score aggregation failed, fallback to latest score:', aggErr);
    }

    if (!isDetailEvent && (aggregatedScore !== null || comment !== undefined || completion !== undefined)) {
      let parsedScore: number | null = null;
      if (extracted.score !== undefined && extracted.score !== null) {
        const num = parseFloat(extracted.score);
        if (!isNaN(num)) parsedScore = num;
      }
      let parsedCompletion: number | null = null;
      if (completion !== undefined && completion !== null) {
        parsedCompletion = completion;
      }

      const existing = this.db.prepare('SELECT * FROM submission_result WHERE attempt_id = ?').get(attemptId) as any;

      if (!existing) {
        this.db
          .prepare(
            'INSERT INTO submission_result (id, attempt_id, score, comment, completion, extra_json) VALUES (?, ?, ?, ?, ?, ?)',
          )
          .run(
            'res_' + crypto.randomBytes(8).toString('hex'),
            attemptId,
            aggregatedScore !== null ? aggregatedScore : parsedScore,
            comment || null,
            parsedCompletion,
            JSON.stringify({
              ...(payload && typeof payload === 'object' ? payload : {}),
              ...aggregationExtra,
              protocol: protocolSource,
            }),
          );
      } else {
        const finalScore =
          aggregatedScore !== null ? aggregatedScore : parsedScore !== null ? parsedScore : existing.score;
        const finalComment = comment || existing.comment;
        const finalCompletion = parsedCompletion !== null ? parsedCompletion : existing.completion;

        let previousExtra: Record<string, unknown> = {};
        try {
          previousExtra = JSON.parse(existing.extra_json || '{}');
        } catch {}
        const mergedExtra: Record<string, unknown> = {
          ...previousExtra,
          ...(payload && typeof payload === 'object' ? payload : {}),
          ...aggregationExtra,
          protocol: protocolSource,
        };

        this.db
          .prepare(
            'UPDATE submission_result SET score = ?, comment = ?, completion = ?, extra_json = ? WHERE attempt_id = ?',
          )
          .run(finalScore, finalComment, finalCompletion, JSON.stringify(mergedExtra), attemptId);
      }
    }

    await this.publishAttemptUpdated(attemptId, 'log');
    void kernelContainer.eventBus
      .publish({
        id: 'evt_' + crypto.randomBytes(8).toString('hex'),
        type: 'courseware.event_logged',
        source: 'builtin.courseware',
        payload: { attemptId, eventType, payload },
        timestamp: Date.now(),
        correlationId: attemptId,
      })
      .catch((err) => {
        console.error('[CoursewareService] Failed to publish courseware.event_logged event:', err);
      });

    if (messageId) {
      // 只在首轮成功落库后记账；重放路径已在上方提前返回。
      completeCoursewareRequest(this.db, attemptId, messageId, requestHash, 200, JSON.stringify({ success: true }));
    }
  }

  // ── 3. 学生提交与学期成绩实时录入 ──────────────────────────────────────────

  public async submitAttempt(
    attemptId: string,
    session: CoursewareSessionInfo | null | undefined,
    normalizedActorId: string | null | undefined,
    input: SubmitAttemptInput,
  ): Promise<{ result: any; autoRecord: { recorded: boolean; reason?: string } | null }> {
    if (!session) {
      const err: any = new Error('Authentication required to submit attempt scores');
      err.status = 401;
      throw err;
    }

    const attemptRow = this.db.prepare('SELECT student_id FROM courseware_attempt WHERE id = ?').get(attemptId) as
      { student_id: string } | undefined;

    // 不存在的 attempt 不能再落 submission_raw / submission_result：
    // 否则会留下永远无法 promote、也无法归属学生的孤儿成绩行。
    if (!attemptRow) {
      const err: any = new Error('Attempt not found');
      err.status = 404;
      throw err;
    }

    if (session.role !== 'teacher' && session.role !== 'administrator') {
      if (attemptRow.student_id !== session.userId) {
        const err: any = new Error('Forbidden: Cannot submit scores for another student');
        err.status = 403;
        throw err;
      }
    }

    // 幂等必须在归属校验之后：重放结果里含分数，不能绕开「只能读自己的 attempt」。
    const messageId = readBridgeMessageId(input);
    const requestHash = messageId ? hashCoursewareRequest(input) : '';
    if (messageId) {
      const begin = beginCoursewareRequest(this.db, attemptId, messageId, requestHash);
      if (begin.kind === 'conflict') throw idempotencyConflictError();
      if (begin.kind === 'replay') {
        try {
          const body = JSON.parse(begin.body) as Record<string, unknown>;
          const { autoRecord = null, ...result } = body;
          return { result, autoRecord: autoRecord as { recorded: boolean; reason?: string } | null };
        } catch (parseErr) {
          console.warn('[courseware.submit] idempotency record unreadable, treating as first request:', parseErr);
        }
      }
    }

    let { score, comment, completion, status, extra = {} } = input;
    const extracted = extractScoreCommentCompletion({ ...input, ...extra });
    if (score === undefined || score === null) score = extracted.score;
    if (comment === undefined || comment === null) comment = extracted.comment;
    if (completion === undefined || completion === null) completion = extracted.completion;

    const courseware = this.loadAttemptCourseware(attemptId);
    const reportedProtocol =
      extra && typeof extra === 'object' && !Array.isArray(extra)
        ? (extra as Record<string, unknown>).protocol
        : undefined;
    const protocolSource = courseware
      ? toSubmissionProtocol(resolveCoursewareProtocol(courseware), reportedProtocol)
      : toSubmissionProtocol('html', reportedProtocol);

    // 满分校验（Issue IKYP8P 阶段 B）：按 courseware_score_config.raw_full_score 判定上限。
    // 归一化后的官方分由聚合层负责（raw → target_full_score），提交侧只拒绝越界原始分。
    const resolvedConfig = courseware ? resolveScoreConfig(this.db as any, courseware.id) : null;
    const rawFullScore = resolvedConfig?.config.raw_full_score ?? 100;
    const scoreCap = Number.isFinite(rawFullScore) && rawFullScore > 0 ? rawFullScore : 100;

    let parsedScore: number | null = null;
    if (score !== undefined && score !== null) {
      const num = parseFloat(score);
      // V4 纵深：伪造成绩直达落库。此前 NaN 静默忽略、超大值照收；现拒绝非有限/越界分数
      if (typeof score === 'boolean' || !Number.isFinite(num) || num < 0 || num > scoreCap + 1e-6) {
        const err: any = new Error(
          `Invalid score: must be a finite number in [0, ${scoreCap}] (courseware raw_full_score)`,
        );
        err.status = 400;
        throw err;
      }
      parsedScore = num;
    }

    // 完成度统一收敛为 0~1 比率；不再接受 0~100 混用
    let parsedCompletion: number | null = null;
    if (completion !== undefined && completion !== null) {
      const normalized = normalizeCompletionRatio(completion);
      if (normalized === null) {
        const err: any = new Error('Invalid completion: must be a finite number ratio or percentage');
        err.status = 400;
        throw err;
      }
      parsedCompletion = normalized;
    }

    const actorId =
      normalizedActorId && normalizedActorId !== 'anonymous'
        ? normalizedActorId
        : `user:${session.userId || session.studentId || 'student'}:${session.role || 'student'}`;

    const payload: Record<string, any> = { attemptId };
    if (parsedScore !== null) payload.score = parsedScore;
    if (parsedCompletion !== null) payload.completion = parsedCompletion;
    if (comment !== undefined && comment !== null) payload.comment = comment;
    if (status !== undefined && status !== null) payload.status = status;
    if (extra && typeof extra === 'object' && !Array.isArray(extra)) {
      payload.extra = { ...extra, protocol: protocolSource };
    } else {
      payload.extra = { protocol: protocolSource };
    }

    const cmd = kernelContainer.commandBus.createCommand('courseware.submit_attempt', payload, actorId);
    const result = await kernelContainer.commandBus.execute(cmd);
    await this.publishAttemptUpdated(attemptId, 'submit');

    // 自动录入（实时路径）：教师预设规则后，学生提交即刻写入学期成绩
    let autoRecord: { recorded: boolean; reason?: string } | null;
    try {
      const studentId = attemptRow?.student_id || session.userId || session.studentId;
      const activeLesson = studentId ? findActiveLessonForStudent(this.db as any, studentId) : null;
      if (activeLesson) {
        const outcome = autoRecordAttempt(this.db as any, attemptId, activeLesson);
        autoRecord = outcome.ok ? { recorded: true } : { recorded: false, reason: outcome.reason };
        if (outcome.ok) {
          console.info(
            '[courseware.submit] auto-record recorded',
            JSON.stringify({
              attemptId,
              studentId,
              lessonId: activeLesson.lessonId,
              classId: activeLesson.classId,
              assignmentId: outcome.assignmentId,
              score: outcome.score,
            }),
          );
        } else if (!QUIET_AUTO_RECORD_REASONS.has(outcome.reason as string)) {
          const line = JSON.stringify({
            attemptId,
            studentId,
            lessonId: activeLesson.lessonId,
            classId: activeLesson.classId,
            reason: outcome.reason,
            ruleSource: outcome.ruleSource,
          });
          // 这两类属于数据不一致/落库失败，需要运维可见；保护类跳过只作诊断信息
          if (outcome.reason === 'student-not-in-class' || outcome.reason === 'attempt-not-found') {
            console.warn('[courseware.submit] auto-record rejected', line);
          } else {
            console.info('[courseware.submit] auto-record skipped', line);
          }
        }
      } else {
        autoRecord = { recorded: false, reason: 'no-active-lesson' };
      }
    } catch (autoErr) {
      console.warn('[courseware.submit] auto-record skipped:', autoErr);
      autoRecord = { recorded: false, reason: 'auto-record-error' };
    }

    const responseBody = { ...(result as Record<string, unknown>), autoRecord };
    if (messageId) {
      completeCoursewareRequest(this.db, attemptId, messageId, requestHash, 200, JSON.stringify(responseBody));
    }

    return { result, autoRecord };
  }

  // ── 4. 榜单查询与脱敏投影 ──────────────────────────────────────────────────

  public listAttempts(
    queryParams: { coursewareUuid?: string; lessonId?: string; page?: any; pageSize?: any },
    sessionOrIsStaff?: AccessSession | boolean | null,
    requesterStudentId?: string,
  ): ListAttemptsResult {
    const coursewareUuid = typeof queryParams.coursewareUuid === 'string' ? queryParams.coursewareUuid.trim() : '';
    // 「已录入」徽标按课节口径判定：调用方传 lessonId 时只看该课节的作业壳，
    // 避免同一课件在别的课节/班级录入过就误标为「本课节已录入」。
    const lessonId = typeof queryParams.lessonId === 'string' ? queryParams.lessonId.trim() : '';

    let isStaff: boolean;
    let isAdmin = false;
    let isTeach = false;
    let effectiveStudentId = requesterStudentId;
    let teacherUid = '';
    let teacherUsername = '';

    if (typeof sessionOrIsStaff === 'boolean') {
      isStaff = sessionOrIsStaff;
      isAdmin = isStaff;
    } else if (sessionOrIsStaff && typeof sessionOrIsStaff === 'object') {
      isAdmin = isAdministrator(sessionOrIsStaff);
      isTeach = isTeacher(sessionOrIsStaff);
      isStaff = isAdmin || isTeach;
      if (!isStaff) {
        effectiveStudentId = sessionOrIsStaff.studentId || sessionOrIsStaff.userId || requesterStudentId;
      } else if (isTeach) {
        teacherUid = sessionOrIsStaff.userId || '';
        teacherUsername = sessionOrIsStaff.username || '';
      }
    } else {
      isStaff = false;
    }

    const baseSql = `
      SELECT a.id as attemptId, a.started_at, a.finished_at, a.status,
             cw.id as coursewareId, cw.name as coursewareName, cw.uuid as coursewareUuid,
             COALESCE(s.name, CASE WHEN a.student_id = 'teacher' THEN 'Teacher (Test)' WHEN a.student_id = 'guest' THEN 'Guest Student' ELSE a.student_id END) as studentName,
             a.student_id as studentId,
             r.score, r.comment, r.completion, r.extra_json,
             (
               SELECT COUNT(*) FROM assignment_submissions sub
               JOIN assignments ast ON sub.assignment_id = ast.id
               WHERE sub.student_id = a.student_id
                 AND ast.class_id IN (
                   SELECT cs.class_id FROM class_students cs WHERE cs.student_id = a.student_id
                 )
                 ${lessonId ? 'AND ast.lesson_id = ?' : ''}
                 AND (
                   (json_valid(COALESCE(ast.content, ''))
                     AND json_extract(ast.content, '$.coursewareUuid') = cw.uuid)
                   OR (
                     json_extract(CASE WHEN json_valid(COALESCE(ast.content, '')) THEN ast.content ELSE '{}' END, '$.coursewareUuid') IS NULL
                     AND ast.title = '互动课件: ' || cw.name
                   )
                 )
             ) as isPromoted
      FROM courseware_attempt a
      JOIN courseware cw ON a.courseware_id = cw.id
      LEFT JOIN students s ON a.student_id = s.id
      LEFT JOIN submission_result r ON a.id = r.attempt_id
    `;

    const where: string[] = [];
    const args: any[] = [];
    if (coursewareUuid) {
      where.push('cw.uuid = ?');
      args.push(coursewareUuid);
    }

    if (isAdmin) {
      // 管理员拥有全校可见性，不过滤学生
    } else if (isTeach) {
      // 教师：仅可见自己管辖班级中的学生作答，以及教师本人的自测记录（如 student_id = 'teacher' 或自身 uid）
      where.push(`(
        a.student_id = ? OR a.student_id = ? OR a.student_id = 'teacher' OR
        EXISTS (
          SELECT 1 FROM class_students cs
          JOIN classes c ON c.id = cs.class_id
          LEFT JOIN students s2 ON s2.id = cs.student_id
          WHERE (cs.student_id = a.student_id OR s2.student_number = a.student_id)
            AND (c.owner_user_id = ? OR c.owner_user_id = ?)
        )
      )`);
      args.push(teacherUid, teacherUsername, teacherUid, teacherUsername);
    } else {
      // 学生/访客：仅能查本人，若未提供有效身份则返回空
      if (effectiveStudentId) {
        where.push('a.student_id = ?');
        args.push(effectiveStudentId);
      } else {
        where.push('1 = 0');
      }
    }
    const whereSql = where.length > 0 ? ` WHERE ${where.join(' AND ')}` : '';
    const sql = `${baseSql}${whereSql} ORDER BY a.started_at DESC LIMIT ? OFFSET ?`;

    const pg: Pagination = parsePagination(queryParams as any);
    const countSql = `SELECT COUNT(*) AS n FROM courseware_attempt a JOIN courseware cw ON a.courseware_id = cw.id${whereSql}`;

    // 投影里的 isPromoted 子查询参数先于 WHERE 参数绑定
    const selectArgs = lessonId ? [lessonId] : [];
    const total = (this.db.prepare(countSql).get(...args) as any).n;
    const stmt = this.db.prepare(sql);
    const rows = stmt.all(...selectArgs, ...args, pg.isAll ? -1 : pg.pageSize, pg.offset) as AttemptListItem[];

    // 读取侧兼容历史脏数据：旧行里的 completion=85 统一投影为 0.85
    const normalizedRows = rows.map((row) => ({
      ...row,
      completion: row.completion === null ? null : normalizeCompletionForDisplay(row.completion),
    }));

    const sanitizedData = isStaff
      ? normalizedRows
      : normalizedRows.map((row) => {
          const sanitized = { ...row };
          delete sanitized.extra_json;
          delete sanitized.comment;
          return sanitized;
        });

    return {
      data: sanitizedData,
      total,
      page: pg.page,
      pageSize: pg.isAll ? total : pg.pageSize,
    };
  }

  // ── 5. 作答进度查询 ────────────────────────────────────────────────────────

  public getAttemptProgress(attemptId: string, session?: CoursewareSessionInfo | null): any {
    const owner = this.db.prepare('SELECT student_id FROM courseware_attempt WHERE id = ?').get(attemptId) as
      { student_id: string } | undefined;

    if (!owner) {
      return null;
    }

    if (session) {
      if (isAdministrator(session)) {
        // 管理员放行
      } else if (isTeacher(session)) {
        const uid = session.userId || '';
        const username = session.username || '';
        const isSelf = owner.student_id === uid || owner.student_id === username || owner.student_id === 'teacher';
        if (!isSelf && !teacherCanSeeStudent(this.db, session, owner.student_id)) {
          const err: any = new Error('Forbidden: Cannot read attempt of a student outside your classes');
          err.status = 403;
          throw err;
        }
      } else {
        const selfId = session.userId || session.studentId;
        if (owner.student_id !== selfId) {
          const err: any = new Error('Forbidden: Cannot read another student attempt');
          err.status = 403;
          throw err;
        }
      }
    }

    // P3：关联的 Surface attempt 有分时以它为准，旧 submission_result 作为回退。
    try {
      const surface = this.db
        .prepare(
          `SELECT score, auto_score, completion, state_json
             FROM learning_surface_attempts
            WHERE courseware_attempt_id = ? AND is_preview = 0
            ORDER BY updated_at DESC
            LIMIT 1`,
        )
        .get(attemptId) as
        | { score: number | null; auto_score: number | null; completion: number | null; state_json: string | null }
        | undefined;
      const surfaceScore = surface ? (surface.score ?? surface.auto_score) : null;
      if (surfaceScore !== null && surfaceScore !== undefined) {
        let surfaceExtra = {};
        try {
          surfaceExtra = JSON.parse(surface?.state_json || '{}');
        } catch {}
        return {
          score: surfaceScore,
          comment: null,
          completion:
            surface?.completion === null || surface?.completion === undefined
              ? null
              : normalizeCompletionForDisplay(surface.completion),
          extra: surfaceExtra,
        };
      }
    } catch {
      // 未迁移库没有该表时走旧链路
    }

    const result = this.db
      .prepare('SELECT score, comment, completion, extra_json FROM submission_result WHERE attempt_id = ?')
      .get(attemptId) as any;

    if (!result) {
      return null;
    }

    let extra = {};
    try {
      extra = JSON.parse(result.extra_json || '{}');
    } catch {}

    return {
      score: result.score,
      comment: result.comment,
      completion: result.completion === null ? null : normalizeCompletionForDisplay(result.completion),
      extra,
    };
  }

  // ── 6. 手写内联课件落库 ────────────────────────────────────────────────────

  public saveInlineCourseware(code: string): string {
    if (!code || !code.trim()) {
      const err: any = new Error('Missing code');
      err.status = 400;
      throw err;
    }

    if (code.length > 512 * 1024) {
      const err: any = new Error('Inline courseware too large (512KB max)');
      err.status = 413;
      throw err;
    }

    const hash = crypto.createHash('sha256').update(code).digest('hex').slice(0, 16);
    const uuid = `inline-${hash}`;
    const existing = this.db.prepare('SELECT id FROM system_resources WHERE id = ?').get(uuid);

    if (!existing) {
      this.db
        .prepare('INSERT OR REPLACE INTO system_resources (id, name, type, content, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(uuid, 'index.html', 'html', code, Date.now());
    }

    return uuid;
  }

  // ── 7. 成绩转录与缺考管理 ──────────────────────────────────────────────────

  public markAbsent(params: {
    lessonId: string;
    classId: string;
    studentId: string;
    coursewareId: string;
    actorId?: string | null;
    actorRole?: string | null;
  }): any {
    const { lessonId, classId, studentId, coursewareId } = params;
    if (!lessonId || !classId || !studentId || !coursewareId) {
      const err: any = new Error('Missing lessonId, classId, studentId or coursewareId');
      err.status = 400;
      throw err;
    }

    const result = markStudentAbsent(this.db as any, {
      lessonId,
      classId,
      studentId,
      coursewareId,
      actorId: params.actorId ?? null,
      actorRole: params.actorRole ?? null,
    });
    if (!result.ok) {
      const text =
        result.reason === 'student-not-in-class'
          ? '该学生不在所选班级中，无法标记缺考'
          : result.reason === 'already-recorded'
            ? // Issue #248：已有分数的成绩行不被缺考覆盖（与考勤联动路径同一道防护）。
              '该生已有成绩记录，不能直接标记缺考；如需改判请走「录入成绩」覆盖。'
            : '课件不存在，无法标记缺考';
      const err: any = new Error(text);
      err.status = 422;
      err.reason = result.reason;
      throw err;
    }

    return { studentId: result.studentId, coursewareName: result.coursewareName };
  }

  public async promoteAttempt(
    attemptId: string,
    lessonId: string,
    classId: string,
    actor?: { actorId?: string | null; actorRole?: string | null },
  ): Promise<any> {
    if (!lessonId || !classId) {
      const err: any = new Error('Missing lessonId or classId');
      err.status = 400;
      throw err;
    }

    const result = promoteAttemptToGrade(this.db as any, attemptId, {
      lessonId,
      classId,
      sourceLabel: '教师在课堂中保存录入',
      source: 'manual',
      ignoreMinCompletion: true,
      ignoreNotFinished: true,
      actorId: actor?.actorId ?? null,
      actorRole: actor?.actorRole ?? null,
    });

    if (!result.ok) {
      console.warn(
        '[courseware.promote] rejected',
        JSON.stringify({ attemptId, lessonId, classId, reason: result.reason }),
      );
      const err: any = new Error(describePromoteReason(result.reason));
      err.status = result.reason === 'attempt-not-found' ? 404 : 422;
      err.reason = result.reason;
      throw err;
    }

    console.info(
      '[courseware.promote] recorded',
      JSON.stringify({
        attemptId,
        studentId: result.studentId,
        lessonId,
        classId,
        assignmentId: result.assignmentId,
        score: result.score,
      }),
    );

    // 课节完成度只在「本课节全部课件已完成」时才会被推进；
    // 未完成时只落成绩，不广播 100% 进度，避免前端误显示课节已完成。
    if (result.lessonCompleted) {
      await publishClassroomEvent(
        CLASSROOM_EVENTS.STUDENT_PROGRESS_UPDATED,
        {
          studentId: result.studentId,
          lessonId,
          progressPercent: 100,
          completed: true,
          completedSegments: [],
          verified: true,
          // 统一信封（契约 §4.2）：revision 与写库同一版本号，插件据此增量对账
          kind: 'lesson',
          subjectId: lessonId,
          revision: result.lessonRevision,
          dedupeKey: `${lessonId}:${result.studentId}:lesson:${lessonId}`,
        },
        { correlationId: lessonId },
      );
    }

    return {
      assignmentId: result.assignmentId,
      score: result.score,
      lessonCompleted: result.lessonCompleted ?? false,
    };
  }

  public autoRecordForLesson(lessonId: string, classId: string, limit?: number): AutoRecordReport {
    if (!lessonId || !classId) {
      const err: any = new Error('Missing lessonId or classId');
      err.status = 400;
      throw err;
    }
    const report = autoRecordForLesson(this.db as any, { lessonId, classId, limit });
    // 教师一次点击只记一行摘要；跳过原因按数量聚合，便于回答「为什么没录上」
    const reasons: Record<string, number> = {};
    for (const detail of report.details) {
      if (!detail.recorded && detail.reason) {
        reasons[detail.reason] = (reasons[detail.reason] ?? 0) + 1;
      }
    }
    console.info(
      '[courseware.auto-record]',
      JSON.stringify({
        lessonId,
        classId,
        recorded: report.recorded,
        skipped: report.skipped,
        absentGenerated: report.absentGenerated ?? 0,
        reasons,
      }),
    );
    return report;
  }
}
