import type { ServerMessage } from '@jeux/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ChessRoom } from '../chess-room.js';
import { ClientConnection } from '../connection.js';
import { LudoRoom } from '../ludo-room.js';
import { createGameLimiter, createRoomLimiter } from '../rate-limit.js';
import { RoomRegistry } from '../rooms.js';
import { createTestDb, databaseAvailable } from '../testing/db.js';
import { createWaitingStore, restoreWaitingRooms, type WaitingStore } from './waiting.js';

/** Salles d'attente gardées pendant un redémarrage du serveur (migration 012). */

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
if (!dbAvailable) console.warn('[tests salles] PostgreSQL injoignable : tests ignorés.');

describe.skipIf(!dbAvailable)('salles d’attente persistées (PostgreSQL réel)', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>;

  beforeAll(async () => {
    db = await createTestDb();
  });
  afterAll(async () => {
    await db?.drop();
  });

  const server = (store: WaitingStore) => {
    const registry = new RoomRegistry(
      (code, game, options) =>
        game === 'chess' ? new ChessRoom(code, options) : new LudoRoom(code, options),
      null,
      null,
      store,
    );
    const limits = { game: createGameLimiter(), rooms: createRoomLimiter() };
    const client = (ip: string) => {
      const socket = new FakeSocket();
      const conn = new ClientConnection(socket, ip, registry, limits);
      return { socket, conn, send: (m: object) => conn.receive(JSON.stringify(m)) };
    };
    return { registry, client };
  };

  it('redémarrage : la salle garde son code, l’hôte retrouve sa place, l’invité rejoint', async () => {
    const before = createWaitingStore(db.pool);
    const a = server(before);
    const host = a.client('10.0.2.1');
    host.send({ type: 'create_room', game: 'ludo', options: { playerCount: 4, humans: 3 } });
    const code = host.socket.last('room_created')?.code ?? '';
    const hostId = host.socket.last('room_state')?.you.playerId;
    const second = a.client('10.0.2.2');
    second.send({ type: 'join_room', code });
    await before.flush();
    a.registry.disposeAll(); // arrêt du serveur : les salles d'attente restent en base

    const after = createWaitingStore(db.pool);
    const b = server(after);
    expect(await restoreWaitingRooms(db.pool, b.registry)).toBe(1);
    const back = b.client('10.0.2.1');
    back.send({ type: 'join_room', code, playerId: hostId });
    expect(back.socket.last('room_state')?.you.seat).toBe('red');
    const third = b.client('10.0.2.3');
    third.send({ type: 'join_room', code });
    expect(third.socket.last('room_state')?.you.seat).toBe('yellow');
    // Trois humains : la partie commence, la salle d'attente est oubliée.
    expect(third.socket.last('game_started')).toBeDefined();
    await after.flush();
    const rows = await db.pool.query('SELECT code FROM waiting_rooms WHERE code = $1', [code]);
    expect(rows.rowCount).toBe(0);
  });

  it('une salle d’attente sans nouvelles depuis 15 min n’est pas reprise', async () => {
    await db.pool.query(
      `INSERT INTO waiting_rooms (code, game, options, members, updated_at)
       VALUES ('QQQQQQ', 'chess', '{"hostColor":"w"}', '[]', now() - interval '20 minutes')`,
    );
    const b = server(createWaitingStore(db.pool));
    await restoreWaitingRooms(db.pool, b.registry);
    expect(b.registry.get('QQQQQQ')).toBeUndefined();
    const rows = await db.pool.query(`SELECT 1 FROM waiting_rooms WHERE code = 'QQQQQQ'`);
    expect(rows.rowCount).toBe(0);
  });
});
