// @vitest-environment jsdom
/**
 * Issue IL0HAI：平台版本适配徽标 / 横幅的四态与播报强度。
 *
 * 断言重点：
 * · 三态（兼容 / 未声明 / 超范围）在**文字**上可区分，不靠颜色单独表意；
 * · 严重级别匹配播报强度 —— 超范围用 role="alert"（打断），
 *   未声明/兼容用 role="status"（不打断）。
 */
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { PlatformCompatBadge } from '../PlatformCompatBadge';
import type { PlatformCompat } from '../../../types/platform-compat';

afterEach(() => cleanup());

const OK: PlatformCompat = {
  declared: true,
  range: '>=0.8.0',
  platformVersion: '0.8.1',
  compatible: true,
};

const UNDECLARED: PlatformCompat = {
  declared: false,
  range: null,
  platformVersion: '0.8.1',
  compatible: null,
  reason: 'undeclared',
};

const INCOMPATIBLE: PlatformCompat = {
  declared: true,
  range: '>=99.0.0',
  platformVersion: '0.8.1',
  compatible: false,
  reason: 'incompatible',
};

describe('PlatformCompatBadge · 徽标形态', () => {
  it('兼容时展示声明的区间', () => {
    render(<PlatformCompatBadge compat={OK} lang="zh" />);
    const badge = screen.getByTestId('platform-compat-badge');
    expect(badge.getAttribute('data-compat-state')).toBe('ok');
    expect(badge.textContent).toContain('>=0.8.0');
  });

  it('未声明时给出中性提示，而不是伪装成「兼容」', () => {
    render(<PlatformCompatBadge compat={UNDECLARED} lang="zh" />);
    const badge = screen.getByTestId('platform-compat-badge');
    expect(badge.getAttribute('data-compat-state')).toBe('warn');
    expect(badge.textContent).toContain('未声明适配版本');
  });

  it('超范围时给出红色警告文案（不只靠颜色）', () => {
    render(<PlatformCompatBadge compat={INCOMPATIBLE} lang="zh" />);
    const badge = screen.getByTestId('platform-compat-badge');
    expect(badge.getAttribute('data-compat-state')).toBe('error');
    expect(badge.textContent).toContain('版本不兼容');
  });

  it('无法判定（null）时不渲染任何内容', () => {
    const { container } = render(<PlatformCompatBadge compat={null} lang="zh" />);
    expect(container.firstChild).toBeNull();
  });

  it('英文界面使用英文文案', () => {
    render(<PlatformCompatBadge compat={INCOMPATIBLE} lang="en" />);
    expect(screen.getByTestId('platform-compat-badge').textContent).toContain('Incompatible');
  });
});

describe('PlatformCompatBadge · 横幅形态', () => {
  it('超范围用 role="alert" 立即播报，并同时给出区间与平台版本', () => {
    render(<PlatformCompatBadge compat={INCOMPATIBLE} lang="zh" variant="banner" />);
    const banner = screen.getByRole('alert');
    expect(banner.getAttribute('data-compat-state')).toBe('error');
    expect(banner.textContent).toContain('0.8.1');
    expect(banner.textContent).toContain('>=99.0.0');
    // 给出可执行建议，而不是只说「不兼容」
    expect(banner.textContent).toContain('建议');
  });

  it('未声明用 role="status"（polite），不打断用户当前操作', () => {
    render(<PlatformCompatBadge compat={UNDECLARED} lang="zh" variant="banner" />);
    const banner = screen.getByRole('status');
    expect(banner.getAttribute('data-compat-state')).toBe('warn');
    expect(banner.textContent).toContain('未声明适配的平台版本范围');
  });

  it('兼容时展示当前平台版本在范围内', () => {
    render(<PlatformCompatBadge compat={OK} lang="zh" variant="banner" />);
    const banner = screen.getByRole('status');
    expect(banner.getAttribute('data-compat-state')).toBe('ok');
    expect(banner.textContent).toContain('0.8.1');
  });

  it('声明的区间非法时提示「范围无效」，不再说成「版本不匹配」', () => {
    render(
      <PlatformCompatBadge
        compat={{
          declared: true,
          range: 'not a range',
          platformVersion: '0.8.1',
          compatible: false,
          reason: 'invalid-range',
        }}
        lang="zh"
        variant="banner"
      />,
    );
    const banner = screen.getByRole('alert');
    expect(banner.textContent).toContain('适配版本范围无效');
    expect(banner.textContent).toContain('not a range');
  });
});
