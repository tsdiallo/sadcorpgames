import { restoreLudoGame, type LudoGameState } from '@jeux/ludo-core';
import { readJson, removeKey, writeJson } from './storage';

/** Sauvegarde de la partie de Ludo locale (une seule à la fois au MVP). */
const KEY = 'local:ludo';

export function saveLudoGame(game: LudoGameState): void {
  if (game.phase !== 'game-over') writeJson(KEY, game);
  else removeKey(KEY); // une partie terminée n'a rien à reprendre
}

/** Relit et revalide la sauvegarde. Null si absente ou invalide (elle est alors effacée). */
export function loadLudoGame(): LudoGameState | null {
  const raw = readJson(KEY);
  if (raw === null) return null;
  const game = restoreLudoGame(raw);
  if (!game || game.phase === 'game-over') {
    removeKey(KEY);
    return null;
  }
  return game;
}

export function clearLudoGame(): void {
  removeKey(KEY);
}
