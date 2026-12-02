import { TIMINGS } from '@jeux/protocol';
import type { Pool } from 'pg';
import type { RoomRegistry } from '../rooms.js';
import type { GameRecord, RoomSnapshot } from './record.js';

/**
 * Au démarrage du serveur (G5) : les parties persistées « en cours » sont recréées depuis leur
 * dernier instantané, sous leur code de salle d'origine ; chaque joueur y retrouve son siège en
 * revenant (compte : 24 h ; invité : 3 min). Une partie restée sans nouvelles plus longtemps que
 * le délai de reprise des comptes est close « aborted ».
 */
export async function restoreActiveGames(
  pool: Pool,
  registry: RoomRegistry,
): Promise<{ restored: number; closed: number }> {
  const stale = await pool.query(
    `UPDATE games SET status = 'aborted', ended_at = now(), updated_at = now()
      WHERE status = 'playing' AND updated_at < now() - make_interval(secs => $1)`,
    [TIMINGS.accountResume / 1000],
  );
  const rows = await pool.query<{
    id: string;
    room_code: string;
    started_at: Date;
    snapshot: RoomSnapshot | null;
  }>(
    `SELECT id, room_code, started_at, snapshot FROM games
      WHERE status = 'playing' AND snapshot IS NOT NULL ORDER BY started_at`,
  );
  let restored = 0;
  for (const row of rows.rows) {
    const players = await pool.query<{
      seat: string;
      kind: GameRecord['players'][number]['kind'];
      user_id: string | null;
    }>('SELECT seat, kind, user_id FROM game_players WHERE game_id = $1', [row.id]);
    const room =
      row.snapshot &&
      registry.restore(row.room_code, row.snapshot, {
        gameId: row.id,
        startedAt: row.started_at,
        players: players.rows.map((p) => ({ seat: p.seat, kind: p.kind, userId: p.user_id })),
      });
    if (room) restored++;
    else {
      // Instantané illisible ou code déjà pris : la partie ne peut pas reprendre.
      await pool.query(
        `UPDATE games SET status = 'aborted', ended_at = now(), updated_at = now() WHERE id = $1`,
        [row.id],
      );
    }
  }
  return { restored, closed: (stale.rowCount ?? 0) + (rows.rowCount ?? 0) - restored };
}
