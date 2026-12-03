/**
 * ResourcePicker：资源列表、选择回调、单 HTML / 文件夹上传与失败提示。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { ResourcePicker } from '../ResourcePicker';

const BASE_ROWS = [
  { id: 'res_1', name: '分数演示', type: 'html', created_at: 1700000000000 },
  { id: 'res_2', name: '几何实验室', type: 'folder', created_at: 1700000001000 },
];

describe('ResourcePicker', () => {
  const handlers = {
    list: vi.fn<(...args: unknown[]) => Promise<Response>>(),
    upload: vi.fn<(...args: unknown[]) => Promise<Response>>(),
  };

  const jsonResponse = (body: unknown, ok = true) => Promise.resolve({ ok, json: async () => body } as Response);

  beforeEach(() => {
    handlers.list.mockReset().mockImplementation(() => jsonResponse(BASE_ROWS));
    handlers.upload.mockReset().mockImplementation(() => jsonResponse({ id: 'res_new', name: '新课件', type: 'html' }));
    globalThis.fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/resources' && !init?.method) return handlers.list();
      if (url === '/api/resources' && init?.method === 'POST') return handlers.upload(init.body);
      return jsonResponse({ error: 'unexpected' }, false);
    }) as typeof fetch;
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('拉取资源列表并按 name 展示，选择时回填 id 与行数据', async () => {
    const onChange = vi.fn();
    render(<ResourcePicker value="" onChange={onChange} />);

    expect(await screen.findByRole('option', { name: /分数演示/ })).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'res_2' } });

    expect(onChange).toHaveBeenCalledWith('res_2', expect.objectContaining({ id: 'res_2', name: '几何实验室' }));
  });

  it('历史引用不在列表时仍保留可选项', async () => {
    render(<ResourcePicker value="res_old" onChange={vi.fn()} />);

    expect(await screen.findByRole('option', { name: /res_old（历史引用）/ })).toBeTruthy();
  });

  it('上传单 HTML 后写入系统资源库、自动选中并回调新 id', async () => {
    const onChange = vi.fn();
    const { container } = render(<ResourcePicker value="" onChange={onChange} />);
    await screen.findByRole('option', { name: /分数演示/ });

    const htmlInput = container.querySelector('input[accept=".html,.htm"]') as HTMLInputElement;
    fireEvent.change(htmlInput, {
      target: { files: [new File(['<html><body>ok</body></html>'], 'demo.html', { type: 'text/html' })] },
    });

    await waitFor(() =>
      expect(onChange).toHaveBeenCalledWith('res_new', expect.objectContaining({ name: '新课件', type: 'html' })),
    );
    expect(handlers.upload).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(handlers.upload.mock.calls[0][0]))).toEqual({
      name: 'demo.html',
      type: 'html',
      content: '<html><body>ok</body></html>',
    });
    expect(await screen.findByText(/已上传并加入系统资源库：新课件/)).toBeTruthy();
  });

  it('上传文件夹时按 {path, content} 数组写入 type=folder', async () => {
    handlers.upload.mockImplementationOnce(() => jsonResponse({ id: 'res_folder', name: 'demo', type: 'folder' }));
    const onChange = vi.fn();
    const { container } = render(<ResourcePicker value="" onChange={onChange} />);
    await screen.findByRole('option', { name: /分数演示/ });

    const entry = new File(['<html>hi</html>'], 'index.html', { type: 'text/html' });
    Object.defineProperty(entry, 'webkitRelativePath', { value: 'demo/index.html' });
    const folderInput = container.querySelector('input[multiple]') as HTMLInputElement;
    fireEvent.change(folderInput, { target: { files: [entry] } });

    await waitFor(() => expect(onChange).toHaveBeenCalledWith('res_folder', expect.anything()));
    const payload = JSON.parse(String(handlers.upload.mock.calls[0][0]));
    expect(payload).toMatchObject({ name: 'demo', type: 'folder' });
    expect(JSON.parse(payload.content)).toEqual([{ path: 'demo/index.html', content: '<html>hi</html>' }]);
  });

  it('拒绝非 HTML 单文件且不发起上传', async () => {
    const { container } = render(<ResourcePicker value="" onChange={vi.fn()} />);
    await screen.findByRole('option', { name: /分数演示/ });

    const htmlInput = container.querySelector('input[accept=".html,.htm"]') as HTMLInputElement;
    fireEvent.change(htmlInput, { target: { files: [new File(['text'], 'notes.txt', { type: 'text/plain' })] } });

    expect(await screen.findByText('仅支持 .html / .htm 单文件')).toBeTruthy();
    expect(handlers.upload).not.toHaveBeenCalled();
  });

  it('上传接口报错时展示服务端原因', async () => {
    handlers.upload.mockImplementationOnce(() => jsonResponse({ error: '资源名已存在' }, false));
    render(<ResourcePicker value="" onChange={vi.fn()} />);
    await screen.findByRole('option', { name: /分数演示/ });

    const htmlInput = document.querySelector('input[accept=".html,.htm"]') as HTMLInputElement;
    fireEvent.change(htmlInput, { target: { files: [new File(['<html></html>'], 'demo.html')] } });

    expect(await screen.findByText('资源名已存在')).toBeTruthy();
  });
});
