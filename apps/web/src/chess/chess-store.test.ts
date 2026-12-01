import { describe, expect, it } from 'vitest';
import { createGame } from '@jeux/chess-core';
import { chessReducer, type ChessUiState } from './chess-store';

const initial = (): ChessUiState => ({
  game: createGame({
    id: 'ai',
    mode: 'ai',
    players: [
      { color: 'w', type: 'ai', displayName: 'Ordinateur', aiLevel: 'expert' },
      { color: 'b', type: 'human', displayName: 'Toi' },
    ],
    engine: { level: 'expert', movetimeMs: 1500, depth: null },
  }),
  lastError: null,
});

describe('reducer échecs — moteur', () => {
  it('engine-move applique le coup validé et remet le moteur au repos', () => {
    const thinking = chessReducer(initial(), { type: 'engine-status', status: 'thinking' });
    expect(thinking.game.engine?.status).toBe('thinking');
    const after = chessReducer(thinking, { type: 'engine-move', move: { from: 'e2', to: 'e4' } });
    expect(after.game.moves).toHaveLength(1);
    expect(after.game.engine?.status).toBe('idle');
  });

  it('un coup moteur illégal est rejeté par chess-core', () => {
    const after = chessReducer(initial(), { type: 'engine-move', move: { from: 'e2', to: 'e5' } });
    expect(after.game.moves).toHaveLength(0);
    expect(after.lastError).toBe('illegal-move');
    expect(after.game.engine?.status).toBe('idle');
  });

  it('undo annule le nombre de demi-coups demandé', () => {
    let s = initial();
    s = chessReducer(s, { type: 'engine-move', move: { from: 'e2', to: 'e4' } });
    s = chessReducer(s, { type: 'move', move: { from: 'e7', to: 'e5' } });
    s = chessReducer(s, { type: 'engine-move', move: { from: 'g1', to: 'f3' } });
    expect(chessReducer(s, { type: 'undo', plies: 2 }).game.moves).toHaveLength(1);
  });
});
