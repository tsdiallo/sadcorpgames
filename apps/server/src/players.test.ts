import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TIMINGS, type ServerMessage } from '@jeux/protocol';
import { ChessRoom } from './chess-room.js';
import { ClientConnection, netLevelFor } from './connection.js';
import { LudoRoom } from './ludo-room.js';
import { cleanGuestName, uniqueName } from './names.js';
import { createGameLimiter, createRoomLimiter } from './rate-limit.js';
import { RoomRegistry } from './rooms.js';

/** Lot 3 : bandeau joueur — nom d'invité, présence, qualité réseau, heure locale. */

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

const seatsOf = (s: FakeSocket) => s.last('room_state')?.seats ?? [];
const seat = (s: FakeSocket, name: string) => seatsOf(s).find((x) => x.seat === name);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('nom d’invité', () => {
  it('est nettoyé : pas de balise, pas de caractère invisible, 20 caractères au plus', () => {
    expect(cleanGuestName('  <b>Ami</b>  ')).toBe('Ami');
    expect(cleanGuestName('<img src=x onerror=alert(1)>Léa')).toBe('Léa');
    expect(cleanGuestName('A‮B​C\u0007')).toBe('ABC');
    expect(cleanGuestName('Bleu (IA)')).toBe('Bleu');
    expect(cleanGuestName('x'.repeat(50))).toHaveLength(20);
    expect(cleanGuestName('"\'`&<>')).toBe('');
    expect(cleanGuestName('Ｓａｄ')).toBe('Sad'); // pleine chasse ramenée à l'ordinaire
  });

  it('est rendu unique dans la salle (sans casse), toujours en 20 caractères', () => {
    expect(uniqueName('Ami', ['ami'])).toBe('Ami 2');
    expect(uniqueName('Ami', ['Ami', 'Ami 2'])).toBe('Ami 3');
    expect(uniqueName('y'.repeat(20), ['y'.repeat(20)])).toBe(`${'y'.repeat(18)} 2`);
  });

  it('choisi à l’entrée puis changé en salle d’attente ; jamais une autre couleur', () => {
    const { client } = harness();
    const host = client();
    host.send({
      type: 'create_room',
      game: 'ludo',
      options: { playerCount: 4, humans: 2, startMode: 'host' },
      guestName: '<i>Kim</i>',
    });
    const code = host.socket.last('room_created')?.code ?? '';
    expect(seat(host.socket, 'red')?.displayName).toBe('Kim');

    const guest = client();
    guest.send({ type: 'join_room', code, guestName: 'kim' });
    expect(seat(host.socket, 'green')?.displayName).toBe('kim 2');

    guest.send({ type: 'set_name', name: 'Jaune' }); // la couleur d'un autre siège
    vi.advanceTimersByTime(10);
    expect(seat(host.socket, 'green')?.displayName).toBe('Jaune 2');
    guest.send({ type: 'set_name', name: '   ' }); // vide : le nom de sa couleur
    expect(seat(host.socket, 'green')?.displayName).toBe('Vert');
    guest.send({ type: 'choose_seat', seat: 'yellow' }); // le nom suit la couleur
    expect(seat(host.socket, 'yellow')?.displayName).toBe('Jaune');

    host.send({ type: 'start_game' });
    guest.send({ type: 'set_name', name: 'Tard' });
    expect(guest.socket.last('invalid_action')?.message).toMatch(/déjà commencé/);
  });

  it('un compte garde son pseudo ; l’invité qui le portait en change', () => {
    const { client } = harness();
    const guest = client();
    guest.send({
      type: 'create_room',
      game: 'chess',
      options: { startMode: 'host' },
      guestName: 'Nour',
    });
    const code = guest.socket.last('room_created')?.code ?? '';
    const acc = client({ userId: 'u-nour', pseudo: 'Nour', avatar: 'cavalier' });
    acc.send({ type: 'join_room', code });
    const seats = seatsOf(acc.socket);
    expect(seats.find((s) => s.seat === 'w')?.displayName).toBe('Nour 2');
    expect(seats.find((s) => s.seat === 'b')).toMatchObject({
      displayName: 'Nour',
      avatar: 'cavalier',
    });
    acc.send({ type: 'set_name', name: 'Autre' });
    expect(acc.socket.last('invalid_action')?.reason).toBe('not-allowed');
  });
});

