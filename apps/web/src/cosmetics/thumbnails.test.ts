import { describe, expect, it } from 'vitest';
import { hasThumbnail, thumbKey, toImageRows } from './thumbnails';

/** Lot 1.4 : vignettes générées depuis le modèle 3D (le rendu WebGL est vérifié dans le navigateur). */
const aura = {
  id: 'aura-couronne',
  style: {
    slot: 'aura' as const,
    particles: { color: '#f5c542', count: 120, size: 0.05, spread: 1, durationMs: 800 },
  },
};

describe('clé de cache des vignettes', () => {
  it('stable pour une même apparence', () => {
    expect(thumbKey(aura)).toBe(thumbKey({ ...aura, style: { ...aura.style } }));
    expect(thumbKey(aura)).toMatch(/^v\d+:aura-couronne:[0-9a-z]+$/);
  });

  it('change dès que l’apparence change (manifeste retouché)', () => {
    const recolored = {
      ...aura,
      style: { ...aura.style, particles: { ...aura.style.particles, color: '#ffffff' } },
    };
    expect(thumbKey(recolored)).not.toBe(thumbKey(aura));
  });

  it('deux objets à l’apparence identique ont chacun leur vignette', () => {
    expect(thumbKey({ ...aura, id: 'aura-copie' })).not.toBe(thumbKey(aura));
  });
});

describe('pixels lus dans la cible de rendu', () => {
  it('retourne l’image (WebGL lit de bas en haut) et rend l’alpha droit', () => {
    // 1 × 2 : en bas un rouge à moitié transparent (prémultiplié), en haut un bleu opaque.
    const src = new Uint8Array([128, 0, 0, 128, 0, 0, 255, 255]);
    const rows = toImageRows(src, 1, 2);
    expect([...rows.slice(0, 4)]).toEqual([0, 0, 255, 255]); // haut de l'image
    expect([...rows.slice(4, 8)]).toEqual([255, 0, 0, 128]); // bas, couleur dé-prémultipliée
  });

  it('un pixel entièrement transparent reste noir transparent', () => {
    expect([...toImageRows(new Uint8Array([0, 0, 0, 0]), 1, 1)]).toEqual([0, 0, 0, 0]);
  });
});

describe('emplacements avec vignette 3D', () => {
  it('tout sauf les sons et les cadres', () => {
    for (const slot of [
      'chess-board',
      'chess-set',
      'ludo-board',
      'ludo-tokens',
      'dice',
      'aura',
      'trail',
      'finisher',
    ] as const) {
      expect(hasThumbnail(slot)).toBe(true);
    }
    expect(hasThumbnail('sounds')).toBe(false);
    expect(hasThumbnail('frame')).toBe(false);
  });
});
