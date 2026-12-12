import type { Pool } from 'pg';

/** Les cinq premiers duels éligibles de la semaine, avec un adversaire différent par duel.
 * Aucun score client, aucune identité tierce dans la réponse. */
export async function weeklyCup(pool: Pool, userId: string, kind: 'chess' | 'ludo') {
  const result = await pool.query<{ points: number; played: number; rank: number; total: number }>(
    `WITH duels AS (
       SELECT g.id, g.ended_at, r.user_id, other.user_id AS opponent, r.outcome,
              row_number() OVER (PARTITION BY r.user_id, other.user_id ORDER BY g.ended_at, g.id) AS meeting
       FROM games g
       JOIN game_rewards r ON r.game_id = g.id AND r.eligible AND NOT r.vs_ai
       JOIN game_rewards other ON other.game_id = g.id AND other.user_id <> r.user_id
         AND other.eligible AND NOT other.vs_ai
       WHERE g.kind = $2 AND g.ended_at >=
         (date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
         AND g.ended_at <= now()
         AND (SELECT count(*) FROM game_players p WHERE p.game_id = g.id) = 2
     ), first_five AS (
       SELECT *, row_number() OVER (PARTITION BY user_id ORDER BY ended_at, id) AS duel
       FROM duels WHERE meeting = 1
     ), scores AS (
       SELECT user_id, count(*)::int AS played,
         sum(CASE outcome WHEN 'win' THEN 3 WHEN 'draw' THEN 1 ELSE 0 END)::int AS points
       FROM first_five WHERE duel <= 5 GROUP BY user_id
     ), ranked AS (
       SELECT *, (rank() OVER (ORDER BY points DESC))::int AS rank,
              (count(*) OVER ())::int AS total FROM scores
     )
     SELECT points, played, rank, total FROM ranked WHERE user_id = $1`,
    [userId, kind],
  );
  return result.rows[0] ?? null;
}
