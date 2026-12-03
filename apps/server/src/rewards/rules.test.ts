import { describe, expect, it } from 'vitest';
import type { GameRecord } from '../games/record.js';
import { ACHIEVEMENTS } from './catalog.js';
import {
  ANTI_FARM,
  ELIGIBILITY,
  GAME_GAINS,
  LEVEL_CURVE,
  XP_GAINS,
  applyDailyLimits,
  applyDailyXp,
  baseGain,
  baseXp,
  eligibility,
  levelFor,
  participations,
  xpToReach,
} from './rules.js';

const base = (over: Partial<GameRecord> = {}): GameRecord => ({
  id: '00000000-0000-4000-8000-000000000001',
  kind: 'chess',
  roomCode: 'ABCDEF',
  status: 'checkmate',
  winner: 'w',
  ranking: [],
  plies: 40,
  startedAt: new Date('2026-12-02T10:00:00Z'),
  endedAt: new Date('2026-12-02T10:10:00Z'),
  players: [
    { seat: 'w', kind: 'human', userId: 'u1' },
    { seat: 'b', kind: 'human', userId: 'u2' },
  ],
  ...over,
});

describe('éligibilité : seulement des parties terminées, assez longues (coups ET minutes)', () => {
  it('partie normale : éligible', () => {
    expect(eligibility(base())).toEqual({ ok: true });
  });
  it('trop peu de coups, ou trop peu de minutes : rien, pour personne', () => {
    expect(eligibility(base({ plies: ELIGIBILITY.chess.minPlies - 1 }))).toEqual({
      ok: false,
      note: 'too-short',
    });
    expect(eligibility(base({ endedAt: new Date('2026-12-02T10:01:00Z') }))).toEqual({
      ok: false,
      note: 'too-short',
    });
  });
  it('abandon express : sous le seuil, rien ; partie interrompue : rien', () => {
    expect(eligibility(base({ status: 'resigned', plies: 4 })).ok).toBe(false);
    expect(eligibility(base({ status: 'aborted' }))).toEqual({ ok: false, note: 'aborted' });
  });
  it('Ludo : seuils propres (événements et minutes)', () => {
    const ludo = base({ kind: 'ludo', status: 'finished', winner: 'red', plies: 200 });
    expect(eligibility(ludo).ok).toBe(true);
    expect(eligibility({ ...ludo, plies: ELIGIBILITY.ludo.minEvents - 1 }).ok).toBe(false);
  });
});

describe('gains', () => {
  it('échecs entre humains : victoire 40, défaite ou nulle 15 ; invités et IA ne sont pas payés', () => {
    const ps = participations(
      base({
        players: [
          { seat: 'w', kind: 'human', userId: 'u1' },
          { seat: 'b', kind: 'guest', userId: null },
        ],
      }),
    );
    expect(ps).toEqual([expect.objectContaining({ userId: 'u1', outcome: 'win', vsAi: false })]);
    expect(baseGain('chess', ps[0] as never)).toBe(40);
    const draw = participations(base({ winner: null, status: 'stalemate' }));
    expect(draw.map((p) => baseGain('chess', p))).toEqual([15, 15]);
  });

  it('contre Stockfish : toujours moins que contre un humain, et identique à TOUS les niveaux', () => {
    const levels = ['very-easy', 'beginner', 'intermediate', 'advanced', 'expert'];
    const gains = levels.map((level) => {
      const [p] = participations(
        base({
          players: [
            { seat: 'w', kind: 'human', userId: 'u1' },
            { seat: 'b', kind: 'ai', userId: null },
          ],
          meta: { vsAi: true, aiLevel: level },
        }),
      );
      return baseGain('chess', p as never);
    });
    expect(new Set(gains).size).toBe(1);
    expect(gains[0]).toBeLessThan(GAME_GAINS.chess.human.win);
    expect(GAME_GAINS.chess.ai.other).toBeLessThan(GAME_GAINS.chess.human.other);
  });

  it('Ludo : 50 / 60 / 70 selon le nombre de joueurs ; seul contre l’IA, moins', () => {
    const ludo = (n: number, humans: number) =>
      participations(
        base({
          kind: 'ludo',
          status: 'finished',
          winner: 'red',
          players: (['red', 'green', 'yellow', 'blue'] as const).slice(0, n).map((seat, i) => ({
            seat,
            kind: i < humans ? ('human' as const) : ('ai' as const),
            userId: i < humans ? `u${i}` : null,
          })),
          meta: { playerCount: n },
        }),
      );
    expect([2, 3, 4].map((n) => baseGain('ludo', ludo(n, n)[0] as never))).toEqual([50, 60, 70]);
    expect(baseGain('ludo', ludo(4, 4)[1] as never)).toBe(20); // terminée sans victoire
    const solo = ludo(4, 1)[0];
    expect(solo?.vsAi).toBe(true);
    expect(baseGain('ludo', solo as never)).toBe(GAME_GAINS.ludo.ai.win);
    expect(GAME_GAINS.ludo.ai.win).toBeLessThan(50);
  });

  it('anti-farm : gains divisés par 2 au-delà de 15 parties par jour, plafond de 600 Jetons', () => {
    expect(applyDailyLimits(40, 0, 0)).toEqual({ jetons: 40, note: null });
    expect(applyDailyLimits(40, ANTI_FARM.fullRateGamesPerDay, 0)).toEqual({
      jetons: 20,
      note: 'reduced',
    });
    expect(applyDailyLimits(40, 3, ANTI_FARM.dailyGameJetons - 10)).toEqual({
      jetons: 10,
      note: 'daily-cap',
    });
    expect(applyDailyLimits(40, 3, ANTI_FARM.dailyGameJetons).jetons).toBe(0);
  });
});

