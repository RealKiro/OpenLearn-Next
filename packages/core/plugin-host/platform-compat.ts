/**
 * platform-compat.ts — 插件声明的平台版本适配范围判定（Issue IL0HAI）。
 *
 * ## 为什么要有这个模块
 *
 * `manifest.engines.openlearn` 早已存在，安装期也会做 `semver.satisfies` 检查，
 * 但这个判定此前**散落在 5 处**（install.ts ×3、reload.ts、scripts/cli-doctor.mjs），
 * 各写各的裸 `satisfies`，语义还不完全一致：
 *
 *   · 安装期：抛裸 `Error`，**没有错误码** —— 前端只能靠字符串嗅探才知道是版本不匹配；
 *   · 恢复期：非法 range 视为不兼容（fail-closed），未声明则放行；
 *   · **启用期与热重载：完全不查** —— 平台升级后已装插件仍能被启用，运行时才炸；
 *     重启后又被恢复逻辑打成 ERROR，前后不一致，正是 Issue 说的「难以排查」。
 *
 * 本模块把判定收敛到**单一真相源**，并把结论表达为可序列化的四态 verdict
 * （兼容 / 未声明 / 超范围 / 声明非法），供内核拦截与前端展示共用。
 *
 * ## 判定语义
 *
 * · `undeclared` —— 插件没声明 `engines.openlearn`。**不拦截**（兼容存量第三方包），
 *   但前端会显示中性提示。注意 `compatible` 此时是 `null`，**不等于兼容**。
 * · `incompatible` —— 声明了，但当前平台版本不在区间内 → 拦截。
 * · `invalid-range` —— 声明的值不是合法 semver 区间 → fail-closed，按不兼容处理。
 * · `invalid-platform-version` —— 平台版本本身解析不出来 → fail-closed。
 *
 * ## 为什么不放在前端算
 *
 * 前端若自行 `satisfies`，就会多出第二份实现（且要往浏览器包里塞 semver）。
 * 本模块的 verdict 由服务端算好下发，前端只按 `reason` 本地化文案。
 */

import semver from 'semver';
import { OPENLEARN_VERSION } from '../version.js';
import { PlatformIncompatibleError } from './errors.js';

/** 平台兼容性判定的四态原因码。前端按此本地化，不解析 message 文本。 */
export type PlatformCompatReason =
  /** 插件未声明 engines.openlearn —— 不做判定（不等于兼容）。 */
  | 'undeclared'
  /** 声明了，但当前平台版本不在区间内。 */
  | 'incompatible'
  /** 声明的值不是合法 semver 区间 —— fail-closed。 */
  | 'invalid-range'
  /** 平台版本本身解析不出来 —— fail-closed。 */
  | 'invalid-platform-version';

export interface PlatformCompatVerdict {
  /** 插件是否声明了 engines.openlearn。 */
  declared: boolean;
  /** 声明的区间原文；未声明时为 null。 */
  range: string | null;
  /** 判定时的平台版本。 */
  platformVersion: string;
  /**
   * 三态：
   *   `true`  —— 明确兼容；
   *   `false` —— 明确不兼容（含声明非法 / 平台版本非法）；
   *   `null`  —— 未声明，**不做判定**（不等于兼容）。
   */
  compatible: boolean | null;
  /** 原因码。 */
  reason?: PlatformCompatReason;
  /** 面向日志与接口消费者的说明；前端应按 reason 本地化，不依赖此文本。 */
  message?: string;
}

/** `engines.openlearn` 的声明解析结果。 */
interface EngineDeclaration {
  /** 是否声明了 engines.openlearn 键。 */
  declared: boolean;
  /** 声明值（已 trim）；非字符串时为 null。 */
  range: string | null;
  /** 声明了但值非法（类型不对 / 空串）—— fail-closed。 */
  invalid: boolean;
}

/**
 * 读取 manifest 里的 `engines.openlearn` 声明。
 *
 * 「没声明」与「声明了但非法」必须区分：前者放行（兼容存量第三方包），
 * 后者 fail-closed（坏配置不能当成通配）。
 */
function readEngineDeclaration(manifest: unknown): EngineDeclaration {
  if (!manifest || typeof manifest !== 'object') {
    return { declared: false, range: null, invalid: false };
  }
  const engines = (manifest as { engines?: unknown }).engines;
  if (!engines || typeof engines !== 'object') {
    return { declared: false, range: null, invalid: false };
  }
  if (!Object.prototype.hasOwnProperty.call(engines, 'openlearn')) {
    return { declared: false, range: null, invalid: false };
  }
  const raw = (engines as { openlearn?: unknown }).openlearn;
  if (raw === undefined || raw === null) {
    return { declared: false, range: null, invalid: false };
  }
  if (typeof raw !== 'string') {
    return { declared: true, range: null, invalid: true };
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { declared: true, range: raw, invalid: true };
  }
  return { declared: true, range: trimmed, invalid: false };
}

