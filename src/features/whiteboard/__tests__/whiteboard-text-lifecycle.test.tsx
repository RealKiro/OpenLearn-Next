import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import React from 'react';
import { render, fireEvent, act, cleanup, screen } from '@testing-library/react';

/**
 * IKZ57Y 回归测试：白板文字对象的「新增 / 移动 / 删除」必须可预期、可恢复。
 *
 * 这里用一套「像 Konva 一样」的 mock：
 * - Stage 暴露 getStage() / getPointerPosition()，模拟画布点击；
 * - 图元节点暴露 x() / y()，模拟 Konva 拖拽期间**绝对坐标**被就地改写的行为
 *   （这正是旧实现把「终点」当「位移量」用、导致位置翻倍的根因）。
 */

/** mock 出来的 Konva 节点：DOM 元素 + Konva 节点方法。 */
interface KonvaStubElement extends HTMLDivElement {
  __konva: { x: number; y: number };
  x(): number;
  y(): number;
  getStage?: () => KonvaStubElement;
  getPointerPosition?: () => { x: number; y: number };
}

/** mock 的 Konva 组件入参（任意属性）。 */
type KonvaStubProps = Record<string, unknown> & { children?: React.ReactNode };

const pointerState = { x: 120, y: 80 };

/**
 * Konva 的事件名与 DOM 事件名不完全一致（Konva 用 dblclick / dbltap / tap），
 * 而 Konva 节点坐标是**绝对坐标**（拖拽期间被就地改写）。
 * 这里把事件名映射回 DOM 事件，让测试能用 fireEvent 真实地驱动这些回调。
 */
const KONVA_EVENT_MAP: Record<string, string> = {
  onDblClick: 'onDoubleClick',
  onDblTap: 'onDoubleClick',
  onTap: 'onClick',
  onMousemove: 'onMouseMove',
  onMouseup: 'onMouseUp',
  onMousedown: 'onMouseDown',
};

function toDomProps(rest: KonvaStubProps): React.HTMLAttributes<HTMLDivElement> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rest)) {
    if (key === 'visible') {
      out['data-konva-visible'] = String(value);
      continue;
    }
    if (key === 'ref' || key === 'children') continue;
    const mapped = KONVA_EVENT_MAP[key];
    if (mapped) {
      out[mapped] = value;
      continue;
    }
    out[key] = value;
  }
  return out as React.HTMLAttributes<HTMLDivElement>;
}

vi.mock('react-konva', () => {
  const stub = (name: string) =>
    function KonvaStub({ children, ...rest }: KonvaStubProps) {
      const ref = React.useRef<HTMLDivElement | null>(null);
      React.useEffect(() => {
        const el = ref.current as KonvaStubElement | null;
        if (!el) return;
        if (!el.__konva) {
          el.__konva = { x: 0, y: 0 };
          el.x = () => el.__konva.x;
          el.y = () => el.__konva.y;
        }
        if (typeof rest.x === 'number') el.__konva.x = rest.x;
        if (typeof rest.y === 'number') el.__konva.y = rest.y;
      });
      return (
        <div data-konva={name} ref={ref} {...toDomProps(rest)}>
          {children}
        </div>
      );
    };
  const StageStub = ({ children, ...rest }: KonvaStubProps) => {
    const ref = React.useRef<HTMLDivElement | null>(null);
    React.useEffect(() => {
      const el = ref.current as KonvaStubElement | null;
      if (!el) return;
      el.getStage = () => el;
      el.getPointerPosition = () => ({ x: pointerState.x, y: pointerState.y });
    });
    return (
      <div data-konva="Stage" ref={ref} {...toDomProps(rest)}>
        {children}
      </div>
    );
  };
  return {
    Stage: StageStub,
    Layer: stub('Layer'),
    Group: stub('Group'),
    Rect: stub('Rect'),
    Circle: stub('Circle'),
    Line: stub('Line'),
    Text: stub('Text'),
  };
});

