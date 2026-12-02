import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { useSurfaceInteractiveInFullscreen } from '../useSurfaceInteractive';

vi.mock('../../../learning-surface/renderers/registry', () => ({
  loadSurfaceRendererDirectory: vi.fn(async () => [
    { id: 'quiz_surface', capabilities: ['submittable'] },
    { id: 'html_courseware', capabilities: ['progress'] },
  ]),
}));

function stubFetch(rendererId: string) {
  const spy = vi.fn(async () => ({
    ok: true,
    json: async () => ({ content_ref_json: JSON.stringify({ rendererId }) }),
  }));
  vi.stubGlobal('fetch', spy);
  return spy;
}

describe('useSurfaceInteractiveInFullscreen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('submittable 渲染器在只读锁定下仍放行人机交互', async () => {
    stubFetch('quiz_surface');
    const { result } = renderHook(() => useSurfaceInteractiveInFullscreen('surf-1', true));
    await waitFor(() => expect(result.current).toBe(true));
  });

  it('纯展示型渲染器保持锁定', async () => {
    const fetchSpy = stubFetch('html_courseware');
    const { result } = renderHook(() => useSurfaceInteractiveInFullscreen('surf-1', true));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    expect(result.current).toBe(false);
  });

  it('未进入只读锁定时不请求，默认锁定', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const { result } = renderHook(() => useSurfaceInteractiveInFullscreen('surf-1', false));
    expect(result.current).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
