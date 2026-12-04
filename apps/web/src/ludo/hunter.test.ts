import { describe, expect, it } from 'vitest';
import { createLudoGame, type LudoEvent, type LudoGameState } from '@jeux/ludo-core';
import { describeRanks } from './describe';
import { buildForm, DEFAULT_HUNTER, hunterTrail, rankLabel, rankLossBurst } from './hunter-marks';

/** Lot 3 : rang de chasseur (habillage, annonces) ; le compteur lui-même est testé dans ludo-core. */
const base = createLudoGame({ id: 't', playerCount: 4 });
const withHunts = (hunts: NonNullable<LudoGameState['hunts']>): LudoGameState => ({
  ...base,
  hunts,
});
const zeros = [0, 0, 0, 0];
const capture: Extract<LudoEvent, { type: 'capture' }> = {
  seq: 9,
  type: 'capture',
  color: 'red',
  token: 0,
  at: 14,
  captured: [{ color: 'green', token: 2 }],
};

describe('annonces du rang de chasseur', () => {
  it('montée de rang et perte de rang, en toutes lettres', () => {
    const before = withHunts({
      red: [1, 0, 0, 0],
      green: [0, 0, 3, 0],
      yellow: zeros,
      blue: zeros,
    });
    const after = withHunts({ red: [2, 0, 0, 0], green: zeros, yellow: zeros, blue: zeros });
    expect(describeRanks(capture, before, after)).toEqual([
      'Le pion V3 perd son rang 3.',
      'Le pion R1 passe au rang 2.',
    ]);
  });

  it('au-delà du rang 3, plus d’annonce de montée ; pion pris sans rang, rien', () => {
    const before = withHunts({ red: [3, 0, 0, 0], green: zeros, yellow: zeros, blue: zeros });
    const after = withHunts({ red: [4, 0, 0, 0], green: zeros, yellow: zeros, blue: zeros });
    expect(describeRanks(capture, before, after)).toEqual([]);
  });

  it('partie sans rang (ancienne sauvegarde) : rien à annoncer avant la première prise', () => {
    const after = withHunts({ red: [1, 0, 0, 0], green: zeros, yellow: zeros, blue: zeros });
    expect(describeRanks(capture, base, after)).toEqual(['Le pion R1 passe au rang 1.']);
  });
});

describe('habillage', () => {
  it('chaque forme évoluée est une seule géométrie, légère (budget des pions)', () => {
    for (const form of ['couronne', 'etoile', 'flamme', 'ailes'] as const) {
      const g = buildForm(form);
      const triangles = (g.index ? g.index.count : (g.attributes['position']?.count ?? 0)) / 3;
      expect(triangles).toBeGreaterThan(0);
      expect(triangles).toBeLessThan(400);
      g.dispose();
    }
  });

  it('traînée du rang 3 dans l’accent du skin, couronne dorée par défaut', () => {
    expect(hunterTrail({ form: 'etoile', accent: '#cfe6ff' }).color).toBe('#cfe6ff');
    expect(hunterTrail(null).color).toBe(DEFAULT_HUNTER.accent);
  });

  it('la perte d’un rang élevé éclate plus fort, toujours dans les limites des effets', () => {
    const low = rankLossBurst('green', 1);
    const high = rankLossBurst('green', 3);
    expect(high.count).toBeGreaterThan(low.count);
    expect(high.count).toBeLessThanOrEqual(160);
    expect(high.durationMs).toBeLessThanOrEqual(1000);
  });

  it('libellé du rang plafonné à 3', () => {
    expect(rankLabel(2)).toBe('Rang 2');
    expect(rankLabel(7)).toBe('Rang 3');
  });
});
