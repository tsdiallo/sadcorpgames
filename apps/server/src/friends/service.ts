import type { Pool, PoolClient } from 'pg';

/**
 * Amis (phase 3, G3) : demandes, acceptation, refus, annulation, retrait, blocage.
 *
 * Règles :
 * - recherche par pseudo exact ou par début de pseudo, 3 caractères minimum, jamais par e-mail ;
 * - un blocage, dans un sens ou dans l'autre, coupe l'amitié, cache le statut et interdit les
 *   nouvelles demandes (et, en G4, les invitations) dans les deux sens ;
 * - si l'autre joueur m'a déjà envoyé une demande, « demander en ami » l'accepte.
 *
 * Limites anti-spam (valeurs de départ, à calibrer) : voir FRIEND_LIMITS.
 */
export const FRIEND_LIMITS = {
  /** Demandes envoyées par heure et par compte. */
  requestsPerHour: 20,
  /** Demandes envoyées encore en attente. */
  maxPendingOutgoing: 50,
  /** Délai minimal entre deux demandes vers le même joueur (après une annulation, par ex.). */
  sameTargetDelayHours: 24,
  /** Après un refus, pas de nouvelle demande vers ce joueur pendant ce délai. */
  refusalCooldownDays: 7,
  /** Amis au plus par compte. */
  maxFriends: 200,
  /** Recherche : longueur minimale et nombre de résultats. */
  searchMinLength: 3,
  searchMaxResults: 20,
} as const;

export type FriendErrorCode =
  | 'not-found'
  | 'self'
  | 'blocked'
  | 'already-friends'
  | 'already-pending'
  | 'recently-refused'
  | 'too-soon'
  | 'rate-limited'
  | 'too-many-pending'
  | 'too-many-friends'
  | 'no-request'
  | 'not-friends'
  | 'query-too-short';

export class FriendError extends Error {
  constructor(
    readonly code: FriendErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'FriendError';
  }
}

const MESSAGES: Record<FriendErrorCode, string> = {
  'not-found': 'Joueur introuvable.',
  self: 'Tu ne peux pas t’ajouter toi-même.',
  // Volontairement neutre : on ne révèle pas qui a bloqué qui.
  blocked: 'Impossible d’envoyer une demande à ce joueur.',
  'already-friends': 'Vous êtes déjà amis.',
  'already-pending': 'Ta demande est déjà en attente.',
  'recently-refused': 'Ce joueur a refusé ta demande récemment. Réessaie plus tard.',
  'too-soon': 'Tu as déjà envoyé une demande à ce joueur aujourd’hui. Réessaie demain.',
  'rate-limited': 'Trop de demandes envoyées en une heure. Réessaie plus tard.',
  'too-many-pending': 'Trop de demandes en attente. Annule-en quelques-unes.',
  'too-many-friends': 'Nombre maximal d’amis atteint.',
  'no-request': 'Aucune demande à traiter.',
  'not-friends': 'Vous n’êtes pas amis.',
  'query-too-short': 'Tape au moins 3 caractères du pseudo.',
};

const fail = (code: FriendErrorCode): never => {
  throw new FriendError(code, MESSAGES[code]);
};

export type Relation =
  'self' | 'friend' | 'outgoing' | 'incoming' | 'blocked-by-me' | 'blocked-me' | 'none';

export interface PlayerSummary {
  id: string;
  pseudo: string;
  avatar: string;
}

type Db = Pool | PoolClient;
const pair = (a: string, b: string): [string, string] => (a < b ? [a, b] : [b, a]);

export class FriendsService {
  constructor(private readonly pool: Pool) {}

  async relation(me: string, other: string, db: Db = this.pool): Promise<Relation> {
    if (me === other) return 'self';
    const blocks = await db.query<{ blocker_id: string }>(
      `SELECT blocker_id FROM user_blocks
        WHERE (blocker_id = $1 AND blocked_id = $2) OR (blocker_id = $2 AND blocked_id = $1)`,
      [me, other],
    );
    if (blocks.rows.some((r) => r.blocker_id === me)) return 'blocked-by-me';
    if (blocks.rowCount) return 'blocked-me';
    const [lo, hi] = pair(me, other);
    const f = await db.query<{ state: string; requester_id: string }>(
      'SELECT state, requester_id FROM friendships WHERE user_low = $1 AND user_high = $2',
      [lo, hi],
    );
    const row = f.rows[0];
    if (!row) return 'none';
    if (row.state === 'accepted') return 'friend';
    return row.requester_id === me ? 'outgoing' : 'incoming';
  }

  async isBlockedEitherWay(a: string, b: string): Promise<boolean> {
    const r = await this.pool.query(
      `SELECT 1 FROM user_blocks
        WHERE (blocker_id = $1 AND blocked_id = $2) OR (blocker_id = $2 AND blocked_id = $1)`,
      [a, b],
    );
    return (r.rowCount ?? 0) > 0;
  }

