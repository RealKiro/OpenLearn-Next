// @vitest-environment jsdom
/**
 * Issue IL0HAI：安装向导的平台版本适配预检。
 *
 * 判定在服务端（`GET /api/plugins/platform-compat`），向导只消费结论：
 * · 超范围 → 醒目警告 + 禁止安装（服务端必然拒绝，不该让用户走完流程才失败）；
 * · 未声明 → 中性提示，**不阻断**（兼容存量第三方包）；
 * · 预检失败 → 按「无法判定」处理，也不阻断（真正的门禁在安装接口）。
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import JSZip from 'jszip';
import { PluginInstallWizard } from '../PluginInstallWizard';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function zipFile(manifest: Record<string, unknown>): Promise<File> {
  const zip = new JSZip();
  zip.file('manifest.json', JSON.stringify(manifest));
  const buf = await zip.generateAsync({ type: 'arraybuffer' });
  return new File([buf], 'plugin.zip', { type: 'application/zip' });
}

function stubFetch(platformCompatResponse: unknown | (() => never)) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const target = String(url);
      if (target.includes('/api/admin/runtime-policies')) {
        return {
          ok: true,
          json: async () => ({ success: true, policies: { allowUnsigned: { allowByDefault: true } } }),
        };
      }
      if (target.includes('/api/plugins/platform-compat')) {
        if (typeof platformCompatResponse === 'function') (platformCompatResponse as () => never)();
        return { ok: true, json: async () => platformCompatResponse };
      }
      // isolation-policy / by-manifest 等
      return { ok: true, json: async () => ({ success: true, trusted: false, installed: false }) };
    }),
  );
}

const baseManifest = {
  id: 'ext-precheck',
  name: '预检示例',
  version: '1.0.0',
  description: 'demo',
};

describe('PluginInstallWizard · 平台版本适配预检', () => {
  it('服务端判定超范围时给出警告并禁止安装', async () => {
    stubFetch({
      success: true,
      platformVersion: '0.8.1',
      declared: true,
      range: '>=99.0.0',
      compatible: false,
      reason: 'incompatible',
    });

    render(
      <PluginInstallWizard
        isOpen
        lang="zh"
        file={await zipFile({ ...baseManifest, engines: { openlearn: '>=99.0.0' } })}
        onClose={() => undefined}
        onConfirmInstall={vi.fn(async () => undefined)}
      />,
    );

    expect(await screen.findByText('预检示例')).toBeTruthy();

    const banner = await screen.findByRole('alert');
    expect(banner.getAttribute('data-compat-state')).toBe('error');
    expect(banner.textContent).toContain('>=99.0.0');
    expect(banner.textContent).toContain('0.8.1');

    // 一键极速安装与最终确认都不可用
    await waitFor(() =>
      expect((screen.getByRole('button', { name: '一键极速安装' }) as HTMLButtonElement).disabled).toBe(true),
    );
  });

  it('未声明适配范围时给出中性提示但不阻断安装', async () => {
    stubFetch({
      success: true,
      platformVersion: '0.8.1',
      declared: false,
      range: null,
      compatible: null,
      reason: 'undeclared',
    });

    render(
      <PluginInstallWizard
        isOpen
        lang="zh"
        file={await zipFile(baseManifest)}
        onClose={() => undefined}
        onConfirmInstall={vi.fn(async () => undefined)}
      />,
    );

    expect(await screen.findByText('预检示例')).toBeTruthy();

    const banner = await screen.findByRole('status');
    expect(banner.getAttribute('data-compat-state')).toBe('warn');
    expect(banner.textContent).toContain('未声明适配的平台版本范围');
    // 没有阻断性告警
    expect(screen.queryByRole('alert')).toBeNull();
    await waitFor(() =>
      expect((screen.getByRole('button', { name: '一键极速安装' }) as HTMLButtonElement).disabled).toBe(false),
    );
  });

  it('预检请求失败时按「无法判定」处理，不阻断安装', async () => {
    stubFetch(() => {
      throw new Error('network down');
    });

    render(
      <PluginInstallWizard
        isOpen
        lang="zh"
        file={await zipFile({ ...baseManifest, engines: { openlearn: '>=0.1.0' } })}
        onClose={() => undefined}
        onConfirmInstall={vi.fn(async () => undefined)}
      />,
    );

    expect(await screen.findByText('预检示例')).toBeTruthy();
    expect(screen.queryByTestId('platform-compat-banner')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    await waitFor(() =>
      expect((screen.getByRole('button', { name: '一键极速安装' }) as HTMLButtonElement).disabled).toBe(false),
    );
  });

  it('声明范围满足当前平台时展示区间且不阻断', async () => {
    stubFetch({
      success: true,
      platformVersion: '0.8.1',
      declared: true,
      range: '>=0.8.0',
      compatible: true,
    });

    render(
      <PluginInstallWizard
        isOpen
        lang="zh"
        file={await zipFile({ ...baseManifest, engines: { openlearn: '>=0.8.0' } })}
        onClose={() => undefined}
        onConfirmInstall={vi.fn(async () => undefined)}
      />,
    );

    expect(await screen.findByText('预检示例')).toBeTruthy();
    const banner = await screen.findByTestId('platform-compat-banner');
    expect(banner.getAttribute('data-compat-state')).toBe('ok');
    expect(banner.textContent).toContain('>=0.8.0');
  });
});
