/**
 * G-2 / G-3 回归测试：`/api/plugins/*` 路由的鉴权与命令解析边界。
 *
 * 背景（审计 H-1 / M-5）：
 * - M-5：`/api/plugins/:id(*)` 与 `/api/plugins/by-manifest/:manifestId(*)`
 *   此前**完全没有 requireAuth()**，而同文件其余 15 个插件路由都有 →
 *   匿名可枚举全部插件 id / version / executionMode / capabilitiesProposed，
 *   即攻击面形状被完整测绘。
 * - H-1：`execute-command` 此前用 `key.endsWith(':' + type) || key.endsWith('.' + type)`
 *   做后缀模糊匹配 —— 调用方只需知道某个**裸**命令名，就能命中**任意插件**的 handler，
 *   把「我只能调我自己的命令」变成「我能调所有后缀匹配的」。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROUTES_FILE = path.resolve(__dirname, '../routes/plugins.ts');

const src = fs.readFileSync(ROUTES_FILE, 'utf-8');

/**
 * 抽取某个 `app.<method>('<path>'` 声明的**参数列表**（含 requireAuth 中间件）。
 *
 * 只匹配到引号结尾是不够的 —— requireAuth 作为第二个参数写在闭合引号之后，
 * 因此这里从路由路径处向后扫描到该 app 调用语句的右括号为止。
 */
function declaration(method: string, routePath: string): string {
  const re = new RegExp(`app\\.${method}\\(\\s*'${routePath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}'`);
  const m = re.exec(src);
  if (!m) return '';
  // 从匹配位置起做括号配平，取出完整实参列表
  let depth = 0;
  for (let i = m.index; i < src.length; i++) {
    if (src[i] === '(') depth++;
    else if (src[i] === ')') {
      depth--;
      if (depth === 0) return src.slice(m.index, i + 1);
    }
  }
  return src.slice(m.index, m.index + 300);
}

describe('G-3：插件详情端点必须鉴权', () => {
  it('/api/plugins/:id(*) 带 requireAuth()', () => {
    const decl = declaration('get', '/api/plugins/:id(*)');
    expect(decl).toContain('requireAuth(');
  });

  it('含子路径的 GET 在 requireAuth 之前交给网关（已批准的公开路由不能先被 401）', () => {
    const decl = declaration('get', '/api/plugins/:id(*)');
    const slash = decl.indexOf("includes('/')");
    const auth = decl.indexOf('requireAuth()(req');
    expect(slash).toBeGreaterThan(-1);
    expect(auth).toBeGreaterThan(slash);
  });

  it('/api/plugins/by-manifest/:manifestId(*) 带认证中间件', () => {
    const decl = declaration('get', '/api/plugins/by-manifest/:manifestId(*)');
    expect(decl).toMatch(/requireAuth\(\)|requireScopedAuth\('authenticated'\)/);
  });

  it('插件写操作（install / toggle / delete / config）仍限定 administrator', () => {
    for (const route of [
      '/api/plugins',
      '/api/plugins/upload-zip',
      '/api/plugins/:id(*)/toggle',
      '/api/plugins/:id(*)',
      '/api/plugins/install-from-url',
    ]) {
      const method = route === '/api/plugins/:id(*)' ? 'delete' : 'post';
      const decl = declaration(method, route);
      expect(decl, `${method.toUpperCase()} ${route}`).toContain("requireAuth('administrator')");
    }
  });
});

