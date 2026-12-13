import { describe, expect, it } from 'vitest';
import { orthoFitRadius, orthoFrame, rotateBy, twoFingerStep, zoomBy, type CameraBounds } from './camera-gestures';

const bounds: CameraBounds = { minRadius: 10, maxRadius: 30, minPhi: 0.05, maxPhi: 1.2 };
const pose = { radius: 20, phi: 0.8, theta: 0 };

describe('gestes de caméra', () => {
  it('écarter deux doigts rapproche la caméra', () => {
    const p = twoFingerStep(
      pose,
      [
        { x: 100, y: 100 },
        { x: 200, y: 100 },
      ],
      [
        { x: 50, y: 100 },
        { x: 250, y: 100 },
      ],
      bounds,
    );
    expect(p.radius).toBeCloseTo(10);
    expect(p.theta).toBeCloseTo(0); // le milieu n'a pas bougé : pas de rotation
  });

  it('le zoom est borné', () => {
    expect(zoomBy(pose, 10, bounds).radius).toBe(30);
    expect(zoomBy(pose, 0.01, bounds).radius).toBe(10);
    expect(zoomBy(pose, Number.NaN, bounds)).toEqual(pose);
  });

  it('glisser les deux doigts fait tourner, sans passer sous le plateau', () => {
    const p = twoFingerStep(
      pose,
      [
        { x: 100, y: 100 },
        { x: 200, y: 100 },
      ],
      [
        { x: 150, y: 100 },
        { x: 250, y: 100 },
      ],
      bounds,
    );
    expect(p.radius).toBeCloseTo(20);
    expect(p.theta).toBeLessThan(0);
    expect(rotateBy(pose, 0, -10_000, bounds).phi).toBe(1.2);
    expect(rotateBy(pose, 0, 10_000, bounds).phi).toBe(0.05);
  });
});

describe('cadrage orthographique', () => {
  it('garde le plateau et les pièces dans la zone jouable sur mobile et bureau', () => {
    for (const degrees of [15, 32, 48]) {
      const phi = (degrees * Math.PI) / 180;
      for (const half of [4.55, 8.1]) {
        for (const [width, height, frame] of [[360, 800, 800], [1440, 900, 600]] as const) {
          const radius = orthoFitRadius(half, phi, width / frame);
          const f = orthoFrame(radius, width, height, frame);
          expect(f.right).toBeGreaterThan(half);
          expect(f.top).toBeGreaterThan(half * Math.cos(phi) + 1.1 * Math.sin(phi));
          expect((f.right - f.left) / width).toBeCloseTo((f.top - f.bottom) / height);
          expect((f.top * height) / (f.top - f.bottom)).toBeCloseTo(frame / 2);
        }
      }
    }
  });

  it('double la taille projetée quand le geste réduit le rayon de moitié', () => {
    const close = zoomBy(pose, 0.5, bounds);
    const before = orthoFrame(pose.radius, 800, 600, 600);
    const after = orthoFrame(close.radius, 800, 600, 600);
    expect(before.right / after.right).toBeCloseTo(2);
  });
});
