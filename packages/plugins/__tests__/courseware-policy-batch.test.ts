import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  COURSEWARE_POLICY_BATCH_LIMIT,
  applyCoursewarePolicyBatch,
  normalizeCoursewarePolicyBatchIds,
  updateCoursewarePolicies,
} from '../courseware-policy-batch.js';

/**
 * P3-c：批量策略写入。
 * 关键契约：全有或全无、4 个固定动作、放开 https 必须显式确认、no-op 计入 unchanged。
 */
describe('courseware-policy-batch', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = new Database(':memory:');
    db.exec(`
      CREATE TABLE courseware (
        id TEXT PRIMARY KEY,
        uuid TEXT NOT NULL,
        name TEXT NOT NULL,
        auto_submit_policy TEXT NOT NULL DEFAULT 'off',
        network_policy TEXT NOT NULL DEFAULT 'self'
      );
    `);
  });

  afterEach(() => db.close());

  const insert = (id: string, autoSubmit: 'on' | 'off' = 'off', network: 'self' | 'https' = 'self') =>
    db
      .prepare('INSERT INTO courseware (id, uuid, name, auto_submit_policy, network_policy) VALUES (?, ?, ?, ?, ?)')
      .run(id, `uuid-${id}`, `课件 ${id}`, autoSubmit, network);

  const policyOf = (id: string) =>
    db.prepare('SELECT auto_submit_policy, network_policy FROM courseware WHERE id = ?').get(id) as {
      auto_submit_policy: string;
      network_policy: string;
    };

  it('auto-submit-off 只收紧自动提交，网络范围保持原值', () => {
    insert('a', 'on', 'https');
    insert('b', 'off', 'https');

    const result = applyCoursewarePolicyBatch(db, { ids: ['a', 'b'], action: 'auto-submit-off' });

    expect(result.updatedIds).toEqual(['a']);
    expect(result.unchangedIds).toEqual(['b']);
    expect(policyOf('a')).toEqual({ auto_submit_policy: 'off', network_policy: 'https' });
    expect(policyOf('b')).toEqual({ auto_submit_policy: 'off', network_policy: 'https' });
    expect(result.changes.find((change) => change.id === 'a')).toMatchObject({
      before: { autoSubmit: 'on', network: 'https' },
      after: { autoSubmit: 'off', network: 'https' },
    });
  });

  it('tighten 同时收紧两个字段，并把已达标行放进 unchangedIds', () => {
    insert('a', 'on', 'https');
    insert('b', 'off', 'self');

    const result = applyCoursewarePolicyBatch(db, { ids: ['a', 'b'], action: 'tighten' });

    expect(result.updatedIds).toEqual(['a']);
    expect(result.unchangedIds).toEqual(['b']);
    expect(policyOf('a')).toEqual({ auto_submit_policy: 'off', network_policy: 'self' });
  });

  it('network-https 缺少 confirmEscalation 时 400，且不写库', () => {
    insert('a', 'on', 'self');

    expect(() => applyCoursewarePolicyBatch(db, { ids: ['a'], action: 'network-https' })).toThrowError(
      /confirmEscalation/,
    );
    try {
      applyCoursewarePolicyBatch(db, { ids: ['a'], action: 'network-https' });
    } catch (error) {
      expect((error as { status?: number }).status).toBe(400);
      expect((error as { code?: string }).code).toBe('COURSEWARE_ESCALATION_CONFIRMATION_REQUIRED');
    }
    expect(policyOf('a')).toEqual({ auto_submit_policy: 'on', network_policy: 'self' });
  });

  it('network-https 带确认后只放开网络范围，不动自动提交', () => {
    insert('a', 'on', 'self');

    const result = applyCoursewarePolicyBatch(db, {
      ids: ['a'],
      action: 'network-https',
      confirmEscalation: true,
    });

    expect(result.updatedIds).toEqual(['a']);
    expect(policyOf('a')).toEqual({ auto_submit_policy: 'on', network_policy: 'https' });
  });

  it('任一 id 不存在时整批失败（409 + missing），已存在的行也不写', () => {
    insert('a', 'on', 'https');
    insert('b', 'on', 'https');

    try {
      applyCoursewarePolicyBatch(db, { ids: ['a', 'ghost', 'b'], action: 'tighten' });
      throw new Error('should have thrown');
    } catch (error) {
      expect((error as { status?: number }).status).toBe(409);
      expect((error as { code?: string }).code).toBe('COURSEWARE_BATCH_MISSING_IDS');
      expect((error as { missing?: string[] }).missing).toEqual(['ghost']);
    }
    expect(policyOf('a')).toEqual({ auto_submit_policy: 'on', network_policy: 'https' });
    expect(policyOf('b')).toEqual({ auto_submit_policy: 'on', network_policy: 'https' });
  });

  it('ids 去重、空数组与超限分别兜住', () => {
    insert('a', 'on', 'self');
    expect(normalizeCoursewarePolicyBatchIds([' a ', 'a', '', 'a'])).toEqual(['a']);

    const result = updateCoursewarePolicies(db, ['a', 'a'], { autoSubmit: 'off' });
    expect(result.ids).toEqual(['a']);
    expect(result.updatedIds).toEqual(['a']);

    expect(() => normalizeCoursewarePolicyBatchIds([])).toThrowError(/at least one/);
    expect(() => normalizeCoursewarePolicyBatchIds('a')).toThrowError(/must be an array/);
    expect(() => normalizeCoursewarePolicyBatchIds([1])).toThrowError(/strings/);
    const tooMany = Array.from({ length: COURSEWARE_POLICY_BATCH_LIMIT + 1 }, (_, index) => `id-${index}`);
    expect(() => normalizeCoursewarePolicyBatchIds(tooMany)).toThrowError(/split the batch/);
  });

  it('未知动作 400，且带上可用动作清单', () => {
    insert('a');
    expect(() => applyCoursewarePolicyBatch(db, { ids: ['a'], action: 'network-all' })).toThrowError(
      /auto-submit-off, network-self, tighten, network-https/,
    );
    expect(() => applyCoursewarePolicyBatch(db, { ids: ['a'], action: 'network-all' })).toThrowError(
      /action must be one of/,
    );
  });

  it('单条 PATCH 走的 updateCoursewarePolicies 与批量同口径', () => {
    insert('a', 'off', 'https');
    const result = updateCoursewarePolicies(db, ['a'], { network: 'self' });
    expect(result.updatedIds).toEqual(['a']);
    expect(policyOf('a')).toEqual({ auto_submit_policy: 'off', network_policy: 'self' });
  });
});
