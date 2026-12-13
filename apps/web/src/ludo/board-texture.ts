import { getStudioStyle } from '../scene/studio-style';
import { palettes, studioYard } from './studio-yard';
import { COLORS, COLOR_LETTERS, START_SQUARE, STAR_SQUARES, type LudoColor } from '@jeux/ludo-core';
import { GRID, HOME_COLUMN_CELLS, TRACK_CELLS, YARD_ORIGIN } from './layout';

/** Couleurs des bases (très distinctes, et doublées d'une lettre sur les pions). */
export const LUDO_COLORS: Readonly<Record<LudoColor, string>> = {
  red: '#d9433d',
  green: '#2b9a57',
  yellow: '#e4b020',
  blue: '#2f6bd3',
};

/** Version intense et lumineuse, pour le joueur qui a la main. */
export const LUDO_COLORS_ACTIVE: Readonly<Record<LudoColor, string>> = {
  red: '#f0261b',
  green: '#00b956',
  yellow: '#ffc400',
  blue: '#1a63ff',
};

/** Version atténuée, pour les joueurs qui attendent leur tour (reste lisible et distincte). */
export const LUDO_COLORS_IDLE: Readonly<Record<LudoColor, string>> = {
  red: '#c98a80',
  green: '#86ad93',
  yellow: '#d8c48c',
  blue: '#8ea2c9',
};

/** Papier du plateau de base (le motif d'un plateau équipé ne s'imprime que sur le papier). */
export const LUDO_PAPER = '#f4efe4';
const PAPER = LUDO_PAPER;
const LINE = '#4b4237';
const ABSENT = '#9c968b';

/**
 * Dessine le plateau en croix dans un canvas utilisé comme texture :
 * écuries colorées, anneau, cases de départ colorées, étoiles sur les cases sûres (8, 21, 34, 47),
 * couloirs colorés, triangles d'arrivée. Les couleurs absentes sont grisées.
 *
 * `active` : joueur qui a la main. Sa couleur est intense et lumineuse, avec un contour qui brille
 * autour de son écurie ; celles des autres joueurs sont atténuées. Null : couleurs normales.
 */
