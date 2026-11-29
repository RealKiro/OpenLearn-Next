import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import { useSessionSlice } from '../useSessionSlice';
import { useSessionBootstrap } from '../useSessionBootstrap';
import { appStore } from '../../store/appStore';
import { uiStore } from '../../store/uiStore';

// Mock sessionService
vi.mock('../../services/sessionService.js', () => ({
  fetchAuthSession: vi.fn().mockResolvedValue({ ok: false }),
  fetchDbStatus: vi.fn().mockResolvedValue({ ok: true, data: { status: 'normal' } }),
  fetchSiteSettings: vi.fn().mockResolvedValue({ ok: true, data: {} }),
  postLogout: vi.fn().mockResolvedValue({ ok: true }),
}));

describe('Teacher Tab Hash Routing & Login Persistence (Issue #88)', () => {
  const originalLocation = window.location;

  beforeEach(() => {
    Object.defineProperty(window, 'location', {
      value: { pathname: '/', search: '', hash: '' },
      writable: true,
      configurable: true,
    });
    // 页内定位参数用 replaceState 静默写入；fake location 下让 spy 同步 hash
    vi.spyOn(window.history, 'replaceState').mockImplementation((_data, _title, url) => {
      if (typeof url === 'string') {
        const hashIndex = url.indexOf('#');
        window.location.hash = hashIndex >= 0 ? url.slice(hashIndex) : '';
      }
    });
    appStore.getState().setTeacherTab('live_class');
    appStore.getState().setCourseEditingLessonId(null);
    appStore.getState().setTeacherRouteLocate(null);
    uiStore.getState().setTeacherTab('live_class');
  });

  afterEach(() => {
    cleanup();
    Object.defineProperty(window, 'location', { value: originalLocation, writable: true, configurable: true });
    vi.restoreAllMocks();
  });

  describe('useSessionSlice Hash-based Routing', () => {
    it('preserves existing hash on mount without overwriting it with default live_class', async () => {
      // Simulate user opening new tab directly at #/courses
      window.location.hash = '#/courses';
      appStore.getState().setTeacherTab('live_class');

      const { result } = renderHook(() =>
        useSessionSlice({
          lang: 'zh',
          addToast: vi.fn(),
          fetchStudents: vi.fn().mockResolvedValue(undefined),
        }),
      );

      // The location.hash must NOT have been overwritten with '#/live_class'
      expect(window.location.hash).toBe('#/courses');

      // The hook should sync teacherTab to 'courses'
      expect(result.current.teacherTab).toBe('courses');
      expect(appStore.getState().teacherTab).toBe('courses');
    });

    it('preserves plugin tab hash on mount', async () => {
      const pluginTab = 'openlearn-courseware-hub/courseware-hub-teacher-tab';
      window.location.hash = `#/${pluginTab}`;
      appStore.getState().setTeacherTab('live_class');

      const { result } = renderHook(() =>
        useSessionSlice({
          lang: 'zh',
          addToast: vi.fn(),
          fetchStudents: vi.fn().mockResolvedValue(undefined),
        }),
      );

      expect(window.location.hash).toBe(`#/${pluginTab}`);
      expect(result.current.teacherTab).toBe(pluginTab);
    });

    it('defaults to #/live_class when mounting without a hash', async () => {
      window.location.hash = '';
      appStore.getState().setTeacherTab('live_class');

      renderHook(() =>
        useSessionSlice({
          lang: 'zh',
          addToast: vi.fn(),
          fetchStudents: vi.fn().mockResolvedValue(undefined),
        }),
      );

      expect(window.location.hash).toBe('#/live_class');
    });

    it('reflects teacherTab changes in window.location.hash', async () => {
      window.location.hash = '';
      const { result } = renderHook(() =>
        useSessionSlice({
          lang: 'zh',
          addToast: vi.fn(),
          fetchStudents: vi.fn().mockResolvedValue(undefined),
        }),
      );

      act(() => {
        result.current.setTeacherTab('timetable');
      });

      expect(window.location.hash).toBe('#/timetable');
    });

    it('syncs teacherTab on hashchange event (e.g. browser back/forward)', async () => {
      window.location.hash = '#/courses';
      const { result } = renderHook(() =>
        useSessionSlice({
          lang: 'zh',
          addToast: vi.fn(),
          fetchStudents: vi.fn().mockResolvedValue(undefined),
        }),
      );

      expect(result.current.teacherTab).toBe('courses');

      // Simulate browser navigation to #/classes
      act(() => {
        window.location.hash = '#/classes';
        window.dispatchEvent(new HashChangeEvent('hashchange'));
      });

      expect(result.current.teacherTab).toBe('classes');
      expect(appStore.getState().teacherTab).toBe('classes');
    });

    it('restores the course editing page from #/courses?edit=<lessonId> on mount', () => {
      window.location.hash = '#/courses?edit=lesson-123';

      const { result } = renderHook(() =>
        useSessionSlice({
          lang: 'zh',
          addToast: vi.fn(),
          fetchStudents: vi.fn().mockResolvedValue(undefined),
        }),
      );

      expect(result.current.teacherTab).toBe('courses');
      expect(appStore.getState().courseEditingLessonId).toBe('lesson-123');
      // 首帧不能把带参数的 URL 砍成裸 tab
      expect(window.location.hash).toBe('#/courses?edit=lesson-123');
    });

    it('writes and clears the edit param when the course editor opens / closes', () => {
      window.location.hash = '#/courses';
      renderHook(() =>
        useSessionSlice({
          lang: 'zh',
          addToast: vi.fn(),
          fetchStudents: vi.fn().mockResolvedValue(undefined),
        }),
      );

      act(() => {
        appStore.getState().setCourseEditingLessonId('lesson-9');
      });
      expect(window.location.hash).toBe('#/courses?edit=lesson-9');

      act(() => {
        appStore.getState().setCourseEditingLessonId(null);
      });
      expect(window.location.hash).toBe('#/courses');
    });

    it('clears the restored edit state when browser goes back to the bare courses hash', () => {
      window.location.hash = '#/courses?edit=lesson-9';
      renderHook(() =>
        useSessionSlice({
          lang: 'zh',
          addToast: vi.fn(),
          fetchStudents: vi.fn().mockResolvedValue(undefined),
        }),
      );
      expect(appStore.getState().courseEditingLessonId).toBe('lesson-9');

      act(() => {
        window.location.hash = '#/courses';
        window.dispatchEvent(new HashChangeEvent('hashchange'));
      });
      expect(appStore.getState().courseEditingLessonId).toBeNull();
    });

    it('restores classes locate params from the hash into the route state', () => {
      window.location.hash =
        '#/classes?classId=class-1&subTab=grades&studentId=student-2&studentSubTab=progress';

      const { result } = renderHook(() =>
        useSessionSlice({
          lang: 'zh',
          addToast: vi.fn(),
          fetchStudents: vi.fn().mockResolvedValue(undefined),
        }),
      );

      expect(result.current.teacherTab).toBe('classes');
      expect(appStore.getState().teacherRouteLocate).toEqual({
        classId: 'class-1',
        subTab: 'grades',
        studentId: 'student-2',
        studentSubTab: 'progress',
      });
    });

    it('drops classes locate params when leaving the classes tab', () => {
      window.location.hash = '#/classes?classId=class-1';
      renderHook(() =>
        useSessionSlice({
          lang: 'zh',
          addToast: vi.fn(),
          fetchStudents: vi.fn().mockResolvedValue(undefined),
        }),
      );

      act(() => {
        appStore.getState().setTeacherTab('courses');
      });
      expect(appStore.getState().teacherRouteLocate).toBeNull();
      expect(window.location.hash).toBe('#/courses');
    });
  });

  describe('useSessionBootstrap handleLoginSuccess', () => {
    it('preserves current URL tab on teacher login if hash is present', () => {
      window.location.hash = '#/computer_labs';
      const { result } = renderHook(() =>
        useSessionBootstrap({
          fetchStudents: vi.fn().mockResolvedValue(undefined),
        }),
      );

      act(() => {
        result.current.handleLoginSuccess({
          username: 'teacher',
          role: 'teacher',
          name: 'Teacher Lee',
        });
      });

      expect(appStore.getState().teacherTab).toBe('computer_labs');
    });

    it('falls back to live_class on teacher login if hash is empty', () => {
      window.location.hash = '';
      const { result } = renderHook(() =>
        useSessionBootstrap({
          fetchStudents: vi.fn().mockResolvedValue(undefined),
        }),
      );

      act(() => {
        result.current.handleLoginSuccess({
          username: 'teacher',
          role: 'teacher',
          name: 'Teacher Lee',
        });
      });

      expect(appStore.getState().teacherTab).toBe('live_class');
    });
  });
});
