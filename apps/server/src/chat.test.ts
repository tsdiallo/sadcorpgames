import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerMessage } from '@jeux/protocol';
import { ChessRoom } from './chess-room.js';
import { ClientConnection } from './connection.js';
import { LudoRoom } from './ludo-room.js';
import { createGameLimiter, createRoomLimiter } from './rate-limit.js';
import { RoomRegistry } from './rooms.js';
import type { ChatReport } from './chat/reports.js';
import { cleanChatText } from './chat/room-chat.js';

/** Lot 4 : chat texte, phrases rapides, réactions, couper et signaler. */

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

const chats = (c: { socket: FakeSocket }) =>
  c.socket.sent.flatMap((m) => (m.type === 'chat' ? [m.entry] : []));
const chatState = (c: { socket: FakeSocket }) => c.socket.last('room_state')?.chat;

function pair() {
  const h = harness();
  const reports: ChatReport[] = [];
  h.registry.chatReports = { save: (r) => reports.push(r) };
  const a = h.client();
  a.send({ type: 'create_room', game: 'chess', options: { hostColor: 'w' } });
  const code = a.socket.last('room_created')?.code ?? '';
  const b = h.client();
  b.send({ type: 'join_room', code });
  return { ...h, a, b, code, reports };
}

describe('nettoyage des messages', () => {
  it('retire contrôles et inversions du texte, garde les émojis, coupe à 200', () => {
    expect(cleanChatText('  salut‮ toi\u0007  ')).toBe('salut toi');
    expect(cleanChatText('bravo 👍🏽 <3')).toBe('bravo 👍🏽 <3');
    expect(cleanChatText('👨‍👩‍👧')).toBe('👨‍👩‍👧');
    expect([...cleanChatText('é'.repeat(500))]).toHaveLength(200);
    expect(cleanChatText('​ ⁦ ')).toBe('');
  });
});

