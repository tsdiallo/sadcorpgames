import {
  COLOR_LETTERS,
  STEPS_TO_FINISH,
  progressOf,
  type LudoColor,
  type LudoMove,
} from '@jeux/ludo-core';

/**
 * Libellés des pions jouables (Lot 2a) : ce que le coup change pour le joueur, pas un numéro de
 * case du parcours (« case 43 » ne parle à personne). « R1 +4 · à 6 cases de la maison »,
 * « R2 sort », « R3 +5 · arrive ! », avec « · prise » quand le pion prend.
 */

/** Cases qui restent avant l'arrivée depuis une position (0 : arrivé). */
export function stepsLeft(color: LudoColor, move: LudoMove): number {
  return Math.max(0, STEPS_TO_FINISH - progressOf(color, move.to));
}

/** Avance du coup en cases (sortie d'écurie : 0). */
export function stepsGained(color: LudoColor, move: LudoMove): number {
  if (move.enters) return 0;
  return Math.max(0, progressOf(color, move.to) - progressOf(color, move.from));
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n > 1 ? 's' : ''}`;
}

/** Fin du libellé : distance de la maison, ou arrivée. */
function whereTo(color: LudoColor, move: LudoMove): string {
  const left = stepsLeft(color, move);
  if (left === 0) return 'arrive !';
  return `à ${plural(left, 'case')} de la maison`;
}

/** Libellé court d'un bouton (« R1 +4 · à 6 cases de la maison · prise »). */
export function shortMove(color: LudoColor, m: LudoMove): string {
  const label = `${COLOR_LETTERS[color]}${m.token + 1}`;
  const capture = m.captures.length > 0 ? ' · prise' : '';
  if (m.enters) return `${label} sort${capture}`;
  return `${label} +${stepsGained(color, m)} · ${whereTo(color, m)}${capture}`;
}

/** Phrase complète pour les lecteurs d'écran. */
export function describeMove(color: LudoColor, m: LudoMove): string {
  const label = `Pion ${COLOR_LETTERS[color]}${m.token + 1}`;
  const capture = m.captures.length > 0 ? ' Il prend un pion adverse !' : '';
  if (m.enters) return `${label} : sort de l’écurie.${capture}`;
  const gained = stepsGained(color, m);
  return `${label} : avance de ${plural(gained, 'case')}, ${whereTo(color, m)}.${capture}`;
}
