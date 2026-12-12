import { describe, expect, it } from 'vitest';
import { loadResults, matches, standings } from './tournament';

describe('tournoi local', () => {
  it('fait jouer trois duels distincts à chacun', () => {
    expect(new Set(matches.map((pair) => [...pair].sort().join())).size).toBe(6);
    const rows = standings(matches.map(() => 'draw'));
    expect(rows.every((r) => r.played === 3 && r.points === 1.5)).toBe(true);
  });

  it('ignore les nulles au Ludo et les entrées invalides', () => {
    const scores = loadResults(['second', 'draw', {}, 'first'], false);
    expect(scores).toEqual(['second', '', '', 'first', '', '']);
    expect(standings(scores)[0]).toEqual({ seat: 2, played: 2, points: 2 });
    expect(loadResults(null, true)).toEqual(Array(6).fill(''));
  });
});
