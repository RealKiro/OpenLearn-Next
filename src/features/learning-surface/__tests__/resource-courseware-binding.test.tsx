import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { LearningSurfaceHost } from '../LearningSurfaceHost';

/**
 * 白板互动组件绑定「资源库」HTML 课件时的渲染链路（Issue IL02D2）。
 *
 * 用户现场：教师在白板课的互动组件里选择「渲染器=HTML 课件 /
 * 内容来源=资源库 / 资源=打字版金山画王.html」，点「更新绑定」后画布内容区
 * 显示 `{"success":false,"error":"Authentication required"}`。
 *
 * 本测试锁死整条客户端链路：互动组件 → 内置 html_courseware 渲染器 →
 * CoursewareHost → iframe src 必须指向资源库路由且带短时访问 token `?ct=`
 * （课件 iframe 是 credentialless 沙箱，不带 Cookie，没有 token 就会被登录态闸门拦下）。
 */
function jsonResponse(data: unknown, init: { ok?: boolean; status?: number } = {}) {
  return {
    ok: init.ok ?? true,
    status: init.status ?? 200,
    json: async () => data,
  } as unknown as Response;
}

describe('learning surface — 资源库 HTML 课件绑定渲染', () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('互动组件绑定资源库课件：iframe 指向 /api/resources 并携带访问 token', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        calls.push(url);
        if (url.includes('/api/learning-surfaces/surface-1')) {
          return jsonResponse({
            id: 'surface-1',
            lesson_id: 'lesson-1',
            kind: 'lesson_activity',
            owner_id: 'activity-1',
            content_ref_json: JSON.stringify({
              rendererId: 'html_courseware',
              source: { kind: 'resource', id: 'res_919e' },
              config: { title: '打字版金山画王' },
            }),
            deleted_at: null,
          });
        }
        if (url.includes('/api/courseware/host')) return jsonResponse({ data: { kind: 'builtin' } });
        if (url.includes('/access-token')) return jsonResponse({ token: 'tok-919e' });
        return jsonResponse({});
      }),
    );

    const { container } = render(
      <LearningSurfaceHost surfaceId="surface-1" lessonId="lesson-1" hostId="element-1" lazy={false} />,
    );

    await screen.findByTitle('打字版金山画王');
    await waitFor(() => {
      expect(container.querySelector('iframe')?.getAttribute('src')).toBe('/api/resources/res_919e/?ct=tok-919e');
    });
    expect(calls.some((url) => url.includes('/api/courseware/res_919e/access-token'))).toBe(true);
  });
});
