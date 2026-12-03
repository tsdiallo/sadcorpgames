import { describe, expect, it } from 'vitest';
import { formatDuration, rematchLabel, summaryLine, type Series } from './endgame';

const series = (over: Partial<Series> = {}): Series => ({
  round: 1,
  startedAt: 0,
  endedAt: 520_000,
  votes: [],
  belle: false,
  moves: 45,
  ...over,
});

describe('fin de partie en ligne', () => {
  it('durée lisible', () => {
    expect(formatDuration(45_000)).toBe('45 s');
    expect(formatDuration(252_000)).toBe('4 min 12 s');
    expect(formatDuration(240_000)).toBe('4 min');
    expect(formatDuration(3_900_000)).toBe('1 h 05');
  });

  it('résumé : coups et durée', () => {
    expect(summaryLine('chess', series())).toBe('23 coups · 8 min 40 s');
    expect(summaryLine('chess', series({ moves: 1 }))).toBe('1 coup · 8 min 40 s');
    expect(summaryLine('ludo', series({ moves: 31 }))).toBe('31 lancers de dé · 8 min 40 s');
  });

  it('bouton : revanche, la belle, ou demande déjà envoyée', () => {
    expect(rematchLabel(series(), 'w')).toBe('Revanche');
    expect(rematchLabel(series({ round: 2, belle: true }), 'w')).toBe('Jouer la belle');
    expect(rematchLabel(series({ votes: ['w'] }), 'w')).toBe('Annuler ma demande');
  });
});
