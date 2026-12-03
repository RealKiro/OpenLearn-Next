import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { v7 as uuidv7 } from 'uuid';
import { frontendEventBus } from '../../../services/event-bus';
import {
  computeTiling,
  resolveFirstSplit,
  toTileCandidate,
  toTiledGeometry,
  isTileableType,
  geometryKeys,
  extractGeometry,
  candidatePreTileGeometry,
  sameGeometry,
  detectTilingSplitters,
  applySplitterDrag,
  applyContainerSplit,
  sortCandidatesForTiling,
  type TileCandidate,
  type BoxWithId,
  type TilingSplitter,
  type DropZoneActionType,
  type StackDirection,
  type TilingElementData,
} from '../utils/auto-tiling';
import { parseElementData } from '../utils/element-cache';
import { getDefaultElementSize } from '../core/element-capabilities';
import type { TilingBroadcastState, TilingLayoutEntry } from '../core/tiling-protocol';

export interface WhiteboardElement {
  id: string;
  type: string;
  data: string;
}

export interface WhiteboardPageItem {
  id: string;
  title?: string;
  name?: string;
  sortOrder?: number;
  [key: string]: any;
}

export interface UseAutoTilingStateParams {
  containerSize: { width: number; height: number };
  safeElements: WhiteboardElement[];
  getCurrentPageElements: () => WhiteboardElement[];
  onElementUpdate?: (elementId: string, data: any) => Promise<void>;
  lessonId: string;
  readOnly: boolean;
  setLocalGeometry: (id: string, geo: Record<string, number>) => void;
  localGeometryRef: React.MutableRefObject<Map<string, Record<string, number>>>;
  localGeometryVersion: number;
  currentPage: number;
  activeSegmentId?: string | null;
  pages: WhiteboardPageItem[];
  tileSplitPreferenceRef: React.MutableRefObject<StackDirection | undefined>;
  setIsSyncing: (syncing: boolean) => void;
  /**
   * 平铺状态变化回调（Issue IL043R）。
   *
   * 教师端开启/关闭平铺、重新平铺、交换、拖拽切分、拖动分割条后，
   * 由宿主（InteractiveWhiteboard）把状态广播给学生端。
   *
   * 只广播**状态**不广播绝对像素：学生端拿到后用自己的画布尺寸重算同一套平铺算法，
   * 从而在尺寸不同的屏幕上得到等价的相对布局。
   */
  onTilingStateChange?: (state: TilingBroadcastState) => void;
}

export interface ActiveSplitterDragState {
  splitter: TilingSplitter;
  startPointerPos: number;
  initialBoxes: BoxWithId[];
}

