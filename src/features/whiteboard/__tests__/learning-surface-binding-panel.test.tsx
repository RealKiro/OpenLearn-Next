import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { LearningSurfaceBindingPanel } from '../components/LearningSurfaceBindingPanel';

const jsonResponse = (data: unknown, ok = true) => ({ ok, json: async () => data }) as unknown as Response;

let fetchSpy: ReturnType<typeof vi.fn>;

const baseRenderers = [
  {
    id: 'html_courseware',
    label: 'HTML 课件',
    execution: 'sandbox',
    sourceKinds: ['courseware', 'resource', 'inline'],
  },
];

describe('LearningSurfaceBindingPanel 资源选择', () => {
  beforeEach(() => {
    fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/learning-surface-renderers')) {
        return jsonResponse({ data: baseRenderers });
      }
      if (url === '/api/resources' && !init?.method) {
        return jsonResponse([{ id: 'res-1', name: '资源一', type: 'html' }]);
      }
      if (url === '/api/resources' && init?.method === 'POST') {
        return jsonResponse({ id: 'res-new', name: '新上传资源', type: 'html' });
      }
      if (url.includes('/api/courseware')) {
        return jsonResponse([{ id: 'cw-1', uuid: 'uuid-1', name: '课件一', type: 'html', entry: 'index.html' }]);
      }
      if (url === '/api/learning-surfaces' && init?.method === 'POST') {
        return jsonResponse({ id: 'new-surface' });
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  const renderPanel = (onBound = vi.fn()) =>
    render(
      <LearningSurfaceBindingPanel lessonId="lesson-1" elementId="element-1" onBound={onBound} onUnbound={vi.fn()} />,
    );

  const switchToResource = async () => {
    await screen.findByText('HTML 课件');
    const sourceKindSelect = screen.getByText('内容来源').parentElement?.querySelector('select') as HTMLSelectElement;
    fireEvent.change(sourceKindSelect, { target: { value: 'resource' } });
    expect(sourceKindSelect.value).toBe('resource');
    await screen.findByRole('button', { name: '上传 HTML' });
  };

  it('课件来源使用课件选择器，不再手填 UUID', async () => {
    renderPanel();
    expect(await screen.findByText('请选择互动课件')).toBeTruthy();
    expect(screen.queryByPlaceholderText('courseware uuid')).toBeNull();
  });

  it('资源来源从 ResourcePicker 选择，并把 id 写入绑定', async () => {
    const onBound = vi.fn();
    renderPanel(onBound);
    await switchToResource();

    expect(await screen.findByText('资源一（HTML）')).toBeTruthy();
    const resourceSelect = screen.getByText('请选择资源库资源').closest('select') as HTMLSelectElement;
    fireEvent.change(resourceSelect, { target: { value: 'res-1' } });
    fireEvent.click(screen.getByRole('button', { name: '绑定内容' }));

    await waitFor(() => expect(onBound).toHaveBeenCalledWith({ surfaceId: 'new-surface' }));
    const post = fetchSpy.mock.calls.find(
      ([url, init]) => String(url) === '/api/learning-surfaces' && init?.method === 'POST',
    );
    const body = JSON.parse((post?.[1] as RequestInit).body as string) as {
      contentRef: { source: { kind: string; id?: string } };
    };
    expect(body.contentRef.source).toEqual({ kind: 'resource', id: 'res-1' });
  });

  it('在面板内上传 HTML 后自动选中新资源并一步绑定', async () => {
    const onBound = vi.fn();
    const { container } = renderPanel(onBound);
    await switchToResource();

    const htmlInput = container.querySelector('input[accept=".html,.htm"]') as HTMLInputElement;
    fireEvent.change(htmlInput, { target: { files: [new File(['<html>ok</html>'], 'new.html')] } });

    await waitFor(() =>
      expect(
        fetchSpy.mock.calls.some(([url, init]) => String(url) === '/api/resources' && init?.method === 'POST'),
      ).toBe(true),
    );
    const resourceSelect = screen.getByText('请选择资源库资源').closest('select') as HTMLSelectElement;
    await waitFor(() => expect(resourceSelect.value).toBe('res-new'));

    fireEvent.click(screen.getByRole('button', { name: '绑定内容' }));
    await waitFor(() => expect(onBound).toHaveBeenCalledWith({ surfaceId: 'new-surface' }));
    const post = fetchSpy.mock.calls.find(
      ([url, init]) => String(url) === '/api/learning-surfaces' && init?.method === 'POST',
    );
    const body = JSON.parse((post?.[1] as RequestInit).body as string) as {
      contentRef: { source: { kind: string; id?: string } };
    };
    expect(body.contentRef.source).toEqual({ kind: 'resource', id: 'res-new' });
  });

  it('已绑定内容读取失败时给出可见错误', async () => {
    fetchSpy.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/learning-surfaces/surface-1')) return jsonResponse({}, false);
      if (url.includes('/api/learning-surface-renderers')) {
        return jsonResponse({
          data: [{ id: 'html_courseware', label: 'X', execution: 'sandbox', sourceKinds: ['courseware'] }],
        });
      }
      return jsonResponse([]);
    });

    render(
      <LearningSurfaceBindingPanel
        lessonId="lesson-1"
        elementId="element-1"
        surfaceId="surface-1"
        onBound={vi.fn()}
        onUnbound={vi.fn()}
      />,
    );

    expect(await screen.findByText(/已绑定内容读取失败/)).toBeTruthy();
  });
});
