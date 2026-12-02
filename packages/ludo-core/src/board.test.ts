import { describe, expect, it } from 'vitest';
import {
  COLORS,
  HOME_ENTRY,
  SAFE_SQUARES,
  STAR_SQUARES,
  START_SQUARE,
  STEPS_TO_ENTRY,
  TRACK_LENGTH,
  isSafeSquare,
  positionAt,
  progressOf,
} from './board.js';

describe('index figés du plateau', () => {
  it('cases de départ 0 / 13 / 26 / 39 (Rouge, Vert, Jaune, Bleu, sens horaire)', () => {
    expect(COLORS).toEqual(['red', 'green', 'yellow', 'blue']);
    expect(START_SQUARE).toEqual({ red: 0, green: 13, yellow: 26, blue: 39 });
  });

  it('étoiles = départ + 8 : 8 / 21 / 34 / 47', () => {
    expect(STAR_SQUARES).toEqual([8, 21, 34, 47]);
    for (const c of COLORS) expect(STAR_SQUARES).toContain(START_SQUARE[c] + 8);
  });

  it('entrées de couloir 50 / 11 / 24 / 37 = deux cases avant le départ (géométrie classique)', () => {
    expect(HOME_ENTRY).toEqual({ red: 50, green: 11, yellow: 24, blue: 37 });
    for (const c of COLORS) {
      expect(HOME_ENTRY[c]).toBe((START_SQUARE[c] - 2 + TRACK_LENGTH) % TRACK_LENGTH);
    }
  });

  it('cases sûres = ces huit index seulement', () => {
    expect([...SAFE_SQUARES].sort((a, b) => a - b)).toEqual([0, 8, 13, 21, 26, 34, 39, 47]);
    const safe = Array.from({ length: TRACK_LENGTH }, (_, i) => i).filter(isSafeSquare);
    expect(safe).toEqual([0, 8, 13, 21, 26, 34, 39, 47]);
  });

  it('les trois familles n’ont aucun index commun ; les entrées ne sont pas sûres', () => {
    const starts = Object.values(START_SQUARE);
    const entries = Object.values(HOME_ENTRY);
    const all = [...starts, ...STAR_SQUARES, ...entries];
    expect(new Set(all).size).toBe(all.length);
    for (const e of entries) expect(isSafeSquare(e)).toBe(false);
  });

  it.each(COLORS)('%s : 50 pas horaires du départ à sa propre entrée, puis le couloir', (c) => {
    let track = START_SQUARE[c];
    for (let step = 0; step < 50; step++) track = (track + 1) % TRACK_LENGTH;
    expect(track).toBe(HOME_ENTRY[c]);
    expect(STEPS_TO_ENTRY).toBe(50);
    expect(positionAt(c, 50)).toEqual({ track: HOME_ENTRY[c] });
    expect(positionAt(c, 51)).toEqual({ homeColumn: 0 }); // le pas suivant entre au couloir
    expect(positionAt(c, 55)).toEqual({ homeColumn: 4 });
    expect(positionAt(c, 56)).toBe('finished');
  });

  it('Vert : 13 → … → 51 → 0 → … → 11 (50 pas), puis couloir', () => {
    const path = Array.from({ length: 51 }, (_, p) => positionAt('green', p));
    expect(path[0]).toEqual({ track: 13 });
    expect(path[38]).toEqual({ track: 51 });
    expect(path[39]).toEqual({ track: 0 });
    expect(path[50]).toEqual({ track: 11 });
    expect(positionAt('green', 51)).toEqual({ homeColumn: 0 });
  });

  it('progression et position sont réciproques', () => {
    for (const c of COLORS) {
      for (let p = 0; p <= 56; p++) expect(progressOf(c, positionAt(c, p))).toBe(p);
    }
    expect(progressOf('red', 'yard')).toBe(-1);
  });
});
