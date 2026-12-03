import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LudoGameState } from '@jeux/ludo-core';
import { TIMINGS, type ServerMessage } from '@jeux/protocol';
import { ChessRoom } from './chess-room.js';
import { ChessClock } from './clock.js';
import { ClientConnection } from './connection.js';
import { LudoRoom } from './ludo-room.js';
import { createGameLimiter, createRoomLimiter } from './rate-limit.js';
import { RoomRegistry } from './rooms.js';
import { canMate } from '@jeux/chess-core';

/** Lot 3 : pendule d'échecs et minuteur de décision au Ludo, tenus par le serveur. */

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
    const conn = new ClientConnection(socket, `10.7.0.${++n}`, registry, limits);
    const send = (msg: object) => conn.receive(JSON.stringify(msg));
    return { socket, conn, send };
  };
  return { registry, client };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('pendule (unité)', () => {
  it('3+2 : le temps du camp au trait s’écoule, l’incrément s’ajoute au coup', () => {
    const c = new ChessClock('3+2');
    c.start('w', 0);
    expect(c.left('w', 10_000)).toBe(170_000);
    c.moved('w', 10_000);
    expect(c.left('w', 20_000)).toBe(172_000); // arrêté, +2 s
    expect(c.left('b', 20_000)).toBe(170_000);
    expect(c.flagged(20_000)).toBeNull();
    expect(c.flagged(10_000 + 180_000)).toBe('b');
  });

  it('correspondance : 24 h pour chaque coup, sans cumul', () => {
    const c = new ChessClock('corr-24h');
    c.start('w', 0);
    c.moved('w', 3_600_000);
    expect(c.left('w', 3_600_000)).toBe(23 * 3_600_000);
    c.moved('b', 7_200_000);
    expect(c.left('w', 7_200_000)).toBe(24 * 3_600_000); // remis à 24 h
  });

  it('reprise d’un instantané', () => {
    const c = new ChessClock('10+0');
    c.start('b', 0);
    const r = ChessClock.restore(c.snapshot(60_000));
    expect(r?.left('b', 60_000)).toBe(540_000);
  });

  it('matériel pour mater (chute du drapeau)', () => {
    expect(canMate('4k3/8/8/8/8/8/8/4K3 w - - 0 1', 'w')).toBe(false);
    expect(canMate('4k3/8/8/8/8/8/8/3NK3 w - - 0 1', 'w')).toBe(false);
    expect(canMate('4k3/8/8/8/8/8/4P3/4K3 w - - 0 1', 'w')).toBe(true);
    expect(canMate('4k3/8/8/8/8/8/8/2NNK3 w - - 0 1', 'w')).toBe(true);
  });
});

describe('pendule d’échecs en salle', () => {
  function timedGame(clock: string) {
    const h = harness();
    const a = h.client();
    a.send({ type: 'create_room', game: 'chess', options: { hostColor: 'w', clock } });
    const code = a.socket.last('room_created')?.code ?? '';
    const b = h.client();
    b.send({ type: 'join_room', code });
    return { ...h, a, b, code };
  }

  it('envoie la pendule avec chaque état ; le coup décompte et ajoute l’incrément', () => {
    const { a, b } = timedGame('3+2');
    expect(b.socket.last('clock')).toMatchObject({
      mode: '3+2',
      remaining: { w: 180_000, b: 180_000 },
      running: 'w',
    });
    vi.advanceTimersByTime(5_000);
    a.send({ type: 'chess_move', from: 'e2', to: 'e4', actionId: 'move0001' });
    expect(b.socket.last('clock')).toMatchObject({
      remaining: { w: 177_000, b: 180_000 },
      running: 'b',
    });
  });

  it('drapeau tombé : défaite au temps annoncée, sans attendre de coup', () => {
    const { a } = timedGame('10+0');
    vi.advanceTimersByTime(10 * 60_000 + 50);
    const state = a.socket.last('game_state')?.state as { status: string; endReason?: string };
    expect(state).toMatchObject({ status: 'resigned', endReason: 'timeout', winner: 'b' });
    expect(a.socket.last('game_over')?.summary).toMatch(/Temps écoulé/);
  });

  it('avec pendule, pas d’abandon pour inactivité de 5 min ni de victoire réclamée', () => {
    const { a, b } = timedGame('10+0');
    vi.advanceTimersByTime(TIMINGS.turnInactivity + 1000);
    expect((a.socket.last('game_state')?.state as { status: string }).status).toBe('playing');
    a.conn.closed();
    vi.advanceTimersByTime(TIMINGS.claimVictoryAfter + 1000);
    b.send({ type: 'claim_victory', actionId: 'claim001' });
    expect(b.socket.last('invalid_action')?.message).toMatch(/pendule/);
  });

  it('correspondance : un invité absent garde sa place 24 h', () => {
    const { a, b } = timedGame('corr-24h');
    a.send({ type: 'chess_move', from: 'e2', to: 'e4', actionId: 'move0001' });
    a.conn.closed();
    expect(b.socket.last('opponent_disconnected')?.graceSeconds).toBe(24 * 3600);
    vi.advanceTimersByTime(TIMINGS.seatGrace + 1000);
    expect((b.socket.last('game_state')?.state as { status: string }).status).toBe('playing');
  });

  it('sans pendule : aucun message de pendule', () => {
    const { b } = timedGame('none');
    expect(b.socket.last('clock')).toBeUndefined();
  });
});

describe('minuteur de décision au Ludo', () => {
  it('à zéro, le serveur lance le dé pour le joueur, qui garde la main', () => {
    const { client } = harness();
    const a = client();
    a.send({
      type: 'create_room',
      game: 'ludo',
      options: { playerCount: 2, humans: 2, turnTimer: 15, aiTakeover: 'never' },
    });
    const code = a.socket.last('room_created')?.code ?? '';
    const b = client();
    b.send({ type: 'join_room', code });
    expect(b.socket.last('turn_timer')).toMatchObject({
      seat: 'red',
      remainingMs: 15_000,
      totalMs: 15_000,
    });
    vi.advanceTimersByTime(15_010);
    const g = a.socket.last('game_state')?.state as LudoGameState;
    expect(g.events.some((e) => e.type === 'roll' && e.color === 'red')).toBe(true);
    expect(a.socket.last('room_state')?.seats.find((s) => s.seat === 'red')?.autoplay).toBe(
      undefined,
    );
  });

  it('sans option, aucun minuteur', () => {
    const { client } = harness();
    const a = client();
    a.send({ type: 'create_room', game: 'ludo', options: { playerCount: 2, humans: 2 } });
    const code = a.socket.last('room_created')?.code ?? '';
    const b = client();
    b.send({ type: 'join_room', code });
    expect(b.socket.last('turn_timer')).toBeUndefined();
  });
});
