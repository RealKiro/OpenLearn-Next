import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useWhiteboardPages } from '../hooks/useWhiteboardPages';

/**
 * 学生端「只读教师设定好的页面」：
 * 页面结构（新建/重命名/复制/移动/删除/环节绑定）一律不生效，
 * 但翻页与大纲浏览保持可用 —— 学生跟随教师在走。
 */
describe('useWhiteboardPages · pagesReadOnly（学生端只读大纲）', () => {
  const pages = [
    { id: 'page-r0', title: '第 1 页：导入', order: 0 },
    { id: 'page-r1', title: '第 2 页：探究', order: 1 },
  ];
  const elements = [
    { id: 'meta', type: 'page_meta', data: JSON.stringify({ pages }) },
    { id: 'text-1', type: 'text', data: JSON.stringify({ page: 0, text: '教师写好的内容' }) },
  ];

  const setup = (overrides: { pagesReadOnly?: boolean } = {}) => {
    const onElementAdd = vi.fn();
    const onElementUpdate = vi.fn();
    const onElementDelete = vi.fn();
    const emit = vi.fn();
    const setDialog = vi.fn();

    const { result } = renderHook(() =>
      useWhiteboardPages({
        elements,
        safeElements: elements,
        activeSegmentId: null,
        lessonId: 'lesson-1',
        userRole: 'student',
        pagesReadOnly: true,
        socketRef: { current: { emit } },
        onElementAdd,
        onElementUpdate,
        onElementDelete,
        setDialog,
        ...overrides,
      }),
    );

    return { result, onElementAdd, onElementUpdate, onElementDelete, emit, setDialog };
  };

  it('新建 / 重命名 / 复制 / 移动 / 删除全部短路：页面清单不变、不回写服务端', () => {
    const { result, onElementAdd, onElementUpdate, onElementDelete, setDialog } = setup();

    act(() => {
      result.current.handleAddPage();
      result.current.handleRenamePage(0, '学生改的标题');
      result.current.handleDuplicatePage(0);
      result.current.handleMovePage(0, 'right');
      result.current.handleDeletePage(0);
    });

    expect(result.current.pages.map((page) => page.id)).toEqual(['page-r0', 'page-r1']);
    expect(result.current.pages[0].title).toBe('第 1 页：导入');
    expect(result.current.currentPage).toBe(0);
    expect(onElementAdd).not.toHaveBeenCalled();
    expect(onElementUpdate).not.toHaveBeenCalled();
    expect(onElementDelete).not.toHaveBeenCalled();
    // 删除确认弹窗都不该出现，学生无从确认一个被禁用的操作
    expect(setDialog).not.toHaveBeenCalled();
  });

  it('翻页仍然可用，且不向房间广播 page-change（页面归属权在教师）', () => {
    const { result, emit } = setup();

    act(() => {
      result.current.handleSwitchPage(1);
    });

    expect(result.current.currentPage).toBe(1);
    // 广播会被服务端拒（学生不得写课节房间），这里确认客户端也不发
    expect(emit).not.toHaveBeenCalled();
  });

  it('页签切页不触发页面结构写入（对比：默认教师端行为不受影响）', () => {
    const teacher = setup({ pagesReadOnly: false });

    act(() => {
      teacher.result.current.handleAddPage();
    });

    expect(teacher.result.current.pages).toHaveLength(3);
    expect(teacher.onElementUpdate).toHaveBeenCalled();
  });
});
