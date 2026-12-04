import type { Easing } from './tween';

/**
 * Courbes communes des moments forts (cosmétiques, Lot 4) : toutes les animations du jeu partagent
 * le même « toucher » en trois temps — anticipation (on recule un peu), impact (on dépasse), retour
 * (on se pose). Un seul module pour que le dé, les pions, les pièces et les effets se répondent.
 *
 * Règles communes :
 * - un moment dure toujours moins de MOMENT_MAX_MS (1,5 s) ; `momentMs` le garantit ;
 * - il se passe d'un tap (BoardStage → TweenRunner.skip) et ne bloque jamais la partie : le serveur
 *   ne l'attend pas, et le passer chez soi ne change rien chez les autres.
 */

export const MOMENT_MAX_MS = 1500;

/** Durée sûre d'un moment : jamais plus de 1,5 s (un peu moins, pour la marge d'une image). */
export function momentMs(ms: number): number {
  return Math.max(0, Math.min(MOMENT_MAX_MS - 50, ms));
}

const clamp01 = (t: number): number => Math.max(0, Math.min(1, t));

/** Anticipation : un léger recul (sous 0) avant de partir. Finit à 1. */
export const anticipate: Easing = (t) => {
  const s = 1.2;
  const x = clamp01(t);
  return x === 1 ? 1 : x * x * ((s + 1) * x - s);
};

/** Impact : arrivée vive qui dépasse un peu la cible, puis s'y pose. Finit à 1. */
export const impact: Easing = (t) => {
  const s = 1.6;
  const x = clamp01(t) - 1;
  return x === 0 ? 1 : 1 + x * x * ((s + 1) * x + s);
};

/** Retour : ressort amorti qui oscille autour de 1 et s'y arrête. Finit à 1. */
export const settle: Easing = (t) => {
  const x = clamp01(t);
  if (x === 1) return 1;
  return 1 - Math.exp(-6 * x) * Math.cos(x * Math.PI * 3);
};

/** Cloche 0 → 1 → 0 (flash, pulsation). */
export const pulse: Easing = (t) => Math.sin(Math.PI * clamp01(t));

/**
 * Coup de poing d'échelle en trois temps sur 0 → 1 : anticipation (s'écrase), impact (s'étire),
 * retour (se pose à 1). `amount` : amplitude (0,15 = ±15 %). Renvoie l'échelle verticale ; la
 * largeur compense (volume à peu près constant).
 */
export function punch(k: number, amount = 0.15): { y: number; xz: number } {
  const x = clamp01(k);
  let y: number;
  if (x < 0.25)
    y = 1 - amount * pulse(x / 0.5); // anticipation : s'écrase
  else if (x < 0.5)
    y = 1 - amount + 2 * amount * impact((x - 0.25) / 0.25); // impact
  else y = 1 + amount - amount * settle((x - 0.5) / 0.5); // retour
  if (x === 1) y = 1;
  return { y, xz: 1 / Math.sqrt(Math.max(0.5, y)) };
}

/**
 * Tremblement de caméra : décalage qui décroît jusqu'à zéro (k de 0 à 1). Déterministe (somme de
 * sinus), pour des captures reproductibles. Jamais en mode réduit (coupé par l'appelant).
 */
export function shakeOffset(k: number, amplitude: number): { x: number; y: number } {
  const x = clamp01(k);
  const decay = (1 - x) ** 2;
  const t = x * 9;
  return {
    x: amplitude * decay * (Math.sin(t * 7.1) * 0.6 + Math.sin(t * 13.3) * 0.4),
    y: amplitude * decay * (Math.sin(t * 9.7 + 1.3) * 0.6 + Math.sin(t * 15.1) * 0.4),
  };
}
