import { Color, type Material, type WebGLProgramParametersWithUniforms } from 'three';
import type { MatStyle } from '../cosmetics/store';

/**
 * Grains procéduraux des skins (Lot 4) : veinage du bois, ivoire végétal, patine du bronze,
 * cauris, perles de verre, et les veines d'or du kintsugi. Tout est calculé dans le shader du
 * matériau, à partir de la position du point sur la pièce (repère de l'objet) : aucune texture,
 * aucun fichier, aucun appel de dessin en plus. Les motifs sont des formes géométriques simples et
 * du bruit, recréés ici (aucune copie d'un objet existant).
 *
 * Le matériau de base (sans skin) n'est jamais modifié : seuls les styles qui demandent un grain
 * ou des veines passent par ici.
 */

type Grain = NonNullable<MatStyle['grain']>;

interface SkinShader {
  grain?: Grain;
  veins?: string;
}

interface SkinUniforms {
  uSkinGrain: { value: Color };
  uSkinVeinColor: { value: Color };
  /** Avancée des veines du kintsugi : 0 (aucune) à 1 (toutes dessinées). */
  uSkinVeins: { value: number };
}

/** Uniformes de chaque matériau patché (les clones en reçoivent de neufs). */
const uniformsOf = new WeakMap<Material, SkinUniforms>();
const shaderOf = new WeakMap<Material, SkinShader>();

const GRAIN_INDEX: Record<Grain['kind'], number> = {
  veinage: 1,
  ivoire: 2,
  patine: 3,
  cauris: 4,
  perles: 5,
};

/** Bruit de valeur 3D et fbm : de quoi faire des veines, des nuages et des plaques. */
const NOISE = /* glsl */ `
varying vec3 vSkinPos;
varying vec3 vSkinNormal;
uniform vec3 uSkinGrain;
uniform vec3 uSkinVeinColor;
uniform float uSkinVeins;

float skinHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float skinNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(skinHash(i), skinHash(i + vec3(1.0, 0.0, 0.0)), f.x),
        mix(skinHash(i + vec3(0.0, 1.0, 0.0)), skinHash(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(skinHash(i + vec3(0.0, 0.0, 1.0)), skinHash(i + vec3(1.0, 0.0, 1.0)), f.x),
        mix(skinHash(i + vec3(0.0, 1.0, 1.0)), skinHash(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
    f.z);
}

float skinFbm(vec3 p) {
  float sum = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 3; i++) {
    sum += amp * skinNoise(p);
    p = p * 2.03 + vec3(1.7, 9.2, 3.1);
    amp *= 0.5;
  }
  return sum / 0.875;
}

/** Trait fin et net (anticrénelé) là où d s'annule. */
float skinLine(float d, float width) {
  float w = fwidth(d) + 1e-4;
  return 1.0 - smoothstep(width, width + 1.5 * w, abs(d));
}
`;

/**
 * Corps du grain, juste après la couleur de base : modifie `diffuseColor` et prépare les
 * corrections de rugosité et de métal (appliquées après leurs propres chunks).
 */
