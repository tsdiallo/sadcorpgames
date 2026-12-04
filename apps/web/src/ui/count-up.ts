import { prefersReducedMotion } from '../a11y/live';

/**
 * Compteur animé (Lot 2bis-b) : un nombre défile de sa dernière valeur affichée vers la nouvelle,
 * en 300 ms au plus, sans rien bloquer. Mouvement réduit : la valeur finale tout de suite.
 */
export const COUNT_UP_MS = 300;

/** Valeur intermédiaire à l'instant `t` (0 à 1), courbe qui ralentit à l'arrivée, arrondie. */
export function countAt(from: number, to: number, t: number): number {
  const k = Math.min(1, Math.max(0, t));
  const eased = 1 - (1 - k) ** 3;
  return Math.round(from + (to - from) * eased);
}

export function countUp(
  el: HTMLElement,
  from: number,
  to: number,
  format: (n: number) => string = (n) => n.toLocaleString('fr-FR'),
): void {
  el.classList.add('count-up');
  if (from === to || prefersReducedMotion() || typeof requestAnimationFrame !== 'function') {
    el.textContent = format(to);
    return;
  }
  const start = performance.now();
  const step = (now: number): void => {
    const t = (now - start) / COUNT_UP_MS;
    el.textContent = format(countAt(from, to, t));
    if (t < 1 && el.isConnected) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
