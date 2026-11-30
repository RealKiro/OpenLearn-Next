import type { StudentDashboardWidgetId } from '../../../../packages/core/student-ui-policy/index';

export type DashboardWidgetId = StudentDashboardWidgetId;

/** 学生首页两栏骨架：main 为左 2/3 主区，side 为右 1/3 侧区。 */
export type DashboardColumn = 'main' | 'side';

export interface WidgetLayoutConfig {
  id: DashboardWidgetId;
  column: DashboardColumn;
  /** 仅 main 栏生效：xl 时占左栏内部列数，2 表示大图表跨满左栏。 */
  span?: 1 | 2;
  visible: boolean;
}

/**
 * 默认布局按「学习路径 + 两栏骨架」排序：
 * 左栏（main）：待办作业 → 课程进度 → 我的测评 → 周度走势 → 插件扩展；
 * 右栏（side）：学情概览、系统资源库。
 *
 * 宽度与顺序全部固定：首页不提供预设、拖拽、尺寸与折叠自定义。
 */
export const DEFAULT_WIDGET_LAYOUT: WidgetLayoutConfig[] = [
  { id: 'upcoming-assignments', column: 'main', span: 1, visible: true },
  { id: 'course-progress', column: 'main', span: 1, visible: true },
  { id: 'assessments', column: 'main', span: 1, visible: true },
  { id: 'progress-trends', column: 'main', span: 2, visible: true },
  { id: 'extension-views', column: 'main', span: 1, visible: true },
  { id: 'quick-stats', column: 'side', visible: true },
  { id: 'resource-library', column: 'side', visible: true },
  { id: 'academic-trajectory', column: 'main', span: 2, visible: true },
  { id: 'academic-comparison', column: 'main', span: 2, visible: true },
];

/** 数据为空时整张卡片不渲染，避免留下 p-8 占位空壳。 */
export const WIDGET_DATA_KEY: Partial<Record<DashboardWidgetId, 'assignments' | 'progress'>> = {
  'upcoming-assignments': 'assignments',
  'course-progress': 'progress',
  'progress-trends': 'assignments',
  'academic-trajectory': 'assignments',
};
