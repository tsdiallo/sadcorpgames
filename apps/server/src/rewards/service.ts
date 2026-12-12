import type { MoveRecord } from '@jeux/chess-core';
import type { LudoEvent } from '@jeux/ludo-core';
import type { ServerMessage } from '@jeux/protocol';
import type { Pool, PoolClient } from 'pg';
import type { GameRecord } from '../games/record.js';
import { privateRankings } from './rankings.js';
import { ACHIEVEMENTS, type AchievementContext } from './catalog.js';
import {
  applyDailyLimits,
  applyDailyXp,
  baseGain,
  baseXp,
  eligibility,
  levelFor,
  participations,
  type Outcome,
} from './rules.js';

/**
 * Gains et succès d'une partie terminée (phase 3, G6). Appelé par le magasin des parties APRÈS
 * l'écriture de la fin de partie ; pour chaque compte, une seule transaction :
 * 1. `game_rewards` (clé compte + partie) : une partie n'est traitée qu'une fois — rejouer le
 *    traitement ne paie rien de plus ;
 * 2. gain de la partie (Jetons), après plafond quotidien, inscrit au grand livre ;
 * 3. XP de la partie (lot 5a), même plafond quotidien, ajoutée à `user_progress` ;
 * 4. succès nouvellement débloqués (`user_achievements`, une fois chacun) et leur récompense.
 * Les index uniques du grand livre sont une seconde garantie contre un double crédit. Avant de
 * lire les totaux du jour, la ligne `user_progress` du compte est verrouillée : deux parties du
 * même compte traitées en même temps ne dépassent donc pas ensemble les plafonds.
 * Le joueur connecté reçoit ensuite le bilan `game_summary` (écran de fin), puis `rewards`.
 */
export type Notify = (userId: string, message: ServerMessage) => void;

export interface Balance {
  jetons: number;
  eclats: number;
}

export class RewardsService {
  private readonly rankings: ReturnType<typeof privateRankings>;

  constructor(
    private readonly pool: Pool,
    private readonly notify: Notify = () => {},
  ) {
    this.rankings = privateRankings(pool);
  }

  async processGame(record: GameRecord): Promise<void> {
    const elig = eligibility(record);
    for (const p of participations(record)) {
      const messages = await this.processFor(record, elig, p);
      if (!messages) continue;
      this.notify(p.userId, messages.summary);
      this.notify(p.userId, messages.rewards);
    }
  }

  /** Traitement d'un compte, dans sa transaction ; null si la partie était déjà traitée. */
  private async processFor(
    record: GameRecord,
    elig: ReturnType<typeof eligibility>,
    p: ReturnType<typeof participations>[number],
  ): Promise<{ summary: SummaryMessage; rewards: RewardsMessage } | null> {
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
          const xp = await currentXp(client, p.userId);
          await client.query('COMMIT');
          return {
            summary: summaryMessage(record, p.outcome, xp, 0, 0, 0, [], elig.note),
            rewards: rewardsMessage(record.id, 0, 0, [], elig.note),
          };
        }
        // --- Verrou du compte : les totaux du jour lus ci-dessous ne bougent plus.
        await client.query(
          'INSERT INTO user_progress (user_id) VALUES ($1) ON CONFLICT DO NOTHING',
          [p.userId],
        );
        const locked = await client.query<{ xp: number }>(
          'SELECT xp FROM user_progress WHERE user_id = $1 FOR UPDATE',
          [p.userId],
        );
        const xpBefore = locked.rows[0]?.xp ?? 0;
        // --- Gain de la partie et XP, plafonnés
        const today = await client.query<{ n: number; total: number; xp: number }>(
          `SELECT count(*)::int AS n, coalesce(sum(jetons), 0)::int AS total,
                  coalesce(sum(xp), 0)::int AS xp FROM game_rewards
            WHERE user_id = $1 AND eligible AND game_id <> $2
              AND created_at >= date_trunc('day', now())`,
          [p.userId, record.id],
        );
        const gamesToday = today.rows[0]?.n ?? 0;
        const gain = applyDailyLimits(
          baseGain(record.kind, p),
          gamesToday,
          today.rows[0]?.total ?? 0,
        );
        const xp = applyDailyXp(baseXp(record.kind, p), gamesToday, today.rows[0]?.xp ?? 0);
        if (gain.jetons > 0) {
          await credit(client, p.userId, 'jetons', gain.jetons, 'game', record.id, null);
        }
        if (xp > 0) {
          await client.query(
            `UPDATE user_progress SET xp = xp + $2, version = version + 1, updated_at = now()
              WHERE user_id = $1`,
            [p.userId, xp],
          );
        }
        await client.query(
          'UPDATE game_rewards SET jetons = $3, note = $4, xp = $5 WHERE user_id = $1 AND game_id = $2',
          [p.userId, record.id, gain.jetons, gain.note, xp],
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
        return {
          summary: summaryMessage(
            record,
            p.outcome,
            xpBefore,
            xp,
            jetons,
            eclats,
            unlocked,
            gain.note,
          ),
          rewards: rewardsMessage(record.id, jetons, eclats, unlocked, gain.note),
        };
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

  /** XP totale et niveau du compte. */
  async progress(
    userId: string,
  ): Promise<{ xp: number; level: number; into: number; span: number }> {
    const r = await this.pool.query<{ xp: number }>(
      'SELECT xp FROM user_progress WHERE user_id = $1',
      [userId],
    );
    const xp = r.rows[0]?.xp ?? 0;
    return { xp, ...levelFor(xp) };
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
    const progress = await this.progress(userId);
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
      progress,
      rankings: await this.rankings(userId),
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

type RewardsMessage = Extract<ServerMessage, { type: 'rewards' }>;
type SummaryMessage = Extract<ServerMessage, { type: 'game_summary' }>;
type Note = RewardsMessage['note'];

async function currentXp(db: PoolClient, userId: string): Promise<number> {
  const r = await db.query<{ xp: number }>('SELECT xp FROM user_progress WHERE user_id = $1', [
    userId,
  ]);
  return r.rows[0]?.xp ?? 0;
}

function summaryMessage(
  record: GameRecord,
  outcome: Outcome,
  xpBefore: number,
  gained: number,
  jetons: number,
  eclats: number,
  achievements: { id: string; title: string }[],
  note: Note,
): SummaryMessage {
  return {
    type: 'game_summary',
    gameId: record.id,
    game: record.kind,
    outcome,
    xp: {
      gained,
      total: xpBefore + gained,
      before: levelFor(xpBefore),
      after: levelFor(xpBefore + gained),
    },
    jetons,
    eclats,
    quests: [],
    achievements,
    note,
  };
}

function rewardsMessage(
  gameId: string,
  jetons: number,
  eclats: number,
  achievements: { id: string; title: string }[],
  note: Note,
): RewardsMessage {
  return { type: 'rewards', gameId, jetons, eclats, achievements, note };
}
