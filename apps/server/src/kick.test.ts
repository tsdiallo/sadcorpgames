import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerMessage } from '@jeux/protocol';
import { ChessRoom } from './chess-room.js';
import { ClientConnection } from './connection.js';
import { LudoRoom } from './ludo-room.js';
import { createGameLimiter, createRoomLimiter } from './rate-limit.js';
import { RoomRegistry } from './rooms.js';

/** Lot 3 : verrouiller la salle et exclure un joueur (créateur seulement). */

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

function harness() {
  const registry = new RoomRegistry((code, game, options) =>
    game === 'chess' ? new ChessRoom(code, options) : new LudoRoom(code, options),
  );
  const limits = { game: createGameLimiter(), rooms: createRoomLimiter() };
  let n = 0;
  const client = () => {
    const socket = new FakeSocket();
    const conn = new ClientConnection(socket, `10.8.0.${++n}`, registry, limits);
    let k = 0;
    const send = (msg: object) => conn.receive(JSON.stringify(msg));
    const act = (msg: object) => send({ ...msg, actionId: `act${String(++k).padStart(6, '0')}` });
    return { socket, conn, send, act };
  };
  return { registry, client };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const seatOf = (c: { socket: FakeSocket }) => c.socket.last('room_state')?.you.seat;
const pidOf = (c: { socket: FakeSocket }) => c.socket.last('room_state')?.you.playerId;
const errorOf = (c: { socket: FakeSocket }) => c.socket.last('error')?.code;

function ludoHostRoom() {
  const h = harness();
  const host = h.client();
  host.send({
    type: 'create_room',
    game: 'ludo',
    options: { playerCount: 4, humans: 3, startMode: 'host', aiTakeover: 'never' },
  });
  const code = host.socket.last('room_created')?.code ?? '';
  return { ...h, host, code };
}

describe('verrou de la salle', () => {
  it('bloque les nouveaux venus, pas le retour d’un joueur déjà là', () => {
    const { client, host, code } = ludoHostRoom();
    const b = client();
    b.send({ type: 'join_room', code });
    const bId = pidOf(b);
    host.send({ type: 'lock_room', locked: true });
    expect(b.socket.last('room_state')?.locked).toBe(true);

    const c = client();
    c.send({ type: 'join_room', code });
    expect(errorOf(c)).toBe('room-locked');

    // Retour de b après une coupure : son jeton suffit.
    const b2 = client();
    b2.send({ type: 'join_room', code, playerId: bId });
    expect(seatOf(b2)).toBe(seatOf(b));

    host.send({ type: 'lock_room', locked: false });
    c.send({ type: 'join_room', code });
    expect(seatOf(c)).toEqual(expect.any(String));
  });

  it('réservé au créateur', () => {
    const { client, code } = ludoHostRoom();
    const b = client();
    b.send({ type: 'join_room', code });
    b.send({ type: 'lock_room', locked: true });
    expect(b.socket.last('invalid_action')?.message).toMatch(/créateur/);
    expect(b.socket.last('room_state')?.locked).toBeUndefined();
  });
});

describe('exclusion d’un joueur', () => {
  it('avant le lancement : place libérée, retour refusé avec son jeton', () => {
    const { client, host, code } = ludoHostRoom();
    const b = client();
    b.send({ type: 'join_room', code });
    const seat = seatOf(b);
    const bId = pidOf(b);
    host.send({ type: 'kick', seat });
    expect(errorOf(b)).toBe('kicked');
    expect(host.socket.last('room_state')?.seats.find((s) => s.seat === seat)?.kind).toBe('open');

    const back = client();
    back.send({ type: 'join_room', code, playerId: bId });
    expect(errorOf(back)).toBe('banned');
    // Un autre invité, lui, peut entrer.
    const c = client();
    c.send({ type: 'join_room', code });
    expect(seatOf(c)).toEqual(expect.any(String));
  });

  it('réservé au créateur, et pas sur soi-même', () => {
    const { client, host, code } = ludoHostRoom();
    const b = client();
    b.send({ type: 'join_room', code });
    b.send({ type: 'kick', seat: seatOf(host) });
    expect(b.socket.last('invalid_action')?.message).toMatch(/créateur/);
    host.send({ type: 'kick', seat: seatOf(host) });
    expect(host.socket.last('invalid_action')?.message).toMatch(/Personne/);
    expect(errorOf(b)).toBeUndefined();
  });

  it('en partie d’échecs : la partie est interrompue, sans vainqueur', () => {
    const { client } = harness();
    const a = client();
    a.send({ type: 'create_room', game: 'chess', options: { hostColor: 'w' } });
    const code = a.socket.last('room_created')?.code ?? '';
    const b = client();
    b.send({ type: 'join_room', code });
    expect(a.socket.last('game_state')).toBeDefined();
    a.send({ type: 'kick', seat: 'b' });
    expect(errorOf(b)).toBe('kicked');
    const state = a.socket.last('game_state')?.state as { status: string; winner?: string | null };
    expect(state.status).not.toBe('playing');
    expect(state.winner ?? null).toBeNull();
  });

  it('en partie de Ludo : l’ordinateur reprend la place', () => {
    const { client, host, code } = ludoHostRoom();
    const b = client();
    b.send({ type: 'join_room', code });
    const seat = seatOf(b);
    host.send({ type: 'start_game' });
    expect(host.socket.last('room_state')?.started).toBe(true);
    host.send({ type: 'kick', seat });
    expect(errorOf(b)).toBe('kicked');
    expect(host.socket.last('room_state')?.seats.find((s) => s.seat === seat)?.kind).toBe('ai');
  });
});
