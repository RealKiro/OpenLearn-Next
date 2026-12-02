import express from 'express';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { kernelContainer } from '../../packages/core/kernel/index.js';
import { verifyPassword, hashPassword as bcryptHashPassword } from '../../packages/core/db/index.js';
import { getCookieToken, getValidSession, getActorId, requireAuth, type Session } from '../middleware/auth.js';
import { requireScopedAuth } from '../middleware/data-scope.js';
import { validateMagicBytes, BLOCKED_EXTENSIONS } from './shared.js';
import { sendSafeError } from '../utils/error-handler.js';
import { getUploadsDir } from '../utils/paths.js';
import { extractFileAssetIdFromUrl, getFileStorageService } from '../services/file-storage/index.js';
import { resolveContentType } from '../../packages/core/assignment/file-preview-policy.js';
import { isPasswordChangeGateSkipped } from '../utils/password-gate.js';
import { isPublicStudentLookupEnabled, validatePublicStudentLookupName } from '../utils/site-settings.js';
import { randomId } from '../utils/id.js';
import { parsePagination } from '../utils/pagination.js';
import { CLASSROOM_EVENTS, publishClassroomEvent } from '../classroom-events.js';
import { emitClassroomEvent, getPresentStudentIds } from '../presence.js';
import type { ServerContext } from '../context.js';
import { RosterService } from '../services/roster-service.js';
import { nextProgressRevision } from '../services/progress-revision.js';
import { AcademicYearComparisonService } from '../services/academic-comparison-service.js';
import {
  type AccessSession,
  actorUserId,
  authorizeClass,
  authorizeLessonStaff,
  isAdministrator,
  isTeacher,
  redactAssignmentForStudent,
  rejectUnless,
  stripClassSecrets,
  teacherCanSeeStudent,
} from '../services/class-access.js';
import { createLogger } from '../../packages/core/observability/logger.js';
import { recordSecurityAudit } from '../../packages/core/observability/audit-log.js';
import { captureError } from '../../packages/core/observability/error-reporter.js';
import {
  classPasscodeMatches,
  openClassPasscode,
  sealClassPasscode,
} from '../../packages/core/db/class-passcode-crypto.js';

const rlog = createLogger('roster');

/**
 * 学生对象的写操作级联授权（P0 IDOR 修复）。
 *
 * - 管理员：不限；
 * - 教师：仅限 `teacherCanSeeStudent` 判定可见的学生（其本人班级的在册学生）；
 * - 其余角色：拒绝。
 *
 * 入参允许使用 student_number，统一解析为规范 id；无授权时返回 null，调用方回 403。
 */
function resolveWritableStudentId(session: AccessSession | null | undefined, rawId: string): string | null {
  const row = kernelContainer
    .getReadDb()
    .prepare('SELECT id FROM students WHERE id = ? OR student_number = ?')
    .get(rawId, rawId) as { id: string } | undefined;
  const studentId = row?.id || rawId;
  if (isAdministrator(session)) return studentId;
  if (isTeacher(session) && teacherCanSeeStudent(kernelContainer.getReadDb(), session, studentId)) return studentId;
  return null;
}

/**
 * 初始口令状态缓存（`GET /api/auth/seed-status`）。
 *
 * 只回答「种子账号是否仍在使用默认口令（口令 = 用户名）」，不回答口令是什么；
 * 口令一改 active 立即变 false，登录页提示随之消失，不会长期对外广播默认口令。
 * 判定要跑 bcrypt，匿名可无限次调用就成了 CPU 放大器，所以结果缓存 15 秒。
 */
const SEED_STATUS_TTL_MS = 15_000;
let seedStatusCache: { payload: { active: boolean; accounts: string[] }; expiresAt: number } | null = null;

/** 种子账号默认口令是否仍然生效（供登录页显示首次安装提示）。 */
export function readSeedDefaultStatus(): { active: boolean; accounts: string[] } {
  const now = Date.now();
  if (seedStatusCache && seedStatusCache.expiresAt > now) return seedStatusCache.payload;
  const accounts: string[] = [];
  try {
    const rows = kernelContainer.db
      .prepare('SELECT username, password_hash FROM users WHERE username IN (?, ?)')
      .all('admin', 'teacher') as { username: string; password_hash: string }[];
    for (const row of rows) {
      if (verifyPassword(row.username, row.password_hash).valid) accounts.push(row.username);
    }
  } catch {
    /* users 表还不存在等异常：当作没有默认口令，前端不显示提示 */
  }
  const payload = { active: accounts.length > 0, accounts };
  seedStatusCache = { payload, expiresAt: now + SEED_STATUS_TTL_MS };
  return payload;
}

/** 改密 / 重置口令后清空缓存，避免提示多留 15 秒。 */
export function invalidateSeedStatusCache(): void {
  seedStatusCache = null;
}

