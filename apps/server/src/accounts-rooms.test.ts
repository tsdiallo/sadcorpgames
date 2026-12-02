import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChessGameState } from '@jeux/chess-core';
import type { ServerMessage } from '@jeux/protocol';
import { ChessRoom } from './chess-room.js';
import { clientIp } from './config.js';
import { ClientConnection } from './connection.js';
import { finishedOnly, type GameRecord } from './games/record.js';
import { LudoRoom } from './ludo-room.js';
import { createGameLimiter, createRoomLimiter } from './rate-limit.js';
import { RoomRegistry } from './rooms.js';

/** Phase 3, G2 : joueurs identifiés par leur compte dans les salles, et fin de partie enregistrée. */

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
  const records: GameRecord[] = [];
  const registry = new RoomRegistry(
    (code, game, options) =>
      game === 'chess' ? new ChessRoom(code, options) : new LudoRoom(code, options),
    finishedOnly((r) => records.push(r)),
  );
  const limits = { game: createGameLimiter(), rooms: createRoomLimiter() };
  const client = (account: { userId: string; pseudo: string } | null, ip = '10.0.0.1') => {
    const socket = new FakeSocket();
    const conn = new ClientConnection(socket, ip, registry, limits, account);
    const send = (msg: object) => conn.receive(JSON.stringify(msg));
    return { socket, conn, send };
  };
  return { registry, client, records };
}

const alice = { userId: 'u-alice', pseudo: 'Alice' };
const bruno = { userId: 'u-bruno', pseudo: 'Bruno' };

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('comptes dans les salles', () => {
  it('le pseudo du compte remplace le nom du siège', () => {
    const h = harness();
    const a = h.client(alice);
    a.send({ type: 'create_room', game: 'chess', options: {} });
    const code = a.socket.last('room_created')?.code ?? '';
    const g = h.client(null, '10.0.0.2');
    g.send({ type: 'join_room', code });
    const seats = g.socket.last('room_state')?.seats ?? [];
    expect(seats.map((s) => s.displayName)).toEqual(['Alice', 'Noirs']);
  });

  it('deux onglets du même compte : un seul siège ; le nouvel onglet le reprend, l’ancien est prévenu', () => {
    const h = harness();
    const tab1 = h.client(alice);
    tab1.send({ type: 'create_room', game: 'chess', options: {} });
    const code = tab1.socket.last('room_created')?.code ?? '';
    const b = h.client(bruno, '10.0.0.2');
    b.send({ type: 'join_room', code });
    expect(b.socket.last('game_started')).toBeDefined();

    const tab2 = h.client(alice, '10.0.0.3');
    tab2.send({ type: 'join_room', code });
    expect(tab2.socket.last('room_state')?.you.seat).toBe('w');
    expect(tab1.socket.last('error')?.code).toBe('moved-elsewhere');
    // Toujours deux sièges : aucun doublon.
    expect(tab2.socket.last('room_state')?.seats.filter((s) => s.kind === 'human')).toHaveLength(2);
    // L'ancien onglet ne peut plus jouer ; le nouveau, si.
    tab1.send({ type: 'chess_move', from: 'e2', to: 'e4' });
    expect(tab1.socket.last('invalid_action')?.reason).toBe('not-in-room');
    tab2.send({ type: 'chess_move', from: 'e2', to: 'e4' });
    const state = b.socket.last('game_state')?.state as ChessGameState;
    expect(state.moves).toHaveLength(1);
    // La fermeture de l'ancien onglet ne déconnecte pas le siège repris.
    tab1.conn.closed();
    expect(b.socket.last('opponent_disconnected')).toBeUndefined();
  });

  it('un invité ne peut pas prendre le siège d’un compte avec son playerId', () => {
    const h = harness();
    const a = h.client(alice);
    a.send({ type: 'create_room', game: 'chess', options: {} });
    const created = a.socket.last('room_created');
    const intruder = h.client(null, '10.0.0.9');
    intruder.send({ type: 'join_room', code: created?.code, playerId: created?.playerId });
    // Il obtient le siège libre (Noirs), pas celui d'Alice.
    expect(intruder.socket.last('room_state')?.you.seat).toBe('b');
  });

  it('limites de débit : par compte (plusieurs comptes derrière une même IP)', () => {
    const h = harness();
    const ip = '203.0.113.7';
    for (let i = 0; i < 6; i++) {
      const c = h.client({ userId: `u-${i}`, pseudo: `J${i}` }, ip);
      for (let k = 0; k < 6; k++) c.send({ type: 'create_room', game: 'chess', options: {} });
      expect(c.socket.last('error')).toBeUndefined();
    }
  });
});

