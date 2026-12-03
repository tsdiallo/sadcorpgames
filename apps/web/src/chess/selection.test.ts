import { describe, expect, it } from 'vitest';
import {
  TEST_POSITIONS,
  applyMove,
  createGame,
  resign,
  type ChessGameState,
} from '@jeux/chess-core';
import { handleSquareClick } from './selection';
import { describeResult, sanToFrench } from './notation';

const start = (fen?: string): ChessGameState =>
  createGame(
    fen ? { id: 't', mode: 'local-hotseat', initialFen: fen } : { id: 't', mode: 'local-hotseat' },
  );

describe('sélection au clic', () => {
  it('sélectionne une pièce du camp au trait et liste ses cases', () => {
    const out = handleSquareClick(start(), null, 'g1');
    expect(out.kind).toBe('select');
    if (out.kind === 'select') {
      expect(out.targets.map((t) => t.square).sort()).toEqual(['f3', 'h3']);
      expect(out.targets.every((t) => !t.capture)).toBe(true);
    }
  });

  it('ignore une pièce adverse sans sélection', () => {
    expect(handleSquareClick(start(), null, 'e7')).toEqual({ kind: 'ignore' });
  });

  it('second clic sur une case légale : coup', () => {
    expect(handleSquareClick(start(), 'e2', 'e4')).toEqual({
      kind: 'move',
      move: { from: 'e2', to: 'e4' },
    });
  });

  it('clic sur une autre de ses pièces : change la sélection', () => {
    expect(handleSquareClick(start(), 'e2', 'd2').kind).toBe('select');
  });

  it('clic sur une case illégale ou hors plateau : annule', () => {
    expect(handleSquareClick(start(), 'e2', 'e5')).toEqual({ kind: 'clear' });
    expect(handleSquareClick(start(), 'e2', null)).toEqual({ kind: 'clear' });
    expect(handleSquareClick(start(), 'e2', 'e2')).toEqual({ kind: 'clear' });
  });

  it('demande la promotion au lieu de jouer directement', () => {
    expect(handleSquareClick(start(TEST_POSITIONS.promotion.fen), 'c7', 'c8')).toEqual({
      kind: 'promotion',
      from: 'c7',
      to: 'c8',
    });
  });

  it('marque la prise en passant comme une prise', () => {
    let g = start();
    for (const [from, to] of [
      ['e2', 'e4'],
      ['a7', 'a6'],
      ['e4', 'e5'],
      ['d7', 'd5'],
    ] as const) {
      const r = applyMove(g, { from, to });
      if (!r.ok) throw new Error(r.error);
      g = r.value.state;
    }
    const out = handleSquareClick(g, null, 'e5');
    expect(out.kind === 'select' && out.targets.find((t) => t.square === 'd6')?.capture).toBe(true);
  });

  it('partie terminée : plus aucune sélection', () => {
    expect(handleSquareClick(resign(start(), 'w'), null, 'e2')).toEqual({ kind: 'ignore' });
  });
});

describe('notation française', () => {
  it('traduit les initiales des pièces, garde les roques', () => {
    expect(sanToFrench('Nf3')).toBe('Cf3');
    expect(sanToFrench('Qxf7#')).toBe('Dxf7#');
    expect(sanToFrench('exd8=Q+')).toBe('exd8=D+');
    expect(sanToFrench('O-O-O')).toBe('O-O-O');
    expect(sanToFrench('Kxe1')).toBe('Rxe1');
  });

  it('décrit chaque fin de partie', () => {
    expect(describeResult('checkmate', 'w').detail).toBe('Les Blancs gagnent.');
    expect(describeResult('resigned', 'b').detail).toContain('Les Blancs abandonnent');
    // Coupure : jamais présentée comme un abandon.
    const absent = describeResult('resigned', 'b', 'opponent-absent');
    expect(absent.title).toBe('Victoire par absence');
    expect(absent.detail).not.toContain('abandon');
    expect(describeResult('stalemate', null).title).toBe('Pat');
  });
});
