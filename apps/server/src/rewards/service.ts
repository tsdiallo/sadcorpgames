import type { MoveRecord } from '@jeux/chess-core';
import type { LudoEvent } from '@jeux/ludo-core';
import type { ServerMessage } from '@jeux/protocol';
import type { Pool, PoolClient } from 'pg';
import type { GameRecord } from '../games/record.js';
import { ACHIEVEMENTS, type AchievementContext } from './catalog.js';
import { applyDailyLimits, baseGain, eligibility, participations } from './rules.js';

/**
 * Gains et succès d'une partie terminée (phase 3, G6). Appelé par le magasin des parties APRÈS
 * l'écriture de la fin de partie ; pour chaque compte, une seule transaction :
 * 1. `game_rewards` (clé compte + partie) : une partie n'est traitée qu'une fois — rejouer le
 *    traitement ne paie rien de plus ;
 * 2. gain de la partie (Jetons), après plafond quotidien, inscrit au grand livre ;
 * 3. succès nouvellement débloqués (`user_achievements`, une fois chacun) et leur récompense.
 * Les index uniques du grand livre sont une seconde garantie contre un double crédit.
 * Le joueur connecté reçoit ensuite un message `rewards` (gains, succès, ou raison de l'absence).
 */
export type Notify = (userId: string, message: ServerMessage) => void;

export interface Balance {
  jetons: number;
  eclats: number;
}

export class RewardsService {
  constructor(
    private readonly pool: Pool,
    private readonly notify: Notify = () => {},
  ) {}

  async processGame(record: GameRecord): Promise<void> {
    const elig = eligibility(record);
    for (const p of participations(record)) {
      const message = await this.processFor(record, elig, p);
      if (message) this.notify(p.userId, message);
    }
  }

