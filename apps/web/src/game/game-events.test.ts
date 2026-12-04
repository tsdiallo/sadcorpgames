import { applyMove, createGame, type ChessGameState, type Square } from '@jeux/chess-core';
import { chooseToken, createLudoGame, legalMoves, roll, type LudoGameState } from '@jeux/ludo-core';
import { describe, expect, it } from 'vitest';
import { ChessEventSource, GameEventBus, LudoEventSource, type GameEvent } from './game-events';

/** Une action de Ludo : lancer si c'est le moment, sinon jouer le premier pion possible. */
function act(state: LudoGameState, value: number): LudoGameState {
  if (state.phase === 'rolling') {
    const r = roll(state, value);
    if (!r.ok) throw new Error(r.error);
    return r.value;
  }
  const move = legalMoves(state)[0];
  if (!move) throw new Error('aucun coup');
  const r = chooseToken(state, move.token);
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

function chessAfter(moves: [Square, Square][]): ChessGameState[] {
  const states = [createGame({ id: 'partie-a', mode: 'local-hotseat' })];
  for (const [from, to] of moves) {
    const r = applyMove(states.at(-1) as ChessGameState, { from, to });
    if (!r.ok) throw new Error(r.error);
    states.push(r.value.state);
  }
  return states;
}

function listen(bus: GameEventBus): GameEvent[] {
  const got: GameEvent[] = [];
  bus.on((e) => got.push(e));
  return got;
}

describe('bus d’événements : Ludo', () => {
  const start = createLudoGame({ id: 'ludo-a', playerCount: 2 });
  // Une longue suite d'actions : 6 (sortie), avancer, 3, avancer…
  const states: LudoGameState[] = [start];
  for (let i = 0; i < 24; i++)
    states.push(act(states.at(-1) as LudoGameState, i % 4 === 0 ? 6 : 3));

  it('le premier état reçu n’émet rien (ouverture, reprise, reconnexion)', () => {
    const bus = new GameEventBus();
    const got = listen(bus);
    const src = new LudoEventSource(bus, () => true);
    expect(src.feed(states[12] as LudoGameState)).toEqual({ live: false, events: [] });
    expect(got).toEqual([]);
  });

  it('une reconnexion qui rejoue 12 événements n’en émet aucun ; le coup suivant en émet', () => {
    const bus = new GameEventBus();
    const got = listen(bus);
    const src = new LudoEventSource(bus, () => true);
    src.feed(states[2] as LudoGameState);
    const later = states[20] as LudoGameState;
    const before = (states[2] as LudoGameState).nextSeq - 1;
    expect(later.events.filter((e) => e.seq > before).length).toBeGreaterThanOrEqual(12);
    expect(src.feed(later).live).toBe(false);
    expect(got).toEqual([]);
    // Le coup suivant, en direct, émet ses événements une seule fois.
    const feed = src.feed(states[21] as LudoGameState);
    expect(feed.live).toBe(true);
    expect(got.length).toBeGreaterThan(0);
    expect(got).toEqual(feed.events);
    // Le même état reçu deux fois (doublon réseau) n'émet rien de plus.
    const count = got.length;
    src.feed(states[21] as LudoGameState);
    expect(got.length).toBe(count);
  });

  it('chaque action en direct émet ses événements, dans l’ordre des seq', () => {
    const bus = new GameEventBus();
    const got = listen(bus);
    const src = new LudoEventSource(bus, (c) => c === 'red');
    src.feed(states[0] as LudoGameState);
    for (const s of states.slice(1)) expect(src.feed(s).live).toBe(true);
    const seqs = got.map((e) => e.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(got.some((e) => e.type === 'roll' && e.value === 6)).toBe(true);
    expect(got.some((e) => e.type === 'enter')).toBe(true);
    for (const e of got) expect(e.mine).toBe(e.color === 'red');
  });

  it('onglet en arrière-plan : les états reçus sont rattrapés sans rien émettre', () => {
    const bus = new GameEventBus();
    const got = listen(bus);
    let hidden = true;
    const src = new LudoEventSource(
      bus,
      () => true,
      () => hidden,
    );
    src.feed(states[3] as LudoGameState);
    for (const s of states.slice(4, 10)) expect(src.feed(s).live).toBe(false);
    expect(got).toEqual([]);
    hidden = false;
    expect(src.feed(states[10] as LudoGameState).live).toBe(true);
  });

  it('une autre partie repart de zéro, sans rien émettre', () => {
    const bus = new GameEventBus();
    const got = listen(bus);
    const src = new LudoEventSource(bus, () => true);
    src.feed(states[5] as LudoGameState);
    const other = act(createLudoGame({ id: 'ludo-b', playerCount: 4 }), 6);
    expect(src.feed(other).live).toBe(false);
    expect(got).toEqual([]);
  });
});

describe('bus d’événements : échecs', () => {
  const states = chessAfter([
    ['e2', 'e4'],
    ['d7', 'd5'],
    ['e4', 'd5'],
    ['d8', 'd5'],
    ['b1', 'c3'],
    ['d5', 'e5'],
  ]);

  it('le premier état n’émet rien, le coup suivant émet coup et prise', () => {
    const bus = new GameEventBus();
    const got = listen(bus);
    const src = new ChessEventSource(bus, (c) => c === 'w');
    src.feed(states[2] as ChessGameState);
    expect(got).toEqual([]);
    const feed = src.feed(states[3] as ChessGameState);
    expect(feed.live).toBe(true);
    expect(got.map((e) => e.type)).toEqual(['move', 'capture']);
    expect(got[0]).toMatchObject({ game: 'chess', seq: 3, mine: true, square: 'd5' });
  });

  it('un rattrapage de plusieurs coups n’émet rien', () => {
    const bus = new GameEventBus();
    const got = listen(bus);
    const src = new ChessEventSource(bus, () => true);
    src.feed(states[0] as ChessGameState);
    expect(src.feed(states[5] as ChessGameState).live).toBe(false);
    expect(got).toEqual([]);
    expect(src.feed(states[6] as ChessGameState).live).toBe(true);
    expect(got.map((e) => e.type)).toEqual(['move', 'check']);
    expect(got[0]?.mine).toBe(true);
  });

  it('un état sans nouveau coup (abandon, nulle proposée) n’émet rien', () => {
    const bus = new GameEventBus();
    const got = listen(bus);
    const src = new ChessEventSource(bus, () => true);
    src.feed(states[1] as ChessGameState);
    src.feed({ ...(states[1] as ChessGameState), drawOfferBy: 'w' });
    expect(got).toEqual([]);
  });

  it('un abonné qui plante ne bloque pas les autres', () => {
    const bus = new GameEventBus();
    bus.on(() => {
      throw new Error('abonné fautif');
    });
    const got = listen(bus);
    const src = new ChessEventSource(bus, () => true);
    const spy = console.error;
    console.error = () => {};
    try {
      src.feed(states[0] as ChessGameState);
      src.feed(states[1] as ChessGameState);
    } finally {
      console.error = spy;
    }
    expect(got.map((e) => e.type)).toEqual(['move']);
  });
});
