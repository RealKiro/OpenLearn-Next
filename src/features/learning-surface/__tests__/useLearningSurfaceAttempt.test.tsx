import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useLearningSurfaceAttempt } from '../useLearningSurfaceAttempt';

describe('useLearningSurfaceAttempt', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('提交时透传 completion，创建 attempt 时透传 preview', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/mine')) return { ok: true, json: async () => [] } as Response;
      if (url === '/api/learning-surface-attempts' && init?.method === 'POST') {
        return { ok: true, json: async () => ({ id: 'att-1' }) } as Response;
      }
      if (url.includes('/submit')) {
        return { ok: true, json: async () => ({ id: 'att-1', status: 'submitted' }) } as Response;
      }
      return { ok: true, json: async () => ({}) } as Response;
    });
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() =>
      useLearningSurfaceAttempt({ surfaceId: 'surface-1', lessonId: 'lesson-1', preview: true, mode: 'surface' }),
    );

    act(() => {
      result.current.onSubmit({ completion: 0.6, data: { event: 'finish' } });
    });

    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([, init]) => String(init?.body ?? '').includes('"completion":0.6'))).toBe(true);
    });

    const createCall = fetchMock.mock.calls.find(
      ([input, init]) => String(input) === '/api/learning-surface-attempts' && init?.method === 'POST',
    );
    expect(String(createCall?.[1]?.body)).toContain('"preview":true');
  });
});
