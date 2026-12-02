import type { GameRecord } from '../games/record.js';

/**
 * Règles des gains (phase 3, G6), PURES et testées. Valeurs de départ « indicatives, à calibrer »
 * (cahier des charges 4.6) : ce ne sont pas des faits, elles se règlent ici.
 *
 * Principes :
 * - seules les parties ARBITRÉES par le serveur rapportent (jamais une partie locale, jamais
 *   une PGN envoyée après coup) ; le paiement est indexé sur `games.id`, une seule fois ;
 * - une partie trop courte (en coups OU en minutes) ne rapporte rien, à personne ;
 * - contre l'ordinateur, on gagne toujours moins que contre un humain, et le niveau de l'IA ou
 *   de Stockfish ne change rien au gain ;
 * - plafond quotidien et gains dégressifs contre le « farm ».
 * Aucun gain n'a d'effet sur le jeu (règles, IA, matchmaking) : c'est une monnaie cosmétique.
 */
export const ELIGIBILITY = {
  chess: { minPlies: 20, minMinutes: 2 },
  ludo: { minEvents: 50, minMinutes: 3 },
} as const;

export const GAME_GAINS = {
  chess: { human: { win: 40, other: 15 }, ai: { win: 15, other: 5 } },
  ludo: {
    human: { win: { 2: 50, 3: 60, 4: 70 } as Record<number, number>, other: 20 },
    ai: { win: 20, other: 8 },
  },
} as const;

export const ANTI_FARM = {
  /** Jetons de parties au plus par jour et par compte (les succès, uniques, n'y comptent pas). */
  dailyGameJetons: 600,
  /** Au-delà de ce nombre de parties éligibles dans la journée, les gains sont divisés par 2. */
  fullRateGamesPerDay: 15,
} as const;

const FINISHED_CHESS = new Set([
  'checkmate',
  'resigned',
  'stalemate',
  'draw-fifty',
  'draw-threefold',
  'draw-material',
  'draw-agreement',
]);

export type Outcome = 'win' | 'loss' | 'draw';

export interface Participation {
  userId: string;
  seat: string;
  outcome: Outcome;
  /** Contre l'ordinateur seulement (Stockfish arbitré, ou Ludo seul contre l'IA). */
  vsAi: boolean;
  playerCount: number;
}

/** Partie éligible aux gains et aux succès récompensés ? Sinon, la raison. */
export function eligibility(
  record: GameRecord,
): { ok: true } | { ok: false; note: 'aborted' | 'too-short' } {
  const minutes = (record.endedAt.getTime() - record.startedAt.getTime()) / 60_000;
  if (record.kind === 'chess') {
    if (!FINISHED_CHESS.has(record.status)) return { ok: false, note: 'aborted' };
    const rule = ELIGIBILITY.chess;
    if (record.plies < rule.minPlies || minutes < rule.minMinutes)
      return { ok: false, note: 'too-short' };
    return { ok: true };
  }
  if (record.status !== 'finished') return { ok: false, note: 'aborted' };
  const rule = ELIGIBILITY.ludo;
  if (record.plies < rule.minEvents || minutes < rule.minMinutes)
    return { ok: false, note: 'too-short' };
  return { ok: true };
}

/** Comptes ayant joué la partie, avec leur résultat. */
export function participations(record: GameRecord): Participation[] {
  const meta = record.meta ?? {};
  const humans = record.players.filter((p) => p.kind !== 'ai');
  const vsAi = record.kind === 'chess' ? meta['vsAi'] === true : humans.length === 1;
  const playerCount =
    typeof meta['playerCount'] === 'number' ? meta['playerCount'] : record.players.length;
  return record.players.flatMap((p) => {
    if (p.kind !== 'human' || !p.userId) return [];
    const outcome: Outcome =
      record.winner === p.seat
        ? 'win'
        : record.winner === null && record.kind === 'chess'
          ? 'draw'
          : 'loss';
    return [{ userId: p.userId, seat: p.seat, outcome, vsAi, playerCount }];
  });
}

/** Gain de base d'une partie (avant plafond quotidien). */
export function baseGain(kind: 'chess' | 'ludo', p: Participation): number {
  if (kind === 'chess') {
    const g = p.vsAi ? GAME_GAINS.chess.ai : GAME_GAINS.chess.human;
    return p.outcome === 'win' ? g.win : g.other;
  }
  if (p.vsAi) return p.outcome === 'win' ? GAME_GAINS.ludo.ai.win : GAME_GAINS.ludo.ai.other;
  return p.outcome === 'win'
    ? (GAME_GAINS.ludo.human.win[p.playerCount] ?? GAME_GAINS.ludo.human.win[2] ?? 50)
    : GAME_GAINS.ludo.human.other;
}

/**
 * Applique le plafond du jour : `gamesToday` parties éligibles déjà payées aujourd'hui,
 * `jetonsToday` Jetons de parties déjà gagnés aujourd'hui.
 */
export function applyDailyLimits(
  base: number,
  gamesToday: number,
  jetonsToday: number,
): { jetons: number; note: 'daily-cap' | 'reduced' | null } {
  let gain = base;
  let note: 'daily-cap' | 'reduced' | null = null;
  if (gamesToday >= ANTI_FARM.fullRateGamesPerDay) {
    gain = Math.floor(gain / 2);
    note = 'reduced';
  }
  const room = Math.max(0, ANTI_FARM.dailyGameJetons - jetonsToday);
  if (gain > room) {
    gain = room;
    note = 'daily-cap';
  }
  return { jetons: gain, note };
}
