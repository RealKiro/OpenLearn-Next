import { describe, it, expect } from 'vitest';
import { isXueanLessonForClassroom, shouldAutoSelectSegmentMain } from '../initialMiddleTab';

const XUEAN_TIMELINE = JSON.stringify([
  { id: 'seg-1', title: '预习', type: 'xuean:preview' },
  { id: 'seg-2', title: '研读', type: 'xuean' },
]);

describe('shouldAutoSelectSegmentMain', () => {
  it('学案交付的课时默认落在环节工作区', () => {
    expect(shouldAutoSelectSegmentMain({ delivery_mode: 'xuean' }, true)).toBe(true);
  });

  it('绑定内置学案包的课时默认落在环节工作区', () => {
    expect(shouldAutoSelectSegmentMain({ mode_pack_id: '@openlearn/mode-xuean' }, true)).toBe(true);
  });

  it('白板交付的课时保持历史默认（白板页）', () => {
    expect(shouldAutoSelectSegmentMain({ delivery_mode: 'whiteboard' }, true)).toBe(false);
  });

  it('未声明交付模式且没有学案环节的旧课不改变默认行为', () => {
    expect(shouldAutoSelectSegmentMain({}, true)).toBe(false);
    expect(shouldAutoSelectSegmentMain(null, true)).toBe(false);
  });

  it('mode pack 关闭时不生效', () => {
    expect(shouldAutoSelectSegmentMain({ delivery_mode: 'xuean' }, false)).toBe(false);
    expect(shouldAutoSelectSegmentMain({ timeline: XUEAN_TIMELINE }, false)).toBe(false);
  });

  describe('全量兜底：未声明交付模式时按环节类型判定', () => {
    it('时间轴含学案环节（JSON 字符串）即落在环节工作区', () => {
      expect(shouldAutoSelectSegmentMain({ timeline: XUEAN_TIMELINE }, true)).toBe(true);
    });

    it('时间轴已是数组时同样生效', () => {
      expect(
        shouldAutoSelectSegmentMain({ timeline: [{ id: 'seg-1', title: '练习', type: 'xuean:drill' }] }, true),
      ).toBe(true);
    });

    it('普通环节类型不触发兜底', () => {
      expect(
        shouldAutoSelectSegmentMain(
          {
            timeline: JSON.stringify([
              { id: 'seg-1', type: 'intro' },
              { id: 'seg-2', type: 'lecture' },
            ]),
          },
          true,
        ),
      ).toBe(false);
    });

    it('显式声明白板的课不被学案环节覆盖', () => {
      expect(shouldAutoSelectSegmentMain({ delivery_mode: 'whiteboard', timeline: XUEAN_TIMELINE }, true)).toBe(false);
      expect(
        shouldAutoSelectSegmentMain({ mode_pack_id: '@openlearn/mode-whiteboard', timeline: XUEAN_TIMELINE }, true),
      ).toBe(false);
    });

    it('时间轴残缺时不抛错', () => {
      expect(shouldAutoSelectSegmentMain({ timeline: '{ not json' }, true)).toBe(false);
      expect(shouldAutoSelectSegmentMain({ timeline: JSON.stringify({ type: 'xuean' }) }, true)).toBe(false);
      expect(shouldAutoSelectSegmentMain({ timeline: JSON.stringify([]) }, true)).toBe(false);
      expect(shouldAutoSelectSegmentMain({ timeline: JSON.stringify([null, { id: 'seg-1' }]) }, true)).toBe(false);
    });
  });
});

describe('isXueanLessonForClassroom', () => {
  it('声明为学案的课时不依赖 mode pack 开关', () => {
    expect(isXueanLessonForClassroom({ delivery_mode: 'xuean' })).toBe(true);
    expect(isXueanLessonForClassroom({ mode_pack_id: '@openlearn/mode-xuean' })).toBe(true);
  });

  it('未声明但时间轴含学案环节的旧课也按学案课对待', () => {
    expect(isXueanLessonForClassroom({ timeline: XUEAN_TIMELINE })).toBe(true);
  });

  it('白板课与空课时返回 false', () => {
    expect(isXueanLessonForClassroom({ delivery_mode: 'whiteboard', timeline: XUEAN_TIMELINE })).toBe(false);
    expect(isXueanLessonForClassroom({ timeline: JSON.stringify([{ type: 'lecture' }]) })).toBe(false);
    expect(isXueanLessonForClassroom(null)).toBe(false);
    expect(isXueanLessonForClassroom(undefined)).toBe(false);
  });
});