  /** Traitement d'un compte, dans sa transaction ; null si la partie était déjà traitée. */
  private async processFor(
    record: GameRecord,
    elig: ReturnType<typeof eligibility>,
    p: ReturnType<typeof participations>[number],
  ): Promise<Extract<ServerMessage, { type: 'rewards' }> | null> {
    {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        const first = await client.query(
          `INSERT INTO game_rewards (user_id, game_id, kind, eligible, outcome, vs_ai, note)
           VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING RETURNING 1`,
          [
            p.userId,
            record.id,
            record.kind,
            elig.ok,
            p.outcome,
            p.vsAi,
            elig.ok ? null : elig.note,
          ],
        );
        if (!first.rowCount) {
          await client.query('ROLLBACK'); // déjà traitée : rien à refaire
          return null;
        }
        if (!elig.ok) {
          await client.query('COMMIT');
          return rewardsMessage(record.id, 0, 0, [], elig.note);
        }
        // --- Gain de la partie, plafonné
        const today = await client.query<{ n: number; total: number }>(
          `SELECT count(*)::int AS n, coalesce(sum(jetons), 0)::int AS total FROM game_rewards
            WHERE user_id = $1 AND eligible AND game_id <> $2
              AND created_at >= date_trunc('day', now())`,
          [p.userId, record.id],
        );
        const gain = applyDailyLimits(
          baseGain(record.kind, p),
          today.rows[0]?.n ?? 0,
          today.rows[0]?.total ?? 0,
        );
        if (gain.jetons > 0) {
          await credit(client, p.userId, 'jetons', gain.jetons, 'game', record.id, null);
        }
        await client.query(
          'UPDATE game_rewards SET jetons = $3, note = $4 WHERE user_id = $1 AND game_id = $2',
          [p.userId, record.id, gain.jetons, gain.note],
        );
        // --- Succès
        const ctx = await this.context(client, record, p);
        const unlocked: { id: string; title: string }[] = [];
        let jetons = gain.jetons;
        let eclats = 0;
        for (const a of ACHIEVEMENTS) {
          if (a.game !== record.kind || !a.check(ctx)) continue;
          const isNew = await client.query(
            `INSERT INTO user_achievements (user_id, achievement_id, game_id) VALUES ($1, $2, $3)
             ON CONFLICT DO NOTHING RETURNING 1`,
            [p.userId, a.id, record.id],
          );
          if (!isNew.rowCount) continue;
          unlocked.push({ id: a.id, title: a.title });
          if (a.reward.jetons > 0) {
            await credit(
              client,
              p.userId,
              'jetons',
              a.reward.jetons,
              'achievement',
              record.id,
              a.id,
            );
            jetons += a.reward.jetons;
          }
          if (a.reward.eclats > 0) {
            await credit(
              client,
              p.userId,
              'eclats',
              a.reward.eclats,
              'achievement',
              record.id,
              a.id,
            );
            eclats += a.reward.eclats;
          }
        }
        await client.query('COMMIT');
        return rewardsMessage(record.id, jetons, eclats, unlocked, gain.note);
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error(`[gains] partie ${record.id} : ${(err as Error).message}`);
        return null;
      } finally {
        client.release();
      }
    }
  }

  /** Contexte d'évaluation des succès (historique éligible du compte, partie comprise). */
  private async context(
    db: PoolClient,
    record: GameRecord,
    p: ReturnType<typeof participations>[number],
  ): Promise<AchievementContext> {
    const history = await db.query<{ outcome: string; vs_ai: boolean; status: string }>(
      `SELECT gr.outcome, gr.vs_ai, g.status FROM game_rewards gr JOIN games g ON g.id = gr.game_id
        WHERE gr.user_id = $1 AND gr.kind = $2 AND gr.eligible
        ORDER BY gr.created_at DESC, g.ended_at DESC`,
      [p.userId, record.kind],
    );
    let winStreak = 0;
    for (const h of history.rows) {
      if (h.outcome !== 'win') break;
      winStreak++;
    }
    const cleanHumanGames = history.rows.filter(
      (h) => !h.vs_ai && !(h.status === 'resigned' && h.outcome === 'loss'),
    ).length;
    const others = record.players
      .filter((o) => o.userId && o.userId !== p.userId)
      .map((o) => o.userId as string);
    const friends = others.length
      ? await db.query(
          `SELECT 1 FROM friendships WHERE state = 'accepted'
             AND ((user_low = $1 AND user_high = ANY($2)) OR (user_high = $1 AND user_low = ANY($2)))
           LIMIT 1`,
          [p.userId, others],
        )
      : { rowCount: 0 };
    const state = (record.snapshot?.state ?? {}) as { moves?: MoveRecord[] };
    return {
      kind: record.kind,
      seat: p.seat,
      outcome: p.outcome,
      status: record.status,
      vsAi: p.vsAi,
      aiLevel: typeof record.meta?.['aiLevel'] === 'string' ? record.meta['aiLevel'] : null,
      playerCount: p.playerCount,
      moves: record.kind === 'chess' ? (state.moves ?? []) : [],
      events: record.kind === 'ludo' ? ((record.snapshot?.events ?? []) as LudoEvent[]) : [],
      eligibleGames: history.rows.length,
      winStreak,
      cleanHumanGames,
      playedWithFriend: (friends.rowCount ?? 0) > 0,
    };
  }

  async balance(userId: string): Promise<Balance> {
    const r = await this.pool.query<Balance>(
      'SELECT jetons, eclats FROM balances WHERE user_id = $1',
      [userId],
    );
    return r.rows[0] ?? { jetons: 0, eclats: 0 };
  }

  /** Écran « Succès » : soldes, catalogue avec progression, derniers mouvements. */
  async overview(userId: string) {
    const balance = await this.balance(userId);
    const unlocked = await this.pool.query<{ achievement_id: string; unlocked_at: Date }>(
      'SELECT achievement_id, unlocked_at FROM user_achievements WHERE user_id = $1',
      [userId],
    );
    const byId = new Map(unlocked.rows.map((r) => [r.achievement_id, r.unlocked_at]));
    const stats = await this.pool.query<{
      kind: 'chess' | 'ludo';
      outcome: string;
      vs_ai: boolean;
      status: string;
    }>(
      `SELECT gr.kind, gr.outcome, gr.vs_ai, g.status FROM game_rewards gr JOIN games g ON g.id = gr.game_id
        WHERE gr.user_id = $1 AND gr.eligible ORDER BY gr.created_at DESC`,
      [userId],
    );
    const progressOf = (kind: 'chess' | 'ludo', what: string): number => {
      const rows = stats.rows.filter((r) => r.kind === kind);
      if (what === 'eligibleGames') return rows.length;
      if (what === 'cleanHumanGames') {
        return rows.filter((r) => !r.vs_ai && !(r.status === 'resigned' && r.outcome === 'loss'))
          .length;
      }
      let streak = 0;
      for (const r of rows) {
        if (r.outcome !== 'win') break;
        streak++;
      }
      return streak;
    };
    const ledger = await this.pool.query<{
      currency: string;
      amount: number;
      reason: string;
      origin: string;
      achievement_id: string | null;
      created_at: Date;
    }>(
      `SELECT currency, amount, reason, origin, achievement_id, created_at FROM ledger
        WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 20`,
      [userId],
    );
    return {
      balance,
      achievements: ACHIEVEMENTS.map((a) => ({
        id: a.id,
        game: a.game,
        title: a.title,
        description: a.description,
        reward: a.reward,
        unlockedAt: byId.get(a.id)?.toISOString() ?? null,
        ...(a.target && a.progress
          ? { target: a.target, progress: Math.min(a.target, progressOf(a.game, a.progress)) }
          : {}),
      })),
      recent: ledger.rows.map((l) => ({
        currency: l.currency,
        amount: l.amount,
        reason: l.reason,
        // Origine du mouvement (earned, spent, purchased, refund, admin…) : libellé côté client.
        origin: l.origin,
        achievement: l.achievement_id
          ? (ACHIEVEMENTS.find((a) => a.id === l.achievement_id)?.title ?? null)
          : null,
        at: l.created_at.toISOString(),
      })),
    };
  }
}

/** Écriture au grand livre et mise à jour du solde (dans la transaction de l'appelant). */
async function credit(
  db: PoolClient,
  userId: string,
  currency: 'jetons' | 'eclats',
  amount: number,
  reason: 'game' | 'achievement',
  gameId: string | null,
  achievementId: string | null,
): Promise<void> {
  await db.query(
    `INSERT INTO ledger (user_id, currency, amount, reason, origin, game_id, achievement_id)
     VALUES ($1, $2, $3, $4, 'earned', $5, $6)`,
    [userId, currency, amount, reason, gameId, achievementId],
  );
  const jetons = currency === 'jetons' ? amount : 0;
  const eclats = currency === 'eclats' ? amount : 0;
  await db.query(
    `INSERT INTO balances (user_id, jetons, eclats) VALUES ($1, $2, $3)
     ON CONFLICT (user_id) DO UPDATE SET jetons = balances.jetons + EXCLUDED.jetons,
       eclats = balances.eclats + EXCLUDED.eclats, version = balances.version + 1, updated_at = now()`,
    [userId, jetons, eclats],
  );
}

function rewardsMessage(
  gameId: string,
  jetons: number,
  eclats: number,
  achievements: { id: string; title: string }[],
  note: 'too-short' | 'aborted' | 'daily-cap' | 'reduced' | null,
): Extract<ServerMessage, { type: 'rewards' }> {
  return { type: 'rewards', gameId, jetons, eclats, achievements, note };
}
