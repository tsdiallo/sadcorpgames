import type { LudoEvent, TokenPosition } from '@jeux/ludo-core';
import { describe, expect, it } from 'vitest';
import { aiTurnBudget, dieButtonColor, FAST_TIMINGS, NORMAL_TIMINGS, ludoTimings } from './timing';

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
