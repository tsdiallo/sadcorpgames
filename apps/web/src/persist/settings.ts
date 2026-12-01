import { AI_LEVEL_IDS, type AiLevelId } from '@jeux/chess-core';
import { readJson, writeJson } from './storage';

/** Préférences locales (aucune donnée personnelle) : affichage et dernière configuration. */
export interface ChessSettings {
  /** Hotseat : le plateau tourne vers le joueur au trait. */
  rotateBoard: boolean;
  showCoordinates: boolean;
  /** Dernier mode choisi sur l'écran de configuration. */
  mode: 'local-hotseat' | 'ai' | 'online';
  aiLevel: AiLevelId;
  /** Couleur jouée par l'humain contre l'IA. */
  humanColor: 'w' | 'b' | 'random';
}

const KEY = 'settings:chess';
const DEFAULTS: ChessSettings = {
  rotateBoard: true,
  showCoordinates: true,
  mode: 'local-hotseat',
  aiLevel: 'very-easy',
  humanColor: 'w',
};

export function loadChessSettings(): ChessSettings {
  const raw = readJson(KEY);
  if (typeof raw !== 'object' || raw === null) return { ...DEFAULTS };
  const r = raw as Record<string, unknown>;
  const bool = (k: 'rotateBoard' | 'showCoordinates'): boolean =>
    typeof r[k] === 'boolean' ? r[k] : DEFAULTS[k];
  return {
    rotateBoard: bool('rotateBoard'),
    showCoordinates: bool('showCoordinates'),
    mode: r['mode'] === 'ai' || r['mode'] === 'online' ? r['mode'] : 'local-hotseat',
    aiLevel: AI_LEVEL_IDS.find((id) => id === r['aiLevel']) ?? DEFAULTS.aiLevel,
    humanColor: r['humanColor'] === 'b' || r['humanColor'] === 'random' ? r['humanColor'] : 'w',
  };
}

export function saveChessSettings(settings: ChessSettings): void {
  writeJson(KEY, settings);
}
