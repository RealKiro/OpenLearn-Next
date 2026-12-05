import React, { useMemo, useState, useEffect } from 'react';
import { Shield, Sparkles, AlertTriangle, ChevronLeft, ChevronRight, X, Loader2, CheckCircle, Zap } from 'lucide-react';
import JSZip from 'jszip';
import { classifyNetHostProposals } from '../../packages/core/plugin-host/plugin-grants';
import { PlatformCompatBadge } from './plugin-center/PlatformCompatBadge';
import type { PlatformCompat } from '../types/platform-compat';

export type ZipInstallOptions = {
  mode: 'install' | 'update';
  targetPluginId?: string;
  allowDowngrade?: boolean;
  /** 管理员显式批准 manifest 里 auth:false 的路由。默认不批准。 */
  approvePublicRoutes?: boolean;
  /** 管理员确认清单申请的能力。通配符仍然不会被授予。 */
  approveCapabilities?: boolean;
  /**
   * 管理员确认清单申请的出站域名（R-02）。
   *
   * 清单里的 `network.outbound` 只是申请：不勾选则运行时按「零白名单」处理，
   * 插件的出站请求会被拒（fail-closed）。回环/私有/通配符即使勾选也不会被授予。
   */
  approveNetworkHosts?: boolean;
  /**
   * 当站点策略收紧后，管理员对本包未签名风险的逐次确认。
   * 仅在确认未签名本地 ZIP 时传 true；签名包不得设置。
   */
  allowUnsigned?: boolean;
};

type SandboxChoice = 'worker' | 'inline' | 'process';

interface InstalledPluginSummary {
  id: string;
  name: string;
  status: string;
  manifest: string;
  version?: string;
  /** 服务端求值后的实际隔离档（`inline` / `worker` / `process`），用于升级回填。 */
  isolation_mode?: string;
}

/** 把服务端下发的档位字符串收窄成向导可用的单选值。 */
function toSandboxChoice(raw: unknown): SandboxChoice | null {
  return raw === 'inline' || raw === 'worker' || raw === 'process' ? raw : null;
}

interface PluginInstallWizardProps {
  isOpen: boolean;
  onClose: () => void;
  lang: 'zh' | 'en';
  file: File | null;
  /** When set, wizard is locked to updating this DB plugin id (card "Update"). */
  lockedTargetPluginId?: string | null;
  installedPlugins?: InstalledPluginSummary[];
  onConfirmInstall: (file: File, executionMode: SandboxChoice, opts?: ZipInstallOptions) => Promise<void>;
}

interface DetectedExtensionPoint {
  slot: string;
  id: string;
  label: string;
  source: 'manifest' | 'frontend';
}

