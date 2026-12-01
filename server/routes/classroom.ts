import type { Express, Request, Response } from 'express';
import type { Server } from 'socket.io';
import { kernelContainer } from '../../packages/core/kernel/index.js';
import { requireAuth, getActorId } from '../middleware/auth.js';
import { requireScopedAuth } from '../middleware/data-scope.js';
import type { ClassroomRuntimeService } from '../services/classroom-runtime-service.js';
import { ARCHIVED_REPORT_STAGE } from '../services/classroom-runtime-service.js';
import type { ClassroomFeedService } from '../services/classroom-feed-service.js';
import type { ServerContext } from '../context.js';
import { sendSafeError } from '../utils/error-handler.js';
import { randomId } from '../utils/id.js';
import { emitClassroomEvent, getOnlineStudentIds, joinStaffSocketRooms, markStudentCheckedIn } from '../presence.js';
import { publishActivityCompleted } from '../../packages/core/events/activity-events.js';
import { loadLessonClassId } from '../services/classroom-class-lock.js';
import { diagnosticService } from '../services/diagnostic-service.js';
import { classroomReadCache, invalidateClassroomReadCache } from '../utils/ttl-cache.js';
export { classroomReadCache, invalidateClassroomReadCache } from '../utils/ttl-cache.js';
import { pacingSignalAccumulator } from '../utils/interactive-accumulator.js';
export { pacingSignalAccumulator } from '../utils/interactive-accumulator.js';
import {
  lessonActiveSegments,
  activeCountdowns,
  setActiveCountdownBounded,
  clearLessonRuntimeState,
  type ActiveCountdownState,
} from '../shared-state.js';
import { segmentGateService } from '../services/segment-gate-service.js';
import {
  actorUserId,
  authorizeClass,
  authorizeClassroomControl,
  authorizeClassroomRead,
  authorizeLessonStaff,
  isAdministrator,
  redactAnswerKeys,
  rejectUnless,
} from '../services/class-access.js';
import { assessmentService } from '../services/assessment-service.js';
import { BUILTIN_TEACHING_MODES, TEACHING_MODE_ID_PATTERN } from '../services/teaching-modes.js';
import type { TeachingMode } from '../services/teaching-modes.js';
import { classroomSessionService, type ClassroomActorScope } from '../services/classroom-session-service.js';
import { registerClassroomTeachingModeRoutes } from './classroom-teaching-modes.js';
import { registerClassroomPresetPollRoutes } from './classroom-preset-polls.js';
import { registerClassroomFlowServerRoutes } from './classroomflowserver.js';

// 教学模式的领域常量与 id 规范收敛在 service 层；这里 re-export 保持既有导入路径
// （测试与插件历史上直接从路由模块引用 BUILTIN_TEACHING_MODES）。
export { BUILTIN_TEACHING_MODES };
export type { TeachingMode };

