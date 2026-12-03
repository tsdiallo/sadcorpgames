// Images d'aperçu des liens d'invitation (balises Open Graph), 1200 × 630, dessinées ici même :
// aucune dépendance, aucun fichier tiers. Relancer après un changement : node scripts/og-images.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const W = 1200;
const H = 630;
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'og');

const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));

function canvas() {
  const px = new Float32Array(W * H * 3);
  const bg1 = hex('#0b0e14');
  const bg2 = hex('#1a2233');
  // Fond : léger dégradé radial, comme la salle du jeu.
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const d = Math.min(1, Math.hypot(x - W / 2, y - H / 2) / 700);
      const i = (y * W + x) * 3;
      for (let c = 0; c < 3; c++) px[i + c] = bg2[c] * (1 - d) + bg1[c] * d;
    }
  }
  /** Couleur `rgb` appliquée avec une couverture 0..1 (anticrénelage). */
  const blend = (x, y, rgb, a) => {
    if (x < 0 || y < 0 || x >= W || y >= H || a <= 0) return;
    const i = (y * W + x) * 3;
    for (let c = 0; c < 3; c++) px[i + c] = px[i + c] * (1 - a) + rgb[c] * a;
  };
  const rect = (x0, y0, w, h, color) => {
    const rgb = hex(color);
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(H, y0 + h); y++) {
      for (let x = Math.max(0, Math.floor(x0)); x < Math.min(W, x0 + w); x++) blend(x, y, rgb, 1);
    }
  };
  const disc = (cx, cy, r, color, alpha = 1) => {
    const rgb = hex(color);
    for (let y = Math.floor(cy - r - 1); y <= cy + r + 1; y++) {
      for (let x = Math.floor(cx - r - 1); x <= cx + r + 1; x++) {
        const cover = Math.min(1, Math.max(0, r + 0.5 - Math.hypot(x + 0.5 - cx, y + 0.5 - cy)));
        blend(x, y, rgb, cover * alpha);
      }
    }
  };
  /** Triangle plein (centre du Ludo), par test de demi-plans. */
  const tri = (a, b, c, color) => {
    const rgb = hex(color);
    const side = (p, q, x, y) => (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]);
    const xs = [a[0], b[0], c[0]];
    const ys = [a[1], b[1], c[1]];
    for (let y = Math.floor(Math.min(...ys)); y <= Math.max(...ys); y++) {
      for (let x = Math.floor(Math.min(...xs)); x <= Math.max(...xs); x++) {
        const s1 = side(a, b, x + 0.5, y + 0.5);
        const s2 = side(b, c, x + 0.5, y + 0.5);
        const s3 = side(c, a, x + 0.5, y + 0.5);
        if ((s1 >= 0 && s2 >= 0 && s3 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0)) {
          blend(x, y, rgb, 1);
        }
      }
    }
  };
  const shadow = (x0, y0, w, h) => {
    for (let k = 18; k > 0; k--) {
      const a = 0.025;
      const rgb = [0, 0, 0];
      for (let y = y0 - k + 10; y < y0 + h + k + 10; y++) {
        for (let x = x0 - k; x < x0 + w + k; x++) blend(x, y, rgb, a);
      }
    }
  };
  return { px, rect, disc, tri, shadow };
}

