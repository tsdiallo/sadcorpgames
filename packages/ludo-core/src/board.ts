import type { LudoColor, TokenPosition } from './types.js';

/**
 * Index figés du plateau (section 3.2.1). Toute modification est un changement de règle.
 *
 * Anneau principal : 52 cases, index 0 à 51, parcourues dans le sens horaire.
 * Ordre de jeu horaire : Rouge, Vert, Jaune, Bleu.
 */
export const COLORS: readonly LudoColor[] = ['red', 'green', 'yellow', 'blue'];
export const TRACK_LENGTH = 52;
export const HOME_COLUMN_LENGTH = 5;
export const TOKENS_PER_PLAYER = 4;

/** Cases de départ (sûres). */
export const START_SQUARE: Readonly<Record<LudoColor, number>> = {
  red: 0,
  green: 13,
  yellow: 26,
  blue: 39,
};

/** Cases étoilées (sûres) : départ + 8. */
export const STAR_SQUARES: readonly number[] = [8, 21, 34, 47];

/** Cases sûres : les 4 départs et les 4 étoiles, et elles seules. */
export const SAFE_SQUARES: ReadonlySet<number> = new Set([0, 8, 13, 21, 26, 34, 39, 47]);

/**
 * Entrée de couloir : géométrie classique, le départ est une case en retrait du bout du bras ;
 * l'entrée est la case du milieu du bout de bras, deux cases avant le départ de sa couleur
 * (la case d'angle entre les deux n'est jamais parcourue par cette couleur).
 * Depuis cette case, le pas suivant entre dans le couloir. Ces cases NE sont PAS sûres :
 * un pion qui y attend peut être pris.
 */
export const HOME_ENTRY: Readonly<Record<LudoColor, number>> = {
  red: 50,
  green: 11,
  yellow: 24,
  blue: 37,
};

/**
 * Progression d'un pion, en pas depuis sa case de départ :
 * 0 à 50 = anneau (0 = départ, 50 = entrée de couloir),
 * 51 à 55 = couloir (homeColumn 0 à 4), 56 = arrivé.
 * L'écurie n'a pas de progression (-1).
 */
export const STEPS_TO_ENTRY = 50;
export const STEPS_TO_FINISH = STEPS_TO_ENTRY + HOME_COLUMN_LENGTH + 1; // 56

export function isSafeSquare(track: number): boolean {
  return SAFE_SQUARES.has(track);
}

export function progressOf(color: LudoColor, pos: TokenPosition): number {
  if (pos === 'yard') return -1;
  if (pos === 'finished') return STEPS_TO_FINISH;
  if ('homeColumn' in pos) return STEPS_TO_ENTRY + 1 + pos.homeColumn;
  return (pos.track - START_SQUARE[color] + TRACK_LENGTH) % TRACK_LENGTH;
}

/** Position correspondant à une progression (0 à 56). */
export function positionAt(color: LudoColor, progress: number): TokenPosition {
  if (progress < 0) return 'yard';
  if (progress >= STEPS_TO_FINISH) return 'finished';
  if (progress > STEPS_TO_ENTRY) return { homeColumn: progress - STEPS_TO_ENTRY - 1 };
  return { track: (START_SQUARE[color] + progress) % TRACK_LENGTH };
}

export function samePosition(a: TokenPosition, b: TokenPosition): boolean {
  if (typeof a === 'string' || typeof b === 'string') return a === b;
  if ('track' in a && 'track' in b) return a.track === b.track;
  if ('homeColumn' in a && 'homeColumn' in b) return a.homeColumn === b.homeColumn;
  return false;
}

/** Couleurs présentes selon le nombre de joueurs (Rouge toujours présent et premier). */
export function colorsFor(playerCount: 2 | 3 | 4): LudoColor[] {
  if (playerCount === 2) return ['red', 'yellow']; // face à face
  if (playerCount === 3) return ['red', 'green', 'yellow'];
  return ['red', 'green', 'yellow', 'blue'];
}

export const COLOR_NAMES_FR: Readonly<Record<LudoColor, string>> = {
  red: 'Rouge',
  green: 'Vert',
  yellow: 'Jaune',
  blue: 'Bleu',
};

/** Lettre affichée sur les pions (la couleur n'est jamais le seul indice). */
export const COLOR_LETTERS: Readonly<Record<LudoColor, string>> = {
  red: 'R',
  green: 'V',
  yellow: 'J',
  blue: 'B',
};
