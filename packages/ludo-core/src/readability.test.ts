import { describe, expect, it } from 'vitest';
import {
  DIE_SEED_MAX,
  START_SQUARE,
  chooseToken,
  createLudoGame,
  legalMoves,
  pathOf,
  restoreLudoGame,
  roll,
  type LudoGameState,
} from './index.js';

function ok<T>(r: { ok: true; value: T } | { ok: false; error: string }): T {
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

const game2 = (): LudoGameState => createLudoGame({ id: 't', playerCount: 2 });

describe('Après un 6 (lot « Lisibilité du Ludo », point 8)', () => {
  it('un pion déjà sorti n’est jamais proposé « écurie → départ »', () => {
    let g = ok(roll(game2(), 6));
    g = ok(chooseToken(g, 0)); // R1 sort sur son départ
    expect(g.tokens.red?.[0]).toEqual({ track: START_SQUARE.red });
    g = ok(roll(g, 6)); // lancer bonus : encore un 6
    const moves = legalMoves(g);
    const r1 = moves.find((m) => m.token === 0);
    expect(r1).toMatchObject({ enters: false, from: { track: 0 }, to: { track: 6 } });
    // Seuls les pions encore à l'écurie peuvent sortir.
    expect(moves.filter((m) => m.enters).map((m) => m.token)).toEqual([1, 2, 3]);
  });

  it('même chose après un aller-retour par le réseau (état sérialisé puis restauré)', () => {
    let g = ok(roll(game2(), 6));
    g = ok(chooseToken(g, 0));
    g = ok(roll(g, 6));
    const restored = restoreLudoGame(JSON.parse(JSON.stringify(g)));
    expect(restored).not.toBeNull();
    const enters = legalMoves(restored as LudoGameState).filter((m) => m.enters);
    expect(enters.map((m) => m.token)).toEqual([1, 2, 3]);
  });
});

describe('Graine d’animation du dé', () => {
  it('est recopiée dans l’événement roll, sans changer les règles', () => {
    const g = ok(roll(game2(), 4, 12345));
    const e = g.events.find((x) => x.type === 'roll');
    expect(e).toMatchObject({ type: 'roll', value: 4, seed: 12345 });
    const plain = ok(roll(game2(), 4));
    expect(plain.tokens).toEqual(g.tokens);
    expect(plain.events.find((x) => x.type === 'roll')).not.toHaveProperty('seed');
  });

  it('une graine invalide est ignorée', () => {
    for (const bad of [-1, 1.5, DIE_SEED_MAX + 1]) {
      const g = ok(roll(game2(), 3, bad));
      expect(g.events.find((x) => x.type === 'roll')).not.toHaveProperty('seed');
    }
  });

  it('survit à la sérialisation', () => {
    const g = ok(roll(game2(), 2, 77));
    const restored = restoreLudoGame(JSON.parse(JSON.stringify(g)));
    expect(restored?.events.find((x) => x.type === 'roll')).toMatchObject({ seed: 77 });
  });
});

describe('pathOf', () => {
  it('une sortie n’a qu’une case : le départ', () => {
    expect(pathOf('green', { from: 'yard', to: { track: 13 }, enters: true })).toEqual([
      { track: 13 },
    ]);
  });

  it('un déplacement passe case par case, couloir compris', () => {
    expect(pathOf('red', { from: { track: 48 }, to: { homeColumn: 1 }, enters: false })).toEqual([
      { track: 49 },
      { track: 50 },
      { homeColumn: 0 },
      { homeColumn: 1 },
    ]);
  });
});
