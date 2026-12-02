/**
 * 进度只读服务（P2）。
 *
 * 契约见 `docs/architecture/progress-plugin-extension-contract.md` §5。
 * 第三方插件需要进度数据时不应直查 `student_lesson_progress` / `activity_progress`
 * （都在 sql-guard 禁读表里，且逐生明细属于学生隐私），统一走这里。
 *
 * 访问口径：
 * - `list*`：仅教师/管理员，且课节须过 `canSeeLesson`；传 `classId` 时还要校验班级归属，
 *   否则可借「同课节的别班」越权读到别的班的逐生进度。
 * - `getMyProgress`：任意登录角色。学生读本人；教师/管理员没有「本人进度」语义，
 *   返回零值骨架（不 403，避免插件在教师页面上因角色不同而崩）。
 *
 * 可见性：只统计 `visible = 1` 且已到 `release_at` 的活动，与学案学生端同一口径。
 */
import type { Database } from 'better-sqlite3';
import type {
  ActivityProgressView,
  AttemptProgressView,
  IProgressReadService,
  LessonProgressView,
  MyProgressView,
} from './interfaces.js';
import { canSeeLesson } from './lesson-visibility.js';
import { currentLessonViewer, normalizeViewerRole, studentIdFromViewer, type LessonViewer } from './lesson-viewer.js';

export class ProgressReadAccessError extends Error {
  readonly status = 403;
  readonly code = 'PROGRESS_READ_FORBIDDEN';

  constructor(readonly reason: 'no_viewer' | 'not_staff' | 'forbidden') {
    super(
      reason === 'no_viewer'
        ? 'Progress read requires the signed-in user who invoked this plugin'
        : reason === 'not_staff'
          ? 'Only a teacher or administrator can read class progress'
          : 'Progress is not visible to the current user',
    );
    this.name = 'ProgressReadAccessError';
  }
}

/** `activity_progress` 与学案活动视图共用的可见条件（与学案学生端一致）。 */
const ACTIVITY_VISIBLE_CLAUSE = `la.visible = 1 AND (la.release_at IS NULL OR la.release_at <= ?)`;

interface LessonProgressRow {
  student_id: string;
  lesson_id: string;
  progress_percent: number | null;
  completed: number | null;
  verified: number | null;
  verified_progress_percent: number | null;
  revision: number | null;
  last_activity_at: number | null;
}

interface ActivityProgressRow {
  activity_id: string;
  lesson_id: string;
  student_id: string;
  status: string | null;
  progress_percent: number | null;
  verified: number | null;
  score: number | null;
  graded_at: number | null;
  last_activity_at: number | null;
  revision: number | null;
}

interface MyActivityRow {
  activity_id: string;
  status: string | null;
  progress_percent: number | null;
  verified: number | null;
  score: number | null;
}

/** `courseware_attempt` 侧的哨兵身份：教师预览 / 游客试玩不算学生作答。 */
const COURSEWARE_SENTINEL_STUDENTS = "('guest','teacher','teacher_preview','')";

interface AttemptAggRow {
  student_id: string;
  attempts: number | null;
  best_score: number | null;
}

interface LatestAttemptRow {
  student_id: string;
  attempt_id: string;
  status: string | null;
  score: number | null;
  max_score: number | null;
  ts: number | null;
}

export class ProgressReadService implements IProgressReadService {
  /** 列存在性探测结果（旧库可能还没跑 072 / 085，按实例缓存避免每次查询都 PRAGMA）。 */
  private readonly columnCache = new Map<string, boolean>();

  constructor(private readonly db: Database) {}

