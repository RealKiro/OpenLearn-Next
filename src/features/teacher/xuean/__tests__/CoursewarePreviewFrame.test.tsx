/**
 * CoursewarePreviewFrame：只读预览 iframe 的地址必须是学生端同款路由
 * `/runtime/:uuid/?ct=<token>`。
 *
 * 回归防线：此前用的是 `/api/courseware/:id?ct=`，而该路由只认 VFS 正文，
 * 资源库来源（`res_*`）课件预览一律 404 `Courseware not found`。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { CoursewarePreviewFrame } from '../CoursewarePreviewFrame';

describe('CoursewarePreviewFrame', () => {
  beforeEach(() => {
    globalThis.fetch = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/access-token')) {
        return Promise.resolve({ ok: true, json: async () => ({ token: 'tok-1' }) } as Response);
      }
      return Promise.resolve({ ok: true, json: async () => [] } as Response);
    }) as typeof fetch;
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('iframe 指向 /runtime 路由并携带预览 token（与学生端渲染一致）', async () => {
    const { container } = render(<CoursewarePreviewFrame coursewareId="res_919e" />);

    await waitFor(() => expect(container.querySelector('iframe')).toBeTruthy());
    const iframe = container.querySelector('iframe') as HTMLIFrameElement;
    expect(iframe.getAttribute('src')).toBe('/runtime/res_919e/?ct=tok-1');
    // token 必须按课件 id 铸造（父页面与 iframe 用同一标识）
    expect(String(vi.mocked(globalThis.fetch).mock.calls[0][0])).toContain('/api/courseware/res_919e/access-token');
  });

  it('token 获取失败时给出错误提示且不渲染 iframe', async () => {
    globalThis.fetch = vi.fn(() =>
      Promise.resolve({ ok: false, status: 401, json: async () => ({}) } as Response),
    ) as typeof fetch;

    const { container } = render(<CoursewarePreviewFrame coursewareId="res_919e" />);

    expect(await screen.findByText('预览加载失败，请稍后重试')).toBeTruthy();
    expect(container.querySelector('iframe')).toBeNull();
  });
});
