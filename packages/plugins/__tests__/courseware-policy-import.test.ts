import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  COURSEWARE_ESCALATION_CONFIRMATION_REQUIRED,
  COURSEWARE_INVALID_POLICY,
  applyCoursewareImportPolicy,
  insertCoursewareWithImportPolicy,
  resolveCoursewareImportPolicy,
} from '../courseware-policy-import.js';

/**
 * IL0P8S：导入期课件策略。
 *
 * 关键契约：
 * 1. 不传策略 = 沿用系统默认值（off + self），与既有导入行为一致；
 * 2. 放开 https 必须显式确认（confirmEscalation），与批量策略接口同口径；
 * 3. 建行与落策略在同一事务里 —— 不会留下「课件已建、策略未设」的中间态。
 */
describe('courseware-policy-import', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = new Database(':memory:');
    db.exec(`
      CREATE TABLE courseware (
        id TEXT PRIMARY KEY,
        uuid TEXT NOT NULL,
        name TEXT NOT NULL,
        auto_submit_policy TEXT,
        network_policy TEXT
      );
    `);
  });

  afterEach(() => db.close());

  const insert = (id: string) =>
    db.prepare('INSERT INTO courseware (id, uuid, name) VALUES (?, ?, ?)').run(id, `uuid-${id}`, `课件 ${id}`);

  const policyOf = (id: string) =>
    db.prepare('SELECT auto_submit_policy, network_policy FROM courseware WHERE id = ?').get(id) as {
      auto_submit_policy: string | null;
      network_policy: string | null;
    };

  describe('resolveCoursewareImportPolicy', () => {
    it('未传策略时返回 null（按系统默认值落地）', () => {
      expect(resolveCoursewareImportPolicy(undefined)).toBeNull();
      expect(resolveCoursewareImportPolicy(null)).toBeNull();
    });

    it('接受 on/off 与 self/https 的合法组合', () => {
      expect(resolveCoursewareImportPolicy({ autoSubmit: 'on', network: 'self' })).toEqual({
        autoSubmit: 'on',
        network: 'self',
      });
      expect(resolveCoursewareImportPolicy({ autoSubmit: 'off' })).toEqual({ autoSubmit: 'off' });
    });

    it('非法值 400', () => {
      expect(() => resolveCoursewareImportPolicy({ autoSubmit: 'yes' })).toThrowError(/autoSubmit/);
      expect(() => resolveCoursewareImportPolicy({ network: 'http' })).toThrowError(/network/);
      expect(() => resolveCoursewareImportPolicy({})).toThrowError(/Nothing to update/);
    });

    it('策略不是对象时报 COURSEWARE_INVALID_POLICY', () => {
      try {
        resolveCoursewareImportPolicy('on');
        throw new Error('应当抛出');
      } catch (e) {
        const err = e as Error & { status?: number; code?: string };
        expect(err.status).toBe(400);
        expect(err.code).toBe(COURSEWARE_INVALID_POLICY);
      }
    });

    it('放开 https 必须显式确认', () => {
      try {
        resolveCoursewareImportPolicy({ network: 'https' });
        throw new Error('应当抛出');
      } catch (e) {
        const err = e as Error & { status?: number; code?: string };
        expect(err.status).toBe(400);
        expect(err.code).toBe(COURSEWARE_ESCALATION_CONFIRMATION_REQUIRED);
      }
    });

    it('确认后允许放开 https', () => {
      expect(resolveCoursewareImportPolicy({ network: 'https' }, true)).toEqual({ network: 'https' });
    });
  });

  describe('applyCoursewareImportPolicy', () => {
    it('把策略写进课件行', () => {
      insert('cw-1');
      const applied = applyCoursewareImportPolicy(db, 'cw-1', { autoSubmit: 'on', network: 'https' });
      expect(applied).toBe(true);
      expect(policyOf('cw-1')).toEqual({ auto_submit_policy: 'on', network_policy: 'https' });
    });

    it('没有策略时不写库（沿用默认）', () => {
      insert('cw-1');
      expect(applyCoursewareImportPolicy(db, 'cw-1', null)).toBe(false);
      expect(policyOf('cw-1')).toEqual({ auto_submit_policy: null, network_policy: null });
    });

    it('旧库缺策略列时降级为默认，而不是让导入失败', () => {
      db.exec('ALTER TABLE courseware RENAME TO courseware_old');
      db.exec('CREATE TABLE courseware (id TEXT PRIMARY KEY, uuid TEXT NOT NULL, name TEXT NOT NULL)');
      db.prepare('INSERT INTO courseware (id, uuid, name) VALUES (?, ?, ?)').run('cw-legacy', 'u1', '旧库课件');

      expect(applyCoursewareImportPolicy(db, 'cw-legacy', { autoSubmit: 'on' })).toBe(false);
      // 旧库没有策略列，课件本身仍应正常建成
      expect(db.prepare('SELECT id FROM courseware WHERE id = ?').get('cw-legacy')).toEqual({ id: 'cw-legacy' });
    });
  });

  describe('insertCoursewareWithImportPolicy', () => {
    it('建行与落策略在同一事务里完成', () => {
      insertCoursewareWithImportPolicy(db, 'cw-new', { autoSubmit: 'on', network: 'self' }, () => insert('cw-new'));

      expect(policyOf('cw-new')).toEqual({ auto_submit_policy: 'on', network_policy: 'self' });
    });

    it('建行失败时不会留下半截数据（事务回滚）', () => {
      expect(() =>
        insertCoursewareWithImportPolicy(db, 'cw-new', { autoSubmit: 'on' }, () => {
          throw new Error('建行失败');
        }),
      ).toThrowError('建行失败');

      expect(policyOf('cw-new')).toBeUndefined();
    });
  });
});
