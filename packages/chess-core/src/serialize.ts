import { applyMove, createGame } from './game.js';
import { AI_LEVEL_IDS } from './types.js';
import type {
  AiLevelId,
  ChessGameState,
  EngineInfo,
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
 * de partie non dérivables de la position : abandon, nulle par accord, partie interrompue). Tout le reste est
 * recalculé en rejouant chaque coup avec `applyMove`, donc un coup illégal invalide la sauvegarde.
 * Retourne null si la donnée est absente, d'une autre version ou incohérente.
 */
export function restoreGame(raw: unknown): ChessGameState | null {
  if (!isRecord(raw) || raw['schemaVersion'] !== 1) return null;
  const { id, mode, initialFen, moves, players } = raw;
  if (typeof id !== 'string' || !isMode(mode) || typeof initialFen !== 'string') return null;
  if (!Array.isArray(moves) || !isPlayers(players)) return null;
  // Mode 'ai' : exactement un joueur IA avec un niveau, et un moteur décrit.
  const engine = toEngine(raw['engine']);
  const aiPlayers = players.filter((p) => p.type === 'ai');
  if (
    mode === 'ai' &&
    (!engine || aiPlayers.length !== 1 || aiPlayers[0]?.aiLevel !== engine.level)
  ) {
    return null;
  }
  if (mode !== 'ai' && (engine || aiPlayers.length > 0)) return null;

  try {
    // Le moteur repart toujours au repos (une réflexion interrompue par la fermeture est relancée).
    let state = createGame(
      engine ? { id, mode, players, initialFen, engine } : { id, mode, players, initialFen },
    );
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
        if (raw['endReason'] === 'opponent-absent' || raw['endReason'] === 'timeout')
          state = { ...state, endReason: raw['endReason'] };
      } else if (status === 'draw-material' && raw['endReason'] === 'timeout') {
        // Pendule tombée, mais l'adversaire ne pouvait plus mater : nulle.
        state = { ...state, status: 'draw-material', winner: null, endReason: 'timeout' };
      } else if (status === 'draw-agreement') {
        state = { ...state, status: 'draw-agreement', winner: null };
      } else if (status === 'aborted') {
        // Partie en ligne interrompue (joueur non revenu à temps) : non dérivable de la position.
        state = { ...state, status: 'aborted', winner: null, drawOfferBy: null };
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

function toEngine(v: unknown): Omit<EngineInfo, 'status'> | null {
  if (!isRecord(v) || !isAiLevel(v['level'])) return null;
  const { movetimeMs, depth } = v;
  if (typeof movetimeMs !== 'number' || movetimeMs <= 0 || movetimeMs > 60000) return null;
  if (depth !== null && (typeof depth !== 'number' || depth < 1 || depth > 99)) return null;
  return { level: v['level'], movetimeMs, depth };
}

function isAiLevel(v: unknown): v is AiLevelId {
  return typeof v === 'string' && (AI_LEVEL_IDS as readonly string[]).includes(v);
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
      p['displayName'].length <= 40 &&
      (p['aiLevel'] === undefined || isAiLevel(p['aiLevel'])),
  );
}
