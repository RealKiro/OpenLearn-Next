/**
 * 学案式课时包 API（Issue IKVO15 · P0 后端）。
 *
 * 路由清单：
 *   活动（lesson_activities）
 *     GET    /api/lessons/:lessonId/activities           列出课时的活动（按 order_index）
 *     POST   /api/lessons/:lessonId/activities           新增活动
 *     PUT    /api/activities/:id                          更新活动
 *     DELETE /api/activities/:id                          删除活动
 *     POST   /api/lessons/:lessonId/activities/reorder   批量重排（传 id 有序数组）
 *
 *   学案活动类型目录
 *     GET    /api/xuean/activity-types                    内置 + 已激活插件扩展的活动类型
 *
 *   学案首页块（lesson_activity_blocks）
 *     GET    /api/lessons/:lessonId/blocks                列出首页块（按 order_index）
 *     POST   /api/lessons/:lessonId/blocks                新增首页块
 *     PUT    /api/blocks/:id                              更新首页块
 *     DELETE /api/blocks/:id                              删除首页块
 *     POST   /api/lessons/:lessonId/blocks/reorder         批量重排（传 id 有序数组）
 *
 *   学生端
 *     GET    /api/lessons/:lessonId/xuean                 学案聚合：blocks + activities + 我的 progress
 *     POST   /api/activities/:id/progress                 活动进度上报（自报，verified=0）
 *
 *   教师端
 *     GET    /api/lessons/:lessonId/activity-progress     活动级进度面板（各活动 × 学生）
 *     POST   /api/activities/:id/progress/verify          教师验证/批阅（写 verified + score + status=graded）
 *
 * 权限：
 *   - 学生：读学案聚合 / 写本人 activity_progress（仅本人 student_id 行）
 *   - 教师：lesson owner 或管理员可 CRUD 活动/blocks + 看进度面板 + 批阅
 *   - 活动完成不自动推进课堂门禁（issue 明确要求，与 timeline 并列）
 */
import type { Request, Response, NextFunction } from 'express';
import type Database from 'better-sqlite3';
import { kernelContainer } from '../../packages/core/kernel/index.js';
import {
  ISubmissionAggregatorToken,
  ISubmissionRegistryToken,
  XUEAN_SUBMISSION_ADAPTER_ID,
  type SubmissionAggregator,
} from '../../packages/core/submission-adapter/index.js';
import { publishActivityCompleted } from '../../packages/core/events/activity-events.js';
import { CLASSROOM_EVENTS, publishClassroomEventDetached } from '../classroom-events.js';
import { loadLessonClassId } from '../services/classroom-class-lock.js';
import { nextProgressRevision } from '../services/progress-revision.js';
import { requireScopedAuth } from '../middleware/data-scope.js';
import { sendSafeError } from '../utils/error-handler.js';
import { randomId } from '../utils/id.js';
import {
  type AccessSession,
  actorUserId,
  authorizeClass,
  authorizeLessonStaff,
  canSeeLesson,
  isAdministrator,
  isTeacher,
  lessonLinkedClassIds,
  rejectUnless,
  studentActorId,
} from '../services/class-access.js';
import { assessmentService } from '../services/assessment-service.js';
import type { ServerContext } from '../context.js';
import { isXueanActivityTypeAllowed, listXueanActivityTypes } from '../services/xuean-activity-types.js';
import { legacyActivityRouteKey, recordLegacyActivityRouteHit } from '../services/legacy-activity-route-usage.js';
import {
  type LearningContentRef,
  softDeleteLearningSurface,
  upsertLearningSurface,
  validateLearningContentRef,
} from '../services/learning-surface-service.js';

// ── 内部常量 ─────────────────────────────────────────────────────────────
const VALID_BLOCK_TYPES = new Set([
  'learning_goals',
  'key_points',
  'resources',
  'operation_tips',
  'works_showcase',
  'reflection',
  'free_html',
  'interactive_courseware',
  'xuean_home',
]);

const VALID_PROGRESS_STATUS = new Set(['not_started', 'in_progress', 'submitted', 'graded']);
/** 学生可自报的状态：`graded` 是教师批阅结果，不能由学生写入。 */
const STUDENT_PROGRESS_STATUS = new Set(['not_started', 'in_progress', 'submitted']);

// ── 辅助函数 ─────────────────────────────────────────────────────────────
interface ActivityRow extends Record<string, unknown> {
  id: string;
  lesson_id: string;
  order_index: number;
  peer_review: number;
  title: string;
  surface_id?: string | null;
}

interface BlockRow extends Record<string, unknown> {
  id: string;
  lesson_id: string;
  order_index: number;
}

interface ActivityProgressRow extends Record<string, unknown> {
  activity_id: string;
  student_id: string;
  status: string;
  verified: number;
  progress_percent?: number;
  nudge_count?: number | null;
}

interface ActivityValue {
  type: string;
  title: string;
  configJson: string | null;
  required: number;
  visible: number;
  peerReview: number;
  groupMode: string;
  submissionType: string | null;
  rubricJson: string | null;
  releaseAt: number | null;
  dueAt: number | null;
}

interface BlockValue {
  blockType: string;
  contentJson: string;
}

type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string; status: number };

function requestSession(req: Request): AccessSession {
  return (req as Request & { session?: AccessSession }).session!;
}

function now() {
  return Date.now();
}

function parseActivity(body: unknown): ParseResult<ActivityValue> {
  const { type, title, config, required, visible, peerReview, groupMode, submissionType, rubric, releaseAt, dueAt } =
    (body || {}) as Record<string, unknown>;

  if (typeof type !== 'string' || !isXueanActivityTypeAllowed(type)) {
    return { ok: false, error: 'Invalid activity type', status: 400 };
  }
  if (typeof title !== 'string' || !title.trim()) {
    return { ok: false, error: 'Title is required', status: 400 };
  }
  let configJson: string | null = null;
  if (config != null) {
    try {
      configJson = typeof config === 'string' ? config : (JSON.stringify(config) as string);
    } catch {
      return { ok: false, error: 'Invalid config JSON', status: 400 };
    }
  }
  let rubricJson: string | null = null;
  if (rubric != null) {
    try {
      rubricJson = typeof rubric === 'string' ? rubric : (JSON.stringify(rubric) as string);
    } catch {
      return { ok: false, error: 'Invalid rubric JSON', status: 400 };
    }
  }
  return {
    ok: true,
    value: {
      type,
      title: title.trim(),
      configJson,
      required: required !== false ? 1 : 0,
      visible: visible !== false ? 1 : 0,
      peerReview: peerReview ? 1 : 0,
      groupMode: groupMode && typeof groupMode === 'string' ? groupMode : 'none',
      submissionType: submissionType && typeof submissionType === 'string' ? submissionType : null,
      rubricJson,
      releaseAt: Number.isFinite(releaseAt as number) ? Number(releaseAt) : null,
      dueAt: Number.isFinite(dueAt as number) ? Number(dueAt) : null,
    },
  };
}

type SurfaceInput =
  { ok: true; value: LearningContentRef | null | undefined } | { ok: false; status: number; error: string };

/** 活动保存请求里的 `surface`：undefined = 不改；null = 解绑；对象 = 绑定 / 更新内容引用。 */
function parseSurfaceInput(body: unknown): SurfaceInput {
  const raw = (body as Record<string, unknown> | null)?.surface;
  if (raw === undefined) return { ok: true, value: undefined };
  if (raw === null) return { ok: true, value: null };
  const parsed = validateLearningContentRef(raw);
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
  return { ok: true, value: parsed.value };
}

/** 按活动当前的 `surface` 输入创建 / 更新 / 软删 Surface，并把 surface_id 写回活动行。 */
function applyActivitySurface(
  db: Database.Database,
  input: { lessonId: string; activityId: string; contentRef: LearningContentRef | null },
): void {
  if (input.contentRef === null) {
    const row = db.prepare('SELECT surface_id FROM lesson_activities WHERE id = ?').get(input.activityId) as
      { surface_id: string | null } | undefined;
    if (row?.surface_id) softDeleteLearningSurface(db, row.surface_id);
    db.prepare('UPDATE lesson_activities SET surface_id = NULL WHERE id = ?').run(input.activityId);
    return;
  }

  const result = upsertLearningSurface(db, {
    lessonId: input.lessonId,
    kind: 'lesson_activity',
    ownerId: input.activityId,
    contentRef: input.contentRef,
  });
  if (!result.ok) throw new Error(result.error);
  db.prepare('UPDATE lesson_activities SET surface_id = ? WHERE id = ?').run(result.surface.id, input.activityId);
}

/** 解析学案互动课件块的内容引用；非法或缺少来源时返回 null。 */
function buildBlockContentRef(contentJson: unknown): LearningContentRef | null {
  try {
    const parsed = JSON.parse(String(contentJson ?? '{}')) as Record<string, unknown>;
    const coursewareUuid = typeof parsed.coursewareUuid === 'string' ? parsed.coursewareUuid : null;
    const resourceId = typeof parsed.resourceId === 'string' ? parsed.resourceId : null;
    const sourceId = coursewareUuid ?? resourceId;
    if (!sourceId) return null;
    const validated = validateLearningContentRef({
      rendererId: 'html_courseware',
      source: { kind: coursewareUuid ? 'courseware' : 'resource', id: sourceId },
      ...(typeof parsed.title === 'string' && parsed.title ? { config: { title: parsed.title } } : {}),
    });
    return validated.ok ? validated.value : null;
  } catch {
    return null;
  }
}

/**
 * 学案首页块 ↔ Surface 同步（阶段 5）。
 *
 * 只有 `interactive_courseware` 需要 Surface；改成其它块类型时软删并清空 surface_id。
 */
function syncBlockSurface(
  db: Database.Database,
  input: { lessonId: string; blockId: string; blockType: string; contentJson: unknown },
): void {
  const row = db.prepare('SELECT surface_id FROM lesson_activity_blocks WHERE id = ?').get(input.blockId) as
    { surface_id: string | null } | undefined;

  if (input.blockType !== 'interactive_courseware') {
    if (row?.surface_id) {
      softDeleteLearningSurface(db, row.surface_id);
      db.prepare('UPDATE lesson_activity_blocks SET surface_id = NULL WHERE id = ?').run(input.blockId);
    }
    return;
  }

  const contentRef = buildBlockContentRef(input.contentJson);
  if (!contentRef) return;
  const result = upsertLearningSurface(db, {
    lessonId: input.lessonId,
    kind: 'lesson_block',
    ownerId: input.blockId,
    contentRef,
  });
  if (result.ok) {
    db.prepare('UPDATE lesson_activity_blocks SET surface_id = ? WHERE id = ?').run(result.surface.id, input.blockId);
  }
}

