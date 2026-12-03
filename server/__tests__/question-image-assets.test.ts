// @vitest-environment node
/**
 * IL01UJ：题库私有图片的授权矩阵。
 * file_assets.access_scope='question' 只允许题主、管理员、school 题目教师与
 * 被布置该题的班级学生读取；其他登录用户 403，未登录 401。
 */
import express from 'express';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { kernelContainer } from '../../packages/core/kernel/index.js';
import type { ServerContext } from '../context.js';
import { registerFilesRoutes } from '../routes/files.js';
import { linkQuestionAsset, storeQuestionImage } from '../services/question-image-service.js';
import { ensureTestSchema } from './helpers/test-schema.js';

const OWNER = 'usr_qimg_owner';
const OTHER_TEACHER = 'usr_qimg_other';
const STUDENT = 'stu_qimg_member';
const OTHER_STUDENT = 'stu_qimg_other';
const ADMIN = 'usr_qimg_admin';
const TOKENS: Record<string, string> = {
  owner: 'tok_qimg_owner',
  otherTeacher: 'tok_qimg_other',
  student: 'tok_qimg_student',
  otherStudent: 'tok_qimg_other_student',
  admin: 'tok_qimg_admin',
};

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
  'base64',
);

let server: Server;
let baseUrl = '';
let assetId = '';

beforeAll(async () => {
  ensureTestSchema();
  const db = kernelContainer.db;
  const now = Date.now();
  const sessions: Array<[string, Record<string, unknown>]> = [
    [TOKENS.owner, { userId: OWNER, role: 'teacher', username: 'qimg_owner' }],
    [TOKENS.otherTeacher, { userId: OTHER_TEACHER, role: 'teacher', username: 'qimg_other' }],
    [TOKENS.student, { userId: STUDENT, studentId: STUDENT, role: 'student', username: 'QIMG-001' }],
    [TOKENS.otherStudent, { userId: OTHER_STUDENT, studentId: OTHER_STUDENT, role: 'student', username: 'QIMG-002' }],
    [TOKENS.admin, { userId: ADMIN, role: 'administrator', username: 'qimg_admin' }],
  ];
  for (const [token, data] of sessions) {
    db.prepare('DELETE FROM client_sessions WHERE id = ?').run(token);
    db.prepare('INSERT INTO client_sessions (id, session_data, expires_at, updated_at) VALUES (?, ?, ?, ?)').run(
      token,
      JSON.stringify(data),
      now + 3_600_000,
      now,
    );
  }
  db.prepare("INSERT OR REPLACE INTO classes (id, name, created_at) VALUES ('cls_qimg', 'QIMG 班级', ?)").run(now);
  db.prepare('INSERT OR REPLACE INTO class_students (class_id, student_id, joined_at) VALUES (?, ?, ?)').run(
    'cls_qimg',
    STUDENT,
    now,
  );
  db.prepare(
    `INSERT OR REPLACE INTO assessments (id, kind, title, owner_id, settings_json, status, created_at, updated_at)
     VALUES ('asmt_qimg', 'quiz', 'QIMG 试卷', ?, '{}', 'published', ?, ?)`,
  ).run(OWNER, now, now);
  db.prepare(
    `INSERT OR REPLACE INTO assessment_assignments
       (id, assessment_id, class_id, status, score_released, created_by, created_at)
     VALUES ('asg_qimg', 'asmt_qimg', 'cls_qimg', 'open', 0, ?, ?)`,
  ).run(OWNER, now);
  db.prepare(
    `INSERT OR REPLACE INTO question_bank_items
       (id, owner_id, type, stem, config_json, tags_json, visibility, created_at, updated_at)
     VALUES ('bank_qimg', ?, 'single_choice', '带图题', '{}', '[]', 'private', ?, ?)`,
  ).run(OWNER, now, now);

  const stored = await storeQuestionImage({ buffer: PNG, originalName: 'answer.png', ownerId: OWNER });
  assetId = stored.assetId;
  linkQuestionAsset(assetId, { bankItemId: 'bank_qimg' });
  linkQuestionAsset(assetId, { assessmentId: 'asmt_qimg' });

  const app = express();
  registerFilesRoutes({ app } as Pick<ServerContext, 'app'>);
  server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server?.close(() => resolve()));
});

async function status(token: string | null): Promise<number> {
  const res = await fetch(`${baseUrl}/api/files/${assetId}`, {
    headers: token ? { cookie: `edu_os_token=${token}` } : {},
  });
  await res.arrayBuffer();
  return res.status;
}

describe('题库私有图片读取授权（Issue IL01UJ）', () => {
  it('题主与管理员可读；其他教师、未关联学生、陌生人被拒', async () => {
    expect(await status(TOKENS.owner)).toBe(200);
    expect(await status(TOKENS.admin)).toBe(200);
    expect(await status(TOKENS.otherTeacher)).toBe(403);
    expect(await status(TOKENS.otherStudent)).toBe(403);
    expect(await status(null)).toBe(401);
  });

  it('被布置了含图试卷的班级学生可读', async () => {
    expect(await status(TOKENS.student)).toBe(200);
  });

  it('题目 visibility=school 后，同实例其他教师也可读', async () => {
    const db = kernelContainer.db;
    db.prepare('UPDATE question_bank_items SET visibility = ? WHERE id = ?').run('school', 'bank_qimg');
    try {
      expect(await status(TOKENS.otherTeacher)).toBe(200);
    } finally {
      db.prepare('UPDATE question_bank_items SET visibility = ? WHERE id = ?').run('private', 'bank_qimg');
    }
  });
});
