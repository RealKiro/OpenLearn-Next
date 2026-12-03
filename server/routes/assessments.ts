/**
 * 测评 REST 路由（Issue #100 / 子 issue #120）。
 *
 * 权威模型、判分口径、匿名与序列化规则全在 `packages/core/assessment` 与
 * `server/services/assessment-service.ts`；本文件只做 HTTP 适配与授权。
 *
 * 授权要点：
 * - 教师侧：一律按 `assessments.owner_id` 判归属（service 内部校验），管理员同样走 owner 校验
 *   （管理员要看别人的试卷走 `GET /api/assessments?all=1` 留待 P1，不在本期）。
 * - 学生侧：先用 `authorizeClass(member)` 校验班级成员关系，再由 service 校验 attempt 归属；
 *   匿名问卷的 attempt 用 anon_key 复现校验。
 */
import { kernelContainer } from '../../packages/core/kernel/index.js';
import type { ServerContext } from '../context.js';
import { requireAuth } from '../middleware/auth.js';
import { requireScopedAuth } from '../middleware/data-scope.js';
import {
  accessibleClassIds,
  actorUserId,
  authorizeClass,
  isAdministrator,
  rejectUnless,
  studentActorId,
} from '../services/class-access.js';
import { recordSecurityAudit } from '../../packages/core/observability/audit-log.js';
import { sendSafeError } from '../utils/error-handler.js';
import { AssessmentService, assessmentService } from '../services/assessment-service.js';
import { assessmentGraderRegistry } from '../services/assessment-grader-registry.js';
import { resolveQuestionImportMaxFileBytes } from '../middleware/body-limits.js';

function teacherActor(req: any): string {
  return actorUserId((req as any).session) || 'unknown-actor';
}

