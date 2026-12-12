import { CanvasTexture, PCFShadowMap, SRGBColorSpace, WebGLRenderer, type Texture } from 'three';
import { AnimationQuality, MOBILE_PIXEL_RATIO_CAP } from './mobile-quality';
import { disableBlur, getTheme, type Theme } from '../ui/theme';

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
    quality.pause();
    observer.disconnect();
    r.setAnimationLoop(null);
    r.domElement.remove();
  };
}

// ---------------------------------------------------------------------------
// Mesure des FPS pendant les animations et plafond adaptatif de densité (section 4.5)

const quality = new AnimationQuality();

export function pauseFrameMeasurement(): void {
  quality.pause();
}

/** Appeler avant le rendu : Three.js efface le canevas en changeant sa densité. */
export function reportAnimatedFrame(now: number): void {
  if (!renderer) return;
  const limit = isMobileDevice() ? Math.min(window.devicePixelRatio, MOBILE_PIXEL_RATIO_CAP) : null;
  const wasDegraded = quality.degraded;
  const next = quality.frame(now, renderer.getPixelRatio(), limit);
  if (!wasDegraded && quality.degraded) disableBlur();
  if (next !== undefined) renderer.setPixelRatio(next);
}

export function currentFps(): number {
  return quality.fps;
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
    degraded: quality.degraded,
    geometries: renderer.info.memory.geometries,
    textures: renderer.info.memory.textures,
    calls: renderer.info.render.calls,
  };
}

// ---------------------------------------------------------------------------
// Fond des scènes : le même dégradé que la page (jetons --bg, --bg-2, --halo-*), figé.

const backdrops = new Map<Theme, Texture>();

function token(style: CSSStyleDeclaration, name: string, fallback: string): string {
  return style.getPropertyValue(name).trim() || fallback;
}

/**
 * Texture de fond partagée par toutes les scènes (une par thème, jamais libérée : 256 × 256 px).
 * Un seul quad plein écran par image : aucun coût mesurable, contrairement à un canvas transparent
 * composé par le navigateur au-dessus du fond CSS.
 */
export function sceneBackdrop(): Texture {
  const theme = getTheme();
  const cached = backdrops.get(theme);
  if (cached) return cached;
  const style = getComputedStyle(document.documentElement);
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const base = ctx.createLinearGradient(0, 0, size * 0.4, size);
    base.addColorStop(0, token(style, '--bg', '#14110f'));
    base.addColorStop(1, token(style, '--bg-2', '#1c1714'));
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, size, size);
    const halo = (x: number, y: number, r: number, color: string): void => {
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, color);
      g.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
    };
    halo(size * 0.18, size * 0.12, size * 0.7, token(style, '--halo-accent', 'rgba(0, 0, 0, 0)'));
    halo(size * 0.88, size * 0.9, size * 0.75, token(style, '--halo-blue', 'rgba(0, 0, 0, 0)'));
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  backdrops.set(theme, texture);
  return texture;
}