const GRAIN = /* glsl */ `
float skinRoughTarget = 0.0;
float skinRoughAmount = 0.0;
float skinMetalScale = 1.0;
float skinVein = 0.0;
{
  vec3 p = vSkinPos;
  vec3 n = normalize(vSkinNormal);
  vec3 base = diffuseColor.rgb;
#if SKIN_GRAIN == 1
  // Veinage : cernes d'un tronc décentré, déformés par du bruit, et fibres verticales.
  float warp = skinFbm(p * vec3(3.0, 0.8, 3.0)) * 1.6;
  float r = length(p.xz - vec2(0.55, 0.2)) * 22.0 + warp + p.y * 2.0;
  float ring = smoothstep(0.55, 0.95, fract(r));
  float fiber = skinNoise(vec3(p.x * 60.0, p.y * 3.0, p.z * 60.0));
  float g = clamp(ring * 0.75 + fiber * 0.3, 0.0, 1.0);
  diffuseColor.rgb = mix(base, uSkinGrain, g * 0.7);
  skinRoughTarget = 0.75;
  skinRoughAmount = g * 0.5;
#elif SKIN_GRAIN == 2
  // Ivoire végétal : nuages chauds et fines lignes de croissance horizontales.
  float bands = sin(p.y * 140.0 + skinFbm(p * 6.0) * 6.0) * 0.5 + 0.5;
  float cloud = skinFbm(p * 4.0);
  float g = 0.4 * smoothstep(0.55, 1.0, bands) + 0.5 * smoothstep(0.45, 0.85, cloud);
  diffuseColor.rgb = mix(base, uSkinGrain, g * 0.75);
#elif SKIN_GRAIN == 3
  // Patine : vert-de-gris par plaques, surtout sur les faces tournées vers le haut et en bas de la
  // pièce ; le métal reste poli ailleurs.
  float up = clamp(n.y, 0.0, 1.0);
  float low = 1.0 - smoothstep(0.0, 0.45, p.y);
  float amount = smoothstep(0.64, 0.72, skinFbm(p * 5.0 + 2.0) + 0.12 * up + 0.1 * low);
  float speck = smoothstep(0.8, 0.86, skinNoise(p * 38.0));
  amount = max(amount, speck * 0.5);
  diffuseColor.rgb = mix(base, uSkinGrain, amount);
  skinMetalScale = 1.0 - 0.9 * amount;
  skinRoughTarget = 0.85;
  skinRoughAmount = amount;
#elif SKIN_GRAIN == 4
  // Cauris : taches brunes sur le dos lustré et une ceinture de six coquillages autour du fût
  // (ellipse claire cernée, fente dentelée au milieu).
  float spots = smoothstep(0.72, 0.78, skinNoise(p * 40.0));
  diffuseColor.rgb = mix(base, uSkinGrain, spots * 0.45);
  float ang = atan(p.z, p.x);
  float arc = (fract(ang / 6.2831853 * 6.0) - 0.5) * 6.2831853 / 6.0 * length(p.xz);
  vec2 q = vec2(arc / 0.058, (p.y - 0.27) / 0.085);
  float e = length(q);
  float shell = 1.0 - smoothstep(1.0 - 1.5 * fwidth(e), 1.0, e);
  float rim = shell * smoothstep(0.72, 0.9, e);
  float slit = (1.0 - smoothstep(0.1, 0.18, abs(q.x))) * (1.0 - smoothstep(0.62, 0.72, abs(q.y)));
  float teeth = step(abs(q.x), 0.32) * step(fract(q.y * 4.0 + 0.5), 0.3) * step(abs(q.y), 0.62);
  vec3 cream = mix(vec3(0.93, 0.86, 0.74), base, 0.15);
  diffuseColor.rgb = mix(diffuseColor.rgb, cream, shell);
  diffuseColor.rgb = mix(diffuseColor.rgb, uSkinGrain, shell * max(rim * 0.6, max(slit, teeth * 0.8)));
#elif SKIN_GRAIN == 5
  // Perles de verre : fines bandes claires et une rangée d'« yeux » autour du fût.
  float band = skinLine(p.y - 0.09, 0.008) + skinLine(p.y - 0.47, 0.007) + skinLine(p.y - 0.53, 0.007);
  diffuseColor.rgb = mix(base, uSkinGrain, clamp(band, 0.0, 1.0) * 0.9);
  float ang = atan(p.z, p.x);
  float arc = (fract(ang / 6.2831853 * 7.0) - 0.5) * 6.2831853 / 7.0 * length(p.xz);
  float d = length(vec2(arc, p.y - 0.27));
  float eye = 1.0 - smoothstep(0.042, 0.042 + 1.5 * fwidth(d), d);
  float pupil = 1.0 - smoothstep(0.018, 0.018 + 1.5 * fwidth(d), d);
  diffuseColor.rgb = mix(diffuseColor.rgb, uSkinGrain, eye);
  diffuseColor.rgb = mix(diffuseColor.rgb, base * 0.35, pupil);
#endif
#ifdef SKIN_VEINS
  // Kintsugi : fissures (lignes de niveau de deux bruits) qui se propagent selon uSkinVeins.
  // Au repos (uSkinVeins nul, même valeur pour toute la pièce), rien n'est calculé.
  if (uSkinVeins > 0.0) {
    float vn = skinNoise(p * 4.2 + 7.0);
    float crack = skinLine(vn - 0.5, 0.012);
    float vn2 = skinNoise(p * 9.0 + 3.0);
    float branch = skinLine(vn2 - 0.5, 0.008) * smoothstep(0.35, 0.6, skinNoise(p * 2.0 + 1.0));
    float front = skinNoise(p * 1.3 + 4.0);
    float reveal = 1.0 - smoothstep(uSkinVeins * 1.3 - 0.3, uSkinVeins * 1.3 - 0.2, front);
    skinVein = max(crack, branch * 0.85) * reveal;
    diffuseColor.rgb = mix(diffuseColor.rgb, uSkinVeinColor, skinVein);
  }
#endif
}
`;

