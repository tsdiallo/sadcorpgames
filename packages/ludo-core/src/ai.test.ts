import { describe, expect, it } from 'vitest';
import {
  chooseAiMove,
  chooseToken,
  createLudoGame,
  isThreatened,
  restoreLudoGame,
  roll,
  rollDie,
  type LudoColor,
  type LudoGameState,
  type TokenPosition,
} from './index.js';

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

function setup(tokens: Partial<Record<LudoColor, TokenPosition[]>>, value: number): LudoGameState {
  const base = createLudoGame({ id: 't', playerCount: 4 });
  const merged = { ...base.tokens };
  for (const [c, list] of Object.entries(tokens) as [LudoColor, TokenPosition[]][]) {
    merged[c] = [...list, ...Array<TokenPosition>(4 - list.length).fill('yard')];
  }
  const r = roll({ ...base, tokens: merged }, value);
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

/** Joue une partie entière, toutes les places tenues par l'IA. */
function playOut(playerCount: 2 | 3 | 4, seed: number, level: 'easy' | 'normal' = 'normal') {
  const rng = mulberry32(seed);
  let s = createLudoGame({
    id: `sim-${seed}`,
    playerCount,
    seats: (['red', 'green', 'yellow', 'blue'] as const).map((color) => ({
      color,
      type: 'ai' as const,
      aiLevel: level,
    })),
  });
  let actions = 0;
  while (s.phase !== 'game-over' && actions < 5000) {
    if (s.phase === 'rolling') {
      const r = roll(s, rollDie(rng));
      if (!r.ok) throw new Error(r.error);
      s = r.value;
    } else {
      const move = chooseAiMove(s, level, rng);
      if (!move) throw new Error('aucun coup alors que la phase est le choix');
      const r = chooseToken(s, move.token);
      if (!r.ok) throw new Error(r.error);
      s = r.value;
    }
    actions++;
  }
  return { state: s, actions };
}

describe('IA heuristique (normal)', () => {
  it('1. joue la prise', () => {
    const s = setup({ red: [{ track: 10 }, { track: 30 }], green: [{ track: 33 }] }, 3);
    expect(chooseAiMove(s, 'normal')?.token).toBe(1);
  });

  it('1 bis. prise avec un pion presque arrivé : jouée si le gain est élevé', () => {
    // Rouge 0 sur 46 (progression 46) peut prendre Vert sur 49 (progression 36).
    const s = setup({ red: [{ track: 46 }, { track: 5 }], green: [{ track: 49 }] }, 3);
    expect(chooseAiMove(s, 'normal')?.token).toBe(0);
  });

  it('1 ter. pas de prise de faible gain avec un pion presque arrivé', () => {
    // Rouge 0 sur 46 (progression 46 ≥ 45) pourrait prendre Bleu sur 48 (progression 9 < 10).
    const s = setup({ red: [{ track: 46 }, { track: 20 }], blue: [{ track: 48 }] }, 2);
    const move = chooseAiMove(s, 'normal');
    expect(move?.token).toBe(1);
    expect(move?.captures).toHaveLength(0);
  });

  it('2. sort un pion sur un 6 s’il en reste en écurie', () => {
    const s = setup({ red: [{ track: 20 }] }, 6);
    expect(chooseAiMove(s, 'normal')?.enters).toBe(true);
  });

  it('3. termine un pion sur compte exact', () => {
    const s = setup({ red: [{ track: 20 }, { homeColumn: 2 }, 'finished', 'finished'] }, 3);
    expect(chooseAiMove(s, 'normal')?.to).toBe('finished');
  });

  it('4. avance le plus avancé, en évitant une case menacée', () => {
    // Rouge 0 sur 30 → 33 menacé par Vert sur 29 ; Rouge 1 sur 10 → 13 (départ vert, sûre).
    const s = setup({ red: [{ track: 30 }, { track: 10 }], green: [{ track: 29 }] }, 3);
    expect(isThreatened(s, 'red', { track: 33 })).toBe(true);
    expect(chooseAiMove(s, 'normal')?.token).toBe(1);
    // Sans menace, il avance le plus avancé.
    const calm = setup({ red: [{ track: 30 }, { track: 10 }] }, 3);
    expect(chooseAiMove(calm, 'normal')?.token).toBe(0);
  });

  it('une case sûre ou le couloir ne sont jamais menacés', () => {
    const s = setup({ green: [{ track: 30 }] }, 1);
    expect(isThreatened(s, 'red', { track: 34 })).toBe(false); // étoile
    expect(isThreatened(s, 'red', { homeColumn: 1 })).toBe(false);
  });

  it('facile : choisit toujours un coup légal', () => {
    const s = setup({ red: [{ track: 30 }, { track: 10 }] }, 3);
    for (let i = 0; i < 20; i++) {
      const m = chooseAiMove(s, 'easy', mulberry32(i));
      expect([0, 1]).toContain(m?.token);
    }
  });
});

describe('parties complètes', () => {
  it.each([1, 2, 3])('2 joueurs, IA normale (graine %i) : un gagnant', (seed) => {
    const { state } = playOut(2, seed);
    expect(state.phase).toBe('game-over');
    expect(['red', 'yellow']).toContain(state.winner);
  });

  it.each([4, 5, 6])('4 joueurs (graine %i) : un gagnant', (seed) => {
    const { state } = playOut(4, seed);
    expect(state.winner).not.toBeNull();
    expect(state.tokens[state.winner as LudoColor]?.every((p) => p === 'finished')).toBe(true);
  });

  it('3 joueurs, IA facile : un gagnant, jamais de Bleu', () => {
    const { state } = playOut(3, 7, 'easy');
    expect(state.winner).not.toBeNull();
    expect(state.tokens.blue).toBeUndefined();
    expect(state.events.every((e) => !('color' in e) || e.color !== 'blue')).toBe(true);
  });

  it('l’IA normale bat l’IA facile plus souvent qu’elle ne perd', () => {
    let normalWins = 0;
    for (let seed = 100; seed < 140; seed++) {
      const rng = mulberry32(seed);
      // Alterne la couleur de l'IA normale pour neutraliser l'avantage de Rouge.
      const normalColor: LudoColor = seed % 2 === 0 ? 'red' : 'yellow';
      let s = createLudoGame({
        id: 'duel',
        playerCount: 2,
        seats: [
          { color: 'red', type: 'ai', aiLevel: normalColor === 'red' ? 'normal' : 'easy' },
          { color: 'yellow', type: 'ai', aiLevel: normalColor === 'yellow' ? 'normal' : 'easy' },
        ],
      });
      while (s.phase !== 'game-over') {
        if (s.phase === 'rolling') {
          const r = roll(s, rollDie(rng));
          if (r.ok) s = r.value;
        } else {
          const level = s.currentPlayer === normalColor ? 'normal' : 'easy';
          const m = chooseAiMove(s, level, rng);
          const r = m && chooseToken(s, m.token);
          if (r && r.ok) s = r.value;
        }
      }
      if (s.winner === normalColor) normalWins++;
    }
    expect(normalWins).toBeGreaterThan(20);
  });
});

describe('restauration', () => {
  it('restaure une partie en cours à l’identique', () => {
    const { state } = playOut(4, 11);
    expect(restoreLudoGame(JSON.parse(JSON.stringify(state)))).toEqual(state);
    const mid = setup({ red: [{ track: 30 }], green: [{ homeColumn: 2 }] }, 3);
    expect(restoreLudoGame(JSON.parse(JSON.stringify(mid)))).toEqual(mid);
  });

  it('rejette une sauvegarde incohérente', () => {
    const g = JSON.parse(JSON.stringify(createLudoGame({ id: 'x', playerCount: 2 })));
    expect(restoreLudoGame(null)).toBeNull();
    expect(restoreLudoGame({ ...g, schemaVersion: 2 })).toBeNull();
    expect(
      restoreLudoGame({
        ...g,
        tokens: { ...g.tokens, red: [{ track: 52 }, 'yard', 'yard', 'yard'] },
      }),
    ).toBeNull();
    expect(
      restoreLudoGame({ ...g, tokens: { ...g.tokens, blue: ['yard', 'yard', 'yard', 'yard'] } }),
    ).toBeNull();
    expect(restoreLudoGame({ ...g, currentPlayer: 'green' })).toBeNull();
    expect(restoreLudoGame({ ...g, phase: 'animating' })).toBeNull();
    expect(restoreLudoGame({ ...g, phase: 'game-over' })).toBeNull(); // sans gagnant
  });
});

describe('classement complet simulé', () => {
  it('4 joueurs IA : la partie va jusqu’au classement des 4 couleurs', () => {
    const rng = mulberry32(42);
    let s = createLudoGame({
      id: 'full',
      playerCount: 4,
      fullRanking: true,
      seats: (['red', 'green', 'yellow', 'blue'] as const).map((color) => ({
        color,
        type: 'ai' as const,
      })),
    });
    for (let i = 0; i < 20000 && s.phase !== 'game-over'; i++) {
      if (s.phase === 'rolling') {
        const r = roll(s, rollDie(rng));
        if (!r.ok) throw new Error(r.error);
        s = r.value;
      } else {
        const m = chooseAiMove(s, 'normal', rng);
        if (!m) throw new Error('aucun coup');
        const r = chooseToken(s, m.token);
        if (!r.ok) throw new Error(r.error);
        s = r.value;
      }
    }
    expect(s.phase).toBe('game-over');
    expect([...s.rank].sort()).toEqual(['blue', 'green', 'red', 'yellow']);
    expect(s.winner).toBe(s.rank[0]);
    expect(restoreLudoGame(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });
});
