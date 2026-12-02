#!/usr/bin/env node
/**
 * 把 stage-runtime.mjs 产出的运行目录打成 tar.gz / zip。
 *
 * 不依赖系统 tar/zip：Windows runner 的 Git Bash 有 tar 但不一定有 zip，macOS/Linux
 * 又各有差异。这里用 Node 内置 zlib 直接写 tar（PAX 扩展头处理长路径）与 zip，
 * 让三种 runner 产出同一套命名与校验口径。
 *
 * 时间戳固定为 0（tar）/ 1980-01-01（zip）以保证可复现；真实构建时间放在
 * build-info.json 里，不混进归档头。
 *
 * 用法：
 *   node scripts/ci/pack-bundle.mjs \
 *     --stage=dist/release/stage-linux-x64 \
 *     --base=openlearn-next-0.8.0-linux-x64 \
 *     --formats=tar.gz,zip --out=dist/release
 */
import { existsSync, mkdirSync, createWriteStream, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { createGzip, deflateRawSync } from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function getArg(name, fallback) {
  const prefix = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
}

function walk(dir, base = dir) {
  const entries = [];
  for (const name of readdirSync(dir).sort()) {
    const absPath = join(dir, name);
    // 跟随符号链接：pnpm deploy 可能留下指向包内目录的链接，zip 对符号链接支持不一致。
    let stat;
    try {
      stat = statSync(absPath);
    } catch {
      continue;
    }
    const relPath = absPath
      .slice(base.length + 1)
      .split(sep)
      .join('/');
    if (stat.isDirectory()) {
      entries.push({ relPath, absPath, mode: stat.mode, isDir: true });
      entries.push(...walk(absPath, base));
    } else if (stat.isFile()) {
      entries.push({ relPath, absPath, mode: stat.mode, isDir: false });
    }
  }
  return entries;
}

function octal(value, size) {
  return Buffer.from(
    value
      .toString(8)
      .padStart(size - 1, '0')
      .slice(-(size - 1)) + '\0',
    'ascii',
  );
}

function tarHeader(name, size, mode, isDir, paxPath, typeFlag) {
  const header = Buffer.alloc(512, 0);
  // PAX 记录会覆盖下一个 header 的 path；占位名本身只要短且合法即可。
  const storeName = paxPath ? 'PaxHeader/entry' : name;
  let prefix = '';
  let finalName = storeName;

  if (!paxPath && Buffer.byteLength(storeName) > 100) {
    const slash = storeName.lastIndexOf('/');
    if (slash > 0 && slash < 100 && Buffer.byteLength(storeName.slice(slash + 1)) <= 100) {
      prefix = storeName.slice(0, slash);
      finalName = storeName.slice(slash + 1);
    }
  }
  if (Buffer.byteLength(finalName) > 100 || Buffer.byteLength(prefix) > 155) {
    throw new Error(`tar 路径过长且 PAX 未生效：${name}`);
  }

  header.write(finalName, 0, 100, 'utf8');
  octal(isDir ? 0o755 : mode & 0o777, 8).copy(header, 100);
  octal(0, 8).copy(header, 108);
  octal(0, 8).copy(header, 116);
  octal(size, 12).copy(header, 124);
  octal(0, 12).copy(header, 136);
  header.fill(0x20, 148, 156);
  header.write(typeFlag || (isDir ? '5' : '0'), 156, 1, 'ascii');
  header.write('', 157, 100, 'utf8');
  header.write('ustar\0', 257, 6, 'ascii');
  header.write('00', 263, 2, 'ascii');
  header.write('root', 265, 32, 'utf8');
  header.write('root', 297, 32, 'utf8');
  header.write(prefix, 345, 155, 'utf8');

  let checksum = 0;
  for (const byte of header) checksum += byte;
  header.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');
  return header;
}

function paxRecord(key, value) {
  let len = Buffer.byteLength(`${key}=${value}\n`) + 1;
  for (;;) {
    const record = `${len} ${key}=${value}\n`;
    const actual = Buffer.byteLength(record);
    if (actual === len) return Buffer.from(record, 'utf8');
    len += actual - len;
  }
}

function pad512(size) {
  return (512 - (size % 512)) % 512;
}

async function* tarChunks(entries) {
  for (const entry of entries) {
    const needsPax = Buffer.byteLength(entry.relPath) > 100 || !/^[\x20-\x7e]*$/.test(entry.relPath);
    if (needsPax) {
      const record = paxRecord('path', entry.relPath);
      yield tarHeader('PaxHeader/pax', record.length, 0o644, false, false, 'x');
      yield record;
      yield Buffer.alloc(pad512(record.length));
    }
    const size = entry.isDir ? 0 : statSync(entry.absPath).size;
    yield tarHeader(entry.relPath, size, entry.mode, entry.isDir, needsPax);
    if (entry.isDir) continue;
    yield readFileSync(entry.absPath);
    const padding = pad512(size);
    if (padding) yield Buffer.alloc(padding);
  }
  yield Buffer.alloc(1024);
}

function crc32(buffer) {
  let table = crc32.table;
  if (!table) {
    table = new Uint32Array(256);
    for (let i = 0; i < 256; i += 1) {
      let c = i;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[i] = c >>> 0;
    }
    crc32.table = table;
  }
  let crc = 0xffffffff;
  for (const byte of buffer) crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function zipDosTime() {
  // 1980-01-01 00:00:00：固定值保证归档可复现。
  return { time: 0, date: 0x21 };
}

async function writeZip(entries, output) {
  const central = [];
  let bytesWritten = 0;
  const stream = createWriteStream(output);
  const write = async (buffer) => {
    if (!stream.write(buffer)) {
      await new Promise((resolvePromise, reject) => {
        stream.once('drain', resolvePromise);
        stream.once('error', reject);
      });
    }
  };

  for (const entry of entries.filter((e) => !e.isDir)) {
    const name = Buffer.from(entry.relPath, 'utf8');
    const raw = readFileSync(entry.absPath);
    const compressedRaw = deflateRawSync(raw, { level: 6 });
    const useDeflate = compressedRaw.length < raw.length;
    const body = useDeflate ? compressedRaw : raw;
    const crc = crc32(raw);
    const { time, date } = zipDosTime();

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(useDeflate ? 8 : 0, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);

    // central 中的 offset 必须记录 local header 在文件中的起点。
    const localOffset = bytesWritten;
    await write(local);
    await write(name);
    await write(body);
    bytesWritten += local.length + name.length + body.length;

    const item = Buffer.alloc(46);
    item.writeUInt32LE(0x02014b50, 0);
    item.writeUInt16LE(0x031e, 4);
    item.writeUInt16LE(20, 6);
    item.writeUInt16LE(0x0800, 8);
    item.writeUInt16LE(useDeflate ? 8 : 0, 10);
    item.writeUInt16LE(time, 12);
    item.writeUInt16LE(date, 14);
    item.writeUInt32LE(crc, 16);
    item.writeUInt32LE(body.length, 20);
    item.writeUInt32LE(raw.length, 24);
    item.writeUInt16LE(name.length, 28);
    item.writeUInt16LE(0, 30);
    item.writeUInt16LE(0, 32);
    item.writeUInt16LE(0, 34);
    item.writeUInt16LE(0, 36);
    item.writeUInt32LE((entry.mode & 0o777) << 16, 38);
    item.writeUInt32LE(localOffset, 42);
    central.push({ header: item, name });
  }

  const centralSize = central.reduce((sum, item) => sum + item.header.length + item.name.length, 0);
  const centralOffset = bytesWritten;
  for (const item of central) {
    await write(item.header);
    await write(item.name);
  }
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(central.length, 8);
  eocd.writeUInt16LE(central.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(centralOffset, 16);
  await write(eocd);
  stream.end();
  await new Promise((resolvePromise, reject) => {
    stream.once('finish', resolvePromise);
    stream.once('error', reject);
  });
}

const stageArg = getArg('stage');
if (!stageArg) throw new Error('缺少必填参数 --stage=<dir>');
const stageDir = resolve(stageArg);
const outDir = resolve(getArg('out', 'dist/release'));
const base = getArg('base', `openlearn-next-${basename(stageDir)}`);
const formats = (getArg('formats', 'tar.gz,zip') || '').split(',').filter(Boolean);

if (!existsSync(stageDir)) throw new Error(`--stage 目录不存在：${stageDir}`);
if (stageDir === ROOT || stageDir === dirname(ROOT)) throw new Error(`--stage 不能是仓库根目录：${stageDir}`);
if (formats.length === 0) throw new Error('至少指定一种格式：tar.gz / zip');
mkdirSync(outDir, { recursive: true });

const entries = walk(stageDir);
if (entries.length < 10) throw new Error(`stage 目录内容过少（${entries.length} 项），疑似 pnpm deploy 失败`);

const outputs = [];
if (formats.includes('tar.gz')) {
  const output = join(outDir, `${base}.tar.gz`);
  await pipeline(tarChunks(entries), createGzip({ level: 6 }), createWriteStream(output));
  outputs.push(output);
}
if (formats.includes('zip')) {
  const output = join(outDir, `${base}.zip`);
  await writeZip(entries, output);
  outputs.push(output);
}

for (const output of outputs) {
  console.log(`[pack] ${output} (${(statSync(output).size / 1024 / 1024).toFixed(1)} MiB)`);
}
