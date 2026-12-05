/**
 * CoursewarePolicyFields — 课件策略编辑块（共享组件，Issue IL0P8S）。
 *
 * 「系统设置 → 课件策略」与「导入互动课件」必须给出**同一套**策略语义：
 * - 自动提交：默认关闭（课件 HTML 的显式声明优先于开关）；
 * - 网络范围：默认仅同源（'self'），改成 'https' 才放行外网。
 *
 * 两处各写一份文案必然漂移，因此抽成共享组件：管理页行内编辑与导入期设置
 * 用同一份选项、默认值与风险提示。服务端默认值见
 * `server/services/courseware-policy.ts` 的 DEFAULT_COURSEWARE_*。
 */
import React from 'react';

export type CoursewareAutoSubmitPolicy = 'on' | 'off';
export type CoursewareNetworkPolicy = 'self' | 'https';

export interface CoursewarePolicyValue {
  autoSubmit: CoursewareAutoSubmitPolicy;
  network: CoursewareNetworkPolicy;
}

/** 系统默认策略：与服务端 DEFAULT_COURSEWARE_* 保持一致。 */
export const DEFAULT_COURSEWARE_POLICY: CoursewarePolicyValue = { autoSubmit: 'off', network: 'self' };

/** 'admin' 走管理后台配色，'picker' 走教师端主题色。 */
export type CoursewarePolicyFieldsVariant = 'admin' | 'picker';

interface CoursewarePolicyFieldsProps {
  value: CoursewarePolicyValue;
  onChange: (next: CoursewarePolicyValue) => void;
  lang?: 'zh' | 'en';
  variant?: CoursewarePolicyFieldsVariant;
  disabled?: boolean;
}

const COPY = {
  zh: {
    autoSubmit: '自动提交',
    autoSubmitOff: '关闭（推荐）',
    autoSubmitOn: '开启',
    network: '网络范围',
    networkSelf: "仅同源（'self'）",
    networkHttps: '允许 https 外网',
    autoSubmitWarning: '该课件允许自动提交：宿主会在检测到成绩时替学生提交。仅对信任的课件开启。',
    networkWarning: '该课件的 CSP 会放行 https 外网请求，学生作答数据可能离开本平台。',
  },
  en: {
    autoSubmit: 'Auto-submit',
    autoSubmitOff: 'Off (recommended)',
    autoSubmitOn: 'On',
    network: 'Network scope',
    networkSelf: "Same origin ('self')",
    networkHttps: 'Allow external https',
    autoSubmitWarning:
      'Auto-submit is enabled: the host may submit on behalf of students when it detects a score. Enable only for trusted courseware.',
    networkWarning: 'This courseware CSP allows external https requests; student data may leave the platform.',
  },
} as const;

const STYLES = {
  admin: {
    grid: 'grid gap-3 sm:grid-cols-2',
    label: 'text-xs font-semibold text-gray-600 space-y-1',
    select:
      'w-full px-2 py-1.5 text-xs border border-gray-200 rounded-lg bg-white cursor-pointer focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100',
    autoSubmitWarning: 'text-xs text-amber-700 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2',
    networkWarning: 'text-xs text-rose-700 bg-rose-50 border border-rose-100 rounded-lg px-3 py-2',
  },
  picker: {
    grid: 'grid gap-2 sm:grid-cols-2',
    label: 'text-[11px] font-bold text-main space-y-1',
    select:
      'w-full px-2 py-1.5 text-xs rounded-lg border border-theme bg-surface text-main focus:outline-none focus:ring-2 focus:ring-primary-theme/40 cursor-pointer',
    autoSubmitWarning: 'text-[11px] text-amber-700',
    networkWarning: 'text-[11px] text-rose-600',
  },
} as const;

export function CoursewarePolicyFields({
  value,
  onChange,
  lang = 'zh',
  variant = 'admin',
  disabled = false,
}: CoursewarePolicyFieldsProps) {
  const copy = COPY[lang];
  const style = STYLES[variant];

  // 标签用**隐式关联**（label 包住 select），不用 `for` + `id`：
  // jsdom 的 `label.control` 在有 `for` 时会遍历整棵 DOM 找目标 id，
  // 管理页一次渲染 500 行时退化成 O(n²)（测试直接卡死）。
  // 隐式关联同样给出正确的可访问名（testing-library 的 getByRole name 命中）。
  return (
    <div className="space-y-2">
      <div className={style.grid}>
        <label className={style.label}>
          <span>{copy.autoSubmit}</span>
          <select
            name="coursewareAutoSubmit"
            value={value.autoSubmit}
            disabled={disabled}
            onChange={(event) => onChange({ ...value, autoSubmit: event.target.value as CoursewareAutoSubmitPolicy })}
            className={style.select}
          >
            <option value="off">{copy.autoSubmitOff}</option>
            <option value="on">{copy.autoSubmitOn}</option>
          </select>
        </label>

        <label className={style.label}>
          <span>{copy.network}</span>
          <select
            name="coursewareNetwork"
            value={value.network}
            disabled={disabled}
            onChange={(event) => onChange({ ...value, network: event.target.value as CoursewareNetworkPolicy })}
            className={style.select}
          >
            <option value="self">{copy.networkSelf}</option>
            <option value="https">{copy.networkHttps}</option>
          </select>
        </label>
      </div>

      {value.autoSubmit === 'on' && <p className={style.autoSubmitWarning}>{copy.autoSubmitWarning}</p>}
      {value.network === 'https' && <p className={style.networkWarning}>{copy.networkWarning}</p>}
    </div>
  );
}

export default CoursewarePolicyFields;