vi.mock('react-konva-utils', () => ({
  Html: ({ children, divProps }: React.PropsWithChildren<{ divProps?: Record<string, unknown> }>) => (
    <div data-konva="Html" {...divProps}>
      {children}
    </div>
  ),
}));

vi.mock('pptx-react-viewer', () => ({ PowerPointViewer: () => <div data-testid="mock-pptx-viewer" /> }));
vi.mock('pptx-react-viewer/styles', () => ({}));

const { fakeSocket } = vi.hoisted(() => ({
  fakeSocket: { id: 'sock-1', emit: vi.fn(), on: vi.fn(), off: vi.fn() },
}));

vi.mock('../../../services/socket-service', () => ({
  getSocketInstance: () => fakeSocket,
  getOptionalSocket: () => null,
}));

vi.mock('../../../plugin-host/extension-point-renderer', () => ({
  ExtensionPointRenderer: () => null,
}));

import { InteractiveWhiteboard } from '../InteractiveWhiteboard';

const TEXT_ELEMENT = {
  id: 'el-text-1',
  type: 'text',
  data: JSON.stringify({ text: '旧标题', x: 100, y: 200, fontSize: 16, color: 'black' }),
};

type ElementAddMock = ReturnType<
  typeof vi.fn<(type: string, data: unknown, options?: { elementId?: string }) => Promise<string | void>>
>;

beforeAll(() => {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 1024 });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 768 });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  pointerState.x = 120;
  pointerState.y = 80;
});

function renderBoard(overrides: Record<string, unknown> = {}) {
  return render(
    <InteractiveWhiteboard
      lessonId="l1"
      elements={[TEXT_ELEMENT]}
      onElementAdd={vi.fn(async () => {})}
      onElementUpdate={vi.fn(async () => {})}
      userRole="teacher"
      hidePageBar={true}
      {...overrides}
    />,
  );
}

function getStage(): HTMLElement {
  const el = document.querySelector('[data-konva="Stage"]') as HTMLElement;
  if (!el) throw new Error('stage not found');
  return el;
}

function getTextNode(): KonvaStubElement {
  const el = document.querySelector('[data-konva="Text"]') as KonvaStubElement | null;
  if (!el) throw new Error('konva text node not found');
  return el;
}

/** 模拟 Konva 拖拽：把节点坐标就地改成绝对坐标。 */
function setKonvaPosition(node: KonvaStubElement, x: number, y: number) {
  node.__konva.x = x;
  node.__konva.y = y;
}

async function pickTextTool() {
  const btn = screen.getByTitle('文本工具 (Text)') as HTMLElement;
  await act(async () => {
    fireEvent.click(btn);
  });
}