  /** Amis acceptés (identifiants). */
  async friendIds(userId: string): Promise<string[]> {
    const r = await this.pool.query<{ id: string }>(
      `SELECT CASE WHEN user_low = $1 THEN user_high ELSE user_low END AS id
         FROM friendships WHERE (user_low = $1 OR user_high = $1) AND state = 'accepted'`,
      [userId],
    );
    return r.rows.map((row) => row.id);
  }

  /**
   * Recherche par pseudo (exact ou début), insensible à la casse, 3 caractères minimum. Exclut
   * soi-même, les comptes supprimés et les joueurs qui m'ont bloqué. Jamais par e-mail.
   */
  async search(me: string, query: string): Promise<(PlayerSummary & { relation: Relation })[]> {
    const q = query.trim().toLowerCase();
    if ([...q].length < FRIEND_LIMITS.searchMinLength) fail('query-too-short');
    const pattern = `${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const r = await this.pool.query<{ id: string; pseudo: string; avatar: string }>(
      `SELECT u.id, u."displayUsername" AS pseudo, u.avatar FROM "user" u
        WHERE u.username LIKE $2 ESCAPE '\\' AND u.id <> $1 AND u."accountState" = 'active'
          AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE b.blocker_id = u.id AND b.blocked_id = $1)
        ORDER BY (u.username = $3) DESC, u.username
        LIMIT $4`,
      [me, pattern, q, FRIEND_LIMITS.searchMaxResults],
    );
    const out = [];
    for (const row of r.rows) out.push({ ...row, relation: await this.relation(me, row.id) });
    return out;
  }

  /** Demande d'ami ; si l'autre m'a déjà demandé, l'amitié est acceptée. */
  async request(me: string, other: string): Promise<'requested' | 'accepted'> {
    return this.tx(async (db) => {
      const target = await db.query(
        `SELECT 1 FROM "user" WHERE id = $1 AND "accountState" = 'active'`,
        [other],
      );
      if (!target.rowCount) fail('not-found');
      const rel = await this.relation(me, other, db);
      if (rel === 'self') fail('self');
      if (rel === 'blocked-by-me' || rel === 'blocked-me') fail('blocked');
      if (rel === 'friend') fail('already-friends');
      if (rel === 'outgoing') fail('already-pending');
      if (rel === 'incoming') {
        await this.ensureRoomForFriend(db, me);
        await this.ensureRoomForFriend(db, other);
        const [lo, hi] = pair(me, other);
        await db.query(
          `UPDATE friendships SET state = 'accepted', accepted_at = now()
            WHERE user_low = $1 AND user_high = $2`,
          [lo, hi],
        );
        return 'accepted';
      }
      const refused = await db.query(
        `SELECT 1 FROM friend_refusals WHERE sender_id = $1 AND receiver_id = $2
            AND refused_at > now() - make_interval(days => $3)`,
        [me, other, FRIEND_LIMITS.refusalCooldownDays],
      );
      if (refused.rowCount) fail('recently-refused');
      const recentSame = await db.query(
        `SELECT 1 FROM friend_request_log WHERE sender_id = $1 AND receiver_id = $2
            AND created_at > now() - make_interval(hours => $3)`,
        [me, other, FRIEND_LIMITS.sameTargetDelayHours],
      );
      if (recentSame.rowCount) fail('too-soon');
      const lastHour = await db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM friend_request_log
          WHERE sender_id = $1 AND created_at > now() - interval '1 hour'`,
        [me],
      );
      if ((lastHour.rows[0]?.n ?? 0) >= FRIEND_LIMITS.requestsPerHour) fail('rate-limited');
      const pending = await db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM friendships WHERE requester_id = $1 AND state = 'pending'`,
        [me],
      );
      if ((pending.rows[0]?.n ?? 0) >= FRIEND_LIMITS.maxPendingOutgoing) fail('too-many-pending');
      await this.ensureRoomForFriend(db, me);
      const [lo, hi] = pair(me, other);
      await db.query(
        `INSERT INTO friendships (user_low, user_high, requester_id, state) VALUES ($1, $2, $3, 'pending')`,
        [lo, hi, me],
      );
      await db.query('INSERT INTO friend_request_log (sender_id, receiver_id) VALUES ($1, $2)', [
        me,
        other,
      ]);
      return 'requested';
    });
  }

  async accept(me: string, other: string): Promise<void> {
    await this.tx(async (db) => {
      if ((await this.relation(me, other, db)) !== 'incoming') fail('no-request');
      await this.ensureRoomForFriend(db, me);
      await this.ensureRoomForFriend(db, other);
      const [lo, hi] = pair(me, other);
      await db.query(
        `UPDATE friendships SET state = 'accepted', accepted_at = now()
          WHERE user_low = $1 AND user_high = $2`,
        [lo, hi],
      );
    });
  }

  /** Refus : la demande disparaît et l'émetteur ne peut pas redemander pendant 7 jours. */
  async decline(me: string, other: string): Promise<void> {
    await this.tx(async (db) => {
      if ((await this.relation(me, other, db)) !== 'incoming') fail('no-request');
      const [lo, hi] = pair(me, other);
      await db.query('DELETE FROM friendships WHERE user_low = $1 AND user_high = $2', [lo, hi]);
      await db.query(
        `INSERT INTO friend_refusals (sender_id, receiver_id) VALUES ($1, $2)
         ON CONFLICT (sender_id, receiver_id) DO UPDATE SET refused_at = now()`,
        [other, me],
      );
    });
  }

  async cancel(me: string, other: string): Promise<void> {
    await this.tx(async (db) => {
      if ((await this.relation(me, other, db)) !== 'outgoing') fail('no-request');
      const [lo, hi] = pair(me, other);
      await db.query('DELETE FROM friendships WHERE user_low = $1 AND user_high = $2', [lo, hi]);
    });
  }

  async remove(me: string, other: string): Promise<void> {
    await this.tx(async (db) => {
      if ((await this.relation(me, other, db)) !== 'friend') fail('not-friends');
      const [lo, hi] = pair(me, other);
      await db.query('DELETE FROM friendships WHERE user_low = $1 AND user_high = $2', [lo, hi]);
    });
  }

  /** Blocage : supprime toute relation (amitié ou demande) entre les deux joueurs. */
  async block(me: string, other: string): Promise<void> {
    if (me === other) fail('self');
    await this.tx(async (db) => {
      const target = await db.query('SELECT 1 FROM "user" WHERE id = $1', [other]);
      if (!target.rowCount) fail('not-found');
      const [lo, hi] = pair(me, other);
      await db.query('DELETE FROM friendships WHERE user_low = $1 AND user_high = $2', [lo, hi]);
      await db.query(
        'INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [me, other],
      );
    });
  }

  async unblock(me: string, other: string): Promise<void> {
    await this.pool.query('DELETE FROM user_blocks WHERE blocker_id = $1 AND blocked_id = $2', [
      me,
      other,
    ]);
  }

  /** Listes de l'écran « Amis ». */
  async lists(me: string) {
    const friends = await this.pool.query<PlayerSummary & { since: Date }>(
      `SELECT u.id, u."displayUsername" AS pseudo, u.avatar, f.accepted_at AS since
         FROM friendships f JOIN "user" u
           ON u.id = CASE WHEN f.user_low = $1 THEN f.user_high ELSE f.user_low END
        WHERE (f.user_low = $1 OR f.user_high = $1) AND f.state = 'accepted'
        ORDER BY lower(u."displayUsername")`,
      [me],
    );
    const pending = await this.pool.query<PlayerSummary & { at: Date; incoming: boolean }>(
      `SELECT u.id, u."displayUsername" AS pseudo, u.avatar, f.created_at AS at,
              (f.requester_id <> $1) AS incoming
         FROM friendships f JOIN "user" u
           ON u.id = CASE WHEN f.user_low = $1 THEN f.user_high ELSE f.user_low END
        WHERE (f.user_low = $1 OR f.user_high = $1) AND f.state = 'pending'
        ORDER BY f.created_at DESC`,
      [me],
    );
    const blocked = await this.pool.query<PlayerSummary>(
      `SELECT u.id, u."displayUsername" AS pseudo, u.avatar FROM user_blocks b
         JOIN "user" u ON u.id = b.blocked_id WHERE b.blocker_id = $1
        ORDER BY b.created_at DESC`,
      [me],
    );
    const strip = (r: PlayerSummary & { at: Date; incoming: boolean }) => ({
      id: r.id,
      pseudo: r.pseudo,
      avatar: r.avatar,
      at: r.at,
    });
    return {
      friends: friends.rows,
      incoming: pending.rows.filter((r) => r.incoming).map(strip),
      outgoing: pending.rows.filter((r) => !r.incoming).map(strip),
      blocked: blocked.rows,
    };
  }

  /** Purge du journal anti-spam (au-delà de 30 jours). */
  async sweep(): Promise<void> {
    await this.pool.query(
      `DELETE FROM friend_request_log WHERE created_at < now() - interval '30 days'`,
    );
    await this.pool.query(
      `DELETE FROM friend_refusals WHERE refused_at < now() - interval '30 days'`,
    );
  }

  private async ensureRoomForFriend(db: Db, userId: string): Promise<void> {
    const r = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM friendships
        WHERE (user_low = $1 OR user_high = $1) AND state = 'accepted'`,
      [userId],
    );
    if ((r.rows[0]?.n ?? 0) >= FRIEND_LIMITS.maxFriends) fail('too-many-friends');
  }

  private async tx<T>(fn: (db: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const out = await fn(client);
      await client.query('COMMIT');
      return out;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }
}
