import { describe, expect, it } from 'vitest';
import { standings } from './rankings.js';

const win = { id: 'a', outcome: 'win' } as const;
const loss = { id: 'b', outcome: 'loss' } as const;

describe('classements privés', () => {
  it('applique Elo dans l’ordre et conserve la somme après une nulle', () => {
    const table = standings('chess', [
      [win, loss],
      [
        { id: 'a', outcome: 'draw' },
        { id: 'b', outcome: 'draw' },
      ],
    ]);
    expect(table.get('a')).toEqual({ score: 1215, games: 2, rank: 1, total: 2 });
    expect(table.get('b')).toEqual({ score: 1185, games: 2, rank: 2, total: 2 });
  });

  it('classe les ex æquo du Ludo au même rang et ignore les parties incohérentes', () => {
    const table = standings('ludo', [
      [win, loss, { ...loss, id: 'c' }],
      [win, { ...loss, id: 'a' }],
      [loss],
      [win, { ...win, id: 'd' }],
    ]);
    expect(table.get('a')).toEqual({ score: 1, games: 1, rank: 1, total: 3 });
    expect(table.get('b')?.rank).toEqual(2);
    expect(table.get('c')?.rank).toEqual(2);
  });
});
