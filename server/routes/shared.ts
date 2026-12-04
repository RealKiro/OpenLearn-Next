import path from 'path';
import { kernelContainer } from '../../packages/core/kernel/index.js';
import {
  ICoursewareAdapterRegistryToken,
  ICoursewareRuntimeScriptRegistryToken,
} from '../../packages/core/di/interfaces.js';
import { getCookieToken, getValidSession } from '../middleware/auth.js';
import { BRIDGE_SDK_CODE } from '../utils/bridge-sdk.js';
import { sanitizeExternalFontsInHtml } from '../../packages/core/security/font-sanitizer.js';
import { resolveHookTelemetryPolicy } from '../services/runtime-policies.js';
import {
  DEFAULT_COURSEWARE_NETWORK_POLICY,
  resolveCoursewarePolicy,
  type CoursewareNetworkPolicy,
} from '../services/courseware-policy.js';
import { adapterScriptsForProtocol, type CoursewareProtocol } from '../../packages/courseware-adapters/index.js';
import { resolveCoursewareProtocol } from '../utils/courseware-protocol.js';
import { resolveOrCreateCoursewareAttempt } from '../utils/courseware-attempt.js';

export { validateMagicBytes, BLOCKED_EXTENSIONS } from '../utils/upload.js';

/**
 * 课件/资源独立直出 HTML 的沙箱 CSP（SEC-NET-02）。
 *
 * 这些文档由平台替第三方课件内容直出（含用户内联脚本/内联事件，无法改造为
 * 无内联形态），因此配**自有宽松 CSP** 覆盖 helmet 全局头。正因这些响应不再
 * 继承全局 CSP，平台自身文档（SPA）的全局 CSP 得以收紧
 * （scriptSrc 去 'unsafe-inline'、connectSrc 去 http:/https:，见 server.ts）。
 *
 * connect-src 随 `courseware.network_policy` 变化（迁移 086）：
 * - `self`（默认）：只允许同源、blob:、data:，外网请求被浏览器拦下；
 * - `https`：追加 https:，供确实需要调用外部接口的课件显式开启。
 * 网络策略只能由管理员改，课件 HTML 自己无法放大。
 *
 * frame-ancestors 'self'：防外部站点嵌入课件内容（本指令在该覆盖头缺失时，
 * 外部站点可任意 iframe 嵌入——见 2026-09-30 安全审计）。
 */
export function buildCoursewareDocumentCsp(
  network: CoursewareNetworkPolicy = DEFAULT_COURSEWARE_NETWORK_POLICY,
): string {
  const connectSrc = network === 'https' ? "'self' blob: data: https:" : "'self' blob: data:";
  return (
    "sandbox allow-scripts allow-forms allow-downloads allow-modals; frame-ancestors 'self'; " +
    "default-src 'self' 'unsafe-inline' data: blob: https:; " +
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob: https:; " +
    "script-src-attr 'unsafe-inline'; style-src-attr 'unsafe-inline'; " +
    `connect-src ${connectSrc};`
  );
}

/** 默认（network_policy='self'）的课件文档 CSP；需要外网的课件由调用方传 'https'。 */
export const COURSEWARE_DOCUMENT_CSP = buildCoursewareDocumentCsp();

/**
 * 为课件/资源 HTML 响应设置自有宽松 CSP（覆盖 helmet 全局头）。
 * 同时声明 `Cache-Control: no-store`：策略变更与注入的会话身份都不该被缓存。
 */
export function setCoursewareDocumentCsp(
  res: { setHeader: (name: string, value: string) => void },
  network: CoursewareNetworkPolicy = DEFAULT_COURSEWARE_NETWORK_POLICY,
): void {
  res.setHeader('Content-Security-Policy', buildCoursewareDocumentCsp(network));
  res.setHeader('Cache-Control', 'no-store');
}

/**
 * 课件运行时脚本的宿主侧结构视图。
 *
 * 为什么不直接用 `IRegisteredCoursewareRuntimeScript`：这里只读四个字段，
 * 而服务端渲染路径不应当依赖注册表的完整契约（插件可以带多余字段）。
 */
