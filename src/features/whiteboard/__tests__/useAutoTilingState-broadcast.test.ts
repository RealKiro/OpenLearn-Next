/**
 * 教师端「平铺状态广播」（Issue IL043R）。
 *
 * 教师开启/关闭平铺、交换、拖拽切分、拖动分割条之后，要把**状态**广播出去，
 * 学生端拿��后用自己的画布尺寸重算同一套平铺算法。
 *
 * 广播内容里**不能**出现绝对像素几何：那是教师画布的尺寸，
 * 学生端照搬必然在尺寸不同的屏幕上错位。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useAutoTilingState } from '../hooks/useAutoTilingState';
import type { TilingBroadcastState } from '../core/tiling-protocol';

interface FakeElement {
  id: string;
  type: string;
  data: string;
}

function makeElement(id: string, extra: Record<string, unknown> = {}): FakeElement {
  return { id, type: 'rect', data: JSON.stringify({ x: 0, y: 0, width: 300, height: 200, ...extra }) };
}

function setup(options: { elements?: FakeElement[]; containerSize?: { width: number; height: number } } = {}) {
  const elements = options.elements ?? [makeElement('a'), makeElement('b')];
  const containerSize = options.containerSize ?? { width: 1024, height: 768 };

  const overlay = new Map<string, Record<string, number>>();
  const onTilingStateChange = vi.fn<(state: TilingBroadcastState) => void>();
  const onElementUpdate = vi.fn(async () => {});
  const localGeometryRef = { current: overlay } as { current: Map<string, Record<string, number>> };
  const tileSplitPreferenceRef = { current: undefined } as { current: undefined };

  const view = renderHook(() =>
    useAutoTilingState({
      containerSize,
      safeElements: elements,
      getCurrentPageElements: () => elements,
      onElementUpdate,
      lessonId: 'lesson-1',
      readOnly: false,
      setLocalGeometry: (id, geo) => {
        overlay.set(id, geo);
      },
      localGeometryRef,
      localGeometryVersion: 0,
      currentPage: 1,
      activeSegmentId: null,
      pages: [{ id: 'p1', title: 'P1' }],
      tileSplitPreferenceRef,
      setIsSyncing: vi.fn(),
      onTilingStateChange,
    }),
  );

  return { view, onTilingStateChange, onElementUpdate, overlay };
}

/** 推进尾随节流计时器，把待发广播送出去 */
async function flushBroadcast() {
  await act(async () => {
    vi.advanceTimersByTime(200);
    await Promise.resolve();
  });
}

describe('useAutoTilingState — 平铺状态广播', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('开启平铺后广播「状态 + 顺序 + 首切方向」，且不含绝对像素', async () => {
    const { view, onTilingStateChange } = setup();

    await act(async () => {
      view.result.current.handleToggleAutoTile();
    });
    await flushBroadcast();

    const states = onTilingStateChange.mock.calls.map((call) => call[0]);
    expect(states.length).toBeGreaterThan(0);

    const last = states[states.length - 1];
    expect(last.enabled).toBe(true);
    expect(last.tileOrder).toEqual(['a', 'b']);
    expect(last.firstSplit === 'vertical' || last.firstSplit === 'horizontal').toBe(true);
    // 广播里不能出现绝对像素
    expect(last).not.toHaveProperty('width');
    expect(last).not.toHaveProperty('height');
    expect(last).not.toHaveProperty('x');
    expect(last).not.toHaveProperty('y');
  });

  it('关闭平铺后广播 enabled:false', async () => {
    const { view, onTilingStateChange } = setup();

    await act(async () => {
      view.result.current.handleToggleAutoTile();
    });
    await flushBroadcast();
    onTilingStateChange.mockClear();

    await act(async () => {
      view.result.current.handleToggleAutoTile();
    });
    await flushBroadcast();

    expect(onTilingStateChange).toHaveBeenCalled();
    const last = onTilingStateChange.mock.calls[onTilingStateChange.mock.calls.length - 1][0];
    expect(last.enabled).toBe(false);
    expect(last.tileOrder).toBeUndefined();
  });

  it('连续广播会被合并（尾随节流），只发出最后一个状态', async () => {
    const { view, onTilingStateChange } = setup();

    await act(async () => {
      view.result.current.handleToggleAutoTile();
    });
    await flushBroadcast();
    onTilingStateChange.mockClear();

    // 连续触发多次（如拖拽窗口导致的重排）
    await act(async () => {
      view.result.current.applyAutoTiling();
      view.result.current.applyAutoTiling();
      view.result.current.applyAutoTiling();
    });
    await flushBroadcast();

    // 三次重排被合并为一次广播
    expect(onTilingStateChange).toHaveBeenCalledTimes(1);
    const last = onTilingStateChange.mock.calls[0][0];
    expect(last.enabled).toBe(true);
    expect(last.tileOrder).toEqual(['a', 'b']);
  });

  it('没有广播回调时不报错（备课编辑器等未接入的宿主）', async () => {
    const elements = [makeElement('a')];
    const overlay = new Map<string, Record<string, number>>();
    const view = renderHook(() =>
      useAutoTilingState({
        containerSize: { width: 1024, height: 768 },
        safeElements: elements,
        getCurrentPageElements: () => elements,
        lessonId: 'lesson-1',
        readOnly: false,
        setLocalGeometry: (id, geo) => {
          overlay.set(id, geo);
        },
        localGeometryRef: { current: overlay } as { current: Map<string, Record<string, number>> },
        localGeometryVersion: 0,
        currentPage: 1,
        pages: [{ id: 'p1', title: 'P1' }],
        tileSplitPreferenceRef: { current: undefined } as { current: undefined },
        setIsSyncing: vi.fn(),
      }),
    );

    await act(async () => {
      view.result.current.handleToggleAutoTile();
    });
    await flushBroadcast();

    expect(view.result.current.autoTileEnabled).toBe(true);
  });
});
