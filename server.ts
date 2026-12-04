// ⚠️ 必须是**第一个** import：运行时守卫要在内核 / DB 模块求值之前跑完 ——
// packages/core/db/index.ts 顶层静态 import better-sqlite3，原生绑定在模块求值期
// 就加载，ABI 不匹配时进程会在 startServer() 之前抛异常退出，届时任何写在
// startServer 里的检查都来不及执行。详见 server/security/runtime-preflight.ts。
import './server/security/runtime-preflight.js';

import express from 'express';
import path from 'path';
import dotenv from 'dotenv';

// Load environment variables from .env file
dotenv.config();

declare var __dirname: string | undefined;
// Auto-fallback NODE_ENV to production if executing the bundled output
if (!process.env.NODE_ENV) {
  const isCjs = typeof __filename !== 'undefined' && __filename.endsWith('.cjs');
  const isDist =
    process.cwd().endsWith('/dist') ||
    (typeof __dirname !== 'undefined' && __dirname.includes('/dist')) ||
    (typeof __filename !== 'undefined' && __filename.includes('/dist'));
  if (isCjs || isDist) {
    process.env.NODE_ENV = 'production';
  }
}
import { createServer as createHttpServer } from 'http';
import { Server } from 'socket.io';
import { kernelContainer } from './packages/core/kernel/index.js';
import { PLATFORM_COMMIT, PLATFORM_VERSION } from './packages/core/version.js';
import {
  IClassroomLifecycleServiceToken,
  IClassroomActivityCatalogToken,
  IInteractionRuntimeServiceToken,
} from './packages/core/di/interfaces.js';
import { IClassroomMessageServiceToken, type IClassroomMessageService } from './packages/core/di/interfaces.js';
import { startSideEffectWorker } from './packages/core/di/side-effect-worker.js';
import { ClassroomRuntimeService } from './server/services/classroom-runtime-service.js';
import { ClassroomFeedService, attachClassroomFeedService } from './server/services/classroom-feed-service.js';
import { bindAIContextRegistry } from './server/ai-context-registry.js';
import { bindAIPersonaRegistry, initAIPersonaPersistence } from './server/ai-persona-registry.js';
import helmet from 'helmet';
import {
  createAiLimiter,
  createLoginLimiter,
  createRegistrationLimiter,
  createSessionWriteLimiter,
  createStudentLookupLimiter,
  createWriteLimiter,
} from './server/security/rate-limit.js';
import { resolveTrustProxy } from './server/security/trust-proxy.js';
import { assertStartupEnv } from './server/security/env-validation.js';
import { warnSensitiveFilePermissions } from './server/security/file-permissions.js';
import {
  hasDataSubmission,
  hasScoreDisplay,
  injectScoreSubmissionUsingAI,
} from './packages/plugins/ai-submit-injector.js';
import { setupRealtimeBridge } from './server/realtime-bridge.js';
import { setupPresence } from './server/presence.js';
import { runStartupMigrations } from './server/bootstrap-db.js';
import { loadMigrationsFromDirectory, runMigrations, getDefaultMigrationsDir } from './server/utils/migrate.js';
import { assertSchemaMatchesGolden } from './packages/core/db/schema-golden.js';
import { lessonActiveSegments } from './server/shared-state.js';
import {
  buildAgentSystemInstruction,
  buildAgentFinalMessage,
  normalizeToolSchema,
  buildOpenAITools,
  executeAgentToolCall,
  buildOpenAIChatUrl,
  runGeminiAgentChat,
  runOpenAIAgentChat,
} from './server/ai-agent.js';
import { performBackup, checkpoint } from './packages/core/db/index.js';
import { startBackupScheduler } from './server/backup-scheduler.js';
import {
  getCookieToken,
  getValidSession,
  enforcePasswordChanged,
  socketAuthMiddleware,
} from './server/middleware/auth.js';
import { csrfGuard } from './server/middleware/csrf.js';
import { sendSafeError } from './server/utils/error-handler.js';
import { requestObservability } from './server/middleware/request-observability.js';
import { registerClientErrorRoute } from './server/routes/client-errors.js';
import { captureUnknownError } from './packages/core/observability/error-reporter.js';
import { createCorsMiddleware, createSocketIoCors } from './server/middleware/cors.js';
import { registerHealthRoutes } from './server/routes/health.js';
import { assertRouteDataScopes } from './server/security/route-scope.js';
import { ROUTE_SCOPE_WHITELIST } from './server/security/route-scope-whitelist.js';
import { buildHostHelmetOptions } from './server/security/host-helmet.js';
import { getNetworkIps, openBrowser, formatTerminalHyperlink } from './server/utils/host-network.js';
import { getUploadsDir, getPluginsDir } from './server/utils/paths.js';
import {
  mountLargeBodyParsers,
  mountConfigurableBodyParsers,
  resolveApiBodyLimitMb,
} from './server/middleware/body-limits.js';
import { PLUGIN_SANDBOX_FRAME_HTML } from './server/utils/plugin-sandbox-frame.js';
import { PLUGIN_VIEW_CSP, PLUGIN_VIEW_BRIDGE_JS } from './server/utils/plugin-view-bridge.js';
import { ServerBootstrapAdapter } from './packages/core/bootstrap/index.js';

