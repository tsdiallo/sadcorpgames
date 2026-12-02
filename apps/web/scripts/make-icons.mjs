// Génère les icônes PNG de la PWA (bonus) sans dépendance : un pion stylisé clair sur fond sombre,
// rastérisé ici même (sur-échantillonnage 4 × 4) puis encodé en PNG avec zlib.
// Usage : node scripts/make-icons.mjs  (les fichiers produits sont versionnés dans public/icons/).
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..', 'public', 'icons');

const BG = [0x1c, 0x20, 0x29];
const FG = [0xe9, 0xd8, 0xb4];

/** Le pion, en coordonnées normalisées 0–1 (x, y vers le bas). `pad` : marge de sécurité. */
function inPawn(x, y, pad) {
  const s = 1 - 2 * pad;
  const u = (x - pad) / s;
  const v = (y - pad) / s;
  const inCircle = (cx, cy, r) => (u - cx) ** 2 + (v - cy) ** 2 <= r * r;
  if (inCircle(0.5, 0.27, 0.115)) return true; // tête
  if (Math.abs(u - 0.5) <= 0.15 && Math.abs(v - 0.42) <= 0.03) return true; // collerette
  if (v >= 0.44 && v <= 0.72) {
    const t = (v - 0.44) / 0.28; // corps qui s'évase
    if (Math.abs(u - 0.5) <= 0.075 + t * t * 0.13) return true;
  }
  if (v >= 0.72 && v <= 0.82 && Math.abs(u - 0.5) <= 0.27) return true; // socle
  return false;
}

/** Coins arrondis (icônes classiques) ; plein cadre pour la variante « maskable ». */
function inBackground(x, y, rounded) {
  if (!rounded) return true;
  const r = 0.22;
  const cx = Math.min(Math.max(x, r), 1 - r);
  const cy = Math.min(Math.max(y, r), 1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

function render(size, { rounded, pad }) {
  const SS = 4;
  const rgba = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let bg = 0;
      let fg = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = (px + (sx + 0.5) / SS) / size;
          const y = (py + (sy + 0.5) / SS) / size;
          if (!inBackground(x, y, rounded)) continue;
          if (inPawn(x, y, pad)) fg++;
          else bg++;
        }
      }
      const n = SS * SS;
      const a = (bg + fg) / n;
      const i = (py * size + px) * 4;
      for (let c = 0; c < 3; c++) {
        rgba[i + c] = a ? Math.round((BG[c] * bg + FG[c] * fg) / (bg + fg)) : 0;
      }
      rgba[i + 3] = Math.round(a * 255);
    }
  }
  return encodePng(size, rgba);
}

function crc32(buf) {
  let c;
  let crc = 0xffffffff;
  for (const b of buf) {
    c = (crc ^ b) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // 8 bits par canal
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filtre « aucun »
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const files = [
  ['icon-192.png', 192, { rounded: true, pad: 0.1 }],
  ['icon-512.png', 512, { rounded: true, pad: 0.1 }],
  // « maskable » : plein cadre, motif dans la zone sûre centrale (80 %).
  ['icon-maskable-512.png', 512, { rounded: false, pad: 0.2 }],
  ['apple-touch-icon-180.png', 180, { rounded: false, pad: 0.12 }],
];
for (const [name, size, opts] of files) {
  writeFileSync(join(out, name), render(size, opts));
  console.log(`[icons] ${name}`);
}
