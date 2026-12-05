import { kernelContainer } from '../../packages/core/kernel/index.js';
import { v7 as uuidv7 } from 'uuid';
import { insertCoursewareRow } from '../../packages/core/db/courseware-meta.js';
import { getCookieToken, getValidSession, getActorId, requireAuth } from '../middleware/auth.js';
import { requireScopedAuth } from '../middleware/data-scope.js';
import type { Request, Response } from 'express';
import type { ServerContext } from '../context.js';
import { injectLmsSdk, setCoursewareDocumentCsp } from './shared.js';
import { sendSafeError } from '../utils/error-handler.js';
import { mintCoursewareToken, verifyCoursewareTokenClaims } from '../utils/courseware-access.js';
import { resolveOrCreateCoursewareAttempt, resolveLaunchIdentity } from '../utils/courseware-attempt.js';
import { CoursewareService, type CoursewareSessionInfo } from '../services/courseware-service.js';
import { resolveCoursewarePolicy, updateCoursewarePolicy } from '../services/courseware-policy.js';
import { cleanupCoursewareIdempotency } from '../services/courseware-idempotency.js';
import {
  cleanupCoursewareBridgeEvents,
  isCoursewareBridgeEventType,
  recordCoursewareBridgeEvent,
} from '../services/courseware-bridge-events.js';
import { findActiveLessonForStudent } from '../utils/auto-record-score.js';
import { accessibleClassIds, type AccessSession } from '../services/class-access.js';
import { buildCoursewareScoreView } from '../services/courseware-score-view.js';
import { parsePagination } from '../utils/pagination.js';
import { resolveCoursewareHost } from '../services/courseware-host-catalog.js';
import {
  authorizeClass,
  isAdministrator,
  isTeacher,
  rejectUnless,
  teacherCanSeeStudent,
} from '../services/class-access.js';

/** 桥接诊断事件限流：每学生每分钟 120 条，防止刷爆诊断表。 */
const BRIDGE_EVENT_RATE_LIMIT = 120;
const BRIDGE_EVENT_RATE_WINDOW_MS = 60_000;
const bridgeEventRate = new Map<string, { windowStart: number; count: number }>();

function allowBridgeEvent(key: string): boolean {
  const now = Date.now();
  if (bridgeEventRate.size > 10_000) bridgeEventRate.clear();
  const entry = bridgeEventRate.get(key);
  if (!entry || now - entry.windowStart >= BRIDGE_EVENT_RATE_WINDOW_MS) {
    bridgeEventRate.set(key, { windowStart: now, count: 1 });
    return true;
  }
  entry.count += 1;
  return entry.count <= BRIDGE_EVENT_RATE_LIMIT;
}

/** 幂等账本 GC 调度：注册路由时执行一次 + 每 24h 一次（unref 不阻塞退出）。 */
function scheduleIdempotencyCleanup(): void {
  const run = () => {
    try {
      const removed = cleanupCoursewareIdempotency(kernelContainer.db);
      if (removed > 0) console.log(`[courseware] idempotency GC removed ${removed} rows`);
      const removedEvents = cleanupCoursewareBridgeEvents(kernelContainer.db);
      if (removedEvents > 0) console.log(`[courseware] bridge event GC removed ${removedEvents} rows`);
    } catch (e) {
      console.warn('[courseware] idempotency GC failed:', e);
    }
  };
  run();
  const timer = setInterval(run, 24 * 60 * 60 * 1000);
  timer.unref?.();
}

