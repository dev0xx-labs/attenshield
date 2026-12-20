#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ICONS_DIR = path.resolve(__dirname, "../extension/icons");

// Minimal CRC32 table for PNG chunks
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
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

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// Signed distance to a rounded box centered at (0,0)
function sdRoundRect(x, y, bx, by, r) {
  const dx = Math.abs(x) - bx + r;
  const dy = Math.abs(y) - by + r;
  return (
    Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) +
    Math.min(Math.max(dx, dy), 0) -
    r
  );
}

// Signed distance to a line segment from (ax, ay) to (bx, by)
function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = Math.max(
    0,
    Math.min(1, (pax * bax + pay * bay) / (bax * bax + bay * bay))
  );
  return Math.hypot(pax - bax * h, pay - bay * h);
}

// Inside-shield test in normalized [-1, 1] coordinates
function shieldSDF(nx, ny) {
  // Shield top: y = -0.68 + 0.14 * |x|
  // Sides: |x| <= 0.62 for y <= 0.05, then quadratic taper to tip (0, 0.78)
  const ax = Math.abs(nx);
  const topY = -0.68 + 0.16 * ax;
  if (ny < topY) {
    return topY - ny;
  }
  if (ny > 0.78) {
    return Math.hypot(ax, ny - 0.78);
  }
  let maxX;
  if (ny <= 0.04) {
    maxX = 0.62;
  } else {
    const t = (ny - 0.04) / (0.78 - 0.04);
    maxX = 0.62 * (1 - t * t);
  }
  const dx = ax - maxX;
  const dTop = topY - ny;
  const dBot = ny - 0.78;
  return Math.max(dx, dTop, dBot);
}

function blend(dst, r, g, b, a) {
  const alpha = Math.max(0, Math.min(1, a));
  const inv = 1 - alpha;
  dst[0] = dst[0] * inv + r * alpha;
  dst[1] = dst[1] * inv + g * alpha;
  dst[2] = dst[2] * inv + b * alpha;
  dst[3] = Math.min(1, dst[3] + alpha * (1 - dst[3]));
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const samples = 4; // 4x4 supersampling for crisp edges
  const invS = 1 / samples;

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let accR = 0;
      let accG = 0;
      let accB = 0;
      let accA = 0;

      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const u = ((px + (sx + 0.5) * invS) / size) * 2 - 1;
          const v = ((py + (sy + 0.5) * invS) / size) * 2 - 1;

          const col = [0, 0, 0, 0];

          // Outer dark obsidian rounded square
          const bgDist = sdRoundRect(u, v, 0.94, 0.94, 0.28);
          if (bgDist <= 0) {
            // Subtle vertical dark slate gradient
            const grad = (v + 1) * 0.5;
            const r = 13 + grad * 8;
            const g = 18 + grad * 10;
            const b = 30 + grad * 16;
            blend(col, r, g, b, 1);
          }

          // Subtle inner border
          if (bgDist <= 0 && bgDist > -0.06) {
            blend(col, 59, 130, 246, 0.32);
          }

          // Shield silhouette
          const sDist = shieldSDF(u, v);
          if (sDist <= 0) {
            const gT = (v + 0.7) / 1.5;
            const sr = 29 + gT * 10;
            const sg = 78 + gT * 42;
            const sb = 216 + gT * 30;
            blend(col, sr, sg, sb, 1);

            // Inner dark shield core
            if (sDist < -0.1) {
              blend(col, 11, 16, 28, 0.88);
            }
          }

          // Crisp geometric "X" inside shield
          const stroke = size <= 16 ? 0.105 : 0.088;
          const d1 = sdSegment(u, v, -0.25, -0.22, 0.25, 0.28);
          const d2 = sdSegment(u, v, 0.25, -0.22, -0.25, 0.28);
          if (Math.min(d1, d2) <= stroke) {
            blend(col, 248, 250, 252, 1);
          }

          accR += col[0];
          accG += col[1];
          accB += col[2];
          accA += col[3];
        }
      }

      const n = samples * samples;
      const idx = (py * size + px) * 4;
      rgba[idx] = Math.round(accR / n);
      rgba[idx + 1] = Math.round(accG / n);
      rgba[idx + 2] = Math.round(accB / n);
      rgba[idx + 3] = Math.round((accA / n) * 255);
    }
  }

  return encodePng(size, size, rgba);
}

fs.mkdirSync(ICONS_DIR, { recursive: true });
for (const size of [16, 48, 128]) {
  const png = renderIcon(size);
  const outPath = path.join(ICONS_DIR, `icon${size}.png`);
  fs.writeFileSync(outPath, png);
  console.log(`Generated ${path.relative(process.cwd(), outPath)} (${png.length} bytes)`);
}