interface RuntimeScriptLike {
  id: string;
  source: string;
  owner?: string;
  position?: 'head' | 'body-end';
  priority?: number;
  kind?: string;
  coursewareId?: string;
  coursewareUuid?: string;
  protocols?: string[];
  probe?: { exclusive?: boolean };
}

/**
 * 插件注册的协议适配器（IL07DM · P3）的宿主侧结构视图。
 */
interface AdapterRegistryLike {
  list: (protocol?: CoursewareProtocol) => Array<{
    id: string;
    protocol: CoursewareProtocol;
    position: 'head' | 'body-end';
    priority: number;
    source: string;
    owner: string;
  }>;
}

/**
 * 收集某个协议要注入的适配器脚本。
 *
 * 优先级规则（P3）：**插件一旦接管某协议，内置适配器就不再注入** ——
 * 两套适配器同时挂 `window.API` 会互相覆盖，行为取决于注入顺序，是最难排查的一类漂移。
 * 插件之间按 `priority` 升序注入（多个插件同时接管同一协议属于插件作者的责任，
 * 平台只保证顺序稳定并留日志）。
 */
export function collectCoursewareAdapterScripts(
  protocol: CoursewareProtocol,
): Array<{ id: string; protocol: CoursewareProtocol; position: 'head' | 'body-end'; source: string; owner?: string }> {
  const registry = resolveKernelServiceSync<AdapterRegistryLike>(ICoursewareAdapterRegistryToken.name);
  const pluginAdapters = registry?.list(protocol) ?? [];
  if (pluginAdapters.length > 0) {
    console.warn(
      `[injectLmsSdk] 协议 "${protocol}" 已由插件接管（${pluginAdapters
        .map((adapter) => adapter.owner)
        .join(', ')}），内置适配器跳过注入`,
    );
    return pluginAdapters.map((adapter) => ({
      id: adapter.id,
      protocol: adapter.protocol,
      position: adapter.position,
      source: adapter.source,
      owner: adapter.owner,
    }));
  }
  return adapterScriptsForProtocol(protocol);
}

interface RuntimeScriptRegistryLike {
  list: (courseware?: { id?: string; uuid?: string; protocol?: CoursewareProtocol }) => RuntimeScriptLike[];
}

/**
 * 同步取一个已注册的内核服务实例。
 *
 * `ServiceRegistry.resolve()` 返回 Promise（异步签名），而课件 HTML 拼接是**同步**的
 * 渲染路径（`injectLmsSdk` 直接被 `res.send` 消费），无法 await。这里走注册表的
 * 同步内省 API `list()` 按 token 名查实例。
 *
 * 历史缺陷（本函数引入前）：此处直接同步调用 `resolve?.()` 拿到的是 Promise，
 * `typeof registry.list !== 'function'` 恒真 → 早期返回空，导致**平台自带的分数
 * 监视器脚本从未被注入**。改动前请先读 `courseware-runtime-script-arbitration` 测试。
 */
function resolveKernelServiceSync<T>(tokenName: string): T | null {
  try {
    const serviceRegistry = kernelContainer.serviceRegistry as unknown as {
      list?: () => Array<{ name: string; instance: unknown }>;
    };
    if (typeof serviceRegistry?.list !== 'function') return null;
    const entries = serviceRegistry.list() || [];
    const hit = entries.find((entry) => entry?.name === tokenName);
    return (hit?.instance as T) ?? null;
  } catch {
    return null;
  }
}

/**
 * 收集插件通过「课件运行时脚本扩展点」注册的脚本。
 *
 * 课件 iframe 处于 `credentialless` + sandbox（无 allow-same-origin）的 opaque origin 中，
 * 父窗口读不到其内部状态，服务端拼接 HTML 是平台唯一能向课件内投递代码的位置。
 * 注册点缺失或未注册任何脚本时必须完全静默，保证既有渲染路径零影响。
 *
 * `kind === 'answer-probe'` 的采集器按「作用域具体度」仲裁（Issue IL07DM）：
 * 精确课件 > 协议 > 全局；同层按 priority 升序，首个 `exclusive !== false` 的采集器
 * 生效，其余同层采集器被跳过（避免同一份明细被重复上报）。
 * `kind === 'generic'` 的通用脚本保持历史行为：全部注入。
 */
