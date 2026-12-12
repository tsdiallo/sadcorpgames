import type { Pool } from 'pg';
import type { Outcome } from './rules.js';

type Game = 'chess' | 'ludo';
interface Player {
  id: string;
  outcome: Outcome;
}
interface Standing {
  score: number;
  games: number;
  rank: number;
  total: number;
}

/** Parties en ordre chronologique. Elo à somme constante, victoires pour le Ludo. */
export function standings(kind: Game, games: Player[][]): Map<string, Standing> {
  const table = new Map<string, Standing>();
  const entry = (id: string) => {
    const current = table.get(id) ?? {
      score: kind === 'chess' ? 1200 : 0,
      games: 0,
      rank: 0,
      total: 0,
    };
    table.set(id, current);
    current.games++;
    return current;
  };
  for (const players of games) {
    if (players.length < 2 || new Set(players.map((p) => p.id)).size !== players.length) continue;
    const wins = players.filter((p) => p.outcome === 'win').length;
    const losses = players.filter((p) => p.outcome === 'loss').length;
    const drawn = players.every((p) => p.outcome === 'draw');
    if (!(kind === 'chess' && drawn) && !(wins === 1 && losses === players.length - 1)) continue;
    if (kind === 'ludo') {
      for (const p of players) entry(p.id).score += Number(p.outcome === 'win');
    } else if (players.length === 2) {
      const first = players[0]!;
      const a = entry(first.id);
      const b = entry(players[1]!.id);
      const expected = 1 / (1 + 10 ** ((b.score - a.score) / 400));
      const delta = Math.round(32 * ((drawn ? 0.5 : Number(first.outcome === 'win')) - expected));
      a.score += delta;
      b.score -= delta;
    }
  }
  const sorted = [...table.values()].sort((a, b) => b.score - a.score);
  sorted.forEach((value, i) => {
    const prev = sorted[i - 1];
    value.total = table.size;
    value.rank = prev?.score === value.score ? prev.rank : i + 1;
  });
  return table;
}

// Les sièges sont la référence, y compris au Ludo où une table mixte peut avoir vs_ai=false.
// Une récompense manquante (écriture en cours), un invité ou une IA exclut toute la table.
async function load(pool: Pool, kind: Game) {
  const result = await pool.query<{ players: Player[] }>(
    `SELECT json_agg(json_build_object('id', p.user_id, 'outcome', r.outcome)
                     ORDER BY p.seat) AS players
       FROM games g JOIN game_players p ON p.game_id = g.id
       LEFT JOIN game_rewards r ON r.game_id = g.id AND r.user_id = p.user_id
         AND r.eligible AND NOT r.vs_ai AND r.kind = g.kind
      WHERE g.kind = $1 AND g.started_at >= now() - interval '30 days' AND g.ended_at IS NOT NULL
      GROUP BY g.id, g.ended_at
      HAVING count(*) = count(r.user_id) AND bool_and(p.kind = 'human')
         AND count(*) = count(DISTINCT p.user_id) AND count(*) BETWEEN 2 AND 4
      ORDER BY g.ended_at DESC, g.id DESC LIMIT 1000`,
    [kind],
  );
  return standings(kind, result.rows.reverse().map((row) => row.players));
}

/** Un seul calcul partagé par minute et par instance, y compris lors de requêtes simultanées. */
export function privateRankings(pool: Pool) {
  let expires = 0;
  let cache: Promise<[Map<string, Standing>, Map<string, Standing>] | null> | undefined;
  return async (userId: string) => {
    if (!cache || Date.now() >= expires) {
      expires = Date.now() + 60_000;
      cache = Promise.all([load(pool, 'chess'), load(pool, 'ludo')]).catch(() => {
        console.warn('[classements] indisponibles pour cette minute');
        return null;
      });
    }
    const result = await cache;
    if (!result) return undefined;
    return { chess: result[0].get(userId) ?? null, ludo: result[1].get(userId) ?? null };
  };
}
