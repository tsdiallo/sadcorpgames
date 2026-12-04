import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Pièces et pions équipés (bug corrigé) : hors ligne, le set équipé habille les deux camps et les
 * pions de toutes les couleurs ; en ligne, chaque camp porte le set de son propre joueur.
 */
const MINE = {
  'chess-set': {
    slot: 'chess-set',
    white: { color: '#d9d6cc', roughness: 0.95, metalness: 0 },
    black: { color: '#a5532e', roughness: 0.8, metalness: 0 },
  },
  'ludo-tokens': { slot: 'ludo-tokens', mat: { roughness: 0.2, metalness: 0.15, iridescence: 1 } },
} as const;
const THEIRS = {
  'chess-set': {
    slot: 'chess-set',
    white: { color: '#c9ccd1', roughness: 0.35, metalness: 0.85 },
    black: { color: '#6b4a2a', roughness: 0.4, metalness: 0.8 },
  },
  'ludo-tokens': { slot: 'ludo-tokens', mat: { roughness: 0.15, metalness: 0, clearcoat: 1 } },
} as const;

vi.mock('../ui/sound', () => ({ setSoundPack: () => {} }));
vi.mock('./store', () => ({
  myStyle: (slot: string) => MINE[slot as keyof typeof MINE] ?? null,
  otherStyle: (slot: string, id: string | undefined) =>
    id ? (THEIRS[slot as keyof typeof THEIRS] ?? null) : null,
}));

const { chessLook, ludoLook } = await import('./looks');

describe('pièces d’échecs équipées', () => {
  beforeEach(() => vi.clearAllMocks());

  it('contre l’ordinateur : mon set sur les deux camps, effets seulement pour mon camp', () => {
    const look = chessLook(['w'], {}, false);
    expect(look.sets?.w).toEqual(MINE['chess-set'].white);
    expect(look.sets?.b).toEqual(MINE['chess-set'].black);
    expect(look.ownColors).toEqual(['w']);
  });

  it('à deux sur un appareil : mon set sur les deux camps', () => {
    const look = chessLook(['w', 'b'], {}, false);
    expect(look.sets?.b).toEqual(MINE['chess-set'].black);
  });

  it('en ligne : mon camp porte mon set, l’adversaire le sien (ou la base)', () => {
    expect(chessLook(['b'], { w: 'set-metal-brosse' }, true).sets).toEqual({
      w: THEIRS['chess-set'].white,
      b: MINE['chess-set'].black,
    });
    expect(chessLook(['b'], {}, true).sets?.w).toBeNull();
  });
});

describe('pions de Ludo équipés', () => {
  it('hors ligne : mes pions habillent toutes les couleurs présentes', () => {
    const look = ludoLook(['red'], ['red', 'green', 'yellow'], {}, false);
    for (const c of ['red', 'green', 'yellow'] as const) {
      expect(look.tokens?.[c]).toEqual(MINE['ludo-tokens'].mat);
    }
  });

  it('en ligne : chaque couleur porte les pions de son joueur', () => {
    const look = ludoLook(['red'], ['red', 'green', 'yellow'], { green: 'tokens-verre' }, true);
    expect(look.tokens?.red).toEqual(MINE['ludo-tokens'].mat);
    expect(look.tokens?.green).toEqual(THEIRS['ludo-tokens'].mat);
    expect(look.tokens?.yellow).toBeNull();
  });
});
