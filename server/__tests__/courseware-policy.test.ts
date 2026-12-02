import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { kernelContainer } from '../../packages/core/kernel/index.js';
import {
  DEFAULT_COURSEWARE_AUTO_SUBMIT_POLICY,
  DEFAULT_COURSEWARE_NETWORK_POLICY,
  resolveCoursewarePolicy,
  resolveCoursewarePolicyFromRow,
} from '../services/courseware-policy.js';
import { applyCoursewarePolicies, listCoursewarePolicies } from '../../scripts/backfill-courseware-policies.mjs';

/**
 * 迁移 086：课件策略默认值与回填脚本。
 *
 * 收紧默认值是这个迁移的核心承诺（存量课件不再默认自动提交/放行外网），
 * 回填脚本则是把老行为显式恢复的唯一受支持路径 —— 两者一起测。
 */
describe('courseware bridge policies (migration 084)', () => {
  const db = kernelContainer.db;
  const now = Date.now();
  const legacyId = 'cw-policy-legacy';
  const legacyUuid = 'uuid-policy-legacy';
  const optInId = 'cw-policy-optin';
  const optInUuid = 'uuid-policy-optin';

  beforeAll(() => {
    // 走老插入路径（不写策略列）：模拟存量课件
    db.prepare(
      'INSERT OR REPLACE INTO courseware (id, uuid, name, type, entry, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(legacyId, legacyUuid, 'Legacy 课件', 'html', 'index.html', now);
    db.prepare(
      'INSERT OR REPLACE INTO courseware (id, uuid, name, type, entry, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(optInId, optInUuid, 'Opt-in 课件', 'html', 'index.html', now + 1);
    db.prepare('UPDATE courseware SET auto_submit_policy = ?, network_policy = ? WHERE id = ?').run(
      'on',
      'https',
      optInId,
    );
  });

  afterAll(() => {
    db.prepare('DELETE FROM courseware WHERE id IN (?, ?)').run(legacyId, optInId);
  });

  it('存量课件默认收紧为 off + self', () => {
    const byId = resolveCoursewarePolicy(db, legacyId);
    expect(byId).toMatchObject({
      coursewareId: legacyId,
      autoSubmit: 'off',
      network: 'self',
      storedAutoSubmit: 'off',
      storedNetwork: 'self',
    });
    expect(DEFAULT_COURSEWARE_AUTO_SUBMIT_POLICY).toBe('off');
    expect(DEFAULT_COURSEWARE_NETWORK_POLICY).toBe('self');
  });

  it('显式开启后按 id / uuid 都能读到 on + https', () => {
    const byId = resolveCoursewarePolicy(db, optInId);
    expect(byId.coursewareId).toBe(optInId);
    expect(byId.autoSubmit).toBe('on');
    expect(byId.network).toBe('https');

    const byUuid = resolveCoursewarePolicy(db, optInUuid);
    expect(byUuid.coursewareId).toBe(optInId);
    expect(byUuid.autoSubmit).toBe('on');
    expect(byUuid.network).toBe('https');
  });

  it('未知 id（内联课件首次直出）回落默认值并回显传入标识', () => {
    const policy = resolveCoursewarePolicy(db, 'inline-not-registered-yet');
    expect(policy.coursewareId).toBe('inline-not-registered-yet');
    expect(policy.autoSubmit).toBe('off');
    expect(policy.network).toBe('self');
    expect(policy.storedAutoSubmit).toBeNull();
    expect(policy.storedNetwork).toBeNull();
  });

  it('库中非法值 / 空值按默认处理', () => {
    expect(resolveCoursewarePolicyFromRow('x', { auto_submit_policy: 'bogus', network_policy: 'all' })).toMatchObject({
      autoSubmit: 'off',
      network: 'self',
      storedAutoSubmit: null,
      storedNetwork: null,
    });
    expect(resolveCoursewarePolicyFromRow('x', null)).toMatchObject({ autoSubmit: 'off', network: 'self' });
  });

  it('回填脚本默认 dry-run 不写库，--apply 只改指定 uuid', () => {
    const before = resolveCoursewarePolicy(db, legacyId);

    const dry = applyCoursewarePolicies(db, { autoSubmit: 'on', network: 'https', uuid: legacyUuid, dryRun: true });
    expect((dry.targets as { id: string }[]).map((row) => row.id)).toEqual([legacyId]);
    expect(resolveCoursewarePolicy(db, legacyId).autoSubmit).toBe(before.autoSubmit);

    applyCoursewarePolicies(db, { autoSubmit: 'on', network: 'https', uuid: legacyUuid, dryRun: false });
    const after = resolveCoursewarePolicy(db, legacyId);
    expect(after.autoSubmit).toBe('on');
    expect(after.network).toBe('https');

    // 作用域外（opt-in 课件）不受影响；随后把 legacy 还原，便于独立重跑
    expect(resolveCoursewarePolicy(db, optInId).autoSubmit).toBe('on');
    applyCoursewarePolicies(db, { autoSubmit: 'off', network: 'self', uuid: legacyUuid, dryRun: false });
  });

  it('回填脚本拒绝非法策略值且不改库', () => {
    // 运行时校验：命令行传进来的值不受类型约束
    // @ts-expect-error 非法 auto-submit
    expect(() => applyCoursewarePolicies(db, { autoSubmit: 'maybe', dryRun: false })).toThrow(/auto-submit/);
    // @ts-expect-error 非法 network
    expect(() => applyCoursewarePolicies(db, { network: 'all', dryRun: false })).toThrow(/network/);
    expect(() => applyCoursewarePolicies(db, { dryRun: false })).toThrow(/--auto-submit/);
  });

  it('list 返回课件策略行', () => {
    const rows = listCoursewarePolicies(db) as { id: string; auto_submit_policy: string; network_policy: string }[];
    const row = rows.find((item) => item.id === optInId);
    expect(row).toMatchObject({ auto_submit_policy: 'on', network_policy: 'https' });
  });
});
