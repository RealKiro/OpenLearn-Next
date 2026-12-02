import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import express from 'express';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { registerRegistrationRoutes } from '../routes/registration.js';
import { registerRosterRoutes } from '../routes/roster.js';
import { registerPluginsRoutes } from '../routes/plugins.js';
import { createRegistrationLimiter } from '../security/rate-limit.js';
import type { ServerContext } from '../context.js';
import { kernelContainer } from '../../packages/core/kernel/index.js';
import { setAuditSinkForTests, type AuditRecord } from '../../packages/core/observability/audit-log.js';

const PREFIX = 'reg_test_';

describe('教师自助注册（管理员审核制）', () => {
  let app: express.Express;
  let server: Server;
  let baseUrl: string;
  let audits: AuditRecord[] = [];
  let prevAllowTeacherRegistration: number | null | undefined;

  const adminId = 'usr-reg-admin';
  const adminToken = 'tok-reg-admin';
  const teacherId = 'usr-reg-ineffective-admin';
  const teacherToken = 'tok-reg-teacher';
  const cookie = (token: string) => ({ Cookie: `edu_os_token=${token}` });

  const validBody = (overrides: Record<string, unknown> = {}) => ({
    username: `${PREFIX}teacher_ok`,
    name: '注册测试教师',
    email: 'teacher@example.com',
    password: 'Passw0rd123',
    confirmPassword: 'Passw0rd123',
    note: '数学教研组',
    ...overrides,
  });

  const post = (path: string, body: unknown, token?: string) =>
    fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? cookie(token) : {}) },
      body: JSON.stringify(body),
    });

  const setSwitch = (enabled: boolean) => {
    kernelContainer.db
      .prepare(
        `INSERT INTO site_settings (id, allow_teacher_registration) VALUES ('global', ?)
         ON CONFLICT(id) DO UPDATE SET allow_teacher_registration = excluded.allow_teacher_registration`,
      )
      .run(enabled ? 1 : 0);
  };

  const rowOf = (username: string) =>
    kernelContainer.db
      .prepare(
        'SELECT id, status, role, password_hash, email, registration_note, must_change_password FROM users WHERE username = ?',
      )
      .get(username) as
      | {
          id: string;
          status: string;
          role: string;
          password_hash: string;
          email: string | null;
          registration_note: string | null;
          must_change_password: number;
        }
      | undefined;

  beforeAll(async () => {
    const db = kernelContainer.db;
    const now = Date.now();
    const expiresAt = now + 60 * 60 * 1000;

    const existing = db.prepare('SELECT allow_teacher_registration FROM site_settings WHERE id = ?').get('global') as
      { allow_teacher_registration?: number | null } | undefined;
    prevAllowTeacherRegistration = existing?.allow_teacher_registration;

    db.prepare(
      'INSERT OR REPLACE INTO users (id, username, password_hash, role, name, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(adminId, `${PREFIX}admin`, 'hash', 'administrator', '注册测试管理员', now);
    db.prepare(
      'INSERT OR REPLACE INTO users (id, username, password_hash, role, name, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(teacherId, `${PREFIX}teacher_session`, 'hash', 'teacher', '普通教师', now);

    const insertSession = db.prepare(
      'INSERT OR REPLACE INTO client_sessions (id, session_data, updated_at, expires_at) VALUES (?, ?, ?, ?)',
    );
    insertSession.run(
      adminToken,
      JSON.stringify({ userId: adminId, role: 'administrator', username: `${PREFIX}admin` }),
      now,
      expiresAt,
    );
    insertSession.run(
      teacherToken,
      JSON.stringify({ userId: teacherId, role: 'teacher', subRole: 'teacher', username: `${PREFIX}teacher_session` }),
      now,
      expiresAt,
    );

    setAuditSinkForTests((record) => audits.push(record));

    app = express();
    app.use(express.json());
    const noopMiddleware: express.RequestHandler = (_req, _res, next) => next();
    const stubCtx = {
      app,
      io: { emit: () => {}, on: () => {}, to: () => ({ emit: () => {} }) } as unknown as ServerContext['io'],
      loginLimiter: noopMiddleware,
      studentLookupLimiter: noopMiddleware,
      registrationLimiter: createRegistrationLimiter(1000),
      aiLimiter: noopMiddleware,
    } as unknown as ServerContext;
    registerRegistrationRoutes(stubCtx);
    registerRosterRoutes(stubCtx);
    registerPluginsRoutes(stubCtx);

    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  beforeEach(() => {
    audits = [];
    setSwitch(true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    setAuditSinkForTests(null);
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    const db = kernelContainer.db;
    try {
      db.prepare('DELETE FROM users WHERE username LIKE ?').run(`${PREFIX}%`);
      db.prepare('DELETE FROM client_sessions WHERE id IN (?, ?)').run(adminToken, teacherToken);
      setSwitch(Boolean(prevAllowTeacherRegistration));
    } catch {
      /* 清理失败不阻断测试结果 */
    }
  });

  it('站点开关默认关闭：关闭时接口 403 且提交不落库', async () => {
    setSwitch(false);
    const res = await post('/api/auth/register', validBody({ username: `${PREFIX}disabled` }));
    expect(res.status).toBe(403);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe('REGISTRATION_DISABLED');
    expect(rowOf(`${PREFIX}disabled`)).toBeUndefined();
  });

  it('字段校验逐项拒绝非法申请', async () => {
    const cases: Array<Record<string, unknown>> = [
      { username: 'ab' },
      { username: 'bad name' },
      { name: '' },
      { email: 'not-an-email' },
      { password: 'short1' },
      { password: 'abcdefgh' },
      { password: `${PREFIX}password_without_digit`, confirmPassword: `${PREFIX}password_without_digit` },
      { confirmPassword: 'AnotherPass123' },
      { note: 'x'.repeat(501) },
    ];

    for (const override of cases) {
      const res = await post('/api/auth/register', validBody(override));
      expect(res.status, JSON.stringify(override)).toBe(400);
    }
    // 密码不能与用户名相同（用户名含符合同一规则的字符串）
    const sameAsUsername = `${PREFIX}same1`;
    const sameRes = await post(
      '/api/auth/register',
      validBody({ username: sameAsUsername, password: sameAsUsername, confirmPassword: sameAsUsername }),
    );
    expect(sameRes.status).toBe(400);

    const leaked = kernelContainer.db
      .prepare('SELECT COUNT(*) AS cnt FROM users WHERE username LIKE ?')
      .get(`${PREFIX}%`) as { cnt: number };
    // 只存在 beforeAll 建的两个会话账号
    expect(leaked.cnt).toBe(2);
  });

  it('提交成功写入 pending 行（bcrypt、不强制改密），并记录审计与事件', async () => {
    const publishSpy = vi.spyOn(kernelContainer.eventBus, 'publish');
    const username = `${PREFIX}teacher_ok`;
    const res = await post('/api/auth/register', validBody({ username }));
    expect(res.status).toBe(201);

    const row = rowOf(username);
    expect(row).toBeTruthy();
    expect(row?.status).toBe('pending');
    expect(row?.role).toBe('teacher');
    expect(row?.password_hash.startsWith('$2')).toBe(true);
    expect(row?.password_hash).not.toContain('Passw0rd123');
    expect(row?.must_change_password).toBe(0);
    expect(row?.email).toBe('teacher@example.com');
    expect(row?.registration_note).toBe('数学教研组');

    expect(audits.some((a) => a.event === 'auth.registration_submitted' && a.username === username)).toBe(true);

    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(publishSpy.mock.calls.some(([event]) => event?.type === 'user.registration_requested')).toBe(true);
  });

  it('用户名重复（不分大小写）与保留名统一返回 409', async () => {
    const username = `${PREFIX}dup1`;
    expect((await post('/api/auth/register', validBody({ username }))).status).toBe(201);

    const upper = await post('/api/auth/register', validBody({ username: username.toUpperCase() }));
    expect(upper.status).toBe(409);

    const reserved = await post('/api/auth/register', validBody({ username: 'Teacher' }));
    expect(reserved.status).toBe(409);
  });

  it('邮箱可选：不传邮箱也能提交', async () => {
    const username = `${PREFIX}no_email`;
    const body = validBody({ username });
    delete (body as Record<string, unknown>).email;
    const res = await post('/api/auth/register', body);
    expect(res.status).toBe(201);
    expect(rowOf(username)?.email).toBeNull();
  });

  it('pending 账号即使密码正确也不能登录', async () => {
    const username = `${PREFIX}pending_login`;
    expect((await post('/api/auth/register', validBody({ username }))).status).toBe(201);

    const res = await post('/api/auth/login', {
      entrance: 'teacher',
      username,
      password: 'Passw0rd123',
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe('ACCOUNT_PENDING_APPROVAL');

    // 密码错误仍走通用失败，不泄露 pending 状态
    const wrong = await post('/api/auth/login', { entrance: 'teacher', username, password: 'WrongPass123' });
    expect(wrong.status).toBe(401);
  });

  it('管理员通过后账号可登录，审核人落库并记录审计', async () => {
    const username = `${PREFIX}approve_me`;
    expect((await post('/api/auth/register', validBody({ username }))).status).toBe(201);
    const id = rowOf(username)!.id;

    const listRes = await fetch(`${baseUrl}/api/admin/registrations`, { headers: cookie(adminToken) });
    expect(listRes.status).toBe(200);
    const list = (await listRes.json()) as { items: Array<{ id: string; username: string }> };
    expect(list.items.some((item) => item.id === id && item.username === username)).toBe(true);

    const approveRes = await post(`/api/admin/registrations/${id}/approve`, {}, adminToken);
    expect(approveRes.status).toBe(200);
    expect(rowOf(username)?.status).toBe('active');

    const reviewed = kernelContainer.db.prepare('SELECT reviewed_by, reviewed_at FROM users WHERE id = ?').get(id) as {
      reviewed_by: string | null;
      reviewed_at: number | null;
    };
    expect(reviewed.reviewed_by).toBe(`user:${adminId}:administrator`);
    expect(reviewed.reviewed_at).toBeTypeOf('number');
    expect(audits.some((a) => a.event === 'auth.registration_approved' && a.userId === id)).toBe(true);

    const loginRes = await post('/api/auth/login', {
      entrance: 'teacher',
      username,
      password: 'Passw0rd123',
    });
    expect(loginRes.status).toBe(200);

    // 已通过的申请不再出现在待审核列表
    const afterList = (await (
      await fetch(`${baseUrl}/api/admin/registrations`, { headers: cookie(adminToken) })
    ).json()) as {
      items: Array<{ id: string }>;
    };
    expect(afterList.items.some((item) => item.id === id)).toBe(false);
  });

  it('管理员拒绝会删除申请行并释放用户名', async () => {
    const username = `${PREFIX}reject_me`;
    expect((await post('/api/auth/register', validBody({ username }))).status).toBe(201);
    const id = rowOf(username)!.id;

    const rejectRes = await post(`/api/admin/registrations/${id}/reject`, { reason: '信息不完整' }, adminToken);
    expect(rejectRes.status).toBe(200);
    expect(rowOf(username)).toBeUndefined();
    expect(
      audits.some((a) => a.event === 'auth.registration_rejected' && a.reason === '信息不完整' && a.userId === id),
    ).toBe(true);

    // 用户名已释放，可重新申请
    const again = await post('/api/auth/register', validBody({ username }));
    expect(again.status).toBe(201);
  });

  it('非管理员不能读取或审核注册申请', async () => {
    const username = `${PREFIX}guard_me`;
    expect((await post('/api/auth/register', validBody({ username }))).status).toBe(201);
    const id = rowOf(username)!.id;

    const listRes = await fetch(`${baseUrl}/api/admin/registrations`, { headers: cookie(teacherToken) });
    expect(listRes.status).toBe(403);

    expect((await post(`/api/admin/registrations/${id}/approve`, {}, teacherToken)).status).toBe(403);
    expect((await post(`/api/admin/registrations/${id}/reject`, {}, teacherToken)).status).toBe(403);
    // 匿名请求被 401 拦截
    expect((await post(`/api/admin/registrations/${id}/approve`, {})).status).toBe(401);

    expect(rowOf(username)?.status).toBe('pending');
  });

  it('站点设置接口读写 allowTeacherRegistration 且缺省时保留原值', async () => {
    setSwitch(false);
    const defaults = (await (await fetch(`${baseUrl}/api/site-settings`)).json()) as {
      allowTeacherRegistration?: boolean;
    };
    expect(defaults.allowTeacherRegistration).toBe(false);

    const badRes = await fetch(`${baseUrl}/api/site-settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...cookie(adminToken) },
      body: JSON.stringify({ siteName: 'OpenLearn Next', allowTeacherRegistration: 'yes' }),
    });
    expect(badRes.status).toBe(400);

    const enableRes = await fetch(`${baseUrl}/api/site-settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...cookie(adminToken) },
      body: JSON.stringify({ siteName: 'OpenLearn Next', allowTeacherRegistration: true }),
    });
    expect(enableRes.status).toBe(200);
    const enabled = (await enableRes.json()) as { allowTeacherRegistration?: boolean };
    expect(enabled.allowTeacherRegistration).toBe(true);

    const omitRes = await fetch(`${baseUrl}/api/site-settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...cookie(adminToken) },
      body: JSON.stringify({ siteName: 'OpenLearn Next' }),
    });
    expect(omitRes.status).toBe(200);
    expect(((await omitRes.json()) as { allowTeacherRegistration?: boolean }).allowTeacherRegistration).toBe(true);
  });

  it('注册接口按 IP 限流', async () => {
    const limitedApp = express();
    limitedApp.use(express.json());
    const noopMiddleware: express.RequestHandler = (_req, _res, next) => next();
    const limitedCtx = {
      app: limitedApp,
      io: undefined,
      loginLimiter: noopMiddleware,
      studentLookupLimiter: noopMiddleware,
      registrationLimiter: createRegistrationLimiter(2),
      aiLimiter: noopMiddleware,
    } as unknown as ServerContext;
    registerRegistrationRoutes(limitedCtx);
    const limitedServer = createServer(limitedApp);
    await new Promise<void>((resolve) => limitedServer.listen(0, resolve));
    const port = (limitedServer.address() as AddressInfo).port;
    try {
      const url = `http://127.0.0.1:${port}/api/auth/register`;
      const call = () =>
        fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(validBody({ username: `${PREFIX}limited` })),
        });
      const r1 = await call();
      const r2 = await call();
      const r3 = await call();
      expect(r1.status).toBe(201);
      expect([201, 409]).toContain(r2.status);
      expect(r3.status).toBe(429);
    } finally {
      await new Promise<void>((resolve) => limitedServer.close(() => resolve()));
    }
  });
});
