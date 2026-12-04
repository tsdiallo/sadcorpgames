import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChessGameState } from '@jeux/chess-core';
import type { LudoGameState } from '@jeux/ludo-core';
import { TIMINGS, type ServerMessage } from '@jeux/protocol';
import { ChessRoom } from './chess-room.js';
import { isOriginAllowed, loadConfig } from './config.js';
import { ClientConnection } from './connection.js';
import { LudoRoom } from './ludo-room.js';
import { RateLimiter, createGameLimiter, createRoomLimiter } from './rate-limit.js';
import { RoomRegistry } from './rooms.js';

// --- Banc d'essai : de fausses sockets reliées à de vraies ClientConnection -------------

class FakeSocket {
  sent: ServerMessage[] = [];
  closedWith: number | null = null;
  send(data: string) {
    this.sent.push(JSON.parse(data) as ServerMessage);
  }
  close(code?: number) {
    this.closedWith = code ?? 1000;
  }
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
  const client = (ip = '10.0.0.1') => {
    const socket = new FakeSocket();
    const conn = new ClientConnection(socket, ip, registry, limits);
    const send = (msg: object) => conn.receive(JSON.stringify(msg));
    return { socket, conn, send };
  };
  return { registry, client };
}

const chessState = (s: FakeSocket) => s.last('game_state')?.state as ChessGameState | undefined;
const ludoState = (s: FakeSocket) => s.last('game_state')?.state as LudoGameState | undefined;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

// --- Échecs ------------------------------------------------------------------------------------

