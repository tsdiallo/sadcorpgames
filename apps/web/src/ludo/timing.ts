import type { LudoEvent, LudoGameState, LudoMove, TokenPosition } from '@jeux/ludo-core';
import { readJson, writeJson } from '../persist/storage';

/**
 * Durées du Ludo : animations du plateau et délais de l'ordinateur. L'option « Animations
 * rapides » les réduit toutes d'un coup ; « Déplacements rapides » ne raccourcit que la marche
 * des pions. « Réduire les mouvements » reste prioritaire (durées nulles dans la vue).
 */
export interface LudoTimings {
  dieRollMs: number;
  /** Un pas d'une case. */
  stepMs: number;
  /** Plafond d'un déplacement entier (sortie ou marche), quelle que soit sa longueur. */
  moveCapMs: number;
  /** Sortie de l'écurie. */
  enterMs: number;
  /** Pion pris : il s'efface, puis réapparaît dans son écurie. */
  vanishMs: number;
  appearMs: number;
  /** Pause de l'ordinateur avant de lancer, puis avant de choisir un pion. */
  aiRollDelay: number;
  aiChooseDelay: number;
}

export const NORMAL_TIMINGS: Readonly<LudoTimings> = {
  dieRollMs: 1050,
  stepMs: 190,
  moveCapMs: 1000,
  enterMs: 320,
  vanishMs: 320,
  appearMs: 260,
  aiRollDelay: 450,
  aiChooseDelay: 350,
};

export const FAST_TIMINGS: Readonly<LudoTimings> = {
  dieRollMs: 220,
  stepMs: 35,
  moveCapMs: 400,
  enterMs: 110,
  vanishMs: 100,
  appearMs: 90,
  aiRollDelay: 80,
  aiChooseDelay: 60,
};

/** Plafond d'un déplacement avec « Déplacements rapides ». */
export const FAST_MOVE_CAP_MS = 400;

/**
 * Durées en cours. `sharedDie` (en ligne) : le dé partagé roule à la même vitesse sur tous les
 * appareils, même si ce joueur a choisi « Animations rapides » ; le reste est raccourci.
 * `fastMoves` (« Déplacements rapides ») : un déplacement ne dépasse pas FAST_MOVE_CAP_MS.
 */
export function ludoTimings(
  fast: boolean,
  sharedDie = false,
  fastMoves = false,
): Readonly<LudoTimings> {
  const base = fast
    ? sharedDie
      ? { ...FAST_TIMINGS, dieRollMs: NORMAL_TIMINGS.dieRollMs }
      : FAST_TIMINGS
    : NORMAL_TIMINGS;
  return fastMoves && base.moveCapMs > FAST_MOVE_CAP_MS
    ? { ...base, moveCapMs: FAST_MOVE_CAP_MS }
    : base;
}

/**
 * Durée totale de la marche d'un pion sur `steps` cases : un pas par case, mais jamais plus que
 * le plafond (les longs trajets accélèrent, les courts gardent leur rythme).
 */
export function walkMs(steps: number, t: Pick<LudoTimings, 'stepMs' | 'moveCapMs'>): number {
  return Math.min(Math.max(0, steps) * t.stepMs, t.moveCapMs);
}

/** Durée de la sortie d'écurie, sous le même plafond. */
export function enterMs(t: Pick<LudoTimings, 'enterMs' | 'moveCapMs'>): number {
  return Math.min(t.enterMs, t.moveCapMs);
}

const posKey = (p: TokenPosition): string =>
  typeof p === 'string' ? p : 'track' in p ? `t${p.track}` : `h${p.homeColumn}`;

/**
 * Coup à jouer tout seul : le pion à bouger quand tous les coups possibles reviennent au même
 * (un seul pion jouable, pions de l'écurie qui sortent sur un 6, pile qui avance d'un bloc) ;
 * null s'il y a un vrai choix. Deux coups sont équivalents s'ils partent de la même case pour
 * la même arrivée : le plateau qui en résulte est identique.
 */
export function autoMoveToken(moves: readonly LudoMove[]): number | null {
  const first = moves[0];
  if (!first) return null;
  const key = (m: LudoMove): string => `${posKey(m.from)}>${posKey(m.to)}`;
  const k = key(first);
  return moves.every((m) => key(m) === k) ? first.token : null;
}

/**
 * Durée d'un tour de l'ordinateur, en millisecondes, pour une suite d'événements : pause puis dé
 * pour chaque lancer, pause puis déplacement pour chaque pion joué, effacement et retour pour une
 * prise. Sert à garantir qu'un tour rapide reste court, même avec 6 + 6 + prise.
 */
export function aiTurnBudget(events: readonly LudoEvent[], fast: boolean): number {
  const t = ludoTimings(fast);
  let ms = 0;
  for (const e of events) {
    switch (e.type) {
      case 'roll':
        ms += t.aiRollDelay + t.dieRollMs;
        break;
      case 'enter':
        ms += t.aiChooseDelay + enterMs(t);
        break;
      case 'move':
        ms += t.aiChooseDelay + walkMs(e.path.length, t);
        break;
      case 'capture':
        ms += t.vanishMs + t.appearMs;
        break;
      default:
        break;
    }
  }
  return ms;
}

/**
 * Écurie près de laquelle flotte le bouton du dé : celle du joueur dont c'est le tour, seulement
 * quand il peut lancer depuis cet appareil. Null : pas de bouton.
 */
export function dieButtonColor(
  game: Pick<LudoGameState, 'phase' | 'currentPlayer'>,
  canAct: boolean,
): LudoGameState['currentPlayer'] | null {
  return canAct && game.phase === 'rolling' ? game.currentPlayer : null;
}

const FAST_KEY = 'settings:ludoFast';
const ROTATE_KEY = 'settings:ludoRotate';
const AUTO_KEY = 'settings:ludoAutoMove';
const FAST_MOVES_KEY = 'settings:ludoFastMoves';

/** Partie sur cet appareil : tourner le plateau vers le joueur actif (oui par défaut). */
export function loadRotateBoard(): boolean {
  return readJson(ROTATE_KEY) !== false;
}

export function saveRotateBoard(on: boolean): void {
  writeJson(ROTATE_KEY, on);
}

/** Un seul coup possible : le pion part tout seul (oui par défaut). */
export function loadAutoMove(): boolean {
  return readJson(AUTO_KEY) !== false;
}

export function saveAutoMove(on: boolean): void {
  writeJson(AUTO_KEY, on);
}

export function loadFastAnimations(): boolean {
  return readJson(FAST_KEY) === true;
}

export function saveFastAnimations(fast: boolean): void {
  writeJson(FAST_KEY, fast);
}

/** « Déplacements rapides » : un pion arrive en FAST_MOVE_CAP_MS au plus (non par défaut). */
export function loadFastMoves(): boolean {
  return readJson(FAST_MOVES_KEY) === true;
}

export function saveFastMoves(on: boolean): void {
  writeJson(FAST_MOVES_KEY, on);
}
