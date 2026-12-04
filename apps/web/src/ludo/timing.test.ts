import {
  createLudoGame,
  legalMoves,
  restoreLudoGame,
  roll,
  type LudoEvent,
  type LudoGameState,
  type LudoMove,
  type TokenPosition,
} from '@jeux/ludo-core';
import { describe, expect, it } from 'vitest';
import {
  aiTurnBudget,
  autoMoveToken,
  dieButtonColor,
  enterMs,
  FAST_MOVE_CAP_MS,
  FAST_TIMINGS,
  NORMAL_TIMINGS,
  ludoTimings,
  walkMs,
} from './timing';

const path = (n: number, from = 0): TokenPosition[] =>
  Array.from({ length: n }, (_, i) => ({ track: from + i + 1 }));

/** Tour de l'ordinateur : 6 (sortie), 6 (avance de 6), avance de 6 avec prise. */
const sixSixCapture: LudoEvent[] = [
  { seq: 1, type: 'roll', color: 'green', value: 6 },
  { seq: 2, type: 'enter', color: 'green', token: 0, to: { track: 13 } },
  { seq: 3, type: 'extra-turn', color: 'green', reason: 'six' },
  { seq: 4, type: 'roll', color: 'green', value: 6 },
  {
    seq: 5,
    type: 'move',
    color: 'green',
    token: 0,
    from: { track: 13 },
    to: { track: 19 },
    path: path(6, 13),
  },
  { seq: 6, type: 'extra-turn', color: 'green', reason: 'six' },
  { seq: 7, type: 'roll', color: 'green', value: 6 },
  {
    seq: 8,
    type: 'move',
    color: 'green',
    token: 0,
    from: { track: 19 },
    to: { track: 25 },
    path: path(6, 19),
  },
  {
    seq: 9,
    type: 'capture',
    color: 'green',
    token: 0,
    at: 25,
    captured: [{ color: 'red', token: 1 }],
  },
];

describe('rythme du Ludo', () => {
  it('un tour d’IA rapide prend moins de 2 s, même avec 6 + 6 + prise', () => {
    expect(aiTurnBudget(sixSixCapture, true)).toBeLessThan(2000);
  });

  it('le rythme normal est inchangé et plus lent', () => {
    expect(aiTurnBudget(sixSixCapture, false)).toBeGreaterThan(aiTurnBudget(sixSixCapture, true));
    expect(NORMAL_TIMINGS.dieRollMs).toBe(1050);
    expect(NORMAL_TIMINGS.stepMs).toBe(190);
    for (const k of Object.keys(FAST_TIMINGS) as (keyof typeof FAST_TIMINGS)[]) {
      expect(FAST_TIMINGS[k]).toBeLessThan(NORMAL_TIMINGS[k]);
    }
  });

  it('le dé flotte près de l’écurie du joueur qui peut lancer, sinon nulle part', () => {
    expect(dieButtonColor({ phase: 'rolling', currentPlayer: 'yellow' }, true)).toBe('yellow');
    expect(dieButtonColor({ phase: 'rolling', currentPlayer: 'yellow' }, false)).toBeNull();
    expect(dieButtonColor({ phase: 'choosing-token', currentPlayer: 'yellow' }, true)).toBeNull();
    expect(dieButtonColor({ phase: 'game-over', currentPlayer: 'red' }, true)).toBeNull();
  });
});

describe('ludoTimings', () => {
  it('en ligne, le dé partagé garde sa durée normale même en « Animations rapides »', () => {
    const t = ludoTimings(true, true);
    expect(t.dieRollMs).toBe(NORMAL_TIMINGS.dieRollMs);
    expect(t.stepMs).toBe(FAST_TIMINGS.stepMs);
    expect(ludoTimings(true)).toBe(FAST_TIMINGS);
    expect(ludoTimings(false, true)).toBe(NORMAL_TIMINGS);
  });
});

