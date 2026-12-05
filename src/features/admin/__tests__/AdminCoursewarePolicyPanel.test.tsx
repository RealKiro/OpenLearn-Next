// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import {
  AdminCoursewarePolicyPanel,
  COURSEWARE_META_PLACEHOLDER,
  COURSEWARE_PAGE_SIZE,
  coursewareOriginalName,
  coursewareUploaderLabel,
  formatCoursewareCreatedAt,
} from '../AdminCoursewarePolicyPanel';

const rows = [
  {
    id: 'res_math_1',
    uuid: 'uuid-math-1',
    name: '数学闯关.html',
    type: 'html',
    created_at: 1764833637000,
    auto_submit_policy: 'on',
    network_policy: 'self',
  },
  {
    id: 'res_typing_2',
    uuid: 'uuid-typing-2',
    name: '打字版金山画王.html',
    type: 'html',
    created_at: 1764833638000,
    auto_submit_policy: 'off',
    network_policy: 'https',
  },
  {
    id: 'res_typing_3',
    uuid: 'uuid-typing-3',
    name: '打字版金山画王.html',
    type: 'html',
    created_at: 1764833639000,
    auto_submit_policy: 'off',
    network_policy: 'self',
  },
];

function isListCall(url: unknown, init?: RequestInit) {
  return typeof url === 'string' && url.startsWith('/api/courseware?') && !init?.method;
}

/** 用内存数据模拟服务端列表：按 created_at 倒序，并执行 query / policyFilter / limit / offset。 */
interface MockUsage {
  lessonCount: number;
  classCount: number;
  attemptCount: number;
  lastAttemptAt: number | null;
  cleanable: boolean;
  lessonRefs?: Array<{ lessonId: string; lessonTitle: string | null; classNames: string[] }>;
}
interface MockDuplicate {
  groupKey: string;
  basis: 'hash' | 'name_size';
  hashConflict: boolean;
}
type MockRow = (typeof rows)[number] & { usage?: MockUsage; duplicate?: MockDuplicate };

function mockCoursewareServer(
  allRows: MockRow[] = rows,
  duplicates: { totalGroups: number; totalRows: number } = { totalGroups: 0, totalRows: 0 },
  batch?: (body: { ids: string[]; action: string; confirmEscalation?: boolean }) => {
    ok: boolean;
    status?: number;
    body: unknown;
  },
) {
  const sorted = [...allRows].sort((a, b) => b.created_at - a.created_at);
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/courseware/duplicates' && !init?.method) {
      return { ok: true, json: async () => duplicates };
    }
    if (url === '/api/courseware/policies/batch' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body ?? '{}')) as { ids: string[]; action: string };
      const handled = batch?.(body);
      if (handled) {
        return {
          ok: handled.ok,
          status: handled.status ?? (handled.ok ? 200 : 400),
          json: async () => handled.body,
        };
      }
      return {
        ok: true,
        json: async () => ({
          ok: true,
          data: { ids: body.ids, updatedIds: body.ids, unchangedIds: [], changes: [] },
        }),
      };
    }
    if (isListCall(url, init)) {
      const params = new URL(url, 'http://localhost').searchParams;
      const keyword = (params.get('query') ?? '').toLowerCase();
      const policy = params.get('policyFilter') ?? 'all';
      const duplicatesOnly = params.get('duplicatesOnly') === 'true';
      const limit = Number(params.get('limit') ?? 500);
      const offset = Number(params.get('offset') ?? 0);
      const matched = sorted.filter((row) => {
        if (keyword && ![row.name, row.id, row.uuid].join('\n').toLowerCase().includes(keyword)) return false;
        if (duplicatesOnly) return Boolean(row.duplicate);
        if (policy === 'autoSubmitOn') return row.auto_submit_policy === 'on';
        if (policy === 'networkHttps') return row.network_policy === 'https';
        if (policy === 'nonDefault') return row.auto_submit_policy === 'on' || row.network_policy === 'https';
        return true;
      });
      const page = matched.slice(offset, offset + limit);
      return {
        ok: true,
        json: async () => ({
          data: page,
          total: matched.length,
          limit,
          offset,
          hasMore: offset + page.length < matched.length,
        }),
      };
    }
    if (init?.method === 'DELETE') {
      const id = decodeURIComponent(url.split('/')[2] ?? '');
      const target = allRows.find((row) => row.id === id);
      if (target?.usage && !target.usage.cleanable) {
        return {
          ok: false,
          status: 409,
          json: async () => ({ success: false, code: 'COURSEWARE_IN_USE', error: '课件仍被引用或存在作答' }),
        };
      }
      return { ok: true, json: async () => ({ success: true }) };
    }
    return { ok: true, json: async () => ({ success: true }) };
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function lastListUrl(fetchMock: ReturnType<typeof vi.fn>): string {
  const call = [...fetchMock.mock.calls]
    .reverse()
    .find(([url, init]) => isListCall(url, init as RequestInit | undefined));
  return call ? String(call[0]) : '';
}

