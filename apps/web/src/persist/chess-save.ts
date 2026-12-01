import { restoreGame, type ChessGameState } from '@jeux/chess-core';
import { readJson, removeKey, writeJson } from './storage';

/** Sauvegarde de la partie d'échecs locale (une seule à la fois au MVP). */
const KEY = 'local:chess';

export function saveChessGame(game: ChessGameState): void {
  if (game.status === 'playing') writeJson(KEY, game);
  else removeKey(KEY); // Une partie terminée n'a rien à reprendre.
}

/** Relit et revalide la sauvegarde (coups rejoués par chess.js). Null si absente ou invalide. */
export function loadChessGame(): ChessGameState | null {
  const raw = readJson(KEY);
  if (raw === null) return null;
  const game = restoreGame(raw);
  if (!game || game.status !== 'playing') {
    removeKey(KEY);
    return null;
  }
  return game;
}

export function clearChessGame(): void {
  removeKey(KEY);
}
