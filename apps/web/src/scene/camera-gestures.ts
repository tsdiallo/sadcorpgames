/**
 * Gestes de caméra (pure, testable) : deux doigts pour pincer (zoom) et glisser (tourner), molette
 * et clic droit sur bureau. La caméra reste bornée : jamais sous le plateau, zoom limité.
 */

export interface CameraPose {
  radius: number;
  /** Angle depuis la verticale (0 = vue de dessus). */
  phi: number;
  /** Azimut autour du plateau. */
  theta: number;
}

export interface CameraBounds {
  minRadius: number;
  maxRadius: number;
  minPhi: number;
  maxPhi: number;
}

export interface Point {
  x: number;
  y: number;
}

/** Radians de rotation par pixel de glissement. */
export const ROTATE_PER_PX = 0.008;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

export function clampPose(p: CameraPose, b: CameraBounds): CameraPose {
  return {
    radius: clamp(p.radius, b.minRadius, b.maxRadius),
    phi: clamp(p.phi, b.minPhi, b.maxPhi),
    theta: p.theta,
  };
}

/** Rotation par glissement (clic droit, ou milieu des deux doigts). */
export function rotateBy(p: CameraPose, dx: number, dy: number, b: CameraBounds): CameraPose {
  return clampPose(
    { radius: p.radius, phi: p.phi - dy * ROTATE_PER_PX, theta: p.theta - dx * ROTATE_PER_PX },
    b,
  );
}

/** Zoom multiplicatif (facteur > 1 : la caméra s'éloigne). */
export function zoomBy(p: CameraPose, factor: number, b: CameraBounds): CameraPose {
  if (!(factor > 0) || !Number.isFinite(factor)) return p;
  return clampPose({ ...p, radius: p.radius * factor }, b);
}

/**
 * Geste à deux doigts entre deux instants : l'écart des doigts règle le zoom (écarter = zoomer),
 * le déplacement de leur milieu fait tourner la caméra.
 */
export function twoFingerStep(
  p: CameraPose,
  before: readonly [Point, Point],
  after: readonly [Point, Point],
  b: CameraBounds,
): CameraPose {
  const dist = (pair: readonly [Point, Point]) =>
    Math.hypot(pair[0].x - pair[1].x, pair[0].y - pair[1].y);
  const mid = (pair: readonly [Point, Point]) => ({
    x: (pair[0].x + pair[1].x) / 2,
    y: (pair[0].y + pair[1].y) / 2,
  });
  const d0 = dist(before);
  const d1 = dist(after);
  const zoomed = d0 > 0 && d1 > 0 ? zoomBy(p, d0 / d1, b) : p;
  const m0 = mid(before);
  const m1 = mid(after);
  return rotateBy(zoomed, m1.x - m0.x, m1.y - m0.y, b);
}

/**
 * Rayon virtuel de zoom orthographique. Le plateau est centré à mi-hauteur des pièces,
 * avec 1,25 unité de part et d'autre pour les couronnes et le socle, et 4 % de marge.
 * Les quatre orientations de jeu ont le même encombrement.
 */
export function orthoFitRadius(half: number, phi: number, aspect: number): number {
  const vertical = half * Math.cos(phi) + 1.25 * Math.sin(phi);
  return (4 * Math.max(half / aspect, vertical)) / 0.96;
}

/** Le panneau de fin prolonge le champ vers le bas sans étirer la zone jouable. */
export function orthoFrame(radius: number, width: number, height: number, frame: number) {
  const top = radius / 4;
  const right = (top * width) / frame;
  return { left: -right, right, top, bottom: top - (2 * top * height) / frame };
}
