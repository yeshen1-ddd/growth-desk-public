/**
 * 使用 Node.js 内置模块（zlib / fs / path）生成成长台 PWA PNG 图标（180 / 192 / 512）
 * 无任何第三方依赖。图形为深蓝渐变背景 + 三阶上升柱形与圆点（象征稳步成长）。
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ICONS_DIR = path.resolve(__dirname, '..', 'icons');

// 预计算 CRC32 查找表
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePNG(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;  // 位深 8-bit
  ihdr[9] = 6;  // RGBA
  ihdr[10] = 0; // 压缩方式
  ihdr[11] = 0; // 滤波方式
  ihdr[12] = 0; // 非隔行扫描

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // Filter type 0 (None)
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

// 圆角矩形有符号距离场（SDF）
function sdRoundRect(px, py, cx, cy, halfW, halfH, radius) {
  const dx = Math.abs(px - cx) - (halfW - radius);
  const dy = Math.abs(py - cy) - (halfH - radius);
  const outDist = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  const inDist = Math.min(Math.max(dx, dy), 0);
  return outDist + inDist - radius;
}

function sdCircle(px, py, cx, cy, r) {
  return Math.hypot(px - cx, py - cy) - r;
}

function renderIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const aa = 1.2 / size; // 归一化坐标抗锯齿宽度

  for (let y = 0; y < size; y++) {
    const ny = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const nx = (x + 0.5) / size;

      // 背景：深邃蓝青渐变（适配 iOS 主屏幕满铺与圆角裁切）
      const t = clamp(nx * 0.45 + ny * 0.65, 0, 1);
      let r = Math.round(24 + (37 - 24) * (1 - t) + 12 * (1 - ny));
      let g = Math.round(58 + (99 - 58) * (1 - t));
      let b = Math.round(138 + (235 - 138) * (1 - t));

      // 柔和的内部高光圆晕
      const glowDist = Math.hypot(nx - 0.28, ny - 0.22);
      const glow = Math.max(0, 1 - glowDist / 0.65) * 0.16;
      r = clamp(Math.round(r + 255 * glow), 0, 255);
      g = clamp(Math.round(g + 255 * glow), 0, 255);
      b = clamp(Math.round(b + 255 * glow), 0, 255);

      // 底部承托台横线（代表“台 / Desk”）
      const deskDist = sdRoundRect(nx, ny, 0.5, 0.76, 0.28, 0.028, 0.028);
      // 三根稳步上升的圆角柱（代表饮食/身体/求职与自我成长的积累）
      const bar1 = sdRoundRect(nx, ny, 0.31, 0.60, 0.055, 0.095, 0.032);
      const bar2 = sdRoundRect(nx, ny, 0.50, 0.525, 0.055, 0.17, 0.032);
      const bar3 = sdRoundRect(nx, ny, 0.69, 0.435, 0.055, 0.26, 0.032);
      const barsDist = Math.min(deskDist, bar1, bar2, bar3);

      // 左上角暖青色启明星圆点（代表目标与清晰方向）
      const dotDist = sdCircle(nx, ny, 0.31, 0.33, 0.052);

      const whiteAlpha = 1 - smoothstep(-aa, aa, barsDist);
      if (whiteAlpha > 0) {
        r = Math.round(r * (1 - whiteAlpha) + 255 * whiteAlpha);
        g = Math.round(g * (1 - whiteAlpha) + 255 * whiteAlpha);
        b = Math.round(b * (1 - whiteAlpha) + 255 * whiteAlpha);
      }

      const dotAlpha = 1 - smoothstep(-aa, aa, dotDist);
      if (dotAlpha > 0) {
        // 清爽薄荷绿点缀 (#34D399)
        r = Math.round(r * (1 - dotAlpha) + 52 * dotAlpha);
        g = Math.round(g * (1 - dotAlpha) + 211 * dotAlpha);
        b = Math.round(b * (1 - dotAlpha) + 153 * dotAlpha);
      }

      const idx = (y * size + x) * 4;
      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = 255;
    }
  }

  return encodePNG(size, size, buf);
}

fs.mkdirSync(ICONS_DIR, { recursive: true });

for (const size of [180, 192, 512]) {
  const outPath = path.join(ICONS_DIR, `icon-${size}.png`);
  const png = renderIcon(size);
  fs.writeFileSync(outPath, png);
  console.log(`已生成图标: ${path.relative(process.cwd(), outPath)} (${png.length} 字节)`);
}
