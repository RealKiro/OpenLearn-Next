import path from 'path';
import crypto from 'crypto';
import { filterXSS } from 'xss';
import { kernelContainer } from '../../packages/core/kernel/index.js';
import { detectPromptInjection } from '../utils/crypto.js';
import { getCookieToken, getValidSession, getActorId, requireAuth } from '../middleware/auth.js';
import { requireScopedAuth } from '../middleware/data-scope.js';
import { validateMagicBytes, BLOCKED_EXTENSIONS } from './shared.js';
import {
  AdminPersonaError,
  deleteAdminPersona,
  getAIPersona,
  getDefaultPersonaIdForRole,
  getPersonaReferences,
  isPersonaVisibleToRole,
  listAIPersonas,
  upsertAdminPersona,
  type AIPersona,
} from '../ai-persona-registry.js';
import { sendSafeError } from '../utils/error-handler.js';
import { runWithLessonViewer } from '../../packages/core/di/lesson-viewer.js';
import { lessonViewerFromRequest } from '../services/lesson-viewer-http.js';
import { getFileStorageService } from '../services/file-storage/index.js';
import { resolveAccessibleAiProvider } from '../services/ai-provider-resolver.js';
import type { Request, Response, NextFunction } from 'express';
import type { ServerContext, StoredAIProvider, AgentChatAttachment, AgentChatRequest } from '../context.js';
import { ActivityRunService } from '../services/activity-run-service.js';
import { legacyActivityRouteKey, recordLegacyActivityRouteHit } from '../services/legacy-activity-route-usage.js';

function getSharedProviderInfoMap(): Map<string, { name: string; modelName: string }> {
  const map = new Map<string, { name: string; modelName: string }>();
  try {
    const rows = kernelContainer.db
      .prepare('SELECT id, name, model_name FROM ai_providers WHERE is_shared = 1')
      .all() as Array<{ id: string; name: string; model_name: string }>;
    for (const row of rows) {
      map.set(row.id, { name: row.name, modelName: row.model_name });
    }
  } catch {
    /* db table may be absent in minimal unit tests */
  }
  return map;
}

function decoratePersonaForResponse(
  persona: AIPersona,
  sharedProviders: Map<string, { name: string; modelName: string }>,
  includeAdminMetadata: boolean,
) {
  const bound = persona.preferredProviderId ? sharedProviders.get(persona.preferredProviderId) : undefined;
  return {
    ...persona,
    ...(persona.preferredProviderId && !bound ? { preferredProviderMissing: true } : {}),
    ...(bound ? { preferredProviderName: bound.name, preferredProviderModel: bound.modelName } : {}),
    ...(includeAdminMetadata ? { references: getPersonaReferences(persona.id) } : {}),
  };
}