/**
 * 取出 manifest 声明的适配区间原文（未声明返回 null）。
 *
 * 供只需要区间字符串的调用方使用（如恢复期日志）。
 */
export function extractEngineRange(manifest: unknown): string | null {
  return readEngineDeclaration(manifest).range;
}

/**
 * 判定「当前平台版本」是否落在给定的适配区间内。
 *
 * @param range - 声明的 semver 区间；null / 空串视为未声明
 * @param platformVersion - 参与判定的平台版本，缺省取运行时的 OPENLEARN_VERSION
 */
export function evaluatePlatformCompatibility(
  range: string | null | undefined,
  platformVersion: string = OPENLEARN_VERSION,
): PlatformCompatVerdict {
  const trimmed = typeof range === 'string' ? range.trim() : '';
  if (trimmed.length === 0) {
    return {
      declared: false,
      range: null,
      platformVersion,
      compatible: null,
      reason: 'undeclared',
      message: '插件未声明适配的平台版本范围，无法校验与当前平台的兼容性',
    };
  }

  // semver.valid 先做规范化（容忍 'v0.8.1' 这类前缀）；解析不出来才退回 coerce。
  const current = semver.valid(platformVersion) ?? semver.coerce(platformVersion)?.version ?? null;
  if (!current) {
    return {
      declared: true,
      range: trimmed,
      platformVersion,
      compatible: false,
      reason: 'invalid-platform-version',
      message: `无法解析当前平台版本 "${platformVersion}"，按不兼容处理`,
    };
  }

  if (semver.validRange(trimmed) === null) {
    return {
      declared: true,
      range: trimmed,
      platformVersion: current,
      compatible: false,
      reason: 'invalid-range',
      message: `插件声明的 engines.openlearn 区间 "${trimmed}" 不是合法的 semver 区间，按不兼容处理`,
    };
  }

  const satisfied = semver.satisfies(current, trimmed);
  return {
    declared: true,
    range: trimmed,
    platformVersion: current,
    compatible: satisfied,
    ...(satisfied ? {} : { reason: 'incompatible' as const }),
    message: satisfied
      ? `当前平台版本 (${current}) 满足插件声明的适配范围 (${trimmed})`
      : `当前平台版本 (${current}) 不在插件声明的适配范围 (${trimmed}) 内`,
  };
}

/**
 * 判定 manifest 声明的平台适配范围与当前平台的兼容性。
 *
 * 与 {@link evaluatePlatformCompatibility} 的差别：后者吃区间字符串，
 * 本函数吃整个 manifest（含「未声明」与「声明非法」的区分）。
 */
export function evaluateManifestPlatformCompatibility(
  manifest: unknown,
  platformVersion: string = OPENLEARN_VERSION,
): PlatformCompatVerdict {
  const declaration = readEngineDeclaration(manifest);
  if (declaration.declared && declaration.invalid) {
    return {
      declared: true,
      range: declaration.range,
      platformVersion,
      compatible: false,
      reason: 'invalid-range',
      message: `插件声明的 engines.openlearn 区间 "${declaration.range ?? ''}" 不是合法的 semver 区间，按不兼容处理`,
    };
  }
  return evaluatePlatformCompatibility(declaration.declared ? declaration.range : null, platformVersion);
}

/**
 * 断言 manifest 声明的平台适配范围与当前平台兼容；不兼容则抛
 * {@link PlatformIncompatibleError}。
 *
 * 未声明（undeclared）**不抛** —— 保持「存量第三方包仍可安装/启用」的既有行为。
 */
export function assertPlatformCompatibility(
  manifest: unknown,
  pluginId: string,
  platformVersion: string = OPENLEARN_VERSION,
): PlatformCompatVerdict {
  const verdict = evaluateManifestPlatformCompatibility(manifest, platformVersion);
  if (verdict.compatible === false) {
    throw new PlatformIncompatibleError(
      pluginId,
      verdict.range ?? '',
      verdict.platformVersion,
      verdict.reason === 'invalid-platform-version'
        ? 'invalid-platform-version'
        : verdict.reason === 'invalid-range'
          ? 'invalid-range'
          : 'incompatible',
    );
  }
  return verdict;
}
