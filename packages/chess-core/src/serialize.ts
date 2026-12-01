import { applyMove, createGame } from './game.js';
import type {
  ChessGameState,
  GameMode,
  MoveInput,
  PlayerInfo,
  PlayerType,
  PromotionPiece,
  Square,
} from './types.js';

/**
 * Relit un état sauvegardé (localStorage) de façon défensive.
 *
 * On ne fait confiance qu'aux champs d'entrée (position initiale, coups, joueurs, et les fins
 * de partie non dérivables de la position : abandon, nulle par accord). Tout le reste est
 * recalculé en rejouant chaque coup avec `applyMove`, donc un coup illégal invalide la sauvegarde.
 * Retourne null si la donnée est absente, d'une autre version ou incohérente.
 */
export function restoreGame(raw: unknown): ChessGameState | null {
  if (!isRecord(raw) || raw['schemaVersion'] !== 1) return null;
  const { id, mode, initialFen, moves, players } = raw;
  if (typeof id !== 'string' || !isMode(mode) || typeof initialFen !== 'string') return null;
  if (!Array.isArray(moves) || !isPlayers(players)) return null;

  try {
    let state = createGame({ id, mode, players, initialFen });
    for (const m of moves) {
      const input = toMoveInput(m);
      if (!input) return null;
      const res = applyMove(state, input);
      if (!res.ok) return null;
      state = res.value.state;
    }

    const { status, winner, drawOfferBy } = raw;
    if (state.status === 'playing') {
      if (status === 'resigned' && (winner === 'w' || winner === 'b')) {
        state = { ...state, status: 'resigned', winner };
      } else if (status === 'draw-agreement') {
        state = { ...state, status: 'draw-agreement', winner: null };
      } else if (drawOfferBy === 'w' || drawOfferBy === 'b') {
        state = { ...state, drawOfferBy };
      }
    }
    return state;
  } catch {
    // FEN initiale invalide (chess.js lève une erreur).
    return null;
  }
}

function toMoveInput(m: unknown): MoveInput | null {
  if (!isRecord(m) || !isSquare(m['from']) || !isSquare(m['to'])) return null;
  const promotion = m['promotion'];
  if (promotion === undefined) return { from: m['from'], to: m['to'] };
  if (!isPromotion(promotion)) return null;
  return { from: m['from'], to: m['to'], promotion };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isSquare(v: unknown): v is Square {
  return typeof v === 'string' && /^[a-h][1-8]$/.test(v);
}

function isPromotion(v: unknown): v is PromotionPiece {
  return v === 'q' || v === 'r' || v === 'b' || v === 'n';
}

function isMode(v: unknown): v is GameMode {
  return v === 'local-hotseat' || v === 'ai' || v === 'online';
}

function isPlayerType(v: unknown): v is PlayerType {
  return v === 'human' || v === 'ai' || v === 'remote';
}

function isPlayers(v: unknown): v is [PlayerInfo, PlayerInfo] {
  if (!Array.isArray(v) || v.length !== 2) return false;
  return v.every(
    (p: unknown) =>
      isRecord(p) &&
      (p['color'] === 'w' || p['color'] === 'b') &&
      isPlayerType(p['type']) &&
      typeof p['displayName'] === 'string' &&
      p['displayName'].length <= 40,
  );
}
