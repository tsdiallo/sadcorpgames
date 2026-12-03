import { randomUUID } from 'node:crypto';
import type { ServerMessage } from '@jeux/protocol';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../db/migrate.js';
import { MIGRATIONS } from '../db/migrations.js';
import { saveGame, type GameRecord } from '../games/record.js';
import { createTestDb, databaseAvailable, insertUser } from '../testing/db.js';
import { ANTI_FARM, XP_GAINS, levelFor } from './rules.js';
import { RewardsService } from './service.js';

/** Expérience et niveaux (lot 5a), sur PostgreSQL réel. */
const dbAvailable = await databaseAvailable();
if (!dbAvailable) console.warn('[tests progression] PostgreSQL injoignable : tests ignorés.');

type Summary = Extract<ServerMessage, { type: 'game_summary' }>;

const chessGame = (w: string, b: string | null, over: Partial<GameRecord> = {}): GameRecord => ({
  id: randomUUID(),
  kind: 'chess',
  roomCode: 'ABCDEF',
  status: 'checkmate',
  winner: 'w',
  ranking: [],
  plies: 41,
  startedAt: new Date(Date.now() - 10 * 60_000),
  endedAt: new Date(),
  players: [
    { seat: 'w', kind: 'human', userId: w },
    b ? { seat: 'b', kind: 'human', userId: b } : { seat: 'b', kind: 'ai', userId: null },
  ],
  meta: b ? {} : { vsAi: true },
  snapshot: { v: 1, game: 'chess', options: {}, members: [], state: { moves: [] } },
  ...over,
});

describe.skipIf(!dbAvailable)('expérience et niveaux (PostgreSQL réel)', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>;
  let pool: Pool;
  let notes: { userId: string; m: ServerMessage }[];
  let service: RewardsService;
  let n = 0;

  beforeAll(async () => {
    db = await createTestDb();
    pool = db.pool;
    notes = [];
    service = new RewardsService(pool, (userId, m) => notes.push({ userId, m }));
  });
  afterAll(async () => db?.drop());

  const user = async (name: string) => insertUser(pool, `${name}${++n}`);
  const xpOf = async (u: string) =>
    (await pool.query<{ xp: number }>('SELECT xp FROM user_progress WHERE user_id = $1', [u]))
      .rows[0]?.xp ?? 0;
  const summaries = (u: string) =>
    notes.filter((x) => x.userId === u && x.m.type === 'game_summary').map((x) => x.m as Summary);
  const play = async (record: GameRecord) => {
    await saveGame(pool, record);
    await service.processGame(record);
    return record;
  };

  it('partie entre humains : XP des deux côtés, bilan avant le message rewards', async () => {
    const [w, b] = [await user('Xw'), await user('Xb')];
    const g = await play(chessGame(w, b));
    expect(await xpOf(w)).toBe(XP_GAINS.chess.human.win);
    expect(await xpOf(b)).toBe(XP_GAINS.chess.human.other);
    const s = summaries(w)[0];
    expect(s).toMatchObject({
      gameId: g.id,
      game: 'chess',
      outcome: 'win',
      xp: {
        gained: 60,
        total: 60,
        before: { level: 1, into: 0, span: 100 },
        after: { level: 1, into: 60, span: 100 },
      },
      quests: [],
    });
    expect(s?.jetons).toBeGreaterThanOrEqual(40);
    // Ordre : le bilan (écran de fin) précède le message rewards (toast, portefeuille).
    const types = notes.filter((x) => x.userId === w).map((x) => x.m.type);
    expect(types).toEqual(['game_summary', 'rewards']);
  });

  it('contre l’ordinateur : moins d’XP ; passage de niveau visible dans le bilan', async () => {
    const w = await user('Ai');
    await play(chessGame(w, null));
    expect(await xpOf(w)).toBe(XP_GAINS.chess.ai.win);
    // Quelques victoires humaines pour franchir le niveau 2 (100 XP).
    const b = await user('Adv');
    await play(chessGame(w, b));
    await play(chessGame(w, b));
    const last = summaries(w).at(-1);
    expect(last?.xp.before.level).toBe(1);
    expect(last?.xp.after).toEqual(levelFor(20 + 60 + 60));
    expect(last?.xp.after.level).toBe(2);
  });

  it('partie non éligible : aucune XP, mais un bilan avec la raison', async () => {
    const [w, b] = [await user('Court'), await user('Court')];
    await play(chessGame(w, b, { plies: 6 }));
    expect(await xpOf(w)).toBe(0);
    expect(summaries(w).at(-1)).toMatchObject({ xp: { gained: 0, total: 0 }, note: 'too-short' });
  });

  it('idempotence : la même partie traitée deux fois ne crédite qu’une fois', async () => {
    const [w, b] = [await user('Idem'), await user('Idem')];
    const g = await play(chessGame(w, b));
    await service.processGame(g);
    expect(await xpOf(w)).toBe(60);
    expect(summaries(w)).toHaveLength(1);
  });

  it('traitement concurrent de la même partie : un seul crédit', async () => {
    const [w, b] = [await user('Conc'), await user('Conc')];
    const g = chessGame(w, b);
    await saveGame(pool, g);
    await Promise.all(Array.from({ length: 6 }, () => service.processGame(g)));
    expect(await xpOf(w)).toBe(60);
    expect(await xpOf(b)).toBe(25);
    expect(summaries(w)).toHaveLength(1);
  });

  it('anti-farm : parties concurrentes, plafond d’XP et de Jetons du jour jamais dépassé', async () => {
    const [w, b] = [await user('Farm'), await user('Farm')];
    const games = Array.from({ length: 18 }, () => chessGame(w, b));
    for (const g of games) await saveGame(pool, g);
    await Promise.all(games.map((g) => service.processGame(g)));
    const sums = await pool.query<{ xp: number; jetons: number }>(
      'SELECT sum(xp)::int AS xp, sum(jetons)::int AS jetons FROM game_rewards WHERE user_id = $1',
      [w],
    );
    // 15 victoires à 60 XP atteignent exactement le plafond de 900 ; les 3 suivantes : 0.
    expect(sums.rows[0]).toEqual({ xp: ANTI_FARM.dailyGameXp, jetons: ANTI_FARM.dailyGameJetons });
    expect(await xpOf(w)).toBe(ANTI_FARM.dailyGameXp);
    const version = await pool.query<{ version: number }>(
      'SELECT version FROM user_progress WHERE user_id = $1',
      [w],
    );
    expect(version.rows[0]?.version).toBe(15); // un crédit par partie payée
  });

  it('écran « Succès » : niveau et progression du compte', async () => {
    const [w, b] = [await user('Vue'), await user('Vue')];
    await play(chessGame(w, b));
    expect((await service.overview(w)).progress).toEqual({ xp: 60, ...levelFor(60) });
    expect((await service.overview(await user('Neuf'))).progress).toEqual({
      xp: 0,
      level: 1,
      into: 0,
      span: 100,
    });
  });
});

