import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { AppHeader, type AppHeaderProps } from '../AppHeader';

afterEach(() => cleanup());

// `__APP_VERSION__` is a vite global (defined in vite.config.ts, not injected by vitest here).
// AppHeader.tsx references it verbatim, so stub it for the test environment without touching source.
if (typeof (globalThis as Record<string, unknown>).__APP_VERSION__ === 'undefined') {
  (globalThis as Record<string, unknown>).__APP_VERSION__ = '0.0.0';
}

function makeProps(overrides: Partial<AppHeaderProps> = {}): AppHeaderProps {
  return {
    activeRole: 'teacher',
    lang: 'en',
    teacherTab: 'dashboard',
    studentViewStatus: 'dashboard',
    session: { name: 'T', role: 'teacher', avatar: null },
    activeStudentId: null,
    students: [],
    studentDashboardData: null,
    isNotificationsOpen: false,
    studentNotifications: [],
    unreadNotifications: [],
    readNotifications: new Set<string>(),
    selectedNotificationForModal: null,
    dbConnected: true,
    dbStatus: 'normal',
    siteInfo: { siteName: 'OpenLearn Next' },
    setActiveStudentId: vi.fn(),
    setReadNotifications: vi.fn(),
    setIsSystemResourceLibraryOpen: vi.fn(),
    setProfileOpen: vi.fn(),
    setTeacherTab: vi.fn(),
    setStudentViewStatus: vi.fn(),
    setIsNotificationsOpen: vi.fn(),
    setSelectedNotificationForModal: vi.fn(),
    handleLogout: vi.fn(),
    toggleLanguage: vi.fn(),
    setActiveRole: vi.fn(),
    ...overrides,
  };
}

describe('AppHeader', () => {
  it('renders the top navbar (basic render case)', () => {
    render(<AppHeader {...makeProps()} />);
    expect(screen.getByText('Dashboard')).toBeTruthy();
  });

  it('renders English labels when lang="en"', () => {
    render(<AppHeader {...makeProps({ lang: 'en' })} />);
    expect(screen.getByText('System Resource Library')).toBeTruthy();
    expect(screen.getByText('Dashboard')).toBeTruthy();
  });

  it('renders Chinese labels when lang="zh"', () => {
    render(<AppHeader {...makeProps({ lang: 'zh' })} />);
    expect(screen.getByText('系统资源库')).toBeTruthy();
  });

  it('renders Exit Student View button when teacher simulates student and handles click', () => {
    const setActiveRole = vi.fn();
    render(
      <AppHeader
        {...makeProps({
          activeRole: 'student',
          session: { name: 'Teacher', role: 'teacher', avatar: null },
          lang: 'zh',
          setActiveRole,
        })}
      />,
    );
    const exitBtn = screen.getByText('返回教师端');
    expect(exitBtn).toBeTruthy();
    exitBtn.click();
    expect(setActiveRole).toHaveBeenCalledWith('teacher');
  });

  it('does not render Exit Student View button for actual student session', () => {
    render(
      <AppHeader
        {...makeProps({
          activeRole: 'student',
          session: { name: 'Student', role: 'student', avatar: null },
        })}
      />,
    );
    expect(screen.queryByText('返回教师端')).toBeNull();
    expect(screen.queryByText('Exit Student View')).toBeNull();
  });

  it('renders Close Tab instead of 返回教师端 in a student preview tab, and closes the window', () => {
    const setActiveRole = vi.fn();
    const closeMock = vi.fn();
    vi.stubGlobal('close', closeMock);

    render(
      <AppHeader
        {...makeProps({
          activeRole: 'student',
          session: { name: 'Teacher', role: 'teacher', avatar: null },
          lang: 'zh',
          setActiveRole,
          studentPreviewTab: true,
        })}
      />,
    );

    // 预览标签页内不存在教师端，退出动作必须是「关闭预览」
    expect(screen.queryByText('返回教师端')).toBeNull();
    const closeBtn = screen.getByText('关闭预览');
    closeBtn.click();
    expect(closeMock).toHaveBeenCalledTimes(1);
    expect(setActiveRole).not.toHaveBeenCalled();

    vi.unstubAllGlobals();
  });

  it('logo returns the teacher to live_class, while the 系统总览 button still goes to dashboard', () => {
    const setTeacherTab = vi.fn();
    render(
      <AppHeader
        {...makeProps({
          activeRole: 'teacher',
          session: { name: 'Teacher', role: 'teacher', avatar: null },
          lang: 'zh',
          setTeacherTab,
        })}
      />,
    );

    // 品牌区 Logo：与登录落地页一致，回互动课堂
    screen.getByTitle('返回首页').click();
    expect(setTeacherTab).toHaveBeenCalledWith('live_class');

    // 独立的「系统总览」导航入口仍去 dashboard
    screen.getByText('系统总览').click();
    expect(setTeacherTab).toHaveBeenCalledWith('dashboard');

    expect(setTeacherTab).toHaveBeenNthCalledWith(1, 'live_class');
    expect(setTeacherTab).toHaveBeenNthCalledWith(2, 'dashboard');
  });

  describe('全班专注锁定 (class focus lock)', () => {
    it('blocks the brand/logo shortcut as well', () => {
      const setStudentViewStatus = vi.fn();
      const onBlockedNavigate = vi.fn();
      render(
        <AppHeader
          {...makeProps({
            activeRole: 'student',
            session: { name: 'Student', role: 'student', avatar: null },
            studentViewStatus: 'lesson',
            isStudentLocked: true,
            setStudentViewStatus,
            onBlockedNavigate,
          })}
        />,
      );

      screen.getByTitle('Class focus locked — cannot return to home').click();

      expect(setStudentViewStatus).not.toHaveBeenCalled();
      expect(onBlockedNavigate).toHaveBeenCalledTimes(1);
    });

    it('still allows navigation for an unlocked student', () => {
      const setStudentViewStatus = vi.fn();
      const onBlockedNavigate = vi.fn();
      render(
        <AppHeader
          {...makeProps({
            activeRole: 'student',
            session: { name: 'Student', role: 'student', avatar: null },
            studentViewStatus: 'lesson',
            isStudentLocked: false,
            setStudentViewStatus,
            onBlockedNavigate,
          })}
        />,
      );

      screen.getByTitle('Back to Home').click();

      expect(setStudentViewStatus).toHaveBeenCalledWith('dashboard');
      expect(onBlockedNavigate).not.toHaveBeenCalled();
    });

    it('does not restrict teachers on the dashboard', () => {
      const setTeacherTab = vi.fn();
      render(<AppHeader {...makeProps({ activeRole: 'teacher', isStudentLocked: true, setTeacherTab })} />);

      screen.getByText('Dashboard').click();

      expect(setTeacherTab).toHaveBeenCalledWith('dashboard');
    });
  });

  it('学生端顶部不显示系统总览、Student Dashboard 与系统资源库入口', () => {
    render(
      <AppHeader
        {...makeProps({
          activeRole: 'student',
          session: { name: 'Student', role: 'student', avatar: null },
        })}
      />,
    );

    expect(screen.queryByText('Dashboard')).toBeNull();
    expect(screen.queryByText('Student Dashboard')).toBeNull();
    expect(screen.queryByText('System Resource Library')).toBeNull();
  });
});
