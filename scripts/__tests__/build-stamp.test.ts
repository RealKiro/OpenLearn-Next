import { describe, expect, it } from 'vitest';
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  makeBuildStamp,
  normalizeCommit,
  readCurrentCommit,
  readPlatformVersion,
  writeBuildStamp,
} from '../write-build-stamp.mjs';
import { readFileSync as readRootFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('write-build-stamp (Issue IL06ZQ)', () => {
  describe('normalizeCommit', () => {
    it('裁成 7 位小写；非法值回退空串', () => {
      expect(normalizeCommit('88FBC25ABCD')).toBe('88fbc25');
      expect(normalizeCommit('not-a-hash')).toBe('');
      expect(normalizeCommit(undefined)).toBe('');
    });
  });

  describe('makeBuildStamp', () => {
    it('保留版本与时间，commit 规范化', () => {
      expect(
        makeBuildStamp({
          version: '0.8.0',
          commit: '88FBC25ABCD',
          builtAt: '2026-12-03T00:00:00.000Z',
        }),
      ).toEqual({ version: '0.8.0', commit: '88fbc25', builtAt: '2026-12-03T00:00:00.000Z' });
    });
  });

  describe('readCurrentCommit', () => {
    it('用注入的 git 读取器取 commit', () => {
      expect(readCurrentCommit('/tmp/whatever', () => ' AABBCCDDEE\n')).toBe('aabbccd');
    });

    it('git 失败（非仓库）→ 空串，不阻断构建', () => {
      expect(
        readCurrentCommit('/tmp/whatever', () => {
          throw new Error('not a git repository');
        }),
      ).toBe('');
    });
  });

  describe('readPlatformVersion', () => {
    it('读取给定目录的 package.json.version', () => {
      const dir = mkdtempSync(join(tmpdir(), 'ol-stamp-'));
      try {
        writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'openlearn-next', version: '9.9.9' }));
        expect(readPlatformVersion(dir)).toBe('9.9.9');
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it('package.json 缺失 → 空串', () => {
      const dir = mkdtempSync(join(tmpdir(), 'ol-stamp-'));
      try {
        expect(readPlatformVersion(dir)).toBe('');
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  });

  describe('writeBuildStamp', () => {
    it('自动建目录并写入可解析的 JSON', () => {
      const dir = mkdtempSync(join(tmpdir(), 'ol-stamp-'));
      try {
        const target = join(dir, 'dist', 'build-stamp.json');
        writeBuildStamp(target, { version: '0.8.0', commit: 'abcdef0', builtAt: '2026-12-03T00:00:00.000Z' });
        expect(JSON.parse(readFileSync(target, 'utf-8'))).toEqual({
          version: '0.8.0',
          commit: 'abcdef0',
          builtAt: '2026-12-03T00:00:00.000Z',
        });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  });

  describe('构建接线守卫', () => {
    it('pnpm build 必须调用 stamp 脚本，且 stamp 必须随包发布', () => {
      const pkg = JSON.parse(readRootFileSync(resolve(__dirname, '../../package.json'), 'utf-8'));
      expect(pkg.scripts.build).toContain('scripts/write-build-stamp.mjs');
      expect(pkg.files).toContain('dist/build-stamp.json');
    });
  });
});
