import { describe, expect, it } from 'vitest';
import { RETRY_WINDOW_MS, retryDelay } from './client';

describe('reconnexion automatique', () => {
  it('délais croissants plafonnés à 15 s, avec ±30 % d’écart', () => {
    expect(retryDelay(0, () => 0.5)).toBe(500);
    expect(retryDelay(3, () => 0.5)).toBe(4000);
    expect(retryDelay(20, () => 0.5)).toBe(15000);
    expect(retryDelay(20, () => 0)).toBe(10500);
    expect(retryDelay(20, () => 0.999)).toBeLessThanOrEqual(19500);
  });

  it('on insiste environ 3 minutes (le temps d’un redémarrage du serveur)', () => {
    let total = 0;
    let n = 0;
    while (total + retryDelay(n, () => 0.5) <= RETRY_WINDOW_MS) total += retryDelay(n++, () => 0.5);
    expect(total).toBeGreaterThan(150_000);
    expect(n).toBeGreaterThan(10);
  });
});
