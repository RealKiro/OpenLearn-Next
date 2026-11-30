import React from 'react';
import type { DashboardColumn, DashboardWidgetId } from '../types/dashboardLayout';

export interface DashboardWidgetCardProps {
  id: DashboardWidgetId;
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  /** 两栏骨架中所属栏位；列宽由栏容器决定，卡片自身不再指定。 */
  column: DashboardColumn;
  span?: 1 | 2;
  lang?: 'zh' | 'en';
  children: React.ReactNode;
  headerRightExtra?: React.ReactNode;
  /** Gitee Issue IKW5KV：教师收敛提示文案时隐藏组件副标题。 */
  hideSubtitle?: boolean;
}

/**
 * 学生首页卡片外壳。
 *
 * 只负责「标题 + 内容」：列宽由所属栏容器统一控制，卡片自身不再提供
 * 1/3、1/2 宽度切换、前后移动、折叠展开与拖拽排序等控件。
 */
export function DashboardWidgetCard({
  id,
  title,
  subtitle,
  icon,
  column,
  span = 1,
  children,
  headerRightExtra,
  hideSubtitle = false,
}: DashboardWidgetCardProps) {
  return (
    <div
      id={`widget-${id}`}
      data-widget-id={id}
      data-widget-column={column}
      data-widget-span={span}
      className="flex min-w-0 flex-col rounded-2xl border border-slate-200/90 bg-white shadow-2xs"
    >
      <div className="flex select-none items-center justify-between gap-2 rounded-t-2xl border-b border-slate-100 bg-slate-50/70 px-3 py-2 sm:px-3.5 sm:py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          {icon && <div className="shrink-0 text-indigo-600">{icon}</div>}
          <div className="min-w-0">
            <h3 className="truncate text-sm font-bold tracking-tight text-slate-800">{title}</h3>
            {subtitle && !hideSubtitle && <p className="truncate text-2xs text-slate-450">{subtitle}</p>}
          </div>
        </div>
        {headerRightExtra ? <div className="flex shrink-0 items-center gap-1">{headerRightExtra}</div> : null}
      </div>

      {/* Widget Body Content：@container 让内部布局按卡片自身宽度（而非视口）自适应 */}
      <div className="@container flex min-w-0 flex-1 flex-col p-2.5 sm:p-3">{children}</div>
    </div>
  );
}
