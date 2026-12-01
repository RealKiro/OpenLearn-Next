import { createContext, useContext } from 'react';

/**
 * 分页条宿主槽位（Issue IKZ588 后续）。
 *
 * 白板的分页条默认渲染在画布外的独立条带里；当外层页面（如学生课堂顶栏）
 * 提供自己的容器时，分页条通过 portal 进入该容器，与「环节 / 心情打卡」
 * 共用一行，避免再占一条空白带。
 *
 * 未提供容器时保持画布外条带的兜底布局，教师端/备课端行为不变。
 */
const WhiteboardPageBarPortalContext = createContext<HTMLElement | null>(null);

export const WhiteboardPageBarPortalProvider = WhiteboardPageBarPortalContext.Provider;

/** 读取宿主预留的分页条容器；未提供时返回 null。 */
export function useWhiteboardPageBarPortalTarget(): HTMLElement | null {
  return useContext(WhiteboardPageBarPortalContext);
}