describe('présence et réseau', () => {
  function chessGame() {
    const h = harness();
    const a = h.client();
    a.send({ type: 'create_room', game: 'chess', options: {} });
    const code = a.socket.last('room_created')?.code ?? '';
    const b = h.client();
    b.send({ type: 'join_room', code });
    return { ...h, a, b, code };
  }

  it('en ligne, puis reconnexion pendant le délai de grâce, puis parti', () => {
    const { a, b } = chessGame();
    expect(seat(a.socket, 'b')?.presence).toBe('online');
    b.conn.closed();
    expect(seat(a.socket, 'b')?.presence).toBe('reconnecting');
    vi.advanceTimersByTime(TIMINGS.seatGrace + 10);
    expect(seat(a.socket, 'b')?.presence).toBe('gone');
  });

  it('« Quitter » en cours de partie : parti, avec son nom', () => {
    const { client } = harness();
    const a = client();
    a.send({ type: 'create_room', game: 'ludo', options: { playerCount: 2, humans: 2 } });
    const code = a.socket.last('room_created')?.code ?? '';
    const b = client();
    b.send({ type: 'join_room', code, guestName: 'Sam' });
    b.send({ type: 'leave_room' });
    expect(seat(a.socket, 'yellow')).toMatchObject({
      presence: 'gone',
      displayName: 'Sam',
      kind: 'ai',
    });
  });

  it('qualité réseau en trois niveaux, d’après l’aller-retour du ping, jamais en ms', () => {
    const { a, b } = chessGame();
    const pong = (rtt: number) => {
      const t = Date.now();
      vi.advanceTimersByTime(rtt);
      b.send({ type: 'pong', t });
      vi.advanceTimersByTime(1000); // diffusion groupée
    };
    pong(40);
    expect(seat(a.socket, 'b')?.net).toBe('good');
    for (let i = 0; i < 8; i++) pong(900);
    expect(seat(a.socket, 'b')?.net).toBe('poor');
    for (let i = 0; i < 8; i++) pong(250);
    expect(seat(a.socket, 'b')?.net).toBe('fair');
    expect(JSON.stringify(a.socket.last('room_state'))).not.toMatch(/rtt|ms/);
  });

  it('les seuils ont une marge pour ne pas osciller', () => {
    expect(netLevelFor(100, null)).toBe('good');
    expect(netLevelFor(160, null)).toBe('fair');
    expect(netLevelFor(140, 'fair')).toBe('fair'); // pas encore nettement sous le seuil
    expect(netLevelFor(110, 'fair')).toBe('good');
    expect(netLevelFor(390, 'poor')).toBe('poor');
    expect(netLevelFor(500, 'good')).toBe('poor');
  });
});

describe('heure locale', () => {
  it('cachée par défaut, montrée seulement si le joueur le choisit', () => {
    const { client } = harness();
    const a = client();
    a.send({ type: 'create_room', game: 'chess', options: {} });
    const code = a.socket.last('room_created')?.code ?? '';
    const b = client();
    b.send({ type: 'join_room', code });
    expect(seat(a.socket, 'b')?.utcOffset).toBeUndefined();
    b.send({ type: 'share_local_time', utcOffset: 330 });
    vi.advanceTimersByTime(1000);
    expect(seat(a.socket, 'b')?.utcOffset).toBe(330);
    b.send({ type: 'share_local_time', utcOffset: null });
    vi.advanceTimersByTime(1000);
    expect(seat(a.socket, 'b')?.utcOffset).toBeUndefined();
    b.send({ type: 'share_local_time', utcOffset: 9999 });
    expect(b.socket.last('error')?.code).toBe('bad-message');
  });
});

describe('mesure de latence', () => {
  it('l’état diffusé porte l’envoi (heure du serveur), la réception et la diffusion', () => {
    const { client } = harness();
    const a = client();
    a.send({ type: 'create_room', game: 'chess', options: { hostColor: 'w' } });
    const code = a.socket.last('room_created')?.code ?? '';
    const b = client();
    b.send({ type: 'join_room', code });
    // Horloge de A en avance de 5 s : le ping la mesure (aller-retour de 40 ms).
    const t = Date.now();
    vi.advanceTimersByTime(20);
    const clientAt = Date.now() + 5000;
    vi.advanceTimersByTime(20);
    a.send({ type: 'pong', t, c: clientAt });
    expect(a.conn.clockOffset()).toBe(5000);

    vi.advanceTimersByTime(1000);
    const sentAt = Date.now() + 5000 - 15; // envoyé 15 ms avant d'arriver
    a.send({ type: 'chess_move', from: 'e2', to: 'e4', actionId: 'move0001', sentAt });
    const state = b.socket.last('game_state');
    expect(state?.trace).toMatchObject({ seat: 'w' });
    const tr = state?.trace ?? { t0: 0, t1: 0, t2: 0 };
    expect(tr.t1 - tr.t0).toBe(15);
    expect(tr.t2).toBeGreaterThanOrEqual(tr.t1);
  });

  it('sans estimation d’horloge, aucune trace (jamais de chiffre faux)', () => {
    const { client } = harness();
    const a = client();
    a.send({ type: 'create_room', game: 'chess', options: { hostColor: 'w' } });
    const code = a.socket.last('room_created')?.code ?? '';
    const b = client();
    b.send({ type: 'join_room', code });
    a.send({ type: 'chess_move', from: 'e2', to: 'e4', actionId: 'move0001', sentAt: 1 });
    expect(b.socket.last('game_state')?.trace).toBeUndefined();
  });
});
