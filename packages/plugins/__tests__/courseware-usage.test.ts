import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { collectCoursewareUsage, resolveCoursewareUsage } from '../courseware-usage.js';

describe('collectCoursewareUsage', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = new Database(':memory:');
    db.exec(`
      CREATE TABLE courseware (id TEXT PRIMARY KEY, uuid TEXT NOT NULL, name TEXT);
      CREATE TABLE lessons (id TEXT PRIMARY KEY, title TEXT);
      CREATE TABLE classes (id TEXT PRIMARY KEY, name TEXT);
      CREATE TABLE classroom_sessions (id TEXT PRIMARY KEY, lesson_id TEXT, class_id TEXT);
      CREATE TABLE learning_surfaces (
        id TEXT PRIMARY KEY, lesson_id TEXT, content_ref_json TEXT, deleted_at INTEGER
      );
      CREATE TABLE learning_surface_attempts (
        id TEXT PRIMARY KEY, surface_id TEXT, student_id TEXT, is_preview INTEGER DEFAULT 0,
        courseware_attempt_id TEXT, submitted_at INTEGER, updated_at INTEGER, created_at INTEGER
      );
      CREATE TABLE whiteboard_elements (id TEXT PRIMARY KEY, lesson_id TEXT, type TEXT, data TEXT);
      CREATE TABLE lesson_activity_blocks (id TEXT PRIMARY KEY, lesson_id TEXT, content_json TEXT);
      CREATE TABLE courseware_attempt (
        id TEXT PRIMARY KEY, courseware_id TEXT, student_id TEXT, started_at INTEGER, finished_at INTEGER
      );
    `);
  });

  afterEach(() => db.close());

  function addCourseware(id: string, uuid: string) {
    db.prepare('INSERT INTO courseware (id, uuid, name) VALUES (?, ?, ?)').run(id, uuid, id);
  }

  it('无引用无作答时 cleanable=true，缺失 uuid 返回零值', () => {
    addCourseware('cw-1', 'uuid-1');
    const usage = collectCoursewareUsage(db);
    expect(resolveCoursewareUsage(usage, 'uuid-1')).toMatchObject({
      lessonCount: 0,
      classCount: 0,
      attemptCount: 0,
      lastAttemptAt: null,
      cleanable: true,
    });
    expect(resolveCoursewareUsage(usage, 'missing')).toMatchObject({ cleanable: true });
  });

  it('聚合三类引用、课节标题与历史班级并去重', () => {
    addCourseware('cw-1', 'uuid-1');
    db.prepare("INSERT INTO lessons (id, title) VALUES ('les-1', '第一课'), ('les-2', '第二课')").run();
    db.prepare("INSERT INTO classes (id, name) VALUES ('cls-a', '一班'), ('cls-b', '二班')").run();
    db.prepare(
      "INSERT INTO classroom_sessions (id, lesson_id, class_id) VALUES ('s1', 'les-1', 'cls-a'), ('s2', 'les-1', 'cls-a'), ('s3', 'les-1', 'cls-b'), ('s4', 'les-2', NULL)",
    ).run();
    const ref = JSON.stringify({ rendererId: 'html_courseware', source: { kind: 'courseware', id: 'uuid-1' } });
    db.prepare(
      "INSERT INTO learning_surfaces (id, lesson_id, content_ref_json, deleted_at) VALUES ('sf-1', 'les-1', ?, NULL)",
    ).run(ref);
    // 已删除的 surface 不再算引用
    db.prepare(
      "INSERT INTO learning_surfaces (id, lesson_id, content_ref_json, deleted_at) VALUES ('sf-del', 'les-2', ?, 1)",
    ).run(ref);
    // 旧白板元素 + 学案块都指向 les-2，与上面的删除 surface 合并后 les-2 仍算引用
    db.prepare(
      "INSERT INTO whiteboard_elements (id, lesson_id, type, data) VALUES ('el-1', 'les-2', 'html-applet', ?)",
    ).run(JSON.stringify({ coursewareUuid: 'uuid-1' }));
    db.prepare("INSERT INTO lesson_activity_blocks (id, lesson_id, content_json) VALUES ('blk-1', 'les-1', ?)").run(
      JSON.stringify({ coursewareUuid: 'uuid-1' }),
    );

    const usage = resolveCoursewareUsage(collectCoursewareUsage(db), 'uuid-1');
    expect(usage.lessonCount).toBe(2);
    expect(usage.classCount).toBe(2);
    expect(usage.cleanable).toBe(false);
    const lesson1 = usage.lessonRefs.find((item) => item.lessonId === 'les-1');
    expect(lesson1?.lessonTitle).toBe('第一课');
    expect(lesson1?.classNames).toEqual(['一班', '二班']);
    expect(usage.lessonRefs.find((item) => item.lessonId === 'les-2')?.classIds).toEqual([]);
  });

  it('Surface 真实作答计入并取最近时间，预览/访客不计', () => {
    addCourseware('cw-1', 'uuid-1');
    const ref = JSON.stringify({ rendererId: 'html_courseware', source: { kind: 'courseware', id: 'uuid-1' } });
    db.prepare(
      "INSERT INTO learning_surfaces (id, lesson_id, content_ref_json, deleted_at) VALUES ('sf-1', 'les-1', ?, NULL)",
    ).run(ref);
    const insert = db.prepare(
      `INSERT INTO learning_surface_attempts
         (id, surface_id, student_id, is_preview, submitted_at, updated_at, created_at)
       VALUES (?, 'sf-1', ?, ?, ?, ?, ?)`,
    );
    insert.run('a1', 'stu-1', 0, 1000, 900, 800);
    insert.run('a2', 'stu-2', 0, 2000, 1900, 1800);
    insert.run('a3', 'stu-3', 1, 3000, 3000, 3000);
    insert.run('a4', 'teacher_preview', 0, 4000, 4000, 4000);

    const usage = resolveCoursewareUsage(collectCoursewareUsage(db), 'uuid-1');
    expect(usage.attemptCount).toBe(2);
    expect(usage.lastAttemptAt).toBe(2000);
    expect(usage.cleanable).toBe(false);
  });

  it('已关联 Surface 的 legacy attempt 不重复计数，未关联的才计入', () => {
    addCourseware('cw-1', 'uuid-1');
    const ref = JSON.stringify({ rendererId: 'html_courseware', source: { kind: 'courseware', id: 'uuid-1' } });
    db.prepare(
      "INSERT INTO learning_surfaces (id, lesson_id, content_ref_json, deleted_at) VALUES ('sf-1', 'les-1', ?, NULL)",
    ).run(ref);
    db.prepare(
      `INSERT INTO learning_surface_attempts
         (id, surface_id, student_id, is_preview, courseware_attempt_id, submitted_at, created_at)
       VALUES ('sa-1', 'sf-1', 'stu-1', 0, 'ca-linked', 5000, 5000)`,
    ).run();
    db.prepare(
      `INSERT INTO courseware_attempt (id, courseware_id, student_id, started_at, finished_at)
       VALUES ('ca-linked', 'cw-1', 'stu-1', 1000, 2000), ('ca-legacy', 'cw-1', 'stu-2', 3000, 4000)`,
    ).run();

    const usage = resolveCoursewareUsage(collectCoursewareUsage(db), 'uuid-1');
    expect(usage.attemptCount).toBe(2); // Surface 1 次 + 未关联 legacy 1 次
    expect(usage.lastAttemptAt).toBe(5000);
  });

  it('旧库缺少新表/列时不抛错，按可用数据降级', () => {
    const legacy = new Database(':memory:');
    try {
      legacy.exec(`
        CREATE TABLE courseware (id TEXT PRIMARY KEY, uuid TEXT NOT NULL, name TEXT);
        CREATE TABLE courseware_attempt (
          id TEXT PRIMARY KEY, courseware_id TEXT, student_id TEXT, started_at INTEGER
        );
      `);
      legacy.prepare("INSERT INTO courseware (id, uuid, name) VALUES ('cw-old', 'uuid-old', '旧课件')").run();
      legacy
        .prepare(
          "INSERT INTO courseware_attempt (id, courseware_id, student_id, started_at) VALUES ('a1', 'cw-old', 'stu-1', 123)",
        )
        .run();
      const usage = resolveCoursewareUsage(collectCoursewareUsage(legacy), 'uuid-old');
      expect(usage.attemptCount).toBe(1);
      expect(usage.lastAttemptAt).toBe(123);
    } finally {
      legacy.close();
    }
  });
});
