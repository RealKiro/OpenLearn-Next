import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Puzzle,
  Code,
  Terminal,
  Upload,
  CheckCircle2,
  AlertTriangle,
  X,
  Sparkles,
  ExternalLink,
  Github,
  RefreshCw,
  Store,
  Database,
} from 'lucide-react';
import type { PluginCenterProps, OrphanDataItem } from './plugin-center/types';
import { PluginSettingsModal } from './PluginSettingsModal';
import { PluginInstallWizard } from './PluginInstallWizard';
import { PluginStorePanel } from './plugin-center/sub-views/PluginStorePanel';
import { PluginCommunityPanel } from './plugin-center/sub-views/PluginCommunityPanel';
import type { CommunityPlugin } from './plugin-center/sub-views/community-format';
import { PluginDevPanel } from './plugin-center/sub-views/PluginDevPanel';
import { PluginLogsPanel } from './plugin-center/sub-views/PluginLogsPanel';
import { PluginDataPanel } from './plugin-center/sub-views/PluginDataPanel';
import { PluginUninstallDialog } from './PluginUninstallDialog';
import { PluginSnapshotRollbackModal } from './PluginSnapshotRollbackModal';
import { excludeSystemPlugins } from './plugin-center/utils/pluginCenterUtils';
import { ExtensionPointRenderer } from '../plugin-host/extension-point-renderer';
import { usePluginHostStore } from '../plugin-host/plugin-host-store';
import { sanitizeHref } from '../../packages/core/security/url-safety.js';
export type { PluginType, PluginCenterProps } from './plugin-center/types';

/** 稳定的空数组：避免 zustand 选择器每次都返回新引用触发无限重渲染。 */
const EMPTY_TABS: ReadonlyArray<{ id: string; label: string }> = [];

