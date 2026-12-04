import { impact, momentMs } from './motion';
import type { TensionHost } from './tension';

/**
 * Bannière d'un moment fort (Lot 4) : « Combo ×2 » au Ludo. Un court texte en haut du cadre, hors
 * du plateau (aucune case ni pièce cachée), jamais la couleur seule (le texte dit tout ; la couleur du joueur n'est qu'un liseré). Elle dure
 * moins de 1,5 s, se passe d'un tap comme les animations, et ne capte aucun pointeur.
 * Lecteurs d'écran : `role="status"`, lue une fois.
 */
export const BANNER_MS = momentMs(1200);

export function showMomentBanner(host: TensionHost, text: string, accent: string): HTMLElement {
  const el = document.createElement('div');
  el.className = 'moment-banner';
  el.setAttribute('role', 'status');
  el.textContent = text;
  el.style.setProperty('--moment-accent', accent);
  host.overlay().append(el);
  const still = host.reducedMotion;
  void host.tweens
    .run(
      BANNER_MS,
      (k) => {
        // Entrée vive (impact), tenue, puis fondu sur le dernier quart.
        const enter = Math.min(1, k / 0.25);
        const scale = still ? 1 : 0.6 + 0.4 * impact(enter);
        el.style.opacity = String(k < 0.75 ? Math.min(1, enter * 1.5) : (1 - k) / 0.25);
        el.style.transform = `translate(-50%, 0) scale(${scale.toFixed(3)})`;
      },
      (t) => t,
    )
    .finally(() => el.remove());
  return el;
}