describe('salle d’échecs', () => {
  function startedChess() {
    const h = harness();
    const host = h.client('10.0.0.1');
    host.send({ type: 'create_room', game: 'chess', options: {} });
    const code = host.socket.last('room_created')?.code ?? '';
    const guest = h.client('10.0.0.2');
    guest.send({ type: 'join_room', code });
    return { ...h, host, guest, code };
  }

  it('la partie démarre dès le 2ᵉ joueur, sans action de l’hôte ; hôte = Blancs', () => {
    const { host, guest } = startedChess();
    expect(host.socket.last('game_started')).toBeDefined();
    expect(guest.socket.last('game_started')).toBeDefined();
    expect(host.socket.last('room_state')?.you.seat).toBe('w');
    expect(guest.socket.last('room_state')?.you.seat).toBe('b');
    expect(chessState(guest.socket)?.status).toBe('playing');
  });

  it('autorité du serveur : coup hors tour et coup illégal refusés, état officiel renvoyé', () => {
    const { host, guest } = startedChess();
    guest.send({ type: 'chess_move', from: 'e7', to: 'e5' });
    expect(guest.socket.last('invalid_action')?.reason).toBe('not-your-turn');
    host.send({ type: 'chess_move', from: 'e2', to: 'e5' });
    expect(host.socket.last('invalid_action')?.reason).toBe('illegal-move');
    expect(chessState(host.socket)?.moves).toHaveLength(0);
    host.send({ type: 'chess_move', from: 'e2', to: 'e4' });
    expect(chessState(guest.socket)?.moves.map((m) => m.san)).toEqual(['e4']);
  });

  it('abandon : même résultat chez les deux joueurs', () => {
    const { host, guest } = startedChess();
    guest.send({ type: 'resign' });
    expect(chessState(host.socket)?.winner).toBe('w');
    expect(host.socket.last('game_over')?.summary).toBe(guest.socket.last('game_over')?.summary);
  });

  it('nulle : proposée par l’un, acceptée par l’autre seulement', () => {
    const { host, guest } = startedChess();
    host.send({ type: 'offer_draw' });
    host.send({ type: 'accept_draw' });
    expect(host.socket.last('invalid_action')?.reason).toBe('not-allowed');
    guest.send({ type: 'accept_draw' });
    expect(chessState(host.socket)?.status).toBe('draw-agreement');
  });

  it('nulle : refus annoncé à l’émetteur, expiration après 30 s', () => {
    const { host, guest } = startedChess();
    host.send({ type: 'offer_draw' });
    guest.send({ type: 'decline_draw' });
    expect(host.socket.last('draw_offer_result')).toMatchObject({ by: 'w', result: 'declined' });
    // Nouvelle proposition (après 5 coups), sans réponse : expirée au bout de 30 s.
    const moves: [string, string][] = [
      ['e2', 'e4'],
      ['e7', 'e5'],
      ['d2', 'd3'],
      ['d7', 'd6'],
      ['g1', 'f3'],
      ['g8', 'f6'],
      ['b1', 'c3'],
      ['b8', 'c6'],
      ['f1', 'e2'],
      ['f8', 'e7'],
    ];
    moves.forEach(([from, to], i) => (i % 2 ? guest : host).send({ type: 'chess_move', from, to }));
    host.send({ type: 'offer_draw' });
    expect(chessState(guest.socket)?.drawOfferBy).toBe('w');
    vi.advanceTimersByTime(TIMINGS.drawOfferExpiry + 10);
    expect(host.socket.last('draw_offer_result')?.result).toBe('expired');
    expect(chessState(guest.socket)?.drawOfferBy).toBeNull();
  });

  it('nulle : au plus une proposition tous les 5 coups', () => {
    const { host, guest } = startedChess();
    host.send({ type: 'offer_draw' });
    guest.send({ type: 'decline_draw' });
    host.send({ type: 'offer_draw' });
    expect(host.socket.last('invalid_action')?.message).toMatch(/dans 5 coups/);
    expect(chessState(guest.socket)?.drawOfferBy).toBeNull();
  });

  it('nulle : proposer puis jouer garde la proposition ; l’adversaire qui joue la refuse', () => {
    const { host, guest } = startedChess();
    host.send({ type: 'offer_draw' });
    host.send({ type: 'chess_move', from: 'e2', to: 'e4' });
    expect(chessState(guest.socket)?.drawOfferBy).toBe('w');
    guest.send({ type: 'chess_move', from: 'e7', to: 'e5' });
    expect(chessState(host.socket)?.drawOfferBy).toBeNull();
    expect(host.socket.last('draw_offer_result')?.result).toBe('declined');
  });

  it('nulle acceptée : annoncée « accepted »', () => {
    const { host, guest } = startedChess();
    guest.send({ type: 'offer_draw' });
    host.send({ type: 'accept_draw' });
    expect(guest.socket.last('draw_offer_result')).toMatchObject({ by: 'b', result: 'accepted' });
  });

  it('salle pleine et salle inconnue', () => {
    const { client, code } = startedChess();
    const third = client('10.0.0.3');
    third.send({ type: 'join_room', code });
    expect(third.socket.last('error')?.code).toBe('room-full');
    third.send({ type: 'join_room', code: 'ZZZZZZ' });
    expect(third.socket.last('error')?.code).toBe('room-not-found');
  });

  it('reconnexion dans les 3 minutes avec le même playerId : même siège', () => {
    const { host, guest, client, code } = startedChess();
    const playerId = guest.socket.last('room_state')?.you.playerId;
    guest.conn.closed();
    expect(host.socket.last('opponent_disconnected')?.seat).toBe('b');
    vi.advanceTimersByTime(TIMINGS.seatGrace - 1000);
    const back = client('10.0.0.2');
    back.send({ type: 'join_room', code, playerId });
    expect(back.socket.last('room_state')?.you.seat).toBe('b');
    expect(host.socket.last('opponent_reconnected')?.seat).toBe('b');
    expect(chessState(back.socket)?.status).toBe('playing');
  });

  it('sans jeton de reprise, personne ne prend le siège d’un joueur encore connecté', () => {
    const { host, guest, client, code } = startedChess();
    const tab = client('10.0.0.1'); // même navigateur que l'hôte, sans son jeton
    tab.send({ type: 'join_room', code });
    expect(tab.socket.last('error')?.code).toBe('room-full');
    expect(host.socket.last('error')).toBeUndefined();
    expect(guest.socket.last('error')).toBeUndefined();
  });

  it('l’onglet qui a le jeton reprend son siège ; l’ancien onglet est prévenu et détaché', () => {
    const { host, guest, client, code } = startedChess();
    const playerId = host.socket.last('room_state')?.you.playerId;
    const tab = client('10.0.0.1');
    tab.send({ type: 'join_room', code, playerId });
    expect(tab.socket.last('room_state')?.you.seat).toBe('w');
    expect(host.socket.last('error')?.code).toBe('moved-elsewhere');
    // L'ancien onglet ne joue plus ; le nouveau, si.
    host.send({ type: 'chess_move', from: 'e2', to: 'e4' });
    expect(chessState(guest.socket)?.moves).toHaveLength(0);
    tab.send({ type: 'chess_move', from: 'e2', to: 'e4' });
    expect(chessState(guest.socket)?.moves).toHaveLength(1);
    // La fermeture de l'ancien onglet ne déclare pas le joueur absent.
    host.conn.closed();
    expect(guest.socket.last('opponent_disconnected')).toBeUndefined();
  });

  it('coupure : l’adversaire peut réclamer la victoire après 60 s, pas avant', () => {
    const { host, guest } = startedChess();
    guest.conn.closed();
    expect(host.socket.last('opponent_disconnected')?.claimAfterSeconds).toBe(60);
    host.send({ type: 'claim_victory' });
    expect(host.socket.last('invalid_action')?.reason).toBe('not-allowed');
    expect(chessState(host.socket)?.status).toBe('playing');
    vi.advanceTimersByTime(TIMINGS.claimVictoryAfter + 10);
    host.send({ type: 'claim_victory' });
    expect(chessState(host.socket)?.winner).toBe('w');
    // Jamais présenté comme un abandon : la fin est notée « adversaire absent ».
    expect(chessState(host.socket)?.endReason).toBe('opponent-absent');
    expect(host.socket.last('game_over')?.summary).toMatch(/pas revenu à temps/);
  });

  it('réclamer la victoire : refusé si l’adversaire est revenu', () => {
    const { host, guest, client, code } = startedChess();
    const playerId = guest.socket.last('room_state')?.you.playerId;
    guest.conn.closed();
    vi.advanceTimersByTime(TIMINGS.claimVictoryAfter + 10);
    client('10.0.0.2').send({ type: 'join_room', code, playerId });
    host.send({ type: 'claim_victory' });
    expect(chessState(host.socket)?.status).toBe('playing');
  });

  it('coup renvoyé après une coupure au milieu du coup : joué une seule fois', () => {
    const { host, guest, client, code } = startedChess();
    const playerId = host.socket.last('room_state')?.you.playerId;
    host.send({ type: 'chess_move', from: 'e2', to: 'e4', actionId: 'move-0001' });
    host.conn.closed(); // l'accusé de réception n'est jamais arrivé
    const back = client('10.0.0.1');
    back.send({ type: 'join_room', code, playerId });
    back.send({ type: 'chess_move', from: 'e2', to: 'e4', actionId: 'move-0001' });
    expect(back.socket.last('ack')?.actionId).toBe('move-0001');
    expect(back.socket.last('invalid_action')).toBeUndefined();
    expect(chessState(guest.socket)?.moves).toHaveLength(1);
    // Une nouvelle action (autre identifiant) est bien traitée.
    guest.send({ type: 'chess_move', from: 'e7', to: 'e5', actionId: 'move-0002' });
    expect(chessState(back.socket)?.moves).toHaveLength(2);
  });

  it('au-delà de 3 minutes sans reconnexion : partie interrompue (aborted)', () => {
    const { host, guest } = startedChess();
    guest.conn.closed();
    vi.advanceTimersByTime(TIMINGS.seatGrace + 10);
    expect(chessState(host.socket)?.status).toBe('aborted');
    expect(host.socket.last('game_over')).toBeDefined();
  });

  it('5 minutes sans jouer à son tour : avertissement puis défaite', () => {
    const { host } = startedChess();
    vi.advanceTimersByTime(TIMINGS.turnInactivity - TIMINGS.turnInactivityWarning + 10);
    expect(host.socket.last('inactivity_warning')?.seat).toBe('w');
    vi.advanceTimersByTime(TIMINGS.turnInactivityWarning);
    expect(chessState(host.socket)?.status).toBe('resigned');
    expect(chessState(host.socket)?.winner).toBe('b');
  });
});

