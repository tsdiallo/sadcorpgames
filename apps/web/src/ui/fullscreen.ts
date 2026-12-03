import { h } from './dom';

/**
 * Plein écran : uniquement sur un geste (jamais automatiquement). Sur iPhone, l'API n'existe pas
 * pour une page : on propose à la place d'ajouter l'appli à l'écran d'accueil (mode autonome).
 */

export type FullscreenOffer = 'button' | 'ios-hint' | 'none';

export interface FullscreenEnv {
  /** `requestFullscreen` existe et le document l'autorise. */
  api: boolean;
  ios: boolean;
  /** Déjà lancée depuis l'écran d'accueil (mode autonome) : rien à proposer. */
  standalone: boolean;
}

export function fullscreenOffer(env: FullscreenEnv): FullscreenOffer {
  if (env.standalone) return 'none';
  if (env.api) return 'button';
  return env.ios ? 'ios-hint' : 'none';
}

/** iPhone, iPod, ou iPad (qui se présente comme un Mac tactile). */
export function isIos(userAgent: string, platform: string, maxTouchPoints: number): boolean {
  return /iPhone|iPad|iPod/.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1);
}

function currentEnv(): FullscreenEnv {
  const doc = document as Document & { webkitFullscreenEnabled?: boolean };
  const nav = navigator as Navigator & { standalone?: boolean };
  return {
    api:
      typeof document.documentElement.requestFullscreen === 'function' &&
      doc.fullscreenEnabled !== false,
    ios: isIos(navigator.userAgent, navigator.platform, navigator.maxTouchPoints),
    standalone: nav.standalone === true || window.matchMedia('(display-mode: standalone)').matches,
  };
}

export const IOS_HINT = 'Pour jouer en plein écran : Partager → Sur l’écran d’accueil.';

/**
 * Élément à placer dans le tiroir : un bouton « Plein écran » / « Quitter le plein écran », la
 * ligne d'aide sur iPhone, ou rien. `dispose` retire l'écouteur.
 */
export function fullscreenControl(): { element: HTMLElement | null; dispose: () => void } {
  const offer = fullscreenOffer(currentEnv());
  if (offer === 'ios-hint') {
    return { element: h('p', { class: 'muted drawer-hint' }, IOS_HINT), dispose: () => {} };
  }
  if (offer === 'none') return { element: null, dispose: () => {} };
  const button = h('button', { class: 'btn', type: 'button' }) as HTMLButtonElement;
  const label = (): void => {
    button.textContent = document.fullscreenElement ? 'Quitter le plein écran' : 'Plein écran';
  };
  label();
  button.addEventListener('click', () => {
    const done = document.fullscreenElement
      ? document.exitFullscreen()
      : document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    done.catch(() => {
      // Refusé par le navigateur (réglage, iframe…) : la partie continue normalement.
    });
  });
  document.addEventListener('fullscreenchange', label);
  return {
    element: button,
    dispose: () => document.removeEventListener('fullscreenchange', label),
  };
}
