import express, { type RequestHandler } from 'express';
import { randomUUID } from 'node:crypto';
import { isValidExecutionMode, type PluginExecutionMode } from '../../packages/core/plugin-host/types.js';
import {
  getMaxUploadBodyBytes,
  removeTempZip,
  writeBufferToTempZip,
} from '../../packages/core/esm-loader/install-utils.js';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { kernelContainer } from '../../packages/core/kernel/index.js';
import { checkVersion, type UpdateSource } from '../services/version-fetcher.js';
import { encryptApiKey, decryptApiKey, maskApiKey } from '../utils/crypto.js';
import { getActorId, requireAuth } from '../middleware/auth.js';
import { runWithLessonViewer } from '../../packages/core/di/lesson-viewer.js';
import { lessonViewerFromRequest } from '../services/lesson-viewer-http.js';
import { requireScopedAuth } from '../middleware/data-scope.js';
import { isAdministrator } from '../services/class-access.js';
import { recordSecurityAudit } from '../../packages/core/observability/audit-log.js';
import { sendSafeError } from '../utils/error-handler.js';
import { resolvePluginGuidePath } from '../utils/docs-paths.js';
import { resolveLogFilePath } from '../../packages/core/observability/log-paths.js';
import { isValidAcademicYear, getCurrentAcademicYear } from '../utils/academic-year.js';
import { isBuiltinThemeId } from '../../packages/core/themes/theme-spec.js';
import { ThemeService } from '../services/theme-service.js';
import { pluginApiGatewayMiddleware } from './plugin-api-gateway.js';
import { clearPersonaProviderReferences } from '../ai-persona-registry.js';
import { isSafeExternalUrl, fetchWithSafeRedirects } from '../utils/url-safety.js';
import { isPublicStudentLookupEnabled, isTeacherRegistrationEnabled } from '../utils/site-settings.js';
import {
  MAX_API_BODY_LIMIT_MB,
  MAX_QUESTION_IMPORT_MAX_FILE_MB,
  MIN_API_BODY_LIMIT_MB,
  MIN_QUESTION_IMPORT_MAX_FILE_MB,
} from '../middleware/body-limits.js';
import {
  AIFetchTimeoutError,
  AiProviderBlockedError,
  fetchAiProviderResponse,
} from '../../packages/core/ai/utils/fetch-with-retry.js';
import { buildOpenAIChatUrl, validateAiProviderUrl } from '../../packages/core/ai/utils/redirect-guard.js';
import {
  COMMUNITY_REGISTRY_ENV,
  CommunityRegistryConfigError,
  enrichCommunityPackageSizes,
  fetchCommunityRegistry,
  downloadPluginPackage,
  isValidPluginId,
  resolveCommunityRegistryConfig,
  setStoredCommunityRegistryUrl,
  type DownloadedPackage,
} from '../services/community-registry.js';
import {
  GiteeStarError,
  enrichCommunityGiteeStars,
  normalizeGiteeToken,
  refreshSingleGiteePluginStars,
  toggleGiteeRepoStar,
} from '../services/gitee-stars.js';
import JSZip from 'jszip';
import {
  COMMUNITY_INSTALL_DISABLED_MESSAGE,
  communityPublicKeys,
  hashMatches,
  resolveCommunityInstallConfig,
  setStoredCommunityInstallEnabled,
  verifyCommunityPackage,
} from '../services/community-attest.js';
import { resolveAllowUnsignedPolicy } from '../services/runtime-policies.js';
import { verifyPluginPackage } from '../../packages/core/security/plugin-signature.js';
import {
  approvePluginCapabilities,
  approvePluginNetHosts,
  classifyNetHostProposals,
  listApprovedNetHosts,
  revokePluginNetHost,
} from '../../packages/core/plugin-host/plugin-grants.js';
import {
  exportPluginDataToSql,
  listOrphanData,
  purgePluginData,
  updateOrphanDataExportPath,
  type OrphanDataRecord,
} from '../../packages/core/plugin-host/orphan-data.js';
import { listAllowedPluginTablePrefixes } from '../../packages/core/plugin-host/plugin-tables.js';
import {
  evaluateManifestPlatformCompatibility,
  evaluatePlatformCompatibility,
  type PlatformCompatVerdict,
} from '../../packages/core/plugin-host/platform-compat.js';
import { OPENLEARN_VERSION } from '../../packages/core/version.js';
import { getPluginsDir } from '../utils/paths.js';
import {
  approveDeclaredPublicRoutes,
  clearPublicRouteApprovals,
} from '../../packages/core/plugin-host/public-routes.js';
import { bindPluginCommand, pluginActorIdFor } from '../../packages/core/command-bus/plugin-command.js';
import { resolvePluginCommandType } from '../../packages/core/plugin-host/plugin-namespace.js';
import {
  isTrustedInProcessPlugin,
  resolvePluginExecutionMode,
  trustedInlineAllowlist,
} from '../../packages/core/plugin-host/execution-policy.js';
import type { ServerContext } from '../context.js';
import { createLogger } from '../../packages/core/observability/logger.js';

const pluginLog = createLogger('plugins');

function headerFlag(req: express.Request, name: string): boolean {
  return String(req.headers[name] || '').toLowerCase() === 'true';
}

/** 归档文件名安全段：manifest.id 可能含 `@` / `/` 等路径字符。 */
function sanitizeFileNameSegment(value: string): string {
  return value.replace(/[^A-Za-z0-9._@-]/g, '_');
}

/**
 * 从清单里取出出站域名提案。
 *
 * 清单的 `network.outbound` **只是申请**：真正生效的是管理员写入
 * `plugin_network_grants` 的域名（`listApprovedNetHosts` 是运行时唯一真相源）。
 * 这里把两者分开返回，避免前端（或插件作者）把「声明了」误当成「已授权」。
 */
function manifestOutboundHosts(manifest: unknown): string[] {
  const network = (manifest as { network?: { outbound?: unknown } } | null | undefined)?.network;
  const outbound = network?.outbound;
  if (!Array.isArray(outbound)) return [];
  return outbound.filter((h): h is string => typeof h === 'string' && h.trim().length > 0);
}

/**
 * 计算插件声明的平台版本适配结论（Issue IL0HAI）。
 *
 * 内核 `PluginInfo.manifest` 是**原始 JSON 字符串**，engines 藏在里面。
 * 这里解析后交给内核的共享判定（单一真相源），前端只按 `reason` 本地化文案，
 * 绝不在浏览器里再实现一遍 semver 判定。
 *
 * 清单解析失败时按「未声明」处理（compatible=null）：读不出清单不等于不兼容，
 * 更不能因此把插件误判成「不兼容」而拦死管理员。
 */
function platformCompatOf(manifest: unknown): PlatformCompatVerdict {
  try {
    const parsed = typeof manifest === 'string' ? JSON.parse(manifest) : manifest;
    return evaluateManifestPlatformCompatibility(parsed);
  } catch {
    return {
      declared: false,
      range: null,
      platformVersion: OPENLEARN_VERSION,
      compatible: null,
      reason: 'undeclared',
      message: '插件清单无法解析，无法校验与当前平台的兼容性',
    };
  }
}

function installationSecurityFields(
  manifest: { id?: string; executionMode?: unknown; executionModeCoerced?: unknown; network?: unknown },
  pluginId: string,
  approvePublic: boolean,
  approveCapabilities = false,
  approveNetworkHosts = false,
) {
  const keys = [pluginId, manifest.id].filter((key): key is string => typeof key === 'string' && key.length > 0);
  const publicRoutesApproved = approvePublic ? approveDeclaredPublicRoutes(kernelContainer.db, keys, manifest) : [];
  const proposed = Array.isArray((manifest as { capabilitiesProposed?: unknown }).capabilitiesProposed)
    ? ((manifest as { capabilitiesProposed?: unknown[] }).capabilitiesProposed ?? []).filter(
        (cap): cap is string => typeof cap === 'string',
      )
    : [];
  const capabilitiesApproved =
    approveCapabilities === true ? approvePluginCapabilities(kernelContainer.db as never, keys, proposed) : [];

  // 出站域名：声明与授权分开报。没有授权时 `networkHostsApproved` 为空，
  // 插件发起的出站请求会被运行时拒（fail-closed），而不是静默放行。
  const networkVerdicts = classifyNetHostProposals(manifestOutboundHosts(manifest));
  const networkHostsApproved =
    approveNetworkHosts === true
      ? approvePluginNetHosts(
          kernelContainer.db as never,
          keys,
          networkVerdicts.filter((v) => v.approvable).map((v) => v.host as string),
        )
      : [];

  return {
    executionMode: typeof manifest.executionMode === 'string' ? manifest.executionMode : undefined,
    executionModeCoerced: manifest.executionModeCoerced === true,
    publicRoutesApproved,
    capabilitiesApproved,
    /** 清单申请的出站域名（归一化后），未授权前只是提案。 */
    networkHostsProposed: networkVerdicts.filter((v) => v.approvable).map((v) => v.host as string),
    /** 清单里声明了但**永远不可批准**的项（回环/私有/通配符），带原因。 */
    networkHostsRejected: networkVerdicts.filter((v) => !v.approvable).map((v) => ({ host: v.raw, reason: v.reason })),
    /** 本次安装/更新实际写入授权表的域名。 */
    networkHostsApproved,
    /**
     * 平台版本适配结论（Issue IL0HAI）。
     *
     * 安装期已对不兼容的声明做了硬拒绝，所以这里通常是「兼容」或「未声明」；
     * 带上它是为了让「未声明适配版本」这件事在安装结果里也**可见**，而不是静默。
     */
    platformCompat: evaluateManifestPlatformCompatibility(manifest),
  };
}

interface AttestationSuccess {
  ok: true;
  signatureStatus: 'verified' | 'unverified_local_acknowledged';
  publisher?: string;
  integrity?: string;
}

interface AttestationFailure {
  ok: false;
  status: number;
  body: { success: false; code: string; error: string };
}

type AttestationResult = AttestationSuccess | AttestationFailure;

async function assertCommunityZipAttestation(
  req: express.Request,
  zipPath: string,
  targetPluginId?: string,
): Promise<AttestationResult> {
  let pkgManifest: { id?: string; version?: string } | null = null;
  let hasEmbeddedSignature = false;

  try {
    const buffer = fs.readFileSync(zipPath);
    const zip = await JSZip.loadAsync(buffer);
    const manifestFile = zip.file('manifest.json');
    if (manifestFile) {
      pkgManifest = JSON.parse(await manifestFile.async('string'));
    }
    if (zip.file('signature.json')) {
      hasEmbeddedSignature = true;
    }
  } catch (err: any) {
    return {
      ok: false,
      status: 400,
      body: {
        success: false,
        code: 'INVALID_ZIP_ARCHIVE',
        error: `无效的插件 ZIP 包：${err?.message || '无法解析'}`,
      },
    };
  }

  // 校验目标 ID 匹配（针对 update 或指定 ID 场景）
  if (targetPluginId && pkgManifest?.id && pkgManifest.id !== targetPluginId) {
    return {
      ok: false,
      status: 400,
      body: {
        success: false,
        code: 'PLUGIN_ID_MISMATCH',
        error: `插件包 ID (${pkgManifest.id}) 与目标 ID (${targetPluginId}) 不匹配`,
      },
    };
  }

  const isCommunityFlag = headerFlag(req, 'x-community-install');
  const hasExtSignature =
    typeof req.headers['x-signature'] === 'string' && req.headers['x-signature'].trim().length > 0;
  const hasExtIntegrity =
    typeof req.headers['x-integrity'] === 'string' && req.headers['x-integrity'].trim().length > 0;
  const isSigned = hasExtSignature || hasEmbeddedSignature;
  const allowUnsigned = headerFlag(req, 'x-allow-unsigned');

  // 社区安装：始终被认为是官方的、安全的；跳过公钥与签名校验，仅在提供 x-integrity 时校验文件哈希
  if (isCommunityFlag) {
    if (!resolveCommunityInstallConfig(kernelContainer.db).enabled) {
      return {
        ok: false,
        status: 403,
        body: {
          success: false,
          code: 'COMMUNITY_INSTALL_DISABLED',
          error: COMMUNITY_INSTALL_DISABLED_MESSAGE,
        },
      };
    }

    const verifyRes = await verifyPluginPackage({
      packageSource: zipPath,
      sourceType: 'community',
      metadata: {
        id: pkgManifest?.id,
        version: pkgManifest?.version,
        integrity: hasExtIntegrity ? (req.headers['x-integrity'] as string) : undefined,
        signature: hasExtSignature ? (req.headers['x-signature'] as string) : undefined,
      },
    });

    if (!verifyRes.ok) {
      return {
        ok: false,
        status: 400,
        body: {
          success: false,
          code: verifyRes.code || 'COMMUNITY_INTEGRITY_MISMATCH',
          error: verifyRes.error || '社区插件包完整性校验失败',
        },
      };
    }

    return {
      ok: true,
      signatureStatus: 'verified',
      publisher: verifyRes.publisher,
      integrity: verifyRes.integrity,
    };
  }

  // 非社区直传但显式包含签名或完整性声明的本地上传包：
  // 仅在宿主配置了受信任公钥时校验签名；未配置公钥时不再因缺失公钥拒绝。
  if (isSigned || hasExtIntegrity) {
    const trustedKeys = communityPublicKeys();
    if (trustedKeys.length > 0) {
      const verifyRes = await verifyPluginPackage({
        packageSource: zipPath,
        sourceType: 'local',
        metadata: {
          id: pkgManifest?.id,
          version: pkgManifest?.version,
          integrity: hasExtIntegrity ? (req.headers['x-integrity'] as string) : undefined,
          signature: hasExtSignature ? (req.headers['x-signature'] as string) : undefined,
        },
        trustedPublicKeys: trustedKeys,
      });

      if (!verifyRes.ok) {
        return {
          ok: false,
          status: 400,
          body: {
            success: false,
            code: verifyRes.code === 'LOCAL_SIGNATURE_INVALID' ? 'COMMUNITY_SIGNATURE_INVALID' : verifyRes.code,
            error: verifyRes.error || '插件包签名或完整性校验失败',
          },
        };
      }

      return {
        ok: true,
        signatureStatus: verifyRes.status === 'verified' ? 'verified' : 'unverified_local_acknowledged',
        publisher: verifyRes.publisher,
        integrity: verifyRes.integrity,
      };
    }

    if (hasExtIntegrity && !hashMatches(zipPath, req.headers['x-integrity'] as string)) {
      return {
        ok: false,
        status: 400,
        body: {
          success: false,
          code: 'LOCAL_INTEGRITY_MISMATCH',
          error: '本地插件包完整性哈希校验失败，内容与声明不符',
        },
      };
    }

    return {
      ok: true,
      signatureStatus: 'unverified_local_acknowledged',
    };
  }

  // 没有签名，且未声明社区安装。
  // 生效值只来自「站点信息设置 → 运行时策略」。未配置时历史默认放行。
  // 默认放行时审计仍记 unverified_local_acknowledged；收紧后必须逐次传 x-allow-unsigned: true。
  // 此策略不能绕过上方已签名/社区包的签名错误、公钥、网络或沙箱校验。
  const allowUnsignedByPolicy = resolveAllowUnsignedPolicy(kernelContainer.db).allowByDefault;
  const allowUnsignedEffective = allowUnsigned || allowUnsignedByPolicy;
  if (!allowUnsignedEffective) {
    return {
      ok: false,
      status: 400,
      body: {
        success: false,
        code: 'COMMUNITY_ATTESTATION_REQUIRED',
        error: '插件包未签名。若确认为本地可信插件，需管理员显式开启 allowUnsigned 确认后安装。',
      },
    };
  }

  // 管理员显式免验放行
  return {
    ok: true,
    signatureStatus: 'unverified_local_acknowledged',
  };
}
/**
 * R-4：把 raw ZIP 上传 body **流式落盘**，返回临时文件路径。
 *
 * 替换 `express.raw({ limit })` 的关键动机：后者把整个 body 收成 Buffer 才交
 * 给 handler —— 一个 300MB 的包就是 300MB Buffer 全程驻留（req.body 引用到
 * handler 结束）。流式写盘任意时刻只有一个 chunk 在内存。
 *
 * 上限在写盘循环里**按实际字节**执行（不信任 content-length：可谎报或缺失）。
 * 超限立即销毁请求流、清理半成品文件，并直接以 413 结束响应。
 *
 * @returns 临时 ZIP 路径；调用方负责 `removeTempZip` 清理（try/finally）
 */
