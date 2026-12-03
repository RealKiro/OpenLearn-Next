/**
 * 学生端「跟随教师平铺」——在自己的屏幕上重算平铺布局（Issue IL043R）。
 *
 * 覆盖点：
 *  1. 教师开启平铺 → 学生端用**自己的**容器尺寸重算（不照搬教师像素）；
 *  2. 教师关闭平铺 → 学生端清掉自己写入的覆盖层；
 *  3. 教师手工调整过布局（拖拽切分 / 拖分割条）→ 按归一化布局等比映射；
 *  4. 未开启跟随 / 未收到广播 → 不写任何覆盖层。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useRemoteTilingLayout } from '../hooks/useRemoteTilingLayout';
import type { TilingBroadcastState } from '../core/tiling-protocol';

interface FakeElement {
  id: string;
  type: string;
  data: string;
}

function makeElement(id: string, type = 'rect', extra: Record<string, unknown> = {}): FakeElement {
  return {
    id,
    type,
    data: JSON.stringify({ x: 0, y: 0, width: 300, height: 200, ...extra }),
  };
}

interface HarnessOptions {
  enabled?: boolean;
  lessonId?: string;
  remoteState?: TilingBroadcastState | null;
  containerSize?: { width: number; height: number };
  elements?: FakeElement[];
}

function setup(options: HarnessOptions = {}) {
  const {
    enabled = true,
    lessonId = 'lesson-1',
    remoteState = null,
    containerSize = { width: 640, height: 480 },
    elements = [],
  } = options;

  const overlay = new Map<string, Record<string, number>>();
  const setLocalGeometry = vi.fn((id: string, geo: Record<string, number>) => {
    overlay.set(id, geo);
  });
  const clearLocalGeometry = vi.fn((id: string) => {
    overlay.delete(id);
  });
  const localGeometryRef = { current: overlay } as { current: Map<string, Record<string, number>> };

  const view = renderHook(
    (props: {
      enabled: boolean;
      lessonId: string;
      remoteState: TilingBroadcastState | null;
      containerSize: { width: number; height: number };
      elements: FakeElement[];
    }) =>
      useRemoteTilingLayout({
        enabled: props.enabled,
        lessonId: props.lessonId,
        remoteState: props.remoteState,
        containerSize: props.containerSize,
        currentPageElements: props.elements,
        setLocalGeometry,
        clearLocalGeometry,
        localGeometryRef,
      }),
    {
      initialProps: { enabled, lessonId, remoteState, containerSize, elements },
    },
  );

  return { view, overlay, setLocalGeometry, clearLocalGeometry };
}

describe('useRemoteTilingLayout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('未收到广播时不写任何覆盖层', () => {
    const { setLocalGeometry, overlay } = setup({ remoteState: null });
    expect(setLocalGeometry).not.toHaveBeenCalled();
    expect(overlay.size).toBe(0);
  });

  it('未开启跟随时不写任何覆盖层', () => {
    const { setLocalGeometry, overlay } = setup({
      enabled: false,
      remoteState: { enabled: true, firstSplit: 'vertical', tileOrder: ['a', 'b'] },
      elements: [makeElement('a'), makeElement('b')],
    });
    expect(setLocalGeometry).not.toHaveBeenCalled();
    expect(overlay.size).toBe(0);
  });

  it('用学生自己的容器尺寸重算平铺（不照搬教师像素）', () => {
    const { setLocalGeometry, overlay } = setup({
      remoteState: { enabled: true, firstSplit: 'vertical', tileOrder: ['a', 'b'] },
      containerSize: { width: 640, height: 480 },
      elements: [makeElement('a'), makeElement('b')],
    });

    expect(setLocalGeometry).toHaveBeenCalledTimes(2);
    expect(overlay.size).toBe(2);

    for (const geo of overlay.values()) {
      // 几何必须落在**学生自己的**画布里
      expect(geo.x).toBeGreaterThanOrEqual(0);
      expect(geo.y).toBeGreaterThanOrEqual(0);
      expect(geo.x + (geo.width ?? 0)).toBeLessThanOrEqual(640 + 0.001);
      expect(geo.y + (geo.height ?? 0)).toBeLessThanOrEqual(480 + 0.001);
    }

    // 两个元素左右分栏（firstSplit=vertical）：第一个在左，第二个在右
    const a = overlay.get('a')!;
    const b = overlay.get('b')!;
    expect(a.x).toBeLessThan(b.x);
    // 圆形用 radius、矩形用 width/height
    expect(a.width).toBeGreaterThan(0);
    expect(a.height).toBeGreaterThan(0);
  });

  it('教师端首切方向为水平时，学生端也按水平分栏', () => {
    const { overlay } = setup({
      remoteState: { enabled: true, firstSplit: 'horizontal', tileOrder: ['a', 'b'] },
      containerSize: { width: 640, height: 480 },
      elements: [makeElement('a'), makeElement('b')],
    });
    const a = overlay.get('a')!;
    const b = overlay.get('b')!;
    expect(a.y).toBeLessThan(b.y);
  });

  it('按广播里的 tileOrder 排布', () => {
    const { overlay } = setup({
      remoteState: { enabled: true, firstSplit: 'vertical', tileOrder: ['b', 'a'] },
      containerSize: { width: 640, height: 480 },
      elements: [makeElement('a'), makeElement('b')],
    });
    const a = overlay.get('a')!;
    const b = overlay.get('b')!;
    // 顺序里 b 在前 → b 在左，a 在右
    expect(b.x).toBeLessThan(a.x);
  });

  it('教师关闭平铺时清掉自己写入的覆盖层', () => {
    const { view, overlay, clearLocalGeometry } = setup({
      remoteState: { enabled: true, firstSplit: 'vertical', tileOrder: ['a', 'b'] },
      containerSize: { width: 640, height: 480 },
      elements: [makeElement('a'), makeElement('b')],
    });
    expect(overlay.size).toBe(2);

    act(() => {
      view.rerender({
        enabled: true,
        lessonId: 'lesson-1',
        remoteState: { enabled: false },
        containerSize: { width: 640, height: 480 },
        elements: [makeElement('a'), makeElement('b')],
      });
    });

    expect(clearLocalGeometry).toHaveBeenCalled();
    expect(overlay.size).toBe(0);
  });

  it('教师手工布局按归一化比例映射到学生画布', () => {
    const { overlay } = setup({
      remoteState: {
        enabled: true,
        layout: [{ id: 'a', shape: 'rect', x: 0, y: 0, width: 0.5, height: 1 }],
      },
      containerSize: { width: 640, height: 480 },
      elements: [makeElement('a')],
    });

    const a = overlay.get('a')!;
    expect(a.x).toBeCloseTo(0);
    expect(a.y).toBeCloseTo(0);
    expect(a.width).toBeCloseTo(320);
    expect(a.height).toBeCloseTo(480);
  });

  it('圆形按短边比例映射半径', () => {
    const { overlay } = setup({
      remoteState: {
        enabled: true,
        layout: [{ id: 'c', shape: 'circle', x: 0.5, y: 0.5, radius: 0.25 }],
      },
      containerSize: { width: 640, height: 480 },
      elements: [makeElement('c', 'circle')],
    });

    const c = overlay.get('c')!;
    expect(c.radius).toBeCloseTo(0.25 * 480);
    expect(c.x).toBeCloseTo(0.5 * 640);
    expect(c.y).toBeCloseTo(0.5 * 480);
    expect(c.width).toBeUndefined();
  });

  it('切换课节时清空上一节课写入的覆盖层', () => {
    const { view, overlay } = setup({
      lessonId: 'lesson-1',
      remoteState: { enabled: true, firstSplit: 'vertical', tileOrder: ['a'] },
      containerSize: { width: 640, height: 480 },
      elements: [makeElement('a')],
    });
    expect(overlay.size).toBe(1);

    act(() => {
      view.rerender({
        enabled: true,
        lessonId: 'lesson-2',
        remoteState: { enabled: true, firstSplit: 'vertical', tileOrder: ['a'] },
        containerSize: { width: 640, height: 480 },
        elements: [makeElement('a')],
      });
    });

    expect(overlay.size).toBe(0);
  });

  it('画布尺寸变化后按新尺寸重算', () => {
    const { view, overlay } = setup({
      remoteState: { enabled: true, firstSplit: 'vertical', tileOrder: ['a', 'b'] },
      containerSize: { width: 640, height: 480 },
      elements: [makeElement('a'), makeElement('b')],
    });

    act(() => {
      view.rerender({
        enabled: true,
        lessonId: 'lesson-1',
        remoteState: { enabled: true, firstSplit: 'vertical', tileOrder: ['a', 'b'] },
        containerSize: { width: 1200, height: 800 },
        elements: [makeElement('a'), makeElement('b')],
      });
    });

    for (const geo of overlay.values()) {
      expect(geo.x + (geo.width ?? 0)).toBeLessThanOrEqual(1200 + 0.001);
    }
    const a = overlay.get('a')!;
    expect(a.width).toBeGreaterThan(320);
  });
});
