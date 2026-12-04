import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contrast, parseColor, readThemes, worstContrast } from './contrast';

const css = readFileSync(new URL('../src/styles/main.css', import.meta.url), 'utf8');

/** Jetons utilisés comme couleur de texte courant (4,5:1 minimum). */
const TEXT_TOKENS = [
  '--text',
  '--text-muted',
  '--accent-ink',
  '--accent-2',
  '--success',
  '--danger',
];

describe('outils de contraste', () => {
  it('lit les formats de couleur des jetons', () => {
    expect(parseColor('#fff')).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColor('rgba(10, 20, 30, 0.5)')).toEqual({ r: 10, g: 20, b: 30, a: 0.5 });
    expect(parseColor('rgb(10 20 30 / 25%)')).toEqual({ r: 10, g: 20, b: 30, a: 0.25 });
  });

  it('retrouve les valeurs WCAG de référence', () => {
    const white = { r: 255, g: 255, b: 255, a: 1 };
    const black = { r: 0, g: 0, b: 0, a: 1 };
    expect(contrast(white, black)).toBeCloseTo(21, 5);
    expect(contrast(white, white)).toBeCloseTo(1, 5);
  });
});

describe.each(readThemes(css))('thème $name : pire composition', ({ tokens }) => {
  it.each(TEXT_TOKENS)('%s ≥ 4,5:1', (token) => {
    const worst = worstContrast(tokens, token);
    expect(worst.ratio, `${token} sur ${worst.on}`).toBeGreaterThanOrEqual(4.5);
  });

  it('texte des boutons principaux ≥ 4,5:1 sur l’accent', () => {
    const text = parseColor(tokens['--accent-text'] ?? '');
    const accent = parseColor(tokens['--accent'] ?? '');
    expect(text && accent && contrast(text, accent)).toBeGreaterThanOrEqual(4.5);
  });

  it('anneau de focus ≥ 3:1 (élément non textuel)', () => {
    expect(worstContrast(tokens, '--focus').ratio).toBeGreaterThanOrEqual(3);
  });
});
