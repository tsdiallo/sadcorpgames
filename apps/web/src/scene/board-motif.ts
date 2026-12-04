import {
  Color,
  MeshStandardMaterial,
  type Texture,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import type { BoardMotif } from '@jeux/cosmetics';

/**
 * Motifs de plateau (Lot 4) : bogolan et wax, dessinés par le shader du plateau par-dessus sa
 * texture (cases, écuries, coordonnées). Formes géométriques simples et paramétrées (points,
 * chevrons, croix, losanges, cercles), recréées ici : jamais la copie d'un tissu ni d'une marque.
 * Aucune texture ni appel de dessin en plus : le plateau reste un seul maillage.
 *
 * Lisibilité d'abord :
 * - échecs : le motif reste discret sur les cases (encre claire sur les foncées, foncée sur les
 *   claires) et laisse leurs bords nets ; le cadre porte une frise qui évite les coordonnées ;
 * - Ludo : le motif ne couvre que les écuries, jamais le parcours ni les couloirs ; il est franc
 *   sur le papier et à peine marqué sur la couleur des joueurs (assombrie, jamais changée).
 */

export type BoardLayout = 'chess' | 'ludo';

/** Géométrie de la texture : côté en unités (case d'échecs ou case de Ludo) et bordure. */
export interface BoardFrame {
  extent: number;
  /** Échecs : largeur du cadre autour des 64 cases. */
  border?: number;
}

const KIND_INDEX: Record<BoardMotif['kind'], number> = { bogolan: 1, wax: 2 };

const HEADER = /* glsl */ `
uniform vec3 uMotifInk;
uniform vec3 uMotifAccent;
uniform vec3 uMotifPaper;

/** 1 dans un disque de rayon r (anticrénelé). */
float motifDisc(float d, float r) {
  float w = fwidth(d) + 1e-4;
  return 1.0 - smoothstep(r - w, r + w, d);
}

/** 1 sur un trait de demi-largeur r centré sur d = 0. */
float motifLine(float d, float r) {
  return motifDisc(abs(d), r);
}

/**
 * Motif d'une tuile (coordonnées locales 0–1, identifiant de tuile) : x = encre, y = accent.
 * Bogolan : quatre motifs alternés (points, chevrons, croix, losanges concentriques).
 * Wax : cercles concentriques à point central, losanges aux coins.
 */
vec2 motifTile(vec2 f, vec2 id) {
#if MOTIF_KIND == 1
  float type = mod(id.x + 2.0 * id.y, 4.0);
  vec2 c = f - 0.5;
  float ink = 0.0;
  if (type < 0.5) {
    vec2 g = fract(f * 3.0) - 0.5;
    ink = motifDisc(length(g) / 3.0, 0.045);
  } else if (type < 1.5) {
    float zig = abs(fract(f.x * 2.0) - 0.5) * 0.3;
    ink = max(motifLine(f.y - 0.22 - zig, 0.03), motifLine(f.y - 0.62 - zig, 0.03));
  } else if (type < 2.5) {
    float plus = max(
      motifLine(c.x, 0.05) * step(abs(c.y), 0.28),
      motifLine(c.y, 0.05) * step(abs(c.x), 0.28)
    );
    vec2 k = abs(c) - 0.32;
    ink = max(plus, motifDisc(length(k), 0.06));
  } else {
    float dd = abs(c.x) + abs(c.y);
    ink = max(max(motifLine(dd - 0.38, 0.03), motifLine(dd - 0.22, 0.03)), motifDisc(dd, 0.06));
  }
  return vec2(ink, 0.0);
#else
  vec2 c = f - 0.5;
  float d = length(c);
  float rings = max(motifLine(d - 0.36, 0.05), motifLine(d - 0.22, 0.035));
  float dotc = motifDisc(d, 0.09);
  vec2 k = 0.5 - abs(c);
  float lozenge = motifDisc(k.x + k.y, 0.1);
  return vec2(rings, max(dotc, lozenge));
#endif
}
`;

const CHESS = /* glsl */ `
#ifdef USE_MAP
{
  vec2 b = vec2(vMapUv.x, 1.0 - vMapUv.y) * MOTIF_EXTENT;
  vec2 s = b - MOTIF_BORDER;
  vec3 col = diffuseColor.rgb;
  if (s.x >= 0.0 && s.y >= 0.0 && s.x < 8.0 && s.y < 8.0) {
    // Cases : tuile = une case, motif rentré pour garder les bords nets.
    vec2 f = (fract(s) - 0.5) / 0.84 + 0.5;
    vec2 m = motifTile(f, floor(s)) * step(abs(f.x - 0.5), 0.5) * step(abs(f.y - 0.5), 0.5);
    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    vec3 ink = lum < 0.2 ? uMotifInk : uMotifAccent;
    diffuseColor.rgb = mix(col, ink, max(m.x, m.y) * 0.32);
  } else {
    // Cadre : chevrons au bord extérieur, rangée de points contre les cases. Les coordonnées
    // (au milieu du cadre) restent sur un fond uni.
    float ex = min(b.x, MOTIF_EXTENT - b.x);
    float ey = min(b.y, MOTIF_EXTENT - b.y);
    float e = min(ex, ey);
    float along = ex < ey ? b.y : b.x;
    float zig = (abs(fract(along * 2.5) - 0.5) - 0.25) * 0.12;
    float chevrons = motifLine(e - 0.07 - zig, 0.014);
    vec2 dots = vec2((fract(along * 4.0) - 0.5) / 4.0, e - (MOTIF_BORDER - 0.07));
    float row = motifDisc(length(dots), 0.022);
    diffuseColor.rgb = mix(col, uMotifInk, max(chevrons, row) * 0.6);
  }
}
#endif
`;

const LUDO = /* glsl */ `
#ifdef USE_MAP
{
  vec2 g = vec2(vMapUv.x, 1.0 - vMapUv.y) * MOTIF_EXTENT;
  bool track = (g.x >= 6.0 && g.x < 9.0) || (g.y >= 6.0 && g.y < 9.0);
  if (!track) {
    vec3 col = diffuseColor.rgb;
    // Tuiles d'une case et demie : cercles au centre, losanges partagés aux coins.
    vec2 q = g / 1.5;
    vec2 m = motifTile(fract(q), floor(q));
    float paper = 1.0 - smoothstep(0.03, 0.09, distance(col, uMotifPaper));
    vec3 onPaper = mix(mix(col, uMotifInk, m.x * 0.55), uMotifAccent, m.y * 0.7);
    vec3 onColor = col * (1.0 - 0.22 * max(m.x, m.y));
    diffuseColor.rgb = mix(onColor, onPaper, paper);
  }
}
#endif
`;

export const MOTIF_ANCHORS = ['#include <common>', '#include <map_fragment>'] as const;

/** Réécrit le shader du plateau pour y ajouter le motif. */
export function patchBoardShader(
  shader: Pick<WebGLProgramParametersWithUniforms, 'fragmentShader'>,
  kind: BoardMotif['kind'],
  layout: BoardLayout,
  frame: BoardFrame,
): void {
  const defines = [
    `#define MOTIF_KIND ${KIND_INDEX[kind]}`,
    `#define MOTIF_EXTENT ${frame.extent.toFixed(4)}`,
    `#define MOTIF_BORDER ${(frame.border ?? 0).toFixed(4)}`,
  ].join('\n');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${defines}\n${HEADER}`)
    .replace(
      '#include <map_fragment>',
      `#include <map_fragment>\n${layout === 'chess' ? CHESS : LUDO}`,
    );
}

/**
 * Matériau du dessus du plateau. Sans motif : exactement le matériau d'origine.
 * `paper` (Ludo) : couleur du papier, seule zone où le motif est franc.
 */
export function boardMaterial(
  map: Texture,
  roughness: number,
  motif: BoardMotif | null | undefined,
  layout: BoardLayout,
  frame: BoardFrame,
  paper = '#ffffff',
): MeshStandardMaterial {
  const mat = new MeshStandardMaterial({ map, roughness });
  if (!motif) return mat;
  const uniforms = {
    uMotifInk: { value: new Color(motif.ink) },
    uMotifAccent: { value: new Color(motif.accent) },
    uMotifPaper: { value: new Color(paper) },
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    patchBoardShader(shader, motif.kind, layout, frame);
  };
  mat.customProgramCacheKey = () =>
    `motif:${motif.kind}:${layout}:${frame.extent}:${frame.border ?? 0}`;
  return mat;
}
