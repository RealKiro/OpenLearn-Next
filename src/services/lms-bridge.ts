import { useEffect } from 'react';
import { v7 as uuidv7 } from 'uuid';
import { frontendEventBus } from './event-bus';
import type { SessionType } from '../types/app';

export interface LmsMessagePayload {
  attempt_id?: string;
  uuid?: string;
  type?: string;
  payload?: any;
  score?: number;
  grade?: number;
  result?: any;
  points?: number;
  comment?: string;
  feedback?: string;
  note?: string;
  completion?: number;
  [key: string]: any;
}

/**
 * attempt 认领缓存：原始 attemptId → 认领后的 attemptId。
 * 同一页面会话内只需认领一次，避免每条消息都多打一次请求。
 */
const adoptedAttemptIds = new Map<string, string>();
const pendingAdoptions = new Map<string, Promise<string>>();

/**
 * 归属认领。
 *
 * 背景：课件 iframe 以 `credentialless` + `sandbox`（无 allow-same-origin）加载，
 * 访问 `/runtime/:uuid/` 时**不携带会话 cookie**，服务端 `injectLmsSdk` 只能识别为匿名，
 * 从而建出一条 `student_id='guest'` 的共享 attempt（同一课件的所有匿名访问者复用同一条）。
 * 后果：所有学生共用一个 attempt，真实学生提交时因归属不符被 403 丢弃。
 *
 * 修复：由持有会话 cookie 的父窗口（本模块）在转发上报前先请求服务端把该 attempt
 * 认领到当前登录学生名下；若该 attempt 已归属其他学生，服务端会为当前学生新建/复用
 * 他自己的 attempt 并返回其 id。
 *
 * 优化：增加并发 Promise 锁闭，防止多条消息并发时重复发送认领请求。
 */
async function adoptAttempt(attemptId: string): Promise<string> {
  const cached = adoptedAttemptIds.get(attemptId);
  if (cached) return cached;
  const inFlight = pendingAdoptions.get(attemptId);
  if (inFlight) return inFlight;

  const promise = (async () => {
    try {
      const res = await fetch(`/api/courseware/attempts/${encodeURIComponent(attemptId)}/adopt`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      if (!res.ok) {
        if (res.status !== 401) {
          console.warn(`[LMS Bridge] Attempt adopt failed: HTTP ${res.status}`);
        }
        return attemptId;
      }
      const json = (await res.json()) as { attemptId?: string };
      if (typeof json?.attemptId === 'string' && json.attemptId) {
        adoptedAttemptIds.set(attemptId, json.attemptId);
        return json.attemptId;
      }
      return attemptId;
    } catch (e) {
      console.warn('[LMS Bridge] Attempt adopt request failed:', e);
      return attemptId;
    } finally {
      pendingAdoptions.delete(attemptId);
    }
  })();

  pendingAdoptions.set(attemptId, promise);
  return promise;
}

const managedIframes = new Set<HTMLIFrameElement>();

// ── 协议 v2：iframe 握手状态、下行指令回执与调试日志 ──────────────────────
/** processLmsMessage 的处理结果，供宿主回执与调试面板消费。 */
export interface LmsProcessResult {
  handled: boolean;
  action?: 'ready' | 'hostAck' | 'submit' | 'progress' | 'finish' | 'log' | 'config' | 'getProgress';
  ok: boolean;
  status?: number;
  attemptId?: string;
  error?: string;
  duplicate?: boolean;
}

export interface HostCommandResult {
  ok: boolean;
  error?: string;
  handled?: number;
}

interface PendingHostCommand {
  message: Record<string, unknown>;
  resolve: (result: HostCommandResult) => void;
  timer: ReturnType<typeof setTimeout>;
  sent: boolean;
}

interface ManagedIframeState {
  ready: boolean;
  loaded: boolean;
  protocolVersion?: number;
  capabilities: Set<string>;
  pendingCommands: Map<string, PendingHostCommand>;
  legacyTimer: ReturnType<typeof setTimeout> | null;
  lastContextSignature: string;
  /** legacy_fallback 每 iframe 只上报一次（诊断计数口径） */
  legacyReported: boolean;
}

const managedIframeStates = new Map<HTMLIFrameElement, ManagedIframeState>();

// ── 桥接诊断上报（服务端白名单见 server/services/courseware-bridge-events.ts）──
type BridgeEventType =
  'legacy_fallback' | 'submit_failed' | 'ack_timeout' | 'host_command_timeout' | 'idempotency_conflict';

interface BridgeEventExtra {
  coursewareId?: string;
  attemptId?: string;
  errorCode?: string;
  detail?: Record<string, unknown> | null;
}

const BRIDGE_EVENT_TYPES = new Set<string>([
  'legacy_fallback',
  'submit_failed',
  'ack_timeout',
  'host_command_timeout',
  'idempotency_conflict',
]);

/** 只上报事件名与最小诊断信息；失败静默，绝不影响课件主链路。 */
function reportBridgeEvent(eventType: BridgeEventType, extra: BridgeEventExtra = {}): void {
  try {
    void fetch('/api/courseware/bridge-events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventType,
        coursewareId: extra.coursewareId || '',
        attemptId: extra.attemptId || '',
        errorCode: extra.errorCode || '',
        detail: extra.detail ?? null,
      }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    /* 诊断上报失败不影响主链路 */
  }
}

function iframeCoursewareId(iframe: HTMLIFrameElement | null | undefined): string {
  try {
    return iframe?.dataset?.coursewareUuid || '';
  } catch {
    return '';
  }
}

/** 课件未回 LMS_READY 时，等待该时长后按旧协议直接下发指令。 */
const LEGACY_READY_GRACE_MS = 800;
/** 下行指令等待 LMS_HOST_ACK 的超时。 */
const HOST_COMMAND_TIMEOUT_MS = 5000;

function getIframeState(iframe: HTMLIFrameElement): ManagedIframeState {
  let state = managedIframeStates.get(iframe);
  if (!state) {
    state = {
      ready: false,
      loaded: false,
      capabilities: new Set<string>(),
      pendingCommands: new Map<string, PendingHostCommand>(),
      legacyTimer: null,
      lastContextSignature: '',
      legacyReported: false,
    };
    managedIframeStates.set(iframe, state);
  }
  return state;
}

function settleAllPending(state: ManagedIframeState, result: HostCommandResult): void {
  for (const pending of state.pendingCommands.values()) {
    clearTimeout(pending.timer);
    pending.resolve(result);
  }
  state.pendingCommands.clear();
}

/**
 * 注册受管辖课件/小部件 iframe，提供 O(1) 跨窗口来源快速比对
 */
export function registerManagedIframe(iframe: HTMLIFrameElement): () => void {
  managedIframes.add(iframe);
  getIframeState(iframe);
  return () => {
    managedIframes.delete(iframe);
    const state = managedIframeStates.get(iframe);
    if (state) {
      if (state.legacyTimer) clearTimeout(state.legacyTimer);
      settleAllPending(state, { ok: false, error: 'iframe-unmounted' });
      managedIframeStates.delete(iframe);
    }
  };
}

/** iframe onLoad 时调用：旧课件不会发 LMS_READY，宽限期后按旧协议直接下发。 */
export function markManagedIframeLoaded(iframe: HTMLIFrameElement): void {
  const state = getIframeState(iframe);
  state.loaded = true;
  if (state.ready || state.legacyTimer) return;
  state.legacyTimer = setTimeout(() => {
    state.legacyTimer = null;
    if (state.ready) return;
    if (!state.legacyReported) {
      state.legacyReported = true;
      reportBridgeEvent('legacy_fallback', {
        coursewareId: iframeCoursewareId(iframe),
        errorCode: 'no_ready',
      });
    }
    for (const requestId of state.pendingCommands.keys()) {
      postPendingCommand(iframe, state, requestId);
    }
    replayCoursewareContext(iframe);
  }, LEGACY_READY_GRACE_MS);
}

/** 每条排队指令最多下发一次，避免「旧协议放行 + LMS_READY 冲刷」造成重复指令。 */
function postPendingCommand(iframe: HTMLIFrameElement, state: ManagedIframeState, requestId: string): void {
  const pending = state.pendingCommands.get(requestId);
  if (!pending || pending.sent) return;
  pending.sent = true;
  postToManagedIframe(iframe, pending.message);
}

function markIframeReady(iframe: HTMLIFrameElement, data: Record<string, unknown>): void {
  const state = getIframeState(iframe);
  state.ready = true;
  state.loaded = true;
  if (typeof data.protocolVersion === 'number') state.protocolVersion = data.protocolVersion;
  if (Array.isArray(data.capabilities)) {
    state.capabilities = new Set(
      data.capabilities
        .slice(0, 32)
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.slice(0, 64)),
    );
  }
  if (state.legacyTimer) {
    clearTimeout(state.legacyTimer);
    state.legacyTimer = null;
  }
  for (const requestId of state.pendingCommands.keys()) {
    postPendingCommand(iframe, state, requestId);
  }
  replayCoursewareContext(iframe);
  pushBridgeDebug('in', 'LMS_READY', {
    protocolVersion: state.protocolVersion,
    capabilities: Array.from(state.capabilities),
  });
}