export function registerOsRoutes(ctx: ServerContext, runService?: ActivityRunService) {
  const { app, runOpenAIAgentChat, activityRegistry, aiLimiter } = ctx;
  // 测试/旧调用方可省略；省略时构造一个内存优先的默认实例。
  runService ??= new ActivityRunService(
    activityRegistry,
    kernelContainer.db as unknown as import('better-sqlite3').Database,
  );

  // 轻量连通性探测端点：课堂启动门户的顶部遥测岛用它测 HTTP 往返时延。
  // 刻意不鉴权、不访问数据库、无副作用，以便在登录页等未认证场景也能复用。
  app.get('/api/ping', (_req, res) => {
    res.json({ ok: true, ts: Date.now() });
  });

  app.post('/api/upload', requireAuth('teacher', 'administrator'), async (req, res) => {
    try {
      const { filename, base64Data, context } = req.body;
      if (!filename || !base64Data) {
        return res.status(400).json({ error: 'Filename and base64Data are required' });
      }

      const ext = path.extname(filename).toLowerCase();
      // SEC-DATA-03: 拒绝可执行文件上传
      if (BLOCKED_EXTENSIONS.includes(ext)) {
        return res.status(400).json({ error: `File type ${ext} is not allowed for security reasons.` });
      }
      if (ext !== '.pdf' && ext !== '.pptx') {
        return res.status(400).json({ error: 'Only .pdf and .pptx files are supported' });
      }

      const base64Content = base64Data.replace(/^data:[^;]+;base64,/, '');
      const fileBuffer = Buffer.from(base64Content, 'base64');

      // v0.6.1：上传大小按管理后台配置强制执行（site_settings.upload_max_file_mb，
      // NULL = 默认 10MB）。JSON 体积上限已抬到 110MB（server.ts），此处按
      // **解码后**的文件字节数逐请求裁决，管理员可在 1–90MB 间调整。
      const settingsRow = kernelContainer.db
        .prepare('SELECT upload_max_file_mb FROM site_settings WHERE id = ?')
        .get('global') as { upload_max_file_mb?: number | null } | undefined;
      const maxFileMb = settingsRow?.upload_max_file_mb ?? 10;
      if (fileBuffer.length > maxFileMb * 1024 * 1024) {
        return res.status(413).json({
          error: `课件文件超过 ${maxFileMb}MB 上限（上限可在管理后台 → 站点设置调整）。`,
        });
      }

      // SEC-DATA-03: Magic bytes 校验
      if (!validateMagicBytes(fileBuffer, filename)) {
        return res.status(400).json({ error: 'File content does not match the declared file type.' });
      }

      const session = (req as Request & { session?: { userId?: string } }).session;
      const allowedPurposes = new Set(['lesson-asset', 'courseware', 'attachment']);
      const requestedPurpose =
        context &&
        typeof context === 'object' &&
        typeof context.purpose === 'string' &&
        allowedPurposes.has(context.purpose)
          ? context.purpose
          : 'lesson-asset';
      const courseId =
        context && typeof context === 'object' && typeof context.courseId === 'string' && context.courseId.trim()
          ? context.courseId.trim()
          : null;
      const lessonId =
        context && typeof context === 'object' && typeof context.lessonId === 'string' && context.lessonId.trim()
          ? context.lessonId.trim()
          : null;

      const mime =
        ext === '.pdf'
          ? 'application/pdf'
          : 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

      const stored = await getFileStorageService().store({
        buffer: fileBuffer,
        originalName: filename,
        mime,
        context: {
          purpose: requestedPurpose,
          accessScope: 'authenticated',
          authorId: session?.userId ?? null,
          courseId,
          lessonId,
        },
      });

      // PDF 页数由 builtin:pdf-page-count processor 解析；PPTX 页数由
      // builtin:pptx-slide-count processor 解析（IKYMW8：此前 PPTX 硬编码 1，
      // 前端 viewer 挂载回报真实页数后，slideCount 恒不匹配必然触发一次
      // 多余的元素更新写）。
      const slideCount =
        typeof stored.metadata?.slideCount === 'number' && stored.metadata.slideCount > 0
          ? stored.metadata.slideCount
          : 1;

      res.json({
        success: true,
        assetId: stored.assetId,
        fileUrl: stored.fileUrl,
        fileName: filename,
        fileType: ext.substring(1),
        slideCount,
      });
    } catch (e: unknown) {
      console.error('Upload error:', e);
      sendSafeError(res, e);
    }
  });

  // 学案首页背景图上传（教师/管理员）。图片走统一文件资产，返回 /api/files/:assetId。
  app.post('/api/uploads/image', requireAuth('teacher', 'administrator'), async (req, res) => {
    try {
      const { filename, base64Data } = req.body || {};
      if (!filename || !base64Data) {
        return res.status(400).json({ error: 'Filename and base64Data are required' });
      }
      const ext = path.extname(String(filename)).toLowerCase();
      const imageMime: Record<string, string> = {
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.png': 'image/png',
        '.gif': 'image/gif',
        '.webp': 'image/webp',
      };
      if (BLOCKED_EXTENSIONS.includes(ext) || !imageMime[ext]) {
        return res.status(400).json({ error: 'Only image files (jpg / png / gif / webp) are allowed' });
      }
      const fileBuffer = Buffer.from(String(base64Data).replace(/^data:[^;]+;base64,/, ''), 'base64');
      if (fileBuffer.length > 5 * 1024 * 1024) {
        return res.status(413).json({ error: 'Image must be smaller than 5MB' });
      }
      if (!validateMagicBytes(fileBuffer, String(filename))) {
        return res.status(400).json({ error: 'File content does not match the declared image type' });
      }
      const session = (req as Request & { session?: { userId?: string } }).session;
      // IL01UJ：题目图片按题主私有；其余用途（学案封面等）保持原 authenticated 行为。
      const forQuestion = req.body?.accessScope === 'question';
      if (forQuestion && !session?.userId) {
        return res.status(401).json({ error: 'Authentication required' });
      }
      const stored = await getFileStorageService().store({
        buffer: fileBuffer,
        originalName: String(filename),
        mime: imageMime[ext],
        context: {
          purpose: forQuestion ? 'question-image' : 'lesson-cover',
          accessScope: forQuestion ? 'question' : 'authenticated',
          authorId: session?.userId ?? null,
        },
      });
      res.json({ success: true, assetId: stored.assetId, fileUrl: stored.fileUrl });
    } catch (e: unknown) {
      sendSafeError(res, e);
    }
  });

  // OS Capability: Submit Command Manually via Web App Shell API (SEC: 仅限教师与管理员调用)
  app.post('/api/commands', requireAuth('teacher', 'administrator'), async (req, res) => {
    try {
      const { commandType, payload } = req.body;

      const cmd = kernelContainer.commandBus.createCommand(commandType, payload, getActorId(req));

      // v0.6.1 审计 R-6：命令执行加 10s 上限 —— 此前直接 await，挂死的
      // kernel/插件 handler 会令教师端工具下发按钮永久 pending（前端亦无
      // AbortSignal）。10s 为宽上限：覆盖合法的慢命令（如对接外部网关的
      // 插件命令），又不至于无限挂死。
      let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
      const viewer = lessonViewerFromRequest(req);
      const executeCommand = () => kernelContainer.commandBus.execute(cmd);
      const result = await Promise.race([
        viewer ? runWithLessonViewer(viewer, executeCommand) : executeCommand(),
        new Promise<never>((_, reject) => {
          timeoutHandle = setTimeout(
            () => reject(new Error(`Command execution timed out after 10s: ${commandType}`)),
            10_000,
          );
        }),
      ]).finally(() => {
        if (timeoutHandle !== undefined) clearTimeout(timeoutHandle);
      });
      res.json({ success: true, result });
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  });

  app.get('/api/commands/registered', requireScopedAuth('authenticated'), (req, res) => {
    try {
      const actions = kernelContainer.actionRegistry.getAllActions();
      res.json(actions);
    } catch (err: unknown) {
      sendSafeError(res, err);
    }
  });

  // ── Activity Ecosystem REST — 兼容别名（canonical 见 activity-providers.ts）──
  // 旧路由按“子路径/方法”静态分派：start|running|pause|resume|finish 属 provider；
  // 学案 item 级路由仍留在 lesson-activities.ts，按方法分派。
  const markLegacyActivityRoute = (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Deprecation', 'true');
    res.setHeader('Link', '</api/activity-providers>; rel="successor-version"');
    // 摘除别名前统计真实调用；内存计数，不影响响应
    recordLegacyActivityRouteHit(legacyActivityRouteKey(req));
    next();
  };
  const redirectLegacy307 = (req: Request, res: Response, target: string) => {
    const query = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?') + 1) : '';
    const separator = target.includes('?') ? '&' : '?';
    return res.redirect(307, query ? `${target}${separator}${query}` : target);
  };

  app.get('/api/activities', requireScopedAuth('authenticated'), markLegacyActivityRoute, (req, res) =>
    redirectLegacy307(req, res, '/api/activity-providers'),
  );

  // Start an activity: 307 到 canonical provider run 入口。
  app.post('/api/activities/:id/start', requireScopedAuth('authenticated'), markLegacyActivityRoute, (req, res) =>
    redirectLegacy307(req, res, `/api/activity-providers/${encodeURIComponent(req.params.id)}/runs`),
  );

  // 旧 running 语义 = running + paused；canonical 用 ?active=1 保留。
  app.get('/api/activities/running', requireScopedAuth('authenticated'), markLegacyActivityRoute, (req, res) =>
    redirectLegacy307(req, res, '/api/activity-runs?active=1'),
  );

  for (const action of ['finish', 'pause', 'resume'] as const) {
    app.post(
      `/api/activities/:id/${action}`,
      requireScopedAuth('authenticated'),
      markLegacyActivityRoute,
      (req, res) => {
        const run = runService.latestActiveRun(req.params.id);
        if (!run) {
          return res.status(404).json({
            error: 'No active run for provider; use /api/activity-providers/:id/runs to start',
          });
        }
        return redirectLegacy307(req, res, `/api/activity-runs/${encodeURIComponent(run.runId)}/${action}`);
      },
    );
  }

  // OS Agent interaction
  // P2: ai.agent.persona —— 角色模板列表（按当前用户角色过滤 visibility 与启用态；管理员传 scope=all 查看全量）
  app.get('/api/agent/personas', requireScopedAuth('authenticated'), (req, res) => {
    try {
      const session = (req as any).session || (getCookieToken(req) ? getValidSession(getCookieToken(req)!) : null);
      const callerRole = session?.role as string | undefined;
      const includeAll = req.query.scope === 'all' && callerRole === 'administrator';
      const rawPersonas = includeAll
        ? listAIPersonas(undefined, { includeDisabled: true })
        : listAIPersonas(callerRole, { includeDisabled: false });
      const sharedProviders = getSharedProviderInfoMap();
      const personas = rawPersonas.map((p) => decoratePersonaForResponse(p, sharedProviders, includeAll));
      res.json({
        success: true,
        personas,
        defaultPersonaId: getDefaultPersonaIdForRole(callerRole),
      });
    } catch (e: any) {
      sendSafeError(res, e, 500);
    }
  });

  app.get('/api/agent/personas/:id/references', requireScopedAuth('admin'), (req, res) => {
    try {
      const persona = getAIPersona(req.params.id);
      if (!persona) {
        return res.status(404).json({ success: false, error: 'PERSONA_NOT_FOUND', message: 'Persona not found' });
      }
      res.json({
        success: true,
        personaId: persona.id,
        references: getPersonaReferences(persona.id),
      });
    } catch (e: any) {
      sendSafeError(res, e, 500);
    }
  });

  app.post('/api/agent/personas', requireScopedAuth('admin'), (req, res) => {
    try {
      const persona = upsertAdminPersona(req.body ?? {}, {
        isUpdate: false,
        actorId: getActorId(req),
      });
      res.status(201).json({
        success: true,
        persona: decoratePersonaForResponse(persona, getSharedProviderInfoMap(), true),
      });
    } catch (e: any) {
      if (e instanceof AdminPersonaError) {
        return res.status(e.status).json({
          success: false,
          error: e.code,
          message: e.message,
          ...(e.details ?? {}),
        });
      }
      sendSafeError(res, e, 500);
    }
  });

  app.patch('/api/agent/personas/:id', requireScopedAuth('admin'), (req, res) => {
    try {
      const force = req.query.force === 'true' || req.body?.force === true;
      const persona = upsertAdminPersona(
        { ...(req.body ?? {}), id: req.params.id },
        { isUpdate: true, actorId: getActorId(req), force },
      );
      res.json({
        success: true,
        persona: decoratePersonaForResponse(persona, getSharedProviderInfoMap(), true),
      });
    } catch (e: any) {
      if (e instanceof AdminPersonaError) {
        return res.status(e.status).json({
          success: false,
          error: e.code,
          message: e.message,
          ...(e.details ?? {}),
        });
      }
      sendSafeError(res, e, 500);
    }
  });

  app.delete('/api/agent/personas/:id', requireScopedAuth('admin'), (req, res) => {
    try {
      const force = req.query.force === 'true' || req.body?.force === true;
      const result = deleteAdminPersona(req.params.id, getActorId(req), { force });
      res.json({ success: true, ...result });
    } catch (e: any) {
      if (e instanceof AdminPersonaError) {
        return res.status(e.status).json({
          success: false,
          error: e.code,
          message: e.message,
          ...(e.details ?? {}),
        });
      }
      sendSafeError(res, e, 500);
    }
  });

  app.post('/api/agent/chat', requireScopedAuth('self'), aiLimiter, async (req, res) => {
    try {
      let { message, lang = 'zh', currentLessonId, attachments, providerId, classId } = req.body as AgentChatRequest;

      if (typeof message !== 'string' || !message.trim()) {
        return res.status(400).json({
          success: false,
          error: lang === 'zh' ? 'message 参数不能为空。' : 'message is required',
        });
      }

      // SEC-NET-03: XSS 消毒用户输入
      message = filterXSS(message);
      if (Array.isArray(attachments)) {
        attachments = attachments.map((att: AgentChatAttachment) => ({
          ...att,
          name: typeof att?.name === 'string' ? filterXSS(att.name) : '',
        }));
      }

      // SEC-NET-04: Prompt 注入检测
      if (detectPromptInjection(message)) {
        return res.status(400).json({
          success: false,
          error:
            lang === 'zh'
              ? '检测到潜在的 prompt 注入尝试，请修改您的输入。'
              : 'Potential prompt injection detected. Please rephrase your input.',
        });
      }

      // Determine the caller's role (and identity) from session
      let callerRole: string | undefined;
      let userId: string | undefined;
      const session = (req as any).session || (getCookieToken(req) ? getValidSession(getCookieToken(req)!) : null);
      if (session) {
        callerRole = session.role;
        userId = session.userId || session.username;
      }

      const requestedPersonaId =
        typeof (req.body as AgentChatRequest)?.personaId === 'string'
          ? (req.body as AgentChatRequest).personaId!.trim()
          : '';
      let effectivePersonaId: string | null = requestedPersonaId || getDefaultPersonaIdForRole(callerRole);
      let personaFallback:
        | { requestedPersonaId: string; fallbackPersonaId: string | null; reason: 'disabled' | 'deleted_or_missing' }
        | undefined;

      if (requestedPersonaId) {
        const persona = getAIPersona(requestedPersonaId);
        if (persona && !isPersonaVisibleToRole(persona, callerRole, { includeDisabled: true })) {
          return res.status(403).json({
            success: false,
            error: 'PERSONA_FORBIDDEN',
            message:
              lang === 'zh'
                ? '当前角色无权使用该 AI 角色模板。'
                : 'Current role is not allowed to use this AI persona.',
          });
        }
        if (!persona || persona.enabled === false) {
          const fallbackId = getDefaultPersonaIdForRole(callerRole);
          effectivePersonaId = fallbackId;
          personaFallback = {
            requestedPersonaId,
            fallbackPersonaId: fallbackId,
            reason: !persona ? 'deleted_or_missing' : 'disabled',
          };
        }
      }

      // Build a per-user / per-lesson memory key and load prior turns
      const convKey = `agent:${userId || 'anonymous'}:${currentLessonId || 'global'}`;
      const MEMORY_TURNS = 20;
      const historyRows = kernelContainer.db
        .prepare('SELECT role, content FROM agent_conversations WHERE conv_key = ? ORDER BY created_at ASC LIMIT ?')
        .all(convKey, MEMORY_TURNS) as { role: string; content: string }[];
      const history = historyRows.map((r) => ({
        role: (r.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
        content: r.content,
      }));

      // Resolve which AI backend handles this request:
      //   1. An explicit provider chosen in the UI (providerId, checked for ownership / shared)
      //   2. Active persona's preferredProviderId (only if still is_shared = 1), else user's default accessible provider
      const explicitProviderId = typeof providerId === 'string' && providerId.trim() ? providerId.trim() : undefined;
      const effectivePersona = effectivePersonaId ? getAIPersona(effectivePersonaId) : undefined;
      let provider: StoredAIProvider;
      try {
        if (explicitProviderId) {
          provider = resolveAccessibleAiProvider(kernelContainer.db, {
            providerId: explicitProviderId,
            userId,
            lang,
          });
        } else if (effectivePersona?.preferredProviderId) {
          const boundShared = kernelContainer.db
            .prepare('SELECT id FROM ai_providers WHERE id = ? AND is_shared = 1')
            .get(effectivePersona.preferredProviderId) as { id?: string } | undefined;
          provider = resolveAccessibleAiProvider(kernelContainer.db, {
            providerId: boundShared?.id,
            userId,
            lang,
          });
        } else {
          provider = resolveAccessibleAiProvider(kernelContainer.db, {
            userId,
            lang,
          });
        }
      } catch (err: unknown) {
        const errObj = err as { status?: number; code?: string; message?: string };
        return res.status(errObj.status || 400).json({
          success: false,
          error: errObj.code || 'NO_AI_PROVIDER',
          message: errObj.message || 'AI provider error',
        });
      }

      const actorId = getActorId(req);
      const result = await runOpenAIAgentChat(provider, {
        message,
        lang,
        currentLessonId,
        attachments,
        callerRole,
        actorId,
        history,
        personaId: effectivePersonaId,
        classId: typeof classId === 'string' && classId.trim() ? classId.trim() : null,
      });

      // Persist this exchange so the kernel assistant remembers it next time
      if (result && typeof result.agentText === 'string') {
        const now = Date.now();
        kernelContainer.db
          .prepare('INSERT INTO agent_conversations (id, conv_key, role, content, created_at) VALUES (?, ?, ?, ?, ?)')
          .run('ac_' + crypto.randomUUID(), convKey, 'user', message, now);
        kernelContainer.db
          .prepare('INSERT INTO agent_conversations (id, conv_key, role, content, created_at) VALUES (?, ?, ?, ?, ?)')
          .run('ac_' + crypto.randomUUID(), convKey, 'assistant', result.agentText, now + 1);
      }

      res.json({
        success: true,
        ...result,
        providerUsed: { id: provider.id, name: provider.name, model_name: provider.model_name },
        personaUsedId: effectivePersonaId,
        ...(personaFallback ? { personaFallback } : {}),
      });
    } catch (err: unknown) {
      console.error(err);
      sendSafeError(res, err);
    }
  });

  // Retrieve the kernel assistant's stored memory for the current user + lesson
  app.get('/api/agent/conversations', requireScopedAuth('self'), (req, res) => {
    try {
      const token = getCookieToken(req);
      let userId: string | undefined;
      const session =
        (req as { session?: { userId?: string; username?: string } }).session ||
        (token ? getValidSession(token) : null);
      if (session) {
        userId = session.userId || session.username;
      }
      const currentLessonId = (req.query.lessonId as string) || undefined;
      const convKey = `agent:${userId || 'anonymous'}:${currentLessonId || 'global'}`;
      const rows = kernelContainer.db
        .prepare('SELECT role, content, created_at FROM agent_conversations WHERE conv_key = ? ORDER BY created_at ASC')
        .all(convKey) as { role: string; content: string; created_at: number }[];
      res.json({
        messages: rows.map((r) => ({ role: r.role, content: r.content, createdAt: r.created_at })),
      });
    } catch (e: unknown) {
      sendSafeError(res, e);
    }
  });

  // Clear the kernel assistant's memory for the current user + lesson
  app.delete('/api/agent/conversations', requireScopedAuth('self'), (req, res) => {
    try {
      const token = getCookieToken(req);
      let userId: string | undefined;
      const session =
        (req as { session?: { userId?: string; username?: string } }).session ||
        (token ? getValidSession(token) : null);
      if (session) {
        userId = session.userId || session.username;
      }
      const currentLessonId = (req.query.lessonId as string) || undefined;
      const convKey = `agent:${userId || 'anonymous'}:${currentLessonId || 'global'}`;
      kernelContainer.db.prepare('DELETE FROM agent_conversations WHERE conv_key = ?').run(convKey);
      res.json({ success: true });
    } catch (e: unknown) {
      sendSafeError(res, e);
    }
  });
}