// --- Ludo ----------------------------------------------------------------------------------------

describe('salle de Ludo', () => {
  function startedLudo(playerCount: 2 | 3 | 4, humans: number) {
    const h = harness();
    const host = h.client('10.0.1.1');
    host.send({ type: 'create_room', game: 'ludo', options: { playerCount, humans } });
    const code = host.socket.last('room_created')?.code ?? '';
    const guests = Array.from({ length: humans - 1 }, (_, i) => {
      const g = h.client(`10.0.1.${i + 2}`);
      g.send({ type: 'join_room', code });
      return g;
    });
    return { ...h, host, guests, code };
  }

  it('démarre quand le nombre d’humains est atteint ; les autres places sont à l’IA ; Rouge commence', () => {
    const { host, guests } = startedLudo(4, 2);
    expect(host.socket.last('game_started')).toBeDefined();
    const state = ludoState(host.socket);
    expect(state?.currentPlayer).toBe('red');
    expect(state?.players.map((p) => p.type)).toEqual(['remote', 'remote', 'ai', 'ai']);
    expect(guests[0]?.socket.last('room_state')?.you.seat).toBe('green');
  });

  it('seul le joueur au trait peut lancer ; le dé est tiré par le serveur', () => {
    const { host, guests } = startedLudo(2, 2);
    guests[0]?.send({ type: 'ludo_roll' });
    expect(guests[0]?.socket.last('invalid_action')?.reason).toBe('not-your-turn');
    host.send({ type: 'ludo_roll' });
    const v = ludoState(host.socket)?.dice.value;
    expect(v).toBeGreaterThanOrEqual(1);
    expect(v).toBeLessThanOrEqual(6);
  });

  it('dé partagé : la valeur et la graine d’animation sont les mêmes pour tous les joueurs', () => {
    const { host, guests } = startedLudo(2, 2);
    host.send({ type: 'ludo_roll' });
    const rollOf = (s: ReturnType<typeof ludoState>) =>
      [...(s?.events ?? [])].reverse().find((e) => e.type === 'roll');
    const seen = rollOf(ludoState(host.socket));
    expect(seen).toMatchObject({ type: 'roll', color: 'red' });
    expect(seen && 'seed' in seen ? seen.seed : undefined).toEqual(expect.any(Number));
    expect(rollOf(ludoState(guests[0]?.socket ?? host.socket))).toEqual(seen);
  });

  it('les places IA jouent seules, côté serveur', () => {
    const { host, guests } = startedLudo(3, 2);
    const guest = guests[0];
    if (!guest) throw new Error('invité manquant');
    // Les humains (Rouge, Vert) jouent jusqu'à ce que ce soit le tour de Jaune (IA).
    for (let i = 0; i < 300 && ludoState(host.socket)?.currentPlayer !== 'yellow'; i++) {
      const s = ludoState(host.socket);
      if (!s) break;
      const actor = s.currentPlayer === 'red' ? host : guest;
      if (s.phase === 'rolling') actor.send({ type: 'ludo_roll' });
      else {
        const token = (s.tokens[s.currentPlayer] ?? []).findIndex((_, t) => {
          actor.send({ type: 'ludo_choose_token', token: t });
          return ludoState(host.socket) !== s;
        });
        expect(token).toBeGreaterThanOrEqual(0);
      }
    }
    expect(ludoState(host.socket)?.currentPlayer).toBe('yellow');
    const before = ludoState(host.socket)?.nextSeq ?? 0;
    vi.advanceTimersByTime(1500); // délai de l'IA : elle lance seule
    const after = ludoState(host.socket);
    expect(
      after?.events.some((e) => e.seq >= before && e.type === 'roll' && e.color === 'yellow'),
    ).toBe(true);
  });

  function startedWith(aiTakeover: 30 | 60 | 120 | 'never') {
    const h = harness();
    const host = h.client('10.0.1.1');
    host.send({
      type: 'create_room',
      game: 'ludo',
      options: { playerCount: 2, humans: 2, aiTakeover },
    });
    const code = host.socket.last('room_created')?.code ?? '';
    const guest = h.client('10.0.1.2');
    guest.send({ type: 'join_room', code });
    return { ...h, host, guest, code };
  }
  const typeOf = (s: FakeSocket, color: string) =>
    ludoState(s)?.players.find((p) => p.color === color)?.type;

  it('inactif à son tour : prévenu 10 s avant, puis l’ordinateur joue pour lui', () => {
    const { host, guest } = startedWith(30);
    vi.advanceTimersByTime(30_000 - TIMINGS.aiTakeoverWarning + 10);
    expect(guest.socket.last('inactivity_warning')).toMatchObject({ seat: 'red', secondsLeft: 10 });
    expect(typeOf(host.socket, 'red')).toBe('remote');
    vi.advanceTimersByTime(TIMINGS.aiTakeoverWarning);
    expect(guest.socket.last('seat_replaced_by_ai')?.seat).toBe('red');
    expect(typeOf(host.socket, 'red')).toBe('ai');
    expect(host.socket.last('room_state')?.seats.find((x) => x.seat === 'red')?.autoplay).toBe(
      true,
    );
  });

  it('le joueur reprend la main dès qu’il agit (ou demande à reprendre)', () => {
    const { host, guest } = startedWith(30);
    vi.advanceTimersByTime(30_000 + 10);
    expect(typeOf(host.socket, 'red')).toBe('ai');
    host.send({ type: 'resume_control' });
    expect(guest.socket.last('seat_restored')?.seat).toBe('red');
    expect(typeOf(host.socket, 'red')).toBe('remote');
    expect(host.socket.last('room_state')?.seats.find((x) => x.seat === 'red')?.autoplay).toBe(
      undefined,
    );
  });

  it('déconnecté puis revenu : il reprend la main tout de suite, avec le même siège', () => {
    const { host, client, code } = startedWith(30);
    const playerId = host.socket.last('room_state')?.you.playerId;
    host.conn.closed();
    vi.advanceTimersByTime(30_000 + 10);
    const back = client('10.0.1.1');
    expect(back.socket.sent).toHaveLength(0);
    back.send({ type: 'join_room', code, playerId });
    expect(back.socket.last('room_state')?.you.seat).toBe('red');
    expect(typeOf(back.socket, 'red')).toBe('remote');
    expect(back.socket.last('seat_restored')?.seat).toBe('red');
  });

  it('la coupure ne fait jamais perdre le siège (pas de remplacement définitif)', () => {
    const { host, guest, client, code } = startedWith(60);
    const playerId = guest.socket.last('room_state')?.you.playerId;
    guest.conn.closed();
    vi.advanceTimersByTime(TIMINGS.seatGrace + 10);
    const back = client('10.0.1.2');
    back.send({ type: 'join_room', code, playerId });
    expect(back.socket.last('room_state')?.you.seat).toBe('yellow');
    expect(typeOf(host.socket, 'yellow')).toBe('remote');
  });

  it('« jamais » : pas de reprise ; après 2 min de coupure, un autre joueur peut confier la place', () => {
    const { host, guest } = startedWith('never');
    host.conn.closed();
    expect(guest.socket.last('opponent_disconnected')?.handOverAfterSeconds).toBe(120);
    vi.advanceTimersByTime(60_000);
    expect(typeOf(guest.socket, 'red')).toBe('remote');
    guest.send({ type: 'hand_to_ai', seat: 'red' });
    expect(guest.socket.last('invalid_action')?.message).toMatch(/On attend encore/);
    vi.advanceTimersByTime(TIMINGS.handOverAfter);
    guest.send({ type: 'hand_to_ai', seat: 'red' });
    expect(guest.socket.last('seat_replaced_by_ai')?.seat).toBe('red');
    expect(typeOf(guest.socket, 'red')).toBe('ai');
  });

  it('« jamais » : impossible de confier la place d’un joueur connecté', () => {
    const { guest } = startedWith('never');
    vi.advanceTimersByTime(TIMINGS.handOverAfter + 10);
    guest.send({ type: 'hand_to_ai', seat: 'red' });
    expect(guest.socket.last('invalid_action')?.reason).toBe('not-allowed');
    expect(typeOf(guest.socket, 'red')).toBe('remote');
  });

  it('abandonner : le joueur quitte le classement, la partie se termine à 2', () => {
    const { host, guest } = startedWith(60);
    guest.send({ type: 'resign' });
    const s = ludoState(host.socket);
    expect(s?.phase).toBe('game-over');
    expect(s?.winner).toBe('red');
    expect(host.socket.last('game_over')).toBeDefined();
  });

  it('quitter : la place revient à l’ordinateur pour de bon', () => {
    const { host, guest } = startedWith(60);
    guest.send({ type: 'leave_room' });
    expect(host.socket.last('seat_replaced_by_ai')?.seat).toBe('yellow');
    expect(typeOf(host.socket, 'yellow')).toBe('ai');
    expect(ludoState(host.socket)?.phase).not.toBe('game-over');
  });

  it('lancer de dé renvoyé après une coupure : appliqué une seule fois', () => {
    const { host, client, code } = startedWith(60);
    const playerId = host.socket.last('room_state')?.you.playerId;
    host.send({ type: 'ludo_roll', actionId: 'roll-0001' });
    const rolled = ludoState(host.socket);
    expect(host.socket.last('ack')?.actionId).toBe('roll-0001');
    // La réponse est perdue : le client se reconnecte et renvoie la même action.
    host.conn.closed();
    const back = client('10.0.1.1');
    back.send({ type: 'join_room', code, playerId });
    back.send({ type: 'ludo_roll', actionId: 'roll-0001' });
    expect(back.socket.last('ack')?.actionId).toBe('roll-0001');
    expect(back.socket.last('invalid_action')).toBeUndefined();
    expect(ludoState(back.socket)?.nextSeq).toBe(rolled?.nextSeq);
  });
});

