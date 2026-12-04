import { COLORS, HOME_COLUMN_LENGTH, TOKENS_PER_PLAYER, TRACK_LENGTH, colorsFor } from './board.js';
import type {
  LudoColor,
  LudoEvent,
  LudoGameState,
  LudoPhase,
  LudoPlayer,
  TokenPosition,
} from './types.js';

/**
 * Relit une partie sauvegardée (localStorage) de façon défensive.
 * Contrairement aux échecs, il n'y a pas d'historique à rejouer : on vérifie la cohérence
 * complète de la structure (couleurs présentes, positions dans les bornes, phase, dé, joueurs).
 * Retourne null si la donnée est absente, d'une autre version ou incohérente.
 */
export function restoreLudoGame(raw: unknown): LudoGameState | null {
  if (!isRecord(raw) || raw['schemaVersion'] !== 2) return null;
  const { id, mode, playerCount, players, tokens, dice, currentPlayer, phase, winner, rank } = raw;
  if (typeof id !== 'string' || (mode !== 'local' && mode !== 'online')) return null;
  if (playerCount !== 2 && playerCount !== 3 && playerCount !== 4) return null;
  const colors = colorsFor(playerCount);

  if (!Array.isArray(players) || players.length !== colors.length) return null;
  const restoredPlayers: LudoPlayer[] = [];
  for (const [i, p] of players.entries()) {
    if (!isRecord(p) || p['color'] !== colors[i] || p['order'] !== i) return null;
    if (p['type'] !== 'human' && p['type'] !== 'ai' && p['type'] !== 'remote') return null;
    if (typeof p['displayName'] !== 'string' || p['displayName'].length > 40) return null;
    const player: LudoPlayer = {
      color: colors[i] as LudoColor,
      type: p['type'],
      order: i,
      displayName: p['displayName'],
    };
    if (p['type'] === 'ai') {
      if (p['aiLevel'] !== 'easy' && p['aiLevel'] !== 'normal') return null;
      player.aiLevel = p['aiLevel'];
    }
    restoredPlayers.push(player);
  }

  if (!isRecord(tokens)) return null;
  const restoredTokens: LudoGameState['tokens'] = {};
  for (const c of COLORS) {
    const list = tokens[c];
    if (!colors.includes(c)) {
      if (list !== undefined) return null; // une couleur absente n'a pas de pions
      continue;
    }
    if (!Array.isArray(list) || list.length !== TOKENS_PER_PLAYER) return null;
    const positions = list.map(toPosition);
    if (positions.some((p) => p === null)) return null;
    restoredTokens[c] = positions as TokenPosition[];
  }

  if (!isRecord(dice)) return null;
  const { value, consecutiveSixes, rollsRemaining } = dice;
  if (
    value !== null &&
    !(Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 6)
  ) {
    return null;
  }
  if (!isInt(consecutiveSixes, 0, 2) || !isInt(rollsRemaining, 0, 20)) return null;

  if (typeof currentPlayer !== 'string' || !colors.includes(currentPlayer as LudoColor))
    return null;
  if (!isPhase(phase)) return null;
  if (phase === 'choosing-token' && value === null) return null;
  if (winner !== null && (typeof winner !== 'string' || !colors.includes(winner as LudoColor))) {
    return null;
  }
  const fullRanking = raw['fullRanking'] === true;
  if (raw['fullRanking'] !== undefined && typeof raw['fullRanking'] !== 'boolean') return null;
  // Sans classement complet, un gagnant n'existe qu'en fin de partie ; avec, dès le premier arrivé.
  if (phase === 'game-over' && winner === null) return null;
  if (!fullRanking && phase !== 'game-over' && winner !== null) return null;
  if (!Array.isArray(rank) || rank.some((c) => !colors.includes(c as LudoColor))) return null;
  const rawResigned = raw['resigned'];
  if (
    rawResigned !== undefined &&
    (!Array.isArray(rawResigned) ||
      rawResigned.some((c) => !colors.includes(c as LudoColor) || rank.includes(c)))
  ) {
    return null;
  }
  const resigned = (rawResigned ?? []) as LudoColor[];
  // Un gagnant a rentré tous ses pions, sauf s'il l'emporte parce que les autres ont abandonné.
  if (
    winner !== null &&
    resigned.length === 0 &&
    restoredTokens[winner as LudoColor]?.some((p) => p !== 'finished')
  ) {
    return null;
  }

  // La file d'événements sert à l'affichage : on garde les éléments bien formés.
  const events = Array.isArray(raw['events'])
    ? (raw['events'] as unknown[]).filter(
        (e): e is LudoEvent =>
          isRecord(e) &&
          isInt(e['seq'], 1, Number.MAX_SAFE_INTEGER) &&
          typeof e['type'] === 'string',
      )
    : [];
  const maxSeq = events.reduce((m, e) => Math.max(m, e.seq), 0);
  const nextSeq = isInt(raw['nextSeq'], 1, Number.MAX_SAFE_INTEGER)
    ? (raw['nextSeq'] as number)
    : maxSeq + 1;

  return {
    schemaVersion: 2,
    id,
    mode,
    playerCount,
    players: restoredPlayers,
    tokens: restoredTokens,
    dice: {
      value: value as number | null,
      consecutiveSixes: consecutiveSixes as number,
      rollsRemaining: rollsRemaining as number,
    },
    currentPlayer: currentPlayer as LudoColor,
    phase,
    winner: winner as LudoColor | null,
    rank: rank as LudoColor[],
    ...(resigned.length ? { resigned } : {}),
    events,
    nextSeq: Math.max(nextSeq, maxSeq + 1),
    ...(fullRanking ? { fullRanking: true } : {}),
    ...restoreHunts(raw['hunts'], colors),
  };
}

/** Rang de chasseur (cosmétique) : une donnée mal formée est ignorée, la partie reste valide. */
function restoreHunts(
  raw: unknown,
  colors: readonly LudoColor[],
): Pick<LudoGameState, 'hunts'> | Record<string, never> {
  if (!isRecord(raw)) return {};
  const hunts: NonNullable<LudoGameState['hunts']> = {};
  for (const c of colors) {
    const list = raw[c];
    if (!Array.isArray(list) || list.length !== TOKENS_PER_PLAYER) return {};
    if (list.some((n) => !isInt(n, 0, 1000))) return {};
    hunts[c] = list as number[];
  }
  return { hunts };
}

function toPosition(v: unknown): TokenPosition | null {
  if (v === 'yard' || v === 'finished') return v;
  if (!isRecord(v)) return null;
  if (isInt(v['track'], 0, TRACK_LENGTH - 1) && Object.keys(v).length === 1) {
    return { track: v['track'] as number };
  }
  if (isInt(v['homeColumn'], 0, HOME_COLUMN_LENGTH - 1) && Object.keys(v).length === 1) {
    return { homeColumn: v['homeColumn'] as number };
  }
  return null;
}

function isPhase(v: unknown): v is LudoPhase {
  return v === 'rolling' || v === 'choosing-token' || v === 'game-over';
}

function isInt(v: unknown, min: number, max: number): boolean {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