export function registerClassroomRoutes(
  ctx: ServerContext,
  classroomService: ClassroomRuntimeService,
  feedService?: ClassroomFeedService,
): void {
  const app: Express = ctx.app;
  const io: Server = (ctx as any).io;
  const db = kernelContainer.db;

  /**
   * 从请求解析会话归属作用域：管理员全量可见；非管理员用 userId / username /
   * actorId 三类令牌判定 teacher_id / 班级 owner / 课节 creator 的归属。
   * 会话列表与活跃会话端点共用，避免两处各写一套令牌推导。
   */
  const resolveActorScope = (req: Request): ClassroomActorScope => {
    const httpSession = (req as any).session;
    if (isAdministrator(httpSession)) return { isAdmin: true, tokens: [] };
    const uid = actorUserId(httpSession) || '';
    const username = httpSession?.username ? String(httpSession.username).trim() : '';
    const actorFull = (getActorId(req) || '').trim();
    return {
      isAdmin: false,
      tokens: Array.from(new Set([uid, username, actorFull].filter(Boolean))),
    };
  };

  const validateTeachingModeId = (
    value: unknown,
  ): { ok: true; id: string | null } | { ok: false; status: 400 | 404; error: string } => {
    const id = typeof value === 'string' && value.trim() ? value.trim() : null;
    if (!id) return { ok: true, id: null };
    if (!TEACHING_MODE_ID_PATTERN.test(id)) {
      return { ok: false, status: 400, error: 'Invalid teachingModeId' };
    }
    const exists =
      BUILTIN_TEACHING_MODES.some((mode) => mode.id === id) ||
      !!db.prepare('SELECT id FROM teaching_modes WHERE id = ?').get(id);
    if (!exists) return { ok: false, status: 404, error: `Teaching mode "${id}" not found` };
    return { ok: true, id };
  };

  // ── 课堂倒计时管理（持久化 & 插件可扩展，来自 shared-state） ─────────────────────────

  /**
   * 校验当前请求者是否有权管理（查看/归档/删除/推进）指定课堂会话。
   * - 管理员：允许管理全部课堂会话
   * - 普通教师：仅允许管理自己创建的会话、所属班级归属自己的会话、或所属课程由自己创建的会话
   *   （对于未绑定明确归属人的历史遗留会话保持兼容）
   */
  const canManageClassroomSession = (req: Request, session: any): boolean => {
    const httpSession = (req as any).session;
    if (!httpSession) return false;
    if (isAdministrator(httpSession)) return true;
    const uid = actorUserId(httpSession) || '';
    const username = httpSession?.username ? String(httpSession.username).trim() : '';
    const actorFull = (getActorId(req) || '').trim();
    const tokens = new Set([uid, username, actorFull].filter(Boolean));
    if (tokens.size === 0) return false;

    const sessionTeacher = session?.teacher_id ? String(session.teacher_id).trim() : '';
    if (sessionTeacher && tokens.has(sessionTeacher)) return true;

    let classOwner = '';
    if (session?.class_id) {
      const cls = db.prepare('SELECT owner_user_id FROM classes WHERE id = ?').get(session.class_id) as
        { owner_user_id: string | null } | undefined;
      classOwner = cls?.owner_user_id ? String(cls.owner_user_id).trim() : '';
      if (classOwner && tokens.has(classOwner)) return true;
    }

    let lessonCreator = '';
    if (session?.lesson_id) {
      const lesson = db.prepare('SELECT creator_id FROM lessons WHERE id = ?').get(session.lesson_id) as
        { creator_id: string | null } | undefined;
      lessonCreator = lesson?.creator_id ? String(lesson.creator_id).trim() : '';
      if (lessonCreator && tokens.has(lessonCreator)) return true;
    }

    const hasExplicitOwner =
      (sessionTeacher !== '' && sessionTeacher !== 'teacher') || classOwner !== '' || lessonCreator !== '';
    return !hasExplicitOwner;
  };

  const findClassroomSessionById = (sessionId: string): any =>
    db.prepare('SELECT id, lesson_id, class_id, teacher_id, stage FROM classroom_sessions WHERE id = ?').get(sessionId);

  const controlDecision = (req: Request, lessonId: string, sessionRow?: any) =>
    authorizeClassroomControl(db, (req as any).session, lessonId, { actorId: getActorId(req), sessionRow });

  const readDecision = (req: Request, lessonId: string, sessionRow?: any) =>
    authorizeClassroomRead(db, (req as any).session, lessonId, { actorId: getActorId(req), sessionRow });

  /**
   * 当课节不再存在任何进行中会话时，清理其内存态与学生锁定状态。
   */
  const cleanupLessonRuntimeIfNoActiveSession = (lessonId: string) => {
    if (!lessonId) return;
    const activeRemaining = db
      .prepare('SELECT id FROM classroom_sessions WHERE lesson_id = ? AND stage != ? LIMIT 1')
      .get(lessonId, ARCHIVED_REPORT_STAGE);
    if (!activeRemaining) {
      clearLessonRuntimeState(lessonId);
      try {
        db.prepare('UPDATE students SET locked_lesson_id = NULL WHERE locked_lesson_id = ?').run(lessonId);
      } catch (_) {}
    }
  };

  const publishCountdownEvent = (type: string, payload: any) => {
    try {
      void kernelContainer.eventBus.publish({
        id: randomId('evt-cd-'),
        type,
        source: 'classroom.countdown',
        payload,
        timestamp: Date.now(),
      });
    } catch (_) {}
  };

  const getCountdownForLesson = (lessonId: string): ActiveCountdownState => {
    let state = activeCountdowns.get(lessonId);
    if (!state) {
      try {
        const session = db
          .prepare('SELECT settings_json FROM classroom_sessions WHERE lesson_id = ? ORDER BY created_at DESC LIMIT 1')
          .get(lessonId) as any;
        if (session && session.settings_json) {
          const settings = JSON.parse(session.settings_json);
          if (settings.countdown) {
            state = { ...settings.countdown, lessonId };
            setActiveCountdownBounded(lessonId, state!);
          }
        }
      } catch (_) {}
    }

    if (!state) {
      // 只读查询未命中持久化倒计时时，仅返回临时默认态，不写入 activeCountdowns，防止任意 lessonId 造成内存无界增长
      state = {
        lessonId,
        totalDuration: 0,
        timeRemaining: 0,
        isRunning: false,
        isPaused: false,
        label: '课堂任务',
        endsAt: null,
        updatedAt: Date.now(),
      };
    }

    // 若当前正在运行，依据目标截止时间校准精确剩余秒数（杜绝浏览器休眠漂移）
    if (state.isRunning && state.endsAt) {
      const now = Date.now();
      const remaining = Math.max(0, Math.round((state.endsAt - now) / 1000));
      state.timeRemaining = remaining;
      if (remaining === 0) {
        state.isRunning = false;
        state.isPaused = false;
        state.endsAt = null;
        publishCountdownEvent('classroom.countdown.expired', {
          lessonId,
          label: state.label,
          totalDuration: state.totalDuration,
        });
      }
    }

    return state;
  };

  const persistAndBroadcastCountdown = (lessonId: string, state: ActiveCountdownState) => {
    state.updatedAt = Date.now();
    setActiveCountdownBounded(lessonId, state);

    // P1-4 修复：此前读-改-写整列 settings_json，与 view-state 并发时互相覆盖。
    // 现用 json_set 原子打补丁，仅改 $.countdown，不触碰 viewState 等其他键。
    try {
      db.prepare(
        `UPDATE classroom_sessions SET settings_json = json_set(coalesce(settings_json, '{}'), '$.countdown', json(?))
         WHERE id = (SELECT id FROM classroom_sessions WHERE lesson_id = ? ORDER BY created_at DESC LIMIT 1)`,
      ).run(JSON.stringify(state), lessonId);
    } catch (_) {}

    // 只投本课节的课节房间 + 班级房间
    if (io) {
      emitClassroomEvent(io, lessonId, 'classroom:countdown_updated', state, {
        classId: loadLessonClassId(db, lessonId),
      });
    }

    // 触发内核事件总线，供第三方插件监听
    publishCountdownEvent('classroom.countdown.updated', { lessonId, countdown: state });
    return state;
  };

  const applyCountdownAction = (
    lessonId: string,
    action: 'start' | 'pause' | 'resume' | 'reset' | 'add_time' | 'set' | 'close',
    params: { duration?: number; addSeconds?: number; label?: string } = {},
  ): ActiveCountdownState => {
    const current = getCountdownForLesson(lessonId);
    const now = Date.now();

    switch (action) {
      case 'start': {
        const duration = Number(params.duration) || current.totalDuration || 300;
        const label = params.label || current.label || '课堂任务';
        current.totalDuration = duration;
        current.timeRemaining = duration;
        current.endsAt = now + duration * 1000;
        current.isRunning = true;
        current.isPaused = false;
        current.dismissed = false;
        current.label = label;
        publishCountdownEvent('classroom.countdown.started', {
          lessonId,
          duration,
          label,
          endsAt: current.endsAt,
        });
        break;
      }
      case 'pause': {
        if (current.isRunning && current.endsAt) {
          current.timeRemaining = Math.max(0, Math.round((current.endsAt - now) / 1000));
        }
        current.isRunning = false;
        current.isPaused = true;
        current.endsAt = null;
        publishCountdownEvent('classroom.countdown.paused', {
          lessonId,
          timeRemaining: current.timeRemaining,
        });
        break;
      }
      case 'resume': {
        const remaining = current.timeRemaining > 0 ? current.timeRemaining : current.totalDuration || 300;
        current.timeRemaining = remaining;
        current.endsAt = now + remaining * 1000;
        current.isRunning = true;
        current.isPaused = false;
        current.dismissed = false;
        publishCountdownEvent('classroom.countdown.resumed', {
          lessonId,
          timeRemaining: remaining,
          endsAt: current.endsAt,
        });
        break;
      }
      case 'reset': {
        current.isRunning = false;
        current.isPaused = false;
        current.timeRemaining = current.totalDuration;
        current.endsAt = null;
        publishCountdownEvent('classroom.countdown.reset', { lessonId });
        break;
      }
      case 'add_time': {
        const add = Number(params.addSeconds) || 60;
        current.timeRemaining = Math.max(0, current.timeRemaining + add);
        current.totalDuration = Math.max(current.totalDuration, current.timeRemaining);
        if (current.isRunning && current.endsAt) {
          current.endsAt += add * 1000;
        }
        publishCountdownEvent('classroom.countdown.time_added', {
          lessonId,
          addSeconds: add,
          timeRemaining: current.timeRemaining,
        });
        break;
      }
      case 'close': {
        // 教师主动关闭倒计时：停表并回退到开始之前的展示态，同时标记 dismissed，
        // 学生端据此隐藏横幅（持久化后重连 / 刷新也不会重新弹出）。
        current.isRunning = false;
        current.isPaused = false;
        current.timeRemaining = current.totalDuration;
        current.endsAt = null;
        current.dismissed = true;
        publishCountdownEvent('classroom.countdown.closed', { lessonId });
        break;
      }
      case 'set': {
        if (params.duration !== undefined) {
          current.totalDuration = Number(params.duration);
          current.timeRemaining = Number(params.duration);
        }
        if (params.label) {
          current.label = params.label;
        }
        current.isRunning = false;
        current.isPaused = false;
        current.endsAt = null;
        break;
      }
    }

    return persistAndBroadcastCountdown(lessonId, current);
  };

  // 注册命令总线处理器，使第三方插件可以通过 commandBus 控制倒计时
  try {
    // ── Action descriptor ────────────────────────────────────────────────
    // kernel 的 commandBus interceptor 采用 **default-deny**：命令类型若没有对应的
    // action descriptor，将被拒绝派发（见 packages/core/kernel/index.ts）。
    // 因此这里必须为每个 countdown 命令注册 action，否则本节暴露给插件的
    // 「插件 → 倒计时」能力会在 default-deny 下全部失效。
    //
    // capability 取 `lesson:write`：倒计时直接改写课堂时间轴，与 lesson:write 同域；
    // 且 CapabilityGuard 的 teacher 角色默认含 `lesson:*`，教师/AI 助教均可调用。
    const actionRegistry = kernelContainer.actionRegistry;
    const COUNTDOWN_ACTION_CAPABILITY = 'lesson:write';
    const countdownLessonIdProp = {
      lessonId: { type: 'STRING', description: '课程 ID' },
    };
    const countdownActionSpecs: Array<{
      id: string;
      commandType: string;
      description: string;
      properties: Record<string, unknown>;
      required: string[];
    }> = [
      {
        id: 'core-classroom-countdown-start',
        commandType: 'classroom.countdown.start',
        description: '启动课堂倒计时',
        properties: {
          ...countdownLessonIdProp,
          duration: { type: 'INTEGER', description: '倒计时时长（秒）' },
          label: { type: 'STRING', description: '倒计时标签，如「小组展示」' },
        },
        required: ['lessonId', 'duration'],
      },
      {
        id: 'core-classroom-countdown-pause',
        commandType: 'classroom.countdown.pause',
        description: '暂停课堂倒计时',
        properties: countdownLessonIdProp,
        required: ['lessonId'],
      },
      {
        id: 'core-classroom-countdown-resume',
        commandType: 'classroom.countdown.resume',
        description: '恢复被暂停的课堂倒计时',
        properties: countdownLessonIdProp,
        required: ['lessonId'],
      },
      {
        id: 'core-classroom-countdown-reset',
        commandType: 'classroom.countdown.reset',
        description: '重置课堂倒计时',
        properties: countdownLessonIdProp,
        required: ['lessonId'],
      },
      {
        id: 'core-classroom-countdown-add-time',
        commandType: 'classroom.countdown.add_time',
        description: '为课堂倒计时增加秒数（如回答问题延时）',
        properties: {
          ...countdownLessonIdProp,
          addSeconds: { type: 'INTEGER', description: '增加的秒数（可为负以提前结束）' },
        },
        required: ['lessonId', 'addSeconds'],
      },
    ];
    for (const spec of countdownActionSpecs) {
      actionRegistry.register({
        id: spec.id,
        commandType: spec.commandType,
        description: spec.description,
        capabilityRequired: COUNTDOWN_ACTION_CAPABILITY,
        inputSchema: {
          type: 'OBJECT',
          properties: spec.properties,
          required: spec.required,
        },
      } as never);
    }

    kernelContainer.commandBus.registerHandler('classroom.countdown.start', {
      execute: async (cmd: any) => {
        const { lessonId, duration, label } = cmd.payload || {};
        if (lessonId) return applyCountdownAction(lessonId, 'start', { duration, label });
      },
    });
    kernelContainer.commandBus.registerHandler('classroom.countdown.pause', {
      execute: async (cmd: any) => {
        const { lessonId } = cmd.payload || {};
        if (lessonId) return applyCountdownAction(lessonId, 'pause');
      },
    });
    kernelContainer.commandBus.registerHandler('classroom.countdown.resume', {
      execute: async (cmd: any) => {
        const { lessonId } = cmd.payload || {};
        if (lessonId) return applyCountdownAction(lessonId, 'resume');
      },
    });
    kernelContainer.commandBus.registerHandler('classroom.countdown.reset', {
      execute: async (cmd: any) => {
        const { lessonId } = cmd.payload || {};
        if (lessonId) return applyCountdownAction(lessonId, 'reset');
      },
    });
    kernelContainer.commandBus.registerHandler('classroom.countdown.add_time', {
      execute: async (cmd: any) => {
        const { lessonId, addSeconds } = cmd.payload || {};
        if (lessonId) return applyCountdownAction(lessonId, 'add_time', { addSeconds });
      },
    });
  } catch (_) {}

  // 挂载独立解耦的教学模式与预设投票子路由（Issue #434）
  registerClassroomTeachingModeRoutes(app as any);
  registerClassroomPresetPollRoutes(app as any);
  registerClassroomFlowServerRoutes(app);

  // ── 1. 课堂会话与生命周期阶段 ──────────────────────────────────────────

  // 获取课堂会话列表（支持分页、按班级/课节/状态筛选、关键词搜索与互动指标聚合）
  //
  // 查询构造与归属裁剪收敛在 ClassroomSessionService（#427）：此处只做参数
  // 提取与响应投递，与 /api/classroom/active-sessions 共用同一套归属 SQL。
  app.get('/api/classroom/sessions', requireAuth('teacher', 'administrator'), async (req: Request, res: Response) => {
    try {
      const pageSizeParam = String(req.query.pageSize || '20').toLowerCase();
      const result = classroomSessionService.listSessions({
        filters: {
          classId: typeof req.query.classId === 'string' ? req.query.classId : null,
          lessonId: typeof req.query.lessonId === 'string' ? req.query.lessonId : null,
          stage: typeof req.query.stage === 'string' ? req.query.stage : null,
          status: typeof req.query.status === 'string' ? req.query.status : null,
          search: typeof req.query.search === 'string' ? req.query.search : null,
          academicYear: typeof req.query.academicYear === 'string' ? req.query.academicYear : null,
        },
        actor: resolveActorScope(req),
        page: parseInt(String(req.query.page || '1'), 10) || 1,
        pageSize: pageSizeParam === 'all' ? 'all' : parseInt(pageSizeParam, 10) || 20,
      });
      res.json(result);
    } catch (e: any) {
      sendSafeError(res, e, 500);
    }
  });

  // 手动归档指定课堂会话
  app.post(
    '/api/classroom/sessions/:sessionId/archive',
    requireAuth('teacher', 'administrator'),
    async (req: Request, res: Response) => {
      try {
        const { sessionId } = req.params;
        const session = db.prepare('SELECT * FROM classroom_sessions WHERE id = ?').get(sessionId) as any;
        if (!session) {
          return res.status(404).json({ error: `Session "${sessionId}" not found` });
        }
        if (!canManageClassroomSession(req, session)) {
          return res.status(403).json({ error: 'Forbidden' });
        }

        const now = Date.now();
        const endedAt = session.ended_at || now;

        db.prepare('UPDATE classroom_sessions SET stage = ?, ended_at = ? WHERE id = ?').run(
          ARCHIVED_REPORT_STAGE,
          endedAt,
          sessionId,
        );

        cleanupLessonRuntimeIfNoActiveSession(session.lesson_id);

        try {
          emitClassroomEvent(
            io,
            session.lesson_id,
            'classroom:stage_changed',
            {
              lessonId: session.lesson_id,
              stage: ARCHIVED_REPORT_STAGE,
              classId: session.class_id,
              sessionId,
            },
            { classId: session.class_id },
          );
        } catch (_) {}

        try {
          void kernelContainer.eventBus.publish({
            id: randomId('evt-cs-arch-'),
            type: 'classroom.session.archived',
            source: 'classroom.session',
            payload: { sessionId, lessonId: session.lesson_id, classId: session.class_id },
            timestamp: now,
          });
        } catch (_) {}

        res.json({
          success: true,
          sessionId,
          stage: ARCHIVED_REPORT_STAGE,
          endedAt,
        });
      } catch (e: any) {
        sendSafeError(res, e, 500);
      }
    },
  );

  // 级联物理删除指定课堂会话
  app.delete(
    '/api/classroom/sessions/:sessionId',
    requireAuth('teacher', 'administrator'),
    async (req: Request, res: Response) => {
      try {
        const { sessionId } = req.params;
        const session = db.prepare('SELECT * FROM classroom_sessions WHERE id = ?').get(sessionId) as any;
        if (!session) {
          return res.status(404).json({ error: `Session "${sessionId}" not found` });
        }
        if (!canManageClassroomSession(req, session)) {
          return res.status(403).json({ error: 'Forbidden' });
        }

        const deleteTransaction = db.transaction(() => {
          // 1. 删除 poll_votes 与 quick_polls
          const polls = db.prepare('SELECT id FROM classroom_quick_polls WHERE session_id = ?').all(sessionId) as {
            id: string;
          }[];
          if (polls.length > 0) {
            const pollIds = polls.map((p) => p.id);
            const placeholders = pollIds.map(() => '?').join(',');
            db.prepare(`DELETE FROM classroom_poll_votes WHERE poll_id IN (${placeholders})`).run(...pollIds);
          }
          db.prepare('DELETE FROM classroom_quick_polls WHERE session_id = ?').run(sessionId);

          // 2. 抢答器
          db.prepare('DELETE FROM classroom_buzzers WHERE session_id = ?').run(sessionId);

          // 3. 结课通票
          db.prepare('DELETE FROM classroom_exit_tickets WHERE session_id = ?').run(sessionId);

          // 4. 节奏信号
          db.prepare('DELETE FROM classroom_pacing_signals WHERE session_id = ?').run(sessionId);

          // 5. 课堂弹幕
          db.prepare('DELETE FROM classroom_danmaku WHERE session_id = ?').run(sessionId);

          // 6. 互评任务与相关表
          db.prepare('DELETE FROM classroom_peer_review_tasks WHERE session_id = ?').run(sessionId);
          db.prepare('DELETE FROM classroom_peer_reviews WHERE session_id = ?').run(sessionId);
          db.prepare('DELETE FROM classroom_peer_badges WHERE session_id = ?').run(sessionId);
          db.prepare('DELETE FROM classroom_peer_nominations WHERE session_id = ?').run(sessionId);
          db.prepare('DELETE FROM classroom_peer_rubric_dimensions WHERE session_id = ?').run(sessionId);

          // 7. 课堂动态流
          db.prepare('DELETE FROM classroom_feed WHERE session_id = ?').run(sessionId);

          // 8. 最后删除 classroom_sessions 本身
          db.prepare('DELETE FROM classroom_sessions WHERE id = ?').run(sessionId);
        });

        deleteTransaction();

        cleanupLessonRuntimeIfNoActiveSession(session.lesson_id);

        try {
          emitClassroomEvent(
            io,
            session.lesson_id,
            'classroom:session_deleted',
            {
              sessionId,
              lessonId: session.lesson_id,
            },
            { classId: session.class_id },
          );
        } catch (_) {}

        res.json({
          success: true,
          deletedId: sessionId,
        });
      } catch (e: any) {
        sendSafeError(res, e, 500);
      }
    },
  );

  // 获取指定课程当前活动会话
  app.get(
    '/api/classroom/sessions/:lessonId',
    requireAuth('student', 'teacher', 'administrator'),
    async (req: Request, res: Response) => {
      try {
        const { lessonId } = req.params;
        // 取数收敛在 ClassroomSessionService（#427）：会话整行 + 活动投票 + 活动抢答器。
        const detail = classroomSessionService.getSessionDetail(lessonId);
        const session = detail.session;

        if (!session) {
          const readAuth = readDecision(req, lessonId, null);
          if (!readAuth.ok && readAuth.status === 403) {
            return res.status(403).json({ error: readAuth.error });
          }
          return res.json({
            hasActiveSession: false,
            stage: 'PRE_CLASS_READY',
            session: null,
          });
        }

        const readAuth = readDecision(req, lessonId, session);
        if (rejectUnless(res, readAuth)) return;

        // 附加当前活动互动（如果有）
        let activePoll = detail.activePoll;
        const activeBuzzer = detail.activeBuzzer;

        const activeCountdown = getCountdownForLesson(lessonId);

        // 会话恢复协议：视图状态（当前白板页）与动态流回放（最近 20 条）。
        // 教师离开课堂再回来时，前端据此一次性恢复现场。
        let viewState: Record<string, unknown> = {};
        let exitTicketCoreQuestion: any = null;
        let exitTicketChallengeQuestion: any = null;
        let activeAssessment: any = null;
        try {
          const settings =
            typeof session.settings_json === 'string' && session.settings_json ? JSON.parse(session.settings_json) : {};
          viewState = settings.viewState ?? {};
          exitTicketCoreQuestion = settings.exitTicketCoreQuestion ?? null;
          exitTicketChallengeQuestion = settings.exitTicketChallengeQuestion ?? null;
          activeAssessment = settings.activeAssessment ?? null;
        } catch (_) {
          viewState = {};
        }
        let feedReplay = feedService ? feedService.getFeedReplay(lessonId, 20) : [];

        if (readAuth.ok && readAuth.level === 'student') {
          // 答案字段不随课堂对象下发；学生端只消费显式字段，不下发整列 settings_json。
          // 动态流回放是教师端恢复现场用的，含其他学生姓名，学生端不返回。
          if (activePoll) activePoll = redactAnswerKeys(activePoll) as Record<string, unknown>;
          delete session.settings_json;
          // Issue #239：签到码对学生的会话视图一并剥离 —— 此前随 SELECT * 下发，
          // 学生读码即可远程 POST /checkin 伪造在场出勤
          delete session.checkin_code;
          feedReplay = [];
        }

        res.json({
          hasActiveSession: session.stage !== ARCHIVED_REPORT_STAGE,
          stage: session.stage,
          session,
          activePoll,
          activeBuzzer,
          activeCountdown,
          viewState,
          feedReplay,
          exitTicketCoreQuestion,
          exitTicketChallengeQuestion,
          activeAssessment,
        });
      } catch (e: any) {
        sendSafeError(res, e, 500);
      }
    },
  );

  // 获取课堂倒计时状态（支持学生、教师与第三方插件查询）
  app.get(
    '/api/classroom/sessions/:lessonId/countdown',
    requireAuth('student', 'teacher', 'administrator'),
    (req: Request, res: Response) => {
      try {
        const { lessonId } = req.params;
        const readAuth = readDecision(req, lessonId);
        if (rejectUnless(res, readAuth)) return;
        const countdown = getCountdownForLesson(lessonId);
        res.json({ success: true, countdown });
      } catch (e: any) {
        sendSafeError(res, e, 500);
      }
    },
  );

  // 操作课堂倒计时（启动、暂停、继续、重置、追加时长、自定义设置）
  app.post(
    '/api/classroom/sessions/:lessonId/countdown',
    requireAuth('teacher', 'administrator'),
    (req: Request, res: Response) => {
      try {
        const { lessonId } = req.params;
        const control = controlDecision(req, lessonId);
        if (rejectUnless(res, control)) return;
        const { action = 'start', duration, addSeconds, label } = req.body;
        const countdown = applyCountdownAction(lessonId, action, { duration, addSeconds, label });
        res.json({ success: true, countdown });
      } catch (e: any) {
        sendSafeError(res, e, 500);
      }
    },
  );

  // 启动/初始化会话
  app.post(
    '/api/classroom/sessions/:lessonId/init',
    requireAuth('teacher', 'administrator'),
    async (req: Request, res: Response) => {
      try {
        const { lessonId } = req.params;
        const { classId, teachingModeId, exitTicketCoreQuestion, exitTicketChallengeQuestion } = req.body || {};
        const teacherId = getActorId(req) || 'teacher';
        const httpSession = (req as any).session;

        if (!db.prepare('SELECT id FROM lessons WHERE id = ?').get(lessonId)) {
          return res.status(404).json({ error: `Lesson "${lessonId}" not found` });
        }

        const staff = authorizeLessonStaff(db, httpSession, lessonId);
        if (staff.ok === false) {
          return res.status(staff.status).json({ error: staff.error });
        }

        const normalizedClassId = typeof classId === 'string' && classId.trim() ? classId.trim() : null;
        if (classId !== undefined && classId !== null && !normalizedClassId) {
          return res.status(400).json({ error: 'Invalid classId' });
        }
        if (normalizedClassId) {
          const cls = db.prepare('SELECT id, owner_user_id FROM classes WHERE id = ?').get(normalizedClassId) as
            { id: string; owner_user_id: string | null } | undefined;
          if (!cls) {
            return res.status(404).json({ error: `Class "${normalizedClassId}" not found` });
          }
          if (cls.owner_user_id && cls.owner_user_id.trim()) {
            const clsAuth = authorizeClass(db, httpSession, normalizedClassId, 'staff');
            if (clsAuth.ok === false) {
              return res.status(clsAuth.status).json({ error: clsAuth.error });
            }
          }
        }

        const activeSession = classroomSessionService.getActiveSessionForLesson(lessonId);
        if (activeSession && !canManageClassroomSession(req, activeSession)) {
          return res.status(403).json({ error: 'Forbidden' });
        }

        const modeValidation = validateTeachingModeId(teachingModeId);
        if (modeValidation.ok === false) {
          return res.status(modeValidation.status).json({ error: modeValidation.error });
        }

        const session = await classroomService.getOrCreateSession(lessonId, teacherId, normalizedClassId ?? undefined);

        let settings: Record<string, any> = {};
        try {
          settings = session.settings_json ? JSON.parse(session.settings_json) : {};
        } catch (_) {}
        if (exitTicketCoreQuestion !== undefined) {
          settings.exitTicketCoreQuestion = exitTicketCoreQuestion;
        }
        if (exitTicketChallengeQuestion !== undefined) {
          settings.exitTicketChallengeQuestion = exitTicketChallengeQuestion;
        }

        // 课堂启动门户会在启动课堂时一并提交所选教学模式与通票配置
        db.prepare('UPDATE classroom_sessions SET teaching_mode_id = ?, settings_json = ? WHERE id = ?').run(
          modeValidation.id,
          JSON.stringify(settings),
          session.id,
        );

        res.json({ success: true, session });
      } catch (e: any) {
        sendSafeError(res, e, 500);
      }
    },
  );

  // 会话视图状态回写（课堂会话保存与恢复）：
  // 教师端切换白板页 / 教学环节时调用，前端防抖 500ms。
  // currentPage 存 settings_json.viewState；activeSegmentId 存休眠列 current_segment_id。
  app.post(
    '/api/classroom/sessions/:lessonId/view-state',
    requireAuth('teacher', 'administrator'),
    (req: Request, res: Response) => {
      try {
        const { lessonId } = req.params;
        const { currentPage, activeSegmentId } = req.body || {};

        // 活动会话查找收敛在 ClassroomSessionService（#427）。
        const session = classroomSessionService.getActiveSessionForLesson(lessonId);
        if (!session) {
          return res.status(404).json({ error: 'No active session for this lesson' });
        }

        const control = controlDecision(req, lessonId, session);
        if (rejectUnless(res, control)) return;

        let page: number | undefined;
        if (currentPage !== undefined) {
          const parsed = Number(currentPage);
          if (!Number.isFinite(parsed) || parsed < 0 || parsed > 10000) {
            return res.status(400).json({ error: 'Invalid currentPage' });
          }
          page = parsed;
        }

        // P1-4：currentPage 由服务层用 json_set 原子更新，不读整列覆盖并发字段。
        const viewState = classroomSessionService.updateViewState(String(session.id), {
          currentPage: page,
          activeSegmentId:
            activeSegmentId === undefined ? undefined : activeSegmentId === null ? null : String(activeSegmentId),
        });

        res.json({ success: true, viewState: viewState ?? {} });
      } catch (e: any) {
        sendSafeError(res, e, 500);
      }
    },
  );

  // 推进课堂阶段 (PRE_CLASS_READY -> IN_CLASS_TEACHING -> WRAP_UP_EXIT_TICKET -> ARCHIVED_REPORT)
  app.post(
    '/api/classroom/sessions/:lessonId/stage',
    requireAuth('teacher', 'administrator'),
    async (req: Request, res: Response) => {
      try {
        const { lessonId } = req.params;
        const { stage, classId } = req.body;
        const teacherId = getActorId(req) || 'teacher';
        const httpSession = (req as any).session;

        if (!['PRE_CLASS_READY', 'IN_CLASS_TEACHING', 'WRAP_UP_EXIT_TICKET', 'ARCHIVED_REPORT'].includes(stage)) {
          return res.status(400).json({ error: `Invalid stage: ${stage}` });
        }

        const activeSession = classroomSessionService.getActiveSessionForLesson(lessonId);
        if (activeSession && !canManageClassroomSession(req, activeSession)) {
          return res.status(403).json({ error: 'Forbidden' });
        }

        const staff = authorizeLessonStaff(db, httpSession, lessonId);
        if (!activeSession && staff.ok === false) {
          return res.status(staff.status).json({ error: staff.error });
        }

        if (typeof classId === 'string' && classId.trim()) {
          const cls = db.prepare('SELECT id, owner_user_id FROM classes WHERE id = ?').get(classId.trim()) as
            { id: string; owner_user_id: string | null } | undefined;
          if (cls?.owner_user_id && cls.owner_user_id.trim()) {
            const clsAuth = authorizeClass(db, httpSession, classId.trim(), 'staff');
            if (clsAuth.ok === false) {
              return res.status(clsAuth.status).json({ error: clsAuth.error });
            }
          }
        }

        const result = await classroomService.transitionStage(lessonId, stage, teacherId, classId);
        if (!result.success) {
          const reason = result.reason || '';
          const status = reason.startsWith('CLASS_LOCKED') ? 409 : reason.startsWith('Illegal transition') ? 400 : 403;
          const error = reason.replace(/^CLASS_LOCKED:\s*/, '') || 'Stage transition blocked';
          return res.status(status).json({ error });
        }

        // 开课 / 切课后补齐教师 socket 的房间归属：连接时的房间解析只反映「当时」
        // 的任课关系，新开的课节不在其中。少了这一步，教师停在作业中心或进度面板
        // 时收不到只投课节房间的课堂事件（assignment.submitted、
        // activity.progress_updated 等）。
        joinStaffSocketRooms(
          io,
          actorUserId(httpSession),
          lessonId,
          (typeof classId === 'string' && classId.trim()) || loadLessonClassId(db, lessonId),
        );

        // Phase B4: 课时进入 ARCHIVED_REPORT（结课）后清理活跃 segment 缓存，
        // 防止长期运行时 Map 无限增长；P2 修复：同步清理倒计时内存态，避免下次同 lessonId 复用读到旧 endsAt
        if (stage === ARCHIVED_REPORT_STAGE) {
          lessonActiveSegments.delete(lessonId);
          activeCountdowns.delete(lessonId);
        }

        res.json({ success: true, stage: result.stage });
      } catch (e: any) {
        sendSafeError(res, e, 500);
      }
    },
  );

  // 教师推进全班当前环节。指针对全班唯一；学生能否看到内容由 segment-access 再判。
  app.post(
    '/api/classroom/sessions/:lessonId/segment',
    requireAuth('teacher', 'administrator'),
    async (req: Request, res: Response) => {
      try {
        const { lessonId } = req.params;
        const control = controlDecision(req, lessonId);
        if (rejectUnless(res, control)) return;

        const raw = req.body?.activeSegmentId;
        if (typeof raw !== 'string' || !raw.trim()) {
          return res.status(400).json({ error: 'activeSegmentId is required' });
        }
        const activeSegmentId = raw.trim().slice(0, 128);
        const teacherId = getActorId(req) || 'teacher';
        await classroomService.getOrCreateSession(lessonId, teacherId);
        segmentGateService.setClassSegment(lessonId, activeSegmentId);
        if (io) {
          io.to(lessonId).emit('student-active-segment-changed', { lessonId, activeSegmentId });
        }
        res.json({ success: true, activeSegmentId, classSegmentId: segmentGateService.readClassSegmentId(lessonId) });
      } catch (e: any) {
        sendSafeError(res, e, 500);
      }
    },
  );

  // 教师对学生 × 环节放行。写入审计事件 segment.gate_overridden。
  app.post(
    '/api/classroom/sessions/:lessonId/segment-overrides',
    requireAuth('teacher', 'administrator'),
    async (req: Request, res: Response) => {
      try {
        const { lessonId } = req.params;
        const control = controlDecision(req, lessonId);
        if (rejectUnless(res, control)) return;
        const studentId = typeof req.body?.studentId === 'string' ? req.body.studentId.trim() : '';
        const segmentId = typeof req.body?.segmentId === 'string' ? req.body.segmentId.trim().slice(0, 128) : '';
        if (!studentId || !segmentId) {
          return res.status(400).json({ error: 'studentId and segmentId are required' });
        }
        const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 500) : undefined;
        const actorId = getActorId(req) || 'teacher';
        await segmentGateService.setOverride(actorId, lessonId, segmentId, studentId, reason);
        res.json({ success: true });
      } catch (e: any) {
        sendSafeError(res, e, 500);
      }
    },
  );

  app.delete(
    '/api/classroom/sessions/:lessonId/segment-overrides',
    requireAuth('teacher', 'administrator'),
    async (req: Request, res: Response) => {
      try {
        const { lessonId } = req.params;
        const control = controlDecision(req, lessonId);
        if (rejectUnless(res, control)) return;
        const studentId = typeof req.body?.studentId === 'string' ? req.body.studentId.trim() : '';
        const segmentId = typeof req.body?.segmentId === 'string' ? req.body.segmentId.trim().slice(0, 128) : '';
        if (!studentId || !segmentId) {
          return res.status(400).json({ error: 'studentId and segmentId are required' });
        }
        const actorId = getActorId(req) || 'teacher';
        await segmentGateService.clearOverride(actorId, lessonId, segmentId, studentId);
        res.json({ success: true });
      } catch (e: any) {
        sendSafeError(res, e, 500);
      }
    },
  );

  // 签到核销闭环（二选一落定：实现核销并直写 attendance，消除双轨）：
  // 学生输入大屏 4 位码 → 校验 classroom_sessions.checkin_code → 查排课写 attendance(present)。
  // 无排课时仅标记会话级签到成功（attendanceScheduled:false），不断言失败。
  app.post(
    '/api/classroom/sessions/:lessonId/checkin',
    requireAuth('student', 'teacher', 'administrator'),
    (req: Request, res: Response) => {
      try {
        const { lessonId } = req.params;
        const code = String(req.body?.code ?? '').trim();
        if (!code) return res.status(400).json({ error: 'Missing checkin code' });
        const session = (req as any).session;
        const studentId = session?.studentId || session?.userId;
        if (!studentId) return res.status(403).json({ error: 'Student identity required' });

        const cs = db
          .prepare(
            'SELECT id, lesson_id, class_id, teacher_id, stage, checkin_code FROM classroom_sessions WHERE lesson_id = ? AND stage != ? ORDER BY created_at DESC LIMIT 1',
          )
          .get(lessonId, ARCHIVED_REPORT_STAGE) as any;
        if (!cs) return res.status(404).json({ error: 'No active session for this lesson' });

        const readAuth = readDecision(req, lessonId, cs);
        if (rejectUnless(res, readAuth)) return;

        if (cs.stage !== 'IN_CLASS_TEACHING' && cs.stage !== 'PRE_CLASS_READY' && cs.stage !== 'WRAP_UP_EXIT_TICKET') {
          return res.status(400).json({ error: 'Checkin not open at this stage' });
        }
        if (!cs.checkin_code || cs.checkin_code !== code) {
          return res.status(400).json({ error: 'Invalid checkin code' });
        }
        if (cs.class_id) {
          const member = db
            .prepare('SELECT 1 AS ok FROM class_students WHERE class_id = ? AND student_id = ?')
            .get(cs.class_id, studentId) as any;
          if (!member && session?.role === 'student') {
            return res.status(403).json({ error: 'Not a class member' });
          }
        }

        let attendanceScheduled = false;
        try {
          const sch = cs.class_id
            ? (db
                .prepare(
                  'SELECT id FROM schedules WHERE class_id = ? AND (lesson_id = ? OR lesson_id = ?) ORDER BY scheduled_date DESC LIMIT 1',
                )
                .get(cs.class_id, lessonId, '') as any)
            : null;
          if (sch?.id) {
            db.prepare(
              `INSERT INTO attendance (schedule_id, student_id, status, recorded_at)
               VALUES (?, ?, 'present', ?) ON CONFLICT(schedule_id, student_id)
               DO UPDATE SET status='present', recorded_at=excluded.recorded_at`,
            ).run(sch.id, studentId, Date.now());
            attendanceScheduled = true;
          }
        } catch (_) {}

        segmentGateService.recordCheckin(lessonId, studentId);
        markStudentCheckedIn(lessonId, studentId);
        if (io) {
          emitClassroomEvent(
            io,
            lessonId,
            'classroom:checkin_submitted',
            { lessonId, studentId },
            {
              classId: cs.class_id,
            },
          );
        }

        // 签到写入后立即失效大屏与报表只读缓存
        invalidateClassroomReadCache(lessonId, cs.id);

        res.json({ success: true, attendanceScheduled });
      } catch (e: any) {
        sendSafeError(res, e, 500);
      }
    },
  );

  // ── 2. 课堂口播极速投票 (Quick Poll) ──────────────────────────────────

  // 教师发起极速投票
  app.post(
    '/api/classroom/sessions/:lessonId/quick-poll',
    requireAuth('teacher', 'administrator'),
    async (req: Request, res: Response) => {
      try {
        const { lessonId } = req.params;
        const {
          questionType = 'ABCD',
          title = '课堂极速单选投票',
          options = ['A', 'B', 'C', 'D'],
          correctOption,
        } = req.body;
        const teacherId = getActorId(req) || 'teacher';

        const control = controlDecision(req, lessonId);
        if (rejectUnless(res, control)) return;

        const session = await classroomService.getOrCreateSession(lessonId, teacherId);

        // 关闭旧投票 + 插入新投票在同一事务内完成（#427）。
        const pollData = classroomSessionService.createQuickPoll({
          sessionId: String(session.id),
          lessonId,
          questionType,
          title,
          options,
          correctOption,
        });

        // 广播给学生端和大屏展台。
        // 正确答案只随 HTTP 响应回到发起教师，不进 socket 广播 ——
        // 否则先看到事件的学生可直接从帧里读到答案。
        if (io) {
          const publicPoll: Record<string, unknown> = { ...pollData };
          delete publicPoll.correctOption;
          emitClassroomEvent(io, lessonId, 'classroom:quick_poll_started', publicPoll, {
            classId: session.class_id,
          });
        }

        // 开启新投票后失效大屏与报表只读缓存
        invalidateClassroomReadCache(lessonId, session.id);

        res.json({ success: true, poll: pollData });
      } catch (e: any) {
        sendSafeError(res, e, 500);
      }
    },
  );

  // 学生投票
  app.post(
    '/api/classroom/sessions/:lessonId/quick-poll/:pollId/vote',
    requireAuth('student', 'teacher', 'administrator'),
    async (req: Request, res: Response) => {
      try {
        const { lessonId, pollId } = req.params;
        const { option, selectedOption } = req.body;
        const session = (req as any).session;
        const studentId = session.studentId || session.userId || getActorId(req) || 'student';
        const studentName = session.studentName || session.name || studentId;

        // 兼容两种字段名（服务端契约为 option，早期前端发的是 selectedOption）
        const votedOption =
          typeof option === 'string' && option.length > 0
            ? option
            : typeof selectedOption === 'string' && selectedOption.length > 0
              ? selectedOption
              : '';

        const poll = classroomSessionService.getQuickPoll(pollId);
        if (!poll || poll.status !== 'ACTIVE') {
          return res.status(400).json({ error: 'Poll is closed or not found' });
        }
        // P1-1 修复：校验课节归属，禁止跨课节重放 pollId 注票
        if (poll.lessonId && poll.lessonId !== lessonId) {
          return res.status(400).json({ error: 'Poll does not belong to this lesson' });
        }

        const pollSession = poll.sessionId ? findClassroomSessionById(poll.sessionId) : null;
        if (pollSession && pollSession.lesson_id !== lessonId) {
          return res.status(403).json({ error: 'Poll does not belong to this lesson' });
        }
        const readAuth = readDecision(req, lessonId, pollSession ?? null);
        if (rejectUnless(res, readAuth)) return;

        if (!votedOption) {
          return res.status(400).json({ error: 'Missing vote option' });
        }

        // 选项必须是该投票的可选项之一，否则会落库 "undefined" 之类的脏值
        if (poll.options.length > 0 && !poll.options.includes(votedOption)) {
          return res.status(400).json({ error: 'Invalid vote option' });
        }

        // 写入 + 实时聚合收敛在服务层（#427）。
        const { distribution, totalVotes: total } = classroomSessionService.voteQuickPoll(
          pollId,
          String(studentId),
          String(studentName),
          votedOption,
        );

        // 实时广播聚合数据。
        // 不再携带 latestVoter：投票应匿名，聚合分布已足够驱动大屏动画，
        // 而投票人姓名不应被同班其他学生从 socket 帧里读到。
        if (io) {
          const updatePayload = {
            pollId,
            lessonId,
            distribution,
            totalVotes: total,
          };
          emitClassroomEvent(io, lessonId, 'classroom:quick_poll_updated', updatePayload, {
            classId: pollSession?.class_id,
          });
        }

        // 失效大屏与报表只读缓存
        invalidateClassroomReadCache(lessonId, poll.sessionId);

        res.json({ success: true, distribution, totalVotes: total });
      } catch (e: any) {
        sendSafeError(res, e, 500);
      }
    },
  );

  // 教师结束投票
  app.post(
    '/api/classroom/sessions/:lessonId/quick-poll/:pollId/close',
    requireAuth('teacher', 'administrator'),
    async (req: Request, res: Response) => {
      try {
        const { lessonId, pollId } = req.params;
        // v0.6.1 审计 N-4：close 与 vote 同样的课节归属校验 —— 此前仅凭
        // pollId 即可关闭任意课节进行中的投票（多教师部署可误关他班）。
        const poll = classroomSessionService.getQuickPoll(pollId);
        if (!poll) {
          return res.status(404).json({ error: 'Poll not found' });
        }
        if (poll.lessonId && poll.lessonId !== lessonId) {
          return res.status(403).json({ error: 'Poll does not belong to this lesson' });
        }

        const pollSession = poll.sessionId ? findClassroomSessionById(poll.sessionId) : null;
        const control = controlDecision(req, lessonId, pollSession ?? null);
        if (rejectUnless(res, control)) return;

        const { distribution, totalVotes: total } = classroomSessionService.closeQuickPoll(pollId);

        publishActivityCompleted(kernelContainer.eventBus, {
          source: 'classroom-interaction',
          activityId: 'classroom-legacy:quick-poll',
          lessonId,
          sessionId: poll.sessionId,
          classId: pollSession?.class_id,
          completedAt: Date.now(),
          raw: { pollId, totalVotes: total },
        });

        if (io) {
          emitClassroomEvent(
            io,
            lessonId,
            'classroom:quick_poll_closed',
            { pollId, distribution, totalVotes: total },
            { classId: pollSession?.class_id },
          );
        }

        // 失效大屏与报表只读缓存
        invalidateClassroomReadCache(lessonId, poll.sessionId);

        res.json({ success: true, distribution, totalVotes: total });
      } catch (e: any) {
        sendSafeError(res, e, 500);
      }
    },
  );

  // ── 2.5. 课堂随堂测评与考试 (In-Class Assessment & Exam) ────────────────
  // 教师课内发起测评/随堂考 (Issue #123)
  app.post(
    '/api/classroom/sessions/:lessonId/assessment',
    requireAuth('teacher', 'administrator'),
    async (req: Request, res: Response) => {
      try {
        const { lessonId } = req.params;
        const { assessmentId, durationSec, opensAt, closesAt } = req.body ?? {};
        if (!assessmentId) {
          return res.status(400).json({ error: 'assessmentId is required' });
        }
        const teacherId = actorUserId((req as any).session) || getActorId(req) || 'teacher';
        const control = controlDecision(req, lessonId);
        if (rejectUnless(res, control)) return;
        const session = await classroomService.getOrCreateSession(lessonId, teacherId);

        const classId = session?.class_id || session?.classId || req.body?.classId;
        if (!classId) {
          return res.status(400).json({ error: 'No class linked to this lesson session' });
        }
        const cls = db.prepare('SELECT owner_user_id FROM classes WHERE id = ?').get(classId) as
          { owner_user_id: string | null } | undefined;
        if (cls?.owner_user_id && cls.owner_user_id.trim()) {
          const clsAuth = authorizeClass(db, (req as any).session, classId, 'staff');
          if (rejectUnless(res, clsAuth)) return;
        }

        const assessRow = db.prepare('SELECT owner_id, title, kind FROM assessments WHERE id = ?').get(assessmentId) as
          { owner_id: string; title: string; kind: string } | undefined;
        if (!assessRow) {
          return res.status(404).json({ error: 'Assessment not found' });
        }
        const ownerId = assessRow.owner_id || teacherId;

        const now = Date.now();
        const asg = assessmentService.publish(assessmentId, ownerId, {
          classId,
          lessonId,
          durationSec: durationSec ? Number(durationSec) : null,
          opensAt: opensAt ? Number(opensAt) : now,
          closesAt: closesAt ? Number(closesAt) : null,
          createdBy: teacherId,
        });

        let settings: any = {};
        try {
          settings = session.settings_json ? JSON.parse(session.settings_json) : {};
        } catch (_) {
          settings = {};
        }
        const activeAssessment = {
          assignmentId: asg.id,
          assessmentId,
          title: assessRow.title,
          kind: assessRow.kind,
          durationSec: asg.durationSec,
          opensAt: asg.opensAt,
          closesAt: asg.closesAt,
          startedAt: now,
        };
        settings.activeAssessment = activeAssessment;
        db.prepare('UPDATE classroom_sessions SET settings_json = ? WHERE id = ?').run(
          JSON.stringify(settings),
          session.id,
        );

        if (io) {
          emitClassroomEvent(io, lessonId, 'classroom:assessment_started', activeAssessment, { classId });
        }

        res.status(201).json({
          success: true,
          assignmentId: asg.id,
          assignment: asg,
          activeAssessment,
        });
      } catch (e: any) {
        sendSafeError(res, e, 500);
      }
    },
  );

  // 教师查询当前课堂测评的实时作答进度与大屏统计卡片 (Issue #123)
  app.get(
    '/api/classroom/sessions/:lessonId/assessment-progress',
    requireAuth('teacher', 'administrator'),
    async (req: Request, res: Response) => {
      try {
        const { lessonId } = req.params;
        const control = controlDecision(req, lessonId);
        if (rejectUnless(res, control)) return;
        let assignmentId = req.query.assignmentId as string | undefined;

        if (!assignmentId) {
          const row = db
            .prepare('SELECT id FROM assessment_assignments WHERE lesson_id = ? ORDER BY created_at DESC LIMIT 1')
            .get(lessonId) as { id: string } | undefined;
          if (row) assignmentId = row.id;
        }

        if (!assignmentId) {
          return res.status(404).json({ error: 'No assessment assignment found for this lesson' });
        }

        const progress = assessmentService.getProgressSummary(assignmentId);
        res.json({
          success: true,
          ...progress,
          progress,
        });
      } catch (e: any) {
        sendSafeError(res, e, 500);
      }
    },
  );

  // ── 3. 毫秒级竞技抢答器 (Buzzer) ──────────────────────────────────────

  // 教师启动抢答
  app.post(
    '/api/classroom/sessions/:lessonId/buzzer',
    requireAuth('teacher', 'administrator'),
    async (req: Request, res: Response) => {
      try {
        const { lessonId } = req.params;
        const { title = '全班极速抢答' } = req.body;
        const teacherId = getActorId(req) || 'teacher';

        const control = controlDecision(req, lessonId);
        if (rejectUnless(res, control)) return;

        const session = await classroomService.getOrCreateSession(lessonId, teacherId);

        const buzzerId = randomId('bz_');
        const now = Date.now();

        db.prepare(
          `
        INSERT INTO classroom_buzzers (id, session_id, lesson_id, title, status, created_at)
        VALUES (?, ?, ?, ?, 'READY', ?)
      `,
        ).run(buzzerId, session.id, lessonId, title, now);

        const buzzerData = {
          id: buzzerId,
          sessionId: session.id,
          lessonId,
          title,
          status: 'READY',
          winner: null,
          startTime: now,
        };

        if (io) {
          emitClassroomEvent(io, lessonId, 'classroom:buzzer_ready', buzzerData, { classId: session.class_id });
        }

        res.json({ success: true, buzzer: buzzerData });
      } catch (e: any) {
        sendSafeError(res, e, 500);
      }
    },
  );

  // 学生按下抢答按钮（原子裁决：先到先得）
  app.post(
    '/api/classroom/sessions/:lessonId/buzzer/:buzzerId/buzz',
    requireAuth('student', 'teacher', 'administrator'),
    async (req: Request, res: Response) => {
      try {
        const { lessonId, buzzerId } = req.params;
        const session = (req as any).session;
        const studentId = session.studentId || session.userId || getActorId(req) || 'student';
        const studentName = session.studentName || session.name || studentId;

        const buzzer = db
          .prepare(
            'SELECT id, session_id, lesson_id, title, status, winner_student_id, winner_student_name, winner_response_time_ms, created_at FROM classroom_buzzers WHERE id = ?',
          )
          .get(buzzerId) as any;
        if (!buzzer) {
          return res.status(404).json({ error: 'Buzzer not found' });
        }
        if (buzzer.lesson_id && buzzer.lesson_id !== lessonId) {
          return res.status(403).json({ error: 'Buzzer does not belong to this lesson' });
        }

        const buzzerSession = buzzer.session_id ? findClassroomSessionById(buzzer.session_id) : null;
        const readAuth = readDecision(req, lessonId, buzzerSession ?? null);
        if (rejectUnless(res, readAuth)) return;

        if (buzzer.status === 'LOCKED') {
          return res.json({
            success: false,
            won: false,
            winner: {
              studentId: buzzer.winner_student_id,
              studentName: buzzer.winner_student_name,
              responseTimeMs: buzzer.winner_response_time_ms,
            },
          });
        }

        const responseTimeMs = Math.max(0, Date.now() - buzzer.created_at);

        // 原子性 UPDATE：仅当 status 仍为 READY 时生效
        const updateResult = db
          .prepare(
            `
        UPDATE classroom_buzzers
        SET status = 'LOCKED', winner_student_id = ?, winner_student_name = ?, winner_response_time_ms = ?
        WHERE id = ? AND status = 'READY'
      `,
          )
          .run(studentId, studentName, responseTimeMs, buzzerId);

        const won = updateResult.changes > 0;

        if (won) {
          const winnerPayload = {
            buzzerId,
            lessonId,
            winnerStudentId: studentId,
            winnerStudentName: studentName,
            responseTimeMs,
          };
          if (io) {
            emitClassroomEvent(io, lessonId, 'classroom:buzzer_winner', winnerPayload, {
              classId: buzzerSession?.class_id,
            });
          }
        }

        res.json({
          success: true,
          won,
          winner: won
            ? { studentId, studentName, responseTimeMs }
            : (() => {
                // P0-1 修复：失败路径重读，避免并发下返回更新前的空赢家
                const fresh = db
                  .prepare(
                    'SELECT id, session_id, lesson_id, title, status, winner_student_id, winner_student_name, winner_response_time_ms, created_at FROM classroom_buzzers WHERE id = ?',
                  )
                  .get(buzzerId) as any;
                return {
                  studentId: fresh?.winner_student_id ?? null,
                  studentName: fresh?.winner_student_name ?? null,
                  responseTimeMs: fresh?.winner_response_time_ms ?? null,
                };
              })(),
        });
      } catch (e: any) {
        sendSafeError(res, e, 500);
      }
    },
  );

  // 教师重置抢答器
  app.post(
    '/api/classroom/sessions/:lessonId/buzzer/:buzzerId/reset',
    requireAuth('teacher', 'administrator'),
    async (req: Request, res: Response) => {
      try {
        const { lessonId, buzzerId } = req.params;
        // v0.6.1 审计 N-4：reset 与 vote 同样的课节归属校验 —— 此前仅凭
        // buzzerId 即可重置任意课节的抢答器。
        const buzzer = db
          .prepare('SELECT lesson_id, session_id FROM classroom_buzzers WHERE id = ?')
          .get(buzzerId) as any;
        if (!buzzer) {
          return res.status(404).json({ error: 'Buzzer not found' });
        }
        if (buzzer.lesson_id && buzzer.lesson_id !== lessonId) {
          return res.status(403).json({ error: 'Buzzer does not belong to this lesson' });
        }
        const buzzerSession = buzzer.session_id ? findClassroomSessionById(buzzer.session_id) : null;
        const control = controlDecision(req, lessonId, buzzerSession ?? null);
        if (rejectUnless(res, control)) return;
        const now = Date.now();
        db.prepare(
          `
        UPDATE classroom_buzzers
        SET status = 'READY', winner_student_id = NULL, winner_student_name = NULL, winner_response_time_ms = NULL, created_at = ?
        WHERE id = ?
      `,
        ).run(now, buzzerId);

        if (io) {
          emitClassroomEvent(
            io,
            lessonId,
            'classroom:buzzer_reset',
            { buzzerId, lessonId },
            {
              classId: buzzerSession?.class_id,
            },
          );
        }

        res.json({ success: true });
      } catch (e: any) {
        sendSafeError(res, e, 500);
      }
    },
  );

  // ── 4. 听懂反馈晴雨表 (Pacing Signal) ──────────────────────────────────

  // 学生发送学习节奏信号
  app.post(
    '/api/classroom/sessions/:lessonId/pacing',
    requireAuth('student', 'teacher', 'administrator'),
    async (req: Request, res: Response) => {
      try {
        const { lessonId } = req.params;
        const { signal, signalType, segmentId, action, toggle } = req.body || {};
        const session = (req as any).session;
        const studentId = session.studentId || session.userId || getActorId(req) || 'student';

        // 兼容两种字段名（服务端契约为 signal，早期前端发的是 signalType）
        const rawSignal = signal !== undefined ? signal : signalType;
        const isCancelAction = action === 'cancel' || rawSignal === null || rawSignal === 'CANCEL';

        // TOO_FAST=讲太快(希望慢一点) / SLOW=讲太慢(希望快一点) / CONFUSED=困惑 / CLEAR=理解
        if (!isCancelAction && !['TOO_FAST', 'SLOW', 'CONFUSED', 'CLEAR'].includes(rawSignal)) {
          return res.status(400).json({ error: 'Invalid pacing signal' });
        }

        const activeSession = db
          .prepare(
            'SELECT id, lesson_id, class_id, teacher_id, current_segment_id, stage FROM classroom_sessions WHERE lesson_id = ? ORDER BY created_at DESC LIMIT 1',
          )
          .get(lessonId) as any;

        // Issue #248：归档会话不再接收节奏信号。
        // 与结课通票对齐（exit-ticket 显式拒绝归档）—— 此前只有通票守住了
        // 「课已结束就别再往里写」的边界，节奏信号仍能往归档会话里塞「无主」数据。
        if (activeSession && activeSession.stage === ARCHIVED_REPORT_STAGE) {
          return res.status(409).json({ error: '课堂已归档，无法再提交节奏信号' });
        }

        const readAuth = readDecision(req, lessonId, activeSession ?? null);
        if (rejectUnless(res, readAuth)) return;

        const sessionId = activeSession ? activeSession.id : `s_${lessonId}`;

        // 环节标识：如果请求中指定则用指定的，否则使用当前课节正在进行的环节，未指定则归一化为 'default'
        const targetSegmentId =
          segmentId !== undefined && segmentId !== null && String(segmentId).trim()
            ? String(segmentId).trim()
            : activeSession?.current_segment_id || 'default';

        // 课堂高频互动写入节流与微批量落库引擎 (Issue #411)
        const pacingResult = pacingSignalAccumulator.recordSignal({
          sessionId,
          segmentId: targetSegmentId,
          studentId,
          signal: isCancelAction ? null : rawSignal,
          action: isCancelAction ? 'cancel' : undefined,
          toggle: Boolean(toggle),
        });

        const currentSignal = pacingResult.currentSignal;
        const summary = pacingResult.summary;
        const overallSummary = pacingResult.overallSummary;

        if (io) {
          emitClassroomEvent(
            io,
            lessonId,
            'classroom:pacing_updated',
            {
              lessonId,
              segmentId: targetSegmentId,
              summary,
              overallSummary,
            },
            { classId: activeSession?.class_id },
          );
        }

        // 失效节奏聚合与相关大屏缓存
        invalidateClassroomReadCache(lessonId, sessionId);

        res.json({
          success: true,
          activeSegmentId: targetSegmentId,
          currentSignal,
          summary,
          overallSummary,
        });
      } catch (e: any) {
        sendSafeError(res, e, 500);
      }
    },
  );

  // 查询当前课节按环节与全课维度的节奏晴雨表汇总及当前用户的选择状态
  app.get(
    '/api/classroom/sessions/:lessonId/pacing-summary',
    requireAuth('student', 'teacher', 'administrator'),
    async (req: Request, res: Response) => {
      try {
        const { lessonId } = req.params;
        const { segmentId } = req.query;
        const session = (req as any).session;
        const studentId = session?.studentId || session?.userId || getActorId(req);

        const activeSession = db
          .prepare(
            'SELECT id, lesson_id, class_id, teacher_id, current_segment_id FROM classroom_sessions WHERE lesson_id = ? ORDER BY created_at DESC LIMIT 1',
          )
          .get(lessonId) as any;
        if (!activeSession) {
          return res.json({
            success: true,
            activeSegmentId: 'default',
            mySignal: null,
            currentSegmentSummary: { TOO_FAST: 0, SLOW: 0, CONFUSED: 0, CLEAR: 0 },
            overallSummary: { TOO_FAST: 0, SLOW: 0, CONFUSED: 0, CLEAR: 0 },
            segmentsBreakdown: {},
          });
        }

        const readAuth = readDecision(req, lessonId, activeSession);
        if (rejectUnless(res, readAuth)) return;

        const sessionId = activeSession.id;
        const targetSegmentId =
          segmentId !== undefined && segmentId !== null && String(segmentId).trim()
            ? String(segmentId).trim()
            : activeSession.current_segment_id || 'default';

        let mySignal: string | null = null;
        if (studentId) {
          const accSummary = pacingSignalAccumulator.getSummary(sessionId, targetSegmentId, studentId);
          mySignal = accSummary.currentSignal;
        }

        const { segmentsBreakdown, overallSummary } = classroomReadCache.getOrCompute(
          `pacing-agg:${sessionId}`,
          () => pacingSignalAccumulator.getBreakdown(sessionId),
          2000,
        );
        const currentSegmentSummary = segmentsBreakdown[targetSegmentId] || {
          TOO_FAST: 0,
          SLOW: 0,
          CONFUSED: 0,
          CLEAR: 0,
        };

        res.json({
          success: true,
          activeSegmentId: targetSegmentId,
          mySignal,
          currentSegmentSummary,
          overallSummary,
          segmentsBreakdown,
        });
      } catch (e: any) {
        sendSafeError(res, e, 500);
      }
    },
  );

  // ── 5. 结课通票 (Exit Ticket) ──────────────────────────────────────────

  // 学生提交 60s 结课通票
  app.post(
    '/api/classroom/sessions/:lessonId/exit-ticket',
    requireAuth('student', 'teacher', 'administrator'),
    async (req: Request, res: Response) => {
      try {
        const { lessonId } = req.params;
        const {
          rating = 5,
          puzzledConcept = '',
          feedback = '',
          feedbackNotes = '',
          coreAnswer = null,
          isCorrect = null,
          tierLevel = 'passed',
          challengeAnswer = null,
        } = req.body;
        const session = (req as any).session;
        const studentId = session.studentId || session.userId || getActorId(req) || 'student';
        const studentName = session.studentName || session.name || studentId;

        const activeSession = db
          .prepare(
            'SELECT id, lesson_id, class_id, teacher_id, stage FROM classroom_sessions WHERE lesson_id = ? ORDER BY created_at DESC LIMIT 1',
          )
          .get(lessonId) as any;
        // v0.6.1 数据真实性：无活动会话拒绝提交 —— 此前写入合成 `s_${lessonId}`
        // 会话的「无主票据」，伪造会话归属且绕过阶段校验
        if (!activeSession) {
          return res.status(404).json({ error: '当前课节没有进行中的课堂会话，无法提交结课通票' });
        }
        if (activeSession.stage === ARCHIVED_REPORT_STAGE) {
          return res.status(409).json({ error: '课堂已归档，无法再提交结课通票' });
        }

        const readAuth = readDecision(req, lessonId, activeSession);
        if (rejectUnless(res, readAuth)) return;

        const sessionId = activeSession.id;

        const ticketId = randomId('ticket_');
        const now = Date.now();

        try {
          db.prepare(
            `
          INSERT INTO classroom_exit_tickets (
            id, session_id, lesson_id, student_id, student_name, rating, puzzled_concept, feedback,
            core_answer, is_correct, tier_level, challenge_answer, created_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(session_id, student_id) DO UPDATE SET
            rating = excluded.rating,
            puzzled_concept = excluded.puzzled_concept,
            feedback = excluded.feedback,
            core_answer = excluded.core_answer,
            is_correct = excluded.is_correct,
            tier_level = excluded.tier_level,
            challenge_answer = excluded.challenge_answer,
            created_at = excluded.created_at
        `,
          ).run(
            ticketId,
            sessionId,
            lessonId,
            studentId,
            studentName,
            rating,
            puzzledConcept,
            feedback || feedbackNotes,
            coreAnswer,
            isCorrect ? 1 : 0,
            tierLevel,
            challengeAnswer,
            now,
          );
        } catch {
          // Fallback to legacy schema for unmigrated test DBs
          db.prepare(
            `
          INSERT INTO classroom_exit_tickets (id, session_id, lesson_id, student_id, student_name, rating, puzzled_concept, feedback, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(session_id, student_id) DO UPDATE SET
            rating = excluded.rating,
            puzzled_concept = excluded.puzzled_concept,
            feedback = excluded.feedback,
            created_at = excluded.created_at
        `,
          ).run(
            ticketId,
            sessionId,
            lessonId,
            studentId,
            studentName,
            rating,
            puzzledConcept,
            feedback || feedbackNotes,
            now,
          );
        }

        const countRow = db
          .prepare('SELECT COUNT(*) as count FROM classroom_exit_tickets WHERE session_id = ?')
          .get(sessionId) as any;

        publishActivityCompleted(kernelContainer.eventBus, {
          source: 'classroom-interaction',
          activityId: 'classroom-legacy:exit-ticket',
          lessonId,
          sessionId,
          classId: activeSession.class_id,
          studentId,
          completedAt: now,
          raw: { ticketId, rating, tierLevel },
        });

        if (io) {
          // 此前这里只投 `lesson-${lessonId}`（无人加入的房间）且**没有任何全局兜底**，
          // 导致学生提交结课通票后教师大屏永远收不到该事件，只能刷新页面。
          emitClassroomEvent(
            io,
            lessonId,
            'classroom:exit_ticket_submitted',
            {
              lessonId,
              totalSubmitted: countRow?.count || 1,
            },
            { classId: activeSession.class_id },
          );
        }

        // 失效结课通票聚合与大屏只读缓存
        invalidateClassroomReadCache(lessonId, sessionId);

        res.json({ success: true, totalSubmitted: countRow?.count || 1 });
      } catch (e: any) {
        sendSafeError(res, e, 500);
      }
    },
  );

  // 教师获取结课通票自适应梯级分析与疑点汇总
  app.get(
    '/api/classroom/sessions/:lessonId/exit-ticket-summary',
    requireAuth('teacher', 'administrator'),
    async (req: Request, res: Response) => {
      try {
        const { lessonId } = req.params;
        const activeSession = db
          .prepare(
            'SELECT id, lesson_id, class_id, teacher_id, stage FROM classroom_sessions WHERE lesson_id = ? ORDER BY created_at DESC LIMIT 1',
          )
          .get(lessonId) as any;
        // v0.6.1 数据真实性：无活动会话拒绝提交 —— 此前写入合成 `s_${lessonId}`
        // 会话的「无主票据」，伪造会话归属且绕过阶段校验
        if (!activeSession) {
          return res.status(404).json({ error: '当前课节没有进行中的课堂会话，无法提交结课通票' });
        }

        const control = controlDecision(req, lessonId, activeSession);
        if (rejectUnless(res, control)) return;

        const sessionId = activeSession.id;

        const summaryData = classroomReadCache.getOrCompute(
          `exit-ticket-summary:${sessionId}`,
          () => {
            let rows: any[];
            try {
              rows = db
                .prepare(
                  `
              SELECT student_id, student_name, rating, puzzled_concept, feedback, core_answer, is_correct, tier_level, challenge_answer, created_at
              FROM classroom_exit_tickets
              WHERE session_id = ?
            `,
                )
                .all(sessionId) as any[];
            } catch {
              rows = db
                .prepare(
                  `
              SELECT student_id, student_name, rating, puzzled_concept, feedback, created_at
              FROM classroom_exit_tickets
              WHERE session_id = ?
            `,
                )
                .all(sessionId) as any[];
            }

            const totalCount = rows.length;
            const avgRating =
              totalCount > 0
                ? parseFloat((rows.reduce((acc, r) => acc + (r.rating || 5), 0) / totalCount).toFixed(1))
                : 0;

            const tierDistribution = {
              passed: rows.filter((r) => r.tier_level === 'passed').length,
              remediation: rows.filter((r) => r.tier_level === 'remediation').length,
              challenge_done: rows.filter((r) => r.tier_level === 'challenge_done').length,
            };

            const puzzledConcepts = rows.map((r) => (r.puzzled_concept || '').trim()).filter(Boolean);

            return {
              totalCount,
              avgRating,
              tierDistribution,
              puzzledConcepts,
              submissions: rows,
            };
          },
          3000,
        );

        res.json({
          success: true,
          sessionId,
          lessonId,
          ...summaryData,
        });
      } catch (e: any) {
        sendSafeError(res, e, 500);
      }
    },
  );

  // ── 6. 大屏公开脱敏数据接口 (Stage Display) ────────────────────────────

  app.get('/api/classroom/stage/:lessonId/data', requireScopedAuth('class-member'), (req: Request, res: Response) => {
    try {
      const { lessonId } = req.params;

      const session = db
        .prepare('SELECT * FROM classroom_sessions WHERE lesson_id = ? ORDER BY created_at DESC LIMIT 1')
        .get(lessonId) as any;

      if (session) {
        const readAuth = readDecision(req, lessonId, session);
        if (rejectUnless(res, readAuth)) return;
      }

      // 提取大屏数据库聚合指标（只读缓存 2 秒，隔离高频学生轮询慢查询穿透）
      const stageDbData = classroomReadCache.getOrCompute(
        `stage-db:${lessonId}:${session ? session.id : 'none'}`,
        () => {
          // 提取活动投票（仅聚合，脱敏）
          let activePollData = null;
          if (session) {
            const poll = db
              .prepare(
                'SELECT * FROM classroom_quick_polls WHERE session_id = ? AND status = ? ORDER BY created_at DESC LIMIT 1',
              )
              .get(session.id, 'ACTIVE') as any;

            if (poll) {
              const rows = db
                .prepare(
                  'SELECT selected_option, COUNT(*) as count FROM classroom_poll_votes WHERE poll_id = ? GROUP BY selected_option',
                )
                .all(poll.id) as { selected_option: string; count: number }[];
              const distribution: Record<string, number> = {};
              let total = 0;
              rows.forEach((r) => {
                distribution[r.selected_option] = r.count;
                total += r.count;
              });

              let parsedOptions = [];
              try {
                parsedOptions = JSON.parse(poll.options_json);
              } catch (_) {}

              activePollData = {
                id: poll.id,
                title: poll.title,
                questionType: poll.question_type,
                options: parsedOptions,
                distribution,
                totalVotes: total,
              };
            }
          }

          // 提取活动抢答器（仅展示胜出者昵称，不暴露敏感身份）
          let activeBuzzerData = null;
          if (session) {
            const buzzer = db
              .prepare('SELECT * FROM classroom_buzzers WHERE session_id = ? ORDER BY created_at DESC LIMIT 1')
              .get(session.id) as any;
            if (buzzer) {
              activeBuzzerData = {
                id: buzzer.id,
                title: buzzer.title,
                status: buzzer.status,
                winnerName: buzzer.winner_student_name || null,
                responseTimeMs: buzzer.winner_response_time_ms || null,
              };
            }
          }

          // 提取课堂节奏晴雨表（过去 10 分钟脱敏汇总）
          const tenMinsAgo = Date.now() - 10 * 60 * 1000;
          const pacingRows = session
            ? (db
                .prepare(
                  `
                SELECT signal_type, COUNT(*) as count
                FROM classroom_pacing_signals
                WHERE session_id = ? AND created_at > ?
                GROUP BY signal_type
              `,
                )
                .all(session.id, tenMinsAgo) as { signal_type: string; count: number }[])
            : [];

          // v0.6.1：补 SLOW 键 —— 学生提交含 SLOW，此前聚合漏键致「快一点」在大屏不可见
          const pacingSummary: Record<string, number> = { TOO_FAST: 0, SLOW: 0, CONFUSED: 0, CLEAR: 0 };
          pacingRows.forEach((r) => {
            pacingSummary[r.signal_type] = r.count;
          });

          let expectedStudents = 0;
          let attendedStudents = 0;
          if (session?.class_id) {
            try {
              const row = db
                .prepare('SELECT COUNT(*) AS n FROM class_students WHERE class_id = ?')
                .get(session.class_id) as any;
              expectedStudents = Number(row?.n) || 0;
            } catch (_) {
              expectedStudents = 0;
            }

            // 实到 = 至少产生过一条课堂痕迹的学生
            if (expectedStudents > 0) {
              try {
                const touched = db
                  .prepare(
                    `
                  SELECT COUNT(DISTINCT student_id) AS n FROM (
                    SELECT pv.student_id
                      FROM classroom_poll_votes pv
                      JOIN classroom_quick_polls p ON p.id = pv.poll_id
                     WHERE p.session_id = ?
                    UNION
                    SELECT student_id FROM classroom_pacing_signals WHERE session_id = ?
                    UNION
                    SELECT student_id FROM classroom_exit_tickets   WHERE session_id = ?
                    UNION
                    SELECT student_id FROM lesson_quiz_submissions   WHERE lesson_id = ? AND id NOT LIKE 'sim-quiz-%'
                    UNION
                    SELECT lc.student_id
                      FROM lesson_checkins lc
                      JOIN class_students lc_cs ON lc_cs.class_id = ? AND lc_cs.student_id = lc.student_id
                     WHERE lc.lesson_id = ?
                    UNION
                    SELECT sa.student_id
                      FROM attendance sa
                      JOIN schedules sch ON sch.id = sa.schedule_id
                      JOIN class_students sa_cs ON sa_cs.class_id = sch.class_id AND sa_cs.student_id = sa.student_id
                     WHERE sa.status IN ('present', 'late', 'leave_early')
                       AND sch.class_id = ?
                       AND (sch.lesson_id = ? OR sch.lesson_id = '')
                  )
                `,
                  )
                  .get(
                    session.id,
                    session.id,
                    session.id,
                    lessonId,
                    session.class_id,
                    lessonId,
                    session.class_id,
                    lessonId,
                  ) as any;
                attendedStudents = Number(touched?.n) || 0;
              } catch (e) {
                console.warn('[classroom.stage] attended query failed:', e);
                attendedStudents = 0;
              }
            }
          }

          // ── 课堂动态流（最近 12 条，脱敏） ────────────────────────────
          let feed: Array<{ id: string; type: string; message: string; actorName: string | null; at: number }>;
          try {
            const rows = db
              .prepare(
                `SELECT id, type, message, actor_name, created_at
                 FROM classroom_feed WHERE lesson_id = ? ORDER BY created_at DESC LIMIT 12`,
              )
              .all(lessonId) as any[];
            feed = (rows || []).map((r) => ({
              id: String(r.id),
              type: String(r.type),
              message: String(r.message ?? ''),
              actorName: r.actor_name ?? null,
              at: Number(r.created_at) || 0,
            }));
          } catch (_) {
            feed = [];
          }

          // ── 互动课件参与（提交 / 参与人数 / 完成度） ────────────────────
          let courseware: { attempts: number; participants: number; completed: number; avgCompletion: number } | null;
          try {
            const row = db
              .prepare(
                `SELECT COUNT(*) AS attempts,
                        COUNT(DISTINCT student_id) AS participants,
                        SUM(CASE WHEN status IN ('completed','submitted','finished') THEN 1 ELSE 0 END) AS completed,
                        AVG(COALESCE(r.completion, 0)) AS avg_completion
                 FROM courseware_attempt a
                 LEFT JOIN submission_result r ON r.attempt_id = a.id
                 WHERE a.student_id NOT IN ('guest','teacher','teacher_preview','')`,
              )
              .get() as any;
            courseware = {
              attempts: Number(row?.attempts) || 0,
              participants: Number(row?.participants) || 0,
              completed: Number(row?.completed) || 0,
              avgCompletion: Math.round((Number(row?.avg_completion) || 0) * 100),
            };
          } catch (_) {
            courseware = { attempts: 0, participants: 0, completed: 0, avgCompletion: 0 };
          }

          // ── 本节已交结课通票人数 ──────────────────────────────────────
          let exitTicketSubmitted = 0;
          try {
            if (session) {
              exitTicketSubmitted = Number(
                (
                  db
                    .prepare('SELECT COUNT(*) AS n FROM classroom_exit_tickets WHERE session_id = ?')
                    .get(session.id) as any
                )?.n || 0,
              );
            }
          } catch (_) {
            exitTicketSubmitted = 0;
          }

          return {
            activePollData,
            activeBuzzerData,
            pacingSummary,
            expectedStudents,
            attendedStudents,
            feed,
            courseware,
            exitTicketSubmitted,
          };
        },
        2000,
      );

      // 在线名单来自 presence 的内存态（实时心跳）
      const onlineIds = getOnlineStudentIds();
      const attendance = {
        online: onlineIds.length,
        onlineInClass: session?.class_id
          ? onlineIds.filter((id) => {
              try {
                return !!db
                  .prepare('SELECT 1 FROM class_students WHERE class_id = ? AND student_id = ?')
                  .get(session.class_id, id);
              } catch {
                return false;
              }
            }).length
          : onlineIds.length,
        expected: stageDbData.expectedStudents,
        attended: Math.max(stageDbData.attendedStudents, 0),
      };

      res.json({
        lessonId,
        classId: session?.class_id || null,
        sessionId: session?.id || null,
        stage: session?.stage || 'PRE_CLASS_READY',
        stageStartedAt: session?.started_at ?? null,
        checkinCode: session?.checkin_code || null,
        activePoll: stageDbData.activePollData,
        activeBuzzer: stageDbData.activeBuzzerData,
        pacing: stageDbData.pacingSummary,
        attendance,
        feed: stageDbData.feed,
        courseware: stageDbData.courseware,
        exitTicketSubmitted: stageDbData.exitTicketSubmitted,
      });
    } catch (e: any) {
      sendSafeError(res, e, 500);
    }
  });

  // ── 7. 全景课堂学情简报 (Panoramic Report) ─────────────────────────────

  app.get(
    '/api/classroom/sessions/:lessonId/panoramic-report',
    requireAuth('teacher', 'administrator'),
    (req: Request, res: Response) => {
      try {
        const { lessonId } = req.params;
        const requestedSessionId =
          typeof req.query.sessionId === 'string' && req.query.sessionId.trim() ? req.query.sessionId.trim() : null;

        const session = requestedSessionId
          ? (db
              .prepare('SELECT * FROM classroom_sessions WHERE id = ? AND lesson_id = ?')
              .get(requestedSessionId, lessonId) as any)
          : (db
              .prepare('SELECT * FROM classroom_sessions WHERE lesson_id = ? ORDER BY created_at DESC LIMIT 1')
              .get(lessonId) as any);

        if (!session) {
          return res.status(404).json({ error: 'No classroom session found for this lesson' });
        }

        if (!canManageClassroomSession(req, session)) {
          return res.status(403).json({ error: 'Forbidden' });
        }

        const targetClassId = (req.query.classId as string) || session.class_id || 'all';
        const cacheKey = `panoramic:${lessonId}:${session.id}:${targetClassId}`;

        const report = classroomReadCache.getOrCompute(
          cacheKey,
          () => {
            // 测验表现汇总
            // v0.6.1 数据真实性：排除「模拟答题」产生的假记录（id 前缀 sim-quiz-），
            // 模拟数据不得混入真实学情统计
            const quizSubmissions = db
              .prepare(
                "SELECT score, is_correct, time_spent_ms FROM lesson_quiz_submissions WHERE lesson_id = ? AND id NOT LIKE 'sim-quiz-%'",
              )
              .all(lessonId) as { score: number; is_correct: number; time_spent_ms: number }[];

            const totalQuizSubmissions = quizSubmissions.length;
            const correctQuizSubmissions = quizSubmissions.filter((s) => s.is_correct === 1).length;
            const avgQuizAccuracy =
              totalQuizSubmissions > 0 ? Math.round((correctQuizSubmissions / totalQuizSubmissions) * 100) : 0;

            // 投票参与汇总
            const pollVotesCount =
              (
                db
                  .prepare(
                    `
          SELECT COUNT(*) as count
          FROM classroom_poll_votes v
          JOIN classroom_quick_polls p ON v.poll_id = p.id
          WHERE p.session_id = ?
        `,
                  )
                  .get(session.id) as any
              )?.count || 0;

            const pollOptionRows = db
              .prepare(
                `SELECT v.selected_option AS option, COUNT(*) AS count
             FROM classroom_poll_votes v
             JOIN classroom_quick_polls p ON v.poll_id = p.id
             WHERE p.session_id = ?
             GROUP BY v.selected_option
             ORDER BY count DESC, v.selected_option ASC`,
              )
              .all(session.id) as Array<{ option: string; count: number }>;

            const pollOptionBreakdown = pollOptionRows.map((row) => ({
              option: row.option,
              count: row.count,
              percent: pollVotesCount > 0 ? Math.round((row.count / pollVotesCount) * 100) : 0,
            }));

            // 结课通票汇总
            const exitTickets = db
              .prepare(
                'SELECT student_id, rating, puzzled_concept, feedback FROM classroom_exit_tickets WHERE session_id = ?',
              )
              .all(session.id) as { student_id: string; rating: number; puzzled_concept: string; feedback: string }[];

            // v0.6.1 数据真实性：无评分票据时返回 null（此前写死 '5.0' 满分，
            // 三个消费端在 0 人提交时也展示「5.0★」）；|| 5 的缺省补值一并移除，
            // 只聚合携带真实 rating 的票据。
            const ratedTickets = exitTickets.filter((t) => typeof t.rating === 'number');
            const avgRating =
              ratedTickets.length > 0
                ? Number((ratedTickets.reduce((sum, t) => sum + (t.rating ?? 0), 0) / ratedTickets.length).toFixed(1))
                : null;

            const puzzledConcepts = exitTickets.map((t) => t.puzzled_concept?.trim()).filter((c) => Boolean(c));

            // ── 逐生真实明细（供学情简报 / CSV 导出） ──────────────────────
            // 口径：
            //   quizScore   = 该生本节所有随堂测得分的平均值（无作答 → null）
            //   accuracy    = 该生本节随堂测正确率（无作答 → null）
            //   pollsAnswered = 该生在本次会话中的投票次数（真实计数）
            //   exitRating  = 该生结课通票评分（未提交 → null）
            //   attendance  = 是否出现在投票/测验/通票任一真实互动记录中
            // 绝不使用前端伪计算（旧版曾用 score = 80 + ((i * 7) % 21)）。
            const quizByStudent = db
              .prepare(
                `SELECT student_id,
                  MAX(student_name) as student_name,
                  ROUND(AVG(score), 1) as avg_score,
                  ROUND(AVG(is_correct) * 100, 1) as accuracy,
                  COUNT(*) as quiz_count
           FROM lesson_quiz_submissions
           WHERE lesson_id = ? AND id NOT LIKE 'sim-quiz-%'
           GROUP BY student_id`,
              )
              .all(lessonId) as Array<{
              student_id: string;
              student_name: string | null;
              avg_score: number | null;
              accuracy: number | null;
              quiz_count: number;
            }>;

            const votesByStudent = db
              .prepare(
                `SELECT v.student_id, COUNT(*) as votes
           FROM classroom_poll_votes v
           JOIN classroom_quick_polls p ON v.poll_id = p.id
           WHERE p.session_id = ?
           GROUP BY v.student_id`,
              )
              .all(session.id) as Array<{ student_id: string; votes: number }>;

            const exitByStudent = new Map<string, { rating: number | null; puzzledConcept: string | null }>();
            for (const t of exitTickets as Array<any>) {
              exitByStudent.set(t.student_id, {
                rating: typeof t.rating === 'number' ? t.rating : null,
                puzzledConcept: t.puzzled_concept ?? null,
              });
            }

            // 以「本节有真实互动记录的学生」为主键集合，并集上班级花名册
            const roster =
              targetClassId && targetClassId !== 'all'
                ? (db
                    .prepare(
                      `SELECT s.id, s.name, s.student_number
               FROM students s
               JOIN class_students cs ON s.id = cs.student_id
               WHERE cs.class_id = ?
               ORDER BY s.student_number, s.name`,
                    )
                    .all(targetClassId) as Array<{ id: string; name: string; student_number: string | null }>)
                : [];

            const votesMap = new Map(votesByStudent.map((v) => [v.student_id, v.votes]));
            const quizMap = new Map(quizByStudent.map((q) => [q.student_id, q]));

            const seen = new Set<string>();
            const studentBreakdown: any[] = [];
            const pushStudent = (studentId: string, fallbackName?: string | null) => {
              if (seen.has(studentId)) return;
              seen.add(studentId);
              const q = quizMap.get(studentId);
              const votes = votesMap.get(studentId) ?? 0;
              const exit = exitByStudent.get(studentId);
              studentBreakdown.push({
                studentId,
                studentName: q?.student_name || fallbackName || studentId,
                attendance: Boolean(q) || votes > 0 || Boolean(exit),
                quizScore: q?.avg_score ?? null,
                quizCount: q?.quiz_count ?? 0,
                accuracy: q?.accuracy ?? null,
                pollsAnswered: votes,
                exitRating: exit?.rating ?? null,
                puzzledConcept: exit?.puzzledConcept ?? null,
              });
            };

            // 1) 先放有真实互动记录的学生（按成绩降序，便于简报排序）
            const interacted = new Set<string>([
              ...quizByStudent.map((q) => q.student_id),
              ...votesByStudent.map((v) => v.student_id),
              ...exitByStudent.keys(),
            ]);
            for (const id of Array.from(interacted).sort((a, b) => {
              const sa = quizMap.get(a)?.avg_score ?? -1;
              const sb = quizMap.get(b)?.avg_score ?? -1;
              return sb - sa;
            })) {
              pushStudent(id, quizMap.get(id)?.student_name);
            }
            // 2) 再补花名册中未产生互动的学生（attendance=false，成绩 null）
            for (const st of roster) pushStudent(st.id, st.name);

            let pacingBreakdown: Record<string, Record<string, number>> = {};
            const pacingOverall: Record<string, number> = { TOO_FAST: 0, SLOW: 0, CONFUSED: 0, CLEAR: 0 };
            try {
              const pRows = db
                .prepare(
                  `SELECT segment_id, signal_type, COUNT(*) as count
               FROM classroom_pacing_signals
               WHERE session_id = ?
               GROUP BY segment_id, signal_type`,
                )
                .all(session.id) as any[];
              for (const pr of pRows) {
                const seg = pr.segment_id || 'default';
                if (!pacingBreakdown[seg]) {
                  pacingBreakdown[seg] = { TOO_FAST: 0, SLOW: 0, CONFUSED: 0, CLEAR: 0 };
                }
                pacingBreakdown[seg][pr.signal_type] = pr.count;
                pacingOverall[pr.signal_type] = (pacingOverall[pr.signal_type] || 0) + pr.count;
              }
            } catch (_) {
              pacingBreakdown = {};
            }

            return {
              success: true,
              session: {
                id: session.id,
                lessonId,
                stage: session.stage,
                startedAt: session.started_at,
                endedAt: session.ended_at,
                durationMin:
                  session.started_at && session.ended_at
                    ? Math.round((session.ended_at - session.started_at) / 60000)
                    : 0,
              },
              metrics: {
                quizCount: totalQuizSubmissions,
                quizAccuracy: avgQuizAccuracy,
                pollVotesTotal: pollVotesCount,
                pollOptionBreakdown,
                exitTicketsCount: exitTickets.length,
                exitTicketsAvgRating: avgRating,
                topPuzzledConcepts: puzzledConcepts.slice(0, 10),
                pacingOverall,
                pacingBySegment: pacingBreakdown,
              },
              students: studentBreakdown,
            };
          },
          3000,
        );

        // activity.completed 覆盖度：只读聚合，追加在缓存对象之外，
        // 既不改变既有字段，也不让内存计数污染 3s 的 DB 统计缓存。
        res.json({
          ...report,
          activityCompletions: ctx.activityCompletedTracker?.snapshotForLesson(lessonId) ?? null,
        });
      } catch (e: any) {
        sendSafeError(res, e, 500);
      }
    },
  );

  // ── 8. 实时课堂情绪与参与度追踪 (Real-time Classroom Mood Tracker) ─────────

  // 学生端：查询自己所在班级当前进行中的课堂会话（Issue #109）
  // - 学生角色：强制使用会话自己的 studentId（忽略任何客户端传参，避免越权）
  // - 教师/管理员：可传 ?studentId= 用于「模拟学生视角」查看
  app.get(
    '/api/student/active-session',
    requireAuth('student', 'teacher', 'administrator'),
    (req: Request, res: Response) => {
      try {
        const httpSession = (req as any).session;
        const isStudent = httpSession?.role === 'student';
        const studentId = isStudent
          ? String(httpSession?.studentId || '').trim()
          : typeof req.query.studentId === 'string'
            ? req.query.studentId.trim()
            : '';
        if (!studentId) {
          return res.status(400).json({ error: 'studentId is required' });
        }

        // 取数收敛在 ClassroomSessionService（#427）。
        const activeSession = classroomSessionService.getStudentActiveSession(studentId);

        res.json({ success: true, activeSession });
      } catch (e: any) {
        sendSafeError(res, e, 500);
      }
    },
  );

  // 获取当前活跃中的授课会话
  //
  // Issue #241：此前 SELECT s.* 且无归属裁剪，任意教师可读取全平台活跃会话整行
  // （含 checkin_code / settings_json）。现在与 /api/classroom/sessions 走同一份
  // 归属裁剪与显式投影（ClassroomSessionService，见 #427）。
  app.get('/api/classroom/active-sessions', requireAuth('teacher', 'administrator'), (req: Request, res: Response) => {
    try {
      const sessions = classroomSessionService.listActiveSessions(resolveActorScope(req));
      res.json({ success: true, sessions });
    } catch (e: any) {
      sendSafeError(res, e, 500);
    }
  });
  // 手动抽问按日计数（Issue #243）：读侧补齐 —— 写侧（手动抽问 presence.ts、
  // 白板 rollcall event-routing.ts）早已落库 student_rollcalls，但此前没有
  // 任何读取端点按日聚合，归因弹窗的「今日抽中 N 次」只能硬编码 0。
  // 口径：服务器本地时区的当日 0 点起，全量学生（跨课节公平性统计）。
  app.get(
    '/api/lessons/:lessonId/rollcall-counts',
    requireAuth('teacher', 'administrator'),
    (req: Request, res: Response) => {
      try {
        const { lessonId } = req.params;
        const httpSession = (req as any).session;
        if (!authorizeLessonStaff(db, httpSession, lessonId).ok && !isAdministrator(httpSession)) {
          return res.status(403).json({ error: 'Forbidden' });
        }
        const dayStart = new Date();
        dayStart.setHours(0, 0, 0, 0);
        const rows = db
          .prepare(
            `SELECT student_id, COUNT(*) AS cnt
               FROM student_rollcalls
              WHERE picked_time >= ?
              GROUP BY student_id`,
          )
          .all(dayStart.getTime()) as { student_id: string; cnt: number }[];

        const counts: Record<string, number> = {};
        for (const r of rows) counts[r.student_id] = r.cnt;
        res.json({ success: true, counts, dayStart: dayStart.getTime() });
      } catch (e: any) {
        sendSafeError(res, e, 500);
      }
    },
  );

  // 设置当次课堂选用的教学模式。id 为空字符串表示清除选择。
  app.put(
    '/api/classroom/sessions/:lessonId/teaching-mode',
    requireAuth('teacher', 'administrator'),
    async (req: Request, res: Response) => {
      try {
        const { lessonId } = req.params;
        const { teachingModeId, classId } = req.body || {};
        const teacherId = getActorId(req) || 'teacher';

        const control = controlDecision(req, lessonId);
        if (rejectUnless(res, control)) return;

        const normalizedClassId = typeof classId === 'string' && classId.trim() ? classId.trim() : null;
        if (normalizedClassId) {
          const cls = db.prepare('SELECT owner_user_id FROM classes WHERE id = ?').get(normalizedClassId) as
            { owner_user_id: string | null } | undefined;
          if (cls?.owner_user_id && cls.owner_user_id.trim()) {
            const clsAuth = authorizeClass(db, (req as any).session, normalizedClassId, 'staff');
            if (rejectUnless(res, clsAuth)) return;
          }
        }

        const modeValidation = validateTeachingModeId(teachingModeId);
        if (modeValidation.ok === false) {
          return res.status(modeValidation.status).json({ error: modeValidation.error });
        }

        const session = await classroomService.getOrCreateSession(lessonId, teacherId, classId);
        db.prepare('UPDATE classroom_sessions SET teaching_mode_id = ? WHERE id = ?').run(
          modeValidation.id,
          session.id,
        );

        res.json({ success: true, sessionId: session.id, teachingModeId: modeValidation.id });
      } catch (e: any) {
        sendSafeError(res, e, 500);
      }
    },
  );

  // 课堂情绪与专注度时间序列与统计聚合
  app.get(
    '/api/classroom/sessions/:lessonId/mood-tracker',
    requireAuth('teacher', 'administrator'),
    (req: Request, res: Response) => {
      try {
        const { lessonId } = req.params;
        const windowMinutes = Math.min(60, Math.max(5, parseInt(req.query.minutes as string) || 15));
        const now = Date.now();
        const startTime = now - windowMinutes * 60 * 1000;

        const session = db
          .prepare('SELECT * FROM classroom_sessions WHERE lesson_id = ? ORDER BY created_at DESC LIMIT 1')
          .get(lessonId) as any;

        const control = controlDecision(req, lessonId, session ?? null);
        if (rejectUnless(res, control)) return;

        const sessionId = session ? session.id : null;

        let pacingSignals: any[] = [];
        let pollVotes: any[] = [];
        let buzzers: any[] = [];
        let exitTickets: any[] = [];

        if (sessionId) {
          pacingSignals = db
            .prepare(
              'SELECT signal_type, created_at FROM classroom_pacing_signals WHERE session_id = ? AND created_at >= ? ORDER BY created_at ASC',
            )
            .all(sessionId, startTime) as any[];

          pollVotes = db
            .prepare(
              `
            SELECT v.selected_option, v.voted_at
            FROM classroom_poll_votes v
            JOIN classroom_quick_polls p ON v.poll_id = p.id
            WHERE p.session_id = ? AND v.voted_at >= ?
            ORDER BY v.voted_at ASC
          `,
            )
            .all(sessionId, startTime) as any[];

          buzzers = db
            .prepare('SELECT created_at, status FROM classroom_buzzers WHERE session_id = ? AND created_at >= ?')
            .all(sessionId, startTime) as any[];

          exitTickets = db
            .prepare('SELECT rating, created_at FROM classroom_exit_tickets WHERE session_id = ? AND created_at >= ?')
            .all(sessionId, startTime) as any[];
        }

        // 按分钟切片生成时间序列
        const bucketCount = windowMinutes;
        const bucketSizeMs = 60 * 1000;
        const timelineData = [];

        let clearCount = 0;
        let confusedCount = 0;
        let tooFastCount = 0;

        for (let i = bucketCount - 1; i >= 0; i--) {
          const bucketStart = now - (i + 1) * bucketSizeMs;
          const bucketEnd = now - i * bucketSizeMs;
          const dateObj = new Date(bucketEnd);
          const timeLabel = `${dateObj.getHours().toString().padStart(2, '0')}:${dateObj.getMinutes().toString().padStart(2, '0')}`;

          const sliceSignals = pacingSignals.filter((s) => s.created_at >= bucketStart && s.created_at < bucketEnd);
          const sliceVotes = pollVotes.filter((v) => v.voted_at >= bucketStart && v.voted_at < bucketEnd);
          const sliceBuzzers = buzzers.filter((b) => b.created_at >= bucketStart && b.created_at < bucketEnd);

          const sliceClear = sliceSignals.filter((s) => s.signal_type === 'CLEAR').length;
          const sliceConfused = sliceSignals.filter((s) => s.signal_type === 'CONFUSED').length;
          const sliceTooFast = sliceSignals.filter((s) => s.signal_type === 'TOO_FAST').length;

          clearCount += sliceClear;
          confusedCount += sliceConfused;
          tooFastCount += sliceTooFast;

          const interactionFrequency = sliceSignals.length + sliceVotes.length + sliceBuzzers.length;

          // 专注度与能量动态加权模型
          let rawScore = 68 + interactionFrequency * 5 + sliceClear * 4 - sliceConfused * 7 - sliceTooFast * 5;
          if (interactionFrequency === 0 && sliceSignals.length === 0) {
            rawScore = 72;
          }
          const engagementScore = Math.min(100, Math.max(20, Math.round(rawScore)));
          const energyLevel = Math.min(100, Math.max(10, Math.round(50 + interactionFrequency * 10)));

          timelineData.push({
            time: timeLabel,
            timestamp: bucketEnd,
            engagement: engagementScore,
            energy: energyLevel,
            interactions: interactionFrequency,
            clear: sliceClear,
            confused: sliceConfused,
            tooFast: sliceTooFast,
          });
        }

        // 晴雨表与脉搏分布（绝不编造 75/15/10 虚假繁荣数据）
        const pulseTotal = clearCount + confusedCount + tooFastCount;
        const clearPercent = pulseTotal > 0 ? Math.round((clearCount / pulseTotal) * 100) : 0;
        const confusedPercent = pulseTotal > 0 ? Math.round((confusedCount / pulseTotal) * 100) : 0;
        const tooFastPercent = pulseTotal > 0 ? Math.round((tooFastCount / pulseTotal) * 100) : 0;

        const recentBuckets = timelineData.slice(-3);
        const currentEngagement = Math.round(
          recentBuckets.reduce((acc, cur) => acc + cur.engagement, 0) / (recentBuckets.length || 1),
        );

        let moodStatus: 'OPTIMAL' | 'HIGH_ENERGY' | 'CONFUSED' | 'TOO_FAST' | 'CALM' = 'CALM';
        let moodLabel = '课堂平稳进行 · 等待学生反馈';
        let moodEmoji = '🌱';

        if (pulseTotal > 0) {
          if (confusedCount > 0 && confusedCount >= clearCount) {
            moodStatus = 'CONFUSED';
            moodLabel = '存在疑虑 · 需放慢停顿讲解';
            moodEmoji = '💡';
          } else if (tooFastCount > 0 && tooFastCount > clearCount * 0.4) {
            moodStatus = 'TOO_FAST';
            moodLabel = '进度过快 · 学生要求减速';
            moodEmoji = '⚡';
          } else if (currentEngagement >= 85) {
            moodStatus = 'HIGH_ENERGY';
            moodLabel = '互动活跃 · 气氛极度高涨';
            moodEmoji = '🔥';
          } else {
            moodStatus = 'OPTIMAL';
            moodLabel = '课堂节奏良好 · 专注度高';
            moodEmoji = '🌟';
          }
        }

        res.json({
          success: true,
          session: session
            ? {
                id: session.id,
                stage: session.stage,
                lessonId,
                startedAt: session.started_at,
              }
            : null,
          metrics: {
            currentEngagement,
            moodStatus,
            moodLabel,
            moodEmoji,
            totalInteractions: pacingSignals.length + pollVotes.length + buzzers.length,
            interactionFrequencyPerMin: (
              (pacingSignals.length + pollVotes.length + buzzers.length) /
              windowMinutes
            ).toFixed(1),
            pulseDistribution: {
              clearCount,
              confusedCount,
              tooFastCount,
              total: pulseTotal,
              clearPercent,
              confusedPercent,
              tooFastPercent,
            },
          },
          timeline: timelineData,
        });
      } catch (e: any) {
        sendSafeError(res, e, 500);
      }
    },
  );

  // 教师发起即时脉搏快检 (Pulse Check)
  app.post(
    '/api/classroom/sessions/:lessonId/pulse-check',
    requireAuth('teacher', 'administrator'),
    async (req: Request, res: Response) => {
      try {
        const { lessonId } = req.params;
        const { prompt = '当前教学节奏与理解度实时脉搏自检', durationSec = 30 } = req.body;
        const teacherId = getActorId(req) || 'teacher';

        const control = controlDecision(req, lessonId);
        if (rejectUnless(res, control)) return;

        const session = await classroomService.getOrCreateSession(lessonId, teacherId);

        const pulseCheckPayload = {
          sessionId: session.id,
          lessonId,
          prompt,
          durationSec,
          options: [
            { type: 'CLEAR', label: '听懂了，跟得上节奏 🟢' },
            { type: 'CONFUSED', label: '有疑问，希望能细讲 🟡' },
            { type: 'TOO_FAST', label: '讲太快，建议慢一点 🔴' },
          ],
          timestamp: Date.now(),
        };

        if (io) {
          emitClassroomEvent(io, lessonId, 'classroom:pulse_check_requested', pulseCheckPayload, {
            classId: session.class_id,
          });
        }

        res.json({ success: true, pulseCheck: pulseCheckPayload });
      } catch (e: any) {
        sendSafeError(res, e, 500);
      }
    },
  );

  // ── 课堂随堂测验优秀榜 (Top 5 Performers based on cumulative scores from live quiz responses) ──
  app.get(
    '/api/classroom/sessions/:lessonId/top-performers',
    requireAuth('teacher', 'administrator'),
    (req: Request, res: Response) => {
      try {
        const { lessonId } = req.params;
        const httpSession = (req as any).session;
        const classId = req.query.classId as string | undefined;
        if (classId && !authorizeClass(db, httpSession, classId, 'staff').ok) {
          return res.status(403).json({ error: 'Forbidden' });
        }
        if (!authorizeLessonStaff(db, httpSession, lessonId).ok && !isAdministrator(httpSession)) {
          return res.status(403).json({ error: 'Forbidden' });
        }
        const limit = parseInt(req.query.limit as string) || 5;
        const result = diagnosticService.getTopPerformers(lessonId, limit, classId);
        res.json(result);
      } catch (e: any) {
        sendSafeError(res, e, 500);
      }
    },
  );

  // 通用顶尖答题表现榜单查询
  app.get('/api/classroom/top-performers', requireAuth('teacher', 'administrator'), (req: Request, res: Response) => {
    try {
      const lessonId = req.query.lessonId as string;
      const classId = req.query.classId as string | undefined;
      const httpSession = (req as any).session;
      if (classId && !authorizeClass(db, httpSession, classId, 'staff').ok) {
        return res.status(403).json({ error: 'Forbidden' });
      }
      if (lessonId && !authorizeLessonStaff(db, httpSession, lessonId).ok && !isAdministrator(httpSession)) {
        return res.status(403).json({ error: 'Forbidden' });
      }
      if (!lessonId && !classId && !isAdministrator(httpSession)) {
        return res.status(403).json({ error: 'Forbidden' });
      }
      if (lessonId) {
        // 重定向/复用具体课节查询逻辑
        const url = `/api/classroom/sessions/${lessonId}/top-performers${classId ? `?classId=${encodeURIComponent(classId)}` : ''}`;
        return res.redirect(url);
      }

      const limit = parseInt(req.query.limit as string) || 5;
      const result = diagnosticService.getTopPerformers(undefined, limit, classId);
      res.json(result);
    } catch (e: any) {
      sendSafeError(res, e, 500);
    }
  });

  // 模拟产生实时随堂测验作答数据（供教师端测试、预览与演示）
  app.post(
    '/api/classroom/sessions/:lessonId/simulate-quiz-responses',
    requireAuth('teacher', 'administrator'),
    async (req: Request, res: Response) => {
      try {
        const { lessonId } = req.params;
        const control = controlDecision(req, lessonId);
        if (rejectUnless(res, control)) return;
        const classId = loadLessonClassId(db, lessonId);
        const results = await diagnosticService.simulateQuizResponses(lessonId, (eventPayload) => {
          if (io) {
            emitClassroomEvent(io, lessonId, 'whiteboard-quiz-answered', eventPayload, { classId });
          }
        });

        res.json({ success: true, count: results.length, submissions: results });
      } catch (e: any) {
        sendSafeError(res, e, 500);
      }
    },
  );

  // 主动查询当前在线学生名单（仅教师/管理员）
  app.get('/api/presence', requireAuth('teacher', 'administrator'), (_req, res) => {
    res.json({
      onlineStudentIds: getOnlineStudentIds(),
    });
  });
}
