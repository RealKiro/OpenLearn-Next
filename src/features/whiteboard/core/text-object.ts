/**
 * 白板「文字对象」的纯逻辑。
 *
 * 背景（IKZ57Y）：此前白板上的文字对象只有两条路径 —— 工具栏文本工具落一个
 * 写死内容为 `'Click to edit...'` 的 Konva Text，或者在属性侧栏里改 `text` 字段。
 * 两者都让「新增 / 编辑」变得不可预期：
 *
 * - 新建的对象带着占位文案落库，永远不会被替换成真实内容 → 画布上留一堆
 *   `'Click to edit...'` 的僵尸对象；
 * - 新建后既不选中也不聚焦，用户不知道自己刚刚造了什么；
 * - 文本工具不会自动切回选择态，连点两下就多出两个空对象。
 *
 * 本模块把「文字草稿」的语义收敛成纯函数，便于单测锁定口径，也便于 UI 层
 * （内联编辑器 / Konva 渲染）复用同一套默认值与度量逻辑。
 */

/** 文字对象的基准字号（未乘全局字体缩放）。 */
export const TEXT_DEFAULT_FONT_SIZE = 16;

/** 内联编辑器的最小宽度（避免只有一个字符宽的光标难以点中）。 */
export const TEXT_EDITOR_MIN_WIDTH = 96;

/** 文字对象的草稿（画布坐标系）。 */
export interface TextDraft {
  /** 画布坐标 X（左上角）。 */
  x: number;
  /** 画布坐标 Y（左上角）。 */
  y: number;
  /** 文本内容。 */
  text: string;
  /** 基准字号（未乘全局字体缩放）。 */
  fontSize: number;
  /** 文字颜色。 */
  color: string;
}

/** 判断文本是否「空」——空白串与纯空格都不值得落库。 */
export function isBlankText(text: string | null | undefined): boolean {
  return typeof text !== 'string' || text.trim().length === 0;
}

/**
 * 归一化草稿：坐标与字号必须是有限数，否则渲染会出现 NaN 位置（元素直接消失）。
 */
export function normalizeTextDraft(draft: Partial<TextDraft> | null | undefined): TextDraft {
  const num = (value: unknown, fallback: number) => (Number.isFinite(Number(value)) ? Number(value) : fallback);
  return {
    x: num(draft?.x, 0),
    y: num(draft?.y, 0),
    text: typeof draft?.text === 'string' ? draft.text : '',
    fontSize: num(draft?.fontSize, TEXT_DEFAULT_FONT_SIZE),
    color: typeof draft?.color === 'string' && draft.color ? draft.color : 'black',
  };
}

/** 新建一份文字草稿。 */
export function createTextDraft(x: number, y: number, color: string, fontSize = TEXT_DEFAULT_FONT_SIZE): TextDraft {
  return normalizeTextDraft({ x, y, text: '', fontSize, color });
}

/**
 * 把草稿转成落库用的元素数据。
 *
 * `page` / `pageId` / `segmentId` 由调用方补齐（页面身份在删页/移页后会错位，
 * 必须落稳定的 `pageId`）。
 */
export function toTextElementData(draft: TextDraft): Record<string, unknown> {
  const normalized = normalizeTextDraft(draft);
  return {
    text: normalized.text,
    x: normalized.x,
    y: normalized.y,
    fontSize: normalized.fontSize,
    color: normalized.color,
  };
}

let measureContext: CanvasRenderingContext2D | null | undefined;

/**
 * 量一段文字的渲染宽度（像素）。
 *
 * 内联编辑器要贴着画布上的文字落位，宽度必须和 Konva 渲染出来的宽度一致，
 * 否则「编辑器里看到的位置」和「画布上文字的位置」会错开。用 2D canvas 的
 * `measureText` 量，与 Konva 用的是同一套字体度量。
 *
 * jsdom / 无 canvas 环境下降级为按字符数估算（只用于测试环境与极端降级）。
 */
export function measureTextWidth(text: string, fontSize: number, fontFamily = 'sans-serif'): number {
  const size = Number.isFinite(fontSize) && fontSize > 0 ? fontSize : TEXT_DEFAULT_FONT_SIZE;
  const content = typeof text === 'string' ? text : '';
  if (content.length === 0) return 0;

  if (measureContext === undefined) {
    try {
      measureContext = document.createElement('canvas').getContext('2d');
    } catch {
      measureContext = null;
    }
  }
  if (measureContext) {
    try {
      measureContext.font = `${size}px ${fontFamily}`;
      return Math.ceil(measureContext.measureText(content).width);
    } catch {
      /* 落到估算分支 */
    }
  }
  // 降级估算：ASCII 约 0.55em，CJK 约 1em。
  let width = 0;
  for (const char of content) {
    width += /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/.test(char) ? size : size * 0.55;
  }
  return Math.ceil(width);
}

/**
 * 内联编辑器的宽度：至少能放下一个字符宽，外加一点余量避免光标贴边。
 */
export function resolveTextEditorWidth(text: string, fontSize: number, fontFamily = 'sans-serif'): number {
  return Math.max(TEXT_EDITOR_MIN_WIDTH, measureTextWidth(text, fontSize, fontFamily) + 8);
}
