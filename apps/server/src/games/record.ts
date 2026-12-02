import type { Pool } from 'pg';

/**
 * Enregistrement de fin de partie (phase 3, G2) : chaque partie en ligne arbitrée par le serveur
 * reçoit un identifiant `games.id` (UUID) et ses sièges sont notés (compte, invité ou IA).
 * C'est cet identifiant, et non un empreinte de PGN, qui servira aux gains et succès (G6) ; la
 * reprise et le revisionnage (G5) ajouteront l'état de jeu complet.
 */
export interface GameRecord {
  id: string;
  kind: 'chess' | 'ludo';
  roomCode: string;
  status: string;
  winner: string | null;
  ranking: string[];
  plies: number;
  startedAt: Date;
  endedAt: Date;
  players: { seat: string; kind: 'human' | 'guest' | 'ai'; userId: string | null }[];
}

export type GameRecorder = (record: GameRecord) => void;

export function createGameRecorder(pool: Pool): GameRecorder {
  return (record) => {
    void saveGame(pool, record).catch((err: unknown) => {
      console.error(`[games] enregistrement impossible : ${(err as Error).message}`);
    });
  };
}

export async function saveGame(pool: Pool, record: GameRecord): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO games (id, kind, room_code, status, result, started_at, ended_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        record.id,
        record.kind,
        record.roomCode,
        record.status,
        JSON.stringify({ winner: record.winner, ranking: record.ranking, plies: record.plies }),
        record.startedAt,
        record.endedAt,
      ],
    );
    for (const p of record.players) {
      await client.query(
        'INSERT INTO game_players (game_id, seat, kind, user_id) VALUES ($1, $2, $3, $4)',
        [record.id, p.seat, p.kind, p.userId],
      );
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