  async listLessonProgress(input: {
    lessonId: string;
    classId?: string | null;
    sinceRevision?: number;
  }): Promise<LessonProgressView[]> {
    const viewer = this.requireStaff();
    const lessonId = trimId(input?.lessonId);
    if (!lessonId) return [];
    const classId = trimId(input?.classId);

    // 班级归属先于数据查询：同课节可能被多个班共用，只按 classId 过滤
    // 会让教师读到别人的班的逐生进度。
    if (classId) this.assertClassOwned(viewer, classId);
    this.assertLessonVisible(viewer, lessonId);

    const since = normalizeRevision(input?.sinceRevision);
    const params: unknown[] = [Date.now(), lessonId, since];
    let classFilter = '';
    if (classId) {
      classFilter = 'AND p.student_id IN (SELECT cs.student_id FROM class_students cs WHERE cs.class_id = ?)';
      params.push(classId);
    }

    const rows = this.db
      .prepare(
        `SELECT p.student_id,
                p.lesson_id,
                p.progress_percent,
                p.completed,
                p.verified,
                p.verified_progress_percent,
                p.revision,
                (SELECT MAX(ap.last_activity_at)
                   FROM activity_progress ap
                   JOIN lesson_activities la ON la.id = ap.activity_id
                  WHERE la.lesson_id = p.lesson_id
                    AND ap.student_id = p.student_id
                    AND ${ACTIVITY_VISIBLE_CLAUSE}) AS last_activity_at
           FROM student_lesson_progress p
          WHERE p.lesson_id = ?
            AND p.revision > ?
            ${classFilter}
          ORDER BY p.student_id ASC`,
      )
      .all(...params) as LessonProgressRow[];

    return rows.map(toLessonProgressView);
  }

  async listActivityProgress(input: {
    lessonId: string;
    activityId: string;
    classId?: string | null;
    sinceRevision?: number;
  }): Promise<ActivityProgressView[]> {
    const viewer = this.requireStaff();
    const lessonId = trimId(input?.lessonId);
    const activityId = stripNamespace(trimId(input?.activityId));
    if (!lessonId || !activityId) return [];
    const classId = trimId(input?.classId);

    if (classId) this.assertClassOwned(viewer, classId);
    this.assertLessonVisible(viewer, lessonId);

    const since = normalizeRevision(input?.sinceRevision);
    // 占位符顺序：lesson_id → activity_id → release_at（可见条件）→ revision → classId
    const params: unknown[] = [lessonId, activityId, Date.now(), since];
    let classFilter = '';
    if (classId) {
      classFilter = 'AND ap.student_id IN (SELECT cs.student_id FROM class_students cs WHERE cs.class_id = ?)';
      params.push(classId);
    }

    const rows = this.db
      .prepare(
        `SELECT ap.activity_id,
                la.lesson_id,
                ap.student_id,
                ap.status,
                ap.progress_percent,
                ap.verified,
                ap.score,
                ap.graded_at,
                ap.last_activity_at,
                ap.revision
           FROM activity_progress ap
           JOIN lesson_activities la ON la.id = ap.activity_id
          WHERE la.lesson_id = ?
            AND ap.activity_id = ?
            AND ${ACTIVITY_VISIBLE_CLAUSE}
            AND ap.revision > ?
            ${classFilter}
          ORDER BY ap.student_id ASC`,
      )
      .all(...params) as ActivityProgressRow[];

    return rows.map(toActivityProgressView);
  }

  async getMyProgress(input: { lessonId: string }): Promise<MyProgressView> {
    const viewer = this.requireViewer();
    const lessonId = trimId(input?.lessonId);
    if (!lessonId) return { lessonId: '', progressPercent: 0, completed: false, activities: [] };

    this.assertLessonVisible(viewer, lessonId);

    const studentId = studentIdFromViewer(viewer);
    // 教师/管理员没有「本人进度」语义：给零值骨架而不是 403，
    // 免得插件在教师页面上因角色不同直接崩掉。
    if (!studentId) return { lessonId, progressPercent: 0, completed: false, activities: [] };

    const lessonRow = this.db
      .prepare('SELECT progress_percent, completed FROM student_lesson_progress WHERE lesson_id = ? AND student_id = ?')
      .get(lessonId, studentId) as { progress_percent: number | null; completed: number | null } | undefined;

    const activityRows = this.db
      .prepare(
        `SELECT la.id AS activity_id,
                ap.status,
                ap.progress_percent,
                ap.verified,
                ap.score
           FROM lesson_activities la
           LEFT JOIN activity_progress ap
             ON ap.activity_id = la.id AND ap.student_id = ?
          WHERE la.lesson_id = ?
            AND ${ACTIVITY_VISIBLE_CLAUSE}
          ORDER BY la.order_index ASC, la.id ASC`,
      )
      .all(studentId, lessonId, Date.now()) as MyActivityRow[];

    return {
      lessonId,
      progressPercent: Number(lessonRow?.progress_percent) || 0,
      completed: Boolean(lessonRow?.completed),
      activities: activityRows.map((row) => ({
        activityId: `xuean:${row.activity_id}`,
        status: row.status ?? 'not_started',
        progressPercent: Number(row.progress_percent) || 0,
        verified: Boolean(row.verified),
        score: row.score === null || row.score === undefined ? null : Number(row.score),
      })),
    };
  }