// ── Activity Ecosystem (Sprint P7-01) ─────────────────────────────────────
import {
  ActivityRegistry,
  registerOfficialActivities,
  IActivityRegistryToken,
} from './packages/activity-ecosystem/index.js';
import type { ServerContext } from './server/context.js';
import { makeActivityId, type ActivityDescriptorBase } from './packages/core/activity-contract/index.js';
import { registerOsRoutes } from './server/routes/os.js';
import { registerSkillRoutes } from './server/routes/skills.js';
import { registerActivityProviderRoutes } from './server/routes/activity-providers.js';
import { registerExtensionPointRoutes } from './server/routes/extension-points.js';
import { ActivityRunService } from './server/services/activity-run-service.js';
import { ActivityCompletedTracker } from './server/services/activity-completed-tracker.js';
import { registerFilesRoutes, serveFileAsset } from './server/routes/files.js';
import { getFileStorageService } from './server/services/file-storage/index.js';
import { registerResourcesRoutes } from './server/routes/resources.js';
import { registerCoursewareRoutes } from './server/routes/courseware.js';
import { registerBridgeRoutes } from './server/routes/bridge.js';
import { registerRuntimePolicyRoutes } from './server/routes/runtime-policies.js';
import { registerStudentUiPolicyRoutes } from './server/routes/student-ui-policy.js';
import { registerLessonsRoutes } from './server/routes/lessons.js';
import { registerLessonActivitiesRoutes } from './server/routes/lesson-activities.js';
import { registerModePackRoutes } from './server/routes/mode-packs.js';
import { registerLearningSurfaceRoutes } from './server/routes/learning-surfaces.js';
import { registerLearningSurfaceAssignmentRoutes } from './server/routes/learning-surface-assignments.js';
import { registerLearningSurfaceLessonEvalRoutes } from './server/routes/learning-surface-lesson-evals.js';
import { registerCoursePackageRoutes } from './server/routes/course-packages.js';
import { registerWorkspaceRoutes } from './server/routes/workspace.js';
import { registerProcessesRoutes } from './server/routes/processes.js';
import { registerAdminRoutes } from './server/routes/admin.js';
import { registerDemoDataRoutes } from './server/routes/demo-data.js';
import { registerRosterRoutes } from './server/routes/roster.js';
import { registerRegistrationRoutes } from './server/routes/registration.js';
import { registerAssignmentsRoutes } from './server/routes/assignments.js';
import { registerAssignmentHubRoutes } from './server/routes/assignment-hub.js';
import { registerSchedulesRoutes } from './server/routes/schedules.js';
import { registerGradingRoutes } from './server/routes/grading.js';
import { registerPluginsRoutes } from './server/routes/plugins.js';
import { registerThemeRoutes } from './server/routes/themes.js';
import { registerClassroomRoutes } from './server/routes/classroom.js';
import { registerClassroomExtrasRoutes } from './server/routes/classroom-extras.js';
import { registerClassroomPeerReviewRoutes } from './server/routes/classroom-peer-review.js';
import { registerAssessmentRoutes } from './server/routes/assessments.js';

// Module-level cleanup reference for graceful shutdown (H-8)
let currentCleanup: (() => Promise<void>) | null = null;

