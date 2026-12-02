/**
 * 内容相等判定 —— 供「轮询回来的同一份数据」做引用去重。
 *
 * 全局轮询（`useAppPolling`，2s）会把同一份列表反复塞回 state / store。
 * 若每次都换成一个新数组或新对象，所有以它为依赖的 effect 与下游组件都会被
 * 每 2 秒击穿一次（历史症状：课堂「学生提交数据」列表周期性闪动、白板级联
 * 重渲染）。各 hook / slice 的写法统一为：
 *
 * ```ts
 * setX((prev) => (contentEqual(prev, next) ? prev : next));
 * ```
 *
 * 实现是 JSON 序列化比对：轮询响应来自同一套服务端序列化逻辑，键序稳定，
 * 因此「序列化结果相同」等价于「内容相同」。它的目标是判定同一份数据是否
 * 变化，而不是通用深比较 —— 不处理循环引用，也不区分函数值。
 */

/** 把值序列化成可比较的内容键（供 ref 缓存的新旧两份数据比对）。 */
export function toContentKey(value: unknown): string {
  return JSON.stringify(value);
}

/** 两份数据内容是否一致（键序敏感，见文件头说明）。 */
export function contentEqual(a: unknown, b: unknown): boolean {
  return toContentKey(a) === toContentKey(b);
}