describe('R-02：出站域名授权接口仅管理员可用', () => {
  // 出站域名白名单决定插件能访问哪些外部主机 —— 这是信任边界，
  // 不能让教师/学生自助扩权，也不能与插件自身命令总线混在一起。
  for (const method of ['get', 'post', 'delete'] as const) {
    it(`${method.toUpperCase()} /api/plugins/:id(*)/network-grants 限定 administrator`, () => {
      const decl = declaration(method, '/api/plugins/:id(*)/network-grants');
      expect(decl, `${method} decl`).toContain("requireAuth('administrator')");
    });
  }

  it('安装/更新路径把出站域名授权交给显式请求头，而不是默认放开', () => {
    // 默认必须是「未授权」（fail-closed）：头缺失时 approveNetworkHosts 为 false
    expect(src).toContain("headerFlag(req, 'x-approve-network-hosts')");
    expect(src).toMatch(/approveNetworkHosts\s*=\s*false/);
  });

  it('批准的域名统一经 classifyNetHostProposals 过滤，回环/私有/通配符不进授权表', () => {
    const idx = src.indexOf("'/api/plugins/:id(*)/network-grants'");
    expect(idx).toBeGreaterThan(-1);
    const block = src.slice(idx, idx + 4000);
    expect(block).toContain('classifyNetHostProposals');
    expect(block).toContain('approvePluginNetHosts');
  });
});

describe('Issue IL0HAI：平台版本适配预检端点', () => {
  it('GET /api/plugins/platform-compat 限定 administrator', () => {
    // 与同区的 isolation-policy 一致：判定结论会暴露部署的平台版本细节，
    // 且插件中心本就是管理员界面。
    const decl = declaration('get', '/api/plugins/platform-compat');
    expect(decl).toContain("requireAuth('administrator')");
  });

  it('必须注册在 /api/plugins/:id(*) 通配路由之前', () => {
    // 否则 'platform-compat' 会被当成插件 id 吃进通配路由，
    // 端点静默失效（返回「插件不存在」而不是判定结论）。
    const preview = src.indexOf("'/api/plugins/platform-compat'");
    const wildcard = src.indexOf("'/api/plugins/:id(*)'");
    expect(preview).toBeGreaterThan(-1);
    expect(wildcard).toBeGreaterThan(-1);
    expect(preview).toBeLessThan(wildcard);
  });

  it('预检只做判定，不落库、不改插件状态', () => {
    const idx = src.indexOf("'/api/plugins/platform-compat'");
    const block = src.slice(idx, idx + 900);
    expect(block).toContain('evaluatePlatformCompatibility');
    // 写操作痕迹：出现即说明这个只读端点被塞进了副作用
    expect(block).not.toMatch(/UPDATE\s+plugins|INSERT\s+INTO|togglePlugin|installPlugin/);
  });
});

describe('G-2：execute-command 不做后缀模糊匹配', () => {
  it('路由仍保留认证且不限制角色（本端点由学生端宿主共用）', () => {
    const decl = declaration('post', '/api/plugins/execute-command');
    expect(decl).toMatch(/requireAuth\(\)|requireScopedAuth\('authenticated'\)/);
    expect(decl).not.toContain("requireAuth('teacher'");
    expect(decl).not.toContain("requireScopedAuth('class-staff'");
    expect(decl).not.toContain("requireScopedAuth('admin'");
  });

  it('不再存在 endsWith 后缀匹配逻辑', () => {
    // 该匹配会把请求重定向到其它插件的 handler key
    expect(src).not.toMatch(/endsWith\(\s*['"]:\s*['"]\s*\+\s*resolvedType/);
    expect(src).not.toMatch(/endsWith\(\s*['"]\.\s*['"]\s*\+\s*resolvedType/);
  });

  it('未命中 handler 时返回 404 且不做任何猜测', () => {
    const idx = src.indexOf("'/api/plugins/execute-command'");
    expect(idx).toBeGreaterThan(-1);
    const block = src.slice(idx, idx + 3000);
    expect(block).toContain('status(404)');
    expect(block).toMatch(/No handler registered for command type/);
    // resolvedType 现在是 type 的直接别名，不再被重新赋值
    expect(block).toMatch(/const resolvedType = type;/);
    expect(block).not.toMatch(/resolvedType = key/);
  });

  it('错误信息提示调用方应发送完整命名空间命令名', () => {
    const idx = src.indexOf("'/api/plugins/execute-command'");
    const block = src.slice(idx, idx + 3000);
    expect(block).toMatch(/fully-namespaced commandType/);
  });
});