function parseBlock(body: unknown): ParseResult<BlockValue> {
  const { blockType, content } = (body || {}) as Record<string, unknown>;
  if (typeof blockType !== 'string' || !VALID_BLOCK_TYPES.has(blockType)) {
    return { ok: false, error: 'Invalid block_type', status: 400 };
  }
  if (content == null) {
    return { ok: false, error: 'content is required', status: 400 };
  }
  let contentJson: string;
  if (blockType === 'interactive_courseware') {
    // 学案互动课件块只存「内容源描述」，不落 HTML 正文：内容仍由课件运行时
    // 渲染在沙箱 iframe 中，避免学案表里出现可执行脚本。
    const raw =
      typeof content === 'string'
        ? (() => {
            try {
              return JSON.parse(content) as unknown;
            } catch {
              return null;
            }
          })()
        : content;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, error: 'interactive_courseware content must be a JSON object', status: 400 };
    }
    const record = raw as Record<string, unknown>;
    const coursewareUuid =
      typeof record.coursewareUuid === 'string' && record.coursewareUuid.trim()
        ? record.coursewareUuid.trim().slice(0, 128)
        : null;
    const resourceId =
      typeof record.resourceId === 'string' && record.resourceId.trim() ? record.resourceId.trim().slice(0, 128) : null;
    if (!coursewareUuid && !resourceId) {
      return { ok: false, error: 'interactive_courseware requires coursewareUuid or resourceId', status: 400 };
    }
    contentJson = JSON.stringify({
      coursewareUuid,
      resourceId,
      title: typeof record.title === 'string' ? record.title.trim().slice(0, 120) : null,
    });
    return { ok: true, value: { blockType, contentJson } };
  }
  if (blockType === 'xuean_home') {
    // 学案首页只保留「简介 + 背景图」两个字段，不再支持多块编排。
    const raw =
      typeof content === 'string'
        ? (() => {
            try {
              return JSON.parse(content) as unknown;
            } catch {
              return null;
            }
          })()
        : content;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, error: 'xuean_home content must be a JSON object', status: 400 };
    }
    const record = raw as Record<string, unknown>;
    const intro = typeof record.intro === 'string' ? record.intro.trim().slice(0, 2000) : '';
    const rawBackground = typeof record.backgroundImage === 'string' ? record.backgroundImage.trim() : '';
    if (rawBackground && !/^(\/api\/files\/|\/uploads\/)/.test(rawBackground)) {
      return { ok: false, error: 'backgroundImage must be an uploaded file URL', status: 400 };
    }
    contentJson = JSON.stringify({ intro, backgroundImage: rawBackground.slice(0, 500) });
    return { ok: true, value: { blockType, contentJson } };
  }
  try {
    contentJson = typeof content === 'string' ? content : (JSON.stringify(content) as string);
  } catch {
    return { ok: false, error: 'Invalid content JSON', status: 400 };
  }
  return { ok: true, value: { blockType, contentJson } };
}

