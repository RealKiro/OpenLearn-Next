/**
 * PluginHost · install 层（L-2 阶段 2）。
 *
 * `PluginHostInstall` 继承 `PluginHostReload`。链序约束见 `base.ts` 的说明。
 */

import { PluginHostReload } from './reload.js';
import { PluginHostCore } from './core.js';
import { v7 as uuidv7 } from 'uuid';
import fs from 'fs';
import path from 'path';
import { EsmLoader } from '../esm-loader/esm-loader.js';
import { manifestSchema } from '../esm-loader/manifest-schema.js';
import type { Manifest } from '../esm-loader/manifest-schema.js';
import { getMaxUncompressedSize, removeTempFile, validateAndBundleZip } from '../esm-loader/install-utils.js';
import { buildContext } from './context-builder.js';
import type { ClassroomToolConfig } from './contribution-registry.js';
import { normalizeExecutionMode, requiresIsolatedExecution, type PluginExecutionMode } from './types.js';
import { COMMUNITY_OFFICIAL_MARKER, resolvePluginExecutionMode } from './execution-policy.js';
import { clearPluginGrants } from './plugin-grants.js';
import { deleteOrphanDataRecord, findAdoptableOrphanData, type OrphanDataRecord } from './orphan-data.js';
import { recordSecurityAudit } from '../observability/audit-log.js';
import { installPluginDependencies, parsePluginDependencies } from './dependency-install.js';
import { checkMissingDeps } from './dependency-resolver.js';
import semver from 'semver';
import { PluginState } from './types.js';
import { ICapabilityServiceToken } from '../di/interfaces.js';
import type { ICapabilityService } from '../di/interfaces.js';
import { assertPlatformCompatibility } from './platform-compat.js';
import { createPluginStaticMiddleware } from './base.js';
import {
  createPluginUpdateSnapshot,
  deletePluginSnapshot as deletePluginSnapshotFiles,
  finalizePluginUpdateSnapshot,
  listPluginSnapshots as listPluginSnapshotMetas,
  removePluginUpdateSnapshot,
  restorePluginSnapshot,
  type PluginSnapshotMeta,
} from './update-snapshot.js';
import type { PluginHost } from './index.js';

export abstract class PluginHostInstall extends PluginHostReload {
  /**
   * 查找可复用的孤立数据（Issue #141），**不注销登记**。
   *
   * 复用原安装 UUID：`pluginTablePrefix(pluginId)`、`plugin_migrations.plugin_id`
   * 与 `plugin_storage.plugin_id` 三处键空间都由该 UUID 派生，因此旧表、迁移版本
   * 与存储键会**天然命中**，插件无需感知数据曾被卸载过。
   *
   * 登记在安装成功后（`finishOrphanDataAdoption`）才注销；安装中途失败时登记
   * 仍留在管理页可见可清理，不会出现「表还在但没人知道」的盲区。
   *
   * 失败不阻断安装：旧库未跑迁移 034 时只是失去「复用」机会，安装本身仍应成功。
   */
  private findOrphanDataForInstall(manifestId: string): OrphanDataRecord | null {
    try {
      const record = findAdoptableOrphanData(this.db, manifestId);
      if (record) {
        console.log(
          `[PluginHost] Reusing orphaned data for "${manifestId}": pluginId=${record.pluginId}, ` +
            `tables=${record.tableNames.length}, rows=${record.rowCount}`,
        );
      }
      return record;
    } catch (error) {
      console.warn(`[PluginHost] Failed to look up orphaned data for "${manifestId}":`, error);
      return null;
    }
  }

  /** 安装成功落库后注销孤立数据登记（数据已回到插件名下）。 */
  private finishOrphanDataAdoption(record: OrphanDataRecord | null): void {
    if (!record) return;
    try {
      deleteOrphanDataRecord(this.db, record.manifestId, record.pluginId);
      recordSecurityAudit('plugin.orphan_data_adopted', {
        manifestId: record.manifestId,
        pluginId: record.pluginId,
        tables: record.tableNames.length,
        rows: record.rowCount,
      });
    } catch (error) {
      console.warn(`[PluginHost] Failed to clear orphaned data record for "${record.manifestId}":`, error);
    }
  }

  /**
   * 安装插件到数据库。
   *
   * 方法 1: installPlugin(sourceCode: string): Promise<Manifest>
   *
   * 从 PluginRuntime lines 45-59 迁移，适配 PluginHost 架构：
   * - 先通过 EsmLoader 微加载提取 manifest
   * - 调用 ensureUniqueManifestId 检查唯一性
   * - 生成 uuidv7() 作为 pluginId
   * - INSERT 到 DB（loader_version = 'esm', status = 'installed'）
   * - 设置状态为 INSTALLED
   * - 失败时回滚 DB 条目和状态
   *
   * @param sourceCode - 插件源代码字符串
   * @returns 解析后的 manifest
   */
  async installPlugin(sourceCode: string): Promise<Manifest> {
    // 审计 R-4：安装入队串行（内存重操作，见 base.enqueueInstall）
    return this.enqueueInstall(() => this.installPluginExclusive(sourceCode));
  }

