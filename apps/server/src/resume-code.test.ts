import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeResumeCode, type ServerMessage } from '@jeux/protocol';
import { ChessRoom } from './chess-room.js';
import { ClientConnection } from './connection.js';
import { LudoRoom } from './ludo-room.js';
import { createGameLimiter, createRoomLimiter } from './rate-limit.js';
import { RESUME_MAX_FAILURES, RoomRegistry } from './rooms.js';

/** Lot 2b : code de reprise d'un invité (autre appareil, navigation privée). */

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
  // Limiteurs généreux : on teste la limite propre au code de reprise, pas celle des connexions.
  const limits = { game: createGameLimiter(), rooms: createRoomLimiter() };
  let n = 0;
  const client = () => {
    const socket = new FakeSocket();
    const conn = new ClientConnection(
      socket,
      `10.9.${Math.floor(++n / 200)}.${n % 200}`,
      registry,
      limits,
    );
    const send = (msg: object) => conn.receive(JSON.stringify(msg));
    return { socket, conn, send };
  };
  return { registry, client };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function room() {
  const h = harness();
  const a = h.client();
  a.send({ type: 'create_room', game: 'chess', options: { hostColor: 'w' } });
  const code = a.socket.last('room_created')?.code ?? '';
  const b = h.client();
  b.send({ type: 'join_room', code });
  return { ...h, a, b, code };
}

describe('code de reprise', () => {
  it('n’est envoyé qu’à l’invité qui le demande, au bon format', () => {
    const { a, b } = room();
    b.send({ type: 'resume_code_request' });
    const sent = b.socket.last('resume_code')?.code ?? '';
    expect(sent).toMatch(/^[0-9A-HJKMNP-TV-Z]{20}$/);
    expect(a.socket.last('resume_code')).toBeUndefined();
  });

  it('reprend le siège sur un autre appareil, une seule fois, et déconnecte l’ancien', () => {
    const { b, code, client } = room();
    const seat = b.socket.last('room_state')?.you.seat;
    const oldId = b.socket.last('room_state')?.you.playerId;
    b.send({ type: 'resume_code_request' });
    const resume = b.socket.last('resume_code')?.code ?? '';

    const other = client(); // autre appareil, navigation privée : aucun jeton
    other.send({ type: 'join_room', code, resumeCode: resume });
    const you = other.socket.last('room_state')?.you;
    expect(you?.seat).toBe(seat);
    expect(you?.playerId).not.toBe(oldId); // l'ancien jeton ne vaut plus rien
    expect(b.socket.last('error')?.code).toBe('moved-elsewhere');

    // Usage unique : le même code ne marche plus.
    const third = client();
    third.send({ type: 'join_room', code, resumeCode: resume });
    expect(third.socket.last('error')?.code).toBe('resume-invalid');
    expect(third.socket.last('room_state')).toBeUndefined();
  });

  it('un nouveau code remplace le précédent', () => {
    const { b, code, client } = room();
    b.send({ type: 'resume_code_request' });
    const first = b.socket.last('resume_code')?.code ?? '';
    b.send({ type: 'resume_code_request' });
    const second = b.socket.last('resume_code')?.code ?? '';
    expect(second).not.toBe(first);
    const c = client();
    c.send({ type: 'join_room', code, resumeCode: first });
    expect(c.socket.last('error')?.code).toBe('resume-invalid');
  });

  it('lié à sa salle : inutilisable ailleurs', () => {
    const one = room();
    one.b.send({ type: 'resume_code_request' });
    const resume = one.b.socket.last('resume_code')?.code ?? '';
    const two = harness();
    const host = two.client();
    host.send({ type: 'create_room', game: 'chess', options: { hostColor: 'w' } });
    const otherCode = host.socket.last('room_created')?.code ?? '';
    const c = one.client();
    c.send({ type: 'join_room', code: otherCode, resumeCode: resume });
    expect(c.socket.last('error')?.code).not.toBeUndefined();
    expect(c.socket.last('room_state')).toBeUndefined();
  });

  it('essais limités par salle, puis de nouveau permis après la fenêtre', () => {
    const { b, code, client } = room();
    b.send({ type: 'resume_code_request' });
    const good = b.socket.last('resume_code')?.code ?? '';
    for (let i = 0; i < RESUME_MAX_FAILURES; i++) {
      const c = client();
      c.send({ type: 'join_room', code, resumeCode: 'ABCDEABCDEABCDEABCDE' });
      expect(c.socket.last('error')?.code).toBe('resume-invalid');
    }
    // Même le bon code est refusé tant que la salle est sous la limite.
    const blocked = client();
    blocked.send({ type: 'join_room', code, resumeCode: good });
    expect(blocked.socket.last('error')?.code).toBe('rate-limited');
    vi.advanceTimersByTime(10 * 60_000 + 1);
    vi.setSystemTime(Date.now() + 10 * 60_000 + 1);
    const later = client();
    later.send({ type: 'join_room', code, resumeCode: good });
    expect(later.socket.last('room_state')?.you.seat).toBe('b');
  });

  it('le créateur invité obtient aussi son code', () => {
    const { a } = room();
    a.send({ type: 'resume_code_request' });
    expect(a.socket.last('resume_code')?.code).toMatch(/^[0-9A-HJKMNP-TV-Z]{20}$/);
  });
});

describe('saisie du code', () => {
  it('accepte espaces, tirets, minuscules et confusions O/0, I/1', () => {
    expect(normalizeResumeCode('abcde-fghjk mnpqr-stvwx')).toBe('ABCDEFGHJKMNPQRSTVWX');
    expect(normalizeResumeCode('oooo0 iiii1 LLLL1 00000')).toBe('00000111111111100000');
    expect(normalizeResumeCode('trop court')).toBeNull();
    expect(normalizeResumeCode('UUUUUUUUUUUUUUUUUUUU')).toBeNull();
  });
});
