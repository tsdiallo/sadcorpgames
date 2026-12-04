import { describe, expect, it } from 'vitest';
import { START_SQUARE, type LudoMove } from '@jeux/ludo-core';
import { describeMove, shortMove, stepsGained, stepsLeft } from './move-label';

const move = (over: Partial<LudoMove>): LudoMove =>
  ({ token: 0, from: 'yard', to: 'yard', enters: false, captures: [], ...over }) as LudoMove;

describe('libellés des pions jouables', () => {
  it('sortie d’écurie', () => {
    const m = move({ enters: true, from: 'yard', to: { track: START_SQUARE.red } });
    expect(shortMove('red', m)).toBe('R1 sort');
    expect(describeMove('red', m)).toBe('Pion R1 : sort de l’écurie.');
  });

  it('avance de 4 depuis le départ : +4 et la distance de la maison, pas de numéro de case', () => {
    const start = START_SQUARE.red;
    const m = move({ token: 1, from: { track: start }, to: { track: start + 4 } });
    expect(stepsGained('red', m)).toBe(4);
    expect(stepsLeft('red', m)).toBe(52);
    expect(shortMove('red', m)).toBe('R2 +4 · à 52 cases de la maison');
    expect(shortMove('red', m)).not.toMatch(/case \d+$/);
  });

  it('dans le couloir : distance au singulier, et arrivée', () => {
    const near = move({ from: { homeColumn: 2 }, to: { homeColumn: 4 } });
    expect(shortMove('red', near)).toBe('R1 +2 · à 1 case de la maison');
    const home = move({ from: { homeColumn: 2 }, to: 'finished' });
    expect(shortMove('red', home)).toBe('R1 +3 · arrive !');
  });

  it('prise signalée', () => {
    const start = START_SQUARE.green;
    const m = move({
      from: { track: start },
      to: { track: (start + 3) % 52 },
      captures: [{ color: 'red', token: 0 }] as LudoMove['captures'],
    });
    expect(shortMove('green', m)).toBe('V1 +3 · à 53 cases de la maison · prise');
    expect(describeMove('green', m)).toContain('prend un pion adverse');
  });
});
