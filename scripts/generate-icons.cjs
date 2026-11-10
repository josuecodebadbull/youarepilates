// Renders LIBRE's app icons (the "L" grid mark) to PNG, with no image libraries:
// rounded rectangles rasterized with 4×4 supersampling and written with zlib.
//
//   node scripts/generate-icons.cjs
//
// The mark's pattern and colors match src/components/brand/LibreLogo.tsx.
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const MARK = ["#....", "#....", "#....", "#....", "#....", "#....", "#####"];
const GREEN = [0x1a, 0x59, 0x4e];
const CREAM = [0xfa, 0xf9, 0xf6];
const OFF_ALPHA = 0.14;

// Grid in the artwork's units: 72-unit tiles, 20-unit gaps, 14-unit corner radius.
const TILE = 72;
const GAP = 20;
const RADIUS = 14;
const GRID_W = 5 * TILE + 4 * GAP; // 440
const GRID_H = 7 * TILE + 6 * GAP; // 624

/** Is (px, py) inside a rounded rect? */
function inRoundRect(px, py, x, y, w, h, r) {
  if (px < x || py < y || px > x + w || py > y + h) return false;
  const cx = Math.min(Math.max(px, x + r), x + w - r);
  const cy = Math.min(Math.max(py, y + r), y + h - r);
  return (px - cx) ** 2 + (py - cy) ** 2 <= r * r;
}

/**
 * size: output pixels. gridHeight: the grid's height as a share of the image.
 * square: draw the rounded green square on a transparent background (else full bleed).
 */
function render(size, { gridHeight, square }) {
  const unit = (gridHeight * size) / GRID_H;
  const ox = (size - GRID_W * unit) / 2;
  const oy = (size - GRID_H * unit) / 2;
  const tiles = MARK.flatMap((row, ty) =>
    [...row].map((c, tx) => ({
      x: ox + tx * (TILE + GAP) * unit,
      y: oy + ty * (TILE + GAP) * unit,
      on: c === "#",
    })),
  );
  const t = TILE * unit;
  const tr = RADIUS * unit;
  const sq = { x: 0, y: 0, s: size, r: size * 0.22 };

  const SS = 4;
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let py = 0; py < size; py++) {
    raw[py * (size * 4 + 1)] = 0; // filter: none
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = px + (sx + 0.5) / SS;
          const y = py + (sy + 0.5) / SS;
          const inBg = !square || inRoundRect(x, y, sq.x, sq.y, sq.s, sq.s, sq.r);
          if (!inBg) continue;
          let color = GREEN;
          for (const tile of tiles) {
            if (inRoundRect(x, y, tile.x, tile.y, t, t, tr)) {
              color = tile.on
                ? CREAM
                : GREEN.map((c, i) => Math.round(c + (CREAM[i] - c) * OFF_ALPHA));
              break;
            }
          }
          r += color[0];
          g += color[1];
          b += color[2];
          a += 255;
        }
      }
      const n = SS * SS;
      const i = py * (size * 4 + 1) + 1 + px * 4;
      // Un-premultiply so edges against transparency keep the right color.
      const cov = a / 255;
      raw[i] = cov ? Math.round(r / cov) : 0;
      raw[i + 1] = cov ? Math.round(g / cov) : 0;
      raw[i + 2] = cov ? Math.round(b / cov) : 0;
      raw[i + 3] = Math.round(a / n);
    }
  }
  return png(size, raw);
}

function png(size, raw) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const out = path.join(__dirname, "..", "public", "icons");
const icons = [
  // "any": the rounded square, like the artwork.
  ["icon-192.png", 192, { gridHeight: 0.6, square: true }],
  ["icon-512.png", 512, { gridHeight: 0.6, square: true }],
  // Full bleed: the OS applies its own mask. Maskable keeps the grid inside the 80% safe circle.
  ["icon-maskable-512.png", 512, { gridHeight: 0.5, square: false }],
  ["apple-touch-icon.png", 180, { gridHeight: 0.6, square: false }],
];
for (const [name, size, opts] of icons) {
  fs.writeFileSync(path.join(out, name), render(size, opts));
  console.log("✔", name);
}
