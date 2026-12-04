import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerMessage } from '@jeux/protocol';
import { ChessRoom } from './chess-room.js';
import { ClientConnection } from './connection.js';
import { LudoRoom } from './ludo-room.js';
import { createGameLimiter, createRoomLimiter } from './rate-limit.js';
import { RoomRegistry } from './rooms.js';
import { iceServersFor, loadIceConfig } from './voice/ice.js';

/** Lot 5 : voix (comptes seulement, accord de chacun, signalisation relayée). */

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
  const client = (account: { userId: string; pseudo: string; avatar?: string } | null = null) => {
    const socket = new FakeSocket();
    const conn = new ClientConnection(socket, `10.8.0.${++n}`, registry, limits, account);
    const send = (msg: object) => conn.receive(JSON.stringify(msg));
    return { socket, conn, send };
  };
  return { registry, client };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const A = { userId: 'u_voix_a', pseudo: 'joueur_a' };
const B = { userId: 'u_voix_b', pseudo: 'joueur_b' };

function room(second: typeof B | null = B) {
  const h = harness();
  const a = h.client(A);
  a.send({ type: 'create_room', game: 'chess', options: { hostColor: 'w' } });
  const code = a.socket.last('room_created')?.code ?? '';
  const b = h.client(second);
  b.send({ type: 'join_room', code });
  return { ...h, a, b, code };
}
const voice = (c: { socket: FakeSocket }) => c.socket.last('room_state')?.voice;
const signals = (c: { socket: FakeSocket }) =>
  c.socket.sent.filter((m) => m.type === 'voice_signal');

describe('identifiants TURN temporaires', () => {
  it('STUN public par défaut, aucun relais sans secret', () => {
    const cfg = loadIceConfig({});
    expect(iceServersFor(cfg)).toEqual({
      iceServers: [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }],
      relay: false,
    });
  });

  it('nom = échéance:aléa, mot de passe = HMAC-SHA1 du nom ; jamais le secret', () => {
    const cfg = loadIceConfig({
      VOICE_TURN_URLS: 'turn:relay.example.test:3478, turns:relay.example.test:443, http://x',
      VOICE_TURN_SECRET: 'secret-de-test',
      VOICE_TURN_TTL: '3600',
    });
    const { iceServers, relay } = iceServersFor(cfg, 1_000_000_000_000);
    expect(relay).toBe(true);
    const turn = iceServers[1];
    expect(turn?.urls).toEqual(['turn:relay.example.test:3478', 'turns:relay.example.test:443']);
    expect(turn?.username).toMatch(/^1000003600:[0-9a-f]{12}$/);
    const expected = createHmac('sha1', 'secret-de-test')
      .update(turn?.username ?? '')
      .digest('base64');
    expect(turn?.credential).toBe(expected);
    expect(JSON.stringify(iceServers)).not.toContain('secret-de-test');
  });
});

describe('voix d’une salle', () => {
  it('un invité n’a jamais la voix', () => {
    const { b } = room(null);
    expect(voice(b)).toEqual({ allowed: false, on: [] });
    b.send({ type: 'voice_join', on: true });
    expect(b.socket.last('invalid_action')?.message).toMatch(/réservée aux joueurs connectés/);
    expect(voice(b)?.on).toEqual([]);
    expect(b.socket.last('voice_config')).toBeUndefined();
  });

  it('chacun entre de lui-même ; le serveur donne les serveurs ICE à l’entrant seulement', () => {
    const { a, b } = room();
    expect(voice(a)).toEqual({ allowed: true, on: [] });
    a.send({ type: 'voice_join', on: true });
    expect(voice(b)?.on).toEqual(['w']);
    expect(a.socket.last('voice_config')?.iceServers.length).toBeGreaterThan(0);
    expect(b.socket.last('voice_config')).toBeUndefined();
  });

  it('signalisation relayée seulement entre deux joueurs de la voix', () => {
    const { a, b } = room();
    const offer = { type: 'offer' as const, sdp: 'v=0 test' };
    a.send({ type: 'voice_join', on: true });
    a.send({ type: 'voice_signal', to: 'b', description: offer });
    expect(signals(b)).toHaveLength(0); // b n'est pas dans la voix
    b.send({ type: 'voice_join', on: true });
    a.send({ type: 'voice_signal', to: 'b', description: offer });
    expect(signals(b)).toEqual([{ type: 'voice_signal', from: 'w', description: offer }]);
    b.send({
      type: 'voice_signal',
      to: 'w',
      candidate: { candidate: 'candidate:1 1 udp 1 192.0.2.1 5000 typ host', sdpMid: '0' },
    });
    expect(signals(a).at(-1)).toMatchObject({ from: 'b', candidate: { sdpMid: '0' } });
    // Vers soi-même : ignoré.
    a.send({ type: 'voice_signal', to: 'w', description: offer });
    expect(signals(a)).toHaveLength(1);
    // Sortie de la voix : plus rien ne passe.
    b.send({ type: 'voice_join', on: false });
    a.send({ type: 'voice_signal', to: 'b', description: offer });
    expect(signals(b)).toHaveLength(1);
  });

  it('rafale de candidats permise, inondation coupée (hors budget des coups)', () => {
    const { a, b } = room();
    a.send({ type: 'voice_join', on: true });
    b.send({ type: 'voice_join', on: true });
    const cand = { candidate: 'candidate:x', sdpMid: '0' };
    for (let i = 0; i < 100; i++) a.send({ type: 'voice_signal', to: 'b', candidate: cand });
    expect(signals(b)).toHaveLength(60);
    expect(a.socket.last('error')).toBeUndefined(); // pas pénalisé comme un abus de jeu
    vi.advanceTimersByTime(1000);
    for (let i = 0; i < 30; i++) a.send({ type: 'voice_signal', to: 'b', candidate: cand });
    expect(signals(b)).toHaveLength(80);
  });

  it('description trop longue refusée par le protocole', () => {
    const { a, b } = room();
    a.send({ type: 'voice_join', on: true });
    b.send({ type: 'voice_join', on: true });
    a.send({
      type: 'voice_signal',
      to: 'b',
      description: { type: 'offer', sdp: 'x'.repeat(20001) },
    });
    expect(signals(b)).toHaveLength(0);
  });

  it('un joueur qui quitte la salle sort de la voix', () => {
    const { a, b } = room();
    a.send({ type: 'voice_join', on: true });
    b.send({ type: 'voice_join', on: true });
    expect(voice(a)?.on).toEqual(['w', 'b']);
    b.send({ type: 'leave_room' });
    expect(voice(a)?.on).toEqual(['w']);
  });

  it('pas de voix contre l’ordinateur', () => {
    const { client } = harness();
    const a = client(A);
    a.send({ type: 'create_room', game: 'chess', options: { ai: { level: 'easy' } } });
    expect(voice(a)).toBeUndefined();
    a.send({ type: 'voice_join', on: true });
    expect(a.socket.last('voice_config')).toBeUndefined();
  });
});
