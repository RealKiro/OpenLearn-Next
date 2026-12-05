/**
 * 课件使用情况聚合（IL0AY5 P2）。
 *
 * 回答两个治理问题：
 * 1. 这个课件被哪些课节引用、在哪些班级授过课（引用只认三类可精确解析的来源：
 *    learning_surfaces、旧 html-applet 白板元素、lesson_activity_blocks）；
 * 2. 有多少次真实学生作答、最近一次作答时间（Surface attempt 为权威，
 *    仅未关联 Surface 的 legacy courseware_attempt 才计入，避免一次作答算两遍）。
 *
 * 本模块只读、无副作用；表或列在旧库缺失时降级为空统计，不让管理页整体失败。
 */

/** 只依赖 prepare/all/get 的结构类型，兼容 better-sqlite3 与内核的 SqliteDatabase 包装。 */
export interface CoursewareUsageDb {
  prepare(sql: string): {
    all(...params: unknown[]): unknown[];
    get(...params: unknown[]): unknown;
  };
}

/** 与 progress-read-service 一致：这些是预览 / 访客占位身份，不算真实作答。 */
const SENTINEL_STUDENTS = "('guest','teacher','teacher_preview','')";

export interface CoursewareLessonRef {
  lessonId: string;
  lessonTitle: string | null;
  /** 该课节历史授课过的班级（来自 classroom_sessions，class_id 为空的会话不计）。 */
  classIds: string[];
  classNames: string[];
}

export interface CoursewareUsage {
  lessonRefs: CoursewareLessonRef[];
  /** 去重后的课节数（lessonRefs.length 的便捷字段）。 */
  lessonCount: number;
  /** 去重后的班级数（跨课节合并）。 */
  classCount: number;
  /** 真实学生作答次数（Surface + 未关联 Surface 的 legacy）。 */
  attemptCount: number;
  /** 最近一次作答时间（毫秒时间戳），无作答为 null。 */
  lastAttemptAt: number | null;
  /** 无课节引用且无作答：允许管理员二次确认后物理删除。 */
  cleanable: boolean;
}

export interface CoursewareUsageRow extends CoursewareUsage {
  coursewareId: string;
}

interface RawRef {
  lessonId: string;
}

interface AttemptAgg {
  surface_id: string;
  attempts: number | string;
  last_at: number | string | null;
}
interface LegacyAttemptAgg {
  courseware_id: string;
  attempts: number | string;
  last_at: number | string | null;
}

interface SurfaceRow {
  id: string;
  lesson_id: string;
  content_ref_json: string | null;
}

interface ElementRow {
  lesson_id: string;
  data: string | null;
}

interface BlockRow {
  lesson_id: string;
  content_json: string | null;
}

function safeParse(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function parseSurfaceUuid(contentRefJson: string | null): string | null {
  const ref = safeParse(contentRefJson) as {
    rendererId?: string;
    source?: { kind?: string; id?: string };
  } | null;
  if (ref?.rendererId !== 'html_courseware') return null;
  if (ref.source?.kind !== 'courseware') return null;
  const uuid = ref.source.id;
  return typeof uuid === 'string' && uuid.trim() ? uuid.trim() : null;
}

function tableExists(db: CoursewareUsageDb, table: string): boolean {
  try {
    return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table));
  } catch {
    return false;
  }
}

function columnExists(db: CoursewareUsageDb, table: string, column: string): boolean {
  if (!tableExists(db, table)) return false;
  try {
    return (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).some(
      (row) => row.name === column,
    );
  } catch {
    return false;
  }
}

/**
 * 一次性扫描全部引用与作答，返回 `courseware.uuid -> usage`。
 * 只在管理页加载 / 删除校验时调用，不在课件运行链路上。
 */
