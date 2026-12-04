import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { PreClassReadyView } from '../PreClassReadyView';
import { PostClassWrapupView } from '../PostClassWrapupView';
import { ClassroomBriefingView } from '../ClassroomBriefingView';
import type { BroadcastNoticeResult } from '../../../services/classroom-sync-channel';

describe('Classroom Workflow Stage Specific Views', () => {
  const mockStudents = [
    { id: 'st-1', name: 'Alice Smith', email: 'alice@school.com', role: 'student', created_at: 1700000000 },
    { id: 'st-2', name: 'Bob Jones', email: 'bob@school.com', role: 'student', created_at: 1700000000 },
  ];

  const mockTimelineSegments = [
    { id: 'seg-1', title: 'Warm-up & Review', duration: 300 },
    { id: 'seg-2', title: 'Main Interactive Demo', duration: 1500 },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  describe('PreClassReadyView (课前准备阶段)', () => {
    it('renders pre-class checklists, student roster and start class button', () => {
      const onStartClass = vi.fn();
      const onBroadcastNotice = vi.fn();
      const onToggleClassLock = vi.fn();

      render(
        <PreClassReadyView
          selectedLesson="lesson-101"
          lessonTitle="Introduction to Physics"
          selectedClassId="class-1"
          className="Grade 8 Class A"
          students={mockStudents}
          onlineStudentIds={['st-1']}
          timelineSegments={mockTimelineSegments}
          lang="zh"
          isClassLocked={false}
          onToggleClassLock={onToggleClassLock}
          onStartClass={onStartClass}
          onBackToPortal={vi.fn()}
          onPingStudent={vi.fn()}
          onOpenStudentWindow={vi.fn()}
          isStudentWindowOpen={false}
          addToast={vi.fn()}
          onBroadcastNotice={onBroadcastNotice}
        />,
      );

      // Verify header and ready indicators
      expect(screen.getByText('阶段 1 / 4 · 课前准备与就绪')).toBeDefined();
      expect(screen.getByText('备课预检与教学就绪项')).toBeDefined();

      // Verify students list
      expect(screen.getByText('Alice Smith')).toBeDefined();
      expect(screen.getByText('Bob Jones')).toBeDefined();
      expect(screen.getByText(/预计授课时长: 30 分钟/)).toBeDefined();
      expect(screen.getByText('5 分钟')).toBeDefined();
      expect(screen.getByText('25 分钟')).toBeDefined();
      expect(document.body.textContent).not.toContain('NaN');

      // Click start teaching button
      const startBtn = screen.getByText('一键开启课中授课 (进入白板)');
      fireEvent.click(startBtn);
      expect(onStartClass).toHaveBeenCalledTimes(1);

      // Broadcast pre-class quick notice
      const presetBtn = screen.getByRole('button', { name: '预备教材' });
      expect(presetBtn).toBeDefined();
      fireEvent.click(presetBtn);

      const broadcastBtn = screen.getByRole('button', { name: '广播到学生端' });
      expect(broadcastBtn).toBeDefined();
      fireEvent.click(broadcastBtn);

      expect(onBroadcastNotice).toHaveBeenCalledWith(expect.stringContaining('请大家翻到课本对应章节'));
    });

    it('广播成功后按服务端回执显示实际送达人数，不再谎称全班已接收', async () => {
      const addToast = vi.fn();
      const onBroadcastNotice = vi.fn().mockResolvedValue({ ok: true, deliveredTo: 4 });
      render(
        <PreClassReadyView
          selectedLesson="lesson-101"
          lessonTitle="Introduction to Physics"
          selectedClassId="class-1"
          className="Grade 8 Class A"
          students={mockStudents}
          onlineStudentIds={['st-1']}
          timelineSegments={mockTimelineSegments}
          lang="zh"
          isClassLocked={false}
          onToggleClassLock={vi.fn()}
          onStartClass={vi.fn()}
          onBackToPortal={vi.fn()}
          onPingStudent={vi.fn()}
          onOpenStudentWindow={vi.fn()}
          isStudentWindowOpen={false}
          addToast={addToast}
          onBroadcastNotice={onBroadcastNotice}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: '广播到学生端' }));
      await waitFor(() =>
        expect(addToast).toHaveBeenCalledWith(
          '📢 课前提示已广播',
          expect.stringContaining('已推送至 4 名在线学生'),
          'success',
        ),
      );
    });

    it('renders a back-to-portal button that calls onBackToPortal', () => {
      const onBackToPortal = vi.fn();
      render(
        <PreClassReadyView
          selectedLesson="lesson-101"
          lessonTitle="Introduction to Physics"
          selectedClassId="class-1"
          className="Grade 8 Class A"
          students={mockStudents}
          onlineStudentIds={[]}
          timelineSegments={mockTimelineSegments}
          lang="zh"
          isClassLocked={false}
          onToggleClassLock={vi.fn()}
          onStartClass={vi.fn()}
          onBackToPortal={onBackToPortal}
          onOpenStudentWindow={vi.fn()}
          isStudentWindowOpen={false}
          addToast={vi.fn()}
        />,
      );

      const backBtn = screen.getByRole('button', { name: '返回上课门户' });
      expect(backBtn).toBeDefined();
      fireEvent.click(backBtn);
      expect(onBackToPortal).toHaveBeenCalledTimes(1);
    });

    it('字符串时长与缺失时长不渲染 NaN', () => {
      render(
        <PreClassReadyView
          selectedLesson="lesson-101"
          lessonTitle="test"
          selectedClassId="class-1"
          className="Grade 8 Class A"
          students={mockStudents}
          onlineStudentIds={['st-1']}
          timelineSegments={[
            { id: 'seg-1', title: '开场准备', duration: '5m' },
            { id: 'seg-2', title: '讲授新课', duration: '20m' },
            { id: 'seg-3', title: '乱码时长', duration: 'not-a-time' },
            { id: 'seg-4', title: '缺时长', duration: null },
          ]}
          lang="zh"
          isClassLocked={false}
          onToggleClassLock={vi.fn()}
          onStartClass={vi.fn()}
          onBackToPortal={vi.fn()}
          onPingStudent={vi.fn()}
          onOpenStudentWindow={vi.fn()}
          isStudentWindowOpen={false}
          addToast={vi.fn()}
          onBroadcastNotice={vi.fn()}
        />,
      );

      expect(screen.getByText(/预计授课时长: 30 分钟/)).toBeDefined();
      expect(screen.getAllByText('5 分钟').length).toBe(2);
      expect(screen.getByText('20 分钟')).toBeDefined();
      expect(screen.getByText('未设置')).toBeDefined();
      expect(document.body.textContent).not.toContain('NaN');
    });
  });

  describe('PostClassWrapupView (课后小结与即问即答评价阶段)', () => {
    const renderWrapup = (
      addToast: (title: string, message: string, type?: 'info' | 'success' | 'warning' | 'error') => void,
      onBroadcastNotice: (msg: string) => BroadcastNoticeResult | Promise<BroadcastNoticeResult> | void,
    ) =>
      render(
        <PostClassWrapupView
          selectedLesson="lesson-101"
          lessonTitle="Introduction to Physics"
          selectedClassId="class-1"
          className="Grade 8 Class A"
          students={mockStudents}
          lang="zh"
          attempts={[]}
          loadingAttempts={false}
          onFetchAttempts={vi.fn()}
          onPromoteAttempt={vi.fn()}
          onViewRaw={vi.fn()}
          onAdvanceToReport={vi.fn()}
          onReturnToTeaching={vi.fn()}
          addToast={addToast}
          onBroadcastNotice={onBroadcastNotice}
        />,
      );

    const openHomeworkTab = () => fireEvent.click(screen.getByRole('button', { name: '课后任务下发与反思备忘' }));

    it('renders exit ticket evaluations and allows advancing to report', () => {
      const onAdvanceToReport = vi.fn();
      const onReturnToTeaching = vi.fn();
      const onPromoteAttempt = vi.fn();

      const mockAttempts = [
        {
          attemptId: 'att-1',
          studentId: 'st-1',
          studentName: 'Alice Smith',
          status: 'submitted',
          score: 85,
          timestamp: Date.now(),
          coursewareTitle: 'Physics Lab 1',
        },
      ];

      render(
        <PostClassWrapupView
          selectedLesson="lesson-101"
          lessonTitle="Introduction to Physics"
          selectedClassId="class-1"
          className="Grade 8 Class A"
          students={mockStudents}
          lang="zh"
          attempts={mockAttempts}
          loadingAttempts={false}
          onFetchAttempts={vi.fn()}
          onPromoteAttempt={onPromoteAttempt}
          onViewRaw={vi.fn()}
          onAdvanceToReport={onAdvanceToReport}
          onReturnToTeaching={onReturnToTeaching}
          addToast={vi.fn()}
          onBroadcastNotice={vi.fn()}
        />,
      );

      expect(screen.getByText('阶段 3 / 4 · 课后小结与作业批改')).toBeDefined();
      expect(screen.getByText('生成学情全景简报')).toBeDefined();
      expect(screen.getByText('返回课中白板')).toBeDefined();

      // Click advance to report
      const reportBtn = screen.getByText('生成学情全景简报');
      fireEvent.click(reportBtn);
      expect(onAdvanceToReport).toHaveBeenCalledTimes(1);

      // Click return to teaching
      const backBtn = screen.getByText('返回课中白板');
      fireEvent.click(backBtn);
      expect(onReturnToTeaching).toHaveBeenCalledTimes(1);
    });

    it('一键下发生成真实作业（IL0ASA）：走统一写入口并按班级人数反馈', async () => {
      const addToast = vi.fn();
      const onBroadcastNotice = vi.fn().mockResolvedValue({ ok: true, deliveredTo: 1 });
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ success: true, assignmentId: 'asg-1', surfaceId: 'sf-1' }),
      });
      vi.stubGlobal('fetch', fetchMock);
      renderWrapup(addToast, onBroadcastNotice);
      openHomeworkTab();

      fireEvent.click(screen.getByRole('button', { name: '一键下发到学生端' }));

      await waitFor(() =>
        expect(addToast).toHaveBeenCalledWith('✓ 作业已下发', expect.stringContaining('的 2 名学生'), 'success'),
      );
      // 组件挂载还会拉全景报告等，只看作业写入口这一条
      const publishCalls = fetchMock.mock.calls.filter(
        (call: unknown[]) => call[0] === '/api/learning-surface-assignments',
      ) as Array<[string, RequestInit]>;
      expect(publishCalls).toHaveLength(1);
      const init = publishCalls[0][1];
      expect(init.method).toBe('POST');
      expect(JSON.parse(String(init.body))).toMatchObject({
        kind: 'traditional',
        classId: 'class-1',
        lessonId: 'lesson-101',
        title: '第3课时课后拓展巩固微练习',
      });
      expect(onBroadcastNotice).toHaveBeenCalledTimes(1);
    });

    it('接口失败时明确报错，不回退成「已记录」', async () => {
      const addToast = vi.fn();
      const onBroadcastNotice = vi.fn();
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({ error: 'database down' }) }),
      );
      renderWrapup(addToast, onBroadcastNotice);
      openHomeworkTab();

      fireEvent.click(screen.getByRole('button', { name: '一键下发到学生端' }));

      await waitFor(() =>
        expect(addToast).toHaveBeenCalledWith('⚠️ 作业下发失败', expect.stringContaining('database down'), 'error'),
      );
      expect(onBroadcastNotice).not.toHaveBeenCalled();
      expect(addToast.mock.calls.flat().join(' ')).not.toContain('已记录');
    });

    it('标题为空时不发请求并给出提示', async () => {
      const addToast = vi.fn();
      const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
      vi.stubGlobal('fetch', fetchMock);
      renderWrapup(addToast, vi.fn());
      openHomeworkTab();

      const input = screen.getByDisplayValue('第3课时课后拓展巩固微练习') as HTMLInputElement;
      fireEvent.change(input, { target: { value: '   ' } });
      fireEvent.click(screen.getByRole('button', { name: '一键下发到学生端' }));

      await waitFor(() =>
        expect(addToast).toHaveBeenCalledWith('⚠️ 请先填写作业任务标题', expect.any(String), 'warning'),
      );
      expect(
        fetchMock.mock.calls.filter((call: unknown[]) => call[0] === '/api/learning-surface-assignments'),
      ).toHaveLength(0);
    });
  });

  describe('ClassroomBriefingView (课节全景简报分析阶段)', () => {
    it('fetches panoramic report and renders KPI cards and actions', async () => {
      global.fetch = vi.fn().mockImplementation((url: string) => {
        if (url.includes('/api/classroom/sessions/lesson-101/panoramic-report')) {
          return Promise.resolve({
            ok: true,
            json: () =>
              Promise.resolve({
                summary: {
                  totalStudents: 2,
                  attendedStudents: 2,
                  lockedCount: 2,
                  attendanceRate: 100,
                  averageProgress: 92,
                  averageScore: 88,
                },
                exitTickets: {
                  totalSubmitted: 2,
                  averageScore: 90,
                },
                interactions: {
                  pollCount: 3,
                  buzzerCount: 1,
                  totalStudentResponses: 8,
                },
                studentDetails: [
                  {
                    id: 'st-1',
                    name: 'Alice Smith',
                    email: 'alice@school.com',
                    isOnline: true,
                    progressPercent: 95,
                    completedSegmentsCount: 2,
                    totalSegmentsCount: 2,
                    exitTicketStatus: 'submitted',
                    exitTicketScore: 92,
                    errorsCount: 0,
                  },
                ],
              }),
          });
        }
        return Promise.resolve({ ok: false });
      });

      const onReturnToTeaching = vi.fn();

      render(
        <ClassroomBriefingView
          selectedLesson="lesson-101"
          lessonTitle="Introduction to Physics"
          selectedClassId="class-1"
          className="Grade 8 Class A"
          students={mockStudents}
          lang="zh"
          onReturnToTeaching={onReturnToTeaching}
          onReturnToPreClass={vi.fn()}
          addToast={vi.fn()}
        />,
      );

      // Wait for async fetch to populate stats
      await waitFor(() => {
        expect(screen.getByText('阶段 4 / 4 · 课堂学情全景简报')).toBeDefined();
        expect(screen.getByText('多维学情数据分析、教学反思与学业总览')).toBeDefined();
        expect(screen.getByText('返回课中白板')).toBeDefined();
      });

      // Check CSV export button exists
      expect(screen.getByText('导出学情简报 (CSV)')).toBeDefined();
    });
  });
});
