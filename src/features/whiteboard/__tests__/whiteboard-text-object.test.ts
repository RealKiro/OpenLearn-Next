import { describe, it, expect } from 'vitest';
import {
  createTextDraft,
  isBlankText,
  measureTextWidth,
  normalizeTextDraft,
  resolveTextEditorWidth,
  TEXT_DEFAULT_FONT_SIZE,
  TEXT_EDITOR_MIN_WIDTH,
  toTextElementData,
} from '../core/text-object';

describe('whiteboard text-object helpers', () => {
  it('新建草稿：坐标有限、字号取默认、内容为空', () => {
    const draft = createTextDraft(120, 80, 'black');
    expect(draft.x).toBe(120);
    expect(draft.y).toBe(80);
    expect(draft.text).toBe('');
    expect(draft.fontSize).toBe(TEXT_DEFAULT_FONT_SIZE);
    expect(draft.color).toBe('black');
  });

  it('新建草稿不再预填 "Click to edit..." 占位文案（IKZ57Y：不再残留僵尸对象）', () => {
    const draft = createTextDraft(0, 0, 'black');
    expect(draft.text).not.toContain('Click to edit');
    expect(isBlankText(draft.text)).toBe(true);
  });

  it('空白判定：空串、纯空格、null 都是空白', () => {
    expect(isBlankText('')).toBe(true);
    expect(isBlankText('   ')).toBe(true);
    expect(isBlankText('\n\t')).toBe(true);
    expect(isBlankText(null)).toBe(true);
    expect(isBlankText(undefined)).toBe(true);
    expect(isBlankText('a')).toBe(false);
  });

  it('归一化：非法坐标/字号回落到安全值，避免元素渲染到 NaN 位置', () => {
    const draft = normalizeTextDraft({
      x: Number.NaN,
      y: undefined,
      fontSize: Number.NaN,
      text: 123 as unknown as string,
    });
    expect(draft.x).toBe(0);
    expect(draft.y).toBe(0);
    expect(draft.fontSize).toBe(TEXT_DEFAULT_FONT_SIZE);
    expect(draft.text).toBe('');
  });

  it('落库数据：包含文本 / 坐标 / 字号 / 颜色', () => {
    const data = toTextElementData({ x: 10, y: 20, text: '函数图像', fontSize: 18, color: '#f8fafc' });
    expect(data).toEqual({ text: '函数图像', x: 10, y: 20, fontSize: 18, color: '#f8fafc' });
  });

  it('度量：空文本宽度为 0；无 canvas 环境按字符估算且单调递增', () => {
    expect(measureTextWidth('', 16)).toBe(0);
    const short = measureTextWidth('短', 16);
    const long = measureTextWidth('短文本更长的内容', 16);
    expect(long).toBeGreaterThan(short);
  });

  it('编辑器宽度：至少能放下一个可点击的光标区域', () => {
    expect(resolveTextEditorWidth('', 16)).toBeGreaterThanOrEqual(TEXT_EDITOR_MIN_WIDTH);
    expect(resolveTextEditorWidth('一段比较长的板书文字', 16)).toBeGreaterThan(TEXT_EDITOR_MIN_WIDTH);
  });
});
