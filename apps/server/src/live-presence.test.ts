import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerMessage } from '@jeux/protocol';
import { ChessRoom } from './chess-room.js';
import { ClientConnection } from './connection.js';
import { LudoRoom } from './ludo-room.js';
import { createGameLimiter, createRoomLimiter } from './rate-limit.js';
import { RoomRegistry } from './rooms.js';

/** Lot 3 : présence vivante (coupée par défaut, accord de tous, jamais en pendule rapide). */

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

const live = (c: { socket: FakeSocket }) => c.socket.last('room_state')?.livePresence;
const signals = (c: { socket: FakeSocket }) =>
  c.socket.sent.filter((m) => m.type === 'live_signal');

function chessPair(clock = 'none') {
  const h = harness();
  const a = h.client();
  a.send({ type: 'create_room', game: 'chess', options: { hostColor: 'w', clock } });
  const code = a.socket.last('room_created')?.code ?? '';
  const b = h.client();
  b.send({ type: 'join_room', code });
  return { a, b };
}

describe('présence vivante', () => {
  it('coupée par défaut : aucun signal relayé', () => {
    const { a, b } = chessPair();
    expect(live(a)).toEqual({ allowed: true, active: false, votes: [] });
    a.send({ type: 'live_signal', kind: 'look', square: 'e2' });
    expect(signals(b)).toHaveLength(0);
  });

  it('active seulement quand tous l’acceptent ; jamais renvoyée à son auteur', () => {
    const { a, b } = chessPair();
    a.send({ type: 'live_presence', on: true });
    expect(live(b)).toMatchObject({ active: false, votes: ['w'] });
    a.send({ type: 'live_signal', kind: 'look', square: 'e2' });
    expect(signals(b)).toHaveLength(0);
    b.send({ type: 'live_presence', on: true });
    expect(live(a)?.active).toBe(true);
    a.send({ type: 'live_signal', kind: 'touch', square: 'e2' });
    expect(signals(b)).toEqual([{ type: 'live_signal', seat: 'w', kind: 'touch', square: 'e2' }]);
    expect(signals(a)).toHaveLength(0);
    // Un joueur retire son accord : tout s'arrête.
    b.send({ type: 'live_presence', on: false });
    a.send({ type: 'live_signal', kind: 'look', square: 'd2' });
    expect(signals(b)).toHaveLength(1);
  });

  it('jamais en pendule rapide', () => {
    const { a, b } = chessPair('3+2');
    a.send({ type: 'live_presence', on: true });
    b.send({ type: 'live_presence', on: true });
    expect(live(a)).toMatchObject({ allowed: false, active: false });
    a.send({ type: 'live_signal', kind: 'look', square: 'e2' });
    expect(signals(b)).toHaveLength(0);
  });

  it('débit limité (5 par seconde), sans toucher au budget des coups', () => {
    const { a, b } = chessPair();
    a.send({ type: 'live_presence', on: true });
    b.send({ type: 'live_presence', on: true });
    for (let i = 0; i < 40; i++) a.send({ type: 'live_signal', kind: 'look', square: 'e2' });
    expect(signals(b)).toHaveLength(5);
    a.act({ type: 'chess_move', from: 'e2', to: 'e4' });
    expect((a.socket.last('game_state')?.state as { moves: unknown[] }).moves).toHaveLength(1);
    vi.advanceTimersByTime(1000);
    a.send({ type: 'live_signal', kind: 'look', square: null });
    expect(signals(b)).toHaveLength(6);
  });

  it('au Ludo : seulement la main qui secoue le dé', () => {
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
    a.send({ type: 'live_presence', on: true });
    b.send({ type: 'live_presence', on: true });
    a.send({ type: 'live_signal', kind: 'look', square: 'e2' });
    a.send({ type: 'live_signal', kind: 'shake' });
    expect(signals(b)).toEqual([{ type: 'live_signal', seat: 'red', kind: 'shake' }]);
  });

  it('pas de présence vivante contre l’ordinateur', () => {
    const { client } = harness();
    const a = client();
    a.send({ type: 'create_room', game: 'chess', options: { ai: { level: 'easy' } } });
    expect(live(a)).toBeUndefined();
  });
});
