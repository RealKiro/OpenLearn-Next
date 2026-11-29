import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest';
import React from 'react';
import { render, cleanup } from '@testing-library/react';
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
    expect(container.querySelector('[data-wb-pagebar-position="hidden"]')).toBeTruthy();
    expect(container.querySelector('[data-wb-pagebar-position="top"]')).toBeNull();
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
