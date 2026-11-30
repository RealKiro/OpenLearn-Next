/**
 * 全屏主导视图 presenter。
 *
 * 把「教师广播的远程状态」与「本机状态」统一收敛为一个视图对象，
 * 消费方（InteractiveWhiteboard / WhiteboardFullscreenOverlay）只读
 * `surface` / `elementId` / `isRemote` / `dismissible`，不再各自判断
 * board / browser / fill 三个 mode 的远程与退出语义。
 *
 * 优先级解析完全交给 `resolveFullscreenView`（browser > board > fill，
 * 同级远程优先），这里只负责订阅 store 并派生「当前生效的那一层」。
 */
import { useWhiteboardViewStore } from '../../../store/whiteboardViewStore';
import { resolveFullscreenView, type FullscreenResolution } from '../core/view-model';

export interface FullscreenPresenter extends FullscreenResolution {
  /** 按优先级生效的那一层的元素 id */
  elementId: string | null;
  /** 当前生效层是否来自教师广播 */
  isRemote: boolean;
  /** 当前生效层是否允许本地退出（远程同步为 false） */
  dismissible: boolean;
}

export interface UseFullscreenPresenterInput {
  followRemoteFullscreen?: boolean;
  localBoardElementId?: string | null;
  localBrowserElementId?: string | null;
  localFillElementId?: string | null;
}

export function useFullscreenPresenter(input: UseFullscreenPresenterInput): FullscreenPresenter {
  const remoteBoardElementId = useWhiteboardViewStore((s) => s.remoteFullscreenElementId);
  const remoteBrowserElementId = useWhiteboardViewStore((s) => s.remoteBrowserFullscreenElementId);
  const remoteFillElementId = useWhiteboardViewStore((s) => s.remoteFillElementId);

  const view = resolveFullscreenView({
    followRemoteFullscreen: input.followRemoteFullscreen,
    remoteBoardElementId,
    localBoardElementId: input.localBoardElementId,
    remoteBrowserElementId,
    localBrowserElementId: input.localBrowserElementId,
    remoteFillElementId,
    localFillElementId: input.localFillElementId,
  });

  const active =
    view.surface === 'browser'
      ? view.browser
      : view.surface === 'board'
        ? view.board
        : view.surface === 'fill'
          ? view.fill
          : null;

  return {
    ...view,
    elementId: active?.elementId ?? null,
    isRemote: active?.isRemote ?? false,
    dismissible: active?.dismissible ?? true,
  };
}

export default useFullscreenPresenter;