function settleHostCommand(iframe: HTMLIFrameElement, data: Record<string, unknown>): void {
  const state = managedIframeStates.get(iframe);
  if (!state) return;
  const requestId = typeof data.requestId === 'string' ? data.requestId : '';
  if (!requestId) return;
  const pending = state.pendingCommands.get(requestId);
  if (!pending) return;
  clearTimeout(pending.timer);
  state.pendingCommands.delete(requestId);
  pending.resolve({
    ok: data.ok !== false,
    handled: typeof data.handled === 'number' ? data.handled : undefined,
  });
}

/** 读取 iframe 已握手的能力（未握手时返回空集合）。 */
export function getManagedIframeCapabilities(iframe: HTMLIFrameElement): string[] {
  return Array.from(managedIframeStates.get(iframe)?.capabilities ?? []);
}

export function clearManagedIframes(): void {
  for (const state of managedIframeStates.values()) {
    if (state.legacyTimer) clearTimeout(state.legacyTimer);
    settleAllPending(state, { ok: false, error: 'cleared' });
  }
  managedIframeStates.clear();
  managedIframes.clear();
  lastCoursewareContextSignature = '';
  lastCoursewareContext = null;
}

// ── 桥接调试日志（开发/排障用，默认静默，保留最近 200 条） ──────────────
export interface BridgeDebugEntry {
  timestamp: number;
  direction: 'in' | 'out';
  type: string;
  detail: unknown;
}

const BRIDGE_DEBUG_LIMIT = 200;
const bridgeDebugLog: BridgeDebugEntry[] = [];

export function isBridgeDebugEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if ((window as unknown as { __OPENLEARN_BRIDGE_DEBUG__?: boolean }).__OPENLEARN_BRIDGE_DEBUG__) return true;
    return window.localStorage?.getItem('openlearn_bridge_debug') === '1';
  } catch {
    return false;
  }
}

function pushBridgeDebug(direction: 'in' | 'out', type: string, detail: unknown): void {
  bridgeDebugLog.push({ timestamp: Date.now(), direction, type, detail });
  if (bridgeDebugLog.length > BRIDGE_DEBUG_LIMIT) bridgeDebugLog.shift();
  if (isBridgeDebugEnabled()) {
    try {
      console.debug(`[LMS Bridge ${direction === 'in' ? '←' : '→'}] ${type}`, detail);
    } catch {
      // ignore
    }
  }
}

