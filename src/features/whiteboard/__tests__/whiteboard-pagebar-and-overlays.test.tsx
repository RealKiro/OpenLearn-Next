import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { WhiteboardPageBar, type WhiteboardPageBarProps } from '../components/WhiteboardPageBar';
import { WhiteboardEmptyState } from '../components/WhiteboardEmptyState';
import { WhiteboardTilingOverlay } from '../components/WhiteboardTilingOverlay';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Whiteboard PageBar & Overlays Component Tests', () => {
  describe('WhiteboardPageBar', () => {
    const defaultPageBarProps: WhiteboardPageBarProps = {
      pages: [
        { id: 'page-0', title: '第 1 页：导入与提问', order: 0 },
        { id: 'page-1', title: '第 2 页：物理实验探究', order: 1 },
        { id: 'page-2', title: '第 3 页：随堂巩固练习', order: 2 },
      ],
      currentPage: 0,
      showPageDrawer: false,
      setShowPageDrawer: vi.fn(),
      editingPageIdx: null,
      setEditingPageIdx: vi.fn(),
      editingPageTitle: '',
      setEditingPageTitle: vi.fn(),
      activeMenuPageIdx: null,
      setActiveMenuPageIdx: vi.fn(),
      safeElements: [],
      handleSwitchPage: vi.fn(),
      handleRenamePage: vi.fn(),
      handleDuplicatePage: vi.fn(),
      handleMovePage: vi.fn(),
      handleDeletePage: vi.fn(),
      handleAddPage: vi.fn(),
    };

    it('1. 渲染多页导航栏与大纲徽标，当前为第 0 页时上一页按钮处于禁用状态', () => {
      render(<WhiteboardPageBar {...defaultPageBarProps} />);

      expect(screen.getByText('大纲 (3)')).toBeDefined();
      expect(screen.getByText('第 1 页：导入与提问')).toBeDefined();
      expect(screen.getByText('第 2 页：物理实验探究')).toBeDefined();

      const prevBtn = screen.getByTitle('上一页');
      expect(prevBtn.hasAttribute('disabled')).toBe(true);

      const nextBtn = screen.getByTitle('下一页');
      expect(nextBtn.hasAttribute('disabled')).toBe(false);
      fireEvent.click(nextBtn);
      expect(defaultPageBarProps.handleSwitchPage).toHaveBeenCalledWith(1);
    });

    it('2. 点击大纲按钮触发 setShowPageDrawer 切换显隐', () => {
      const setShowDrawer = vi.fn();
      render(<WhiteboardPageBar {...defaultPageBarProps} setShowPageDrawer={setShowDrawer} />);

      const outlineBtn = screen.getByTitle('页面大纲与预览 (Pages Outline)');
      fireEvent.click(outlineBtn);
      expect(setShowDrawer).toHaveBeenCalledWith(true);
    });

    it('3. 点击新增页面按钮触发 handleAddPage', () => {
      const handleAdd = vi.fn();
      render(<WhiteboardPageBar {...defaultPageBarProps} handleAddPage={handleAdd} />);

      const addBtn = screen.getByTitle('新建白板页面');
      fireEvent.click(addBtn);
      expect(handleAdd).toHaveBeenCalledTimes(1);
    });

    it('4. 处于编辑标题模式时（editingPageIdx === 1），支持键盘快捷键 Enter 确认与 Escape 取消', () => {
      const handleRename = vi.fn();
      const setEditingIdx = vi.fn();
      const setTitle = vi.fn();

      render(
        <WhiteboardPageBar
          {...defaultPageBarProps}
          editingPageIdx={1}
          editingPageTitle="新修改的页面标题"
          setEditingPageTitle={setTitle}
          handleRenamePage={handleRename}
          setEditingPageIdx={setEditingIdx}
        />,
      );

      const input = screen.getByDisplayValue('新修改的页面标题');
      expect(input).toBeDefined();

      // Enter 键触发重命名提交
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(handleRename).toHaveBeenCalledWith(1, '新修改的页面标题');

      // IME 组合输入期间按 Enter 不应触发重命名提交
      handleRename.mockClear();
      fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
      fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
      expect(handleRename).not.toHaveBeenCalled();

      // Escape 键退出编辑
      fireEvent.keyDown(input, { key: 'Escape' });
      expect(setEditingIdx).toHaveBeenCalledWith(null);
    });

    it('5. 传入 activeSegmentId 时仅展示该环节与未绑定环节的页面（Issue #402 隔离防线）', () => {
      const multiSegPages = [
        { id: 'page-0', title: '环节A专属页', order: 0, segmentId: 'seg-a' },
        { id: 'page-1', title: '环节B专属页1', order: 1, segmentId: 'seg-b' },
        { id: 'page-2', title: '环节B专属页2', order: 2, segmentId: 'seg-b' },
      ];

      render(
        <WhiteboardPageBar {...defaultPageBarProps} pages={multiSegPages} activeSegmentId="seg-b" currentPage={1} />,
      );

      // 大纲徽标显示 2 页，而不是 3 页
      expect(screen.getByText('大纲 (2)')).toBeDefined();
      expect(screen.queryByText('环节A专属页')).toBeNull();
      expect(screen.getByText('环节B专属页1')).toBeDefined();
      expect(screen.getByText('环节B专属页2')).toBeDefined();
    });

    it('6. position=bottom 时整条分页条停靠底部，并可与悬浮工具栏避让', () => {
      const { container, rerender } = render(<WhiteboardPageBar {...defaultPageBarProps} position="bottom" />);
      const bar = container.querySelector('[data-wb-pagebar-position="bottom"]') as HTMLElement;
      expect(bar).toBeTruthy();
      expect(bar.className).toContain('bottom-3');

      rerender(<WhiteboardPageBar {...defaultPageBarProps} position="bottom" avoidFloatingToolbar />);
      expect((container.querySelector('[data-wb-pagebar-position="bottom"]') as HTMLElement).className).toContain(
        'bottom-20',
      );
    });

    it('7. position=hidden 收起完整分页条，但保留最小翻页控件（翻页始终可用）', () => {
      const handleSwitchPage = vi.fn();
      const { container } = render(
        <WhiteboardPageBar {...defaultPageBarProps} position="hidden" handleSwitchPage={handleSwitchPage} />,
      );

      expect(screen.queryByText('大纲 (3)')).toBeNull();
      expect(screen.getByText('1 / 3')).toBeDefined();

      const pager = container.querySelector('[data-wb-pagebar-position="hidden"]') as HTMLElement;
      fireEvent.click(within(pager).getByTitle('下一页'));
      expect(handleSwitchPage).toHaveBeenCalledWith(1);
    });

    it('7b. hidden 分页条仍保留大纲入口，避免 docked/overlay 大纲不可达', () => {
      const setShowDrawer = vi.fn();
      const { container } = render(
        <WhiteboardPageBar {...defaultPageBarProps} position="hidden" setShowPageDrawer={setShowDrawer} />,
      );

      const pager = container.querySelector('[data-wb-pagebar-position="hidden"]') as HTMLElement;
      fireEvent.click(within(pager).getByTitle('页面大纲与预览 (Pages Outline)'));
      expect(setShowDrawer).toHaveBeenCalledWith(true);
    });

    it('8. drawerMode=docked 时大纲改为左侧常驻面板且不使用遮罩', () => {
      const { container } = render(<WhiteboardPageBar {...defaultPageBarProps} showPageDrawer drawerMode="docked" />);

      const drawer = container.querySelector('[data-wb-outline-drawer="docked"]') as HTMLElement;
      expect(drawer).toBeTruthy();
      expect(drawer.className).toContain('left-3');
      expect(drawer.className).not.toContain('bg-slate-950/40');
    });

    it('8b. drawerMode=overlay 时大纲对话框居中显示，不再贴底（底部弹出式）', () => {
      const { container } = render(<WhiteboardPageBar {...defaultPageBarProps} showPageDrawer />);

      const drawer = container.querySelector('[data-wb-outline-drawer="overlay"]') as HTMLElement;
      expect(drawer).toBeTruthy();
      // 遮罩层把面板居中，而不是 justify-end 贴到底部
      expect(drawer.className).toContain('items-center');
      expect(drawer.className).toContain('justify-center');
      expect(drawer.className).not.toContain('justify-end');

      // 面板本身是四角圆角的居中卡片，不再只圆上两角
      const panel = drawer.firstElementChild as HTMLElement;
      expect(panel.className).toContain('rounded-2xl');
      expect(panel.className).not.toContain('rounded-t-2xl');
    });

    it('9. showMinimap=false 时大纲不渲染缩略图预览块', () => {
      render(<WhiteboardPageBar {...defaultPageBarProps} showPageDrawer showMinimap={false} />);

      expect(screen.queryAllByText(/个组件\/笔画/)).toHaveLength(0);
    });

    it('10. dock=inline 时分页条进入普通文档流，不再绝对定位覆盖画布（IKZ588）', () => {
      const { container } = render(<WhiteboardPageBar {...defaultPageBarProps} dock="inline" />);

      const bar = container.querySelector('[data-wb-pagebar-position="top"]') as HTMLElement;
      expect(bar).toBeTruthy();
      expect(bar.dataset.wbPagebarDock).toBe('inline');
      expect(bar.className).not.toContain('absolute');
      expect(bar.className).not.toContain('top-3');

      // 控件仍然可用
      fireEvent.click(within(bar).getByTitle('新建白板页面'));
      expect(defaultPageBarProps.handleAddPage).toHaveBeenCalledTimes(1);
    });

    it('11. dock=inline 时最小翻页控件同样进入文档流', () => {
      const { container } = render(<WhiteboardPageBar {...defaultPageBarProps} position="hidden" dock="inline" />);

      const pager = container.querySelector('[data-wb-pagebar-position="hidden"]') as HTMLElement;
      expect(pager).toBeTruthy();
      expect(pager.dataset.wbPagebarDock).toBe('inline');
      expect(pager.className).not.toContain('absolute');
      expect(screen.getByText('1 / 3')).toBeDefined();
    });

    it('12. renderDrawer=false 时只渲染分页条，大纲由宿主单独挂载', () => {
      const { container } = render(<WhiteboardPageBar {...defaultPageBarProps} showPageDrawer renderDrawer={false} />);

      expect(container.querySelector('[data-wb-pagebar-position="top"]')).toBeTruthy();
      expect(container.querySelector('[data-wb-outline-drawer]')).toBeNull();
    });

    describe('canEditPages=false（学生端只读大纲）', () => {
      const readonlyProps: WhiteboardPageBarProps = { ...defaultPageBarProps, canEditPages: false };

      it('1. 不再渲染新建页与页面选项菜单，只保留翻页与大纲浏览', () => {
        const { container } = render(<WhiteboardPageBar {...readonlyProps} />);

        expect(screen.queryByTitle('新建白板页面')).toBeNull();
        expect(screen.queryByTitle('页面选项')).toBeNull();
        expect(container.querySelector('[data-wb-pagebar-readonly="true"]')).toBeTruthy();

        // 翻页仍然可用（只读 ≠ 不能翻页）
        fireEvent.click(screen.getByTitle('下一页'));
        expect(defaultPageBarProps.handleSwitchPage).toHaveBeenCalledWith(1);
      });

      it('2. 双击页签不再进入重命名态', () => {
        const setEditingIdx = vi.fn();
        render(<WhiteboardPageBar {...readonlyProps} setEditingPageIdx={setEditingIdx} />);

        fireEvent.doubleClick(screen.getByText('第 2 页：物理实验探究'));
        expect(setEditingIdx).not.toHaveBeenCalled();
      });

      it('3. 大纲抽屉不渲染新建/重命名/复制/移动/删除入口，切页仍然生效', () => {
        const handleSwitchPage = vi.fn();
        const { container } = render(
          <WhiteboardPageBar {...readonlyProps} showPageDrawer handleSwitchPage={handleSwitchPage} />,
        );

        const drawer = container.querySelector('[data-wb-outline-drawer="overlay"]') as HTMLElement;
        expect(drawer).toBeTruthy();
        expect(drawer.querySelector('[data-wb-outline-readonly="true"]')).toBeTruthy();
        expect(within(drawer).queryByText('新建页面')).toBeNull();
        expect(within(drawer).queryByTitle('重命名')).toBeNull();
        expect(within(drawer).queryByTitle('复制页面')).toBeNull();
        expect(within(drawer).queryByTitle('删除页面')).toBeNull();
        expect(within(drawer).queryByTitle('向左移')).toBeNull();
        expect(within(drawer).queryByTitle('向右移')).toBeNull();

        // 点缩略图切页仍由学生端保留
        fireEvent.click(within(drawer).getByText('第 3 页：随堂巩固练习'));
        expect(handleSwitchPage).toHaveBeenCalledWith(2);
      });

      it('4. position=hidden 时大纲入口仍可打开，且保留只读口径', () => {
        const setShowDrawer = vi.fn();
        const { container } = render(
          <WhiteboardPageBar {...readonlyProps} position="hidden" setShowPageDrawer={setShowDrawer} />,
        );

        const pager = container.querySelector('[data-wb-pagebar-position="hidden"]') as HTMLElement;
        fireEvent.click(within(pager).getByTitle('页面大纲与预览（只读，由教师设定）'));
        expect(setShowDrawer).toHaveBeenCalledWith(true);
      });
    });
  });

  describe('WhiteboardEmptyState', () => {
    it('1. isVisible=false 时返回 null，不渲染任何 DOM', () => {
      const { container } = render(<WhiteboardEmptyState isVisible={false} />);
      expect(container.firstChild).toBeNull();
    });

    it('2. isVisible=true 时渲染空状态引导文案与图标', () => {
      render(<WhiteboardEmptyState isVisible={true} />);
      expect(screen.getByText('交互式备课白板')).toBeDefined();
      expect(screen.getByText(/从左侧组件库拖拽组件至此处/)).toBeDefined();
    });
  });

  describe('WhiteboardTilingOverlay', () => {
    const mockSplitter: any = {
      id: 'sp-1',
      orientation: 'horizontal',
      x: 0,
      y: 200,
      length: 800,
      thickness: 8,
    };

    it('1. autoTileEnabled=false 或 readOnly=true 时不渲染平铺覆盖层', () => {
      const { container, rerender } = render(
        <WhiteboardTilingOverlay
          autoTileEnabled={false}
          readOnly={false}
          tilingSplitters={[mockSplitter]}
          activeSplitterDrag={null}
          activeDropZoneAction={null}
          handleSplitterPointerDown={vi.fn()}
        />,
      );
      expect(container.firstChild).toBeNull();

      rerender(
        <WhiteboardTilingOverlay
          autoTileEnabled={true}
          readOnly={true}
          tilingSplitters={[mockSplitter]}
          activeSplitterDrag={null}
          activeDropZoneAction={null}
          handleSplitterPointerDown={vi.fn()}
        />,
      );
      expect(container.firstChild).toBeNull();
    });

    it('2. autoTileEnabled=true 时渲染分割条并在 PointerDown 时调用 handleSplitterPointerDown', () => {
      const onPointerDown = vi.fn();
      render(
        <WhiteboardTilingOverlay
          autoTileEnabled={true}
          readOnly={false}
          tilingSplitters={[mockSplitter]}
          activeSplitterDrag={null}
          activeDropZoneAction={null}
          handleSplitterPointerDown={onPointerDown}
        />,
      );

      const splitterEl = screen.getByTestId('splitter-horizontal-sp-1');
      expect(splitterEl).toBeDefined();
      expect(splitterEl.getAttribute('title')).toBe('拖动调整上下分割高度');

      fireEvent.pointerDown(splitterEl);
      expect(onPointerDown).toHaveBeenCalledTimes(1);
    });
  });
});
