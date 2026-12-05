import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { registerCoursewareRoutes } from '../routes/courseware.js';
import { kernelContainer } from '../../packages/core/kernel/index.js';

/**
 * IL0P7A：批量策略操作的 HTTP 契约。
 *
 * 覆盖路由层的三件容易漂移的事：
 * 1. 只有管理员能调（教师 403）；
 * 2. 缺失 id 的 409 必须把 `missing` 数组带回前端（sendSafeError 只透传 code/error）；
 * 3. 放开 https 缺 confirmEscalation 时 400，且一次批量只落一条审计事件。
 */
describe('courseware policy batch route (IL0P7A)', () => {
  let server: Server;
  let baseUrl: string;

  const adminId = 'usr-cw-admin-p3c';
  const adminToken = 'tok-cw-admin-p3c';
  const teacherId = 'usr-cw-teacher-p3c';
  const teacherToken = 'tok-cw-teacher-p3c';
  const cwA = 'cw-p3c-a';
  const cwB = 'cw-p3c-b';

  const policyOf = (id: string) =>
    kernelContainer.db.prepare('SELECT auto_submit_policy, network_policy FROM courseware WHERE id = ?').get(id) as {
      auto_submit_policy: string;
      network_policy: string;
    };

  const post = (body: unknown, token = adminToken) =>
    fetch(`${baseUrl}/api/courseware/policies/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `edu_os_token=${token}` },
      body: JSON.stringify(body),
    });

  beforeAll(async () => {
    await kernelContainer.ready;
    const db = kernelContainer.db;
    const now = Date.now();
    const insertUser = db.prepare(
      'INSERT OR REPLACE INTO users (id, username, password_hash, role, name, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    );
    insertUser.run(adminId, 'cw_admin_p3c', 'pwd', 'administrator', 'P3C 管理员', now);
    insertUser.run(teacherId, 'cw_teacher_p3c', 'pwd', 'teacher', 'P3C 教师', now);

    const insertSession = db.prepare(
      'INSERT OR REPLACE INTO client_sessions (id, session_data, updated_at, expires_at) VALUES (?, ?, ?, ?)',
    );
    insertSession.run(
      adminToken,
      JSON.stringify({ userId: adminId, role: 'administrator', username: 'cw_admin_p3c' }),
      now,
      now + 86_400_000,
    );
    insertSession.run(
      teacherToken,
      JSON.stringify({ userId: teacherId, role: 'teacher', username: 'cw_teacher_p3c' }),
      now,
      now + 86_400_000,
    );

    const insertCourseware = db.prepare(
      `INSERT OR REPLACE INTO courseware
         (id, uuid, name, type, entry, created_at, auto_submit_policy, network_policy)
       VALUES (?, ?, ?, 'html', 'index.html', ?, ?, ?)`,
    );
    insertCourseware.run(cwA, 'uuid-p3c-a', 'P3C 课件 A', now, 'on', 'https');
    insertCourseware.run(cwB, 'uuid-p3c-b', 'P3C 课件 B', now + 1, 'on', 'self');

    const app = express();
    app.use(express.json());
    registerCoursewareRoutes({ app, io: { emit() {}, to: () => ({ emit() {} }) } } as never);
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    kernelContainer.db.prepare('DELETE FROM courseware WHERE id IN (?, ?)').run(cwA, cwB);
    kernelContainer.db.prepare('DELETE FROM client_sessions WHERE id IN (?, ?)').run(adminToken, teacherToken);
    kernelContainer.db.prepare('DELETE FROM users WHERE id IN (?, ?)').run(adminId, teacherId);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('教师调用被拒绝', async () => {
    const res = await post({ ids: [cwA], action: 'tighten' }, teacherToken);
    expect(res.status).toBe(403);
    expect(policyOf(cwA).network_policy).toBe('https');
  });

  it('管理员批量收紧：写库并落一条审计事件', async () => {
    const res = await post({ ids: [cwA, cwB], action: 'tighten' });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      data: { updatedIds: string[]; unchangedIds: string[]; changes: Array<{ id: string }> };
    };
    expect(body.ok).toBe(true);
    expect([...body.data.updatedIds].sort()).toEqual([cwA, cwB]);
    expect(body.data.unchangedIds).toEqual([]);
    expect(policyOf(cwA)).toEqual({ auto_submit_policy: 'off', network_policy: 'self' });

    const event = kernelContainer.db
      .prepare(
        "SELECT payload FROM events WHERE type = 'courseware.policy_batch_updated' ORDER BY timestamp DESC LIMIT 1",
      )
      .get() as { payload: string } | undefined;
    expect(event).toBeTruthy();
    const payload = JSON.parse(event!.payload) as {
      action: string;
      actorId: string;
      updatedIds: string[];
      changes: Array<{ before: { network: string }; after: { network: string } }>;
    };
    expect(payload.action).toBe('tighten');
    // actorId 由中间件规范化为 `user:<id>:<role>`，这里只断言包含管理员 id。
    expect(payload.actorId).toContain(adminId);
    expect([...payload.updatedIds].sort()).toEqual([cwA, cwB]);
    expect(payload.changes[0].after.network).toBe('self');
  });

  it('缺失 id 返回 409 并带回 missing，整批不写', async () => {
    const res = await post({ ids: [cwA, 'cw-p3c-ghost'], action: 'network-https', confirmEscalation: true });
    expect(res.status).toBe(409);
    const body = (await res.json()) as { code: string; missing: string[] };
    expect(body.code).toBe('COURSEWARE_BATCH_MISSING_IDS');
    expect(body.missing).toEqual(['cw-p3c-ghost']);
    expect(policyOf(cwA).network_policy).toBe('self');
  });

  it('放开 https 缺 confirmEscalation 返回 400', async () => {
    const res = await post({ ids: [cwA], action: 'network-https' });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe('COURSEWARE_ESCALATION_CONFIRMATION_REQUIRED');
    expect(policyOf(cwA).network_policy).toBe('self');
  });

  it('确认后放开 https 生效', async () => {
    const res = await post({ ids: [cwA], action: 'network-https', confirmEscalation: true });
    expect(res.status).toBe(200);
    expect(policyOf(cwA)).toEqual({ auto_submit_policy: 'off', network_policy: 'https' });
  });
});