/** 返回最近的桥接消息环形缓冲（克隆，避免调用方改写内部状态）。 */
export function getBridgeDebugLog(limit = BRIDGE_DEBUG_LIMIT): BridgeDebugEntry[] {
  return bridgeDebugLog.slice(-Math.max(1, limit));
}

export function getManagedIframesCount(): number {
  return managedIframes.size;
}

function findManagedIframeByWindow(source: MessageEventSource | null): HTMLIFrameElement | null {
  if (!source) return null;
  // 1. O(1) 优先检查已注册活跃 iframe
  for (const iframe of managedIframes) {
    if (iframe.contentWindow === source) return iframe;
  }
  // 2. DOM 兜底查找（兼容动态插入或未显式注记的 iframe）
  if (typeof document !== 'undefined') {
    try {
      const managed = Array.from(document.querySelectorAll<HTMLIFrameElement>('iframe[data-lms-bridge]'));
      return managed.find((f) => f.contentWindow === source) || null;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * 受管辖课件 iframe 判定：仅 `data-lms-bridge` 标记的 iframe（平台渲染课件/资源的宿主：
 * InteractiveCoursewareViewer / HtmlAppletFrame / SystemResourceLibraryModal）可与 LMS Bridge 通信。
 *
 * Why: 沙箱课件运行在不透明 origin（event.origin === 'null'）中，origin 白名单不可行；
 * 以「source → 受管辖 iframe」绑定为准，防止页面中其他 iframe（LTI 外链、插件 blob、
 * 未经平台注入 SDK 的第三方内容）伪造 LMS_SUBMIT 提交分数或窃取进度响应。
 */
function isFromManagedIframe(source: MessageEventSource | null): boolean {
  if (typeof document === 'undefined' || !source) return false;
  return findManagedIframeByWindow(source) !== null;
}

/**
 * JSON 序列化尺寸估算。
 *
 * Why: `v.length` 严重低估字符串在 `JSON.stringify` 中的真实成本 —— 换行、Tab、引号、
 * 反斜杠与其余控制字符都会额外膨胀 1-5 倍（换行输出 2 字符，NUL 输出 6 字符）。据此，
 * 约 400KB 的转义密集载荷序列化后超过 1MB，却仍能通过 512KB 闸门。
 *
 * 这里不做全量 `JSON.stringify`：改为一次无分配的字符扫描计算真实序列化长度
 * （孤立代理计 5 字符，合法代理对按 2 个码元计），复杂度 O(n) 且不产生大字符串。
 * 超出估算能力（过深嵌套 / 非普通对象 / 访问器抛错）时回退全量序列化，保证不漏判；
 * 循环引用无法序列化，沿用历史行为（不拦截）。
 */

/** 单个字符串序列化后的长度（含包裹引号） */
function estimateStringSize(s: string): number {
  const len = s.length;
  let size = len + 2;
  for (let i = 0; i < len; i++) {
    const code = s.charCodeAt(i);
    if (code === 0x22 || code === 0x5c) {
      // 双引号 / 反斜杠：序列化后变为 2 字符
      size += 1;
    } else if (code < 0x20) {
      // 退格 / Tab / 换行 / 换页 / 回车 输出 2 字符（+1），其余控制字符输出 6 字符（+5）
      size += code === 0x08 || code === 0x09 || code === 0x0a || code === 0x0c || code === 0x0d ? 1 : 5;
    } else if (code >= 0xd800 && code <= 0xdfff) {
      // 代理码元：合法代理对（Emoji）原样输出，其两个码元已计入 len
      const next = i + 1 < len ? s.charCodeAt(i + 1) : 0;
      if (code <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
        i++;
      } else {
        size += 5; // 孤立代理会被转义为 6 字符
      }
    }
  }
  return size;
}

/** 估算终止标记：无法廉价估算，调用方需回退全量序列化 */
const SIZE_UNKNOWN = -1;
/** 估算终止标记：累计长度已确定超过 limit */
const SIZE_OVER = -2;

/** 估算深度上限：超过则回退全量序列化，避免在极端深层结构上做无意义遍历 */
const MAX_ESTIMATE_DEPTH = 4;

interface EstimateState {
  /** 遍历过程中累计的序列化长度，用于超限及早短路 */
  total: number;
  limit: number;
}

function isPlainObjectOrArray(value: object): boolean {
  if (Array.isArray(value)) return true;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false; // Date / Map / 类实例可能带 toJSON
  return typeof (value as { toJSON?: unknown }).toJSON !== 'function';
}

/**
 * 估算 `JSON.stringify(value)` 的长度并把「本层自有」的长度累加到 state.total。
 * 注意：子树的累加由子树自己完成，父层只累加逗号、键名等本层增量，否则会重复计数。
 * 返回 SIZE_UNKNOWN / SIZE_OVER 表示提前终止；否则返回本次子树的长度。
 */
function walkJsonSize(value: unknown, depth: number, state: EstimateState): number {
  if (value === null) return 4; // "null"
  const type = typeof value;
  if (type === 'boolean') return value === true ? 4 : 5;
  if (type === 'number') {
    const n = value as number;
    return Number.isFinite(n) ? String(n).length : 4; // 非有限数序列化为 "null"
  }
  if (type === 'string') return estimateStringSize(value as string);
  // function / undefined / symbol 被 JSON.stringify 丢弃
  if (typeof value !== 'object') return 0;
  if (depth >= MAX_ESTIMATE_DEPTH || !isPlainObjectOrArray(value)) return SIZE_UNKNOWN;

  let size = 2; // [ ] 或 { }
  let first = true;
  /** 累加本层自有增量；返回 true 表示累计已确定超过 limit */
  const addOwn = (delta: number): boolean => {
    size += delta;
    state.total += delta;
    return state.total > state.limit;
  };
  /** 子树结果并入本层（子树已自行累加过 state.total） */
  const takeSub = (sub: number): number | null => {
    size += sub;
    return state.total > state.limit ? SIZE_OVER : null;
  };

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      if (!first && addOwn(1)) return SIZE_OVER; // 元素间逗号
      first = false;

      const item = value[i];
      if (item === undefined || typeof item === 'function' || typeof item === 'symbol') {
        if (addOwn(4)) return SIZE_OVER; // 数组中的 undefined / 函数 / 符号序列化为 null
        continue;
      }
      const sub = walkJsonSize(item, depth + 1, state);
      if (sub < 0) return sub; // 传播 SIZE_UNKNOWN / SIZE_OVER 终止标记
      const over = takeSub(sub);
      if (over !== null) return over;
    }
    return size;
  }

  for (const key of Object.keys(value as Record<string, unknown>)) {
    let v: unknown;
    try {
      v = (value as Record<string, unknown>)[key];
    } catch {
      return SIZE_UNKNOWN; // 抛错的 getter
    }
    if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue; // 该键被丢弃

    if (!first && addOwn(1)) return SIZE_OVER; // 属性间逗号
    first = false;
    if (addOwn(estimateStringSize(key) + 1)) return SIZE_OVER; // "key":

    const sub = walkJsonSize(v, depth + 1, state);
    if (sub < 0) return sub; // 传播 SIZE_UNKNOWN / SIZE_OVER 终止标记
    const over = takeSub(sub);
    if (over !== null) return over;
  }
  return size;
}

/**
 * 跨窗口消息体的尺寸闸门：按真实序列化长度估算（而非 `v.length`），
 * 超过 limit（默认 512KB）返回 true。
 */
export function isPayloadOversized(data: unknown, limit = 512 * 1024): boolean {
  if (!data) return false;
  if (typeof data === 'number' || typeof data === 'boolean') return false;
  if (typeof data === 'string') return estimateStringSize(data) > limit;

  const state: EstimateState = { total: 0, limit };
  const estimated = walkJsonSize(data, 0, state);

  if (estimated === SIZE_OVER) return true;
  if (estimated === SIZE_UNKNOWN) {
    // 罕见路径：深层嵌套 / 非普通对象 —— 退回全量序列化以保证不漏判
    try {
      return JSON.stringify(data).length > limit;
    } catch {
      return false;
    }
  }
  return estimated > limit;
}

/** 已处理消息的结果缓存：同一条 messageId 的重发直接返回原结果，避免重复落库。 */
const seenMessageResults = new Map<string, LmsProcessResult>();
const MAX_SEEN_MESSAGE_RESULTS = 500;

function rememberMessageResult(key: string, result: LmsProcessResult): void {
  if (!key) return;
  if (seenMessageResults.size >= MAX_SEEN_MESSAGE_RESULTS) {
    const oldest = seenMessageResults.keys().next();
    if (!oldest.done) seenMessageResults.delete(oldest.value);
  }
  seenMessageResults.set(key, result);
}

/** 网络错误 / 5xx 重试；4xx 属于确定性失败，立即返回，避免无效重试放大日志与负载。 */
async function requestWithRetry(url: string, init: RequestInit, attempts = 3): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const res = await fetch(url, init);
      if (res.ok || res.status < 500) return res;
      lastError = new Error(`HTTP ${res.status}`);
    } catch (error) {
      lastError = error;
    }
    if (attempt < attempts - 1) {
      await new Promise((resolve) => setTimeout(resolve, 200 * Math.pow(2, attempt)));
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Request failed');
}

