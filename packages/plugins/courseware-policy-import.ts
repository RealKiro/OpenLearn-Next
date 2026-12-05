/**
 * courseware-policy-import.ts — 导入期课件策略（Issue IL0P8S）。
 *
 * 教师在导入互动课件时设置策略，选择结果随课件创建立即生效（方案 A：
 * 上传者本人设置、管理员事后可改）。策略的**语义**与系统设置「课件策略」完全一致：
 * - 自动提交：默认 off（课件 HTML 的显式声明优先于开关）；
 * - 网络范围：默认 self（课件文档 connect-src 不含外网），改成 https 才放行外网。
 *
 * 值域与写库**复用** IL0P7A（PR !140）引入的共享实现，不新增第二套值域或写路径：
 * - `normalizeCoursewarePolicyPatch` 负责值域校验（非法值 400）；
 * - `updateCoursewarePolicies` 负责写库（全有或全无）。
 *
 * 本模块只负责「导入期」特有的两件事：
 * 1. 放开 https 属于「放开」动作，必须由调用方显式确认（confirmEscalation），
 *    与批量接口同口径 —— 不能只靠前端弹窗就放大课件 CSP 的放行面；
 * 2. 旧库缺策略列时降级为默认策略，而不是让整个导入失败
 *    （与 server/services/courseware-policy.ts 的降级口径一致）。
 */
import { normalizeCoursewarePolicyPatch, updateCoursewarePolicies } from './courseware-policy-batch.js';

export type CoursewareAutoSubmitPolicy = 'on' | 'off';
export type CoursewareNetworkPolicy = 'self' | 'https';

export interface CoursewareImportPolicyPatch {
  autoSubmit?: CoursewareAutoSubmitPolicy;
  network?: CoursewareNetworkPolicy;
}

/** 放开 https 未显式确认时的机器可读错误码（与批量接口同一口径）。 */
export const COURSEWARE_ESCALATION_CONFIRMATION_REQUIRED = 'COURSEWARE_ESCALATION_CONFIRMATION_REQUIRED';

/** 策略入参不是对象时的错误码。 */
export const COURSEWARE_INVALID_POLICY = 'COURSEWARE_INVALID_POLICY';

interface PolicyDb {
  prepare(sql: string): {
    run(...params: unknown[]): unknown;
    get(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
  };
}

interface ImportPolicyDb extends PolicyDb {
  transaction<T extends (...args: unknown[]) => unknown>(fn: T): () => void;
}

type PolicyError = Error & { status: number; code?: string };

function policyError(status: number, message: string, code?: string): PolicyError {
  const error = new Error(message) as PolicyError;
  error.status = status;
  if (code) error.code = code;
  return error;
}

/**
 * 解析导入期策略入参。
 * - 未传（undefined / null）→ 返回 null：课件按系统默认值落地（off + self），与今天一致；
 * - 传了 → 走共享值域校验，非法值 400；
 * - network 为 https → 必须同时传 confirmEscalation: true，否则 400。
 */
export function resolveCoursewareImportPolicy(
  policy: unknown,
  confirmEscalation?: unknown,
): CoursewareImportPolicyPatch | null {
  if (policy === undefined || policy === null) return null;
  if (typeof policy !== 'object' || Array.isArray(policy)) {
    throw policyError(400, 'policy must be an object with autoSubmit and/or network', COURSEWARE_INVALID_POLICY);
  }
  const patch = normalizeCoursewarePolicyPatch(policy);
  if (patch.network === 'https' && confirmEscalation !== true) {
    throw policyError(
      400,
      'network "https" requires confirmEscalation: true (courseware CSP will allow external https requests)',
      COURSEWARE_ESCALATION_CONFIRMATION_REQUIRED,
    );
  }
  return patch;
}

/**
 * 旧库可能没有策略列（迁移 086 未跑完的极端场景）：
 * 按 db 实例缓存探测结果，生产库只探测一次。
 */
const policyColumnCache = new WeakMap<object, boolean>();

function hasPolicyColumns(db: PolicyDb): boolean {
  const key = db as unknown as object;
  const cached = policyColumnCache.get(key);
  if (cached !== undefined) return cached;
  let exists: boolean;
  try {
    const rows = db.prepare('PRAGMA table_info(courseware)').all() as Array<{ name?: string }>;
    const names = new Set(rows.map((row) => row?.name));
    exists = names.has('auto_submit_policy') && names.has('network_policy');
  } catch {
    // 探测失败按「没有策略列」处理：宁可沿用默认策略，也不要让导入整体失败
    exists = false;
  }
  policyColumnCache.set(key, exists);
  return exists;
}

/**
 * 把策略写进已建好的课件行。返回是否真的写入（旧库缺列时为 false，课件沿用默认策略）。
 */
export function applyCoursewareImportPolicy(
  db: PolicyDb,
  coursewareId: string,
  patch: CoursewareImportPolicyPatch | null,
): boolean {
  if (!patch) return false;
  if (!hasPolicyColumns(db)) {
    console.warn('[courseware-policy-import] 旧库缺少 auto_submit_policy / network_policy 列，本次导入沿用默认策略');
    return false;
  }
  updateCoursewarePolicies(db, [coursewareId], patch);
  return true;
}

/**
 * 建行 + 落策略在**同一个事务**里完成：课件一出现就带着策略，
 * 不会留下「课件已建、策略未设」的中间态。
 *
 * @param insert 建行动作（由调用方提供，保证与既有 INSERT 逻辑完全一致）
 */
export function insertCoursewareWithImportPolicy(
  db: ImportPolicyDb,
  coursewareId: string,
  patch: CoursewareImportPolicyPatch | null,
  insert: () => void,
): void {
  const run = db.transaction(() => {
    insert();
    applyCoursewareImportPolicy(db, coursewareId, patch);
  });
  run();
}
