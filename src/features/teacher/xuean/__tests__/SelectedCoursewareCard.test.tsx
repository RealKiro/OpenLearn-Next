/**
 * SelectedCoursewareCard（IL00IP）：课件元数据展示、失效态与更换/解绑操作。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { SelectedCoursewareCard } from '../SelectedCoursewareCard';

const ROW = {
  id: 'cw_1',
  uuid: 'u1',
  name: '分数演示',
  original_name: 'fractions.html',
  type: 'html',
  entry: 'index.html',
  created_at: Date.UTC(2026, 0, 2, 3, 4, 5),
  size_bytes: 1536,
  uploader_name: '王老师',
};

describe('SelectedCoursewareCard', () => {
  beforeEach(() => {
    globalThis.fetch = vi.fn(() => Promise.resolve({ ok: true, json: async () => [] } as Response)) as typeof fetch;
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('展示原始文件名、类型、大小、上传者与 uuid 短码', () => {
    render(<SelectedCoursewareCard uuid="u1" row={ROW} onChange={vi.fn()} onClear={vi.fn()} />);

    expect(screen.getByText('fractions.html')).toBeTruthy();
    expect(screen.getByText('HTML')).toBeTruthy();
    expect(screen.getByText(/1\.5 KB/)).toBeTruthy();
    expect(screen.getByText(/上传者：王老师/)).toBeTruthy();
    expect(screen.getByText('u1')).toBeTruthy();
    // 有行数据时不重复请求列表
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('缺少上传者快照时降级为「历史导入」', () => {
    render(
      <SelectedCoursewareCard uuid="u1" row={{ ...ROW, uploader_name: '' }} onChange={vi.fn()} onClear={vi.fn()} />,
    );

    expect(screen.getByText(/上传者：历史导入/)).toBeTruthy();
  });

  it('列表里查不到课件时显示警示态并可重新选择', async () => {
    const onChange = vi.fn();
    render(<SelectedCoursewareCard uuid="gone-uuid" onChange={onChange} onClear={vi.fn()} />);

    expect(await screen.findByText('课件已删除或不可用')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '重新选择' }));
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('按 uuid 回查列表并渲染命中的课件', async () => {
    globalThis.fetch = vi.fn(() =>
      Promise.resolve({ ok: true, json: async () => [{ ...ROW }] } as Response),
    ) as typeof fetch;

    render(<SelectedCoursewareCard uuid="u1" onChange={vi.fn()} onClear={vi.fn()} />);

    await waitFor(() => expect(screen.getByText('fractions.html')).toBeTruthy());
  });

  it('更换与解绑分别回调', () => {
    const onChange = vi.fn();
    const onClear = vi.fn();
    render(<SelectedCoursewareCard uuid="u1" row={ROW} onChange={onChange} onClear={onClear} />);

    fireEvent.click(screen.getByRole('button', { name: '更换' }));
    fireEvent.click(screen.getByRole('button', { name: '解绑' }));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
