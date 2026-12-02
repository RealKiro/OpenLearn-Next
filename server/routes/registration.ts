/**
 * 教师自助注册（管理员审核制）。
 *
 * 状态机：
 *   （无） --提交--> users.status='pending'
 *   pending --管理员通过--> active（reviewed_by / reviewed_at）
 *   pending --管理员拒绝--> 物理删除该行（释放用户名，审计留痕）
 *   pending --本人登录--> 403 ACCOUNT_PENDING_APPROVAL
 *
 * 设计约束：
 * - 注册入口受站点开关 `site_settings.allow_teacher_registration` 控制，默认关闭；
 *   关闭时登录页不渲染入口，本文件的公开接口直接 403。
 * - 用户名重复（pending / active 一律）返回同一句 409，避免被用于枚举账号；
 *   精确原因只进审计。本人可通过「用自设密码登录」确认进度。
 * - 审核接口只允许管理员，且不走 CSRF 豁免（属于登录后的写操作）。
 * - 事件命名沿用 past tense：user.registration_requested / _approved / _rejected。
 */
import crypto from 'crypto';
import { kernelContainer } from '../../packages/core/kernel/index.js';
import { hashPassword } from '../../packages/core/db/index.js';
import { getActorId, requireAuth } from '../middleware/auth.js';
import { sendSafeError } from '../utils/error-handler.js';
import { randomId } from '../utils/id.js';
import { isTeacherRegistrationEnabled } from '../utils/site-settings.js';
import { createLogger } from '../../packages/core/observability/logger.js';
import { recordSecurityAudit } from '../../packages/core/observability/audit-log.js';
import type { ServerContext } from '../context.js';

const rlog = createLogger('auth.registration');

/** 保留用户名：与种子账号/系统语义冲突，且大小写不敏感。 */
const RESERVED_USERNAMES = new Set(['admin', 'teacher', 'administrator', 'root', 'system']);

const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,32}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const MAX_NAME_LEN = 40;
const MAX_EMAIL_LEN = 254;
const MAX_NOTE_LEN = 500;
const MAX_REJECT_REASON_LEN = 200;

interface RegistrationBody {
  username?: unknown;
  name?: unknown;
  email?: unknown;
  password?: unknown;
  confirmPassword?: unknown;
  note?: unknown;
}

type ValidationResult =
  | { ok: true; username: string; name: string; email: string | null; password: string; note: string | null }
  | { ok: false; error: string };

function readString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function validateRegistrationBody(body: RegistrationBody): ValidationResult {
  const username = readString(body.username).trim();
  if (!USERNAME_RE.test(username)) {
    return {
      ok: false,
      error:
        '用户名需为 3–32 位字母、数字、下划线、点或短横线 / Username must be 3-32 characters (letters, digits, _, ., -)',
    };
  }

  const name = readString(body.name).trim();
  if (!name || name.length > MAX_NAME_LEN) {
    return {
      ok: false,
      error: `显示名称需为 1–${MAX_NAME_LEN} 个字符 / Display name must be 1-${MAX_NAME_LEN} characters`,
    };
  }

  const rawEmail = readString(body.email).trim();
  if (rawEmail && (rawEmail.length > MAX_EMAIL_LEN || !EMAIL_RE.test(rawEmail))) {
    return { ok: false, error: '邮箱格式不正确 / Invalid email address' };
  }

  const password = readString(body.password);
  if (password.length < 8) {
    return { ok: false, error: '密码至少 8 位 / Password must be at least 8 characters long' };
  }
  if (!/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) {
    return { ok: false, error: '密码需同时包含字母和数字 / Password must contain both letters and numbers' };
  }
  if (password.toLowerCase() === username.toLowerCase()) {
    return { ok: false, error: '密码不能与用户名相同 / Password must be different from the username' };
  }

  if (password !== readString(body.confirmPassword)) {
    return { ok: false, error: '两次输入的密码不一致 / Passwords do not match' };
  }

  const rawNote = readString(body.note).trim();
  if (rawNote.length > MAX_NOTE_LEN) {
    return {
      ok: false,
      error: `申请说明不能超过 ${MAX_NOTE_LEN} 个字符 / Application note must not exceed ${MAX_NOTE_LEN} characters`,
    };
  }

  return { ok: true, username, name, email: rawEmail || null, password, note: rawNote || null };
}

function requestIdOf(req: { requestId?: string }): string | undefined {
  return typeof req.requestId === 'string' ? req.requestId : undefined;
}

function publishRegistrationEvent(type: string, payload: Record<string, unknown>): void {
  try {
    void kernelContainer.eventBus.publish({
      id: randomId('evt-reg-'),
      type,
      source: 'auth.registration',
      payload,
      timestamp: Date.now(),
    });
  } catch (err) {
    rlog.warn({ err }, `Failed to publish ${type}`);
  }
}

