import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import fs from 'fs';
import path from 'path';
import { registerCoursewareRoutes } from '../routes/courseware.js';
import { kernelContainer } from '../../packages/core/kernel/index.js';
import { getStorageDir } from '../utils/paths.js';

/**
 * IL0P8S：导入互动课件时设置策略（方案 A）。
 *
 * 覆盖路由层的四件事：
 * 1. 教师上传带策略 → 课件行**带着策略**落地（不是事后补写）；
 * 2. 不带策略 → 沿用系统默认值（off + self），既有导入行为不变；
 * 3. 放开 https 缺 confirmEscalation → 400，且**不留下课件行**（校验发生在落盘前）；
 * 4. 确认后放开 https → 落库生效。
 */
describe('courseware upload with import policy (IL0P8S)', () => {
  let server: Server;
  let baseUrl: string;

  const teacherId = 'usr-cw-teacher-il0p8s';
  const teacherToken = 'tok-cw-teacher-il0p8s';
  const createdIds: string[] = [];
  const createdUuids: string[] = [];

  const teacherCookie = { Cookie: `edu_os_token=${teacherToken}` };

  const policyOf = (id: string) =>
    kernelContainer.db.prepare('SELECT auto_submit_policy, network_policy FROM courseware WHERE id = ?').get(id) as
      { auto_submit_policy: string | null; network_policy: string | null } | undefined;

  // 每次上传用不同内容：P3-a 的内容哈希去重会拦下同内容副本。
  let uploadSeq = 0;
  const upload = (body: Record<string, unknown>) => {
    uploadSeq += 1;
    return fetch(`${baseUrl}/api/courseware/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...teacherCookie },
      body: JSON.stringify({
        name: '导入策略课件',
        filename: `policy-demo-${uploadSeq}.html`,
        base64Data: Buffer.from(`<html><body>policy-${uploadSeq}</body></html>`).toString('base64'),
        ...body,
      }),
    });
  };

  const countRows = () =>
    kernelContainer.db.prepare("SELECT COUNT(*) AS n FROM courseware WHERE name = '导入策略课件'").get() as {
      n: number;
    };

  beforeAll(async () => {
    await kernelContainer.ready;
    const db = kernelContainer.db;
    const now = Date.now();
    db.prepare(
      'INSERT OR REPLACE INTO users (id, username, password_hash, role, name, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(teacherId, 'cw_teacher_il0p8s', 'pwd', 'teacher', '导入策略教师', now);
    db.prepare(
      'INSERT OR REPLACE INTO client_sessions (id, session_data, updated_at, expires_at) VALUES (?, ?, ?, ?)',
    ).run(
      teacherToken,
      JSON.stringify({ userId: teacherId, role: 'teacher', username: 'cw_teacher_il0p8s' }),
      now,
      now + 86_400_000,
    );

    const app = express();
    app.use(express.json());
    registerCoursewareRoutes({ app, io: { emit() {}, to: () => ({ emit() {} }) } } as never);
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    const db = kernelContainer.db;
    for (const id of createdIds) db.prepare('DELETE FROM courseware WHERE id = ?').run(id);
    for (const uuid of createdUuids) {
      db.prepare('DELETE FROM courseware WHERE uuid = ?').run(uuid);
      const dir = path.resolve(getStorageDir(), 'courseware', uuid);
      if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
    }
    db.prepare('DELETE FROM client_sessions WHERE id = ?').run(teacherToken);
    db.prepare('DELETE FROM users WHERE id = ?').run(teacherId);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('教师上传带策略时，课件行直接带着策略落地', async () => {
    const res = await upload({ policy: { autoSubmit: 'on', network: 'self' } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    createdIds.push(String(body.id));
    createdUuids.push(String(body.uuid));

    expect(policyOf(String(body.id))).toEqual({ auto_submit_policy: 'on', network_policy: 'self' });
    expect(body.policy).toEqual({ autoSubmit: 'on', network: 'self' });
  });

  it('不带策略时沿用系统默认值（自动提交 off + 仅同源）', async () => {
    const res = await upload({});
    expect(res.status).toBe(200);
    const body = await res.json();
    createdIds.push(String(body.id));
    createdUuids.push(String(body.uuid));

    // 未传策略 → 沿用收紧默认值（与既有导入行为一致）
    expect(policyOf(String(body.id))).toEqual({ auto_submit_policy: 'off', network_policy: 'self' });
  });

  it('放开 https 缺 confirmEscalation 时 400，且不留下课件行', async () => {
    const before = countRows().n;
    const res = await upload({ policy: { network: 'https' } });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('COURSEWARE_ESCALATION_CONFIRMATION_REQUIRED');

    // 校验发生在落盘前：不能留下半截课件
    expect(countRows().n).toBe(before);
  });

  it('确认后放开 https，落库生效', async () => {
    const res = await upload({ policy: { network: 'https' }, confirmEscalation: true });
    expect(res.status).toBe(200);
    const body = await res.json();
    createdIds.push(String(body.id));
    createdUuids.push(String(body.uuid));

    expect(policyOf(String(body.id))).toEqual({ auto_submit_policy: 'off', network_policy: 'https' });
  });

  it('非法策略值 400', async () => {
    const res = await upload({ policy: { autoSubmit: 'yes' } });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(String(body.error)).toMatch(/autoSubmit/);
  });
});