describe('fin de partie enregistrée (games)', () => {
  it('échecs : un enregistrement, une seule fois, avec les comptes', () => {
    const h = harness();
    const a = h.client(alice);
    a.send({ type: 'create_room', game: 'chess', options: {} });
    const code = a.socket.last('room_created')?.code ?? '';
    const g = h.client(null, '10.0.0.2');
    g.send({ type: 'join_room', code });
    a.send({ type: 'resign' });
    a.send({ type: 'resign' });
    expect(h.records).toHaveLength(1);
    const r = h.records[0] as GameRecord;
    expect(r.kind).toBe('chess');
    expect(r.status).toBe('resigned');
    expect(r.winner).toBe('b');
    expect(r.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(r.players).toEqual([
      { seat: 'w', kind: 'human', userId: 'u-alice' },
      { seat: 'b', kind: 'guest', userId: null },
    ]);
  });

  it('invité déconnecté plus de 3 min : partie interrompue, enregistrée « aborted »', () => {
    const h = harness();
    const a = h.client(alice);
    a.send({ type: 'create_room', game: 'chess', options: {} });
    const code = a.socket.last('room_created')?.code ?? '';
    const g = h.client(null, '10.0.0.2');
    g.send({ type: 'join_room', code });
    g.conn.closed();
    expect(a.socket.last('opponent_disconnected')?.graceSeconds).toBe(180);
    vi.advanceTimersByTime(3 * 60_000 + 1000);
    expect(h.records.map((r) => r.status)).toEqual(['aborted']);
  });

  it('compte déconnecté (G5) : siège gardé 24 h, sans délai d’inactivité ; reprise par le compte', () => {
    const h = harness();
    const a = h.client(alice);
    a.send({ type: 'create_room', game: 'chess', options: {} });
    const code = a.socket.last('room_created')?.code ?? '';
    const b = h.client(bruno, '10.0.0.2');
    b.send({ type: 'join_room', code });
    a.send({ type: 'chess_move', from: 'e2', to: 'e4' }); // c'est à Bruno (Noirs)
    b.conn.closed();
    expect(a.socket.last('opponent_disconnected')?.graceSeconds).toBe(24 * 3600);
    // Ni les 3 min de grâce ni les 5 min d'inactivité ne s'appliquent à un compte absent.
    vi.advanceTimersByTime(6 * 60 * 60_000);
    expect(h.records).toHaveLength(0);
    // Bruno revient (nouvel onglet, même compte) : même siège, même position, à lui de jouer.
    const back = h.client(bruno, '10.0.0.3');
    back.send({ type: 'join_room', code });
    expect(back.socket.last('room_state')?.you.seat).toBe('b');
    back.send({ type: 'chess_move', from: 'e7', to: 'e5' });
    const state = a.socket.last('game_state')?.state as ChessGameState;
    expect(state.moves).toHaveLength(2);
  });

  it('compte absent plus de 24 h : partie close « aborted »', () => {
    const h = harness();
    const a = h.client(alice);
    a.send({ type: 'create_room', game: 'chess', options: {} });
    const code = a.socket.last('room_created')?.code ?? '';
    const b = h.client(bruno, '10.0.0.2');
    b.send({ type: 'join_room', code });
    a.send({ type: 'chess_move', from: 'e2', to: 'e4' }); // au tour de Bruno, absent
    b.conn.closed();
    vi.advanceTimersByTime(24 * 60 * 60_000 + 1000);
    expect(h.records.map((r) => r.status)).toEqual(['aborted']);
  });

  it('partie non commencée : rien n’est enregistré', () => {
    const h = harness();
    const a = h.client(alice);
    a.send({ type: 'create_room', game: 'chess', options: {} });
    a.send({ type: 'leave_room' });
    expect(h.records).toHaveLength(0);
  });
});

describe('adresse du client derrière le proxy TLS', () => {
  const req = (xff?: string) => ({
    socket: { remoteAddress: '172.18.0.5' },
    headers: xff ? { 'x-forwarded-for': xff } : {},
  });
  it('sans TRUST_PROXY : adresse de la connexion (X-Forwarded-For ignoré)', () => {
    expect(clientIp(req('1.2.3.4'), false)).toBe('172.18.0.5');
  });
  it('avec TRUST_PROXY : dernier élément posé par le proxy (un faux en-tête client est ignoré)', () => {
    expect(clientIp(req('6.6.6.6, 198.51.100.4'), true)).toBe('198.51.100.4');
    expect(clientIp(req(), true)).toBe('172.18.0.5');
  });
});

describe('parties arbitrées contre l’ordinateur (G6)', () => {
  it('échecs contre Stockfish : un humain suffit ; ai_move seulement au tour de l’IA, et seulement légal', () => {
    const h = harness();
    const a = h.client(alice);
    a.send({
      type: 'create_room',
      game: 'chess',
      options: { hostColor: 'w', ai: { level: 'beginner' } },
    });
    expect(a.socket.last('game_started')).toBeDefined();
    expect(a.socket.last('room_state')?.aiOpponent).toEqual({ seat: 'b', level: 'beginner' });
    a.send({ type: 'ai_move', from: 'e7', to: 'e5' }); // pas au tour de l'IA
    expect(a.socket.last('invalid_action')?.reason).toBe('not-your-turn');
    a.send({ type: 'chess_move', from: 'e2', to: 'e4' });
    a.send({ type: 'chess_move', from: 'e7', to: 'e5' }); // l'humain ne joue pas pour l'IA
    expect(a.socket.last('invalid_action')?.reason).toBe('not-your-turn');
    a.send({ type: 'ai_move', from: 'e7', to: 'e4' }); // illégal
    expect(a.socket.last('invalid_action')?.reason).toBe('illegal-move');
    a.send({ type: 'ai_move', from: 'e7', to: 'e5' });
    expect((a.socket.last('game_state')?.state as ChessGameState).moves).toHaveLength(2);
    a.send({ type: 'offer_draw' });
    expect(a.socket.last('invalid_action')?.reason).toBe('not-allowed');
    a.send({ type: 'resign' });
    expect(h.records[0]).toMatchObject({
      status: 'resigned',
      players: [
        { seat: 'w', kind: 'human', userId: 'u-alice' },
        { seat: 'b', kind: 'ai', userId: null },
      ],
      meta: { vsAi: true, aiLevel: 'beginner' },
    });
  });

  it('Ludo seul contre l’IA du serveur : la partie commence dès l’arrivée du joueur', () => {
    const h = harness();
    const a = h.client(alice);
    a.send({ type: 'create_room', game: 'ludo', options: { playerCount: 4, humans: 1 } });
    expect(a.socket.last('game_started')).toBeDefined();
    const seats = a.socket.last('room_state')?.seats ?? [];
    expect(seats.filter((x) => x.kind === 'ai')).toHaveLength(3);
  });
});
