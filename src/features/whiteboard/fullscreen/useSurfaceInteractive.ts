import { useEffect, useState } from 'react';
import { loadSurfaceRendererDirectory } from '../../learning-surface/renderers/registry';

function readRendererId(surface: unknown): string | null {
  const body = surface as { content_ref_json?: string } | null;
  if (!body?.content_ref_json) return null;
  try {
    const ref = JSON.parse(body.content_ref_json) as { rendererId?: unknown };
    return typeof ref.rendererId === 'string' && ref.rendererId ? ref.rendererId : null;
  } catch {
    return null;
  }
}

/**
 * 教师广播 / 全班专注锁定下，一个 learning_surface 是否仍应允许作答。
 *
 * 仅当该 Surface 绑定的渲染器声明 `submittable` 时放行；纯展示型课件保持锁定。
 * 拉取失败、未绑定、未知渲染器一律返回 false（deny by default），避免把内部
 * 错误暴露成可交互的只读视图。
 */
export function useSurfaceInteractiveInFullscreen(surfaceId: string | undefined, enabled: boolean): boolean {
  const [interactive, setInteractive] = useState(false);

  useEffect(() => {
    if (!enabled || !surfaceId) {
      setInteractive(false);
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const surfaceRes = await fetch(`/api/learning-surfaces/${encodeURIComponent(surfaceId)}`);
        if (!surfaceRes.ok) return;
        const rendererId = readRendererId(await surfaceRes.json());
        if (!rendererId) return;
        const directory = await loadSurfaceRendererDirectory();
        const descriptor = directory.find((item) => item.id === rendererId);
        const next = Array.isArray(descriptor?.capabilities) && descriptor.capabilities.includes('submittable');
        if (!cancelled) setInteractive(next);
      } catch {
        if (!cancelled) setInteractive(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [surfaceId, enabled]);

  return interactive;
}
