import { describe, expect, it } from 'vitest';
import { createLudoGame, type LudoEvent } from '@jeux/ludo-core';
import { ComboTracker, comboLabel, finishLabel, shardsStyle, tenseColors, winLabel } from './moments';
import { LUDO_COLORS_ACTIVE } from './board-texture';

describe('Ludo : tension du dernier pion', () => {
  const base = createLudoGame({ id: 'moments', playerCount: 4 });

  it('le dernier pion à une case de la maison met sa couleur sous tension', () => {
    const state = {
      ...base,
      tokens: {
        ...base.tokens,
        red: ['finished', 'finished', { homeColumn: 4 }, 'finished'],
      },
    };
    expect(tenseColors(state as typeof base)).toEqual(['red']);
  });

  it('pas de tension à deux cases, ni avec deux pions encore en jeu', () => {
    const twoAway = {
      ...base,
      tokens: { ...base.tokens, red: ['finished', 'finished', { homeColumn: 3 }, 'finished'] },
    };
    const twoLeft = {
      ...base,
      tokens: {
        ...base.tokens,
        red: ['finished', { homeColumn: 4 }, { homeColumn: 4 }, 'finished'],
      },
    };
    expect(tenseColors(twoAway as typeof base)).toEqual([]);
    expect(tenseColors(twoLeft as typeof base)).toEqual([]);
    expect(tenseColors(base)).toEqual([]);
  });
});

describe('Ludo : combo de prises', () => {
  const capture = (color: 'red' | 'green'): LudoEvent => ({
    seq: 0,
    type: 'capture',
    color,
    token: 0,
    at: 3,
    captured: [{ color: color === 'red' ? 'green' : 'red', token: 0 }],
  });
  const turn = (color: 'red' | 'green'): LudoEvent => ({ seq: 0, type: 'turn', color });

  it('deux prises de suite par la même couleur : combo ×2, puis ×3', () => {
    const c = new ComboTracker();
    expect(c.see(turn('red'))).toBe(0);
    expect(c.see(capture('red'))).toBe(1);
    expect(c.see(turn('red'))).toBe(0); // tour bonus après la prise : la série continue
    expect(c.see(capture('red'))).toBe(2);
    expect(c.see(capture('red'))).toBe(3);
    expect(comboLabel(3)).toBe('Combo ×3');
  });

  it('la main passe : la série repart de zéro', () => {
    const c = new ComboTracker();
    c.see(capture('red'));
    c.see(turn('green'));
    expect(c.see(capture('green'))).toBe(1);
    c.see(turn('red'));
    expect(c.see(capture('red'))).toBe(1);
  });

  it('les éclats prennent la couleur du capteur', () => {
    expect(shardsStyle('green').color).toBe(LUDO_COLORS_ACTIVE.green);
  });
});

it('distingue la progression des arrivées et la victoire, possible aussi par abandon', () => {
  expect(finishLabel('green', 3)).toBe('Vert · 3/4 à la maison');
  expect(winLabel('blue')).toBe('Bleu gagne !');
});
