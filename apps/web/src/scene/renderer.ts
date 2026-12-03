import { PCFShadowMap, WebGLRenderer } from 'three';

/**
 * Un seul WebGLRenderer pour toute l'application (section 2.1) : il est créé à la
 * première demande puis recyclé entre les phases. Son <canvas> est déplacé dans le
 * conteneur de l'écran actif ; chaque écran garde sa propre scène et la libère en partant.
 */

export class RendererUnavailableError extends Error {
  constructor() {
    super('WebGL indisponible');
    this.name = 'RendererUnavailableError';
  }
}

let renderer: WebGLRenderer | null = null;

export function isMobileDevice(): boolean {
  return window.matchMedia('(pointer: coarse)').matches;
}

export function getRenderer(): WebGLRenderer {
  if (renderer) return renderer;
  try {
    renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  } catch {
    throw new RendererUnavailableError();
  }
  // Densité de pixels : plafonnée à 1,5 sur mobile dès le départ, à 2 sur bureau.
  renderer.setPixelRatio(
    Math.min(window.devicePixelRatio, isMobileDevice() ? MOBILE_PIXEL_RATIO_CAP : 2),
  );
  // Ombres portées (bonus) : sur bureau uniquement ; coupées sur mobile (section 4.5).
  renderer.shadowMap.enabled = !isMobileDevice();
  renderer.shadowMap.type = PCFShadowMap;
  renderer.domElement.setAttribute('aria-hidden', 'true');
  return renderer;
}

/** Place le canvas dans un conteneur et l'adapte à sa taille. Retourne une fonction de détachement. */
export function attachRenderer(
  container: HTMLElement,
  onResize: (width: number, height: number) => void,
): () => void {
  const r = getRenderer();
  container.prepend(r.domElement);
  const observer = new ResizeObserver(() => {
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    r.setSize(width, height, false);
    onResize(width, height);
  });
  observer.observe(container);
  return () => {
    observer.disconnect();
    r.setAnimationLoop(null);
    r.domElement.remove();
  };
}

// ---------------------------------------------------------------------------
// Mesure des FPS pendant les animations et plafond adaptatif de densité (section 4.5)

export const MOBILE_PIXEL_RATIO_CAP = 1.5;
const WINDOW = 30; // images d'animation consécutives prises en compte

const frameTimes: number[] = [];
let lastFrameAt = 0;
let degraded = false;

/**
 * Appelé à chaque image dessinée pendant une animation : mesure des FPS (overlay ?debug=1). Filet
 * de sécurité : si la densité dépasse encore 1,5 sur mobile et que la moyenne des 30 dernières
 * images descend sous 30 FPS, elle est plafonnée à 1,5 pour la session.
 */
export function reportAnimatedFrame(now: number): void {
  const dt = lastFrameAt ? now - lastFrameAt : 0;
  lastFrameAt = now;
  // Une pause (> 250 ms) marque le début d'une nouvelle animation : on ne la compte pas.
  if (dt <= 0 || dt > 250) return;
  frameTimes.push(dt);
  if (frameTimes.length > WINDOW) frameTimes.shift();
  if (
    !degraded &&
    renderer &&
    isMobileDevice() &&
    frameTimes.length === WINDOW &&
    currentFps() < 30 &&
    renderer.getPixelRatio() > MOBILE_PIXEL_RATIO_CAP
  ) {
    degraded = true;
    renderer.setPixelRatio(MOBILE_PIXEL_RATIO_CAP);
  }
}

/** FPS moyens des dernières images d'animation (0 si aucune mesure). */
export function currentFps(): number {
  if (frameTimes.length === 0) return 0;
  const avg = frameTimes.reduce((a, b) => a + b, 0) / frameTimes.length;
  return 1000 / avg;
}

/** Informations de diagnostic (overlay ?debug=1). */
export function rendererStats(): {
  pixelRatio: number;
  degraded: boolean;
  geometries: number;
  textures: number;
  calls: number;
} | null {
  if (!renderer) return null;
  return {
    pixelRatio: renderer.getPixelRatio(),
    degraded,
    geometries: renderer.info.memory.geometries,
    textures: renderer.info.memory.textures,
    calls: renderer.info.render.calls,
  };
}
