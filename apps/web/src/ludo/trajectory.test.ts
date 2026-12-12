import { expect, it } from 'vitest';
import { captureHeight, dieFlight } from './trajectory';

it('freine le dé à chaque impact puis le maintient à destination', () => {
  const contacts = [0.36, 0.62, 0.8, 0.9, 1];
  let speed = Infinity;
  let previous = 0;
  for (const t of contacts) {
    expect(dieFlight(t).height).toBe(0);
    const next = (dieFlight(t).travel - dieFlight(previous).travel) / (t - previous);
    expect(next).toBeLessThan(speed);
    expect(next).toBeGreaterThanOrEqual(0);
    previous = t;
    speed = next;
  }
  expect(dieFlight(1).travel).toBe(1);
});

it('amortit le retour du pion capturé sans dépasser le plafond de hauteur', () => {
  for (const distance of [0, 3, 18]) {
    expect(captureHeight(0, distance)).toBe(0);
    expect(captureHeight(0.8, distance)).toBe(0);
    expect(captureHeight(1, distance)).toBe(0);
    expect(captureHeight(0.4, distance)).toBeLessThanOrEqual(1.8);
    expect(captureHeight(0.9, distance)).toBeLessThan(captureHeight(0.4, distance));
  }
});