async function startServer() {
  // P1 trust boundary：在碰数据库/插件运行时之前先强校验环境变量，配置笔误不允许带着跑。
  assertStartupEnv();
  // Issue #233：.env / 主库 / 备份快照权限基线自检（只 WARN 不阻断；win32 跳过）
  warnSensitiveFilePermissions();

  // Bridge server startup through Platform Kernel Bootstrap Adapter (PI-005)
  await ServerBootstrapAdapter.bootstrap({
    kernelContainer,
    environment: (process.env.NODE_ENV as any) || 'development',
    config: { port: Number(process.env.PORT) || 9000 },
  });

  try {
    // 复用内核的解析器（`packages/core/db/migrator.ts`）而不是自己拼 `process.cwd()`。
    //
    // 这里有第二份硬编码的路径解析：cwd 版在 Docker（WORKDIR=/app + COPY migrations）里
    // 恰好成立，但对 `npx openlearn-next`（cwd 是用户目录、包内才对）直接 FATAL。
    // 两处解析器分叉的代价是：内核那侧修好了，这一侧仍会把启动拦下来 —— 实测如此。
    const migrationsDir = getDefaultMigrationsDir();
    const migrations = loadMigrationsFromDirectory(migrationsDir);
    if (migrations.length === 0) {
      throw new Error(`[Migration] FATAL: ${migrationsDir} 中没有迁移文件，拒绝启动。`);
    }
    runMigrations(kernelContainer.db, migrations, { strictLedger: true });
    console.log(`[Migration] 启动复查完成：${migrationsDir}（${migrations.length} 个文件）`);
    // 启动终检：台账追平 ≠ 库长得对（手动改库/外部工具/旧备份部分恢复都会漂移）。
    // 金样 = 空库跑完全部迁移后的表→列快照；实际库缺任何金样声明的结构即拒绝服务。
    assertSchemaMatchesGolden(kernelContainer.db, migrationsDir);
    console.log('[SchemaGolden] 启动终检通过：数据库结构覆盖代码期望的全部表与列。');
    initAIPersonaPersistence(kernelContainer.db as any);
    bindAIContextRegistry(kernelContainer.aiService as any);
    bindAIPersonaRegistry(kernelContainer.aiService as any);
  } catch (err) {
    console.error('[Migration] FATAL: 数据库迁移失败，拒绝在未完成迁移的库上提供服务。');
    console.error(err);
    throw err;
  }

  // strict: Database 与 MigrationDb 端口类型结构漂移（better-sqlite3 Statement 泛型），运行时相容
  await runStartupMigrations(kernelContainer.db as unknown as import('./server/bootstrap-db.js').MigrationDb);

  await kernelContainer.ready;

  // ── Activity Ecosystem bootstrap (Product Layer, kernel untouched) ──
  // Register the singleton registry as a DI service so plugins can resolve it
  // via the SAME `ctx.resolve(IActivityRegistryToken)` API used for core
  // services. Official activities are registered as Activity Providers and
  // contribute their AI Actions into the existing ActionRegistry.
  const activityRegistry = new ActivityRegistry();
  registerOfficialActivities(activityRegistry, kernelContainer.actionRegistry);
  await kernelContainer.serviceRegistry.register(IActivityRegistryToken, activityRegistry);
  console.log(`[ActivityEcosystem] Registered ${activityRegistry.listProviders().length} official activity providers.`);

  // Phase 2/3：活动运行态服务（定义与运行分离）。DB 表不存在时自动退化为内存态。
  const activityRunService = new ActivityRunService(
    activityRegistry,
    kernelContainer.db as unknown as import('better-sqlite3').Database,
    kernelContainer.eventBus,
  );
  // Phase 3 后续：activity.completed 聚合消费者（事件已由 kernel 的 '*' 写入 events 表）。
  const activityCompletedTracker = new ActivityCompletedTracker(kernelContainer.eventBus);

  // Phase 1：把动态 provider 源接入只读 ExtensionCatalog。
  kernelContainer.extensionCatalog.attachActivitySource(() =>
    activityRegistry.listDescriptors().map((descriptor): ActivityDescriptorBase => ({
      kind: 'provider',
      activityId: makeActivityId('provider', descriptor.id),
      title: descriptor.name,
      category: descriptor.category,
      icon: descriptor.icon,
      description: descriptor.description,
      roles: descriptor.supportedRoles?.filter(
        (role): role is 'teacher' | 'student' | 'assistant' =>
          role === 'teacher' || role === 'student' || role === 'assistant',
      ),
      capabilities: descriptor.permissions,
    })),
  );

  const app = express();
  kernelContainer.pluginHost.setExpressApp(app);
  const PORT = parseInt(process.env.PORT || '9000', 10);

  // 默认不信任 X-Forwarded-*。反代部署必须显式设置 TRUST_PROXY（例如 1 或 loopback）。
  app.set('trust proxy', resolveTrustProxy(process.env.TRUST_PROXY));

  // ── 安全中间件 ────────────────────────────────────────────────────
  // SEC-NET-02: HTTP 安全头（helmet）— CSP 与自适应 HSTS（C-1）
  const isProduction = process.env.NODE_ENV === 'production';

  // P0-1 & LAN HTTP: 统一经 buildHostHelmetOptions 生成策略：
  // 生产未设 ALLOWED_FRAME_ORIGINS 仅同源嵌入；未启用 ENABLE_HSTS/FORCE_HTTPS 时显式禁用
  // `upgrade-insecure-requests`，避免机房局域网 HTTP 部署被 Chrome 强升 HTTPS 导致白屏。
  app.use(
    helmet(
      buildHostHelmetOptions(
        {
          NODE_ENV: process.env.NODE_ENV,
          ALLOWED_FRAME_ORIGINS: process.env.ALLOWED_FRAME_ORIGINS,
          LTI_ALLOWED_LMS_ORIGINS: process.env.LTI_ALLOWED_LMS_ORIGINS,
          ENABLE_HSTS: process.env.ENABLE_HSTS,
          FORCE_HTTPS: process.env.FORCE_HTTPS,
        },
        isProduction,
      ),
    ),
  );

  // 登录按账号分桶（含学号），写请求按 trust proxy 解析后的客户端地址分桶。
  // 不把可伪造的 X-Forwarded-For 放进 key；开发环境同样收紧，仅 PLAYWRIGHT_TEST 放宽。
  const loginLimiter = createLoginLimiter(process.env.PLAYWRIGHT_TEST ? 1000 : 5);
  const isDev = process.env.NODE_ENV !== 'production';
  const studentLookupLimiter = createStudentLookupLimiter(process.env.PLAYWRIGHT_TEST ? 1000 : isDev ? 60 : 20);
  // 教师自助注册：未登录、无账号维度，按 IP 1 小时窗口限流（审核制本身挡垃圾账号）
  const registrationLimiter = createRegistrationLimiter(process.env.PLAYWRIGHT_TEST ? 1000 : 5);
  // 生产环境基础写限流放宽至 180 次/分（3 req/s），开发环境放宽至 600 次/分，避免课堂高频协作（白板/课件提交/互动）误撞 429
  const defaultWriteLimit = process.env.PLAYWRIGHT_TEST ? 10000 : isDev ? 600 : 180;
  const writeLimiter = createWriteLimiter(defaultWriteLimit);
  // 课堂视图状态同步专用限流：每分钟允许 120 次（dev 600 次），独立于通用写请求桶，保障白板切页/环节同步不卡顿
  const viewStateLimiter = createWriteLimiter(process.env.PLAYWRIGHT_TEST ? 10000 : isDev ? 600 : 120);
  // 插件 API 通道专用限流：**按会话分桶**（登录用户/学号各自一份预算）。
  //
  // 为什么必须独立于通用写桶：教室里的学生机共享同一个出口 IP，
  // 通用写桶按 IP 分桶（生产 180 次/分），于是「N 个学生端的插件轮询」
  // 会把整个班级的写配额吃光 —— 连带教师端的白板保存（演示文稿切页等）
  // 一起被 429 打断，且失败是静默的（前端不检查响应）。
  // 实测 14 个客户端每 3s 轮询一次插件命令即可稳定触发（实测 120s 内 142~188 次 429）。
  //
  // 按会话分桶后每个客户端独享预算，客户端数量不再影响彼此；
  // 未登录请求回落到 IP 分桶，防刷保护不被削弱。
  const pluginApiLimiter = createSessionWriteLimiter(process.env.PLAYWRIGHT_TEST ? 10000 : 600);
  const aiLimiter = createAiLimiter(process.env.PLAYWRIGHT_TEST ? 1000 : 10);

  // SEC-03 防御加固：
  // 1. 写请求限流前置：在解析任何请求体前执行，阻止超频与恶意请求消耗 CPU/内存解析 JSON
  app.use((req, res, next) => {
    if (req.method === 'POST' || req.method === 'PUT' || req.method === 'DELETE') {
      // 课堂视图状态同步端点（轻量级断网/离开恢复快照）走独立限流，不占用全站通用写限流配额
      if (/^\/api\/classroom\/sessions\/[^/]+\/view-state\/?$/.test(req.path)) {
        return viewStateLimiter(req, res, next);
      }
      // 插件 API 通道（网关 REST + 沙箱命令）走**会话级**独立限流：
      // 插件前端普遍有 3s 级的定时轮询，若与业务写请求共用按 IP 的桶，
      // 一个班级的轮询会把教师端的白板保存一起限掉（见上方注释）。
      if (req.path.startsWith('/api/plugins/')) {
        return pluginApiLimiter(req, res, next);
      }
      return writeLimiter(req, res, next);
    }
    next();
  });

  // 2. 局部大文件上传解析器：仅向特定大文件上传端点放开，必须在全局 parser 之前挂载。
  //    装配细节（白名单、各端点上限、超限错误文案）见 server/middleware/body-limits.ts。
  mountLargeBodyParsers(app);

  // 3. 全局 JSON 体积默认收紧为安全默认值 2MB，杜绝非上传业务端点的内存放大 DoS 风险；
  //    管理员可在「站点信息设置 → API 请求体上限」调整，每次解析前读取，保存后即时生效。
  mountConfigurableBodyParsers(app, () => resolveApiBodyLimitMb(kernelContainer.db));
  // Phase B1 CSRF: 全局写请求跨站来源门控（Sec-Fetch-Site/Dest 判定 + 豁免清单，
  // 见 server/middleware/csrf.ts 判定表；SameSite=Lax cookie 兜底）
  app.use(csrfGuard);
  app.use(requestObservability());
  registerClientErrorRoute(app);
  // SEC-FIX: uploads 静态资源需鉴权（防匿名枚举已上传课件/附件），plugins 保持只读但阻断敏感文件
  // V1 修复：此前仅判 Cookie 字符串存在，任意值放行；现校验 session 有效性
  app.use(
    '/uploads',
    (req: any, res: any, next: any) => {
      const reqPath = (req.path || '') as string;
      if (reqPath.startsWith('/avatars/')) {
        return next();
      }
      const token = getCookieToken(req);
      if (!token) {
        return res.status(401).json({ error: 'Authentication required' });
      }
      const session = getValidSession(token);
      if (!session) {
        return res.status(401).json({ error: 'Session expired or invalid' });
      }
      next();
    },
    express.static(getUploadsDir(), {
      // 禁用目录索引与隐藏文件
      index: false,
      dotfiles: 'ignore',
      fallthrough: true,
      // 敏感文件不做长缓存，避免注销后仍可从缓存读取
      maxAge: 0,
    }),
    async (req: express.Request, res: express.Response) => {
      try {
        const asset = getFileStorageService().getAssetByAlias(`/uploads${req.path || ''}`);
        if (!asset) {
          return res.status(404).json({ error: 'File not found' });
        }
        await serveFileAsset(req, res, asset);
      } catch (err) {
        sendSafeError(res, err);
      }
    },
  );
  app.use(
    '/plugins',
    (req: any, res: any, next: any) => {
      const token =
        getCookieToken(req) ||
        (typeof req.query.token === 'string' ? req.query.token : null) ||
        (req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7).trim() : null);
      if (token) {
        const session = getValidSession(token);
        if (session) {
          return next();
        }
      }
      // 允许不透明源沙箱 iframe 内发起的子资源请求（CSS/JS/图片等）
      const dest = req.headers['sec-fetch-dest'];
      const site = req.headers['sec-fetch-site'];
      if (site === 'same-origin' || (typeof dest === 'string' && dest !== '' && dest !== 'document')) {
        return next();
      }
      return res.status(401).json({ error: 'Authentication required' });
    },
    express.static(getPluginsDir(), {
      index: false,
      dotfiles: 'ignore',
      fallthrough: false,
      maxAge: 0,
      setHeaders: (res: { setHeader: (name: string, value: string) => void }, filePath: string) => {
        if (filePath.endsWith('.html') || filePath.endsWith('.htm')) {
          res.setHeader('Content-Security-Policy', PLUGIN_VIEW_CSP);
        }
      },
    }),
  );
  app.get('/plugin-sandbox/view-bridge.js', (_req: express.Request, res: express.Response) => {
    res
      .status(200)
      .setHeader('Content-Type', 'application/javascript; charset=utf-8')
      .setHeader('Cache-Control', 'public, max-age=3600')
      .send(PLUGIN_VIEW_BRIDGE_JS);
  });
  app.get('/plugin-sandbox/frame', (req: express.Request, res: express.Response) => {
    const token = getCookieToken(req);
    const session = token ? getValidSession(token) : null;
    if (!session) {
      return res.status(401).type('text/plain').send('Authentication required');
    }
    res
      .status(200)
      .setHeader(
        'Content-Security-Policy',
        "default-src 'none'; script-src 'unsafe-inline' blob:; connect-src 'none'; style-src 'none'; img-src 'none'; frame-ancestors 'self'",
      )
      .type('html')
      .send(PLUGIN_SANDBOX_FRAME_HTML);
  });
  // MFE 静态文件服务已移除（v5.0 架构重构：白板和课件已内聚为本地模块）

  // SEC-NET-01: Express CORS 中间件与白名单隔离
  app.use(createCorsMiddleware());

  // ── Build route context for extracted route modules ──
  const ctx: ServerContext = {
    app,
    loginLimiter,
    studentLookupLimiter,
    registrationLimiter,
    aiLimiter,
    lessonActiveSegments,
    buildAgentSystemInstruction,
    buildAgentFinalMessage,
    normalizeToolSchema,
    buildOpenAITools,
    executeAgentToolCall,
    buildOpenAIChatUrl,
    runGeminiAgentChat,
    runOpenAIAgentChat,
    activityRegistry,
    activityCompletedTracker,
  } as unknown as ServerContext;

  // SEC-NET-01: HTTP server + Socket.IO setup (CORS 对齐统一配置)
  const httpServer = createHttpServer(app);
  const io = new Server(httpServer, {
    cors: createSocketIoCors(),
  });

  // SEC-AUTH-06: 默认密码强制改密 —— 种子账号（admin/admin、teacher/teacher）登录后
  // 会话带 mustChangePassword 标记，除查询/登出/改密外的写操作一律 403（前端另有全屏改密门）
  app.use(enforcePasswordChanged);

  // SEC-AUTH-SOCKET: Socket.IO 连接握手鉴权中间件，阻止匿名连接与身份伪造；
  // 含 SEC-AUTH-06 兜底 —— mustChangePassword 会话握手直接拒绝（见 auth.ts）。
  io.use(socketAuthMiddleware);
  kernelContainer.pluginHost.setSocketIO(io);
  ctx.io = io;
  registerOsRoutes(ctx, activityRunService);
  registerSkillRoutes(ctx);
  registerActivityProviderRoutes(ctx, activityRunService);
  registerExtensionPointRoutes(ctx, activityCompletedTracker);
  registerFilesRoutes(ctx);

  // System Resources APIs
  registerResourcesRoutes(ctx);
  // --- AI Courseware APIs ---
  registerCoursewareRoutes(ctx);
  registerBridgeRoutes(ctx);
  registerRuntimePolicyRoutes(ctx);
  registerStudentUiPolicyRoutes(ctx);
  registerLessonsRoutes(ctx);
  registerLessonActivitiesRoutes(ctx);
  registerModePackRoutes(ctx);
  registerLearningSurfaceRoutes(ctx);
  registerLearningSurfaceAssignmentRoutes(ctx);
  registerLearningSurfaceLessonEvalRoutes(ctx);
  registerCoursePackageRoutes(ctx);
  registerWorkspaceRoutes(ctx);

  // Approvals APIs
  registerProcessesRoutes(ctx);
  registerAdminRoutes(ctx);
  registerDemoDataRoutes(ctx);
  registerRosterRoutes(ctx);
  registerRegistrationRoutes(ctx);
  registerAssignmentsRoutes(ctx);
  registerAssignmentHubRoutes(ctx);
  registerSchedulesRoutes(ctx);
  registerGradingRoutes(ctx);
  registerPluginsRoutes(ctx);
  registerThemeRoutes(ctx);

  // 测评子系统（Issue #100 / #120）。题型注册表由内核 bootstrap 时注册进 DI，这里只挂路由。
  registerAssessmentRoutes(ctx);

  // 四阶段课堂生命周期与教学环节门槛分开：
  // transitionStage 只跑本服务 registerStageGuard 的生命周期守卫。
  // timeline.gates 由 SegmentGateService 在学生进入环节、教师广播环节时判定。
  const classroomRuntimeService = new ClassroomRuntimeService(kernelContainer.db, io);
  await kernelContainer.serviceRegistry.register(IClassroomLifecycleServiceToken, classroomRuntimeService);
  await kernelContainer.serviceRegistry.register(IClassroomActivityCatalogToken, classroomRuntimeService);
  await kernelContainer.serviceRegistry.register(IInteractionRuntimeServiceToken, classroomRuntimeService);

  // Classroom Feed：课堂动态流持久化（会话保存与恢复）——订阅内核事件总线
  // 落库 classroom_feed 并向课节房间广播 classroom:feed。
  const classroomFeedService = new ClassroomFeedService(kernelContainer.db, io);
  attachClassroomFeedService(classroomFeedService, kernelContainer.eventBus);
  registerClassroomRoutes(ctx, classroomRuntimeService, classroomFeedService);
  registerClassroomExtrasRoutes(ctx.app);
  registerClassroomPeerReviewRoutes(ctx.app);

  // Realtime bridge: forward kernel domain events to Socket.IO clients.
  // Extracted to server/realtime-bridge.ts so the monolith can be decomposed
  // without changing broadcast behavior. See server/__tests__/realtime-bridge.test.ts.
  // strict: Database 与 BridgeDb 端口类型结构漂移（better-sqlite3 Statement 泛型），运行时相容
  setupRealtimeBridge({
    eventBus: kernelContainer.eventBus,
    io,
    db: kernelContainer.db as unknown as import('./server/realtime-bridge.js').BridgeDb,
  });

  // P2: ai.context.provider & ai.agent.persona 已在迁移完成后绑定（此处保留注释锚点）

  // 通讯协议补投：把可靠消息服务交给 presence 的 message-resume 处理器，
  // 学生重连上报 lastSeq 后由服务端定向补投未确认消息（Q13=C）。
  const classroomMessageService =
    await kernelContainer.serviceRegistry.resolve<IClassroomMessageService>(IClassroomMessageServiceToken);

  setupPresence({
    io,
    eventBus: kernelContainer.eventBus,
    messageService: classroomMessageService,
    // IL02M5：学生重进课节时补发最近一条教师通知（按当前活动会话过滤）
    classroomFeedService,
    // 学生 socket 加入所属班级房间，使课堂广播（白板最大化视图同步等）
    // 不再依赖学生停留在哪个视图（作业工作区会 leave-lesson）
    lookupStudentClassIds: (studentId: string) =>
      (
        kernelContainer.db.prepare('SELECT class_id FROM class_students WHERE student_id = ?').all(studentId) as {
          class_id: string;
        }[]
      ).map((row) => row.class_id),
    // IL02M5：待命屏学生上线/重连时补发最近一条教师通知（活动课节倒序）
    lookupStudentActiveLessonIds: (studentId: string) =>
      (
        kernelContainer.db
          .prepare(
            `SELECT cs.lesson_id AS lesson_id FROM classroom_sessions cs
              WHERE cs.class_id IN (SELECT class_id FROM class_students WHERE student_id = ?)
                AND cs.stage != 'ARCHIVED_REPORT'
              ORDER BY cs.created_at DESC`,
          )
          .all(studentId) as { lesson_id: string }[]
      ).map((row) => row.lesson_id),
    // SEC-AUTH: join-room / enter-lesson 的课节房间归属校验 —— 开课中的课节
    // 仅班级成员可进入（映射在 classroom_sessions；未开课的课节返回 null 不设限）
    lookupLessonClassId: (lessonId: string) => {
      const row = kernelContainer.db
        .prepare('SELECT class_id FROM classroom_sessions WHERE lesson_id = ? ORDER BY created_at DESC LIMIT 1')
        .get(lessonId) as { class_id: string } | undefined;
      return row?.class_id ?? null;
    },
    // Issue #242: teacher socket auto-joins owned class rooms and active
    // lesson rooms at connect, so room-targeted events (assignment.submitted,
    // student.progress_updated, ...) reach the teacher in any view.
    // Ownership semantics mirror class-access teacherOwnsClass: owner_user_id
    // accepts both the user id and username legacy forms; active lessons are
    // matched via session teacher / lesson creator / class owner.
    lookupTeacherClassIds: (userId: string) =>
      (
        kernelContainer.db
          .prepare(
            'SELECT id FROM classes WHERE owner_user_id = ? OR owner_user_id = (SELECT username FROM users WHERE id = ?)',
          )
          .all(userId, userId) as { id: string }[]
      ).map((row) => row.id),
    lookupTeacherLessonIds: (userId: string) => {
      const user = kernelContainer.db.prepare('SELECT id, username FROM users WHERE id = ?').get(userId) as
        { id: string; username: string } | undefined;
      if (!user) return [];
      const uid = user.id;
      const username = user.username;
      return (
        kernelContainer.db
          .prepare(
            "SELECT DISTINCT cs.lesson_id AS lesson_id FROM classroom_sessions cs LEFT JOIN lessons l ON cs.lesson_id = l.id LEFT JOIN classes c ON cs.class_id = c.id WHERE cs.stage != 'ARCHIVED_REPORT' AND (cs.teacher_id IN (?, ?) OR l.creator_id IN (?, ?) OR c.owner_user_id IN (?, ?))",
          )
          .all(uid, username, uid, username, uid, username) as { lesson_id: string }[]
      ).map((row) => row.lesson_id);
    },
  });

  startSideEffectWorker(kernelContainer.db as unknown as import('better-sqlite3').Database, kernelContainer.eventBus);

  // ── 健康检查与指标端点 (存活 / 就绪 / Prometheus) ───────────────────
  const startTime = Date.now();
  registerHealthRoutes(app, { startTime });

  // ── 路由数据范围审计 (Issue #140) ──────────────────────────────────
  // 所有 API 路由注册完成后统一审计：`requireAuth()`（不限角色）必须声明
  // 数据范围（requireScopedAuth），否则启动日志告警；CI / 严格环境可设置
  // ROUTE_SCOPE_ENFORCE=true 让未声明路由直接阻止启动。
  assertRouteDataScopes(app, {
    whitelist: ROUTE_SCOPE_WHITELIST,
    enforce: process.env.ROUTE_SCOPE_ENFORCE === 'true',
  });

  // SEC-ROUTING: API 404 兜底隔离门禁 —— 任何未被上述路由消费的 /api/* 请求
  // 必须直接返回 JSON 格式 404，严禁穿透至下游 Vite 开发服务器引发 HTML 假死与 500 超时
  app.all('/api/*', (req, res) => {
    res.status(404).json({
      success: false,
      error: `API route not found: ${req.method} ${req.path}`,
    });
  });

  // Vite Middleware for Development
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    // HMR 复用同一个 HTTP 端口，避免开发时额外开 24678。
    // 但 PLAYWRIGHT_TEST / DISABLE_HMR 下必须把 HMR 与文件监听一起关掉。
    //
    // 为什么必须显式关：E2E 会写 SQLite，SQLite 的 WAL 会改动 **/*.db-wal。
    // 只要 watcher 还活着，Vite 就会因为「没有匹配的模块」给浏览器发 full-reload，
    // 页面在断言中途被整页刷新 —— 本地表现为「element was detached from the DOM」，
    // CI 上则因为整页重载阻塞事件循环、复用已失效的 keep-alive 连接，
    // 表现为 GET /api/lessons 的 ECONNRESET（Playwright 1.61 的 expect.poll
    // 把轮询函数放在 try/catch 之外调用，一次网络抖动就会直接中断轮询）。
    const viteHmrDisabled = process.env.PLAYWRIGHT_TEST === '1' || process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: viteHmrDisabled ? false : { server: httpServer },
        // 刻意不内联 server.watch：vite.config.ts 已按 PLAYWRIGHT_TEST / DISABLE_HMR
        // 决定是否监听（true 时置 null 即关闭），并在开启时排除 **/*.db 等运行时产物。
        // 内联一个 watch 会覆盖掉那份 null —— mergeConfig 遇到「文件侧为 null、
        // 内联侧为对象」时直接采用内联值，于是本该关闭的监听器被重新打开，
        // 且忽略清单一并丢失（见上方注释里的故障链）。
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    // Production static file serving
    const distPath = typeof __dirname !== 'undefined' ? __dirname : path.join(process.cwd(), 'dist');
    // SEC-CACHE: 针对 Vite 打包生成的 hash 静态分包开启不可变长效缓存
    app.use(
      '/assets',
      express.static(path.join(distPath, 'assets'), {
        maxAge: '1y',
        immutable: true,
      }),
    );
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      // SEC-CACHE: index.html 必须严格禁用强缓存和协商缓存，杜绝客户端缓存旧入口导致新构建 ChunkLoadError 白屏
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const HOST = process.env.HOST || '0.0.0.0';

  // Phase B2: 全局 Express 错误处理兜底 —— 任何 next(err) / 同步抛错统一走
  // sendSafeError（生产不泄露内部信息），必须在全部路由与 SPA 兜底之后注册。
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[Unhandled API Error]:', err);
    sendSafeError(res, err, 500);
  });

  httpServer.on('error', (err: any) => {
    if (err.code === 'EADDRINUSE') {
      console.warn(`Port ${PORT} is already in use. Retrying in 1.5 seconds...`);
      setTimeout(() => {
        try {
          httpServer.close();
        } catch (e) {
          console.warn('[Server] Error closing server during port retry:', e);
        }
        httpServer.listen(PORT, HOST);
      }, 1500);
    } else {
      console.error('HTTP Server error:', err);
    }
  });

  // R2 定时化：应用内备份调度（每日 03:00 热备 + 每小时 WAL checkpoint），
  // 测试/临时实例可用 BACKUP_SCHEDULE=off 关闭
  const backupScheduler = startBackupScheduler({
    db: kernelContainer.db,
    performBackupFn: (options) => performBackup(options),
    checkpointFn: (mode) => checkpoint(mode as any),
  });

  httpServer.listen(PORT, HOST, () => {
    const isAnyHost = HOST === '0.0.0.0';
    const localUrl = `http://localhost:${PORT}`;
    const primaryUrl = isAnyHost ? localUrl : `http://${HOST}:${PORT}`;

    const reset = '\x1b[0m';
    const bold = '\x1b[1m';
    const green = '\x1b[32m';
    const cyan = '\x1b[36m';
    const dim = '\x1b[2m';
    const link = formatTerminalHyperlink;

    console.log(
      `\n  ${bold}${green}OpenLearn Next${reset} v${PLATFORM_VERSION}${
        PLATFORM_COMMIT ? ` ${dim}(${PLATFORM_COMMIT})${reset}` : ''
      } ready:\n`,
    );
    console.log(`  ${dim}➜${reset}  ${bold}Local:${reset}   ${bold}${cyan}${link(localUrl)}${reset}`);

    if (isAnyHost) {
      const netIps = getNetworkIps();
      for (const ip of netIps) {
        const netUrl = `http://${ip}:${PORT}`;
        console.log(`  ${dim}➜${reset}  ${bold}Network:${reset} ${bold}${cyan}${link(netUrl)}${reset}`);
      }
    }
    console.log('');

    if (process.env.OPEN_BROWSER === 'true') {
      console.log(`  ${dim}➜  Auto-opening browser: ${cyan}${link(primaryUrl)}${reset}\n`);
      openBrowser(primaryUrl);
    }
  });

  const cleanup = async () => {
    console.log('[Server] Cleaning up server resources...');
    try {
      backupScheduler.stop();
    } catch (err) {
      console.warn('[Server] Error while stopping backup scheduler:', err);
    }
    await new Promise<void>((resolve) => {
      httpServer.close((err) => {
        if (err) console.warn('[Server] Error while closing HTTP server:', err);
        resolve();
      });
    });
    try {
      io.close();
    } catch (err) {
      console.warn('[Server] Error while closing Socket.IO:', err);
    }
    try {
      if (kernelContainer?.db) {
        kernelContainer.db.close();
      }
    } catch (err) {
      console.warn('[Server] Error while closing SQLite database:', err);
    }
    console.log('[Server] Cleanup complete.');
  };

  currentCleanup = cleanup;

  return { app, httpServer, io, cleanup };
}