  /**
   * attempt 粒度聚合（逐生一行）。
   *
   * **权威来源是 `learning_surface_attempts`**：与提交链路同口径（Surface 为单一真源，
   * 课件自动提交默认关闭）。已用 `courseware_attempt_id` 关联到 Surface 的课件作答
   * 不重复计数，只作为 legacy 残留出现（未接 Surface 的旧课件 / 迁移 085 之前的历史数据）。
   *
   * 不返回逐次记录与 `state_json`——逐次必然带作答正文，与「只读、最小面」冲突。
   */
  async listLessonAttempts(input: { lessonId: string; classId?: string | null }): Promise<AttemptProgressView[]> {
    const viewer = this.requireStaff();
    const lessonId = trimId(input?.lessonId);
    if (!lessonId) return [];
    const classId = trimId(input?.classId);

    if (classId) this.assertClassOwned(viewer, classId);
    this.assertLessonVisible(viewer, lessonId);

    const merged = new Map<string, AttemptProgressView>();
    const ensure = (studentId: string): AttemptProgressView => {
      const existing = merged.get(studentId);
      if (existing) return existing;
      const view: AttemptProgressView = {
        lessonId,
        studentId,
        coursewareAttempts: 0,
        surfaceAttempts: 0,
        totalAttempts: 0,
        latestSource: null,
        latestAttemptId: null,
        latestStatus: null,
        latestScore: null,
        latestMaxScore: null,
        latestAt: null,
        bestScore: null,
      };
      merged.set(studentId, view);
      return view;
    };

    // ── 权威来源：`learning_surface_attempts` ──
    //
    // !94 起 Surface attempt 是成绩与作答的单一真源，!96 起课件自动提交默认关闭；
    // 「一次作答」可能同时留下 `courseware_attempt` 与 `learning_surface_attempts` 两行
    // （迁移 085 用 `courseware_attempt_id` 显式关联）。若两表各算一遍，次数会翻倍、
    // 最新一次还会被课件侧的 finished_at 顶掉 Surface 的权威时刻。
    //
    // 因此口径是：**已关联 Surface 的课件作答归 Surface**，课件侧只统计
    // 「没有对应 Surface 作答」的 legacy 残留（历史数据 / 未接 Surface 的旧课件），
    // 与 `auto-record-score.ts` 的 `loadSurfaceScoreOverride` 同向（有 Surface 用它，没有才回退）。
    const surfaceLinked = this.hasColumn('learning_surface_attempts', 'courseware_attempt_id');
    const surfaceScoreExpr = this.hasColumn('learning_surface_attempts', 'auto_score')
      ? 'COALESCE(score, auto_score)'
      : 'score';

    // 课件侧：`courseware_attempt` 没有 lesson_id，课节↔课件只能靠元素 / 学案块里的 uuid 反查。
    const coursewareUuids = this.resolveLessonCoursewareUuids(lessonId);
    if (coursewareUuids.length > 0) {
      const placeholders = coursewareUuids.map(() => '?').join(',');
      // 旧库没有关联列时无法去重：退回「两表各算一次」（宁可多算也不静默丢数据）。
      const legacyOnlyClause = surfaceLinked
        ? 'AND NOT EXISTS (SELECT 1 FROM learning_surface_attempts s WHERE s.courseware_attempt_id = a.id AND s.is_preview = 0)'
        : '';
      const where = `cw.uuid IN (${placeholders}) AND a.student_id NOT IN ${COURSEWARE_SENTINEL_STUDENTS} ${legacyOnlyClause}`;
      const aggRows = this.db
        .prepare(
          `SELECT a.student_id,
                  COUNT(DISTINCT a.id) AS attempts,
                  MAX(r.score) AS best_score
             FROM courseware_attempt a
             JOIN courseware cw ON cw.id = a.courseware_id
             LEFT JOIN submission_result r ON r.attempt_id = a.id
            WHERE ${where}
            GROUP BY a.student_id`,
        )
        .all(...coursewareUuids) as AttemptAggRow[];
      for (const row of aggRows) {
        const view = ensure(row.student_id);
        view.coursewareAttempts = Number(row.attempts) || 0;
        view.bestScore = maxScore(view.bestScore, row.best_score);
      }

      const latestRows = this.db
        .prepare(
          `WITH ranked AS (
             SELECT a.student_id,
                    a.id AS attempt_id,
                    a.status,
                    COALESCE(a.finished_at, a.started_at) AS ts,
                    ROW_NUMBER() OVER (
                      PARTITION BY a.student_id
                      ORDER BY COALESCE(a.finished_at, a.started_at) DESC, a.id DESC
                    ) AS rn
               FROM courseware_attempt a
               JOIN courseware cw ON cw.id = a.courseware_id
              WHERE ${where}
           )
           SELECT student_id, attempt_id, status, NULL AS score, NULL AS max_score, ts
             FROM ranked WHERE rn = 1`,
        )
        .all(...coursewareUuids) as LatestAttemptRow[];
      for (const row of latestRows) mergeLatestAttempt(ensure(row.student_id), 'courseware', row);
    }

    // Surface 侧：`learning_surface_attempts.lesson_id` 是直接列，预览必须显式排除。
    try {
      const aggRows = this.db
        .prepare(
          `SELECT student_id, COUNT(*) AS attempts, MAX(${surfaceScoreExpr}) AS best_score
             FROM learning_surface_attempts
            WHERE lesson_id = ? AND is_preview = 0
            GROUP BY student_id`,
        )
        .all(lessonId) as AttemptAggRow[];
      for (const row of aggRows) {
        const view = ensure(row.student_id);
        view.surfaceAttempts = Number(row.attempts) || 0;
        view.bestScore = maxScore(view.bestScore, row.best_score);
      }

      const latestRows = this.db
        .prepare(
          `WITH ranked AS (
             SELECT student_id, id AS attempt_id, status, ${surfaceScoreExpr} AS score, max_score,
                    COALESCE(submitted_at, updated_at, created_at) AS ts,
                    ROW_NUMBER() OVER (
                      PARTITION BY student_id
                      ORDER BY COALESCE(submitted_at, updated_at, created_at) DESC, id DESC
                    ) AS rn
               FROM learning_surface_attempts
              WHERE lesson_id = ? AND is_preview = 0
           )
           SELECT student_id, attempt_id, status, score, max_score, ts
             FROM ranked WHERE rn = 1`,
        )
        .all(lessonId) as LatestAttemptRow[];
      // Surface 是权威：与 legacy 课件 attempt 时刻相同时以它为准（后写覆盖）。
      for (const row of latestRows) mergeLatestAttempt(ensure(row.student_id), 'learning_surface', row);
    } catch {
      // 迁移尚未执行的库没有该表：只给课件侧聚合，不整体失败
    }

    let allowed: Set<string> | null = null;
    if (classId) {
      const rows = this.db.prepare('SELECT student_id FROM class_students WHERE class_id = ?').all(classId) as Array<{
        student_id: string;
      }>;
      allowed = new Set(rows.map((row) => row.student_id));
    }

    return [...merged.values()]
      .filter((view) => !allowed || allowed.has(view.studentId))
      .map((view) => ({ ...view, totalAttempts: view.coursewareAttempts + view.surfaceAttempts }))
      .sort((a, b) => a.studentId.localeCompare(b.studentId));
  }

