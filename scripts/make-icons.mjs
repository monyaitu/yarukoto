// アプリのアイコン（PNG）を作るスクリプト。外部ライブラリは使わない。
// 使い方: node scripts/make-icons.mjs  → public/icons/ に出力
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const BG = hex('#2f6fde');
const WHITE = hex('#ffffff');
const HEADER = hex('#1b4fa8');
const CELL = hex('#dbe5f8');
const DONE = hex('#2e9d63');
const WORK = hex('#b9bec5');

function inRoundRect(u, v, x0, y0, x1, y1, r) {
  if (u < x0 || u > x1 || v < y0 || v > y1) return false;
  const cx = Math.min(Math.max(u, x0 + r), x1 - r);
  const cy = Math.min(Math.max(v, y0 + r), y1 - r);
  return (u - cx) ** 2 + (v - cy) ** 2 <= r * r;
}

/** 0〜1 の座標 (u, v) の色 */
function colorAt(u, v) {
  // リング
  for (const rx of [0.36, 0.64]) {
    if (inRoundRect(u, v, rx - 0.025, 0.19, rx + 0.025, 0.32, 0.02)) return WHITE;
  }
  if (inRoundRect(u, v, 0.2, 0.25, 0.8, 0.8, 0.06)) {
    if (v < 0.37) return HEADER;
    // 3列 × 3行の枠
    const cols = 3;
    const rows = 3;
    const gx0 = 0.26, gx1 = 0.74, gy0 = 0.42, gy1 = 0.75, gap = 0.03;
    const cw = (gx1 - gx0 - gap * (cols - 1)) / cols;
    const ch = (gy1 - gy0 - gap * (rows - 1)) / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x0 = gx0 + c * (cw + gap);
        const y0 = gy0 + r * (ch + gap);
        if (inRoundRect(u, v, x0, y0, x0 + cw, y0 + ch, 0.012)) {
          if ((r === 0 && c === 0) || (r === 1 && c === 1)) return DONE;
          if (r === 2 && c === 2) return WORK;
          return CELL;
        }
      }
    }
    return WHITE;
  }
  return BG;
}

function makePng(size) {
  const SS = 4; // アンチエイリアス用のサンプル数（1辺）
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    const row = y * (size * 4 + 1);
    raw[row] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const [cr, cg, cb] = colorAt((x + (sx + 0.5) / SS) / size, (y + (sy + 0.5) / SS) / size);
          r += cr; g += cg; b += cb;
        }
      }
      const n = SS * SS;
      const i = row + 1 + x * 4;
      raw[i] = Math.round(r / n);
      raw[i + 1] = Math.round(g / n);
      raw[i + 2] = Math.round(b / n);
      raw[i + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const outDir = new URL('../public/icons/', import.meta.url);
mkdirSync(outDir, { recursive: true });
for (const [name, size] of [['icon-192.png', 192], ['icon-512.png', 512], ['apple-touch-icon.png', 180], ['favicon-32.png', 32]]) {
  writeFileSync(new URL(name, outDir), makePng(size));
  console.log(`作成: public/icons/${name} (${size}x${size})`);
}