describe('IKZ57Y 白板文字对象：新增 / 编辑', () => {
  it('文本工具点击画布 → 立即进入内联编辑（不落库、不留占位对象）', async () => {
    const onElementAdd = vi.fn(async () => {});
    renderBoard({ onElementAdd });

    await pickTextTool();

    await act(async () => {
      fireEvent.mouseDown(getStage());
    });

    const editor = screen.getByTestId('whiteboard-text-editor') as HTMLTextAreaElement;
    expect(editor).toBeTruthy();
    // 关键：编辑器出现时还没有落库 —— 空内容不会留下 "Click to edit..." 僵尸对象
    expect(onElementAdd).not.toHaveBeenCalled();
  });

  it('输入内容后回车 → 落库并立即选中该文字对象', async () => {
    const onElementAdd: ElementAddMock = vi.fn(async () => {});
    renderBoard({ onElementAdd });

    await pickTextTool();
    await act(async () => {
      fireEvent.mouseDown(getStage());
    });

    const editor = screen.getByTestId('whiteboard-text-editor') as HTMLTextAreaElement;
    await act(async () => {
      fireEvent.change(editor, { target: { value: '函数图像' } });
    });
    await act(async () => {
      fireEvent.keyDown(editor, { key: 'Enter' });
    });

    expect(onElementAdd).toHaveBeenCalledTimes(1);
    const [type, payload, options] = onElementAdd.mock.calls[0];
    expect(type).toBe('text');
    expect(payload).toEqual(
      expect.objectContaining({
        text: '函数图像',
        x: 120,
        y: 80,
        fontSize: 16,
      }),
    );
    // 客户端自带 id：新建后能立刻选中，撤销删除也能原样恢复
    expect(options?.elementId).toEqual(expect.any(String));

    // 编辑器关闭，画布上不再有编辑器
    expect(screen.queryByTestId('whiteboard-text-editor')).toBeNull();
  });

  it('空内容按 Esc → 直接丢弃，绝不产生空白文字对象', async () => {
    const onElementAdd = vi.fn(async () => {});
    renderBoard({ onElementAdd });

    await pickTextTool();
    await act(async () => {
      fireEvent.mouseDown(getStage());
    });
    const editor = screen.getByTestId('whiteboard-text-editor') as HTMLTextAreaElement;
    await act(async () => {
      fireEvent.keyDown(editor, { key: 'Escape' });
    });

    expect(onElementAdd).not.toHaveBeenCalled();
    expect(screen.queryByTestId('whiteboard-text-editor')).toBeNull();
  });

  it('编辑器挂载后立即失焦不得被当成「用户点到外面」提交（否则刚打开就消失）', async () => {
    const onElementAdd = vi.fn(async () => {});
    renderBoard({ onElementAdd });

    await pickTextTool();
    await act(async () => {
      fireEvent.mouseDown(getStage());
    });

    const editor = screen.getByTestId('whiteboard-text-editor') as HTMLTextAreaElement;
    // 浏览器 mousedown 默认行为会在事件派发之后抢焦点 —— 编辑器会在还没拿到焦点时
    // 收到一次 blur。不能把它当成提交，否则新建的编辑器会瞬间关闭。
    await act(async () => {
      fireEvent.blur(editor);
    });

    expect(onElementAdd).not.toHaveBeenCalled();
    expect(screen.queryByTestId('whiteboard-text-editor')).not.toBeNull();
  });

  it('连续两次提交只落一个对象（卸载瞬间的重复 blur 不得重复提交）', async () => {
    const onElementAdd = vi.fn(async () => {});
    renderBoard({ onElementAdd });

    await pickTextTool();
    await act(async () => {
      fireEvent.mouseDown(getStage());
    });
    const editor = screen.getByTestId('whiteboard-text-editor') as HTMLTextAreaElement;
    await act(async () => {
      fireEvent.change(editor, { target: { value: '只建一个' } });
    });
    await act(async () => {
      fireEvent.keyDown(editor, { key: 'Enter' });
      fireEvent.keyDown(editor, { key: 'Enter' });
    });

    expect(onElementAdd).toHaveBeenCalledTimes(1);
  });

  it('双击已有文字对象 → 进入编辑并回写内容', async () => {
    const onElementUpdate = vi.fn(async () => {});
    renderBoard({ onElementUpdate });

    const node = getTextNode();
    await act(async () => {
      fireEvent.dblClick(node);
    });

    const editor = screen.getByTestId('whiteboard-text-editor') as HTMLTextAreaElement;
    expect(editor.value).toBe('旧标题');

    await act(async () => {
      fireEvent.change(editor, { target: { value: '新标题' } });
    });
    await act(async () => {
      fireEvent.keyDown(editor, { key: 'Enter' });
    });

    expect(onElementUpdate).toHaveBeenCalledTimes(1);
    expect(onElementUpdate).toHaveBeenCalledWith(
      'el-text-1',
      expect.objectContaining({ text: '新标题', x: 100, y: 200 }),
    );
  });
});

