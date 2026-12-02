#!/usr/bin/env node
/**
 * 生成应用图标 PNG（鸿蒙的 icon / startWindowIcon 必须是位图，不能用矢量）。
 *
 * 为什么自己画而不是放一张设计稿：仓库里不放来源不明的二进制资源，图标只有
 * 「渐变底 + 翻开的书」三个图形，用几十行光栅化代码生成反而更可审计、可复现，
 * 也不需要在 CI 里额外安装 ImageMagick / sharp。
 *
 * 用法：
 *   node scripts/ci/gen-app-icon.mjs --size=216 \
 *     --out=mobile/harmony/AppScope/resources/base/media/app_icon.png [...多个 --out]
 *
 * 设计参数（与 Web 端品牌色一致）：
 *   背景 #2563EB → #7C3AED 对角渐变；书本前景 #FFFFFF / #DCE7FF；书脊 #93C5FD。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

function getArg(name, fallback) {
  const prefix = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
}

function getArgs(name) {
  const prefix = `--${name}=`;
  return process.argv.filter((a) => a.startsWith(prefix)).map((a) => a.slice(prefix.length));
}

/** CRC32（PNG 的每个 chunk 都要）。 */
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let c = -1;
  for (let i = 0; i < buffer.length; i += 1) {
    c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData), 0);
  return Buffer.concat([length, typeAndData, crc]);
}

/** 8bit RGBA 的 PNG 编码（filter 0，不逐行优化 —— 图标很小，压缩率无所谓）。 */
function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: RGBA
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // adaptive filtering
  ihdr[12] = 0; // no interlace
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function mix(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

/** 点是否在多边形内（射线法），用于书本的两片页。 */
function inPolygon(px, py, points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const [xi, yi] = points[i];
    const [xj, yj] = points[j];
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

const BG_FROM = [37, 99, 235];
const BG_TO = [124, 58, 237];
const PAGE_LEFT = [255, 255, 255];
const PAGE_RIGHT = [220, 231, 255];
const SPINE = [147, 197, 253];

/**
 * 归一化坐标下的图形（0..1），与 Android 的 vector 前景保持同一造型。
 *
 * 关键几何约束：**书脊一侧必须低于外侧边缘**。第一版把书脊画成上凸，两条上边
 * 在中间交汇成「Λ」，整体立刻读成一个立方体/棱镜，而不是一本翻开的书。
 */
const LEFT_PAGE = [
  [0.185, 0.355],
  [0.475, 0.395],
  [0.475, 0.72],
  [0.185, 0.675],
];
const RIGHT_PAGE = [
  [0.525, 0.395],
  [0.815, 0.355],
  [0.815, 0.675],
  [0.525, 0.72],
];
const SPINE_BAR = [
  [0.475, 0.395],
  [0.525, 0.395],
  [0.525, 0.72],
  [0.475, 0.72],
];

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const samples = 3; // 3×3 超采样，边缘不锯齿
  const weight = 1 / (samples * samples);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;

      for (let sy = 0; sy < samples; sy += 1) {
        for (let sx = 0; sx < samples; sx += 1) {
          const px = (x + (sx + 0.5) / samples) / size;
          const py = (y + (sy + 0.5) / samples) / size;

          // 背景对角渐变
          const t = Math.min(1, Math.max(0, (px + py) / 2));
          let color = mix(BG_FROM, BG_TO, t);
          if (inPolygon(px, py, SPINE_BAR)) color = SPINE;
          else if (inPolygon(px, py, LEFT_PAGE)) color = PAGE_LEFT;
          else if (inPolygon(px, py, RIGHT_PAGE)) color = PAGE_RIGHT;

          r += color[0] * weight;
          g += color[1] * weight;
          b += color[2] * weight;
          a += 255 * weight;
        }
      }

      const offset = (y * size + x) * 4;
      rgba[offset] = Math.round(r);
      rgba[offset + 1] = Math.round(g);
      rgba[offset + 2] = Math.round(b);
      rgba[offset + 3] = Math.round(a);
    }
  }
  return encodePng(size, size, rgba);
}

const size = Number(getArg('size', '216'));
const outs = getArgs('out');
if (!Number.isInteger(size) || size < 16 || size > 1024) {
  throw new Error(`--size 需要 16..1024 的整数，收到：${size}`);
}
if (outs.length === 0) {
  throw new Error('至少指定一个 --out=<png 路径>');
}

const png = renderIcon(size);
for (const out of outs) {
  const target = resolve(out);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, png);
  console.log(`[icon] ${size}x${size} → ${out} (${png.length} 字节)`);
}
