import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Pool } from 'pg';
import { readPgn, type ChessGameState } from '@jeux/chess-core';
import { tokensAfter, type LudoColor, type LudoEvent, type LudoGameState } from '@jeux/ludo-core';
import type { ServerMessage } from '@jeux/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ChessRoom } from '../chess-room.js';
import { ClientConnection } from '../connection.js';
import { LudoRoom } from '../ludo-room.js';
import { createGameLimiter, createRoomLimiter } from '../rate-limit.js';
import { RoomRegistry } from '../rooms.js';
import { createTestDb, databaseAvailable, insertUser } from '../testing/db.js';
import { createGameStore, type GameStore } from './record.js';
import { restoreActiveGames } from './restore.js';
import { createGamesRoutes } from './routes.js';

/** Historique, reprise et revisionnage (phase 3, G5), sur PostgreSQL réel. */

class FakeSocket {
  sent: ServerMessage[] = [];
  send(data: string) {
    this.sent.push(JSON.parse(data) as ServerMessage);
  }
  close() {}
  last<T extends ServerMessage['type']>(type: T): Extract<ServerMessage, { type: T }> | undefined {
    return [...this.sent].reverse().find((m) => m.type === type) as
      Extract<ServerMessage, { type: T }> | undefined;
  }
}

const dbAvailable = await databaseAvailable();
if (!dbAvailable) console.warn('[tests parties] PostgreSQL injoignable : tests ignorés.');

