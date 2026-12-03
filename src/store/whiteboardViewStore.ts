import { createStore } from 'zustand/vanilla';
import { useStore } from 'zustand';
import type { TilingBroadcastState } from '../features/whiteboard/core/tiling-protocol';

/**
 * 白板「远程视图」共享状态。
 *
 * 教师端在互动课堂中最大化某个白板组件时，会通过
 * `whiteboard-update { type: 'fullscreen-change' }` 广播组件 id；
 * 学生端收到后写入本 store，从而进入「同步最大化」视图。
 *
 * 之所以独立于 `InteractiveWhiteboard` 组件生命周期：
 *  - 学生切到「互动课件 / 作业提交」标签页时白板会被卸载，
 *    若状态留在组件内会丢失，切回白板后无法恢复教师的最大化视图；
 *  - 需要由 App 层（`useClassroomSocket`）在收到广播时读取该状态，
 *    强制把学生标签页切回白板。
 */
export interface WhiteboardViewState {
  /** 教师端当前最大化的白板组件 id（null 表示未最大化） */
  remoteFullscreenElementId: string | null;
  setRemoteFullscreenElementId: (elementId: string | null) => void;
  clearRemoteFullscreen: () => void;
  /**
   * 教师端当前「整个浏览器全屏」的组件 id（null 表示未进入）。
   * 与 `remoteFullscreenElementId`（白板内最大化）是两种能力，分开记录：
   * 退出其中一种不应影响另一种。原生全屏只在本机发起，学生端只跟随占满视口。
   */
  remoteBrowserFullscreenElementId: string | null;
  setRemoteBrowserFullscreenElementId: (elementId: string | null) => void;
  /**
   * 教师「铺满白板」（专注锁定下同步）的组件 id（null 表示未铺满）。
   * 与 board / browser 分开记录：退出一种不应影响另一种。
   */
  remoteFillElementId: string | null;
  setRemoteFillElementId: (elementId: string | null) => void;
  /**
   * 教师端当前的白板**平铺状态**（null 表示尚未收到过广播）。
   *
   * Issue IL043R：教师开启平铺后，平铺结果是以教师画布的绝对像素写进元素数据的，
   * 学生端照搬像素在尺寸不同的屏幕上必然错位。这里只保存**状态**，
   * 学生端拿到后用自己的画布尺寸重算同一套平铺算法。
   *
   * 连同 `lessonId` 一起保存：学生可能在多节课之间切换，
   * 必须确认广播属于当前这节课，否则会把别的课节的平铺状态套到当前白板上。
   */
  remoteTiling: { lessonId: string; state: TilingBroadcastState } | null;
  setRemoteTiling: (value: { lessonId: string; state: TilingBroadcastState } | null) => void;
}

export const whiteboardViewStore = createStore<WhiteboardViewState>((set) => ({
  remoteFullscreenElementId: null,
  setRemoteFullscreenElementId: (remoteFullscreenElementId) => set({ remoteFullscreenElementId }),
  clearRemoteFullscreen: () => set({ remoteFullscreenElementId: null }),
  remoteBrowserFullscreenElementId: null,
  setRemoteBrowserFullscreenElementId: (remoteBrowserFullscreenElementId) => set({ remoteBrowserFullscreenElementId }),
  remoteFillElementId: null,
  setRemoteFillElementId: (remoteFillElementId) => set({ remoteFillElementId }),
  remoteTiling: null,
  setRemoteTiling: (remoteTiling) => set({ remoteTiling }),
}));

export const useWhiteboardViewStore = <T>(selector: (state: WhiteboardViewState) => T) =>
  useStore(whiteboardViewStore, selector);

/**
 * 非 React 环境（socket 回调）读取当前远程最大化组件 id。
 */
export const getRemoteFullscreenElementId = () => whiteboardViewStore.getState().remoteFullscreenElementId;
