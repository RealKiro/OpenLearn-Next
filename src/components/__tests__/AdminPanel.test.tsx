import React from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AdminPanel } from '../AdminPanel';
import { usePluginHostStore } from '../../plugin-host/plugin-host-store';
import { useThemeStore } from '../../store/themeStore';
import { DEFAULT_LAYOUTS } from '../../../packages/core/themes/theme-spec';

const runtimePolicyResponse = {
  success: true,
  policies: {
    hookTelemetry: {
      enabled: true,
      storedValue: null,
      configSource: 'default',
      effect: 'new sessions',
    },
    httpAccessLog: {
      mode: 'errors',
      storedMode: null,
      modeSource: 'default',
      ignorePrefixes: [],
      storedIgnore: null,
      ignoreSource: 'default',
      slowMs: 1000,
      storedSlowMs: null,
      slowSource: 'default',
      effect: 'next request',
    },
    allowUnsigned: {
      allowByDefault: true,
      storedValue: null,
      configSource: 'default',
      effect: 'not full trust',
    },
    modePacks: {
      enabled: false,
      storedValue: null,
      configSource: 'default',
      showXueanTab: false,
      storedShowXueanTab: null,
      showXueanTabSource: 'default',
      effect: 'off by default',
    },
    communityInstall: {
      enabled: true,
      storedValue: null,
      configSource: 'default',
      effect: 'on by default',
    },
  },
  reservedEnvBoundaries: [{ key: 'LOG_REDACT', reason: '关闭脱敏会把口令写入日志。' }],
};

