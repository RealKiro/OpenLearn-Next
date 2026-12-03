import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { CoursewareHost } from '../CoursewareHost';

/**
 * 资源库课件 iframe 的访问 token（Issue IL02D2）。
 *
 * 缺陷背景：白板互动组件绑定「渲染器=HTML 课件 / 内容来源=资源库」后，
 * 课件 iframe 里渲染出 `{"success":false,"error":"Authentication required"}`。
 * 根因之一是资源库分支拼 URL 时漏掉了短时访问 token `?ct=` —— 课件 iframe 是
 * credentialless 沙箱（不携带 Cookie），没有 token 就只能被登录态闸门拦下。
 *
 * 本测试锁死：
 * 1. 资源库来源的 iframe URL 必须带 `?ct=`；
 * 2. token 铸造失败时必须有可见提示（否则用户只看到 iframe 里的 401 JSON）；
 * 3. 切换课件时不得复用上一个课件的 token（新 id + 旧 token 必然验签失败）。
 */
function jsonResponse(data: unknown, init: { ok?: boolean; status?: number } = {}) {
  return {
    ok: init.ok ?? true,
    status: init.status ?? 200,
    json: async () => data,
  } as unknown as Response;
}

describe('CoursewareHost — 资源库课件 iframe 访问 token', () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('资源库来源：iframe URL 带 ?ct= 访问令牌', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/courseware/host')) return jsonResponse({ data: { kind: 'builtin' } });
        if (url.includes('/access-token')) return jsonResponse({ token: 'tok-919e' });
        return jsonResponse({});
      }),
    );

    const { container } = render(
      <CoursewareHost source={{ resourceId: 'res_919e', title: '打字版金山画王' }} lessonId="lesson-1" lazy={false} />,
    );

    await waitFor(() => {
      expect(container.querySelector('iframe')?.getAttribute('src')).toBe('/api/resources/res_919e/?ct=tok-919e');
    });
  });

  it('token 铸造失败：给出可见提示，且 URL 不带过期/无效 token', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/courseware/host')) return jsonResponse({ data: { kind: 'builtin' } });
        if (url.includes('/access-token')) return jsonResponse({ error: 'boom' }, { ok: false, status: 500 });
        return jsonResponse({});
      }),
    );

    const { container } = render(
      <CoursewareHost source={{ resourceId: 'res_919e', title: '打字版金山画王' }} lessonId="lesson-1" lazy={false} />,
    );

    const hint = screen.getByRole('status');
    await waitFor(() => {
      expect(hint.textContent).toContain('访问令牌');
    });
    expect(container.querySelector('iframe')?.getAttribute('src')).toBe('/api/resources/res_919e/');
  });

  it('切换课件资源：不复用上一个资源的 token', async () => {
    const pending: Array<(value: unknown) => void> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/courseware/host')) return jsonResponse({ data: { kind: 'builtin' } });
        if (url.includes('/access-token')) {
          if (url.includes('res_first')) return jsonResponse({ token: 'tok-first' });
          return new Promise((resolve) => {
            pending.push(resolve);
          });
        }
        return jsonResponse({});
      }),
    );

    const { container, rerender } = render(
      <CoursewareHost source={{ resourceId: 'res_first' }} lessonId="lesson-1" lazy={false} />,
    );

    await waitFor(() => {
      expect(container.querySelector('iframe')?.getAttribute('src')).toBe('/api/resources/res_first/?ct=tok-first');
    });

    rerender(<CoursewareHost source={{ resourceId: 'res_second' }} lessonId="lesson-1" lazy={false} />);

    // 新资源的 token 尚未返回：URL 不得挂着上一个资源的 token
    await waitFor(() => {
      expect(container.querySelector('iframe')?.getAttribute('src')).toBe('/api/resources/res_second/');
    });

    pending.forEach((resolve) => resolve(jsonResponse({ token: 'tok-second' })));
    await waitFor(() => {
      expect(container.querySelector('iframe')?.getAttribute('src')).toBe('/api/resources/res_second/?ct=tok-second');
    });
  });
});