export function collectCoursewareRuntimeScripts(
  cwInfo: { id: string; name: string; uuid: string },
  protocol?: CoursewareProtocol,
  options?: { includeProbes?: boolean },
): {
  head: string;
  bodyEnd: string;
} {
  const empty = { head: '', bodyEnd: '' };
  try {
    const registry = resolveKernelServiceSync<RuntimeScriptRegistryLike>(ICoursewareRuntimeScriptRegistryToken.name);
    if (!registry || typeof registry.list !== 'function') return empty;
    const matched = registry.list({ id: cwInfo.id, uuid: cwInfo.uuid, protocol }) || [];
    if (!matched.length) return empty;
    const scripts =
      options?.includeProbes === false
        ? matched.filter((script) => script?.kind !== 'answer-probe')
        : selectRuntimeScripts(matched);
    let head = '';
    let bodyEnd = '';
    for (const script of scripts) {
      if (!script || typeof script.source !== 'string' || !script.source.trim()) continue;
      const tag = `\n<!-- Courseware Runtime Script (${script.owner}/${script.id}) -->\n<script>${script.source}</script>`;
      if (script.position === 'head') head += tag;
      else bodyEnd += tag;
    }
    return { head, bodyEnd };
  } catch (err) {
    console.warn('[injectLmsSdk] 读取课件运行时脚本扩展点失败（已忽略）:', (err as Error).message);
    return empty;
  }
}

/**
 * 采集器仲裁：按作用域具体度分层，同层只保留优先级最高的那一组，
 * 并在其中选出首个独占者（`exclusive !== false`）注入。
 */
function selectRuntimeScripts(matched: RuntimeScriptLike[]): RuntimeScriptLike[] {
  const generic = matched.filter((script) => script?.kind !== 'answer-probe');
  const probes = matched.filter((script) => script?.kind === 'answer-probe');
  if (!probes.length) return generic;

  const specificityOf = (script: RuntimeScriptLike): number => {
    if (typeof script?.coursewareId === 'string' && script.coursewareId.length > 0) return 3;
    if (typeof script?.coursewareUuid === 'string' && script.coursewareUuid.length > 0) return 3;
    if (Array.isArray(script?.protocols) && script.protocols.length > 0) return 2;
    return 1;
  };

  const top = Math.max(...probes.map(specificityOf));
  const layer = probes
    .filter((script) => specificityOf(script) === top)
    .sort((a, b) => (a?.priority ?? 100) - (b?.priority ?? 100));

  // 按 priority 依次收：某个采集器一旦声明独占（`exclusive !== false`，默认 true），
  // 它就屏蔽同层后续的所有采集器。`exclusive: false` 表示「我不独占，可与后续共存」。
  const selected: RuntimeScriptLike[] = [];
  for (const script of layer) {
    selected.push(script);
    if (script?.probe?.exclusive !== false) break;
  }
  return [...generic, ...selected];
}

/**
 * 解析请求对应的宿主 origin（`<proto>://<host>`），供桥接 SDK 出站消息定向。
 *
 * 单一实现：`injectLmsSdk`（/runtime、/api/resources、/api/courseware 直出 HTML）
 * 与 `/bridge.js` 路由（白板 srcDoc 路径）共用，避免两处 proto 推导逻辑漂移。
 * Host 缺失时返回空串——上层桥接会据此 fail-closed（见 bridge.js `__lmsHostOrigin`）。
 */
export function resolveRequestHostOrigin(req: any): string {
  try {
    const host = (req?.headers?.host || req?.get?.('host') || '').toString().trim();
    if (!host) return '';
    const protoHeader = (req?.headers?.['x-forwarded-proto'] || '').toString().split(',')[0].trim();
    const proto =
      protoHeader === 'https' || protoHeader === 'http'
        ? protoHeader
        : req?.protocol === 'https' || req?.secure
          ? 'https'
          : 'http';
    return `${proto}://${host}`;
  } catch {
    return '';
  }
}