export function registerRosterRoutes(ctx: ServerContext) {
  const { app, io, loginLimiter } = ctx;
  const studentLookupLimiter: express.RequestHandler = ctx.studentLookupLimiter ?? ((_req, _res, next) => next());
  const rosterService = new RosterService(kernelContainer.db, kernelContainer.getReadDb());

  app.get('/api/classes', requireScopedAuth('self'), (req, res) => {
    try {
      const pg = parsePagination(req.query as any);
      const session = (req as any).session;
      let scope: { mode: 'all' | 'owner' | 'enrolled'; userId?: string } = { mode: 'all' };
      if (!isAdministrator(session)) {
        if (isTeacher(session)) scope = { mode: 'owner', userId: actorUserId(session) || '' };
        else scope = { mode: 'enrolled', userId: session?.studentId || session?.userId || '' };
      }
      const result = rosterService.listClasses(pg, scope);
      if (!isAdministrator(session) && !isTeacher(session)) {
        result.data = result.data.map((c: any) => {
          const stripped = stripClassSecrets(c) as any;
          const { owner_user_id: _owner, ...rest } = stripped;
          return rest;
        });
      }
      res.json(result);
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.get('/api/students', requireAuth('teacher', 'administrator', 'student'), (req, res) => {
    try {
      const pg = parsePagination(req.query as any);
      const session = (req as any).session;

      // 学生：花名册是教师/管理员的职责，但学生端需要「自己这一条」来在本地
      // 执行锁定状态（locked_lesson_id / lock_mode / lock_target，见
      // useStudentViewState）。此前该端点对学生一律 403 → 学生永远取不到自己
      // 那一行 → 教师锁了学生、学生端却不受约束。
      // 这里只返回自己一条，且字段子集不含邮箱与教师私有备注。
      if (session?.role === 'student') {
        const self = rosterService.getStudentSelf(String(session.studentId || session.userId || ''));
        const data = self ? [self] : [];
        return res.json({ data, total: data.length, page: 1, pageSize: data.length || 1 });
      }

      const scope = isAdministrator(session)
        ? ({ mode: 'all' } as const)
        : ({
            mode: 'owner',
            userId: actorUserId(session) || '',
            username: session?.username || '',
          } as const);
      res.json(rosterService.listStudents(pg, scope));
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.get('/api/classes/:id/students', requireScopedAuth('class-member'), (req, res) => {
    try {
      const decision = authorizeClass(kernelContainer.getReadDb(), (req as any).session, req.params.id, 'member');
      if (rejectUnless(res, decision) || !decision.ok) return;
      const rows = rosterService.getClassStudents(req.params.id) as any[];
      if (decision.level === 'student') {
        return res.json(
          rows.map((r) => ({
            id: r.id,
            student_number: r.student_number,
            name: r.name,
            avatar: r.avatar,
            joined_at: r.joined_at,
            created_at: r.created_at,
          })),
        );
      }
      res.json(rows);
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.post('/api/classes', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      const { name, description, lab_id } = req.body;
      const classId = rosterService.createClass(name, description, lab_id, actorUserId((req as any).session));
      res.json({ success: true, id: classId });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.put('/api/classes/:id', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      if (rejectUnless(res, authorizeClass(kernelContainer.db, (req as any).session, req.params.id, 'staff'))) return;
      const { name, description, class_passcode, class_passcode_expires_at, lab_id, owner_user_id } = req.body;
      if (owner_user_id !== undefined) {
        if (!isAdministrator((req as any).session)) {
          return res.status(403).json({ error: 'Forbidden' });
        }
        kernelContainer.db
          .prepare('UPDATE classes SET owner_user_id = ? WHERE id = ?')
          .run(owner_user_id, req.params.id);
      }
      // 门控必须是"任一可更新字段出现"，而不是 `if (name)`：
      // 只改 description / lab_id 的请求此前被整条丢弃（重构前的逐字段 if 已丢失）。
      // updateClass 内部只为显式传入的字段生成 SET，未传的字段保持原值。
      if (name !== undefined || description !== undefined || lab_id !== undefined) {
        rosterService.updateClass(req.params.id, name, description, lab_id);
      }
      if (class_passcode !== undefined) {
        const sealed = class_passcode === null ? null : sealClassPasscode(String(class_passcode));
        kernelContainer.db.prepare('UPDATE classes SET class_passcode = ? WHERE id = ?').run(sealed, req.params.id);
      }
      if (class_passcode_expires_at !== undefined) {
        kernelContainer.db
          .prepare('UPDATE classes SET class_passcode_expires_at = ? WHERE id = ?')
          .run(class_passcode_expires_at, req.params.id);
      }
      res.json({ success: true });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  /**
   * 班级临时口令：教师专属。P0-3 修复：此前任意登录可 GET 且带 UPDATE 副作用，
   * 学生枚举 classId 即可盗取口令冒充上课。现收紧为教师/管理员。
   */
  app.get('/api/classes/:id/passcode-setting', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      if (rejectUnless(res, authorizeClass(kernelContainer.getReadDb(), (req as any).session, req.params.id, 'staff')))
        return;
      const row = kernelContainer
        .getReadDb()
        .prepare('SELECT class_passcode, class_passcode_expires_at FROM classes WHERE id = ?')
        .get(req.params.id) as
        { class_passcode?: string | null; class_passcode_expires_at?: number | null } | undefined;
      res.json({
        class_passcode: openClassPasscode(row?.class_passcode ?? null),
        class_passcode_expires_at: row?.class_passcode_expires_at ?? null,
      });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.get('/api/classes/:id/passcode', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      if (rejectUnless(res, authorizeClass(kernelContainer.db, (req as any).session, req.params.id, 'staff'))) return;
      res.json(rosterService.getClassPasscode(req.params.id));
    } catch (e: any) {
      if (e.message === 'Class not found') {
        return res.status(404).json({ error: 'Class not found' });
      }
      sendSafeError(res, e);
    }
  });

  app.delete('/api/classes/:id', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      if (rejectUnless(res, authorizeClass(kernelContainer.db, (req as any).session, req.params.id, 'staff'))) return;
      rosterService.deleteClassCascade(req.params.id);
      res.json({ success: true });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // --- AUTHENTICATION & TEACHER USER ACCOUNTS APIS ---
  // getCookieToken is now defined earlier to be used by whiteboard endpoints

  app.get('/api/db-status', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      const startTime = performance.now();
      const result = kernelContainer.db.prepare('SELECT 1 as alive').get() as any;
      if (result && result.alive === 1) {
        // Query SQLite inner structure variables
        const pageSizeObj = kernelContainer.db.prepare('PRAGMA page_size').get() as any;
        const pageCountObj = kernelContainer.db.prepare('PRAGMA page_count').get() as any;
        const journalModeObj = kernelContainer.db.prepare('PRAGMA journal_mode').get() as any;
        const autoVacuumObj = kernelContainer.db.prepare('PRAGMA auto_vacuum').get() as any;
        const integrityObj = kernelContainer.db.prepare('PRAGMA integrity_check').get() as any;
        const freelistCountObj = kernelContainer.db.prepare('PRAGMA freelist_count').get() as any;

        const pageSize = pageSizeObj ? (pageSizeObj.page_size ?? pageSizeObj['page_size'] ?? 4096) : 4096;
        const pageCount = pageCountObj ? (pageCountObj.page_count ?? pageCountObj['page_count'] ?? 0) : 0;
        const journalMode = journalModeObj
          ? (journalModeObj.journal_mode ?? journalModeObj['journal_mode'] ?? 'N/A')
          : 'N/A';
        const autoVacuum = autoVacuumObj ? (autoVacuumObj.auto_vacuum ?? autoVacuumObj['auto_vacuum'] ?? 0) : 0;
        const integrity = integrityObj
          ? (integrityObj.integrity_check ?? integrityObj['integrity_check'] ?? 'ok')
          : 'ok';
        const freelistCount = freelistCountObj
          ? (freelistCountObj.freelist_count ?? freelistCountObj['freelist_count'] ?? 0)
          : 0;

        const diskUsageBytes = pageSize * pageCount;
        const sizeMb = parseFloat((diskUsageBytes / (1024 * 1024)).toFixed(3));

        // Friendly bytes converter
        const formatBytes = (bytes: number) => {
          if (bytes === 0) return '0 Bytes';
          const k = 1024;
          const sizes = ['Bytes', 'KB', 'MB', 'GB'];
          const i = Math.floor(Math.log(bytes) / Math.log(k));
          return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
        };
        const diskUsageFriendly = formatBytes(diskUsageBytes);

        // Fetch tables listed in sqlite_master catalogs
        const tables = kernelContainer.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as any[];
        const coreTables = tables.filter((t: any) => !t.name.startsWith('sqlite_') && t.name !== 'sqlite_sequence');
        const systemTablesCount = tables.length - coreTables.length;

        const tableDetails = coreTables.map((t: any) => {
          try {
            const countObj = kernelContainer.db.prepare(`SELECT count(*) as cnt FROM ${t.name}`).get() as any;
            return { name: t.name, rows: countObj ? (countObj.cnt ?? countObj.count ?? 0) : 0 };
          } catch (err) {
            return { name: t.name, rows: -1 };
          }
        });

        const totalRows = tableDetails.reduce((sum, item) => sum + (item.rows > 0 ? item.rows : 0), 0);
        const latencyMs = parseFloat((performance.now() - startTime).toFixed(3));

        return res.json({
          status: 'connected',
          type: 'sqlite',
          timestamp: Date.now(),
          pageSize,
          pageCount,
          diskUsageBytes,
          diskUsageFriendly,
          sizeMb,
          tableCount: coreTables.length,
          systemTableCount: systemTablesCount,
          journalMode,
          autoVacuum,
          integrity,
          freelistCount,
          tables: tableDetails,
          totalRows,
          latencyMs,
        });
      }
      return res.status(500).json({ status: 'disconnected', error: 'Unexpected response from SQLite' });
    } catch (e: any) {
      captureError({
        source: 'http',
        message: e?.message || 'Database connection error',
        name: e?.name || 'DatabaseError',
        stack: e?.stack,
        status: 500,
        path: req.path,
        method: req.method,
      });
      const exposed = process.env.NODE_ENV === 'production' ? 'Database connection error' : e.message;
      return res.status(500).json({ status: 'disconnected', error: exposed });
    }
  });

  type TourStatus = 'pending' | 'completed' | 'skipped';

  const normalizeTourStatus = (raw: unknown): TourStatus => {
    return raw === 'completed' || raw === 'skipped' ? raw : 'pending';
  };

  const enrichSessionTourStatus = <T extends { role?: string; userId?: string; tourStatus?: TourStatus }>(
    session: T,
  ): T => {
    if (session.role !== 'teacher' || !session.userId) return session;
    try {
      const row = kernelContainer.db.prepare('SELECT tour_status FROM users WHERE id = ?').get(session.userId) as
        { tour_status?: string | null } | undefined;
      return {
        ...session,
        tourStatus: normalizeTourStatus(row?.tour_status),
      };
    } catch {
      return session;
    }
  };

  app.get('/api/auth/session', (req, res) => {
    try {
      const token = getCookieToken(req);
      if (!token) {
        return res.json({ session: null });
      }
      // SEC-AUTH-03: 使用 getValidSession 自动检查过期
      const rawSession = getValidSession(token);
      if (!rawSession) {
        return res.json({ session: null });
      }
      const session = enrichSessionTourStatus(rawSession);
      res.json({ session, ...(session as any) });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.get('/api/auth/me', (req, res) => {
    try {
      const token = getCookieToken(req);
      if (!token) return res.json({ session: null, role: null });
      const rawSession = getValidSession(token);
      if (!rawSession) return res.json({ session: null, role: null });
      const session = enrichSessionTourStatus(rawSession);
      res.json({ session, ...(session as any) });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  /**
   * PUT /api/auth/onboarding — 持久化当前登录教师/管理员的新手向导完成/跳过状态（按账号隔离）。
   */
  app.put('/api/auth/onboarding', requireScopedAuth('self'), (req, res) => {
    try {
      const session = (req as any).session as Session | undefined;
      const status = req.body?.status;
      if (status !== 'completed' && status !== 'skipped') {
        return res.status(400).json({ error: 'Invalid onboarding status. Expected "completed" or "skipped".' });
      }
      const userId = session?.userId;
      if (!session || session.role !== 'teacher' || !userId) {
        return res.status(403).json({ error: 'Onboarding tour status is only tracked for staff accounts' });
      }
      const result = kernelContainer.db.prepare('UPDATE users SET tour_status = ? WHERE id = ?').run(status, userId);
      if (result.changes === 0) {
        return res.status(404).json({ error: 'User account not found' });
      }
      const token = getCookieToken(req);
      if (token) {
        try {
          const updatedSession = { ...session, tourStatus: status };
          kernelContainer.db
            .prepare('UPDATE client_sessions SET session_data = ? WHERE id = ?')
            .run(JSON.stringify(updatedSession), token);
        } catch (syncErr) {
          rlog.warn({ err: syncErr }, '[Auth] Failed to sync tourStatus in client_sessions');
        }
      }
      return res.json({ success: true, tourStatus: status });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    try {
      const token = getCookieToken(req);
      if (token) {
        kernelContainer.db.prepare('DELETE FROM client_sessions WHERE id = ?').run(token);
      }
      const isSecure =
        req.secure ||
        req.headers['x-forwarded-proto'] === 'https' ||
        (process.env.NODE_ENV === 'production' && process.env.ENABLE_HTTPS === 'true');
      const secureFlag = isSecure ? '; Secure' : '';
      res.setHeader('Set-Cookie', `edu_os_token=; Path=/; HttpOnly; Max-Age=0; SameSite=Lax${secureFlag}`);
      try {
        const settingRow = kernelContainer.db
          .prepare('SELECT logout_clear_site_data FROM site_settings WHERE id = ?')
          .get('global') as { logout_clear_site_data?: number } | undefined;
        if (settingRow?.logout_clear_site_data) {
          res.setHeader('Clear-Site-Data', '"cookies", "storage", "cache"');
        }
      } catch {
        // Ignore if minimal unit test DB lacks site_settings
      }
      res.json({ success: true });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // SEC-AUTH-05: 学生自助密码修改
  app.post('/api/auth/change-password', (req, res) => {
    try {
      const token = getCookieToken(req);
      if (!token) {
        return res.status(401).json({ error: 'Not authenticated' });
      }
      const session = getValidSession(token);
      if (!session) {
        return res.status(401).json({ error: 'Session expired' });
      }
      const { oldPassword, newPassword } = req.body;
      if (!oldPassword || !newPassword) {
        return res.status(400).json({ error: 'Both old and new passwords are required' });
      }
      // 密码强度验证
      if (newPassword.length < 8) {
        return res.status(400).json({ error: 'Password must be at least 8 characters long' });
      }
      if (!/[a-zA-Z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
        return res.status(400).json({ error: 'Password must contain both letters and numbers' });
      }

      if (session.role === 'teacher' || session.role === 'administrator') {
        const userObj = kernelContainer.db.prepare('SELECT * FROM users WHERE id = ?').get(session.userId) as any;
        if (!userObj) {
          return res.status(404).json({ error: 'User not found' });
        }
        const { valid } = verifyPassword(oldPassword, userObj.password_hash);
        if (!valid) {
          return res.status(401).json({ error: 'Incorrect old password' });
        }
        if (newPassword === userObj.username) {
          return res.status(400).json({ error: 'New password must be different from the username' });
        }
        kernelContainer.db
          .prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?')
          .run(bcryptHashPassword(newPassword), session.userId);
        // 种子账号的默认口令已退役，登录页的首次安装提示应立刻消失
        invalidateSeedStatusCache();
        // 使该用户所有其他 session 失效（使用 json_extract 精确匹配 userId，避免 LIKE '%id%' 误伤 prefix 相同的其他用户）
        kernelContainer.db
          .prepare(
            "DELETE FROM client_sessions WHERE id != ? AND json_valid(session_data) = 1 AND json_extract(session_data, '$.userId') = ?",
          )
          .run(token, session.userId);
        // SEC-AUTH-06: 改密成功后清除当前会话的默认密码标记（其余会话已被删除）
        try {
          const updatedSession = { ...session, mustChangePassword: false };
          kernelContainer.db
            .prepare('UPDATE client_sessions SET session_data = ? WHERE id = ?')
            .run(JSON.stringify(updatedSession), token);
        } catch (clearErr) {
          rlog.warn({ err: clearErr }, '[Auth] Failed to clear mustChangePassword flag');
        }
        return res.json({ success: true, message: 'Password changed. All other devices have been logged out.' });
      }

      if (session.role === 'student') {
        const studentObj = kernelContainer.db
          .prepare('SELECT * FROM students WHERE id = ?')
          .get(session.studentId) as any;
        if (!studentObj) {
          return res.status(404).json({ error: 'Student not found' });
        }
        const storedPwd = studentObj.password || '';
        let matches = false;
        if (storedPwd.startsWith('$2')) {
          matches = bcrypt.compareSync(oldPassword, storedPwd);
        } else if (/^[a-f0-9]{64}$/.test(storedPwd)) {
          matches = crypto.createHash('sha256').update(oldPassword).digest('hex') === storedPwd;
        } else {
          matches = storedPwd === oldPassword;
        }
        if (!matches) {
          return res.status(401).json({ error: 'Incorrect old password' });
        }
        kernelContainer.db
          .prepare('UPDATE students SET password = ? WHERE id = ?')
          .run(bcryptHashPassword(newPassword), session.studentId);
        // 使该学生所有其他 session 失效（使用 json_extract 精确匹配 studentId，避免 LIKE '%id%' 误伤其他学生）
        kernelContainer.db
          .prepare(
            "DELETE FROM client_sessions WHERE id != ? AND json_valid(session_data) = 1 AND json_extract(session_data, '$.studentId') = ?",
          )
          .run(token, session.studentId);
        // SEC-AUTH-06 / Issue #94: 改密成功后清除当前会话的默认密码标记与提示标记（其余会话已被删除）
        try {
          const updatedSession = { ...session, mustChangePassword: false, usedDefaultPassword: false };
          kernelContainer.db
            .prepare('UPDATE client_sessions SET session_data = ? WHERE id = ?')
            .run(JSON.stringify(updatedSession), token);
        } catch (clearErr) {
          rlog.warn({ err: clearErr }, '[Auth] Failed to clear mustChangePassword flag');
        }
        return res.json({ success: true, message: 'Password changed. All other devices have been logged out.' });
      }

      res.status(400).json({ error: 'Unsupported role' });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // P7 Step2: 自服务个人资料更新（仅显示名称 name，限定当前登录用户自身，禁止改角色/密码/账号）
  app.post('/api/auth/profile', (req, res) => {
    try {
      const token = getCookieToken(req);
      if (!token) return res.status(401).json({ error: 'Not authenticated' });
      const session = getValidSession(token);
      if (!session) return res.status(401).json({ error: 'Session expired' });

      const rawName = (req.body && req.body.name) || '';
      const name = typeof rawName === 'string' ? rawName.trim() : '';
      if (!name) return res.status(400).json({ error: 'Display name is required' });
      if (name.length > 50) return res.status(400).json({ error: 'Display name too long (max 50)' });

      if (session.role === 'student') {
        if (!session.studentId) return res.status(400).json({ error: 'Invalid student session' });
        kernelContainer.db.prepare('UPDATE students SET name = ? WHERE id = ?').run(name, session.studentId);
      } else {
        // teacher 与 administrator(subRole) 均落在 users 表，按 session.userId 更新自身
        if (!session.userId) return res.status(400).json({ error: 'Invalid user session' });
        kernelContainer.db.prepare('UPDATE users SET name = ? WHERE id = ?').run(name, session.userId);
      }

      // 同步当前 session_data 的 name，避免同源其他请求读到旧值
      try {
        const row = kernelContainer.db
          .prepare('SELECT session_data FROM client_sessions WHERE id = ?')
          .get(token) as any;
        if (row && row.session_data) {
          const data = JSON.parse(row.session_data);
          data.name = name;
          kernelContainer.db
            .prepare('UPDATE client_sessions SET session_data = ? WHERE id = ?')
            .run(JSON.stringify(data), token);
        }
      } catch {
        /* session_data 同步非关键路径 */
      }

      res.json({ success: true, name });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  async function cleanupOldAvatar(oldAvatar: string | null): Promise<void> {
    if (!oldAvatar) return;
    const oldAssetId = extractFileAssetIdFromUrl(oldAvatar);
    if (oldAssetId) {
      await getFileStorageService()
        .purgeAsset(oldAssetId)
        .catch(() => {});
      return;
    }
    if (oldAvatar.startsWith('/uploads/avatars/')) {
      const aliased = getFileStorageService().getAssetByAlias(oldAvatar);
      if (aliased) {
        await getFileStorageService()
          .purgeAsset(aliased.id)
          .catch(() => {});
      }
      try {
        fs.unlinkSync(path.join(getUploadsDir(), oldAvatar.replace(/^\/uploads\//, '')));
      } catch {
        /* ignore */
      }
    }
  }

  // P7/Profile: 个人头像上传（统一走 FileStorageService，accessScope = 'public'）
  app.post('/api/auth/avatar', async (req, res) => {
    try {
      const token = getCookieToken(req);
      if (!token) return res.status(401).json({ error: 'Not authenticated' });
      const session = getValidSession(token);
      if (!session) return res.status(401).json({ error: 'Session expired' });

      const { filename, base64Data } = req.body || {};
      if (!filename || !base64Data) {
        return res.status(400).json({ error: 'Filename and base64Data are required' });
      }

      const ext = path.extname(filename).toLowerCase();
      const ALLOWED_IMG = ['.jpg', '.jpeg', '.png', '.gif', '.webp'];
      if (BLOCKED_EXTENSIONS.includes(ext) || !ALLOWED_IMG.includes(ext)) {
        return res.status(400).json({ error: 'Only image files (jpg / png / gif / webp) are allowed' });
      }

      const base64Content = String(base64Data).replace(/^data:[^;]+;base64,/, '');
      const fileBuffer = Buffer.from(base64Content, 'base64');
      if (fileBuffer.length > 2 * 1024 * 1024) {
        return res.status(400).json({ error: 'Avatar image must be smaller than 2MB' });
      }
      if (!validateMagicBytes(fileBuffer, filename)) {
        return res.status(400).json({ error: 'File content does not match the declared image type' });
      }

      const authorId = session.role === 'student' ? session.studentId : session.userId;
      const stored = await getFileStorageService().store({
        buffer: fileBuffer,
        originalName: filename,
        mime: resolveContentType(filename),
        context: {
          purpose: 'avatar',
          accessScope: 'public',
          authorId,
        },
      });
      const avatarUrl = stored.fileUrl;

      // 读取并删除旧头像文件（避免孤儿文件）
      let oldAvatar: string | null = null;
      if (session.role === 'student') {
        const row = kernelContainer.db
          .prepare('SELECT avatar FROM students WHERE id = ?')
          .get(session.studentId) as any;
        oldAvatar = row?.avatar ?? null;
        kernelContainer.db.prepare('UPDATE students SET avatar = ? WHERE id = ?').run(avatarUrl, session.studentId);
      } else {
        const row = kernelContainer.db.prepare('SELECT avatar FROM users WHERE id = ?').get(session.userId) as any;
        oldAvatar = row?.avatar ?? null;
        kernelContainer.db.prepare('UPDATE users SET avatar = ? WHERE id = ?').run(avatarUrl, session.userId);
      }
      await cleanupOldAvatar(oldAvatar);

      // 同步当前 session_data.avatar
      try {
        const row = kernelContainer.db
          .prepare('SELECT session_data FROM client_sessions WHERE id = ?')
          .get(token) as any;
        if (row && row.session_data) {
          const data = JSON.parse(row.session_data);
          data.avatar = avatarUrl;
          kernelContainer.db
            .prepare('UPDATE client_sessions SET session_data = ? WHERE id = ?')
            .run(JSON.stringify(data), token);
        }
      } catch {
        /* session_data 同步非关键路径 */
      }

      res.json({ success: true, avatar: avatarUrl });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // P7/Profile: 移除个人头像
  app.delete('/api/auth/avatar', async (req, res) => {
    try {
      const token = getCookieToken(req);
      if (!token) return res.status(401).json({ error: 'Not authenticated' });
      const session = getValidSession(token);
      if (!session) return res.status(401).json({ error: 'Session expired' });

      let oldAvatar: string | null = null;
      if (session.role === 'student') {
        const row = kernelContainer.db
          .prepare('SELECT avatar FROM students WHERE id = ?')
          .get(session.studentId) as any;
        oldAvatar = row?.avatar ?? null;
        kernelContainer.db.prepare('UPDATE students SET avatar = NULL WHERE id = ?').run(session.studentId);
      } else {
        const row = kernelContainer.db.prepare('SELECT avatar FROM users WHERE id = ?').get(session.userId) as any;
        oldAvatar = row?.avatar ?? null;
        kernelContainer.db.prepare('UPDATE users SET avatar = NULL WHERE id = ?').run(session.userId);
      }
      await cleanupOldAvatar(oldAvatar);

      try {
        const row = kernelContainer.db
          .prepare('SELECT session_data FROM client_sessions WHERE id = ?')
          .get(token) as any;
        if (row && row.session_data) {
          const data = JSON.parse(row.session_data);
          data.avatar = null;
          kernelContainer.db
            .prepare('UPDATE client_sessions SET session_data = ? WHERE id = ?')
            .run(JSON.stringify(data), token);
        }
      } catch {
        /* session_data 同步非关键路径 */
      }

      res.json({ success: true });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // ── 初始口令状态（公开只读）──
  app.get('/api/auth/seed-status', (_req, res) => {
    try {
      res.json(readSeedDefaultStatus());
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // ── 登录页学生端：公开班级列表（仅返回 id 与 name，受站点开关控制）──
  app.get('/api/auth/public-classes', (_req, res) => {
    try {
      if (!isPublicStudentLookupEnabled(kernelContainer.db)) {
        return res.status(403).json({
          error: '系统管理员已关闭登录页学号自助查询 / Public student lookup is disabled by administrator',
        });
      }
      res.json({ items: rosterService.listPublicClasses() });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // ── 登录页学生端：公开学号自助查询（Issue #538）──
  app.get('/api/auth/student-lookup', studentLookupLimiter, (req, res) => {
    try {
      if (!isPublicStudentLookupEnabled(kernelContainer.db)) {
        return res.status(403).json({
          error: '系统管理员已关闭登录页学号自助查询 / Public student lookup is disabled by administrator',
        });
      }
      const nameCheck = validatePublicStudentLookupName(req.query.name);
      if (!nameCheck.ok) {
        return res.status(400).json({ error: nameCheck.error });
      }
      const classId = typeof req.query.classId === 'string' ? req.query.classId.trim() : '';
      const result = rosterService.lookupPublicStudents({
        name: nameCheck.name,
        ...(classId ? { classId } : {}),
        limit: 10,
      });
      recordSecurityAudit('auth.student_lookup', {
        requestId: (req as { requestId?: string }).requestId,
        hasClassFilter: Boolean(classId),
        resultCount: result.items.length,
        truncated: result.truncated,
      });
      res.json(result);
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.post('/api/auth/login', loginLimiter, (req, res) => {
    try {
      const { entrance, username, password, studentId } = req.body;
      let sessionData: any = null;
      const auditLoginFailure = (reason: string, account: unknown) => {
        recordSecurityAudit('auth.login_failed', {
          requestId: (req as { requestId?: string }).requestId,
          reason,
          entrance: typeof entrance === 'string' ? entrance : 'unknown',
          account: typeof account === 'string' ? account.slice(0, 64) : '',
        });
      };
      // 教师与学生的凭证失败对客户端使用同一句文案，避免用不同错误区分账号是否存在。
      // 具体原因只进审计（user_not_found / bad_password / student_not_found / bad_credentials）。
      const genericLoginFailure = 'Incorrect username or password';

      if (entrance === 'teacher') {
        if (!username || !password) {
          return res.status(400).json({ error: 'Username and password are required' });
        }
        const userObj = kernelContainer.db.prepare('SELECT * FROM users WHERE username = ?').get(username) as any;
        if (!userObj) {
          auditLoginFailure('user_not_found', username);
          return res.status(401).json({ error: genericLoginFailure });
        }
        if (userObj.status === 'disabled') {
          auditLoginFailure('account_disabled', username);
          return res.status(403).json({ error: 'Your account has been disabled. Please contact the administrator.' });
        }
        // SEC-AUTH-02: bcrypt 验证 + 旧 SHA-256 自动升级
        const { valid, needsUpgrade } = verifyPassword(password, userObj.password_hash);
        if (!valid) {
          auditLoginFailure('bad_password', username);
          return res.status(401).json({ error: genericLoginFailure });
        }
        // 自助注册待审核：只有输对密码的人才能看到这条状态（不向猜账号者泄露 pending 存在）
        if (userObj.status === 'pending') {
          auditLoginFailure('registration_pending', username);
          return res.status(403).json({
            code: 'ACCOUNT_PENDING_APPROVAL',
            error: '注册申请审核中，请等待管理员审核 / Your registration is pending administrator approval',
          });
        }
        if (needsUpgrade) {
          const newHash = bcryptHashPassword(password);
          kernelContainer.db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newHash, userObj.id);
          rlog.info(`[Auth] Auto-upgraded password hash for user ${userObj.username}`);
        }
        // SEC-AUTH-06: 种子默认密码（admin/admin、teacher/teacher，特征为密码=用户名）
        // 登录成功即打标：前端强制改密 + 服务端 enforcePasswordChanged 拦截写操作（测试环境下豁免）
        // 只认 PLAYWRIGHT_TEST，不认 NODE_ENV==='test'：
        // vitest 单元测试也跑在 NODE_ENV=test 下，若一并豁免，
        // 为 E2E 准备的让步会泄漏进单元测试，打掉 force-password-change.test.ts
        // 对 SEC-AUTH-06 的守护（实测 6 条断言由该耦合失效）。
        const isE2e = !!process.env.PLAYWRIGHT_TEST;
        // Issue #197：本地开仑放开关（生产环境严格忽略，见 server/utils/password-gate.ts）。
        // 开关只影响“是否给会话打标”，不改密码校验、不改任何权限判断。
        const gateSkipped = !isE2e && isPasswordChangeGateSkipped();
        if (gateSkipped && Number(userObj.must_change_password) === 1) {
          rlog.warn(
            `[SECURITY] ${userObj.username} 仍在使用默认口令，但已配置开发豁免开关（非生产环境），本次不强制改密`,
          );
        }
        const mustChangePassword =
          !isE2e && !gateSkipped && (Number(userObj.must_change_password) === 1 || password === userObj.username);
        if (mustChangePassword) {
          rlog.warn(`[SECURITY] User ${userObj.username} logged in with default password; forcing change`);
        }
        sessionData = {
          role: 'teacher',
          userId: userObj.id,
          username: userObj.username,
          subRole: userObj.role,
          name: userObj.name,
          avatar: userObj.avatar ?? null,
          tourStatus: normalizeTourStatus(userObj.tour_status),
          ...(mustChangePassword ? { mustChangePassword: true } : {}),
        };
      } else if (entrance === 'student') {
        if (!studentId) {
          return res.status(400).json({ error: 'Student ID is required' });
        }
        const studentObj = kernelContainer.db
          .prepare('SELECT * FROM students WHERE student_number = ? OR id = ?')
          .get(studentId, studentId) as any;
        if (!studentObj) {
          auditLoginFailure('student_not_found', studentId);
          return res.status(401).json({ error: genericLoginFailure });
        }

        const providedPassword = (password || '').trim();
        if (!providedPassword) {
          return res.status(400).json({ error: 'Password or Class Passcode is required' });
        }

        // SEC-AUTH-01: bcrypt 验证。旧 SHA-256（64 位 hex）仍可登录一次并升级。
        // 其余非 bcrypt 库存值视为明文：不做相等比较，也不改写成新哈希（否则唯一副本被覆盖且无法重置）。
        let matchesOwnPassword = false;
        let rejectedPlaintextPassword = false;
        const storedPwd = studentObj.password || '';

        if (storedPwd.startsWith('$2')) {
          matchesOwnPassword = bcrypt.compareSync(providedPassword, storedPwd);
        } else if (/^[a-f0-9]{64}$/.test(storedPwd)) {
          const sha256Hash = crypto.createHash('sha256').update(providedPassword).digest('hex');
          if (sha256Hash === storedPwd) {
            matchesOwnPassword = true;
            kernelContainer.db
              .prepare('UPDATE students SET password = ? WHERE id = ?')
              .run(bcryptHashPassword(providedPassword), studentObj.id);
            rlog.info(`[Auth] Auto-upgraded password hash for student ${studentObj.student_number || studentObj.id}`);
          }
        } else if (storedPwd) {
          rejectedPlaintextPassword = true;
        }

        // 2. Check temporary class passcodes for classes the student is enrolled in
        let matchesClassPasscode = false;
        let isPasscodeExpired = false;
        if (!matchesOwnPassword) {
          try {
            const now = Date.now();
            const enrolledClasses = kernelContainer.db
              .prepare(
                `
              SELECT c.id, c.name, c.class_passcode, c.class_passcode_expires_at
              FROM classes c
              INNER JOIN class_students cs ON c.id = cs.class_id
              WHERE cs.student_id = ?
            `,
              )
              .all(studentObj.id) as any[];

            for (const cls of enrolledClasses) {
              if (classPasscodeMatches(cls.class_passcode, providedPassword)) {
                // 检查有效期
                if (cls.class_passcode_expires_at && now > cls.class_passcode_expires_at) {
                  isPasscodeExpired = true;
                } else {
                  matchesClassPasscode = true;
                  break;
                }
              }
            }
          } catch (dbErr) {
            rlog.error({ err: dbErr }, 'Failed to query active class passcodes');
          }
        }

        if (!matchesOwnPassword && !matchesClassPasscode) {
          if (isPasscodeExpired) {
            auditLoginFailure('passcode_expired', studentId);
            return res.status(401).json({
              error: '班级上课临时密码已过期，请向教师索取最新口令或使用学生个人密码登录。',
              code: 'CLASS_PASSCODE_EXPIRED',
            });
          }
          auditLoginFailure(rejectedPlaintextPassword ? 'plaintext_password_rejected' : 'bad_credentials', studentId);
          return res.status(401).json({ error: genericLoginFailure });
        }

        // Issue #94（SEC-AUTH-06b 策略调整）：学生仍以初始默认口令 123456 完成个人密码登录
        // **不再强制改密** —— 不打 mustChangePassword 标记、不拦截任何请求，
        // 仅在会话携带 usedDefaultPassword 提示标记，由前端展示可关闭的非阻塞横幅
        //（班级口令登录不携带提示：该路径与个人密码无关）。
        // 教师/管理员种子账号的强制改密（上方 teacher 分支）保持不变。
        const studentUsedDefaultPassword = matchesOwnPassword && providedPassword === '123456';
        if (studentUsedDefaultPassword) {
          rlog.info(
            `[Auth] Student ${studentObj.student_number || studentObj.id} logged in with default password (hint only)`,
          );
        }
        sessionData = {
          role: 'student',
          userId: studentObj.id,
          studentId: studentObj.id,
          name: studentObj.name,
          email: studentObj.email,
          avatar: studentObj.avatar ?? null,
          ...(studentUsedDefaultPassword ? { usedDefaultPassword: true } : {}),
        };
      }

      if (sessionData) {
        const sessionToken = 'token_' + crypto.randomBytes(16).toString('hex');
        // SEC-AUTH-03: session 添加 expires_at（24小时空闲 + 7天绝对）
        const now = Date.now();
        const expiresAt = now + 7 * 24 * 60 * 60 * 1000; // 7 天绝对过期
        kernelContainer.db
          .prepare('INSERT INTO client_sessions (id, session_data, updated_at, expires_at) VALUES (?, ?, ?, ?)')
          .run(sessionToken, JSON.stringify(sessionData), now, expiresAt);

        // SEC-COOKIE: 根据环境与协议自适应设置 Secure 标志，对齐 7 天绝对过期时间
        const isSecure =
          req.secure ||
          req.headers['x-forwarded-proto'] === 'https' ||
          (process.env.NODE_ENV === 'production' && process.env.ENABLE_HTTPS === 'true');
        const secureFlag = isSecure ? '; Secure' : '';
        const maxAgeSeconds = 7 * 24 * 60 * 60; // 7 天（604800 秒），与 DB client_sessions.expires_at 精确对齐
        res.setHeader(
          'Set-Cookie',
          `edu_os_token=${sessionToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secureFlag}`,
        );
        return res.json({
          success: true,
          session: sessionData,
        });
      }
      res.status(400).json({ error: 'Unsupported entry type' });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // --- STUDENT READ NOTIFICATIONS APIS ---
  app.get('/api/students/:id/read_notifications', requireScopedAuth('self'), (req, res) => {
    try {
      const session = (req as any).session;
      const currentUserId = session?.userId || session?.studentId;
      const studentRow = kernelContainer
        .getReadDb()
        .prepare('SELECT id, student_number FROM students WHERE id = ? OR student_number = ?')
        .get(req.params.id, req.params.id) as any;
      const studentId = studentRow ? studentRow.id : req.params.id;

      const isSelf = studentRow
        ? currentUserId === studentRow.id || (studentRow.student_number && currentUserId === studentRow.student_number)
        : currentUserId === req.params.id;
      const isStaff =
        isAdministrator(session) ||
        (isTeacher(session) && teacherCanSeeStudent(kernelContainer.getReadDb(), session, studentId));

      if (!isSelf && !isStaff) {
        return res.status(403).json({ error: 'Forbidden: Cannot access another student notifications' });
      }

      const rows = kernelContainer
        .getReadDb()
        .prepare('SELECT notification_id FROM student_read_notifications WHERE student_id = ?')
        .all(studentId) as any[];
      res.json(rows.map((r) => r.notification_id));
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.post('/api/students/:id/read_notifications', requireScopedAuth('self'), async (req, res) => {
    try {
      const session = (req as any).session;
      const currentUserId = session?.userId || session?.studentId;
      const studentRow = kernelContainer.db
        .prepare('SELECT id, student_number FROM students WHERE id = ? OR student_number = ?')
        .get(req.params.id, req.params.id) as any;
      const studentId = studentRow ? studentRow.id : req.params.id;

      const isSelf = studentRow
        ? currentUserId === studentRow.id || (studentRow.student_number && currentUserId === studentRow.student_number)
        : currentUserId === req.params.id;
      const isStaff =
        isAdministrator(session) ||
        (isTeacher(session) && teacherCanSeeStudent(kernelContainer.db, session, studentId));

      if (!isSelf && !isStaff) {
        return res.status(403).json({ error: 'Forbidden: Cannot update another student notifications' });
      }

      const { notificationId } = req.body;
      if (!notificationId) {
        return res.status(400).json({ error: 'notificationId is required' });
      }
      kernelContainer.db
        .prepare('INSERT OR IGNORE INTO student_read_notifications (student_id, notification_id) VALUES (?, ?)')
        .run(studentId, notificationId);

      await publishClassroomEvent(
        CLASSROOM_EVENTS.STUDENT_NOTIFICATION_ACKNOWLEDGED,
        {
          studentId,
          notificationId,
        },
        { correlationId: studentId },
      );
      res.json({ success: true });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.post('/api/classes/:classId/lock_lesson', requireAuth('teacher', 'administrator'), async (req, res) => {
    try {
      if (rejectUnless(res, authorizeClass(kernelContainer.db, (req as any).session, req.params.classId, 'staff')))
        return;
      const { lessonId, mode = 'full', target } = req.body;
      if (!lessonId) {
        return res.status(400).json({ error: 'lessonId is required' });
      }
      const validMode = mode === 'navigation' ? 'navigation' : 'full';
      const targetStr = target ? (typeof target === 'string' ? target : JSON.stringify(target)) : null;

      kernelContainer.db
        .prepare(
          'UPDATE students SET locked_lesson_id = ?, lock_mode = ?, lock_target = ? WHERE id IN (SELECT student_id FROM class_students WHERE class_id = ?)',
        )
        .run(lessonId, validMode, targetStr, req.params.classId);

      await publishClassroomEvent(
        CLASSROOM_EVENTS.CLASSROOM_LOCK_CHANGED,
        {
          classId: req.params.classId,
          lessonId,
          locked: true,
          mode: validMode,
          target,
        },
        { correlationId: req.params.classId },
      );
      res.json({ success: true });
    } catch (e: any) {
      sendSafeError(res, e, 500);
    }
  });

  app.post('/api/classes/:classId/unlock_lesson', requireAuth('teacher', 'administrator'), async (req, res) => {
    try {
      if (rejectUnless(res, authorizeClass(kernelContainer.db, (req as any).session, req.params.classId, 'staff')))
        return;
      kernelContainer.db
        .prepare(
          "UPDATE students SET locked_lesson_id = NULL, lock_mode = 'full', lock_target = NULL WHERE id IN (SELECT student_id FROM class_students WHERE class_id = ?)",
        )
        .run(req.params.classId);

      await publishClassroomEvent(
        CLASSROOM_EVENTS.CLASSROOM_LOCK_CHANGED,
        {
          classId: req.params.classId,
          locked: false,
          mode: 'full',
          target: null,
        },
        { correlationId: req.params.classId },
      );
      res.json({ success: true });
    } catch (e: any) {
      sendSafeError(res, e, 500);
    }
  });

  app.get('/api/users', requireAuth('administrator'), async (req, res) => {
    try {
      const cmd = kernelContainer.commandBus.createCommand('user.list', {}, getActorId(req));
      const users = await kernelContainer.commandBus.execute(cmd);
      res.json(users);
    } catch (e: any) {
      sendSafeError(res, e, 500);
    }
  });

  app.post('/api/users', requireAuth('administrator'), async (req, res) => {
    try {
      const { username, password, role, name, status = 'active' } = req.body;
      const cmd = kernelContainer.commandBus.createCommand(
        'user.create',
        {
          username,
          password,
          role,
          name,
          status,
        },
        getActorId(req),
      );
      const result = await kernelContainer.commandBus.execute(cmd);
      res.json(result);
    } catch (e: any) {
      sendSafeError(res, e, 500);
    }
  });

  app.put('/api/users/:id', requireAuth('administrator'), async (req, res) => {
    try {
      const { username, role, name, password, status } = req.body;
      const cmd = kernelContainer.commandBus.createCommand(
        'user.update',
        {
          userId: req.params.id,
          username,
          role,
          name,
          password,
          status,
        },
        getActorId(req),
      );
      const result = await kernelContainer.commandBus.execute(cmd);
      res.json(result);
    } catch (e: any) {
      sendSafeError(res, e, 500);
    }
  });

  app.delete('/api/users/:id', requireAuth('administrator'), async (req, res) => {
    try {
      const cmd = kernelContainer.commandBus.createCommand(
        'user.delete',
        {
          userId: req.params.id,
        },
        getActorId(req),
      );
      const result = await kernelContainer.commandBus.execute(cmd);
      res.json(result);
    } catch (e: any) {
      sendSafeError(res, e, 500);
    }
  });

  // --- COMPUTER LABS AND SEATING APIS ---
  app.get('/api/labs', requireScopedAuth('authenticated'), (req, res) => {
    try {
      res.json(rosterService.listLabs());
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.post('/api/labs', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      const created = rosterService.createLab(req.body);
      res.json({ success: true, ...created });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.put('/api/labs/:id', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      rosterService.updateLab(req.params.id, req.body);
      res.json({ success: true });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.delete('/api/labs/:id', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      rosterService.deleteLab(req.params.id);
      res.json({ success: true });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.get('/api/classes/:classId/seats', requireScopedAuth('class-member'), (req, res) => {
    try {
      if (rejectUnless(res, authorizeClass(kernelContainer.db, (req as any).session, req.params.classId, 'member')))
        return;
      res.json(rosterService.getClassSeats(req.params.classId));
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.post('/api/classes/:classId/seats', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      if (rejectUnless(res, authorizeClass(kernelContainer.db, (req as any).session, req.params.classId, 'staff')))
        return;
      rosterService.saveClassSeats(req.params.classId, req.body.lab_id, req.body.seats);
      res.json({ success: true });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });
  // --------------------------------------

  // SEC-AUTH-06: 生成随机初始密码（排除易混淆字符，12 位，字母+数字）
  // 明文仅在创建响应中返回一次，供教师分发；库中只存 bcrypt 哈希
  app.post('/api/students', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      const created = rosterService.createStudent(req.body);
      res.json({ success: true, ...created });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.put('/api/students/:id', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      const studentId = resolveWritableStudentId((req as any).session, req.params.id);
      if (!studentId) return res.status(403).json({ error: "Cannot modify another teacher's student" });
      // 空密码会把账号锁死（空串哈希无法登录），必须在入口拒绝
      if (req.body?.password !== undefined) {
        if (typeof req.body.password !== 'string' || req.body.password.trim() === '') {
          return res.status(400).json({ error: 'Password cannot be empty' });
        }
      }
      const sensitiveBefore = kernelContainer.db
        .prepare('SELECT password, private_notes, locked_lesson_id FROM students WHERE id = ?')
        .get(studentId) as Record<string, unknown> | undefined;
      rosterService.updateStudent(studentId, req.body);
      // 敏感字段变更留痕：只记录字段名，不记录密码明文/哈希或备忘内容
      const sensitiveAfter = kernelContainer.db
        .prepare('SELECT password, private_notes, locked_lesson_id FROM students WHERE id = ?')
        .get(studentId) as Record<string, unknown> | undefined;
      const changedFields = ['password', 'private_notes', 'locked_lesson_id'].filter(
        (field) => sensitiveBefore?.[field] !== sensitiveAfter?.[field],
      );
      if (changedFields.length > 0) {
        recordSecurityAudit('student.sensitive_fields_updated', {
          actorId: actorUserId((req as any).session),
          studentId,
          fields: changedFields,
          method: 'PUT',
        });
      }
      res.json({ success: true });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.delete('/api/students/:id', requireAuth('teacher', 'administrator'), async (req, res) => {
    try {
      const studentId = resolveWritableStudentId((req as any).session, req.params.id);
      if (!studentId) return res.status(403).json({ error: "Cannot delete another teacher's student" });
      await rosterService.deleteStudentCascade(studentId);
      res.json({ success: true });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // SEC-DATA-02: GDPR 学生数据导出
  app.get('/api/students/:id/export', requireAuth('teacher', 'administrator'), async (req, res) => {
    try {
      const session = (req as any).session;
      if (!isAdministrator(session) && !teacherCanSeeStudent(kernelContainer.db, session, req.params.id)) {
        return res.status(403).json({ error: 'Forbidden' });
      }
      const data = await rosterService.exportStudentData(req.params.id);
      res.json(data);
    } catch (e: any) {
      if (e.message?.includes('not found')) return res.status(404).json({ error: e.message });
      sendSafeError(res, e);
    }
  });

  // SEC-DATA-02: GDPR 完整数据删除（仅管理员，需二次确认）
  app.delete('/api/students/:id/gdpr-delete', requireAuth('administrator'), async (req, res) => {
    try {
      const studentId = req.params.id;
      const { confirm } = req.body;
      if (confirm !== true) {
        return res.status(400).json({ error: 'Must explicitly confirm GDPR deletion with { confirm: true }' });
      }

      const result = await rosterService.deleteStudentCascade(studentId);

      rlog.info(`[GDPR] Complete data deletion for student ${studentId}`);
      res.json({
        success: true,
        message: 'All student data has been permanently deleted.',
        pluginsCleaned: result.pluginsCleaned,
      });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.get('/api/students/:id/progress', requireScopedAuth('self'), (req, res) => {
    try {
      const session = (req as any).session as any;
      const currentUserId = session?.userId || session?.studentId;
      const studentRow = kernelContainer
        .getReadDb()
        .prepare('SELECT id, student_number FROM students WHERE id = ? OR student_number = ?')
        .get(req.params.id, req.params.id) as any;
      const studentId = studentRow ? studentRow.id : req.params.id;
      const sessionAllows =
        isAdministrator(session) ||
        (isTeacher(session) && teacherCanSeeStudent(kernelContainer.getReadDb(), session, studentId)) ||
        currentUserId === studentId ||
        currentUserId === (studentRow?.student_number ?? null);
      if (!sessionAllows) {
        return res.status(403).json({ error: 'Forbidden: Cannot read another student progress' });
      }
      const progress = kernelContainer
        .getReadDb()
        .prepare(
          `
        SELECT slp.*, l.title as lesson_title,
               (
                 SELECT GROUP_CONCAT(DISTINCT sv.segment_id)
                 FROM segment_visits sv
                 WHERE sv.lesson_id = slp.lesson_id
                   AND sv.student_id = slp.student_id
                   AND sv.left_at IS NOT NULL
               ) AS visited_segment_ids
        FROM student_lesson_progress slp
        JOIN lessons l ON slp.lesson_id = l.id
        WHERE slp.student_id = ?
      `,
        )
        .all(studentId) as any[];

      // 环节完成度以 segment_visits（已离开该环节）为权威来源：进度表里的
      // completed_segments 长期没有生产方，合并后既兼容历史值也能反映真实课堂行为。
      res.json(
        progress.map((row) => {
          const { visited_segment_ids, ...rest } = row;
          if (!visited_segment_ids) return rest;
          let stored: unknown[] = [];
          try {
            const parsed = JSON.parse(rest.completed_segments || '[]');
            if (Array.isArray(parsed)) stored = parsed;
          } catch {
            stored = [];
          }
          const merged = Array.from(new Set([...stored, ...String(visited_segment_ids).split(',')]));
          return { ...rest, completed_segments: JSON.stringify(merged) };
        }),
      );
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.post('/api/students/:id/progress', requireScopedAuth('self'), async (req, res) => {
    try {
      const session = (req as any).session;
      const currentUserId = session?.userId || session?.studentId;

      const studentRow = kernelContainer.db
        .prepare('SELECT id, student_number FROM students WHERE id = ? OR student_number = ?')
        .get(req.params.id, req.params.id) as any;

      const isSelf = studentRow
        ? currentUserId === studentRow.id || (studentRow.student_number && currentUserId === studentRow.student_number)
        : currentUserId === req.params.id;
      const targetId = studentRow ? studentRow.id : req.params.id;
      const sessionAllows =
        isAdministrator(session) ||
        (isTeacher(session) && teacherCanSeeStudent(kernelContainer.db, session, targetId)) ||
        isSelf;

      if (!sessionAllows) {
        return res.status(403).json({ error: 'Cannot update progress for another student' });
      }

      const studentId = studentRow ? studentRow.id : req.params.id;
      const { lessonId, progressPercent, completedSegments } = req.body || {};
      if (typeof lessonId !== 'string' || !lessonId.trim()) {
        return res.status(400).json({ error: 'lessonId is required' });
      }
      // 数值口径收敛：非有限数拒绝，越界钳制。学生端与旧客户端的异常值
      // 不得污染教师监控、课堂动态流与成绩口径。
      const rawPercent = progressPercent == null || progressPercent === '' ? 0 : Number(progressPercent);
      if (!Number.isFinite(rawPercent)) {
        return res.status(400).json({ error: 'progressPercent must be a finite number' });
      }
      const percent = Math.max(0, Math.min(100, rawPercent));
      // 完成态由服务端派生：客户端自报 completed 不再生效，避免
      // 「进度 50% 却标记已完成」这类自相矛盾的数据进入统计。
      const completed = percent >= 100;
      let completedSegmentsStr: string;
      if (completedSegments == null) {
        completedSegmentsStr = '[]';
      } else if (typeof completedSegments === 'string') {
        const parsed = (() => {
          try {
            return JSON.parse(completedSegments);
          } catch {
            return null;
          }
        })();
        if (!Array.isArray(parsed)) {
          return res.status(400).json({ error: 'completedSegments must be a JSON array' });
        }
        completedSegmentsStr = JSON.stringify(parsed);
      } else if (Array.isArray(completedSegments)) {
        completedSegmentsStr = JSON.stringify(completedSegments);
      } else {
        return res.status(400).json({ error: 'completedSegments must be a JSON array' });
      }
      // 成绩只计入已验证进度（P1）：教师/管理员写入视为已验证；
      // 学生自报只更新展示值，绝不覆盖 verified_progress_percent。
      const verifiedByStaff =
        isAdministrator(session) ||
        (isTeacher(session) && teacherCanSeeStudent(kernelContainer.db, session, studentId));

      const progressRevision = nextProgressRevision();

      if (verifiedByStaff) {
        kernelContainer.db
          .prepare(
            `
          INSERT INTO student_lesson_progress
            (student_id, lesson_id, completed, progress_percent, completed_segments, assigned_at, verified, verified_progress_percent, revision)
          VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
          ON CONFLICT(student_id, lesson_id) DO UPDATE SET
            completed = excluded.completed,
            progress_percent = excluded.progress_percent,
            completed_segments = excluded.completed_segments,
            verified = 1,
            verified_progress_percent = excluded.verified_progress_percent,
            revision = excluded.revision
        `,
          )
          .run(
            studentId,
            lessonId,
            completed ? 1 : 0,
            percent,
            completedSegmentsStr,
            Date.now(),
            percent,
            progressRevision,
          );
      } else {
        kernelContainer.db
          .prepare(
            `
          INSERT INTO student_lesson_progress
            (student_id, lesson_id, completed, progress_percent, completed_segments, assigned_at, verified, verified_progress_percent, revision)
          VALUES (?, ?, ?, ?, ?, ?, 0, NULL, ?)
          ON CONFLICT(student_id, lesson_id) DO UPDATE SET
            completed = excluded.completed,
            progress_percent = excluded.progress_percent,
            completed_segments = excluded.completed_segments,
            revision = excluded.revision
        `,
          )
          .run(studentId, lessonId, completed ? 1 : 0, percent, completedSegmentsStr, Date.now(), progressRevision);
      }

      await publishClassroomEvent(
        CLASSROOM_EVENTS.STUDENT_PROGRESS_UPDATED,
        {
          studentId,
          lessonId,
          progressPercent: percent,
          completed: !!completed,
          completedSegments: completedSegments || [],
          verified: verifiedByStaff,
          // 统一信封（契约 §4.2）：revision 与写库同一版本号，插件据此增量对账
          kind: 'lesson',
          subjectId: lessonId,
          revision: progressRevision,
          dedupeKey: `${lessonId}:${studentId}:lesson:${lessonId}`,
        },
        { correlationId: lessonId || undefined },
      );

      res.json({ success: true });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.post('/api/classes/:id/students', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      if (rejectUnless(res, authorizeClass(kernelContainer.db, (req as any).session, req.params.id, 'staff'))) return;
      const studentId = req.body.studentId || req.body.student_id;
      if (!studentId) {
        return res.status(400).json({ error: 'Missing studentId' });
      }
      rosterService.enrollStudent(req.params.id, studentId);
      res.json({ success: true });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.post('/api/classes/:id/students/bulk-enroll', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      if (rejectUnless(res, authorizeClass(kernelContainer.db, (req as any).session, req.params.id, 'staff'))) return;
      const { students } = req.body;
      const classId = req.params.id;
      if (!students || !Array.isArray(students)) {
        return res.status(400).json({ error: 'Invalid payload: students must be an array' });
      }

      const result = rosterService.bulkEnrollStudents(classId, students);
      res.json({ success: true, count: result.count, results: result.results });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.get('/api/classes/:id/progress', requireScopedAuth('class-staff'), (req, res) => {
    try {
      if (rejectUnless(res, authorizeClass(kernelContainer.getReadDb(), (req as any).session, req.params.id, 'staff')))
        return;
      const progress = kernelContainer
        .getReadDb()
        .prepare(
          `
        SELECT l.id as lesson_id, l.title as lesson_title, AVG(slp.progress_percent) as average_progress
        FROM class_students cs
        JOIN student_lesson_progress slp ON cs.student_id = slp.student_id
        JOIN lessons l ON slp.lesson_id = l.id
        WHERE cs.class_id = ?
        GROUP BY l.id
      `,
        )
        .all(req.params.id);
      res.json(progress);
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.get('/api/classes/:classId/lessons/:lessonId/progress', requireScopedAuth('class-staff'), (req, res) => {
    try {
      if (
        rejectUnless(
          res,
          authorizeClass(kernelContainer.getReadDb(), (req as any).session, req.params.classId, 'staff'),
        )
      )
        return;
      const progress = kernelContainer
        .getReadDb()
        .prepare(
          `
        SELECT cs.student_id,
               COALESCE(slp.progress_percent, 0) as progress_percent,
               COALESCE(slp.completed, 0) as completed,
               slp.completed_segments,
               quiz.quiz_score as quiz_score
        FROM class_students cs
        LEFT JOIN student_lesson_progress slp
          ON cs.student_id = slp.student_id AND slp.lesson_id = ?
        LEFT JOIN (
          SELECT sub.student_id as student_id, MAX(sub.score) as quiz_score
          FROM assignment_submissions sub
          JOIN assignments a ON sub.assignment_id = a.id
          WHERE a.lesson_id = ?
          GROUP BY sub.student_id
        ) quiz ON quiz.student_id = cs.student_id
        WHERE cs.class_id = ?
      `,
        )
        .all(req.params.lessonId, req.params.lessonId, req.params.classId);
      res.json(progress);
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.delete('/api/classes/:classId/students/:studentId', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      if (rejectUnless(res, authorizeClass(kernelContainer.db, (req as any).session, req.params.classId, 'staff')))
        return;
      rosterService.unenrollStudent(req.params.classId, req.params.studentId);
      res.json({ success: true });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  app.get('/api/classes/:classId/dashboard', requireScopedAuth('class-staff'), (req, res) => {
    try {
      if (rejectUnless(res, authorizeClass(kernelContainer.db, (req as any).session, req.params.classId, 'staff')))
        return;
      const assignments = kernelContainer.db
        .prepare(
          'SELECT id, class_id, lesson_id, title, description, content, academic_year, created_at FROM assignments WHERE class_id = ? ORDER BY created_at DESC LIMIT 500',
        )
        .all(req.params.classId);

      const recentSubmissions = kernelContainer.db
        .prepare(
          `
        SELECT sub.*, a.title as assignment_title, a.content as question_content, s.name as student_name
        FROM assignment_submissions sub
        JOIN assignments a ON sub.assignment_id = a.id
        JOIN students s ON sub.student_id = s.id
        WHERE a.class_id = ?
        ORDER BY sub.submitted_at DESC
        LIMIT 10
      `,
        )
        .all(req.params.classId);

      // 只返回已有提交的单元格。成绩表按学生花名册补「-」，不再下发作业×学生的空笛卡尔积。
      const performance = kernelContainer.db
        .prepare(
          `
        SELECT a.id as assignment_id, a.title as assignment_title,
               s.id as student_id, s.name as student_name,
               sub.score, sub.status as submission_status,
               sub.submitted_at, sub.graded_at, sub.feedback
        FROM assignments a
        JOIN class_students cs ON a.class_id = cs.class_id
        JOIN students s ON cs.student_id = s.id
        JOIN assignment_submissions sub ON a.id = sub.assignment_id AND sub.student_id = s.id
        WHERE a.class_id = ?
        ORDER BY a.created_at, s.name
      `,
        )
        .all(req.params.classId);

      const rollcallStats = kernelContainer.db
        .prepare(
          `
        SELECT 
          s.id as student_id,
          s.name as student_name,
          COALESCE(rc.count, 0) as count,
          rc.last_picked_time
        FROM class_students cs
        JOIN students s ON cs.student_id = s.id
        LEFT JOIN (
          SELECT student_id, COUNT(*) as count, MAX(picked_time) as last_picked_time
          FROM student_rollcalls
          WHERE class_id = ?
          GROUP BY student_id
        ) rc ON s.id = rc.student_id
        WHERE cs.class_id = ?
        ORDER BY count DESC, s.name ASC
      `,
        )
        .all(req.params.classId, req.params.classId);

      res.json({ assignments, recentSubmissions, performance, rollcallStats });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // Assignments & Quizzes
  app.get('/api/students/:id/dashboard', requireScopedAuth('self'), (req, res) => {
    try {
      const session = (req as any).session;
      const currentUserId = session?.userId || session?.studentId;

      const studentRow = kernelContainer.db
        .prepare('SELECT id, student_number FROM students WHERE id = ? OR student_number = ?')
        .get(req.params.id, req.params.id) as any;

      const isSelf = studentRow
        ? currentUserId === studentRow.id || (studentRow.student_number && currentUserId === studentRow.student_number)
        : currentUserId === req.params.id;

      const studentId = studentRow ? studentRow.id : req.params.id;
      const viewerIsStaff = isAdministrator(session) || isTeacher(session);
      if (isAdministrator(session)) {
        // 管理员可查看任意学生仪表盘
      } else if (isTeacher(session)) {
        if (!teacherCanSeeStudent(kernelContainer.db, session, studentId)) {
          return res.status(403).json({ error: 'Cannot access another student dashboard' });
        }
      } else if (!isSelf) {
        return res.status(403).json({ error: 'Cannot access another student dashboard' });
      }

      // Get classes（不返回班级口令）
      const studentClasses = kernelContainer.db
        .prepare(
          `
        SELECT c.id, c.name, c.description, c.lab_id, c.created_at
        FROM classes c
        JOIN class_students cs ON c.id = cs.class_id
        WHERE cs.student_id = ?
      `,
        )
        .all(studentId);

      // Get impending schedules (for classes they are in, repeating weekly)
      const rawSchedules = kernelContainer.db
        .prepare(
          `
        WITH RankedSchedules AS (
          SELECT s.*,
                 ROW_NUMBER() OVER (
                   PARTITION BY s.class_id, s.time_slot, strftime('%w', s.scheduled_date)
                   ORDER BY s.scheduled_date DESC, s.created_at DESC
                 ) as rn
          FROM schedules s
          JOIN class_students cs ON s.class_id = cs.class_id
          WHERE cs.student_id = ?
        )
        SELECT r.id, r.class_id, r.lesson_id, r.scheduled_date, r.time_slot, r.status, r.notes, r.created_at,
               COALESCE(l.title, '未设定内容 (上课时自由选择)') as lesson_title, c.name as class_name,
               (SELECT status FROM attendance a WHERE a.schedule_id = r.id AND a.student_id = ?) as attendance_status
        FROM RankedSchedules r
        LEFT JOIN lessons l ON r.lesson_id = l.id
        JOIN classes c ON r.class_id = c.id
        WHERE r.rn = 1
        ORDER BY CASE WHEN strftime('%w', r.scheduled_date) = '0' THEN 7 ELSE CAST(strftime('%w', r.scheduled_date) AS INTEGER) END ASC, r.time_slot ASC
      `,
        )
        .all(studentId, studentId) as any[];

      // Map the original scheduled_date to the current week's corresponding date
      const today = new Date();
      const day = today.getDay(); // 0 is Sunday, 1 is Monday, ..., 6 is Saturday
      const diff = today.getDate() - day + (day === 0 ? -6 : 1); // Monday of current week
      const monday = new Date(today.setDate(diff));
      monday.setHours(0, 0, 0, 0);

      const schedules = rawSchedules.map((sch) => {
        const origDate = new Date(sch.scheduled_date);
        const dayOfWeekNum = origDate.getDay(); // 0-6

        const offset = dayOfWeekNum === 0 ? 6 : dayOfWeekNum - 1;
        const thisWeekOccurence = new Date(monday.getTime() + offset * 24 * 60 * 60 * 1000);
        const dateStr = thisWeekOccurence.toISOString().split('T')[0];

        return {
          ...sch,
          scheduled_date: dateStr,
        };
      });

      // Get assignments and their submission status
      const assignments = kernelContainer.db
        .prepare(
          `
        SELECT a.*, c.name as class_name,
               sub.status as submission_status, sub.score, sub.feedback, sub.submitted_at, sub.graded_at, sub.content as submission_content
        FROM assignments a
        JOIN classes c ON a.class_id = c.id
        JOIN class_students cs ON a.class_id = cs.class_id
        LEFT JOIN assignment_submissions sub ON a.id = sub.assignment_id AND sub.student_id = ?
        WHERE cs.student_id = ?
        ORDER BY a.created_at DESC
      `,
        )
        .all(studentId, studentId);

      // Get progress
      const progress = kernelContainer.db
        .prepare(
          `
        SELECT p.*, l.title as lesson_title
        FROM student_lesson_progress p
        JOIN lessons l ON p.lesson_id = l.id
        WHERE p.student_id = ?
      `,
        )
        .all(studentId);

      // Get rollcalls
      const rollcalls = kernelContainer.db
        .prepare(
          `
        SELECT r.*, c.name as class_name, l.title as lesson_title
        FROM student_rollcalls r
        LEFT JOIN classes c ON r.class_id = c.id
        LEFT JOIN lessons l ON r.lesson_id = l.id
        WHERE r.student_id = ?
        ORDER BY r.picked_time DESC
      `,
        )
        .all(studentId);

      // Get profile details (containing locked_lesson_id)
      // 私有备忘（private_notes）只在教师/管理员视角查询，学生本人不得读取老师给其的备注。
      const profile = kernelContainer.db
        .prepare(
          viewerIsStaff
            ? `SELECT id, name, email, locked_lesson_id, lock_mode, lock_target, private_notes, student_number FROM students WHERE id = ?`
            : `SELECT id, name, email, locked_lesson_id, lock_mode, lock_target, student_number FROM students WHERE id = ?`,
        )
        .get(studentId) as any;

      if (profile && typeof profile.lock_target === 'string') {
        try {
          profile.lock_target = JSON.parse(profile.lock_target);
        } catch {}
      }

      const safeAssignments = viewerIsStaff
        ? assignments
        : (assignments as any[]).map((row) => redactAssignmentForStudent(row));
      res.json({
        classes: (studentClasses as any[]).map((row) => stripClassSecrets(row)),
        schedules,
        assignments: safeAssignments,
        progress,
        rollcalls,
        profile,
      });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // 学生多学年对比接口（严格 IDOR 权限校验：学生仅可查本人，教师仅可查本班，管理员可查全部）
  app.get('/api/students/:id/academic-year-comparison', requireScopedAuth('self'), async (req, res) => {
    try {
      const session = (req as any).session;
      const currentUserId = session?.userId || session?.studentId;

      const studentRow = kernelContainer.db
        .prepare('SELECT id, student_number FROM students WHERE id = ? OR student_number = ?')
        .get(req.params.id, req.params.id) as any;

      if (!studentRow) {
        return res.status(404).json({ error: 'Student not found' });
      }

      const isSelf =
        currentUserId === studentRow.id || (studentRow.student_number && currentUserId === studentRow.student_number);

      const studentId = studentRow.id;
      if (isAdministrator(session)) {
        // 管理员允许查看任意学生
      } else if (isTeacher(session)) {
        if (!teacherCanSeeStudent(kernelContainer.db, session, studentId)) {
          return res.status(403).json({ error: 'Cannot access another student academic comparison' });
        }
      } else if (!isSelf) {
        return res.status(403).json({ error: 'Cannot access another student academic comparison' });
      }

      const yearsParam = req.query.years as string | undefined;
      const service = new AcademicYearComparisonService(kernelContainer.db);
      const comparison = await service.getAcademicYearComparison(studentId, yearsParam);

      res.json(comparison);
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // --- Smart Fair & Tiered Random Picker APIs ---

  app.get('/api/classes/:classId/picker-candidates', requireScopedAuth('class-staff'), (req, res) => {
    try {
      if (rejectUnless(res, authorizeClass(kernelContainer.db, (req as any).session, req.params.classId, 'staff')))
        return;
      const rawLessonId = req.query.lessonId;
      const lessonId = typeof rawLessonId === 'string' && rawLessonId.trim() ? rawLessonId.trim() : undefined;
      // 带 lessonId：只返回本节在场学生（在线且已 enter-lesson）。
      // 不带 lessonId：无法判断「本节会话」，保持全班名单，兼容课堂外的旧调用。
      res.json(
        rosterService.getPickerCandidates(
          req.params.classId,
          lessonId,
          lessonId ? { restrictToPresentIds: getPresentStudentIds(lessonId) } : undefined,
        ),
      );
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // SEC-ROLL-01（2026-10-04）：评价会写入 student_rollcalls 并发放金币，属教师操作。
  // 此前只有 requireAuth()，任意已登录用户（含学生）都能对任意 studentId 写入并
  // 触发 student:coins_awarded 广播。前端已同步按 userRole 隐藏评价按钮
  // （RollCallWrapper 的 canEvaluate）—— 两端必须同时改，否则只改服务端会让
  // 学生点击后拿到 403，而 handleEvaluate 对 403 不抛错 → 界面显示已评价已发币、
  // 服务端未落库的静默不一致。
  app.post('/api/rollcalls/evaluate', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      const session = (req as any).session as AccessSession | undefined;
      const body = req.body || {};
      if (body.classId) {
        if (rejectUnless(res, authorizeClass(kernelContainer.db, session, String(body.classId), 'staff'))) return;
      } else if (body.lessonId) {
        if (rejectUnless(res, authorizeLessonStaff(kernelContainer.db, session, String(body.lessonId)))) return;
      } else if (body.studentId && !isAdministrator(session)) {
        if (!teacherCanSeeStudent(kernelContainer.db, session, String(body.studentId))) {
          return res.status(403).json({ error: 'Forbidden' });
        }
      }
      const payload = rosterService.evaluateRollcall(body);

      if (io) {
        // 投递到「课节 + 班级 + 被评价学生」：同班可见的课堂公开评价，
        // 但不把 A 班的评价串到 B 班（原为全局 io.emit）。
        const target = { classId: payload.classId, userIds: [payload.studentId] };
        emitClassroomEvent(io, payload.lessonId ?? null, 'rollcall:evaluated', payload, target);
        // 金币到账的通用信号：补 lessonId/classId，否则消费端无从按课节过滤。
        // 注意与上面同源同动作，消费端只应订阅其中之一，否则会双重提示。
        emitClassroomEvent(
          io,
          payload.lessonId ?? null,
          'student:coins_awarded',
          {
            studentId: payload.studentId,
            studentName: payload.studentName,
            classId: payload.classId,
            lessonId: payload.lessonId,
            coins: payload.rewardCoins,
            reason: `课堂抽问答对激励 (${payload.rating})`,
          },
          target,
        );
      }

      res.json({ success: true, rollcall: payload });
    } catch (e: any) {
      if (e.message?.includes('required')) return res.status(400).json({ error: e.message });
      sendSafeError(res, e);
    }
  });

  // ── 班级分组（Class Groups）────────────────────────────────────────────

  /**
   * 广播「分组方案已变更」。
   *
   * ⚠️ 刻意保持「有 producer、无 consumer」：分组 API 写的是 `class_groups.member_ids`，
   * 而唯一的前端分组 UI（`ClassroomLeaderboardModal`）是按 `students[].groupName`
   * 自行分组的 —— **两套互不相通的数据源**，且本事件的 payload 不含分组数据。
   * 把它接到那个 UI 上会是虚构的集成（刷了也读不到新数据），只会造成
   * 「已经打通」的错觉。故在数据模型对齐之前不接线。
   * 详见 docs/audit/classroom-time-flow-audit.md。
   */
  const publishGroupsChanged = (payload: { classId: string; scope: 'default' | 'temporary'; source?: string }) => {
    if (io) {
      io.to(`class-${payload.classId}`).emit('classroom:groups_changed', {
        classId: payload.classId,
        scope: payload.scope,
        source: payload.source || 'teacher',
        timestamp: Date.now(),
      });
    }
  };

  // 列出某班级的分组（可选 scope=default 只看默认方案）
  app.get('/api/classes/:id/groups', requireScopedAuth('class-member'), (req, res) => {
    try {
      if (rejectUnless(res, authorizeClass(kernelContainer.db, (req as any).session, req.params.id, 'member'))) return;
      res.json(rosterService.listClassGroups(req.params.id, req.query.scope as string));
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // 新建分组
  app.post('/api/classes/:id/groups', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      if (rejectUnless(res, authorizeClass(kernelContainer.db, (req as any).session, req.params.id, 'staff'))) return;
      const classId = req.params.id;
      const group = rosterService.createGroup(classId, req.body || {});
      publishGroupsChanged({ classId, scope: 'default' });
      res.json({ success: true, group });
    } catch (e: any) {
      if (e.message?.includes('not found')) return res.status(404).json({ error: e.message });
      if (e.message?.includes('required') || e.message?.includes('不属于该班级') || e.message?.includes('组长必须')) {
        return res.status(400).json({ error: e.message });
      }
      sendSafeError(res, e);
    }
  });

  // 更新分组：支持改名、调整成员与组长、以及显式设为默认方案
  app.put('/api/classes/:id/groups/:groupId', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      if (rejectUnless(res, authorizeClass(kernelContainer.db, (req as any).session, req.params.id, 'staff'))) return;
      const classId = req.params.id;
      const group = rosterService.updateGroup(classId, req.params.groupId, req.body || {});
      publishGroupsChanged({ classId, scope: 'default' });
      res.json({ success: true, group });
    } catch (e: any) {
      if (e.message?.includes('not found')) return res.status(404).json({ error: e.message });
      if (
        e.message?.includes('must be') ||
        e.message?.includes('不属于该班级') ||
        e.message?.includes('组长必须') ||
        e.message?.includes('没有可更新')
      ) {
        return res.status(400).json({ error: e.message });
      }
      sendSafeError(res, e);
    }
  });

  // 删除分组
  app.delete('/api/classes/:id/groups/:groupId', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      if (rejectUnless(res, authorizeClass(kernelContainer.db, (req as any).session, req.params.id, 'staff'))) return;
      const classId = req.params.id;
      rosterService.deleteGroup(classId, req.params.groupId);
      publishGroupsChanged({ classId, scope: 'default' });
      res.json({ success: true });
    } catch (e: any) {
      if (e.message?.includes('not found')) return res.status(404).json({ error: e.message });
      sendSafeError(res, e);
    }
  });

  // 自动分组：将班级学生按组数随机均分，写入数据库并标记为默认方案
  app.post('/api/classes/:id/groups/auto', requireAuth('teacher', 'administrator'), (req, res) => {
    try {
      if (rejectUnless(res, authorizeClass(kernelContainer.db, (req as any).session, req.params.id, 'staff'))) return;
      const classId = req.params.id;
      const { groupCount } = req.body || {};
      const groups = rosterService.autoGroup(classId, parseInt(groupCount, 10) || 4);
      publishGroupsChanged({ classId, scope: 'default' });
      res.json({ success: true, groups });
    } catch (e: any) {
      if (e.message?.includes('not found')) return res.status(404).json({ error: e.message });
      sendSafeError(res, e);
    }
  });
}
