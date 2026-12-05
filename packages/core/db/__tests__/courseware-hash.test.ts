import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  hashCoursewareDirectory,
  hashCoursewareEntries,
  hashCoursewareFile,
  hashCoursewareZipEntries,
  isIgnoredHashPath,
  normalizeHashPath,
} from '../courseware-hash.js';

describe('courseware-hash', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-hash-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('路径规范化统一分隔符并保留大小写', () => {
    expect(normalizeHashPath('.\\sub\\Main.HTML')).toBe('sub/Main.HTML');
    expect(normalizeHashPath('./a/b.html')).toBe('a/b.html');
    expect(normalizeHashPath('  ')).toBe('');
  });

  it('忽略打包器垃圾文件与空目录', () => {
    expect(isIgnoredHashPath('__MACOSX/._index.html')).toBe(true);
    expect(isIgnoredHashPath('assets/.DS_Store')).toBe(true);
    expect(isIgnoredHashPath('Thumbs.db')).toBe(true);
    expect(isIgnoredHashPath('index.html')).toBe(false);
    expect(isIgnoredHashPath('')).toBe(true);
  });

  it('条目顺序不影响结果，但内容或路径变化会改变哈希', () => {
    const a = { path: 'a.html', content: Buffer.from('A') };
    const b = { path: 'b/b.js', content: Buffer.from('B') };
    const forward = hashCoursewareEntries([a, b]);
    const backward = hashCoursewareEntries([b, a]);
    expect(forward).toBe(backward);
    expect(forward).toMatch(/^[0-9a-f]{64}$/);

    expect(hashCoursewareEntries([a, { path: 'b/b.js', content: Buffer.from('C') }])).not.toBe(forward);
    expect(hashCoursewareEntries([a, { path: 'b/B.js', content: Buffer.from('B') }])).not.toBe(forward);
  });

  it('全部条目被忽略时返回 null，不写空哈希', () => {
    expect(hashCoursewareEntries([{ path: '__MACOSX/x', content: Buffer.from('x') }])).toBeNull();
    expect(hashCoursewareEntries([])).toBeNull();
  });

  it('单 HTML 与「只含同名文件的 ZIP」算出同一哈希', () => {
    const content = Buffer.from('<html>same</html>');
    const fileHash = hashCoursewareFile('lesson.html', content);
    const zipHash = hashCoursewareZipEntries([{ path: 'lesson.html', content }]);
    expect(fileHash).toBe(zipHash);
  });

  it('目录哈希与内存树哈希一致，并跳过 __MACOSX/.DS_Store', () => {
    fs.mkdirSync(path.join(dir, 'assets'));
    fs.writeFileSync(path.join(dir, 'index.html'), 'index');
    fs.writeFileSync(path.join(dir, 'assets', 'app.js'), 'js');
    fs.mkdirSync(path.join(dir, '__MACOSX'));
    fs.writeFileSync(path.join(dir, '__MACOSX', '._index.html'), 'junk');
    fs.writeFileSync(path.join(dir, '.DS_Store'), 'junk');

    const fromDisk = hashCoursewareDirectory(dir);
    const fromMemory = hashCoursewareZipEntries([
      { path: 'index.html', content: Buffer.from('index') },
      { path: 'assets/app.js', content: Buffer.from('js') },
      { path: '__MACOSX/._index.html', content: Buffer.from('junk') },
    ]);
    expect(fromDisk).toBe(fromMemory);
    expect(fromDisk).toMatch(/^[0-9a-f]{64}$/);
  });

  it('目录不存在或只有垃圾文件时返回 null', () => {
    expect(hashCoursewareDirectory(path.join(dir, 'missing'))).toBeNull();
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-hash-empty-'));
    try {
      fs.writeFileSync(path.join(empty, '.DS_Store'), 'x');
      expect(hashCoursewareDirectory(empty)).toBeNull();
    } finally {
      fs.rmSync(empty, { recursive: true, force: true });
    }
  });

  it('散列算法固定为 SHA-256 且包含长度前缀（防拼接碰撞）', () => {
    const single = hashCoursewareEntries([{ path: 'a', content: Buffer.from('bc') }]) as string;
    const manual = crypto
      .createHash('sha256')
      .update('a\0', 'utf8')
      .update('2\0', 'utf8')
      .update(Buffer.from('bc'))
      .digest('hex');
    expect(single).toBe(manual);
  });
});
