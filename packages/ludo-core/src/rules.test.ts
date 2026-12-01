import { describe, expect, it } from 'vitest';
import {
  chooseToken,
  createLudoGame,
  legalMoves,
  roll,
  type LudoColor,
  type LudoEvent,
  type LudoGameState,
  type TokenPosition,
} from './index.js';

// --- Aides ----------------------------------------------------------------------

const game4 = (): LudoGameState => createLudoGame({ id: 't', playerCount: 4 });

function setup(
  tokens: Partial<Record<LudoColor, TokenPosition[]>>,
  current: LudoColor = 'red',
  base: LudoGameState = game4(),
): LudoGameState {
  const merged = { ...base.tokens };
  for (const [c, list] of Object.entries(tokens) as [LudoColor, TokenPosition[]][]) {
    merged[c] = [...list, ...Array<TokenPosition>(4 - list.length).fill('yard')];
  }
  return { ...base, tokens: merged, currentPlayer: current };
}

function ok<T>(r: { ok: true; value: T } | { ok: false; error: string }): T {
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

const newEvents = (before: LudoGameState, after: LudoGameState): LudoEvent[] =>
  after.events.filter((e) => e.seq >= before.nextSeq);

const types = (events: LudoEvent[]): string[] => events.map((e) => e.type);

// --- Début de partie ---------------------------------------------------------------

describe('début de partie', () => {
  it('le premier joueur est toujours Rouge (pas de tirage), tous les pions en écurie', () => {
    for (const n of [2, 3, 4] as const) {
      const g = createLudoGame({ id: 'x', playerCount: n });
      expect(g.currentPlayer).toBe('red');
      expect(g.players[0]?.color).toBe('red');
      expect(g.phase).toBe('rolling');
      for (const list of Object.values(g.tokens))
        expect(list).toEqual(['yard', 'yard', 'yard', 'yard']);
    }
  });

  it('2 joueurs : Rouge et Jaune ; 3 joueurs : sans Bleu ; 4 joueurs : tous', () => {
    expect(Object.keys(createLudoGame({ id: 'x', playerCount: 2 }).tokens)).toEqual([
      'red',
      'yellow',
    ]);
    const three = createLudoGame({ id: 'x', playerCount: 3 });
    expect(Object.keys(three.tokens)).toEqual(['red', 'green', 'yellow']);
    expect(three.players.map((p) => p.color)).not.toContain('blue');
    expect(Object.keys(game4().tokens)).toEqual(['red', 'green', 'yellow', 'blue']);
  });

  it('les places IA sont configurées par couleur', () => {
    const g = createLudoGame({
      id: 'x',
      playerCount: 2,
      seats: [{ color: 'yellow', type: 'ai', aiLevel: 'easy' }],
    });
    expect(g.players.map((p) => [p.color, p.type, p.aiLevel])).toEqual([
      ['red', 'human', undefined],
      ['yellow', 'ai', 'easy'],
    ]);
  });

  it('expose events[] numérotés et n’a pas de phase « animating »', () => {
    const g = game4();
    expect(g.events.map((e) => e.seq)).toEqual([1, 2]);
    expect(types(g.events)).toEqual(['game-start', 'turn']);
    const phases: string[] = ['rolling', 'choosing-token', 'game-over'];
    expect(phases).toContain(g.phase);
    expect(JSON.stringify(g)).not.toContain('animating');
  });
});

// --- Sortie et lancers -----------------------------------------------------------------

describe('sortie d’écurie et dé', () => {
  it('sortie uniquement sur un 6 ; le pion se pose sur son départ sans avancer de 6', () => {
    for (const v of [1, 2, 3, 4, 5]) {
      const after = ok(roll(game4(), v));
      expect(types(newEvents(game4(), after))).toContain('skip');
      expect(after.currentPlayer).toBe('green'); // aucun coup légal : le tour passe
    }
    const six = ok(roll(game4(), 6));
    expect(six.phase).toBe('choosing-token');
    expect(legalMoves(six).every((m) => m.enters && JSON.stringify(m.to) === '{"track":0}')).toBe(
      true,
    );
    const out = ok(chooseToken(six, 0));
    expect(out.tokens.red?.[0]).toEqual({ track: 0 });
  });

  it('refuse un dé hors de 1–6 et un lancer hors de la phase de lancer', () => {
    expect(roll(game4(), 7)).toEqual({ ok: false, error: 'invalid-die' });
    expect(roll(game4(), 0)).toEqual({ ok: false, error: 'invalid-die' });
    const choosing = ok(roll(game4(), 6));
    expect(roll(choosing, 3)).toEqual({ ok: false, error: 'wrong-phase' });
    expect(chooseToken(game4(), 0)).toEqual({ ok: false, error: 'wrong-phase' });
  });

  it('un 6 accorde un lancer supplémentaire', () => {
    const s = setup({ red: [{ track: 5 }] });
    const after = ok(chooseToken(ok(roll(s, 6)), 0));
    expect(after.currentPlayer).toBe('red');
    expect(after.phase).toBe('rolling');
    expect(after.dice.rollsRemaining).toBe(1);
  });

  it('un lancer qui n’est pas un 6, sans bonus, termine le tour après le coup', () => {
    const s = setup({ red: [{ track: 5 }] });
    const after = ok(chooseToken(ok(roll(s, 4)), 0));
    expect(after.tokens.red?.[0]).toEqual({ track: 9 });
    expect(after.currentPlayer).toBe('green');
  });
});

// --- Trois 6 -------------------------------------------------------------------------------

describe('trois 6 d’affilée', () => {
  it('les deux premiers 6 sont joués ; seul le 3ᵉ est annulé (aucun pion ne bouge)', () => {
    let s = setup({ red: [{ track: 2 }] });
    s = ok(chooseToken(ok(roll(s, 6)), 0)); // 2 → 8
    s = ok(chooseToken(ok(roll(s, 6)), 0)); // 8 → 14
    expect(s.tokens.red?.[0]).toEqual({ track: 14 });
    expect(s.dice.consecutiveSixes).toBe(2);
    const before = s;
    const after = ok(roll(s, 6));
    expect(types(newEvents(before, after))).toEqual(['roll', 'third-six-cancelled', 'turn']);
    expect(after.tokens.red).toEqual(before.tokens.red); // aucun déplacement, aucune sortie
    expect(after.currentPlayer).toBe('green');
    expect(after.dice.consecutiveSixes).toBe(0);
  });

  it('le 3ᵉ six ne fait pas rentrer un pion d’écurie', () => {
    let s = setup({ red: [{ track: 2 }, 'yard'] });
    s = ok(chooseToken(ok(roll(s, 6)), 0));
    s = ok(chooseToken(ok(roll(s, 6)), 0));
    const after = ok(roll(s, 6));
    expect(after.tokens.red?.[1]).toBe('yard');
  });

  it('un lancer bonus qui n’est pas un 6 casse la série', () => {
    // 6 qui prend (2 bonus), puis 4 : la série repart de zéro.
    let s = setup({ red: [{ track: 3 }], green: [{ track: 9 }] });
    s = ok(chooseToken(ok(roll(s, 6)), 0)); // 3 → 9 : prise
    expect(s.dice.rollsRemaining).toBe(2);
    s = ok(chooseToken(ok(roll(s, 4)), 0));
    expect(s.dice.consecutiveSixes).toBe(0);
    expect(s.currentPlayer).toBe('red'); // il reste un lancer bonus
    s = ok(chooseToken(ok(roll(s, 6)), 0));
    s = ok(chooseToken(ok(roll(s, 6)), 0));
    expect(s.dice.consecutiveSixes).toBe(2);
  });
});

// --- Prises ----------------------------------------------------------------------------------

describe('prises', () => {
  it('prise sur case non sûre : le pion adverse retourne à l’écurie, lancer bonus', () => {
    const s = setup({ red: [{ track: 10 }], green: [{ track: 14 }] });
    const after = ok(chooseToken(ok(roll(s, 4)), 0));
    expect(after.tokens.green?.[0]).toBe('yard');
    expect(after.tokens.red?.[0]).toEqual({ track: 14 });
    expect(types(newEvents(s, after))).toEqual(['roll', 'move', 'capture', 'extra-turn']);
    expect(after.currentPlayer).toBe('red');
    expect(after.dice.rollsRemaining).toBe(1);
  });

  it('un 6 qui prend accorde deux lancers supplémentaires', () => {
    const s = setup({ red: [{ track: 10 }], blue: [{ track: 16 }] });
    const after = ok(chooseToken(ok(roll(s, 6)), 0));
    expect(after.dice.rollsRemaining).toBe(2);
    const extra = newEvents(s, after).filter((e) => e.type === 'extra-turn');
    expect(extra.map((e) => (e.type === 'extra-turn' ? e.reason : ''))).toEqual(['six', 'capture']);
  });

  it('plusieurs pions empilés sur une case non sûre : tous rentrent, un seul bonus', () => {
    const s = setup({
      red: [{ track: 20 }],
      green: [{ track: 23 }, { track: 23 }],
      yellow: [{ track: 23 }],
    });
    const after = ok(chooseToken(ok(roll(s, 3)), 0));
    expect(after.tokens.green?.slice(0, 2)).toEqual(['yard', 'yard']);
    expect(after.tokens.yellow?.[0]).toBe('yard');
    expect(after.dice.rollsRemaining).toBe(1);
    const capture = newEvents(s, after).find((e) => e.type === 'capture');
    expect(capture?.type === 'capture' && capture.captured).toHaveLength(3);
  });

  it('pas de prise sur une case sûre (étoile ou départ) : les pions cohabitent', () => {
    const star = setup({ red: [{ track: 5 }], green: [{ track: 8 }] });
    const a = ok(chooseToken(ok(roll(star, 3)), 0));
    expect(a.tokens.green?.[0]).toEqual({ track: 8 });
    expect(a.tokens.red?.[0]).toEqual({ track: 8 });
    expect(a.currentPlayer).toBe('green'); // pas de bonus

    const start = setup({ red: [{ track: 10 }], green: [{ track: 13 }] });
    const b = ok(chooseToken(ok(roll(start, 3)), 0));
    expect(b.tokens.green?.[0]).toEqual({ track: 13 });
  });

  it('l’entrée de couloir (non sûre) peut être prise', () => {
    // Vert attend sur 12, son entrée de couloir ; Rouge arrive de 9 avec un 3.
    const s = setup({ red: [{ track: 9 }], green: [{ track: 12 }] });
    const after = ok(chooseToken(ok(roll(s, 3)), 0));
    expect(after.tokens.green?.[0]).toBe('yard');
  });

  it('un pion dans le couloir ou terminé ne peut pas être pris', () => {
    const s = setup({ red: [{ homeColumn: 2 }, 'finished'], green: [{ track: 47 }] }, 'green');
    const moves = ok(roll(s, 6)); // Vert 47 → 1 : il traverse, ne touche pas au couloir rouge
    expect(legalMoves(moves).every((m) => m.captures.length === 0)).toBe(true);
  });
});

// --- Barrières ------------------------------------------------------------------------------------

describe('pas de barrière', () => {
  it('traverser un empilement adverse (ou de sa couleur) est légal', () => {
    const s = setup({
      red: [{ track: 10 }, { track: 12 }, { track: 12 }],
      green: [{ track: 14 }, { track: 14 }],
    });
    const after = ok(roll(s, 6)); // 10 → 16 en passant par 12 et 14
    expect(
      legalMoves(after).some((m) => m.token === 0 && JSON.stringify(m.to) === '{"track":16}'),
    ).toBe(true);
  });

  it('un empilement sur case non sûre ne protège pas d’une prise', () => {
    const s = setup({ red: [{ track: 30 }], blue: [{ track: 32 }, { track: 32 }] });
    const after = ok(chooseToken(ok(roll(s, 2)), 0));
    expect(after.tokens.blue?.slice(0, 2)).toEqual(['yard', 'yard']);
  });

  it('on ne prend pas en passant, seulement en s’arrêtant sur la case', () => {
    const s = setup({ red: [{ track: 30 }], blue: [{ track: 32 }] });
    const after = ok(chooseToken(ok(roll(s, 4)), 0));
    expect(after.tokens.blue?.[0]).toEqual({ track: 32 });
  });
});

// --- Couloir et arrivée -------------------------------------------------------------------------

describe('compte exact pour le couloir et l’arrivée', () => {
  it('depuis l’entrée, le pas suivant entre au couloir (pas de retour sur le départ)', () => {
    const s = setup({ red: [{ track: 51 }] });
    const after = ok(chooseToken(ok(roll(s, 1)), 0));
    expect(after.tokens.red?.[0]).toEqual({ homeColumn: 0 });
    const move = newEvents(s, after).find((e) => e.type === 'move');
    expect(move?.type === 'move' && move.path).toEqual([{ homeColumn: 0 }]);
  });

  it('arrivée sur compte exact ; un lancer trop grand n’est pas légal pour ce pion', () => {
    const s = setup({ red: [{ homeColumn: 3 }, { track: 20 }] }); // homeColumn 3 = progression 55
    const two = ok(roll(s, 2));
    expect(legalMoves(two).find((m) => m.token === 0)?.to).toBe('finished');
    const three = ok(roll(s, 3));
    expect(legalMoves(three).some((m) => m.token === 0)).toBe(false); // dépasserait
    expect(legalMoves(three).some((m) => m.token === 1)).toBe(true); // légal pour un autre pion
  });

  it('le chemin d’un pion suit l’anneau puis le couloir, case par case', () => {
    const s = setup({ red: [{ track: 49 }] });
    const after = ok(chooseToken(ok(roll(s, 5)), 0));
    const move = newEvents(s, after).find((e) => e.type === 'move');
    expect(move?.type === 'move' && move.path).toEqual([
      { track: 50 },
      { track: 51 },
      { homeColumn: 0 },
      { homeColumn: 1 },
      { homeColumn: 2 },
    ]);
  });
});

// --- Tour passé ------------------------------------------------------------------------------------

describe('aucun coup légal', () => {
  it('tour passé s’il n’y a aucun coup légal et plus de lancer en attente', () => {
    const s = setup({ red: [{ homeColumn: 4 }, 'finished', 'finished'] });
    const after = ok(roll(s, 3)); // couloir : il faut exactement 1 ; les autres sont en écurie
    expect(types(newEvents(s, after))).toEqual(['roll', 'skip', 'turn']);
    expect(after.currentPlayer).toBe('green');
  });

  it('sans coup légal mais avec un lancer bonus en attente, le joueur relance', () => {
    const s = {
      ...setup({ red: [{ homeColumn: 4 }] }),
      dice: { value: null, consecutiveSixes: 0, rollsRemaining: 2 },
    };
    const after = ok(roll(s, 3));
    expect(after.currentPlayer).toBe('red');
    expect(after.phase).toBe('rolling');
  });

  it('un 6 sans coup légal redonne quand même un lancer', () => {
    const s = setup({ red: [{ homeColumn: 4 }, 'finished', 'finished', 'finished'] });
    const after = ok(roll(s, 6));
    expect(after.currentPlayer).toBe('red');
    expect(after.dice.rollsRemaining).toBe(1);
  });
});

// --- Fin -----------------------------------------------------------------------------------------------

describe('fin de partie', () => {
  it('le premier à terminer ses 4 pions gagne ; plus aucune action ensuite', () => {
    const s = setup({ red: ['finished', 'finished', 'finished', { homeColumn: 4 }] });
    const after = ok(chooseToken(ok(roll(s, 1)), 3));
    expect(after.phase).toBe('game-over');
    expect(after.winner).toBe('red');
    expect(after.rank).toEqual(['red']);
    expect(types(newEvents(s, after))).toEqual(['roll', 'move', 'finish', 'game-won']);
    expect(roll(after, 3)).toEqual({ ok: false, error: 'game-over' });
  });

  it('les numéros d’événements sont strictement croissants', () => {
    let s = setup({ red: [{ track: 1 }] });
    for (let i = 0; i < 30; i++) {
      const r = roll(s, (i % 6) + 1);
      if (!r.ok) break;
      s = r.value;
      const moves = legalMoves(s);
      if (moves[0]) s = ok(chooseToken(s, moves[0].token));
    }
    const seqs = s.events.map((e) => e.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(new Set(seqs).size).toBe(seqs.length);
  });
});

describe('classement complet (bonus)', () => {
  const full = (n: 2 | 3 | 4) => createLudoGame({ id: 'f', playerCount: n, fullRanking: true });

  it('sans l’option, la partie s’arrête au premier arrivé (règle du MVP)', () => {
    const s = setup({ red: ['finished', 'finished', 'finished', { homeColumn: 4 }] });
    const after = ok(chooseToken(ok(roll(s, 1)), 3));
    expect(after.phase).toBe('game-over');
    expect(after.rank).toEqual(['red']);
  });

  it('avec l’option, la partie continue en sautant le joueur arrivé', () => {
    const s = setup(
      { red: ['finished', 'finished', 'finished', { homeColumn: 4 }] },
      'red',
      full(4),
    );
    const after = ok(chooseToken(ok(roll(s, 1)), 3));
    expect(after.phase).toBe('rolling');
    expect(after.winner).toBe('red');
    expect(after.rank).toEqual(['red']);
    expect(after.currentPlayer).toBe('green');
    // Le tour suivant de Bleu passe directement à Vert (Rouge est sauté).
    const blue = { ...after, currentPlayer: 'blue' as const };
    const next = ok(roll(blue, 3));
    expect(next.currentPlayer).toBe('green');
  });

  it('quand il ne reste qu’un joueur, il est classé dernier et la partie se termine', () => {
    let s = setup(
      {
        red: ['finished', 'finished', 'finished', 'finished'],
        green: ['finished', 'finished', 'finished', { homeColumn: 4 }],
      },
      'green',
      full(3),
    );
    s = { ...s, rank: ['red'], winner: 'red' };
    const after = ok(chooseToken(ok(roll(s, 1)), 3));
    expect(after.phase).toBe('game-over');
    expect(after.rank).toEqual(['red', 'green', 'yellow']);
    expect(after.winner).toBe('red');
    expect(types(newEvents(s, after))).toEqual([
      'roll',
      'move',
      'finish',
      'player-finished',
      'player-finished',
    ]);
  });
});
