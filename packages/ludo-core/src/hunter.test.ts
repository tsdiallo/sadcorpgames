import { describe, expect, it } from 'vitest';
import {
  HUNTER_MAX_RANK,
  chooseToken,
  createLudoGame,
  hunterRank,
  legalMoves,
  restoreLudoGame,
  roll,
  type LudoColor,
  type LudoGameState,
  type TokenPosition,
} from './index.js';

/**
 * Rang de chasseur (cosmétiques, Lot 3) : un compteur de prises par pion, tenu par les règles
 * pures (donc par le serveur en ligne), mais qu'aucune règle ne lit.
 */
function setup(
  tokens: Partial<Record<LudoColor, TokenPosition[]>>,
  current: LudoColor = 'red',
  hunts?: LudoGameState['hunts'],
): LudoGameState {
  const base = createLudoGame({ id: 't', playerCount: 4 });
  const merged = { ...base.tokens };
  for (const [c, list] of Object.entries(tokens) as [LudoColor, TokenPosition[]][]) {
    merged[c] = [...list, ...Array<TokenPosition>(4 - list.length).fill('yard')];
  }
  return { ...base, tokens: merged, currentPlayer: current, ...(hunts ? { hunts } : {}) };
}

function ok<T>(r: { ok: true; value: T } | { ok: false; error: string }): T {
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

const zeros = (): number[] => [0, 0, 0, 0];

describe('rang de chasseur', () => {
  it('une partie neuve : rang 0 partout, sans champ', () => {
    const s = createLudoGame({ id: 't', playerCount: 2 });
    expect(s.hunts).toBeUndefined();
    expect(hunterRank(s, 'red', 0)).toBe(0);
  });

  it('une prise : +1 pour le pion qui prend, rien pour les autres', () => {
    const s = setup({ red: [{ track: 10 }, { track: 30 }], green: [{ track: 14 }] });
    const after = ok(chooseToken(ok(roll(s, 4)), 0));
    expect(after.hunts?.red).toEqual([1, 0, 0, 0]);
    expect(hunterRank(after, 'red', 0)).toBe(1);
    expect(hunterRank(after, 'red', 1)).toBe(0);
  });

  it('pion pris : il repart de zéro (perte de rang)', () => {
    const s = setup({ green: [{ track: 20 }], red: [{ track: 23 }] }, 'green', {
      red: [2, 0, 0, 0],
      green: zeros(),
      yellow: zeros(),
      blue: zeros(),
    });
    const after = ok(chooseToken(ok(roll(s, 3)), 0));
    expect(after.tokens.red?.[0]).toBe('yard');
    expect(hunterRank(after, 'red', 0)).toBe(0);
    expect(hunterRank(after, 'green', 0)).toBe(1);
  });

  it('plusieurs pions pris d’un coup : une seule prise comptée, tous remis à zéro', () => {
    const s = setup({ red: [{ track: 20 }], green: [{ track: 23 }, { track: 23 }] }, 'red', {
      red: zeros(),
      green: [1, 3, 0, 0],
      yellow: zeros(),
      blue: zeros(),
    });
    const after = ok(chooseToken(ok(roll(s, 3)), 0));
    expect(after.hunts?.red?.[0]).toBe(1);
    expect(after.hunts?.green?.slice(0, 2)).toEqual([0, 0]);
  });

  it('le rang plafonne à 3 (forme évoluée), le compteur continue', () => {
    const s = setup({ red: [{ track: 10 }], green: [{ track: 14 }] }, 'red', {
      red: [5, 0, 0, 0],
      green: zeros(),
      yellow: zeros(),
      blue: zeros(),
    });
    const after = ok(chooseToken(ok(roll(s, 4)), 0));
    expect(after.hunts?.red?.[0]).toBe(6);
    expect(hunterRank(after, 'red', 0)).toBe(HUNTER_MAX_RANK);
  });

  it('aucune règle ne le lit : mêmes coups légaux avec ou sans rang', () => {
    const tokens = { red: [{ track: 10 }, { track: 3 }], green: [{ track: 14 }] };
    const plain = ok(roll(setup(tokens), 4));
    const ranked = ok(
      roll(
        setup(tokens, 'red', { red: [3, 2, 0, 0], green: zeros(), yellow: zeros(), blue: zeros() }),
        4,
      ),
    );
    expect(legalMoves(ranked)).toEqual(legalMoves(plain));
  });

  it('relecture : le rang survit à la sauvegarde ; mal formé, il est ignoré sans perdre la partie', () => {
    const s = setup({ red: [{ track: 10 }], green: [{ track: 14 }] });
    const after = ok(chooseToken(ok(roll(s, 4)), 0));
    const back = restoreLudoGame(JSON.parse(JSON.stringify(after)));
    expect(back?.hunts?.red).toEqual([1, 0, 0, 0]);
    const broken = restoreLudoGame({ ...JSON.parse(JSON.stringify(after)), hunts: { red: [-1] } });
    expect(broken).not.toBeNull();
    expect(broken?.hunts).toBeUndefined();
  });
});
