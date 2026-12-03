import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LudoGameState } from '@jeux/ludo-core';
import type { ServerMessage } from '@jeux/protocol';
import { ChessRoom } from './chess-room.js';
import { ClientConnection } from './connection.js';
import { LudoRoom } from './ludo-room.js';
import { createGameLimiter, createRoomLimiter } from './rate-limit.js';
import { RoomRegistry } from './rooms.js';

/** Lot 3 : salle d'attente — choix de la couleur, lancement par le créateur, places vides à l'IA. */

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
    const conn = new ClientConnection(socket, `10.9.0.${++n}`, registry, limits);
    const send = (msg: object) => conn.receive(JSON.stringify(msg));
    return { socket, conn, send };
  };
  return { registry, client };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('salle d’attente : lancement par le créateur', () => {
  function chessRoom() {
    const h = harness();
    const host = h.client();
    host.send({ type: 'create_room', game: 'chess', options: { startMode: 'host' } });
    const code = host.socket.last('room_created')?.code ?? '';
    return { ...h, host, code };
  }

  it('échecs : la salle complète attend le bouton du créateur ; un invité ne peut pas lancer', () => {
    const { client, host, code } = chessRoom();
    const guest = client();
    guest.send({ type: 'join_room', code });
    expect(host.socket.last('game_started')).toBeUndefined();
    expect(host.socket.last('room_state')).toMatchObject({
      startMode: 'host',
      you: { seat: 'w', host: true },
    });
    expect(guest.socket.last('room_state')?.you.host).toBeUndefined();
    guest.send({ type: 'start_game' });
    expect(guest.socket.last('invalid_action')?.reason).toBe('not-allowed');
    host.send({ type: 'start_game' });
    expect(guest.socket.last('game_started')).toBeDefined();
    expect(host.socket.last('room_state')?.aiOpponent).toBeUndefined();
  });

  it('échecs : chacun peut prendre la couleur libre avant le lancement', () => {
    const { client, host, code } = chessRoom();
    host.send({ type: 'choose_seat', seat: 'b' });
    expect(host.socket.last('room_state')?.you.seat).toBe('b');
    const guest = client();
    guest.send({ type: 'join_room', code });
    expect(guest.socket.last('room_state')?.you.seat).toBe('w');
    guest.send({ type: 'choose_seat', seat: 'b' });
    expect(guest.socket.last('invalid_action')?.message).toMatch(/pas libre/);
  });

  it('échecs lancés seul : l’ordinateur prend la place vide (partie arbitrée)', () => {
    const { host } = chessRoom();
    host.send({ type: 'choose_seat', seat: 'b' });
    host.send({ type: 'start_game' });
    expect(host.socket.last('game_started')).toBeDefined();
    expect(host.socket.last('room_state')?.aiOpponent).toEqual({
      seat: 'w',
      level: 'intermediate',
    });
    host.send({ type: 'choose_seat', seat: 'w' });
    expect(host.socket.last('invalid_action')?.message).toMatch(/déjà commencé/);
  });

  it('le créateur part avant le lancement : le joueur suivant devient créateur', () => {
    const { client, host, code } = chessRoom();
    const guest = client();
    guest.send({ type: 'join_room', code });
    host.send({ type: 'leave_room' });
    expect(guest.socket.last('room_state')?.you.host).toBe(true);
    guest.send({ type: 'start_game' });
    expect(guest.socket.last('game_started')).toBeDefined();
  });

  it('Ludo : couleur libre (deux amis face à face), places vides à l’ordinateur au lancement', () => {
    const h = harness();
    const host = h.client();
    host.send({
      type: 'create_room',
      game: 'ludo',
      options: { playerCount: 4, humans: 3, startMode: 'host' },
    });
    const code = host.socket.last('room_created')?.code ?? '';
    const friend = h.client();
    friend.send({ type: 'join_room', code });
    expect(friend.socket.last('room_state')?.you.seat).toBe('green');
    expect(friend.socket.last('room_state')?.freeSeats).toEqual(['yellow', 'blue']);
    friend.send({ type: 'choose_seat', seat: 'yellow' });
    expect(friend.socket.last('room_state')?.you.seat).toBe('yellow');
    host.send({ type: 'start_game' });
    const state = host.socket.last('game_state')?.state as LudoGameState;
    expect(state.players.map((p) => [p.color, p.type])).toEqual([
      ['red', 'remote'],
      ['green', 'ai'],
      ['yellow', 'remote'],
      ['blue', 'ai'],
    ]);
    // La salle lancée n'accepte plus personne.
    const late = h.client();
    late.send({ type: 'join_room', code });
    expect(late.socket.last('error')?.code).toBe('room-full');
  });

  it('mode « auto » (pages en cache) : démarrage dès que la salle est complète, comme avant', () => {
    const h = harness();
    const host = h.client();
    host.send({ type: 'create_room', game: 'ludo', options: { playerCount: 2, humans: 2 } });
    const code = host.socket.last('room_created')?.code ?? '';
    h.client().send({ type: 'join_room', code });
    expect(host.socket.last('game_started')).toBeDefined();
  });
});
