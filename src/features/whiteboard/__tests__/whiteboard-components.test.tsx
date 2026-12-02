import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, within, cleanup } from '@testing-library/react';
import { WhiteboardToolbar } from '../components/WhiteboardToolbar';
import { WhiteboardDialog } from '../components/WhiteboardDialog';
import { RollCallWrapper } from '../widgets/RollCallWrapper';
import { wrapSrcDocWithBridge } from '../utils/bridgeUtils';
import { CoursewareHost } from '../../courseware/CoursewareHost';
import { frontendEventBus } from '../../../services/event-bus';
import { WidgetTitleBar } from '../widgets/WidgetTitleBar';

afterEach(() => {
  cleanup();
});

// Mock ExtensionPointRenderer to avoid needing full PluginHostContext in unit test
vi.mock('../../../plugin-host/extension-point-renderer', () => ({
  ExtensionPointRenderer: () => <div data-testid="mock-extension-point" />,
}));

describe('Whiteboard Extracted Components & Utilities', () => {
  describe('wrapSrcDocWithBridge', () => {
    it('should inject LMS context and bridge.js into HTML snippet', () => {
      const result = wrapSrcDocWithBridge('<h1>Hello World</h1>', 'lesson-123');
      expect(result).toContain('window.__LMS_STUDENT__ =');
      expect(result).toContain('lesson-123');
      // bridge.js 带 cw 追踪参数（server/routes/bridge.ts 读取 req.query.cw）
      expect(result).toContain('<script src="/bridge.js?cw=lesson-123"></script>');
      expect(result).toContain('<h1>Hello World</h1>');
    });

    it('should inject inline Proxy-based postMessage resilience script to normalize targetOrigin "null"', () => {
      const result = wrapSrcDocWithBridge('<div>Applet</div>', 'lesson-456');
      // Verify self-targeting postMessage override
      expect(result).toContain('origPM = window.postMessage');
      expect(result).toContain("targetOrigin === 'null'");
      // Verify Proxy-based window.parent/window.top shadow pattern
      expect(result).toContain('new Proxy(realRef');
      expect(result).toContain('Object.defineProperty(window, propName');
      expect(result).toContain("proxyWin(window.parent, 'parent')");
      expect(result).toContain("proxyWin(window.top, 'top')");
    });
  });

  describe('WhiteboardToolbar', () => {
    it('should render tool buttons and trigger setTool on click', () => {
      const setTool = vi.fn();
      const setSelectedShapeId = vi.fn();
      render(
        <WhiteboardToolbar
          tool="cursor"
          setTool={setTool}
          setSelectedShapeId={setSelectedShapeId}
          highlighterColor="#facc15"
          setHighlighterColor={vi.fn()}
          onElementAdd={vi.fn()}
          currentPage={0}
          lessonId="lesson-1"
          safeElements={[]}
          selectedShapeId={null}
          showGrid={true}
          setShowGrid={vi.fn()}
          isSyncing={false}
          setIsSyncing={vi.fn()}
          handleClearBoard={vi.fn()}
          handleResetBoard={vi.fn()}
          handleElementDelete={vi.fn()}
          setDialog={vi.fn()}
          setDialogInput={vi.fn()}
        />,
      );

      const penButton = screen.getByTitle('画笔工具 (Pen)');
      expect(penButton).toBeDefined();
      fireEvent.click(penButton);
      expect(setTool).toHaveBeenCalledWith('pen');
    });

    function renderToolbar(overrides: Record<string, any> = {}) {
      return render(
        <WhiteboardToolbar
          tool="cursor"
          setTool={vi.fn()}
          setSelectedShapeId={vi.fn()}
          highlighterColor="#facc15"
          setHighlighterColor={vi.fn()}
          onElementAdd={vi.fn()}
          currentPage={0}
          lessonId="lesson-1"
          safeElements={[]}
          selectedShapeId={null}
          showGrid={true}
          setShowGrid={vi.fn()}
          isSyncing={false}
          setIsSyncing={vi.fn()}
          handleClearBoard={vi.fn()}
          handleResetBoard={vi.fn()}
          handleElementDelete={vi.fn()}
          setDialog={vi.fn()}
          setDialogInput={vi.fn()}
          {...overrides}
        />,
      );
    }

    it('renders the auto-tiling toggle and flips its label with the mode', () => {
      const onToggleAutoTile = vi.fn();
      const { unmount } = renderToolbar({ autoTileEnabled: false, onToggleAutoTile });

      const offButton = screen.getByTitle('开启自动平铺（i3 式镶嵌布局）');
      fireEvent.click(offButton);
      expect(onToggleAutoTile).toHaveBeenCalledTimes(1);
      // 关闭状态下不显示「平铺中」徽标
      expect(screen.queryByText('平铺中')).toBeNull();
      unmount();

      renderToolbar({ autoTileEnabled: true, onToggleAutoTile });
      const onButton = screen.getByTitle('关闭自动平铺，恢复自由布局');
      expect(onButton).toBeDefined();
      expect(screen.getByText('平铺中')).toBeDefined();
    });

    it('hides the auto-tiling toggle in read-only mode', () => {
      renderToolbar({ autoTileEnabled: false, onToggleAutoTile: vi.fn(), readOnly: true });
      expect(screen.queryByTitle('开启自动平铺（i3 式镶嵌布局）')).toBeNull();
    });

    it('applies the theme-declared toolbar position and orientation', () => {
      const left = renderToolbar({ position: 'left', orientation: 'vertical' });
      const leftRoot = left.container.querySelector('[data-wb-toolbar-position="left"]') as HTMLElement;
      expect(leftRoot.className).toContain('flex-col');
      expect(leftRoot.className).toContain('border-r');
      // 纵向轨道需容纳宿主注入内容（如课堂倒计时），不能锁死在 88px 图标宽度
      expect(leftRoot.className).toContain('w-fit');
      expect(leftRoot.className).toContain('max-w-[240px]');
      left.unmount();

      const floating = renderToolbar({ position: 'floating' });
      const floatingRoot = floating.container.querySelector('[data-wb-toolbar-position="floating"]') as HTMLElement;
      expect(floatingRoot.className).toContain('absolute');
      expect(floatingRoot.className).toContain('bottom-3');
      expect(floatingRoot.className).toContain('rounded-full');
    });
  });

  describe('WhiteboardDialog', () => {
    it('should render dialog message and handle confirm action', async () => {
      const onConfirm = vi.fn();
      const setDialog = vi.fn();

      render(
        <WhiteboardDialog
          dialog={{
            type: 'alert',
            title: '测试提示',
            message: '这是一个测试消息',
            onConfirm,
          }}
          dialogInput=""
          setDialogInput={vi.fn()}
          setDialog={setDialog}
        />,
      );

      expect(screen.getByText('测试提示')).toBeDefined();
      expect(screen.getByText('这是一个测试消息')).toBeDefined();

      const confirmBtn = screen.getByText('确定');
      fireEvent.click(confirmBtn);
      expect(onConfirm).toHaveBeenCalled();
    });
  });

  describe('RollCallWrapper Widget', () => {
    it('should render student roll call picker widget and trigger random pick', () => {
      const onDelete = vi.fn();
      render(
        <RollCallWrapper
          elementId="el-rollcall-1"
          data={{
            allStudents: [
              { id: 's1', name: '张三', email: 'zhangsan@edu.org' },
              { id: 's2', name: '李四', email: 'lisi@edu.org' },
            ],
          }}
          onPointerDown={vi.fn()}
          onPointerMove={vi.fn()}
          onPointerUp={vi.fn()}
          onDelete={onDelete}
        />,
      );

      expect(screen.getByText(/随机点名助手/)).toBeDefined();
      const pickBtn = screen.getByText('开始随机点名');
      expect(pickBtn).toBeDefined();
      // 编辑模式（默认）下提供删除入口
      expect(screen.getByTitle('删除组件')).toBeDefined();
    });

    it('should hide the delete button in readOnly (全班专注锁定) mode', () => {
      const { container } = render(
        <RollCallWrapper
          elementId="el-rollcall-1"
          data={{ allStudents: [{ id: 's1', name: '张三', email: 'zhangsan@edu.org' }] }}
          onPointerDown={vi.fn()}
          onPointerMove={vi.fn()}
          onPointerUp={vi.fn()}
          onDelete={vi.fn()}
          readOnly
        />,
      );

      // 只读跟随模式下组件本体仍可见可交互，但不再暴露删除按钮
      expect(within(container).getByText(/随机点名助手/)).toBeDefined();
      expect(within(container).getByText('开始随机点名')).toBeDefined();
      expect(within(container).queryByTitle('删除组件')).toBeNull();
    });
  });

  describe('CoursewareHost', () => {
    it('should render iframe with credentialless="true" attribute', () => {
      const { container } = render(
        <CoursewareHost source={{ title: 'Test Applet', code: '<div>Test</div>' }} lessonId="lesson-1" lazy={false} />,
      );
      const iframe = container.querySelector('iframe');
      expect(iframe).not.toBeNull();
      expect(iframe?.getAttribute('credentialless')).toBe('true');
      expect(iframe?.getAttribute('sandbox')).toContain('allow-scripts');
      expect(iframe?.getAttribute('referrerpolicy')).toBe('no-referrer');
    });

    it('LMS_SUBMIT 的局部事件槽写入不重复发布到 EventBus', () => {
      const publishSpy = vi.spyOn(frontendEventBus, 'publish');
      const { container } = render(
        <CoursewareHost
          source={{ coursewareUuid: 'cw-dedupe', title: '去重课件' }}
          lessonId="lesson-1"
          elementId="el-dedupe"
          lazy={false}
        />,
      );
      const iframe = container.querySelector('iframe') as HTMLIFrameElement;
      expect(iframe).toBeTruthy();

      window.dispatchEvent(
        new MessageEvent('message', {
          data: { type: 'LMS_SUBMIT', attempt_id: 'att-dedupe', payload: { score: 88 } },
          source: iframe.contentWindow,
        }),
      );

      // 全局 lms-bridge 负责唯一一次 courseware.submitted 发布，局部 slot 只喂 UI。
      expect(publishSpy.mock.calls.filter(([event]) => event.type === 'courseware.submitted')).toHaveLength(0);
      publishSpy.mockRestore();
    });
  });

  describe('WidgetTitleBar', () => {
    it('should render window controls: properties, minimize, restore, maximize, and delete', () => {
      const onOpenProperties = vi.fn();
      const onMinimize = vi.fn();
      const onRestore = vi.fn();
      const onMaximize = vi.fn();
      const onFillWhiteboard = vi.fn();
      const onDelete = vi.fn();

      const { getByText, getByTitle } = render(
        <WidgetTitleBar
          title="Custom Widget"
          onOpenProperties={onOpenProperties}
          onMinimize={onMinimize}
          onRestore={onRestore}
          onMaximize={onMaximize}
          onFillWhiteboard={onFillWhiteboard}
          onDelete={onDelete}
        />,
      );

      expect(getByText('Custom Widget')).toBeTruthy();

      const propBtn = getByTitle('属性配置');
      fireEvent.click(propBtn);
      expect(onOpenProperties).toHaveBeenCalledTimes(1);

      const minBtn = getByTitle('最小化组件');
      fireEvent.click(minBtn);
      expect(onMinimize).toHaveBeenCalledTimes(1);

      const restoreBtn = getByTitle('还原组件');
      fireEvent.click(restoreBtn);
      expect(onRestore).toHaveBeenCalledTimes(1);

      const maxBtn = getByTitle('白板全屏（组件在画布内最大化）');
      fireEvent.click(maxBtn);
      expect(onMaximize).toHaveBeenCalledTimes(1);

      const fillBtn = getByTitle('铺满白板（铺满当前白板可见区域）');
      fireEvent.click(fillBtn);
      expect(onFillWhiteboard).toHaveBeenCalledTimes(1);

      const delBtn = getByTitle('删除组件');
      fireEvent.click(delBtn);
      expect(onDelete).toHaveBeenCalledTimes(1);
    });

    it('should hide all action buttons and show lock badge in readOnly mode', () => {
      const { getByText, queryByTitle } = render(
        <WidgetTitleBar
          title="Locked Widget"
          readOnly
          onOpenProperties={vi.fn()}
          onMinimize={vi.fn()}
          onRestore={vi.fn()}
          onMaximize={vi.fn()}
          onDelete={vi.fn()}
        />,
      );

      expect(getByText('Locked Widget')).toBeTruthy();
      expect(getByText('🔒 只读锁定')).toBeTruthy();
      expect(queryByTitle('属性配置')).toBeNull();
      expect(queryByTitle('最小化组件')).toBeNull();
      expect(queryByTitle('还原组件')).toBeNull();
      expect(queryByTitle('白板全屏（组件在画布内最大化）')).toBeNull();
      expect(queryByTitle('铺满白板（铺满当前白板可见区域）')).toBeNull();
      expect(queryByTitle('删除组件')).toBeNull();
    });
  });
});
