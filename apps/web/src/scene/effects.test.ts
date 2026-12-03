import { describe, expect, it } from 'vitest';
import { FX_MAX_MS, MAX_SYSTEMS, MOBILE_MAX_PARTICLES, particleBudget } from './effects';

/** Garde-fous de performance des effets cosmétiques (G7). */
describe('effets cosmétiques : niveau de détail et plafonds', () => {
  const legendary = { color: '#fff', count: 180, size: 0.1, spread: 1, durationMs: 650 };

  it('bureau : toutes les particules', () => {
    expect(particleBudget(legendary, false)).toBe(180);
  });

  it('mobile : 40 % et jamais plus que le plafond mobile', () => {
    expect(particleBudget(legendary, true)).toBe(MOBILE_MAX_PARTICLES);
    expect(particleBudget({ ...legendary, count: 50 }, true)).toBe(20);
    expect(particleBudget({ ...legendary, count: 1 }, true)).toBe(1);
  });

  it('plafonds : durée ≤ 700 ms (animation la plus longue de la v2), deux effets à la fois', () => {
    expect(FX_MAX_MS).toBeLessThanOrEqual(700);
    expect(MAX_SYSTEMS).toBe(2);
  });
});