describe('catalogue des succès', () => {
  it('identifiants uniques ; récompenses de 20 à 200 Jetons (ou exploit sans gain) ; Éclats rares et petits', () => {
    expect(new Set(ACHIEVEMENTS.map((a) => a.id)).size).toBe(ACHIEVEMENTS.length);
    for (const a of ACHIEVEMENTS) {
      expect(a.reward.jetons === 0 || (a.reward.jetons >= 20 && a.reward.jetons <= 200)).toBe(true);
      expect(a.reward.eclats).toBeLessThanOrEqual(20);
    }
    // Les succès contre Stockfish ne versent rien : pas de gain lié au niveau.
    for (const id of ['chess-student', 'chess-mentor']) {
      expect(ACHIEVEMENTS.find((a) => a.id === id)?.reward).toEqual({ jetons: 0, eclats: 0 });
    }
  });
});

describe('expérience et niveaux (lot 5a)', () => {
  const p = (over: Partial<Parameters<typeof baseXp>[1]> = {}) => ({
    userId: 'u1',
    seat: 'w',
    outcome: 'win' as const,
    vsAi: false,
    playerCount: 2,
    ...over,
  });

  it('contre l’ordinateur, toujours moins d’XP que contre un humain', () => {
    for (const kind of ['chess', 'ludo'] as const) {
      for (const outcome of ['win', 'loss'] as const) {
        expect(baseXp(kind, p({ outcome, vsAi: true }))).toBeLessThan(
          baseXp(kind, p({ outcome, vsAi: false })),
        );
      }
    }
    expect(baseXp('chess', p())).toBe(XP_GAINS.chess.human.win);
    expect(baseXp('chess', p({ outcome: 'draw' }))).toBe(XP_GAINS.chess.human.other);
    expect([2, 3, 4].map((n) => baseXp('ludo', p({ playerCount: n })))).toEqual([60, 70, 80]);
  });

  it('même anti-farm que les Jetons : dégressivité après 15 parties, plafond quotidien d’XP', () => {
    expect(applyDailyXp(60, 0, 0)).toBe(60);
    expect(applyDailyXp(60, ANTI_FARM.fullRateGamesPerDay, 0)).toBe(30);
    expect(applyDailyXp(60, 2, ANTI_FARM.dailyGameXp - 15)).toBe(15);
    expect(applyDailyXp(60, 2, ANTI_FARM.dailyGameXp)).toBe(0);
  });

  it('courbe douce : 100 × (n − 1)^1,5', () => {
    expect([1, 2, 3, 4, 5, 10].map(xpToReach)).toEqual([0, 100, 283, 520, 800, 2700]);
    for (let n = 2; n < 50; n++) {
      // Chaque niveau coûte un peu plus que le précédent, sans explosion.
      const span = xpToReach(n + 1) - xpToReach(n);
      expect(span).toBeGreaterThan(xpToReach(n) - xpToReach(n - 1));
      expect(span).toBeLessThan(LEVEL_CURVE.base * 15);
    }
  });

  it('levelFor : niveau, progression dans le niveau, bornes', () => {
    expect(levelFor(0)).toEqual({ level: 1, into: 0, span: 100 });
    expect(levelFor(99)).toEqual({ level: 1, into: 99, span: 100 });
    expect(levelFor(100)).toEqual({ level: 2, into: 0, span: 183 });
    expect(levelFor(300)).toEqual({ level: 3, into: 17, span: 237 });
    expect(levelFor(-5)).toEqual(levelFor(0));
    expect(levelFor(10 ** 9)).toEqual({ level: LEVEL_CURVE.maxLevel, into: 1, span: 1 });
    for (let xp = 0; xp < 5000; xp += 37) {
      const l = levelFor(xp);
      expect(xpToReach(l.level) + l.into).toBe(xp);
      expect(l.into).toBeLessThan(l.span);
    }
  });
});