async function readResponseError(res: Response): Promise<string> {
  try {
    return (await res.text()).slice(0, 300);
  } catch {
    return '';
  }
}

/**
 * Validates and processes incoming LMS messages from sandboxed courseware iframes.
 *
 * 返回值供 `useLmsBridge` 回 `LMS_ACK`；纯副作用调用方（测试）可忽略。
 */
export async function processLmsMessage(event: MessageEvent): Promise<LmsProcessResult> {
  const data = event.data;
  if (!data || typeof data !== 'object') return { handled: false, ok: false };

  // 协议特征快速预检：仅对 LMS 消息格式（包含 type 且以 LMS_ 开头，或是内置关键字段）继续解析
  // 避免 Vite HMR / 第三方插件高频跨窗口通信时无差别触发 JSON.stringify 带来 CPU 与 GC 抖动
  const type = typeof data.type === 'string' ? data.type : '';
  const sourceIframe = typeof window !== 'undefined' ? findManagedIframeByWindow(event.source) : null;

  // ── 握手与下行指令回执：必须先于 attempt 认领处理 ──
  if (type === 'LMS_READY') {
    if (!sourceIframe) return { handled: false, ok: false };
    markIframeReady(sourceIframe, data as Record<string, unknown>);
    return { handled: true, ok: true, action: 'ready' };
  }
  if (type === 'LMS_HOST_ACK') {
    if (!sourceIframe) return { handled: false, ok: false };
    settleHostCommand(sourceIframe, data as Record<string, unknown>);
    return { handled: true, ok: true, action: 'hostAck' };
  }

  const isLmsCandidate =
    type.startsWith('LMS_') ||
    type === 'submit' ||
    type === 'finish' ||
    type === 'completed' ||
    type === 'saveProgress' ||
    typeof data.attempt_id === 'string';

  if (!isLmsCandidate) return { handled: false, ok: false };

  // 防御性安全：限制跨窗口消息体最大尺寸（512KB），防御超大 payload 阻塞主线程或造成 OOM
  // 优化：采用快速短路估算，避免每次全量序列化整颗对象树
  if (isPayloadOversized(data, 512 * 1024)) {
    console.warn('[LMS Bridge] Dropped oversized postMessage (>512KB)');
    return { handled: false, ok: false, error: 'payload-too-large' };
  }

  // Security: 仅接受受管辖课件 iframe（data-lms-bridge）或同窗口自身的消息，
  // 丢弃未知外部窗口 / 弹窗 / 未标记 iframe 或 null source 的消息。
  // 沙箱 opaque origin 的消息 origin 为 'null'（授权边界由 source + 沙箱保证）；
  // 若受管辖 iframe 被导航到外部源，则拒绝其 LMS 消息（origin 必须为同源）。
  if (typeof window !== 'undefined') {
    if (!event.source || (event.source !== window && !isFromManagedIframe(event.source))) {
      return { handled: false, ok: false };
    }
    if (event.origin && event.origin !== 'null' && event.origin !== window.location.origin) {
      console.warn('[LMS Bridge Security] Dropping message from unexpected origin:', event.origin);
      return { handled: false, ok: false };
    }
  }

  // 课件侧自检上报（如 ack 超时）：沙箱不能直接调 API，由宿主转发。
  // 走白名单；attempt_id 可缺省（如握手前的 legacy 判定）。
  if (type === 'LMS_BRIDGE_EVENT') {
    const eventType = typeof data.eventType === 'string' ? data.eventType : '';
    if (BRIDGE_EVENT_TYPES.has(eventType)) {
      const iframe = event.source ? findManagedIframeByWindow(event.source) : null;
      reportBridgeEvent(eventType as BridgeEventType, {
        coursewareId: typeof data.uuid === 'string' ? data.uuid : iframeCoursewareId(iframe),
        attemptId: typeof data.attempt_id === 'string' ? data.attempt_id : '',
        errorCode: typeof data.errorCode === 'string' ? data.errorCode : '',
        detail:
          data.detail && typeof data.detail === 'object' && !Array.isArray(data.detail)
            ? (data.detail as Record<string, unknown>)
            : null,
      });
      pushBridgeDebug('in', `LMS_BRIDGE_EVENT:${eventType}`, {});
    }
    return { handled: true, ok: true };
  }

  let attemptId = data.attempt_id;
  const payload = data.payload || data;

  // Try to extract attemptId from sending iframe if same-origin is accessible
  if (!attemptId && event.source) {
    try {
      const iframe = findManagedIframeByWindow(event.source);
      if (iframe && iframe.contentWindow) {
        const iframeWindow = iframe.contentWindow as any;
        if (iframeWindow.__LMS_STUDENT__?.attempt_id) {
          attemptId = iframeWindow.__LMS_STUDENT__.attempt_id;
        }
      }
    } catch {
      // Cross-origin or sandbox security error, ignore
    }
  }

  if (!attemptId || typeof attemptId !== 'string') return { handled: false, ok: false };

  // 归属认领：把 iframe 上报的（可能是 guest 共享的）attempt 认领到当前登录用户名下。
  // 见 adoptAttempt() 注释。失败时退回原始 attemptId，不阻断上报。
  attemptId = await adoptAttempt(attemptId);

  // 幂等：SDK 为每条上报生成 messageId；宿主重试或课件重复发送时只处理一次。
  const messageId = typeof data.messageId === 'string' ? data.messageId : '';
  const dedupeKey = messageId ? `${attemptId}:${messageId}` : '';
  const cachedResult = dedupeKey ? seenMessageResults.get(dedupeKey) : undefined;
  if (cachedResult) {
    pushBridgeDebug('in', `${type} (duplicate)`, { attemptId, messageId });
    return { ...cachedResult, duplicate: true };
  }

  const finishResult = (result: LmsProcessResult): LmsProcessResult => {
    rememberMessageResult(dedupeKey, result);
    pushBridgeDebug('in', type || 'unknown', { attemptId, messageId, ok: result.ok, status: result.status });
    return result;
  };

  // ── 双向通信：课件上报配置/元数据 ──
  if (type === 'LMS_CONFIG') {
    emitCoursewareEvent('courseware.config_reported', attemptId, data.config ?? payload);
    return finishResult({ handled: true, ok: true, action: 'config', attemptId });
  }

  // ── 双向通信：课件请求恢复上次保存的进度 ──
  if (type === 'LMS_GET_PROGRESS') {
    const requestId = data.requestId as string | undefined;
    const source = event.source as Window | null;
    if (requestId && source && typeof source.postMessage === 'function') {
      // SEC-AUTH: 确保接收方必须为受管辖的合法课件 iframe（data-lms-bridge）
      if (source !== window && !isFromManagedIframe(source)) {
        console.warn('[LMS Bridge Security] Dropping response to untrusted window');
        return { handled: false, ok: false };
      }

      let progress: Record<string, unknown> | null;
      let ok: boolean;
      try {
        const res = await requestWithRetry(`/api/courseware/attempts/${encodeURIComponent(attemptId)}/progress`, {
          method: 'GET',
        });
        ok = res.ok;
        const json = (await res.json()) as { progress?: Record<string, unknown> | null };
        progress = json.progress ?? null;
      } catch {
        progress = null;
        ok = false;
      }
      // 对于具有具体 Origin 的课件定向回复，沙箱 opaque origin (null) 时定向到该受控 window
      const targetOrigin = event.origin && event.origin !== 'null' ? event.origin : '*';
      source.postMessage({ type: 'LMS_PROGRESS_RESPONSE', requestId, progress }, targetOrigin);
      return finishResult({ handled: true, ok, action: 'getProgress', attemptId });
    }
    return { handled: false, ok: false };
  }

  // Identify if this is a submission, progress save, or general telemetry log
  //
  // 事件名保真：`LMS.log(event, data)` 在 SDK 里发的是 `{type:'LMS_LOG', event, payload}`，
  // 宿主此前把 `data.event` 丢了（`eventType: type` → 永远是 'LMS_LOG'），
  // 导致 `answer_detail` 这类语义事件无法与普通日志区分（IL07DM）。
  //
  // 同时：通用遥测通道（type === 'LMS_LOG'）**不得**再被 payload 启发式当成提交 ——
  // 否则逐题明细载荷里出现 `points` / `result` 等键就会被劫持成 LMS_SUBMIT，
  // 把「遥测」变成「提交」，进而写进官方成绩。
  const isLogChannel = type === 'LMS_LOG';
  const explicitEvent = isLogChannel && typeof data.event === 'string' ? data.event.trim() : '';

  const isSubmit =
    type === 'LMS_SUBMIT' ||
    type === 'LMS_FINISH' ||
    type === 'submit' ||
    type === 'finish' ||
    type === 'completed' ||
    (!isLogChannel &&
      payload &&
      typeof payload === 'object' &&
      (payload.score !== undefined ||
        payload.grade !== undefined ||
        payload.result !== undefined ||
        payload.points !== undefined));

  const isSaveProgress = type === 'LMS_SAVE_PROGRESS' || type === 'saveProgress';
  const objectPayload = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  const extraWithMessageId = messageId ? { ...objectPayload, messageId } : objectPayload;

  if (isSubmit) {
    emitCoursewareEvent('courseware.submitted', attemptId, payload);
    const action: LmsProcessResult['action'] = type === 'LMS_FINISH' || type === 'finish' ? 'finish' : 'submit';
    try {
      const res = await requestWithRetry(`/api/courseware/attempts/${encodeURIComponent(attemptId)}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          score: payload?.score ?? payload?.grade ?? payload?.result ?? payload?.points ?? undefined,
          comment: payload?.comment ?? payload?.feedback ?? payload?.note ?? undefined,
          completion: payload?.completion ?? 1.0,
          // 终态必须用 'completed'：后端 courseware.submit_attempt 处理器只在该取值下
          // 更新 courseware_attempt.finished_at / status；传 'submitted' 会永远停在“进行中”，
          // 导致「已提交/完成」筛选、HtmlAppletFrame 的 submittedAttempts 全部失效。
          status: 'completed',
          extra: extraWithMessageId,
        }),
      });
      if (!res.ok) {
        // 旧实现不看响应，403（归属不符）会被静默吞掉，学生端看起来“提交成功”实际已丢失。
        const detail = await readResponseError(res);
        console.error(`[LMS Bridge] Backend rejected attempt submission: HTTP ${res.status}`, detail);
        reportBridgeEvent('submit_failed', { attemptId, errorCode: `http_${res.status}` });
        if (res.status === 409) {
          // 409 = 同一 messageId 被复用到不同请求（服务端幂等账本拒绝覆盖）。
          reportBridgeEvent('idempotency_conflict', { attemptId, errorCode: 'http_409' });
        }
        return finishResult({
          handled: true,
          ok: false,
          action,
          attemptId,
          status: res.status,
          error: detail || `HTTP ${res.status}`,
        });
      }
      return finishResult({ handled: true, ok: true, action, attemptId, status: res.status });
    } catch (e) {
      console.error('[LMS Bridge] Failed to submit attempt data to backend:', e);
      reportBridgeEvent('submit_failed', { attemptId, errorCode: 'network-error' });
      return finishResult({
        handled: true,
        ok: false,
        action,
        attemptId,
        error: e instanceof Error ? e.message : 'network-error',
      });
    }
  }

  if (isSaveProgress) {
    emitCoursewareEvent('courseware.progress_saved', attemptId, payload);
    try {
      const res = await requestWithRetry(`/api/courseware/attempts/${encodeURIComponent(attemptId)}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          score: payload?.score ?? payload?.grade ?? payload?.result ?? payload?.points ?? undefined,
          comment: payload?.comment ?? payload?.feedback ?? undefined,
          completion: payload?.completion ?? undefined,
          status: 'inprogress',
          extra: extraWithMessageId,
        }),
      });
      if (!res.ok) {
        const detail = await readResponseError(res);
        console.error(`[LMS Bridge] Backend rejected progress save: HTTP ${res.status}`, detail);
        return finishResult({
          handled: true,
          ok: false,
          action: 'progress',
          attemptId,
          status: res.status,
          error: detail || `HTTP ${res.status}`,
        });
      }
      return finishResult({ handled: true, ok: true, action: 'progress', attemptId, status: res.status });
    } catch (e) {
      console.error('[LMS Bridge] Failed to save progress to backend:', e);
      return finishResult({
        handled: true,
        ok: false,
        action: 'progress',
        attemptId,
        error: e instanceof Error ? e.message : 'network-error',
      });
    }
  }

  emitCoursewareEvent('courseware.event_logged', attemptId, payload);
  try {
    const res = await requestWithRetry(`/api/courseware/attempts/${encodeURIComponent(attemptId)}/log`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        // 事件名保真：通用遥测通道带 `event` 时用它（否则回退到消息类型）。
        eventType: explicitEvent || type || 'log',
        // 保留非对象 payload 的原始值，同时附加 messageId 供服务端幂等。
        payload: messageId
          ? { ...(payload && typeof payload === 'object' ? payload : { value: payload }), messageId }
          : payload,
      }),
    });
    if (!res.ok) {
      const detail = await readResponseError(res);
      console.error(`[LMS Bridge] Backend rejected event log: HTTP ${res.status}`, detail);
      return finishResult({
        handled: true,
        ok: false,
        action: 'log',
        attemptId,
        status: res.status,
        error: detail || `HTTP ${res.status}`,
      });
    }
    return finishResult({ handled: true, ok: true, action: 'log', attemptId, status: res.status });
  } catch (e) {
    console.error('[LMS Bridge] Failed to log event to backend:', e);
    return finishResult({
      handled: true,
      ok: false,
      action: 'log',
      attemptId,
      error: e instanceof Error ? e.message : 'network-error',
    });
  }
}

