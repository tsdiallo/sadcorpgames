import { describe, expect, it } from 'vitest';
import type { Square } from '@jeux/chess-core';
import { pickSquare } from './pick';

/** Cases utiles d'une position de départ côté Blancs : leurs pièces (rangées 1 et 2). */
const whitePieces = (sq: Square): boolean => sq[1] === '1' || sq[1] === '2';

describe('pickSquare (zone de clic = la case)', () => {
  it('tap sur le pion e2 derrière le roi e1 : le pion, pas le roi', () => {
    expect(pickSquare(['e1', 'e2'], 'e2', whitePieces)).toBe('e2');
  });

  it('case masquée par une pièce haute : la case visée gagne, même sans toucher sa pièce', () => {
    // Le rayon ne traverse que le roi e1, mais le doigt est sur la case e2 (pion jouable).
    expect(pickSquare(['e1'], 'e2', whitePieces)).toBe('e2');
    // Idem pour une case d'arrivée vide masquée par la dame d1.
    expect(pickSquare(['d1'], 'd3', (sq) => sq === 'd3' || whitePieces(sq))).toBe('d3');
  });

  it('tête d’une pièce qui dépasse sur une case sans intérêt : la pièce', () => {
    expect(pickSquare(['g1'], 'g3', whitePieces)).toBe('g1');
  });

  it('aucune pièce touchée : la case du plateau', () => {
    expect(pickSquare([], 'e4', whitePieces)).toBe('e4');
  });

  it('hors du plateau et sans pièce : rien', () => {
    expect(pickSquare([], null, whitePieces)).toBeNull();
  });

  it('hors du plateau sur la tête d’une pièce : la pièce', () => {
    expect(pickSquare(['a1'], null, whitePieces)).toBe('a1');
  });

  it('sans critère d’utilité : la case sous le doigt', () => {
    expect(pickSquare(['d1', 'd2'], 'c3')).toBe('c3');
  });
});