  /**
   * 收集课节真实关联的课件 UUID：Surface 引用、旧 `html-applet` 元素、学案首页块。
   *
   * 与 `server/utils/auto-record-score.ts` 的 `collectLessonCoursewareUuids` 同口径，
   * 但内核层不能反向依赖 `server/`（分层审计不允许），因此在这里独立实现一份；
   * 两处若调整关联口径需同步修改。
   */
  private resolveLessonCoursewareUuids(lessonId: string): string[] {
    const uuids = new Set<string>();
    const add = (value: unknown) => {
      if (typeof value === 'string' && value.trim()) uuids.add(value.trim());
    };

    try {
      const rows = this.db
        .prepare('SELECT content_ref_json FROM learning_surfaces WHERE lesson_id = ? AND deleted_at IS NULL')
        .all(lessonId) as Array<{ content_ref_json: string | null }>;
      for (const row of rows) {
        const ref = parseSurfaceCoursewareRef(row.content_ref_json);
        if (ref) add(ref);
      }
    } catch {
      // 表或列缺失（旧库）时降级到元素路径
    }

    try {
      const rows = this.db
        .prepare("SELECT data FROM whiteboard_elements WHERE lesson_id = ? AND type = 'html-applet'")
        .all(lessonId) as Array<{ data: string | null }>;
      for (const row of rows) {
        const parsed = safeParseObject(row.data);
        add(parsed?.coursewareUuid ?? parsed?.uuid);
      }
    } catch {
      // 忽略损坏的旧元素
    }

    try {
      const rows = this.db
        .prepare('SELECT content_json FROM lesson_activity_blocks WHERE lesson_id = ?')
        .all(lessonId) as Array<{ content_json: string | null }>;
      for (const row of rows) {
        const parsed = safeParseObject(row.content_json);
        add(parsed?.coursewareUuid);
      }
    } catch {
      // 忽略损坏的学案块
    }

    return Array.from(uuids);
  }

