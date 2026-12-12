import { TIMINGS } from '@jeux/protocol';
import type { Pool } from 'pg';
import type { RoomRegistry } from '../rooms.js';
import type { RoomSnapshot } from './record.js';

/** Salle d'attente (partie pas encore commencée), telle qu'elle est gardée en base. */
export interface WaitingRecord {
  code: string;
  game: 'chess' | 'ludo';
  options: unknown;
  members: RoomSnapshot['members'];
}

export interface WaitingStore {
  save(record: WaitingRecord): void;
  remove(code: string): void;
  /** Écrit ce qui est en attente (arrêt du serveur). */
  flush(): Promise<void>;
}

/**
 * Salles d'attente en base (migration 012) : écrites à chaque arrivée ou départ, effacées au
 * début de la partie (elle est alors suivie dans `games`) ou à la disparition de la salle. Les
 * écritures d'un même code passent dans l'ordre.
 */
export function createWaitingStore(pool: Pool): WaitingStore {
  const chains = new Map<string, Promise<void>>();
  let writeFailed = false;
  const log = (err: unknown): void => {
    writeFailed = true;
    console.error(`[salles] écriture impossible : ${(err as Error).message}`);
  };
  const enqueue = (code: string, fn: () => Promise<unknown>): void => {
    const next = (chains.get(code) ?? Promise.resolve()).then(fn).then(() => {}, log);
    chains.set(code, next);
    void next.finally(() => {
      if (chains.get(code) === next) chains.delete(code);
    });
  };
  return {
    save(r) {
      enqueue(r.code, () =>
        pool.query(
          `INSERT INTO waiting_rooms (code, game, options, members, updated_at)
           VALUES ($1, $2, $3, $4, now())
           ON CONFLICT (code) DO UPDATE
             SET game = $2, options = $3, members = $4, updated_at = now()`,
          [r.code, r.game, JSON.stringify(r.options), JSON.stringify(r.members)],
        ),
      );
    },
    remove(code) {
      enqueue(code, () => pool.query('DELETE FROM waiting_rooms WHERE code = $1', [code]));
    },
    async flush() {
      await Promise.all([...chains.values()]);
      if (writeFailed) {
        writeFailed = false;
        throw new Error('Une écriture a échoué depuis le dernier vidage.');
      }
    },
  };
}

/**
 * Au démarrage : les salles d'attente récentes sont recréées sous leur code ; chacun y retrouve
 * sa place en revenant (lien ou jeton d'onglet). Celles restées sans nouvelles plus longtemps
 * qu'une salle inactive sont oubliées.
 */
export async function restoreWaitingRooms(pool: Pool, registry: RoomRegistry): Promise<number> {
  await pool.query(
    'DELETE FROM waiting_rooms WHERE updated_at < now() - make_interval(secs => $1)',
    [TIMINGS.roomExpiry / 1000],
  );
  const rows = await pool.query<WaitingRecord>(
    'SELECT code, game, options, members FROM waiting_rooms ORDER BY updated_at',
  );
  let restored = 0;
  for (const row of rows.rows) {
    if (registry.restoreWaiting(row)) restored++;
    else await pool.query('DELETE FROM waiting_rooms WHERE code = $1', [row.code]);
  }
  return restored;
}
