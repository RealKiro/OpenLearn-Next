import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { registerCoursewareRoutes } from '../routes/courseware.js';
import type { ServerContext } from '../context.js';
import { COURSEWARE_DOCUMENT_CSP, buildCoursewareDocumentCsp, setCoursewareDocumentCsp } from '../routes/shared.js';
import { mintCoursewareToken } from '../utils/courseware-access.js';
import { kernelContainer } from '../../packages/core/kernel/index.js';

/** 迁移 086：课件文档 CSP 的 connect-src 随 network_policy 收放。 */
describe('courseware document CSP follows network policy', () => {
  let server: Server;
  let baseUrl: string;
  const db = kernelContainer.db;
  const now = Date.now();
  const strictNodeId = 'cw-csp-self-node';
  const permissiveNodeId = 'cw-csp-https-node';

  const connectSrcOf = (csp: string) => csp.split('connect-src')[1]?.trim() ?? '';

  beforeAll(async () => {
    const insertNode = db.prepare(
      'INSERT OR REPLACE INTO vfs_nodes (id, parent_id, type, name, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    insertNode.run(strictNodeId, null, 'file', 'self.html', '<html><head></head><body>self</body></html>', now, now);
    insertNode.run(
      permissiveNodeId,
      null,
      'file',
      'https.html',
      '<html><head></head><body>https</body></html>',
      now,
      now,
    );
    db.prepare(
      'INSERT OR REPLACE INTO courseware (id, uuid, name, type, entry, created_at, auto_submit_policy, network_policy) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(permissiveNodeId, permissiveNodeId, '需要外网的课件', 'html', 'https.html', now, 'on', 'https');

    const app = express();
    app.use(express.json());
    registerCoursewareRoutes({ app, io: { emit: () => undefined } } as unknown as ServerContext);
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.prepare('DELETE FROM courseware_attempt WHERE courseware_id IN (?, ?)').run(strictNodeId, permissiveNodeId);
    db.prepare('DELETE FROM courseware WHERE id IN (?, ?)').run(strictNodeId, permissiveNodeId);
    db.prepare('DELETE FROM vfs_nodes WHERE id IN (?, ?)').run(strictNodeId, permissiveNodeId);
  });

  it('builder：self 不含 https:，https 追加 https:', () => {
    expect(connectSrcOf(buildCoursewareDocumentCsp('self'))).toBe("'self' blob: data:;");
    expect(connectSrcOf(buildCoursewareDocumentCsp('https'))).toBe("'self' blob: data: https:;");
    expect(buildCoursewareDocumentCsp('self')).toContain(
      'sandbox allow-scripts allow-forms allow-downloads allow-modals',
    );
    expect(COURSEWARE_DOCUMENT_CSP).toBe(buildCoursewareDocumentCsp('self'));
  });

  it('setCoursewareDocumentCsp：默认 self 且声明 no-store', () => {
    const headers: Record<string, string> = {};
    setCoursewareDocumentCsp({ setHeader: (name, value) => (headers[name] = value) });
    expect(connectSrcOf(headers['Content-Security-Policy'])).toBe("'self' blob: data:;");
    expect(headers['Cache-Control']).toBe('no-store');
  });

  it('存量课件（未显式配置）直出时 CSP 收紧为 self', async () => {
    const token = mintCoursewareToken(strictNodeId);
    const res = await fetch(`${baseUrl}/api/courseware/${strictNodeId}?ct=${encodeURIComponent(token)}`);
    const html = await res.text();
    expect(res.status, html).toBe(200);
    const csp = res.headers.get('content-security-policy') || '';
    expect(connectSrcOf(csp)).toBe("'self' blob: data:;");
    expect(res.headers.get('cache-control')).toBe('no-store');
    // 宿主注入的课件元数据：默认关闭自动提交
    expect(html).toContain('window.__LMS_POLICY__ = {"autoSubmit":"off","network":"self"}');
  });

  it('network_policy=https 的课件直出时 connect-src 追加 https:', async () => {
    const token = mintCoursewareToken(permissiveNodeId);
    const res = await fetch(`${baseUrl}/api/courseware/${permissiveNodeId}?ct=${encodeURIComponent(token)}`);
    const html = await res.text();
    expect(res.status, html).toBe(200);
    expect(connectSrcOf(res.headers.get('content-security-policy') || '')).toBe("'self' blob: data: https:;");
    expect(html).toContain('window.__LMS_POLICY__ = {"autoSubmit":"on","network":"https"}');
  });
});
