import { describe, expect, it } from 'vitest';
import { countAt } from './count-up';

describe('compteur animé', () => {
  it('part de la valeur de départ et arrive exactement à la valeur finale', () => {
    expect(countAt(120, 170, 0)).toBe(120);
    expect(countAt(120, 170, 1)).toBe(170);
    expect(countAt(120, 170, 2)).toBe(170);
  });
  it('avance vite puis ralentit, sans dépasser', () => {
    const mid = countAt(0, 100, 0.5);
    expect(mid).toBeGreaterThan(50);
    expect(mid).toBeLessThanOrEqual(100);
  });
});