// --- Salle d'attente, version du protocole -----------------------------------------------------

describe('salle d’attente et version du client', () => {
  it('salle d’attente : un joueur coupé garde sa place 1 min, puis la libère', () => {
    const h = harness();
    const host = h.client('10.0.3.1');
    host.send({ type: 'create_room', game: 'ludo', options: { playerCount: 4, humans: 3 } });
    const code = host.socket.last('room_created')?.code ?? '';
    const guest = h.client('10.0.3.2');
    guest.send({ type: 'join_room', code });
    const playerId = guest.socket.last('room_state')?.you.playerId;
    guest.conn.closed();
    expect(host.socket.last('room_state')?.seats.filter((x) => x.kind === 'human')).toHaveLength(2);
    // Rechargement dans la minute : même place.
    vi.advanceTimersByTime(TIMINGS.waitingGrace - 1000);
    const back = h.client('10.0.3.2');
    back.send({ type: 'join_room', code, playerId });
    expect(back.socket.last('room_state')?.you.seat).toBe('green');
    back.conn.closed();
    vi.advanceTimersByTime(TIMINGS.waitingGrace + 10);
    const room = host.socket.last('room_state');
    expect(room?.seats.find((x) => x.seat === 'green')?.kind).not.toBe('human');
  });

  it('la partie commence avec un joueur coupé en salle d’attente : il garde son siège', () => {
    const h = harness();
    const host = h.client('10.0.3.1');
    host.send({ type: 'create_room', game: 'chess', options: {} });
    const code = host.socket.last('room_created')?.code ?? '';
    host.conn.closed();
    const guest = h.client('10.0.3.2');
    guest.send({ type: 'join_room', code });
    expect(guest.socket.last('game_started')).toBeDefined();
    expect(guest.socket.last('opponent_disconnected')?.seat).toBe('w');
  });

  it('client d’avant le versionnage : invité à recharger, sans rejoindre', () => {
    const h = harness();
    const host = h.client('10.0.3.1');
    host.send({ type: 'create_room', game: 'chess', options: {} });
    const code = host.socket.last('room_created')?.code ?? '';
    const socket = new FakeSocket();
    const old = new ClientConnection(
      socket,
      '10.0.3.9',
      h.registry,
      { game: createGameLimiter(), rooms: createRoomLimiter() },
      null,
      null,
    );
    old.receive(JSON.stringify({ type: 'join_room', code }));
    expect(socket.last('error')).toMatchObject({
      code: 'server-error',
      message: 'Nouvelle version, recharge la page.',
    });
    expect(socket.last('room_state')).toBeUndefined();
    expect(host.socket.last('game_started')).toBeUndefined();
  });

  it('client trop ancien (v=1) : code outdated-client', () => {
    const h = harness();
    const socket = new FakeSocket();
    const old = new ClientConnection(
      socket,
      '10.0.3.9',
      h.registry,
      { game: createGameLimiter(), rooms: createRoomLimiter() },
      null,
      1,
    );
    old.receive(JSON.stringify({ type: 'create_room', game: 'chess', options: {} }));
    expect(socket.last('error')?.code).toBe('outdated-client');
  });

  it('annonce de redémarrage', () => {
    const h = harness();
    const c = h.client('10.0.3.1');
    c.conn.restarting(60);
    expect(c.socket.last('server_restarting')?.etaSeconds).toBe(60);
  });
});

