import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import type { SurfaceRendererProps } from '../types';
import SandboxSurfaceRenderer from '../renderers/SandboxSurfaceRenderer';

type SurfaceEvent = {
  event: 'ready' | 'progress' | 'submit' | 'finish' | 'error';
  payload: Record<string, unknown>;
};
let captured: ((event: SurfaceEvent) => void) | undefined;

vi.mock('../../../components/PluginSandboxIframeView', () => ({
  PluginSandboxIframeView: (props: { onSurfaceEvent: (event: SurfaceEvent) => void }) => {
    captured = props.onSurfaceEvent;
    return <div data-testid="plugin-sandbox" />;
  },
}));

const renderer = {
  id: 'plugin-renderer',
  execution: 'sandbox' as const,
  attemptMode: 'surface' as const,
  capabilities: ['submittable'],
  sourceKinds: ['activity'],
  sandbox: { pluginId: 'ext-demo', view: 'surface.html' },
};

function createProps(overrides: Partial<SurfaceRendererProps> = {}): SurfaceRendererProps {
  return {
    surfaceId: 'surface-1',
    contentRef: { rendererId: 'plugin-renderer', source: { kind: 'activity', id: 'act-1' } },
    lessonId: 'lesson-1',
    hostId: 'element-1',
    preview: false,
    capabilities: ['submittable'],
    attempt: null,
    readOnly: false,
    onProgress: vi.fn(),
    onSubmit: vi.fn(),
    ...overrides,
  };
}

describe('SandboxSurfaceRenderer 事件转发', () => {
  beforeEach(() => {
    captured = undefined;
  });

  it('submit 透传 completion 与 coursewareAttemptId', () => {
    const props = createProps();
    render(<SandboxSurfaceRenderer renderer={renderer} props={props} />);

    captured?.({
      event: 'submit',
      payload: { autoScore: 80, maxScore: 100, completion: 0.6, coursewareAttemptId: 'att-bridge-1' },
    });

    expect(props.onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        autoScore: 80,
        maxScore: 100,
        completion: 0.6,
        coursewareAttemptId: 'att-bridge-1',
      }),
    );
  });

  it('completion 按百分制归一化，越界收口，非法值不上报', () => {
    const props = createProps();
    render(<SandboxSurfaceRenderer renderer={renderer} props={props} />);

    captured?.({ event: 'submit', payload: { completion: 75, coursewareAttemptId: 123 } });
    expect(props.onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ completion: 0.75 }));
    expect((props.onSubmit as ReturnType<typeof vi.fn>).mock.calls[0][0].coursewareAttemptId).toBeUndefined();

    captured?.({ event: 'submit', payload: { completion: 150 } });
    expect((props.onSubmit as ReturnType<typeof vi.fn>).mock.calls[1][0].completion).toBe(1);

    captured?.({ event: 'submit', payload: { completion: 'bad' } });
    expect((props.onSubmit as ReturnType<typeof vi.fn>).mock.calls[2][0].completion).toBeUndefined();
  });

  it('finish 与 submit 走同一提交路径', () => {
    const props = createProps();
    render(<SandboxSurfaceRenderer renderer={renderer} props={props} />);

    captured?.({ event: 'finish', payload: { autoScore: 70, completion: 0.8 } });
    expect(props.onSubmit).toHaveBeenCalledWith(expect.objectContaining({ autoScore: 70, completion: 0.8 }));
  });

  it('ready 标记就绪，error 只显示可读提示不泄漏内部码', async () => {
    const props = createProps();
    const { container } = render(<SandboxSurfaceRenderer renderer={renderer} props={props} />);

    captured?.({ event: 'ready', payload: {} });
    await waitFor(() => expect(container.querySelector('[data-surface-ready]')).toBeTruthy());

    captured?.({ event: 'error', payload: { code: 'INTERNAL_500', message: '暂时无法加载' } });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('暂时无法加载');
    expect(alert.textContent).not.toContain('INTERNAL_500');
  });

  it('未声明 submittable 时忽略 submit 事件', () => {
    const props = createProps({ capabilities: [] });
    const { container } = render(<SandboxSurfaceRenderer renderer={renderer} props={props} />);

    captured?.({ event: 'submit', payload: { completion: 1 } });
    expect(props.onSubmit).not.toHaveBeenCalled();
    expect(container.querySelector('[data-surface-capabilities]')).toBeNull();
  });

  it('只读态不转发事件', () => {
    const props = createProps({ readOnly: true });
    render(<SandboxSurfaceRenderer renderer={renderer} props={props} />);

    captured?.({ event: 'submit', payload: { completion: 1 } });
    expect(props.onSubmit).not.toHaveBeenCalled();
  });
});
