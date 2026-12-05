// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import {
  AdminCoursewarePolicyPanel,
  COURSEWARE_META_PLACEHOLDER,
  coursewareOriginalName,
  coursewareUploaderLabel,
  filterCoursewareRows,
  formatCoursewareCreatedAt,
  type CoursewarePolicyFilter,
} from '../AdminCoursewarePolicyPanel';

const rows = [
  {
    id: 'res_math_1',
    uuid: 'uuid-math-1',
    name: '数学闯关.html',
    type: 'html',
    auto_submit_policy: 'on',
    network_policy: 'self',
  },
  {
    id: 'res_typing_2',
    uuid: 'uuid-typing-2',
    name: '打字版金山画王.html',
    type: 'html',
    auto_submit_policy: 'off',
    network_policy: 'https',
  },
  {
    id: 'res_typing_3',
    uuid: 'uuid-typing-3',
    name: '打字版金山画王.html',
    type: 'html',
    auto_submit_policy: 'off',
    network_policy: 'self',
  },
];

function mockCoursewareList(body: unknown = rows, expectedListUrl = '/api/courseware?include=total') {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === expectedListUrl && !init?.method) {
      return { ok: true, json: async () => body };
    }
    return { ok: true, json: async () => ({ success: true }) };
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('filterCoursewareRows', () => {
  it('按名称、id、uuid 过滤且忽略首尾空格与大小写', () => {
    expect(filterCoursewareRows(rows, '  MATH ', 'all').map((row) => row.id)).toEqual(['res_math_1']);
    expect(filterCoursewareRows(rows, 'TYPING_2', 'all').map((row) => row.id)).toEqual(['res_typing_2']);
    expect(filterCoursewareRows(rows, 'uuid-typing-3', 'all').map((row) => row.id)).toEqual(['res_typing_3']);
  });

  it('按已保存策略筛选，非默认策略为自动提交开启或允许 https', () => {
    const cases: Array<[CoursewarePolicyFilter, string[]]> = [
      ['autoSubmitOn', ['res_math_1']],
      ['networkHttps', ['res_typing_2']],
      ['nonDefault', ['res_math_1', 'res_typing_2']],
      ['all', ['res_math_1', 'res_typing_2', 'res_typing_3']],
    ];
    for (const [filter, expected] of cases) {
      expect(filterCoursewareRows(rows, '', filter).map((row) => row.id)).toEqual(expected);
    }
  });

  it('关键词与策略筛选可叠加', () => {
    expect(filterCoursewareRows(rows, '打字版', 'networkHttps').map((row) => row.id)).toEqual(['res_typing_2']);
    expect(filterCoursewareRows(rows, '不存在', 'all')).toEqual([]);
  });
});

describe('课件辨认信息取值', () => {
  it('formatCoursewareCreatedAt 格式化毫秒时间戳，缺失或非法值显示占位符', () => {
    const ms = new Date('2026-12-04T15:33:57+08:00').getTime();
    expect(formatCoursewareCreatedAt(ms, 'zh')).toContain('2026');
    expect(formatCoursewareCreatedAt(String(ms), 'en')).toContain('2026');
    for (const value of [undefined, null, 0, -1, Number.NaN, '', 'abc']) {
      expect(formatCoursewareCreatedAt(value, 'zh')).toBe(COURSEWARE_META_PLACEHOLDER);
    }
  });

  it('上传者缺失时不拿 uploader_id 冒充姓名', () => {
    expect(coursewareUploaderLabel({ ...rows[0], uploader_name: ' 王老师 ' })).toBe('王老师');
    expect(coursewareUploaderLabel({ ...rows[0], uploader_name: '' })).toBe(COURSEWARE_META_PLACEHOLDER);
    expect(coursewareUploaderLabel({ ...rows[0], uploader_name: null })).toBe(COURSEWARE_META_PLACEHOLDER);
  });

  it('原始文件名与课件名相同时不返回', () => {
    expect(coursewareOriginalName({ ...rows[0], original_name: 'monthly(1).html' })).toBe('monthly(1).html');
    expect(coursewareOriginalName({ ...rows[0], original_name: rows[0].name })).toBeNull();
    expect(coursewareOriginalName({ ...rows[0], original_name: '' })).toBeNull();
  });
});