// ── 注册函数 ─────────────────────────────────────────────────────────────
export function registerLessonActivitiesRoutes(ctx: ServerContext) {
  const { app } = ctx;
  const db = kernelContainer.db;
  const readDb = kernelContainer.getReadDb();

  // 旧 `/api/activities/:id/*` 兼容层：标注弃用，并把嵌套路由的 :activityId 映射为 :id。
  const markLegacyActivityRoute = (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Deprecation', 'true');
    res.setHeader('Link', '</api/lesson-activities/{id}>; rel="successor-version"');
    // 摘除别名前统计真实调用；内存计数，不影响响应
    recordLegacyActivityRouteHit(legacyActivityRouteKey(req));
    next();
  };
  const redirectLegacy307 = (req: Request, res: Response, target: string) => {
    const query = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
    return res.redirect(307, `${target}${query}`);
  };
  const requireActivityInLesson = (req: Request, res: Response, next: NextFunction) => {
    const { lessonId, activityId } = req.params;
    const row = readDb.prepare('SELECT lesson_id FROM lesson_activities WHERE id = ?').get(activityId) as
      { lesson_id: string } | undefined;
    if (!row || row.lesson_id !== lessonId) {
      return res.status(404).json({ success: false, error: 'Activity not found' });
    }
    (req.params as Record<string, string>).id = activityId;
    next();
  };

  // ══════════════════════════════════════════════════════════════════════
  // 活动（lesson_activities）
  // ══════════════════════════════════════════════════════════════════════

  // 列出课时的活动
  app.get('/api/lessons/:lessonId/activities', requireScopedAuth('authenticated'), (req, res) => {
    try {
      const lessonId = req.params.lessonId;
      const session = requestSession(req);
      if (!canSeeLesson(readDb, session, lessonId)) {
        return res.status(403).json({ success: false, error: 'Forbidden' });
      }
      const rows = readDb
        .prepare(
          'SELECT * FROM lesson_activities WHERE lesson_id = ? AND visible = 1 ORDER BY order_index ASC, created_at ASC',
        )
        .all(lessonId);
      res.json(rows);
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  });

  // 学案活动类型目录（内置 + 已激活插件的 `xuean.activity.type` 扩展）
  app.get('/api/xuean/activity-types', requireScopedAuth('authenticated'), (_req, res) => {
    try {
      res.json(listXueanActivityTypes());
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  });

  // 课时关联班级（供试题活动的班级选择器使用）
  app.get('/api/lessons/:lessonId/linked-classes', requireScopedAuth('class-staff'), (req, res) => {
    try {
      const lessonId = req.params.lessonId;
      const session = requestSession(req);
      if (rejectUnless(res, authorizeLessonStaff(readDb, session, lessonId))) return;

      const classIds = lessonLinkedClassIds(readDb, lessonId);
      if (classIds.length === 0) return res.json([]);

      const placeholders = classIds.map(() => '?').join(',');
      const rows = readDb
        .prepare(`SELECT id, name FROM classes WHERE id IN (${placeholders}) ORDER BY name ASC`)
        .all(...classIds);
      res.json(rows);
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  });

  // 试题活动：引用现有试卷，原子地发布/复用 assignment 并写入活动
  app.post('/api/lessons/:lessonId/activities/assessment', requireScopedAuth('class-staff'), (req, res) => {
    try {
      const lessonId = req.params.lessonId;
      const session = requestSession(req);
      if (rejectUnless(res, authorizeLessonStaff(readDb, session, lessonId))) return;

      const body = (req.body || {}) as Record<string, unknown>;
      const assessmentId = typeof body.assessmentId === 'string' ? body.assessmentId.trim() : '';
      const classId = typeof body.classId === 'string' ? body.classId.trim() : '';
      const activityId = typeof body.activityId === 'string' ? body.activityId.trim() : null;
      if (!assessmentId) return res.status(400).json({ success: false, error: 'assessmentId is required' });
      if (!classId) return res.status(400).json({ success: false, error: 'classId is required' });

      // 班级必须是该课时关联班级，且当前教师对班级有 staff 权限。
      if (!lessonLinkedClassIds(readDb, lessonId).includes(classId)) {
        return res.status(400).json({ success: false, error: 'classId is not linked to this lesson' });
      }
      if (rejectUnless(res, authorizeClass(readDb, session, classId, 'staff'))) return;

      const actor = actorUserId(session) || 'unknown-actor';
      // getAssessment 内部做 owner 校验；不存在/不属于当前教师会抛错。
      const assessment = assessmentService.getAssessment(assessmentId, actor);
      if (!assessment) return res.status(404).json({ success: false, error: 'Assessment not found' });

      let existingActivity: (ActivityRow & { config_json?: string | null; title?: string }) | undefined;
      if (activityId) {
        existingActivity = readDb.prepare('SELECT * FROM lesson_activities WHERE id = ?').get(activityId) as
          (ActivityRow & { config_json?: string | null; title?: string }) | undefined;
        if (!existingActivity || existingActivity.lesson_id !== lessonId) {
          return res.status(404).json({ success: false, error: 'Activity not found' });
        }
        if (rejectUnless(res, authorizeLessonStaff(readDb, session, existingActivity.lesson_id))) return;
      }

      // 同一 assessment + class + lesson 复用 open assignment，避免重复发布。
      const openAssignment = readDb
        .prepare(
          `SELECT * FROM assessment_assignments
            WHERE assessment_id = ? AND class_id = ? AND lesson_id = ? AND status = 'open'
            ORDER BY created_at DESC LIMIT 1`,
        )
        .get(assessmentId, classId, lessonId) as Record<string, unknown> | undefined;

      const assignment =
        openAssignment ??
        (assessmentService.publish(assessmentId, actor, {
          classId,
          lessonId,
          createdBy: actor,
        }) as unknown as Record<string, unknown>);
      const reused = Boolean(openAssignment);

      const outputTitle =
        typeof body.title === 'string' && body.title.trim()
          ? body.title.trim().slice(0, 120)
          : String((assessment as { title?: unknown }).title ?? '试题').slice(0, 120);

      const previousConfig = (() => {
        if (!existingActivity?.config_json) return {} as Record<string, unknown>;
        try {
          const parsed = JSON.parse(existingActivity.config_json) as unknown;
          return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : {};
        } catch {
          return {};
        }
      })();
      const configJson = JSON.stringify({
        ...previousConfig,
        assessmentId,
        classId,
        assignmentId: String(assignment.id ?? ''),
        title: outputTitle,
      });

      const nowTs = now();
      const tx = db.transaction(() => {
        if (existingActivity) {
          db.prepare(
            `UPDATE lesson_activities
                SET type = 'quiz', title = ?, config_json = ?, required = ?, visible = ?, updated_at = ?
              WHERE id = ?`,
          ).run(
            outputTitle,
            configJson,
            typeof body.required === 'boolean' ? (body.required ? 1 : 0) : Number(existingActivity.required ?? 1),
            typeof body.visible === 'boolean' ? (body.visible ? 1 : 0) : Number(existingActivity.visible ?? 1),
            nowTs,
            existingActivity.id,
          );
          return existingActivity.id;
        }

        const id = randomId();
        const maxOrder = (
          readDb
            .prepare('SELECT COALESCE(MAX(order_index), -1) AS m FROM lesson_activities WHERE lesson_id = ?')
            .get(lessonId) as { m: number }
        ).m;
        db.prepare(
          `INSERT INTO lesson_activities
             (id, lesson_id, order_index, type, title, config_json, required, visible,
              peer_review, group_mode, submission_type, rubric_json, release_at, due_at,
              created_at, updated_at)
           VALUES (?, ?, ?, 'quiz', ?, ?, ?, ?, 0, 'none', NULL, NULL, NULL, NULL, ?, ?)`,
        ).run(
          id,
          lessonId,
          maxOrder + 1,
          outputTitle,
          configJson,
          body.required === false ? 0 : 1,
          body.visible === false ? 0 : 1,
          nowTs,
          nowTs,
        );
        return id;
      });
      const finalActivityId = tx();

      // 重新绑定到另一份 assignment 时，关闭旧 assignment，避免学生端出现重复试卷。
      const previousAssignmentId = typeof previousConfig.assignmentId === 'string' ? previousConfig.assignmentId : null;
      if (previousAssignmentId && previousAssignmentId !== String(assignment.id ?? '')) {
        try {
          assessmentService.closeAssignment(previousAssignmentId, actor);
        } catch {
          // 旧 assignment 关闭失败不影响本次绑定。
        }
      }

      res.status(existingActivity ? 200 : 201).json({
        success: true,
        activity: db.prepare('SELECT * FROM lesson_activities WHERE id = ?').get(finalActivityId),
        assignment,
        reused,
      });
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  });

  // 新增活动（教师/管理员）
  app.post('/api/lessons/:lessonId/activities', requireScopedAuth('class-staff'), (req, res) => {
    try {
      const lessonId = req.params.lessonId;
      const session = requestSession(req);
      if (rejectUnless(res, authorizeLessonStaff(readDb, session, lessonId))) return;

      const parsed = parseActivity(req.body);
      if (!parsed.ok) return res.status(parsed.status).json({ success: false, error: parsed.error });
      const surfaceInput = parseSurfaceInput(req.body);
      if (!surfaceInput.ok) return res.status(surfaceInput.status).json({ success: false, error: surfaceInput.error });

      // 取当前最大 order_index，新活动追加到末尾
      const maxOrder = (
        readDb
          .prepare('SELECT COALESCE(MAX(order_index), -1) AS m FROM lesson_activities WHERE lesson_id = ?')
          .get(lessonId) as { m: number }
      ).m;

      const id = randomId();
      const nowTs = now();
      const tx = db.transaction(() => {
        db.prepare(
          `INSERT INTO lesson_activities
            (id, lesson_id, order_index, type, title, config_json, required, visible,
             peer_review, group_mode, submission_type, rubric_json, release_at, due_at,
             created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          id,
          lessonId,
          maxOrder + 1,
          parsed.value.type,
          parsed.value.title,
          parsed.value.configJson,
          parsed.value.required,
          parsed.value.visible,
          parsed.value.peerReview,
          parsed.value.groupMode,
          parsed.value.submissionType,
          parsed.value.rubricJson,
          parsed.value.releaseAt,
          parsed.value.dueAt,
          nowTs,
          nowTs,
        );
        if (surfaceInput.value !== undefined) {
          applyActivitySurface(db, { lessonId, activityId: id, contentRef: surfaceInput.value });
        }
      });
      tx();

      res.status(201).json(db.prepare('SELECT * FROM lesson_activities WHERE id = ?').get(id));
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  });

  // 更新活动（教师/管理员）
  const updateActivityHandler = (req: Request, res: Response) => {
    try {
      const id = req.params.id;
      const session = requestSession(req);
      const existing = readDb.prepare('SELECT * FROM lesson_activities WHERE id = ?').get(id) as
        ActivityRow | undefined;
      if (!existing) return res.status(404).json({ success: false, error: 'Activity not found' });
      if (rejectUnless(res, authorizeLessonStaff(readDb, session, existing.lesson_id))) return;

      const parsed = parseActivity({ ...existing, ...req.body });
      if (!parsed.ok) return res.status(parsed.status).json({ success: false, error: parsed.error });
      const surfaceInput = parseSurfaceInput(req.body);
      if (!surfaceInput.ok) return res.status(surfaceInput.status).json({ success: false, error: surfaceInput.error });

      const orderIndex =
        (req.body?.order_index ?? req.body?.orderIndex ?? Number.isFinite(req.body?.order_index))
          ? Number(req.body.order_index)
          : existing.order_index;

      const tx = db.transaction(() => {
        db.prepare(
          `UPDATE lesson_activities
           SET type = ?, title = ?, config_json = ?, required = ?, visible = ?,
               peer_review = ?, group_mode = ?, submission_type = ?, rubric_json = ?,
               release_at = ?, due_at = ?, order_index = ?, updated_at = ?
           WHERE id = ?`,
        ).run(
          parsed.value.type,
          parsed.value.title,
          parsed.value.configJson,
          parsed.value.required,
          parsed.value.visible,
          parsed.value.peerReview,
          parsed.value.groupMode,
          parsed.value.submissionType,
          parsed.value.rubricJson,
          parsed.value.releaseAt,
          parsed.value.dueAt,
          orderIndex,
          now(),
          id,
        );
        if (surfaceInput.value !== undefined) {
          applyActivitySurface(db, { lessonId: existing.lesson_id, activityId: id, contentRef: surfaceInput.value });
        }
      });
      tx();

      res.json(db.prepare('SELECT * FROM lesson_activities WHERE id = ?').get(id));
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  };
  app.put('/api/activities/:id', requireScopedAuth('class-staff'), markLegacyActivityRoute, (req, res) =>
    redirectLegacy307(req, res, `/api/lesson-activities/${encodeURIComponent(req.params.id)}`),
  );
  app.put('/api/lesson-activities/:id', requireScopedAuth('class-staff'), updateActivityHandler);
  app.put(
    '/api/lessons/:lessonId/activities/:activityId',
    requireScopedAuth('class-staff'),
    requireActivityInLesson,
    updateActivityHandler,
  );

  // 删除活动（教师/管理员）
  const deleteActivityHandler = (req: Request, res: Response) => {
    try {
      const id = req.params.id;
      const session = requestSession(req);
      const existing = readDb.prepare('SELECT * FROM lesson_activities WHERE id = ?').get(id) as
        ActivityRow | undefined;
      if (!existing) return res.status(404).json({ success: false, error: 'Activity not found' });
      if (rejectUnless(res, authorizeLessonStaff(readDb, session, existing.lesson_id))) return;

      // 级联删除 progress 行（activity 被删，progress 失去意义）；
      // Surface 只软删，attempt 仍可追溯（设计文档 §7.5）。
      const tx = db.transaction(() => {
        if (existing.surface_id) softDeleteLearningSurface(db, existing.surface_id);
        db.prepare('DELETE FROM activity_progress WHERE activity_id = ?').run(id);
        db.prepare('DELETE FROM lesson_activities WHERE id = ?').run(id);
      });
      tx();

      res.json({ success: true });
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  };
  app.delete('/api/activities/:id', requireScopedAuth('class-staff'), markLegacyActivityRoute, (req, res) =>
    redirectLegacy307(req, res, `/api/lesson-activities/${encodeURIComponent(req.params.id)}`),
  );
  app.delete('/api/lesson-activities/:id', requireScopedAuth('class-staff'), deleteActivityHandler);
  app.delete(
    '/api/lessons/:lessonId/activities/:activityId',
    requireScopedAuth('class-staff'),
    requireActivityInLesson,
    deleteActivityHandler,
  );

  // 批量重排（传有序 id 数组；仅限同一 lesson 内）
  app.post('/api/lessons/:lessonId/activities/reorder', requireScopedAuth('class-staff'), (req, res) => {
    try {
      const lessonId = req.params.lessonId;
      const session = requestSession(req);
      if (rejectUnless(res, authorizeLessonStaff(readDb, session, lessonId))) return;

      const { ids } = req.body || {};
      if (!Array.isArray(ids) || ids.length === 0) {
        return res.status(400).json({ success: false, error: 'ids array required' });
      }
      for (const id of ids) {
        if (
          typeof id !== 'string' ||
          !readDb.prepare('SELECT 1 FROM lesson_activities WHERE id = ? AND lesson_id = ?').get(id, lessonId)
        ) {
          return res.status(400).json({ success: false, error: `Unknown activity id: ${id}` });
        }
      }

      const tx = db.transaction((ordered: string[]) => {
        const updateStmt = db.prepare('UPDATE lesson_activities SET order_index = ?, updated_at = ? WHERE id = ?');
        const ts = now();
        ordered.forEach((id, i) => updateStmt.run(i, ts, id));
      });
      tx(ids);

      const rows = readDb
        .prepare('SELECT id, order_index FROM lesson_activities WHERE lesson_id = ? ORDER BY order_index ASC')
        .all(lessonId);
      res.json(rows);
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  });

  // ══════════════════════════════════════════════════════════════════════
  // 学案首页块（lesson_activity_blocks）
  // ══════════════════════════════════════════════════════════════════════

  app.get('/api/lessons/:lessonId/blocks', requireScopedAuth('authenticated'), (req, res) => {
    try {
      const lessonId = req.params.lessonId;
      const session = requestSession(req);
      if (!canSeeLesson(readDb, session, lessonId)) {
        return res.status(403).json({ success: false, error: 'Forbidden' });
      }
      const rows = readDb
        .prepare('SELECT * FROM lesson_activity_blocks WHERE lesson_id = ? ORDER BY order_index ASC')
        .all(lessonId);
      res.json(rows);
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  });

  app.post('/api/lessons/:lessonId/blocks', requireScopedAuth('class-staff'), (req, res) => {
    try {
      const lessonId = req.params.lessonId;
      const session = requestSession(req);
      if (rejectUnless(res, authorizeLessonStaff(readDb, session, lessonId))) return;

      const parsed = parseBlock(req.body);
      if (!parsed.ok) return res.status(parsed.status).json({ success: false, error: parsed.error });

      const maxOrder = (
        readDb
          .prepare('SELECT COALESCE(MAX(order_index), -1) AS m FROM lesson_activity_blocks WHERE lesson_id = ?')
          .get(lessonId) as { m: number }
      ).m;

      const id = randomId();
      const nowTs = now();
      const tx = db.transaction(() => {
        db.prepare(
          `INSERT INTO lesson_activity_blocks
            (id, lesson_id, block_type, order_index, content_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).run(id, lessonId, parsed.value.blockType, maxOrder + 1, parsed.value.contentJson, nowTs, nowTs);
        syncBlockSurface(db, {
          lessonId,
          blockId: id,
          blockType: parsed.value.blockType,
          contentJson: parsed.value.contentJson,
        });
      });
      tx();

      res.status(201).json(db.prepare('SELECT * FROM lesson_activity_blocks WHERE id = ?').get(id));
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  });

  app.put('/api/blocks/:id', requireScopedAuth('class-staff'), (req, res) => {
    try {
      const id = req.params.id;
      const session = requestSession(req);
      const existing = readDb.prepare('SELECT * FROM lesson_activity_blocks WHERE id = ?').get(id) as
        BlockRow | undefined;
      if (!existing) return res.status(404).json({ success: false, error: 'Block not found' });
      if (rejectUnless(res, authorizeLessonStaff(readDb, session, existing.lesson_id))) return;

      const parsed = parseBlock({ ...existing, ...req.body });
      if (!parsed.ok) return res.status(parsed.status).json({ success: false, error: parsed.error });

      const orderIndex =
        (req.body?.order_index ?? req.body?.orderIndex ?? Number.isFinite(req.body?.order_index))
          ? Number(req.body.order_index)
          : existing.order_index;

      const tx = db.transaction(() => {
        db.prepare(
          `UPDATE lesson_activity_blocks
           SET block_type = ?, content_json = ?, order_index = ?, updated_at = ?
           WHERE id = ?`,
        ).run(parsed.value.blockType, parsed.value.contentJson, orderIndex, now(), id);
        syncBlockSurface(db, {
          lessonId: existing.lesson_id,
          blockId: id,
          blockType: parsed.value.blockType,
          contentJson: parsed.value.contentJson,
        });
      });
      tx();

      res.json(db.prepare('SELECT * FROM lesson_activity_blocks WHERE id = ?').get(id));
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  });

  app.delete('/api/blocks/:id', requireScopedAuth('class-staff'), (req, res) => {
    try {
      const id = req.params.id;
      const session = requestSession(req);
      const existing = readDb.prepare('SELECT * FROM lesson_activity_blocks WHERE id = ?').get(id) as
        BlockRow | undefined;
      if (!existing) return res.status(404).json({ success: false, error: 'Block not found' });
      if (rejectUnless(res, authorizeLessonStaff(readDb, session, existing.lesson_id))) return;

      db.prepare('DELETE FROM lesson_activity_blocks WHERE id = ?').run(id);
      res.json({ success: true });
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  });

  // 首页块批量重排（与活动重排同语义：传有序 id 数组，仅限同一 lesson）
  app.post('/api/lessons/:lessonId/blocks/reorder', requireScopedAuth('class-staff'), (req, res) => {
    try {
      const lessonId = req.params.lessonId;
      const session = requestSession(req);
      if (rejectUnless(res, authorizeLessonStaff(readDb, session, lessonId))) return;

      const { ids } = req.body || {};
      if (!Array.isArray(ids) || ids.length === 0) {
        return res.status(400).json({ success: false, error: 'ids array required' });
      }
      for (const id of ids) {
        if (
          typeof id !== 'string' ||
          !readDb.prepare('SELECT 1 FROM lesson_activity_blocks WHERE id = ? AND lesson_id = ?').get(id, lessonId)
        ) {
          return res.status(400).json({ success: false, error: `Unknown block id: ${id}` });
        }
      }

      const tx = db.transaction((ordered: string[]) => {
        const updateStmt = db.prepare('UPDATE lesson_activity_blocks SET order_index = ?, updated_at = ? WHERE id = ?');
        const ts = now();
        ordered.forEach((id, i) => updateStmt.run(i, ts, id));
      });
      tx(ids);

      const rows = readDb
        .prepare('SELECT id, order_index FROM lesson_activity_blocks WHERE lesson_id = ? ORDER BY order_index ASC')
        .all(lessonId);
      res.json(rows);
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  });

  // ── 学案包导入导出（manifest + activities + blocks）──────────────────────
  // 导出：返回当前 lesson 的全部活动 + 首页块（不含进度）
  app.get('/api/lessons/:lessonId/xuean/export', requireScopedAuth('class-staff'), (req, res) => {
    try {
      const lessonId = req.params.lessonId;
      const session = requestSession(req);
      if (rejectUnless(res, authorizeLessonStaff(readDb, session, lessonId))) return;

      const activities = readDb
        .prepare(
          `SELECT la.type, la.title, la.config_json, la.required, la.visible, la.peer_review, la.group_mode,
                  la.submission_type, la.rubric_json, la.release_at, la.due_at, la.order_index,
                  ls.content_ref_json AS surface_content_ref_json
             FROM lesson_activities la
             LEFT JOIN learning_surfaces ls ON ls.id = la.surface_id
            WHERE la.lesson_id = ?
            ORDER BY la.order_index ASC`,
        )
        .all(lessonId);
      const blocks = readDb
        .prepare(
          'SELECT block_type, content_json, order_index FROM lesson_activity_blocks WHERE lesson_id = ? ORDER BY order_index ASC',
        )
        .all(lessonId);

      res.json({
        manifest: {
          format: 'xuean-package',
          version: 1,
          exportedAt: Date.now(),
          activityCount: activities.length,
          blockCount: blocks.length,
        },
        activities,
        blocks,
      });
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  });

  // 导入：清空当前 lesson 的活动 + 首页块，按导入 JSON 重建
  app.post('/api/lessons/:lessonId/xuean/import', requireScopedAuth('class-staff'), (req, res) => {
    try {
      const lessonId = req.params.lessonId;
      const session = requestSession(req);
      if (rejectUnless(res, authorizeLessonStaff(readDb, session, lessonId))) return;

      const { activities, blocks } = req.body || {};
      if (!Array.isArray(activities) || !Array.isArray(blocks)) {
        return res.status(400).json({ success: false, error: 'activities and blocks arrays required' });
      }

      const tx = db.transaction(() => {
        // 清空现有活动 + 首页块（级联清理 activity_progress）；Surface 只软删。
        const ts = now();
        db.prepare(
          `UPDATE learning_surfaces SET deleted_at = ?, updated_at = ?
            WHERE kind IN ('lesson_activity', 'lesson_block') AND lesson_id = ? AND deleted_at IS NULL`,
        ).run(ts, ts, lessonId);
        db.prepare(
          'DELETE FROM activity_progress WHERE activity_id IN (SELECT id FROM lesson_activities WHERE lesson_id = ?)',
        ).run(lessonId);
        db.prepare('DELETE FROM lesson_activities WHERE lesson_id = ?').run(lessonId);
        db.prepare('DELETE FROM lesson_activity_blocks WHERE lesson_id = ?').run(lessonId);

        // 重建活动
        for (const a of activities) {
          const activityId = randomId();
          db.prepare(
            `INSERT INTO lesson_activities (id, lesson_id, order_index, type, title, config_json, required, visible, peer_review, group_mode, submission_type, rubric_json, release_at, due_at, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            activityId,
            lessonId,
            a.order_index ?? 0,
            a.type ?? 'other',
            a.title ?? '未命名活动',
            a.config_json ?? null,
            a.required ? 1 : 0,
            a.visible ? 1 : 0,
            a.peer_review ? 1 : 0,
            a.group_mode ?? 'individual',
            a.submission_type ?? null,
            a.rubric_json ?? null,
            a.release_at ?? null,
            a.due_at ?? null,
            now(),
            now(),
          );

          if (typeof a.surface_content_ref_json === 'string' && a.surface_content_ref_json) {
            try {
              const contentRef = JSON.parse(a.surface_content_ref_json) as unknown;
              const parsedRef = validateLearningContentRef(contentRef);
              if (parsedRef.ok) {
                applyActivitySurface(db, { lessonId, activityId, contentRef: parsedRef.value });
              }
            } catch {
              // 导入包里的内容引用损坏时跳过该活动的 Surface，不影响其余活动
            }
          }
        }

        // 重建首页块
        for (const b of blocks) {
          const blockId = randomId();
          db.prepare(
            `INSERT INTO lesson_activity_blocks (id, lesson_id, block_type, content_json, order_index, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          ).run(blockId, lessonId, b.block_type ?? 'free', b.content_json ?? '{}', b.order_index ?? 0, now(), now());

          // 阶段 5：互动课件块直接建 kind='lesson_block' 的 Surface，避免新导入产生存量。
          syncBlockSurface(db, {
            lessonId,
            blockId,
            blockType: b.block_type ?? 'free',
            contentJson: b.content_json ?? '{}',
          });
        }
      });

      tx();
      res.json({ success: true, activityCount: activities.length, blockCount: blocks.length });
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  });

  // ══════════════════════════════════════════════════════════════════════
  // 学生端：学案聚合 + 活动进度上报
  // ══════════════════════════════════════════════════════════════════════

  // 学案聚合接口：blocks + activities + 我本人的 activity_progress
  app.get('/api/lessons/:lessonId/xuean', requireScopedAuth('authenticated'), (req, res) => {
    try {
      const lessonId = req.params.lessonId;
      const session = requestSession(req);
      if (!canSeeLesson(readDb, session, lessonId)) {
        return res.status(403).json({ success: false, error: 'Forbidden' });
      }

      const blocks = readDb
        .prepare('SELECT * FROM lesson_activity_blocks WHERE lesson_id = ? ORDER BY order_index ASC')
        .all(lessonId);

      // 学生端：只返回已发布（visible=1 且 release_at 为空或已到发布时间）的活动
      // 教师/管理员端：返回全部 visible=1 活动（预览未发布的）
      const isStaff = isAdministrator(session) || isTeacher(session);
      const ts = now();
      const activities = isStaff
        ? readDb
            .prepare(
              'SELECT * FROM lesson_activities WHERE lesson_id = ? AND visible = 1 ORDER BY order_index ASC, created_at ASC',
            )
            .all(lessonId)
        : readDb
            .prepare(
              'SELECT * FROM lesson_activities WHERE lesson_id = ? AND visible = 1 AND (release_at IS NULL OR release_at <= ?) ORDER BY order_index ASC, created_at ASC',
            )
            .all(lessonId, ts);

      // 学生 → 只取自己 progress；教师/管理员 → 可选学生视角 (query.studentId)
      let progressRows: ActivityProgressRow[] = [];
      const requestedStudentId = req.query.studentId as string | undefined;

      if (isStaff && requestedStudentId) {
        // 教师请求了特定学生的 progress → 权限已通过 canSeeLesson + authorizeLessonStaff 链路
        if (!authorizeLessonStaff(readDb, session, lessonId).ok) {
          return res.status(403).json({ success: false, error: 'Forbidden' });
        }
        progressRows = readDb
          .prepare(
            'SELECT * FROM activity_progress WHERE student_id = ? AND activity_id IN (SELECT id FROM lesson_activities WHERE lesson_id = ?)',
          )
          .all(requestedStudentId, lessonId) as ActivityProgressRow[];
      } else {
        const studentId = studentActorId(session);
        if (studentId) {
          progressRows = readDb
            .prepare(
              'SELECT * FROM activity_progress WHERE student_id = ? AND activity_id IN (SELECT id FROM lesson_activities WHERE lesson_id = ?)',
            )
            .all(studentId, lessonId) as ActivityProgressRow[];
        }
      }

      const progressByActivity: Record<string, ActivityProgressRow> = {};
      for (const p of progressRows) progressByActivity[p.activity_id] = p;

      res.json({ lessonId, blocks, activities, progressByActivity });
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  });

  /**
   * 发布学案活动进度事件。
   *
   * 投递面见 `server/event-routing.ts`：只进「课节教师房间 + 班主任房间」，
   * 学生端收不到（进度明细属于同学的隐私数据）。字段遵循
   * `docs/architecture/progress-plugin-extension-contract.md` §4.2 的统一信封。
   */
  const publishActivityProgressEvent = (input: {
    lessonId: string;
    activityId: string;
    studentId: string;
    status: string;
    progressPercent: number;
    verified: boolean;
    actorRole: 'student' | 'teacher' | 'administrator';
    occurredAt: number;
    /** 与本次写库同一版本号（见迁移 087），保证「事件 revision == 快照 revision」。 */
    revision: number;
  }): void => {
    const subjectId = `xuean:${input.activityId}`;
    publishClassroomEventDetached(
      CLASSROOM_EVENTS.ACTIVITY_PROGRESS_UPDATED,
      {
        lessonId: input.lessonId,
        classId: loadLessonClassId(readDb, input.lessonId),
        studentId: input.studentId,
        source: 'lesson-activity',
        revision: input.revision,
        dedupeKey: `${input.lessonId}:${input.studentId}:activity:${subjectId}`,
        occurredAt: input.occurredAt,
        kind: 'activity',
        subjectId,
        status: input.status,
        progressPercent: input.progressPercent,
        verified: input.verified,
        actorRole: input.actorRole,
      },
      { source: 'server.lesson-activity', correlationId: input.lessonId },
    );
  };

  // 活动进度上报（学生自报，verified 保持 0）
  const submitProgressHandler = (req: Request, res: Response) => {
    try {
      const activityId = req.params.id;
      const session = requestSession(req);

      const activity = readDb
        .prepare(
          'SELECT la.*, l.creator_id FROM lesson_activities la JOIN lessons l ON l.id = la.lesson_id WHERE la.id = ?',
        )
        .get(activityId) as ActivityRow | undefined;
      if (!activity) return res.status(404).json({ success: false, error: 'Activity not found' });

      if (!canSeeLesson(readDb, session, activity.lesson_id)) {
        return res.status(403).json({ success: false, error: 'Forbidden' });
      }

      // 只有本人能写自己的进度：学生强制用 session.studentId，教师/管理员才允许 body 覆盖
      const actorStudentId: string | null = studentActorId(session);
      const privileged = isAdministrator(session) || isTeacher(session);
      const { status, progressPercent, studentId, submission, selfEval } = req.body || {};

      let finalStudentId: string;
      if (actorStudentId && !privileged) {
        // 学生 session：强制不能改别人 — body.studentId 如果不匹配直接 403
        if (studentId != null && String(studentId) !== actorStudentId) {
          return res.status(403).json({ success: false, error: 'Forbidden: cannot write another student progress' });
        }
        finalStudentId = actorStudentId;
      } else if (actorStudentId && privileged) {
        // 教师/管理员但有 studentActorId（少见）：允许 body 覆盖
        finalStudentId = studentId != null ? String(studentId) : actorStudentId;
      } else {
        // 纯教师/管理员：必须显式传 studentId
        if (!privileged) {
          return res.status(403).json({ success: false, error: 'Forbidden: studentId required' });
        }
        if (studentId == null) {
          return res.status(400).json({ success: false, error: 'studentId required' });
        }
        finalStudentId = String(studentId);
      }

      if (!finalStudentId) {
        return res.status(400).json({ success: false, error: 'studentId required' });
      }

      // 状态白名单按角色收窄：学生只能推进到「已提交」，`graded` 只能由
      // 教师批阅端点写入，否则教师进度面板的完成数会被学生自报虚抬。
      const allowedStatuses = privileged ? VALID_PROGRESS_STATUS : STUDENT_PROGRESS_STATUS;
      let finalStatus: string;
      if (typeof status === 'string' && allowedStatuses.has(status)) {
        finalStatus = status;
      } else if (status != null) {
        return res.status(privileged ? 400 : 403).json({
          success: false,
          error: privileged ? 'Invalid status' : 'Forbidden: students cannot set this status',
        });
      } else {
        finalStatus = 'in_progress';
      }

      const percent = Number.isFinite(progressPercent) ? Math.max(0, Math.min(100, Number(progressPercent))) : null;
      const ts = now();

      // submission: string | { type: 'text'|'file'|'link', content: string, url?: string }
      // 非空才写入；空字符串/undefined/null 不覆盖已有提交
      const hasSubmission =
        submission != null && submission !== '' && (typeof submission === 'string' || typeof submission === 'object');
      const submissionJson = hasSubmission ? JSON.stringify(submission) : undefined;

      // selfEval: { score: number, comment: string }
      const hasSelfEval = selfEval != null && typeof selfEval === 'object';
      const selfEvalJson = hasSelfEval ? JSON.stringify(selfEval) : undefined;

      // 行版本号与事件版本号同源：一次写库只取一个 revision，事件原样复用
      const progressRevision = nextProgressRevision(ts);

      // verified 只能由 verify 端点写入
      if (submissionJson && selfEvalJson) {
        db.prepare(
          `INSERT INTO activity_progress (activity_id, student_id, status, progress_percent, verified, last_activity_at, submission_json, self_eval_json, revision)
           VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)
           ON CONFLICT(activity_id, student_id) DO UPDATE SET
             status = excluded.status,
             progress_percent = excluded.progress_percent,
             last_activity_at = excluded.last_activity_at,
             submission_json = excluded.submission_json,
             self_eval_json = excluded.self_eval_json,
             revision = excluded.revision`,
        ).run(
          activityId,
          finalStudentId,
          finalStatus,
          percent ?? 0,
          ts,
          submissionJson,
          selfEvalJson,
          progressRevision,
        );
      } else if (submissionJson) {
        db.prepare(
          `INSERT INTO activity_progress (activity_id, student_id, status, progress_percent, verified, last_activity_at, submission_json, revision)
           VALUES (?, ?, ?, ?, 0, ?, ?, ?)
           ON CONFLICT(activity_id, student_id) DO UPDATE SET
             status = excluded.status,
             progress_percent = excluded.progress_percent,
             last_activity_at = excluded.last_activity_at,
             submission_json = excluded.submission_json,
             revision = excluded.revision`,
        ).run(activityId, finalStudentId, finalStatus, percent ?? 0, ts, submissionJson, progressRevision);
      } else if (selfEvalJson) {
        db.prepare(
          `INSERT INTO activity_progress (activity_id, student_id, status, progress_percent, verified, last_activity_at, self_eval_json, revision)
           VALUES (?, ?, ?, ?, 0, ?, ?, ?)
           ON CONFLICT(activity_id, student_id) DO UPDATE SET
             status = excluded.status,
             progress_percent = excluded.progress_percent,
             last_activity_at = excluded.last_activity_at,
             self_eval_json = excluded.self_eval_json,
             revision = excluded.revision`,
        ).run(activityId, finalStudentId, finalStatus, percent ?? 0, ts, selfEvalJson, progressRevision);
      } else {
        db.prepare(
          `INSERT INTO activity_progress (activity_id, student_id, status, progress_percent, verified, last_activity_at, revision)
           VALUES (?, ?, ?, ?, 0, ?, ?)
           ON CONFLICT(activity_id, student_id) DO UPDATE SET
             status = excluded.status,
             progress_percent = excluded.progress_percent,
             last_activity_at = excluded.last_activity_at,
             revision = excluded.revision`,
        ).run(activityId, finalStudentId, finalStatus, percent ?? 0, ts, progressRevision);
      }

      const row = readDb
        .prepare('SELECT * FROM activity_progress WHERE activity_id = ? AND student_id = ?')
        .get(activityId, finalStudentId);
      publishActivityProgressEvent({
        lessonId: activity.lesson_id,
        activityId,
        studentId: finalStudentId,
        status: finalStatus,
        progressPercent: percent ?? 0,
        verified: false,
        actorRole: privileged ? (isAdministrator(session) ? 'administrator' : 'teacher') : 'student',
        occurredAt: ts,
        revision: progressRevision,
      });
      res.json(row);
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  };
  app.post('/api/activities/:id/progress', requireScopedAuth('authenticated'), markLegacyActivityRoute, (req, res) =>
    redirectLegacy307(req, res, `/api/lesson-activities/${encodeURIComponent(req.params.id)}/progress`),
  );
  app.post('/api/lesson-activities/:id/progress', requireScopedAuth('authenticated'), submitProgressHandler);
  app.post(
    '/api/lessons/:lessonId/activities/:activityId/progress',
    requireScopedAuth('authenticated'),
    requireActivityInLesson,
    submitProgressHandler,
  );

  // ══════════════════════════════════════════════════════════════════════
  // 教师端：批阅 + 进度面板
  // ══════════════════════════════════════════════════════════════════════

  // 教师批阅/验证：写 verified + 可选 score + 状态置 graded/submitted
  const verifyProgressHandler = (req: Request, res: Response) => {
    try {
      const activityId = req.params.id;
      const session = requestSession(req);
      const activity = readDb.prepare('SELECT * FROM lesson_activities WHERE id = ?').get(activityId) as
        ActivityRow | undefined;
      if (!activity) return res.status(404).json({ success: false, error: 'Activity not found' });
      if (rejectUnless(res, authorizeLessonStaff(readDb, session, activity.lesson_id))) return;

      const { studentId, status, score } = req.body || {};
      if (typeof studentId !== 'string' || !studentId) {
        return res.status(400).json({ success: false, error: 'studentId required' });
      }

      const newStatus = typeof status === 'string' && VALID_PROGRESS_STATUS.has(status) ? status : undefined;
      const scoreVal = score != null ? Number(score) : undefined;
      const ts = now();
      const progressRevision = nextProgressRevision(ts);

      // 没有现有行则先插入（verified=1）
      const existing = readDb
        .prepare('SELECT 1 FROM activity_progress WHERE activity_id = ? AND student_id = ?')
        .get(activityId, studentId);

      if (!existing) {
        db.prepare(
          `INSERT INTO activity_progress (activity_id, student_id, status, progress_percent, verified, score, graded_at, last_activity_at, revision)
           VALUES (?, ?, ?, 100, 1, ?, ?, ?, ?)`,
        ).run(activityId, studentId, newStatus ?? 'submitted', scoreVal ?? null, ts, ts, progressRevision);
      } else {
        db.prepare(
          `UPDATE activity_progress
           SET verified = 1,
               status = COALESCE(?, status),
               score = COALESCE(?, score),
               graded_at = ?,
               last_activity_at = ?,
               revision = ?
           WHERE activity_id = ? AND student_id = ?`,
        ).run(newStatus ?? null, scoreVal ?? null, ts, ts, progressRevision, activityId, studentId);
      }

      // 积分闭环：批阅给分时写入 student_point_logs
      if (scoreVal != null) {
        const classRow = readDb
          .prepare('SELECT class_id FROM schedules WHERE lesson_id = ? LIMIT 1')
          .get(activity.lesson_id) as { class_id: string } | undefined;
        if (classRow) {
          const pointId = `pt_${randomId()}`;
          db.prepare(
            `INSERT INTO student_point_logs (id, student_id, class_id, dimension_id, delta_points, reason, created_at)
             VALUES (?, ?, ?, 'xuean_activity', ?, ?, ?)`,
          ).run(pointId, studentId, classRow.class_id, scoreVal, `学案活动批阅加分：${activity.title}`, ts);
        }
      }

      const row = readDb
        .prepare('SELECT * FROM activity_progress WHERE activity_id = ? AND student_id = ?')
        .get(activityId, studentId) as ActivityProgressRow | undefined;
      publishActivityProgressEvent({
        lessonId: activity.lesson_id,
        activityId,
        studentId,
        status: newStatus ?? row?.status ?? 'graded',
        progressPercent: row?.progress_percent ?? 100,
        verified: true,
        actorRole: isAdministrator(session) ? 'administrator' : 'teacher',
        occurredAt: ts,
        revision: progressRevision,
      });
      publishActivityCompleted(kernelContainer.eventBus, {
        source: 'lesson-activity',
        activityId: `xuean:${activityId}`,
        lessonId: activity.lesson_id,
        studentId,
        completedAt: ts,
        raw: { status: newStatus ?? null, score: scoreVal ?? null },
      });
      res.json(row);
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  };
  app.post(
    '/api/activities/:id/progress/verify',
    requireScopedAuth('class-staff'),
    markLegacyActivityRoute,
    (req, res) =>
      redirectLegacy307(req, res, `/api/lesson-activities/${encodeURIComponent(req.params.id)}/progress/verify`),
  );
  app.post('/api/lesson-activities/:id/progress/verify', requireScopedAuth('class-staff'), verifyProgressHandler);
  app.post(
    '/api/lessons/:lessonId/activities/:activityId/progress/verify',
    requireScopedAuth('class-staff'),
    requireActivityInLesson,
    verifyProgressHandler,
  );

  // ══════════════════════════════════════════════════════════════════════
  // 学案成绩同步到平台成绩册（P0-3）
  //
  // verify 只写 activity_progress；本接口把已批阅（verified=1 且有分）的活动
  // 显式投影为 `xuean-activity:<id>` 成绩项，经 SubmissionAggregator 统一写入
  // assignment_submissions（复用 grade-writer 的审计与手动分保护）。
  // 幂等：重复同步只刷新同一成绩项，不产生重复行。
  // ══════════════════════════════════════════════════════════════════════

  interface ActivitySyncRow {
    student_id: string;
    score: number | null;
    verified: number;
  }

  interface ActivitySyncSummary {
    activityId: string;
    synced: number;
    skipped: number;
    failed: number;
    results: Array<{ studentId: string; ok: boolean; reason?: string }>;
  }

  /** 课节 → 唯一班级；多班或零班时必须由调用方显式传 classId。 */
  const resolveSyncClassId = (lessonId: string, requested: unknown): string | null => {
    const linked = lessonLinkedClassIds(readDb, lessonId);
    const wanted = typeof requested === 'string' && requested.trim() ? requested.trim() : null;
    if (wanted) return linked.includes(wanted) ? wanted : null;
    return linked.length === 1 ? linked[0] : null;
  };

  /** 校验 studentIds 均属于该班级；返回 null 表示未指定（同步全班）。 */
  const resolveSyncStudentIds = (classId: string, raw: unknown): string[] | null | { error: string } => {
    if (raw == null) return null;
    if (!Array.isArray(raw) || raw.some((v) => typeof v !== 'string' || !v.trim())) {
      return { error: 'studentIds must be an array of non-empty strings' };
    }
    const ids = Array.from(new Set(raw.map((v) => (v as string).trim())));
    if (ids.length === 0) return null;
    const placeholders = ids.map(() => '?').join(',');
    const rows = readDb
      .prepare(`SELECT student_id FROM class_students WHERE class_id = ? AND student_id IN (${placeholders})`)
      .all(classId, ...ids) as Array<{ student_id: string }>;
    const allowed = new Set(rows.map((r) => r.student_id));
    const invalid = ids.filter((id) => !allowed.has(id));
    return invalid.length > 0 ? { error: `studentIds not in class: ${invalid.join(', ')}` } : ids;
  };

  /** 解析当前会话的审计 actor（`user:<id>:<role>`），供 grade-writer 记录 graded_by/history。 */
  const gradeActorFor = (session: AccessSession): { actorId: string | null; actorRole: string } => {
    const id = actorUserId(session);
    const role = isAdministrator(session) ? 'administrator' : 'teacher';
    return { actorId: id ? `user:${id}:${role}` : null, actorRole: role };
  };

  /** 取得聚合器；xuean 适配器未注册时返回 null，由调用方给出明确错误。 */
  const resolveGradeAggregator = async (): Promise<SubmissionAggregator | null> => {
    const registry = await kernelContainer.serviceRegistry.resolve(ISubmissionRegistryToken);
    if (!registry.list().some((a) => a.descriptor.id === XUEAN_SUBMISSION_ADAPTER_ID)) return null;
    return kernelContainer.serviceRegistry.resolve(ISubmissionAggregatorToken);
  };

  const syncOneActivity = async (
    activity: ActivityRow,
    classId: string,
    studentIds: string[] | null,
    session: AccessSession,
    aggregator: SubmissionAggregator,
  ): Promise<ActivitySyncSummary> => {
    const clauses = ['ap.activity_id = ?'];
    const params: unknown[] = [activity.id];
    if (studentIds && studentIds.length > 0) {
      clauses.push(`ap.student_id IN (${studentIds.map(() => '?').join(',')})`);
      params.push(...studentIds);
    }
    const rows = readDb
      .prepare(
        `SELECT ap.student_id, ap.score, ap.verified
           FROM activity_progress ap
           JOIN class_students cs ON cs.class_id = ? AND cs.student_id = ap.student_id
          WHERE ${clauses.join(' AND ')}`,
      )
      .all(classId, ...params) as ActivitySyncRow[];

    const { actorId, actorRole } = gradeActorFor(session);
    const summary: ActivitySyncSummary = { activityId: activity.id, synced: 0, skipped: 0, failed: 0, results: [] };

    for (const row of rows) {
      // 只同步已批阅且有分的行；自报进度（verified=0）不进入成绩册。
      if (row.verified !== 1 || row.score == null) {
        summary.skipped++;
        continue;
      }
      const score = Number(row.score);
      if (!Number.isFinite(score) || score < 0 || score > 100) {
        summary.failed++;
        summary.results.push({ studentId: row.student_id, ok: false, reason: 'invalid-score' });
        continue;
      }
      const result = await aggregator.writeGrade(
        XUEAN_SUBMISSION_ADAPTER_ID,
        `${XUEAN_SUBMISSION_ADAPTER_ID}:${activity.id}:${row.student_id}`,
        {
          classId,
          lessonId: activity.lesson_id,
          studentId: row.student_id,
          adapterIds: [XUEAN_SUBMISSION_ADAPTER_ID],
        },
        { score, reason: 'xuean-sync-grade', actorId, actorRole },
      );
      if (result.ok) {
        summary.synced++;
      } else {
        summary.failed++;
        summary.results.push({ studentId: row.student_id, ok: false, reason: result.reason });
      }
    }
    return summary;
  };

  const syncActivityGradesHandler = async (req: Request, res: Response) => {
    try {
      const activityId = req.params.id;
      const session = requestSession(req);
      const activity = readDb.prepare('SELECT * FROM lesson_activities WHERE id = ?').get(activityId) as
        ActivityRow | undefined;
      if (!activity) return res.status(404).json({ success: false, error: 'Activity not found' });
      if (rejectUnless(res, authorizeLessonStaff(readDb, session, activity.lesson_id))) return;

      const body = (req.body || {}) as Record<string, unknown>;
      const classId = resolveSyncClassId(activity.lesson_id, body.classId);
      if (!classId) {
        return res.status(400).json({
          success: false,
          error: 'classId required: lesson is linked to zero or multiple classes',
        });
      }
      if (rejectUnless(res, authorizeClass(readDb, session, classId, 'staff'))) return;

      const studentIds = resolveSyncStudentIds(classId, body.studentIds);
      if (studentIds && !Array.isArray(studentIds)) {
        return res.status(400).json({ success: false, error: studentIds.error });
      }
      const aggregator = await resolveGradeAggregator();
      if (!aggregator) {
        return res.status(409).json({ success: false, error: 'xuean submission adapter is not registered' });
      }

      const summary = await syncOneActivity(activity, classId, studentIds, session, aggregator);
      res.json({ success: true, classId, ...summary });
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  };

  const syncLessonActivityGradesHandler = async (req: Request, res: Response) => {
    try {
      const lessonId = req.params.lessonId;
      const session = requestSession(req);
      if (rejectUnless(res, authorizeLessonStaff(readDb, session, lessonId))) return;

      const body = (req.body || {}) as Record<string, unknown>;
      const classId = resolveSyncClassId(lessonId, body.classId);
      if (!classId) {
        return res.status(400).json({
          success: false,
          error: 'classId required: lesson is linked to zero or multiple classes',
        });
      }
      if (rejectUnless(res, authorizeClass(readDb, session, classId, 'staff'))) return;

      const studentIds = resolveSyncStudentIds(classId, body.studentIds);
      if (studentIds && !Array.isArray(studentIds)) {
        return res.status(400).json({ success: false, error: studentIds.error });
      }
      const aggregator = await resolveGradeAggregator();
      if (!aggregator) {
        return res.status(409).json({ success: false, error: 'xuean submission adapter is not registered' });
      }

      const activityId = typeof body.activityId === 'string' && body.activityId.trim() ? body.activityId.trim() : null;
      const activities = (
        activityId
          ? readDb.prepare('SELECT * FROM lesson_activities WHERE lesson_id = ? AND id = ?').all(lessonId, activityId)
          : readDb.prepare('SELECT * FROM lesson_activities WHERE lesson_id = ?').all(lessonId)
      ) as ActivityRow[];

      const totals = { synced: 0, skipped: 0, failed: 0 };
      const activitySummaries: ActivitySyncSummary[] = [];
      for (const activity of activities) {
        const summary = await syncOneActivity(activity, classId, studentIds, session, aggregator);
        totals.synced += summary.synced;
        totals.skipped += summary.skipped;
        totals.failed += summary.failed;
        activitySummaries.push(summary);
      }

      res.json({ success: true, lessonId, classId, ...totals, activities: activitySummaries });
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  };

  app.post('/api/lesson-activities/:id/sync-grade', requireScopedAuth('class-staff'), syncActivityGradesHandler);
  app.post(
    '/api/lessons/:lessonId/activities/:activityId/sync-grade',
    requireScopedAuth('class-staff'),
    requireActivityInLesson,
    syncActivityGradesHandler,
  );
  app.post(
    '/api/lessons/:lessonId/activity-grades/sync',
    requireScopedAuth('class-staff'),
    syncLessonActivityGradesHandler,
  );

  // 一键催办：教师给未完成学生发催办，更新 nudged_at + nudge_count
  const nudgeActivityHandler = (req: Request, res: Response) => {
    try {
      const activityId = req.params.id;
      const session = requestSession(req);
      const activity = readDb.prepare('SELECT * FROM lesson_activities WHERE id = ?').get(activityId) as
        ActivityRow | undefined;
      if (!activity) return res.status(404).json({ success: false, error: 'Activity not found' });
      if (rejectUnless(res, authorizeLessonStaff(readDb, session, activity.lesson_id))) return;

      const { studentId } = req.body || {};
      if (typeof studentId !== 'string' || !studentId) {
        return res.status(400).json({ success: false, error: 'studentId required' });
      }

      const ts = now();
      const existing = readDb
        .prepare('SELECT * FROM activity_progress WHERE activity_id = ? AND student_id = ?')
        .get(activityId, studentId);

      if (!existing) {
        db.prepare(
          `INSERT INTO activity_progress (activity_id, student_id, status, progress_percent, verified, nudged_at, nudge_count, last_activity_at)
           VALUES (?, ?, 'not_started', 0, 0, ?, 1, ?)`,
        ).run(activityId, studentId, ts, ts);
      } else {
        db.prepare(
          `UPDATE activity_progress SET nudged_at = ?, nudge_count = COALESCE(nudge_count, 0) + 1 WHERE activity_id = ? AND student_id = ?`,
        ).run(ts, activityId, studentId);
      }

      const row = readDb
        .prepare('SELECT * FROM activity_progress WHERE activity_id = ? AND student_id = ?')
        .get(activityId, studentId) as ActivityProgressRow | undefined;
      // 催办要让学生端立刻看到：投学生本人房间（路由见 event-routing.ts），
      // 学生端收到后重新拉学案并显示「教师催办」角标。
      publishClassroomEventDetached(
        CLASSROOM_EVENTS.ACTIVITY_NUDGED,
        {
          lessonId: activity.lesson_id,
          classId: loadLessonClassId(readDb, activity.lesson_id),
          activityId: `xuean:${activityId}`,
          studentId,
          nudgeCount: row?.nudge_count ?? 1,
          occurredAt: ts,
        },
        { source: 'server.lesson-activity', correlationId: activity.lesson_id },
      );
      res.json(row);
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  };
  app.post('/api/activities/:id/nudge', requireScopedAuth('class-staff'), markLegacyActivityRoute, (req, res) =>
    redirectLegacy307(req, res, `/api/lesson-activities/${encodeURIComponent(req.params.id)}/nudge`),
  );
  app.post('/api/lesson-activities/:id/nudge', requireScopedAuth('class-staff'), nudgeActivityHandler);
  app.post(
    '/api/lessons/:lessonId/activities/:activityId/nudge',
    requireScopedAuth('class-staff'),
    requireActivityInLesson,
    nudgeActivityHandler,
  );

  // 互评：学生给同学的活动提交打分（仅 peer_review=1 的活动）
  const peerReviewHandler = (req: Request, res: Response) => {
    try {
      const activityId = req.params.id;
      const session = requestSession(req);
      const reviewerId = session.userId as string;
      const activity = readDb.prepare('SELECT * FROM lesson_activities WHERE id = ?').get(activityId) as
        ActivityRow | undefined;
      if (!activity) return res.status(404).json({ success: false, error: 'Activity not found' });
      if (!activity.peer_review) {
        return res.status(400).json({ success: false, error: 'This activity does not enable peer review' });
      }

      const { revieweeId, score, comment } = req.body || {};
      if (!revieweeId || revieweeId === reviewerId) {
        return res.status(400).json({ success: false, error: 'Cannot review yourself' });
      }
      const scoreNum = Number(score);
      if (!Number.isFinite(scoreNum) || scoreNum < 0 || scoreNum > 100) {
        return res.status(400).json({ success: false, error: 'score must be 0-100' });
      }

      const id = `pr_${randomId()}`;
      const ts = now();
      db.prepare(
        `INSERT INTO activity_peer_reviews (id, activity_id, reviewer_id, reviewee_id, score, comment, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(activity_id, reviewer_id, reviewee_id) DO UPDATE SET
           score = excluded.score, comment = excluded.comment, created_at = excluded.created_at`,
      ).run(id, activityId, reviewerId, revieweeId, scoreNum, comment ?? '', ts);

      res.json({ success: true, score: scoreNum });
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  };
  app.post('/api/activities/:id/peer-review', requireScopedAuth('class-member'), markLegacyActivityRoute, (req, res) =>
    redirectLegacy307(req, res, `/api/lesson-activities/${encodeURIComponent(req.params.id)}/peer-review`),
  );
  app.post('/api/lesson-activities/:id/peer-review', requireScopedAuth('class-member'), peerReviewHandler);
  app.post(
    '/api/lessons/:lessonId/activities/:activityId/peer-review',
    requireScopedAuth('class-member'),
    requireActivityInLesson,
    peerReviewHandler,
  );

  // 查看某学生在某活动收到的互评列表
  const listPeerReviewsHandler = (req: Request, res: Response) => {
    try {
      const activityId = req.params.id;
      const revieweeId = req.query.revieweeId as string;
      if (!revieweeId) return res.status(400).json({ success: false, error: 'revieweeId required' });
      const rows = readDb
        .prepare(
          'SELECT * FROM activity_peer_reviews WHERE activity_id = ? AND reviewee_id = ? ORDER BY created_at DESC',
        )
        .all(activityId, revieweeId);
      res.json(rows);
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  };
  app.get('/api/activities/:id/peer-reviews', requireScopedAuth('class-member'), markLegacyActivityRoute, (req, res) =>
    redirectLegacy307(req, res, `/api/lesson-activities/${encodeURIComponent(req.params.id)}/peer-reviews`),
  );
  app.get('/api/lesson-activities/:id/peer-reviews', requireScopedAuth('class-member'), listPeerReviewsHandler);
  app.get(
    '/api/lessons/:lessonId/activities/:activityId/peer-reviews',
    requireScopedAuth('class-member'),
    requireActivityInLesson,
    listPeerReviewsHandler,
  );

  // ── 活动讨论区（IKVO15 P2）──────────────────────────────────────────────
  // 获取讨论列表（含回复嵌套）
  const listDiscussionsHandler = (req: Request, res: Response) => {
    try {
      const activityId = req.params.id;
      // 作者名优先取学生档案，教师/管理员发帖时回退 users.name。
      const rows = readDb
        .prepare(
          `SELECT d.*, COALESCE(s.name, u.name) AS author_name
             FROM lesson_discussions d
             LEFT JOIN students s ON s.id = d.author_id
             LEFT JOIN users u ON u.id = d.author_id
            WHERE d.activity_id = ?
            ORDER BY d.created_at ASC`,
        )
        .all(activityId);
      res.json(rows);
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  };
  app.get('/api/activities/:id/discussions', requireScopedAuth('class-member'), markLegacyActivityRoute, (req, res) =>
    redirectLegacy307(req, res, `/api/lesson-activities/${encodeURIComponent(req.params.id)}/discussions`),
  );
  app.get('/api/lesson-activities/:id/discussions', requireScopedAuth('class-member'), listDiscussionsHandler);
  app.get(
    '/api/lessons/:lessonId/activities/:activityId/discussions',
    requireScopedAuth('class-member'),
    requireActivityInLesson,
    listDiscussionsHandler,
  );

  // 发帖 / 回复
  const createDiscussionHandler = (req: Request, res: Response) => {
    try {
      const activityId = req.params.id;
      const session = requestSession(req);
      const { content, parentId } = req.body || {};
      if (!content || !content.trim()) {
        return res.status(400).json({ success: false, error: 'content required' });
      }
      const text = String(content).trim().slice(0, 2000);
      if (parentId) {
        const parent = readDb.prepare('SELECT activity_id FROM lesson_discussions WHERE id = ?').get(parentId) as
          { activity_id: string } | undefined;
        if (!parent || parent.activity_id !== activityId) {
          return res.status(400).json({ success: false, error: 'Invalid parentId' });
        }
      }
      const id = `disc_${randomId()}`;
      const ts = now();
      db.prepare(
        `INSERT INTO lesson_discussions (id, activity_id, author_id, content, parent_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(id, activityId, session.userId, text, parentId ?? null, ts);
      const row = readDb.prepare('SELECT * FROM lesson_discussions WHERE id = ?').get(id);
      res.json(row);
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  };
  app.post('/api/activities/:id/discussions', requireScopedAuth('class-member'), markLegacyActivityRoute, (req, res) =>
    redirectLegacy307(req, res, `/api/lesson-activities/${encodeURIComponent(req.params.id)}/discussions`),
  );
  app.post('/api/lesson-activities/:id/discussions', requireScopedAuth('class-member'), createDiscussionHandler);
  app.post(
    '/api/lessons/:lessonId/activities/:activityId/discussions',
    requireScopedAuth('class-member'),
    requireActivityInLesson,
    createDiscussionHandler,
  );

  // alias 层歧义判别，移除 alias 时删除
  app.all('/api/activities/:id', (req, res) => {
    recordLegacyActivityRouteHit(legacyActivityRouteKey(req));
    const provider = ctx.activityRegistry.getProvider(req.params.id);
    const lessonRow = readDb.prepare('SELECT 1 FROM lesson_activities WHERE id = ?').get(req.params.id);
    if (!provider && !lessonRow) {
      return res.status(404).json({
        error: 'Not found as provider or lesson-activity; use explicit path',
      });
    }
    return res.status(409).json({
      error: 'Ambiguous legacy path; use /api/activity-providers/:id/runs or /api/lesson-activities/:id',
    });
  });

  // 删除帖子（仅作者本人）
  app.delete('/api/discussions/:id', requireScopedAuth('class-member'), (req, res) => {
    try {
      const session = requestSession(req);
      const row = readDb.prepare('SELECT * FROM lesson_discussions WHERE id = ?').get(req.params.id) as
        { author_id: string } | undefined;
      if (!row) return res.status(404).json({ success: false, error: 'Not found' });
      if (row.author_id !== session.userId && !isAdministrator(session)) {
        return res.status(403).json({ success: false, error: 'Only author or admin can delete' });
      }
      db.prepare('DELETE FROM lesson_discussions WHERE id = ? OR parent_id = ?').run(req.params.id, req.params.id);
      res.json({ success: true });
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  });

  // 活动级进度面板：返回每个活动 × 所有关联班级学生的进度聚合
  app.get('/api/lessons/:lessonId/activity-progress', requireScopedAuth('class-staff'), (req, res) => {
    try {
      const lessonId = req.params.lessonId;
      const session = requestSession(req);
      if (rejectUnless(res, authorizeLessonStaff(readDb, session, lessonId))) return;

      const activities = readDb
        .prepare('SELECT * FROM lesson_activities WHERE lesson_id = ? ORDER BY order_index ASC')
        .all(lessonId) as ActivityRow[];

      if (activities.length === 0) {
        return res.json({ lessonId, activities: [], summary: { totalStudents: 0, totalActivities: 0 } });
      }

      // 找该 lesson 关联的 class_id（从 schedules / assignments 推断）
      const classIds = new Set<string>();
      const schRows = readDb.prepare('SELECT class_id FROM schedules WHERE lesson_id = ?').all(lessonId) as {
        class_id: string;
      }[];
      for (const r of schRows) classIds.add(r.class_id);
      const asgRows = readDb.prepare('SELECT DISTINCT class_id FROM assignments WHERE lesson_id = ?').all(lessonId) as {
        class_id: string;
      }[];
      for (const r of asgRows) classIds.add(r.class_id);

      // 收集所有关联班级的学生
      const allStudentIds = new Set<string>();
      for (const cid of classIds) {
        const sRows = readDb.prepare('SELECT student_id FROM class_students WHERE class_id = ?').all(cid) as {
          student_id: string;
        }[];
        for (const s of sRows) allStudentIds.add(s.student_id);
      }

      const activityIds = activities.map((a) => a.id);
      const placeholders = activityIds.map(() => '?').join(',');
      const progressRows = readDb
        .prepare(
          `SELECT * FROM activity_progress WHERE activity_id IN (${placeholders}) AND student_id IN (${Array.from(
            allStudentIds,
          )
            .map(() => '?')
            .join(',')})`,
        )
        .all(...activityIds, ...Array.from(allStudentIds)) as ActivityProgressRow[];

      const progressMap: Record<string, Record<string, ActivityProgressRow>> = {};
      for (const p of progressRows) {
        if (!progressMap[p.activity_id]) progressMap[p.activity_id] = {};
        progressMap[p.activity_id][p.student_id] = p;
      }

      const enrichedActivities = activities.map((a) => {
        const rows = Array.from(allStudentIds).map(
          (sid) =>
            progressMap[a.id]?.[sid] ?? {
              activity_id: a.id,
              student_id: sid,
              status: 'not_started',
              progress_percent: 0,
              verified: 0,
            },
        );
        const doneCount = rows.filter((r) => r.status === 'graded' || (r.verified && r.status === 'submitted')).length;
        return {
          ...a,
          students: rows,
          summary: {
            total: rows.length,
            done: doneCount,
            pending: rows.length - doneCount,
          },
        };
      });

      res.json({
        lessonId,
        totalStudents: allStudentIds.size,
        activities: enrichedActivities,
      });
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  });

  // ── 课程层 CRUD（IKVO15 P2）──────────────────────────────────────────────
  // 课程列表
  app.get('/api/courses', requireScopedAuth('class-staff'), (_req, res) => {
    try {
      const courses = readDb.prepare('SELECT * FROM courses ORDER BY created_at DESC').all();
      res.json(courses);
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  });

  // 创建课程
  app.post('/api/courses', requireScopedAuth('class-staff'), (req, res) => {
    try {
      const session = requestSession(req);
      const { title, description, term, visibility } = req.body || {};
      if (!title || !title.trim()) return res.status(400).json({ success: false, error: 'title required' });
      const id = `course_${randomId()}`;
      const ts = now();
      db.prepare(
        `INSERT INTO courses (id, title, description, owner_user_id, term, visibility, thumbnail, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, title.trim(), description ?? '', session.userId ?? '', term ?? '', visibility ?? 'private', '', ts, ts);
      const row = readDb.prepare('SELECT * FROM courses WHERE id = ?').get(id);
      res.json(row);
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  });

  // 课程详情（含下属 lesson 列表）
  app.get('/api/courses/:id', requireScopedAuth('class-staff'), (req, res) => {
    try {
      const course = readDb.prepare('SELECT * FROM courses WHERE id = ?').get(req.params.id) as
        Record<string, unknown> | undefined;
      if (!course) return res.status(404).json({ success: false, error: 'Course not found' });
      const lessons = readDb
        .prepare('SELECT * FROM lessons WHERE course_id = ? ORDER BY created_at ASC')
        .all(req.params.id);
      const enrollments = readDb.prepare('SELECT * FROM course_enrollments WHERE course_id = ?').all(req.params.id);
      res.json({ ...course, lessons, enrollments });
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  });

  // 更新课程
  app.put('/api/courses/:id', requireScopedAuth('class-staff'), (req, res) => {
    try {
      const { title, description, term, visibility } = req.body || {};
      const ts = now();
      db.prepare(
        `UPDATE courses SET title = COALESCE(?, title), description = COALESCE(?, description),
           term = COALESCE(?, term), visibility = COALESCE(?, visibility), updated_at = ? WHERE id = ?`,
      ).run(title ?? null, description ?? null, term ?? null, visibility ?? null, ts, req.params.id);
      const row = readDb.prepare('SELECT * FROM courses WHERE id = ?').get(req.params.id);
      res.json(row);
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  });

  // 删除课程（下属 lesson 的 course_id 置 NULL）
  app.delete('/api/courses/:id', requireScopedAuth('class-staff'), (req, res) => {
    try {
      const id = req.params.id;
      db.prepare('UPDATE lessons SET course_id = NULL WHERE course_id = ?').run(id);
      db.prepare('DELETE FROM course_enrollments WHERE course_id = ?').run(id);
      db.prepare('DELETE FROM courses WHERE id = ?').run(id);
      res.json({ success: true });
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  });

  // 把 lesson 挂到课程（或从课程移除：course_id 传 null）
  app.put('/api/courses/:courseId/lessons/:lessonId', requireScopedAuth('class-staff'), (req, res) => {
    try {
      const { courseId, lessonId } = req.params;
      // 校验课程存在
      const course = readDb.prepare('SELECT id FROM courses WHERE id = ?').get(courseId);
      if (!course) return res.status(404).json({ success: false, error: 'Course not found' });
      db.prepare('UPDATE lessons SET course_id = ? WHERE id = ?').run(courseId, lessonId);
      res.json({ success: true, courseId, lessonId });
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  });

  // 课程选课
  app.post('/api/courses/:id/enroll', requireScopedAuth('class-staff'), (req, res) => {
    try {
      const { studentId, classId } = req.body || {};
      if (!studentId) return res.status(400).json({ success: false, error: 'studentId required' });
      db.prepare(`INSERT OR IGNORE INTO course_enrollments (course_id, student_id, class_id) VALUES (?, ?, ?)`).run(
        req.params.id,
        studentId,
        classId ?? null,
      );
      res.json({ success: true });
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  });
}
