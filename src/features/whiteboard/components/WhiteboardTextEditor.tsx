import React, { useEffect, useRef } from 'react';
import { resolveTextEditorWidth } from '../core/text-object';

export interface WhiteboardTextEditorProps {
  /** 编辑器左上角在画布坐标系中的位置。 */
  x: number;
  y: number;
  /** 当前文本。 */
  value: string;
  /** 渲染字号（已乘全局字体缩放）。 */
  fontSize: number;
  /** 文字颜色。 */
  color: string;
  /** 是否为「刚新建、尚未落库」的对象。 */
  isNew: boolean;
  /** 输入回调（用于画布实时预览）。 */
  onChange: (value: string) => void;
  /** 提交回调（失焦 / Enter）。 */
  onCommit: (value: string) => void;
  /** 取消回调（Esc）。 */
  onCancel: () => void;
}

/**
 * 文字对象的内联编辑器。
 *
 * 用原生 `<textarea>` 而不是 `contenteditable`：板书文字需要 IME 输入（中文）、
 * 需要可靠的失焦提交语义，还需要能被无障碍工具识别成一个可命名的文本框。
 *
 * 键盘约定（与 issue 期望行为一致）：
 * - `Enter` 提交（`Shift+Enter` 换行）—— 一次手势只产生一个结果；
 * - `Ctrl/Cmd + Enter` 提交；
 * - `Esc` 取消 —— 取消「刚新建」的对象时不会留下空白对象。
 */
export const WhiteboardTextEditor: React.FC<WhiteboardTextEditorProps> = ({
  x,
  y,
  value,
  fontSize,
  color,
  isNew,
  onChange,
  onCommit,
  onCancel,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  /** 最新输入值：输入与按键是两个独立事件，用 ref 保证提交时拿到的一定是最新文本。 */
  const latestValueRef = useRef(value);
  latestValueRef.current = value;
  /** 是否真的拿到过焦点 —— 没拿到就不响应 blur（见下方注释）。 */
  const hasFocusedRef = useRef(false);

  // 聚焦放到下一帧：浏览器的 mousedown **默认行为**在事件派发之后才移动焦点，
  // 若在同一帧里 focus() 会被随后的默认行为抢走，编辑器刚打开就失焦提交。
  // 调到下一帧后，“抢焦点”已经发生，我们再去拿才拿得住。
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    const raf = requestAnimationFrame(() => {
      el.focus({ preventScroll: true });
      const end = el.value.length;
      el.setSelectionRange(end, end);
    });
    return () => cancelAnimationFrame(raf);
  }, []);

  // 外部值变化（例如撤销）时同步回输入框，但不要抢走用户正在输入的光标。
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (el.value === value) return;
    el.value = value;
  }, [value]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // IME 组字过程中不能提交，否则会把拼音候选当成最终文本。
    const nativeEvent = e.nativeEvent as unknown as { isComposing?: boolean };
    if (nativeEvent?.isComposing || (e as unknown as { isComposing?: boolean }).isComposing) return;

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onCancel();
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      onCommit(latestValueRef.current);
      return;
    }
    if (e.key === 'Enter' && e.shiftKey) {
      // 换行：交给 textarea 默认行为，但别让全局快捷键抢走。
      e.stopPropagation();
    }
  };

  const width = resolveTextEditorWidth(value, fontSize);

  return (
    <div
      className="absolute z-40"
      style={{ left: `${x}px`, top: `${y}px`, pointerEvents: 'auto' }}
      data-testid="whiteboard-text-editor-wrapper"
    >
      <textarea
        ref={textareaRef}
        data-testid="whiteboard-text-editor"
        aria-label={isNew ? '新增文字内容' : '编辑文字内容'}
        placeholder={isNew ? '输入文字…' : undefined}
        value={value}
        spellCheck={false}
        rows={1}
        wrap="off"
        onChange={(e) => {
          latestValueRef.current = e.target.value;
          onChange(e.target.value);
        }}
        onKeyDown={handleKeyDown}
        onFocus={() => {
          hasFocusedRef.current = true;
        }}
        onBlur={(e) => {
          // 未真正获得过焦点就收到的 blur 是“开场的假失焦”（焦点被浏览器默认行为抢走），
          // 不能当成“用户点到外面了”去提交，否则新建的编辑器会立刻消失。
          if (!hasFocusedRef.current) return;
          onCommit(e.target.value);
        }}
        style={{
          width: `${width}px`,
          minWidth: `${width}px`,
          fontSize: `${fontSize}px`,
          lineHeight: 1.3,
          color,
          fontFamily: 'inherit',
          background: 'transparent',
          border: '1px dashed currentColor',
          borderRadius: 4,
          outline: 'none',
          resize: 'none',
          overflow: 'hidden',
          padding: '0 2px',
          boxShadow: '0 0 0 2px rgba(59,130,246,0.35)',
        }}
      />
    </div>
  );
};

export default WhiteboardTextEditor;