function buildAttachmentDisposition(rawFilename: string): string {
  const safeAscii = rawFilename.replace(/[\r\n"\\]/g, '_');
  return `attachment; filename="${safeAscii}"; filename*=UTF-8''${encodeURIComponent(rawFilename)}`;
}

function studentActor(req: any): string | null {
  return studentActorId((req as any).session);
}

export function registerAssessmentRoutes(ctx: ServerContext, service: AssessmentService = assessmentService) {
  const { app } = ctx;

  /**
   * 实时进度信号：只投递到 `assessment-<assignmentId>` 房间（仅教师/管理员可加入），
   * 不进入班级 / 课节房间，避免把同学作答状态泄露给学生。
   * 事件本身只带定位信息，客户端收到后重新拉取快照，服务端不必广播明细。
   */
  const broadcastProgress = (assignmentId: string, studentId: string | null) => {
    if (!assignmentId) return;
    ctx.io?.to(`assessment-${assignmentId}`).emit('assessment:progress_updated', {
      assignmentId,
      studentId,
      at: Date.now(),
    });
  };

  /* ───────────────────────── 元信息：已注册题型 ───────────────────────── */

  app.get('/api/assessment-question-types', requireScopedAuth('authenticated'), (_req, res) => {
    try {
      res.json({ questionTypes: assessmentGraderRegistry.listQuestionTypes() });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  /* ───────────────────────── 教师：试卷 CRUD ───────────────────────── */

  app.get('/api/assessments', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      const items = service.listAssessments(teacherActor(req), {
        kind: typeof req.query.kind === 'string' ? req.query.kind : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
      });
      res.json({ items });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.post('/api/assessments', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      const body = req.body ?? {};
      const created = service.createAssessment({
        ownerId: teacherActor(req),
        kind: body.kind,
        title: body.title,
        description: body.description ?? null,
        settings: body.settings,
        academicYear: body.academicYear ?? null,
      });
      res.status(201).json(created);
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.get('/api/assessments/:id', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      res.json(service.getAssessment(req.params.id, teacherActor(req)));
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.put('/api/assessments/:id', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      const body = req.body ?? {};
      res.json(
        service.updateAssessment(req.params.id, teacherActor(req), {
          title: body.title,
          description: body.description,
          settings: body.settings,
          academicYear: body.academicYear,
        }),
      );
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.delete('/api/assessments/:id', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      service.deleteAssessment(req.params.id, teacherActor(req));
      res.json({ success: true });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  /** 整卷覆盖：组卷即快照（每次提交视为试卷的完整内容）。 */
  app.put('/api/assessments/:id/items', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      res.json(service.replaceItems(req.params.id, teacherActor(req), req.body?.items ?? []));
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  /* ───────────────────────── 教师：题库 ───────────────────────── */

  app.get('/api/question-bank', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      const rawTags = req.query.tags;
      const tags = (Array.isArray(rawTags) ? rawTags : typeof rawTags === 'string' ? rawTags.split(',') : [])
        .map((tag) => String(tag).trim())
        .filter(Boolean);
      const asNumber = (value: unknown): number | undefined => {
        const parsed = typeof value === 'string' && value.trim() ? Number(value) : NaN;
        return Number.isFinite(parsed) ? parsed : undefined;
      };
      res.json({
        items: service.listBankItems(teacherActor(req), {
          type: typeof req.query.type === 'string' ? req.query.type : undefined,
          tags,
          difficultyMin: asNumber(req.query.difficultyMin),
          difficultyMax: asNumber(req.query.difficultyMax),
        }),
      });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.post('/api/question-bank', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      const body = req.body ?? {};
      const created = service.createBankItem({
        ownerId: teacherActor(req),
        type: body.type,
        stem: body.stem,
        config: body.config,
        answerKey: body.answerKey,
        tags: body.tags,
        difficulty: body.difficulty ?? null,
        maxScore: body.maxScore,
        // Issue #186：private（默认）| school（同实例教师可见）
        visibility: body.visibility === 'school' ? 'school' : 'private',
      });
      res.status(201).json(created);
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  /* ───────────────────────── 教师：题库批量导入（Issue IL011H） ───────────────────────── */

  /** 标准模板下载：CSV / XLSX。XLSX 另附「填写说明」工作表。 */
  app.get('/api/question-bank/batch/template', requireAuth('teacher', 'administrator'), async (req, res) => {
    try {
      const format = String(req.query.format ?? 'csv').toLowerCase();
      if (format !== 'csv' && format !== 'xlsx') {
        return res.status(400).json({ error: 'format must be csv or xlsx' });
      }
      const template = await service.buildBankTemplate(format);
      res.setHeader('Content-Type', template.contentType);
      res.setHeader('Content-Disposition', buildAttachmentDisposition(template.filename));
      res.send(template.body);
    } catch (e: unknown) {
      sendSafeError(res, e);
    }
  });

  /** 上传解析 + 逐行校验（不写库），供前端预览并决定跳过哪些错误行。 */
  app.post('/api/question-bank/batch/parse', requireAuth('teacher', 'administrator'), async (req, res) => {
    try {
      const format = String(req.body?.format ?? 'csv').toLowerCase();
      if (format !== 'csv' && format !== 'xlsx') {
        return res.status(400).json({ error: 'format must be csv or xlsx' });
      }
      const payload = req.body?.payload;
      if (typeof payload !== 'string' || !payload.trim()) {
        return res.status(400).json({ error: 'payload is required' });
      }
      const bytes = format === 'xlsx' ? Buffer.from(payload, 'base64').length : Buffer.byteLength(payload, 'utf8');
      const maxBytes = resolveQuestionImportMaxFileBytes(kernelContainer.db);
      if (bytes > maxBytes) {
        return res.status(400).json({
          success: false,
          code: 'BANK_IMPORT_TOO_LARGE',
          error: `文件不能超过 ${maxBytes / (1024 * 1024)}MB（可在站点设置中调整）`,
        });
      }
      res.json(await service.parseBankImport(payload, format, teacherActor(req)));
    } catch (e: unknown) {
      sendSafeError(res, e);
    }
  });

  app.post('/api/question-bank/batch', requireAuth('teacher', 'administrator'), async (req, res) => {
    try {
      const body = req.body ?? {};
      const format = String(body.format ?? 'csv').toLowerCase();
      const payload = typeof body.payload === 'string' ? body.payload : '';
      if (payload) {
        const bytes = format === 'xlsx' ? Buffer.from(payload, 'base64').length : Buffer.byteLength(payload, 'utf8');
        const maxBytes = resolveQuestionImportMaxFileBytes(kernelContainer.db);
        if (bytes > maxBytes) {
          return res.status(400).json({
            success: false,
            code: 'BANK_IMPORT_TOO_LARGE',
            error: `文件不能超过 ${maxBytes / (1024 * 1024)}MB（可在站点设置中调整）`,
          });
        }
      }
      const result = await service.importBankItems(teacherActor(req), {
        items: Array.isArray(body.items) ? body.items : [],
        visibility: body.visibility === 'school' ? 'school' : 'private',
        skipInvalid: body.skipInvalid === true,
        payload: payload || undefined,
        format: format === 'xlsx' ? 'xlsx' : 'csv',
      });
      res.json(result);
    } catch (e: unknown) {
      // 逐行失败明细要回到前端，sendSafeError 只透传 code/error，这里单独补 failed。
      const err = e as { code?: string; failed?: unknown; message?: string };
      if (err.code === 'BANK_IMPORT_INVALID_ITEMS' && Array.isArray(err.failed)) {
        return res.status(400).json({ success: false, code: err.code, error: err.message, failed: err.failed });
      }
      sendSafeError(res, e);
    }
  });

  app.get('/api/question-bank/:id', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      res.json(service.getBankItem(req.params.id, teacherActor(req)));
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.delete('/api/question-bank/:id', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      service.deleteBankItem(req.params.id, teacherActor(req));
      res.json({ success: true });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  /* ───────────────────────── 教师：发布 / 关闭 / 发布成绩 ───────────────────────── */

  /** 某份试卷的全部发布记录（关闭 / 批改 / 统计的入口） */
  app.get('/api/assessments/:id/assignments', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      res.json({ items: service.listAssignments(req.params.id, teacherActor(req)) });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  /** 教师视角的作答详情（批改页数据源；始终含标准答案） */
  app.get('/api/assessment-attempts/:id/teacher-view', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      res.json(service.getAttemptForTeacher(req.params.id, teacherActor(req)));
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.post('/api/assessments/:id/publish', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      const body = req.body ?? {};
      const assignment = service.publish(req.params.id, teacherActor(req), {
        classId: body.classId,
        lessonId: body.lessonId ?? null,
        scheduleId: body.scheduleId ?? null,
        opensAt: body.opensAt ?? null,
        closesAt: body.closesAt ?? null,
        durationSec: body.durationSec ?? null,
        academicYear: body.academicYear ?? null,
        createdBy: teacherActor(req),
      });
      res.status(201).json(assignment);
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.post('/api/assessment-assignments/:id/close', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      res.json(service.closeAssignment(req.params.id, teacherActor(req)));
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.post('/api/assessment-assignments/:id/release', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      res.json(service.releaseScores(req.params.id, teacherActor(req)));
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.post('/api/assessment-assignments/:id/sync-gradebook', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      res.json(service.syncScoresToGradebook(req.params.id, teacherActor(req)));
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.get('/api/assessment-assignments/:id/progress', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      res.json(service.getProgressSummary(req.params.id, teacherActor(req)));
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  /* ───────────────────────── 教师：批改 / 统计 / 导出 ───────────────────────── */

  app.get('/api/assessment-assignments/:id/attempts', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      res.json({ items: service.listAttempts(req.params.id, teacherActor(req)) });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.get('/api/assessment-assignments/:id/stats', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      res.json(service.stats(req.params.id, teacherActor(req)));
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // Issue #184：逐题项分析（难度 p / 区分度 r），与 stats 同权限口径。
  app.get('/api/assessment-assignments/:id/item-analysis', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      res.json(service.itemAnalysis(req.params.id, teacherActor(req)));
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // Issue #184：项分析导出（csv / json / xlsx），CSV 补 BOM 让 Excel 识别 UTF-8。
  app.get(
    '/api/assessment-assignments/:id/item-analysis/export',
    requireAuth('teacher', 'administrator'),
    async (req, res) => {
      try {
        const format = String(req.query.format ?? 'csv').toLowerCase();
        if (format !== 'csv' && format !== 'json' && format !== 'xlsx') {
          return res.status(400).json({ error: 'format must be one of csv, json, xlsx' });
        }
        const exported = await service.exportItemAnalysis(req.params.id, teacherActor(req), format);
        res.setHeader('Content-Type', exported.contentType);
        res.setHeader('Content-Disposition', buildAttachmentDisposition(exported.filename));
        res.send(format === 'csv' ? `\uFEFF${exported.body}` : exported.body);
      } catch (e: any) {
        sendSafeError(res, e);
      }
    },
  );

  app.get('/api/assessment-assignments/:id/export', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      const format = String(req.query.format ?? 'csv').toLowerCase();
      if (format !== 'csv') {
        return res.status(400).json({ error: 'only format=csv is supported in this version' });
      }
      const { filename, csv } = service.exportCsv(req.params.id, teacherActor(req));
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', buildAttachmentDisposition(filename));
      // BOM：让 Excel 正确识别 UTF-8 中文
      res.send(`\uFEFF${csv}`);
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  /**
   * Issue #196：试卷导出 —— 插件题型的 `config` 与题型标记 `<pluginId>:<name>` 整份带走。
   *
   * 与上面 `/export`（成绩矩阵 CSV）不同：那个导的是作答结果，这个导的是**试卷本身**，
   * 目的就是“能在另一个环境重新变成一份试卷”。
   */
  app.get('/api/assessments/:id/paper/export', requireAuth('teacher', 'administrator'), async (req, res) => {
    try {
      const format = String(req.query.format ?? 'json').toLowerCase();
      if (format !== 'json' && format !== 'csv' && format !== 'xlsx') {
        return res.status(400).json({ error: 'format must be one of json, csv, xlsx' });
      }
      const exported = await service.exportPaper(req.params.id, teacherActor(req), format);
      res.setHeader('Content-Type', exported.contentType);
      res.setHeader('Content-Disposition', buildAttachmentDisposition(exported.filename));
      // CSV 补 BOM，让 Excel 正确识别 UTF-8 中文
      res.send(format === 'csv' ? `\uFEFF${exported.body}` : exported.body);
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  /**
   * Issue #196：试卷导入 —— 建一份新草稿。
   *
   * `payload` 可以是字符串（文件原文），也可以是已解析的 JSON 对象（前端直接转发）。
   * CSV 不携带试卷标题，需额外传 `title`。
   */
  app.post('/api/assessments/paper/import', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      const format = String(req.body?.format ?? 'json').toLowerCase();
      if (format !== 'json' && format !== 'csv') {
        return res
          .status(400)
          .json({ error: 'format must be json or csv（xlsx 导出供人读/表格编辑，导入请用 json/csv）' });
      }
      const rawPayload = req.body?.payload;
      const payload =
        typeof rawPayload === 'string'
          ? rawPayload
          : rawPayload && typeof rawPayload === 'object'
            ? JSON.stringify(rawPayload)
            : '';
      if (!payload.trim()) return res.status(400).json({ error: 'payload is required' });

      const result = service.importPaper(teacherActor(req), payload, format, {
        title: typeof req.body?.title === 'string' ? req.body.title : undefined,
      });
      res.status(201).json(result);
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.put('/api/assessment-attempts/:id/answers/:itemId/grade', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      const body = req.body ?? {};
      const result = service.manualGrade(req.params.id, teacherActor(req), req.params.itemId, {
        score: Number(body.score),
        feedback: body.feedback ?? null,
        gradedBy: teacherActor(req),
      });
      // Issue #187：教师采纳 AI 建议后落分 —— 仅在显式标记时记审计（建议分 vs 实际分）。
      if (body.acceptedAiSuggestion === true) {
        recordSecurityAudit('assessment.ai_grading_accepted', {
          actorId: teacherActor(req),
          attemptId: req.params.id,
          itemId: req.params.itemId,
          suggestedScore: typeof body.suggestedScore === 'number' ? body.suggestedScore : null,
          finalScore: Number(body.score),
        });
      }
      res.json(result);
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // Issue #187：AI 批改建议 —— 只生成建议（ai_suggestion_json），绝不改 score；
  // 教师确认走上面的 grade 端点。Provider 不可用/超时/非法输出返回 5xx，不阻塞人工批改。
  app.post(
    '/api/assessment-attempts/:id/answers/:itemId/ai-suggest',
    requireAuth('teacher', 'administrator'),
    async (req, res) => {
      try {
        const suggestion = await service.suggestAiGrade(req.params.id, teacherActor(req), req.params.itemId, {
          actorId: teacherActor(req),
        });
        res.json(suggestion);
      } catch (e: any) {
        sendSafeError(res, e);
      }
    },
  );

  app.post('/api/assessment-attempts/:id/regrade', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      res.json(service.regradeAttempt(req.params.id, teacherActor(req)));
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  /**
   * 匿名反查（仅管理员 + 必写审计）。
   *
   * 服务端不存 key → student 的反向映射，用候选人重算 HMAC 比对；
   * 这类操作必然要在审计里留痕，否则"匿名"就是一句空话。
   */
  app.post('/api/assessment-attempts/:id/reveal-identity', requireAuth('administrator'), (req, res) => {
    try {
      const session = (req as any).session;
      if (!isAdministrator(session)) return res.status(403).json({ error: 'Forbidden' });
      const revealed = service.revealAnonymousIdentity(req.params.id, teacherActor(req));
      recordSecurityAudit('assessment.anonymous_identity_revealed', {
        attemptId: revealed.attemptId,
        studentId: revealed.studentId,
        actorId: teacherActor(req),
      });
      res.json(revealed);
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  /* ───────────────────────── 学生：列表 / 作答 / 交卷 / 结果 ───────────────────────── */

  app.get('/api/me/assessments', requireAuth('student', 'teacher', 'administrator'), (req, res) => {
    try {
      const sid = studentActor(req);
      if (!sid) return res.status(403).json({ error: 'Forbidden' });
      const classIds = accessibleClassIds(kernelContainer.db as any, (req as any).session) ?? [];
      res.json({ items: service.listStudentAssignments(sid, classIds) });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.post('/api/assessment-assignments/:id/attempts', requireAuth('student'), (req, res) => {
    try {
      const sid = studentActor(req);
      if (!sid) return res.status(403).json({ error: 'Forbidden' });
      const asg = service.getAssignment(req.params.id);
      const decision = authorizeClass(kernelContainer.db as any, (req as any).session, asg.classId, 'member');
      if (rejectUnless(res, decision) || !decision.ok) return;
      const payload = service.startAttempt(asg.id, sid);
      res.status(201).json(payload);
      broadcastProgress(asg.id, sid);
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  /** 自动保存单题作答（防抖由前端负责）。 */
  app.put('/api/assessment-attempts/:id/answers/:itemId', requireAuth('student'), (req, res) => {
    try {
      const sid = studentActor(req);
      if (!sid) return res.status(403).json({ error: 'Forbidden' });
      const result = service.saveAnswer(req.params.id, sid, req.params.itemId, req.body?.answer ?? null);
      res.json(result);
      broadcastProgress(service.getAssignmentIdForAttempt(req.params.id), sid);
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.post('/api/assessment-attempts/:id/submit', requireAuth('student'), (req, res) => {
    try {
      const sid = studentActor(req);
      if (!sid) return res.status(403).json({ error: 'Forbidden' });
      const result = service.submitAttempt(req.params.id, sid);
      res.json(result);
      broadcastProgress(service.getAssignmentIdForAttempt(req.params.id), sid);
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.put('/api/assessment-attempts/:id/proctor', requireAuth('student'), (req, res) => {
    try {
      const sid = studentActor(req);
      if (!sid) return res.status(403).json({ error: 'Forbidden' });
      const event = req.body ?? {};
      const result = service.recordProctor(req.params.id, sid, event);
      res.json(result);
      broadcastProgress(service.getAssignmentIdForAttempt(req.params.id), sid);
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.get('/api/assessment-attempts/:id/result', requireAuth('student'), (req, res) => {
    try {
      const sid = studentActor(req);
      if (!sid) return res.status(403).json({ error: 'Forbidden' });
      res.json(service.getAttemptResult(req.params.id, sid));
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });
}