export function collectCoursewareUsage(db: CoursewareUsageDb): Map<string, CoursewareUsage> {
  const refsByUuid = new Map<string, Map<string, RawRef>>();
  const addRef = (uuid: unknown, lessonId: unknown) => {
    if (typeof uuid !== 'string' || !uuid.trim()) return;
    if (typeof lessonId !== 'string' || !lessonId.trim()) return;
    const key = uuid.trim();
    let lessons = refsByUuid.get(key);
    if (!lessons) {
      lessons = new Map();
      refsByUuid.set(key, lessons);
    }
    if (!lessons.has(lessonId)) lessons.set(lessonId, { lessonId });
  };

  // 1) learning_surfaces：新模型主路径。deleted_at 非空视为已移除引用。
  if (tableExists(db, 'learning_surfaces')) {
    try {
      const hasDeletedAt = columnExists(db, 'learning_surfaces', 'deleted_at');
      const rows = db
        .prepare(
          `SELECT id, lesson_id, content_ref_json FROM learning_surfaces${
            hasDeletedAt ? ' WHERE deleted_at IS NULL' : ''
          }`,
        )
        .all() as SurfaceRow[];
      for (const row of rows) addRef(parseSurfaceUuid(row.content_ref_json), row.lesson_id);
    } catch {
      // 旧库结构异常时降级到其余两类来源
    }
  }

  // 2) 旧 html-applet 元素：data.coursewareUuid / data.uuid。
  if (tableExists(db, 'whiteboard_elements')) {
    try {
      const rows = db
        .prepare("SELECT lesson_id, data FROM whiteboard_elements WHERE type = 'html-applet'")
        .all() as ElementRow[];
      for (const row of rows) {
        const data = safeParse(row.data);
        addRef(data?.coursewareUuid ?? data?.uuid, row.lesson_id);
      }
    } catch {
      // 忽略损坏数据
    }
  }

  // 3) 学案活动 / 首页块：content_json.coursewareUuid。
  if (tableExists(db, 'lesson_activity_blocks')) {
    try {
      const rows = db.prepare('SELECT lesson_id, content_json FROM lesson_activity_blocks').all() as BlockRow[];
      for (const row of rows) {
        const content = safeParse(row.content_json);
        addRef(content?.coursewareUuid, row.lesson_id);
      }
    } catch {
      // 忽略损坏数据
    }
  }

  // 课节标题与历史班级：一次性取全，避免逐课节查询。
  const lessonIds = new Set<string>();
  for (const lessons of refsByUuid.values()) {
    for (const lessonId of lessons.keys()) lessonIds.add(lessonId);
  }
  const lessonTitles = new Map<string, string | null>();
  const classesByLesson = new Map<string, Map<string, string>>();
  if (lessonIds.size > 0) {
    try {
      const lessons = db.prepare('SELECT id, title FROM lessons').all() as Array<{
        id: string;
        title: string | null;
      }>;
      for (const lesson of lessons) lessonTitles.set(lesson.id, lesson.title);
    } catch {
      // 没有 lessons 表时标题留空
    }
    if (tableExists(db, 'classroom_sessions')) {
      try {
        const rows = db
          .prepare(
            `SELECT DISTINCT s.lesson_id, s.class_id, c.name AS class_name
               FROM classroom_sessions s
               LEFT JOIN classes c ON c.id = s.class_id
              WHERE s.class_id IS NOT NULL AND s.class_id <> ''`,
          )
          .all() as Array<{ lesson_id: string; class_id: string; class_name: string | null }>;
        for (const row of rows) {
          let classes = classesByLesson.get(row.lesson_id);
          if (!classes) {
            classes = new Map();
            classesByLesson.set(row.lesson_id, classes);
          }
          classes.set(row.class_id, row.class_name ?? row.class_id);
        }
      } catch {
        // 班级历史仅用于展示，失败不影响引用与删除判定
      }
    }
  }

  // 作答：先按 surface 聚合，再映射到 uuid。预览与访客不计。
  const attemptsByUuid = new Map<string, { count: number; lastAt: number | null }>();
  const addAttempts = (uuid: string, count: number, lastAt: number | null) => {
    const current = attemptsByUuid.get(uuid) ?? { count: 0, lastAt: null };
    current.count += count;
    if (lastAt !== null && (current.lastAt === null || lastAt > current.lastAt)) current.lastAt = lastAt;
    attemptsByUuid.set(uuid, current);
  };

  if (tableExists(db, 'learning_surface_attempts') && tableExists(db, 'learning_surfaces')) {
    try {
      const hasPreview = columnExists(db, 'learning_surface_attempts', 'is_preview');
      const hasSubmittedAt = columnExists(db, 'learning_surface_attempts', 'submitted_at');
      const hasUpdatedAt = columnExists(db, 'learning_surface_attempts', 'updated_at');
      const timeExpr = hasSubmittedAt
        ? `COALESCE(submitted_at${hasUpdatedAt ? ', updated_at' : ''}, created_at)`
        : hasUpdatedAt
          ? 'COALESCE(updated_at, created_at)'
          : 'created_at';
      const rows = db
        .prepare(
          `SELECT a.surface_id, COUNT(*) AS attempts, MAX(${timeExpr}) AS last_at
             FROM learning_surface_attempts a
            WHERE 1 = 1 ${hasPreview ? 'AND a.is_preview = 0' : ''}
              AND a.student_id NOT IN ${SENTINEL_STUDENTS}
            GROUP BY a.surface_id`,
        )
        .all() as AttemptAgg[];
      const surfaceUuid = new Map<string, string>();
      const surfaces = db.prepare('SELECT id, content_ref_json FROM learning_surfaces').all() as Array<{
        id: string;
        content_ref_json: string | null;
      }>;
      for (const surface of surfaces) {
        const uuid = parseSurfaceUuid(surface.content_ref_json);
        if (uuid) surfaceUuid.set(surface.id, uuid);
      }
      for (const row of rows) {
        const uuid = surfaceUuid.get(row.surface_id);
        if (!uuid) continue;
        addAttempts(uuid, Number(row.attempts) || 0, row.last_at === null ? null : Number(row.last_at));
      }
    } catch {
      // 旧表结构缺列时跳过 Surface 统计，仅用 legacy 兜底
    }
  }

  // legacy：只统计「没有关联 Surface」的 courseware_attempt，避免一次作答重复计数。
  if (tableExists(db, 'courseware_attempt') && tableExists(db, 'courseware')) {
    try {
      const hasLink = columnExists(db, 'learning_surface_attempts', 'courseware_attempt_id');
      const hasFinishedAt = columnExists(db, 'courseware_attempt', 'finished_at');
      const hasStartedAt = columnExists(db, 'courseware_attempt', 'started_at');
      const timeExpr =
        hasFinishedAt && hasStartedAt
          ? 'COALESCE(a.finished_at, a.started_at)'
          : hasStartedAt
            ? 'a.started_at'
            : 'a.rowid';
      const rows = db
        .prepare(
          `SELECT cw.uuid AS courseware_id, COUNT(*) AS attempts, MAX(${timeExpr}) AS last_at
             FROM courseware_attempt a
             JOIN courseware cw ON cw.id = a.courseware_id
            WHERE a.student_id NOT IN ${SENTINEL_STUDENTS}
              ${
                hasLink
                  ? `AND NOT EXISTS (
                       SELECT 1 FROM learning_surface_attempts s
                        WHERE s.courseware_attempt_id = a.id AND s.is_preview = 0
                     )`
                  : ''
              }
            GROUP BY cw.uuid`,
        )
        .all() as LegacyAttemptAgg[];
      for (const row of rows) {
        addAttempts(row.courseware_id, Number(row.attempts) || 0, row.last_at === null ? null : Number(row.last_at));
      }
    } catch {
      // 忽略旧库结构差异
    }
  }

  const result = new Map<string, CoursewareUsage>();
  const uuids = new Set<string>([...refsByUuid.keys(), ...attemptsByUuid.keys()]);
  for (const uuid of uuids) {
    const lessons = [...(refsByUuid.get(uuid)?.values() ?? [])];
    const lessonRefs: CoursewareLessonRef[] = lessons.map((ref) => {
      const classes = [...(classesByLesson.get(ref.lessonId)?.values() ?? [])];
      const classIds = [...(classesByLesson.get(ref.lessonId)?.keys() ?? [])];
      return {
        lessonId: ref.lessonId,
        lessonTitle: lessonTitles.get(ref.lessonId) ?? null,
        classIds,
        classNames: classes,
      };
    });
    const classIdSet = new Set<string>();
    for (const ref of lessonRefs) for (const classId of ref.classIds) classIdSet.add(classId);
    const attempt = attemptsByUuid.get(uuid);
    const attemptCount = attempt?.count ?? 0;
    const lastAttemptAt = attempt?.lastAt ?? null;
    result.set(uuid, {
      lessonRefs,
      lessonCount: lessonRefs.length,
      classCount: classIdSet.size,
      attemptCount,
      lastAttemptAt,
      cleanable: lessonRefs.length === 0 && attemptCount === 0,
    });
  }
  return result;
}

/** 便捷方法：按 courseware 行（id + uuid）取使用情况；无记录时返回零值。 */
export function resolveCoursewareUsage(usageByUuid: Map<string, CoursewareUsage>, uuid: string): CoursewareUsage {
  return (
    usageByUuid.get(uuid) ?? {
      lessonRefs: [],
      lessonCount: 0,
      classCount: 0,
      attemptCount: 0,
      lastAttemptAt: null,
      cleanable: true,
    }
  );
}