describe('AdminPanel (管理后台页面样式规范化与标签切换)', () => {
  const defaultProps = {
    currentUserId: 'usr_admin',
    currentUserRole: 'administrator' as const,
    lang: 'zh' as const,
    onLogout: vi.fn(),
    aiProviders: [
      {
        id: 'prov_1',
        name: 'Demo DeepSeek',
        api_url: 'https://api.deepseek.com/v1',
        model_name: 'deepseek-chat',
      },
    ],
    testingProviderId: null,
    onAIProvidersChanged: vi.fn(),
    siteInfo: {
      siteName: 'OpenLearn Next',
      slogan: 'Next-Gen Educational OS',
      logoUrl: null,
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    usePluginHostStore.setState({ extensionPoints: new Map() });
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url === '/api/users') {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve([
              {
                id: 'usr_admin',
                username: 'admin',
                name: '系统管理员',
                role: 'administrator',
                created_at: Date.now(),
                status: 'active',
              },
              {
                id: 'usr_teacher1',
                username: 'teacher1',
                name: '张老师',
                role: 'teacher',
                created_at: Date.now(),
                status: 'active',
              },
            ]),
        });
      }
      if (url === '/api/db-status') {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              status: 'connected',
              type: 'SQLite',
              pageSize: 4096,
              pageCount: 100,
              diskUsageBytes: 409600,
              diskUsageFriendly: '400 KB',
              sizeMb: 0.4,
              tableCount: 14,
              systemTableCount: 2,
              journalMode: 'wal',
              autoVacuum: 0,
              integrity: 'ok',
              freelistCount: 0,
              tables: [{ name: 'users', rows: 2 }],
              totalRows: 2,
              latencyMs: 1.2,
            }),
        });
      }
      if (url === '/api/admin/runtime-policies') {
        return Promise.resolve({ ok: true, json: () => Promise.resolve(runtimePolicyResponse) });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('renders within the unified card shell container (rounded-xl, border, shadow-sm)', () => {
    const { container } = render(<AdminPanel {...defaultProps} />);
    const root = container.querySelector('#admin_panel_root');
    expect(root).toBeTruthy();
    const classAttr = root?.getAttribute('class') || '';
    expect(classAttr).toContain('rounded-xl');
    expect(classAttr).toContain('shadow-sm');
    expect(classAttr).toContain('border-theme');
  });

  it('renders modern segmented pill tabs and switches active tabs', () => {
    render(<AdminPanel {...defaultProps} />);

    // Default tab: 用户管理
    expect(screen.getByText('用户管理')).toBeTruthy();
    expect(screen.getByPlaceholderText('检索姓名、教工用户名...')).toBeTruthy();

    // Switch to AI Config tab
    const aiProvidersTab = screen.getByText('AI 配置');
    fireEvent.click(aiProvidersTab);
    expect(screen.getByText('OpenAI 兼容 / 自定义模型 AI 提供商列表')).toBeTruthy();
    expect(screen.getByText('Demo DeepSeek')).toBeTruthy();

    // Switch to System Monitor tab
    const sqliteTab = screen.getByText('系统监控');
    fireEvent.click(sqliteTab);
    expect(screen.getByText('SQLite引擎状况')).toBeTruthy();

    // Switch to Site Settings tab
    const siteSettingsTab = screen.getByText('站点设置');
    fireEvent.click(siteSettingsTab);
    expect(screen.getByText('平台站点信息（名称 / 口号 / Logo）')).toBeTruthy();
    expect(screen.getByText('运行时策略（管理员）')).toBeTruthy();
  });

  it('实体表行数字典默认展开，点击标题后折叠', () => {
    const { container } = render(<AdminPanel {...defaultProps} />);

    fireEvent.click(screen.getByText('系统监控'));

    const toggle = screen.getByRole('button', { name: /SQLite 数据库实体列表与行数字典/ });
    const region = container.querySelector('#admin-sqlite-table-region');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(region?.hasAttribute('hidden')).toBe(false);

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(region?.hasAttribute('hidden')).toBe(true);
  });

  it('管理员看到自动生成密钥的警告，警告里没有密钥材料', async () => {
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url === '/api/system/encryption-status') {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              source: 'generated-file',
              autoGenerated: true,
              warning: '正在使用自动生成的密钥。建议设置 ENCRYPTION_KEY，并离线备份 storage/encryption-key。',
            }),
        });
      }
      if (url === '/api/users') {
        return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    });

    render(<AdminPanel {...defaultProps} />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('正在使用自动生成的加密密钥');
    expect(alert.textContent).toContain('离线备份');
    expect(alert.textContent).not.toMatch(/[0-9a-fA-F]{64}/);
  });

  it('switches to the AI config tab and keeps the primary button label', () => {
    render(<AdminPanel {...defaultProps} />);
    fireEvent.click(screen.getByText('AI 配置'));
    expect(screen.getByRole('button', { name: '添加 AI 提供商' })).toBeTruthy();
  });

  it('filters users by search query in the directory tab', async () => {
    render(<AdminPanel {...defaultProps} />);

    // Wait for users to load from mock fetch
    await screen.findByText('系统管理员');

    const searchInput = screen.getByPlaceholderText('检索姓名、教工用户名...');
    fireEvent.change(searchInput, { target: { value: '不存在的姓名' } });
    expect(await screen.findByText('未检索到任何符合条件的教师账户')).toBeTruthy();
  });

  it('renders and persists logoutClearSiteData setting in Site Settings tab', async () => {
    const putCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    global.fetch = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url === '/api/users') {
        return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
      }
      if (url === '/api/admin/runtime-policies') {
        return Promise.resolve({ ok: true, json: () => Promise.resolve(runtimePolicyResponse) });
      }
      if (url === '/api/site-settings' && init?.method === 'PUT') {
        putCalls.push({ url, body: JSON.parse(String(init.body || '{}')) });
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              ok: true,
              siteInfo: {
                siteName: 'OpenLearn Next',
                slogan: 'Next-Gen Educational OS',
                logoUrl: null,
                logoutClearSiteData: true,
              },
            }),
        });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    });

    render(<AdminPanel {...defaultProps} />);

    fireEvent.click(screen.getByText('站点设置'));
    const checkbox = await screen.findByLabelText(/登出时下发 Clear-Site-Data/);
    expect((checkbox as HTMLInputElement).checked).toBe(false);

    fireEvent.click(checkbox);
    expect((checkbox as HTMLInputElement).checked).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: /保存站点信息/ }));
    await vi.waitFor(() => {
      expect(putCalls).toHaveLength(1);
    });
    expect(putCalls[0].body.logoutClearSiteData).toBe(true);
  });

  it('renders and persists allowPublicStudentLookup setting in Site Settings tab', async () => {
    const putCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    global.fetch = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url === '/api/users') {
        return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
      }
      if (url === '/api/admin/runtime-policies') {
        return Promise.resolve({ ok: true, json: () => Promise.resolve(runtimePolicyResponse) });
      }
      if (url === '/api/site-settings' && init?.method === 'PUT') {
        putCalls.push({ url, body: JSON.parse(String(init.body || '{}')) });
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              ok: true,
              siteInfo: {
                siteName: 'OpenLearn Next',
                slogan: 'Next-Gen Educational OS',
                logoUrl: null,
                allowPublicStudentLookup: false,
              },
            }),
        });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    });

    render(<AdminPanel {...defaultProps} />);

    fireEvent.click(screen.getByText('站点设置'));
    const checkbox = (await screen.findByLabelText(/允许学生端登录页公开查询学号/)) as HTMLInputElement;
    expect(checkbox.checked).toBe(true);

    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: /保存站点信息/ }));
    await vi.waitFor(() => {
      expect(putCalls).toHaveLength(1);
    });
    expect(putCalls[0].body.allowPublicStudentLookup).toBe(false);
  });

  it('renders and persists apiBodyLimitMb setting in Site Settings tab', async () => {
    const putCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    global.fetch = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url === '/api/users') {
        return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
      }
      if (url === '/api/admin/runtime-policies') {
        return Promise.resolve({ ok: true, json: () => Promise.resolve(runtimePolicyResponse) });
      }
      if (url === '/api/site-settings' && init?.method === 'PUT') {
        putCalls.push({ url, body: JSON.parse(String(init.body || '{}')) });
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              ok: true,
              siteInfo: {
                siteName: 'OpenLearn Next',
                slogan: 'Next-Gen Educational OS',
                logoUrl: null,
              },
            }),
        });
      }
      if (url === '/api/site-settings') {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ apiBodyLimitMb: 6, questionImportMaxFileMb: 12 }),
        });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    });

    render(<AdminPanel {...defaultProps} />);

    fireEvent.click(screen.getByText('站点设置'));
    const input = (await screen.findByLabelText(/API 请求体上限/)) as HTMLInputElement;
    expect(input.value).toBe('6');
    expect(input.min).toBe('1');
    expect(input.max).toBe('50');

    const importInput = (await screen.findByLabelText(/题库导入文件上限/)) as HTMLInputElement;
    expect(importInput.value).toBe('12');
    expect(importInput.min).toBe('1');
    expect(importInput.max).toBe('20');

    fireEvent.change(input, { target: { value: '8' } });
    fireEvent.change(importInput, { target: { value: '15' } });
    fireEvent.click(screen.getByRole('button', { name: /保存站点信息/ }));
    await vi.waitFor(() => {
      expect(putCalls).toHaveLength(1);
    });
    expect(putCalls[0].body.apiBodyLimitMb).toBe(8);
    expect(putCalls[0].body.questionImportMaxFileMb).toBe(15);
  });

  it('initialModule 深链直接定位到指定模块', () => {
    render(<AdminPanel {...defaultProps} initialModule="site_settings" />);
    expect(screen.getByText('平台站点信息（名称 / 口号 / Logo）')).toBeTruthy();
    const active = screen.getByRole('button', { name: '站点设置' });
    expect(active.getAttribute('aria-current')).toBe('page');
  });

  it('主题声明 moduleOrder / hiddenModules 调整管理模块目录', () => {
    const admin = {
      ...DEFAULT_LAYOUTS.byView.administrator.admin,
      moduleOrder: ['site_settings', 'directory', 'ai_providers', 'sqlite', 'themes'],
      hiddenModules: ['ai_providers'],
    };
    useThemeStore.setState({
      resolvedLayouts: {
        ...DEFAULT_LAYOUTS,
        admin,
        byView: { teacher: { admin }, administrator: { admin } },
      },
    });
    try {
      const { container } = render(<AdminPanel {...defaultProps} />);
      const labels = Array.from(container.querySelectorAll('#admin_panel_root button')).map((b) =>
        b.textContent?.trim(),
      );
      const tabLabels = labels.filter((label) => ['用户管理', 'AI 配置', '系统监控', '站点设置'].includes(label ?? ''));
      expect(tabLabels).toEqual(['站点设置', '用户管理', '系统监控']);
      expect(screen.queryByText('AI 配置')).toBeNull();
    } finally {
      useThemeStore.setState({ resolvedLayouts: DEFAULT_LAYOUTS });
    }
  });

  it('action 模块（主题管理）未打开弹窗时与未激活页签同样式，不常驻主色高亮', () => {
    render(<AdminPanel {...defaultProps} />);
    const action = screen.getByRole('button', { name: '主题管理' });
    const inactiveTab = screen.getByRole('button', { name: '站点设置' });

    expect(inactiveTab.className).toContain('text-gray-500');
    expect(action.className).not.toContain('text-primary-theme');
    expect(action.className).toContain('text-gray-500');
  });

  it('插件 nav.item（group: admin）贡献的管理模块出现在页内目录', () => {
    usePluginHostStore.setState({
      extensionPoints: new Map([
        [
          'nav.item',
          [
            {
              id: 'ext_reports',
              label: '报表中心',
              pluginId: 'ext-demo',
              component: () => null,
              slotProps: { label: '报表中心', group: 'admin', position: 5, tab: 'ext-reports' },
            },
          ],
        ],
      ]) as any,
    });

    render(<AdminPanel {...defaultProps} />);
    const button = screen.getByRole('button', { name: '报表中心' });
    expect(button.getAttribute('type')).toBe('button');
    expect(button.getAttribute('aria-current')).toBeNull();
    fireEvent.click(button);
    expect(button.getAttribute('aria-current')).toBe('page');
  });

  it('renders pending registrations and approves them from the directory tab', async () => {
    const reviewCalls: string[] = [];
    global.fetch = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url === '/api/users') {
        return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
      }
      if (url === '/api/admin/registrations') {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              items: [
                {
                  id: 'usr_reg_1',
                  username: 'newteacher',
                  name: '李老师',
                  email: 'li@example.com',
                  registration_note: '语文教研组',
                  created_at: Date.now(),
                },
              ],
            }),
        });
      }
      if (url === '/api/admin/registrations/usr_reg_1/approve' && init?.method === 'POST') {
        reviewCalls.push('approve');
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ success: true }) });
      }
      if (url === '/api/admin/registrations/usr_reg_1/reject' && init?.method === 'POST') {
        reviewCalls.push('reject');
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ success: true }) });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    });

    render(<AdminPanel {...defaultProps} />);

    const chip = await screen.findByRole('button', { name: '待审核 1' });
    fireEvent.click(chip);

    expect(await screen.findByText('李老师')).toBeTruthy();
    expect(screen.getByText('li@example.com')).toBeTruthy();
    expect(screen.getByText('语文教研组')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '通过' }));
    await vi.waitFor(() => {
      expect(reviewCalls).toContain('approve');
    });
    expect(await screen.findByText(/注册申请已通过/)).toBeTruthy();
  });

  it('renders and persists allowTeacherRegistration setting in Site Settings tab', async () => {
    const putCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    global.fetch = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url === '/api/users') {
        return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
      }
      if (url === '/api/admin/registrations') {
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ items: [] }) });
      }
      if (url === '/api/admin/runtime-policies') {
        return Promise.resolve({ ok: true, json: () => Promise.resolve(runtimePolicyResponse) });
      }
      if (url === '/api/site-settings' && init?.method === 'PUT') {
        putCalls.push({ url, body: JSON.parse(String(init.body || '{}')) });
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              ok: true,
              siteInfo: {
                siteName: 'OpenLearn Next',
                slogan: 'Next-Gen Educational OS',
                logoUrl: null,
                allowTeacherRegistration: false,
              },
            }),
        });
      }
      if (url === '/api/site-settings') {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              siteName: 'OpenLearn Next',
              slogan: 'Next-Gen Educational OS',
              logoUrl: null,
              allowTeacherRegistration: true,
            }),
        });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    });

    render(<AdminPanel {...defaultProps} />);

    fireEvent.click(screen.getByText('站点设置'));
    const checkbox = (await screen.findByLabelText(/开放教师自助注册/)) as HTMLInputElement;
    expect(checkbox.checked).toBe(true);

    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: /保存站点信息/ }));
    await vi.waitFor(() => {
      expect(putCalls).toHaveLength(1);
    });
    expect(putCalls[0].body.allowTeacherRegistration).toBe(false);
  });
});
