import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ProgressReadAccessError, ProgressReadService } from '../progress-read-service.js';
import { runWithLessonViewer } from '../lesson-viewer.js';

function createDb(): Database.Database {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE lessons (id TEXT PRIMARY KEY, title TEXT, timeline TEXT, creator_id TEXT);
    CREATE TABLE classes (id TEXT PRIMARY KEY, owner_user_id TEXT);
    CREATE TABLE class_students (class_id TEXT, student_id TEXT);
    CREATE TABLE schedules (id TEXT PRIMARY KEY, lesson_id TEXT, class_id TEXT);
    CREATE TABLE assignments (id TEXT PRIMARY KEY, lesson_id TEXT, class_id TEXT);
    CREATE TABLE classroom_sessions (id TEXT PRIMARY KEY, lesson_id TEXT, class_id TEXT);
    CREATE TABLE student_lesson_progress (
      student_id TEXT,
      lesson_id TEXT,
      completed INTEGER NOT NULL DEFAULT 0,
      progress_percent INTEGER NOT NULL DEFAULT 0,
      completed_segments TEXT,
      assigned_at INTEGER,
      verified INTEGER NOT NULL DEFAULT 0,
      verified_progress_percent INTEGER,
      revision INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (student_id, lesson_id)
    );
    CREATE TABLE lesson_activities (
      id TEXT PRIMARY KEY,
      lesson_id TEXT NOT NULL,
      order_index INTEGER NOT NULL DEFAULT 0,
      title TEXT NOT NULL,
      visible INTEGER NOT NULL DEFAULT 1,
      release_at INTEGER
    );
    CREATE TABLE activity_progress (
      activity_id TEXT NOT NULL,
      student_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'not_started',
      progress_percent INTEGER NOT NULL DEFAULT 0,
      verified INTEGER NOT NULL DEFAULT 0,
      score INTEGER,
      graded_at INTEGER,
      last_activity_at INTEGER,
      submission_json TEXT,
      revision INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (activity_id, student_id)
    );
    CREATE TABLE courseware (id TEXT PRIMARY KEY, uuid TEXT, name TEXT);
    CREATE TABLE courseware_attempt (
      id TEXT PRIMARY KEY,
      courseware_id TEXT NOT NULL,
      student_id TEXT NOT NULL,
      started_at INTEGER,
      finished_at INTEGER,
      status TEXT
    );
    CREATE TABLE submission_result (id TEXT PRIMARY KEY, attempt_id TEXT, score INTEGER, completion REAL);
    CREATE TABLE learning_surfaces (id TEXT PRIMARY KEY, lesson_id TEXT, content_ref_json TEXT, deleted_at INTEGER);
    CREATE TABLE learning_surface_attempts (
      id TEXT PRIMARY KEY,
      surface_id TEXT NOT NULL,
      lesson_id TEXT NOT NULL,
      student_id TEXT NOT NULL,
      attempt_no INTEGER,
      is_preview INTEGER NOT NULL DEFAULT 0,
      status TEXT,
      score INTEGER,
      max_score INTEGER,
      submitted_at INTEGER,
      updated_at INTEGER,
      created_at INTEGER,
      auto_score REAL,
      courseware_attempt_id TEXT
    );
    CREATE TABLE whiteboard_elements (id TEXT PRIMARY KEY, lesson_id TEXT, type TEXT, data TEXT);
    CREATE TABLE lesson_activity_blocks (id TEXT PRIMARY KEY, lesson_id TEXT, content_json TEXT);
  `);

  // 两个班：cls-a 归 teacher-a，cls-b 归 teacher-b；课节 les-a 同属两个班。
  db.prepare('INSERT INTO lessons (id, title, creator_id) VALUES (?, ?, ?)').run('les-a', '课节 A', 'teacher-a');
  db.prepare('INSERT INTO lessons (id, title, creator_id) VALUES (?, ?, ?)').run('les-b', '课节 B', 'teacher-b');
  db.prepare('INSERT INTO classes (id, owner_user_id) VALUES (?, ?)').run('cls-a', 'teacher-a');
  db.prepare('INSERT INTO classes (id, owner_user_id) VALUES (?, ?)').run('cls-b', 'teacher-b');
  db.prepare('INSERT INTO class_students (class_id, student_id) VALUES (?, ?)').run('cls-a', 'stu-a');
  db.prepare('INSERT INTO class_students (class_id, student_id) VALUES (?, ?)').run('cls-a', 'stu-b');
  db.prepare('INSERT INTO class_students (class_id, student_id) VALUES (?, ?)').run('cls-b', 'stu-x');
  db.prepare('INSERT INTO schedules (id, lesson_id, class_id) VALUES (?, ?, ?)').run('sch-a', 'les-a', 'cls-a');
  db.prepare('INSERT INTO schedules (id, lesson_id, class_id) VALUES (?, ?, ?)').run('sch-b', 'les-b', 'cls-b');
  db.prepare('INSERT INTO schedules (id, lesson_id, class_id) VALUES (?, ?, ?)').run('sch-a2', 'les-a', 'cls-b');

  db.prepare('INSERT INTO lesson_activities (id, lesson_id, order_index, title) VALUES (?, ?, ?, ?)').run(
    'act-1',
    'les-a',
    1,
    '活动一',
  );
  db.prepare('INSERT INTO lesson_activities (id, lesson_id, order_index, title) VALUES (?, ?, ?, ?)').run(
    'act-2',
    'les-a',
    2,
    '活动二',
  );
  db.prepare('INSERT INTO lesson_activities (id, lesson_id, order_index, title, visible) VALUES (?, ?, ?, ?, 0)').run(
    'act-hidden',
    'les-a',
    3,
    '隐藏活动',
  );
  db.prepare(
    'INSERT INTO lesson_activities (id, lesson_id, order_index, title, release_at) VALUES (?, ?, ?, ?, ?)',
  ).run('act-future', 'les-a', 4, '未发布活动', Date.now() + 60_000);

  db.prepare(
    `INSERT INTO student_lesson_progress
       (student_id, lesson_id, completed, progress_percent, verified, verified_progress_percent, revision)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run('stu-a', 'les-a', 1, 100, 1, 100, 500);
  db.prepare(
    `INSERT INTO student_lesson_progress
       (student_id, lesson_id, completed, progress_percent, verified, verified_progress_percent, revision)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run('stu-b', 'les-a', 0, 40, 0, null, 300);
  db.prepare(
    `INSERT INTO student_lesson_progress
       (student_id, lesson_id, completed, progress_percent, verified, verified_progress_percent, revision)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run('stu-x', 'les-a', 0, 10, 0, null, 400);

  db.prepare(
    `INSERT INTO activity_progress
       (activity_id, student_id, status, progress_percent, verified, score, graded_at, last_activity_at, revision)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run('act-1', 'stu-a', 'graded', 100, 1, 95, 3000, 2500, 700);
  db.prepare(
    `INSERT INTO activity_progress
       (activity_id, student_id, status, progress_percent, verified, score, graded_at, last_activity_at, revision)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run('act-1', 'stu-b', 'in_progress', 30, 0, null, null, 2000, 200);
  db.prepare(
    `INSERT INTO activity_progress
       (activity_id, student_id, status, progress_percent, verified, score, graded_at, last_activity_at, revision)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run('act-2', 'stu-a', 'submitted', 100, 0, null, null, 2600, 600);
  db.prepare(
    `INSERT INTO activity_progress
       (activity_id, student_id, status, progress_percent, verified, score, graded_at, last_activity_at, revision)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run('act-hidden', 'stu-a', 'submitted', 100, 0, null, null, 2600, 800);

  // ── attempt 关联：课节 ↔ 课件靠白板元素 / Surface 引用里的 uuid 反查 ──
  db.prepare('INSERT INTO courseware (id, uuid, name) VALUES (?, ?, ?)').run('cw-1', 'uuid-cw-1', '课件一');
  db.prepare('INSERT INTO courseware (id, uuid, name) VALUES (?, ?, ?)').run('cw-2', 'uuid-cw-2', '课件二');
  db.prepare('INSERT INTO whiteboard_elements (id, lesson_id, type, data) VALUES (?, ?, ?, ?)').run(
    'we-1',
    'les-a',
    'html-applet',
    JSON.stringify({ coursewareUuid: 'uuid-cw-1' }),
  );
  db.prepare('INSERT INTO whiteboard_elements (id, lesson_id, type, data) VALUES (?, ?, ?, ?)').run(
    'we-2',
    'les-b',
    'html-applet',
    JSON.stringify({ coursewareUuid: 'uuid-cw-2' }),
  );

  const insertAttempt = db.prepare(
    'INSERT INTO courseware_attempt (id, courseware_id, student_id, started_at, finished_at, status) VALUES (?, ?, ?, ?, ?, ?)',
  );
  insertAttempt.run('ca-1', 'cw-1', 'stu-a', 1000, 2000, 'completed');
  insertAttempt.run('ca-2', 'cw-1', 'stu-a', 3000, 5000, 'completed');
  // 教师预览 / 游客试玩是哨兵身份，不参与学生统计
  insertAttempt.run('ca-3', 'cw-1', 'teacher', 3500, 3600, 'completed');
  insertAttempt.run('ca-4', 'cw-1', 'stu-b', 4000, null, 'started');
  // 别的课节的课件作答，不得串到 les-a
  insertAttempt.run('ca-5', 'cw-2', 'stu-x', 4100, 4200, 'completed');
  db.prepare('INSERT INTO submission_result (id, attempt_id, score, completion) VALUES (?, ?, ?, ?)').run(
    'sr-1',
    'ca-1',
    70,
    1,
  );
  db.prepare('INSERT INTO submission_result (id, attempt_id, score, completion) VALUES (?, ?, ?, ?)').run(
    'sr-2',
    'ca-2',
    88,
    1,
  );

  const insertSurfaceAttempt = db.prepare(
    `INSERT INTO learning_surface_attempts
       (id, surface_id, lesson_id, student_id, attempt_no, is_preview, status, score, max_score, submitted_at, updated_at, created_at, courseware_attempt_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  // 与 ca-2 是「同一次作答」：迁移 085 用 courseware_attempt_id 显式关联。
  // 关联后它归 Surface，不能再被课件侧算一遍（否则次数翻倍、且 ca-2 的 finished_at=5000
  // 会把 Surface 的权威时刻 4500 顶掉）。
  insertSurfaceAttempt.run('sa-1', 'surf-1', 'les-a', 'stu-a', 1, 0, 'graded', 60, 100, 4500, 4500, 4400, 'ca-2');
  // 教师预览：必须被显式排除（否则会顶掉最新一次并虚增次数）
  insertSurfaceAttempt.run('sa-2', 'surf-1', 'les-a', 'stu-a', 2, 1, 'graded', 100, 100, 9000, 9000, 8900, null);
  insertSurfaceAttempt.run('sa-3', 'surf-1', 'les-a', 'stu-x', 1, 0, 'submitted', 30, 100, 6000, 6000, 5900, null);
  return db;
}

const STUDENT_A = { userId: 'stu-a', studentId: 'stu-a', role: 'student' };
const TEACHER_A = { userId: 'teacher-a', username: 'teacher-a', role: 'teacher' };
const ADMIN = { userId: 'admin-1', role: 'administrator' };

describe('ProgressReadService', () => {
  let db: Database.Database;
  let service: ProgressReadService;

  beforeEach(() => {
    db = createDb();
    service = new ProgressReadService(db);
  });

  afterEach(() => db.close());

  it('学生调用 list* 一律 403，不返回空数组（避免被当作探测手段）', async () => {
    await expect(
      runWithLessonViewer(STUDENT_A, () => service.listLessonProgress({ lessonId: 'les-a' })),
    ).rejects.toMatchObject({ code: 'PROGRESS_READ_FORBIDDEN', reason: 'not_staff' });
    await expect(
      runWithLessonViewer(STUDENT_A, () => service.listActivityProgress({ lessonId: 'les-a', activityId: 'act-1' })),
    ).rejects.toMatchObject({ code: 'PROGRESS_READ_FORBIDDEN', reason: 'not_staff' });
  });

  it('没有登录用户时拒绝', async () => {
    await expect(service.listLessonProgress({ lessonId: 'les-a' })).rejects.toMatchObject({ reason: 'no_viewer' });
    await expect(service.getMyProgress({ lessonId: 'les-a' })).rejects.toMatchObject({ reason: 'no_viewer' });
  });

  it('教师读取课节逐生进度，lastActivityAt 由活动行派生（排除隐藏活动）', async () => {
    const rows = await runWithLessonViewer(TEACHER_A, () => service.listLessonProgress({ lessonId: 'les-a' }));
    expect(rows.map((row) => row.studentId)).toEqual(['stu-a', 'stu-b', 'stu-x']);
    expect(rows[0]).toMatchObject({
      studentId: 'stu-a',
      lessonId: 'les-a',
      progressPercent: 100,
      completed: true,
      verified: true,
      verifiedProgressPercent: 100,
      lastActivityAt: 2600,
      revision: 500,
    });
    expect(rows[1]).toMatchObject({ studentId: 'stu-b', verifiedProgressPercent: null, lastActivityAt: 2000 });
  });

  it('classId 把结果收窄到该班学生', async () => {
    const rows = await runWithLessonViewer(TEACHER_A, () =>
      service.listLessonProgress({ lessonId: 'les-a', classId: 'cls-a' }),
    );
    expect(rows.map((row) => row.studentId)).toEqual(['stu-a', 'stu-b']);
  });

  it('教师传别班 classId 被拒（同课节被多个班共用时不得越权）', async () => {
    await expect(
      runWithLessonViewer(TEACHER_A, () => service.listLessonProgress({ lessonId: 'les-a', classId: 'cls-b' })),
    ).rejects.toMatchObject({ reason: 'forbidden' });
  });

  it('sinceRevision 只返回该版本之后变化的行', async () => {
    const rows = await runWithLessonViewer(TEACHER_A, () =>
      service.listLessonProgress({ lessonId: 'les-a', sinceRevision: 350 }),
    );
    expect(rows.map((row) => row.studentId)).toEqual(['stu-a', 'stu-x']);
    expect(rows[0].revision).toBe(500);
  });

  it('看不到的课节直接 403', async () => {
    await expect(
      runWithLessonViewer(TEACHER_A, () => service.listLessonProgress({ lessonId: 'les-b' })),
    ).rejects.toBeInstanceOf(ProgressReadAccessError);
  });

  it('管理员不受班级归属限制', async () => {
    const rows = await runWithLessonViewer(ADMIN, () =>
      service.listLessonProgress({ lessonId: 'les-a', classId: 'cls-b' }),
    );
    expect(rows.map((row) => row.studentId)).toEqual(['stu-x']);
  });

  it('活动级明细带 xuean: 命名空间，入参带前缀也能查', async () => {
    const rows = await runWithLessonViewer(TEACHER_A, () =>
      service.listActivityProgress({ lessonId: 'les-a', activityId: 'xuean:act-1' }),
    );
    expect(rows.map((row) => `${row.activityId}:${row.studentId}`)).toEqual(['xuean:act-1:stu-a', 'xuean:act-1:stu-b']);
    expect(rows[0]).toMatchObject({
      status: 'graded',
      progressPercent: 100,
      verified: true,
      score: 95,
      gradedAt: 3000,
      lastActivityAt: 2500,
      revision: 700,
    });
  });

  it('隐藏与未发布活动不出现在活动级明细里', async () => {
    const hidden = await runWithLessonViewer(TEACHER_A, () =>
      service.listActivityProgress({ lessonId: 'les-a', activityId: 'act-hidden' }),
    );
    expect(hidden).toEqual([]);
    const future = await runWithLessonViewer(TEACHER_A, () =>
      service.listActivityProgress({ lessonId: 'les-a', activityId: 'act-future' }),
    );
    expect(future).toEqual([]);
  });

  it('活动级明细同样支持 classId 与 sinceRevision', async () => {
    const byClass = await runWithLessonViewer(TEACHER_A, () =>
      service.listActivityProgress({ lessonId: 'les-a', activityId: 'act-1', classId: 'cls-a' }),
    );
    expect(byClass.map((row) => row.studentId)).toEqual(['stu-a', 'stu-b']);

    const byRevision = await runWithLessonViewer(TEACHER_A, () =>
      service.listActivityProgress({ lessonId: 'les-a', activityId: 'act-1', sinceRevision: 500 }),
    );
    expect(byRevision.map((row) => row.studentId)).toEqual(['stu-a']);
  });

  it('getMyProgress 返回学生本人进度与全部可见活动', async () => {
    const view = await runWithLessonViewer(STUDENT_A, () => service.getMyProgress({ lessonId: 'les-a' }));
    expect(view).toMatchObject({ lessonId: 'les-a', progressPercent: 100, completed: true });
    expect(view.activities.map((item) => `${item.activityId}:${item.status}`)).toEqual([
      'xuean:act-1:graded',
      'xuean:act-2:submitted',
    ]);
    expect(view.activities[0]).toMatchObject({ progressPercent: 100, verified: true, score: 95 });
  });

  it('getMyProgress 对没有进度的活动给出 not_started 骨架', async () => {
    const view = await runWithLessonViewer(STUDENT_A, () => service.getMyProgress({ lessonId: 'les-a' }));
    db.prepare('DELETE FROM activity_progress WHERE activity_id = ? AND student_id = ?').run('act-2', 'stu-a');
    const after = await runWithLessonViewer(STUDENT_A, () => service.getMyProgress({ lessonId: 'les-a' }));
    expect(after.activities[1]).toMatchObject({ activityId: 'xuean:act-2', status: 'not_started', progressPercent: 0 });
    expect(view.activities).toHaveLength(2);
  });

  it('getMyProgress 对教师返回零值骨架（不 403）', async () => {
    const view = await runWithLessonViewer(TEACHER_A, () => service.getMyProgress({ lessonId: 'les-a' }));
    expect(view).toEqual({ lessonId: 'les-a', progressPercent: 0, completed: false, activities: [] });
  });

  it('getMyProgress 对看不到的课节拒绝', async () => {
    await expect(
      runWithLessonViewer(STUDENT_A, () => service.getMyProgress({ lessonId: 'les-b' })),
    ).rejects.toMatchObject({ reason: 'forbidden' });
  });

  describe('listLessonAttempts（P5 attempt 聚合）', () => {
    it('逐生给出次数、最高分与最新一次，且显式排除教师预览', async () => {
      const rows = await runWithLessonViewer(TEACHER_A, () => service.listLessonAttempts({ lessonId: 'les-a' }));
      expect(rows.map((row) => row.studentId)).toEqual(['stu-a', 'stu-b', 'stu-x']);

      const stuA = rows[0];
      // sa-1 与 ca-2 是同一次作答（courseware_attempt_id 关联）：只计一次，归 Surface。
      // 预览 sa-2（9000）不应出现在任何计数或最新一次里。
      expect(stuA).toMatchObject({
        lessonId: 'les-a',
        coursewareAttempts: 1, // 只剩未关联的 legacy ca-1
        surfaceAttempts: 1, // 权威计数
        totalAttempts: 2,
        bestScore: 70, // legacy ca-1 的 70 与 sa-1 的 60 取大
        latestSource: 'learning_surface',
        latestAttemptId: 'sa-1',
        latestStatus: 'graded',
        latestScore: 60,
        latestMaxScore: 100,
        latestAt: 4500,
      });

      const stuB = rows[1];
      expect(stuB).toMatchObject({
        coursewareAttempts: 1,
        surfaceAttempts: 0,
        totalAttempts: 1,
        bestScore: null,
        latestSource: 'courseware',
        latestAttemptId: 'ca-4',
        latestStatus: 'started',
        latestAt: 4000,
      });

      const stuX = rows[2];
      // 只算 Surface 侧：ca-5 属于别的课节
      expect(stuX).toMatchObject({
        coursewareAttempts: 0,
        surfaceAttempts: 1,
        totalAttempts: 1,
        bestScore: 30,
        latestSource: 'learning_surface',
        latestAttemptId: 'sa-3',
        latestScore: 30,
        latestMaxScore: 100,
        latestAt: 6000,
      });
    });

    it('关联的课件作答不再参与「最新一次」竞选（课件侧时刻更晚也不行）', async () => {
      // 夹具里 ca-2 的 finished_at=5000，比 sa-1 的 4500 更晚；若不去重，
      // 最新一次会被课件侧顶掉，插件就拿不到 Surface 的权威状态与分数。
      const [stuA] = await runWithLessonViewer(TEACHER_A, () => service.listLessonAttempts({ lessonId: 'les-a' }));
      expect(stuA.latestAttemptId).toBe('sa-1');
      expect(stuA.latestAt).toBe(4500);

      // 删掉关联（模拟迁移 085 之前的历史数据）后，ca-2 退回 legacy，重新参与计数
      db.prepare('UPDATE learning_surface_attempts SET courseware_attempt_id = NULL WHERE id = ?').run('sa-1');
      const [after] = await runWithLessonViewer(TEACHER_A, () => service.listLessonAttempts({ lessonId: 'les-a' }));
      expect(after).toMatchObject({
        coursewareAttempts: 2,
        surfaceAttempts: 1,
        totalAttempts: 3,
        latestSource: 'courseware',
        latestAttemptId: 'ca-2',
        latestAt: 5000,
      });
    });

    it('Surface 只有 auto_score 时取 auto_score（与成绩链路口径一致）', async () => {
      db.prepare(
        `INSERT INTO learning_surface_attempts
           (id, surface_id, lesson_id, student_id, attempt_no, is_preview, status, score, auto_score, max_score, submitted_at, updated_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run('sa-4', 'surf-1', 'les-a', 'stu-b', 1, 0, 'submitted', null, 75, 100, 7000, 7000, 6900);

      const rows = await runWithLessonViewer(TEACHER_A, () => service.listLessonAttempts({ lessonId: 'les-a' }));
      const stuB = rows.find((row) => row.studentId === 'stu-b');
      expect(stuB).toMatchObject({
        coursewareAttempts: 1,
        surfaceAttempts: 1,
        totalAttempts: 2,
        bestScore: 75,
        latestSource: 'learning_surface',
        latestAttemptId: 'sa-4',
        latestScore: 75,
        latestAt: 7000,
      });
    });

    it('旧库缺 courseware_attempt_id 列时退回「两表各算一次」而不整段丢 Surface 数据', async () => {
      db.exec('ALTER TABLE learning_surface_attempts DROP COLUMN courseware_attempt_id');
      const legacyService = new ProgressReadService(db);

      const [stuA] = await runWithLessonViewer(TEACHER_A, () =>
        legacyService.listLessonAttempts({ lessonId: 'les-a' }),
      );
      // 无法判定关联关系：宁可多算也不静默丢数据（已在契约里写明）
      expect(stuA).toMatchObject({ coursewareAttempts: 2, surfaceAttempts: 1, totalAttempts: 3 });
    });

    it('classId 收窄到该班学生，越权传别班 classId 被拒', async () => {
      const rows = await runWithLessonViewer(TEACHER_A, () =>
        service.listLessonAttempts({ lessonId: 'les-a', classId: 'cls-a' }),
      );
      expect(rows.map((row) => row.studentId)).toEqual(['stu-a', 'stu-b']);

      await expect(
        runWithLessonViewer(TEACHER_A, () => service.listLessonAttempts({ lessonId: 'les-a', classId: 'cls-b' })),
      ).rejects.toMatchObject({ reason: 'forbidden' });
    });

    it('学生调用 403，看不到的课节也 403', async () => {
      await expect(
        runWithLessonViewer(STUDENT_A, () => service.listLessonAttempts({ lessonId: 'les-a' })),
      ).rejects.toMatchObject({ code: 'PROGRESS_READ_FORBIDDEN', reason: 'not_staff' });

      await expect(
        runWithLessonViewer(TEACHER_A, () => service.listLessonAttempts({ lessonId: 'les-b' })),
      ).rejects.toMatchObject({ reason: 'forbidden' });
    });

    it('课节没有任何 attempt 时返回空数组（不伪造零值行）', async () => {
      const rows = await runWithLessonViewer(ADMIN, () => service.listLessonAttempts({ lessonId: 'les-b' }));
      // les-b 只有 stu-x 的 ca-5 一次课件作答（同一 uuid 反查命中）
      expect(rows.map((row) => `${row.studentId}:${row.totalAttempts}`)).toEqual(['stu-x:1']);
      db.prepare('DELETE FROM whiteboard_elements WHERE lesson_id = ?').run('les-b');
      const after = await runWithLessonViewer(ADMIN, () => service.listLessonAttempts({ lessonId: 'les-b' }));
      expect(after).toEqual([]);
    });
  });
});
