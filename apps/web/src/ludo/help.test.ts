import { COLOR_LETTERS, COLOR_NAMES_FR, COLORS } from '@jeux/ludo-core';
import { describe, expect, it } from 'vitest';
import { playerCountHelp, presentColors } from './help';

describe('aide des réglages du Ludo', () => {
  it('le texte d’aide est celui attendu', () => {
    expect(playerCountHelp()).toBe(
      'À 2 joueurs : Rouge (R) contre Jaune (J), face à face. À 3 : sans Bleu (B). Rouge commence toujours.',
    );
  });

  it('chaque couleur citée porte la lettre du plateau et des pions', () => {
    const help = playerCountHelp();
    const cited = [...help.matchAll(/(\p{Lu}\p{Ll}+) \((\p{Lu})\)/gu)];
    expect(cited.length).toBeGreaterThan(0);
    for (const [, name, letter] of cited) {
      const color = COLORS.find((c) => COLOR_NAMES_FR[c] === name);
      expect(color, name).toBeDefined();
      expect(letter).toBe(COLOR_LETTERS[color!]);
    }
  });

  it('les couleurs citées sont bien celles en jeu', () => {
    expect(presentColors(2)).toEqual(['red', 'yellow']);
    expect(presentColors(3)).not.toContain('blue');
    expect(presentColors(4)).toHaveLength(4);
  });
});
