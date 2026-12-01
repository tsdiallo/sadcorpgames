import { describe, expect, it } from 'vitest';
import { secureDie } from './ludo-store';

describe('dé (crypto.getRandomValues, sans biais modulo)', () => {
  it('ne donne que des valeurs de 1 à 6', () => {
    for (let i = 0; i < 5000; i++) {
      const v = secureDie();
      expect(Number.isInteger(v) && v >= 1 && v <= 6).toBe(true);
    }
  });

  it('est uniforme : test du χ² sur 60 000 lancers', () => {
    const n = 60000;
    const counts = [0, 0, 0, 0, 0, 0];
    for (let i = 0; i < n; i++) counts[secureDie() - 1]! += 1;
    const expected = n / 6;
    const chi2 = counts.reduce((s, c) => s + (c - expected) ** 2 / expected, 0);
    // 5 degrés de liberté : 20,5 correspond à p ≈ 0,001 (échec attendu une fois sur mille).
    expect(chi2).toBeLessThan(20.5);
  });
});
