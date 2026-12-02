import type { MoveRecord } from '@jeux/chess-core';
import type { LudoColor, LudoEvent } from '@jeux/ludo-core';

/** Historique et revisionnage des parties en ligne (phase 3, G5). */
export type Outcome = 'win' | 'loss' | 'draw' | 'aborted' | 'playing' | 'ranked';

export interface GameSummary {
  id: string;
  kind: 'chess' | 'ludo';
  status: string;
  mySeat: string;
  outcome: Outcome;
  place?: number;
  plies: number | null;
  startedAt: string;
  endedAt: string | null;
  resumeCode: string | null;
  opponents: { seat: string; name: string }[];
}

export interface GameDetail {
  id: string;
  kind: 'chess' | 'ludo';
  status: string;
  mySeat: string;
  outcome: Outcome;
  place?: number;
  winner: string | null;
  ranking: string[];
  startedAt: string;
  endedAt: string | null;
  players: { seat: string; name: string; me: boolean }[];
  chess: { initialFen: string; moves: MoveRecord[]; pgn: string } | null;
  ludo: { colors: LudoColor[]; events: LudoEvent[] } | null;
}

async function get<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(path, { credentials: 'same-origin' });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

export const gamesApi = {
  list: (kind: 'all' | 'chess' | 'ludo', before?: string) => {
    const q = new URLSearchParams();
    if (kind !== 'all') q.set('kind', kind);
    if (before) q.set('before', before);
    return get<{ games: GameSummary[]; next: string | null }>(`/api/games?${q.toString()}`);
  },
  active: () =>
    get<{ active: { code: string; game: 'chess' | 'ludo' } | null }>('/api/games/active'),
  detail: (id: string) => get<GameDetail>(`/api/games/${id}`),
};

export const OUTCOME_TEXT: Record<Outcome, string> = {
  win: 'Victoire',
  loss: 'Défaite',
  draw: 'Nulle',
  aborted: 'Interrompue',
  playing: 'En cours',
  ranked: 'Classé',
};

export function outcomeText(g: { outcome: Outcome; place?: number | undefined }): string {
  return g.outcome === 'ranked' && g.place ? `${g.place}ᵉ place` : OUTCOME_TEXT[g.outcome];
}
