import { describe, expect, it } from 'vitest';
import { chooseAiMove } from './ai.js';
import { chooseToken, createLudoGame, roll, rollDie } from './game.js';
import { tokensAfter } from './replay.js';
import type { LudoColor, LudoEvent, LudoGameState } from './types.js';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Partie simulée jusqu'au bout, en gardant TOUS les événements (comme le serveur). */
function fullGame(playerCount: 2 | 3 | 4, seed: number) {
  const rng = mulberry32(seed);
  let s: LudoGameState = createLudoGame({
    id: `replay-${seed}`,
    playerCount,
    seats: (['red', 'green', 'yellow', 'blue'] as const).map((color) => ({
      color,
      type: 'ai' as const,
      aiLevel: 'normal' as const,
    })),
  });
  const all: LudoEvent[] = [...s.events];
  const collect = (): void => {
    const last = all.at(-1)?.seq ?? 0;
    for (const e of s.events) if (e.seq > last) all.push(e);
  };
  const snapshots: { count: number; tokens: LudoGameState['tokens'] }[] = [];
  while (s.phase !== 'game-over') {
    if (s.phase === 'rolling') {
      const r = roll(s, rollDie(rng));
      if (!r.ok) throw new Error(r.error);
      s = r.value;
    } else {
      const move = chooseAiMove(s, 'normal', rng);
      const r = move ? chooseToken(s, move.token) : null;
      if (!r?.ok) throw new Error('coup impossible');
      s = r.value;
    }
    collect();
    snapshots.push({
      count: all.length,
      tokens: JSON.parse(JSON.stringify(s.tokens)) as LudoGameState['tokens'],
    });
  }
  return { state: s, all, snapshots, colors: s.players.map((p) => p.color) as LudoColor[] };
}

describe('revisionnage du Ludo (tokensAfter)', () => {
  it('au départ : tous les pions à l’écurie', () => {
    expect(tokensAfter(['red', 'yellow'], [])).toEqual({
      red: ['yard', 'yard', 'yard', 'yard'],
      yellow: ['yard', 'yard', 'yard', 'yard'],
    });
  });

  it.each([
    [2, 3],
    [4, 11],
    [3, 29],
  ] as const)(
    'partie à %i joueurs (graine %i) : à CHAQUE étape, la position rejouée égale l’état réel',
    (players, seed) => {
      const { all, snapshots, colors } = fullGame(players, seed);
      expect(all.length).toBeGreaterThan(200); // plus que ce que garde l'état : la file complète sert
      for (const snap of snapshots) {
        expect(tokensAfter(colors, all, snap.count)).toEqual(snap.tokens);
      }
    },
  );
});
