import React from 'react';
import { useElementViewportRect } from '../hooks/useElementViewportRect';
import { BrowserFullscreenHost, BROWSER_FULLSCREEN_PADDING } from '../widgets/BrowserFullscreenHost';
import { WidgetFullscreenStage } from '../widgets/WidgetFullscreenStage';
import { FullscreenOverlay } from '../fullscreen/FullscreenRendererRegistry';
import { parseElementData } from '../utils/element-cache';
import { findElementCapability } from '../core/element-capabilities';

export interface WhiteboardFullscreenOverlayProps {
  containerSize: { width: number; height: number };
  browserFullscreenElementId: string | null;
  isRemoteBrowserFullscreen: boolean;
  isBrowserFullscreenDismissible: boolean;
  browserFullscreen: { exit: () => void | Promise<void>; [key: string]: any };
  effectiveFullscreenElementId: string | null;
  isRemoteFullscreen: boolean;
  isFullscreenDismissible: boolean;
  applyFullscreen: (id: string | null) => void;
  /** 铺满白板可见区域的元素（本地状态）；null 表示未启用 */
  fillElementId: string | null;
  /** 退出「铺满白板」（不广播，纯本地视图） */
  onCloseFill: () => void;
  /** 画布视口节点：用来量出「白板可见区域」在浏览器中的矩形 */
  viewportRef: React.RefObject<HTMLDivElement | null>;
  safeElements: Array<{ id: string; type: string; data: string; [key: string]: any }>;
  lessonId: string;
  readOnly: boolean;
  renderElement: (el: any, opts?: any) => React.ReactNode;
  children: React.ReactNode;
}

const fullscreenTitle = (type: string): string => findElementCapability(type)?.label ?? type;

export const WhiteboardFullscreenOverlay: React.FC<WhiteboardFullscreenOverlayProps> = ({
  containerSize,
  browserFullscreenElementId,
  isRemoteBrowserFullscreen,
  isBrowserFullscreenDismissible,
  browserFullscreen,
  effectiveFullscreenElementId,
  isRemoteFullscreen,
  isFullscreenDismissible,
  applyFullscreen,
  fillElementId,
  onCloseFill,
  viewportRef,
  safeElements,
  lessonId,
  readOnly,
  renderElement,
  children,
}) => {
  // 必须在任何提前 return 之前调用 hook（React 规则）。
  const fillBounds = useElementViewportRect(viewportRef, !!fillElementId);

  if (containerSize.width <= 0 || containerSize.height <= 0) {
    return null;
  }

  // 1. 浏览器全屏优先于白板全屏：脱离白板、占满视口
  if (browserFullscreenElementId) {
    const bfsEl = safeElements.find((e) => e.id === browserFullscreenElementId);
    if (!bfsEl) {
      if (isRemoteBrowserFullscreen) {
        return (
          <div className="w-full h-full flex flex-col items-center justify-center bg-slate-900/80 backdrop-blur-xs text-white">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-indigo-400 mb-3" />
            <p className="text-xs font-medium text-slate-200">正在同步教师端的浏览器全屏组件...</p>
          </div>
        );
      }
      return null;
    }
    const bfsData = parseElementData(bfsEl);
    return (
      <BrowserFullscreenHost
        elementId={browserFullscreenElementId}
        type={bfsEl.type}
        data={bfsData}
        lessonId={lessonId}
        readOnly={readOnly}
        dismissible={isBrowserFullscreenDismissible}
        onExit={() => void browserFullscreen.exit()}
        renderContent={(viewport) => (
          <WidgetFullscreenStage width={viewport.width} height={viewport.height}>
            {renderElement(bfsEl, {
              fullscreen: {
                width: viewport.width,
                height: viewport.height,
                padding: BROWSER_FULLSCREEN_PADDING,
              },
            })}
          </WidgetFullscreenStage>
        )}
      />
    );
  }

  // 2. 白板全屏覆盖
  if (effectiveFullscreenElementId) {
    const fsEl = safeElements.find((e) => e.id === effectiveFullscreenElementId);
    if (!fsEl) {
      if (isRemoteFullscreen) {
        return (
          <div className="w-full h-full flex flex-col items-center justify-center bg-slate-900/60 backdrop-blur-xs text-white">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-indigo-400 mb-3" />
            <p className="text-xs font-medium text-slate-200">正在同步教师端全屏组件...</p>
          </div>
        );
      }
      return null;
    }
    const fsData = parseElementData(fsEl);
    return (
      <FullscreenOverlay
        type={fsEl.type}
        title={fullscreenTitle(fsEl.type)}
        data={fsData}
        containerSize={containerSize}
        dismissible={isFullscreenDismissible}
        onClose={() => applyFullscreen(null)}
        lessonId={lessonId}
        elementId={fsEl.id}
        readOnly={readOnly}
        renderContent={(size) => (
          <WidgetFullscreenStage width={size.width} height={size.height}>
            {renderElement(fsEl, {
              fullscreen: { width: size.width, height: size.height, padding: 0 },
            })}
          </WidgetFullscreenStage>
        )}
      />
    );
  }

  // 3. 铺满白板可见区域：贴合画布视口矩形，不脱离白板、不进入原生全屏
  if (fillElementId) {
    const fillEl = safeElements.find((e) => e.id === fillElementId);
    if (fillEl && fillBounds && fillBounds.width > 0 && fillBounds.height > 0) {
      const fillData = parseElementData(fillEl);
      return (
        <FullscreenOverlay
          type={fillEl.type}
          title={fullscreenTitle(fillEl.type)}
          data={fillData}
          containerSize={containerSize}
          dismissible
          onClose={onCloseFill}
          lessonId={lessonId}
          elementId={fillEl.id}
          readOnly={readOnly}
          bounds={fillBounds}
          renderContent={(size) => (
            <WidgetFullscreenStage width={size.width} height={size.height}>
              {renderElement(fillEl, {
                fullscreen: { width: size.width, height: size.height, padding: 0 },
              })}
            </WidgetFullscreenStage>
          )}
        />
      );
    }
    // 元素缺失或视口尚未量出：退回常规渲染，等 state / 矩形就绪后再接管
  }

  // 4. 常规 Stage 渲染
  return <>{children}</>;
};
