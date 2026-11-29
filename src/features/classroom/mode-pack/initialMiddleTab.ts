import { resolveLessonModePackDeliveryMode } from '../../../../packages/core/plugin-host/course-delivery-mode';
import {
  BUILTIN_WHITEBOARD_MODE_PACK_ID,
  BUILTIN_XUEAN_MODE_PACK,
  modePackCoversSegmentType,
} from '../../../../packages/core/plugin-host/mode-pack';

/** 判定只需要环节类型，其余字段（标题、时长等）原样保留。 */
export type TimelineSegmentLike = { type?: string | null; [key: string]: unknown };

/** 参与判定的课时字段：`Lesson` 与课堂列表里的精简对象都兼容。 */
export interface XueanAutoTabLesson {
  mode_pack_id?: string | null;
  delivery_mode?: string | null;
  /** 备课时间轴：编辑器存 JSON 字符串，课堂运行期也可能是已解析的数组。 */
  timeline?: string | readonly TimelineSegmentLike[] | null;
}

/** 从课时 timeline 读出环节列表；空值或解析失败按「没有环节」处理，不抛错。 */
function readSegments(timeline: XueanAutoTabLesson['timeline']): readonly TimelineSegmentLike[] {
  if (!timeline) return [];
  if (typeof timeline !== 'string') return Array.isArray(timeline) ? timeline : [];
  try {
    const parsed: unknown = JSON.parse(timeline);
    return Array.isArray(parsed) ? (parsed as TimelineSegmentLike[]) : [];
  } catch {
    return [];
  }
}

/** 时间轴里是否存在被内置学案包认领的环节（`xuean` / `xuean:*`）。 */
function hasXueanSegment(lesson: XueanAutoTabLesson): boolean {
  return readSegments(lesson.timeline).some((segment) =>
    modePackCoversSegmentType(BUILTIN_XUEAN_MODE_PACK, segment?.type ?? ''),
  );
}

/**
 * 这节课在课堂里是否按「学案课」对待（中间栏工作区、顶栏紧凑布局、开课前设置弹窗）。
 *
 * 判定顺序：
 * 1. `mode_pack_id` / `delivery_mode` 声明为学案 → 是；
 * 2. 显式声明白板（内置白板包或 `delivery_mode: 'whiteboard'`）→ 否，尊重声明；
 * 3. 全量兜底：时间轴里存在学案环节（`xuean` / `xuean:*`）→ 是。
 *    升级前的老课常缺 `delivery_mode`，但学案课的时间轴环节一定带 `xuean` 前缀，
 *    靠这一条把「实际是学案、只是没写字段」的课也认出来，避免教师每节课手动切。
 */
export function isXueanLessonForClassroom(lesson: XueanAutoTabLesson | null | undefined): boolean {
  if (!lesson) return false;
  const packId = typeof lesson.mode_pack_id === 'string' && lesson.mode_pack_id.trim() ? lesson.mode_pack_id : null;
  const deliveryMode =
    typeof lesson.delivery_mode === 'string' && lesson.delivery_mode.trim() ? lesson.delivery_mode.trim() : null;
  if (resolveLessonModePackDeliveryMode(packId, deliveryMode) === 'xuean') return true;
  if (packId === BUILTIN_WHITEBOARD_MODE_PACK_ID || deliveryMode === 'whiteboard') return false;
  return hasXueanSegment(lesson);
}

/**
 * 学案课进入课堂时是否应默认落在「环节工作区」（`segment_main`）。
 *
 * 除「这节课是学案课」外还要求 mode pack 开启：关闭时课堂只有白板页这一套界面，
 * 自动切过去也没有对应工作区。
 */
export function shouldAutoSelectSegmentMain(
  lesson: XueanAutoTabLesson | null | undefined,
  modePacksEnabled: boolean,
): boolean {
  return modePacksEnabled && isXueanLessonForClassroom(lesson);
}
