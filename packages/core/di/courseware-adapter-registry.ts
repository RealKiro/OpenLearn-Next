/**
 * 课件协议适配器注册表（Issue IL07DM · P3）。
 *
 * ## 为什么需要
 *
 * 平台此前把协议适配器写死在 `packages/courseware-adapters/index.ts` 的 if 链里
 * （scorm-12 / scorm-2004 / xapi / h5p 四选一）。第三方课件格式（LTI、AICC、
 * 自有包装）要么改平台源码，要么放弃接入。
 *
 * 本注册表把「协议 → 注入脚本」这一步开放为插件能力：插件在 `activate()` 里
 * `register(owner, { protocol, id, position, source })`，宿主渲染课件时把内置适配器
 * 与注册表里的插件适配器一起注入。
 *
 * ## 与「课件运行时脚本扩展点」的边界
 *
 * 两者都往课件 iframe 里塞脚本，但语义不同，不要混用：
 * - **运行时脚本**（`ICoursewareRuntimeScriptRegistry`）：与课件协议无关的通用探针/监视器，
 *   可以按课件/协议作用域过滤；
 * - **协议适配器**（本注册表）：**替代**平台内置适配器来翻译某个协议，需要独占该协议。
 *
 * ## 安全边界
 *
 * `register` 的 owner 由宿主注入（`context-builder` / `service-host` 的包装层），
 * 插件无法覆盖平台或其他插件注册的适配器；`source` 是**纯字符串脚本**，跨隔离模式
 * 可序列化（worker / process 插件也能注册）。
 */
import type { CoursewareProtocol } from '../../courseware-adapters/types.js';
import type {
  CoursewareAdapterContribution,
  ICoursewareAdapterRegistry,
  IRegisteredCoursewareAdapter,
} from './interfaces.js';

const DEFAULT_PRIORITY = 100;

export class CoursewareAdapterRegistry implements ICoursewareAdapterRegistry {
  private readonly adapters = new Map<string, IRegisteredCoursewareAdapter>();

  private static key(owner: string, id: string): string {
    return `${owner}::${id}`;
  }

  register(owner: string, adapter: CoursewareAdapterContribution): void {
    if (!owner) throw new Error('CoursewareAdapterRegistry.register: owner is required');
    if (!adapter || !adapter.id) throw new Error('CoursewareAdapterRegistry.register: adapter.id is required');
    if (typeof adapter.source !== 'string' || !adapter.source.trim()) {
      throw new Error('CoursewareAdapterRegistry.register: adapter.source must be a non-empty string');
    }
    if (!adapter.protocol) throw new Error('CoursewareAdapterRegistry.register: adapter.protocol is required');
    this.adapters.set(CoursewareAdapterRegistry.key(owner, adapter.id), {
      ...adapter,
      owner,
      position: adapter.position === 'body-end' ? 'body-end' : 'head',
      priority: typeof adapter.priority === 'number' ? adapter.priority : DEFAULT_PRIORITY,
    });
  }

  unregister(owner: string, id: string): boolean {
    return this.adapters.delete(CoursewareAdapterRegistry.key(owner, id));
  }

  clear(owner?: string): void {
    if (!owner) {
      this.adapters.clear();
      return;
    }
    const prefix = `${owner}::`;
    for (const key of [...this.adapters.keys()]) {
      if (key.startsWith(prefix)) this.adapters.delete(key);
    }
  }

  get(owner: string, id: string): IRegisteredCoursewareAdapter | null {
    if (!owner || !id) return null;
    return this.adapters.get(CoursewareAdapterRegistry.key(owner, id)) ?? null;
  }

  /** 列出某协议的适配器（按 priority 升序）；省略协议时返回全部。 */
  list(protocol?: CoursewareProtocol): IRegisteredCoursewareAdapter[] {
    const matched = [...this.adapters.values()].filter((adapter) => !protocol || adapter.protocol === protocol);
    return matched
      .map((adapter, index) => ({ adapter, index }))
      .sort((a, b) => a.adapter.priority - b.adapter.priority || a.index - b.index)
      .map((item) => item.adapter);
  }

  /** 该协议是否已有插件接管（宿主据此决定是否跳过内置适配器）。 */
  hasProtocol(protocol: CoursewareProtocol): boolean {
    return [...this.adapters.values()].some((adapter) => adapter.protocol === protocol);
  }

  listOwners(): string[] {
    return [...new Set([...this.adapters.values()].map((adapter) => adapter.owner))];
  }
}