/** 把处理结果回执给课件（仅受管辖 iframe；沙箱 opaque origin 时定向到该 window）。 */
export function postLmsAck(event: MessageEvent, result: LmsProcessResult): void {
  const source = event.source as Window | null;
  const data = event.data as Record<string, unknown> | null;
  const requestId = data && typeof data.requestId === 'string' ? data.requestId : '';
  if (!source || !requestId || typeof source.postMessage !== 'function') return;
  const targetOrigin = event.origin && event.origin !== 'null' ? event.origin : '*';
  try {
    source.postMessage(
      {
        type: 'LMS_ACK',
        requestId,
        action: result.action,
        ok: result.ok,
        status: result.status,
        attemptId: result.attemptId,
        error: result.error,
        duplicate: result.duplicate,
      },
      targetOrigin,
    );
    pushBridgeDebug('out', 'LMS_ACK', { requestId, action: result.action, ok: result.ok, status: result.status });
  } catch {
    // ignore
  }
}

/**
 * 发布课件事件到前端 EventBus（`courseware.` 前缀会经 Socket 转发到后端 EventBus，
 * 供 AI Agent 与插件订阅分析）。
 *
 * 同时写入 WhiteboardEventSlot，使白板内的 TeacherPanel / 调试面板能实时订阅。
 */