export function drawLudoBoard(
  canvas: HTMLCanvasElement,
  present: readonly LudoColor[],
  active: LudoColor | null = null,
  /** G7 : couleur du papier du plateau équipé (cosmétique). */
  equippedPaper?: string,
  /**
   * Azimut de la caméra (radians, 0 = vue d'origine) : les lettres des écuries tournent avec la
   * vue pour rester droites quand le plateau est tourné vers un joueur.
   */
  facing = 0,
): void {
  const style = equippedPaper === undefined ? getStudioStyle().ludo : 'catalogue';
  const palette = style === 'catalogue' ? null : palettes[style];
  const paper = equippedPaper ?? palette?.paper ?? PAPER;
  const size = 1024;
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const u = size / GRID;
  const colorOf = (c: LudoColor): string => {
    if (!present.includes(c)) return ABSENT;
    if (active === null) return LUDO_COLORS[c];
    return c === active ? LUDO_COLORS_ACTIVE[c] : LUDO_COLORS_IDLE[c];
  };

  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, size, size);

  // Écuries : quartier coloré, cour claire, quatre emplacements et la lettre de la couleur (si
  // elle est en jeu).
  for (const c of COLORS) {
    const [ox, oy] = YARD_ORIGIN[c];
    if (style !== 'catalogue') {
      ctx.save();
      ctx.translate((ox + 3) * u, (oy + 3) * u);
      ctx.scale(u, u);
      studioYard(ctx, style, colorOf(c), present.includes(c) ? COLOR_LETTERS[c] : '', facing, c === active);
      ctx.restore();
      continue;
    }
    ctx.fillStyle = colorOf(c);
    ctx.fillRect(ox * u, oy * u, 6 * u, 6 * u);
    ctx.fillStyle = paper;
    roundRect(ctx, (ox + 0.75) * u, (oy + 0.75) * u, 4.5 * u, 4.5 * u, u * 0.4);
    ctx.fill();
    for (const [sx, sy] of [
      [1.75, 1.75],
      [4.25, 1.75],
      [1.75, 4.25],
      [4.25, 4.25],
    ] as const) {
      ctx.beginPath();
      ctx.arc((ox + sx) * u, (oy + sy) * u, u * 0.55, 0, Math.PI * 2);
      ctx.fillStyle = colorOf(c);
      ctx.globalAlpha = 0.35;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    // Une couleur absente n'a pas de lettre : seules celles en jeu sont nommées sur le plateau.
    if (!present.includes(c)) continue;
    // Lettre pleine, cernée de sombre : lisible sur la cour claire, même atténuée ou en biais.
    ctx.save();
    ctx.translate((ox + 3) * u, (oy + 3) * u);
    ctx.rotate(-facing);
    ctx.font = `800 ${Math.round(u * 1.5)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = u * 0.16;
    ctx.strokeStyle = 'rgba(20, 18, 15, 0.55)';
    ctx.strokeText(COLOR_LETTERS[c], 0, u * 0.06);
    ctx.fillStyle = colorOf(c);
    ctx.fillText(COLOR_LETTERS[c], 0, u * 0.06);
    ctx.restore();
  }

  // Contour lumineux autour de l'écurie du joueur qui a la main.
  if (!palette && active && present.includes(active)) {
    const [ox, oy] = YARD_ORIGIN[active];
    ctx.save();
    ctx.shadowColor = LUDO_COLORS_ACTIVE[active];
    ctx.shadowBlur = u * 0.9;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = u * 0.16;
    roundRect(ctx, (ox + 0.75) * u, (oy + 0.75) * u, 4.5 * u, 4.5 * u, u * 0.4);
    ctx.stroke();
    ctx.restore();
  }

  // Anneau.
  TRACK_CELLS.forEach(([x, y]) => cell(ctx, x, y, u, paper));
  // Départs colorés.
  for (const c of COLORS) {
    const start = TRACK_CELLS[START_SQUARE[c]];
    if (start) cell(ctx, start[0], start[1], u, colorOf(c));
  }
  // Couloirs.
  for (const c of COLORS) for (const [x, y] of HOME_COLUMN_CELLS[c]) cell(ctx, x, y, u, colorOf(c));
  // Étoiles (cases sûres) : forme, pas seulement couleur.
  for (const s of STAR_SQUARES) {
    const at = TRACK_CELLS[s];
    if (at) star(ctx, (at[0] + 0.5) * u, (at[1] + 0.5) * u, u * 0.36, u * 0.15, palette?.star);
  }
  // Une étoile claire sur les départs aussi (ils sont sûrs).
  for (const c of COLORS) {
    const at = TRACK_CELLS[START_SQUARE[c]];
    if (at) star(ctx, (at[0] + 0.5) * u, (at[1] + 0.5) * u, u * 0.3, u * 0.12, paper);
  }

  // Centre : quatre triangles d'arrivée.
  const cx = 7.5 * u;
  const cy = 7.5 * u;
  const tri: Record<LudoColor, [number, number, number, number]> = {
    red: [6, 6, 6, 9],
    green: [6, 6, 9, 6],
    yellow: [9, 6, 9, 9],
    blue: [6, 9, 9, 9],
  };
  for (const c of COLORS) {
    const [x1, y1, x2, y2] = tri[c];
    ctx.beginPath();
    ctx.moveTo(x1 * u, y1 * u);
    ctx.lineTo(x2 * u, y2 * u);
    ctx.lineTo(cx, cy);
    ctx.closePath();
    ctx.fillStyle = colorOf(c);
    ctx.fill();
    ctx.strokeStyle = LINE;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  if (palette) {
    ctx.beginPath();
    ctx.arc(cx, cy, .61*u, 0, Math.PI*2);
    ctx.fillStyle = palette.frame;
    ctx.fill();
    star(ctx, cx, cy, .46*u, .21*u, palette.rim);
  }
}

function cell(ctx: CanvasRenderingContext2D, x: number, y: number, u: number, fill: string): void {
  ctx.fillStyle = fill;
  ctx.fillRect(x * u, y * u, u, u);
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 2;
  ctx.strokeRect(x * u + 1, y * u + 1, u - 2, u - 2);
}

function star(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  outer: number,
  inner: number,
  fill = '#3a332b',
): void {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  hgt: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + hgt, r);
  ctx.arcTo(x + w, y + hgt, x, y + hgt, r);
  ctx.arcTo(x, y + hgt, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Texture de face de dé : points noirs sur fond clair. */
export function drawDieFace(
  canvas: HTMLCanvasElement,
  value: number,
  /** G7 : dé équipé (cosmétique) ; la valeur affichée est toujours celle du serveur. */
  style: { body: string; pip: string; edge?: string; glow?: string } | null = null,
): void {
  const size = 128;
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.fillStyle = style?.body ?? '#fbf8f1';
  ctx.fillRect(0, 0, size, size);
  if (style?.edge) {
    ctx.strokeStyle = style.edge;
    ctx.lineWidth = size * 0.07;
    ctx.strokeRect(size * 0.035, size * 0.035, size * 0.93, size * 0.93);
  }
  const pips: Record<number, [number, number][]> = {
    1: [[0.5, 0.5]],
    2: [
      [0.25, 0.25],
      [0.75, 0.75],
    ],
    3: [
      [0.25, 0.25],
      [0.5, 0.5],
      [0.75, 0.75],
    ],
    4: [
      [0.25, 0.25],
      [0.75, 0.25],
      [0.25, 0.75],
      [0.75, 0.75],
    ],
    5: [
      [0.25, 0.25],
      [0.75, 0.25],
      [0.5, 0.5],
      [0.25, 0.75],
      [0.75, 0.75],
    ],
    6: [
      [0.25, 0.22],
      [0.75, 0.22],
      [0.25, 0.5],
      [0.75, 0.5],
      [0.25, 0.78],
      [0.75, 0.78],
    ],
  };
  ctx.fillStyle = style?.pip ?? '#1d1b18';
  for (const [px, py] of pips[value] ?? []) {
    ctx.beginPath();
    ctx.arc(px * size, py * size, size * 0.09, 0, Math.PI * 2);
    ctx.fill();
  }
}

/**
 * Texture du disque supérieur d'un pion : la lettre de sa couleur et son numéro (R1…R4), les
 * mêmes que dans la liste des pions jouables. Texte clair cerné de sombre (ou l'inverse sur le
 * jaune) : lisible sur chaque couleur.
 */
export function drawTokenLabel(canvas: HTMLCanvasElement, color: LudoColor, token = 0): void {
  const size = 128;
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.fillStyle = LUDO_COLORS[color];
  ctx.fillRect(0, 0, size, size);
  const dark = color === 'yellow';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = size * 0.07;
  ctx.strokeStyle = dark ? 'rgba(255, 255, 255, 0.6)' : 'rgba(0, 0, 0, 0.45)';
  ctx.fillStyle = dark ? '#1d1b18' : '#ffffff';
  ctx.font = `800 ${size * 0.5}px system-ui, sans-serif`;
  const label = `${COLOR_LETTERS[color]}${token + 1}`;
  ctx.strokeText(label, size / 2, size / 2 + size * 0.04);
  ctx.fillText(label, size / 2, size / 2 + size * 0.04);
}

/** Pastille « ×2 », « ×3 »… posée au-dessus d'une pile de pions. */
export function drawStackBadge(canvas: HTMLCanvasElement, count: number): void {
  const w = 128;
  const hgt = 80;
  canvas.width = w;
  canvas.height = hgt;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.fillStyle = 'rgba(18, 20, 26, 0.88)';
  roundRect(ctx, 4, 4, w - 8, hgt - 8, (hgt - 8) / 2);
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 ${hgt * 0.55}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`×${count}`, w / 2, hgt / 2 + 2);
}

/** Icône d'impact (aperçu d'un coup qui prend) : éclat rouge et blanc. */
export function drawImpactIcon(canvas: HTMLCanvasElement): void {
  const size = 128;
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const c = size / 2;
  const burst = (outer: number, inner: number, fill: string): void => {
    ctx.beginPath();
    for (let i = 0; i < 16; i++) {
      const r = i % 2 === 0 ? outer : inner;
      const a = (i / 16) * Math.PI * 2 - Math.PI / 2;
      ctx.lineTo(c + Math.cos(a) * r, c + Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  };
  burst(size * 0.48, size * 0.3, '#ffffff');
  burst(size * 0.4, size * 0.24, '#e5484d');
  ctx.fillStyle = '#ffffff';
  ctx.font = `900 ${size * 0.34}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('!', c, c + 2);
}