export function registerCoursewareRoutes(ctx: ServerContext) {
  const { app } = ctx;
  const coursewareService = new CoursewareService();

  scheduleIdempotencyCleanup();

  // ── 1. 基础课件包管理（CommandBus）────────────────────────────────────────
  app.post('/api/courseware/upload', requireAuth('teacher', 'administrator'), async (req, res) => {
    try {
      const { name, filename, base64Data, allowDuplicate, policy, confirmEscalation } = req.body;
      const actorId = getActorId(req) || 'teacher';
      const cmd = kernelContainer.commandBus.createCommand(
        'courseware.upload',
        {
          name,
          filename,
          base64Data,
          allowDuplicate: allowDuplicate === true,
          // IL0P8S：导入期策略 —— 教师在导入时设置，随课件创建立即生效。
          // 未传 policy 时按系统默认值（自动提交 off + 网络 self）落地，与既有行为一致。
          policy,
          confirmEscalation: confirmEscalation === true,
        },
        actorId,
      );
      const result = await kernelContainer.commandBus.execute(cmd);
      res.json(result);
    } catch (e: any) {
      // IL0AY5 P3-a：内容重复不是普通错误，前端需要 duplicate 元数据才能提示「复用」。
      if (e && e.code === 'COURSEWARE_DUPLICATE') {
        return res.status(409).json({
          success: false,
          code: e.code,
          error: e instanceof Error ? e.message : String(e),
          duplicate: e.duplicate,
        });
      }
      sendSafeError(res, e);
    }
  });

  app.post('/api/courseware/confirm', requireAuth('teacher', 'administrator'), async (req, res) => {
    try {
      const { uuid, name, entry, policy, confirmEscalation } = req.body;
      const actorId = getActorId(req) || 'teacher';
      const cmd = kernelContainer.commandBus.createCommand(
        'courseware.confirm',
        {
          uuid,
          name,
          entry,
          // IL0P8S：ZIP 多入口时，策略随上传请求带下来，在建行时生效（不二次询问）。
          policy,
          confirmEscalation: confirmEscalation === true,
        },
        actorId,
      );
      const result = await kernelContainer.commandBus.execute(cmd);
      res.json(result);
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // 当前生效的课件宿主（内置 / 插件接管）。前端容器与运维排查共用；
  // 必须在 `/api/courseware/:id` 之前注册，避免被动态段吞掉。
  app.get('/api/courseware/host', requireScopedAuth('authenticated'), (_req, res) => {
    res.json({ ok: true, data: resolveCoursewareHost() });
  });

  app.get('/api/courseware', requireScopedAuth('authenticated'), async (req, res) => {
    try {
      const actorId = getActorId(req) || 'system';
      // IL0BHV：仅显式 include=total 时返回截断元数据；缺省保持裸数组契约。
      // IL0AY5 P1：可选 query / policyFilter / limit / offset，任一存在即返回分页元数据。
      const payload: Record<string, unknown> = {
        includeTotal: req.query.include === 'total' || req.query.include === 'usage',
        includeUsage: req.query.include === 'usage',
      };
      // 只有显式 true 才进入疑似重复视图；传 false 等价于不传，避免破坏裸数组契约。
      if (req.query.duplicatesOnly === 'true') payload.duplicatesOnly = true;
      if (typeof req.query.query === 'string') payload.query = req.query.query;
      if (typeof req.query.policyFilter === 'string') payload.policyFilter = req.query.policyFilter;
      // 命令 schema 里 limit/offset 是 NUMBER：query string 必须显式转数字，否则被 PayloadValidationError 拒成 400。
      const limit = Number(req.query.limit);
      if (typeof req.query.limit === 'string' && Number.isFinite(limit)) payload.limit = limit;
      const offset = Number(req.query.offset);
      if (typeof req.query.offset === 'string' && Number.isFinite(offset)) payload.offset = offset;
      const cmd = kernelContainer.commandBus.createCommand('courseware.list', payload, actorId, { silent: true });
      const result = await kernelContainer.commandBus.execute(cmd);
      res.json(result);
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // P3-b：疑似重复分组（只读建议，不自动合并）。必须在 `/api/courseware/:id` 之前注册。
  app.get('/api/courseware/duplicates', requireScopedAuth('authenticated'), async (req, res) => {
    try {
      const actorId = getActorId(req) || 'system';
      const cmd = kernelContainer.commandBus.createCommand('courseware.list_duplicates', {}, actorId, {
        silent: true,
      });
      res.json(await kernelContainer.commandBus.execute(cmd));
    } catch (e: unknown) {
      sendSafeError(res, e);
    }
  });

  app.delete('/api/courseware/:id', requireAuth('teacher', 'administrator'), async (req, res) => {
    try {
      const actorId = getActorId(req) || 'teacher';
      const cmd = kernelContainer.commandBus.createCommand('courseware.delete', { id: req.params.id }, actorId);
      const result = await kernelContainer.commandBus.execute(cmd);
      res.json(result);
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // ── 2. 作答流水、认领与提交（委托给 CoursewareService）────────────────────
  app.post('/api/courseware/attempts/:attemptId/log', async (req, res) => {
    try {
      const { attemptId } = req.params;
      const { eventType, payload } = req.body;
      const token = getCookieToken(req);
      const session = (req as any).session || (token ? getValidSession(token) : null);

      await coursewareService.logAttemptEvent(attemptId, session, eventType, payload);
      res.json({ success: true });
    } catch (e: any) {
      if (e.status) return res.status(e.status).json({ error: e.message, ...(e.code ? { code: e.code } : {}) });
      sendSafeError(res, e);
    }
  });

  app.post('/api/courseware/attempts/:attemptId/submit', async (req, res) => {
    try {
      const { attemptId } = req.params;
      const token = getCookieToken(req);
      const session = (req as any).session || (token ? getValidSession(token) : null);

      const { result, autoRecord } = await coursewareService.submitAttempt(
        attemptId,
        session,
        getActorId(req),
        req.body,
      );
      res.json({ ...(result as object), autoRecord });
    } catch (e: any) {
      if (e.status) return res.status(e.status).json({ error: e.message, ...(e.code ? { code: e.code } : {}) });
      sendSafeError(res, e);
    }
  });

  app.post('/api/courseware/attempts/:attemptId/adopt', async (req, res) => {
    try {
      const { attemptId } = req.params;
      const token = getCookieToken(req);
      const session = (req as any).session || (token ? getValidSession(token) : null);

      const adoptResult = await coursewareService.adoptAttempt(attemptId, session);
      res.json(adoptResult);
    } catch (e: any) {
      if (e.status) return res.status(e.status).json({ error: e.message, ...(e.code ? { code: e.code } : {}) });
      sendSafeError(res, e);
    }
  });

  // ── 2.5 桥接诊断事件上报 ───────────────────────────────────────────────────
  // 白名单 + 限流；学生身份与班级/课节一律由服务端从会话与当前课堂补齐，
  // 客户端只能给事件名、错误码与极小的诊断详情（绝不接收作答内容）。
  app.post('/api/courseware/bridge-events', requireScopedAuth('authenticated'), (req, res) => {
    try {
      const body = req.body ?? {};
      const eventType = typeof body.eventType === 'string' ? body.eventType.trim() : '';
      if (!isCoursewareBridgeEventType(eventType)) {
        return res.status(400).json({ error: 'Unknown bridge eventType' });
      }

      const session = (req as any).session as CoursewareSessionInfo | null;
      const studentId = session?.role === 'student' ? session.userId || session.studentId || null : null;
      if (studentId && !allowBridgeEvent(studentId)) {
        return res.status(429).json({ error: 'Too many bridge events' });
      }

      let attemptId = typeof body.attemptId === 'string' ? body.attemptId.trim() : '';
      if (studentId && attemptId) {
        const owner = kernelContainer.db
          .prepare('SELECT student_id FROM courseware_attempt WHERE id = ?')
          .get(attemptId) as { student_id?: string } | undefined;
        if (!owner || owner.student_id !== studentId) attemptId = '';
      }

      const active = studentId ? findActiveLessonForStudent(kernelContainer.db as any, studentId) : null;
      const recorded = recordCoursewareBridgeEvent(kernelContainer.db, {
        eventType,
        coursewareId: typeof body.coursewareId === 'string' ? body.coursewareId : null,
        attemptId: attemptId || null,
        studentId,
        lessonId: active?.lessonId ?? null,
        classId: active?.classId ?? null,
        errorCode: typeof body.errorCode === 'string' ? body.errorCode : null,
        detail: body.detail,
      });
      // 课堂内实时提示（教师抽屉无需轮询）；只有落在具体课节的事件才广播。
      if (recorded && active?.lessonId) {
        const io = ctx.io as unknown as { to?: (room: string) => { emit: (event: string, payload: unknown) => void } };
        io?.to?.(active.lessonId).emit('courseware-bridge-event', {
          id: recorded.id,
          eventType,
          coursewareId: typeof body.coursewareId === 'string' ? body.coursewareId : null,
          attemptId: attemptId || null,
          studentId,
          lessonId: active.lessonId,
          classId: active.classId ?? null,
          errorCode: typeof body.errorCode === 'string' ? body.errorCode : null,
          createdAt: Date.now(),
        });
      }
      res.status(202).json({ success: true, id: recorded?.id ?? null });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // 管理员修改课件策略（自动提交 / 网络范围）。网络策略只能在这里改，
  // 课件 HTML 自身无法放大。
  // IL0AY5 P3-c：写入与批量共用同一实现，并同样发一条策略事件（changes 只有一项）。
  app.patch('/api/courseware/:id/policy', requireAuth('administrator'), async (req, res) => {
    try {
      const before = resolveCoursewarePolicy(kernelContainer.db, req.params.id);
      const policy = updateCoursewarePolicy(kernelContainer.db, req.params.id, {
        autoSubmit: req.body?.autoSubmit,
        network: req.body?.network,
      });
      if (before.autoSubmit !== policy.autoSubmit || before.network !== policy.network) {
        await kernelContainer.eventBus.publish({
          id: uuidv7(),
          type: 'courseware.policy_batch_updated',
          source: 'builtin.courseware',
          payload: {
            action: 'single',
            actorId: getActorId(req) || 'administrator',
            ids: [policy.coursewareId],
            updatedIds: [policy.coursewareId],
            unchangedIds: [],
            changes: [
              {
                id: policy.coursewareId,
                before: { autoSubmit: before.autoSubmit, network: before.network },
                after: { autoSubmit: policy.autoSubmit, network: policy.network },
              },
            ],
          },
          timestamp: Date.now(),
        });
      }
      res.json({
        ok: true,
        data: {
          coursewareId: policy.coursewareId,
          autoSubmit: policy.autoSubmit,
          network: policy.network,
        },
      });
    } catch (e: unknown) {
      sendSafeError(res, e);
    }
  });

  // IL0AY5 P3-c：批量策略操作（仅管理员，全有或全无）。
  // 放开 https 必须显式 confirmEscalation，避免只靠前端确认就能放大 CSP 放行面。
  app.post('/api/courseware/policies/batch', requireAuth('administrator'), async (req, res) => {
    try {
      const actorId = getActorId(req) || 'administrator';
      const cmd = kernelContainer.commandBus.createCommand(
        'courseware.batch_update_policy',
        {
          ids: req.body?.ids,
          action: req.body?.action,
          confirmEscalation: req.body?.confirmEscalation,
        },
        actorId,
        { silent: true },
      );
      const result = await kernelContainer.commandBus.execute(cmd);
      res.json({ ok: true, data: result });
    } catch (e: unknown) {
      // 缺失 id 需要把 missing 列表带回前端，sendSafeError 只透传 code / error。
      const error = e as { code?: string; missing?: unknown };
      if (error?.code === 'COURSEWARE_BATCH_MISSING_IDS' && Array.isArray(error.missing)) {
        res.status(409).json({
          success: false,
          code: error.code,
          error: e instanceof Error ? e.message : String(e),
          missing: error.missing,
        });
        return;
      }
      sendSafeError(res, e);
    }
  });

  // 诊断事件查询：管理员看全部；教师只看自己班级；默认最近 7 天（与清理窗口一致）。
  app.get('/api/courseware/bridge-events', requireScopedAuth('class-staff'), (req, res) => {
    try {
      const session = (req as any).session as CoursewareSessionInfo | null;
      const requestedDays = Number.parseInt(String(req.query.days ?? '7'), 10) || 7;
      const days = Math.min(Math.max(requestedDays, 1), 7);
      const pageSize = Math.min(Math.max(Number.parseInt(String(req.query.pageSize ?? '50'), 10) || 50, 1), 200);
      const page = Math.max(Number.parseInt(String(req.query.page ?? '1'), 10) || 1, 1);
      const since = Date.now() - days * 24 * 60 * 60 * 1000;

      const clauses: string[] = ['e.created_at >= ?'];
      const args: Array<string | number> = [since];
      for (const [column, value] of [
        ['e.event_type', req.query.eventType],
        ['e.courseware_id', req.query.coursewareId],
        ['e.lesson_id', req.query.lessonId],
        ['e.student_id', req.query.studentId],
      ] as const) {
        if (typeof value === 'string' && value.trim()) {
          clauses.push(`${column} = ?`);
          args.push(value.trim());
        }
      }

      // 教师只看自己班级的事件；null = 管理员不受限。无班级归属的历史事件只对管理员可见。
      const scopedClassIds = accessibleClassIds(kernelContainer.db, session);
      if (scopedClassIds) {
        if (!scopedClassIds.length) {
          return res.json({ data: [], total: 0, page, pageSize, retentionDays: days });
        }
        clauses.push(`e.class_id IN (${scopedClassIds.map(() => '?').join(',')})`);
        args.push(...scopedClassIds);
      }

      const where = `WHERE ${clauses.join(' AND ')}`;
      const total = (
        kernelContainer.db.prepare(`SELECT COUNT(*) AS c FROM courseware_bridge_events e ${where}`).get(...args) as {
          c: number;
        }
      ).c;
      const rows = kernelContainer.db
        .prepare(
          `SELECT e.id, e.courseware_id, e.attempt_id, e.student_id, e.lesson_id, e.class_id,
                  e.event_type, e.error_code, e.detail_json, e.created_at,
                  c.name AS courseware_name, cl.name AS class_name, l.title AS lesson_name
             FROM courseware_bridge_events e
             LEFT JOIN courseware c ON c.id = e.courseware_id
             LEFT JOIN classes cl ON cl.id = e.class_id
             LEFT JOIN lessons l ON l.id = e.lesson_id
             ${where}
            ORDER BY e.created_at DESC
            LIMIT ? OFFSET ?`,
        )
        .all(...args, pageSize, (page - 1) * pageSize);

      res.json({ data: rows, total, page, pageSize, retentionDays: days });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // ── 3. 榜单查询与进度 ──────────────────────────────────────────────────────
  // 阶段 G：courseware_attempt 与 learning_surface_attempts 的统一只读成绩视图。
  // 教师必须给 classId（按班授权）；管理员可跨班查询；学生沿用 /attempts 的口径，
  // 只能看到自己的成绩（沙箱课件浮层也要读同一份合并视图）。
  app.get('/api/courseware/scores/view', requireScopedAuth('authenticated'), (req, res) => {
    try {
      const session = (req as any).session;
      const coursewareUuid = typeof req.query.coursewareUuid === 'string' ? req.query.coursewareUuid : undefined;
      const lessonId = typeof req.query.lessonId === 'string' ? req.query.lessonId : undefined;
      let all: ReturnType<typeof buildCoursewareScoreView>;
      if (!isAdministrator(session) && !isTeacher(session)) {
        const selfId = session?.studentId || session?.userId || '';
        if (!selfId) return res.status(403).json({ success: false, error: 'Forbidden' });
        all = buildCoursewareScoreView(kernelContainer.db, { coursewareUuid, lessonId, studentId: selfId });
      } else {
        const classId = typeof req.query.classId === 'string' ? req.query.classId : '';
        if (classId) {
          const decision = authorizeClass(kernelContainer.db, session, classId, 'staff');
          if (rejectUnless(res, decision)) return;
        } else if (!isAdministrator(session)) {
          return res.status(400).json({ success: false, error: 'classId is required for teachers' });
        }
        all = buildCoursewareScoreView(kernelContainer.db, {
          coursewareUuid,
          lessonId,
          classId: classId || undefined,
          studentId: typeof req.query.studentId === 'string' ? req.query.studentId : undefined,
        });
      }
      const pg = parsePagination(req.query as Record<string, unknown>);
      const data = pg.isAll ? all : all.slice(pg.offset, pg.offset + pg.pageSize);
      res.json({
        success: true,
        data,
        total: all.length,
        page: pg.page,
        pageSize: pg.isAll ? all.length : pg.pageSize,
      });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.get('/api/courseware/attempts', requireScopedAuth('class-member'), (req, res) => {
    try {
      const session = (req as any).session as any;
      const envelope = coursewareService.listAttempts(req.query, session);
      res.json(envelope);
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.get('/api/courseware/attempts/:attemptId/progress', requireScopedAuth('self'), (req, res) => {
    try {
      const { attemptId } = req.params;
      const session = (req as any).session;
      const progress = coursewareService.getAttemptProgress(attemptId, session);
      res.json({ progress });
    } catch (e: any) {
      if (e.status) return res.status(e.status).json({ success: false, error: e.message });
      sendSafeError(res, e);
    }
  });

  /**
   * attempt 读取归属校验（`/raw` 与 `/answers` 共用）。
   *
   * 返回 `true` 表示可以继续；`false` 表示已写出 403/404，调用方直接 return。
   * 抽成函数而不是复制两份：这两条路径都暴露学生作答内容，判定口径必须逐字一致，
   * 复制粘贴最容易在后续改动里漂移出一条越权路径。
   */
  function canReadAttempt(req: Request, res: Response, attemptId: string): boolean {
    const session = (req as { session?: AccessSession | null }).session;
    const owner = kernelContainer.db
      .prepare('SELECT student_id FROM courseware_attempt WHERE id = ?')
      .get(attemptId) as { student_id: string } | undefined;

    if (!owner) {
      res.status(404).json({ error: 'Attempt not found' });
      return false;
    }

    if (isAdministrator(session)) return true;

    // 未登录会话：`requireScopedAuth` 已挡，这里兜底成 401 而不是当成学生。
    if (!session) {
      res.status(401).json({ error: 'Authentication required' });
      return false;
    }

    if (isTeacher(session)) {
      const uid = session.userId || '';
      const username = session.username || '';
      const isSelf = owner.student_id === uid || owner.student_id === username || owner.student_id === 'teacher';
      if (isSelf || teacherCanSeeStudent(kernelContainer.db, session, owner.student_id)) return true;
      res.status(403).json({ error: 'Forbidden: Cannot read attempt of a student outside your classes' });
      return false;
    }

    const selfId = session.userId || session.studentId;
    if (owner.student_id === selfId) return true;
    res.status(403).json({ error: 'Forbidden: Cannot read another student attempt' });
    return false;
  }

  app.get('/api/courseware/attempts/:attemptId/raw', requireScopedAuth('self'), async (req, res) => {
    try {
      const { attemptId } = req.params;
      if (!canReadAttempt(req, res, attemptId)) return;

      const cmd = kernelContainer.commandBus.createCommand(
        'courseware.get_attempt_raw_data',
        { attemptId },
        getActorId(req),
      );
      const result = await kernelContainer.commandBus.execute(cmd);
      res.json(result);
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // 逐题作答明细（IL07DM · P1）：教师复盘 / AI 诊断用的结构化视图。
  // 与 `/raw` 同一归属口径；明细由 `answer_detail` 事件归一而来，
  // 不参与成绩聚合（见 docs/api/courseware-attempts-contract.md §2）。
  app.get('/api/courseware/attempts/:attemptId/answers', requireScopedAuth('self'), async (req, res) => {
    try {
      const { attemptId } = req.params;
      if (!canReadAttempt(req, res, attemptId)) return;

      const cmd = kernelContainer.commandBus.createCommand(
        'courseware.get_attempt_answer_details',
        { attemptId },
        getActorId(req),
      );
      const result = await kernelContainer.commandBus.execute(cmd);
      res.json(result);
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // ── 4. 成绩转录与自动补录 ──────────────────────────────────────────────────
  app.post('/api/courseware/attempts/mark-absent', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      const session = (req as any).session;
      const { lessonId, classId, studentId, coursewareId } = req.body ?? {};
      if (!classId) {
        return res.status(400).json({ success: false, error: 'classId is required' });
      }
      const decision = authorizeClass(kernelContainer.db, session, classId, 'staff');
      if (rejectUnless(res, decision)) return;
      if (studentId && isTeacher(session) && !teacherCanSeeStudent(kernelContainer.db, session, studentId)) {
        return res.status(403).json({ success: false, error: 'Forbidden: student does not belong to your class' });
      }
      const result = coursewareService.markAbsent({
        lessonId,
        classId,
        studentId,
        coursewareId,
        actorId: getActorId(req),
      });
      res.json({ success: true, studentId: result.studentId, coursewareName: result.coursewareName });
    } catch (e: any) {
      if (e.status) {
        return res.status(e.status).json({ success: false, error: e.message, reason: e.reason });
      }
      sendSafeError(res, e);
    }
  });

  app.post('/api/courseware/attempts/:attemptId/promote', requireAuth('teacher', 'administrator'), async (req, res) => {
    try {
      const session = (req as any).session;
      const { attemptId } = req.params;
      const { lessonId, classId } = req.body ?? {};
      if (!classId) {
        return res.status(400).json({ success: false, error: 'classId is required' });
      }
      const decision = authorizeClass(kernelContainer.db, session, classId, 'staff');
      if (rejectUnless(res, decision)) return;
      const result = await coursewareService.promoteAttempt(attemptId, lessonId, classId, {
        actorId: getActorId(req),
      });
      res.json({ success: true, assignmentId: result.assignmentId, score: result.score });
    } catch (e: any) {
      if (e.status) {
        return res.status(e.status).json({ success: false, error: e.message, reason: e.reason });
      }
      sendSafeError(res, e);
    }
  });

  app.post('/api/courseware/attempts/auto-record', requireAuth('teacher', 'administrator'), async (req, res) => {
    try {
      const session = (req as any).session;
      const { lessonId, classId, limit } = req.body || {};
      if (!classId) {
        return res.status(400).json({ error: 'classId is required' });
      }
      const decision = authorizeClass(kernelContainer.db, session, classId, 'staff');
      if (rejectUnless(res, decision)) return;
      const report = coursewareService.autoRecordForLesson(lessonId, classId, limit);
      res.json({ success: true, ...report });
    } catch (e: any) {
      if (e.status) return res.status(e.status).json({ error: e.message, ...(e.code ? { code: e.code } : {}) });
      sendSafeError(res, e);
    }
  });

  // ── 5. 手写课件落库、Token 铸造与沙箱直出 ──────────────────────────────────
  // V4 修复：学生可写任意 HTML/JS 并经 /runtime 执行 + 伪造满分，此前 requireAuth() 未限角色
  app.post('/api/courseware/inline', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      const code = typeof req.body?.code === 'string' ? req.body.code : '';
      const uuid = coursewareService.saveInlineCourseware(code);
      res.json({ uuid });
    } catch (e: any) {
      if (e.status) return res.status(e.status).json({ error: e.message, ...(e.code ? { code: e.code } : {}) });
      sendSafeError(res, e);
    }
  });

  app.get('/api/courseware/:id/access-token', requireScopedAuth('authenticated'), (req, res) => {
    try {
      const idOrUuid = req.params.id;
      const session =
        (req as any).session || (getCookieToken(req) ? getValidSession(getCookieToken(req) as string) : null);

      // 尽量把 uuid/id 收敛到课件真实行；内联课件在首次 /runtime 前可能尚未登记，
      // 此时以 URL 里的 id 作为 courseware_id 创建 attempt（/runtime 会补齐课件行）。
      let coursewareId = idOrUuid;
      let coursewareUuid = idOrUuid;
      try {
        const row = kernelContainer.db
          .prepare('SELECT id, uuid FROM courseware WHERE id = ? OR uuid = ? LIMIT 1')
          .get(idOrUuid, idOrUuid) as { id: string; uuid: string } | undefined;
        if (row) {
          coursewareId = row.id;
          coursewareUuid = row.uuid;
        }
      } catch {
        // 查库失败时沿用 URL 标识
      }

      let attemptId: string | undefined;
      if (session) {
        attemptId = resolveOrCreateCoursewareAttempt(kernelContainer.db, coursewareId, session).attemptId;
      }

      // token 绑定 coursewareId + attemptId + userId + lessonId + exp（v2）。
      // 这里用 URL 标识签名，保证与 `/runtime/:uuid` 的验签键一致（内联课件 id === uuid）。
      const lessonId = typeof req.query.lessonId === 'string' ? req.query.lessonId : undefined;
      const token = mintCoursewareToken(idOrUuid, {
        attemptId,
        userId: session?.userId || session?.studentId,
        lessonId,
      });
      res.json({ token, attemptId, coursewareId, coursewareUuid });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.get('/api/courseware/:id', (req, res) => {
    try {
      const launchToken = typeof req.query.ct === 'string' ? req.query.ct : null;
      const claims = verifyCoursewareTokenClaims(req.params.id, launchToken);
      if (!claims) {
        return res.status(401).send('Courseware access token missing or invalid');
      }
      const node = kernelContainer.db
        .prepare('SELECT id, parent_id, type, name, content, created_at, updated_at FROM vfs_nodes WHERE id = ?')
        .get(req.params.id) as any;
      if (!node || node.type !== 'file') return res.status(404).send('Courseware not found');

      const existingCw = kernelContainer.db.prepare('SELECT id FROM courseware WHERE id = ?').get(node.id);
      if (!existingCw) {
        insertCoursewareRow(kernelContainer.db, {
          id: node.id,
          uuid: node.id,
          name: node.name,
          type: 'html',
          entry: node.name,
          createdAt: Date.now(),
          originalName: node.name,
          sizeBytes: Buffer.byteLength(node.content || '', 'utf8'),
        });
      }

      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      setCoursewareDocumentCsp(res, resolveCoursewarePolicy(kernelContainer.db, node.id).network);
      const launch = claims.attemptId ? resolveLaunchIdentity(kernelContainer.db, claims) : null;
      const html = injectLmsSdk(
        node.content || '',
        req,
        { id: node.id, name: node.name, uuid: node.id },
        { launch: launch || undefined, launchToken: launchToken || undefined },
      );
      res.send(html);
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });
}