/**
 * createWriteStream 的 open 在下一拍才发生。若在 open 之前 rmSync，
 * 随后的 open 会把同一路径重新创建出来，半成品文件就留在临时目录里。
 * 先 destroy，等 close（open 完成或被取消之后）再删除。
 */
function discardWriteStream(out: fs.WriteStream, zipPath: string): Promise<void> {
  return new Promise((resolve) => {
    const remove = () => {
      try {
        fs.rmSync(zipPath, { force: true });
      } catch {
        /* best effort */
      }
      resolve();
    };
    if (out.closed) {
      remove();
      return;
    }
    out.once('close', remove);
    out.destroy();
  });
}

function streamBodyToTempZip(req: express.Request, res: express.Response, maxBytes: number): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const zipPath = path.join(os.tmpdir(), `plugin-upload-${randomUUID()}.zip`);
    const out = fs.createWriteStream(zipPath);
    let received = 0;
    let settled = false;

    const fail = (err: Error, after?: () => void) => {
      if (settled) return;
      settled = true;
      after?.();
      void discardWriteStream(out, zipPath).then(
        () => reject(err),
        () => reject(err),
      );
    };

    out.on('error', (err) => {
      fail(err);
    });

    req.on('data', (chunk: Buffer) => {
      received += chunk.length;
      if (received > maxBytes) {
        fail(new Error('payload-too-large'), () => {
          res.status(413).json({
            success: false,
            error: `Payload too large. Maximum allowed size is ${Math.floor(maxBytes / 1024 / 1024)}MB`,
          });
        });
        return;
      }
      if (!out.write(chunk)) {
        // 背压：暂停读取直到 drain（否则未写出的 chunk 在内存里堆积）
        req.pause();
        out.once('drain', () => req.resume());
      }
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      out.end(() => {
        if (received === 0) {
          void discardWriteStream(out, zipPath).then(
            () => reject(new Error('empty-body')),
            () => reject(new Error('empty-body')),
          );
          return;
        }
        resolve(zipPath);
      });
    });

    req.on('error', (err) => {
      fail(err);
    });
  });
}

/**
 * R-4/L2a：把 fetch 响应体**流式落盘**（one-click-update / 市场下载路径）。
 *
 * 取代 `resp.arrayBuffer()`—— 那会把整个包收成内存 Buffer，而安装链路内部
 * 还要再读一份给 JSZip，下载与安装双副本。流式写盘任意时刻仅一个 chunk。
 *
 * 上限按**实际写入字节**判定（content-length 可谎报或缺失）；超限抛
 * `response-too-large`，由调用方转化为用户可读的 400 响应。
 */
async function streamHttpBodyToFile(resp: Response, maxBytes: number): Promise<string> {
  if (!resp.body) {
    throw new Error('响应体为空');
  }

  const zipPath = path.join(os.tmpdir(), `plugin-download-${randomUUID()}.zip`);
  const out = fs.createWriteStream(zipPath);
  let received = 0;

  try {
    for await (const chunk of resp.body as unknown as AsyncIterable<Buffer>) {
      received += chunk.length;
      if (received > maxBytes) {
        throw new Error('response-too-large');
      }
      if (!out.write(chunk)) {
        // 背压：等 drain 再继续
        await new Promise<void>((resolve, reject) => {
          out.once('drain', resolve);
          out.once('error', reject);
        });
      }
    }
    await new Promise<void>((resolve, reject) => {
      out.once('error', reject);
      out.end(() => resolve());
    });
  } catch (err) {
    await discardWriteStream(out, zipPath);
    throw err;
  }

  if (received === 0) {
    fs.rmSync(zipPath, { force: true });
    throw new Error('插件包为空');
  }

  return zipPath;
}

/**
 * 汇总本地已安装插件的 manifest.id -> 版本，用于社区市场标注「已安装 / 可更新」。
 * manifest 解析失败的行直接跳过，不影响其余插件的展示。
 */
function listInstalledManifestVersions(): Map<string, string> {
  const installed = new Map<string, string>();
  try {
    const rows = kernelContainer.db.prepare('SELECT manifest FROM plugins').all() as Array<{ manifest: string }>;
    for (const row of rows) {
      try {
        const manifest = JSON.parse(row.manifest);
        if (typeof manifest?.id === 'string' && manifest.id) {
          installed.set(manifest.id, typeof manifest.version === 'string' ? manifest.version : '0.0.0');
        }
      } catch {
        // 单行 manifest 损坏不应拖垮整个市场列表
      }
    }
  } catch {
    // 数据库不可用时按「未安装任何插件」处理
  }
  return installed;
}