function makeRows(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    ...rows[0],
    id: `res_${index}`,
    uuid: `uuid_${index}`,
    name: `课件 ${index}`,
    created_at: 1_764_000_000_000 + index,
  }));
}

// 500 行场景在 jsdom 里渲染较慢，全量并发跑时给首屏断言留足时间。
const FIND_TIMEOUT = { timeout: 10_000 };
function findByText(text: string) {
  return screen.findByText(text, undefined, FIND_TIMEOUT);
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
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

describe('AdminCoursewarePolicyPanel（服务端分页）', () => {
  it('首屏按分页参数请求，并展示总数、区间与页数', async () => {
    const fetchMock = mockCoursewareServer(makeRows(120));
    render(<AdminCoursewarePolicyPanel lang="zh" />);
    await findByText('课件 119');

    const url = lastListUrl(fetchMock);
    expect(url).toContain('limit=50');
    expect(url).toContain('offset=0');
    expect(screen.getByText('共 120 条，当前第 1-50 条，第 1/3 页')).toBeTruthy();
    expect(screen.getByText('第 1 / 3 页')).toBeTruthy();
  });

  it('关键词去抖后带 query 请求，并回到第一页', async () => {
    const fetchMock = mockCoursewareServer(makeRows(120));
    render(<AdminCoursewarePolicyPanel lang="zh" />);
    await findByText('课件 119');

    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    await waitFor(() => expect(lastListUrl(fetchMock)).toContain('offset=50'));

    fireEvent.change(screen.getByRole('searchbox', { name: '搜索课件' }), {
      target: { value: ' 课件 12 ' },
    });
    await waitFor(() => {
      const url = lastListUrl(fetchMock);
      expect(url).toContain('query=');
      expect(url).toContain('offset=0');
    });
    expect(await findByText('课件 12')).toBeTruthy();
    expect(screen.queryByText('课件 119')).toBeNull();
  });

  it('策略筛选带 policyFilter 请求，清除筛选回到全部', async () => {
    const fetchMock = mockCoursewareServer();
    render(<AdminCoursewarePolicyPanel lang="zh" />);
    await findByText('数学闯关.html');

    fireEvent.change(screen.getByRole('combobox', { name: '策略筛选' }), {
      target: { value: 'nonDefault' },
    });
    await waitFor(() => expect(lastListUrl(fetchMock)).toContain('policyFilter=nonDefault'));
    expect(screen.getByText('共 2 条，当前第 1-2 条')).toBeTruthy();
    expect(screen.queryByText('res_typing_3')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '清除筛选' }));
    await waitFor(() => expect(lastListUrl(fetchMock)).not.toContain('policyFilter='));
    expect(await findByText('共 3 条，当前第 1-3 条')).toBeTruthy();
  });

  it('翻页请求 offset 并按页渲染，上一页回到第一页', async () => {
    const fetchMock = mockCoursewareServer(makeRows(120));
    render(<AdminCoursewarePolicyPanel lang="zh" />);
    await findByText('课件 119');

    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    await waitFor(() => expect(lastListUrl(fetchMock)).toContain('offset=50'));
    expect(await findByText('第 2 / 3 页')).toBeTruthy();
    expect(screen.queryByText('课件 119')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '上一页' }));
    await waitFor(() => expect(lastListUrl(fetchMock)).toContain('offset=0'));
    expect(await findByText('课件 119')).toBeTruthy();
  });

  it('未保存的草稿在翻页后保留，且仍可提交保存', async () => {
    const fetchMock = mockCoursewareServer(makeRows(120));
    render(<AdminCoursewarePolicyPanel lang="zh" />);
    await findByText('课件 119');

    const firstRow = screen.getByText('课件 119').closest('li') as HTMLElement;
    fireEvent.change(within(firstRow).getByRole('combobox', { name: '自动提交' }), {
      target: { value: 'off' },
    });

    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    await findByText('第 2 / 3 页');
    fireEvent.click(screen.getByRole('button', { name: '上一页' }));
    await findByText('课件 119');

    const backRow = screen.getByText('课件 119').closest('li') as HTMLElement;
    expect(within(backRow).getByRole('combobox', { name: '自动提交' })).toHaveProperty('value', 'off');
    const saveButton = within(backRow).getByRole('button', { name: '保存' }) as HTMLButtonElement;
    expect(saveButton.disabled).toBe(false);
    fireEvent.click(saveButton);

    await waitFor(() => {
      const patch = fetchMock.mock.calls.find(
        ([url, init]) => url === '/api/courseware/res_119/policy' && init?.method === 'PATCH',
      );
      expect(patch).toBeTruthy();
      expect(JSON.parse(String(patch?.[1]?.body))).toEqual({ autoSubmit: 'off', network: 'self' });
    });
  });

  it('无匹配结果时显示空状态，并可一键清除搜索与筛选', async () => {
    mockCoursewareServer();
    render(<AdminCoursewarePolicyPanel lang="zh" />);
    await findByText('数学闯关.html');

    fireEvent.change(screen.getByRole('searchbox', { name: '搜索课件' }), {
      target: { value: '不存在的课件' },
    });
    expect(await findByText('没有匹配的课件。请检查关键词或调整策略筛选。')).toBeTruthy();
    expect(screen.getByText('共 0 条')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '清除搜索与筛选' }));
    expect(await findByText('数学闯关.html')).toBeTruthy();
    expect(screen.getByRole('searchbox', { name: '搜索课件' })).toHaveProperty('value', '');
  });

  it('旧服务端忽略分页参数返回 500 条裸数组时，保守提示可能未加载', async () => {
    const legacyRows = makeRows(500);
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (isListCall(url, init)) return { ok: true, json: async () => legacyRows };
      return { ok: true, json: async () => ({ success: true }) };
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminCoursewarePolicyPanel lang="zh" />);
    await findByText('课件 499');

    const warning = await screen.findByTestId('courseware-list-truncation-warning');
    expect(warning.textContent).toContain('更早的课件可能无法在这里访问');
    expect(screen.getByText('已加载 500 条（服务端未返回分页信息）')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '下一页' })).toBeNull();
  });

  it('每页条数与服务端单页上限一致', () => {
    expect(COURSEWARE_PAGE_SIZE).toBe(50);
  });

  it('展示引用/班级/作答统计，有引用的行不提供删除按钮', async () => {
    const withUsage: MockRow[] = [
      {
        ...rows[0],
        usage: {
          lessonCount: 2,
          classCount: 3,
          attemptCount: 7,
          lastAttemptAt: 1764833637000,
          cleanable: false,
          lessonRefs: [
            { lessonId: 'les-1', lessonTitle: '二进制入门', classNames: ['高一(1)班'] },
            { lessonId: 'les-2', lessonTitle: '信息编码', classNames: ['高一(2)班', '高一(3)班'] },
          ],
        },
      },
      {
        ...rows[1],
        usage: {
          lessonCount: 0,
          classCount: 0,
          attemptCount: 0,
          lastAttemptAt: null,
          cleanable: true,
        },
      },
    ];
    mockCoursewareServer(withUsage);
    render(<AdminCoursewarePolicyPanel lang="zh" />);
    const usedRow = (await findByText('数学闯关.html')).closest('li') as HTMLElement;
    expect(within(usedRow).getByTestId('courseware-usage-res_math_1').textContent).toContain('课节引用 2');
    expect(within(usedRow).getByTestId('courseware-usage-res_math_1').textContent).toContain('历史班级 3');
    expect(within(usedRow).getByTestId('courseware-usage-res_math_1').textContent).toContain('真实作答 7 次');
    expect(within(usedRow).getByTestId('courseware-usage-res_math_1').textContent).toContain('二进制入门');
    expect(within(usedRow).queryByRole('button', { name: /删除课件/ })).toBeNull();

    const cleanRow = screen.getAllByText('打字版金山画王.html')[0].closest('li') as HTMLElement;
    expect(within(cleanRow).getByText('无引用与作答，可清理')).toBeTruthy();
    expect(within(cleanRow).getByRole('button', { name: /删除课件/ })).toBeTruthy();
  });

  it('疑似重复汇总条展示组数，点击后只请求重复行并标注依据', async () => {
    const duplicateRows: MockRow[] = [
      { ...rows[0], duplicate: { groupKey: 'hash:h1', basis: 'hash', hashConflict: false } },
      { ...rows[1], duplicate: { groupKey: 'hash:h1', basis: 'hash', hashConflict: false } },
      { ...rows[2] },
    ];
    const fetchMock = mockCoursewareServer(duplicateRows, { totalGroups: 1, totalRows: 2 });
    render(<AdminCoursewarePolicyPanel lang="zh" />);
    await findByText('数学闯关.html');

    expect(await findByText('疑似重复 1 组 / 2 个课件（只做建议，不自动合并）')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '仅看疑似重复' }));
    await waitFor(() => expect(lastListUrl(fetchMock)).toContain('duplicatesOnly=true'));
    expect(await findByText('清理前请确认引用，本页不提供合并')).toBeTruthy();
    expect(screen.queryByText('res_typing_3')).toBeNull();

    const usedRow = screen.getByText('数学闯关.html').closest('li') as HTMLElement;
    expect(within(usedRow).getByTestId('courseware-duplicate-res_math_1').textContent).toContain('依据内容哈希');
  });

  it('兜底分组标注文件名+大小，哈希冲突时提示证据较弱', async () => {
    const duplicateRows: MockRow[] = [
      { ...rows[0], duplicate: { groupKey: 'name_size:x', basis: 'name_size', hashConflict: true } },
      { ...rows[1], duplicate: { groupKey: 'name_size:x', basis: 'name_size', hashConflict: true } },
    ];
    mockCoursewareServer(duplicateRows, { totalGroups: 1, totalRows: 2 });
    render(<AdminCoursewarePolicyPanel lang="zh" />);

    const badge = await screen.findByTestId('courseware-duplicate-res_math_1');
    expect(badge.textContent).toContain('依据文件名+大小');
    expect(badge.textContent).toContain('哈希不一致，证据较弱');
  });

  it('可清理课件确认后调用 DELETE；取消则不发请求', async () => {
    const cleanRow: MockRow = {
      ...rows[0],
      usage: { lessonCount: 0, classCount: 0, attemptCount: 0, lastAttemptAt: null, cleanable: true },
    };
    const fetchMock = mockCoursewareServer([cleanRow]);
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<AdminCoursewarePolicyPanel lang="zh" />);
    const row = (await findByText('数学闯关.html')).closest('li') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: /删除课件/ }));
    expect(confirmSpy).toHaveBeenCalled();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false);

    confirmSpy.mockReturnValue(true);
    fireEvent.click(within(row).getByRole('button', { name: /删除课件/ }));
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([url, init]) => url === '/api/courseware/res_math_1' && init?.method === 'DELETE'),
      ).toBe(true);
    });
    expect(await screen.findByText('已删除：数学闯关.html')).toBeTruthy();
  });

  it('勾选后出现批量工具栏，一键收紧带全部选中 id 并清空选中', async () => {
    const fetchMock = mockCoursewareServer();
    render(<AdminCoursewarePolicyPanel lang="zh" />);
    await findByText('数学闯关.html');

    expect(screen.queryByTestId('courseware-batch-toolbar')).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: '选择课件 数学闯关.html' }));
    expect(await screen.findByTestId('courseware-batch-toolbar')).toBeTruthy();
    expect(screen.getByText('已选 1 项')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '选择本页全部' }));
    await waitFor(() => expect(screen.getByText('已选 3 项')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: '一键收紧' }));
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([url, init]) => url === '/api/courseware/policies/batch' && init?.method === 'POST',
      );
      expect(call).toBeTruthy();
      const body = JSON.parse(String(call?.[1]?.body)) as { ids: string[]; action: string };
      expect(body.action).toBe('tighten');
      expect([...body.ids].sort()).toEqual(['res_math_1', 'res_typing_2', 'res_typing_3']);
      expect(body).not.toHaveProperty('confirmEscalation');
    });

    expect(await screen.findByText('已更新 3 个课件（0 个已是目标值）')).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId('courseware-batch-toolbar')).toBeNull());
  });

  it('放开 https 需要确认：取消不发请求，确认后带 confirmEscalation', async () => {
    const fetchMock = mockCoursewareServer();
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<AdminCoursewarePolicyPanel lang="zh" />);
    await findByText('数学闯关.html');

    fireEvent.click(screen.getByRole('checkbox', { name: '选择课件 数学闯关.html' }));
    fireEvent.click(screen.getByRole('button', { name: '放开 https' }));
    expect(confirmSpy).toHaveBeenCalled();
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/courseware/policies/batch')).toBe(false);

    confirmSpy.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: '放开 https' }));
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([url, init]) => url === '/api/courseware/policies/batch' && init?.method === 'POST',
      );
      expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({
        action: 'network-https',
        confirmEscalation: true,
      });
    });
  });

  it('批量失败时展示服务端错误与缺失 id，选中态保留', async () => {
    mockCoursewareServer(rows, { totalGroups: 0, totalRows: 0 }, () => ({
      ok: false,
      status: 409,
      body: {
        success: false,
        code: 'COURSEWARE_BATCH_MISSING_IDS',
        error: '1 courseware id(s) no longer exist: ghost',
        missing: ['ghost'],
      },
    }));
    render(<AdminCoursewarePolicyPanel lang="zh" />);
    await findByText('数学闯关.html');

    fireEvent.click(screen.getByRole('checkbox', { name: '选择课件 数学闯关.html' }));
    fireEvent.click(screen.getByRole('button', { name: '一键收紧' }));

    expect(await screen.findByText(/缺失：ghost/)).toBeTruthy();
    expect(screen.getByTestId('courseware-batch-toolbar')).toBeTruthy();
    expect(screen.getByText('已选 1 项')).toBeTruthy();
  });
});
