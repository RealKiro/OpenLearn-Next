import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import React from 'react';
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react';

/**
 * 教师端「最大化组件」→ 学生端视图同步 的回归测试。
 *
 * 约定：
 *   - 教师端（LiveClassroomView，broadcastFullscreen）最大化 / 退出最大化时
 *     广播 `whiteboard-update { type: 'fullscreen-change', payload: { elementId } }`；
 *   - 教师端离开白板（切 Tab / 换课节 / 卸载）时广播 elementId: null，
 *     避免学生被永久卡在无法自行退出的全屏里；
 *   - 学生端（followRemoteFullscreen）跟随该视图，且不可在本地关闭。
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
import { whiteboardViewStore } from '../../../store/whiteboardViewStore';

const QUIZ_ELEMENT = {
  id: 'el-quiz-1',
  type: 'quiz',
  data: JSON.stringify({ question: '1 + 1 = ?', options: ['1', '2'] }),
};

// 板上带「全屏」按钮的元素（assignment 分支）；quiz 在板上不渲染任何内容，
// 只存在全屏渲染器，因此分别用于验证「广播」与「同步视图内容」。
const ASSIGNMENT_ELEMENT = {
  id: 'el-assign-1',
  type: 'assignment',
  data: JSON.stringify({ title: 'HW1', description: 'D1', x: 20, y: 20, width: 400, height: 300 }),
};

const ELEMENTS = [ASSIGNMENT_ELEMENT, QUIZ_ELEMENT];

beforeAll(() => {
  // jsdom 没有 ResizeObserver；且 offsetWidth/offsetHeight 恒为 0，
  // 会导致画布尺寸为 0、元素与全屏遮罩都不渲染。
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 1024 });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 768 });
  // 全屏内容区用 clientWidth/clientHeight 实测尺寸（jsdom 恒为 0），
  // 不桩化则承载 konva 节点的 Stage 会因 0 尺寸不挂载
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 900 });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 600 });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  whiteboardViewStore.getState().setRemoteFullscreenElementId(null);
  whiteboardViewStore.getState().setRemoteFillElementId(null);
});

/** 铺满白板要贴合画布视口矩形；jsdom 里 getBoundingClientRect 恒为 0，需桩一个有尺寸的矩形 */
async function withViewportRect(run: () => Promise<void> | void) {
  const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    top: 0,
    left: 0,
    width: 800,
    height: 600,
    right: 800,
    bottom: 600,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect);
  try {
    await run();
  } finally {
    spy.mockRestore();
  }
}

function renderBoard(props: Record<string, unknown> = {}) {
  const utils = render(
    <InteractiveWhiteboard
      lessonId="l1"
      elements={ELEMENTS}
      onElementAdd={vi.fn(async () => {})}
      onRefresh={vi.fn()}
      {...props}
    />,
  );
  // 让画布拿到非零尺寸（白板通过 window resize 兜底测量）
  act(() => {
    window.dispatchEvent(new Event('resize'));
  });
  return utils;
}

/** 收集本次渲染期间发出的 teacher-broadcast-fullscreen 事件的 elementId */
const fullscreenEmissions = () =>
  fakeSocket.emit.mock.calls
    .filter(([evt]) => evt === 'teacher-broadcast-fullscreen')
    .map(([, data]) => (data as { elementId: string | null }).elementId);

/** 收集广播的完整载荷 */
const fullscreenPayloads = () =>
  fakeSocket.emit.mock.calls.filter(([evt]) => evt === 'teacher-broadcast-fullscreen').map(([, data]) => data);

