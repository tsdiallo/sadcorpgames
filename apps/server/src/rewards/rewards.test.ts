import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Pool } from 'pg';
import type { ServerMessage } from '@jeux/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { saveGame, type GameRecord } from '../games/record.js';
import { createTestDb, databaseAvailable, insertUser } from '../testing/db.js';
import { createRewardsRoutes } from './routes.js';
import { RewardsService } from './service.js';

/** Gains et succès (phase 3, G6), sur PostgreSQL réel. */
const dbAvailable = await databaseAvailable();
if (!dbAvailable) console.warn('[tests gains] PostgreSQL injoignable : tests ignorés.');

describe.skipIf(!dbAvailable)('gains et succès (PostgreSQL réel)', () => {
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
  const chessGame = (w: string, b: string | null, over: Partial<GameRecord> = {}): GameRecord => {
    const start = new Date(Date.now() - 10 * 60_000);
    return {
      id: randomUUID(),
      kind: 'chess',
      roomCode: 'ABCDEF',
      status: 'checkmate',
      winner: 'w',
      ranking: [],
      plies: 41,
      startedAt: start,
      endedAt: new Date(),
      players: [
        { seat: 'w', kind: 'human', userId: w },
        b ? { seat: 'b', kind: 'human', userId: b } : { seat: 'b', kind: 'ai', userId: null },
      ],
      snapshot: {
        v: 1,
        game: 'chess',
        options: {},
        members: [],
        state: { moves: [{ color: 'w', castleRook: { from: 'h1', to: 'f1' } }] },
      },
      ...over,
    };
  };
  const finish = async (record: GameRecord) => {
    await saveGame(pool, record);
    await service.processGame(record);
  };
  const bal = (u: string) => service.balance(u);
  const unlocked = async (u: string) =>
    (
      await pool.query<{ achievement_id: string }>(
        'SELECT achievement_id FROM user_achievements WHERE user_id = $1 ORDER BY 1',
        [u],
      )
    ).rows.map((r) => r.achievement_id);

  it('partie entre humains : gains des deux côtés, succès, grand livre ; notification', async () => {
    const [w, b] = [await user('Gagnant'), await user('Perdant')];
    await finish(chessGame(w, b));
    // Gagnant : 40 + Premier pas 20 + Première victoire 50 + Blancs 40 + Mat 60 + Roque 50 = 260.
    expect(await bal(w)).toEqual({ jetons: 260, eclats: 0 });
    expect(await unlocked(w)).toEqual([
      'chess-castle-win',
      'chess-checkmate',
      'chess-first-game',
      'chess-first-win',
      'chess-win-white',
    ]);
    // Perdant : 15 + Premier pas 20.
    expect(await bal(b)).toEqual({ jetons: 35, eclats: 0 });
    const ledger = await pool.query('SELECT sum(amount)::int AS s FROM ledger WHERE user_id = $1', [
      w,
    ]);
    expect(ledger.rows[0].s).toBe(260);
    expect(notes.find((x) => x.userId === w && x.m.type === 'rewards')?.m).toMatchObject({
      type: 'rewards',
      jetons: 260,
      note: null,
    });
  });

  it('classe uniquement les parties entre comptes, sans identifier les adversaires', async () => {
    const [a, b] = [await user('EloA'), await user('EloB')];
    await finish(chessGame(a, b));
    await finish(chessGame(a, null));
    await finish(chessGame(a, b, { plies: 1 }));
    await finish(chessGame(a, null, {
      players: [
        { seat: 'w', kind: 'human', userId: a },
        { seat: 'b', kind: 'guest', userId: null },
      ],
    }));
    const result = await new RewardsService(pool).overview(a);
    expect(result.rankings?.chess).toMatchObject({ score: 1216, games: 1 });
    expect(result.rankings?.ludo).toBeNull();
    expect(JSON.stringify(result.rankings)).not.toContain(b);
  });

  it('une partie ne paie qu’une fois (traitement rejoué = aucun crédit de plus)', async () => {
    const [w, b] = [await user('Une'), await user('Fois')];
    const record = chessGame(w, b);
    await finish(record);
    const before = await bal(w);
    await service.processGame(record);
    await service.processGame(record);
    expect(await bal(w)).toEqual(before);
  });

  it('partie trop courte ou interrompue : aucun gain ni succès, des deux côtés ; la raison est dite', async () => {
    const [w, b] = [await user('Rapide'), await user('Express')];
    notes = [];
    await finish(chessGame(w, b, { plies: 6, status: 'resigned' }));
    await finish(chessGame(w, b, { status: 'aborted', winner: null }));
    expect(await bal(w)).toEqual({ jetons: 0, eclats: 0 });
    expect(await bal(b)).toEqual({ jetons: 0, eclats: 0 });
    expect(await unlocked(w)).toEqual([]);
    expect(
      notes.filter((x) => x.m.type === 'rewards').map((x) => (x.m as { note: string }).note),
    ).toEqual(['too-short', 'too-short', 'aborted', 'aborted']);
  });

  it('contre Stockfish : moins que contre un humain, sans dépendre du niveau ; succès d’exploit sans gain', async () => {
    const easy = await user('Facile');
    const expert = await user('Expert');
    await finish(chessGame(easy, null, { meta: { vsAi: true, aiLevel: 'very-easy' } }));
    await finish(chessGame(expert, null, { meta: { vsAi: true, aiLevel: 'expert' } }));
    const gameGain = async (u: string) =>
      (await pool.query(`SELECT jetons FROM game_rewards WHERE user_id = $1`, [u])).rows[0].jetons;
    expect(await gameGain(easy)).toBe(15);
    expect(await gameGain(expert)).toBe(15);
    expect(await unlocked(easy)).toContain('chess-student');
    expect(await unlocked(expert)).not.toContain('chess-student');
  });

  it('Ludo à 4 entre humains : 70 au gagnant, 20 aux autres ; seul contre l’IA : 20', async () => {
    const ids = [await user('L1'), await user('L2'), await user('L3'), await user('L4')];
    const ludo = (players: GameRecord['players'], playerCount: number): GameRecord => ({
      ...chessGame(ids[0] as string, null),
      kind: 'ludo',
      status: 'finished',
      winner: 'red',
      plies: 400,
      players,
      meta: { playerCount },
      snapshot: { v: 1, game: 'ludo', options: {}, members: [], state: {}, events: [] },
    });
    const colors = ['red', 'green', 'yellow', 'blue'];
    await finish(
      ludo(
        colors.map((seat, i) => ({ seat, kind: 'human', userId: ids[i] ?? null })),
        4,
      ),
    );
    const gains = await pool.query<{ user_id: string; jetons: number }>(
      `SELECT user_id, jetons FROM game_rewards WHERE kind = 'ludo' AND user_id = ANY($1)`,
      [ids],
    );
    const byUser = Object.fromEntries(gains.rows.map((r) => [r.user_id, r.jetons]));
    expect(ids.map((u) => byUser[u])).toEqual([70, 20, 20, 20]);
    const solo = await user('Solo');
    await finish(
      ludo(
        colors.map((seat, i) =>
          i === 0 ? { seat, kind: 'human', userId: solo } : { seat, kind: 'ai', userId: null },
        ),
        4,
      ),
    );
    expect(
      (await pool.query(`SELECT jetons FROM game_rewards WHERE user_id = $1`, [solo])).rows[0]
        .jetons,
    ).toBe(20);
  });

  it('plafond quotidien : au-delà de 600 Jetons de parties dans la journée, plus de gain de partie', async () => {
    const [w, b] = [await user('Farm'), await user('Ferme')];
    for (let i = 0; i < 25; i++) await finish(chessGame(w, b, { status: 'resigned' }));
    const total = await pool.query(
      `SELECT coalesce(sum(jetons), 0)::int AS s FROM game_rewards WHERE user_id = $1`,
      [w],
    );
    expect(total.rows[0].s).toBe(600);
    const last = await pool.query(
      `SELECT note FROM game_rewards WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [w],
    );
    expect(last.rows[0].note).toBe('daily-cap');
  });

  it('séries et compteurs : 3 victoires d’affilée → « Série » (Jetons et Éclats)', async () => {
    const [w, b] = [await user('Serie'), await user('Adverse')];
    for (let i = 0; i < 3; i++) await finish(chessGame(w, b, { status: 'resigned' }));
    expect(await unlocked(w)).toContain('chess-streak-3');
    expect((await bal(w)).eclats).toBe(10);
  });

  it('aucune route ne crédite : une PGN ou une requête du client ne déclenche aucun gain', async () => {
    const u = await user('Tricheur');
    const handler = createRewardsRoutes(service);
    const post = await handler(
      { method: 'POST' } as IncomingMessage,
      {} as ServerResponse,
      new URL('/api/rewards', 'http://local'),
      u,
      () => Promise.resolve({ pgn: '1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7#' }),
      () => {},
    );
    expect(post).toBe(false); // route inexistante
    expect(await bal(u)).toEqual({ jetons: 0, eclats: 0 });
    let overview: Record<string, unknown> = {};
    await handler(
      { method: 'GET' } as IncomingMessage,
      {} as ServerResponse,
      new URL('/api/rewards', 'http://local'),
      u,
      () => Promise.resolve(null),
      (_r, _s, body) => (overview = body as Record<string, unknown>),
    );
    expect(overview['balance']).toEqual({ jetons: 0, eclats: 0 });
    expect((overview['achievements'] as unknown[]).length).toBeGreaterThan(20);
  });

  it('les derniers mouvements portent leur origine (partie, crédit admin…)', async () => {
    const u = await user('Origines');
    await finish(chessGame(u, null));
    await pool.query(
      `INSERT INTO ledger (user_id, currency, amount, reason, origin) VALUES ($1, 'jetons', 50, 'Note libre', 'admin')`,
      [u],
    );
    const { recent } = await service.overview(u);
    const origins = recent.map((l) => `${l.reason}/${l.origin}`);
    expect(origins).toContain('Note libre/admin');
    expect(origins).toContain('game/earned');
  });
});