// --- Registre, limites, origine ---------------------------------------------------------------

describe('registre et sécurité', () => {
  it('une salle inactive depuis 15 minutes est détruite', () => {
    const h = harness();
    const c = h.client();
    c.send({ type: 'create_room', game: 'chess', options: {} });
    expect(h.registry.size).toBe(1);
    vi.advanceTimersByTime(TIMINGS.roomExpiry + 1000);
    h.registry.sweep();
    expect(h.registry.size).toBe(0);
  });

  it('salle inutilisée (créateur seul, jamais lancée) : détruite après 5 minutes', () => {
    const h = harness();
    const c = h.client();
    c.send({ type: 'create_room', game: 'chess', options: { startMode: 'host' } });
    expect(h.registry.size).toBe(1);
    vi.advanceTimersByTime(TIMINGS.unusedRoomExpiry - 1000);
    h.registry.sweep();
    expect(h.registry.size).toBe(1);
    vi.advanceTimersByTime(2000);
    h.registry.sweep();
    expect(h.registry.size).toBe(0);
  });

  it('salle d’attente avec un ami : gardée au-delà de 5 minutes', () => {
    const h = harness();
    const a = h.client('10.0.4.1');
    a.send({ type: 'create_room', game: 'chess', options: { startMode: 'host' } });
    const code = a.socket.last('room_created')?.code ?? '';
    const b = h.client('10.0.4.2');
    b.send({ type: 'join_room', code });
    vi.advanceTimersByTime(TIMINGS.unusedRoomExpiry + 1000);
    h.registry.sweep();
    expect(h.registry.size).toBe(1);
  });

  it('rafale de créations de salles : limitée par IP', () => {
    const h = harness();
    const c = h.client('10.9.9.9');
    for (let i = 0; i < 6; i++) c.send({ type: 'create_room', game: 'chess', options: {} });
    expect(c.socket.last('error')).toBeUndefined();
    c.send({ type: 'create_room', game: 'chess', options: {} });
    expect(c.socket.last('error')?.code).toBe('rate-limited');
    // Une autre IP n'est pas affectée.
    const other = h.client('10.9.9.10');
    other.send({ type: 'create_room', game: 'chess', options: {} });
    expect(other.socket.last('room_created')).toBeDefined();
  });

  it('messages de jeu : 20 par seconde au plus', () => {
    let t = 0;
    const limiter = new RateLimiter(20, 20, () => t);
    expect(Array.from({ length: 20 }, () => limiter.take('ip')).every(Boolean)).toBe(true);
    expect(limiter.take('ip')).toBe(false);
    t += 1000;
    expect(limiter.take('ip')).toBe(true);
  });

  it('message invalide refusé', () => {
    const h = harness();
    const c = h.client();
    c.conn.receive('{"type":"launch_rockets"}');
    expect(c.socket.last('error')?.code).toBe('bad-message');
  });

  it('origine WebSocket : même hôte ou liste explicite ; jamais sans origine', () => {
    expect(isOriginAllowed('http://192.168.1.20:8080', '192.168.1.20:8080', [])).toBe(true);
    expect(isOriginAllowed('http://evil.example', '192.168.1.20:8080', [])).toBe(false);
    expect(isOriginAllowed(undefined, 'localhost:8080', [])).toBe(false);
    expect(
      isOriginAllowed('http://localhost:5173', 'localhost:8080', ['http://localhost:5173']),
    ).toBe(true);
    expect(loadConfig({ ALLOWED_ORIGINS: '*, http://a.test' }).allowedOrigins).toEqual([
      'http://a.test',
    ]);
  });
});
