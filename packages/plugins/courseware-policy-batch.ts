/**
 * 课件策略批量写入（IL0AY5 P3-c / IL0P7A）。
 *
 * 动作刻意收敛为 4 个固定动作，不做「任意字段任意值」：批量场景下收紧是安全默认，
 * 而「放开 https」会扩大课件 CSP 的 connect-src，必须由调用方显式确认。
 *
 * 写入语义是**全有或全无**：先按 id 一次性读出全部行，任一 id 不存在就整批不写并
 * 抛 409（带 `missing`），避免留下「改了一半」的状态。重复 id 去重，空集或超过
 * 200 条直接 400 —— 管理页单页 50 条，200 只给「先筛选再翻页多选」留余量。
 *
 * 本模块只负责校验与写库，不发事件；事件由命令 handler / 路由统一发布。
 */

export const COURSEWARE_POLICY_BATCH_LIMIT = 200;

export const COURSEWARE_POLICY_BATCH_ACTIONS = ['auto-submit-off', 'network-self', 'tighten', 'network-https'] as const;

export type CoursewarePolicyBatchAction = (typeof COURSEWARE_POLICY_BATCH_ACTIONS)[number];

export type CoursewareAutoSubmitPolicy = 'on' | 'off';
export type CoursewareNetworkPolicy = 'self' | 'https';

export interface CoursewarePolicySnapshot {
  autoSubmit: CoursewareAutoSubmitPolicy;
  network: CoursewareNetworkPolicy;
}

export interface CoursewarePolicyPatch {
  autoSubmit?: CoursewareAutoSubmitPolicy;
  network?: CoursewareNetworkPolicy;
}

export interface CoursewarePolicyChange {
  id: string;
  name: string;
  before: CoursewarePolicySnapshot;
  after: CoursewarePolicySnapshot;
}

export interface CoursewarePolicyBatchResult {
  /** 去重后的请求 id，顺序与调用方一致。 */
  ids: string[];
  /** 全部命中行（含未变化行）的 before/after，便于调用方做提示与审计。 */
  changes: CoursewarePolicyChange[];
  /** 真实发生变化的 id。 */
  updatedIds: string[];
  /** 已是目标值、无需写入的 id。 */
  unchangedIds: string[];
}

interface PolicyBatchDb {
  prepare(sql: string): {
    all(...params: unknown[]): unknown[];
    get(...params: unknown[]): unknown;
    run(...params: unknown[]): unknown;
  };
}

interface PolicyRow {
  id: string;
  name: string;
  auto_submit_policy: string | null;
  network_policy: string | null;
}

type PolicyError = Error & { status: number; code?: string; missing?: string[] };

function policyError(status: number, message: string, code?: string): PolicyError {
  const error = new Error(message) as PolicyError;
  error.status = status;
  if (code) error.code = code;
  return error;
}

function parseAutoSubmit(raw: unknown): CoursewareAutoSubmitPolicy | null {
  const normalized = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return normalized === 'on' || normalized === 'off' ? normalized : null;
}

function parseNetwork(raw: unknown): CoursewareNetworkPolicy | null {
  const normalized = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return normalized === 'self' || normalized === 'https' ? normalized : null;
}

export function isCoursewarePolicyBatchAction(value: unknown): value is CoursewarePolicyBatchAction {
  return typeof value === 'string' && (COURSEWARE_POLICY_BATCH_ACTIONS as readonly string[]).includes(value);
}

/** 去重 + 边界校验；错误消息直接面向调用方，便于前端原样展示。 */
export function normalizeCoursewarePolicyBatchIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    throw policyError(400, 'ids must be an array of courseware ids', 'COURSEWARE_INVALID_BATCH_IDS');
  }
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') {
      throw policyError(400, 'ids must contain strings only', 'COURSEWARE_INVALID_BATCH_IDS');
    }
    const id = item.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  if (ids.length === 0) {
    throw policyError(400, 'ids must contain at least one courseware id', 'COURSEWARE_INVALID_BATCH_IDS');
  }
  if (ids.length > COURSEWARE_POLICY_BATCH_LIMIT) {
    throw policyError(
      400,
      `too many ids: ${ids.length} > ${COURSEWARE_POLICY_BATCH_LIMIT}, please split the batch`,
      'COURSEWARE_INVALID_BATCH_IDS',
    );
  }
  return ids;
}

/** 单条 PATCH 的请求体校验：非法值 400，什么都没给也 400（与既有接口文案一致）。 */
export function normalizeCoursewarePolicyPatch(patch: unknown): CoursewarePolicyPatch {
  const input = (patch && typeof patch === 'object' ? patch : {}) as { autoSubmit?: unknown; network?: unknown };
  const normalized: CoursewarePolicyPatch = {};
  if (input.autoSubmit !== undefined) {
    const value = parseAutoSubmit(input.autoSubmit);
    if (!value) throw policyError(400, 'autoSubmit must be "on" or "off"');
    normalized.autoSubmit = value;
  }
  if (input.network !== undefined) {
    const value = parseNetwork(input.network);
    if (!value) throw policyError(400, 'network must be "self" or "https"');
    normalized.network = value;
  }
  if (normalized.autoSubmit === undefined && normalized.network === undefined) {
    throw policyError(400, 'Nothing to update: provide autoSubmit and/or network');
  }
  return normalized;
}

