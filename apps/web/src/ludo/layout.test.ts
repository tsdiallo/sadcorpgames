import { describe, expect, it } from 'vitest';
import { COLORS, HOME_ENTRY, START_SQUARE, STAR_SQUARES } from '@jeux/ludo-core';
import { HOME_COLUMN_CELLS, TRACK_CELLS, YARD_ORIGIN } from './layout';

const key = (c: readonly [number, number]) => `${c[0]},${c[1]}`;
/** Cases voisines : côte à côte, ou en diagonale (les 4 angles intérieurs de la croix). */
const adjacent = (a: readonly [number, number], b: readonly [number, number]) =>
  Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])) === 1;

describe('géométrie du plateau', () => {
  it('52 cases distinctes, chacune voisine de la suivante (boucle fermée, angles en diagonale)', () => {
    expect(TRACK_CELLS).toHaveLength(52);
    expect(new Set(TRACK_CELLS.map(key)).size).toBe(52);
    TRACK_CELLS.forEach((c, i) => {
      expect(adjacent(c, TRACK_CELLS[(i + 1) % 52] as [number, number])).toBe(true);
    });
    const diagonals = TRACK_CELLS.filter((c, i) => {
      const n = TRACK_CELLS[(i + 1) % 52] as [number, number];
      return c[0] !== n[0] && c[1] !== n[1];
    });
    expect(diagonals).toHaveLength(4);
  });

  it('le parcours tourne dans le sens horaire à l’écran (aire signée positive, y vers le bas)', () => {
    let area = 0;
    TRACK_CELLS.forEach((c, i) => {
      const n = TRACK_CELLS[(i + 1) % 52] as [number, number];
      area += c[0] * n[1] - n[0] * c[1];
    });
    // Avec y vers le bas, une aire positive correspond au sens horaire à l'écran.
    expect(area).toBeGreaterThan(0);
  });

  it.each(COLORS)('%s : le départ touche son écurie, l’entrée mène au couloir', (c) => {
    const start = TRACK_CELLS[START_SQUARE[c]] as [number, number];
    const [ox, oy] = YARD_ORIGIN[c];
    const touchesYard =
      start[0] >= ox - 1 && start[0] <= ox + 6 && start[1] >= oy - 1 && start[1] <= oy + 6;
    expect(touchesYard).toBe(true);
    const entry = TRACK_CELLS[HOME_ENTRY[c]] as [number, number];
    expect(adjacent(entry, HOME_COLUMN_CELLS[c][0] as [number, number])).toBe(true);
    expect(HOME_COLUMN_CELLS[c]).toHaveLength(5);
    // Le couloir se termine au bord de la zone centrale 3 × 3.
    const last = HOME_COLUMN_CELLS[c][4] as [number, number];
    expect([5, 9].includes(last[0]) || [5, 9].includes(last[1])).toBe(true);
  });

  it('géométrie classique : départs une case en retrait du bout de bras', () => {
    expect(TRACK_CELLS[START_SQUARE.red]).toEqual([1, 6]);
    expect(TRACK_CELLS[START_SQUARE.green]).toEqual([8, 1]);
    expect(TRACK_CELLS[START_SQUARE.yellow]).toEqual([13, 8]);
    expect(TRACK_CELLS[START_SQUARE.blue]).toEqual([6, 13]);
    expect(TRACK_CELLS[STAR_SQUARES[0] as number]).toEqual([6, 2]);
  });

  it('les étoiles sont sur les bras, jamais au centre ni dans un couloir', () => {
    const home = new Set(COLORS.flatMap((c) => HOME_COLUMN_CELLS[c].map(key)));
    for (const s of STAR_SQUARES) {
      expect(home.has(key(TRACK_CELLS[s] as [number, number]))).toBe(false);
    }
  });
});
