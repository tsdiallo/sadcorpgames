import { readJson } from './storage';

/**
 * Vérification légère pour le hub : une sauvegarde d'échecs existe-t-elle ?
 * Volontairement sans chess.js (le hub reste léger) ; la validation complète
 * a lieu dans l'écran d'échecs au moment de reprendre (chess-save.ts).
 */
/** Idem pour le Ludo : une partie non terminée est sauvegardée. */
export function hasLudoSave(): boolean {
  const raw = readJson('local:ludo');
  return (
    typeof raw === 'object' && raw !== null && (raw as { phase?: unknown }).phase !== 'game-over'
  );
}

export function hasChessSave(): boolean {
  const raw = readJson('local:chess');
  return (
    typeof raw === 'object' && raw !== null && (raw as { status?: unknown }).status === 'playing'
  );
}
