import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  computeTiling,
  toTileCandidate,
  toTiledGeometry,
  isTileableType,
  sortCandidatesForTiling,
  type StackDirection,
  type TileCandidate,
  type TilingElementData,
} from '../utils/auto-tiling';
import { parseElementData } from '../utils/element-cache';
import { getDefaultElementSize } from '../core/element-capabilities';
import type { TilingBroadcastState, TilingLayoutEntry } from '../core/tiling-protocol';

export interface RemoteTilingElement {
  id: string;
  type: string;
  data: string;
}

export interface UseRemoteTilingLayoutParams {
  /** 是否启用（学生端 followRemoteTiling） */
  enabled: boolean;
  /** 当前课节 id —— 广播必须属于本节课才生效 */
  lessonId: string;
  /** 教师广播的平铺状态（null = 尚未收到） */
  remoteState: TilingBroadcastState | null;
  /** 学生端**自己**的画布尺寸 */
  containerSize: { width: number; height: number };
  /** 当前页元素 */
  currentPageElements: RemoteTilingElement[];
  /** 写入本地几何覆盖层（渲染时优先于服务端数据，不落库） */
  setLocalGeometry: (id: string, geo: Record<string, number>) => void;
  /** 清除本地几何覆盖层 */
  clearLocalGeometry: (id: string) => void;
  /** 覆盖层引用（用于判断哪些条目是自己写的） */
  localGeometryRef: React.MutableRefObject<Map<string, Record<string, number>>>;
}

/**
 * 学生端「跟随教师平铺」——在自己的屏幕上实现平铺效果。
 *
 * Issue IL043R：教师端开启平铺后，平铺结果是以**教师画布的绝对像素**写进元素数据的。
 * 学生端拿到同一份数据后按同样的像素渲染，于是「宽度和教师端一致」，
 * 但学生屏幕尺寸不同 —— 轻则大片留白、重则溢出画布。
 *
 * 这里的做法是：
 *  1. 教师端只广播**状态**（是否平铺 / 顺序 / 切分偏好 / 首切方向），
 *     广播里**不携带**绝对像素几何；
 *  2. 学生端收到状态后，用**自己的** `containerSize` 调用同一套平铺算法
 *     （`computeTiling`）重算一遍，结果写进本地几何覆盖层（不落库）；
 *  3. 教师端若做过**手工调整**（拖拽切分 / 拖动分割条），布局已不是标准 BSP，
 *     学生端无法重算，此时改用广播里携带的**归一化**布局按比例映射。
 *
 * 关闭平铺 / 退出跟随时，清理自己写入的覆盖层，回落到教师同步过来的数据。
 */
export function useRemoteTilingLayout({
  enabled,
  lessonId,
  remoteState,
  containerSize,
  currentPageElements,
  setLocalGeometry,
  clearLocalGeometry,
  localGeometryRef,
}: UseRemoteTilingLayoutParams): void {
  /** 自己写入过覆盖层的元素 id（关闭时按清单清理） */
  const appliedIdsRef = useRef<Set<string>>(new Set());

  const clearApplied = useCallback(() => {
    if (appliedIdsRef.current.size === 0) return;
    for (const id of appliedIdsRef.current) {
      // 只清理**仍然是自己写入的那份**几何，避免误删教师端下发的其它覆盖层
      const overlay = localGeometryRef.current.get(id);
      if (overlay) clearLocalGeometry(id);
    }
    appliedIdsRef.current = new Set();
  }, [clearLocalGeometry, localGeometryRef]);

  // 依赖用稳定 key：remoteState 的对象身份每次广播都会变，但内容可能没变
  const remoteKey = useMemo(() => {
    if (!remoteState) return '';
    const order = remoteState.tileOrder?.join('|') ?? '';
    const layout =
      remoteState.layout
        ?.map((entry) =>
          [
            entry.id,
            entry.shape,
            round4(entry.x),
            round4(entry.y),
            round4(entry.width),
            round4(entry.height),
            round4(entry.radius),
          ].join(':'),
        )
        .join('|') ?? '';
    return [
      remoteState.enabled ? '1' : '0',
      remoteState.stackDirection ?? '',
      remoteState.firstSplit ?? '',
      order,
      layout,
    ].join('#');
  }, [remoteState]);

  // 当前页元素集合的指纹：元素增删时需要重新计算
  const elementsKey = useMemo(() => currentPageElements.map((el) => el.id).join('|'), [currentPageElements]);

  // 画布尺寸拆成两个标量：依赖里放标量而不是对象，尺寸不变时不会重复重算
  const containerWidth = containerSize.width;
  const containerHeight = containerSize.height;

  useEffect(() => {
    if (!enabled) {
      clearApplied();
      return;
    }
    if (!remoteState || !remoteState.enabled) {
      // 教师关闭了平铺：清掉覆盖层，回落到教师同步过来的「平铺前」几何
      clearApplied();
      return;
    }
    const width = containerWidth;
    const height = containerHeight;
    if (width <= 0 || height <= 0) return;

    const tileable = currentPageElements.filter((el) => isTileableType(el.type));
    if (tileable.length === 0) {
      clearApplied();
      return;
    }

    const nextGeometry = new Map<string, Record<string, number>>();

    if (remoteState.layout && remoteState.layout.length > 0) {
      // 教师端的手工布局（非标准 BSP）：按比例映射到学生自己的画布
      for (const entry of remoteState.layout) {
        const target = tileable.find((el) => el.id === entry.id);
        if (!target) continue;
        const geo = mapLayoutEntry(entry, width, height, target);
        if (geo) nextGeometry.set(entry.id, geo);
      }
    } else {
      // 标准 BSP 平铺：用**自己的**画布尺寸重算同一套算法
      const computed = computeTilingForOwnScreen({
        elements: tileable,
        containerSize: { width, height },
        remoteState,
      });
      for (const [id, geo] of computed) nextGeometry.set(id, geo);
    }

    if (nextGeometry.size === 0) {
      clearApplied();
      return;
    }

    // 先清理已经不在当前页 / 不再参与平铺的旧条目
    for (const id of Array.from(appliedIdsRef.current)) {
      if (!nextGeometry.has(id)) {
        clearLocalGeometry(id);
        appliedIdsRef.current.delete(id);
      }
    }
    for (const [id, geo] of nextGeometry) {
      setLocalGeometry(id, geo);
      appliedIdsRef.current.add(id);
    }
  }, [
    enabled,
    lessonId,
    remoteKey,
    elementsKey,
    containerWidth,
    containerHeight,
    currentPageElements,
    remoteState,
    setLocalGeometry,
    clearLocalGeometry,
    clearApplied,
  ]);

  // 切换课节时清空自己写入的覆盖层，避免把上一节课的平铺带到新课
  const previousLessonRef = useRef(lessonId);
  useEffect(() => {
    if (previousLessonRef.current === lessonId) return;
    previousLessonRef.current = lessonId;
    clearApplied();
  }, [lessonId, clearApplied]);
}

