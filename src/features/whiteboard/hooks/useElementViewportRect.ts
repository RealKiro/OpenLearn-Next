/**
 * 追踪元素在浏览器视口中的矩形（getBoundingClientRect 快照）。
 *
 * 用途：「铺满白板可见区域」这种全屏要把组件贴合到**画布视口**上 ——
 * 视口本身可能随窗口尺寸、侧栏开合、页面滚动而变化，所以不能只在进入时量一次。
 *
 * 只监听尺寸/滚动事件，不改 DOM；矩形未变化时返回原引用，避免下游无谓重渲染。
 */
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

export interface ElementViewportRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

const EPSILON = 0.5;

const sameRect = (a: ElementViewportRect | null, b: ElementViewportRect | null): boolean => {
  if (!a || !b) return a === b;
  return (
    Math.abs(a.top - b.top) < EPSILON &&
    Math.abs(a.left - b.left) < EPSILON &&
    Math.abs(a.width - b.width) < EPSILON &&
    Math.abs(a.height - b.height) < EPSILON
  );
};

export function useElementViewportRect(
  ref: RefObject<HTMLElement | null>,
  enabled: boolean,
): ElementViewportRect | null {
  const [rect, setRect] = useState<ElementViewportRect | null>(null);
  const rectRef = useRef<ElementViewportRect | null>(null);
  rectRef.current = rect;

  useLayoutEffect(() => {
    if (!enabled) {
      setRect(null);
      return;
    }

    const measure = () => {
      const node = ref.current;
      if (!node) return;
      const box = node.getBoundingClientRect();
      const next: ElementViewportRect = {
        top: box.top,
        left: box.left,
        width: box.width,
        height: box.height,
      };
      if (!sameRect(rectRef.current, next)) {
        rectRef.current = next;
        setRect(next);
      }
    };

    measure();

    // 画布视口尺寸变化（窗口 resize / 侧栏开合 / 主题布局切换）
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (observer && ref.current) observer.observe(ref.current);

    window.addEventListener('resize', measure);
    // 捕获阶段监听任意祖先的滚动：页面整体滚动会改变视口矩形在屏幕上的位置。
    document.addEventListener('scroll', measure, true);

    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      document.removeEventListener('scroll', measure, true);
    };
  }, [ref, enabled]);

  return enabled ? rect : null;
}