describe('AdminCoursewarePolicyPanel', () => {
  it('搜索、组合筛选、计数与清除筛选正常工作', async () => {
    mockCoursewareList();
    render(<AdminCoursewarePolicyPanel lang="zh" />);
    expect(await screen.findByText('数学闯关.html')).toBeTruthy();

    const search = screen.getByRole('searchbox', { name: '搜索课件' });
    fireEvent.change(search, { target: { value: 'uuid-typing-2' } });
    expect(screen.queryByText('数学闯关.html')).toBeNull();
    expect(screen.getAllByText('打字版金山画王.html')).toHaveLength(1);
    expect(screen.getByText('当前显示 1 / 已加载 3 条')).toBeTruthy();

    fireEvent.change(search, { target: { value: '' } });
    fireEvent.change(screen.getByRole('combobox', { name: '策略筛选' }), {
      target: { value: 'nonDefault' },
    });
    expect(screen.getByText('数学闯关.html')).toBeTruthy();
    expect(screen.getByText('打字版金山画王.html')).toBeTruthy();
    expect(screen.queryByText('res_typing_3')).toBeNull();
    expect(screen.getByText('当前显示 2 / 已加载 3 条')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '清除筛选' }));
    expect(screen.getByRole('combobox', { name: '策略筛选' })).toHaveProperty('value', 'all');
    expect(screen.getAllByText('打字版金山画王.html')).toHaveLength(2);
  });

  it('无结果时显示空状态并可一键清除搜索与筛选', async () => {
    mockCoursewareList();
    render(<AdminCoursewarePolicyPanel lang="zh" />);
    await screen.findByText('数学闯关.html');

    fireEvent.change(screen.getByRole('searchbox', { name: '搜索课件' }), {
      target: { value: '不存在的课件' },
    });
    expect(screen.getByText('没有匹配的课件。请检查关键词或调整策略筛选。')).toBeTruthy();
    expect(screen.getByText('当前显示 0 / 已加载 3 条')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '清除搜索与筛选' }));
    expect(screen.getByRole('searchbox', { name: '搜索课件' })).toHaveProperty('value', '');
    expect(screen.getByText('数学闯关.html')).toBeTruthy();
  });

  it('筛选不丢失未保存的策略草稿，保存后仍可正常提交', async () => {
    const fetchMock = mockCoursewareList();
    render(<AdminCoursewarePolicyPanel lang="zh" />);
    await screen.findByText('数学闯关.html');

    const mathRow = screen.getByText('数学闯关.html').closest('li') as HTMLElement;
    const autoSubmitSelect = within(mathRow).getByRole('combobox', { name: '自动提交' });
    fireEvent.change(autoSubmitSelect, { target: { value: 'off' } });

    fireEvent.change(screen.getByRole('searchbox', { name: '搜索课件' }), {
      target: { value: 'typing' },
    });
    expect(screen.queryByText('数学闯关.html')).toBeNull();
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索课件' }), {
      target: { value: '数学' },
    });

    const visibleMathRow = screen.getByText('数学闯关.html').closest('li') as HTMLElement;
    expect(within(visibleMathRow).getByRole('combobox', { name: '自动提交' })).toHaveProperty('value', 'off');
    const saveButton = within(visibleMathRow).getByRole('button', { name: '保存' }) as HTMLButtonElement;
    expect(saveButton.disabled).toBe(false);
    fireEvent.click(saveButton);

    await waitFor(() => {
      const patch = fetchMock.mock.calls.find(
        ([url, init]) => url === '/api/courseware/res_math_1/policy' && init?.method === 'PATCH',
      );
      expect(patch).toBeTruthy();
      expect(JSON.parse(String(patch?.[1]?.body))).toEqual({ autoSubmit: 'off', network: 'self' });
    });
  });

  it('hasMore=true 时显示精确总数与搜索范围警示，空结果中仍保留提示', async () => {
    mockCoursewareList({ data: rows, total: 501, limit: 500, hasMore: true });
    render(<AdminCoursewarePolicyPanel lang="zh" />);
    await screen.findByText('数学闯关.html');

    expect(screen.getByText('当前显示 3 / 已加载 3 条（课件库共 501 条）')).toBeTruthy();
    const warning = screen.getByTestId('courseware-list-truncation-warning');
    expect(warning.textContent).toContain('课件库共 501 条');
    expect(warning.textContent).toContain('搜索和策略筛选也只覆盖这 3 条');

    fireEvent.change(screen.getByRole('searchbox', { name: '搜索课件' }), {
      target: { value: '不存在的课件' },
    });
    expect(screen.getByText('没有匹配的课件。请检查关键词或调整策略筛选。')).toBeTruthy();
    const emptyState = screen.getByText('没有匹配的课件。请检查关键词或调整策略筛选。').parentElement;
    expect(emptyState?.textContent).toContain('搜索和策略筛选也只覆盖这 3 条');
  });

  it('恰好 500 条且 hasMore=false 时不误报截断', async () => {
    const manyRows = Array.from({ length: 500 }, (_, index) => ({
      ...rows[0],
      id: `res_${index}`,
      uuid: `uuid_${index}`,
      name: `课件 ${index}`,
    }));
    mockCoursewareList({ data: manyRows, total: 500, limit: 500, hasMore: false });
    render(<AdminCoursewarePolicyPanel lang="zh" />);
    await screen.findByText('课件 0');

    expect(screen.queryByTestId('courseware-list-truncation-warning')).toBeNull();
  });

  it('旧服务端只返回裸数组且达到 500 条时，保守提示可能未加载', async () => {
    const manyRows = Array.from({ length: 500 }, (_, index) => ({
      ...rows[0],
      id: `res_${index}`,
      uuid: `uuid_${index}`,
      name: `课件 ${index}`,
    }));
    mockCoursewareList(manyRows);
    render(<AdminCoursewarePolicyPanel lang="zh" />);
    await screen.findByText('课件 0');

    const warning = await screen.findByTestId('courseware-list-truncation-warning');
    expect(warning.textContent).toContain('较早课件可能未加载');
  });

  it('展示上传者、创建时间与 uuid，同名原始文件不重复展示', async () => {
    const ms = new Date('2026-12-04T15:33:57+08:00').getTime();
    mockCoursewareList([
      {
        id: 'res_typing_2',
        uuid: 'uuid-typing-2',
        name: '打字版金山画王.html',
        type: 'html',
        uploader_name: '王老师',
        created_at: ms,
        original_name: '打字版金山画王(1).html',
        auto_submit_policy: 'off',
        network_policy: 'self',
      },
      {
        id: 'res_typing_3',
        uuid: 'uuid-typing-3',
        name: '打字版金山画王.html',
        type: 'html',
        uploader_name: '',
        created_at: null,
        original_name: '打字版金山画王.html',
        auto_submit_policy: 'off',
        network_policy: 'self',
      },
    ]);
    render(<AdminCoursewarePolicyPanel lang="zh" />);

    const [uploaded, unknown] = (await screen.findAllByText('打字版金山画王.html')).map(
      (el) => el.closest('li') as HTMLElement,
    );

    expect(within(uploaded).getByText('王老师')).toBeTruthy();
    expect(within(uploaded).getByText(formatCoursewareCreatedAt(ms, 'zh'))).toBeTruthy();
    expect(within(uploaded).getByText('uuid-typing-2')).toBeTruthy();
    expect(within(uploaded).getByText('打字版金山画王(1).html')).toBeTruthy();

    // 上传者与创建时间都缺失时两处占位符，原始文件名与课件名相同则不重复展示
    expect(within(unknown).getAllByText(COURSEWARE_META_PLACEHOLDER)).toHaveLength(2);
    expect(within(unknown).queryByText('原始文件名')).toBeNull();
    expect(within(unknown).getByText('uuid-typing-3')).toBeTruthy();
  });
});
