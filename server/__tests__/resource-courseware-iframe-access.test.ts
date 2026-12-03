import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import fs from 'fs';
import path from 'path';
import { registerResourcesRoutes } from '../routes/resources.js';
import type { ServerContext } from '../context.js';
import { kernelContainer } from '../../packages/core/kernel/index.js';
import { mintCoursewareToken } from '../utils/courseware-access.js';
import { getStorageDir } from '../utils/paths.js';

/**
 * 资源库 HTML 课件在白板互动组件里的 iframe 访问闸门（Issue IL02D2）。
 *
 * 缺陷背景：白板互动组件（learning_surface）绑定「渲染器=HTML 课件 /
 * 内容来源=资源库」后，课件 iframe 渲染出浏览器 JSON 文档
 * `{"success":false,"error":"Authentication required"}`。
 *
 * 链路事实：
 * - 资源库课件由 `/api/resources/:id` 提供，而课件 iframe 是
 *   `credentialless` + 沙箱（无 allow-same-origin）→ **不携带 Cookie**，
 *   只能靠父页面铸造的 `?ct=` token 或浏览器 Sec-Fetch 元数据放行；
 * - 早期版本客户端拼 URL 时漏了 `?ct=`，服务端又没有 token 闸门 → 直接 401。
 *
 * 本测试锁死三件事：
 * 1. `?ct=` token 放行，且注入课件的学习者身份取自 token 声明（学生本人，
 *    而不是恒为 guest —— 否则学生作答落到 guest attempt 上）；
 * 2. 父页面同源上下文（Sec-Fetch-Site: same-origin）与子资源请求
 *    （Sec-Fetch-Dest: iframe）同样放行，与 /runtime/:uuid 同口径；
 * 3. 无任何凭据时仍然 401（闸门不放松）。
 */
describe('resource courseware iframe access (/api/resources/:id) — 白板互动组件资源库课件', () => {
  let app: express.Express;
  let server: Server;
  let baseUrl: string;

  const resId = 'res_iframe_access_test';
  const resName = '打字版金山画王.html';
  const resContent = '<html><body>resource-iframe-courseware-body</body></html>';

  const studentId = 'stu_iframe_access_test';
  const studentName = '测试学生';
  const classId = 'cls_iframe_access_test';
  const attemptId = 'att_iframe_access_test';

  beforeAll(async () => {
    const now = Date.now();

    kernelContainer.db
      .prepare('INSERT OR REPLACE INTO system_resources (id, name, type, content, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(resId, resName, 'html', resContent, now);

    kernelContainer.db
      .prepare('INSERT OR REPLACE INTO students (id, student_number, name, created_at) VALUES (?, ?, ?, ?)')
      .run(studentId, 'S-IFRAME-ACCESS', studentName, now);
    kernelContainer.db
      .prepare('INSERT OR REPLACE INTO class_students (class_id, student_id, joined_at) VALUES (?, ?, ?)')
      .run(classId, studentId, now);

    // 学生本人的课件 attempt：token 声明指向它
    kernelContainer.db
      .prepare(
        'INSERT OR REPLACE INTO courseware_attempt (id, courseware_id, student_id, started_at, finished_at, status) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(attemptId, resId, studentId, now, null, 'active');

    app = express();
    app.use(express.json());
    const ctx = { app, io: { emit: () => {} } } as unknown as ServerContext;
    registerResourcesRoutes(ctx);
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    kernelContainer.db.prepare('DELETE FROM system_resources WHERE id = ?').run(resId);
    kernelContainer.db.prepare('DELETE FROM courseware_attempt WHERE id = ?').run(attemptId);
    kernelContainer.db.prepare('DELETE FROM class_students WHERE student_id = ?').run(studentId);
    kernelContainer.db.prepare('DELETE FROM students WHERE id = ?').run(studentId);
    kernelContainer.db.prepare('DELETE FROM courseware WHERE id = ?').run(resId);
    fs.rmSync(path.resolve(getStorageDir(), 'courseware', resId), { recursive: true, force: true });
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('带 ?ct= token：渲染课件正文（不再是 401 JSON）', async () => {
    const token = mintCoursewareToken(resId, { attemptId, userId: studentId });
    const res = await fetch(`${baseUrl}/api/resources/${resId}/?ct=${encodeURIComponent(token)}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    const body = await res.text();
    expect(body).toContain('resource-iframe-courseware-body');
    expect(body).toContain('LMS Courseware SDK Inject');
  });

  it('带 ?ct= token：注入课件的学习者身份取自 token 声明（不是 guest）', async () => {
    const token = mintCoursewareToken(resId, { attemptId, userId: studentId });
    const res = await fetch(`${baseUrl}/api/resources/${resId}/?ct=${encodeURIComponent(token)}`);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain(`"student_id":"${studentId}"`);
    expect(body).toContain(`"attempt_id":"${attemptId}"`);
    expect(body).toContain(`"class_id":"${classId}"`);
    expect(body).not.toContain('"student_id":"guest"');
  });

  it('父页面同源上下文（Sec-Fetch-Site: same-origin）无 token 也放行', async () => {
    const res = await fetch(`${baseUrl}/api/resources/${resId}/`, {
      headers: { 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Dest': 'document' },
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('resource-iframe-courseware-body');
  });

  it('iframe 导航（Sec-Fetch-Dest: iframe）无 token 也放行', async () => {
    const res = await fetch(`${baseUrl}/api/resources/${resId}/`, {
      headers: { 'Sec-Fetch-Dest': 'iframe', 'Sec-Fetch-Site': 'same-origin' },
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('resource-iframe-courseware-body');
  });

  it('无任何凭据：仍然 401（闸门不放松）', async () => {
    const res = await fetch(`${baseUrl}/api/resources/${resId}/`);
    expect(res.status).toBe(401);
    expect(await res.text()).toContain('Authentication required');
  });

  it('token 与课件不匹配时不得放行（防止拿别的课件 token 越权读取）', async () => {
    const token = mintCoursewareToken('res_other_courseware', { attemptId, userId: studentId });
    const res = await fetch(`${baseUrl}/api/resources/${resId}/?ct=${encodeURIComponent(token)}`);
    expect(res.status).toBe(401);
  });
});
