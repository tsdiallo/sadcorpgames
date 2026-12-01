import { WebGLRenderer } from 'three';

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
  // Plafond de densité : 2 sur bureau, 1,5 sur mobile (section 4.5).
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, isMobileDevice() ? 1.5 : 2));
  // Ombres coupées au MVP (mobile par défaut ; optionnelles sur bureau, non activées ici).
  renderer.shadowMap.enabled = false;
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