/** Decode JS string-literal escapes produced by bundlers (\uXXXX, \u{...}, \xXX, \\). */
function decodeJsStringLiteral(raw: string): string {
  return raw
    .replace(/\\u\{([0-9a-fA-F]+)\}/g, (_, hex: string) => {
      try {
        return String.fromCodePoint(parseInt(hex, 16));
      } catch {
        return _;
      }
    })
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\x([0-9a-fA-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, '\t')
    .replace(/\\r/g, '\r')
    .replace(/\\'/g, "'")
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\');
}

function pickLabel(entry: Record<string, unknown> | null | undefined, fallback: string): string {
  if (!entry) return fallback;
  for (const key of ['label', 'name', 'title', 'displayName'] as const) {
    const value = entry[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return fallback;
}

/** Collect extension points declared in manifest.contributes / classroomTools (UTF-8, preferred). */
function extractFromManifest(manifest: any): DetectedExtensionPoint[] {
  if (!manifest || typeof manifest !== 'object') return [];
  const panels: DetectedExtensionPoint[] = [];
  const seen = new Set<string>();

  const push = (slot: string, id: string, label: string) => {
    const key = `${slot}::${id}`;
    if (seen.has(key)) return;
    seen.add(key);
    panels.push({ slot, id, label: label || id || slot, source: 'manifest' });
  };

  const contributes = manifest.contributes;
  if (contributes && typeof contributes === 'object') {
    for (const [slot, configs] of Object.entries(contributes)) {
      if (!Array.isArray(configs)) continue;
      for (const raw of configs) {
        const entry = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
        const id = typeof entry.id === 'string' ? entry.id : '?';
        push(slot, id, pickLabel(entry, id));
      }
    }
  }

  // Legacy classroomTools → classroom.tool
  if (Array.isArray(manifest.classroomTools)) {
    for (const raw of manifest.classroomTools) {
      const entry = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      const id = typeof entry.id === 'string' ? entry.id : '?';
      push('classroom.tool', id, pickLabel(entry, id));
    }
  }

  return panels;
}

/** Static-analyze frontend.js registerExtensionPoint calls; decode \uXXXX labels. */
function extractFromFrontendJs(jsContent: string): DetectedExtensionPoint[] {
  if (!jsContent) return [];
  const panels: DetectedExtensionPoint[] = [];
  // Allow nested braces up to one level so multi-field configs still match
  const epRegex = /registerExtensionPoint\s*\(\s*['"]([^'"]+)['"]\s*,\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g;
  let match: RegExpExecArray | null;
  while ((match = epRegex.exec(jsContent)) !== null) {
    const slot = decodeJsStringLiteral(match[1]);
    const configStr = match[2];
    const idMatch = configStr.match(/\bid\s*:\s*['"]([^'"]*)['"]/);
    const labelMatch = configStr.match(/\blabel\s*:\s*['"]([^'"]*)['"]/);
    const nameMatch = configStr.match(/\bname\s*:\s*['"]([^'"]*)['"]/);
    const id = decodeJsStringLiteral(idMatch?.[1] || '?');
    const rawLabel = labelMatch?.[1] ?? nameMatch?.[1] ?? id;
    panels.push({
      slot,
      id,
      label: decodeJsStringLiteral(rawLabel) || id || slot,
      source: 'frontend',
    });
  }
  return panels;
}

function mergeExtensionPoints(
  fromManifest: DetectedExtensionPoint[],
  fromFrontend: DetectedExtensionPoint[],
): DetectedExtensionPoint[] {
  const merged = new Map<string, DetectedExtensionPoint>();
  // Manifest first (authoritative UTF-8 labels)
  for (const p of fromManifest) {
    merged.set(`${p.slot}::${p.id}`, p);
  }
  // Frontend fills gaps / richer runtime registrations
  for (const p of fromFrontend) {
    const key = `${p.slot}::${p.id}`;
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, p);
      continue;
    }
    // Prefer a human label from either side; keep manifest source if present
    const betterLabel =
      existing.label && existing.label !== existing.id && existing.label !== existing.slot ? existing.label : p.label;
    merged.set(key, { ...existing, label: betterLabel || existing.label });
  }
  return Array.from(merged.values());
}

const TEACHER_SLOTS = new Set([
  'teacher.tab',
  'teacher.dashboard.widget',
  'workspace.view',
  'classroom.tool',
  'command.palette',
]);
const STUDENT_SLOTS = new Set(['student.view', 'student.dashboard.widget']);

function coerceSemver(v: string | undefined | null): string {
  if (!v || typeof v !== 'string') return '0.0.0';
  const m = v.trim().match(/(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  if (!m) return '0.0.0';
  return `${m[1]}.${m[2] || '0'}.${m[3] || '0'}`;
}

function compareSemver(a: string, b: string): number {
  const pa = coerceSemver(a)
    .split('.')
    .map((x) => parseInt(x, 10));
  const pb = coerceSemver(b)
    .split('.')
    .map((x) => parseInt(x, 10));
  for (let i = 0; i < 3; i++) {
    if (pa[i] < pb[i]) return -1;
    if (pa[i] > pb[i]) return 1;
  }
  return 0;
}

export function PluginInstallWizard({
  isOpen,
  onClose,
  lang,
  file,
  onConfirmInstall,
  lockedTargetPluginId = null,
  installedPlugins = [],
}: PluginInstallWizardProps) {
  const [step, setStep] = useState(0);
  const [manifest, setManifest] = useState<any>(null);
  const [capabilities, setCapabilities] = useState<string[]>([]);
  const [zipFiles, setZipFiles] = useState<Array<{ name: string; size: number }>>([]);
  const [contributes, setContributes] = useState<any>(null);
  const [hasFrontend, setHasFrontend] = useState(false);
  const [agreedToTerms, setAgreedToTerms] = useState(false);
  const [executionMode, setExecutionMode] = useState<SandboxChoice>('process');
  /**
   * 服务端对这个 manifest.id 的信任结论。
   *
   * - `'unknown'`：还没问到 / 问失败 —— 一律按**不可信**展示（fail-closed）。
   * - `'trusted'`：命中 `OPENLEARN_TRUSTED_INLINE_PLUGINS` 或内置目录，可选三档。
   * - `'untrusted'`：固定子进程，只展示锁定说明。
   *
   * 前端不自己猜：判定在服务端（`GET /api/plugins/isolation-policy`），否则要么
   * 撒谎（单选可选但安装时必被改写），要么把选项焊死（此前硬编码
   * `trustedInProcess = false`，UI 里永远装不出 inline）。
   */
  const [isolationTrust, setIsolationTrust] = useState<'unknown' | 'trusted' | 'untrusted'>('unknown');
  const [approvePublicRoutes, setApprovePublicRoutes] = useState(false);
  const [approveCapabilities, setApproveCapabilities] = useState(false);
  const [approveNetworkHosts, setApproveNetworkHosts] = useState(false);
  const [zipObj, setZipObj] = useState<JSZip | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [progressMsg, setProgressMsg] = useState('');
  const [progressPct, setProgressPct] = useState(0);

  // Extension-point preview state (static analysis — not a live sandbox)
  const [previewRole, setPreviewRole] = useState<'teacher' | 'student'>('teacher');
  const [registeredPanels, setRegisteredPanels] = useState<DetectedExtensionPoint[]>([]);
  const [previewLoading, setPreviewLoading] = useState(false);

  // Upgrade detection
  const [existingInstall, setExistingInstall] = useState<{
    pluginId: string;
    name: string;
    version: string;
    status: string;
    isSystem: boolean;
    manifestId: string;
  } | null>(null);
  const [allowDowngrade, setAllowDowngrade] = useState(false);
  const [confirmInUse, setConfirmInUse] = useState(false);
  const [zipHasSignature, setZipHasSignature] = useState(false);
  const [allowUnsignedByDefault, setAllowUnsignedByDefault] = useState(true);
  const [acknowledgeUnsigned, setAcknowledgeUnsigned] = useState(false);
  /**
   * 平台版本适配结论（Issue IL0HAI）。
   *
   * `null` = 还没问到 / 问失败 —— 视为「无法判定」，**不阻断安装**
   * （真正的拦截发生在安装接口，前端不替服务端做决定）。
   */
  const [platformCompat, setPlatformCompat] = useState<PlatformCompat | null>(null);

  useEffect(() => {
    if (isOpen && file) {
      setStep(0);
      setManifest(null);
      setPlatformCompat(null);
      setCapabilities([]);
      setContributes(null);
      setHasFrontend(false);
      setAgreedToTerms(false);
      setExecutionMode('process');
      setIsolationTrust('unknown');
      setApprovePublicRoutes(false);
      setZipObj(null);
      setError(null);
      setRegisteredPanels([]);
      setZipFiles([]);
      setPreviewRole('teacher');
      setExistingInstall(null);
      setAllowDowngrade(false);
      setConfirmInUse(false);
      setZipHasSignature(false);
      setAcknowledgeUnsigned(false);
      setAllowUnsignedByDefault(true);
      parseZip(file);
      void loadUnsignedPolicy();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, file]);

  const parseZip = async (zipFile: File) => {
    setProcessing(true);
    setError(null);
    try {
      const zip = await JSZip.loadAsync(zipFile);
      setZipObj(zip);
      setZipHasSignature(Boolean(zip.file('signature.json')));

      const manifestFile = zip.file('manifest.json');
      if (!manifestFile) {
        throw new Error(lang === 'zh' ? 'ZIP 包中缺少 manifest.json 声明文件' : 'manifest.json missing in ZIP package');
      }

      const content = await manifestFile.async('string');
      const parsed = JSON.parse(content);

      if (!parsed.id || !parsed.name) {
        throw new Error(
          lang === 'zh' ? 'manifest.json 缺少必填字段 id 或 name' : 'manifest.json missing required id or name field',
        );
      }

      setManifest(parsed);
      setCapabilities(parsed.capabilitiesProposed || []);
      setContributes(parsed.contributes || null);
      setHasFrontend(!!zip.file('frontend.js'));

      // Seed extension points from manifest immediately (UTF-8 labels)
      setRegisteredPanels(extractFromManifest(parsed));

      // 上传的 ZIP 默认请求子进程。是否允许主进程/Worker 由服务端信任策略决定。
      setExecutionMode('process');

      // Detect same-id install for upgrade path
      await Promise.all([
        detectExistingInstall(parsed),
        resolveIsolationTrust(parsed.id),
        resolvePlatformCompat(parsed.engines?.openlearn),
      ]);
    } catch (err: any) {
      setError(err.message || 'ZIP parse error');
    } finally {
      setProcessing(false);
    }
  };

  const loadUnsignedPolicy = async () => {
    try {
      const res = await fetch('/api/admin/runtime-policies');
      const body = await res.json().catch(() => null);
      if (res.ok && typeof body?.policies?.allowUnsigned?.allowByDefault === 'boolean') {
        setAllowUnsignedByDefault(body.policies.allowUnsigned.allowByDefault);
      }
    } catch {
      /* 保留历史默认（允许未签名），上传时仍由服务端门禁裁决 */
    }
  };

  /**
   * 升级回填：把该插件**当前实际**的隔离档预先选上。
   *
   * 否则管理员每次升级都会被默认的“子进程隔离”覆盖回去 —— 受信 inline 插件
   * 就是这样被静默降档的。不可信时 UI 走锁定态，回填值不参与上报。
   */
  const prefillExecutionMode = (current: unknown) => {
    const choice = toSandboxChoice(current);
    if (choice) setExecutionMode(choice);
  };

  /**
   * 问服务端：这个 manifest.id 允许以什么隔离档运行。
   *
   * 任何失败（非 200 / 403 / 网络错误 / 字段缺失）一律留不可信态 —— 宁可少给
   * 一个选项，也不能让 UI 承诺一个服务端必然会改写的档位。
   */
  const resolveIsolationTrust = async (manifestId: string) => {
    setIsolationTrust('unknown');
    try {
      const res = await fetch(`/api/plugins/isolation-policy?manifestId=${encodeURIComponent(manifestId)}`);
      if (!res.ok) return;
      const data = await res.json();
      setIsolationTrust(data?.success === true && data?.trusted === true ? 'trusted' : 'untrusted');
    } catch {
      /* 保留 unknown → 按不可信展示 */
    }
  };

  /**
   * 问服务端：这个包声明的平台版本范围，当前平台满足吗（Issue IL0HAI）。
   *
   * 判定只在服务端做（`packages/core/plugin-host/platform-compat.ts` 是唯一真相源）：
   * 前端自行 semver.satisfies 会变成第二份实现，还得把 semver 打进浏览器包。
   *
   * 任何失败（403 / 网络错误 / 字段缺失）一律留 `null`（无法判定）——
   * 不阻断安装，真正的拦截在安装接口（`PLUGIN_ENGINE_INCOMPATIBLE`）。
   * range 为空时也会问一次，好把「未声明适配版本」这件事显式展示出来，
   * 而不是让它静默看起来「没问题」。
   */
  const resolvePlatformCompat = async (range: unknown) => {
    setPlatformCompat(null);
    const declared = typeof range === 'string' && range.trim().length > 0 ? range.trim() : '';
    try {
      const qs = declared ? `?range=${encodeURIComponent(declared)}` : '';
      const res = await fetch(`/api/plugins/platform-compat${qs}`);
      if (!res.ok) return;
      const data = await res.json().catch(() => null);
      if (data?.success !== true) return;
      setPlatformCompat({
        declared: data.declared === true,
        range: typeof data.range === 'string' ? data.range : null,
        platformVersion: typeof data.platformVersion === 'string' ? data.platformVersion : '',
        compatible: data.compatible === true ? true : data.compatible === false ? false : null,
        reason: data.reason,
        message: typeof data.message === 'string' ? data.message : undefined,
      });
    } catch {
      /* 保留 null —— 无法判定不等于不兼容 */
    }
  };

  const detectExistingInstall = async (parsed: any) => {
    setExistingInstall(null);
    setAllowDowngrade(false);
    setConfirmInUse(false);
    if (!parsed?.id) return;

    // Card "Update": lock to a specific plugin row
    if (lockedTargetPluginId) {
      const local = installedPlugins.find((p) => p.id === lockedTargetPluginId);
      let localManifest: any;
      try {
        localManifest = local ? JSON.parse(local.manifest) : null;
      } catch {
        localManifest = null;
      }
      if (localManifest?.id && localManifest.id !== parsed.id) {
        setError(
          lang === 'zh'
            ? `ZIP 的插件 ID（${parsed.id}）与当前卡片（${localManifest.id}）不一致，无法更新。`
            : `ZIP manifest.id (${parsed.id}) does not match this plugin (${localManifest.id}).`,
        );
        return;
      }
      setExistingInstall({
        pluginId: lockedTargetPluginId,
        name: local?.name || localManifest?.name || parsed.name,
        version: local?.version || localManifest?.version || '0.0.0',
        status: local?.status || 'unknown',
        isSystem: false,
        manifestId: parsed.id,
      });
      prefillExecutionMode(local?.isolation_mode);
      return;
    }

    // Prefer local list (already loaded in Plugin Center)
    const fromList = installedPlugins.find((p) => {
      try {
        return JSON.parse(p.manifest)?.id === parsed.id;
      } catch {
        return false;
      }
    });
    if (fromList) {
      let m: any;
      try {
        m = JSON.parse(fromList.manifest);
      } catch {
        m = {};
      }
      setExistingInstall({
        pluginId: fromList.id,
        name: fromList.name || m.name || parsed.name,
        version: fromList.version || m.version || '0.0.0',
        status: fromList.status,
        isSystem: false,
        manifestId: parsed.id,
      });
      prefillExecutionMode(fromList.isolation_mode);
      return;
    }

    // Fallback API lookup
    try {
      const res = await fetch(`/api/plugins/by-manifest/${encodeURIComponent(parsed.id)}`);
      const data = await res.json();
      if (data?.success && data.installed) {
        if (data.isSystem) {
          setError(lang === 'zh' ? '系统核心插件禁止通过插件中心更新。' : 'System plugins cannot be updated here.');
          return;
        }
        setExistingInstall({
          pluginId: data.pluginId,
          name: data.name,
          version: data.version || '0.0.0',
          status: data.status,
          isSystem: !!data.isSystem,
          manifestId: parsed.id,
        });
        prefillExecutionMode(data.isolationMode);
      }
    } catch (e) {
      console.warn('Failed to detect existing plugin install', e);
    }
  };

  // Enrich extension-point list when entering the preview step
  useEffect(() => {
    if (step !== 3 || !zipObj) return;

    let cancelled = false;
    (async () => {
      setPreviewLoading(true);
      try {
        const frontendJsFile = zipObj.file('frontend.js');
        const jsContent = frontendJsFile ? await frontendJsFile.async('string') : '';
        const fromManifest = extractFromManifest(manifest);
        const fromFrontend = extractFromFrontendJs(jsContent);
        if (cancelled) return;
        setRegisteredPanels(mergeExtensionPoints(fromManifest, fromFrontend));

        setZipFiles([
          {
            name: 'index.js',
            size: zipObj.file('index.js') ? (await zipObj.file('index.js')!.async('string')).length : 0,
          },
          { name: 'frontend.js', size: jsContent.length },
          {
            name: 'manifest.json',
            size: zipObj.file('manifest.json') ? (await zipObj.file('manifest.json')!.async('string')).length : 0,
          },
        ]);
      } catch (e) {
        console.warn('Extension point preview failed:', e);
      } finally {
        if (!cancelled) setPreviewLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [step, zipObj, manifest, hasFrontend]);

  const filteredPanels = useMemo(() => {
    const slotSet = previewRole === 'teacher' ? TEACHER_SLOTS : STUDENT_SLOTS;
    const matched = registeredPanels.filter((p) => slotSet.has(p.slot));
    // If role filter empties the list, fall back to all so user still sees detections
    return matched.length > 0 ? matched : registeredPanels;
  }, [registeredPanels, previewRole]);

  // 信任结论只由服务端给；未知（含问失败）按不可信处理。
  const trustedInProcess = isolationTrust === 'trusted';
  // 不可信时一律上报 process —— 即使 UI 状态里残留了别的值。
  const effectiveMode: SandboxChoice = trustedInProcess ? executionMode : 'process';

  const isUpgrade = !!existingInstall;
  const isDowngrade = isUpgrade && compareSemver(manifest?.version || '0.0.0', existingInstall!.version) < 0;
  const isInUse =
    isUpgrade &&
    existingInstall!.status === 'active' &&
    (registeredPanels.some((p) =>
      ['classroom.tool', 'student.view', 'teacher.tab', 'workspace.view'].includes(p.slot),
    ) ||
      !!(manifest?.classroomTools && manifest.classroomTools.length > 0) ||
      !!(manifest?.contributes && Object.keys(manifest.contributes).length > 0));

  const needsUnsignedAck = !zipHasSignature && allowUnsignedByDefault === false;

  const canProceedInstall = (() => {
    if (!file || !manifest) return false;
    if (existingInstall?.isSystem) return false;
    // Issue IL0HAI：超出声明的适配范围时服务端必然拒绝，不该让用户走完流程才失败。
    if (platformCompat?.compatible === false) return false;
    if (isDowngrade && !allowDowngrade) return false;
    if (isInUse && !confirmInUse) return false;
    if (needsUnsignedAck && !acknowledgeUnsigned) return false;
    return true;
  })();

  const unsignedInstallOpts = {
    allowUnsigned: needsUnsignedAck && acknowledgeUnsigned,
  };

  const handleInstall = async () => {
    if (!file || !canProceedInstall) return;
    setInstalling(true);
    setError(null);
    setProgressPct(10);
    setProgressMsg(
      lang === 'zh'
        ? isUpgrade
          ? '正在上传并更新...'
          : '正在上传并安装...'
        : isUpgrade
          ? 'Uploading and updating...'
          : 'Uploading and installing...',
    );
    try {
      await onConfirmInstall(file, effectiveMode, {
        mode: isUpgrade ? 'update' : 'install',
        targetPluginId: existingInstall?.pluginId,
        allowDowngrade: isDowngrade ? allowDowngrade : false,
        approvePublicRoutes,
        approveCapabilities,
        approveNetworkHosts,
        ...unsignedInstallOpts,
      });
      setProgressPct(100);
      setProgressMsg(lang === 'zh' ? (isUpgrade ? '更新完成' : '安装完成') : isUpgrade ? 'Updated' : 'Complete');
      onClose();
    } catch (e: any) {
      console.error(e);
      setError(
        e?.message ||
          (lang === 'zh' ? (isUpgrade ? '更新失败' : '安装失败') : isUpgrade ? 'Update failed' : 'Installation failed'),
      );
      setProgressPct(0);
      setProgressMsg('');
    } finally {
      setInstalling(false);
    }
  };

  const handleExpressInstall = async () => {
    if (!file || processing || installing) return;
    if (needsUnsignedAck && !acknowledgeUnsigned) {
      return;
    }
    // Issue IL0HAI：极速安装同样不能绕过平台版本适配判定。
    // 服务端必然拒绝不兼容的包，让用户「一路点到底才失败」是纯损失。
    if (platformCompat?.compatible === false) {
      return;
    }
    setAgreedToTerms(true);
    setAllowDowngrade(true);
    setConfirmInUse(true);

    setInstalling(true);
    setError(null);
    setProgressPct(20);
    setProgressMsg(
      lang === 'zh'
        ? isUpgrade
          ? '极速同意全套授权，正在更新...'
          : '极速同意全套授权，正在安装...'
        : isUpgrade
          ? 'Express approving terms & updating...'
          : 'Express approving terms & installing...',
    );
    try {
      await onConfirmInstall(file, effectiveMode, {
        mode: isUpgrade ? 'update' : 'install',
        targetPluginId: existingInstall?.pluginId,
        allowDowngrade: true,
        approvePublicRoutes: true,
        approveCapabilities: true,
        approveNetworkHosts: true,
        ...unsignedInstallOpts,
      });
      setProgressPct(100);
      setProgressMsg(lang === 'zh' ? (isUpgrade ? '更新完成' : '安装完成') : isUpgrade ? 'Updated' : 'Complete');
      onClose();
    } catch (e: any) {
      console.error(e);
      setError(
        e?.message ||
          (lang === 'zh' ? (isUpgrade ? '更新失败' : '安装失败') : isUpgrade ? 'Update failed' : 'Installation failed'),
      );
      setProgressPct(0);
      setProgressMsg('');
    } finally {
      setInstalling(false);
    }
  };

  if (!isOpen) return null;

  /**
   * 出站域名：把清单声明分成「可批准」与「永远不可批准（带原因）」。
   *
   * 复用宿主的 `classifyNetHostProposals`，而不是在前端再写一份规则 ——
   * 前端与运行时对「什么算合法域名」的判断一旦分叉，界面就会显示一堆
   * 看起来能批准、实际授权表永远不接受的项。
   */
  const outboundProposals = classifyNetHostProposals(
    Array.isArray(manifest?.network?.outbound) ? manifest.network.outbound : [],
  );
  const outboundHosts = outboundProposals.filter((v) => v.approvable).map((v) => v.host as string);
  const blockedOutboundHosts = outboundProposals
    .filter((v) => !v.approvable)
    .map((v) => ({ raw: v.raw, reason: v.reason || '' }));

  // Determine risk profile of capability with full row color coding
  const getRiskBadge = (cap: string) => {
    const high = ['db:schema', 'management:write', 'network:access'];
    const med = ['whiteboard:write', 'vfs:write', 'lesson:write', 'class:write'];

    if (high.includes(cap)) {
      return {
        level: 'high' as const,
        label: lang === 'zh' ? '🔴 高危' : '🔴 High',
        desc:
          lang === 'zh'
            ? '可读写数据库、获取网络数据，存在敏感信息暴露与跨站点数据隐患。'
            : 'Can read/write DB or access network, sensitive data risk.',
        rowClass: 'bg-rose-50/80 border-rose-200/90 hover:border-rose-300 shadow-2xs text-rose-950',
        badgeClass: 'bg-rose-100 text-rose-700 border-rose-200 font-extrabold',
        codeClass: 'bg-white border-rose-200 text-rose-900',
        descClass: 'text-rose-800/90',
      };
    }
    if (med.includes(cap)) {
      return {
        level: 'medium' as const,
        label: lang === 'zh' ? '🟡 中危' : '🟡 Medium',
        desc:
          lang === 'zh'
            ? '可在课表、白板中进行绘制修改或写入局部业务持久化数据。'
            : 'Can write to whiteboards or control course schedules.',
        rowClass: 'bg-amber-50/80 border-amber-200/90 hover:border-amber-300 shadow-2xs text-amber-950',
        badgeClass: 'bg-amber-100 text-amber-800 border-amber-200 font-extrabold',
        codeClass: 'bg-white border-amber-200 text-amber-900',
        descClass: 'text-amber-800/90',
      };
    }
    return {
      level: 'low' as const,
      label: lang === 'zh' ? '🟢 低危' : '🟢 Low',
      desc:
        lang === 'zh'
          ? '常规的基础界面弹窗与局域隔离存储能力，安全可信。'
          : 'Basic UI elements or isolated local storage.',
      rowClass: 'bg-emerald-50/70 border-emerald-200/90 hover:border-emerald-300 shadow-2xs text-emerald-950',
      badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200 font-extrabold',
      codeClass: 'bg-white border-emerald-200 text-emerald-900',
      descClass: 'text-emerald-800/90',
    };
  };

  return (
    <div
      className="fixed inset-0 bg-slate-900/60 backdrop-blur-2xs flex items-center justify-center overflow-y-auto select-none"
      style={{ zIndex: 9999 }}
    >
      <div className="bg-white border border-slate-200 shadow-2xl rounded-2xl w-full max-w-2xl p-6 md:p-7 relative flex flex-col justify-between max-h-[90vh]">
        {/* Header */}
        <div className="flex justify-between items-center border-b border-slate-100 pb-4 shrink-0">
          <h2 className="font-extrabold text-base md:text-lg text-slate-800 flex items-center gap-2">
            <Shield className="text-indigo-600 animate-pulse" size={20} />
            {lang === 'zh'
              ? `${isUpgrade ? '三方插件更新向导' : '三方插件安装向导'} (${step + 1}/5)`
              : `${isUpgrade ? 'Plugin Update Wizard' : 'Plugin Setup Wizard'} (${step + 1}/5)`}
          </h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-650 cursor-pointer">
            <X size={18} />
          </button>
        </div>

        {/* Core Wizard step content */}
        <div className="flex-1 overflow-y-auto py-5 min-h-[300px]">
          {processing ? (
            <div className="flex flex-col items-center justify-center py-20 text-indigo-600 gap-2">
              <Loader2 size={36} className="animate-spin" />
              <span className="text-sm font-semibold">
                {lang === 'zh' ? '正在解压并审计文件...' : 'Extracting and auditing package...'}
              </span>
            </div>
          ) : error ? (
            <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-red-700 flex items-start gap-2.5">
              <AlertTriangle size={18} className="shrink-0 mt-0.5" />
              <div>
                <h4 className="font-bold text-sm">{lang === 'zh' ? '校验未通过，安装中断' : 'Verification Failed'}</h4>
                <p className="text-xs mt-1 leading-relaxed">{error}</p>
              </div>
            </div>
          ) : (
            <>
              {/* Step 1: Validation metadata */}
              {step === 0 && manifest && (
                <div className="flex flex-col gap-4">
                  <div className="bg-indigo-50/50 border border-indigo-100 rounded-xl p-4 flex gap-4">
                    <div className="w-12 h-12 bg-indigo-600 text-white rounded-lg flex items-center justify-center shrink-0 shadow-sm font-bold text-lg uppercase">
                      {manifest.name.charAt(0)}
                    </div>
                    <div>
                      <h3 className="font-extrabold text-slate-900 text-base">{manifest.name}</h3>
                      <p className="text-xs font-mono text-gray-500 mt-1">
                        ID: {manifest.id} | v{manifest.version || '1.0.0'}
                      </p>
                    </div>
                  </div>
                  <div>
                    <h4 className="font-bold text-slate-700 text-xs mb-1.5">
                      {lang === 'zh' ? '功能描述' : 'Description'}
                    </h4>
                    <p className="text-xs text-gray-600 leading-relaxed bg-slate-50 border border-slate-100 p-3 rounded-lg font-medium">
                      {manifest.description ||
                        (lang === 'zh' ? '该插件暂无详细描述信息。' : 'No description provided for this plugin.')}
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-4 mt-2">
                    <div className="border border-slate-100 rounded-xl p-3 bg-slate-50/30">
                      <span className="text-xs text-gray-400 block font-semibold">
                        {lang === 'zh' ? '主程序入口' : 'Main Entry'}
                      </span>
                      <span className="text-xs font-bold text-slate-700 font-mono mt-0.5 block">
                        {manifest.main || 'index.js'}
                      </span>
                    </div>
                    <div className="border border-slate-100 rounded-xl p-3 bg-slate-50/30">
                      <span className="text-xs text-gray-400 block font-semibold">
                        {lang === 'zh' ? '前端沙箱包' : 'Frontend UI Asset'}
                      </span>
                      <span
                        className={`text-xs font-bold mt-0.5 block ${hasFrontend ? 'text-indigo-600' : 'text-gray-500'}`}
                      >
                        {hasFrontend
                          ? lang === 'zh'
                            ? '包含 (frontend.js)'
                            : 'Included (frontend.js)'
                          : lang === 'zh'
                            ? '无'
                            : 'None'}
                      </span>
                    </div>
                  </div>

                  {existingInstall && (
                    <div
                      className={`mt-1 rounded-xl border p-4 ${
                        isDowngrade ? 'border-red-200 bg-red-50/50' : 'border-amber-200 bg-amber-50/40'
                      }`}
                    >
                      <h4 className="text-xs font-extrabold text-slate-800 mb-2">
                        {lang === 'zh'
                          ? '检测到已安装同一插件 — 将执行原地更新'
                          : 'Same plugin already installed — in-place update'}
                      </h4>
                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div className="bg-white/70 border border-slate-100 rounded-lg p-2">
                          <div className="text-slate-400 font-semibold">{lang === 'zh' ? '当前版本' : 'Installed'}</div>
                          <div className="font-bold text-slate-800 mt-0.5">
                            {existingInstall.name}
                            <span className="font-mono text-slate-500 ml-1">v{existingInstall.version}</span>
                          </div>
                          <div className="text-xs text-slate-400 mt-1 font-mono">
                            {existingInstall.status === 'active'
                              ? lang === 'zh'
                                ? '状态: 运行中'
                                : 'status: active'
                              : lang === 'zh'
                                ? '状态: 未启用'
                                : 'status: inactive'}
                          </div>
                        </div>
                        <div className="bg-white/70 border border-slate-100 rounded-lg p-2">
                          <div className="text-slate-400 font-semibold">{lang === 'zh' ? 'ZIP 新版本' : 'Package'}</div>
                          <div className="font-bold text-slate-800 mt-0.5">
                            {manifest.name}
                            <span className="font-mono text-indigo-600 ml-1">v{manifest.version || '0.0.0'}</span>
                          </div>
                          <div className="text-xs text-slate-400 mt-1">
                            {lang === 'zh' ? '保留配置 / 业务数据 / UUID' : 'Keeps config, data & UUID'}
                          </div>
                        </div>
                      </div>
                      {isDowngrade && (
                        <label className="mt-3 flex items-start gap-2 text-xs font-bold text-red-700 cursor-pointer">
                          <input
                            type="checkbox"
                            className="mt-0.5"
                            checked={allowDowngrade}
                            onChange={(e) => setAllowDowngrade(e.target.checked)}
                          />
                          <span>
                            {lang === 'zh'
                              ? `确认强制降级：v${existingInstall.version} → v${manifest.version || '0.0.0'}（可能不兼容）`
                              : `Force downgrade v${existingInstall.version} → v${manifest.version || '0.0.0'} (may be incompatible)`}
                          </span>
                        </label>
                      )}
                      {isInUse && (
                        <label className="mt-2 flex items-start gap-2 text-xs font-bold text-amber-800 cursor-pointer">
                          <input
                            type="checkbox"
                            className="mt-0.5"
                            checked={confirmInUse}
                            onChange={(e) => setConfirmInUse(e.target.checked)}
                          />
                          <span>
                            {lang === 'zh'
                              ? '该插件当前为启用状态且声明了课堂/教学扩展点，热更新可能导致课中 UI 短暂异常。我已知晓并继续。'
                              : 'Plugin is active with classroom UI contributions. Hot-update may briefly disrupt live class UI. I understand.'}
                          </span>
                        </label>
                      )}
                    </div>
                  )}

                  {/* Issue IL0HAI：平台版本适配结论（服务端判定）。 */}
                  <PlatformCompatBadge compat={platformCompat} lang={lang} variant="banner" />

                  {needsUnsignedAck && (
                    <div
                      className="rounded-xl border border-red-200 bg-red-50/70 p-3"
                      data-testid="unsigned-plugin-ack"
                    >
                      <p className="text-xs font-extrabold text-red-800">
                        {lang === 'zh'
                          ? '未签名本地插件：当前站点策略已收紧'
                          : 'Unsigned local plugin: site policy is tightened'}
                      </p>
                      <p className="text-xs text-red-700 mt-1 leading-relaxed">
                        {lang === 'zh'
                          ? '此 ZIP 不含 signature.json。允许未签名不等于全信任，也不会绕过签名错误、公钥、网络限制、权限或沙箱。请逐次确认后再安装。一键极速安装不能跳过此项。'
                          : 'This ZIP has no signature.json. Allowing unsigned packages is not full trust and cannot bypass signature errors, public keys, network limits, permissions, or the sandbox. Confirm each upload. Express install cannot skip this.'}
                      </p>
                      <label className="mt-2 flex items-start gap-2 text-xs font-bold text-red-800 cursor-pointer">
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={acknowledgeUnsigned}
                          onChange={(e) => setAcknowledgeUnsigned(e.target.checked)}
                        />
                        <span>
                          {lang === 'zh'
                            ? '我已了解未签名包的风险，并确认本次上传该未签名本地插件。'
                            : 'I understand the unsigned-package risk and confirm this unsigned local upload.'}
                        </span>
                      </label>
                    </div>
                  )}
                </div>
              )}

              {/* Step 2: Capabilities / Permissions */}
              {step === 1 && (
                <div className="flex flex-col gap-4">
                  <p className="text-xs text-slate-500 font-medium mb-1">
                    {lang === 'zh'
                      ? '此插件申请了以下系统权限，请仔细评估安装后可能产生的风控隐患：'
                      : 'This plugin requests the following capabilities, please review carefully:'}
                  </p>

                  {capabilities.length === 0 ? (
                    <div className="text-center p-8 bg-emerald-50 border border-emerald-100 rounded-xl text-emerald-700 font-bold text-xs">
                      {lang === 'zh'
                        ? '✓ 该插件未申请任何敏感系统权限，可安全安装。'
                        : '✓ This plugin requires no system capabilities, very safe.'}
                    </div>
                  ) : (
                    <div className="space-y-3 max-h-[220px] overflow-y-auto pr-1">
                      {capabilities.map((cap) => {
                        const risk = getRiskBadge(cap);
                        return (
                          <div
                            key={cap}
                            className={`border rounded-xl p-3.5 flex flex-col gap-1 transition-all ${risk.rowClass}`}
                          >
                            <div className="flex items-center justify-between">
                              <span
                                className={`font-mono text-xs font-bold rounded px-2 py-0.5 shadow-2xs ${risk.codeClass}`}
                              >
                                {cap}
                              </span>
                              <span className={`text-xs px-2 py-0.5 rounded-md border ${risk.badgeClass}`}>
                                {risk.label}
                              </span>
                            </div>
                            <p className={`text-xs leading-relaxed font-medium mt-1 ${risk.descClass}`}>{risk.desc}</p>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {capabilities.length > 0 && (
                    <label className="flex items-start gap-2 border border-orange-100 rounded-xl p-3 bg-orange-50/30 cursor-pointer mt-2 text-xs text-orange-850 font-bold leading-normal">
                      <input
                        type="checkbox"
                        checked={agreedToTerms}
                        onChange={(e) => setAgreedToTerms(e.target.checked)}
                        className="mt-0.5 w-3.5 h-3.5 rounded text-orange-600 border-orange-300 focus:ring-orange-500 cursor-pointer shrink-0"
                      />
                      <span>
                        {lang === 'zh'
                          ? '我已了解并信任此插件的提供商，愿意授予上述高级系统权限。'
                          : 'I trust the developer and agree to grant all requested capabilities.'}
                      </span>
                    </label>
                  )}
                </div>
              )}

              {/* Step 3: Extension points contributes */}
              {step === 2 && (
                <div className="flex flex-col gap-4">
                  <p className="text-xs text-slate-500 font-medium">
                    {lang === 'zh'
                      ? '插件将向系统注册并扩展以下槽位（Slots）与自定义命令：'
                      : 'The plugin will inject UI slots or register custom commands:'}
                  </p>

                  <div className="border border-slate-150/65 rounded-xl p-4 bg-slate-50/50 space-y-4">
                    {contributes ? (
                      <>
                        {contributes.teacher?.dashboard?.widget && (
                          <div className="text-xs">
                            <span className="font-bold text-slate-700 block mb-1">插槽: 教师端侧栏卡片</span>
                            <span className="text-gray-500 font-mono">
                              teacher.dashboard.widget → {contributes.teacher.dashboard.widget}
                            </span>
                          </div>
                        )}
                        {contributes.student?.view && (
                          <div className="text-xs">
                            <span className="font-bold text-slate-700 block mb-1">插槽: 学生答题看板</span>
                            <span className="text-gray-500 font-mono">student.view → {contributes.student.view}</span>
                          </div>
                        )}

                        {manifest.capabilitiesProposed && manifest.capabilitiesProposed.length > 0 && (
                          <div className="text-xs border-t border-slate-100 pt-3">
                            <span className="font-bold text-slate-700 block mb-1">
                              {lang === 'zh' ? '注册指令集' : 'Commands Registered'}
                            </span>
                            <div className="flex gap-1.5 flex-wrap">
                              {manifest.capabilitiesProposed.map((c: string) => (
                                <span
                                  key={c}
                                  className="bg-indigo-50 border border-indigo-150/60 rounded px-1.5 py-0.5 text-indigo-700 font-mono"
                                >
                                  {c.replace(':write', '.create')}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="text-center text-xs text-slate-400 italic py-6">
                        {lang === 'zh'
                          ? '此插件没有提供任何额外的槽位注册项。'
                          : 'This plugin contributes no extension points.'}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Step 4: Detected extension points (static preview) */}
              {step === 3 && (
                <div className="flex flex-col gap-3 h-full">
                  <div className="flex items-center justify-between shrink-0 gap-3">
                    <p className="text-xs text-slate-500 font-semibold">
                      {lang === 'zh'
                        ? '检测到的扩展点（静态分析预览）：'
                        : 'Detected extension points (static analysis):'}
                    </p>
                    <div className="flex bg-slate-100 p-0.5 rounded-lg border border-slate-200 shrink-0">
                      <button
                        type="button"
                        onClick={() => setPreviewRole('teacher')}
                        className={`px-3 py-1 rounded-md text-xs font-bold transition-all cursor-pointer ${
                          previewRole === 'teacher'
                            ? 'bg-white shadow text-indigo-650'
                            : 'text-slate-550 hover:text-slate-800'
                        }`}
                      >
                        {lang === 'zh' ? '教师端相关' : 'Teacher slots'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewRole('student')}
                        className={`px-3 py-1 rounded-md text-xs font-bold transition-all cursor-pointer ${
                          previewRole === 'student'
                            ? 'bg-white shadow text-indigo-650'
                            : 'text-slate-550 hover:text-slate-800'
                        }`}
                      >
                        {lang === 'zh' ? '学生端相关' : 'Student slots'}
                      </button>
                    </div>
                  </div>

                  <div className="border border-slate-200/80 rounded-xl p-4 bg-slate-50/50 flex-grow overflow-auto min-h-[220px] max-h-[300px]">
                    <div className="h-full bg-white rounded-lg p-4 border border-slate-100 shadow-sm">
                      {previewLoading ? (
                        <div className="flex flex-col items-center justify-center h-full gap-2 text-indigo-600">
                          <Loader2 size={22} className="animate-spin" />
                          <span className="text-xs font-semibold">
                            {lang === 'zh' ? '正在分析扩展点…' : 'Analyzing extension points…'}
                          </span>
                        </div>
                      ) : filteredPanels.length === 0 ? (
                        <div className="flex items-center justify-center h-full text-center text-xs text-slate-400 italic px-4">
                          {lang === 'zh'
                            ? '未检测到扩展点注册（manifest.contributes / frontend.js）。'
                            : 'No extension points detected in manifest or frontend.js.'}
                        </div>
                      ) : (
                        <div className="flex flex-col gap-3">
                          <div className="text-xs font-semibold text-slate-500">
                            {lang === 'zh'
                              ? `共 ${filteredPanels.length} 项（按「${previewRole === 'teacher' ? '教师端' : '学生端'}」筛选）`
                              : `${filteredPanels.length} item(s) for ${previewRole} view`}
                          </div>
                          <ul className="space-y-2">
                            {filteredPanels.map((p) => (
                              <li
                                key={`${p.source}-${p.slot}-${p.id}`}
                                className="flex items-start justify-between gap-3 rounded-lg border border-slate-100 bg-slate-50/60 px-3 py-2"
                              >
                                <div className="min-w-0">
                                  <div className="text-sm font-bold text-slate-800 truncate">{p.label}</div>
                                  <div className="text-xs text-slate-500 font-mono mt-0.5 truncate">
                                    {p.slot}
                                    {p.id && p.id !== '?' ? ` · ${p.id}` : ''}
                                  </div>
                                </div>
                                <span
                                  className={`shrink-0 text-xs font-semibold px-1.5 py-0.5 rounded border ${
                                    p.source === 'manifest'
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-100'
                                      : 'bg-indigo-50 text-indigo-700 border-indigo-100'
                                  }`}
                                >
                                  {p.source === 'manifest' ? (lang === 'zh' ? 'manifest' : 'manifest') : 'frontend.js'}
                                </span>
                              </li>
                            ))}
                          </ul>
                          {zipFiles.length > 0 && (
                            <div className="pt-2 border-t border-slate-100">
                              <div className="text-xs font-semibold text-slate-400 mb-1">
                                {lang === 'zh' ? '包内文件' : 'Package files'}
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {zipFiles.map((f) => (
                                  <span
                                    key={f.name}
                                    className="text-xs font-mono bg-white border border-slate-150 rounded px-1.5 py-0.5 text-slate-600"
                                  >
                                    {f.name}
                                    {f.size > 0 ? ` (${Math.max(1, Math.round(f.size / 1024))} KB)` : ''}
                                  </span>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 text-xs text-gray-550 font-medium shrink-0 bg-indigo-50/40 p-2 border border-indigo-100/40 rounded-lg">
                    <Sparkles size={11} className="text-indigo-600" />
                    <span>
                      {lang === 'zh'
                        ? '此步骤为静态扫描结果，不会执行插件代码。中文标签已从 JS 转义序列还原；优先展示 manifest 声明，frontend.js 作为补充。'
                        : 'Static scan only — plugin code is not executed. Unicode escapes in JS labels are decoded; manifest entries take priority over frontend.js.'}
                    </span>
                  </div>
                </div>
              )}

              {/* Step 5: Sandbox config */}
              {step === 4 && (
                <div className="flex flex-col gap-4">
                  {/* Issue IL0HAI：平台版本适配结论（服务端判定）。 */}
                  <PlatformCompatBadge compat={platformCompat} lang={lang} variant="banner" />

                  {needsUnsignedAck && (
                    <div
                      className="rounded-xl border border-red-200 bg-red-50/70 p-3"
                      data-testid="unsigned-plugin-ack"
                    >
                      <p className="text-xs font-extrabold text-red-800">
                        {lang === 'zh'
                          ? '未签名本地插件：当前站点策略已收紧'
                          : 'Unsigned local plugin: site policy is tightened'}
                      </p>
                      <p className="text-xs text-red-700 mt-1 leading-relaxed">
                        {lang === 'zh'
                          ? '此 ZIP 不含 signature.json。允许未签名不等于全信任，也不会绕过签名错误、公钥、网络限制、权限或沙箱。请逐次确认后再安装。一键极速安装不能跳过此项。'
                          : 'This ZIP has no signature.json. Allowing unsigned packages is not full trust and cannot bypass signature errors, public keys, network limits, permissions, or the sandbox. Confirm each upload. Express install cannot skip this.'}
                      </p>
                      <label className="mt-2 flex items-start gap-2 text-xs font-bold text-red-800 cursor-pointer">
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={acknowledgeUnsigned}
                          onChange={(e) => setAcknowledgeUnsigned(e.target.checked)}
                        />
                        <span>
                          {lang === 'zh'
                            ? '我已了解未签名包的风险，并确认本次上传该未签名本地插件。'
                            : 'I understand the unsigned-package risk and confirm this unsigned local upload.'}
                        </span>
                      </label>
                    </div>
                  )}
                  {existingInstall && (
                    <div
                      className={`rounded-xl border p-3 text-xs ${
                        isDowngrade ? 'border-red-200 bg-red-50/60' : 'border-amber-200 bg-amber-50/50'
                      }`}
                    >
                      <div className="font-extrabold text-slate-800 mb-1">
                        {lang === 'zh'
                          ? `更新确认：v${existingInstall.version} → v${manifest?.version || '0.0.0'}`
                          : `Update: v${existingInstall.version} → v${manifest?.version || '0.0.0'}`}
                      </div>
                      <div className="text-slate-600">
                        {lang === 'zh'
                          ? '将原地替换代码与静态资源，保留 UUID、配置与业务数据。'
                          : 'Replaces code/assets in place. UUID, config and data are preserved.'}
                      </div>
                      {isDowngrade && (
                        <label className="mt-2 flex items-start gap-2 font-bold text-red-700 cursor-pointer">
                          <input
                            type="checkbox"
                            className="mt-0.5"
                            checked={allowDowngrade}
                            onChange={(e) => setAllowDowngrade(e.target.checked)}
                          />
                          <span>{lang === 'zh' ? '确认强制降级' : 'Confirm forced downgrade'}</span>
                        </label>
                      )}
                      {isInUse && (
                        <label className="mt-2 flex items-start gap-2 font-bold text-amber-800 cursor-pointer">
                          <input
                            type="checkbox"
                            className="mt-0.5"
                            checked={confirmInUse}
                            onChange={(e) => setConfirmInUse(e.target.checked)}
                          />
                          <span>{lang === 'zh' ? '已知晓课中热更新风险' : 'I accept live-class hot-update risk'}</span>
                        </label>
                      )}

                      {!canProceedInstall && (
                        <p className="mt-2 text-red-600 font-semibold">
                          {lang === 'zh'
                            ? '请先完成上方确认项后再更新。'
                            : 'Complete the confirmation checks above before updating.'}
                        </p>
                      )}
                    </div>
                  )}
                  <p className="text-xs text-slate-500 font-medium">
                    {isolationTrust === 'trusted'
                      ? lang === 'zh'
                        ? '该插件的 id 已在服务端受信名单（OPENLEARN_TRUSTED_INLINE_PLUGINS 或内置目录），可选执行隔离档位：'
                        : 'This id is on the server-side trusted list (OPENLEARN_TRUSTED_INLINE_PLUGINS or the built-in directory); you may choose the isolation tier:'
                      : lang === 'zh'
                        ? '设置该插件启动时的执行隔离：'
                        : 'Choose how this plugin is isolated at startup:'}
                  </p>

                  {!trustedInProcess ? (
                    <div
                      data-testid="wizard-isolation-lock"
                      className="border border-sky-200 bg-sky-50/70 rounded-xl p-4 text-xs text-sky-950 leading-relaxed"
                    >
                      <h4 className="font-extrabold text-sm">
                        {lang === 'zh' ? '子进程隔离（已锁定）' : 'Child-process isolation (locked)'}
                      </h4>
                      <p className="mt-1">
                        {lang === 'zh'
                          ? '上传的包固定以独立子进程运行，不继承密钥类环境变量。id 前缀不能证明它是内置插件。只有内置目录或 OPENLEARN_TRUSTED_INLINE_PLUGINS 白名单里的包才可以进程内运行，而且那一步由服务端决定。'
                          : 'Uploaded packages stay in a child process and do not inherit secret environment variables. An id prefix does not make a package built-in. Only the built-in directory or OPENLEARN_TRUSTED_INLINE_PLUGINS can run in-process, and the server makes that decision.'}
                      </p>
                      <p className="mt-2 text-sky-900/80">
                        {lang === 'zh'
                          ? '需要主进程或 Worker 运行？把该包的 manifest.id 加进 OPENLEARN_TRUSTED_INLINE_PLUGINS 并重启服务，然后重新选择档位。'
                          : 'Need in-process or worker execution? Add this package’s manifest.id to OPENLEARN_TRUSTED_INLINE_PLUGINS, restart the server, then re-select the tier.'}
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <label
                        className={`border rounded-xl p-4 flex gap-3 cursor-pointer transition-all ${
                          executionMode === 'process'
                            ? 'bg-indigo-50/40 border-indigo-300 shadow-xs'
                            : 'border-slate-150 hover:border-indigo-200 bg-white'
                        }`}
                      >
                        <input
                          type="radio"
                          name="sandbox_mode"
                          checked={executionMode === 'process'}
                          onChange={() => setExecutionMode('process')}
                          className="mt-1 w-4 h-4 text-indigo-600 border-gray-300 focus:ring-indigo-500 cursor-pointer shrink-0"
                        />
                        <div>
                          <h4 className="font-extrabold text-xs md:text-sm text-slate-800">
                            {lang === 'zh' ? '子进程隔离' : 'Child-process isolation'}
                          </h4>
                          <p className="text-xs text-slate-550 mt-1 leading-normal font-medium">
                            {lang === 'zh'
                              ? '独立进程，最小环境变量。崩溃与堆上限止于该进程。'
                              : 'Separate process with a minimal environment. Crashes and the heap cap stay in that process.'}
                          </p>
                        </div>
                      </label>
                      <label
                        className={`border rounded-xl p-4 flex gap-3 cursor-pointer transition-all ${
                          executionMode === 'worker'
                            ? 'bg-indigo-50/40 border-indigo-300 shadow-xs'
                            : 'border-slate-150 hover:border-indigo-200 bg-white'
                        }`}
                      >
                        <input
                          type="radio"
                          name="sandbox_mode"
                          checked={executionMode === 'worker'}
                          onChange={() => setExecutionMode('worker')}
                          className="mt-1 w-4 h-4 text-indigo-600 border-gray-300 focus:ring-indigo-500 cursor-pointer shrink-0"
                        />
                        <div>
                          <h4 className="font-extrabold text-xs md:text-sm text-slate-800">
                            {lang === 'zh' ? 'Worker 线程（仅受信内置）' : 'Worker thread (trusted built-ins only)'}
                          </h4>
                          <p className="text-xs text-slate-550 mt-1 leading-normal font-medium">
                            {lang === 'zh'
                              ? '同进程的 worker_threads，会看到宿主环境变量。只适合明确受信任的内置插件。'
                              : 'Same-process worker_threads. It can see host environment variables. Trusted built-ins only.'}
                          </p>
                        </div>
                      </label>
                      <label
                        className={`border rounded-xl p-4 flex gap-3 cursor-pointer transition-all ${
                          executionMode === 'inline'
                            ? 'bg-indigo-50/40 border-indigo-300 shadow-xs'
                            : 'border-slate-150 hover:border-indigo-200 bg-white'
                        }`}
                      >
                        <input
                          type="radio"
                          name="sandbox_mode"
                          checked={executionMode === 'inline'}
                          onChange={() => setExecutionMode('inline')}
                          className="mt-1 w-4 h-4 text-indigo-600 border-gray-300 focus:ring-indigo-500 cursor-pointer shrink-0"
                        />
                        <div>
                          <h4 className="font-extrabold text-xs md:text-sm text-slate-800">
                            {lang === 'zh' ? '主进程（仅受信内置）' : 'In-process (trusted built-ins only)'}
                          </h4>
                          <p className="text-xs text-slate-550 mt-1 leading-normal font-medium">
                            {lang === 'zh'
                              ? '直接跑在宿主进程里。未捕获错误可能拖垮服务。'
                              : 'Runs inside the host process. An uncaught error can take the server down.'}
                          </p>
                        </div>
                      </label>
                    </div>
                  )}

                  <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={approvePublicRoutes}
                      onChange={(e) => setApprovePublicRoutes(e.target.checked)}
                    />
                    <span>
                      {lang === 'zh'
                        ? '批准清单中声明为公开的路由（auth: false）。不勾选则这些路由仍要求登录。'
                        : 'Approve routes the manifest marks public (auth: false). Leave unchecked and those routes still require a session.'}
                    </span>
                  </label>
                  <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={approveCapabilities}
                      onChange={(e) => setApproveCapabilities(e.target.checked)}
                    />
                    <span>
                      {lang === 'zh'
                        ? '确认授予清单申请的能力。不勾选则这些能力不会生效。通配符 * 不会被授予。'
                        : 'Approve the capabilities this manifest requests. Leave unchecked and they stay inactive. Wildcard capabilities are never granted.'}
                    </span>
                  </label>

                  {/* R-02：出站域名白名单。清单声明只是申请，这里才是授权。 */}
                  {outboundHosts.length > 0 && (
                    <div className="border border-amber-200 bg-amber-50/60 rounded-lg p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-extrabold text-amber-900">
                          {lang === 'zh' ? '出站网络域名（清单申请）' : 'Outbound hosts requested by the manifest'}
                        </span>
                        <span className="text-[10px] font-mono text-amber-700 bg-amber-100 border border-amber-200 rounded px-1.5 py-0.5">
                          {outboundHosts.length}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {outboundHosts.map((host) => {
                          const blocked = blockedOutboundHosts.some((b) => b.raw === host);
                          return (
                            <span
                              key={host}
                              title={
                                blocked
                                  ? blockedOutboundHosts.find((b) => b.raw === host)?.reason
                                  : lang === 'zh'
                                    ? '批准后该域名可被插件访问'
                                    : 'Approve to allow the plugin to reach this host'
                              }
                              className={
                                'font-mono text-[11px] rounded px-1.5 py-0.5 border ' +
                                (blocked
                                  ? 'bg-rose-50 text-rose-700 border-rose-200 line-through'
                                  : 'bg-white text-slate-700 border-slate-200')
                              }
                            >
                              {host}
                            </span>
                          );
                        })}
                      </div>
                      {blockedOutboundHosts.length > 0 && (
                        <p className="text-[11px] text-rose-700 leading-relaxed">
                          {lang === 'zh'
                            ? `${blockedOutboundHosts.length} 项声明永远不会被批准：${blockedOutboundHosts
                                .map((b) => `${b.raw}（${b.reason}）`)
                                .join('、')}`
                            : `${blockedOutboundHosts.length} declaration(s) can never be approved: ${blockedOutboundHosts
                                .map((b) => `${b.raw} (${b.reason})`)
                                .join(', ')}`}
                        </p>
                      )}
                      <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          data-testid="approve-network-hosts"
                          checked={approveNetworkHosts}
                          onChange={(e) => setApproveNetworkHosts(e.target.checked)}
                        />
                        <span>
                          {lang === 'zh'
                            ? '批准清单申请的上方可访问域名。不勾选则插件无法发起任何出站请求（默认拒绝）。私有/回环/通配符即使勾选也不会被授予。'
                            : 'Approve the outbound hosts above. Leave unchecked and the plugin cannot reach any external host (default deny). Private/loopback/wildcard entries are never granted.'}
                        </span>
                      </label>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-100 pt-4 shrink-0">
          <div className="flex items-center gap-1.5">
            {[0, 1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className={`h-1.5 rounded-full transition-all duration-300 ${i === step ? 'w-4 bg-indigo-650' : 'w-1.5 bg-slate-200'}`}
              />
            ))}
          </div>

          <div className="flex items-center gap-2">
            {step > 0 ? (
              <button
                type="button"
                onClick={() => setStep((prev) => prev - 1)}
                className="flex items-center gap-1.5 px-3.5 py-2 border border-slate-200 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-50 transition-colors cursor-pointer"
              >
                <ChevronLeft size={12} />
                {lang === 'zh' ? '上一步' : 'Back'}
              </button>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 border border-slate-200 rounded-lg text-xs font-semibold text-slate-400 hover:bg-slate-50 transition-colors cursor-pointer"
              >
                {lang === 'zh' ? '取消' : 'Cancel'}
              </button>
            )}

            {!installing && file && manifest && !existingInstall?.isSystem && (
              <button
                type="button"
                onClick={handleExpressInstall}
                disabled={platformCompat?.compatible === false || (needsUnsignedAck && !acknowledgeUnsigned)}
                className="flex items-center gap-1.5 px-3.5 py-2 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-white rounded-lg text-xs font-bold shadow-xs transition-all cursor-pointer disabled:from-gray-300 disabled:to-gray-300 disabled:cursor-not-allowed"
                title={
                  platformCompat?.compatible === false
                    ? lang === 'zh'
                      ? '当前平台版本不在该插件声明的适配范围内，安装会被宿主拒绝'
                      : 'The current platform is outside this plugin’s declared range; the host will reject the install'
                    : needsUnsignedAck && !acknowledgeUnsigned
                      ? lang === 'zh'
                        ? '请先确认未签名风险，一键极速安装不能跳过此项'
                        : 'Confirm the unsigned-package risk first; express install cannot skip it'
                      : lang === 'zh'
                        ? '同意全套权限与提示，直接安装完成'
                        : 'Approve terms and install directly'
                }
              >
                <Zap size={13} className="fill-amber-200" />
                <span>
                  {lang === 'zh'
                    ? isUpgrade
                      ? '一键极速更新'
                      : '一键极速安装'
                    : isUpgrade
                      ? 'Express Update'
                      : 'Express Install'}
                </span>
              </button>
            )}

            {step === 1 && capabilities.length > 0 && !agreedToTerms ? (
              <button
                type="button"
                disabled
                className="flex items-center gap-1.5 px-4 py-2 bg-gray-200 text-gray-400 rounded-lg text-xs font-semibold cursor-not-allowed"
              >
                {lang === 'zh' ? '请先授权同意' : 'Accept terms first'}
                <ChevronRight size={12} />
              </button>
            ) : step < 4 ? (
              <button
                type="button"
                onClick={() => setStep((prev) => prev + 1)}
                className="flex items-center gap-1.5 px-4 py-2 bg-slate-900 text-white rounded-lg text-xs font-semibold hover:bg-slate-800 transition-colors cursor-pointer"
              >
                {lang === 'zh' ? '下一步' : 'Next'}
                <ChevronRight size={12} />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleInstall}
                disabled={installing || !canProceedInstall}
                className="flex items-center gap-1.5 px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold shadow-sm transition-colors cursor-pointer disabled:bg-indigo-400"
              >
                {installing ? (
                  <div className="flex flex-col gap-1.5 min-w-32">
                    <div className="flex items-center gap-1.5">
                      <Loader2 size={13} className="animate-spin" />
                      <span>
                        {lang === 'zh'
                          ? isUpgrade
                            ? '更新中...'
                            : '安装中...'
                          : isUpgrade
                            ? 'Updating...'
                            : 'Installing...'}
                      </span>
                    </div>
                    <div className="w-full h-1 bg-indigo-400/30 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-white/80 rounded-full transition-all duration-500"
                        style={{ width: `${Math.max(progressPct, 5)}%` }}
                      />
                    </div>
                    {progressMsg && (
                      <div className="text-xs text-indigo-200 truncate max-w-40">
                        {progressPct}% — {progressMsg}
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    <CheckCircle size={13} />
                    {lang === 'zh'
                      ? isUpgrade
                        ? '确认更新并上传'
                        : '确认安装并上传'
                      : isUpgrade
                        ? 'Confirm & Update'
                        : 'Confirm & Install'}
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
