import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest';
import React from 'react';
import { render, cleanup, fireEvent, screen } from '@testing-library/react';
import { DEFAULT_LAYOUTS, resolveSafeLayouts } from '../../../../packages/core/themes/theme-spec';
import { useThemeStore } from '../../../store/themeStore';

/**
 * Issue IKVM1N：主题包 `layouts.whiteboard` 声明式白板容器布局。
 *
 * 这里锁定「主题 → 白板 DOM 容器」的接线：工具栏停靠位置、分页条位置、
 * 网格默认显隐与属性栏位置都必须由 `resolvedLayouts.whiteboard` 驱动，
 * 且未声明该键时保持原有布局。
 */

vi.mock('react-konva', () => {
  const stub = (name: string) =>
    function KonvaStub({ children, ...rest }: React.PropsWithChildren<Record<string, unknown>>) {
      return (
        <div data-konva={name} {...rest}>
          {children}
        </div>
      );
    };
  return {
    Stage: stub('Stage'),
    Layer: stub('Layer'),
    Group: stub('Group'),
    Rect: stub('Rect'),
    Circle: stub('Circle'),
    Line: stub('Line'),
    Text: stub('Text'),
  };
});

vi.mock('react-konva-utils', () => ({
  Html: ({ children }: React.PropsWithChildren) => <div data-konva="Html">{children}</div>,
}));

vi.mock('pptx-react-viewer', () => ({ PowerPointViewer: () => <div data-testid="mock-pptx-viewer" /> }));
vi.mock('pptx-react-viewer/styles', () => ({}));

vi.mock('../../../plugin-host/extension-point-renderer', () => ({
  ExtensionPointRenderer: () => <div data-testid="mock-extension-point" />,
}));

const { fakeSocket } = vi.hoisted(() => ({
  fakeSocket: { id: 'sock-1', emit: vi.fn(), on: vi.fn(), off: vi.fn() },
}));

vi.mock('../../../services/socket-service', () => ({
  getSocketInstance: () => fakeSocket,
}));

import { InteractiveWhiteboard } from '../InteractiveWhiteboard';
import { WhiteboardPageBarPortalProvider } from '../page-bar-portal';

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, value: 802 });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, value: 602 });
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    private cb: (entries: unknown[]) => void;
    constructor(cb: (entries: unknown[]) => void) {
      this.cb = cb;
    }
    observe(target: Element) {
      this.cb([{ target }]);
    }
    unobserve() {}
    disconnect() {}
  };
});

beforeEach(() => {
  useThemeStore.setState({ resolvedLayouts: DEFAULT_LAYOUTS });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useThemeStore.setState({ resolvedLayouts: DEFAULT_LAYOUTS });
});

function renderBoard() {
  return render(
    <InteractiveWhiteboard
      lessonId="l1"
      elements={[]}
      userRole="teacher"
      readOnly={false}
      onElementAdd={vi.fn(async () => {})}
      onRefresh={vi.fn()}
    />,
  );
}

