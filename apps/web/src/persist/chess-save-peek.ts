import { readJson } from './storage';

/**
 * Vérification légère pour le hub : une sauvegarde d'échecs existe-t-elle ?
 * Volontairement sans chess.js (le hub reste léger) ; la validation complète
 * a lieu dans l'écran d'échecs au moment de reprendre (chess-save.ts).
 */
export function hasChessSave(): boolean {
  const raw = readJson('local:chess');
  return (
    typeof raw === 'object' && raw !== null && (raw as { status?: unknown }).status === 'playing'
  );
}
