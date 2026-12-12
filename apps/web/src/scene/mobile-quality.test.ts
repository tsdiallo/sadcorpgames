import { describe, expect, it } from 'vitest';
import { AnimationQuality } from './mobile-quality';

function simulation(initial = 1.5, limit: number | null = initial) {
  const quality = new AnimationQuality();
  let time = 0;
  let ratio = initial;
  quality.frame(time, ratio, limit);
  function frames(count: number, ms: number) {
    for (let i = 0; i < count; i++) {
      time += ms;
      ratio = quality.frame(time, ratio, limit) ?? ratio;
    }
    return ratio;
  }
  return { quality, frames };
}

describe('qualité mobile pendant les animations', () => {
  it('descend par paliers dès le plafond initial et ne descend pas sous 1', () => {
    const { quality, frames } = simulation();
    expect(frames(29, 40)).toBe(1.5);
    expect(frames(1, 40)).toBe(1.25);
    expect(quality.degraded).toBe(true);
    expect(frames(30, 40)).toBe(1);
    expect(frames(30, 40)).toBe(1);
  });

  it('attend six fenêtres rapides consécutives avant de remonter sans dépasser la densité native', () => {
    const { quality, frames } = simulation(1.4);
    expect(frames(60, 40)).toBe(1);
    expect(frames(150, 16)).toBe(1);
    expect(frames(30, 25)).toBe(1);
    expect(frames(179, 16)).toBe(1);
    expect(frames(1, 16)).toBe(1.25);
    expect(frames(180, 16)).toBe(1.4);
    expect(quality.degraded).toBe(false);
  });

  it('ignore les pauses, les images espacées volontairement et les longues interruptions', () => {
    const { quality, frames } = simulation();
    for (let i = 0; i < 40; i++) {
      quality.pause();
      frames(1, 100);
      frames(1, 500);
      frames(1, 16);
    }
    expect(quality.fps).toBe(62.5);
    expect(quality.degraded).toBe(false);
  });

  it('mesure aussi les FPS sur ordinateur sans modifier le rendu', () => {
    const { quality, frames } = simulation(2, null);
    expect(frames(60, 50)).toBe(2);
    expect(quality.fps).toBe(20);
    expect(quality.degraded).toBe(false);
  });

  it('permet de couper le flou même à densité minimale', () => {
    const { quality, frames } = simulation(1);
    expect(frames(30, 50)).toBe(1);
    expect(quality.degraded).toBe(true);
  });
});
