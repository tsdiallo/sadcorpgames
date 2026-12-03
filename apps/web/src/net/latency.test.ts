import { beforeEach, describe, expect, it } from 'vitest';
import { clearLatency, latencySummary, percentile, recordLatency } from './latency';

beforeEach(() => clearLatency());

describe('mesure de latence', () => {
  it('centiles par rang le plus proche', () => {
    const v = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(percentile(v, 50)).toBe(50);
    expect(percentile(v, 95)).toBe(95);
    expect(percentile([7], 95)).toBe(7);
    expect(percentile([], 95)).toBeNaN();
  });

  it('découpe montée, serveur, descente+affichage, en heure du serveur', () => {
    const s = recordLatency({ t0: 1000, t1: 1030, t2: 1032 }, 1080);
    expect(s).toEqual({ up: 30, server: 2, down: 48, total: 80 });
  });

  it('écarte un échantillon impossible (horloges pas encore estimées)', () => {
    expect(recordLatency({ t0: 5000, t1: 10, t2: 11 }, 20)).toBeNull();
    expect(latencySummary()).toBeNull();
  });

  it('résumé p50 et p95 de bout en bout', () => {
    for (let i = 1; i <= 20; i++) recordLatency({ t0: 0, t1: 10, t2: 11 }, 11 + i * 5);
    const sum = latencySummary();
    expect(sum?.n).toBe(20);
    expect(sum?.p50.total).toBe(61);
    expect(sum?.p95.total).toBe(106);
    expect(sum?.p95.up).toBe(10);
  });
});
