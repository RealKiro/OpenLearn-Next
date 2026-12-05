/**
 * PlatformCompatBadge — 插件声明的平台版本适配范围展示 + 超范围警告（Issue IL0HAI）。
 *
 * ## 两种形态
 *
 * · `badge`  —— 卡片徽标行里的紧凑标签，回答「这个插件适配哪些平台版本」。
 * · `banner` —— 卡片内的醒目横幅，回答「现在能不能用它」。
 *
 * ## 可访问性要点
 *
 * · **不靠颜色单独表意**：每种状态都带图标 + 文字（色觉障碍与强制色模式下仍可读）。
 * · **严重级别匹配播报强度**：超出适配范围会阻断启用，属于「关键」级，
 *   用 `role="alert"`（assertive）立即播报；未声明/已兼容属于常规信息，
 *   用 `role="status"`（polite）在下一个自然间隙播报，不打断当前操作。
 * · 徽标是静态内容，**不设 live region** —— 否则列表里几十张卡片会在
 *   页面加载时把读屏用户的语音队列塞满。
 */

import { AlertTriangle, CircleAlert, Info, ShieldCheck } from 'lucide-react';
import type { PlatformCompat } from '../../types/platform-compat';

export interface PlatformCompatBadgeProps {
  /** 服务端下发的判定结论；null / undefined = 无法判定（不渲染）。 */
  compat?: PlatformCompat | null;
  /** 界面语言。 */
  lang?: 'zh' | 'en';
  /** 渲染形态。 */
  variant?: 'badge' | 'banner';
}

/** 把 verdict 归一成三档视觉语义：ok / warn / error。 */
function toneOf(compat: PlatformCompat): 'ok' | 'warn' | 'error' {
  if (compat.compatible === false) return 'error';
  if (compat.compatible === null) return 'warn';
  return 'ok';
}