/** 动作 → 目标策略。只有 `network-https` 需要 `confirmEscalation === true`。 */
export function resolveCoursewarePolicyBatchPatch(
  action: CoursewarePolicyBatchAction,
  confirmEscalation?: unknown,
): CoursewarePolicyPatch {
  switch (action) {
    case 'auto-submit-off':
      return { autoSubmit: 'off' };
    case 'network-self':
      return { network: 'self' };
    case 'tighten':
      return { autoSubmit: 'off', network: 'self' };
    case 'network-https':
      if (confirmEscalation !== true) {
        throw policyError(
          400,
          'network-https requires confirmEscalation: true (courseware CSP will allow external https requests)',
          'COURSEWARE_ESCALATION_CONFIRMATION_REQUIRED',
        );
      }
      return { network: 'https' };
  }
}

/**
 * 按 id 列表批量写入策略。行缺失 → 409 + `missing`，一行都不写。
 * 未触碰的字段保持库中原值。
 */
export function updateCoursewarePolicies(
  db: PolicyBatchDb,
  rawIds: unknown,
  patch: CoursewarePolicyPatch,
): CoursewarePolicyBatchResult {
  const ids = normalizeCoursewarePolicyBatchIds(rawIds);
  if (patch.autoSubmit === undefined && patch.network === undefined) {
    throw policyError(400, 'Nothing to update: provide autoSubmit and/or network');
  }

  const placeholders = ids.map(() => '?').join(',');
  const rows = db
    .prepare(`SELECT id, name, auto_submit_policy, network_policy FROM courseware WHERE id IN (${placeholders})`)
    .all(...ids) as PolicyRow[];

  const byId = new Map(rows.map((row) => [row.id, row]));
  const missing = ids.filter((id) => !byId.has(id));
  if (missing.length > 0) {
    const error = policyError(
      409,
      `${missing.length} courseware id(s) no longer exist: ${missing.join(', ')}`,
      'COURSEWARE_BATCH_MISSING_IDS',
    );
    error.missing = missing;
    throw error;
  }

  const changes: CoursewarePolicyChange[] = [];
  const updatedIds: string[] = [];
  const unchangedIds: string[] = [];
  // 目标值相同的行归到同一组，最终每条 UPDATE 只写一次（动作固定时最多两组）。
  const targets = new Map<string, { autoSubmit: string; network: string; ids: string[] }>();

  for (const id of ids) {
    const row = byId.get(id)!;
    const before: CoursewarePolicySnapshot = {
      autoSubmit: parseAutoSubmit(row.auto_submit_policy) ?? 'off',
      network: parseNetwork(row.network_policy) ?? 'self',
    };
    const after: CoursewarePolicySnapshot = {
      autoSubmit: patch.autoSubmit ?? before.autoSubmit,
      network: patch.network ?? before.network,
    };
    changes.push({ id, name: row.name, before, after });
    if (before.autoSubmit === after.autoSubmit && before.network === after.network) {
      unchangedIds.push(id);
      continue;
    }
    updatedIds.push(id);
    const key = `${after.autoSubmit}\u0000${after.network}`;
    const bucket = targets.get(key);
    if (bucket) bucket.ids.push(id);
    else targets.set(key, { autoSubmit: after.autoSubmit, network: after.network, ids: [id] });
  }

  for (const target of targets.values()) {
    db.prepare(
      `UPDATE courseware SET auto_submit_policy = ?, network_policy = ? WHERE id IN (${target.ids
        .map(() => '?')
        .join(',')})`,
    ).run(target.autoSubmit, target.network, ...target.ids);
  }

  return { ids, changes, updatedIds, unchangedIds };
}

/** 批量命令入口：动作 + 显式升级确认 → 目标策略 → 写入。 */
export function applyCoursewarePolicyBatch(db: PolicyBatchDb, input: unknown): CoursewarePolicyBatchResult {
  const payload = (input && typeof input === 'object' ? input : {}) as {
    ids?: unknown;
    action?: unknown;
    confirmEscalation?: unknown;
  };
  if (!isCoursewarePolicyBatchAction(payload.action)) {
    throw policyError(
      400,
      `action must be one of: ${COURSEWARE_POLICY_BATCH_ACTIONS.join(', ')}`,
      'COURSEWARE_INVALID_BATCH_ACTION',
    );
  }
  const patch = resolveCoursewarePolicyBatchPatch(payload.action, payload.confirmEscalation);
  return updateCoursewarePolicies(db, payload.ids, patch);
}