// Export for CLI / programmatic usage
export { startServer };

// Auto-start only when run directly (not imported by CLI)
if (process.argv[1]?.endsWith('server.cjs') || process.argv[1]?.endsWith('server.ts')) {
  startServer().catch((e) => {
    console.error('[Server] Fatal startup error:', e);
    process.exit(1);
  });
}

// R1 修复：宿主进程最后防线 —— 运行期未捕获异常只记日志 + 优雅退出，避免单次抛错即静默崩溃
process.on('unhandledRejection', (reason) => {
  console.error('[Server] unhandledRejection:', reason);
  captureUnknownError('unhandledRejection', reason);
});
process.on('uncaughtException', (err) => {
  console.error('[Server] uncaughtException:', err);
  captureUnknownError('uncaught', err);
  gracefulShutdown('UNCAUGHT').catch(() => process.exit(1));
});

// ── 优雅关闭 (OBS-SHUTDOWN-01) ────────────────────────────────────
let shuttingDown = false;
const SHUTDOWN_TIMEOUT_MS = 30000;

async function gracefulShutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[Server] Received ${signal}, starting graceful shutdown...`);

  const forceTimeout = setTimeout(() => {
    console.error('[Server] Forced shutdown after timeout');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);

  try {
    if (currentCleanup) {
      await currentCleanup();
    }
    clearTimeout(forceTimeout);
    console.log('[Server] Graceful shutdown completed cleanly.');
    process.exit(0);
  } catch (e) {
    clearTimeout(forceTimeout);
    console.error('[Server] Error during shutdown:', e);
    process.exit(1);
  }
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
