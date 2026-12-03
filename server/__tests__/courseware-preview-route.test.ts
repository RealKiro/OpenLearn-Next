import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import fs from 'fs';
import path from 'path';
import { registerCoursewareRoutes } from '../routes/courseware.js';
import { registerBridgeRoutes } from '../routes/bridge.js';
import type { ServerContext } from '../context.js';
import { kernelContainer } from '../../packages/core/kernel/index.js';
import { insertCoursewareRow } from '../../packages/core/db/courseware-meta.js';
import { mintCoursewareToken } from '../utils/courseware-access.js';
import { getStorageDir } from '../utils/paths.js';

/**
 * 课件预览路由一致性（学案活动 HTML 课件只读预览）。
 *
 * 缺陷背景：学案活动里的 HTML 课件预览把 iframe 指向 `/api/courseware/:id?ct=`，
 * 而该路由**只认 VFS 正文**（`vfs_nodes`）。资源库来源（`res_*`）与上传来源
 * （`cw_*`/uuidv7）的课件都不在 vfs_nodes 里 → 预览 404 `Courseware not found`
 * （而资源管理器里同一份课件能正常预览，因为它走 `/api/resources/:id`）。
 *
 * 本测试锁死两件事：
 * 1. 资源库来源课件在 `/runtime/:uuid/` 下可渲染（与学生端渲染路径一致）；
 * 2. VFS 来源课件在 `/runtime/:uuid/` 下同样可渲染（改路由后的回归防线），
 *    同时 `/api/courseware/:id` 对资源库来源仍然 404 —— 记录旧链路的边界。
 */
describe('courseware preview route (/runtime) — 学案活动 HTML 课件预览', () => {
  let app: express.Express;
  let server: Server;
  let baseUrl: string;

  const resId = 'res_preview_route_test';
  const resName = '网络安全大冒险_互动课堂活动.html';
  const resContent = '<html><body>resource-lib-courseware-body</body></html>';

  const vfsId = 'vfs_preview_route_test';
  const vfsName = 'vfs-preview.html';
  const vfsContent = '<html><body>vfs-courseware-body</body></html>';

  beforeAll(async () => {
    const now = Date.now();

    // 1. 资源库来源：system_resources + 同 id 的 courseware 行（与 ResourceService.prepareCoursewareCache 一致）
    kernelContainer.db
      .prepare('INSERT OR REPLACE INTO system_resources (id, name, type, content, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(resId, resName, 'html', resContent, now);
    insertCoursewareRow(kernelContainer.db, {
      id: resId,
      uuid: resId,
      name: resName,
      type: 'html',
      entry: resName,
      createdAt: now,
      originalName: resName,
      sizeBytes: Buffer.byteLength(resContent, 'utf8'),
    });

    // 2. VFS 来源：vfs_nodes + 同 id 的 courseware 行（与 /api/courseware/:id 自动登记一致）
    kernelContainer.db
      .prepare(
        'INSERT OR REPLACE INTO vfs_nodes (id, name, type, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(vfsId, vfsName, 'file', vfsContent, now, now);
    insertCoursewareRow(kernelContainer.db, {
      id: vfsId,
      uuid: vfsId,
      name: vfsName,
      type: 'html',
      entry: vfsName,
      createdAt: now,
      originalName: vfsName,
      sizeBytes: Buffer.byteLength(vfsContent, 'utf8'),
    });

    app = express();
    app.use(express.json());
    const ctx = { app, io: { emit: () => {} } } as unknown as ServerContext;
    registerCoursewareRoutes(ctx);
    registerBridgeRoutes(ctx);
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    kernelContainer.db.prepare('DELETE FROM system_resources WHERE id = ?').run(resId);
    kernelContainer.db.prepare('DELETE FROM vfs_nodes WHERE id = ?').run(vfsId);
    kernelContainer.db.prepare('DELETE FROM courseware WHERE id IN (?, ?)').run(resId, vfsId);
    for (const id of [resId, vfsId]) {
      fs.rmSync(path.resolve(getStorageDir(), 'courseware', id), { recursive: true, force: true });
    }
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('资源库来源课件：/api/courseware/:id 仍是 404（记录旧链路边界）', async () => {
    const token = mintCoursewareToken(resId);
    const res = await fetch(`${baseUrl}/api/courseware/${resId}?ct=${encodeURIComponent(token)}`);
    expect(res.status).toBe(404);
    expect(await res.text()).toContain('Courseware not found');
  });

  it('资源库来源课件：/runtime/:uuid/ 渲染成功（预览不再 404）', async () => {
    const token = mintCoursewareToken(resId);
    const res = await fetch(`${baseUrl}/runtime/${resId}/?ct=${encodeURIComponent(token)}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    const body = await res.text();
    expect(body).toContain('resource-lib-courseware-body');
    // 注入的 LMS 桥接 SDK 必须在场（否则课件与平台失去桥接能力）
    expect(body).toContain('LMS Courseware SDK Inject');
  });

  it('VFS 来源课件：/runtime/:uuid/ 渲染成功（改路由后的回归防线）', async () => {
    const token = mintCoursewareToken(vfsId);
    const res = await fetch(`${baseUrl}/runtime/${vfsId}/?ct=${encodeURIComponent(token)}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    const body = await res.text();
    expect(body).toContain('vfs-courseware-body');
    expect(body).toContain('LMS Courseware SDK Inject');
  });

  it('VFS 来源课件：子资源路径不命中 VFS 回退（仍 404）', async () => {
    const token = mintCoursewareToken(vfsId);
    const res = await fetch(`${baseUrl}/runtime/${vfsId}/assets/app.js?ct=${encodeURIComponent(token)}`);
    expect(res.status).toBe(404);
  });

  it('无 token 仍然 401（SEC-AUTH 闸门不因预览改路由而放松）', async () => {
    const res = await fetch(`${baseUrl}/runtime/${resId}/`);
    expect(res.status).toBe(401);
  });
});
