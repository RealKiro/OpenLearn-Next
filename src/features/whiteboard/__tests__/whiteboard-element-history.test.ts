import { describe, it, expect } from 'vitest';
import {
  canUndoElementHistory,
  createDeleteHistoryEntry,
  createElementHistory,
  createMoveHistoryEntry,
  popElementHistory,
  pushElementHistory,
  pushMoveHistory,
} from '../core/element-history';

describe('whiteboard element history (undo stack)', () => {
  it('空栈不能撤销', () => {
    const history = createElementHistory();
    expect(canUndoElementHistory(history)).toBe(false);
    const popped = popElementHistory(history);
    expect(popped.entry).toBeNull();
    expect(popped.entries).toHaveLength(0);
  });

  it('删除历史保留原始数据，撤销时可完整恢复内容与位置', () => {
    const entry = createDeleteHistoryEntry({
      elementId: 'el-1',
      elementType: 'text',
      elementData: JSON.stringify({ text: '函数图像', x: 10, y: 20 }),
      label: '函数图像',
    });
    const history = pushElementHistory(createElementHistory(), entry);
    expect(canUndoElementHistory(history)).toBe(true);

    const popped = popElementHistory(history);
    expect(popped.entry).toEqual(entry);
    expect(popped.entries).toHaveLength(0);
    if (popped.entry?.kind === 'delete') {
      expect(JSON.parse(popped.entry.elementData).text).toBe('函数图像');
      expect(JSON.parse(popped.entry.elementData).x).toBe(10);
    }
  });

  it('移动历史：位置没变时不产生可撤销步骤', () => {
    const same = createMoveHistoryEntry({
      elementId: 'el-1',
      from: { x: 10, y: 10 },
      to: { x: 10.2, y: 10.1 },
    });
    expect(same).toBeNull();

    const moved = createMoveHistoryEntry({
      elementId: 'el-1',
      from: { x: 10, y: 10 },
      to: { x: 40, y: 30 },
    });
    expect(moved?.kind).toBe('move');
  });

  it('移动历史：非法坐标不产生条目', () => {
    expect(createMoveHistoryEntry({ elementId: 'el-1', from: { x: Number.NaN, y: 0 }, to: { x: 1, y: 1 } })).toBeNull();
    expect(createMoveHistoryEntry({ elementId: 'el-1', from: { x: 0, y: 0 }, to: { x: 1, y: 1 } })).not.toBeNull();
  });

  it('连续方向键微调合并成一步撤销（保留最初的起点）', () => {
    let history = createElementHistory();
    history = pushMoveHistory(
      history,
      createMoveHistoryEntry({
        elementId: 'el-1',
        from: { x: 0, y: 0 },
        to: { x: 1, y: 0 },
        source: 'nudge',
      })!,
    );
    history = pushMoveHistory(
      history,
      createMoveHistoryEntry({
        elementId: 'el-1',
        from: { x: 1, y: 0 },
        to: { x: 2, y: 0 },
        source: 'nudge',
      })!,
    );

    expect(history).toHaveLength(1);
    const popped = popElementHistory(history);
    if (popped.entry?.kind === 'move') {
      expect(popped.entry.from).toEqual({ x: 0, y: 0 });
      expect(popped.entry.to).toEqual({ x: 2, y: 0 });
    } else {
      throw new Error('expected a move entry');
    }
  });

  it('拖拽与微调不合并：拖拽始终是独立的一步撤销', () => {
    let history = createElementHistory();
    history = pushMoveHistory(
      history,
      createMoveHistoryEntry({
        elementId: 'el-1',
        from: { x: 0, y: 0 },
        to: { x: 1, y: 0 },
        source: 'nudge',
      })!,
    );
    history = pushMoveHistory(
      history,
      createMoveHistoryEntry({
        elementId: 'el-1',
        from: { x: 1, y: 0 },
        to: { x: 50, y: 50 },
        source: 'drag',
      })!,
    );
    expect(history).toHaveLength(2);
  });

  it('超出容量上限时丢弃最旧的条目', () => {
    let history = createElementHistory();
    for (let i = 0; i < 60; i += 1) {
      history = pushElementHistory(
        history,
        createDeleteHistoryEntry({ elementId: `el-${i}`, elementType: 'text', elementData: '{}' }),
        50,
      );
    }
    expect(history).toHaveLength(50);
    expect(history[0].kind === 'delete' && history[0].elementId).toBe('el-10');
  });
});