describe('InteractiveWhiteboard theme layout wiring (IKVM1N)', () => {
  it('未声明 layouts.whiteboard 时保持顶栏 + 右侧属性栏 + 网格开启', () => {
    const { container } = renderBoard();
    const root = container.firstElementChild as HTMLElement;

    expect(root.dataset.wbThemeToolbar).toBe('top');
    expect(root.dataset.wbPropertyPanel).toBe('side');
    expect(root.dataset.wbGrid).toBe('on');

    const toolbar = container.querySelector('[data-wb-toolbar-orientation]') as HTMLElement;
    expect(toolbar.dataset.wbToolbarOrientation).toBe('horizontal');

    const viewport = container.querySelector('[data-testid="whiteboard-canvas-viewport"]') as HTMLElement;
    expect(viewport.style.backgroundImage).toContain('radial-gradient');
  });

  it('主题声明后工具栏左停靠、分页条隐藏、网格关闭', () => {
    useThemeStore.setState({
      resolvedLayouts: resolveSafeLayouts({
        whiteboard: {
          toolbarPosition: 'left',
          pageBarPosition: 'hidden',
          outlineDrawer: 'docked',
          propertyPanel: 'hidden',
          showGrid: false,
          showMinimap: false,
        },
      }),
    });

    const { container } = renderBoard();
    const root = container.firstElementChild as HTMLElement;

    expect(root.dataset.wbThemeToolbar).toBe('left');
    expect(root.dataset.wbPropertyPanel).toBe('hidden');
    expect(root.dataset.wbGrid).toBe('off');

    const toolbar = container.querySelector('[data-wb-toolbar-orientation]') as HTMLElement;
    expect(toolbar.dataset.wbToolbarOrientation).toBe('vertical');
    expect(toolbar.className).toContain('border-r');

    const viewport = container.querySelector('[data-testid="whiteboard-canvas-viewport"]') as HTMLElement;
    expect(viewport.style.backgroundImage).toBe('none');

    // 完整分页条收起，但最小翻页控件仍在
    const pager = container.querySelector('[data-wb-pagebar-position="hidden"]') as HTMLElement;
    expect(pager).toBeTruthy();
    expect(pager.className).not.toContain('absolute');
    expect(viewport.contains(pager)).toBe(false);
    expect(container.querySelector('[data-wb-pagebar-position="top"]')).toBeNull();
  });

  it('分页条渲染在画布视口之外，不遮挡白板内容（IKZ588）', () => {
    const { container } = renderBoard();
    const viewport = container.querySelector('[data-testid="whiteboard-canvas-viewport"]') as HTMLElement;
    const band = container.querySelector('[data-wb-pagebar-band="top"]') as HTMLElement;
    const bar = container.querySelector('[data-wb-pagebar-position="top"]') as HTMLElement;

    expect(band).toBeTruthy();
    expect(bar).toBeTruthy();
    expect(band.contains(bar)).toBe(true);
    expect(viewport.contains(bar)).toBe(false);
    // 顶部条带必须排在画布视口之前，把垂直空间让出来
    expect(band.compareDocumentPosition(viewport) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('主题声明分页条置底时同样落在画布视口之外（IKZ588）', () => {
    useThemeStore.setState({
      resolvedLayouts: resolveSafeLayouts({ whiteboard: { pageBarPosition: 'bottom' } }),
    });
    const { container } = renderBoard();
    const viewport = container.querySelector('[data-testid="whiteboard-canvas-viewport"]') as HTMLElement;
    const band = container.querySelector('[data-wb-pagebar-band="bottom"]') as HTMLElement;
    const bar = container.querySelector('[data-wb-pagebar-position="bottom"]') as HTMLElement;

    expect(band).toBeTruthy();
    expect(bar).toBeTruthy();
    expect(viewport.contains(bar)).toBe(false);
    expect(viewport.compareDocumentPosition(band) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('悬浮工具栏 + 底部分页条时条带预留避让间距（IKZ588）', () => {
    useThemeStore.setState({
      resolvedLayouts: resolveSafeLayouts({
        whiteboard: { toolbarPosition: 'floating', pageBarPosition: 'bottom' },
      }),
    });
    const { container } = renderBoard();
    const band = container.querySelector('[data-wb-pagebar-band="bottom"]') as HTMLElement;

    expect(band).toBeTruthy();
    // 悬浮工具栏锚定画布容器底部，分页条条带必须留出 ≥ 工具栏高度的下内边距
    expect(band.className).toContain('pb-20');
    expect(band.querySelector('[data-wb-pagebar-position="bottom"]')).toBeTruthy();
  });

  it('宿主提供顶栏槽位时分页条 portal 进该行，不再占用画布外条带（IKZ588 后续）', () => {
    const host = document.createElement('div');
    host.dataset.wbPagebarHost = 'true';
    document.body.appendChild(host);
    try {
      const { container } = render(
        <WhiteboardPageBarPortalProvider value={host}>
          <InteractiveWhiteboard
            lessonId="l1"
            elements={[]}
            userRole="teacher"
            readOnly={false}
            onElementAdd={vi.fn(async () => {})}
            onRefresh={vi.fn()}
          />
        </WhiteboardPageBarPortalProvider>,
      );

      const bar = host.querySelector('[data-wb-pagebar-position="top"]') as HTMLElement;
      expect(bar).toBeTruthy();
      // 白板自身不再渲染顶部条带，避免多出一条空白行
      expect(container.querySelector('[data-wb-pagebar-band]')).toBeNull();
      expect(container.querySelector('[data-wb-pagebar-position="top"]')).toBeNull();
    } finally {
      host.remove();
    }
  });

  it('主题声明分页条置底时仍保留下沿条带，不被顶栏槽位接管（IKZ588 后续）', () => {
    useThemeStore.setState({
      resolvedLayouts: resolveSafeLayouts({ whiteboard: { pageBarPosition: 'bottom' } }),
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    try {
      const { container } = render(
        <WhiteboardPageBarPortalProvider value={host}>
          <InteractiveWhiteboard
            lessonId="l1"
            elements={[]}
            userRole="teacher"
            readOnly={false}
            onElementAdd={vi.fn(async () => {})}
            onRefresh={vi.fn()}
          />
        </WhiteboardPageBarPortalProvider>,
      );

      expect(host.querySelector('[data-wb-pagebar-position]')).toBeNull();
      expect(container.querySelector('[data-wb-pagebar-band="bottom"]')).toBeTruthy();
    } finally {
      host.remove();
    }
  });

  it('大纲抽屉仍锚定在画布视口内，定位不被分页条条带改变（IKZ588）', () => {
    const { container } = renderBoard();
    const viewport = container.querySelector('[data-testid="whiteboard-canvas-viewport"]') as HTMLElement;

    fireEvent.click(screen.getByTitle('页面大纲与预览 (Pages Outline)'));

    const drawer = container.querySelector('[data-wb-outline-drawer]') as HTMLElement;
    expect(drawer).toBeTruthy();
    expect(viewport.contains(drawer)).toBe(true);
  });

  it('属性栏声明为底部时由外层容器标记（不占右侧列）', () => {
    useThemeStore.setState({
      resolvedLayouts: resolveSafeLayouts({ whiteboard: { propertyPanel: 'bottom' } }),
    });

    const { container } = renderBoard();
    const root = container.firstElementChild as HTMLElement;
    expect(root.dataset.wbPropertyPanel).toBe('bottom');
  });
});