describe('IKZ57Y 白板文字对象：移动', () => {
  it('拖拽位移按「终点 − 起点」计算，落点与预期一致（不再翻倍）', async () => {
    const onElementUpdate = vi.fn(async () => {});
    renderBoard({ onElementUpdate });

    const node = getTextNode();
    // Konva 拖拽期间把节点坐标就地改成绝对坐标：起点 (100,200) → 终点 (150,260)
    await act(async () => {
      fireEvent.dragStart(node);
      setKonvaPosition(node, 150, 260);
      fireEvent.dragEnd(node);
    });

    expect(onElementUpdate).toHaveBeenCalledTimes(1);
    // 位移是 (+50,+60)，落点必须是 (150,260)；旧实现会算成 (250,460)
    expect(onElementUpdate).toHaveBeenCalledWith('el-text-1', expect.objectContaining({ x: 150, y: 260 }));
  });

  it('松手后节点不被拨回原点（无回弹闪烁）', async () => {
    const onElementUpdate = vi.fn(async () => {});
    renderBoard({ onElementUpdate });

    const node = getTextNode();
    await act(async () => {
      fireEvent.dragStart(node);
      setKonvaPosition(node, 150, 260);
      fireEvent.dragEnd(node);
    });

    expect(node.__konva.x).toBe(150);
    expect(node.__konva.y).toBe(260);
  });

  it('方向键微调：每次 1px，Shift 加速到 10px', async () => {
    const onElementUpdate = vi.fn(async () => {});
    renderBoard({ onElementUpdate });

    const node = getTextNode();
    await act(async () => {
      fireEvent.click(node);
    });

    await act(async () => {
      fireEvent.keyDown(window, { key: 'ArrowRight' });
    });
    expect(onElementUpdate).toHaveBeenLastCalledWith('el-text-1', expect.objectContaining({ x: 101, y: 200 }));

    await act(async () => {
      fireEvent.keyDown(window, { key: 'ArrowDown', shiftKey: true });
    });
    expect(onElementUpdate).toHaveBeenLastCalledWith('el-text-1', expect.objectContaining({ x: 101, y: 210 }));
  });
});

describe('IKZ57Y 白板文字对象：删除与撤销', () => {
  it('Delete 键直接删除并给出「撤销」提示条（不再弹不可撤销的确认框）', async () => {
    const onElementDelete = vi.fn(async () => {});
    renderBoard({ onElementDelete });

    const node = getTextNode();
    await act(async () => {
      fireEvent.click(node);
    });
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Delete' });
    });

    expect(onElementDelete).toHaveBeenCalledWith('el-text-1');
    expect(screen.getByTestId('whiteboard-undo-notice')).toBeTruthy();
  });

  it('一次撤销完整恢复被删对象的内容与 id', async () => {
    const onElementDelete = vi.fn(async () => {});
    const onElementAdd: ElementAddMock = vi.fn(async () => {});
    renderBoard({ onElementDelete, onElementAdd });

    const node = getTextNode();
    await act(async () => {
      fireEvent.click(node);
    });
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Delete' });
    });

    await act(async () => {
      fireEvent.click(screen.getByText('撤销'));
    });

    expect(onElementAdd).toHaveBeenCalledTimes(1);
    const [type, data, options] = onElementAdd.mock.calls[0];
    expect(type).toBe('text');
    expect(typeof data === 'string' ? JSON.parse(data) : data).toEqual(
      expect.objectContaining({ text: '旧标题', x: 100, y: 200 }),
    );
    expect(options?.elementId).toBe('el-text-1');
  });

  it('Ctrl+Z 也能撤销删除', async () => {
    const onElementDelete = vi.fn(async () => {});
    const onElementAdd: ElementAddMock = vi.fn(async () => {});
    renderBoard({ onElementDelete, onElementAdd });

    const node = getTextNode();
    await act(async () => {
      fireEvent.click(node);
    });
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Delete' });
    });
    await act(async () => {
      fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    });

    expect(onElementAdd).toHaveBeenCalledTimes(1);
  });
});