  private async installPluginExclusive(sourceCode: string): Promise<Manifest> {
    // 1. 微加载提取 manifest（用于唯一性检查和 name 字段）
    const rawManifest = await this.extractManifest(sourceCode);

    // 1a. 内联安装补充默认 main（manifest Schema 要求 main 字段）
    const manifest: Manifest = {
      ...rawManifest,
      main: rawManifest.main ?? 'index.js',
    };

    // 2. 唯一性检查
    this.ensureUniqueManifestId(manifest.id);

    // 2a. Phase 6: install-time SemVer pre-check
    this.checkSemVerCompatibility(manifest, '(pending)', 'install');
    // Return value discarded: no buildContext at install time

    // 2b. engines.openlearn 平台版本兼容性检查
    // Issue IL0HAI：平台版本适配判定收敛到单一真相源（platform-compat.ts）。
    // 未声明 engines.openlearn 时放行（兼容存量第三方包）；声明但不兼容时抛
    // PlatformIncompatibleError（带 code=PLUGIN_ENGINE_INCOMPATIBLE）。
    assertPlatformCompatibility(manifest, manifest.id);

    // 2c. V3.0: 注册声明式贡献点（classroomTools → contributes 自动桥接）
    this.warnIfBaseRouteDeclared(manifest);
    if (manifest.contributes) {
      this.contributionRegistry.register(manifest.id, manifest.contributes);
    } else if (manifest.classroomTools && manifest.classroomTools.length > 0) {
      this.contributionRegistry.registerClassroomTools(manifest.id, manifest.classroomTools as ClassroomToolConfig[]);
    }

    // 2d. V3.0: 检查插件依赖是否已安装（仅警告，不阻止安装）
    if (manifest.pluginDependencies && manifest.pluginDependencies.length > 0) {
      const installedIds = new Set(this.listInstalledPluginIds());
      const missing = checkMissingDeps(manifest.pluginDependencies, installedIds);
      if (missing.length > 0) {
        console.warn(
          `[PluginHost] Plugin "${manifest.id}" depends on: ${missing.join(', ')}, ` +
            `which are not installed. The plugin will fail to activate until dependencies are satisfied.`,
        );
      }
    }

    // 2e. V3.2: 检查跨插件服务依赖（warn，不阻塞安装）
    const serviceCheck = this.checkCrossPluginServices(manifest);
    if (serviceCheck) {
      for (const u of serviceCheck.unsatisfied) {
        console.warn(
          `[PluginHost] Plugin "${manifest.id}" requires service "${u.required}" from "${u.providerId}", ` +
            `but the provider has not declared it in manifest.provides. The plugin will fail to activate.`,
        );
      }
    }
    // 3. 生成 pluginId。若库里存在同 manifest.id 的孤立数据（上次 keep 卸载留下），
    //    复用它原本的安装 UUID，让旧表 / plugin_migrations / plugin_storage 全部命中。
    const adoptedOrphan = this.findOrphanDataForInstall(manifest.id);
    const pluginId = adoptedOrphan?.pluginId ?? uuidv7();
    const pluginDir = this.getPluginDir(pluginId);
    const filePath = this.getPluginFilePath(pluginId);
    const manifestPath = this.getPluginManifestPath(pluginId);

    try {
      // 4a. 词法静态门（A-1 / C-1 / C-6）
      //
      // 放在 bundlePlugin() **之前**，这样拒绝理由是明确的 PluginSecurity 错误，
      // 而不是在 esbuild 报错里看到 `openlearn-token-enforcer`（那是 ZIP 路径的消息）。
      // 两层门职责不同：词法门拦计算式 import / eval / 动态 require，
      // esbuild enforcer 拦裸 specifier 与绝对路径。
      const { assertPluginCodeSafe } = await import('../esm-loader/install-utils.js');
      assertPluginCodeSafe(sourceCode);

      // 4b. esbuild token enforcer + 绝对路径拦截
      //
      // 此前本方法把 `sourceCode` **原样落盘**，完全不经过 bundlePlugin() 与
      // openlearn-token-enforcer —— 于是 `plugin.install`（源码安装）路径的静态防线
      // 等于不存在，而 `plugin.install_zip` 路径却有一整套。两条安装路径强度严重不对称：
      // 经审批的管理员用前者装插件，可直接 `import fs from 'node:fs'`。
      //
      // 现在两条路径共用同一组门。bundlePlugin 在此**只做校验、不落盘其产物**：
      // inline 安装传入的是单文件源码字符串，本就不存在相对导入需要内联
      // （多文件场景走 installPluginFromZip，那里落盘的才是 bundle）。
      // 因此落盘的仍是原始 sourceCode —— 既拿到与 ZIP 路径一致的防线强度，
      // 又不改变 activatePlugin 的读盘与 loader 既有契约。
      const { bundlePlugin } = await import('../esm-loader/install-utils.js');
      await bundlePlugin(sourceCode, pluginDir); // 抛错即拒绝安装

      // 5. 写入文件系统
      fs.mkdirSync(pluginDir, { recursive: true });
      fs.writeFileSync(filePath, sourceCode, 'utf-8');
      fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8');

      // 6. INSERT 到 DB（source_code 留空，源码已迁移到文件系统）
      // version 列是 H-3 新增的**加速索引**（真源仍是 manifest JSON），
      // 漏写不会造成功能回归，但会让版本筛选查不到该行 —— 故此处同步写入。
      const stmt = this.db.prepare(
        'INSERT INTO plugins (id, name, manifest, source_code, file_path, status, created_at, loader_version, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      );
      stmt.run(
        pluginId,
        manifest.name,
        JSON.stringify(manifest),
        '',
        filePath,
        'installed',
        Date.now(),
        'esm',
        manifest.version,
      );

      // 源码安装同样不能因为清单没写 executionMode 就留在列默认值 inline。
      const sourceDecision = resolvePluginExecutionMode(
        manifest.id,
        (manifest as { executionMode?: unknown }).executionMode,
        process.env,
        filePath,
      );
      this.persistExecutionMode(pluginId, sourceDecision.mode);

      // 7. 设置状态为 INSTALLED（上方 INSERT 已写入 status='installed'，此处只同步内存）
      this.setPluginState(pluginId, PluginState.INSTALLED);

      // 8. 安装成功落库后才注销孤立数据登记（Issue #141）：中途失败会走 catch
      //    回滚 DB 行与文件，此时登记必须仍在，否则表还在却没人知道。
      this.finishOrphanDataAdoption(adoptedOrphan);

      console.log(`[PluginHost] Plugin "${manifest.id}" installed to ${filePath} (${pluginId})`);
      return manifest;
    } catch (err) {
      // 回滚：删除 DB 条目 + 清理文件系统 + 状态
      try {
        this.db.prepare('DELETE FROM plugins WHERE id = ?').run(pluginId);
      } catch {
        // 静默清理
      }
      try {
        fs.rmSync(pluginDir, { recursive: true, force: true });
      } catch {
        // 静默清理
      }
      this.pluginStates.delete(pluginId);
      throw err;
    }
  }

  /**
   * 从磁盘 ZIP 安装插件（R-4：入参从 Buffer 改为路径）。
   *
   * 方法 5: installPluginFromZip(zipPath: string): Promise<Manifest>
   *
   * 从 PluginRuntime lines 69-107 迁移，适配 PluginHost 架构：
   * - 调用 validateAndBundleZip() 进行 ZIP 验证和 esbuild 打包
   * - 生成 uuidv7() 作为 id
   * - 唯一性检查
   * - INSERT 到 DB（含 zip_package BLOB, loader_version='esm'）
   * - 设置状态为 INSTALLED
   * - 失败时清理 DB 条目
   *
   * 注意：与 PluginRuntime 不同，PluginHost 不在安装时自动激活 —
   * 调用方需显式调用 activatePlugin()。
   *
   * @param zipPath ZIP 文件路径。路由层已把上传 body 流式落盘；命令 handler /
   *   base64 等天生持有 Buffer 的调用方用 `writeBufferToTempZip` 转换后自行清理。
   *   安装链路全程只保留路径这一份事实，ZIP 内容仅在 validateAndBundleZip 内
   *   出现**一份** Buffer 副本（读盘即交 JSZip，用完可回收）。
   * @returns manifest
   */
  async installPluginFromZip(
    zipPath: string,
    overrideExecutionMode?: PluginExecutionMode,
    options?: { communityOfficial?: boolean; onProgress?: (step: string, detail?: string) => void },
  ): Promise<Manifest> {
    // 审计 R-4：安装入队串行（见 base.enqueueInstall）
    return this.enqueueInstall(() => this.installPluginFromZipExclusive(zipPath, overrideExecutionMode, options));
  }

  private async installPluginFromZipExclusive(
    zipPath: string,
    overrideExecutionMode?: PluginExecutionMode,
    options?: { communityOfficial?: boolean; onProgress?: (step: string, detail?: string) => void },
  ): Promise<Manifest> {
    if (!this.esmLoader) {
      throw new Error('Cannot install ZIP plugin: no esmLoader injected');
    }

    // 1. 验证并打包 ZIP —— package 是复用凭据：下方的 frontend.js / deploy
    //    script / storage 提取直接用它，不再第二次 JSZip.loadAsync（R-4：
    //    那对大包是又一份 ≈压缩态大小的解析结构）。
    const { manifest, package: zip, bundledPath } = await validateAndBundleZip(zipPath);
    this.emitProgress(manifest.id, 'validating', 'Plugin validated, writing files...');
    options?.onProgress?.('validating', 'Plugin validated, writing files...');

    // 2. 唯一性检查
    this.ensureUniqueManifestId(manifest.id);

    // 2a. engines.openlearn 平台版本兼容性检查
    // Issue IL0HAI：平台版本适配判定收敛到单一真相源（platform-compat.ts）。
    // 未声明 engines.openlearn 时放行（兼容存量第三方包）；声明但不兼容时抛
    // PlatformIncompatibleError（带 code=PLUGIN_ENGINE_INCOMPATIBLE）。
    assertPlatformCompatibility(manifest, manifest.id);

    // 2b. V3.0: 注册声明式贡献点（classroomTools → contributes 自动桥接）
    this.warnIfBaseRouteDeclared(manifest);
    if (manifest.contributes) {
      this.contributionRegistry.register(manifest.id, manifest.contributes);
    } else if (manifest.classroomTools && manifest.classroomTools.length > 0) {
      this.contributionRegistry.registerClassroomTools(manifest.id, manifest.classroomTools as ClassroomToolConfig[]);
    }

    // 2c. V3.0: 检查插件依赖（仅警告）
    if (manifest.pluginDependencies && manifest.pluginDependencies.length > 0) {
      const installedIds = new Set(this.listInstalledPluginIds());
      const missing = checkMissingDeps(manifest.pluginDependencies, installedIds);
      if (missing.length > 0) {
        console.warn(
          `[PluginHost] Plugin "${manifest.id}" depends on: ${missing.join(', ')}, ` + `which are not installed.`,
        );
      }
    }

    // 3. 生成 ID。若库里存在同 manifest.id 的孤立数据（上次 keep 卸载留下），
    //    复用它原本的安装 UUID，让旧表 / plugin_migrations / plugin_storage 全部命中。
    const adoptedOrphan = this.findOrphanDataForInstall(manifest.id);
    const pluginId = adoptedOrphan?.pluginId ?? uuidv7();
    const pluginDir = this.getPluginDir(pluginId);
    const filePath = this.getPluginFilePath(pluginId);
    const manifestPath = this.getPluginManifestPath(pluginId);
    const zipFilePath = path.join(pluginDir, 'package.zip');

    try {
      // 4. 写入文件系统（R-4：bundle 与 ZIP 均以 copyFileSync 落盘，不再持内存副本）
      fs.mkdirSync(pluginDir, { recursive: true });
      fs.copyFileSync(bundledPath, filePath);
      fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8');
      fs.copyFileSync(zipPath, zipFilePath);
      if (options?.communityOfficial) {
        fs.writeFileSync(
          path.join(pluginDir, COMMUNITY_OFFICIAL_MARKER),
          JSON.stringify({ official: true, source: 'community', installedAt: Date.now() }),
          'utf-8',
        );
      }

      // Extract frontend.js and deploy script if present in ZIP
      const frontendFile = zip.file('frontend.js');
      if (frontendFile) {
        const frontendCode = await frontendFile.async('string');
        fs.writeFileSync(path.join(pluginDir, 'frontend.js'), frontendCode, 'utf-8');
      }
      // Extract deploy script declared in manifest
      if (manifest.deploy?.script) {
        const rawScript = manifest.deploy.script.replace(/\\/g, '/');
        const resolvedScript = path.resolve(pluginDir, rawScript);
        if (rawScript.includes('..') || !resolvedScript.startsWith(pluginDir + path.sep)) {
          throw new Error(`Security Violation: Zip Slip detected in deploy script path "${manifest.deploy.script}"`);
        }
        const deployFile = zip.file(manifest.deploy.script);
        if (deployFile) {
          const deployCode = await deployFile.async('string');
          fs.writeFileSync(resolvedScript, deployCode, 'utf-8');
        }
      }

      this.emitProgress(manifest.id, 'extracting', 'Extracting assets...');
      options?.onProgress?.('extracting', 'Extracting assets...');
      // Extract storage/ directory if present in ZIP (for static assets bundled with plugin)
      const storageEntries = Object.keys(zip.files).filter(
        (name) => name.startsWith('storage/') && !zip.files[name].dir,
      );
      if (storageEntries.length > 0) {
        console.log(
          `[PluginHost] Extracting ${storageEntries.length} static asset files for plugin "${manifest.id}"...`,
        );
        // SEC-ZIPSLIP: 严密校验所有条目路径，防止通过 .. 实施 Zip Slip 穿越写任意文件
        const dirs = new Set<string>();
        for (const rawName of storageEntries) {
          const normalized = rawName.replace(/\\/g, '/');
          const destPath = path.resolve(pluginDir, normalized);
          if (normalized.includes('..') || !destPath.startsWith(pluginDir + path.sep)) {
            throw new Error(`Security Violation: Zip Slip detected in asset path "${rawName}"`);
          }
          dirs.add(path.dirname(destPath));
        }
        for (const dir of dirs) {
          fs.mkdirSync(dir, { recursive: true });
        }
        // R-4/L2b：串行写入。
        //
        // 原实现 Promise.all 每批 10 个 `file.async('nodebuffer')` —— 插件常把
        // 图片/视频打进 storage/，10 份解压 Buffer 同时驻留等于把单文件峰值
        // 放大十倍。串行后任意时刻只有**一个** Buffer 在内存；代价只是写入
        // 顺序化（安装期一次性操作，且本就受串行队列保护）。
        let storageBytes = 0;
        for (const rawName of storageEntries) {
          const normalized = rawName.replace(/\\/g, '/');
          const destPath = path.resolve(pluginDir, normalized);
          if (normalized.includes('..') || !destPath.startsWith(pluginDir + path.sep)) {
            throw new Error(`Security Violation: Zip Slip detected in asset path "${rawName}"`);
          }
          const file = zip.file(rawName);
          if (!file) continue;
          const content = await file.async('nodebuffer');
          // 双保险：这些条目的解压总量在 validateAndBundleZip 的 tmpDir 写入时
          // 已被计量，此处按同一上限再核一次（防将来两条路径的条目集漂移）。
          storageBytes += content.length;
          if (storageBytes > getMaxUncompressedSize()) {
            throw new Error(
              `ZIP bomb prevention: storage assets total ${storageBytes} bytes exceeds limit of ${getMaxUncompressedSize()} bytes`,
            );
          }
          fs.writeFileSync(destPath, content);
        }
        console.log(`[PluginHost] Static assets extracted for plugin "${manifest.id}"`);
      }

      // 4b. Auto-install declared dependencies if present
      //
      // H-4：**刻意不吞异常**。原实现是 `catch { console.error(...) }` 后继续执行 ——
      // 部署脚本、贡献注册、DB 落库、状态机全都照常跑完，插件最终是 ACTIVE 的，
      // 只是 node_modules 残缺。故障会以「插件运行时 MODULE_NOT_FOUND」的形式
      // 在很久之后、别的上下文里出现。现在依赖装不上就让整个安装事务回滚。
      //
      // 参数拼装与 --ignore-scripts 统一在 dependency-install.ts，两条路径不再可能漂移。
      if (manifest.dependencies && Object.keys(manifest.dependencies).length > 0) {
        console.log(`[PluginHost] Installing dependencies for plugin "${manifest.id}" in ${pluginDir}...`);
        installPluginDependencies(pluginDir, {
          pluginId: manifest.id,
          // dependencies 不在 manifestSchema 里 → 类型 unknown，运行时窄化而非断言
          dependencies: parsePluginDependencies(manifest.dependencies, manifest.id),
          operation: 'install',
        });
        console.log(`[PluginHost] Dependencies successfully installed for plugin "${manifest.id}"`);
      }

      // 4c. Execute deploy script if declared in manifest
      if (manifest.deploy?.script) {
        // SEC-RCE-02: 默认禁止执行外部 deploy 脚本，需显式设置 ALLOW_UNSAFE_PLUGIN_SCRIPTS=true 环境变量
        if (process.env.ALLOW_UNSAFE_PLUGIN_SCRIPTS !== 'true') {
          console.warn(
            `[SECURITY WARNING] Deploy script "${manifest.deploy.script}" for plugin "${manifest.id}" blocked by default security policy. Set ALLOW_UNSAFE_PLUGIN_SCRIPTS=true to enable.`,
          );
        } else {
          // Try running from plugin dir; fall back to v2_plugins source dir
          let deployScriptPath = path.join(pluginDir, manifest.deploy.script);
          if (!fs.existsSync(deployScriptPath)) {
            const altPath = path.join(process.cwd(), 'v2_plugins', 'scratch-editor-deploy', manifest.deploy.script);
            if (fs.existsSync(altPath)) deployScriptPath = altPath;
          }
          if (fs.existsSync(deployScriptPath)) {
            console.log(`[PluginHost] Running deploy script: node ${deployScriptPath}`);
            try {
              const { execSync } = await import('node:child_process');
              execSync(`node "${deployScriptPath}" "${process.cwd()}"`, { timeout: 120000 });
              console.log(`[PluginHost] Deploy script completed for plugin "${manifest.id}"`);
            } catch (deployErr: any) {
              console.error(`[PluginHost] Deploy script failed for plugin "${manifest.id}":`, deployErr.message);
              throw new Error(`Deploy script "${manifest.deploy.script}" failed: ${deployErr.message}`);
            }
          } else {
            console.warn(
              `[PluginHost] Deploy script "${manifest.deploy.script}" not found for plugin "${manifest.id}"`,
            );
          }
        }
      }
      // 4d. Register static route if declared in manifest
      if (manifest.deploy?.staticRoute && manifest.deploy?.staticDir && this.expressApp) {
        const route = manifest.deploy.staticRoute.trim();
        // SEC-ROUTE-01: 静态路由必须以 '/' 开头且不能包含 '..'
        if (!route.startsWith('/') || route.includes('..')) {
          throw new Error(
            `[PluginHost] Invalid staticRoute "${route}" for plugin "${manifest.id}": must start with "/" and cannot contain ".."`,
          );
        }
        // SEC-ROUTE-02: 禁止注册系统核心保留前缀
        const normalized = PluginHostCore.normalizeStaticRoute(route);
        const SYSTEM_RESERVED_ROUTES = ['/api', '/socket.io', '/runtime', '/docs', '/admin', '/health'];
        if (
          route === '/' ||
          SYSTEM_RESERVED_ROUTES.some((res) => normalized === res || normalized.startsWith(res + '/'))
        ) {
          throw new Error(
            `[PluginHost] Security Violation: Plugin "${manifest.id}" cannot register reserved system route "${route}"`,
          );
        }
        // SEC-ROUTE-03: 检查已有插件路由冲突
        //
        // 两侧都归一化：`_registeredRoutes` 存的是归一化形式（见下面的 set），
        // 但仍再归一化一次 —— 该 Map 也可能被 setExpressApp 的恢复路径写入，
        // 双保险避免将来某条写入路径存了原始形式就静默失效。
        for (const [ownerId, existingRoute] of this._registeredRoutes.entries()) {
          if (ownerId !== manifest.id && PluginHostCore.normalizeStaticRoute(existingRoute) === normalized) {
            throw new Error(
              `[PluginHost] Static route conflict: "${route}" (normalized: "${normalized}") ` +
                `is already registered by plugin "${ownerId}" as "${existingRoute}"`,
            );
          }
        }
        const absDir = path.join(pluginDir, manifest.deploy.staticDir);
        if (fs.existsSync(absDir)) {
          this.expressApp.use(route, ...createPluginStaticMiddleware(absDir));
          // 存归一化形式，使后续比较不必依赖调用方记得归一
          this._registeredRoutes.set(manifest.id, normalized);
          console.log(`[PluginHost] Registered static route "${route}" for plugin "${manifest.id}"`);
        } else {
          console.warn(
            `[PluginHost] Static directory "${manifest.deploy.staticDir}" for route "${route}" not found for plugin "${manifest.id}"`,
          );
        }
      }
      this.emitProgress(manifest.id, 'registering', 'Registering routes and saving...');
      options?.onProgress?.('registering', 'Registering routes and saving...');
      // 5. INSERT 到 DB（源码和 ZIP 已迁移到文件系统，DB 仅存元数据）
      // Read executionMode from manifest (default: 'inline'), override if administrator specifies
      //
      // F-5：manifest.executionMode 曾是 `=== 'worker' ? 'worker' : 'inline'` 两值
      // 映射 —— 作者在 manifest 里写 'process' 会被静默装成 inline，而
      // types.ts 的注释声称「mode 有三个来源（参数/DB/manifest）」。
      // 统一走 normalizeExecutionMode：非法值退化为 inline（可预测），
      // 'process' 被正确识别。override 优先。
      const requestedMode: PluginExecutionMode =
        overrideExecutionMode ?? normalizeExecutionMode((manifest as { executionMode?: unknown }).executionMode);
      // 未受信任的第三方包不能靠清单或安装参数留在宿主进程里。
      const decision = resolvePluginExecutionMode(manifest.id, requestedMode, process.env, filePath);
      if (decision.coerced) {
        console.warn(`[PluginHost] ${decision.reason}`);
      }
      const executionMode = decision.mode;
      // version 列说明同 installPlugin（H-3）：加速索引，真源是 manifest JSON
      const stmt = this.db.prepare(
        'INSERT INTO plugins (id, name, manifest, source_code, file_path, status, created_at, loader_version, execution_mode, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      );
      stmt.run(
        pluginId,
        manifest.name,
        JSON.stringify(manifest),
        '',
        filePath,
        'installed',
        Date.now(),
        'esm',
        executionMode,
        manifest.version,
      );

      // 6. 设置状态（同上：INSERT 已落 DB，这里只同步内存）
      this.setPluginState(pluginId, PluginState.INSTALLED);

      // 6b. 安装成功落库后才注销孤立数据登记（Issue #141），理由同 installPluginExclusive
      this.finishOrphanDataAdoption(adoptedOrphan);

      console.log(`[PluginHost] Plugin "${manifest.id}" installed from ZIP to ${filePath} (${pluginId})`);
      this.emitProgress(manifest.id, 'complete', 'Installation complete');
      options?.onProgress?.('complete', 'Installation complete');
      return {
        ...manifest,
        pluginId,
        executionMode,
        executionModeCoerced: decision.coerced,
      };
    } catch (err) {
      // 失败时清理 DB 条目 + 文件系统
      try {
        this.db.prepare('DELETE FROM plugins WHERE id = ?').run(pluginId);
      } catch {
        // 静默清理
      }
      try {
        fs.rmSync(pluginDir, { recursive: true, force: true });
      } catch {
        // 静默清理
      }
      this.pluginStates.delete(pluginId);
      throw err;
    } finally {
      // R-4：bundle 已 copyFileSync 进插件目录（或安装失败被弃用），
      // 独立的临时 bundle 文件在此归还。放在 finally —— 安装的任何一步
      // 抛错（bomb/zip-slip/deploy 失败/DB 冲突）都不能让它残留在 /tmp。
      removeTempFile(bundledPath);
    }
  }

  /**
   * Replace an already-installed plugin package in place (same DB UUID).
   *
   * - Blocks system plugins (@openlearn/* / preloaded)
   * - Requires matching manifest.id
   * - Version policy: new >= old unless allowDowngrade
   * - Preserves config tables / plugin_migrations / business data
   * - ACTIVE → hot reload (or deactivate+activate if execution mode changes)
   * - inactive → replace files only, keep disabled
   */
  async updatePluginFromZip(
    zipPath: string,
    options: {
      targetPluginId?: string;
      executionMode?: PluginExecutionMode;
      allowDowngrade?: boolean;
      communityOfficial?: boolean;
      onProgress?: (step: string, detail?: string) => void;
    } = {},
  ): Promise<{
    pluginId: string;
    manifest: Manifest;
    oldVersion: string;
    newVersion: string;
    previousStatus: string;
    wasActive: boolean;
    executionMode: PluginExecutionMode;
    executionModeCoerced: boolean;
    snapshotId?: string;
  }> {
    // 审计 R-4：更新与安装共用同一条队列（install-from-url 对已存在插件走
    // update 分支，与 install 并发时同样叠加内存峰值）。
    return this.enqueueInstall(() => this.updatePluginFromZipExclusive(zipPath, options));
  }

  private async updatePluginFromZipExclusive(
    zipPath: string,
    options: {
      targetPluginId?: string;
      executionMode?: PluginExecutionMode;
      allowDowngrade?: boolean;
      communityOfficial?: boolean;
      onProgress?: (step: string, detail?: string) => void;
    } = {},
  ): Promise<{
    pluginId: string;
    manifest: Manifest;
    oldVersion: string;
    newVersion: string;
    previousStatus: string;
    wasActive: boolean;
    executionMode: PluginExecutionMode;
    executionModeCoerced: boolean;
    snapshotId?: string;
  }> {
    if (!this.esmLoader) {
      throw new Error('Cannot update ZIP plugin: no esmLoader injected');
    }

    // package 是复用凭据（R-4）：下方的 frontend.js / storage 提取不再第二次
    // JSZip.loadAsync —— 对大包那是又一份 ≈压缩态大小的解析结构。
    const { manifest, package: zip, bundledPath } = await validateAndBundleZip(zipPath);
    this.emitProgress(manifest.id, 'validating', 'Plugin validated, preparing update...');
    options.onProgress?.('validating', 'Plugin validated, preparing update...');

    // Resolve existing install
    let pluginId: string;
    if (options.targetPluginId) {
      pluginId = this.resolvePluginUuid(options.targetPluginId);
      const row = this.db.prepare('SELECT id, manifest, status FROM plugins WHERE id = ?').get(pluginId) as
        { id: string; manifest: string; status: string } | undefined;
      if (!row) {
        throw new Error(`Plugin "${options.targetPluginId}" is not installed`);
      }
      let existingManifest: Manifest;
      try {
        existingManifest = JSON.parse(row.manifest) as Manifest;
      } catch {
        throw new Error(`Plugin "${pluginId}" has a corrupt manifest`);
      }
      if (existingManifest.id !== manifest.id) {
        throw new Error(`Manifest id mismatch: card/target is "${existingManifest.id}", ZIP declares "${manifest.id}"`);
      }
    } else {
      const found = this.findByManifestId(manifest.id);
      if (!found) {
        throw new Error(`Plugin "${manifest.id}" is not installed; use install instead of update`);
      }
      pluginId = found.pluginId;
    }

    if (this.isSystemPluginRecord(pluginId, manifest.id)) {
      throw new Error(`Cannot update system plugin: ${manifest.id}`);
    }

    // version 在 SELECT 里：更新失败回滚时需要拿**旧** version 写回，
    // 否则会留下「索引列比 manifest 新」的不一致（比 NULL 更难排查）。
    const existingRow = this.db
      .prepare('SELECT id, name, status, manifest, execution_mode, version FROM plugins WHERE id = ?')
      .get(pluginId) as {
      id: string;
      name: string;
      status: string;
      manifest: string;
      execution_mode: string;
      version: string | null;
    };

    const oldManifest = JSON.parse(existingRow.manifest) as Manifest;
    const oldVersion = oldManifest.version ?? '0.0.0';
    const newVersion = manifest.version ?? '0.0.0';
    const oldCoerced = semver.coerce(oldVersion)?.version ?? '0.0.0';
    const newCoerced = semver.coerce(newVersion)?.version ?? '0.0.0';
    if (semver.lt(newCoerced, oldCoerced) && !options.allowDowngrade) {
      throw new Error(
        `Refusing downgrade of "${manifest.id}" from v${oldVersion} to v${newVersion}. Pass allowDowngrade to force.`,
      );
    }

    // engines.openlearn check
    // Issue IL0HAI：平台版本适配判定收敛到单一真相源（platform-compat.ts）。
    // 未声明 engines.openlearn 时放行（兼容存量第三方包）；声明但不兼容时抛
    // PlatformIncompatibleError（带 code=PLUGIN_ENGINE_INCOMPATIBLE）。
    assertPlatformCompatibility(manifest, manifest.id);

    const pluginDir = this.getPluginDir(pluginId);
    const filePath = this.getPluginFilePath(pluginId);
    const manifestPath = this.getPluginManifestPath(pluginId);
    const zipFilePath = path.join(pluginDir, 'package.zip');

    const previousStatus = existingRow.status;
    const currentState = this.pluginStates.get(pluginId) ?? PluginState.INSTALLED;
    const wasActive = currentState === PluginState.ACTIVE ? true : previousStatus === 'active';
    const oldMode = normalizeExecutionMode(this.getExecutionMode(pluginId));
    // F-5：manifest.executionMode 三个取值都识别（原来是只认 'worker' 的两值映射）。
    const manifestMode = normalizeExecutionMode((manifest as { executionMode?: unknown }).executionMode);
    const requestedUpdateMode =
      options.executionMode ??
      (options.communityOfficial ? manifestMode : manifestMode !== 'inline' ? manifestMode : oldMode || 'inline');
    const updateDecision = resolvePluginExecutionMode(manifest.id, requestedUpdateMode, process.env, filePath);
    if (updateDecision.coerced) {
      console.warn(`[PluginHost] ${updateDecision.reason}`);
    }
    const executionMode = updateDecision.mode;

    // 升级前强制生成完整快照（文件 + SQLite 私有表/storage/config/migrations/grants），失败则阻断升级
    this.emitProgress(manifest.id, 'validating', 'Creating pre-update snapshot...');
    options.onProgress?.('validating', 'Creating pre-update snapshot...');
    const snapshotHandle = createPluginUpdateSnapshot(this.db, this.pluginsDir, pluginId, {
      wasActive,
      executionMode: oldMode,
    });

    try {
      fs.mkdirSync(pluginDir, { recursive: true });
      if (options.communityOfficial) {
        fs.writeFileSync(
          path.join(pluginDir, COMMUNITY_OFFICIAL_MARKER),
          JSON.stringify({ official: true, source: 'community', updatedAt: Date.now() }),
          'utf-8',
        );
      }
      // R-4：bundle 与 ZIP 均 copyFileSync 落盘（不持内存副本）
      fs.copyFileSync(bundledPath, filePath);
      fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8');
      fs.copyFileSync(zipPath, zipFilePath);

      const frontendFile = zip.file('frontend.js');
      const frontendPath = path.join(pluginDir, 'frontend.js');
      if (frontendFile) {
        fs.writeFileSync(frontendPath, await frontendFile.async('string'), 'utf-8');
      } else if (fs.existsSync(frontendPath)) {
        fs.rmSync(frontendPath, { force: true });
      }

      if (manifest.deploy?.script) {
        const deployFile = zip.file(manifest.deploy.script);
        if (deployFile) {
          fs.writeFileSync(path.join(pluginDir, manifest.deploy.script), await deployFile.async('string'), 'utf-8');
        }
      }

      this.emitProgress(manifest.id, 'extracting', 'Extracting assets...');
      options?.onProgress?.('extracting', 'Extracting assets...');
      const storageDir = path.join(pluginDir, 'storage');
      const storageEntries = Object.keys(zip.files).filter(
        (name) => name.startsWith('storage/') && !zip.files[name].dir,
      );
      if (storageEntries.length > 0) {
        if (fs.existsSync(storageDir)) fs.rmSync(storageDir, { recursive: true, force: true });
        const dirs = new Set<string>();
        for (const name of storageEntries) dirs.add(path.dirname(name));
        for (const dir of dirs) fs.mkdirSync(path.join(pluginDir, dir), { recursive: true });
        // R-4/L2b：串行 + 计量（与安装路径一致；原为 Promise.all 每批 10 份
        // 解压 Buffer 并存）。条目名已在 validateAndBundleZip Step 3 全量
        // 拦截 `..`/绝对路径，此处直接按路径拼接。
        let storageBytes = 0;
        for (const name of storageEntries) {
          const file = zip.file(name);
          if (!file) continue;
          const content = await file.async('nodebuffer');
          storageBytes += content.length;
          if (storageBytes > getMaxUncompressedSize()) {
            throw new Error(
              `ZIP bomb prevention: storage assets total ${storageBytes} bytes exceeds limit of ${getMaxUncompressedSize()} bytes`,
            );
          }
          fs.writeFileSync(path.join(pluginDir, name), content);
        }
      }

      // Optional dependency install
      if (manifest.dependencies && Object.keys(manifest.dependencies).length > 0) {
        try {
          // H-4：与安装路径共用同一实现。原先此处**缺 --ignore-scripts**（SEC-RCE-01），
          // 等于「装一次安全、从市场更新一次就能跑 postinstall」—— 而更新是第三方插件
          // 最常见的安装途径。现已由 dependency-install.ts 统一，不可能再漂移。
          installPluginDependencies(pluginDir, {
            pluginId: manifest.id,
            dependencies: parsePluginDependencies(manifest.dependencies, manifest.id),
            operation: 'update',
          });
        } catch (installErr) {
          // 依赖装不上 ⇒ 更新失败 ⇒ 回滚到旧版本并向上传播，让 DB 不落到「新版已装」的假象。
          // 原实现只 console.error 就继续，把新 manifest 写进了 DB。
          console.error(`[PluginHost] Failed to install dependencies during update of "${manifest.id}":`, installErr);
          throw installErr;
        }
      }

      // Contribution registry refresh (manifest.id keyed)
      this.syncContributionRegistry(manifest);

      // Persist metadata — keep UUID; do not touch config/migrations tables
      this.db
        .prepare(
          `UPDATE plugins SET name = ?, manifest = ?, file_path = ?, execution_mode = ?, loader_version = 'esm', updated_at = ?, version = ? WHERE id = ?`,
        )
        .run(
          manifest.name,
          JSON.stringify(manifest),
          filePath,
          executionMode,
          Date.now(),
          // version 是 H-3 的加速索引列：更新 manifest 的同时必须同步，否则版本停留在旧值
          manifest.version,
          pluginId,
        );

      this.emitProgress(manifest.id, 'registering', 'Applying runtime update...');
      options.onProgress?.('registering', 'Applying runtime update...');

      if (wasActive) {
        this.emitProgress(manifest.id, 'activating', 'Activating plugin runtime...');
        options.onProgress?.('activating', 'Activating plugin runtime...');
        if (oldMode !== executionMode) {
          // Mode switch: full deactivate + activate under new mode
          try {
            // 判据用 requiresIsolatedExecution（审计 F-1）：统一经 deactivateRuntimeForModes 停掉子进程/实例，
            // 否则 createWorker 会撞 "Worker already exists"，新模式永远激活不了。
            await this.deactivateRuntimeForModes(pluginId, oldMode);
          } catch (e) {
            console.warn(`[PluginHost] deactivate before mode-switch update failed for "${pluginId}":`, e);
          }
          await this.activatePlugin(pluginId);
        } else {
          // Same mode: atomic hot reload
          // R-4：bundle 已落盘（bundledPath），把落盘内容作为新源码交给 reload。
          // 用 esmLoader 会 file:// 加载该路径，与安装路径的一致。
          await this.reloadPlugin(pluginId, fs.readFileSync(bundledPath, 'utf-8'));
          // 兜底：worker/process 模式的重载会重建子进程。若重建后宿主侧没有回到
          // ACTIVE（实例未重新登记或被回收），更新完成后所有插件 API 都会返回
          // 503 "currently inactive"。此处再做一次完整激活，保证「更新成功即可继续服务」。
          if (this.getPluginState(pluginId) !== PluginState.ACTIVE) {
            await this.activatePlugin(pluginId);
          }
        }
      } else {
        // Keep disabled — ensure state is not ACTIVE
        if (currentState === PluginState.ACTIVE) {
          // inconsistent DB/memory — force deactivate path already handled above
        } else {
          // 兜底回收可能残留的 worker 线程（审计 C-4）。
          //
          // 修复前的成因判断有误（原以为是「mode 从 DB 二次读导致走错分支」）——
          // `worker-manager.terminate()` 的 finally 块是**无条件**回收的，与 execution_mode 无关。
          // 真实泄漏场景在这里：插件处于 ERROR / INACTIVE 态时执行更新，
          // `wasActive` 为 false → 上面的 deactivate 分支整段被跳过 → 若此前崩溃或
          // 其它路径留下了活跃 worker，其引用与 serviceHost 注册的命令转发无人回收；
          // 之后再以 worker 模式激活会被 "Worker already exists" 拒绝。
          //
          // 此处无条件兜底（幂等）：无论当前是否真的有 worker，都调用一次。
          try {
            if (this.workerManager) {
              await this.workerManager.terminateWorker(pluginId);
            }
          } catch (e) {
            console.warn(`[PluginHost] Best-effort worker reclaim during update of "${pluginId}" failed:`, e);
          }

          this.setPluginState(
            pluginId,
            currentState === PluginState.UNINSTALLED ? PluginState.INSTALLED : currentState,
            { persistDb: true },
          );
        }
      }

      const finalizedSnapshot = finalizePluginUpdateSnapshot(
        this.pluginsDir,
        pluginId,
        snapshotHandle.snapshotDir,
        newVersion,
      );

      console.log(
        `[PluginHost] Plugin "${manifest.id}" updated ${oldVersion} → ${newVersion} (${pluginId}), wasActive=${wasActive}, snapshot=${finalizedSnapshot.snapshotId}`,
      );
      this.emitProgress(manifest.id, 'complete', 'Update complete');
      options.onProgress?.('complete', 'Update complete');
      return {
        pluginId,
        manifest,
        oldVersion,
        newVersion,
        previousStatus,
        wasActive,
        executionMode,
        executionModeCoerced: updateDecision.coerced,
        snapshotId: finalizedSnapshot.snapshotId,
      };
    } catch (err) {
      // 升级失败：先停掉残留实例或 worker，再按完整快照回滚文件与数据库
      try {
        await this.deactivateRuntimeForModes(pluginId, oldMode, executionMode);
      } catch {
        /* ignore cleanup worker/plugin deactivation failure */
      }
      try {
        if (this.pluginInstances.has(pluginId)) {
          await this.deactivatePlugin(pluginId);
        }
      } catch {
        /* ignore cleanup deactivation failure */
      }
      try {
        if (this._workerManager) {
          await this._workerManager.terminateWorker(pluginId);
        }
      } catch {
        /* ignore worker termination failure */
      }
      try {
        const { oldManifest: restoredManifest } = restorePluginSnapshot(
          this.db,
          this.pluginsDir,
          pluginId,
          snapshotHandle.meta.snapshotId,
        );
        this.syncContributionRegistry(restoredManifest);
        if (wasActive) {
          this.setPluginState(pluginId, PluginState.INACTIVE, { persistDb: false });
          try {
            await this.activatePlugin(pluginId);
          } catch (reactivateErr) {
            console.error(
              `[PluginHost] Failed to reactivate restored plugin "${manifest.id}" after update failure:`,
              reactivateErr,
            );
            this.setPluginState(pluginId, PluginState.ERROR, { persistDb: true });
          }
        } else {
          this.setPluginState(
            pluginId,
            currentState === PluginState.UNINSTALLED ? PluginState.INSTALLED : currentState,
            { persistDb: true },
          );
        }
        recordSecurityAudit('plugin.update_auto_rolled_back', {
          actor: 'system',
          targetType: 'plugin',
          targetId: manifest.id,
          pluginId,
          fromVersion: oldVersion,
          toVersion: newVersion,
          snapshotId: snapshotHandle.meta.snapshotId,
          reason: err instanceof Error ? err.message : String(err),
        });
      } catch (restoreErr) {
        console.error(`[PluginHost] Failed to restore snapshot after update error:`, restoreErr);
      }
      removePluginUpdateSnapshot(snapshotHandle.snapshotDir);
      throw err;
    } finally {
      // R-4：更新路径同样归还独立临时 bundle（成功已 copyFileSync 进插件目录）
      removeTempFile(bundledPath);
    }
  }

  private async deactivateRuntimeForModes(pluginId: string, ...modes: PluginExecutionMode[]): Promise<void> {
    if (modes.some((m) => requiresIsolatedExecution(m))) {
      await this.deactivateWorker(pluginId);
    } else {
      await this.deactivatePlugin(pluginId);
    }
  }

  private syncContributionRegistry(manifest: Manifest): void {
    if (manifest.contributes) {
      this.contributionRegistry.register(manifest.id, manifest.contributes);
    } else if (manifest.classroomTools && manifest.classroomTools.length > 0) {
      this.contributionRegistry.registerClassroomTools(manifest.id, manifest.classroomTools as ClassroomToolConfig[]);
    } else {
      this.contributionRegistry.unregister(manifest.id);
    }
  }

  /** 将插件 ID 或 manifest.id 解析为已安装插件的数据库 UUID。 */
  private resolveInstalledPluginRecord(pluginIdOrManifestId: string): {
    pluginId: string;
    manifestId: string;
  } {
    const direct = this.db.prepare('SELECT id, manifest FROM plugins WHERE id = ?').get(pluginIdOrManifestId) as
      { id: string; manifest: string } | undefined;
    if (direct) {
      const m = JSON.parse(direct.manifest) as Manifest;
      return { pluginId: direct.id, manifestId: m.id || direct.id };
    }
    const found = this.findByManifestId(pluginIdOrManifestId);
    if (!found) {
      throw new Error(`Plugin "${pluginIdOrManifestId}" is not installed`);
    }
    return { pluginId: found.pluginId, manifestId: found.manifest.id || pluginIdOrManifestId };
  }

  /** 列出插件可用的更新前快照（按创建时间倒序）。 */
  listPluginSnapshots(pluginIdOrManifestId: string): PluginSnapshotMeta[] {
    const { pluginId } = this.resolveInstalledPluginRecord(pluginIdOrManifestId);
    return listPluginSnapshotMetas(this.pluginsDir, pluginId);
  }

  /** 删除插件的指定更新前快照。 */
  deletePluginSnapshot(pluginIdOrManifestId: string, snapshotId: string): boolean {
    const { pluginId } = this.resolveInstalledPluginRecord(pluginIdOrManifestId);
    return deletePluginSnapshotFiles(this.pluginsDir, pluginId, snapshotId);
  }

  /** 将已安装插件回滚到更新前快照（完整恢复文件、数据库表/存储/配置与运行状态）。 */
  async rollbackPluginToSnapshot(
    pluginIdOrManifestId: string,
    snapshotId?: string,
    actor: string = 'system',
  ): Promise<{
    pluginId: string;
    manifestId: string;
    restoredVersion: string;
    fromVersion: string;
    snapshotId: string;
    wasActive: boolean;
  }> {
    return this.enqueueInstall(async () => {
      const { pluginId, manifestId } = this.resolveInstalledPluginRecord(pluginIdOrManifestId);
      if (this.isSystemPluginRecord(pluginId, manifestId)) {
        throw new Error(`Cannot rollback system plugin: ${manifestId}`);
      }

      const snapshots = listPluginSnapshotMetas(this.pluginsDir, pluginId);
      const targetSnapshot = snapshotId ? snapshots.find((s) => s.snapshotId === snapshotId) : snapshots[0];
      if (!targetSnapshot) {
        throw new Error(
          snapshotId
            ? `Snapshot "${snapshotId}" not found for plugin "${manifestId}"`
            : `No rollback snapshot available for plugin "${manifestId}"`,
        );
      }

      const rowBefore = this.db.prepare('SELECT version, status FROM plugins WHERE id = ?').get(pluginId) as
        { version: string | null; status: string } | undefined;
      const fromVersion = rowBefore?.version ?? targetSnapshot.toVersion ?? '0.0.0';
      const currentState = this.pluginStates.get(pluginId) ?? PluginState.INSTALLED;
      const currentMode = normalizeExecutionMode(this.getExecutionMode(pluginId));
      const wasActiveBeforeRollback = currentState === PluginState.ACTIVE || rowBefore?.status === 'active';

      if (wasActiveBeforeRollback) {
        try {
          await this.deactivateRuntimeForModes(pluginId, currentMode);
        } catch (err) {
          console.warn(`[PluginHost] Deactivate before rollback failed for "${pluginId}":`, err);
        }
      }
      if (this._workerManager) {
        try {
          await this._workerManager.terminateWorker(pluginId);
        } catch {
          /* ignore */
        }
      }

      const { meta, oldManifest } = restorePluginSnapshot(
        this.db,
        this.pluginsDir,
        pluginId,
        targetSnapshot.snapshotId,
      );
      this.syncContributionRegistry(oldManifest);

      const shouldActivate = wasActiveBeforeRollback || meta.wasActive;
      if (shouldActivate) {
        this.setPluginState(pluginId, PluginState.INACTIVE, { persistDb: false });
        await this.activatePlugin(pluginId);
      } else {
        this.setPluginState(pluginId, PluginState.INSTALLED, { persistDb: true });
      }

      recordSecurityAudit('plugin.rolled_back', {
        actor,
        targetType: 'plugin',
        targetId: oldManifest.id || manifestId,
        pluginId,
        fromVersion,
        restoredVersion: meta.fromVersion,
        snapshotId: meta.snapshotId,
      });

      return {
        pluginId,
        manifestId: oldManifest.id || manifestId,
        restoredVersion: meta.fromVersion,
        fromVersion,
        snapshotId: meta.snapshotId,
        wasActive: shouldActivate,
      };
    });
  }
}
