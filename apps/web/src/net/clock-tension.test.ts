import { describe, expect, it } from 'vitest';
import { clockCritical } from './timers';

describe('tension de la pendule (Lot 4)', () => {
  const clock = (w: number, b: number, mode: 'blitz-5' | 'corr-24h' | 'none' = 'blitz-5') => ({
    mode: mode as never,
    remaining: { w, b },
    at: 0,
  });

  it('critique quand le camp au trait passe sous 20 s', () => {
    expect(clockCritical(clock(19_000, 300_000), 'w', 0)).toBe(true);
    expect(clockCritical(clock(25_000, 300_000), 'w', 6_000)).toBe(true);
    expect(clockCritical(clock(25_000, 300_000), 'w', 1_000)).toBe(false);
  });

  it('seul le camp au trait compte ; pendule arrêtée, sans pendule ou par correspondance : calme', () => {
    expect(clockCritical(clock(300_000, 5_000), 'w', 0)).toBe(false);
    expect(clockCritical(clock(5_000, 5_000), null, 0)).toBe(false);
    expect(clockCritical(clock(5_000, 5_000, 'none'), 'w', 0)).toBe(false);
    expect(clockCritical(clock(5_000, 5_000, 'corr-24h'), 'w', 0)).toBe(false);
    expect(clockCritical(null, 'w', 0)).toBe(false);
  });
});
