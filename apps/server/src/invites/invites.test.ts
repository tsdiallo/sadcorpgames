import type { Pool } from 'pg';
import type { ServerMessage } from '@jeux/protocol';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChessRoom } from '../chess-room.js';
import { ClientConnection } from '../connection.js';
import { PresenceHub } from '../friends/presence.js';
import { FriendsService } from '../friends/service.js';
import { LudoRoom } from '../ludo-room.js';
import { createGameLimiter, createRoomLimiter } from '../rate-limit.js';
import { RoomRegistry } from '../rooms.js';
import { createTestDb, databaseAvailable, insertUser } from '../testing/db.js';
import { InviteError, InvitesService } from './service.js';

/** Parties entre amis (phase 3, G4) : invitations, file des sièges, amis hors ligne ou en partie. */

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
if (!dbAvailable) console.warn('[tests invitations] PostgreSQL injoignable : tests ignorés.');

describe.skipIf(!dbAvailable)('invitations (PostgreSQL réel)', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>;
  let pool: Pool;
  let friends: FriendsService;
  let registry: RoomRegistry;
  let presence: PresenceHub;
  let invites: InvitesService;
  let n = 0;

  beforeAll(async () => {
    db = await createTestDb();
    pool = db.pool;
    friends = new FriendsService(pool);
  });
  afterAll(async () => {
    invites?.dispose();
    await db?.drop();
  });
  beforeEach(() => {
    invites?.dispose();
    registry = new RoomRegistry(
      (code, game, options) =>
        game === 'chess' ? new ChessRoom(code, options) : new LudoRoom(code, options),
      null,
      (ids) => presence.changed(ids),
    );
    presence = new PresenceHub(pool, friends, (id) => registry.activeGameOf(id));
    invites = new InvitesService(pool, registry, presence, friends);
  });

  /** Un compte réel en base, avec une connexion de jeu et une connexion de présence. */
  const player = async (name: string) => {
    n++;
    const pseudo = `${name}${n}`;
    const userId = await insertUser(pool, pseudo);
    const socket = new FakeSocket();
    const limits = { game: createGameLimiter(), rooms: createRoomLimiter() };
    const conn = new ClientConnection(socket, `10.0.0.${n}`, registry, limits, {
      userId,
      pseudo,
    });
    const notes: ServerMessage[] = [];
    return {
      userId,
      pseudo,
      socket,
      send: (m: object) => conn.receive(JSON.stringify(m)),
      notes,
      online: () => presence.add(userId, { send: (m) => notes.push(m) }),
    };
  };
  type Player = Awaited<ReturnType<typeof player>>;
  const befriend = async (a: Player, b: Player) => {
    await friends.request(a.userId, b.userId);
    await friends.accept(b.userId, a.userId);
  };
  const chessRoom = (host: Player): string => {
    host.send({ type: 'create_room', game: 'chess', options: {} });
    return host.socket.last('room_created')?.code ?? '';
  };
  const code = async (p: Promise<unknown>): Promise<string> => {
    try {
      await p;
      return 'ok';
    } catch (err) {
      if (err instanceof InviteError) return err.code;
      throw err;
    }
  };

  it('ami connecté : notification, acceptation, entrée dans la salle, partie jouable', async () => {
    const [host, friend] = [await player('Hote'), await player('Ami')];
    await befriend(host, friend);
    friend.online();
    const room = chessRoom(host);
    const [res] = await invites.create(host.userId, room, [friend.userId]);
    expect(res).toEqual({ userId: friend.userId, ok: true });
    const note = friend.notes.find((m) => m.type === 'invitation');
    expect(note).toMatchObject({
      type: 'invitation',
      fromPseudo: host.pseudo,
      game: 'chess',
      code: room,
    });
    // L'hôte voit la file.
    expect(host.socket.last('room_invites')?.invites).toEqual([
      expect.objectContaining({ pseudo: friend.pseudo, state: 'pending' }),
    ]);

    const id = (note as { id: string }).id;
    expect(await invites.accept(friend.userId, id)).toEqual({ code: room, game: 'chess' });
    friend.send({ type: 'join_room', code: room });
    expect(friend.socket.last('game_started')).toBeDefined();
    friend.send({ type: 'chess_move', from: 'e7', to: 'e5' }); // pas son tour : refusé…
    host.send({ type: 'chess_move', from: 'e2', to: 'e4' }); // …l'hôte (Blancs) joue
    expect(friend.socket.last('game_state')).toBeDefined();
    expect(host.socket.last('room_invites')?.invites[0]).toMatchObject({
      state: 'accepted',
      rank: 1,
    });
  });

  it('ami hors ligne : invitation gardée et visible à son retour', async () => {
    const [host, friend] = [await player('Hote'), await player('Absent')];
    await befriend(host, friend);
    const room = chessRoom(host);
    await invites.create(host.userId, room, [friend.userId]);
    expect(friend.notes).toHaveLength(0); // pas connecté : rien de reçu
    friend.online();
    const list = await invites.received(friend.userId);
    expect(list).toEqual([
      expect.objectContaining({
        fromPseudo: host.pseudo,
        code: room,
        state: 'pending',
        availability: 'open',
      }),
    ]);
  });

  it('salle expirée ou disparue : message clair, pas d’entrée', async () => {
    const [host, friend] = [await player('Hote'), await player('Tard')];
    await befriend(host, friend);
    const room = chessRoom(host);
    await invites.create(host.userId, room, [friend.userId]);
    const [inv] = await invites.received(friend.userId);
    // La salle disparaît (redémarrage, inactivité) : l'invitation le dit.
    registry.disposeAll();
    expect((await invites.received(friend.userId))[0]?.availability).toBe('room-gone');
    expect(await code(invites.accept(friend.userId, inv?.id ?? ''))).toBe('room-gone');

    // Invitation non traitée au-delà de sa durée : expirée.
    const room2 = chessRoom(host);
    await invites.create(host.userId, room2, [friend.userId]);
    await pool.query(
      `UPDATE room_invites SET expires_at = now() - interval '1 second'
                       WHERE invitee_id = $1 AND state = 'pending'`,
      [friend.userId],
    );
    const [inv2] = await invites.received(friend.userId);
    expect(inv2).toMatchObject({ state: 'expired', availability: 'expired' });
    expect(await code(invites.accept(friend.userId, inv2?.id ?? ''))).toBe('expired');
  });

  it('ami déjà en partie : invitation déposée, pas d’éjection ; acceptation après sa partie', async () => {
    const [host, friend, other] = [
      await player('Hote'),
      await player('Occupe'),
      await player('Autre'),
    ];
    await befriend(host, friend);
    // L'ami joue déjà une partie avec quelqu'un d'autre.
    friend.send({ type: 'create_room', game: 'chess', options: {} });
    const busyRoom = friend.socket.last('room_created')?.code ?? '';
    other.send({ type: 'join_room', code: busyRoom });
    expect(registry.activeGameOf(friend.userId)).toBe('chess');

    const room = chessRoom(host);
    const [res] = await invites.create(host.userId, room, [friend.userId]);
    expect(res?.ok).toBe(true);
    const [inv] = await invites.received(friend.userId);
    expect(await code(invites.accept(friend.userId, inv?.id ?? ''))).toBe('already-playing');
    // Pas arraché à sa partie : il y est toujours.
    expect(registry.activeRoomOf(friend.userId)?.code).toBe(busyRoom);
    // Il ne peut pas non plus entrer par le code pendant ce temps.
    friend.send({ type: 'join_room', code: room });
    expect(friend.socket.last('error')?.code).toBe('already-playing');
    // Sa partie finie, il accepte.
    friend.send({ type: 'resign' });
    expect(await invites.accept(friend.userId, inv?.id ?? '')).toEqual({
      code: room,
      game: 'chess',
    });
  });

  it('trop de places demandées : le premier accepté est servi, le suivant refusé avec un message ; aucun double siège', async () => {
    const [host, a, b] = [await player('Hote'), await player('Rapide'), await player('Lent')];
    await befriend(host, a);
    await befriend(host, b);
    const room = chessRoom(host);
    await invites.create(host.userId, room, [a.userId, b.userId]);
    const [ia] = await invites.received(a.userId);
    const [ib] = await invites.received(b.userId);
    expect(await code(invites.accept(a.userId, ia?.id ?? ''))).toBe('ok');
    expect(await code(invites.accept(b.userId, ib?.id ?? ''))).toBe('too-late');
    // Un invité par code ne prend pas non plus la place réservée.
    const guestSocket = new FakeSocket();
    const guest = new ClientConnection(guestSocket, '10.9.9.9', registry, {
      game: createGameLimiter(),
      rooms: createRoomLimiter(),
    });
    guest.receive(JSON.stringify({ type: 'join_room', code: room }));
    expect(guestSocket.last('error')?.code).toBe('room-full');
    expect(host.socket.last('room_invites')?.invites).toEqual([
      expect.objectContaining({ pseudo: a.pseudo, state: 'accepted', rank: 1 }),
      expect.objectContaining({ pseudo: b.pseudo, state: 'too-late' }),
    ]);
    a.send({ type: 'join_room', code: room });
    expect(a.socket.last('room_state')?.seats.filter((s) => s.kind === 'human')).toHaveLength(2);
  });

  it('refus : l’hôte est informé, la salle reste ; le code marche encore pour un non-ami', async () => {
    const [host, friend] = [await player('Hote'), await player('Non')];
    await befriend(host, friend);
    const room = chessRoom(host);
    await invites.create(host.userId, room, [friend.userId]);
    const [inv] = await invites.received(friend.userId);
    await invites.decline(friend.userId, inv?.id ?? '');
    expect(host.socket.last('room_invites')?.invites[0]?.state).toBe('declined');
    expect(registry.get(room)).toBeDefined();
    const guestSocket = new FakeSocket();
    const guest = new ClientConnection(guestSocket, '10.9.9.8', registry, {
      game: createGameLimiter(),
      rooms: createRoomLimiter(),
    });
    guest.receive(JSON.stringify({ type: 'join_room', code: room }));
    expect(guestSocket.last('game_started')).toBeDefined();
  });

  it('pas d’invitation vers un non-ami ni entre joueurs bloqués (dans les deux sens)', async () => {
    const [host, stranger, foe] = [
      await player('Hote'),
      await player('Inconnu'),
      await player('Bloque'),
    ];
    await befriend(host, foe);
    await friends.block(foe.userId, host.userId); // bloqué par l'invité
    const room = chessRoom(host);
    const results = await invites.create(host.userId, room, [stranger.userId, foe.userId]);
    expect(results.map((r) => r.error)).toEqual(['not-friend', 'not-friend']);
    expect(await invites.received(foe.userId)).toEqual([]);
  });

  it('seul un membre de la salle peut inviter, et seulement avant le début', async () => {
    const [host, friend, outsider] = [
      await player('Hote'),
      await player('Ami'),
      await player('Dehors'),
    ];
    await befriend(outsider, friend);
    const room = chessRoom(host);
    expect(await code(invites.create(outsider.userId, room, [friend.userId]))).toBe('not-member');
    expect(await code(invites.create(host.userId, 'ZZZZZZ', [friend.userId]))).toBe('room-gone');
  });

  it('place réservée non utilisée : rendue au bout du délai, l’hôte le voit', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const [host, friend] = [await player('Hote'), await player('Absent')];
      await befriend(host, friend);
      const room = chessRoom(host);
      await invites.create(host.userId, room, [friend.userId]);
      const [inv] = await invites.received(friend.userId);
      await invites.accept(friend.userId, inv?.id ?? '');
      expect(registry.get(room)?.seatsLeft()).toBe(0);
      vi.advanceTimersByTime(61_000);
      vi.useRealTimers();
      await new Promise((r) => setTimeout(r, 100));
      expect(registry.get(room)?.seatsLeft()).toBe(1);
      expect(host.socket.last('room_invites')?.invites[0]?.state).toBe('expired');
    } finally {
      vi.useRealTimers();
    }
  });
});