describe.skipIf(!dbAvailable)('migration 011_progression', () => {
  it('base vide : tout s’applique, puis rien à refaire', async () => {
    const db = await createTestDb();
    try {
      expect(await migrate(db.pool)).toEqual([]);
      const cols = await db.pool.query(
        `SELECT column_name FROM information_schema.columns
          WHERE table_name = 'user_progress' ORDER BY column_name`,
      );
      expect(cols.rows.map((r: { column_name: string }) => r.column_name)).toEqual([
        'updated_at',
        'user_id',
        'version',
        'xp',
      ]);
    } finally {
      await db.drop();
    }
  });

  it('base remplie des lots précédents : données conservées, anciennes parties à 0 XP', async () => {
    const before = MIGRATIONS.filter((m) => m.id < '011');
    const db = await createTestDb(before);
    try {
      const pool = db.pool;
      const [w, b] = [await insertUser(pool, 'Ancien'), await insertUser(pool, 'Rival')];
      const old = chessGame(w, b);
      await saveGame(pool, old);
      await pool.query(
        `INSERT INTO game_rewards (user_id, game_id, kind, eligible, outcome, jetons)
         VALUES ($1, $2, 'chess', true, 'win', 40)`,
        [w, old.id],
      );
      await pool.query('INSERT INTO balances (user_id, jetons) VALUES ($1, 40)', [w]);

      // 011 est appliquée en premier (les suivantes peuvent suivre).
      expect((await migrate(pool))[0]).toBe('011_progression');
      const row = await pool.query('SELECT jetons, xp FROM game_rewards WHERE user_id = $1', [w]);
      expect(row.rows).toEqual([{ jetons: 40, xp: 0 }]);
      expect((await pool.query('SELECT count(*)::int AS n FROM user_progress')).rows[0]).toEqual({
        n: 0,
      });

      // Après la migration, une nouvelle partie crédite l'XP ; l'ancienne compte dans le plafond.
      const service = new RewardsService(pool);
      const fresh = chessGame(w, b);
      await saveGame(pool, fresh);
      await service.processGame(fresh);
      expect(await service.progress(w)).toMatchObject({ xp: 60, level: 1 });
      expect(await service.balance(w)).toMatchObject({ jetons: expect.any(Number) });
    } finally {
      await db.drop();
    }
  });
});