const ROUGH_METAL = /* glsl */ `
roughnessFactor = mix(roughnessFactor, skinRoughTarget, skinRoughAmount);
metalnessFactor *= skinMetalScale;
metalnessFactor = mix(metalnessFactor, 1.0, skinVein);
roughnessFactor = mix(roughnessFactor, 0.28, skinVein);
`;

/** Points d'ancrage dans les shaders de three.js (vérifiés par un test à chaque mise à jour). */
export const SKIN_ANCHORS = {
  vertex: ['#include <common>', '#include <begin_vertex>'],
  fragment: [
    '#include <common>',
    '#include <color_fragment>',
    '#include <metalnessmap_fragment>',
    '#include <emissivemap_fragment>',
  ],
} as const;

/** Réécrit les shaders d'un matériau standard ou physique pour y ajouter grain et veines. */
export function patchSkinShaders(
  shader: Pick<WebGLProgramParametersWithUniforms, 'vertexShader' | 'fragmentShader'>,
  info: SkinShader,
): void {
  const defines = [
    `#define SKIN_GRAIN ${info.grain ? GRAIN_INDEX[info.grain.kind] : 0}`,
    info.veins ? '#define SKIN_VEINS' : '',
  ].join('\n');
  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <common>',
      '#include <common>\nvarying vec3 vSkinPos;\nvarying vec3 vSkinNormal;',
    )
    .replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\nvSkinPos = position;\nvSkinNormal = objectNormal;',
    );
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${defines}\n${NOISE}`)
    .replace('#include <color_fragment>', `#include <color_fragment>\n${GRAIN}`)
    .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${ROUGH_METAL}`)
    .replace(
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uSkinVeinColor * 0.3 * skinVein;',
    );
}

/** Clé de programme : un programme compilé par combinaison grain × veines, partagé ensuite. */
export function skinProgramKey(info: SkinShader): string {
  return `skin:${info.grain?.kind ?? '-'}:${info.veins ? 'veines' : '-'}`;
}

/** Le style demande-t-il un grain ou des veines (donc un shader patché) ? */
export function hasSkinShader(style: Pick<MatStyle, 'grain' | 'veins'>): boolean {
  return style.grain !== undefined || style.veins !== undefined;
}

/** Ajoute grain et veines d'un style au matériau (sans effet si le style n'en a pas). */
export function applySkinShader(mat: Material, style: Pick<MatStyle, 'grain' | 'veins'>): void {
  if (!hasSkinShader(style)) return;
  const info: SkinShader = {
    ...(style.grain ? { grain: style.grain } : {}),
    ...(style.veins ? { veins: style.veins } : {}),
  };
  const uniforms: SkinUniforms = {
    uSkinGrain: { value: new Color(style.grain?.color ?? '#000000') },
    uSkinVeinColor: { value: new Color(style.veins ?? '#000000') },
    uSkinVeins: { value: 0 },
  };
  uniformsOf.set(mat, uniforms);
  shaderOf.set(mat, info);
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    patchSkinShaders(shader, info);
  };
  mat.customProgramCacheKey = () => skinProgramKey(info);
}

/**
 * Copie d'un matériau de skin (pièce prise qui s'efface) : `clone()` de three.js ne recopie pas
 * le shader patché, on le repose sur la copie, avec ses propres uniformes.
 */
export function cloneSkinMaterial<T extends Material>(mat: T): T {
  const copy = mat.clone() as T;
  const info = shaderOf.get(mat);
  if (info) applySkinShader(copy, info);
  return copy;
}

/** Le matériau porte-t-il les veines du kintsugi ? */
export function hasVeins(mat: Material): boolean {
  return shaderOf.get(mat)?.veins !== undefined;
}

/** Avancée des veines (0 à 1) d'un matériau qui en porte. */
export function setVeins(mat: Material, progress: number): void {
  const u = uniformsOf.get(mat);
  if (u) u.uSkinVeins.value = Math.min(1, Math.max(0, progress));
}
