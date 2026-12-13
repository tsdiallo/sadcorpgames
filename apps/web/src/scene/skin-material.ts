import { SOFT } from '../scene/soft-light';
import {
  Color,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PMREMGenerator,
  type ColorRepresentation,
  type Texture,
} from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { MatStyle } from '../cosmetics/store';
import { getRenderer } from './renderer';
import { applySkinShader } from './skin-grain';

/**
 * Matériau d'une pièce ou d'un pion habillé d'un skin (cosmétique, sans effet sur le jeu).
 *
 * Les finitions (vernis, irisation, satiné, métal, brillant) n'ont rien à refléter sans
 * environnement lumineux : un pion « nacre » paraissait alors plus terne que le pion de base. On
 * leur donne donc un environnement de studio généré dans le code (RoomEnvironment de Three.js,
 * sous licence MIT comme Three.js : aucun fichier, aucune image), calculé une seule fois.
 *
 * Seuls les matériaux de skin le reçoivent : l'apparence de base (sans skin) reste identique.
 */

let env: Texture | null | undefined;

/** Environnement de studio partagé (null si le rendu 3D n'est pas disponible, par ex. en test). */
function studioEnvironment(): Texture | null {
  if (env !== undefined) return env;
  try {
    const pmrem = new PMREMGenerator(getRenderer());
    env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
  } catch {
    env = null;
  }
  return env;
}

/** Couleur de l'équipe, éventuellement éclaircie vers une teinte (nacre, porcelaine…). */
export function tinted(
  base: ColorRepresentation,
  tint: { color: string; amount: number } | undefined,
): Color {
  const c = new Color(base);
  return tint ? c.lerp(new Color(tint.color), Math.min(1, Math.max(0, tint.amount))) : c;
}

/** Le skin a besoin de reflets pour se voir (finition, métal, surface brillante). */
export function needsReflections(style: MatStyle): boolean {
  return (
    (style.clearcoat ?? 0) > 0 ||
    (style.iridescence ?? 0) > 0 ||
    (style.sheen ?? 0) > 0 ||
    style.envIntensity !== undefined ||
    style.metalness >= 0.2 ||
    style.roughness <= 0.3
  );
}

/** Le skin demande le matériau physique (vernis, irisation, satiné). */
export function needsPhysical(style: MatStyle): boolean {
  return (style.clearcoat ?? 0) > 0 || (style.iridescence ?? 0) > 0 || (style.sheen ?? 0) > 0;
}

/**
 * Matériau d'un skin. Sans skin (`style` absent) : le matériau de base d'origine, inchangé.
 * `withEnvironment` : faux en test (pas de contexte WebGL).
 */
export function skinMaterial(
  style: MatStyle | null | undefined,
  fallback: ColorRepresentation,
  base: { roughness: number; metalness: number },
  withEnvironment = true,
): MeshStandardMaterial {
  if (!style) return new MeshStandardMaterial({ color: fallback, ...base });
  const common = {
    color: style.color ?? tinted(fallback, style.tint),
    roughness: style.roughness,
    metalness: style.metalness,
    ...(style.emissive
      ? { emissive: style.emissive, emissiveIntensity: (style.emissiveIntensity ?? 0.3) * SOFT.glow }
      : {}),
  };
  const mat = needsPhysical(style)
    ? new MeshPhysicalMaterial({
        ...common,
        clearcoat: style.clearcoat ?? 0,
        clearcoatRoughness: 0.32,
        iridescence: style.iridescence ?? 0,
        iridescenceIOR: 1.35,
        iridescenceThicknessRange: [180, 620],
        sheen: style.sheen ?? 0,
        sheenColor: style.sheenColor ?? '#ffffff',
      })
    : new MeshStandardMaterial(common);
  if (needsReflections(style)) {
    const map = withEnvironment ? studioEnvironment() : null;
    if (map) mat.envMap = map;
    mat.envMapIntensity = (style.envIntensity ?? 1) * SOFT.reflection;
  }
  // Lot 4 : grain procédural (bois, patine, cauris…) et veines du kintsugi, dans le shader.
  applySkinShader(mat, style);
  return mat;
}
