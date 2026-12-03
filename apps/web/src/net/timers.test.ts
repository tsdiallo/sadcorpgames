import { describe, expect, it } from 'vitest';
import { formatClock } from './timers';

describe('affichage de la pendule', () => {
  it('minutes et secondes, dixièmes sous 10 s', () => {
    expect(formatClock(600_000, '10+0')).toBe('10:00');
    expect(formatClock(179_001, '3+2')).toBe('3:00');
    expect(formatClock(61_000, '3+2')).toBe('1:01');
    expect(formatClock(7_450, '3+2')).toBe('0:07.4');
    expect(formatClock(-5, '10+0')).toBe('0:00.0');
  });

  it('correspondance : heures et minutes', () => {
    expect(formatClock(24 * 3_600_000, 'corr-24h')).toBe('24 h 00');
    expect(formatClock(23 * 3_600_000 + 10 * 60_000, 'corr-24h')).toBe('23 h 10');
    expect(formatClock(42 * 60_000, 'corr-24h')).toBe('42 min');
  });
});