function emitCoursewareEvent(type: string, attemptId: string, payload: unknown): void {
  void frontendEventBus.publish({
    id: uuidv7(),
    type,
    source: 'courseware-bridge',
    payload: { attemptId, data: payload },
    timestamp: Date.now(),
    correlationId: attemptId,
  });
}

/**
 * 宿主 → 课件指令：向指定 iframe 下发 `LMS_HOST_COMMAND` 事件。
 * 课件侧通过 `window.LMS.on(event, callback)` 订阅。
 *
 * 协议 v2：消息带 `requestId`，课件回 `LMS_HOST_ACK` 后 Promise 才 resolve；
 * 未握手（旧课件）时在 iframe onLoad 的宽限期后直接下发，超时返回 `{ok:false,error:'timeout'}`。
 */
export function sendCommandToCourseware(
  iframe: HTMLIFrameElement,
  event: string,
  payload?: unknown,
  targetOrigin?: string,
): Promise<HostCommandResult> {
  const state = getIframeState(iframe);
  const requestId = `cmd_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const message: Record<string, unknown> = { type: 'LMS_HOST_COMMAND', event, payload, requestId };

  const promise = new Promise<HostCommandResult>((resolve) => {
    const timer = setTimeout(() => {
      state.pendingCommands.delete(requestId);
      reportBridgeEvent('host_command_timeout', {
        coursewareId: iframeCoursewareId(iframe),
        errorCode: 'timeout',
        detail: { event },
      });
      resolve({ ok: false, error: 'timeout' });
    }, HOST_COMMAND_TIMEOUT_MS);
    state.pendingCommands.set(requestId, { message, resolve, timer, sent: false });
  });

  if (state.ready || state.loaded) {
    const pending = state.pendingCommands.get(requestId);
    if (pending && !pending.sent) {
      pending.sent = true;
      if (targetOrigin) {
        try {
          iframe.contentWindow?.postMessage(message, targetOrigin);
        } catch {
          // 跨域/沙箱安全限制时静默失败
        }
      } else {
        postToManagedIframe(iframe, message);
      }
    }
    pushBridgeDebug('out', `LMS_HOST_COMMAND:${event}`, { requestId, payload });
  }
  // 未加载时先排队，由 markManagedIframeLoaded / markIframeReady 触发下发
  return promise;
}

let lastCoursewareContextSignature = '';
let lastCoursewareContext: { lessonId: string; classId: string; studentId: string; role: string } | null = null;

/** 课堂上下文热更新：换班/换课不重建 iframe，直接下发给已打开课件。 */
export function broadcastCoursewareContextToIframes(context: {
  lessonId?: string;
  classId?: string;
  studentId?: string;
  role?: string;
}): void {
  if (typeof document === 'undefined') return;
  const payload = {
    lessonId: context.lessonId || '',
    classId: context.classId || '',
    studentId: context.studentId || '',
    role: context.role || '',
  };
  const signature = JSON.stringify(payload);
  if (signature === lastCoursewareContextSignature) return;
  lastCoursewareContextSignature = signature;
  lastCoursewareContext = payload;
  for (const iframe of getManagedTargetIframes()) {
    sendContextToIframe(iframe, payload);
  }
}

/** 按 iframe 去重下发上下文，避免「广播 + 握手补发」重复。 */
function sendContextToIframe(
  iframe: HTMLIFrameElement,
  payload: { lessonId: string; classId: string; studentId: string; role: string },
): void {
  const state = getIframeState(iframe);
  const signature = JSON.stringify(payload);
  if (state.lastContextSignature === signature) return;
  state.lastContextSignature = signature;
  void sendCommandToCourseware(iframe, 'context:changed', payload).then((result) => {
    if (!result.ok) state.lastContextSignature = '';
  });
}

/** 新挂载/晚握手的课件补发最近一次课堂上下文。 */
function replayCoursewareContext(iframe: HTMLIFrameElement): void {
  if (!lastCoursewareContext) return;
  sendContextToIframe(iframe, lastCoursewareContext);
}

/**
 * Hook to attach the LMS message listener when a user session is active.
 */
export function useLmsBridge(session: SessionType | null): void {
  useEffect(() => {
    if (!session) return;

    const handleLmsMessage = (event: MessageEvent) => {
      void processLmsMessage(event)
        .then((result) => {
          if (result.handled && result.action && result.action !== 'ready' && result.action !== 'hostAck') {
            postLmsAck(event, result);
          }
        })
        .catch((error) => {
          console.error('[LMS Bridge] Failed to process courseware message:', error);
        });
    };

    window.addEventListener('message', handleLmsMessage);

    let cancelled = false;
    const syncHookTelemetry = async () => {
      try {
        const res = await fetch('/api/bridge/hook-telemetry');
        if (!res.ok || cancelled) return;
        const body = (await res.json()) as { enabled?: boolean };
        if (typeof body.enabled === 'boolean' && !cancelled) {
          broadcastHookTelemetryToIframes(body.enabled);
        }
      } catch {
        // 未登录或网络失败时保留课件注入时的开关，不误开。
      }
    };
    void syncHookTelemetry();
    const timer = window.setInterval(() => {
      void syncHookTelemetry();
    }, 30_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void syncHookTelemetry();
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('message', handleLmsMessage);
    };
  }, [session]);
}

/**
 * 获取受管辖课件 iframe（仅 data-lms-bridge 标记 + 已注册集合）。
 * V5 修复：此前 getAllTargetIframes() 用 querySelectorAll('iframe') 全选，
 * 主题/成绩/字号广播到同页 LTI 外链与恶意插件 blob:iframe，造成嗅探面。
 * 现仅向受管辖集合投递。
 */
function getManagedTargetIframes(): HTMLIFrameElement[] {
  const out: HTMLIFrameElement[] = [];
  const seen = new Set<HTMLIFrameElement>();
  for (const iframe of managedIframes) {
    if (iframe && !seen.has(iframe)) {
      seen.add(iframe);
      out.push(iframe);
    }
  }
  if (typeof document !== 'undefined') {
    try {
      document.querySelectorAll<HTMLIFrameElement>('iframe[data-lms-bridge]').forEach((iframe) => {
        if (!seen.has(iframe)) {
          seen.add(iframe);
          out.push(iframe);
        }
      });
    } catch {
      // 忽略 DOM 查询异常
    }
  }
  return out;
}

/** 向单个受管辖 iframe 定向投递，origin 能算则算，算不出（srcdoc/blob）才降级 '*' */
function postToManagedIframe(iframe: HTMLIFrameElement, message: unknown): void {
  try {
    let origin: string | undefined;
    if (iframe.src && typeof window !== 'undefined') {
      try {
        const url = new URL(iframe.src, window.location.href);
        if (url.origin && url.origin !== 'null' && !iframe.src.startsWith('blob:') && !iframe.src.startsWith('data:')) {
          origin = url.origin;
        }
      } catch {
        // ignore invalid URL
      }
    }
    iframe.contentWindow?.postMessage(message, origin || '*');
  } catch {
    // 跨域/沙箱安全限制时静默失败
  }
}

/** 向已打开的受管辖课件同步网络遥测总闸，使关闭后无需刷新即可停止后续 HOOK 上报。 */
export function broadcastHookTelemetryToIframes(enabled: boolean): void {
  if (typeof document === 'undefined') return;
  for (const iframe of getManagedTargetIframes()) {
    postToManagedIframe(iframe, {
      type: 'LMS_HOST_COMMAND',
      event: 'hook-telemetry:changed',
      payload: { enabled },
    });
  }
}

/**
 * 向页面中所有已加载的课件 / 微前端 iframe 广播当前主题状态
 */
export function broadcastThemeToIframes(
  theme: string,
  tokens: Record<string, string> = {},
  extra?: {
    colorScheme?: 'light' | 'dark';
    appearance?: {
      borderRadius?: string;
      cardStyle?: string;
      density?: string;
      fontScale?: number;
    };
    fonts?: {
      sans?: string;
      display?: string;
      mono?: string;
    };
  },
  target?: HTMLIFrameElement,
): void {
  if (typeof document === 'undefined') return;
  try {
    const payload = extra ? { theme, tokens, ...extra } : { theme, tokens };
    const iframes = target ? [target] : getManagedTargetIframes();
    iframes.forEach((iframe) => {
      postToManagedIframe(iframe, {
        type: 'LMS_HOST_COMMAND',
        event: 'theme:changed',
        payload,
      });
      postToManagedIframe(iframe, {
        type: 'LMS_THEME_CHANGED',
        ...payload,
      });
    });
  } catch {
    // 忽略异常
  }
}

/**
 * 向页面中所有已加载的课件 / 微前端 iframe 广播当前界面字号缩放比例
 */
export function broadcastFontScaleToIframes(scale: number, target?: HTMLIFrameElement): void {
  if (typeof document === 'undefined') return;
  try {
    const clampedScale = Math.min(140, Math.max(85, Math.round(scale)));
    const iframes = target ? [target] : getManagedTargetIframes();
    iframes.forEach((iframe) => {
      postToManagedIframe(iframe, {
        type: 'LMS_HOST_COMMAND',
        event: 'font-scale:changed',
        payload: { scale: clampedScale, fontScale: (clampedScale / 100).toFixed(2) },
      });
      postToManagedIframe(iframe, {
        type: 'LMS_FONT_SCALE_CHANGED',
        scale: clampedScale,
        fontScale: (clampedScale / 100).toFixed(2),
      });
    });
  } catch {
    // 忽略异常
  }
}

// ── 自动监听 EventBus 事件（支持 50ms 聚合防抖，解除 Store 侧对 lms-bridge 的直接依赖） ──
let themeDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let fontScaleDebounceTimer: ReturnType<typeof setTimeout> | null = null;

if (typeof window !== 'undefined') {
  frontendEventBus.subscribe('theme.changed', (event) => {
    if (themeDebounceTimer) clearTimeout(themeDebounceTimer);
    themeDebounceTimer = setTimeout(() => {
      const payload = event.payload as { theme: string; tokens?: Record<string, string> };
      if (payload && typeof payload.theme === 'string') {
        broadcastThemeToIframes(payload.theme, payload.tokens ?? {});
      }
    }, 50);
  });

  frontendEventBus.subscribe('font-scale.changed', (event) => {
    if (fontScaleDebounceTimer) clearTimeout(fontScaleDebounceTimer);
    fontScaleDebounceTimer = setTimeout(() => {
      const payload = event.payload as { scale: number };
      if (payload && typeof payload.scale === 'number') {
        broadcastFontScaleToIframes(payload.scale);
      }
    }, 50);
  });
}
