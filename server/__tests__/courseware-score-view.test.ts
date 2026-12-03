import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { kernelContainer } from '../../packages/core/kernel/index.js';
import { buildCoursewareScoreView } from '../services/courseware-score-view.js';

/**
 * Issue IKYP8P 阶段 G：courseware_attempt 与 learning_surface_attempts
 * 的统一只读成绩视图。测试库不跑全部迁移，这里按查询所需最小列建表。
 */
describe('unified courseware score view (Issue IKYP8P)', () => {
  const branch = `sv-${Date.now()}`;
  const classId = `cls-${branch}`;
  const otherClassId = `cls-other-${branch}`;
  const coursewareId = `cw-${branch}`;
  const coursewareUuid = `cw-uuid-${branch}`;
  const coursewareName = '统一视图课件';
  const stuA = `stu-a-${branch}`;
  const stuB = `stu-b-${branch}`;
  const stuOut = `stu-out-${branch}`;
  const attemptA = `att-a-${branch}`;
  const attemptB = `att-b-${branch}`;
  const surfaceId = `surf-${branch}`;
  const surfaceAttemptA = `sa-a-${branch}`;
  const surfaceAttemptB = `sa-b-${branch}`;
  const linkedCoursewareId = `cw-linked-${branch}`;
  const linkedCoursewareUuid = `cw-linked-uuid-${branch}`;
  const linkedAttempt = `att-linked-${branch}`;
  const linkedSurfaceAttempt = `sa-linked-${branch}`;
  const staleUuid = `cw-stale-${branch}`;
  const autoOnlyStudent = `stu-auto-${branch}`;
  const autoOnlyAttempt = `sa-auto-${branch}`;
  const bothScoreStudent = `stu-both-${branch}`;
  const bothScoreAttempt = `sa-both-${branch}`;

  beforeAll(() => {
    const db = kernelContainer.db;
    const now = Date.now();
    db.prepare(
      'INSERT OR REPLACE INTO classes (id, name, description, class_passcode, created_at) VALUES (?, ?, ?, ?, ?)',
    ).run(classId, '统一视图班', '', 'pass', now);
    db.prepare(
      'INSERT OR REPLACE INTO classes (id, name, description, class_passcode, created_at) VALUES (?, ?, ?, ?, ?)',
    ).run(otherClassId, '其他班', '', 'pass', now);
    const insertStudent = db.prepare(
      'INSERT OR REPLACE INTO students (id, student_number, name, email, created_at) VALUES (?, ?, ?, ?, ?)',
    );
    insertStudent.run(stuA, `${branch}-a`, '学生甲', 'a@test', now);
    insertStudent.run(stuB, `${branch}-b`, '学生乙', 'b@test', now);
    insertStudent.run(stuOut, `${branch}-out`, '外班学生', 'out@test', now);
    insertStudent.run(autoOnlyStudent, `${branch}-auto`, '仅自动分学生', 'auto@test', now);
    insertStudent.run(bothScoreStudent, `${branch}-both`, '双分学生', 'both@test', now);
    const enroll = db.prepare(
      'INSERT OR REPLACE INTO class_students (class_id, student_id, joined_at) VALUES (?, ?, ?)',
    );
    enroll.run(classId, stuA, now);
    enroll.run(classId, stuB, now);
    enroll.run(otherClassId, stuOut, now);
    enroll.run(classId, autoOnlyStudent, now);
    enroll.run(classId, bothScoreStudent, now);

    db.prepare(
      'INSERT OR REPLACE INTO courseware (id, uuid, name, type, entry, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(coursewareId, coursewareUuid, coursewareName, 'html', 'index.html', now);

    const insertAttempt = db.prepare(
      'INSERT OR REPLACE INTO courseware_attempt (id, courseware_id, student_id, started_at, status) VALUES (?, ?, ?, ?, ?)',
    );
    insertAttempt.run(attemptA, coursewareId, stuA, now, 'completed');
    insertAttempt.run(attemptB, coursewareId, stuB, now, 'completed');
    db.prepare(
      'INSERT OR REPLACE INTO submission_result (id, attempt_id, score, comment, completion, extra_json) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(`res-a-${branch}`, attemptA, 70, '', 1, '{}');
    db.prepare(
      'INSERT OR REPLACE INTO submission_result (id, attempt_id, score, comment, completion, extra_json) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(`res-b-${branch}`, attemptB, 60, '', 1, '{}');

    // 测试库未跑迁移 072，按查询所需列建最小表
    db.exec(`CREATE TABLE IF NOT EXISTS learning_surfaces (
      id TEXT PRIMARY KEY,
      lesson_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      content_ref_json TEXT NOT NULL,
      deleted_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`);
    db.exec(`CREATE TABLE IF NOT EXISTS learning_surface_attempts (
      id TEXT PRIMARY KEY,
      lesson_id TEXT NOT NULL,
      surface_id TEXT NOT NULL,
      student_id TEXT NOT NULL,
      attempt_no INTEGER NOT NULL,
      renderer_id TEXT NOT NULL,
      status TEXT NOT NULL,
      auto_score REAL,
      score REAL,
      max_score REAL,
      completion REAL,
      state_json TEXT,
      courseware_attempt_id TEXT,
      is_preview INTEGER NOT NULL DEFAULT 0,
      submitted_at INTEGER,
      graded_at INTEGER,
      graded_by TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`);

    db.prepare(
      'INSERT OR REPLACE INTO learning_surfaces (id, lesson_id, kind, owner_id, content_ref_json, deleted_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      surfaceId,
      'lesson-sv',
      'whiteboard_element',
      'owner',
      JSON.stringify({ rendererId: 'html_courseware', source: { kind: 'courseware', id: coursewareUuid } }),
      null,
      now,
      now,
    );
    // 甲：Surface 90 分（历史脏 completion=50）
    db.prepare(
      `INSERT OR REPLACE INTO learning_surface_attempts
         (id, lesson_id, surface_id, student_id, attempt_no, renderer_id, status, score, max_score, completion,
          is_preview, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(surfaceAttemptA, 'lesson-sv', surfaceId, stuA, 1, 'html_courseware', 'graded', 90, 100, 50, 0, now, now + 10);
    // 乙：Surface 存在但还没分数，应保留 courseware_attempt 的 60
    db.prepare(
      `INSERT OR REPLACE INTO learning_surface_attempts
         (id, lesson_id, surface_id, student_id, attempt_no, renderer_id, status, score, max_score, completion,
          is_preview, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      surfaceAttemptB,
      'lesson-sv',
      surfaceId,
      stuB,
      1,
      'html_courseware',
      'in_progress',
      null,
      100,
      null,
      0,
      now,
      now + 20,
    );

    // Issue IL02ND：自动提交只写 auto_score（learning-surface-service.submit），
    // score 列仅由教师手动评分写入。统一视图必须采用 score ?? auto_score 口径，
    // 否则只有自动分的学生在教师端会显示无分/0 分。
    const insertAutoAttempt = db.prepare(
      `INSERT OR REPLACE INTO learning_surface_attempts
         (id, lesson_id, surface_id, student_id, attempt_no, renderer_id, status, auto_score, score, max_score,
          completion, is_preview, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    insertAutoAttempt.run(
      autoOnlyAttempt,
      'lesson-sv',
      surfaceId,
      autoOnlyStudent,
      1,
      'html_courseware',
      'submitted',
      100,
      null,
      100,
      1,
      0,
      now,
      now + 40,
    );
    insertAutoAttempt.run(
      bothScoreAttempt,
      'lesson-sv',
      surfaceId,
      bothScoreStudent,
      1,
      'html_courseware',
      'graded',
      100,
      85,
      100,
      1,
      0,
      now,
      now + 50,
    );

    // 内容引用已过期（指向 staleUuid），但显式关联到 linkedAttempt：
    // 统一视图应按 attemptId 把它归到 linkedCoursewareUuid，而不是按过期引用丢弃。
    db.prepare(
      'INSERT OR REPLACE INTO courseware (id, uuid, name, type, entry, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(linkedCoursewareId, linkedCoursewareUuid, '关联课件', 'html', 'index.html', now);
    db.prepare(
      'INSERT OR REPLACE INTO courseware_attempt (id, courseware_id, student_id, started_at, status) VALUES (?, ?, ?, ?, ?)',
      // 让它排在其他 attempt 之后：limit=2 时会被截断，用于验证补查链路
    ).run(linkedAttempt, linkedCoursewareId, stuA, now - 1000, 'completed');
    db.prepare(
      'INSERT OR REPLACE INTO learning_surfaces (id, lesson_id, kind, owner_id, content_ref_json, deleted_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      `surf-linked-${branch}`,
      'lesson-sv',
      'whiteboard_element',
      'owner-linked',
      JSON.stringify({ rendererId: 'html_courseware', source: { kind: 'courseware', id: staleUuid } }),
      null,
      now,
      now,
    );
    db.prepare(
      `INSERT OR REPLACE INTO learning_surface_attempts
         (id, lesson_id, surface_id, student_id, attempt_no, renderer_id, status, score, max_score, completion,
          courseware_attempt_id, is_preview, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      linkedSurfaceAttempt,
      'lesson-sv',
      `surf-linked-${branch}`,
      stuA,
      1,
      'html_courseware',
      'graded',
      88,
      100,
      1,
      linkedAttempt,
      0,
      now,
      now + 30,
    );
  });

  afterAll(() => {
    const db = kernelContainer.db;
    db.prepare('DELETE FROM learning_surface_attempts WHERE id IN (?, ?, ?, ?, ?)').run(
      surfaceAttemptA,
      surfaceAttemptB,
      linkedSurfaceAttempt,
      autoOnlyAttempt,
      bothScoreAttempt,
    );
    db.prepare('DELETE FROM learning_surfaces WHERE id IN (?, ?)').run(surfaceId, `surf-linked-${branch}`);
    db.prepare('DELETE FROM courseware_attempt WHERE id = ?').run(linkedAttempt);
    db.prepare('DELETE FROM courseware WHERE id IN (?, ?)').run(coursewareId, linkedCoursewareId);
    db.prepare('DELETE FROM class_students WHERE class_id IN (?, ?)').run(classId, otherClassId);
    db.prepare('DELETE FROM students WHERE id IN (?, ?, ?, ?, ?)').run(
      stuA,
      stuB,
      stuOut,
      autoOnlyStudent,
      bothScoreStudent,
    );
    db.prepare('DELETE FROM classes WHERE id IN (?, ?)').run(classId, otherClassId);
  });

  it('Surface 有分时覆盖旧链路，并归一化历史 completion', () => {
    const rows = buildCoursewareScoreView(kernelContainer.db, { classId, coursewareUuid });
    const rowA = rows.find((row) => row.studentId === stuA);
    expect(rowA).toBeDefined();
    expect(rowA?.score).toBe(90);
    expect(rowA?.completion).toBe(0.5);
    expect(rowA?.source).toBe('learning-surface');
    expect(rowA?.hasSurfaceAttempt).toBe(true);
    expect(rowA?.coursewareName).toBe(coursewareName);
  });

  it('Surface 无分时保留旧链路分数，但仍标记双写', () => {
    const rows = buildCoursewareScoreView(kernelContainer.db, { classId, coursewareUuid });
    const rowB = rows.find((row) => row.studentId === stuB);
    expect(rowB?.score).toBe(60);
    expect(rowB?.source).toBe('courseware-attempt');
    expect(rowB?.hasSurfaceAttempt).toBe(true);
  });

  it('IL02ND：只有 auto_score 时教师端也应读到自动分，不出现学生端 100 / 教师端 0', () => {
    const rows = buildCoursewareScoreView(kernelContainer.db, {
      classId,
      coursewareUuid,
      studentId: autoOnlyStudent,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].score).toBe(100);
    expect(rows[0].source).toBe('learning-surface');
    expect(rows[0].hasSurfaceAttempt).toBe(true);
  });

  it('IL02ND：教师手动 score 优先于 auto_score', () => {
    const rows = buildCoursewareScoreView(kernelContainer.db, {
      classId,
      coursewareUuid,
      studentId: bothScoreStudent,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].score).toBe(85);
    expect(rows[0].source).toBe('learning-surface');
  });

  it('显式 attemptId 关联优先于过期的 Surface 内容引用', () => {
    const rows = buildCoursewareScoreView(kernelContainer.db, {
      classId,
      coursewareUuid: linkedCoursewareUuid,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].studentId).toBe(stuA);
    expect(rows[0].score).toBe(88);
    expect(rows[0].source).toBe('learning-surface');
    expect(rows[0].hasSurfaceAttempt).toBe(true);
  });

  it('courseware_attempt 被 limit 截断时，显式关联仍按 attemptId 归到正确课件', () => {
    // limit=2 时 linkedAttempt（started_at 更早）不在 courseware_attempt 列表里；
    // 补查后 Surface 行仍应归到 linkedCoursewareUuid，而不是回退到过期引用 staleUuid。
    // 限定 studentId：避免本测试之外新增的同课件 Surface 行挤占 limit=2 配额
    const rows = buildCoursewareScoreView(kernelContainer.db, {
      classId,
      limit: 2,
      studentId: stuA,
    });
    expect(rows.some((row) => row.coursewareUuid === staleUuid)).toBe(false);
    const linked = rows.find((row) => row.coursewareUuid === linkedCoursewareUuid);
    expect(linked).toBeDefined();
    expect(linked?.studentId).toBe(stuA);
    expect(linked?.score).toBe(88);
    expect(linked?.source).toBe('learning-surface');
  });

  it('班级过滤生效：外班学生不出现', () => {
    const rows = buildCoursewareScoreView(kernelContainer.db, { classId, coursewareUuid });
    expect(rows.some((row) => row.studentId === stuOut)).toBe(false);
    expect(rows.map((row) => row.studentId).sort()).toEqual([stuA, stuB, autoOnlyStudent, bothScoreStudent].sort());
  });

  it('按 studentId 过滤', () => {
    const rows = buildCoursewareScoreView(kernelContainer.db, { classId, coursewareUuid, studentId: stuA });
    expect(rows).toHaveLength(1);
    expect(rows[0].studentId).toBe(stuA);
  });

  it('空班级返回空数组（不泄漏其他班数据）', () => {
    expect(buildCoursewareScoreView(kernelContainer.db, { classId: `empty-${branch}` })).toEqual([]);
  });
});
