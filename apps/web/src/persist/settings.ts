import { readJson, writeJson } from './storage';

/** Préférences locales d'affichage (aucune donnée personnelle). */
export interface ChessSettings {
  /** Hotseat : le plateau tourne vers le joueur au trait. */
  rotateBoard: boolean;
  showCoordinates: boolean;
}

const KEY = 'settings:chess';
const DEFAULTS: ChessSettings = { rotateBoard: true, showCoordinates: true };

export function loadChessSettings(): ChessSettings {
  const raw = readJson(KEY);
  if (typeof raw !== 'object' || raw === null) return { ...DEFAULTS };
  const r = raw as Record<string, unknown>;
  return {
    rotateBoard: typeof r['rotateBoard'] === 'boolean' ? r['rotateBoard'] : DEFAULTS.rotateBoard,
    showCoordinates:
      typeof r['showCoordinates'] === 'boolean' ? r['showCoordinates'] : DEFAULTS.showCoordinates,
  };
}

export function saveChessSettings(settings: ChessSettings): void {
  writeJson(KEY, settings);
}
