/**
 * Contrastes du thème « verre liquide » (WCAG 2.2), calculés sur les jetons de main.css.
 *
 * Le verre est translucide : la couleur réellement vue derrière un texte dépend du fond. On compose
 * donc chaque surface sur toutes les variantes du fond (les deux arrêts du dégradé, sans halo, avec
 * le halo d'accent, avec le halo bleu, pris à pleine intensité) et on garde le pire cas. Les
 * calques de partie (semi-opaques) sont aussi posés sur du blanc et du noir purs : le plateau 3D
 * dessous peut avoir n'importe quelle couleur.
 *
 * Utilisé par contrast.test.ts (Vitest) : le test échoue sous 4,5:1 pour le texte courant.
 */

export interface Rgba {
  r: number;
  g: number;
  b: number;
  /** Opacité, de 0 à 1. */
  a: number;
}

export type Tokens = Record<string, string>;

export interface Theme {
  name: 'sombre' | 'clair';
  tokens: Tokens;
}

/** `#rgb`, `#rrggbb`, `rgba(r, g, b, a)` ou `rgb(r g b / a%)`. */
export function parseColor(value: string): Rgba | null {
  const v = value.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v);
  if (hex?.[1]) {
    const h = hex[1].length === 3 ? [...hex[1]].map((c) => c + c).join('') : hex[1];
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
      a: 1,
    };
  }
  const fn = /^rgba?\(([^)]+)\)$/i.exec(v);
  if (!fn?.[1]) return null;
  const parts = fn[1]
    .replace('/', ' ')
    .split(/[\s,]+/)
    .filter(Boolean);
  if (parts.length < 3) return null;
  const alpha = parts[3];
  const a =
    alpha === undefined ? 1 : alpha.endsWith('%') ? parseFloat(alpha) / 100 : parseFloat(alpha);
  return { r: Number(parts[0]), g: Number(parts[1]), b: Number(parts[2]), a };
}

/** Pose `top` sur `bottom` (composition « source over »). */
export function over(top: Rgba, bottom: Rgba): Rgba {
  const a = top.a + bottom.a * (1 - top.a);
  if (a === 0) return { r: 0, g: 0, b: 0, a: 0 };
  const mix = (t: number, b: number): number => (t * top.a + b * bottom.a * (1 - top.a)) / a;
  return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a };
}

/** `color-mix(in srgb, x p%, y)` : interpolation en alpha prémultiplié, comme les navigateurs. */
export function colorMix(x: Rgba, share: number, y: Rgba): Rgba {
  const a = x.a * share + y.a * (1 - share);
  if (a === 0) return { r: 0, g: 0, b: 0, a: 0 };
  const mix = (p: number, q: number): number => (p * x.a * share + q * y.a * (1 - share)) / a;
  return { r: mix(x.r, y.r), g: mix(x.g, y.g), b: mix(x.b, y.b), a };
}

function channel(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function luminance(c: Rgba): number {
  return 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
}

/** Rapport de contraste entre deux couleurs opaques (1 à 21). */
export function contrast(x: Rgba, y: Rgba): number {
  const [hi, lo] = [luminance(x), luminance(y)].sort((p, q) => q - p) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Déclarations `--nom: valeur;` du premier bloc qui suit exactement `selector {`. */
function block(css: string, selector: string): Tokens {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`Bloc introuvable : ${selector}`);
  const end = css.indexOf('}', start);
  const tokens: Tokens = {};
  for (const m of css.slice(start, end).matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    if (m[1] && m[2]) tokens[m[1]] = m[2].trim();
  }
  return tokens;
}

function resolve(tokens: Tokens): Tokens {
  const out: Tokens = {};
  const get = (name: string, depth = 0): string => {
    const v = tokens[name] ?? '';
    const ref = /^var\((--[\w-]+)\)$/.exec(v);
    return ref?.[1] && depth < 8 ? get(ref[1], depth + 1) : v;
  };
  for (const name of Object.keys(tokens)) out[name] = get(name);
  return out;
}

/** Les deux thèmes tels que main.css les définit (le clair hérite des jetons du sombre). */
export function readThemes(css: string): Theme[] {
  const dark = block(css, ':root');
  const light = { ...dark, ...block(css, ":root[data-theme='light']") };
  return [
    { name: 'sombre', tokens: resolve(dark) },
    { name: 'clair', tokens: resolve(light) },
  ];
}

export interface Backdrop {
  label: string;
  color: Rgba;
}

function color(tokens: Tokens, name: string): Rgba {
  const c = parseColor(tokens[name] ?? '');
  if (!c) throw new Error(`Couleur illisible pour ${name} : ${tokens[name] ?? '(absente)'}`);
  return c;
}

/** Toutes les couleurs sur lesquelles du texte peut se trouver, composées sur chaque variante du fond. */
export function backdrops(tokens: Tokens): Backdrop[] {
  const stops: Backdrop[] = [
    { label: '--bg', color: color(tokens, '--bg') },
    { label: '--bg-2', color: color(tokens, '--bg-2') },
  ];
  const halos: Backdrop[] = [
    { label: '', color: { r: 0, g: 0, b: 0, a: 0 } },
    { label: ' + halo accent', color: color(tokens, '--halo-accent') },
    { label: ' + halo bleu', color: color(tokens, '--halo-blue') },
  ];
  const glass = color(tokens, '--glass-bg');
  const solid = color(tokens, '--glass-solid');
  const floating = colorMix(solid, 0.7, glass);
  const out: Backdrop[] = [];
  for (const stop of stops) {
    for (const halo of halos) {
      const base = over(halo.color, stop.color);
      const where = `${stop.label}${halo.label}`;
      out.push({ label: `page (${where})`, color: base });
      out.push({ label: `verre (${where})`, color: over(glass, base) });
      out.push({ label: `calque flottant (${where})`, color: over(floating, base) });
    }
  }
  // Calques de partie et repli sans flou : semi-opaques au-dessus d'un plateau de couleur quelconque.
  for (const [label, under] of [
    ['blanc', { r: 255, g: 255, b: 255, a: 1 }],
    ['noir', { r: 0, g: 0, b: 0, a: 1 }],
  ] as const) {
    out.push({ label: `verre semi-opaque sur ${label}`, color: over(solid, under) });
  }
  out.push({ label: '--surface', color: color(tokens, '--surface') });
  out.push({ label: '--surface-2', color: color(tokens, '--surface-2') });
  return out;
}

export interface Worst {
  token: string;
  ratio: number;
  on: string;
}

/** Pire contraste d'un jeton de texte sur toutes les compositions possibles. */
export function worstContrast(tokens: Tokens, token: string): Worst {
  const text = color(tokens, token);
  let worst: Worst = { token, ratio: Infinity, on: '' };
  for (const b of backdrops(tokens)) {
    const ratio = contrast(over(text, b.color), b.color);
    if (ratio < worst.ratio) worst = { token, ratio, on: b.label };
  }
  return worst;
}