describe('durée d’un déplacement', () => {
  it('plafonnée à 1 s quelle que soit la longueur du trajet', () => {
    const t = ludoTimings(false);
    expect(walkMs(1, t)).toBe(NORMAL_TIMINGS.stepMs);
    expect(walkMs(6, t)).toBeLessThanOrEqual(1000);
    expect(walkMs(12, t)).toBe(1000); // 6 + 6 : toujours 1 s
    expect(walkMs(57, t)).toBe(1000);
    expect(enterMs(t)).toBeLessThanOrEqual(1000);
  });

  it('« Déplacements rapides » : 0,4 s au plus, sans toucher au dé ni à l’ordinateur', () => {
    const t = ludoTimings(false, false, true);
    expect(FAST_MOVE_CAP_MS).toBe(400);
    expect(walkMs(6, t)).toBe(400);
    expect(walkMs(1, t)).toBe(NORMAL_TIMINGS.stepMs);
    expect(enterMs(t)).toBeLessThanOrEqual(400);
    expect(t.dieRollMs).toBe(NORMAL_TIMINGS.dieRollMs);
    expect(t.aiChooseDelay).toBe(NORMAL_TIMINGS.aiChooseDelay);
    // Déjà plus court avec « Animations rapides » : rien ne s'allonge.
    expect(ludoTimings(true, false, true)).toBe(FAST_TIMINGS);
    expect(walkMs(6, FAST_TIMINGS)).toBeLessThanOrEqual(FAST_MOVE_CAP_MS);
  });

  it('les pires tours de l’IA restent bornés par le plafond', () => {
    const long: LudoEvent[] = [
      { seq: 1, type: 'roll', color: 'green', value: 6 },
      {
        seq: 2,
        type: 'move',
        color: 'green',
        token: 0,
        from: { track: 13 },
        to: { track: 19 },
        path: path(40, 13),
      },
    ];
    const t = NORMAL_TIMINGS;
    expect(aiTurnBudget(long, false)).toBe(t.aiRollDelay + t.dieRollMs + t.aiChooseDelay + 1000);
  });
});

/** Partie à 2 où Rouge a obtenu `value` (pions de Rouge placés comme demandé). */
function afterRoll(value: number, red: TokenPosition[]): LudoGameState {
  const base = createLudoGame({ id: 't', playerCount: 2 });
  const game = restoreLudoGame(
    JSON.parse(JSON.stringify({ ...base, tokens: { ...base.tokens, red } })),
  );
  if (!game) throw new Error('état invalide');
  const r = roll(game, value);
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

describe('coup unique joué tout seul', () => {
  it('un seul pion jouable : il part', () => {
    const g = afterRoll(3, [{ track: 5 }, 'yard', 'yard', 'yard']);
    expect(legalMoves(g)).toHaveLength(1);
    expect(autoMoveToken(legalMoves(g))).toBe(0);
  });

  it('un 6 avec tous les pions à l’écurie : les sorties reviennent au même, un pion sort', () => {
    const g = afterRoll(6, ['yard', 'yard', 'yard', 'yard']);
    expect(legalMoves(g)).toHaveLength(4);
    expect(autoMoveToken(legalMoves(g))).toBe(0);
  });

  it('une pile sur la même case qui avance : un seul coup réel', () => {
    const g = afterRoll(2, [{ track: 5 }, { track: 5 }, 'yard', 'finished']);
    expect(autoMoveToken(legalMoves(g))).toBe(0);
  });

  it('un vrai choix : rien ne part tout seul', () => {
    expect(autoMoveToken(legalMoves(afterRoll(6, [{ track: 5 }, 'yard', 'yard', 'yard'])))).toBe(
      null,
    );
    expect(
      autoMoveToken(legalMoves(afterRoll(2, [{ track: 5 }, { track: 9 }, 'yard', 'yard']))),
    ).toBe(null);
    expect(autoMoveToken([])).toBeNull();
  });

  it('même départ, arrivées différentes : pas équivalents', () => {
    const a: LudoMove = {
      token: 0,
      from: { track: 3 },
      to: { track: 5 },
      enters: false,
      captures: [],
    };
    const b: LudoMove = { ...a, token: 1, to: { homeColumn: 1 } };
    expect(autoMoveToken([a, b])).toBeNull();
    expect(autoMoveToken([a, { ...a, token: 2 }])).toBe(0);
  });
});
