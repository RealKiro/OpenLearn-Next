/**
 * 插件声明的平台版本适配范围（Issue IL0HAI）。
 *
 * ## 为什么判定放在服务端
 *
 * `semver.satisfies` 的判定只有**一份**实现：`packages/core/plugin-host/platform-compat.ts`。
 * 浏览器端若再实现一遍，就会出现两套语义不一致的判定（还会把 semver 打进
 * 前端包）。服务端算好结论下发，前端只按 `reason` 本地化文案。
 *
 * ## compatible 为什么是三态
 *
 * `null` 表示「插件没声明适配范围」—— 这**不等于兼容**，只是无法判定。
 * 把它和 `true` 混为一谈会让「未声明」看起来像「已验证兼容」，
 * 那正是本 Issue 要消除的歧义。
 */
export type PlatformCompatReason =
  /** 插件未声明 engines.openlearn —— 不做判定（不等于兼容）。 */
  | 'undeclared'
  /** 声明了，但当前平台版本不在区间内。 */
  | 'incompatible'
  /** 声明的值不是合法 semver 区间 —— fail-closed。 */
  | 'invalid-range'
  /** 平台版本本身解析不出来 —— fail-closed。 */
  | 'invalid-platform-version';

export interface PlatformCompat {
  /** 插件是否声明了 engines.openlearn。 */
  declared: boolean;
  /** 声明的区间原文；未声明时为 null。 */
  range: string | null;
  /** 判定时的平台版本。 */
  platformVersion: string;
  /** true = 兼容；false = 不兼容；null = 未声明（不等于兼容）。 */
  compatible: boolean | null;
  /** 原因码。前端按此本地化，不解析 message 文本。 */
  reason?: PlatformCompatReason;
  /** 服务端给出的说明，仅用于调试与 title 提示。 */
  message?: string;
}
