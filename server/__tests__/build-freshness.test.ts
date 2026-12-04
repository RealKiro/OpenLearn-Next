import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assessBuildFreshness,
  BUILD_STAMP_FILENAME,
  detectBuildFreshness,
  locateBundledDist,
  normalizeCommit,
  readBuildStamp,
  readSourceCommit,
  warnIfStaleBuild,
} from '../security/build-freshness.js';

describe('build-freshness (Issue IL06ZQ)', () => {
  let root: string;
  let distDir: string;
  let entry: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'ol-freshness-'));
    distDir = join(root, 'dist');
    mkdirSync(distDir, { recursive: true });
    entry = join(distDir, 'server.cjs');
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  function writeStamp(commit: string, version = '0.8.0'): void {
    mkdirSync(distDir, { recursive: true });
    writeFileSync(
      join(distDir, BUILD_STAMP_FILENAME),
      JSON.stringify({ version, commit, builtAt: '2026-12-03T00:00:00.000Z' }),
      'utf-8',
    );
  }

  describe('normalizeCommit', () => {
    it('裁成 7 位并小写化', () => {
      expect(normalizeCommit('ABCDEF0123456789')).toBe('abcdef0');
      expect(normalizeCommit(' 88fbc25\n')).toBe('88fbc25');
    });

    it('非 7–40 位十六进制或空值返回空串', () => {
      expect(normalizeCommit('abc')).toBe('');
      expect(normalizeCommit('zzzzzzz')).toBe('');
      expect(normalizeCommit(null)).toBe('');
      expect(normalizeCommit(undefined)).toBe('');
      expect(normalizeCommit(12345)).toBe('');
    });
  });

  describe('assessBuildFreshness', () => {
    it('两侧同 commit（大小写/长度不同也算同一提交）→ fresh', () => {
      const result = assessBuildFreshness('ABCDEF0123456789', 'abcdef0');
      expect(result.status).toBe('fresh');
      expect(result.buildCommit).toBe('abcdef0');
      expect(result.sourceCommit).toBe('abcdef0');
    });

    it('commit 不同 → stale，且保留两侧短哈希便于排障', () => {
      const result = assessBuildFreshness('aaaaaaa', 'bbbbbbb');
      expect(result.status).toBe('stale');
      expect(result.reason).toBe('commit-mismatch');
      expect(result.buildCommit).toBe('aaaaaaa');
      expect(result.sourceCommit).toBe('bbbbbbb');
    });

    it('缺少 stamp commit → unknown，不误报', () => {
      expect(assessBuildFreshness('', 'bbbbbbb')).toMatchObject({
        status: 'unknown',
        reason: 'no-stamp',
      });
    });

    it('缺少源码 HEAD（npm 包安装等无 git 场景）→ unknown，不阻断', () => {
      expect(assessBuildFreshness('aaaaaaa', '')).toMatchObject({
        status: 'unknown',
        reason: 'no-git',
      });
    });
  });

  describe('readBuildStamp', () => {
    it('读取合法 stamp', () => {
      writeStamp('abcdef0');
      expect(readBuildStamp(distDir)).toEqual({
        version: '0.8.0',
        commit: 'abcdef0',
        builtAt: '2026-12-03T00:00:00.000Z',
      });
    });

    it('文件缺失、JSON 损坏或字段不全一律返回 null', () => {
      expect(readBuildStamp(distDir)).toBeNull();

      writeFileSync(join(distDir, BUILD_STAMP_FILENAME), '{ broken', 'utf-8');
      expect(readBuildStamp(distDir)).toBeNull();

      writeFileSync(join(distDir, BUILD_STAMP_FILENAME), JSON.stringify({ version: '0.8.0' }), 'utf-8');
      expect(readBuildStamp(distDir)).toBeNull();
    });
  });

  describe('readSourceCommit', () => {
    it('使用注入的 git 读取器并规范化', () => {
      expect(readSourceCommit(root, () => ' A1B2C3D4E5\n')).toBe('a1b2c3d');
    });

    it('git 不可用（非仓库）→ 空串', () => {
      expect(
        readSourceCommit(root, () => {
          throw new Error('not a git repository');
        }),
      ).toBe('');
    });
  });

  describe('locateBundledDist', () => {
    it('仅识别 dist/server.cjs（兼容 Windows 分隔符）', () => {
      expect(locateBundledDist('/repo/dist/server.cjs')).toBe('/repo/dist');
      expect(locateBundledDist('C:\\repo\\dist\\server.cjs')).toBe('C:\\repo\\dist');
      expect(locateBundledDist('/repo/server.ts')).toBeNull();
      expect(locateBundledDist(undefined)).toBeNull();
    });
  });

  describe('detectBuildFreshness', () => {
    it('源码直跑（未打包）→ unknown / not-bundled', () => {
      expect(
        detectBuildFreshness({ entry: join(root, 'server.ts'), rootDir: root, runGit: () => 'bbbbbbb' }),
      ).toMatchObject({ status: 'unknown', reason: 'not-bundled' });
    });

    it('打包但没有 stamp（旧产物）→ unknown / no-stamp', () => {
      expect(detectBuildFreshness({ entry, rootDir: root, runGit: () => 'bbbbbbb' })).toMatchObject({
        status: 'unknown',
        reason: 'no-stamp',
      });
    });

    it('stamp 与当前 HEAD 一致 → fresh', () => {
      writeStamp('abcdef0');
      expect(detectBuildFreshness({ entry, rootDir: root, runGit: () => 'abcdef0' })).toMatchObject({
        status: 'fresh',
        buildCommit: 'abcdef0',
        sourceCommit: 'abcdef0',
      });
    });

    it('stamp 落后于当前 HEAD → stale', () => {
      writeStamp('aaaaaaa');
      expect(detectBuildFreshness({ entry, rootDir: root, runGit: () => 'bbbbbbb' })).toMatchObject({
        status: 'stale',
        buildCommit: 'aaaaaaa',
        sourceCommit: 'bbbbbbb',
      });
    });
  });

  describe('warnIfStaleBuild', () => {
    it('陈旧产物打印醒目告警，给出 pnpm build 指引', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      writeStamp('aaaaaaa');

      const result = warnIfStaleBuild({ entry, rootDir: root, runGit: () => 'bbbbbbb' });

      expect(result.status).toBe('stale');
      expect(warn).toHaveBeenCalledTimes(1);
      const message = String(warn.mock.calls[0][0]);
      expect(message).toContain('[STALE BUILD]');
      expect(message).toContain('pnpm build');
    });

    it('新鲜产物不打印任何告警', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      writeStamp('aaaaaaa');

      expect(warnIfStaleBuild({ entry, rootDir: root, runGit: () => 'aaaaaaa' }).status).toBe('fresh');
      expect(warn).not.toHaveBeenCalled();
    });
  });
});