export function PluginCenter({
  plugins,
  lang,
  isAdmin,
  storeTab,
  setStoreTab,
  pluginCode,
  setPluginCode,
  installingPlugin,
  onInstall,
  onZipUpload,
  onToggle,
  onDelete,
  orphanData = [],
  orphanDataLoading = false,
  fetchOrphanData,
  handleExportOrphanData,
  handlePurgeOrphanData,
  handleDownloadOrphanArchive,
}: PluginCenterProps & {
  orphanData?: OrphanDataItem[];
  orphanDataLoading?: boolean;
  fetchOrphanData?: () => Promise<void> | void;
  handleExportOrphanData?: (item: OrphanDataItem) => Promise<void> | void;
  handlePurgeOrphanData?: (item: OrphanDataItem) => Promise<void> | void;
  handleDownloadOrphanArchive?: (item: OrphanDataItem) => void;
}) {
  const [dismissMigration, setDismissMigration] = useState(false);
  const [selectedZipFile, setSelectedZipFile] = useState<File | null>(null);
  const [updateTargetPluginId, setUpdateTargetPluginId] = useState<string | null>(null);
  const updateFileInputRef = useRef<HTMLInputElement>(null);

  // 系统插件由宿主随启动预加载，既不能让用户停用/卸载，也不属于「已安装扩展」。
  // 在入口统一过滤，发现 / 社区 / 开发者三个子视图都不再出现系统插件。
  const visiblePlugins = useMemo(() => excludeSystemPlugins(plugins), [plugins]);

  // 插件贡献的自定义 tab（`plugin.center.tab`）—— 内建 tab 仍走硬编码分支，
  // 贡献 tab 只做入口与内容分发，不参与「发现/社区」的数据逻辑。
  const pluginCenterTabs = usePluginHostStore(
    (s) => (s.extensionPoints.get('plugin.center.tab') ?? EMPTY_TABS) as ReadonlyArray<{ id: string; label: string }>,
  );

  // 卸载确认（Issue #141）：触发卸载前先弹出数据策略选择对话框
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string; manifestId: string } | null>(null);

  const requestDelete = (id: string) => {
    const plugin = plugins.find((p) => p.id === id);
    let manifestId: string;
    try {
      manifestId = JSON.parse(plugin?.manifest ?? '{}')?.id ?? id;
    } catch {
      manifestId = id;
    }
    setDeleteTarget({ id, name: plugin?.name ?? manifestId, manifestId });
  };

  const [zipError, setZipError] = useState<string | null>(null);
  const [zipPreview, setZipPreview] = useState<{ name: string; id: string; version: string } | null>(null);
  const [zipProcessing, setZipProcessing] = useState(false);

  const [settingsPlugin, setSettingsPlugin] = useState<{ id: string; name: string; manifest: string } | null>(null);
  const [snapshotModalPlugin, setSnapshotModalPlugin] = useState<{
    id: string;
    name: string;
    version?: string;
    manifestId?: string;
  } | null>(null);

  const [marketMap, setMarketMap] = useState<Map<string, any>>(new Map());
  const [communityPlugins, setCommunityPlugins] = useState<CommunityPlugin[]>([]);
  const [oneClickUpdatingId, setOneClickUpdatingId] = useState<string | null>(null);
  const [checkingUpdateId, setCheckingUpdateId] = useState<string | null>(null);
  const [changelogModalPlugin, setChangelogModalPlugin] = useState<any | null>(null);
  const [updateToast, setUpdateToast] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;
    fetch('/api/plugins/market')
      .then((r) => r.json())
      .then((data) => {
        if (data?.success && Array.isArray(data.market) && isMounted) {
          const map = new Map<string, any>();
          for (const item of data.market) {
            map.set(item.manifestId, item);
          }
          setMarketMap(map);
        }
      })
      .catch(() => {});

    fetch('/api/plugins/community')
      .then((r) => r.json())
      .then((data) => {
        if (data?.success && Array.isArray(data.plugins) && isMounted) {
          setCommunityPlugins(data.plugins);
        }
      })
      .catch(() => {});

    return () => {
      isMounted = false;
    };
  }, []);

  // 合并「发现」Tab 自身更新检查结果与社区注册表发现的可更新插件，消除跨 Tab 更新盲区
  const { mergedMarketMap, communityUpdateCount, storeUpdateCount } = useMemo(() => {
    const merged = new Map<string, any>(marketMap);
    let communityUpdates = 0;

    for (const cp of communityPlugins) {
      if (!cp.hasUpdate) continue;
      communityUpdates += 1;
      const existing = merged.get(cp.id);
      if (!existing || !existing.hasUpdate) {
        merged.set(cp.id, {
          manifestId: cp.id,
          hasUpdate: true,
          latestVersion: cp.version,
          downloadUrl: cp.downloadUrl || null,
          releaseUrl: cp.homepage || cp.repository || null,
          changelog: (cp as CommunityPlugin & { changelog?: string | null }).changelog || cp.description || null,
          repository: cp.repository || cp.homepage || null,
          integrity: cp.integrity || undefined,
          signature: cp.signature || undefined,
          source: 'community',
        });
      } else if (!existing.downloadUrl && cp.downloadUrl) {
        merged.set(cp.id, {
          ...existing,
          downloadUrl: cp.downloadUrl,
          integrity: existing.integrity ?? cp.integrity ?? undefined,
          signature: existing.signature ?? cp.signature ?? undefined,
        });
      }
    }

    let storeUpdates = 0;
    for (const p of visiblePlugins) {
      let manifestId = p.id;
      try {
        const parsed = JSON.parse(p.manifest);
        if (parsed?.id) manifestId = parsed.id;
      } catch {
        /* ignore */
      }
      if (merged.get(manifestId)?.hasUpdate) storeUpdates += 1;
    }

    return {
      mergedMarketMap: merged,
      communityUpdateCount: communityUpdates,
      storeUpdateCount: storeUpdates,
    };
  }, [communityPlugins, marketMap, visiblePlugins]);

  // 社区插件安装完成后需要重新加载：插件的前端贡献点（导航/组件）是在
  // 启动时注册的，仅刷新列表不足以让新插件真正生效。与一键热更新保持一致。
  const handleCommunityInstalled = () => {
    setUpdateToast(
      lang === 'zh'
        ? '🎉 社区插件已安装，刷新页面后前端扩展点生效，正在刷新…'
        : '🎉 Community plugin installed, refreshing so frontend extension points take effect…',
    );
    setTimeout(() => window.location.reload(), 1200);
  };

  const handleCheckUpdate = async (pluginId: string, manifestId: string) => {
    setCheckingUpdateId(pluginId);
    try {
      const res = await fetch(`/api/plugins/${encodeURIComponent(pluginId)}/check-update`, {
        method: 'POST',
      }).then((r) => r.json());
      if (res?.success) {
        setMarketMap((prev) => {
          const next = new Map(prev);
          next.set(manifestId, { ...res, manifestId });
          return next;
        });
      }
    } catch {
      // ignore
    } finally {
      setCheckingUpdateId(null);
    }
  };

  const handleOneClickUpdate = async (pluginId: string, marketItem?: any) => {
    if (!marketItem?.downloadUrl) {
      const targetPlugin = plugins.find((p) => p.id === pluginId);
      setChangelogModalPlugin(
        targetPlugin ? { ...targetPlugin, marketItem } : { id: pluginId, name: pluginId, marketItem },
      );
      return;
    }
    setOneClickUpdatingId(pluginId);
    setUpdateToast(
      lang === 'zh' ? '正在创建更新前快照并执行一键热更新...' : 'Saving pre-update snapshot and hot-updating...',
    );

    try {
      const body = JSON.stringify({
        downloadUrl: marketItem.downloadUrl,
        ...(marketItem.integrity ? { integrity: marketItem.integrity } : {}),
        ...(marketItem.signature ? { signature: marketItem.signature } : {}),
      });
      const res = await fetch(`/api/plugins/${encodeURIComponent(pluginId)}/one-click-update`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      }).then((r) => r.json());

      if (res?.success) {
        setUpdateToast(
          lang === 'zh'
            ? `🎉 插件已热更新至 v${res.newVersion || marketItem.latestVersion || '最新版本'}（已保存更新前快照）！`
            : `🎉 Hot updated to v${res.newVersion || marketItem.latestVersion || 'latest'} (snapshot saved)!`,
        );
        setTimeout(() => window.location.reload(), 1200);
      } else if (res?.fallbackToClient && marketItem?.downloadUrl) {
        setUpdateToast(
          lang === 'zh'
            ? '服务端下载超时，切换至浏览器直传（仍会生成快照）...'
            : 'Server download timed out, switching to browser transfer (with snapshot)...',
        );
        try {
          const zipResp = await fetch(marketItem.downloadUrl);
          if (!zipResp.ok) {
            throw new Error(`HTTP ${zipResp.status}`);
          }
          const rawZipBytes = await zipResp.arrayBuffer();
          const uploadRes = await fetch(`/api/plugins/${encodeURIComponent(pluginId)}/update-zip-raw`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/octet-stream',
              'x-install-mode': 'update',
              'x-community-install': 'true',
              ...(marketItem.integrity ? { 'x-integrity': marketItem.integrity } : {}),
              ...(marketItem.signature ? { 'x-signature': marketItem.signature } : {}),
            },
            body: rawZipBytes,
          }).then((r) => r.json());
          if (uploadRes?.success) {
            setUpdateToast(
              lang === 'zh'
                ? `🎉 插件已热更新至 v${uploadRes.newVersion || marketItem.latestVersion || '最新版本'}（已保存更新前快照）！`
                : `🎉 Hot updated (snapshot saved)!`,
            );
            setTimeout(() => window.location.reload(), 1200);
          } else {
            setUpdateToast(`❌ 更新失败: ${uploadRes?.error || '客户端上传失败'}`);
            setTimeout(() => setUpdateToast(null), 4000);
          }
        } catch (e2: any) {
          setUpdateToast(`❌ 客户端下载失败: ${e2.message}`);
          setTimeout(() => setUpdateToast(null), 4000);
        }
      } else {
        setUpdateToast(`❌ 更新失败: ${res?.error || '受热更新包限制'}`);
        setTimeout(() => setUpdateToast(null), 4000);
      }
    } catch (e: any) {
      setUpdateToast(`❌ 一键热更新失败: ${e.message}`);
      setTimeout(() => setUpdateToast(null), 4000);
    } finally {
      setOneClickUpdatingId(null);
    }
  };

  const handleZipInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setSelectedZipFile(file);
    }
  };

  const hasLegacyPlugins = visiblePlugins.some((p) => (p as any).execution_mode === 'legacy');

  function MigrationPromptBanner() {
    return (
      <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 flex items-start justify-between mb-4">
        <div className="flex items-start gap-3">
          <AlertTriangle size={20} className="text-amber-500 shrink-0 mt-0.5" />
          <div>
            <h4 className="text-sm font-bold text-amber-800">
              {lang === 'zh' ? '发现可迁移的旧格式插件' : 'Legacy Plugin Detected'}
            </h4>
            <p className="text-xs text-amber-700 mt-1">
              {lang === 'zh'
                ? '该插件使用旧格式运行。上传新格式 ZIP 包以完成迁移，迁移后旧版本可安全卸载。'
                : 'This plugin runs in legacy mode. Upload a new-format ZIP package to migrate. The old version can be safely uninstalled afterwards.'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => document.getElementById('zip-plugin-uploader')?.click()}
            className="bg-amber-600 text-white hover:bg-amber-700 rounded-lg text-sm font-medium px-4 py-2 transition-colors cursor-pointer"
          >
            {lang === 'zh' ? '迁移到新格式' : 'Migrate to New Format'}
          </button>
          <button
            onClick={() => setDismissMigration(true)}
            className="text-amber-500 hover:text-amber-700 p-1 cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="flex-1 flex flex-col h-full overflow-y-auto">
        <div className="bg-white border text-gray-900 border-gray-200 rounded-2xl shadow flex flex-col overflow-hidden h-full">
          <div className="px-6 py-4 flex items-center justify-between border-b border-gray-100 bg-gray-50/50 shrink-0">
            <div className="flex items-center gap-6">
              <h2 className="font-bold text-gray-900 flex items-center gap-2 text-lg">
                <Puzzle size={20} className="text-indigo-600" />
                {lang === 'zh' ? 'Openlearn Next 插件中心' : 'Openlearn Next App Store'}
              </h2>
              <div className="flex bg-gray-200/50 p-1 rounded-lg">
                <button
                  onClick={() => setStoreTab('store')}
                  className={`px-4 py-1.5 text-sm font-medium rounded-md transition-colors flex items-center gap-1.5 cursor-pointer ${
                    storeTab === 'store'
                      ? 'bg-white shadow text-indigo-600 font-bold'
                      : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  <span>{lang === 'zh' ? '发现' : 'Discover'}</span>
                  {storeUpdateCount > 0 && (
                    <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-indigo-600 text-white leading-none">
                      {storeUpdateCount}
                    </span>
                  )}
                </button>
                <button
                  onClick={() => setStoreTab('community')}
                  className={`px-4 py-1.5 text-sm font-medium rounded-md transition-colors flex items-center gap-1.5 cursor-pointer ${
                    storeTab === 'community'
                      ? 'bg-white shadow text-indigo-600 font-bold'
                      : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  <Store size={14} /> <span>{lang === 'zh' ? '社区' : 'Community'}</span>
                  {communityUpdateCount > 0 && (
                    <span
                      data-testid="community-update-badge"
                      className="px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-amber-500 text-white leading-none"
                    >
                      {communityUpdateCount}
                    </span>
                  )}
                </button>
                <button
                  onClick={() => setStoreTab('dev')}
                  className={`px-4 py-1.5 text-sm font-medium rounded-md transition-colors flex items-center gap-1 cursor-pointer ${
                    storeTab === 'dev'
                      ? 'bg-white shadow text-indigo-600 font-bold'
                      : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  <Code size={14} /> {lang === 'zh' ? '开发者' : 'Developer'}
                </button>
                <button
                  onClick={() => setStoreTab('logs')}
                  className={`px-4 py-1.5 text-sm font-medium rounded-md transition-colors flex items-center gap-1 cursor-pointer ${
                    storeTab === 'logs'
                      ? 'bg-white shadow text-indigo-600 font-bold'
                      : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  <Terminal size={14} /> {lang === 'zh' ? '系统日志' : 'Logs'}
                </button>
                <button
                  onClick={() => setStoreTab('data')}
                  className={`px-4 py-1.5 text-sm font-medium rounded-md transition-colors flex items-center gap-1 cursor-pointer ${
                    storeTab === 'data'
                      ? 'bg-white shadow text-indigo-600 font-bold'
                      : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  <Database size={14} /> {lang === 'zh' ? '插件数据' : 'Data'}
                </button>
                {pluginCenterTabs.map((tab) => (
                  <button
                    key={tab.id}
                    data-testid={`plugin-center-tab-${tab.id}`}
                    onClick={() => setStoreTab(tab.id)}
                    className={`px-4 py-1.5 text-sm font-medium rounded-md transition-colors flex items-center gap-1 cursor-pointer ${
                      storeTab === tab.id
                        ? 'bg-white shadow text-indigo-600 font-bold'
                        : 'text-gray-600 hover:text-gray-900'
                    }`}
                  >
                    <Puzzle size={14} /> {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {storeTab === 'store' && (
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  className={`flex items-center gap-1.5 cursor-pointer text-xs font-semibold select-none transition-colors border rounded-lg px-3 py-1.5 shadow-sm ${
                    selectedZipFile
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                      : 'border-teal-200 bg-teal-50/50 text-teal-700 hover:border-teal-400 hover:bg-teal-50'
                  }`}
                  onClick={() => {
                    document.getElementById('zip-plugin-uploader')?.click();
                  }}
                >
                  {selectedZipFile ? (
                    <>
                      <CheckCircle2 size={14} className="text-emerald-500" />
                      <span className="max-w-[120px] truncate">{selectedZipFile.name}</span>
                    </>
                  ) : (
                    <>
                      <Upload size={14} />
                      <span>{lang === 'zh' ? '从 ZIP 安装' : 'Install from ZIP'}</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </div>

          <input
            type="file"
            accept=".zip"
            id="zip-plugin-uploader"
            className="hidden"
            onChange={(e) => {
              setUpdateTargetPluginId(null);
              handleZipInputChange(e);
            }}
          />
          <input
            ref={updateFileInputRef}
            type="file"
            accept=".zip"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) setSelectedZipFile(f);
              e.target.value = '';
            }}
          />

          {storeTab === 'store' ? (
            <PluginStorePanel
              plugins={visiblePlugins}
              lang={lang}
              isAdmin={isAdmin}
              marketMap={mergedMarketMap}
              checkingUpdateId={checkingUpdateId}
              oneClickUpdatingId={oneClickUpdatingId}
              handleCheckUpdate={handleCheckUpdate}
              handleOneClickUpdate={handleOneClickUpdate}
              setChangelogModalPlugin={setChangelogModalPlugin}
              setSettingsPlugin={setSettingsPlugin}
              onOpenSnapshots={setSnapshotModalPlugin}
              setUpdateTargetPluginId={setUpdateTargetPluginId}
              updateFileInputRef={updateFileInputRef}
              onToggle={onToggle}
              onDelete={requestDelete}
            />
          ) : storeTab === 'community' ? (
            <PluginCommunityPanel
              installedPlugins={visiblePlugins}
              lang={lang}
              canConfigure={isAdmin}
              onInstalled={handleCommunityInstalled}
              onRegistryLoaded={setCommunityPlugins}
            />
          ) : storeTab === 'logs' ? (
            <PluginLogsPanel lang={lang} />
          ) : storeTab === 'data' ? (
            <PluginDataPanel
              lang={lang}
              items={orphanData}
              loading={orphanDataLoading}
              onRefresh={() => void fetchOrphanData?.()}
              onExport={(item) => void handleExportOrphanData?.(item)}
              onPurge={(item) => void handlePurgeOrphanData?.(item)}
              onDownloadArchive={handleDownloadOrphanArchive}
            />
          ) : storeTab === 'dev' ? (
            <PluginDevPanel
              lang={lang}
              pluginCode={pluginCode}
              setPluginCode={setPluginCode}
              plugins={visiblePlugins}
              installingPlugin={installingPlugin}
              onInstall={onInstall}
              onToggle={onToggle}
              onDelete={requestDelete}
              setUpdateTargetPluginId={setUpdateTargetPluginId}
              updateFileInputRef={updateFileInputRef}
              setStoreTab={setStoreTab}
              zipError={zipError}
              setZipError={setZipError}
              zipPreview={zipPreview}
              setZipPreview={setZipPreview}
              zipProcessing={zipProcessing}
              hasLegacyPlugins={hasLegacyPlugins}
              dismissMigration={dismissMigration}
              MigrationPromptBanner={MigrationPromptBanner}
            />
          ) : (
            // 插件贡献的自定义 tab：只渲染当前激活的那一个（其余排除），
            // 避免所有贡献 tab 的内容同时挂在页面上。
            <ExtensionPointRenderer
              slot="plugin.center.tab"
              lang={lang}
              slotProps={{ activeTab: storeTab, lang }}
              excludeExtensionIds={pluginCenterTabs.filter((tab) => tab.id !== storeTab).map((tab) => tab.id)}
            />
          )}
        </div>
      </div>

      {settingsPlugin && (
        <PluginSettingsModal
          pluginId={settingsPlugin.id}
          pluginName={settingsPlugin.name}
          manifestStr={settingsPlugin.manifest}
          lang={lang}
          onClose={() => setSettingsPlugin(null)}
        />
      )}

      <PluginInstallWizard
        isOpen={!!selectedZipFile}
        onClose={() => {
          setSelectedZipFile(null);
          setUpdateTargetPluginId(null);
        }}
        lang={lang}
        file={selectedZipFile}
        lockedTargetPluginId={updateTargetPluginId}
        installedPlugins={plugins}
        onConfirmInstall={onZipUpload}
      />

      {changelogModalPlugin && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-gray-100 flex flex-col gap-4">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <div className="flex items-center gap-2">
                <Sparkles className="text-indigo-600" size={20} />
                <h3 className="text-base font-bold text-gray-900">
                  {changelogModalPlugin.name} {lang === 'zh' ? '版本更新说明' : 'Release Notes'}
                </h3>
              </div>
              <button
                onClick={() => setChangelogModalPlugin(null)}
                className="text-gray-400 hover:text-gray-600 p-1 rounded-lg hover:bg-gray-100 transition-colors"
              >
                <X size={18} />
              </button>
            </div>

            <div className="flex items-center justify-between bg-indigo-50/70 border border-indigo-100 rounded-xl p-3">
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono font-bold bg-white text-gray-600 px-2 py-0.5 rounded border border-gray-200">
                  v{changelogModalPlugin.version || '1.1.0'}
                </span>
                <span className="text-indigo-400 font-bold">➔</span>
                <span className="text-xs font-mono font-bold bg-indigo-600 text-white px-2 py-0.5 rounded shadow-sm">
                  v{changelogModalPlugin.marketItem?.latestVersion || '1.2.0'}
                </span>
              </div>
              {sanitizeHref(changelogModalPlugin.marketItem?.repository) && (
                <a
                  href={sanitizeHref(changelogModalPlugin.marketItem?.repository) as string}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1 text-xs font-mono text-indigo-600 hover:text-indigo-800 font-medium"
                >
                  <Github size={12} />
                  <span>Git Repo</span>
                  <ExternalLink size={10} />
                </a>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <h4 className="text-xs font-bold text-gray-700 uppercase tracking-wider">
                {lang === 'zh' ? '新特性与优化变更清单 (Changelog)' : "What's New"}
              </h4>
              <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3.5 text-xs text-slate-700 leading-relaxed font-mono whitespace-pre-wrap max-h-48 overflow-y-auto">
                {changelogModalPlugin.marketItem?.changelog ||
                  (lang === 'zh'
                    ? '1. 阶段式任务逻辑与自动化测试增强\n2. 前端轻量化与高可用平滑升级'
                    : '1. General enhancements and bug fixes')}
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-gray-100">
              <button
                onClick={() => setChangelogModalPlugin(null)}
                className="px-4 py-2 text-xs font-medium rounded-lg text-gray-600 hover:bg-gray-100 transition-colors cursor-pointer"
              >
                {lang === 'zh' ? '稍后再说' : 'Later'}
              </button>
              {changelogModalPlugin.marketItem?.downloadUrl ? (
                <button
                  onClick={() => {
                    const targetId = changelogModalPlugin.id;
                    const mItem = changelogModalPlugin.marketItem;
                    setChangelogModalPlugin(null);
                    handleOneClickUpdate(targetId, mItem);
                  }}
                  className="px-4 py-2 text-xs font-bold rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 text-white hover:from-blue-700 hover:to-indigo-700 shadow-md transition-all flex items-center gap-1.5 cursor-pointer"
                >
                  <span>🚀 {lang === 'zh' ? '立即一键热更新' : 'Update Now'}</span>
                </button>
              ) : (
                <div className="flex items-center gap-2 flex-wrap">
                  {sanitizeHref(
                    changelogModalPlugin.marketItem?.releaseUrl || changelogModalPlugin.marketItem?.repository,
                  ) && (
                    <a
                      href={
                        sanitizeHref(
                          changelogModalPlugin.marketItem?.releaseUrl || changelogModalPlugin.marketItem?.repository,
                        ) as string
                      }
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-2 text-xs font-semibold rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 flex items-center gap-1"
                    >
                      <span>{lang === 'zh' ? '前往 Release 页面下载' : 'Download from Release'}</span>
                      <ExternalLink size={12} />
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const targetId = changelogModalPlugin.id;
                      setChangelogModalPlugin(null);
                      setUpdateTargetPluginId(targetId);
                      updateFileInputRef.current?.click();
                    }}
                    className="px-3 py-2 text-xs font-semibold rounded-lg bg-amber-600 text-white hover:bg-amber-700 cursor-pointer flex items-center gap-1"
                  >
                    <Upload size={12} />
                    <span>{lang === 'zh' ? '上传 ZIP 更新' : 'Upload ZIP'}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {updateToast && (
        <div className="fixed bottom-6 right-6 z-50 bg-gray-900/90 backdrop-blur text-white text-xs font-medium px-4 py-3 rounded-xl shadow-2xl border border-gray-700/80 flex items-center gap-2">
          <RefreshCw size={14} className="text-indigo-400 animate-spin" />
          <span>{updateToast}</span>
        </div>
      )}

      {deleteTarget && (
        <PluginUninstallDialog
          pluginName={deleteTarget.name}
          manifestId={deleteTarget.manifestId}
          lang={lang}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={(dataPolicy) => {
            const target = deleteTarget;
            setDeleteTarget(null);
            onDelete(target.id, dataPolicy);
          }}
        />
      )}

      {snapshotModalPlugin && (
        <PluginSnapshotRollbackModal
          plugin={snapshotModalPlugin}
          lang={lang}
          onClose={() => setSnapshotModalPlugin(null)}
          onRolledBack={(res) => {
            setSnapshotModalPlugin(null);
            setUpdateToast(
              lang === 'zh'
                ? `已安全回滚至 v${res.restoredVersion}，正在刷新…`
                : `Rolled back safely to v${res.restoredVersion}, reloading…`,
            );
            setTimeout(() => window.location.reload(), 1000);
          }}
        />
      )}
    </>
  );
}
