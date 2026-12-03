import { describe, expect, it } from 'vitest';
import { pickSquare } from './pick';

describe('pickSquare', () => {
  it('tap sur le pion e2 derrière le roi e1 : le pion, pas le roi', () => {
    expect(pickSquare(['e1', 'e2'], 'e2')).toBe('e2');
  });

  it('pièce seule sous le doigt : sa case logique', () => {
    expect(pickSquare(['g1'], 'g2')).toBe('g1');
  });

  it('aucune pièce touchée : la case du plateau', () => {
    expect(pickSquare([], 'e4')).toBe('e4');
  });

  it('hors du plateau et sans pièce : rien', () => {
    expect(pickSquare([], null)).toBeNull();
  });

  it('plusieurs pièces sans correspondance au sol : la plus proche', () => {
    expect(pickSquare(['d1', 'd2'], 'c3')).toBe('d1');
  });
});