describe.skipIf(!dbAvailable)('parties persistées (PostgreSQL réel)', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>;
  let pool: Pool;
  let n = 0;

  beforeAll(async () => {
    db = await createTestDb();
    pool = db.pool;
  });
  afterAll(async () => db?.drop());

  const newServer = () => {
    const store: GameStore = createGameStore(pool);
    const registry = new RoomRegistry(
      (code, game, options) =>
        game === 'chess' ? new ChessRoom(code, options) : new LudoRoom(code, options),
      store,
    );
    return { store, registry };
  };
  const account = async (name: string) => {
    n++;
    const pseudo = `${name}${n}`;
    return { userId: await insertUser(pool, pseudo), pseudo };
  };
  const connect = (registry: RoomRegistry, who: { userId: string; pseudo: string } | null) => {
    const socket = new FakeSocket();
    const conn = new ClientConnection(
      socket,
      `10.1.0.${++n}`,
      registry,
      { game: createGameLimiter(), rooms: createRoomLimiter() },
      who,
    );
    return { socket, conn, send: (m: object) => conn.receive(JSON.stringify(m)) };
  };
  /** Appelle une route /api/games comme le ferait le serveur HTTP. */
  const api = async (registry: RoomRegistry, userId: string, path: string) => {
    const handler = createGamesRoutes(pool, registry);
    let status = 0;
    let body: unknown = null;
    const handled = await handler(
      { method: 'GET' } as IncomingMessage,
      {} as ServerResponse,
      new URL(path, 'http://local'),
      userId,
      () => Promise.resolve(null),
      (_res, s, b) => {
        status = s;
        body = b;
      },
    );
    return { handled, status, body: body as Record<string, unknown> };
  };

  it('partie figée au milieu : reprise avec le compte après fermeture d’onglet ET redémarrage du serveur', async () => {
    const [alice, bruno] = [await account('Alice'), await account('Bruno')];
    const s1 = newServer();
    const a = connect(s1.registry, alice);
    a.send({ type: 'create_room', game: 'chess', options: {} });
    const code = a.socket.last('room_created')?.code ?? '';
    const b = connect(s1.registry, bruno);
    b.send({ type: 'join_room', code });
    a.send({ type: 'chess_move', from: 'e2', to: 'e4' });
    b.send({ type: 'chess_move', from: 'e7', to: 'e5' });
    a.send({ type: 'chess_move', from: 'g1', to: 'f3' });
    // Les deux ferment leur onglet ; la position est écrite en base.
    a.conn.closed();
    b.conn.closed();
    await s1.store.flush();
    const row = await pool.query<{ status: string; snapshot: { state: ChessGameState } }>(
      'SELECT status, snapshot FROM games WHERE room_code = $1',
      [code],
    );
    expect(row.rows[0]?.status).toBe('playing');
    expect(row.rows[0]?.snapshot.state.moves).toHaveLength(3);
    // L'historique de chacun montre la partie « en cours », reprenable.
    const hist = await api(s1.registry, bruno.userId, '/api/games');
    expect((hist.body['games'] as { outcome: string; resumeCode: string }[])[0]).toMatchObject({
      outcome: 'playing',
      resumeCode: code,
    });

    // Redémarrage : nouveau registre, salles recréées depuis la base.
    s1.registry.disposeAll();
    const s2 = newServer();
    expect(await restoreActiveGames(pool, s2.registry)).toEqual({ restored: 1, closed: 0 });
    expect((await api(s2.registry, bruno.userId, '/api/games/active')).body).toEqual({
      active: { code, game: 'chess' },
    });
    // Bruno revient (nouvel onglet, même compte) : même siège, même position, à lui de jouer.
    const b2 = connect(s2.registry, bruno);
    b2.send({ type: 'join_room', code });
    expect(b2.socket.last('room_state')?.you.seat).toBe('b');
    expect((b2.socket.last('game_state')?.state as ChessGameState).moves).toHaveLength(3);
    b2.send({ type: 'chess_move', from: 'b8', to: 'c6' });
    expect(b2.socket.last('invalid_action')).toBeUndefined();
    const a2 = connect(s2.registry, alice);
    a2.send({ type: 'join_room', code });
    a2.send({ type: 'resign' });
    await s2.store.flush();
    const final = await pool.query('SELECT status, result FROM games WHERE room_code = $1', [code]);
    expect(final.rows[0]).toMatchObject({ status: 'resigned', result: { winner: 'b', plies: 4 } });
    s2.registry.disposeAll();
  });

  it('historique : chaque compte voit la partie, avec l’adversaire, le résultat ; filtre échecs / Ludo', async () => {
    const [alice, bruno] = [await account('Hist'), await account('Toire')];
    const { registry, store } = newServer();
    const a = connect(registry, alice);
    a.send({ type: 'create_room', game: 'chess', options: {} });
    const code = a.socket.last('room_created')?.code ?? '';
    const b = connect(registry, bruno);
    b.send({ type: 'join_room', code });
    // Mat du berger.
    for (const [who, from, to] of [
      [a, 'e2', 'e4'],
      [b, 'e7', 'e5'],
      [a, 'f1', 'c4'],
      [b, 'b8', 'c6'],
      [a, 'd1', 'h5'],
      [b, 'g8', 'f6'],
      [a, 'h5', 'f7'],
    ] as const) {
      who.send({ type: 'chess_move', from, to });
    }
    await store.flush();
    const forAlice = (await api(registry, alice.userId, '/api/games?kind=chess')).body['games'] as {
      outcome: string;
      opponents: { name: string }[];
      id: string;
    }[];
    const forBruno = (await api(registry, bruno.userId, '/api/games')).body['games'] as {
      outcome: string;
      id: string;
    }[];
    expect(forAlice[0]).toMatchObject({
      outcome: 'win',
      opponents: [{ seat: 'b', name: bruno.pseudo }],
    });
    expect(forBruno[0]).toMatchObject({ outcome: 'loss', id: forAlice[0]?.id });
    expect((await api(registry, alice.userId, '/api/games?kind=ludo')).body['games']).toEqual([]);

    const cup = '/api/games/cup?kind=chess';
    expect((await api(registry, alice.userId, cup)).body).toEqual({ cup: null });
    await pool.query(
      `INSERT INTO game_rewards (user_id, game_id, kind, eligible, outcome)
       VALUES ($1, $3, 'chess', true, 'win'), ($2, $3, 'chess', true, 'loss')`,
      [alice.userId, bruno.userId, forAlice[0]?.id],
    );
    expect((await api(registry, alice.userId, cup)).body).toEqual({
      cup: { points: 3, rank: 1, total: 2, played: 1 },
    });
    expect((await api(registry, bruno.userId, cup)).body).toEqual({
      cup: { points: 0, rank: 2, total: 2, played: 1 },
    });

    // Revoir : coups, FEN après chaque coup, PGN relisible par chess.js.
    const detail = (await api(registry, alice.userId, `/api/games/${forAlice[0]?.id}`)).body;
    const chess = detail['chess'] as { pgn: string; moves: { fenAfter: string }[] };
    expect(chess.moves).toHaveLength(7);
    expect(readPgn(chess.pgn).sanMoves).toEqual(['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'Qxf7#']);
    expect(readPgn(chess.pgn).fen).toBe(chess.moves.at(-1)?.fenAfter);
    // Une partie n'est visible que de ceux qui l'ont jouée.
    const stranger = await account('Curieux');
    expect((await api(registry, stranger.userId, `/api/games/${forAlice[0]?.id}`)).status).toBe(
      404,
    );
    registry.disposeAll();
  });

  it('Ludo : tous les événements sont gardés ; le revisionnage retrouve la position réelle', async () => {
    const [red, yellow] = [await account('Rouge'), await account('Jaune')];
    const { registry, store } = newServer();
    const r = connect(registry, red);
    r.send({ type: 'create_room', game: 'ludo', options: { playerCount: 2, humans: 2 } });
    const code = r.socket.last('room_created')?.code ?? '';
    const y = connect(registry, yellow);
    y.send({ type: 'join_room', code });
    // Quelques tours : chacun lance, puis joue le premier pion jouable s'il le faut.
    for (let i = 0; i < 60; i++) {
      const s = r.socket.last('game_state')?.state as LudoGameState;
      const me = s.currentPlayer === 'red' ? r : y;
      if (s.phase === 'rolling') me.send({ type: 'ludo_roll' });
      else
        me.send({
          type: 'ludo_choose_token',
          token: s.tokens[s.currentPlayer]?.findIndex((t) => t !== 'finished') ?? 0,
        });
    }
    r.conn.closed();
    y.conn.closed();
    await store.flush();
    const [game] = (await api(registry, red.userId, '/api/games?kind=ludo')).body['games'] as {
      id: string;
    }[];
    const detail = (await api(registry, red.userId, `/api/games/${game?.id}`)).body;
    const ludo = detail['ludo'] as { colors: LudoColor[]; events: LudoEvent[] };
    expect(ludo.colors).toEqual(['red', 'yellow']);
    const live = registry.get(code) as unknown as { snapshot(): { state: LudoGameState } };
    expect(tokensAfter(ludo.colors, ludo.events)).toEqual(live.snapshot().state.tokens);
    registry.disposeAll();
  });
});
