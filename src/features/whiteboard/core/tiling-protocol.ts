/**
 * 白板「平铺状态」课堂广播协议。
 *
 * 背景（Issue IL043R）：教师端开启自动平铺后，平铺结果是以**教师画布的绝对像素**
 * 写进白板元素数据的（`x/y/width/height`）。学生端拿到同一份数据后按同样的像素
 * 渲染，于是「组件宽度和教师端一致」，但学生屏幕尺寸不同 —— 轻则留白、重则溢出。
 *
 * 协议只传**状态**，不传几何：
 *  - `enabled`：教师是否处于平铺状态（这是学生端自己重算的唯一开关）；
 *  - `stackDirection` / `tileOrder`：平铺的切分偏好与顺序提示（元素数据里的
 *    `tileOrder` 优先，广播里的只是「数据尚未到达」时的引导值）；
 *  - `layout`：教师端**手工调整**过布局（拖拽切分 / 拖动分割条）时的完整布局，
 *    已按教师画布归一化到 0..1。这类布局不是标准 BSP 平铺，学生端无法用同一套
 *    算法重算，只能按比例映射到自己的屏幕。
 *
 * 服务端不引用本文件（生产代码不从 `src/` 导入），事件名在
 * `server/presence.ts` 里各有一份本地常量，两边靠事件名字符串对齐。
 */
import type { StackDirection } from '../utils/auto-tiling';

/** 教师端 → 服务端：广播当前平铺状态 */
export const TEACHER_BROADCAST_TILING = 'teacher-broadcast-tiling';
/** 服务端 → 学生端：平铺状态变更 */
export const WHITEBOARD_TILING_CHANGED = 'whiteboard-tiling-changed';

/**
 * 归一化后的单个平铺布局条目。
 *
 * 坐标一律按**教师画布尺寸**归一化（0..1），学生端再乘以自己的画布尺寸，
 * 从而在任意屏幕比例下都铺满自己的可视区。
 */
export interface TilingLayoutEntry {
  id: string;
  /** 圆形走 radius（x/y 为圆心），其余走 width/height */
  shape: 'rect' | 'circle';
  /** 归一化的左上角 / 圆心 x */
  x: number;
  /** 归一化的左上角 / 圆心 y */
  y: number;
  /** shape='rect'：归一化宽度 */
  width?: number;
  /** shape='rect'：归一化高度 */
  height?: number;
  /** shape='circle'：按教师画布短边归一化的半径 */
  radius?: number;
}

/** 平铺状态（广播载荷的主体部分） */
export interface TilingBroadcastState {
  /** 教师是否处于自动平铺状态 */
  enabled: boolean;
  /** 单边全域切分偏好 */
  stackDirection?: StackDirection;
  /**
   * 实际生效的**首个切分方向**（'vertical' = 左右分栏，'horizontal' = 上下分栏）。
   *
   * 教师端与学生端屏幕比例不同时，长宽比自适应会在跨过 1:1 时翻转切分方向，
   * 两边排布就不一致了。把教师实际生效的方向广播出来，学生端据此复现同一套排布。
   */
  firstSplit?: 'vertical' | 'horizontal';
  /** 平铺顺序提示（元素 id 数组）。元素数据里的 `tileOrder` 优先于此。 */
  tileOrder?: string[];
  /**
   * 教师端手工布局（拖拽切分 / 拖动分割条）的完整布局，已归一化。
   * 缺省表示标准 BSP 平铺 —— 学生端可用同一套算法在自己的屏幕上重算。
   */
  layout?: TilingLayoutEntry[];
}

/** 广播载荷（服务端转发时原样透传） */
export interface TilingBroadcastPayload extends TilingBroadcastState {
  lessonId: string;
  classId?: string | null;
}
