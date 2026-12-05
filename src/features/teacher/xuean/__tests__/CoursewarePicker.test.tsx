/**
 * CoursewarePicker：课件列表、搜索、上传、导入期策略设置与 ZIP 入口确认。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { CoursewarePicker } from '../CoursewarePicker';

type Route = { ok: boolean; body: unknown };

function response(route: Route = { ok: true, body: [] }) {
  return Promise.resolve({ ok: route.ok, json: async () => route.body } as Response);
}

const BASE_ROWS = [
  { id: 'cw_1', uuid: 'u1', name: '分数演示', type: 'html', entry: 'index.html', size_bytes: 1536 },
  { id: 'cw_2', uuid: 'u2', name: '几何实验室', type: 'folder', entry: 'main.html', size_bytes: 2 * 1024 * 1024 },
];

describe('CoursewarePicker', () => {
  const handlers = {
    list: vi.fn<(...args: unknown[]) => Promise<Response>>(),
    upload: vi.fn<(...args: unknown[]) => Promise<Response>>(),
    confirm: vi.fn<(...args: unknown[]) => Promise<Response>>(),
  };

  beforeEach(() => {
    handlers.list.mockReset().mockImplementation(() => response({ ok: true, body: BASE_ROWS }));
    handlers.upload.mockReset();
    handlers.confirm.mockReset();
    globalThis.fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/courseware' && (!init || !init.method)) return handlers.list();
      if (url === '/api/courseware/upload') return handlers.upload(init?.body);
      if (url === '/api/courseware/confirm') return handlers.confirm(init?.body);
      return response({ ok: false, body: { error: 'unexpected' } });
    }) as typeof fetch;
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  /** 选文件后进入策略步骤；点「上传并应用策略」才真正发起上传。 */
  const pickFileAndConfirmPolicy = async (file: File, container: HTMLElement) => {
    fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, {
      target: { files: [file] },
    });
    const uploadButton = await screen.findByRole('button', { name: '上传并应用策略' });
    fireEvent.click(uploadButton);
  };

  it('加载课件列表并在选择时回调 uuid 与行数据', async () => {
    const onChange = vi.fn();
    render(<CoursewarePicker value="" onChange={onChange} />);

    expect(await screen.findByRole('option', { name: /分数演示/ })).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'u2' } });

    expect(onChange).toHaveBeenCalledWith('u2', expect.objectContaining({ name: '几何实验室' }));
  });

  it('选项里带上课件大小（迁移 089 的元数据）', async () => {
    render(<CoursewarePicker value="" onChange={vi.fn()} />);

    expect(await screen.findByRole('option', { name: /分数演示（HTML · 1\.5 KB）/ })).toBeTruthy();
    expect(screen.getByRole('option', { name: /几何实验室（ZIP 包 · 2 MB）/ })).toBeTruthy();
  });

  it('按关键字搜索课件', async () => {
    render(<CoursewarePicker value="" onChange={vi.fn()} />);
    await screen.findByRole('option', { name: /分数演示/ });

    fireEvent.change(screen.getByPlaceholderText('搜索课件名称'), { target: { value: '几何' } });

    expect(screen.queryByRole('option', { name: /分数演示/ })).toBeNull();
    expect(screen.getByRole('option', { name: /几何实验室/ })).toBeTruthy();
  });

  it('上传 HTML 课件后自动选中并回调', async () => {
    handlers.upload.mockImplementationOnce(() =>
      response({ ok: true, body: { success: true, id: 'cw_new', uuid: 'u_new', name: '新课件', entry: 'index.html' } }),
    );
    const onChange = vi.fn();
    const { container } = render(<CoursewarePicker value="" onChange={onChange} />);
    await screen.findByRole('option', { name: /分数演示/ });

    await pickFileAndConfirmPolicy(new File(['<html></html>'], 'demo.html', { type: 'text/html' }), container);

    await waitFor(() =>
      expect(onChange).toHaveBeenCalledWith('u_new', expect.objectContaining({ name: '新课件', type: 'html' })),
    );
    expect(handlers.upload).toHaveBeenCalledTimes(1);
  });

  it('导入前先弹一次策略设置，默认关闭自动提交、仅同源', async () => {
    const { container } = render(<CoursewarePicker value="" onChange={vi.fn()} />);
    await screen.findByRole('option', { name: /分数演示/ });

    fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, {
      target: { files: [new File(['<html></html>'], 'demo.html', { type: 'text/html' })] },
    });

    // 选文件时**不**直接上传：先停在策略这一步
    expect(handlers.upload).not.toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: '上传并应用策略' })).toBeTruthy();

    const autoSubmit = screen.getByRole('combobox', { name: '自动提交' }) as HTMLSelectElement;
    const network = screen.getByRole('combobox', { name: '网络范围' }) as HTMLSelectElement;
    expect(autoSubmit.value).toBe('off');
    expect(network.value).toBe('self');
  });

  it('策略默认关闭自动提交、仅同源，与系统设置一致', async () => {
    handlers.upload.mockImplementationOnce(() =>
      response({ ok: true, body: { success: true, id: 'cw_new', uuid: 'u_new', name: '新课件', entry: 'index.html' } }),
    );
    const { container } = render(<CoursewarePicker value="" onChange={vi.fn()} />);
    await screen.findByRole('option', { name: /分数演示/ });

    fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, {
      target: { files: [new File(['<html></html>'], 'demo.html', { type: 'text/html' })] },
    });
    await screen.findByRole('button', { name: '上传并应用策略' });
    fireEvent.click(screen.getByRole('button', { name: '上传并应用策略' }));

    await waitFor(() => expect(handlers.upload).toHaveBeenCalledTimes(1));
    expect(JSON.parse(String(handlers.upload.mock.calls[0][0]))).toMatchObject({
      policy: { autoSubmit: 'off', network: 'self' },
    });
  });

  it('导入时可改策略，改完随创建请求一起提交', async () => {
    handlers.upload.mockImplementationOnce(() =>
      response({ ok: true, body: { success: true, id: 'cw_new', uuid: 'u_new', name: '新课件', entry: 'index.html' } }),
    );
    const { container } = render(<CoursewarePicker value="" onChange={vi.fn()} />);
    await screen.findByRole('option', { name: /分数演示/ });

    fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, {
      target: { files: [new File(['<html></html>'], 'demo.html', { type: 'text/html' })] },
    });
    await screen.findByRole('button', { name: '上传并应用策略' });

    fireEvent.change(screen.getByRole('combobox', { name: '自动提交' }), { target: { value: 'on' } });
    // 开启自动提交给出与系统设置一致的风险提示
    expect(screen.getByText(/宿主会在检测到成绩时替学生提交/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '上传并应用策略' }));

    await waitFor(() => expect(handlers.upload).toHaveBeenCalledTimes(1));
    expect(JSON.parse(String(handlers.upload.mock.calls[0][0]))).toMatchObject({
      policy: { autoSubmit: 'on', network: 'self' },
    });
  });

  it('放开 https 需要二次确认；取消则不上传', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { container } = render(<CoursewarePicker value="" onChange={vi.fn()} />);
    await screen.findByRole('option', { name: /分数演示/ });

    fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, {
      target: { files: [new File(['<html></html>'], 'demo.html', { type: 'text/html' })] },
    });
    await screen.findByRole('button', { name: '上传并应用策略' });

    fireEvent.change(screen.getByRole('combobox', { name: '网络范围' }), { target: { value: 'https' } });
    expect(screen.getByText(/学生作答数据可能离开本平台/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '上传并应用策略' }));

    expect(confirmSpy).toHaveBeenCalled();
    expect(handlers.upload).not.toHaveBeenCalled();
  });

  it('确认后放开 https 会带上 confirmEscalation', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    handlers.upload.mockImplementationOnce(() =>
      response({ ok: true, body: { success: true, id: 'cw_new', uuid: 'u_new', name: '新课件', entry: 'index.html' } }),
    );
    const { container } = render(<CoursewarePicker value="" onChange={vi.fn()} />);
    await screen.findByRole('option', { name: /分数演示/ });

    fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, {
      target: { files: [new File(['<html></html>'], 'demo.html', { type: 'text/html' })] },
    });
    await screen.findByRole('button', { name: '上传并应用策略' });

    fireEvent.change(screen.getByRole('combobox', { name: '网络范围' }), { target: { value: 'https' } });
    fireEvent.click(screen.getByRole('button', { name: '上传并应用策略' }));

    await waitFor(() => expect(handlers.upload).toHaveBeenCalledTimes(1));
    expect(confirmSpy).toHaveBeenCalled();
    expect(JSON.parse(String(handlers.upload.mock.calls[0][0]))).toMatchObject({
      policy: { autoSubmit: 'off', network: 'https' },
      confirmEscalation: true,
    });
  });

  it('ZIP 多入口时先选择入口再 confirm，策略随请求带过去', async () => {
    handlers.upload.mockImplementationOnce(() =>
      response({
        ok: true,
        body: {
          success: true,
          need_select_entry: true,
          uuid: 'u_zip',
          name: '压缩课件',
          candidates: ['a.html', 'b.html'],
        },
      }),
    );
    handlers.confirm.mockImplementationOnce(() =>
      response({ ok: true, body: { success: true, id: 'cw_zip', uuid: 'u_zip', name: '压缩课件', entry: 'b.html' } }),
    );
    const onChange = vi.fn();
    const { container } = render(<CoursewarePicker value="" onChange={onChange} />);
    await screen.findByRole('option', { name: /分数演示/ });

    await pickFileAndConfirmPolicy(new File(['zip'], 'pack.zip', { type: 'application/zip' }), container);

    expect(await screen.findByText('ZIP 中有多个入口页，请选择要展示的页面：')).toBeTruthy();
    fireEvent.change(screen.getAllByRole('combobox')[1], { target: { value: 'b.html' } });
    fireEvent.click(screen.getByRole('button', { name: '确认入口' }));

    await waitFor(() => expect(handlers.confirm).toHaveBeenCalledTimes(1));
    expect(JSON.parse(String(handlers.confirm.mock.calls[0][0]))).toEqual({
      uuid: 'u_zip',
      name: '压缩课件',
      entry: 'b.html',
      policy: { autoSubmit: 'off', network: 'self' },
    });
    await waitFor(() =>
      expect(onChange).toHaveBeenCalledWith('u_zip', expect.objectContaining({ entry: 'b.html', type: 'folder' })),
    );
  });

  it('拒绝不支持的扩展名且不上传', async () => {
    const { container } = render(<CoursewarePicker value="" onChange={vi.fn()} />);
    await screen.findByRole('option', { name: /分数演示/ });

    fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, {
      target: { files: [new File(['text'], 'notes.txt', { type: 'text/plain' })] },
    });

    expect(await screen.findByText('仅支持 .html / .htm / .zip 课件')).toBeTruthy();
    expect(handlers.upload).not.toHaveBeenCalled();
  });

  it('命中相同内容时提示复用，复用不新建行且直接回调已有 uuid', async () => {
    handlers.upload.mockImplementationOnce(() =>
      response({
        ok: false,
        body: {
          success: false,
          code: 'COURSEWARE_DUPLICATE',
          error: '已存在相同内容的课件',
          duplicate: {
            id: 'cw_1',
            uuid: 'u1',
            name: '分数演示',
            type: 'html',
            entry: 'index.html',
            uploaderName: '王老师',
            createdAt: 1764833637000,
          },
        },
      }),
    );
    const onChange = vi.fn();
    const { container } = render(<CoursewarePicker value="" onChange={onChange} />);
    await screen.findByRole('option', { name: /分数演示/ });

    await pickFileAndConfirmPolicy(new File(['<html></html>'], 'demo.html', { type: 'text/html' }), container);

    const prompt = await screen.findByRole('status');
    expect(prompt.textContent).toContain('已存在相同内容的课件：分数演示');
    expect(prompt.textContent).toContain('王老师');
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '复用已有课件' }));
    expect(onChange).toHaveBeenCalledWith('u1', expect.objectContaining({ id: 'cw_1', uuid: 'u1', type: 'html' }));
    // 复用路径不应重发上传，也不应再带策略（沿用已有课件策略）
    expect(handlers.upload).toHaveBeenCalledTimes(1);
  });

  it('选择「仍然上传新副本」时带 allowDuplicate 与同一策略重发', async () => {
    handlers.upload
      .mockImplementationOnce(() =>
        response({
          ok: false,
          body: {
            success: false,
            code: 'COURSEWARE_DUPLICATE',
            error: '已存在相同内容的课件',
            duplicate: { id: 'cw_1', uuid: 'u1', name: '分数演示', type: 'html', entry: 'index.html' },
          },
        }),
      )
      .mockImplementationOnce(() =>
        response({ ok: true, body: { success: true, id: 'cw_dup', uuid: 'u_dup', name: 'demo', entry: 'index.html' } }),
      );
    const onChange = vi.fn();
    const { container } = render(<CoursewarePicker value="" onChange={onChange} />);
    await screen.findByRole('option', { name: /分数演示/ });

    await pickFileAndConfirmPolicy(new File(['<html></html>'], 'demo.html', { type: 'text/html' }), container);
    await screen.findByRole('status');

    fireEvent.click(screen.getByRole('button', { name: '仍然上传新副本' }));

    await waitFor(() => expect(handlers.upload).toHaveBeenCalledTimes(2));
    expect(JSON.parse(String(handlers.upload.mock.calls[1][0]))).toMatchObject({
      name: 'demo',
      filename: 'demo.html',
      allowDuplicate: true,
      policy: { autoSubmit: 'off', network: 'self' },
    });
    await waitFor(() => expect(onChange).toHaveBeenCalledWith('u_dup', expect.objectContaining({ id: 'cw_dup' })));
  });
});
