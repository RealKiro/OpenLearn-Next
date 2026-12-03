import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { BankBatchImportPanel } from '../BankBatchImportPanel';

const PREVIEW = {
  total: 3,
  validCount: 2,
  errorCount: 1,
  missingTypes: [],
  warnings: [],
  imageDescriptors: [{ row: 2, col: 1, name: 'diagram.png' }],
  rows: [
    {
      row: 2,
      type: 'single_choice',
      stem: '有效题一',
      config: {},
      answerKey: null,
      tags: [],
      difficulty: null,
      visibility: 'private',
      errors: [],
      warnings: [],
    },
    {
      row: 3,
      type: 'fill_blank',
      stem: '有效题二',
      config: {},
      answerKey: null,
      tags: [],
      difficulty: null,
      visibility: 'private',
      errors: [],
      warnings: [],
    },
    {
      row: 4,
      type: 'single_choice',
      stem: '',
      config: {},
      answerKey: null,
      tags: [],
      difficulty: null,
      visibility: 'private',
      errors: ['缺少题干'],
      warnings: [],
    },
  ],
};

function stubFetch(handlers: Record<string, (init?: RequestInit) => unknown>) {
  const mock = vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${String(url)}`;
    for (const [pattern, handler] of Object.entries(handlers)) {
      if (key.includes(pattern)) {
        return { ok: true, status: 200, text: async () => JSON.stringify(handler(init)) } as unknown as Response;
      }
    }
    return { ok: true, status: 200, text: async () => '{}' } as unknown as Response;
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}

const csvFile = {
  name: 'bank.csv',
  text: async () => 'type,stem\nsingle_choice,题干',
} as unknown as File;

describe('题库批量导入面板（Issue IL011H）', () => {
  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', (callback: () => void) => callback());
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('上传 → 预览逐行校验 → 跳过错误行确认导入并刷新列表', async () => {
    const refresh = vi.fn(async () => {});
    const fetchMock = stubFetch({
      'POST /api/question-bank/batch/parse': () => PREVIEW,
      'POST /api/question-bank/batch': () => ({
        total: 2,
        created: [{ id: 'a' }, { id: 'b' }],
        failed: [],
        skipped: 0,
      }),
    });

    render(<BankBatchImportPanel lang="zh" refresh={refresh} />);
    fireEvent.click(screen.getByRole('button', { name: /批量导入/ }));

    const input = screen.getByLabelText('题目文件');
    fireEvent.change(input, { target: { files: [csvFile] } });
    await waitFor(() => expect(screen.getByText(/已选择：bank.csv/)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /解析并预览/ }));

    await waitFor(() => expect(screen.getByText(/共 3 行：2 行有效，1 行有误/)).toBeTruthy());
    expect(screen.getByText('缺少题干')).toBeTruthy();
    expect(screen.getByRole('region', { name: '导入预览（逐行校验结果）' })).toBeTruthy();
    expect(screen.getByText(/检测到 1 张嵌入图片/)).toBeTruthy();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/batch/parse'))).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: /确认导入/ }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('成功导入 2 道题'));
    expect(refresh).toHaveBeenCalledTimes(1);

    const commitCall = fetchMock.mock.calls.find(
      ([url]) => String(url).includes('/api/question-bank/batch') && !String(url).includes('/parse'),
    );
    const body = JSON.parse(String((commitCall?.[1] as RequestInit)?.body));
    expect(body.skipInvalid).toBe(true);
    // IL01UJ：确认导入时回传原文件，服务端才能提取嵌入图片
    expect(body.format).toBe('csv');
    expect(body.payload).toBe('type,stem\nsingle_choice,题干');
    // 错误行（第 4 行）没有被提交
    expect(body.items.map((row: { row: number }) => row.row)).toEqual([2, 3]);
  });
});