export interface LmsInjectionLaunch {
  /** token 声明的 attempt（优先于现场创建） */
  attemptId?: string;
  /** token 声明的用户 id，用于注入 __LMS_STUDENT__.student_id */
  userId?: string;
  /** token 声明的课节 id（当前仅随 token 传递，供后续审计/路由使用） */
  lessonId?: string;
  /** 覆盖注入的学习者 id / 名称（缺省从 userId 与会话推导） */
  learnerId?: string;
  learnerName?: string;
  classId?: string;
  role?: string;
}

export interface LmsInjectionOptions {
  /** 已解析的课件包协议；缺省时按课件 id/uuid 现场解析 */
  protocol?: CoursewareProtocol;
  /** v2 access token 声明；存在时不再创建 guest/新 attempt */
  launch?: LmsInjectionLaunch;
  /** 原始 launch token（`?ct=`），注入给桥接以便后续上报携带 */
  launchToken?: string;
}

export function injectLmsSdk(
  htmlContent: string,
  req: any,
  cwInfo: { id: string; name: string; uuid: string },
  options: LmsInjectionOptions = {},
) {
  const token = getCookieToken(req);
  const session = token ? getValidSession(token) : null;
  const launch = options.launch;

  // v2 token 已绑定 attempt/user：直接采用声明，不再为匿名访问者创建 guest attempt。
  let studentInfo: { student_id: string; student_name: string; class_id: string; attempt_id: string };
  if (launch?.attemptId) {
    studentInfo = {
      student_id: launch.learnerId || launch.userId || 'guest',
      student_name: launch.learnerName || (launch.role === 'teacher' ? 'Teacher (Test)' : 'Guest Student'),
      class_id: launch.classId || '',
      attempt_id: launch.attemptId,
    };
  } else {
    const resolved = resolveOrCreateCoursewareAttempt(kernelContainer.db, cwInfo.id, session);
    studentInfo = {
      student_id: resolved.learnerId,
      student_name: resolved.learnerName,
      class_id: resolved.classId,
      attempt_id: resolved.attemptId,
    };
  }

  const protocol =
    options.protocol ?? resolveCoursewareProtocol({ id: cwInfo.id, uuid: cwInfo.uuid, name: cwInfo.name });
  const adapterScripts = collectCoursewareAdapterScripts(protocol);
  const adapterManaged = adapterScripts.length > 0;
  const renderAdapter = (script: (typeof adapterScripts)[number]) =>
    `\n<!-- Courseware Adapter (${script.protocol}/${script.id}) -->\n<script>${script.source}</script>`;
  const adapterHead = adapterScripts
    .filter((script) => script.position === 'head')
    .map(renderAdapter)
    .join('');
  const adapterBody = adapterScripts
    .filter((script) => script.position === 'body-end')
    .map(renderAdapter)
    .join('');

  const runtimeScripts = collectCoursewareRuntimeScripts(cwInfo, protocol);

  // P4 修复：向课件注入宿主 origin，供桥接 SDK 入站校验（防同页恶意 iframe 伪造命令/进度）
  const hostOrigin = resolveRequestHostOrigin(req);

  // 迁移 086：自动提交默认关闭，课件 HTML 的显式声明优先于这里的策略；
  // network 只读，供课件侧判断能否请求外网（实际拦截由 CSP 完成）。
  const coursewarePolicy = resolveCoursewarePolicy(kernelContainer.db, cwInfo.id);

  const injection = `
<!-- LMS Courseware SDK Inject -->
<script>
window.__LMS_STUDENT__ = ${JSON.stringify(studentInfo)};
window.__LMS_HOST_ORIGIN__ = ${JSON.stringify(hostOrigin)};
window.__LMS_ENFORCE_ORIGIN__ = ${process.env.NODE_ENV === 'production'};
window.__LMS_HOOK_TELEMETRY__ = ${resolveHookTelemetryPolicy(kernelContainer.db).enabled ? 'true' : 'false'};
window.__LMS_POLICY__ = ${JSON.stringify({ autoSubmit: coursewarePolicy.autoSubmit, network: coursewarePolicy.network })};
window.__LMS_COURSEWARE__ = {
  uuid: ${JSON.stringify(cwInfo.uuid)},
  name: ${JSON.stringify(cwInfo.name)},
  protocol: ${JSON.stringify(protocol)}
};
window.__LMS_ADAPTER_MANAGED__ = ${adapterManaged ? 'true' : 'false'};
window.__LMS_LAUNCH_TOKEN__ = ${JSON.stringify(options.launchToken || '')};
</script>
<script>${BRIDGE_SDK_CODE}</script>${adapterHead}${runtimeScripts.head}
`;

  let html = htmlContent;
  // Strip out the external frog-sdk.js and init-frog.js scripts that crash inside strict sandboxed iframe
  html = html.replace(
    /<script[^>]*src="[^"]*frog-sdk\.js"[^>]*><\/script>/gi,
    '<!-- Removed frog-sdk.js to prevent sandboxed iframe crash -->',
  );
  html = html.replace(
    /<script[^>]*src='[^']*frog-sdk\.js'[^>]*><\/script>/gi,
    '<!-- Removed frog-sdk.js to prevent sandboxed iframe crash -->',
  );
  html = html.replace(
    /<script[^>]*src="[^"]*init-frog\.js"[^>]*><\/script>/gi,
    '<!-- Removed init-frog.js to prevent sandboxed iframe crash -->',
  );
  html = html.replace(
    /<script[^>]*src='[^']*init-frog\.js'[^>]*><\/script>/gi,
    '<!-- Removed init-frog.js to prevent sandboxed iframe crash -->',
  );

  // 移除导航逃逸向量：<base> 可重定向相对资源、<meta http-equiv=refresh> 可跳转（沙箱内已隔离，仍防御性去除）
  html = html.replace(/<base\b[^>]*>/gi, '<!-- Removed base tag -->');
  html = html.replace(/<meta[^>]*http-equiv\s*=\s*["']?refresh["']?[^>]*>/gi, '<!-- Removed meta refresh -->');

  // Issue #518：移除外部 Google Fonts 引用，避免违反宿主/沙箱 CSP 或内网离线阻塞，并注入系统回退字体
  html = sanitizeExternalFontsInHtml(html).html;

  if (html.toLowerCase().includes('<head>')) {
    html = html.replace(/<head>/i, `<head>${injection}`);
  } else if (html.toLowerCase().includes('<html>')) {
    html = html.replace(/<html>/i, `<html><head>${injection}</head>`);
  } else {
    html = injection + html;
  }

  // 插件注册的 body-end 脚本 + 协议适配器：放在 Bridge SDK 之后、且尽量靠后，
  // 确保能观察到课件自己的 DOM，也保证 window.LMS 已就绪。
  const bodyEndScripts = `${runtimeScripts.bodyEnd}${adapterBody}`;
  if (bodyEndScripts) {
    if (/<\/body>/i.test(html)) {
      html = html.replace(/<\/body>/i, `${bodyEndScripts}</body>`);
    } else {
      html += bodyEndScripts;
    }
  }
  return html;
}
export const generateStudentNumber = (db: any): string => {
  const rows = db.prepare('SELECT student_number FROM students WHERE student_number LIKE ?').all('S%') as {
    student_number: string;
  }[];
  let maxSeq = 0;
  for (const row of rows) {
    const numStr = row.student_number || '';
    if (numStr.startsWith('S')) {
      const seqStr = numStr.substring(1);
      const seq = parseInt(seqStr, 10);
      if (!isNaN(seq) && seq > maxSeq) {
        maxSeq = seq;
      }
    }
  }
  const nextSeq = maxSeq + 1;
  return `S${nextSeq.toString().padStart(3, '0')}`;
};
