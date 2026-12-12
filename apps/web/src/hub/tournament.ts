// Trois rondes, chaque paire se rencontre une fois. Le premier siège alterne.
export const matches = [[1, 2], [3, 4], [4, 1], [2, 3], [1, 3], [2, 4]] as const;
export type Score = '' | 'first' | 'second' | 'draw';

export function loadResults(raw: unknown, chess: boolean): Score[] {
  return matches.map((_, i) => {
    const value: unknown = Array.isArray(raw) ? raw[i] : null;
    return value === 'first' || value === 'second' || (chess && value === 'draw') ? value : '';
  });
}

export function standings(scores: readonly Score[]) {
  const rows = [1, 2, 3, 4].map((seat) => ({ seat, played: 0, points: 0 }));
  matches.forEach(([a, b], i) => {
    const score = scores[i];
    if (!score) return;
    const first = rows[a - 1]!;
    const second = rows[b - 1]!;
    first.played++;
    second.played++;
    first.points += score === 'first' ? 1 : score === 'draw' ? 0.5 : 0;
    second.points += score === 'second' ? 1 : score === 'draw' ? 0.5 : 0;
  });
  return rows.sort((a, b) => b.points - a.points || a.seat - b.seat);
}
