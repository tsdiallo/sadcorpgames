import { chooseToken, roll, type LudoError, type LudoGameState } from '@jeux/ludo-core';
import { createStore, type Store } from '../store';

/** État client de l'écran de Ludo : la partie (sérialisable, sauvegardée) et la dernière erreur. */
export interface LudoUiState {
  game: LudoGameState;
  lastError: LudoError | null;
}

export type LudoAction =
  /** Lancer : la valeur est tirée hors du moteur de règles (aléa injecté). */
  | { type: 'roll'; value: number }
  | { type: 'choose'; token: number }
  | { type: 'load'; game: LudoGameState };

export function ludoReducer(state: LudoUiState, action: LudoAction): LudoUiState {
  switch (action.type) {
    case 'roll': {
      const r = roll(state.game, action.value);
      return r.ok ? { game: r.value, lastError: null } : { ...state, lastError: r.error };
    }
    case 'choose': {
      const r = chooseToken(state.game, action.token);
      return r.ok ? { game: r.value, lastError: null } : { ...state, lastError: r.error };
    }
    case 'load':
      return { game: action.game, lastError: null };
  }
}

export function createLudoStore(game: LudoGameState): Store<LudoUiState, LudoAction> {
  return createStore(ludoReducer, { game, lastError: null });
}

/** Tirage d'un dé à 6 faces équiprobable (aléa cryptographique, rejet du biais modulo). */
export function secureDie(): number {
  const buf = new Uint8Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    const v = buf[0] ?? 255;
    if (v < 252) return (v % 6) + 1; // 252 = 6 × 42 : pas de biais
  }
}
