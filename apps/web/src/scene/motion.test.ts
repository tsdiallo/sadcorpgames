import { describe, expect, it } from 'vitest';
import {
  MOMENT_MAX_MS,
  anticipate,
  impact,
  momentMs,
  pulse,
  punch,
  settle,
  shakeOffset,
} from './motion';
import { TweenRunner } from './tween';

describe('courbes communes des moments forts', () => {
  it('anticipation, impact et retour partent de 0 et finissent à 1', () => {
    for (const curve of [anticipate, impact, settle]) {
      expect(curve(0)).toBeCloseTo(0);
      expect(curve(1)).toBe(1);
    }
  });

  it('anticipation recule avant de partir ; impact dépasse avant de se poser', () => {
    expect(anticipate(0.2)).toBeLessThan(0);
    expect(Math.max(...[0.6, 0.7, 0.8, 0.9].map(impact))).toBeGreaterThan(1);
  });

  it('pulsation : 0 → 1 → 0', () => {
    expect(pulse(0)).toBeCloseTo(0);
    expect(pulse(0.5)).toBeCloseTo(1);
    expect(pulse(1)).toBeCloseTo(0);
  });

  it('coup de poing : s’écrase, s’étire, se pose à 1, sans saut', () => {
    expect(punch(0.25).y).toBeLessThan(1);
    expect(punch(0.5).y).toBeGreaterThan(1);
    expect(punch(1)).toEqual({ y: 1, xz: 1 });
    for (let k = 0; k < 1; k += 0.01) {
      expect(Math.abs(punch(k + 0.01).y - punch(k).y)).toBeLessThan(0.08);
    }
  });

  it('tremblement : s’éteint à la fin', () => {
    expect(shakeOffset(1, 0.1)).toEqual({ x: 0, y: 0 });
    const mid = shakeOffset(0.1, 0.1);
    expect(Math.abs(mid.x) + Math.abs(mid.y)).toBeGreaterThan(0);
  });

  it('un moment dure toujours moins de 1,5 s', () => {
    expect(momentMs(5000)).toBeLessThan(MOMENT_MAX_MS);
    expect(momentMs(400)).toBe(400);
    expect(momentMs(-3)).toBe(0);
  });
});

describe('passer d’un tap', () => {
  it('skip applique l’état final et les animations suivantes, jusqu’à resume', async () => {
    let now = 0;
    const tweens = new TweenRunner(() => now);
    const seen: number[] = [];
    const first = tweens.run(1000, (k) => seen.push(k));
    tweens.update(100);
    tweens.skip();
    await first;
    expect(seen.at(-1)).toBe(1);
    // Pendant l’avance rapide, une animation suivante se termine aussitôt (pas besoin d’horloge).
    let second = 0;
    await tweens.run(800, (k) => (second = k));
    expect(second).toBe(1);
    await tweens.wait(500);
    expect(tweens.active).toBe(false);
    tweens.resume();
    void tweens.run(800, (k) => (second = k));
    expect(tweens.active).toBe(true);
    now = 400;
    tweens.update(400);
    expect(second).toBeLessThan(1);
  });
});