export function PlatformCompatBadge({ compat, lang = 'zh', variant = 'badge' }: PlatformCompatBadgeProps) {
  if (!compat) return null;

  const tone = toneOf(compat);
  const zh = lang === 'zh';

  // ── 徽标形态 ────────────────────────────────────────────────────────────
  if (variant === 'badge') {
    if (tone === 'error') {
      return (
        <span
          data-testid="platform-compat-badge"
          data-compat-state="error"
          className="inline-flex items-center gap-1 bg-red-50 text-red-700 border border-red-200 text-[10px] font-bold px-2 py-0.5 rounded shrink-0"
          title={
            zh
              ? `当前平台版本 ${compat.platformVersion} 不在插件声明的适配范围 ${compat.range ?? ''} 内`
              : `Platform ${compat.platformVersion} is outside the plugin's declared range ${compat.range ?? ''}`
          }
        >
          <AlertTriangle size={10} aria-hidden="true" />
          {zh ? '版本不兼容' : 'Incompatible'}
        </span>
      );
    }

    if (tone === 'warn') {
      return (
        <span
          data-testid="platform-compat-badge"
          data-compat-state="warn"
          className="inline-flex items-center gap-1 bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-bold px-2 py-0.5 rounded shrink-0"
          title={
            zh
              ? '该插件未声明适配的平台版本范围，无法校验与当前平台的兼容性'
              : 'This plugin does not declare a supported platform version range'
          }
        >
          <Info size={10} aria-hidden="true" />
          {zh ? '未声明适配版本' : 'Undeclared range'}
        </span>
      );
    }

    return (
      <span
        data-testid="platform-compat-badge"
        data-compat-state="ok"
        className="inline-flex items-center gap-1 bg-slate-50 text-slate-600 border border-slate-200 text-[10px] font-bold px-2 py-0.5 rounded shrink-0"
        title={
          zh
            ? `适配平台版本范围 ${compat.range ?? ''}（当前平台 ${compat.platformVersion}）`
            : `Supports ${compat.range ?? ''} (current platform ${compat.platformVersion})`
        }
      >
        <ShieldCheck size={10} aria-hidden="true" />
        <span className="font-mono">{compat.range ?? '*'}</span>
      </span>
    );
  }

  // ── 横幅形态 ────────────────────────────────────────────────────────────
  if (tone === 'error') {
    const invalidRange = compat.reason === 'invalid-range';
    const invalidPlatform = compat.reason === 'invalid-platform-version';
    return (
      <div
        role="alert"
        data-testid="platform-compat-banner"
        data-compat-state="error"
        className="rounded-xl border border-red-200 bg-red-50/70 p-3"
      >
        <p className="text-xs font-extrabold text-red-800 flex items-center gap-1.5">
          <CircleAlert size={13} aria-hidden="true" />
          {invalidRange
            ? zh
              ? '插件声明的适配版本范围无效'
              : 'Invalid platform version range'
            : invalidPlatform
              ? zh
                ? '无法校验当前平台版本'
                : 'Cannot verify the current platform version'
              : zh
                ? '该插件与当前平台版本不兼容'
                : 'This plugin is not compatible with the current platform'}
        </p>
        <p className="text-xs text-red-700 mt-1 leading-relaxed">
          {invalidRange
            ? zh
              ? `插件声明的适配版本范围 "${compat.range ?? ''}" 不是合法的 semver 区间，无法校验兼容性。`
              : `The declared range "${compat.range ?? ''}" is not a valid semver range.`
            : invalidPlatform
              ? zh
                ? `无法解析当前平台版本 "${compat.platformVersion}"，无法校验兼容性。`
                : `Cannot parse the current platform version "${compat.platformVersion}".`
              : zh
                ? `当前平台版本 ${compat.platformVersion} 不在插件声明的适配范围 ${compat.range ?? ''} 内，启用后可能出现难以排查的运行异常。`
                : `Platform ${compat.platformVersion} is outside the declared range ${compat.range ?? ''}. Enabling it may cause hard-to-diagnose failures.`}
        </p>
        {!invalidRange && !invalidPlatform && (
          <p className="text-xs text-red-600 mt-1 leading-relaxed">
            {zh
              ? '建议：升级平台，或改用与当前平台兼容的插件版本。宿主在安装与启用时会拒绝不兼容的插件。'
              : 'Suggestion: upgrade the platform, or use a plugin version compatible with it. The host rejects incompatible plugins at install and enable time.'}
          </p>
        )}
      </div>
    );
  }

  if (tone === 'warn') {
    return (
      <div
        role="status"
        data-testid="platform-compat-banner"
        data-compat-state="warn"
        className="rounded-xl border border-amber-200 bg-amber-50/60 p-3"
      >
        <p className="text-xs font-extrabold text-amber-800 flex items-center gap-1.5">
          <Info size={13} aria-hidden="true" />
          {zh ? '该插件未声明适配的平台版本范围' : 'This plugin declares no platform version range'}
        </p>
        <p className="text-xs text-amber-700 mt-1 leading-relaxed">
          {zh
            ? '无法校验该插件与当前平台的兼容性。宿主不会因此拦截安装，但若插件依赖较新的平台 API，可能出现运行异常。'
            : 'Compatibility with the current platform cannot be verified. The host will not block the install, but plugins relying on newer platform APIs may fail at runtime.'}
        </p>
      </div>
    );
  }

  return (
    <div
      role="status"
      data-testid="platform-compat-banner"
      data-compat-state="ok"
      className="rounded-xl border border-slate-200 bg-slate-50/70 p-3"
    >
      <p className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
        <ShieldCheck size={13} aria-hidden="true" />
        {zh ? '适配平台版本范围' : 'Supported platform version range'}
        <span className="font-mono">{compat.range ?? '*'}</span>
      </p>
      <p className="text-xs text-slate-600 mt-1 leading-relaxed">
        {zh
          ? `当前平台版本 ${compat.platformVersion} 在该范围内。`
          : `The current platform version ${compat.platformVersion} is within this range.`}
      </p>
    </div>
  );
}

export default PlatformCompatBadge;