export function useAutoTilingState({
  containerSize,
  safeElements,
  getCurrentPageElements,
  onElementUpdate,
  lessonId,
  readOnly,
  setLocalGeometry,
  localGeometryRef,
  localGeometryVersion,
  currentPage,
  activeSegmentId,
  pages,
  tileSplitPreferenceRef,
  setIsSyncing,
  onTilingStateChange,
}: UseAutoTilingStateParams) {
  const [autoTileEnabled, setAutoTileEnabled] = useState(false);
  const [activeSplitterDrag, setActiveSplitterDrag] = useState<ActiveSplitterDragState | null>(null);
  const activeSplitterDragRef = useRef<ActiveSplitterDragState | null>(null);

  // getCurrentPageElements 的身份随渲染变化，不能进 effect 依赖；
  // 需要在事件回调里读取当前页元素时统一走这个 ref。
  const getCurrentPageElementsRef = useRef(getCurrentPageElements);
  getCurrentPageElementsRef.current = getCurrentPageElements;

  /**
   * 当前布局是否已被「手工调整」偏离标准 BSP 平铺。
   *
   * 拖拽切分（insertTileInDirection）与拖动分割条会产出非 BSP 布局，
   * 学生端无法用同一套算法重算，只能按比例映射教师的手工布局。
   * 重新平铺（applyAutoTilingForElements）会把它重置回标准 BSP。
   */
  const manualLayoutRef = useRef(false);

  // 平铺广播的尾随节流器（拖拽窗口 / 连续重排时合并广播）
  const pendingTilingStateRef = useRef<TilingBroadcastState | null>(null);
  const tilingStateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const emitTilingState = useCallback(
    (state: TilingBroadcastState) => {
      if (!onTilingStateChange) return;
      // 合并广播：拖拽窗口会连续触发「重新平铺」，逐次广播会打爆 socket。
      // 这里只保留**最后**一个状态，并在 120ms 后发出（尾随节流）。
      pendingTilingStateRef.current = state;
      if (tilingStateTimerRef.current !== null) return;
      tilingStateTimerRef.current = setTimeout(() => {
        tilingStateTimerRef.current = null;
        const pending = pendingTilingStateRef.current;
        pendingTilingStateRef.current = null;
        if (pending) onTilingStateChange(pending);
      }, 120);
    },
    [onTilingStateChange],
  );

  // 组件卸载时丢弃尚未发出的广播，避免向已断开的 socket 写入
  useEffect(
    () => () => {
      if (tilingStateTimerRef.current !== null) {
        clearTimeout(tilingStateTimerRef.current);
        tilingStateTimerRef.current = null;
      }
      pendingTilingStateRef.current = null;
    },
    [],
  );

  /**
   * 抓取当前页所有可平铺元素的**有效几何**（覆盖层优先）并按教师画布归一化，
   * 供学生端按比例映射到自己的屏幕。
   */
  const buildNormalizedManualLayout = useCallback((): TilingLayoutEntry[] | undefined => {
    const containerWidth = containerSize.width;
    const containerHeight = containerSize.height;
    if (containerWidth <= 0 || containerHeight <= 0) return undefined;
    const minSide = Math.min(containerWidth, containerHeight);
    if (minSide <= 0) return undefined;

    const entries: TilingLayoutEntry[] = [];
    for (const el of getCurrentPageElementsRef.current()) {
      if (!isTileableType(el.type)) continue;
      const data = parseElementData<TilingElementData | null>(el, null);
      if (!data) continue;
      const overlay = localGeometryRef.current.get(el.id);
      const defaultSize = getDefaultElementSize(el.type, data);
      if (el.type === 'circle') {
        const x = Number(overlay?.x ?? data.x ?? 0);
        const y = Number(overlay?.y ?? data.y ?? 0);
        const radius = Number(overlay?.radius ?? data.radius ?? defaultSize.width / 2);
        entries.push({
          id: el.id,
          shape: 'circle',
          x: x / containerWidth,
          y: y / containerHeight,
          radius: radius / minSide,
        });
      } else {
        const x = Number(overlay?.x ?? data.x ?? 0);
        const y = Number(overlay?.y ?? data.y ?? 0);
        const width = Number(overlay?.width ?? data.width ?? defaultSize.width);
        const height = Number(overlay?.height ?? data.height ?? defaultSize.height);
        entries.push({
          id: el.id,
          shape: 'rect',
          x: x / containerWidth,
          y: y / containerHeight,
          width: width / containerWidth,
          height: height / containerHeight,
        });
      }
    }
    return entries.length > 0 ? entries : undefined;
  }, [containerSize, localGeometryRef]);

  useEffect(() => {
    activeSplitterDragRef.current = activeSplitterDrag;
  }, [activeSplitterDrag]);

  /**
   * 当前页可平铺元素的平铺顺序（按元素数据里的 `tileOrder` 升序）。
   *
   * 用于广播顺序提示：学生端优先采用**广播里的顺序**，因为它与本次状态变更同时到达，
   * 比元素数据（可能还没同步到）更新。
   */
  const buildCurrentTileOrder = useCallback((): string[] => {
    const items: { id: string; order: number | undefined; index: number }[] = [];
    getCurrentPageElementsRef
      .current()
      .filter((el) => isTileableType(el.type))
      .forEach((el, index) => {
        const data = parseElementData<TilingElementData | null>(el, null);
        const order = typeof data?.tileOrder === 'number' ? data.tileOrder : undefined;
        items.push({ id: el.id, order, index });
      });
    items.sort((a, b) => {
      if (a.order !== undefined && b.order !== undefined) return a.order - b.order;
      if (a.order !== undefined) return -1;
      if (b.order !== undefined) return 1;
      return a.index - b.index;
    });
    return items.map((item) => item.id);
  }, []);

  /**
   * 当前容器在给定切分偏好下**实际生效的首个切分方向**（用于广播）。
   */
  const currentFirstSplit = useCallback(
    (stackDirection?: StackDirection): 'vertical' | 'horizontal' =>
      resolveFirstSplit(containerSize, { stackDirection }),
    [containerSize],
  );

  // 1. 指定列表平铺
  const applyAutoTilingForElements = useCallback(
    async (targetElements: WhiteboardElement[], forcedStackDirection?: StackDirection, customIdsOrder?: string[]) => {
      if (!onElementUpdate) return;
      if (containerSize.width <= 0 || containerSize.height <= 0) return;

      const tileableElements = targetElements.filter((el) => isTileableType(el.type));
      if (tileableElements.length === 0) return;

      const candidates: TileCandidate[] = [];
      const rawDataById = new Map<string, Record<string, any>>();
      const tileOrderMap = new Map<string, number | undefined>();

      let detectedStackDir: StackDirection | undefined = forcedStackDirection ?? tileSplitPreferenceRef.current;

      for (const el of tileableElements) {
        const data = parseElementData<Record<string, any> | null>(el, null);
        if (!data) continue;
        if (!detectedStackDir && data.tileStackDir) {
          detectedStackDir = data.tileStackDir;
        }
        const candidate = toTileCandidate(el, data, getDefaultElementSize(el.type, data));
        if (!candidate) continue;
        candidates.push(candidate);
        rawDataById.set(el.id, data);
        if (customIdsOrder) {
          const idx = customIdsOrder.indexOf(el.id);
          tileOrderMap.set(el.id, idx >= 0 ? idx : undefined);
        } else {
          tileOrderMap.set(el.id, typeof data.tileOrder === 'number' ? data.tileOrder : undefined);
        }
      }
      if (candidates.length === 0) return;

      const sortedCandidates = sortCandidatesForTiling(candidates, tileOrderMap);
      const results = computeTiling(sortedCandidates, containerSize, {
        stackDirection: detectedStackDir,
      });
      if (results.length === 0) return;

      // 标准 BSP 平铺：广播「平铺状态 + 顺序」。
      // 学生端用自己的画布尺寸重算同一套算法（computeTiling 在 fill 模式下
      // 只取决于「容器尺寸 + 元素个数 + 顺序 + stackDirection」），
      // 从而在尺寸不同的屏幕上得到等价的相对布局，而不是照搬教师的绝对像素。
      manualLayoutRef.current = false;
      emitTilingState({
        enabled: true,
        stackDirection: detectedStackDir,
        firstSplit: resolveFirstSplit(containerSize, { stackDirection: detectedStackDir }),
        tileOrder: sortedCandidates.map((candidate) => candidate.id),
      });

      let changed = false;
      setIsSyncing(true);
      try {
        for (let i = 0; i < sortedCandidates.length; i += 1) {
          const candidate = sortedCandidates[i];
          const current = rawDataById.get(candidate.id);
          if (!current) continue;
          const geometry = toTiledGeometry(candidate, results[i]) as Record<string, number>;
          const keys = geometryKeys(candidate.shape);
          if (
            sameGeometry(current, geometry, keys) &&
            current.tileOrder === i &&
            current.tileStackDir === detectedStackDir
          ) {
            continue;
          }
          changed = true;
          setLocalGeometry(candidate.id, geometry);
          const patch: Record<string, any> = {
            ...current,
            ...geometry,
            tileOrder: i,
            tileStackDir: detectedStackDir,
          };
          if (!current.__preTile) {
            // 用候选元素的有效几何（含类型默认尺寸）记录平铺前状态，
            // 否则缺少显式宽高的组件（如随堂测试）取消平铺后会塌缩成 0 宽高。
            patch.__preTile = candidatePreTileGeometry(candidate);
          }
          patch.__tiled = geometry;
          const targetEl =
            targetElements.find((e) => e.id === candidate.id) || safeElements.find((e) => e.id === candidate.id);
          if (targetEl) {
            targetEl.data = JSON.stringify(patch);
          }
          await onElementUpdate(candidate.id, patch);
        }
        if (!changed) return;
        frontendEventBus.publish({
          id: uuidv7(),
          type: 'whiteboard.element_updated',
          source: 'whiteboard',
          payload: { lessonId },
          timestamp: Date.now(),
          correlationId: lessonId,
        });
      } finally {
        setIsSyncing(false);
      }
    },
    [
      onElementUpdate,
      containerSize,
      safeElements,
      lessonId,
      setLocalGeometry,
      tileSplitPreferenceRef,
      setIsSyncing,
      emitTilingState,
    ],
  );

  // 2. 当前视口平铺
  const applyAutoTiling = useCallback(
    async (forcedStackDirection?: StackDirection, customIdsOrder?: string[]) => {
      const visibleElements = getCurrentPageElements().filter((el) => isTileableType(el.type));
      await applyAutoTilingForElements(visibleElements, forcedStackDirection, customIdsOrder);
    },
    [getCurrentPageElements, applyAutoTilingForElements],
  );

  // 3. 交换平铺元素
  const swapTileElements = useCallback(
    async (idA: string, idB: string) => {
      if (!onElementUpdate || idA === idB) return;
      const elA = safeElements.find((el) => el.id === idA);
      const elB = safeElements.find((el) => el.id === idB);
      if (!elA || !elB) return;

      const dataA = parseElementData<Record<string, any> | null>(elA, null);
      const dataB = parseElementData<Record<string, any> | null>(elB, null);
      if (!dataA || !dataB) return;

      const geoA = extractGeometry(dataA, elA.type === 'circle' ? 'circle' : 'rect');
      const geoB = extractGeometry(dataB, elB.type === 'circle' ? 'circle' : 'rect');
      const localA = localGeometryRef.current.get(idA);
      const localB = localGeometryRef.current.get(idB);
      const effectiveGeoA = { ...geoA, ...(localA || {}) };
      const effectiveGeoB = { ...geoB, ...(localB || {}) };

      const currentTiles = getCurrentPageElements().filter((el) => isTileableType(el.type));
      const indexA = currentTiles.findIndex((el) => el.id === idA);
      const indexB = currentTiles.findIndex((el) => el.id === idB);
      const orderA = typeof dataA.tileOrder === 'number' ? dataA.tileOrder : indexA >= 0 ? indexA : 0;
      const orderB = typeof dataB.tileOrder === 'number' ? dataB.tileOrder : indexB >= 0 ? indexB : 1;

      const patchA: Record<string, any> = {
        ...dataA,
        ...effectiveGeoB,
        tileOrder: orderB,
      };
      const patchB: Record<string, any> = {
        ...dataB,
        ...effectiveGeoA,
        tileOrder: orderA,
      };

      if (!dataA.__preTile) {
        patchA.__preTile = extractGeometry(dataA, elA.type === 'circle' ? 'circle' : 'rect');
      }
      if (!dataB.__preTile) {
        patchB.__preTile = extractGeometry(dataB, elB.type === 'circle' ? 'circle' : 'rect');
      }
      patchA.__tiled = effectiveGeoB;
      patchB.__tiled = effectiveGeoA;

      setLocalGeometry(idA, effectiveGeoB);
      setLocalGeometry(idB, effectiveGeoA);

      setIsSyncing(true);
      try {
        await Promise.all([onElementUpdate(idA, patchA), onElementUpdate(idB, patchB)]);
        frontendEventBus.publish({
          id: uuidv7(),
          type: 'whiteboard.element_updated',
          source: 'whiteboard',
          payload: { lessonId },
          timestamp: Date.now(),
          correlationId: lessonId,
        });
      } finally {
        setIsSyncing(false);
      }

      // 交换只改变元素与格子的对应关系，标准 BSP 平铺可以由学生端重算复现，
      // 因此广播新顺序即可（顺序提示优先于元素数据里的旧 tileOrder）；
      // 若当前布局已被手工调整过（非 BSP），则连同手工布局一起广播。
      emitTilingState({
        enabled: true,
        stackDirection: tileSplitPreferenceRef.current,
        firstSplit: currentFirstSplit(tileSplitPreferenceRef.current),
        tileOrder: buildCurrentTileOrder(),
        ...(manualLayoutRef.current ? { layout: buildNormalizedManualLayout() } : {}),
      });
    },
    [
      onElementUpdate,
      safeElements,
      getCurrentPageElements,
      setLocalGeometry,
      localGeometryRef,
      lessonId,
      setIsSyncing,
      emitTilingState,
      tileSplitPreferenceRef,
      buildCurrentTileOrder,
      buildNormalizedManualLayout,
      currentFirstSplit,
    ],
  );

  // 4. 还原平铺前状态
  const restoreAutoTiling = useCallback(async () => {
    if (!onElementUpdate) return;
    const restores: { id: string; patch: Record<string, any> }[] = [];

    for (const el of safeElements) {
      const data = parseElementData<Record<string, any> | null>(el, null);
      if (!data || !data.__preTile) continue;
      const { __preTile, __tiled, tileOrder, ...rest } = data;
      const keys = geometryKeys(el.type === 'circle' ? 'circle' : 'rect');
      const untouched = !__tiled || sameGeometry(data, __tiled, keys);
      restores.push({ id: el.id, patch: untouched ? { ...rest, ...__preTile } : rest });
    }
    if (restores.length === 0) return;

    setIsSyncing(true);
    try {
      for (const { id, patch } of restores) {
        const shape = patch.radius !== undefined ? 'circle' : 'rect';
        setLocalGeometry(id, extractGeometry(patch, shape));
        await onElementUpdate(id, patch);
      }
      frontendEventBus.publish({
        id: uuidv7(),
        type: 'whiteboard.element_updated',
        source: 'whiteboard',
        payload: { lessonId },
        timestamp: Date.now(),
        correlationId: lessonId,
      });
    } finally {
      setIsSyncing(false);
    }
  }, [onElementUpdate, safeElements, lessonId, setLocalGeometry, setIsSyncing]);

  // 5. 定向切分插入
  const insertTileInDirection = useCallback(
    async (sourceId: string, targetId: string, actionType: DropZoneActionType) => {
      if (!onElementUpdate || sourceId === targetId) return;

      const visibleElements = getCurrentPageElements().filter((el) => isTileableType(el.type));
      const currentBoxes: BoxWithId[] = visibleElements.map((el) => {
        const data = parseElementData(el);
        const defaultSize = getDefaultElementSize(el.type, data);
        const overlay = localGeometryRef.current.get(el.id);
        return {
          id: el.id,
          x: overlay?.x ?? data.x ?? 0,
          y: overlay?.y ?? data.y ?? 0,
          width: overlay?.width ?? data.width ?? defaultSize.width,
          height: overlay?.height ?? data.height ?? defaultSize.height,
        };
      });

      const padding = 12;
      const activeContainerArea = {
        x: padding,
        y: padding,
        width: Math.max(0, containerSize.width - padding * 2),
        height: Math.max(0, containerSize.height - padding * 2),
      };

      const patches = applyContainerSplit(sourceId, targetId, actionType, currentBoxes, activeContainerArea);
      if (Object.keys(patches).length === 0) return;

      setIsSyncing(true);
      try {
        for (const [id, patch] of Object.entries(patches)) {
          const currentBox = currentBoxes.find((b) => b.id === id);
          if (currentBox) {
            setLocalGeometry(
              id,
              Object.assign(
                {
                  x: currentBox.x,
                  y: currentBox.y,
                  width: currentBox.width,
                  height: currentBox.height,
                },
                patch,
              ),
            );
          }
        }

        await Promise.all(
          Object.entries(patches).map(async ([id, patch]) => {
            const el = safeElements.find((item) => item.id === id);
            if (!el) return;
            const data = parseElementData(el, {});
            const shape = el.type === 'circle' ? 'circle' : 'rect';
            const baseGeo = extractGeometry(data, shape);
            const updatedGeo = { ...baseGeo, ...patch };
            setLocalGeometry(id, updatedGeo);
            await onElementUpdate(id, { ...data, ...patch, __tiled: updatedGeo });
          }),
        );

        frontendEventBus.publish({
          id: uuidv7(),
          type: 'whiteboard.element_updated',
          source: 'whiteboard',
          payload: { lessonId },
          timestamp: Date.now(),
          correlationId: lessonId,
        });
      } finally {
        setIsSyncing(false);
      }

      // 定向切分产出的是**非 BSP 布局**，学生端无法用同一套算法重算，
      // 因此连同归一化后的手工布局一起广播。
      manualLayoutRef.current = true;
      emitTilingState({
        enabled: true,
        stackDirection: tileSplitPreferenceRef.current,
        firstSplit: currentFirstSplit(tileSplitPreferenceRef.current),
        tileOrder: buildCurrentTileOrder(),
        layout: buildNormalizedManualLayout(),
      });
    },
    [
      onElementUpdate,
      safeElements,
      getCurrentPageElements,
      containerSize,
      setLocalGeometry,
      localGeometryRef,
      lessonId,
      setIsSyncing,
      emitTilingState,
      tileSplitPreferenceRef,
      buildCurrentTileOrder,
      buildNormalizedManualLayout,
      currentFirstSplit,
    ],
  );

  // 6. 开关切换
  const handleToggleAutoTile = useCallback(() => {
    if (autoTileEnabled) {
      void restoreAutoTiling();
      manualLayoutRef.current = false;
      // 关闭平铺：学生端收到后清掉自己按比例重排的覆盖层，
      // 回落到教师同步过来的「平铺前」几何。
      emitTilingState({ enabled: false });
    } else {
      // 开启平铺：先发信号，具体顺序由随后的重新平铺补发。
      emitTilingState({ enabled: true });
    }
    setAutoTileEnabled(!autoTileEnabled);
  }, [autoTileEnabled, restoreAutoTiling, emitTilingState]);

  // 7. 当前所有处于平铺模式下的组件包围盒
  const currentTilingBoxes = useMemo<BoxWithId[]>(() => {
    if (!autoTileEnabled) return [];
    const visible = getCurrentPageElements().filter((el) => isTileableType(el.type));
    return visible.map((el) => {
      let data: Record<string, any> = {};
      try {
        data = JSON.parse(el.data);
      } catch {}
      const defaultSize = getDefaultElementSize(el.type, data);
      const overlay = localGeometryRef.current.get(el.id);
      return {
        id: el.id,
        x: overlay?.x ?? data.x ?? 0,
        y: overlay?.y ?? data.y ?? 0,
        width: overlay?.width ?? data.width ?? defaultSize.width,
        height: overlay?.height ?? data.height ?? defaultSize.height,
      };
    });
  }, [
    autoTileEnabled,
    safeElements,
    currentPage,
    activeSegmentId,
    pages,
    localGeometryVersion,
    getCurrentPageElements,
    localGeometryRef,
  ]);

  // 8. 平铺分割线
  const tilingSplitters = useMemo(() => {
    if (!autoTileEnabled || currentTilingBoxes.length < 2) return [];
    return detectTilingSplitters(currentTilingBoxes);
  }, [autoTileEnabled, currentTilingBoxes]);

  // 9. 分割条按下
  const handleSplitterPointerDown = useCallback(
    (e: React.PointerEvent, splitter: TilingSplitter) => {
      if (readOnly) return;
      e.preventDefault();
      e.stopPropagation();
      const startPointerPos = splitter.orientation === 'horizontal' ? e.clientY : e.clientX;
      setActiveSplitterDrag({
        splitter,
        startPointerPos,
        initialBoxes: currentTilingBoxes,
      });
    },
    [readOnly, currentTilingBoxes],
  );

  // 10. 自动平铺联动副作用
  const applyAutoTilingRef = useRef(applyAutoTiling);
  useEffect(() => {
    applyAutoTilingRef.current = applyAutoTiling;
  }, [applyAutoTiling]);

  const tileableIdsKey = useMemo(() => {
    if (!autoTileEnabled) return '';
    return getCurrentPageElements()
      .filter((el) => isTileableType(el.type))
      .map((el) => el.id)
      .join('|');
  }, [autoTileEnabled, safeElements, currentPage, activeSegmentId, pages, getCurrentPageElements]);

  useEffect(() => {
    if (!autoTileEnabled || !tileableIdsKey) return;
    void applyAutoTilingRef.current();
  }, [autoTileEnabled, tileableIdsKey]);

  useEffect(() => {
    if (!autoTileEnabled) return;
    if (containerSize.width <= 0 || containerSize.height <= 0) return;
    const timer = setTimeout(() => {
      void applyAutoTilingRef.current();
    }, 250);
    return () => clearTimeout(timer);
  }, [autoTileEnabled, containerSize.width, containerSize.height]);

  // 11. 分割线拖拽手势全局监听
  useEffect(() => {
    if (!activeSplitterDrag) return;

    const onPointerMove = (e: PointerEvent) => {
      if (!activeSplitterDragRef.current) return;
      const { splitter, startPointerPos, initialBoxes } = activeSplitterDragRef.current;
      const isHorizontal = splitter.orientation === 'horizontal';
      const currentPos = isHorizontal ? e.clientY : e.clientX;
      const delta = currentPos - startPointerPos;

      const patches = applySplitterDrag(splitter, delta, initialBoxes);
      for (const [id, patch] of Object.entries(patches)) {
        const currentBox = initialBoxes.find((b) => b.id === id);
        if (currentBox) {
          setLocalGeometry(id, {
            x: currentBox.x,
            y: currentBox.y,
            width: currentBox.width,
            height: currentBox.height,
            ...patch,
          });
        }
      }
    };

    const onPointerUp = async () => {
      if (!activeSplitterDragRef.current) return;
      const { splitter, startPointerPos, initialBoxes } = activeSplitterDragRef.current;
      const isHorizontal = splitter.orientation === 'horizontal';
      const currentPos = isHorizontal ? (window.event ? (window.event as any).clientY : 0) : 0;
      // Using delta directly
      setActiveSplitterDrag(null);

      if (onElementUpdate && initialBoxes.length > 0) {
        setIsSyncing(true);
        try {
          await Promise.all(
            initialBoxes.map(async (box) => {
              const el = safeElements.find((item) => item.id === box.id);
              if (!el) return;
              try {
                const data = JSON.parse(el.data);
                const local = localGeometryRef.current.get(box.id);
                if (local) {
                  await onElementUpdate(box.id, { ...data, ...local, __tiled: local });
                }
              } catch {}
            }),
          );
          frontendEventBus.publish({
            id: uuidv7(),
            type: 'whiteboard.element_updated',
            source: 'whiteboard',
            payload: { lessonId },
            timestamp: Date.now(),
            correlationId: lessonId,
          });
        } finally {
          setIsSyncing(false);
        }
      }

      // 拖动分割条同样是**非 BSP 布局**：广播归一化后的手工布局，
      // 学生端按比例映射到自己的屏幕。
      manualLayoutRef.current = true;
      emitTilingState({
        enabled: true,
        stackDirection: tileSplitPreferenceRef.current,
        firstSplit: currentFirstSplit(tileSplitPreferenceRef.current),
        tileOrder: buildCurrentTileOrder(),
        layout: buildNormalizedManualLayout(),
      });
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [
    activeSplitterDrag,
    onElementUpdate,
    safeElements,
    lessonId,
    setLocalGeometry,
    localGeometryRef,
    setIsSyncing,
    emitTilingState,
    tileSplitPreferenceRef,
    buildCurrentTileOrder,
    buildNormalizedManualLayout,
    currentFirstSplit,
  ]);

  return {
    autoTileEnabled,
    setAutoTileEnabled,
    handleToggleAutoTile,
    currentTilingBoxes,
    tilingSplitters,
    activeSplitterDrag,
    setActiveSplitterDrag,
    activeSplitterDragRef,
    handleSplitterPointerDown,
    applyAutoTiling,
    applyAutoTilingForElements,
    swapTileElements,
    restoreAutoTiling,
    insertTileInDirection,
  };
}