export function registerRegistrationRoutes(ctx: ServerContext) {
  const { app } = ctx;
  const registrationLimiter = ctx.registrationLimiter ?? ((_req, _res, next) => next());

  // ── 公开：教师自助注册申请 ──
  app.post('/api/auth/register', registrationLimiter, (req, res) => {
    try {
      if (!isTeacherRegistrationEnabled(kernelContainer.db)) {
        return res.status(403).json({
          code: 'REGISTRATION_DISABLED',
          error: '教师自助注册未开放 / Teacher self-registration is disabled',
        });
      }

      const body = (req.body ?? {}) as RegistrationBody;
      const parsed = validateRegistrationBody(body);
      if (!parsed.ok) {
        return res.status(400).json({ error: parsed.error });
      }

      // 保留名单与重复用户名同一状态码同一句话，避免暴露哪些名字被系统预留
      if (RESERVED_USERNAMES.has(parsed.username.toLowerCase())) {
        recordSecurityAudit('auth.registration_submitted', {
          requestId: requestIdOf(req as { requestId?: string }),
          username: parsed.username,
          outcome: 'reserved_username',
        });
        return res.status(409).json({ error: '用户名不可用 / Username is not available' });
      }

      // 大小写不敏感地占用用户名：users.username 的 UNIQUE 是大小写敏感的，
      // 但登录也按原样匹配，允许 Admin / admin 并存只会制造混淆。
      const existing = kernelContainer.db
        .prepare('SELECT id, status FROM users WHERE lower(username) = lower(?)')
        .get(parsed.username) as { id: string; status?: string } | undefined;
      if (existing) {
        recordSecurityAudit('auth.registration_submitted', {
          requestId: requestIdOf(req as { requestId?: string }),
          username: parsed.username,
          outcome: 'username_unavailable',
          existingStatus: existing.status ?? 'active',
        });
        // 与保留名同一句话：不区分 pending / active，避免账号枚举
        return res.status(409).json({ error: '用户名不可用 / Username is not available' });
      }

      const id = 'usr_' + crypto.randomBytes(6).toString('hex');
      const now = Date.now();
      try {
        kernelContainer.db
          .prepare(
            `INSERT INTO users (id, username, password_hash, role, name, status, created_at, email, registration_note, must_change_password)
             VALUES (?, ?, ?, 'teacher', ?, 'pending', ?, ?, ?, 0)`,
          )
          .run(id, parsed.username, hashPassword(parsed.password), parsed.name, now, parsed.email, parsed.note);
      } catch (err: unknown) {
        // 并发提交撞上唯一索引：仍返回同一句 409，不让客户端看出是竞态
        if (err instanceof Error && err.message.includes('UNIQUE')) {
          return res.status(409).json({ error: '用户名不可用 / Username is not available' });
        }
        throw err;
      }

      recordSecurityAudit('auth.registration_submitted', {
        requestId: requestIdOf(req as { requestId?: string }),
        username: parsed.username,
        userId: id,
        hasEmail: Boolean(parsed.email),
        hasNote: Boolean(parsed.note),
        outcome: 'pending',
      });
      publishRegistrationEvent('user.registration_requested', {
        id,
        username: parsed.username,
        name: parsed.name,
      });
      rlog.info(`Registration request submitted for ${parsed.username} (${id})`);

      return res.status(201).json({ success: true });
    } catch (e: any) {
      return sendSafeError(res, e);
    }
  });

  // ── 管理员：待审核列表 ──
  app.get('/api/admin/registrations', requireAuth('administrator'), (req, res) => {
    try {
      const items = kernelContainer.db
        .prepare(
          `SELECT id, username, name, email, registration_note, created_at
           FROM users WHERE status = 'pending' ORDER BY created_at ASC`,
        )
        .all();
      res.json({ items });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // ── 管理员：通过 ──
  app.post('/api/admin/registrations/:id/approve', requireAuth('administrator'), (req, res) => {
    try {
      const row = kernelContainer.db
        .prepare('SELECT id, username, name FROM users WHERE id = ? AND status = ?')
        .get(req.params.id, 'pending') as { id: string; username: string; name: string } | undefined;
      if (!row) {
        return res.status(404).json({ error: 'Registration request not found' });
      }

      const reviewerId = getActorId(req);
      const now = Date.now();
      kernelContainer.db
        .prepare(
          `UPDATE users
           SET status = 'active', reviewed_by = ?, reviewed_at = ?, must_change_password = 0
           WHERE id = ? AND status = 'pending'`,
        )
        .run(reviewerId, now, row.id);

      recordSecurityAudit('auth.registration_approved', {
        requestId: requestIdOf(req as { requestId?: string }),
        username: row.username,
        userId: row.id,
        reviewerId,
      });
      publishRegistrationEvent('user.registration_approved', {
        id: row.id,
        username: row.username,
        reviewerId,
      });
      rlog.info(`Registration approved for ${row.username} by ${reviewerId}`);

      res.json({ success: true });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });

  // ── 管理员：拒绝（删除申请行，释放用户名） ──
  app.post('/api/admin/registrations/:id/reject', requireAuth('administrator'), (req, res) => {
    try {
      const row = kernelContainer.db
        .prepare('SELECT id, username FROM users WHERE id = ? AND status = ?')
        .get(req.params.id, 'pending') as { id: string; username: string } | undefined;
      if (!row) {
        return res.status(404).json({ error: 'Registration request not found' });
      }

      const rawReason = readString((req.body ?? {}).reason).trim();
      const reason = rawReason ? rawReason.slice(0, MAX_REJECT_REASON_LEN) : null;
      const reviewerId = getActorId(req);

      kernelContainer.db.prepare("DELETE FROM users WHERE id = ? AND status = 'pending'").run(row.id);

      recordSecurityAudit('auth.registration_rejected', {
        requestId: requestIdOf(req as { requestId?: string }),
        username: row.username,
        userId: row.id,
        reviewerId,
        reason,
      });
      publishRegistrationEvent('user.registration_rejected', {
        id: row.id,
        username: row.username,
        reviewerId,
      });
      rlog.info(`Registration rejected for ${row.username} by ${reviewerId}`);

      res.json({ success: true });
    } catch (e: any) {
      sendSafeError(res, e);
    }
  });
}
