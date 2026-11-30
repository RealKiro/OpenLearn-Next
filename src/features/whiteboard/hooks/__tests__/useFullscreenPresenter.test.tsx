import { beforeEach, describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useFullscreenPresenter } from '../useFullscreenPresenter';
import { whiteboardViewStore } from '../../../../store/whiteboardViewStore';

beforeEach(() => {
  const state = whiteboardViewStore.getState();
  state.setRemoteFullscreenElementId(null);
  state.setRemoteBrowserFullscreenElementId(null);
  state.setRemoteFillElementId(null);
});

describe('useFullscreenPresenter', () => {
  it('本地 board：可本地退出，非远程', () => {
    const { result } = renderHook(() => useFullscreenPresenter({ localBoardElementId: 'b1' }));

    expect(result.current.surface).toBe('board');
    expect(result.current.elementId).toBe('b1');
    expect(result.current.isRemote).toBe(false);
    expect(result.current.dismissible).toBe(true);
    expect(result.current.board.dismissible).toBe(true);
  });

  it('远程 board + 跟随：远程压过本地且不可退出', () => {
    act(() => {
      whiteboardViewStore.getState().setRemoteFullscreenElementId('r1');
    });
    const { result } = renderHook(() =>
      useFullscreenPresenter({ followRemoteFullscreen: true, localBoardElementId: 'b1' }),
    );

    expect(result.current.elementId).toBe('r1');
    expect(result.current.isRemote).toBe(true);
    expect(result.current.dismissible).toBe(false);
    expect(result.current.board.dismissible).toBe(false);
  });

  it('远程 fill 覆盖本地 fill，且只读 presenter 即知不可退出', () => {
    act(() => {
      whiteboardViewStore.getState().setRemoteFillElementId('rf1');
    });
    const { result } = renderHook(() =>
      useFullscreenPresenter({ followRemoteFullscreen: true, localFillElementId: 'f1' }),
    );

    expect(result.current.surface).toBe('fill');
    expect(result.current.elementId).toBe('rf1');
    expect(result.current.isRemote).toBe(true);
    expect(result.current.dismissible).toBe(false);
    expect(result.current.fill.isRemote).toBe(true);
  });

  it('不跟随时忽略远程 fill', () => {
    act(() => {
      whiteboardViewStore.getState().setRemoteFillElementId('rf1');
    });
    const { result } = renderHook(() => useFullscreenPresenter({ localFillElementId: 'f1' }));

    expect(result.current.elementId).toBe('f1');
    expect(result.current.isRemote).toBe(false);
    expect(result.current.dismissible).toBe(true);
  });

  it('browser 优先级高于 board 与 fill', () => {
    act(() => {
      whiteboardViewStore.getState().setRemoteBrowserFullscreenElementId('rb1');
    });
    const { result } = renderHook(() =>
      useFullscreenPresenter({
        followRemoteFullscreen: true,
        localBoardElementId: 'b1',
        localFillElementId: 'f1',
      }),
    );

    expect(result.current.surface).toBe('browser');
    expect(result.current.elementId).toBe('rb1');
    expect(result.current.isRemote).toBe(true);
    expect(result.current.dismissible).toBe(false);
  });
});
