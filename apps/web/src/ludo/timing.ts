import type { LudoEvent, LudoGameState } from '@jeux/ludo-core';
import { readJson, writeJson } from '../persist/storage';

/**
 * Durées du Ludo : animations du plateau et délais de l'ordinateur. L'option « Animations
 * rapides » les réduit toutes d'un coup ; « Réduire les mouvements » reste prioritaire (durées
 * nulles dans la vue).
 */
export interface LudoTimings {
  dieRollMs: number;
  /** Un pas d'une case. */
  stepMs: number;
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
  enterMs: 320,
  vanishMs: 320,
  appearMs: 260,
  aiRollDelay: 450,
  aiChooseDelay: 350,
};

export const FAST_TIMINGS: Readonly<LudoTimings> = {
  dieRollMs: 220,
  stepMs: 35,
  enterMs: 110,
  vanishMs: 100,
  appearMs: 90,
  aiRollDelay: 80,
  aiChooseDelay: 60,
};

export const ludoTimings = (fast: boolean): Readonly<LudoTimings> =>
  fast ? FAST_TIMINGS : NORMAL_TIMINGS;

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
        ms += t.aiChooseDelay + t.enterMs;
        break;
      case 'move':
        ms += t.aiChooseDelay + e.path.length * t.stepMs;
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

export function loadFastAnimations(): boolean {
  return readJson(FAST_KEY) === true;
}

export function saveFastAnimations(fast: boolean): void {
  writeJson(FAST_KEY, fast);
}