  /**
   * 列是否存在：`learning_surface_attempts` 在旧库上可能还是 072 的形状（缺 `auto_score`）
   * 或没跑过 085（缺 `courseware_attempt_id`）。SQL 里硬写不存在的列会抛错并被外层
   * try/catch 吞掉，表现为「Surface 数据整段消失」——所以先探测再拼 SQL。
   */
  private hasColumn(table: string, column: string): boolean {
    const key = `${table}.${column}`;
    const cached = this.columnCache.get(key);
    if (cached !== undefined) return cached;
    let exists: boolean;
    try {
      const rows = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: string }>;
      exists = rows.some((row) => row?.name === column);
    } catch {
      exists = false;
    }
    this.columnCache.set(key, exists);
    return exists;
  }

  private requireViewer(): LessonViewer {
    const viewer = currentLessonViewer();
    if (!viewer) throw new ProgressReadAccessError('no_viewer');
    return viewer;
  }

  private requireStaff(): LessonViewer {
    const viewer = this.requireViewer();
    const role = normalizeViewerRole(viewer);
    if (role !== 'teacher' && role !== 'administrator') throw new ProgressReadAccessError('not_staff');
    return viewer;
  }

  private assertLessonVisible(viewer: LessonViewer, lessonId: string): void {
    if (!canSeeLesson(this.db, viewer, lessonId)) {
      throw new ProgressReadAccessError('forbidden');
    }
  }

  /** 管理员不限；教师只可传自己名下的班级（与 `assignment-submission-service` 同口径）。 */
  private assertClassOwned(viewer: LessonViewer, classId: string): void {
    if (normalizeViewerRole(viewer) === 'administrator') return;
    const userId = viewer.userId || '';
    const username = viewer.username || '';
    if (!userId && !username) throw new ProgressReadAccessError('forbidden');
    const row = this.db
      .prepare('SELECT 1 AS ok FROM classes WHERE id = ? AND (owner_user_id = ? OR owner_user_id = ?) LIMIT 1')
      .get(classId, userId, username) as { ok: number } | undefined;
    if (!row) throw new ProgressReadAccessError('forbidden');
  }
}