describe('chat d’une salle', () => {
  it('entre invités : chat libre coupé, phrases rapides et réactions disponibles', () => {
    const { a, b } = pair();
    expect(chatState(a)).toEqual({ free: false, on: [], muted: [] });
    a.send({ type: 'chat_text', text: 'salut' });
    expect(a.socket.last('invalid_action')?.message).toMatch(/chat libre est coupé/);
    expect(chats(b)).toHaveLength(0);
    a.send({ type: 'chat_quick', phrase: 'bravo' });
    expect(chats(b)).toEqual([expect.objectContaining({ seat: 'w', phrase: 'bravo' })]);
    expect(chats(a)).toHaveLength(1); // l'auteur reçoit aussi le sien
    b.send({ type: 'chat_react', reaction: 'GG' });
    expect(a.socket.last('chat_reaction')).toEqual({
      type: 'chat_reaction',
      seat: 'b',
      reaction: 'GG',
    });
  });

  it('chat libre seulement quand chacun l’a activé ; texte nettoyé par le serveur', () => {
    const { a, b } = pair();
    a.send({ type: 'chat_free', on: true });
    expect(chatState(b)).toMatchObject({ free: false, on: ['w'] });
    b.send({ type: 'chat_free', on: true });
    expect(chatState(a)?.free).toBe(true);
    a.send({ type: 'chat_text', text: ' bien‮   joué ' });
    expect(chats(b).at(-1)).toMatchObject({
      seat: 'w',
      text: 'bien joué',
      name: expect.any(String),
    });
    b.send({ type: 'chat_free', on: false });
    a.send({ type: 'chat_text', text: 'encore' });
    expect(chats(b)).toHaveLength(1);
  });

  it('limite de débit : 5 d’affilée, puis un message toutes les 2 s', () => {
    const { a, b } = pair();
    for (let i = 0; i < 7; i++) a.send({ type: 'chat_quick', phrase: 'aie' });
    expect(chats(b)).toHaveLength(5);
    expect(a.socket.last('invalid_action')?.message).toMatch(/Doucement/);
    vi.advanceTimersByTime(2000);
    a.send({ type: 'chat_quick', phrase: 'aie' });
    expect(chats(b)).toHaveLength(6);
    // Réactions en rafale : ignorées sans message d'erreur au-delà de 4.
    for (let i = 0; i < 10; i++) a.send({ type: 'chat_react', reaction: '😂' });
    expect(b.socket.sent.filter((m) => m.type === 'chat_reaction')).toHaveLength(4);
  });

  it('emotes (Lot 5) : icônes de la liste seulement, même débit que les réactions', () => {
    const { a, b } = pair();
    a.send({ type: 'chat_react', reaction: 'bravo' });
    expect(b.socket.last('chat_reaction')).toEqual({
      type: 'chat_reaction',
      seat: 'w',
      reaction: 'bravo',
    });
    // Aucun texte libre par ce canal : un identifiant hors liste n'est jamais relayé.
    const before = b.socket.sent.filter((m) => m.type === 'chat_reaction').length;
    a.send({ type: 'chat_react', reaction: 'insulte' } as never);
    expect(b.socket.sent.filter((m) => m.type === 'chat_reaction')).toHaveLength(before);
    for (let i = 0; i < 10; i++) a.send({ type: 'chat_react', reaction: 'feu' });
    expect(b.socket.sent.filter((m) => m.type === 'chat_reaction').length).toBeLessThanOrEqual(4);
  });

  it('couper un joueur : plus rien de lui, pour soi seulement, historique compris', () => {
    const { a, b, client, code } = pair();
    a.send({ type: 'chat_quick', phrase: 'bravo' });
    b.send({ type: 'chat_mute', seat: 'w', muted: true });
    expect(chatState(b)?.muted).toEqual(['w']);
    expect(b.socket.last('chat_history')?.entries).toEqual([]);
    a.send({ type: 'chat_quick', phrase: 'la' });
    a.send({ type: 'chat_react', reaction: '👍' });
    expect(chats(b)).toHaveLength(1);
    expect(b.socket.last('chat_reaction')).toBeUndefined();
    b.send({ type: 'chat_quick', phrase: 'merci' });
    expect(chats(a).at(-1)).toMatchObject({ phrase: 'merci' });
    // Un nouvel onglet de b (même jeton) retrouve l'historique filtré.
    const pid = b.socket.last('room_state')?.you.playerId;
    const b2 = client();
    b2.send({ type: 'join_room', code, playerId: pid });
    expect(b2.socket.last('chat_history')?.entries.map((e) => e.phrase)).toEqual(['merci']);
  });

  it('signaler : extrait minimal des messages de la personne signalée, sans doublon', () => {
    const { a, b, reports } = pair();
    a.send({ type: 'chat_free', on: true });
    b.send({ type: 'chat_free', on: true });
    a.send({ type: 'chat_text', text: 'message déplaisant' });
    b.send({ type: 'chat_text', text: 'stop' });
    b.send({ type: 'chat_report', seat: 'w', reason: 'insulte' });
    expect(b.socket.last('chat_reported')).toEqual({ type: 'chat_reported', seat: 'w' });
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      game: 'chess',
      reason: 'insulte',
      reporter: { userId: null },
      reported: { userId: null, displayName: expect.any(String) },
      messages: [{ at: expect.any(Number), text: 'message déplaisant' }],
    });
    b.send({ type: 'chat_report', seat: 'w', reason: 'spam' });
    expect(reports).toHaveLength(1);
    b.send({ type: 'chat_report', seat: 'b', reason: 'spam' });
    expect(b.socket.last('invalid_action')?.message).toMatch(/Personne/);
  });

  it('pas de chat contre l’ordinateur', () => {
    const { client } = harness();
    const a = client();
    a.send({ type: 'create_room', game: 'chess', options: { ai: { level: 'easy' } } });
    expect(chatState(a)).toBeUndefined();
    a.send({ type: 'chat_quick', phrase: 'bravo' });
    expect(chats(a)).toHaveLength(0);
  });
});
