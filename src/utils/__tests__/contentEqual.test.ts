/**
 * `contentEqual` / `toContentKey`：轮询数据的引用去重基础工具。
 *
 * 断言的是「同一份数据不换引用」这一判定语义，用于各 hook / store 的
 * `setX((prev) => (contentEqual(prev, next) ? prev : next))` 写法。
 */
import { describe, expect, it } from 'vitest';
import { contentEqual, toContentKey } from '../contentEqual';

describe('contentEqual', () => {
  it('内容相同的两份数据判等（引用不同）', () => {
    expect(contentEqual([{ id: 'a', n: 1 }], [{ id: 'a', n: 1 }])).toBe(true);
    expect(contentEqual({ pages: [{ id: 'p1' }], currentPage: 0 }, { pages: [{ id: 'p1' }], currentPage: 0 })).toBe(
      true,
    );
  });

  it('任一字段变化即判不等', () => {
    expect(contentEqual([{ id: 'a', n: 1 }], [{ id: 'a', n: 2 }])).toBe(false);
    expect(contentEqual([{ id: 'a' }], [])).toBe(false);
    expect(contentEqual([{ id: 'a' }], [{ id: 'b' }])).toBe(false);
  });

  it('空集合 / 缺省值判等（轮询首帧与未初始化状态一致）', () => {
    expect(contentEqual([], [])).toBe(true);
    expect(contentEqual({}, {})).toBe(true);
    expect(contentEqual(undefined, undefined)).toBe(true);
    expect(contentEqual(null, null)).toBe(true);
  });

  it('键序不同视为不同内容 —— 服务端序列化键序稳定，判定依据即序列化结果', () => {
    expect(contentEqual({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(false);
  });
});

describe('toContentKey', () => {
  it('产出可作 ref / Map 缓存键的字符串', () => {
    expect(toContentKey([{ id: 'a' }])).toBe('[{"id":"a"}]');
    expect(toContentKey({ page: 1 })).toBe('{"page":1}');
  });

  it('与 contentEqual 判定一致', () => {
    const a = [{ id: 'x', nested: { v: [1, 2] } }];
    const b = [{ id: 'x', nested: { v: [1, 2] } }];
    expect(toContentKey(a) === toContentKey(b)).toBe(contentEqual(a, b));
  });
});