function png(px) {
  const raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) {
    raw[y * (W * 3 + 1)] = 0;
    for (let x = 0; x < W * 3; x++) {
      raw[y * (W * 3 + 1) + 1 + x] = Math.max(0, Math.min(255, Math.round(px[y * W * 3 + x])));
    }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // 8 bits par canal
  ihdr[9] = 2; // RVB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function chess() {
  const { px, rect, disc, shadow } = canvas();
  const cell = 64;
  const size = cell * 8;
  const x0 = (W - size) / 2;
  const y0 = (H - size) / 2;
  shadow(x0 - 18, y0 - 18, size + 36, size + 36);
  rect(x0 - 18, y0 - 18, size + 36, size + 36, '#5a3a22');
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      rect(x0 + f * cell, y0 + r * cell, cell, cell, (r + f) % 2 ? '#8b5a36' : '#e8cfa6');
    }
  }
  // Pièces en position de départ, vues de dessus : disques ivoire et ébène.
  const piece = (f, r, light, big) => {
    const cx = x0 + f * cell + cell / 2;
    const cy = y0 + r * cell + cell / 2;
    disc(cx + 2, cy + 4, big ? 24 : 19, '#000000', 0.35);
    disc(cx, cy, big ? 24 : 19, light ? '#d9d4c7' : '#1c1c22');
    disc(cx, cy, big ? 17 : 13, light ? '#f6f2e8' : '#34343d');
    if (big) disc(cx, cy, 7, light ? '#d9d4c7' : '#1c1c22');
  };
  for (let f = 0; f < 8; f++) {
    piece(f, 0, false, true);
    piece(f, 1, false, false);
    piece(f, 6, true, false);
    piece(f, 7, true, true);
  }
  return png(px);
}

function ludo() {
  const { px, rect, disc, tri, shadow } = canvas();
  const cell = 36;
  const size = cell * 15;
  const x0 = (W - size) / 2;
  const y0 = (H - size) / 2;
  const C = { red: '#d64541', green: '#3fa45b', yellow: '#e6b422', blue: '#3b7dd8' };
  const light = { red: '#f3c9c7', green: '#cde9d4', yellow: '#f7e6b0', blue: '#c9dbf5' };
  shadow(x0 - 14, y0 - 14, size + 28, size + 28);
  rect(x0 - 14, y0 - 14, size + 28, size + 28, '#4a3426');
  rect(x0, y0, size, size, '#f4efe4');
  const at = (c, r, color) => rect(x0 + c * cell + 1, y0 + r * cell + 1, cell - 2, cell - 2, color);
  // Cases du parcours (bras de la croix).
  for (let i = 0; i < 15; i++) {
    for (let j = 6; j < 9; j++) {
      if (i < 6 || i > 8) {
        at(j, i, '#fbf8f1');
        at(i, j, '#fbf8f1');
      }
    }
  }
  // Colonnes d'arrivée colorées.
  for (let i = 1; i < 6; i++) {
    at(7, 14 - i, C.red); // bas
    at(i, 7, C.green); // gauche
    at(7, i, C.yellow); // haut
    at(14 - i, 7, C.blue); // droite
  }
  at(6, 13, C.red);
  at(1, 6, C.green);
  at(8, 1, C.yellow);
  at(13, 8, C.blue);
  // Écuries et pions.
  const yard = (c, r, color) => {
    rect(x0 + c * cell, y0 + r * cell, cell * 6, cell * 6, C[color]);
    rect(x0 + (c + 1) * cell, y0 + (r + 1) * cell, cell * 4, cell * 4, light[color]);
    for (const [dx, dy] of [
      [1.6, 1.6],
      [3.4, 1.6],
      [1.6, 3.4],
      [3.4, 3.4],
    ]) {
      const cx = x0 + (c + 0.5 + dx) * cell;
      const cy = y0 + (r + 0.5 + dy) * cell;
      disc(cx + 2, cy + 3, 14, '#000000', 0.3);
      disc(cx, cy, 14, C[color]);
      disc(cx - 4, cy - 4, 5, '#ffffff', 0.45);
    }
  };
  yard(0, 9, 'red');
  yard(0, 0, 'green');
  yard(9, 0, 'yellow');
  yard(9, 9, 'blue');
  // Centre : quatre triangles vers l'arrivée.
  const cx = x0 + 7.5 * cell;
  const cy = y0 + 7.5 * cell;
  const a = x0 + 6 * cell;
  const b = x0 + 9 * cell;
  const t = y0 + 6 * cell;
  const u = y0 + 9 * cell;
  tri([a, u], [b, u], [cx, cy], C.red);
  tri([a, t], [a, u], [cx, cy], C.green);
  tri([a, t], [b, t], [cx, cy], C.yellow);
  tri([b, t], [b, u], [cx, cy], C.blue);
  return png(px);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'echecs.png'), chess());
writeFileSync(join(out, 'ludo.png'), ludo());
console.log('og/echecs.png et og/ludo.png écrits dans', out);
