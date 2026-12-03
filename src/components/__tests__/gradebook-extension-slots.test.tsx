import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { SemesterGradeManager } from '../SemesterGradeManager';
import { PluginHostProvider } from '../../plugin-host/plugin-host-context';
import { FrontendPluginHost } from '../../plugin-host/plugin-host';
import { usePluginHostStore } from '../../plugin-host/plugin-host-store';
import type {
  GradebookColumnAddonSlotProps,
  GradebookToolbarActionSlotProps,
  SemesterGradeRowView,
} from '../../plugin-host/types';

function createLazyComponent<P>(Component: React.ComponentType<P>) {
  const factory = () => Promise.resolve({ default: Component });
  (factory as unknown as { __isLazyFactory?: boolean }).__isLazyFactory = true;
  return factory;
}

function mockResponse(body: unknown): Response {
  return { ok: true, json: async () => body } as unknown as Response;
}

const REPORT_ROW = {
  studentId: 'stu_1',
  studentName: '张三',
  studentNumber: 'S001',
  attendanceScore: 90,
  progressScore: 80,
  assignmentScore: 85,
  examScore: 88,
  totalScore: 86,
  gradeLevel: 'B',
  teacherEvaluation: '',
  aiEvaluation: '',
  isArchived: false,
};

const SEMESTER_GRADE_ROW: SemesterGradeRowView = {
  studentId: 'stu_1',
  studentName: '张三',
  studentNumber: 'S001',
  attendanceScore: 90,
  progressScore: 80,
  assignmentScore: 85,
  examScore: 88,
  totalScore: 86,
  gradeLevel: 'B',
};

describe('学期总评扩展槽（gradebook.*）', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    usePluginHostStore.setState({ extensionPoints: new Map(), activePlugins: [] });
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (String(url).includes('/semester-grades')) {
        return Promise.resolve(
          mockResponse({
            success: true,
            students: [REPORT_ROW],
            weights: {
              attendance_weight: 0.15,
              progress_weight: 0.25,
              assignment_weight: 0.35,
              exam_weight: 0.25,
            },
          }),
        );
      }
      return Promise.resolve(mockResponse({ success: true, exams: [] }));
    });
  });

  afterEach(() => {
    cleanup();
    global.fetch = originalFetch;
  });

  it('渲染 gradebook.toolbar.action 并下发班级与权重上下文', async () => {
    const captured: GradebookToolbarActionSlotProps[] = [];
    const ToolbarPlugin = (props: GradebookToolbarActionSlotProps) => {
      captured.push(props);
      return <button data-testid="gradebook-toolbar-btn">导出教务格式</button>;
    };
    usePluginHostStore.getState().registerExtensionPoint('gradebook.toolbar.action', {
      id: 'edu-export',
      label: '教务格式导出',
      pluginId: 'ext-edu-export',
      component: createLazyComponent(ToolbarPlugin),
    });

    render(
      <PluginHostProvider host={new FrontendPluginHost()}>
        <SemesterGradeManager classId="cls_1" className="高一(1)班" students={[]} lang="zh" />
      </PluginHostProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('gradebook-toolbar-btn')).toBeTruthy());
    expect(captured[0]).toMatchObject({
      classId: 'cls_1',
      className: '高一(1)班',
      semesterName: '2026年春季学期',
      weights: { attendance: 0.15, progress: 0.25, assignment: 0.35, exam: 0.25 },
      lang: 'zh',
    });
    expect(typeof captured[0].refresh).toBe('function');
  });

  it('无贡献时不出扩展列，有贡献时逐行渲染 gradebook.column.addon', async () => {
    const host = new FrontendPluginHost();

    const { unmount } = render(
      <PluginHostProvider host={host}>
        <SemesterGradeManager classId="cls_1" className="高一(1)班" students={[]} lang="zh" />
      </PluginHostProvider>,
    );
    await waitFor(() => expect(screen.getByText('张三')).toBeTruthy());
    expect(screen.queryByText('扩展列')).toBeNull();
    unmount();

    const captured: GradebookColumnAddonSlotProps[] = [];
    const ColumnPlugin = (props: GradebookColumnAddonSlotProps) => {
      captured.push(props);
      return <span data-testid={`gradebook-col-${props.row.studentId}`}>素养 {props.row.totalScore}</span>;
    };
    usePluginHostStore.getState().registerExtensionPoint('gradebook.column.addon', {
      id: 'competency-column',
      label: '素养列',
      pluginId: 'ext-competency',
      component: createLazyComponent(ColumnPlugin),
    });

    render(
      <PluginHostProvider host={new FrontendPluginHost()}>
        <SemesterGradeManager classId="cls_1" className="高一(1)班" students={[]} lang="zh" />
      </PluginHostProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('gradebook-col-stu_1')).toBeTruthy());
    expect(screen.getByText('扩展列')).toBeTruthy();
    expect(captured[0].row).toEqual(SEMESTER_GRADE_ROW);
    // 白名单投影：评语与档案状态不外泄
    expect(Object.keys(captured[0].row)).toHaveLength(9);
  });
});