/**
 * 用学生自己的画布尺寸重算标准 BSP 平铺。
 */
function computeTilingForOwnScreen({
  elements,
  containerSize,
  remoteState,
}: {
  elements: RemoteTilingElement[];
  containerSize: { width: number; height: number };
  remoteState: TilingBroadcastState;
}): Map<string, Record<string, number>> {
  const out = new Map<string, Record<string, number>>();
  const broadcastOrder = remoteState.tileOrder;
  const candidates: TileCandidate[] = [];
  const orderMap = new Map<string, number | undefined>();
  let dataStackDirection: StackDirection | undefined;

  for (const el of elements) {
    const data = parseElementData<TilingElementData | null>(el, null);
    if (!data) continue;
    if (!dataStackDirection && typeof data.tileStackDir === 'string') {
      dataStackDirection = data.tileStackDir as StackDirection;
    }
    const candidate = toTileCandidate(el, data, getDefaultElementSize(el.type, data));
    if (!candidate) continue;
    candidates.push(candidate);
    // 顺序以**广播里的顺序**为准：它与本次状态变更同时到达，比元素数据更新
    const broadcastIndex = broadcastOrder ? broadcastOrder.indexOf(el.id) : -1;
    const dataOrder = typeof data.tileOrder === 'number' ? data.tileOrder : undefined;
    orderMap.set(el.id, broadcastIndex >= 0 ? broadcastIndex : dataOrder);
  }
  if (candidates.length === 0) return out;

  const stackDirection = remoteState.stackDirection ?? dataStackDirection;
  const sorted = sortCandidatesForTiling(candidates, orderMap);
  const results = computeTiling(sorted, containerSize, {
    stackDirection,
    firstSplit: remoteState.firstSplit,
  });
  for (let i = 0; i < sorted.length; i += 1) {
    const candidate = sorted[i];
    const result = results[i];
    if (!result) continue;
    out.set(candidate.id, toTiledGeometry(candidate, result) as Record<string, number>);
  }
  return out;
}

/**
 * 把教师广播的**归一化**布局条目映射到学生自己的画布尺寸。
 */
function mapLayoutEntry(
  entry: TilingLayoutEntry,
  width: number,
  height: number,
  element: RemoteTilingElement,
): Record<string, number> | null {
  if (entry.shape === 'circle') {
    const radius = (entry.radius ?? 0) * Math.min(width, height);
    if (radius <= 0) return null;
    return {
      x: entry.x * width,
      y: entry.y * height,
      radius,
    };
  }
  const w = (entry.width ?? 0) * width;
  const h = (entry.height ?? 0) * height;
  if (w <= 0 || h <= 0) return null;
  void element;
  return {
    x: entry.x * width,
    y: entry.y * height,
    width: w,
    height: h,
  };
}

function round4(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '';
  return String(Math.round(value * 10000) / 10000);
}
