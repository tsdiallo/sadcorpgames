import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerMessage } from '@jeux/protocol';
import { ChessRoom } from './chess-room.js';
import { ClientConnection } from './connection.js';
import { LudoRoom } from './ludo-room.js';
import { createGameLimiter, createRoomLimiter } from './rate-limit.js';
import { RoomRegistry } from './rooms.js';

/** Lot 3 : revanche dans la même salle (couleurs inversées, premier joueur qui tourne, la belle). */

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

function chessPair() {
  const h = harness();
  const a = h.client();
  a.send({ type: 'create_room', game: 'chess', options: { hostColor: 'w' } });
  const code = a.socket.last('room_created')?.code ?? '';
  const b = h.client();
  b.send({ type: 'join_room', code });
  return { a, b };
}

const seatOf = (c: { socket: FakeSocket }) => c.socket.last('room_state')?.you.seat;
const stateOf = (c: { socket: FakeSocket }) =>
  c.socket.last('game_state')?.state as { status: string; moves: unknown[]; winner: string };

describe('revanche aux échecs', () => {
  it('refusée tant que la partie n’est pas finie', () => {
    const { a } = chessPair();
    a.send({ type: 'rematch', want: true });
    expect(a.socket.last('invalid_action')?.message).toMatch(/pas finie/);
  });

  it('part quand les deux joueurs ont voté, couleurs inversées', () => {
    const { a, b } = chessPair();
    a.act({ type: 'resign' });
    expect(a.socket.last('room_state')?.series).toMatchObject({ round: 1, moves: 0 });
    expect(a.socket.last('room_state')?.series?.endedAt).toEqual(expect.any(Number));
    b.send({ type: 'rematch', want: true });
    expect(a.socket.last('room_state')?.series).toMatchObject({ round: 1, votes: ['b'] });
    expect(stateOf(a).status).toBe('resigned');
    a.send({ type: 'rematch', want: true });
    expect(seatOf(a)).toBe('b');
    expect(seatOf(b)).toBe('w');
    expect(stateOf(a)).toMatchObject({ status: 'playing', moves: [] });
    const series = a.socket.last('room_state')?.series;
    expect(series).toMatchObject({ round: 2, votes: [], belle: false, endedAt: null });
    expect(series?.moves).toBeUndefined();
  });

  it('« la belle » après une revanche gagnée par l’autre', () => {
    const { a, b } = chessPair();
    a.act({ type: 'resign' }); // 1re partie : B gagne
    a.send({ type: 'rematch', want: true });
    b.send({ type: 'rematch', want: true });
    b.act({ type: 'resign' }); // revanche : A gagne
    expect(a.socket.last('room_state')?.series).toMatchObject({ round: 2, belle: true });
    a.send({ type: 'rematch', want: true });
    b.send({ type: 'rematch', want: true });
    expect(a.socket.last('room_state')?.series).toMatchObject({ round: 3, belle: false });
    expect(seatOf(a)).toBe('w');
  });

  it('pas de « belle » si le même joueur gagne la revanche', () => {
    const { a, b } = chessPair();
    a.act({ type: 'resign' }); // B gagne
    a.send({ type: 'rematch', want: true });
    b.send({ type: 'rematch', want: true });
    a.act({ type: 'resign' }); // B gagne encore
    expect(a.socket.last('room_state')?.series).toMatchObject({ round: 2, belle: false });
  });

  it('un vote retiré bloque la revanche ; un joueur parti l’empêche', () => {
    const { a, b } = chessPair();
    a.act({ type: 'resign' });
    a.send({ type: 'rematch', want: true });
    a.send({ type: 'rematch', want: false });
    b.send({ type: 'rematch', want: true });
    expect(stateOf(a).status).toBe('resigned');
    b.send({ type: 'leave_room' });
    a.send({ type: 'rematch', want: true });
    expect(a.socket.last('invalid_action')?.message).toMatch(/quitté la salle/);
  });
});

describe('revanche au Ludo', () => {
  it('le premier joueur tourne : celui qui jouait en deuxième commence', () => {
    const { client } = harness();
    const a = client();
    a.send({
      type: 'create_room',
      game: 'ludo',
      options: { playerCount: 2, humans: 2, aiTakeover: 'never' },
    });
    const code = a.socket.last('room_created')?.code ?? '';
    const b = client();
    b.send({ type: 'join_room', code });
    expect(seatOf(a)).toBe('red');
    expect(seatOf(b)).toBe('yellow');
    a.act({ type: 'resign' });
    a.send({ type: 'rematch', want: true });
    b.send({ type: 'rematch', want: true });
    expect(seatOf(b)).toBe('red');
    expect(seatOf(a)).toBe('yellow');
    const g = b.socket.last('game_state')?.state as { currentPlayer: string; phase: string };
    expect(g).toMatchObject({ currentPlayer: 'red', phase: 'rolling' });
  });
});
