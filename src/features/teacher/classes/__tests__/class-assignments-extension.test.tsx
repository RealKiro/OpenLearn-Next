import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { ClassAssignmentsPanel, type ClassAssignmentsPanelProps } from '../ClassAssignmentsPanel';
import { PluginHostProvider } from '../../../../plugin-host/plugin-host-context';
import { FrontendPluginHost } from '../../../../plugin-host/plugin-host';
import { usePluginHostStore } from '../../../../plugin-host/plugin-host-store';
import type {
  AssignmentCardActionSlotProps,
  AssignmentListToolbarActionSlotProps,
} from '../../../../plugin-host/types';

function createLazyComponent<P>(Component: React.ComponentType<P>) {
  const factory = () => Promise.resolve({ default: Component });
  (factory as unknown as { __isLazyFactory?: boolean }).__isLazyFactory = true;
  return factory;
}

function buildProps(overrides: Record<string, unknown> = {}): ClassAssignmentsPanelProps {
  const noop = vi.fn();
  const props = {
    cls: { id: 'cls_1', name: '高一(1)班' },
    lang: 'zh',
    cStudents: [],
    activeSubmissionFilter: 'all',
    classDashboardMap: {
      cls_1: {
        recentSubmissions: [],
        performance: [],
        assignments: [
          {
            id: 'asg_1',
            title: '第一章练习',
            description: '集合与函数',
            created_at: Date.now(),
            content: '{}',
          },
        ],
      },
    },
    assignmentSortOrder: 'dueDate',
    setAssignmentSortOrder: noop,
    lessons: [],
    isGeneratingPDFReport: {},
    handleGeneratePDFReport: noop,
    setExportClassId: noop,
    setExportClassName: noop,
    setQuizzesWeight: noop,
    setAssignmentsWeight: noop,
    setCustomCategoryOverrides: noop,
    setIsExportWeightModalOpen: noop,
    isGeneratingAssignment: null,
    setQuizGeneratorClassId: noop,
    setQuizGenMode: noop,
    setQuizGenSelectedLessonId: noop,
    setQuizGenTopic: noop,
    setSuggestedObjectives: noop,
    setSuggestedQuestions: noop,
    setIsQuizGeneratorOpen: noop,
    setClassSubmissionFilters: noop,
    setActiveStudentId: noop,
    setSelectedAssignment: noop,
    setStudentViewStatus: noop,
    setActiveRole: noop,
    isGrading: {},
    setIsGrading: noop,
    fetchClassDashboard: noop,
    get30DayAverageWarning: () => null,
    ...overrides,
  };
  return props as unknown as ClassAssignmentsPanelProps;
}

describe('教师班级作业列表扩展槽（assignment.list.*）', () => {
  beforeEach(() => {
    usePluginHostStore.setState({ extensionPoints: new Map(), activePlugins: [] });
  });

  afterEach(() => {
    cleanup();
  });

  it('渲染 assignment.list.toolbar.action 并下发班级上下文', async () => {
    const captured: AssignmentListToolbarActionSlotProps[] = [];
    const ToolbarPlugin = (props: AssignmentListToolbarActionSlotProps) => {
      captured.push(props);
      return <button data-testid="class-assignments-toolbar">批量布置</button>;
    };
    usePluginHostStore.getState().registerExtensionPoint('assignment.list.toolbar.action', {
      id: 'batch-assign',
      label: '批量布置',
      pluginId: 'ext-batch-assign',
      component: createLazyComponent(ToolbarPlugin),
    });

    render(
      <PluginHostProvider host={new FrontendPluginHost()}>
        <ClassAssignmentsPanel {...buildProps()} />
      </PluginHostProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('class-assignments-toolbar')).toBeTruthy());
    expect(captured[0]).toMatchObject({ classId: 'cls_1', className: '高一(1)班', lang: 'zh' });
    expect(typeof captured[0].refresh).toBe('function');
  });

  it('渲染 assignment.card.action 并下发作业卡片投影', async () => {
    const captured: AssignmentCardActionSlotProps[] = [];
    const CardPlugin = (props: AssignmentCardActionSlotProps) => {
      captured.push(props);
      return <button data-testid="assignment-card-action">推送至家校</button>;
    };
    usePluginHostStore.getState().registerExtensionPoint('assignment.card.action', {
      id: 'push-parent',
      label: '推送至家校',
      pluginId: 'ext-parent-push',
      component: createLazyComponent(CardPlugin),
    });

    render(
      <PluginHostProvider host={new FrontendPluginHost()}>
        <ClassAssignmentsPanel {...buildProps()} />
      </PluginHostProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('assignment-card-action')).toBeTruthy());
    expect(captured[0].classId).toBe('cls_1');
    expect(captured[0].assignment).toMatchObject({
      assignmentId: 'asg_1',
      title: '第一章练习',
      description: '集合与函数',
      status: 'pending',
      pendingGradingCount: 0,
      gradedCount: 0,
    });
    expect(typeof captured[0].assignment.dueDateTimestamp).toBe('number');
    expect(typeof captured[0].refresh).toBe('function');
  });
});
