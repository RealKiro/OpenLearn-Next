/**
 * 页面大纲的环节绑定 UI（PR-B）。
 *
 * 覆盖三件事：未分配页置顶可分配、「共用」徽标只对显式多绑页出现、
 * 删除入口不再绕过白板的环节感知确认（不弹 window.confirm）。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, within, cleanup } from '@testing-library/react';
import { LessonPalette } from '../../teacher/lesson-editor/LessonPalette';
import type { WhiteboardPageItem } from '../utils/pagination-utils';
import type { WhiteboardSegmentOption } from '../utils/pagination-utils';

const SEGMENTS: WhiteboardSegmentOption[] = [
  { id: 'seg-a', title: '引入导入' },
  { id: 'seg-b', title: '核心讲解' },
];

const PAGES: WhiteboardPageItem[] = [
  { id: 'unassigned', title: '未分配页', order: 0, segmentIds: [] },
  { id: 'owned', title: '专属页', order: 1, segmentIds: ['seg-a'] },
  { id: 'multi', title: '共用页', order: 2, segmentIds: ['seg-a', 'seg-b'] },
  { id: 'default', title: '默认页', order: 3 },
];

function renderPalette(overrides: Partial<Parameters<typeof LessonPalette>[0]> = {}) {
  const props = {
    lang: 'zh' as const,
    onActivate: vi.fn(),
    pages: PAGES,
    currentPage: 1,
    activeSegmentId: 'seg-a',
    segments: SEGMENTS,
    onSwitchPage: vi.fn(),
    onAddPage: vi.fn(),
    onDeletePage: vi.fn(),
    onDeletePageGlobally: vi.fn(),
    onTogglePageSegment: vi.fn(),
    onRenamePage: vi.fn(),
    ...overrides,
  };
  return { props, ...render(<LessonPalette {...props} />) };
}

describe('LessonPalette 页面环节绑定', () => {
  let confirmSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
  });
  afterEach(() => {
    cleanup();
    confirmSpy.mockRestore();
  });

  it('未分配页置顶显示，并提供分配到当前环节的入口', () => {
    const { props } = renderPalette();
    const group = screen.getByTestId('unassigned-pages');
    expect(within(group).getByText('未分配页')).toBeTruthy();

    fireEvent.click(within(group).getByText('分配到当前环节'));
    expect(props.onTogglePageSegment).toHaveBeenCalledWith(0, 'seg-a');
    expect(props.onSwitchPage).toHaveBeenCalledWith(0);
  });

  it('「共用」徽标只出现在显式多绑页上', () => {
    renderPalette();
    const badges = screen.getAllByTestId('shared-page-badge');
    expect(badges).toHaveLength(1);
    const sharedRow = screen.getByText('共用页').closest('[data-page-index]');
    expect(sharedRow?.querySelector('[data-testid="shared-page-badge"]')).toBeTruthy();
    const ownedRow = screen.getByText('专属页').closest('[data-page-index]');
    expect(ownedRow?.querySelector('[data-testid="shared-page-badge"]')).toBeNull();
    const defaultRow = screen.getByText('默认页').closest('[data-page-index]');
    expect(defaultRow?.querySelector('[data-testid="shared-page-badge"]')).toBeNull();
  });

  it('绑定编辑器展示全部环节的勾选状态，点击即切换归属', () => {
    const { props } = renderPalette();
    fireEvent.click(screen.getByLabelText('管理「专属页」的环节绑定'));

    const editor = screen.getByTestId('page-binding-editor');
    expect(within(editor).getByText('环节绑定')).toBeTruthy();
    const activeChip = within(editor).getByText(/引入导入/);
    const inactiveChip = within(editor).getByText(/核心讲解/);
    expect(activeChip.getAttribute('aria-pressed')).toBe('true');
    expect(inactiveChip.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(inactiveChip);
    expect(props.onTogglePageSegment).toHaveBeenCalledWith(1, 'seg-b');
  });

  it('缺省全挂页在绑定编辑器里提示默认继承，并默认勾满全部环节', () => {
    renderPalette();
    fireEvent.click(screen.getByLabelText('管理「默认页」的环节绑定'));
    const editor = screen.getByTestId('page-binding-editor');
    expect(within(editor).getByText('默认可用于全部环节')).toBeTruthy();
    expect(
      within(editor)
        .getByText(/引入导入/)
        .getAttribute('aria-pressed'),
    ).toBe('true');
    expect(
      within(editor)
        .getByText(/核心讲解/)
        .getAttribute('aria-pressed'),
    ).toBe('true');
  });

  it('删除入口不再弹 window.confirm，交给白板的环节感知确认', () => {
    const { props } = renderPalette();
    fireEvent.click(screen.getByLabelText('从当前环节移除「专属页」'));
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(props.onDeletePage).toHaveBeenCalledWith(1);
  });
});