describe('教师端最大化 → 学生端同步', () => {
  describe('教师端广播（broadcastFullscreen）', () => {
    it('emits fullscreen-change with the element id when the teacher maximizes', () => {
      renderBoard({ userRole: 'teacher', broadcastFullscreen: true });

      fireEvent.click(screen.getAllByTitle('白板全屏（组件在画布内最大化）')[0]);

      expect(fullscreenEmissions()).toEqual(['el-assign-1']);
    });

    it('carries the lessonId and broadcast class id so class-room delivery works', () => {
      renderBoard({ userRole: 'teacher', broadcastFullscreen: true, fullscreenBroadcastClassId: 'c1' });

      fireEvent.click(screen.getAllByTitle('白板全屏（组件在画布内最大化）')[0]);

      // payload 现在带 mode 区分「白板全屏」与「整个浏览器全屏」，用包含性断言
      expect(fullscreenPayloads()).toEqual([
        expect.objectContaining({ classId: 'c1', lessonId: 'l1', elementId: 'el-assign-1', mode: 'board' }),
      ]);
    });

    it('emits fullscreen-change null when the teacher closes the fullscreen overlay', () => {
      renderBoard({ userRole: 'teacher', broadcastFullscreen: true });

      fireEvent.click(screen.getAllByTitle('白板全屏（组件在画布内最大化）')[0]);
      fakeSocket.emit.mockClear();

      fireEvent.click(screen.getByText('退出全屏'));

      expect(fullscreenEmissions()).toEqual([null]);
    });

    it('emits fullscreen-change null when the teacher presses ESC to leave fullscreen', () => {
      renderBoard({ userRole: 'teacher', broadcastFullscreen: true });

      fireEvent.click(screen.getAllByTitle('白板全屏（组件在画布内最大化）')[0]);
      fakeSocket.emit.mockClear();

      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      });

      expect(fullscreenEmissions()).toEqual([null]);
    });

    it('emits fullscreen-change null when the teacher leaves the whiteboard (unmount)', () => {
      const { unmount } = renderBoard({ userRole: 'teacher', broadcastFullscreen: true });
      fakeSocket.emit.mockClear();

      unmount();

      // 两种全屏状态彼此独立，卸载时分别广播一次 null 清除，避免学生端残留其中一种
      const modes = fullscreenPayloads()
        .map((p: any) => p.mode)
        .sort();
      expect(fullscreenEmissions()).toEqual([null, null]);
      expect(modes).toEqual(['board', 'browser']);
    });

    it('calls onFullscreenSync callback with elementId on maximize and null on close', () => {
      const onFullscreenSync = vi.fn();
      renderBoard({ userRole: 'teacher', broadcastFullscreen: true, onFullscreenSync });

      fireEvent.click(screen.getAllByTitle('白板全屏（组件在画布内最大化）')[0]);
      expect(onFullscreenSync).toHaveBeenCalledWith('el-assign-1', 'board');

      fireEvent.click(screen.getByText('退出全屏'));
      expect(onFullscreenSync).toHaveBeenCalledWith(null, 'board');
    });

    it('does not broadcast when broadcastFullscreen is not enabled (e.g. lesson editor)', () => {
      renderBoard({ userRole: 'teacher' });

      fireEvent.click(screen.getAllByTitle('白板全屏（组件在画布内最大化）')[0]);

      expect(fullscreenEmissions()).toEqual([]);
    });

    it('does not re-broadcast a null reset when the parent merely re-renders', () => {
      // 回归：调用方多以 inline arrow 传入 onFullscreenSync（见 LiveClassroomView），
      // 每次渲染都是新引用。它原本位于 cleanup effect 的依赖数组中，导致父组件
      // **每次重渲染**都会拆解重跑 effect、反复广播 elementId: null，
      // 把教师刚建立的最大化视图在学生端取消掉。
      const onFullscreenSync = vi.fn();

      function Host() {
        const [, force] = React.useState(0);
        return (
          <>
            <button onClick={() => force((n) => n + 1)}>force-parent-rerender</button>
            <InteractiveWhiteboard
              lessonId="l1"
              elements={ELEMENTS}
              userRole="teacher"
              broadcastFullscreen
              // 每次渲染都是新函数引用，复刻 LiveClassroomView 的写法
              onFullscreenSync={(elId: string | null) => onFullscreenSync(elId)}
              onElementAdd={vi.fn(async () => {})}
              onRefresh={vi.fn()}
            />
          </>
        );
      }

      render(<Host />);
      act(() => {
        window.dispatchEvent(new Event('resize'));
      });

      fireEvent.click(screen.getAllByTitle('白板全屏（组件在画布内最大化）')[0]);
      fakeSocket.emit.mockClear();
      onFullscreenSync.mockClear();

      // 一次与最大化无关的父组件重渲染（LiveClassroomView 的计时器/进度 tick 就是这种）
      fireEvent.click(screen.getByText('force-parent-rerender'));

      expect(fullscreenEmissions()).toEqual([]);
      expect(onFullscreenSync).not.toHaveBeenCalledWith(null, 'board');
    });

    it('emits mode:fill under focus lock without going through onFullscreenSync', async () => {
      await withViewportRect(async () => {
        const onFullscreenSync = vi.fn();
        renderBoard({
          userRole: 'teacher',
          broadcastFullscreen: true,
          broadcastFillToStudents: true,
          onFullscreenSync,
        });
        await act(async () => {});

        await act(async () => {
          fireEvent.click(screen.getAllByTestId('widget-titlebar-fill-whiteboard')[0]);
        });

        expect(fullscreenPayloads()).toEqual([
          expect.objectContaining({ lessonId: 'l1', elementId: 'el-assign-1', mode: 'fill' }),
        ]);
        expect(onFullscreenSync).not.toHaveBeenCalled();
      });
    });

    it('does not broadcast fill when broadcastFillToStudents is false', async () => {
      await withViewportRect(async () => {
        renderBoard({ userRole: 'teacher', broadcastFullscreen: true });
        await act(async () => {});

        await act(async () => {
          fireEvent.click(screen.getAllByTestId('widget-titlebar-fill-whiteboard')[0]);
        });

        expect(fullscreenPayloads()).toEqual([]);
      });
    });

    it('emits fill:null when the teacher closes the fill overlay', async () => {
      await withViewportRect(async () => {
        renderBoard({ userRole: 'teacher', broadcastFullscreen: true, broadcastFillToStudents: true });
        await act(async () => {});
        await act(async () => {
          fireEvent.click(screen.getAllByTestId('widget-titlebar-fill-whiteboard')[0]);
        });
        fakeSocket.emit.mockClear();

        await act(async () => {
          fireEvent.click(screen.getByText('退出全屏'));
        });

        expect(fullscreenPayloads()).toEqual([
          expect.objectContaining({ lessonId: 'l1', elementId: null, mode: 'fill' }),
        ]);
      });
    });

    it('emits fill:null on unmount when broadcastFillToStudents is true', async () => {
      let unmount: (() => void) | undefined;
      await withViewportRect(async () => {
        const result = renderBoard({ userRole: 'teacher', broadcastFullscreen: true, broadcastFillToStudents: true });
        unmount = result.unmount;
        await act(async () => {});
      });
      fakeSocket.emit.mockClear();

      unmount?.();

      const modes = fullscreenPayloads()
        .map((p: any) => p.mode)
        .sort();
      expect(modes).toEqual(['board', 'browser', 'fill']);
    });
  });

  describe('学生端跟随（followRemoteFullscreen）', () => {
    it('renders the teacher-fullscreen overlay when the remote element arrives', () => {
      renderBoard({ userRole: 'student', followRemoteFullscreen: true });
      expect(screen.queryByTestId('quiz-question')).toBeNull();

      act(() => {
        whiteboardViewStore.getState().setRemoteFullscreenElementId('el-quiz-1');
      });

      expect(screen.getByTestId('quiz-question').textContent).toContain('1 + 1 = ?');
    });

    it('does not let the student dismiss the synced overlay', () => {
      renderBoard({ userRole: 'student', followRemoteFullscreen: true });
      act(() => {
        whiteboardViewStore.getState().setRemoteFullscreenElementId('el-quiz-1');
      });

      // 没有退出按钮 / 关闭按钮，只显示「教师同步视图」标识
      expect(screen.queryByText('退出全屏')).toBeNull();
      expect(screen.queryByTitle('关闭 (ESC)')).toBeNull();
      expect(screen.getByText('教师同步视图')).toBeTruthy();
    });

    it('ignores ESC while the synced overlay is shown', () => {
      renderBoard({ userRole: 'student', followRemoteFullscreen: true });
      act(() => {
        whiteboardViewStore.getState().setRemoteFullscreenElementId('el-quiz-1');
      });

      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      });

      // 仍然停留在教师同步的视图中
      expect(whiteboardViewStore.getState().remoteFullscreenElementId).toBe('el-quiz-1');
      expect(screen.getByTestId('quiz-question').textContent).toContain('1 + 1 = ?');
    });

    it('ignores the remote state when followRemoteFullscreen is not enabled', () => {
      renderBoard({ userRole: 'student' });
      act(() => {
        whiteboardViewStore.getState().setRemoteFullscreenElementId('el-quiz-1');
      });

      expect(screen.queryByTestId('quiz-question')).toBeNull();
    });

    it('keeps the local maximize dismissible for a non-teacher-synced fullscreen', () => {
      renderBoard({ userRole: 'teacher' });

      fireEvent.click(screen.getAllByTitle('白板全屏（组件在画布内最大化）')[0]);

      expect(screen.getByText('退出全屏')).toBeTruthy();
    });

    it('renders the synced fill overlay and forbids local dismissal', async () => {
      await withViewportRect(async () => {
        renderBoard({ userRole: 'student', followRemoteFullscreen: true });
        await act(async () => {});

        act(() => {
          whiteboardViewStore.getState().setRemoteFillElementId('el-quiz-1');
        });
        await act(async () => {});

        expect(screen.getByTestId('whiteboard-fill-overlay')).toBeTruthy();
        expect(screen.queryByText('退出全屏')).toBeNull();
        expect(screen.getByText('教师同步视图')).toBeTruthy();

        act(() => {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        });
        expect(whiteboardViewStore.getState().remoteFillElementId).toBe('el-quiz-1');
        expect(screen.getByTestId('whiteboard-fill-overlay')).toBeTruthy();
      });
    });

    it('ignores remote fill when followRemoteFullscreen is not enabled', async () => {
      await withViewportRect(async () => {
        renderBoard({ userRole: 'student' });
        await act(async () => {});
        act(() => {
          whiteboardViewStore.getState().setRemoteFillElementId('el-quiz-1');
        });
        await act(async () => {});
        expect(screen.queryByTestId('whiteboard-fill-overlay')).toBeNull();
      });
    });
  });
});