function toLessonProgressView(row: LessonProgressRow): LessonProgressView {
  return {
    studentId: row.student_id,
    lessonId: row.lesson_id,
    progressPercent: Number(row.progress_percent) || 0,
    completed: Boolean(row.completed),
    verified: Boolean(row.verified),
    verifiedProgressPercent:
      row.verified_progress_percent === null || row.verified_progress_percent === undefined
        ? null
        : Number(row.verified_progress_percent),
    lastActivityAt:
      row.last_activity_at === null || row.last_activity_at === undefined ? null : Number(row.last_activity_at),
    revision: Number(row.revision) || 0,
  };
}

function toActivityProgressView(row: ActivityProgressRow): ActivityProgressView {
  return {
    activityId: `xuean:${row.activity_id}`,
    lessonId: row.lesson_id,
    studentId: row.student_id,
    status: row.status ?? 'not_started',
    progressPercent: Number(row.progress_percent) || 0,
    verified: Boolean(row.verified),
    score: row.score === null || row.score === undefined ? null : Number(row.score),
    gradedAt: row.graded_at === null || row.graded_at === undefined ? null : Number(row.graded_at),
    lastActivityAt:
      row.last_activity_at === null || row.last_activity_at === undefined ? null : Number(row.last_activity_at),
    revision: Number(row.revision) || 0,
  };
}

function trimId(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** 取两者中较大的分数；`null` 表示「还没评分」，不与 0 混淆。 */
function maxScore(current: number | null, incoming: number | null | undefined): number | null {
  if (incoming === null || incoming === undefined) return current;
  const num = Number(incoming);
  if (!Number.isFinite(num)) return current;
  return current === null ? num : Math.max(current, num);
}

/** 跨两张 attempt 表取「最新一次」：时刻更晚才覆盖，相同时后写（Surface）优先。 */
function mergeLatestAttempt(
  view: AttemptProgressView,
  source: 'courseware' | 'learning_surface',
  row: LatestAttemptRow,
): void {
  const ts = Number(row.ts) || 0;
  if (view.latestAt !== null && view.latestAt > ts) return;
  view.latestSource = source;
  view.latestAttemptId = row.attempt_id;
  view.latestStatus = row.status ?? null;
  view.latestScore = row.score === null || row.score === undefined ? null : Number(row.score);
  view.latestMaxScore = row.max_score === null || row.max_score === undefined ? null : Number(row.max_score);
  view.latestAt = ts > 0 ? ts : null;
}

/** `learning_surfaces.content_ref_json` 里的课件引用：`{ rendererId: 'html_courseware', source: { kind, id } }`。 */
function parseSurfaceCoursewareRef(contentRefJson: string | null): string | null {
  const parsed = safeParseObject(contentRefJson) as {
    rendererId?: string;
    source?: { kind?: string; id?: string };
  } | null;
  if (!parsed) return null;
  if (parsed.rendererId !== 'html_courseware') return null;
  if (parsed.source?.kind !== 'courseware') return null;
  return typeof parsed.source.id === 'string' && parsed.source.id ? parsed.source.id : null;
}

/** 旧数据里 `data` / `content_json` 可能是空串或非 JSON，损坏一律当空对象。 */
function safeParseObject(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** 入参允许带 `xuean:` 前缀（与视图输出同一命名空间），查库前统一剥掉。 */
function stripNamespace(activityId: string): string {
  return activityId.startsWith('xuean:') ? activityId.slice('xuean:'.length) : activityId;
}

/** 非法/缺省的 `sinceRevision` 一律按 0 处理（= 全量），避免负数把过滤条件搞反。 */
function normalizeRevision(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) && num > 0 ? num : 0;
}
