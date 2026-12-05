import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { LessonDefaultLockSetting } from '../LessonDefaultLockSetting';

/**
 * Issue IL0P8P：本节课「学生进入默认锁定」设置面板。
 *
 * 只锁行为契约：进入时读取课节已保存值、修改需显式保存、保存后反馈，
 * 失败时保留用户选择并给出可读错误。
 */

type FetchCall = { url: string; init?: RequestInit };

function mockFetch(handlers: { get?: unknown; getOk?: boolean; put?: unknown; putOk?: boolean }) {
  const calls: FetchCall[] = [];
  global.fetch = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    if (init?.method === 'PUT') {
      return {
        ok: handlers.putOk ?? true,
        json: async () => handlers.put ?? { success: true, defaultLockMode: 'full' },
      } as unknown as Response;
    }
    return {
      ok: handlers.getOk ?? true,
      json: async () => handlers.get ?? { id: 'L1', default_lock_mode: 'none' },
    } as unknown as Response;
  }) as unknown as typeof fetch;
  return calls;
}

describe('LessonDefaultLockSetting', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('读取课节已保存的默认锁定并回显（已保存时保存按钮不可用）', async () => {
    mockFetch({ get: { id: 'L1', default_lock_mode: 'navigation' } });
    render(<LessonDefaultLockSetting lessonId="L1" lang="zh" />);

    const navigation = (await screen.findByRole('radio', { name: /仅导航锁定/ })) as HTMLInputElement;
    expect(navigation.checked).toBe(true);
    expect((screen.getByRole('radio', { name: /不锁定/ }) as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole('button', { name: '保存锁定设置' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('切换后必须显式保存，保存成功给出状态反馈并记住已保存值', async () => {
    const calls = mockFetch({ get: { id: 'L1', default_lock_mode: 'none' } });
    render(<LessonDefaultLockSetting lessonId="L1" lang="zh" />);

    const full = (await screen.findByRole('radio', { name: /专注锁定/ })) as HTMLInputElement;
    fireEvent.click(full);
    expect(full.checked).toBe(true);

    const save = screen.getByRole('button', { name: '保存锁定设置' }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    fireEvent.click(save);

    await waitFor(() => expect(screen.getByRole('status')).toBeTruthy());
    expect(screen.getByRole('status').textContent).toContain('已保存');

    const put = calls.find((c) => c.init?.method === 'PUT');
    expect(put?.url).toBe('/api/lessons/L1/default-lock-mode');
    expect(JSON.parse(String(put?.init?.body))).toEqual({ defaultLockMode: 'full' });
    await waitFor(() =>
      expect((screen.getByRole('button', { name: '保存锁定设置' }) as HTMLButtonElement).disabled).toBe(true),
    );
  });

  it('保存失败时给出 alert 错误并保留用户选择', async () => {
    mockFetch({
      get: { id: 'L1', default_lock_mode: 'none' },
      putOk: false,
      put: { success: false, error: '课程不存在' },
    });
    render(<LessonDefaultLockSetting lessonId="L1" lang="zh" />);

    const navigation = (await screen.findByRole('radio', { name: /仅导航锁定/ })) as HTMLInputElement;
    fireEvent.click(navigation);
    fireEvent.click(screen.getByRole('button', { name: '保存锁定设置' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('课程不存在');
    expect(navigation.checked).toBe(true);
    expect((screen.getByRole('button', { name: '保存锁定设置' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('没有课节上下文时不渲染（避免误写别的课节）', () => {
    mockFetch({});
    const { container } = render(<LessonDefaultLockSetting lessonId={null} lang="zh" />);
    expect(container.firstChild).toBeNull();
  });
});