export function registerPluginsRoutes(ctx: ServerContext) {
  const { app, aiLimiter } = ctx;
  const noopMiddleware: RequestHandler = (_req, _res, next) => next();
  const safeAiLimiter = typeof aiLimiter === 'function' ? aiLimiter : noopMiddleware;

  app.get('/api/docs/plugin-guide', (req, res) => {
    try {
      // 指南随 npm 包发布在包根目录，不能只按 cwd 找：npx/全局安装时 cwd 是用户目录。
      const docPath = resolvePluginGuidePath();
      if (!docPath) {
        return res.status(404).json({ success: false, error: 'Document not found' });
      }
      const content = fs.readFileSync(docPath, 'utf-8');
      res.json({ success: true, content });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // Get recent system logs (for admin/developer console)
  app.get('/api/admin/logs', requireAuth('administrator'), (req, res) => {
    try {
      const limit = parseInt(req.query.limit as string) || 200;
      const component = req.query.component as string | undefined;
      const levelFilter = req.query.level as string | undefined;

      const logFile = resolveLogFilePath();
      if (!fs.existsSync(logFile)) {
        return res.json({ success: true, logs: [] });
      }

      const content = fs.readFileSync(logFile, 'utf-8');
      const lines = content.split('\n').filter(Boolean);

      let parsedLogs = lines.map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return { time: Date.now(), level: 30, msg: line };
        }
      });

      const PINO_LEVELS: Record<number, string> = {
        10: 'trace',
        20: 'debug',
        30: 'info',
        40: 'warn',
        50: 'error',
        60: 'fatal',
      };

      parsedLogs = parsedLogs.map((log) => ({
        ...log,
        level: typeof log.level === 'number' ? PINO_LEVELS[log.level] || 'info' : log.level || 'info',
        time: log.time ? new Date(log.time).toISOString() : new Date().toISOString(),
      }));

      if (component) {
        parsedLogs = parsedLogs.filter(
          (log) => log.component === component || (log.component && log.component.includes(component)),
        );
      }
      if (levelFilter) {
        parsedLogs = parsedLogs.filter((log) => log.level === levelFilter);
      }

      const sliceStart = Math.max(0, parsedLogs.length - limit);
      res.json({ success: true, logs: parsedLogs.slice(sliceStart) });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // Plugin APIs
  // 列表响应额外补齐 `capabilitiesProposed`（string[]）：内核 PluginInfo 只暴露
  // manifest 原文，前端 plugin-host 需要这个扁平字段把能力声明送进 Worker 模式的
  // ServiceHost Security Barrier 2。缺失时前端会回退解析 manifest 原文，再退化为
  // 空数组（只读）。这里是纯展示层补字段，不改变内核的授权判定。
  app.get('/api/plugins', requireScopedAuth('authenticated'), (req, res) => {
    const list = kernelContainer.pluginLifecycleManager.listPlugins() as ReadonlyArray<Record<string, any>>;
    res.json(
      list.map((plugin) => {
        // Issue IL0HAI：附带平台版本适配结论（前端按 reason 本地化，不自行 semver）。
        const platformCompat = platformCompatOf(plugin.manifest);
        if (Array.isArray(plugin.capabilitiesProposed)) {
          return { ...plugin, platformCompat };
        }
        let caps: string[] = [];
        try {
          const parsed = typeof plugin.manifest === 'string' ? JSON.parse(plugin.manifest) : plugin.manifest;
          if (Array.isArray(parsed?.capabilitiesProposed)) {
            caps = parsed.capabilitiesProposed.filter((c: unknown): c is string => typeof c === 'string');
          }
        } catch {
          // manifest 解析失败 —— 回退为空数组（前端按只读处理）
        }
        return { ...plugin, capabilitiesProposed: caps, platformCompat };
      }),
    );
  });

  /**
   * 安装向导用：问「这个 manifest.id 允许以什么隔离档运行」。
   *
   * 为什么需要它：信任判定只能在服务端做（白名单 + 内置目录）。向导若自己猜，
   * 只会落到两种坏结果 —— 要么撒谎（单选按钮可选，但服务端必然改写为 process），
   * 要么把选项直接焊死（此前 `trustedInProcess = false` 硬编码，UI 里永远装不出 inline）。
   *
   * 只对管理员开放：返回值会暴露部署的信任名单内幕（某个 id 是否被加白）。
   * 前端对该接口的任何失败（403 / 网络错误 / 非 200）一律按不可信处理。
   */
  app.get('/api/plugins/isolation-policy', requireAuth('administrator'), (req, res) => {
    const manifestId = String(req.query.manifestId || '').trim();
    if (!manifestId) {
      return res.status(400).json({ success: false, error: 'manifestId is required' });
    }
    const requestedRaw = String(req.query.requestedMode || '').toLowerCase();
    const requested = isValidExecutionMode(requestedRaw) ? requestedRaw : undefined;
    // 尚未安装的包没有 file_path，所以内置目录这条信任依据在这里不适用；
    // 只按白名单判 —— 与安装时的判定一致（安装时 file_path 在临时目录）。
    const trusted = isTrustedInProcessPlugin(manifestId);
    const decision = resolvePluginExecutionMode(manifestId, requested);
    res.json({
      success: true,
      manifestId,
      trusted,
      requestedMode: requested ?? null,
      resolvedMode: decision.mode,
      coerced: decision.coerced,
      allowlistSize: trustedInlineAllowlist().size,
    });
  });

  /**
   * 平台版本适配预检（Issue IL0HAI）。
   *
   * 安装向导在用户点「安装」之前就要知道「这个包声明的适配范围，当前平台满足吗」。
   * 判定**必须在服务端做**：前端自行 semver.satisfies 会变成第二份实现（也违背
   * 「内核单一真相源」的约定），还得把 semver 打进浏览器包。
   *
   * range 省略时只回平台版本，供前端展示当前平台版本号。
   *
   * 只对管理员开放：与同区的 isolation-policy 端点保持一致（插件中心本就是
   * 管理员界面），前端对该接口的任何失败一律按「无法判定」处理，不阻断安装。
   */
  app.get('/api/plugins/platform-compat', requireAuth('administrator'), (req, res) => {
    const raw = req.query.range;
    const range = typeof raw === 'string' ? raw.trim() : '';
    const verdict = evaluatePlatformCompatibility(range.length > 0 ? range : null);
    res.json({
      success: true,
      platformVersion: verdict.platformVersion,
      declared: verdict.declared,
      range: verdict.range,
      compatible: verdict.compatible,
      reason: verdict.reason,
      message: verdict.message,
    });
  });

  // Lookup installed plugin by logical manifest.id (for upgrade detection in the wizard)
  // MUST be registered before /api/plugins/:id(*)
  app.get('/api/plugins/by-manifest/:manifestId(*)', requireScopedAuth('authenticated'), (req, res) => {
    try {
      const manifestId = decodeURIComponent(req.params.manifestId);
      const found = kernelContainer.pluginHost.findByManifestId(manifestId);
      if (!found) {
        return res.json({ success: true, installed: false });
      }
      res.json({
        success: true,
        installed: true,
        pluginId: found.pluginId,
        name: found.name,
        version: found.version,
        status: found.status,
        state: found.state,
        manifest: found.manifest,
        isSystem: kernelContainer.pluginHost.isOfficialPlugin(found.pluginId, manifestId),
        // 升级路径的回填：按库里存的请求值 + 当前信任策略算出**实际会用的**档位。
        isolationMode: resolvePluginExecutionMode(
          manifestId,
          (
            kernelContainer.db.prepare('SELECT execution_mode FROM plugins WHERE id = ?').get(found.pluginId) as
              { execution_mode?: string } | undefined
          )?.execution_mode,
          process.env,
          kernelContainer.pluginHost.getPluginFilePath(found.pluginId),
        ).mode,
      });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // 插件市场列表与版本更新检测 API
  // SEC-AUTH: 与 check-update 同源 —— 该端点会对每个声明 updateSource 的插件调用
  // checkVersion（触发服务端 git / HTTP 出站请求），必须要求有效会话。
  app.get('/api/plugins/market', requireScopedAuth('authenticated'), async (req, res) => {
    // Return update info for all installed plugins that declare updateSource
    try {
      const plugins = kernelContainer.db
        .prepare("SELECT id, manifest FROM plugins WHERE manifest LIKE '%updateSource%'")
        .all() as Array<{ id: string; manifest: string }>;

      const results: Array<{
        pluginId: string;
        manifestId: string;
        installedVersion: string;
        latestVersion: string | null;
        hasUpdate: boolean;
        isPrerelease: boolean;
        downloadUrl: string | null;
        changelog: string | null;
        error?: string;
      }> = [];

      for (const p of plugins) {
        let manifest: any;
        try {
          manifest = JSON.parse(p.manifest);
        } catch {
          continue;
        }
        const src: UpdateSource | undefined = manifest.updateSource;
        if (!src?.type || !src?.repo) continue;
        const result = await checkVersion(src, manifest.version || '0.0.0');
        // strict: checkVersion 回包自带 installedVersion，与本地字面量同值；后置显式值避免重复指定被覆盖
        results.push({
          pluginId: p.id,
          manifestId: manifest.id || p.id,
          ...result,
          installedVersion: manifest.version || '0.0.0',
        });
      }

      res.json({ success: true, market: results });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // 社区插件市场（Community Registry）
  // SEC-AUTH: 该端点会代表服务端向运维或管理员配置的社区注册表发起出站请求，
  // 必须要求有效会话；仅管理员可修改配置与安装，列表对教师开放。
  app.get('/api/plugins/community', requireScopedAuth('authenticated'), async (req, res) => {
    try {
      const config = resolveCommunityRegistryConfig(kernelContainer.db);
      const isAdmin = isAdministrator((req as any).session);
      const forceRefresh = String(req.query.refresh || '') === '1';
      const result = await fetchCommunityRegistry({
        url: config.activeUrl,
        installed: listInstalledManifestVersions(),
        forceRefresh,
      });
      const withSizes = await enrichCommunityPackageSizes(result.plugins);
      const giteeToken = normalizeGiteeToken(req.header('x-gitee-token'));
      const enrichedPlugins = await enrichCommunityGiteeStars(withSizes, {
        token: giteeToken,
        forceRefresh,
      });
      const install = resolveCommunityInstallConfig(kernelContainer.db);
      res.json({
        success: true,
        envVar: COMMUNITY_REGISTRY_ENV,
        canConfigure: isAdmin,
        configSource: config.configSource,
        databaseUrl: isAdmin ? config.databaseUrl : null,
        defaultUrl: config.defaultUrl,
        hasEnvFallback: config.hasEnvFallback,
        installEnabled: install.enabled,
        installConfigSource: isAdmin ? install.configSource : null,
        storedInstallEnabled: isAdmin ? install.storedValue : null,
        publicKeysConfigured: isAdmin ? install.publicKeysConfigured : null,
        ...result,
        // Issue IL0HAI：社区条目的平台版本适配结论由服务端算好下发，
        // 前端不再自行 semver（也顺带让此前只声明 minPlatformVersion 的旧条目
        // 能显示真实的「超出适配范围」提示）。
        plugins: enrichedPlugins.map((entry) => ({
          ...entry,
          platformCompat: evaluatePlatformCompatibility(entry.platformVersionRange),
        })),
      });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // 在插件中心「社区」标签页设置或清除社区注册表 JSON 地址，以及社区安装开关（仅管理员）
  // SEC-AUTH: 管理员专属 —— 变更服务端出站拉取的插件注册表来源或安装门禁，须经 SSRF / 角色校验。
  app.put('/api/plugins/community/config', requireScopedAuth('admin'), (req, res) => {
    try {
      const body = req.body || {};
      const hasRegistryUrl = Object.prototype.hasOwnProperty.call(body, 'registryUrl');
      const hasInstallEnabled = Object.prototype.hasOwnProperty.call(body, 'installEnabled');
      if (!hasRegistryUrl && !hasInstallEnabled) {
        return res.status(400).json({ success: false, error: '缺少 registryUrl 或 installEnabled' });
      }

      if (hasRegistryUrl) {
        const { registryUrl } = body;
        if (registryUrl !== null && typeof registryUrl !== 'string') {
          return res.status(400).json({ success: false, error: 'registryUrl 必须是字符串或 null' });
        }
      }
      if (hasInstallEnabled) {
        const { installEnabled } = body;
        if (installEnabled !== null && typeof installEnabled !== 'boolean') {
          return res.status(400).json({ success: false, error: 'installEnabled 必须是布尔值或 null' });
        }
      }

      const registryUpdated = hasRegistryUrl
        ? setStoredCommunityRegistryUrl(kernelContainer.db, body.registryUrl)
        : resolveCommunityRegistryConfig(kernelContainer.db);
      const installUpdated = hasInstallEnabled
        ? setStoredCommunityInstallEnabled(kernelContainer.db, body.installEnabled)
        : resolveCommunityInstallConfig(kernelContainer.db);

      if (hasRegistryUrl) {
        recordSecurityAudit('plugin.community_registry.updated', {
          actorId: getActorId(req),
          databaseUrl: registryUpdated.databaseUrl,
          configSource: registryUpdated.configSource,
        });
      }
      if (hasInstallEnabled) {
        recordSecurityAudit('plugin.community_install.updated', {
          actorId: getActorId(req),
          storedInstallEnabled: installUpdated.storedValue,
          installEnabled: installUpdated.enabled,
          installConfigSource: installUpdated.configSource,
        });
      }

      res.json({
        success: true,
        envVar: COMMUNITY_REGISTRY_ENV,
        configSource: registryUpdated.configSource,
        databaseUrl: registryUpdated.databaseUrl,
        activeUrl: registryUpdated.activeUrl,
        defaultUrl: registryUpdated.defaultUrl,
        hasEnvFallback: registryUpdated.hasEnvFallback,
        installEnabled: installUpdated.enabled,
        installConfigSource: installUpdated.configSource,
        storedInstallEnabled: installUpdated.storedValue,
        publicKeysConfigured: installUpdated.publicKeysConfigured,
      });
    } catch (e: any) {
      if (e instanceof CommunityRegistryConfigError) {
        return res.status(400).json({ success: false, error: e.message });
      }
      sendSafeError(res, e);
    }
  });

  // 增量刷新单个社区插件在 Gitee 仓库上的实时 ⭐ 数（用于从 Gitee 仓库新标签页返回后自动同步）
  app.get('/api/plugins/community/gitee-stars', requireScopedAuth('authenticated'), async (req, res) => {
    try {
      const pluginId = typeof req.query.pluginId === 'string' ? req.query.pluginId.trim() : '';
      if (!pluginId || !isValidPluginId(pluginId)) {
        return res.status(400).json({ success: false, error: 'pluginId 格式非法' });
      }
      const config = resolveCommunityRegistryConfig(kernelContainer.db);
      const registry = await fetchCommunityRegistry({
        url: config.activeUrl,
        installed: listInstalledManifestVersions(),
      });
      const target = registry.plugins.find((item) => item.id === pluginId);
      if (!target) {
        return res.status(404).json({ success: false, error: '未在社区插件源中找到该插件' });
      }
      const giteeToken = normalizeGiteeToken(req.header('x-gitee-token'));
      const refreshed = await refreshSingleGiteePluginStars(target, { token: giteeToken });
      res.json({ success: true, ...refreshed });
    } catch (e: unknown) {
      sendSafeError(res, e);
    }
  });

  // 异步通过 Gitee API 为插件对应的 Gitee 仓库加星 / 取消加星
  // 若缺少有效的 Gitee 令牌，返回 401 requiresGiteeAuth 并附带仓库页面地址，引导前端提示并打开新 Tab 页
  app.post('/api/plugins/community/gitee-star', requireScopedAuth('class-staff'), async (req, res) => {
    try {
      const {
        pluginId,
        desired,
        giteeToken: bodyToken,
      } = (req.body || {}) as {
        pluginId?: unknown;
        desired?: unknown;
        giteeToken?: unknown;
      };
      if (typeof pluginId !== 'string' || !isValidPluginId(pluginId.trim())) {
        return res.status(400).json({ success: false, error: 'pluginId 格式非法' });
      }
      if (desired !== undefined && typeof desired !== 'boolean') {
        return res.status(400).json({ success: false, error: 'desired 必须是布尔值' });
      }
      const normalizedPluginId = pluginId.trim();
      const config = resolveCommunityRegistryConfig(kernelContainer.db);
      const registry = await fetchCommunityRegistry({
        url: config.activeUrl,
        installed: listInstalledManifestVersions(),
      });
      const target = registry.plugins.find((item) => item.id === normalizedPluginId);
      if (!target) {
        return res.status(404).json({ success: false, error: '未在社区插件源中找到该插件' });
      }

      const token = normalizeGiteeToken(req.header('x-gitee-token') ?? bodyToken);
      const outcome = await toggleGiteeRepoStar({
        pluginId: normalizedPluginId,
        repository: target.repository,
        token,
        desired,
      });

      if (!outcome.ok) {
        return res.status(401).json({
          success: false,
          requiresGiteeAuth: outcome.requiresGiteeAuth,
          reason: outcome.reason,
          pluginId: outcome.pluginId,
          starUrl: outcome.starUrl,
          error: outcome.error,
        });
      }

      res.json({
        success: true,
        pluginId: outcome.pluginId,
        starred: outcome.starred,
        stars: outcome.stars,
        starUrl: outcome.starUrl,
      });
    } catch (e: unknown) {
      if (e instanceof GiteeStarError) {
        return res.status(e.status).json({ success: false, error: e.message });
      }
      sendSafeError(res, e);
    }
  });

  // 从社区注册表条目安装/更新插件
  // SEC-AUTH: 管理员专属 —— 服务端会下载并执行第三方代码，风险等级等同于 ZIP 安装。
  // 支持 Accept: text/event-stream（或 body.stream === true）实时推送安装阶段与进度百分比，
  // 默认仍返回标准 JSON 响应以保持与既有调用方的兼容。
  app.post('/api/plugins/install-from-url', requireAuth('administrator'), async (req, res) => {
    const wantsStream = String(req.headers.accept || '').includes('text/event-stream') || req.body?.stream === true;
    const sendSse = (event: string, data: unknown) => {
      if (!wantsStream || res.writableEnded || res.destroyed) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    const sendProgress = (progress: {
      stage: 'downloading' | 'verifying' | 'installing' | 'activating' | 'complete';
      percent: number | null;
      loaded?: number;
      total?: number | null;
      downloadPercent?: number | null;
      detail?: string;
    }) => {
      sendSse('progress', progress);
    };
    const failResponse = (status: number, body: Record<string, unknown>) => {
      if (wantsStream) {
        sendSse('error', { status, ...body });
        if (!res.writableEnded) res.end();
        return;
      }
      return res.status(status).json(body);
    };
    const finishResponse = (body: Record<string, unknown>) => {
      if (wantsStream) {
        sendProgress({ stage: 'complete', percent: 100 });
        sendSse('result', body);
        if (!res.writableEnded) res.end();
        return;
      }
      return res.json(body);
    };

    try {
      const {
        downloadUrl,
        expectedId,
        allowDowngrade,
        executionMode: rawExecutionMode,
        approvePublicRoutes,
        approveCapabilities,
        approveNetworkHosts,
        integrity,
        signature,
        autoActivate,
      } = req.body || {};

      if (typeof downloadUrl !== 'string' || !downloadUrl.trim()) {
        return res.status(400).json({ success: false, error: '缺少 downloadUrl' });
      }
      if (expectedId !== undefined && !isValidPluginId(expectedId)) {
        return res.status(400).json({ success: false, error: 'expectedId 格式非法' });
      }

      const urlCheck = isSafeExternalUrl(downloadUrl.trim());
      if (!urlCheck.safe) {
        return res.status(400).json({ success: false, error: `安全拦截: 非法下载地址 (${urlCheck.reason})` });
      }

      if (!resolveCommunityInstallConfig(kernelContainer.db).enabled) {
        return res.status(403).json({
          success: false,
          code: 'COMMUNITY_INSTALL_DISABLED',
          error: COMMUNITY_INSTALL_DISABLED_MESSAGE,
        });
      }

      if (wantsStream) {
        res.status(200);
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders?.();
      }

      // 收窄到三种合法模式。用具名谓词而非内联比较 —— 加第四种模式时
      // 漏改这一处的后果是「该模式静默降级为默认」，且不产生任何报错。
      const executionMode = isValidExecutionMode(rawExecutionMode) ? rawExecutionMode : undefined;

      sendProgress({ stage: 'downloading', percent: null, loaded: 0, total: null, downloadPercent: null });
      let pkg: DownloadedPackage;
      try {
        pkg = await downloadPluginPackage(downloadUrl.trim(), {
          onProgress: (dl) => {
            const overallPercent = dl.percent !== null ? Math.round(dl.percent * 0.65) : null;
            sendProgress({
              stage: 'downloading',
              percent: overallPercent,
              loaded: dl.loaded,
              total: dl.total,
              downloadPercent: dl.percent,
            });
          },
        });
      } catch (e: unknown) {
        // 与 one-click-update 一致：服务端下载失败时让前端改为浏览器直传
        // 至 /api/plugins/upload-zip-raw，避免大包/网络环境导致整体失败。
        const message = e instanceof Error ? e.message : String(e);
        return failResponse(400, {
          success: false,
          error: message || '服务端下载插件包失败',
          fallbackToClient: true,
        });
      }

      sendProgress({ stage: 'verifying', percent: 72 });
      const attested = verifyCommunityPackage(
        pkg.zipPath,
        integrity,
        signature,
        process.env,
        expectedId ? { id: expectedId } : undefined,
      );
      if (!attested.ok) {
        removeTempZip(pkg.zipPath);
        return failResponse(400, { success: false, code: attested.code, error: attested.error });
      }

      const existing = expectedId ? kernelContainer.pluginHost.findByManifestId(expectedId) : null;
      const emitHostProgress = (step: string, detail?: string) => {
        if (step === 'validating') sendProgress({ stage: 'installing', percent: 80, detail });
        else if (step === 'extracting') sendProgress({ stage: 'installing', percent: 85, detail });
        else if (step === 'registering') sendProgress({ stage: 'installing', percent: 90, detail });
        else if (step === 'activating') sendProgress({ stage: 'activating', percent: 95, detail });
      };

      try {
        if (existing) {
          sendProgress({ stage: 'installing', percent: 78 });
          const result = await kernelContainer.pluginDistributionManager.updateFromZip(pkg.zipPath, {
            targetPluginId: existing.pluginId,
            executionMode,
            allowDowngrade: Boolean(allowDowngrade),
            communityOfficial: true,
            onProgress: emitHostProgress,
          });
          const secFields = installationSecurityFields(
            {
              ...result.manifest,
              executionMode: result.executionMode,
              executionModeCoerced: result.executionModeCoerced,
            },
            result.pluginId,
            approvePublicRoutes === true,
            approveCapabilities === true,
            approveNetworkHosts === true,
          );
          recordSecurityAudit('plugin.updated', {
            actorId: getActorId(req),
            pluginId: result.pluginId,
            manifestId: result.manifest?.id,
            oldVersion: result.oldVersion,
            newVersion: result.newVersion,
            snapshotId: result.snapshotId,
            via: 'install-from-url',
          });
          return finishResponse({
            success: true,
            updated: true,
            pluginId: result.pluginId,
            manifest: result.manifest,
            oldVersion: result.oldVersion,
            newVersion: result.newVersion,
            wasActive: result.wasActive,
            activated: result.wasActive,
            snapshotId: result.snapshotId,
            filename: pkg.filename,
            bytes: pkg.bytes,
            ...secFields,
          });
        }

        sendProgress({ stage: 'installing', percent: 78 });
        const result = await kernelContainer.pluginDistributionManager.installFromZip(pkg.zipPath, executionMode, {
          communityOfficial: true,
          onProgress: emitHostProgress,
        });
        const secFields = installationSecurityFields(
          result.manifest,
          result.pluginId,
          approvePublicRoutes === true,
          approveCapabilities === true,
          approveNetworkHosts === true,
        );

        let activated = false;
        let activationError: string | undefined;
        if (autoActivate !== false) {
          sendProgress({ stage: 'activating', percent: 95 });
          try {
            await kernelContainer.pluginHost.activatePlugin(result.pluginId);
            activated = true;
          } catch (actErr: unknown) {
            activationError = actErr instanceof Error ? actErr.message : String(actErr) || '插件激活失败';
            pluginLog.warn({ err: actErr, pluginId: result.pluginId }, 'Community plugin auto-activation failed');
          }
        }

        recordSecurityAudit('plugin.installed', {
          actorId: getActorId(req),
          pluginId: result.pluginId,
          manifestId: result.manifest?.id,
          via: 'url',
        });
        return finishResponse({
          success: true,
          updated: false,
          pluginId: result.pluginId,
          manifest: result.manifest,
          filename: pkg.filename,
          bytes: pkg.bytes,
          activated,
          ...(activationError ? { activationError } : {}),
          ...secFields,
        });
      } finally {
        // R-4：下载的临时 ZIP 在安装/更新完成后归还（内容已 copyFileSync 进插件目录）
        removeTempZip(pkg.zipPath);
      }
    } catch (err: unknown) {
      pluginLog.error(err);
      if (wantsStream && res.headersSent) {
        const rawMsg = err instanceof Error ? err.message : String(err);
        const message =
          process.env.NODE_ENV === 'production' ? 'Internal server error' : rawMsg || 'Internal server error';
        sendSse('error', { status: 500, success: false, error: message });
        if (!res.writableEnded) res.end();
        return;
      }
      sendSafeError(res, err);
    }
  });

  // 手动检查单个插件更新
  // SEC-AUTH: 该端点以插件 manifest 声明的 repo 为参数触发服务端 git / HTTP 出站请求，
  // 必须要求有效会话（不限制角色：插件中心教师亦可查看），避免成为未认证的出站请求放大面。
  app.post('/api/plugins/:id(*)/check-update', requireScopedAuth('authenticated'), async (req, res) => {
    try {
      const rawId = decodeURIComponent(req.params.id);
      const pluginId = kernelContainer.pluginHost.resolvePluginUuid(rawId);
      const row = kernelContainer.db.prepare('SELECT manifest FROM plugins WHERE id = ?').get(pluginId) as
        { manifest: string } | undefined;
      if (!row) return res.status(404).json({ success: false, error: 'Plugin not found' });

      let manifest: any;
      try {
        manifest = JSON.parse(row.manifest);
      } catch {
        return res.status(400).json({ success: false, error: 'Invalid manifest JSON' });
      }

      const src: UpdateSource | undefined = manifest.updateSource;
      if (!src?.type || !src?.repo) {
        return res.json({ success: true, hasUpdate: false, message: '该插件未声明更新源' });
      }

      const result = await checkVersion(src, manifest.version || '0.0.0', {
        forceRefresh: Boolean(req.body?.forceRefresh),
      });
      res.json({ success: true, ...result });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // 一键热更新插件 API
  app.post('/api/plugins/:id(*)/one-click-update', requireAuth('administrator'), async (req, res) => {
    let zipPath: string | undefined;
    try {
      const targetPluginId = decodeURIComponent(req.params.id);
      const { downloadUrl, integrity, signature } = req.body || {};

      if (downloadUrl) {
        const urlCheck = isSafeExternalUrl(downloadUrl);
        if (!urlCheck.safe) {
          return res.status(400).json({
            success: false,
            error: `安全拦截: 非法下载地址 (${urlCheck.reason})`,
          });
        }
        if (!resolveCommunityInstallConfig(kernelContainer.db).enabled) {
          return res.status(403).json({
            success: false,
            code: 'COMMUNITY_INSTALL_DISABLED',
            error: COMMUNITY_INSTALL_DISABLED_MESSAGE,
          });
        }
        // Server-side download with timeout fallback signal
        try {
          // G-4c：走 fetchWithSafeRedirects（DNS 校验 + 逐跳复检重定向）。
          // 这里只做了字面量校验就 fetch —— 实测 `redirect:'follow'` 会把 302
          // 目标引到内网且不复检，构成完整 SSRF 链。
          const resp = await fetchWithSafeRedirects(downloadUrl, {
            timeoutMs: 60_000,
            headers: { 'User-Agent': 'OpenLearnV2-PluginUpdater/1.0' },
          });
          if (!resp.ok) {
            return res.status(400).json({
              success: false,
              error: `下载更新包失败: HTTP ${resp.status}`,
              fallbackToClient: true,
            });
          }
          // R-4/L2a：流式落盘（原 `resp.arrayBuffer()` 整包进内存后再交给安装链路）
          zipPath = await streamHttpBodyToFile(resp, getMaxUploadBodyBytes());
        } catch (e: any) {
          const isTimeout = e.name === 'TimeoutError' || e.message?.includes('timeout');
          if (e.message === 'response-too-large') {
            return res.status(400).json({
              success: false,
              error: `更新包超过 ${Math.floor(getMaxUploadBodyBytes() / 1024 / 1024)}MB 上限`,
              fallbackToClient: true,
            });
          }
          return res.status(400).json({
            success: false,
            error: isTimeout ? '服务端下载超时，请尝试从客户端直传' : `下载失败: ${e.message}`,
            fallbackToClient: true,
          });
        }
      } else {
        // 市场更新不可用时，统一走客户端 ZIP 直传（update-zip-raw），不再回退
        // 任何硬编码的本地路径——历史路径指向已下架的插件，长期是死分支。
        return res.status(400).json({
          success: false,
          error: '缺少 downloadUrl：请先执行检查更新获取下载地址，或通过 ZIP 上传更新',
          fallbackToClient: true,
        });
      }

      if (downloadUrl && zipPath) {
        const existing = kernelContainer.pluginHost.getPluginManifest(targetPluginId);
        const expectedId = existing?.id ?? targetPluginId;
        const attested = verifyCommunityPackage(
          zipPath,
          integrity,
          signature,
          process.env,
          expectedId ? { id: expectedId } : undefined,
        );
        if (!attested.ok) {
          return res.status(400).json({ success: false, code: attested.code, error: attested.error });
        }
      }

      const result = await kernelContainer.pluginDistributionManager.updateFromZip(zipPath, {
        targetPluginId,
        allowDowngrade: false,
        communityOfficial: true,
      });

      recordSecurityAudit('plugin.updated', {
        actorId: getActorId(req),
        pluginId: result.pluginId,
        manifestId: result.manifest?.id,
        oldVersion: result.oldVersion,
        newVersion: result.newVersion,
        snapshotId: result.snapshotId,
        via: 'one-click-update',
      });

      res.json({
        success: true,
        updated: true,
        pluginId: result.pluginId,
        manifest: result.manifest,
        oldVersion: result.oldVersion,
        newVersion: result.newVersion || '1.2.0',
        wasActive: result.wasActive,
        snapshotId: result.snapshotId,
      });
    } catch (err: any) {
      pluginLog.error(err);
      sendSafeError(res, err);
    } finally {
      // R-4：下载的临时 ZIP 在更新完成后归还
      removeTempZip(zipPath);
    }
  });

  // V3.0: 查询插件贡献点摘要
  app.get('/api/plugins/:id(*)/contributions', requireScopedAuth('authenticated'), (req, res) => {
    try {
      const rawId = decodeURIComponent(req.params.id);
      const summary = kernelContainer.pluginHost.listContributions(rawId);
      res.json({ success: true, result: summary });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // V3.1: 读取插件配置（schema + 当前值）
  // SEC：配置值可能含第三方服务密钥等秘密，仅教师/管理员可读（审计 R-5）。
  // 此前只要求登录 —— 学生账号可读任意插件的全部配置值。
  app.get('/api/plugins/:id(*)/config', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      const rawId = decodeURIComponent(req.params.id);
      const pluginId = kernelContainer.pluginHost.resolvePluginUuid(rawId);
      const row = kernelContainer.db.prepare('SELECT manifest FROM plugins WHERE id = ?').get(pluginId) as
        { manifest: string } | undefined;
      if (!row) {
        return res.status(404).json({ success: false, error: 'Plugin not found' });
      }
      const manifest = JSON.parse(row.manifest);
      // Issue #151：可选按班级/学校返回该作用域下的有效值（缺省平台值）。
      const classId = typeof req.query.classId === 'string' ? req.query.classId : undefined;
      const schoolId = typeof req.query.schoolId === 'string' ? req.query.schoolId : undefined;
      res.json({
        success: true,
        result: {
          schema: manifest.configuration?.properties ?? {},
          values: kernelContainer.pluginHost.getPluginConfig(pluginId, manifest, { classId, schoolId }),
        },
      });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // V3.1: 更新插件配置
  app.post('/api/plugins/:id(*)/config', requireAuth('administrator'), (req, res) => {
    try {
      const rawId = decodeURIComponent(req.params.id);
      const pluginId = kernelContainer.pluginHost.resolvePluginUuid(rawId);
      const updates = req.body;
      if (!updates || typeof updates !== 'object') {
        return res.status(400).json({ success: false, error: 'Body must be an object of key-value pairs' });
      }
      const row = kernelContainer.db.prepare('SELECT manifest FROM plugins WHERE id = ?').get(pluginId) as
        { manifest: string } | undefined;
      if (!row) {
        return res.status(404).json({ success: false, error: 'Plugin not found' });
      }
      const manifest = JSON.parse(row.manifest);
      // Issue #151：`?scopeType=class&scopeId=<classId>` 写入班级覆盖；缺省写平台层。
      const scopeTypeRaw = typeof req.query.scopeType === 'string' ? req.query.scopeType : 'platform';
      if (scopeTypeRaw !== 'platform' && scopeTypeRaw !== 'school' && scopeTypeRaw !== 'class') {
        return res.status(400).json({ success: false, error: 'scopeType 必须是 platform / school / class' });
      }
      const scopeId = typeof req.query.scopeId === 'string' ? req.query.scopeId : '';
      if (scopeTypeRaw !== 'platform' && !scopeId) {
        return res.status(400).json({ success: false, error: '非平台作用域必须提供 scopeId' });
      }
      kernelContainer.pluginHost.setPluginConfig(pluginId, manifest, updates, {
        scopeType: scopeTypeRaw,
        scopeId,
      });
      res.json({ success: true });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // ── 插件出站域名（R-02）：提案 / 已批准 / 已拒绝三项分开返回 ────────────────
  //
  // 背景（`docs/audit/trust-boundary-hardening-audit-2026-10-14.md` R-02）：
  // 清单里的 `network.outbound` **只是申请**，真正放行的是管理员写入
  // `plugin_network_grants` 的域名（运行时 `listApprovedNetHosts` 是唯一真相源）。
  // 此前 `approvePluginNetHosts` 没有任何调用方 —— 第三方插件无论如何都拿不到
  // 出站权（fail-closed 安全，但管理员也无从授权，且界面上完全看不到）。
  // 这组接口把那条路补上，并把「声明了但永远不可批准」的项连原因一起回显。

  /** 解析插件并取得授权表用的双键（DB UUID + manifest.id）。 */
  function resolvePluginGrantKeys(rawId: string): { pluginId: string; manifest: any; keys: string[] } | null {
    const pluginId = kernelContainer.pluginHost.resolvePluginUuid(rawId);
    const row = kernelContainer.db.prepare('SELECT manifest FROM plugins WHERE id = ?').get(pluginId) as
      { manifest: string } | undefined;
    if (!row) return null;
    let manifest: any;
    try {
      manifest = JSON.parse(row.manifest);
    } catch {
      manifest = {};
    }
    const keys = [pluginId, manifest?.id].filter((k): k is string => typeof k === 'string' && k.length > 0);
    return { pluginId, manifest, keys };
  }

  app.get('/api/plugins/:id(*)/network-grants', requireAuth('administrator'), (req, res) => {
    try {
      const resolved = resolvePluginGrantKeys(decodeURIComponent(req.params.id));
      if (!resolved) return res.status(404).json({ success: false, error: 'Plugin not found' });
      const verdicts = classifyNetHostProposals(manifestOutboundHosts(resolved.manifest));
      res.json({
        success: true,
        pluginId: resolved.pluginId,
        manifestId: resolved.manifest?.id ?? null,
        /** 清单申请且可批准的域名（尚未授权的仍在里面）。 */
        proposed: verdicts.filter((v) => v.approvable).map((v) => v.host as string),
        /** 已写入授权表、运行时真正放行的域名。 */
        approved: listApprovedNetHosts(kernelContainer.db as never, resolved.keys),
        /** 声明了但永远造不了授权的项（回环/私有/通配符），带原因。 */
        rejected: verdicts.filter((v) => !v.approvable).map((v) => ({ host: v.raw, reason: v.reason })),
      });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.post('/api/plugins/:id(*)/network-grants', requireAuth('administrator'), (req, res) => {
    try {
      const resolved = resolvePluginGrantKeys(decodeURIComponent(req.params.id));
      if (!resolved) return res.status(404).json({ success: false, error: 'Plugin not found' });

      const requested = (req.body as { hosts?: unknown })?.hosts;
      if (!Array.isArray(requested) || requested.length === 0) {
        return res.status(400).json({ success: false, error: 'hosts 必须是非空字符串数组' });
      }

      // 只接受归一化后能通过的项。回环/私有/通配符在这里就被挡掉，
      // 不依赖前端是否做了校验。
      const verdicts = classifyNetHostProposals(requested);
      const accepted = approvePluginNetHosts(
        kernelContainer.db as never,
        resolved.keys,
        verdicts.filter((v) => v.approvable).map((v) => v.host as string),
      );
      const rejected = verdicts.filter((v) => !v.approvable).map((v) => ({ host: v.raw, reason: v.reason }));

      recordSecurityAudit('plugin.network_grant_approved', {
        actorId: getActorId(req),
        pluginId: resolved.pluginId,
        manifestId: resolved.manifest?.id,
        hosts: accepted,
      });

      res.json({
        success: accepted.length > 0,
        approved: accepted,
        rejected,
        ...(accepted.length === 0 ? { error: '没有可批准的域名（均未通过归一化校验）' } : {}),
      });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  /** 撤销：允许用 body.host 或 query.host（DELETE 带 body 不总被支持）。 */
  app.delete('/api/plugins/:id(*)/network-grants', requireAuth('administrator'), (req, res) => {
    try {
      const resolved = resolvePluginGrantKeys(decodeURIComponent(req.params.id));
      if (!resolved) return res.status(404).json({ success: false, error: 'Plugin not found' });

      const host = (req.body as { host?: unknown })?.host ?? req.query.host;
      if (typeof host !== 'string' || !host.trim()) {
        return res.status(400).json({ success: false, error: 'host 必须是字符串' });
      }
      const removed = revokePluginNetHost(kernelContainer.db as never, resolved.keys, host);
      if (!removed) {
        return res.status(404).json({ success: false, error: `未找到已批准的域名：${host}` });
      }
      recordSecurityAudit('plugin.network_grant_revoked', {
        actorId: getActorId(req),
        pluginId: resolved.pluginId,
        manifestId: resolved.manifest?.id,
        host,
      });
      res.json({ success: true, revoked: host });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.post('/api/plugins/:id(*)/toggle', requireAuth('administrator'), async (req, res) => {
    try {
      const rawId = decodeURIComponent(req.params.id);
      const cmd = kernelContainer.commandBus.createCommand('plugin.toggle', { pluginId: rawId }, getActorId(req));
      const result = await kernelContainer.commandBus.execute(cmd);
      res.json(result);
    } catch (err: any) {
      sendSafeError(res, err);
    }
  });
  // ── 插件数据（孤立数据）管理（Issue #141）────────────────────────────────
  //
  // 卸载默认保留插件数据（dataPolicy=keep）：表 / plugin_migrations / plugin_storage
  // 原样留库并登记；本组接口负责列出 / 导出归档 / 清除。
  // 注册顺序必须早于下方 `GET /api/plugins/:id(*)` 通配，否则会被当成插件 id。

  /** 解析 key：优先 plugin_id（UUID），其次 manifest_id 别名（唯一命中才接受）。 */
  function resolveOrphanRecord(key: string): { record?: OrphanDataRecord; ambiguous?: boolean; notFound?: boolean } {
    const records = listOrphanData(kernelContainer.db);
    const byPluginId = records.find((r) => r.pluginId === key);
    if (byPluginId) return { record: byPluginId };
    const byManifest = records.filter((r) => r.manifestId === key);
    if (byManifest.length === 1) return { record: byManifest[0] };
    if (byManifest.length > 1) return { ambiguous: true };
    return { notFound: true };
  }

  /** 归档目录必须与 PluginHost.getPluginDataExportDir() 同口径（数据目录下、不在 /plugins 静态服务内）。 */
  const pluginDataExportDir = path.join(path.dirname(getPluginsDir()), 'plugin-data-exports');

  function exportOrphanData(record: OrphanDataRecord): { file: string; tables: string[]; rowCount: number } {
    const prefixes = [
      ...new Set([
        ...record.tablePrefixes,
        ...listAllowedPluginTablePrefixes(record.pluginId, record.manifestId, true),
      ]),
    ];
    const targetFile = path.join(
      pluginDataExportDir,
      `${sanitizeFileNameSegment(record.manifestId)}__${record.pluginId}__${Date.now()}.sql`,
    );
    const result = exportPluginDataToSql(kernelContainer.db, {
      manifestId: record.manifestId,
      pluginId: record.pluginId,
      prefixes,
      targetFile,
    });
    updateOrphanDataExportPath(kernelContainer.db, record.manifestId, record.pluginId, result.file);
    return result;
  }

  app.get('/api/plugins/orphan-data', requireAuth('administrator'), (_req, res) => {
    try {
      const items = listOrphanData(kernelContainer.db).map((record) => ({
        ...record,
        tableCount: record.tableNames.length,
        archiveDir: pluginDataExportDir,
      }));
      res.json({ success: true, items, exportDir: pluginDataExportDir });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.post('/api/plugins/orphan-data/:key(*)/export', requireAuth('administrator'), (req, res) => {
    try {
      const key = decodeURIComponent(req.params.key);
      const { record, ambiguous, notFound } = resolveOrphanRecord(key);
      if (ambiguous)
        return res
          .status(409)
          .json({ success: false, error: `Orphan data key "${key}" matches multiple records; use plugin id` });
      if (notFound || !record) return res.status(404).json({ success: false, error: `Orphan data not found: ${key}` });
      const exported = exportOrphanData(record);
      recordSecurityAudit('plugin.data_exported', {
        actorId: getActorId(req),
        pluginId: record.pluginId,
        manifestId: record.manifestId,
        file: exported.file,
        tables: exported.tables.length,
        rows: exported.rowCount,
      });
      res.json({ success: true, ...exported, archiveDir: pluginDataExportDir });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.get('/api/plugins/orphan-data/:key(*)/archive', requireAuth('administrator'), (req, res) => {
    try {
      const key = decodeURIComponent(req.params.key);
      const { record, ambiguous, notFound } = resolveOrphanRecord(key);
      if (ambiguous)
        return res
          .status(409)
          .json({ success: false, error: `Orphan data key "${key}" matches multiple records; use plugin id` });
      if (notFound || !record) return res.status(404).json({ success: false, error: `Orphan data not found: ${key}` });
      if (!record.lastExportPath) {
        return res
          .status(404)
          .json({ success: false, error: 'No archive exported yet; call the export endpoint first' });
      }
      const resolved = path.resolve(record.lastExportPath);
      if (!resolved.startsWith(path.resolve(pluginDataExportDir) + path.sep)) {
        return res.status(400).json({ success: false, error: 'Archive path is outside the export directory' });
      }
      if (!fs.existsSync(resolved)) {
        return res.status(404).json({ success: false, error: 'Archive file is missing on disk' });
      }
      res.download(resolved, path.basename(resolved));
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.delete('/api/plugins/orphan-data/:key(*)', requireAuth('administrator'), (req, res) => {
    try {
      const key = decodeURIComponent(req.params.key);
      const { record, ambiguous, notFound } = resolveOrphanRecord(key);
      if (ambiguous)
        return res
          .status(409)
          .json({ success: false, error: `Orphan data key "${key}" matches multiple records; use plugin id` });
      if (notFound || !record) return res.status(404).json({ success: false, error: `Orphan data not found: ${key}` });
      // 二次确认：清除数据不可恢复，必须显式带 confirm=<pluginId>。
      if (String(req.body?.confirm ?? req.query.confirm ?? '') !== record.pluginId) {
        return res.status(400).json({
          success: false,
          error: 'Clearing plugin data is irreversible; pass confirm=<pluginId> to proceed',
          pluginId: record.pluginId,
        });
      }
      // purge 前自动导出：没有归档就先生成一份，保证「清除过 = 有归档」。
      if (!record.lastExportPath || !fs.existsSync(record.lastExportPath)) {
        const exported = exportOrphanData(record);
        record.lastExportPath = exported.file;
      }
      const purged = purgePluginData(kernelContainer.db, record);
      recordSecurityAudit('plugin.data_purged', {
        actorId: getActorId(req),
        pluginId: record.pluginId,
        manifestId: record.manifestId,
        droppedTables: purged.droppedTables.length,
        deletedStorageRows: purged.deletedStorageRows,
        exportFile: record.lastExportPath,
      });
      res.json({ success: true, ...purged, exportFile: record.lastExportPath });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // ── Plugin Update Snapshots & Safe Rollback (Admin Only; registered BEFORE /:id(*) catch-alls) ──
  app.get('/api/plugins/:id(*)/snapshots', requireAuth('administrator'), (req, res) => {
    try {
      const targetId = decodeURIComponent(req.params.id);
      const snapshots = kernelContainer.pluginHost.listPluginSnapshots(targetId);
      res.json({ success: true, snapshots });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('is not installed')) {
        return res.status(404).json({ success: false, error: msg });
      }
      pluginLog.error(err);
      sendSafeError(res, err);
    }
  });

  app.post('/api/plugins/:id(*)/rollback', requireAuth('administrator'), async (req, res) => {
    try {
      const targetId = decodeURIComponent(req.params.id);
      const snapshotId = typeof req.body?.snapshotId === 'string' ? req.body.snapshotId.trim() : undefined;
      if (snapshotId && !/^[A-Za-z0-9_-]{4,120}$/.test(snapshotId)) {
        return res.status(400).json({ success: false, error: '非法的快照 ID 格式' });
      }
      const result = await kernelContainer.pluginHost.rollbackPluginToSnapshot(targetId, snapshotId, getActorId(req));
      res.json({ success: true, ...result });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('is not installed')) {
        return res.status(404).json({ success: false, error: msg });
      }
      if (
        msg.includes('No rollback snapshot') ||
        msg.includes('not found') ||
        msg.includes('Cannot rollback system plugin') ||
        msg.includes('incomplete')
      ) {
        return res.status(400).json({ success: false, error: msg });
      }
      pluginLog.error(err);
      sendSafeError(res, err);
    }
  });

  app.delete('/api/plugins/:id(*)/snapshots/:snapshotId', requireAuth('administrator'), (req, res) => {
    try {
      const targetId = decodeURIComponent(req.params.id);
      const snapshotId = decodeURIComponent(req.params.snapshotId);
      if (!/^[A-Za-z0-9_-]{4,120}$/.test(snapshotId)) {
        return res.status(400).json({ success: false, error: '非法的快照 ID 格式' });
      }
      const deleted = kernelContainer.pluginHost.deletePluginSnapshot(targetId, snapshotId);
      if (!deleted) {
        return res.status(404).json({ success: false, error: `快照 "${snapshotId}" 不存在` });
      }
      recordSecurityAudit('plugin.snapshot.deleted', {
        actorId: getActorId(req),
        pluginId: targetId,
        snapshotId,
      });
      res.json({ success: true, deleted: true, snapshotId });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('is not installed')) {
        return res.status(404).json({ success: false, error: msg });
      }
      pluginLog.error(err);
      sendSafeError(res, err);
    }
  });

  app.delete('/api/plugins/:id(*)', requireAuth('administrator'), async (req, res) => {
    try {
      const rawId = decodeURIComponent(req.params.id);
      const requestedPolicy = String(req.query.dataPolicy ?? req.body?.dataPolicy ?? 'keep');
      if (requestedPolicy !== 'keep' && requestedPolicy !== 'purge') {
        return res
          .status(400)
          .json({ success: false, error: `Invalid dataPolicy "${requestedPolicy}" (expected keep | purge)` });
      }
      // 卸载即清除数据（purge）是不可恢复操作：必须显式带 confirm=purge 二次确认。
      if (requestedPolicy === 'purge' && String(req.query.confirm ?? req.body?.confirm ?? '') !== 'purge') {
        return res.status(400).json({
          success: false,
          error:
            'dataPolicy=purge removes plugin data irreversibly after exporting an archive; pass confirm=purge to proceed',
        });
      }
      const cmd = kernelContainer.commandBus.createCommand(
        'plugin.uninstall',
        { pluginId: rawId, dataPolicy: requestedPolicy },
        getActorId(req),
      );
      const result = await kernelContainer.commandBus.execute(cmd);
      res.json(result);
    } catch (err: any) {
      sendSafeError(res, err);
    }
  });

  // GET single plugin by UUID or manifest.id alias (Placed AFTER /config, /toggle, /contributions)
  // G-3：此前本路由**完全没有 requireAuth()**，而同文件其余 15 个插件路由都有。
  // 后果：匿名可枚举全部插件的 id / manifestId / version / executionMode /
  // capabilitiesProposed —— 即平台装了哪些插件、每个插件声明了什么能力，可被完整测绘。
  // executionMode 与 capabilitiesProposed 尤其敏感：它们直接描述攻击面的形状。
  app.get('/api/plugins/:id(*)', async (req, res, next) => {
    // 插件 RESTful 网关（注册于本文件末尾）依赖 `/api/plugins/:pluginId/*` 匹配
    // 「多段 manifest id + 子路径」的 GET 请求（如
    // `/api/plugins/@openlearn/plugin-x/health`）。但本路由的 `:id(*)` 通配会先于
    // 网关捕获整条路径（id = "@openlearn/plugin-x/health"）。
    //
    // 放行必须发生在 requireAuth() 之前。否则管理员批准的公开 GET
    // （plugin_public_routes）会先被这里打成 401，网关的匿名放行永远走不到。
    // 纯 id（可能带 URL 编码的 %2F，Express 已解码为单段语义）仍要求登录后再查详情。
    const rawIdPath = req.params.id ?? '';
    if (rawIdPath.includes('/') && !rawIdPath.includes('%2F')) {
      return next();
    }
    requireAuth()(req, res, () => {
      void (async () => {
        try {
          const rawId = decodeURIComponent(rawIdPath);
          const cmd = kernelContainer.commandBus.createCommand('plugin.info', { pluginId: rawId }, getActorId(req));
          const result = await kernelContainer.commandBus.execute(cmd);
          res.json(result);
        } catch (err: any) {
          // 走 sendSafeError 统一脱敏（审计 R-5）：此前此处直接回 err.message，
          // 内部异常文本（含路径/SQL 片段）会泄露给客户端；本文件其余路由
          // 均已走 sendSafeError，只差这一处。
          sendSafeError(res, err, 404);
        }
      })();
    });
  });

  app.post('/api/plugins', requireAuth('administrator'), async (req, res) => {
    try {
      const { sourceCode } = req.body;
      const cmd = kernelContainer.commandBus.createCommand('plugin.install', { sourceCode }, getActorId(req));
      const result = await kernelContainer.commandBus.execute(cmd);
      res.json(result);
    } catch (err: any) {
      pluginLog.error(err);
      sendSafeError(res, err);
    }
  });

  app.post('/api/plugins/upload-zip', requireAuth('administrator'), async (req, res) => {
    try {
      const { base64Data, filename, executionMode } = req.body;
      const cmd = kernelContainer.commandBus.createCommand(
        'plugin.install_zip',
        { base64Data, filename, executionMode },
        getActorId(req),
      );
      const result = await kernelContainer.commandBus.execute(cmd);
      res.json(result);
    } catch (err: any) {
      pluginLog.error(err);
      sendSafeError(res, err);
    }
  });

  // Raw binary upload — avoids base64 overhead for large plugin zips
  // 审计 R-4：body 上限与解压炸弹上限同源（getMaxUploadBodyBytes）。
  // 此前硬编码 '400mb'，与 install-utils 的 300MB 解压上限各写各的 ——
  // 调小 OPENLEARN_MAX_ZIP_SIZE 不收窄 body，超限包仍会被整包收进内存后才拒。
  //
  // R-4/L2a：body **流式落盘**（streamBodyToTempZip 替换 express.raw）——
  // 任意时刻内存里只有一个 chunk；超限按实际写入字节判定（不信任 content-length）。
  const zipUploadLimitBytes = getMaxUploadBodyBytes();
  app.post('/api/plugins/upload-zip-raw', requireAuth('administrator'), async (req, res) => {
    let zipPath: string | undefined;
    try {
      zipPath = await streamBodyToTempZip(req, res, zipUploadLimitBytes);
      const filename = req.headers['x-filename']
        ? decodeURIComponent(req.headers['x-filename'] as string)
        : 'plugin.zip';
      const executionModeHeader = String(req.headers['x-execution-mode'] || '').toLowerCase();
      const executionMode = isValidExecutionMode(executionModeHeader)
        ? (executionModeHeader as PluginExecutionMode)
        : undefined;
      const modeHeader = String(req.headers['x-install-mode'] || 'install').toLowerCase();
      const allowDowngrade = String(req.headers['x-allow-downgrade'] || '').toLowerCase() === 'true';
      const targetPluginId = req.headers['x-target-plugin-id']
        ? decodeURIComponent(String(req.headers['x-target-plugin-id']))
        : undefined;

      const approvePublicRoutes = headerFlag(req, 'x-approve-public-routes');
      const approveCapabilities = headerFlag(req, 'x-approve-capabilities');
      const approveNetworkHosts = headerFlag(req, 'x-approve-network-hosts');
      const isCommunityInstall = headerFlag(req, 'x-community-install');

      const expectedId = targetPluginId
        ? (kernelContainer.pluginHost.getPluginManifest(targetPluginId)?.id ?? targetPluginId)
        : undefined;
      const attestation = await assertCommunityZipAttestation(req, zipPath, expectedId);
      if (!attestation.ok) {
        return res.status(attestation.status).json(attestation.body);
      }

      if (modeHeader === 'update') {
        const result = await kernelContainer.pluginDistributionManager.updateFromZip(zipPath, {
          targetPluginId,
          executionMode,
          allowDowngrade,
          communityOfficial: isCommunityInstall,
        });
        recordSecurityAudit('plugin.installed', {
          actorId: getActorId(req),
          pluginId: result.pluginId,
          manifestId: result.manifest?.id,
          via: 'zip-raw-update',
          signatureStatus: attestation.signatureStatus,
          publisher: attestation.publisher,
          integrity: attestation.integrity,
        });
        if (attestation.signatureStatus === 'unverified_local_acknowledged') {
          recordSecurityAudit('plugin.unverified_local_bypassed', {
            actorId: getActorId(req),
            pluginId: result.pluginId,
            manifestId: result.manifest?.id,
            filename,
          });
        }
        return res.json({
          success: true,
          updated: true,
          pluginId: result.pluginId,
          manifest: result.manifest,
          oldVersion: result.oldVersion,
          newVersion: result.newVersion,
          wasActive: result.wasActive,
          snapshotId: result.snapshotId,
          filename,
          ...installationSecurityFields(
            {
              ...result.manifest,
              executionMode: result.executionMode,
              executionModeCoerced: result.executionModeCoerced,
            },
            result.pluginId,
            approvePublicRoutes,
            approveCapabilities,
          ),
        });
      }

      const result = await kernelContainer.pluginDistributionManager.installFromZip(zipPath, executionMode, {
        communityOfficial: isCommunityInstall,
      });
      recordSecurityAudit('plugin.installed', {
        actorId: getActorId(req),
        pluginId: result.pluginId,
        manifestId: result.manifest?.id,
        via: 'zip-raw',
        signatureStatus: attestation.signatureStatus,
        publisher: attestation.publisher,
        integrity: attestation.integrity,
      });
      if (attestation.signatureStatus === 'unverified_local_acknowledged') {
        recordSecurityAudit('plugin.unverified_local_bypassed', {
          actorId: getActorId(req),
          pluginId: result.pluginId,
          manifestId: result.manifest?.id,
          filename,
        });
      }
      // result.pluginId is DB UUID; result.manifest keeps package metadata
      res.json({
        success: true,
        updated: false,
        pluginId: result.pluginId,
        manifest: result.manifest,
        filename,
        ...installationSecurityFields(
          result.manifest,
          result.pluginId,
          approvePublicRoutes,
          approveCapabilities,
          approveNetworkHosts,
        ),
      });
    } catch (err: any) {
      // 413 已在流式中间件里直接响应过
      if (err?.message === 'payload-too-large') return;
      if (err?.message === 'empty-body') {
        return res.status(400).json({ success: false, error: 'Empty or invalid zip file' });
      }
      pluginLog.error(err);
      sendSafeError(res, err);
    } finally {
      // 安装链路只消费 zipPath 的内容（已 copyFileSync 进插件目录），临时文件在此归还
      removeTempZip(zipPath);
    }
  });

  // Explicit update endpoint (card "Update" button)
  // R-4/L2a：与 upload-zip-raw 同一套流式落盘 + 临时文件归还
  app.post('/api/plugins/:id(*)/update-zip-raw', requireAuth('administrator'), async (req, res) => {
    let zipPath: string | undefined;
    try {
      const targetPluginId = decodeURIComponent(req.params.id);
      zipPath = await streamBodyToTempZip(req, res, zipUploadLimitBytes);
      const expectedUpdateId = kernelContainer.pluginHost.getPluginManifest(targetPluginId)?.id ?? targetPluginId;
      const attestation = await assertCommunityZipAttestation(req, zipPath, expectedUpdateId);
      if (!attestation.ok) {
        return res.status(attestation.status).json(attestation.body);
      }
      const executionModeHeader = String(req.headers['x-execution-mode'] || '').toLowerCase();
      const executionMode = isValidExecutionMode(executionModeHeader)
        ? (executionModeHeader as PluginExecutionMode)
        : undefined;
      const allowDowngrade = String(req.headers['x-allow-downgrade'] || '').toLowerCase() === 'true';
      const result = await kernelContainer.pluginDistributionManager.updateFromZip(zipPath, {
        targetPluginId,
        executionMode,
        allowDowngrade,
        communityOfficial: headerFlag(req, 'x-community-install'),
      });
      recordSecurityAudit('plugin.installed', {
        actorId: getActorId(req),
        pluginId: result.pluginId,
        manifestId: result.manifest?.id,
        via: 'update-zip-raw',
        signatureStatus: attestation.signatureStatus,
        publisher: attestation.publisher,
        integrity: attestation.integrity,
      });
      if (attestation.signatureStatus === 'unverified_local_acknowledged') {
        recordSecurityAudit('plugin.unverified_local_bypassed', {
          actorId: getActorId(req),
          pluginId: result.pluginId,
          manifestId: result.manifest?.id,
          filename: targetPluginId,
        });
      }
      res.json({
        success: true,
        updated: true,
        pluginId: result.pluginId,
        manifest: result.manifest,
        oldVersion: result.oldVersion,
        newVersion: result.newVersion,
        wasActive: result.wasActive,
        snapshotId: result.snapshotId,
        ...installationSecurityFields(
          {
            ...result.manifest,
            executionMode: result.executionMode,
            executionModeCoerced: result.executionModeCoerced,
          },
          result.pluginId,
          headerFlag(req, 'x-approve-public-routes'),
          headerFlag(req, 'x-approve-capabilities'),
          headerFlag(req, 'x-approve-network-hosts'),
        ),
      });
    } catch (err: any) {
      if (err?.message === 'payload-too-large') return;
      if (err?.message === 'empty-body') {
        return res.status(400).json({ success: false, error: 'Empty or invalid zip file' });
      }
      pluginLog.error(err);
      sendSafeError(res, err);
    } finally {
      removeTempZip(zipPath);
    }
  });

  // Plugin command execution endpoint (V3.0: frontend invokeCommand bridge)
  // SEC-AUTH: 该端点被前端插件宿主全局调用，教师端与学生端共用同一宿主
  // （src/main.tsx 单例，学生端学习面板/考试全屏视图亦会派发命令）。
  // 因此此处只要求"有效会话"，不得限制角色 —— 改成 requireAuth('teacher','administrator')
  // 会直接打断学生端功能。
  app.post('/api/plugins/execute-command', requireScopedAuth('authenticated'), async (req, res) => {
    try {
      const { type, payload } = req.body;
      if (!type) {
        return res.status(400).json({ success: false, error: 'Missing command type' });
      }

      // G-2：删除「后缀模糊匹配」。
      //
      // 此前当 `type` 未精确命中时，会遍历全部已注册 handler key，
      // 用 `key.endsWith(':' + type) || key.endsWith('.' + type)` 找一个**后缀相同**的
      // key 来派发。后果：调用方只需知道某个**裸**命令名（如 `open_panel`），
      // 就能命中**任意插件**注册的 handler（含其他插件命名空间下的）——
      // 把「我只能调我自己的命令」变成了「我能调所有后缀匹配的」。
      //
      // 正确做法：命令名要么就是完整的 namespaced commandType，
      // 要么由插件宿主用已知的 pluginId + manifestId 正确加前缀后再派发
      // （见 packages/core/plugin-host/plugin-namespace.ts，
      //   ctx.invokeCommand 即走该路径）。本端点不做猜测。
      const resolvedType = type;
      const bus = kernelContainer.commandBus;

      // 精确命中失败即拒绝：不 fallback、不猜测命名空间。
      // commandBus 的 interceptor 会再兜一层（未注册 action descriptor 的命令 default-deny）。
      //
      // 存在性预检走 CommandBus.hasHandler() 公开方法（审计 R-3）——
      // 修复前此处 `(bus as any).handlers / legacyHandlers` 直接读两个私有 Map，
      // CommandBus 一重构预检就静默失效（`?.has?.()` 落空 ⇒ 永远 404）。
      if (!bus.hasHandler?.(resolvedType)) {
        pluginLog.warn({ commandType: resolvedType }, '[execute-command] no handler for command type');
        // F-0022 / IL08EQ: 与 sandbox-command 使用同一 code + 文案结构，
        // 前端可按 code 分支处理，不再出现两种「命令派发失败」措辞。
        return res.status(404).json({
          success: false,
          code: 'COMMAND_HANDLER_NOT_REGISTERED',
          error:
            `No handler registered for command type "${resolvedType}". ` +
            `Callers must send the fully-namespaced commandType (see plugin-namespace.ts).`,
        });
      }

      const cmd = await kernelContainer.commandBus.createCommand(resolvedType, payload ?? {}, getActorId(req));
      const viewer = lessonViewerFromRequest(req);
      const result = viewer
        ? await runWithLessonViewer(viewer, () => kernelContainer.commandBus.execute(cmd))
        : await kernelContainer.commandBus.execute(cmd);
      res.json({ success: true, result });
    } catch (err: any) {
      pluginLog.error({ error: err.message }, '[execute-command]');
      sendSafeError(res, err);
    }
  });

  // 沙箱前端专用命令通道：强制使用插件自身 actor (plugin:<manifestId>)，杜绝 Confused Deputy
  app.post('/api/plugins/:id(*)/sandbox-command', requireScopedAuth('authenticated'), async (req, res) => {
    try {
      const { type, payload } = req.body;
      if (!type) {
        return res.status(400).json({ success: false, code: 'COMMAND_TYPE_REQUIRED', error: 'Missing command type' });
      }

      const targetId = decodeURIComponent(req.params.id);
      const host = kernelContainer.pluginHost;
      const pluginId = host.resolvePluginUuid(targetId);
      const manifest = host.getPluginManifest(pluginId);
      if (!manifest) {
        return res
          .status(404)
          .json({ success: false, code: 'PLUGIN_NOT_FOUND', error: `Plugin "${targetId}" not found` });
      }

      const manifestId = manifest.id;
      const pluginActor = pluginActorIdFor(manifestId, pluginId);
      const resolvedType = resolvePluginCommandType(type, manifestId);
      const bus = kernelContainer.commandBus;

      if (!bus.hasHandler?.(resolvedType)) {
        pluginLog.warn({ commandType: resolvedType }, '[sandbox-command] no handler for command type');
        return res.status(404).json({
          success: false,
          code: 'COMMAND_HANDLER_NOT_REGISTERED',
          error: `No handler registered for command type "${resolvedType}".`,
        });
      }

      const rawCmd = bus.createCommand(resolvedType, payload ?? {}, pluginActor);
      const boundCmd = bindPluginCommand(rawCmd, pluginActor);
      const viewer = lessonViewerFromRequest(req);
      const result = viewer
        ? await runWithLessonViewer(viewer, () => bus.execute(boundCmd as never))
        : await bus.execute(boundCmd as never);
      res.json({ success: true, result });
    } catch (err: any) {
      pluginLog.error({ error: err.message }, '[sandbox-command]');
      sendSafeError(res, err);
    }
  });

  // 管理员事后批准或撤回插件清单里声明的公开路由。
  // auth: false 本身不放行；本端点把 method+path 写入 plugin_public_routes。
  app.post('/api/plugins/:id(*)/public-routes', requireAuth('administrator'), (req, res) => {
    try {
      const rawId = decodeURIComponent(req.params.id);
      const pluginId = kernelContainer.pluginHost.resolvePluginUuid(rawId);
      const manifest = kernelContainer.pluginHost.getPluginManifest(pluginId);
      if (!manifest) return res.status(404).json({ success: false, error: 'Plugin not found' });

      const keys = [pluginId, manifest.id];
      if (req.body?.approvePublicRoutes !== true) {
        clearPublicRouteApprovals(kernelContainer.db, keys);
        return res.json({ success: true, publicRoutesApproved: [] });
      }
      const publicRoutesApproved = approveDeclaredPublicRoutes(kernelContainer.db, keys, manifest);
      recordSecurityAudit('plugin.public_route_approved', {
        actorId: getActorId(req),
        pluginId,
        manifestId: manifest.id,
        routes: publicRoutesApproved,
      });
      res.json({ success: true, publicRoutesApproved });
    } catch (err: any) {
      pluginLog.error(err);
      sendSafeError(res, err);
    }
  });

  // ── V5.2: Plugin RESTful API Gateway ─────────────────────────────────────
  // 命名空间强制挂载在 /api/plugins/:pluginId/*，支持任意 HTTP 动词
  app.all('/api/plugins/:pluginId/*', pluginApiGatewayMiddleware);

  // AI Provider Endpoints (教师与管理员管理各自的私有提供商或平台共享提供商 - Issue #383)
  app.get('/api/ai-providers', requireScopedAuth('self', 'teacher', 'administrator'), (req, res) => {
    try {
      const session = (req as any).session;
      const currentUserId = session?.userId || session?.username;
      const providers = kernelContainer.db
        .prepare(
          'SELECT id, name, api_url, api_key, model_name, owner_id, is_shared, created_at, updated_at FROM ai_providers WHERE (owner_id = ? OR is_shared = 1) ORDER BY created_at DESC LIMIT 500',
        )
        .all(currentUserId) as any[];
      // SEC-DATA-01: 掩码 API Key 后返回（解密失败fail-closed：展示不可用标识，不抛 500）
      const masked = providers.map((p) => {
        let apiKey: string;
        try {
          apiKey = maskApiKey(decryptApiKey(p.api_key || ''));
        } catch {
          apiKey = '[UNDECRYPTABLE]';
        }
        return {
          ...p,
          api_key: apiKey,
          is_shared: Number(p.is_shared) === 1,
        };
      });
      res.json(masked);
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.post('/api/ai-providers', requireScopedAuth('self', 'teacher', 'administrator'), (req, res) => {
    try {
      const session = (req as any).session;
      const currentUserId = session?.userId || session?.username;
      const isAdmin = isAdministrator(session);
      const { name, api_url, api_key, model_name, is_shared } = req.body;
      if (!name || !api_url || !model_name) {
        return res.status(400).json({ error: 'Missing name, api_url or model_name' });
      }

      const wantsShared = is_shared === 1 || is_shared === true || is_shared === '1';
      if (wantsShared && !isAdmin) {
        return res.status(403).json({ error: 'Only administrators can create platform shared providers' });
      }

      const urlCheck = validateAiProviderUrl(api_url);
      if (!urlCheck.valid) {
        return res.status(400).json({ error: urlCheck.reason, code: urlCheck.code });
      }

      const id = 'prov_' + Date.now();
      const now = Date.now();
      // SEC-DATA-01: 加密存储 API Key
      const encryptedKey = api_key ? encryptApiKey(api_key) : '';
      kernelContainer.db
        .prepare(
          'INSERT INTO ai_providers (id, name, api_url, api_key, model_name, owner_id, is_shared, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(
          id,
          name.trim(),
          urlCheck.normalizedUrl!,
          encryptedKey,
          model_name.trim(),
          currentUserId,
          wantsShared && isAdmin ? 1 : 0,
          now,
          now,
        );
      res.json({ success: true, id });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.put('/api/ai-providers/:id', requireScopedAuth('self', 'teacher', 'administrator'), (req, res) => {
    try {
      const session = (req as any).session;
      const currentUserId = session?.userId || session?.username;
      const isAdmin = isAdministrator(session);
      const { name, api_url, api_key, model_name, is_shared } = req.body;
      if (!name || !api_url || !model_name) {
        return res.status(400).json({ error: 'Missing name, api_url or model_name' });
      }

      const existing = kernelContainer.db
        .prepare('SELECT id, api_key, owner_id, is_shared FROM ai_providers WHERE id = ?')
        .get(req.params.id) as any;
      if (!existing) {
        return res.status(404).json({ error: 'AI provider not found' });
      }

      const isExistingShared = Number(existing.is_shared) === 1;
      if (isExistingShared) {
        if (!isAdmin) {
          return res.status(403).json({ error: 'Forbidden: Only administrators can modify platform shared providers' });
        }
      } else {
        if (existing.owner_id !== currentUserId) {
          return res.status(403).json({
            error: "Forbidden: You do not have permission to modify another user's private AI provider",
          });
        }
      }

      let nextShared = existing.is_shared ?? 0;
      if (is_shared !== undefined) {
        const wantsShared = is_shared === 1 || is_shared === true || is_shared === '1';
        if (wantsShared !== (Number(existing.is_shared) === 1)) {
          if (!isAdmin) {
            return res.status(403).json({ error: 'Forbidden: Only administrators can change platform shared status' });
          }
          nextShared = wantsShared ? 1 : 0;
        }
      }

      const urlCheck = validateAiProviderUrl(api_url);
      if (!urlCheck.valid) {
        return res.status(400).json({ error: urlCheck.reason, code: urlCheck.code });
      }

      const now = Date.now();
      // SEC-DATA-01: 对 **** 的掩码密码，保留原值；纯明文加密存储
      let finalKey: string;
      if (api_key && api_key.trim() !== '' && !api_key.includes('****')) {
        finalKey = encryptApiKey(api_key);
      } else {
        finalKey = existing?.api_key || '';
      }
      kernelContainer.db
        .prepare(
          'UPDATE ai_providers SET name = ?, api_url = ?, api_key = ?, model_name = ?, is_shared = ?, updated_at = ? WHERE id = ?',
        )
        .run(name.trim(), urlCheck.normalizedUrl!, finalKey, model_name.trim(), nextShared, now, req.params.id);
      if (!nextShared) {
        clearPersonaProviderReferences(req.params.id);
      }
      res.json({ success: true });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.delete('/api/ai-providers/:id', requireScopedAuth('self', 'teacher', 'administrator'), (req, res) => {
    try {
      const session = (req as any).session;
      const currentUserId = session?.userId || session?.username;
      const isAdmin = isAdministrator(session);
      const existing = kernelContainer.db
        .prepare('SELECT id, owner_id, is_shared FROM ai_providers WHERE id = ?')
        .get(req.params.id) as any;
      if (!existing) {
        return res.status(404).json({ error: 'AI provider not found' });
      }

      const isExistingShared = Number(existing.is_shared) === 1;
      if (isExistingShared) {
        if (!isAdmin) {
          return res.status(403).json({ error: 'Forbidden: Only administrators can delete platform shared providers' });
        }
      } else {
        if (existing.owner_id !== currentUserId) {
          return res.status(403).json({
            error: "Forbidden: You do not have permission to delete another user's private AI provider",
          });
        }
      }

      kernelContainer.db.prepare('DELETE FROM ai_providers WHERE id = ?').run(req.params.id);
      clearPersonaProviderReferences(req.params.id);
      res.json({ success: true });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // 站点信息设置端点（站点名称、口号、Logo 图片、上传大小上限、API 请求体上限）
  app.get('/api/site-settings', (req, res) => {
    try {
      const row = kernelContainer.db
        .prepare(
          'SELECT site_name, slogan, logo_url, upload_max_file_mb, api_body_limit_mb, question_import_max_file_mb, current_academic_year, academic_start_month, logout_clear_site_data, allow_public_student_lookup, allow_teacher_registration, default_theme_id FROM site_settings WHERE id = ?',
        )
        .get('global') as any;
      const academicStartMonth = row?.academic_start_month ?? 9;
      const currentAcademicYear = row?.current_academic_year || getCurrentAcademicYear(academicStartMonth);
      const defaultThemeId = new ThemeService(kernelContainer.db).getDefaultSiteThemeId();
      const allowPublicStudentLookup =
        row?.allow_public_student_lookup === undefined || row?.allow_public_student_lookup === null
          ? true
          : Boolean(row.allow_public_student_lookup);
      const allowTeacherRegistration = isTeacherRegistrationEnabled(kernelContainer.db);
      res.json({
        siteName: row?.site_name || '',
        slogan: row?.slogan || '',
        logoUrl: row?.logo_url || null,
        // null = 管理员未配置，客户端用默认 10MB
        uploadMaxFileMb: row?.upload_max_file_mb ?? null,
        // null = 管理员未配置，服务端用默认 2MB
        apiBodyLimitMb: row?.api_body_limit_mb ?? null,
        // null = 管理员未配置，题库导入用默认 10MB
        questionImportMaxFileMb: row?.question_import_max_file_mb ?? null,
        currentAcademicYear,
        academicStartMonth,
        logoutClearSiteData: Boolean(row?.logout_clear_site_data),
        allowPublicStudentLookup,
        allowTeacherRegistration,
        defaultThemeId,
      });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.put('/api/site-settings', requireAuth('administrator'), (req, res) => {
    try {
      const {
        siteName,
        slogan,
        logoUrl,
        uploadMaxFileMb,
        apiBodyLimitMb,
        questionImportMaxFileMb,
        currentAcademicYear,
        academicStartMonth,
        logoutClearSiteData,
        allowPublicStudentLookup,
        allowTeacherRegistration,
        defaultThemeId,
      } = req.body || {};
      // v0.6.1：上传大小上限校验（整数 1–90；90 受 express.json 110MB 全局
      // 上限约束，base64 膨胀 ~33% 后约 90MB 文件）。undefined = 不修改。
      let maxFileMb: number | null | undefined = undefined;
      if (uploadMaxFileMb !== undefined && uploadMaxFileMb !== null) {
        maxFileMb = Number(uploadMaxFileMb);
        if (!Number.isInteger(maxFileMb) || maxFileMb < 1 || maxFileMb > 90) {
          return res.status(400).json({ error: '上传大小上限必须是 1–90 之间的整数（MB）' });
        }
      }

      // 全局 API 请求体上限（整数 1–50，默认 2）。undefined = 不修改。
      // 保存后无需重启：解析器在每次处理带请求体的请求前读取该配置。
      let normalizedApiBodyLimitMb: number | undefined = undefined;
      if (apiBodyLimitMb !== undefined && apiBodyLimitMb !== null) {
        const candidate = Number(apiBodyLimitMb);
        if (!Number.isInteger(candidate) || candidate < MIN_API_BODY_LIMIT_MB || candidate > MAX_API_BODY_LIMIT_MB) {
          return res.status(400).json({
            error: `API 请求体上限必须是 ${MIN_API_BODY_LIMIT_MB}–${MAX_API_BODY_LIMIT_MB} 之间的整数（MB）`,
          });
        }
        normalizedApiBodyLimitMb = candidate;
      }

      // 题库批量导入文件上限（整数 1–20，默认 10）。undefined = 不修改。
      let normalizedQuestionImportMaxFileMb: number | undefined = undefined;
      if (questionImportMaxFileMb !== undefined && questionImportMaxFileMb !== null) {
        const candidate = Number(questionImportMaxFileMb);
        if (
          !Number.isInteger(candidate) ||
          candidate < MIN_QUESTION_IMPORT_MAX_FILE_MB ||
          candidate > MAX_QUESTION_IMPORT_MAX_FILE_MB
        ) {
          return res.status(400).json({
            error: `题库导入上限必须是 ${MIN_QUESTION_IMPORT_MAX_FILE_MB}–${MAX_QUESTION_IMPORT_MAX_FILE_MB} 之间的整数（MB）`,
          });
        }
        normalizedQuestionImportMaxFileMb = candidate;
      }

      let normalizedLogoutClearSiteData: number | null = null;
      if (logoutClearSiteData !== undefined && logoutClearSiteData !== null) {
        if (typeof logoutClearSiteData !== 'boolean') {
          return res.status(400).json({ error: 'logoutClearSiteData 必须是布尔值' });
        }
        normalizedLogoutClearSiteData = logoutClearSiteData ? 1 : 0;
      }

      let normalizedAllowPublicStudentLookup: number | null = null;
      if (allowPublicStudentLookup !== undefined && allowPublicStudentLookup !== null) {
        if (typeof allowPublicStudentLookup !== 'boolean') {
          return res.status(400).json({ error: 'allowPublicStudentLookup 必须是布尔值' });
        }
        normalizedAllowPublicStudentLookup = allowPublicStudentLookup ? 1 : 0;
      }

      let normalizedAllowTeacherRegistration: number | null = null;
      if (allowTeacherRegistration !== undefined && allowTeacherRegistration !== null) {
        if (typeof allowTeacherRegistration !== 'boolean') {
          return res.status(400).json({ error: 'allowTeacherRegistration 必须是布尔值' });
        }
        normalizedAllowTeacherRegistration = allowTeacherRegistration ? 1 : 0;
      }

      let normalizedDefaultThemeId: string | null = null;
      if (defaultThemeId !== undefined && defaultThemeId !== null && String(defaultThemeId).trim() !== '') {
        const candidate = String(defaultThemeId).trim();
        if (!isBuiltinThemeId(candidate)) {
          const lookup = new ThemeService(kernelContainer.db).getThemeBundle(candidate);
          if (lookup.status !== 'active' || !lookup.bundle || !lookup.compatible) {
            return res.status(400).json({ error: '站点默认主题必须是系统内置主题或处于启用状态的兼容第三方主题' });
          }
        }
        normalizedDefaultThemeId = candidate;
      }

      // 学年设置校验
      let normalizedAcademicYear: string | null | undefined = undefined;
      if (currentAcademicYear !== undefined) {
        if (currentAcademicYear === null || currentAcademicYear === '') {
          normalizedAcademicYear = null;
        } else {
          if (!isValidAcademicYear(currentAcademicYear)) {
            return res.status(400).json({ error: '学年必须是 YYYY-YYYY 且连续，例如 2025-2026' });
          }
          normalizedAcademicYear = currentAcademicYear;
        }
      }
      let normalizedStartMonth: number | undefined = undefined;
      if (academicStartMonth !== undefined) {
        normalizedStartMonth = Number(academicStartMonth);
        if (!Number.isInteger(normalizedStartMonth) || normalizedStartMonth < 1 || normalizedStartMonth > 12) {
          return res.status(400).json({ error: '学年起始月份必须是 1–12 的整数' });
        }
      }

      kernelContainer.db
        .prepare(
          `INSERT INTO site_settings (id, site_name, slogan, logo_url, upload_max_file_mb, api_body_limit_mb, question_import_max_file_mb, current_academic_year, academic_start_month, logout_clear_site_data, allow_public_student_lookup, allow_teacher_registration, default_theme_id) VALUES ('global', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET site_name = excluded.site_name, slogan = excluded.slogan, logo_url = excluded.logo_url,
             upload_max_file_mb = COALESCE(excluded.upload_max_file_mb, site_settings.upload_max_file_mb),
             api_body_limit_mb = COALESCE(excluded.api_body_limit_mb, site_settings.api_body_limit_mb),
             question_import_max_file_mb = COALESCE(excluded.question_import_max_file_mb, site_settings.question_import_max_file_mb),
             current_academic_year = COALESCE(excluded.current_academic_year, site_settings.current_academic_year),
             academic_start_month = COALESCE(excluded.academic_start_month, site_settings.academic_start_month),
             logout_clear_site_data = COALESCE(?, site_settings.logout_clear_site_data, 0),
             allow_public_student_lookup = COALESCE(?, site_settings.allow_public_student_lookup, 1),
             allow_teacher_registration = COALESCE(?, site_settings.allow_teacher_registration, 0),
             default_theme_id = COALESCE(?, site_settings.default_theme_id, 'light')`,
        )
        .run(
          siteName || '',
          slogan || '',
          logoUrl || null,
          maxFileMb ?? null,
          normalizedApiBodyLimitMb ?? null,
          normalizedQuestionImportMaxFileMb ?? null,
          normalizedAcademicYear ?? null,
          normalizedStartMonth ?? null,
          normalizedLogoutClearSiteData ?? 0,
          normalizedAllowPublicStudentLookup ?? 1,
          normalizedAllowTeacherRegistration ?? 0,
          normalizedDefaultThemeId ?? 'light',
          normalizedLogoutClearSiteData,
          normalizedAllowPublicStudentLookup,
          normalizedAllowTeacherRegistration,
          normalizedDefaultThemeId,
        );
      const row = kernelContainer.db
        .prepare(
          'SELECT upload_max_file_mb, api_body_limit_mb, question_import_max_file_mb, current_academic_year, academic_start_month, logout_clear_site_data, allow_public_student_lookup, default_theme_id FROM site_settings WHERE id = ?',
        )
        .get('global') as any;
      const resolvedLogoutClear = Boolean(row?.logout_clear_site_data);
      const resolvedAllowLookup = isPublicStudentLookupEnabled(kernelContainer.db);
      const resolvedAllowTeacherRegistration = isTeacherRegistrationEnabled(kernelContainer.db);
      const resolvedDefaultThemeId = new ThemeService(kernelContainer.db).getDefaultSiteThemeId();
      res.json({
        success: true,
        siteInfo: {
          siteName: siteName || '',
          slogan: slogan || '',
          logoUrl: logoUrl || null,
          logoutClearSiteData: resolvedLogoutClear,
          allowPublicStudentLookup: resolvedAllowLookup,
          allowTeacherRegistration: resolvedAllowTeacherRegistration,
          defaultThemeId: resolvedDefaultThemeId,
        },
        uploadMaxFileMb: row?.upload_max_file_mb ?? null,
        apiBodyLimitMb: row?.api_body_limit_mb ?? null,
        questionImportMaxFileMb: row?.question_import_max_file_mb ?? null,
        currentAcademicYear: row?.current_academic_year ?? null,
        academicStartMonth: row?.academic_start_month ?? 9,
        logoutClearSiteData: resolvedLogoutClear,
        allowPublicStudentLookup: resolvedAllowLookup,
        allowTeacherRegistration: resolvedAllowTeacherRegistration,
        defaultThemeId: resolvedDefaultThemeId,
      });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.post(
    '/api/ai-providers/test',
    requireScopedAuth('self', 'teacher', 'administrator'),
    safeAiLimiter,
    async (req, res) => {
      try {
        const session = (req as any).session;
        const currentUserId = session?.userId || session?.username;
        const { api_url, api_key: providedKey, model_name, id } = req.body;
        if (!api_url || !model_name) {
          return res.status(400).json({ error: 'api_url and model_name are required' });
        }

        // SEC-DATA-01: 解密 API Key（掩码密钥表示未修改，需要从 DB 获取，必须校验归属）
        let api_key = '';
        if (providedKey && providedKey.includes('****')) {
          let existing: { api_key: string } | undefined;
          if (id) {
            existing = kernelContainer.db
              .prepare('SELECT api_key FROM ai_providers WHERE id = ? AND (owner_id = ? OR is_shared = 1)')
              .get(id, currentUserId) as { api_key: string } | undefined;
          } else {
            existing = kernelContainer.db
              .prepare(
                'SELECT api_key FROM ai_providers WHERE api_url = ? AND model_name = ? AND (owner_id = ? OR is_shared = 1) LIMIT 1',
              )
              .get(api_url, model_name, currentUserId) as { api_key: string } | undefined;
          }
          if (!existing) {
            return res.status(403).json({ error: 'Forbidden: Cannot access key for this provider' });
          }
          api_key = decryptApiKey(existing.api_key);
        } else if (providedKey) {
          api_key = providedKey.includes(':') ? decryptApiKey(providedKey) : providedKey;
        }

        const urlCheck = validateAiProviderUrl(api_url);
        if (!urlCheck.valid) {
          return res.status(400).json({
            success: false,
            stage: 'url_validation',
            code: urlCheck.code,
            error: `Blocked or invalid AI provider URL: ${urlCheck.reason}`,
          });
        }

        const cleanUrl = buildOpenAIChatUrl(urlCheck.normalizedUrl!);
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        if (api_key && api_key.trim()) {
          headers.Authorization = `Bearer ${api_key.trim()}`;
        }

        let response: Response;
        try {
          // 与 AI 对话/Gateway/批改/课表共用 assessAiProviderHop：
          // 允许显式配置的公网、内网私网与本机回环首跳，同时阻止链路本地、云元数据及跨主机跳往私网。
          response = await fetchAiProviderResponse(cleanUrl, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              model: model_name,
              messages: [{ role: 'user', content: 'Say connected' }],
              max_tokens: 5,
            }),
            timeoutMs: 10_000,
          });
        } catch (err: any) {
          if (err instanceof AiProviderBlockedError) {
            return res.status(400).json({
              success: false,
              stage: 'redirect_guard',
              error: err.message,
            });
          }
          const isTimeout =
            err instanceof AIFetchTimeoutError ||
            err?.name === 'TimeoutError' ||
            err?.name === 'AbortError' ||
            /abort|timeout/i.test(err?.message ?? '');
          if (isTimeout) {
            return res.status(504).json({
              success: false,
              stage: 'network',
              error: 'AI Provider request timed out after 10000ms. Please verify the URL or provider availability.',
            });
          }
          const causeCode = err?.cause?.code || err?.code;
          const detail = causeCode
            ? `${causeCode}: ${err?.message || 'Connection failed'}`
            : err?.message || 'Connection failed';
          return res.status(502).json({
            success: false,
            stage: 'network',
            error: `Network connection failed (${detail}). Please verify the host, port, and service status.`,
          });
        }

        const responseText = await response.text();
        if (!response.ok) {
          const snippet = responseText.slice(0, 200);
          let detail: string;
          if (response.status === 401 || response.status === 403) {
            detail = `Endpoint reachable, but authentication failed (HTTP ${response.status}). Please verify the API Key: ${snippet}`;
          } else if (response.status === 404) {
            detail = `Endpoint reachable, but chat completions path or model "${model_name}" was not found (HTTP 404). Please verify the API base path (e.g. /v1) and model identifier: ${snippet}`;
          } else {
            detail = `Endpoint reachable, but chat completion check responded with status ${response.status}: ${snippet}`;
          }
          return res.status(response.status).json({
            success: false,
            stage: 'chat_completion',
            status: response.status,
            error: detail,
          });
        }

        const trimmedBody = responseText.trim();
        if (/^<(?:!doctype|html)\b/i.test(trimmedBody)) {
          return res.status(422).json({
            success: false,
            stage: 'response_format',
            error:
              'Endpoint reachable, but returned HTML instead of an OpenAI JSON response. Please verify the API base path (e.g. /v1).',
          });
        }

        try {
          const parsed = JSON.parse(trimmedBody) as { error?: { message?: string } | string };
          if (parsed && typeof parsed === 'object' && parsed.error) {
            const apiErr =
              typeof parsed.error === 'string' ? parsed.error : parsed.error.message || JSON.stringify(parsed.error);
            return res.status(422).json({
              success: false,
              stage: 'response_format',
              error: `Endpoint reachable, but API returned an error payload: ${apiErr.slice(0, 200)}`,
            });
          }
        } catch {
          // 非 JSON 且非 HTML 的 200 响应（兼容轻量探活或自定义代理），不误判为失败
        }

        res.json({ success: true, message: 'Successfully connected and received response.' });
      } catch (e: any) {
        sendSafeError(res, e, 500, 'Connection failed');
      }
    },
  );
}
