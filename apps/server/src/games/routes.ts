import type { IncomingMessage, ServerResponse } from 'node:http';
import { weeklyCup } from './cup.js';
import type { Pool } from 'pg';
import type { JsonSender } from '../friends/routes.js';
import type { RoomRegistry } from '../rooms.js';
import type { RoomSnapshot } from './record.js';

/**
 * Historique, reprise et revisionnage (phase 3, G5). Session de compte obligatoire.
 * - GET /api/games?kind=chess|ludo&before=<date ISO>   mes parties en ligne, 20 par page ;
 * - GET /api/games/active                              ma partie en cours à reprendre ;
 * - GET /api/games/:id                                  détail + coups / événements (participants
 *   seulement : une partie n'est visible que des comptes qui l'ont jouée).
 * Seules les parties EN LIGNE arbitrées par le serveur y figurent ; les parties locales (contre
 * l'ordinateur, à deux sur un appareil) restent dans le navigateur, comme avant.
 */
export type Outcome = 'win' | 'loss' | 'draw' | 'aborted' | 'playing' | 'ranked';

interface PlayerRow {
  game_id: string;
  seat: string;
  kind: 'human' | 'guest' | 'ai';
  user_id: string | null;
  pseudo: string | null;
}

const PAGE = 20;

export function createGamesRoutes(pool: Pool, registry: RoomRegistry) {
  const label = (p: PlayerRow): string =>
    p.kind === 'ai' ? 'Ordinateur' : p.kind === 'guest' ? 'Invité' : (p.pseudo ?? 'Joueur retiré');

  const outcome = (
    status: string,
    result: { winner?: string | null; ranking?: string[] },
    mySeat: string,
    kind: string,
  ): { outcome: Outcome; place?: number } => {
    if (status === 'playing') return { outcome: 'playing' };
    if (status === 'aborted') return { outcome: 'aborted' };
    if (result.winner === mySeat) return { outcome: 'win' };
    if (kind === 'ludo') {
      const place = (result.ranking ?? []).indexOf(mySeat);
      return place > 0 ? { outcome: 'ranked', place: place + 1 } : { outcome: 'loss' };
    }
    return result.winner ? { outcome: 'loss' } : { outcome: 'draw' };
  };

  const playersOf = async (ids: string[]): Promise<Map<string, PlayerRow[]>> => {
    const r = await pool.query<PlayerRow>(
      `SELECT p.game_id, p.seat, p.kind, p.user_id, u."displayUsername" AS pseudo
         FROM game_players p LEFT JOIN "user" u ON u.id = p.user_id
        WHERE p.game_id = ANY($1::uuid[])`,
      [ids],
    );
    const map = new Map<string, PlayerRow[]>();
    for (const row of r.rows) map.set(row.game_id, [...(map.get(row.game_id) ?? []), row]);
    return map;
  };

  return async function handleGames(
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
    userId: string,
    _body: () => Promise<Record<string, unknown> | null>,
    sendJson: JsonSender,
  ): Promise<boolean> {
    if (req.method !== 'GET') return false;
    const path = url.pathname;

    if (path === '/api/games/cup') {
      const kind = url.searchParams.get('kind');
      if (kind !== 'chess' && kind !== 'ludo') {
        sendJson(res, 400, { error: 'invalid-kind' });
      } else {
        sendJson(res, 200, { cup: await weeklyCup(pool, userId, kind) });
      }
      return true;
    }

    if (path === '/api/games/active') {
      const room = registry.activeRoomOf(userId);
      sendJson(res, 200, { active: room ? { code: room.code, game: room.game } : null });
      return true;
    }

    if (path === '/api/games') {
      const kind = url.searchParams.get('kind');
      const before = url.searchParams.get('before');
      const beforeDate = before && !Number.isNaN(Date.parse(before)) ? new Date(before) : null;
      const r = await pool.query<{
        id: string;
        kind: 'chess' | 'ludo';
        status: string;
        result: { winner?: string | null; ranking?: string[]; plies?: number };
        started_at: Date;
        ended_at: Date | null;
        room_code: string | null;
        seat: string;
      }>(
        `SELECT g.id, g.kind, g.status, g.result, g.started_at, g.ended_at, g.room_code, me.seat
           FROM games g JOIN game_players me ON me.game_id = g.id AND me.user_id = $1
          WHERE ($2::text IS NULL OR g.kind = $2)
            AND ($3::timestamptz IS NULL OR g.started_at < $3)
          ORDER BY g.started_at DESC LIMIT $4`,
        [userId, kind === 'chess' || kind === 'ludo' ? kind : null, beforeDate, PAGE],
      );
      const players = await playersOf(r.rows.map((g) => g.id));
      sendJson(res, 200, {
        games: r.rows.map((g) => ({
          id: g.id,
          kind: g.kind,
          status: g.status,
          mySeat: g.seat,
          ...outcome(g.status, g.result, g.seat, g.kind),
          plies: g.result.plies ?? null,
          startedAt: g.started_at.toISOString(),
          endedAt: g.ended_at?.toISOString() ?? null,
          // Partie en cours encore ouverte sur le serveur : on peut la reprendre.
          resumeCode:
            g.status === 'playing' && g.room_code && registry.get(g.room_code)?.gameId === g.id
              ? g.room_code
              : null,
          opponents: (players.get(g.id) ?? [])
            .filter((p) => p.seat !== g.seat)
            .map((p) => ({ seat: p.seat, name: label(p) })),
        })),
        next: r.rows.length === PAGE ? r.rows.at(-1)?.started_at.toISOString() : null,
      });
      return true;
    }

    const one = /^\/api\/games\/([0-9a-f-]{36})$/.exec(path);
    if (one?.[1]) {
      const r = await pool.query<{
        id: string;
        kind: 'chess' | 'ludo';
        status: string;
        result: { winner?: string | null; ranking?: string[] };
        started_at: Date;
        ended_at: Date | null;
        snapshot: RoomSnapshot | null;
        seat: string;
      }>(
        `SELECT g.id, g.kind, g.status, g.result, g.started_at, g.ended_at, g.snapshot, me.seat
           FROM games g JOIN game_players me ON me.game_id = g.id AND me.user_id = $2
          WHERE g.id = $1`,
        [one[1], userId],
      );
      const g = r.rows[0];
      if (!g) {
        sendJson(res, 404, { error: 'not-found', message: 'Partie introuvable.' });
        return true;
      }
      const players = (await playersOf([g.id])).get(g.id) ?? [];
      const state = g.snapshot?.state as Record<string, unknown> | undefined;
      sendJson(res, 200, {
        id: g.id,
        kind: g.kind,
        status: g.status,
        mySeat: g.seat,
        ...outcome(g.status, g.result, g.seat, g.kind),
        winner: g.result.winner ?? null,
        ranking: g.result.ranking ?? [],
        startedAt: g.started_at.toISOString(),
        endedAt: g.ended_at?.toISOString() ?? null,
        players: players.map((p) => ({ seat: p.seat, name: label(p), me: p.user_id === userId })),
        // Échecs : position de départ, coups (avec la FEN après chaque coup) et PGN complet.
        chess:
          g.kind === 'chess' && state
            ? { initialFen: state['initialFen'], moves: state['moves'], pgn: state['pgn'] }
            : null,
        // Ludo : couleurs en jeu et TOUS les événements, pour rejouer case par case.
        ludo:
          g.kind === 'ludo' && state
            ? {
                colors: (state['players'] as { color: string }[] | undefined)?.map((p) => p.color),
                events: g.snapshot?.events ?? state['events'],
              }
            : null,
      });
      return true;
    }
    return false;
  };
}
