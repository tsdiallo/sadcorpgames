import type { Pool } from 'pg';

/**
 * Parties en ligne persistées (G2 → G5).
 *
 * - Au démarrage d'une partie arbitrée : ligne `games` (statut « playing ») et ses sièges
 *   (`game_players` : compte, invité ou IA), avec un INSTANTANÉ complet de la salle.
 * - À chaque changement : l'instantané est réécrit, au plus une fois par seconde et par partie
 *   (les écritures en attente sont vidées à la fin de la partie et à l'arrêt du serveur).
 * - À la fin : statut, gagnant, classement, nombre de coups et dernier instantané.
 *
 * L'instantané permet de REPRENDRE une partie après un redémarrage du serveur (salles
 * recréées au démarrage) et de la REVOIR coup par coup. `games.id` reste l'identifiant qui
 * servira aux gains (G6).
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
  /** Instantané final (absent dans certains tests). */
  snapshot?: RoomSnapshot;
  /** Contexte gardé avec le résultat : adversaire IA (niveau), nombre de joueurs… (G6). */
  meta?: Record<string, unknown>;
}

export interface GameStart {
  id: string;
  kind: 'chess' | 'ludo';
  roomCode: string;
  startedAt: Date;
  players: GameRecord['players'];
  snapshot: RoomSnapshot;
}

/** Ce qu'il faut pour recréer une salle en cours de partie. */
export interface RoomSnapshot {
  v: 1;
  game: 'chess' | 'ludo';
  /** Options de création, couleurs déjà tirées (échecs : couleur de l'hôte résolue). */
  options: unknown;
  members: {
    seat: string;
    userId: string | null;
    playerId: string;
    displayName: string;
    /** Identifiants des dernières actions appliquées (pas de double application après reprise). */
    actions?: string[];
  }[];
  /** ChessGameState ou LudoGameState. */
  state: unknown;
  /** Ludo : TOUS les événements (l'état n'en garde que les 200 derniers). */
  events?: unknown[];
}

export interface GameStore {
  started(start: GameStart): void;
  progress(id: string, snapshot: RoomSnapshot): void;
  finished(record: GameRecord): void;
  /** Écrit les instantanés en attente (arrêt du serveur). */
  flush(): Promise<void>;
}

/** Magasin minimal : seulement la fin de partie (tests unitaires). */
export function finishedOnly(fn: (record: GameRecord) => void): GameStore {
  return {
    started: () => {},
    progress: () => {},
    finished: fn,
    flush: () => Promise.resolve(),
  };
}

const PROGRESS_THROTTLE_MS = 1000;

/**
 * `onFinished` (G6) : appelé APRÈS l'écriture de la fin de partie, dans la même file d'écriture
 * de cette partie (calcul des gains et des succès).
 */
export function createGameStore(
  pool: Pool,
  onFinished?: (record: GameRecord) => Promise<void>,
): GameStore {
  const pending = new Map<string, RoomSnapshot>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let writeFailed = false;
  const log = (err: unknown): void => {
    writeFailed = true;
    console.error(`[games] écriture impossible : ${(err as Error).message}`);
  };
  // Les écritures d'une même partie sont faites dans l'ordre (début, progrès, fin).
  const chains = new Map<string, Promise<void>>();
  const enqueue = (id: string, fn: () => Promise<void>): Promise<void> => {
    const next = (chains.get(id) ?? Promise.resolve()).then(fn).catch(log);
    chains.set(id, next);
    void next.finally(() => {
      if (chains.get(id) === next) chains.delete(id);
    });
    return next;
  };

  const flush = async (): Promise<void> => {
    timer = null;
    const batch = [...pending];
    pending.clear();
    await Promise.all(
      batch.map(([id, snapshot]) =>
        enqueue(id, async () => {
          await pool.query(
            `UPDATE games SET snapshot = $2, updated_at = now() WHERE id = $1 AND status = 'playing'`,
            [id, JSON.stringify(snapshot)],
          );
        }),
      ),
    );
  };

  return {
    started(start) {
      void enqueue(start.id, () => saveStart(pool, start));
    },
    progress(id, snapshot) {
      pending.set(id, snapshot);
      timer ??= setTimeout(() => void flush(), PROGRESS_THROTTLE_MS);
    },
    finished(record) {
      pending.delete(record.id);
      void enqueue(record.id, async () => {
        await saveGame(pool, record);
        await onFinished?.(record);
      });
    },
    async flush() {
      if (timer) clearTimeout(timer);
      await flush();
      await Promise.all([...chains.values()]);
      if (writeFailed) {
        writeFailed = false;
        throw new Error('Une écriture a échoué depuis le dernier vidage.');
      }
    },
  };
}

async function saveStart(pool: Pool, start: GameStart): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO games (id, kind, room_code, status, started_at, snapshot, updated_at)
       VALUES ($1, $2, $3, 'playing', $4, $5, now()) ON CONFLICT (id) DO NOTHING`,
      [start.id, start.kind, start.roomCode, start.startedAt, JSON.stringify(start.snapshot)],
    );
    for (const p of start.players) {
      await client.query(
        `INSERT INTO game_players (game_id, seat, kind, user_id) VALUES ($1, $2, $3, $4)
         ON CONFLICT DO NOTHING`,
        [start.id, p.seat, p.kind, p.userId],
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

/** Fin de partie (crée la ligne si le début n'a pas été enregistré). */
export async function saveGame(pool: Pool, record: GameRecord): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO games (id, kind, room_code, status, result, started_at, ended_at, snapshot, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
       ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, result = EXCLUDED.result,
         ended_at = EXCLUDED.ended_at, snapshot = COALESCE(EXCLUDED.snapshot, games.snapshot),
         updated_at = now()`,
      [
        record.id,
        record.kind,
        record.roomCode,
        record.status,
        JSON.stringify({
          winner: record.winner,
          ranking: record.ranking,
          plies: record.plies,
          ...(record.meta ?? {}),
        }),
        record.startedAt,
        record.endedAt,
        record.snapshot ? JSON.stringify(record.snapshot) : null,
      ],
    );
    for (const p of record.players) {
      await client.query(
        `INSERT INTO game_players (game_id, seat, kind, user_id) VALUES ($1, $2, $3, $4)
         ON CONFLICT (game_id, seat) DO NOTHING`,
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
