import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type { ServerMessage } from '@jeux/protocol';
import type { PresenceHub } from '../friends/presence.js';
import type { FriendsService } from '../friends/service.js';
import type { Room, RoomRegistry } from '../rooms.js';

/**
 * Parties entre amis (phase 3, G4) : invitations vers une salle privée.
 *
 * - Un membre (connecté à un compte) d'une salle pas encore commencée invite un ou plusieurs
 *   AMIS. Bloqués ou non-amis : impossible.
 * - L'invitation est gardée en base : un ami connecté la reçoit tout de suite (WebSocket), un
 *   ami hors ligne la voit à son retour (cloche de l'accueil).
 * - Elle expire au bout de INVITE_LIMITS.ttlMs sans réponse (« ignorée ») ; l'hôte est prévenu.
 * - File des sièges : le premier qui accepte est servi (une place lui est réservée le temps
 *   d'arriver) ; quand il n'y a plus de place, un acceptant de trop est REFUSÉ avec un message
 *   clair (« too-late »). Aucun mode spectateur : choix documenté, stable. On n'écrase jamais
 *   un siège pris.
 * - Un ami déjà en partie garde son invitation (on ne l'arrache pas à sa partie) ; il ne peut
 *   l'accepter qu'une fois sa partie terminée (jamais deux parties en cours à la fois).
 * - Le code de salle de l'étape E reste valable pour les non-amis et les invités.
 */
export const INVITE_LIMITS = {
  /** Durée de validité d'une invitation sans réponse (à calibrer). */
  ttlMs: 10 * 60_000,
  /** Délai pour rejoindre la salle après avoir accepté (place réservée). */
  reservationMs: 60_000,
  /** Invitations en attente au plus par salle. */
  maxPendingPerRoom: 10,
  /** Les invitations reçues restent listées ce temps (même expirées, avec la raison). */
  listForHours: 24,
} as const;

export type InviteState =
  'pending' | 'accepted' | 'declined' | 'expired' | 'cancelled' | 'too-late';

export type InviteErrorCode =
  | 'room-gone'
  | 'not-member'
  | 'started'
  | 'not-friend'
  | 'already-invited'
  | 'too-many'
  | 'not-found'
  | 'expired'
  | 'not-pending'
  | 'too-late'
  | 'already-playing'
  | 'blocked';

const MESSAGES: Record<InviteErrorCode, string> = {
  'room-gone': 'Cette salle n’existe plus.',
  'not-member': 'Tu n’es pas dans cette salle.',
  started: 'La partie a déjà commencé.',
  'not-friend': 'On ne peut inviter que ses amis.',
  'already-invited': 'Déjà invité dans cette salle.',
  'too-many': 'Trop d’invitations en attente pour cette salle.',
  'not-found': 'Invitation introuvable.',
  expired: 'Cette invitation a expiré.',
  'not-pending': 'Cette invitation n’est plus en attente.',
  'too-late': 'Trop tard : toutes les places de cette salle sont prises.',
  'already-playing': 'Tu as déjà une partie en cours. Termine-la avant de rejoindre tes amis.',
  blocked: 'Cette invitation n’est plus valable.',
};

export class InviteError extends Error {
  constructor(readonly code: InviteErrorCode) {
    super(MESSAGES[code]);
    this.name = 'InviteError';
  }
}

const fail = (code: InviteErrorCode): never => {
  throw new InviteError(code);
};

export interface ReceivedInvite {
  id: string;
  fromPseudo: string;
  game: 'chess' | 'ludo';
  code: string;
  state: InviteState;
  expiresAt: string;
  /** Ce qui attend l'invité s'il accepte maintenant. */
  availability: 'open' | 'expired' | 'room-gone' | 'started' | 'full' | 'answered';
}

interface InviteRow {
  id: string;
  room_code: string;
  room_id: string;
  game: 'chess' | 'ludo';
  inviter_id: string;
  invitee_id: string;
  state: InviteState;
  expires_at: Date;
}

export class InvitesService {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    private readonly pool: Pool,
    private readonly registry: RoomRegistry,
    private readonly presence: PresenceHub,
    private readonly friends: FriendsService,
  ) {}

  /** Invite des amis dans une salle dont je suis membre ; résultat par invité. */
  async create(
    me: string,
    code: string,
    userIds: string[],
  ): Promise<{ userId: string; ok: boolean; error?: string; message?: string }[]> {
    const room = this.registry.get(code) ?? fail('room-gone');
    if (!room.hasMember(me)) fail('not-member');
    if (room.isStarted) fail('started');
    const inviter = await this.pool.query<{ pseudo: string }>(
      `SELECT "displayUsername" AS pseudo FROM "user" WHERE id = $1`,
      [me],
    );
    const fromPseudo = inviter.rows[0]?.pseudo ?? 'Un ami';
    const results = [];
    for (const userId of [...new Set(userIds)].slice(0, INVITE_LIMITS.maxPendingPerRoom)) {
      try {
        if ((await this.friends.relation(me, userId)) !== 'friend') fail('not-friend');
        const pending = await this.pool.query<{ invitee_id: string }>(
          `SELECT invitee_id FROM room_invites
            WHERE room_id = $1 AND state = 'pending' AND expires_at > now()`,
          [room.roomId],
        );
        if (pending.rows.some((r) => r.invitee_id === userId)) fail('already-invited');
        if (pending.rows.length >= INVITE_LIMITS.maxPendingPerRoom) fail('too-many');
        const id = randomUUID();
        const expiresAt = new Date(Date.now() + INVITE_LIMITS.ttlMs);
        await this.pool.query(
          `INSERT INTO room_invites (id, room_code, room_id, game, inviter_id, invitee_id, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [id, room.code, room.roomId, room.game, me, userId, expiresAt],
        );
        this.scheduleExpiry(id, room, userId);
        this.presence.notify(userId, {
          type: 'invitation',
          id,
          fromPseudo,
          game: room.game,
          code: room.code,
          expiresAt: expiresAt.getTime(),
        });
        this.presence.notify(userId, { type: 'invitations_changed' });
        results.push({ userId, ok: true });
      } catch (err) {
        if (!(err instanceof InviteError)) throw err;
        results.push({ userId, ok: false, error: err.code, message: err.message });
      }
    }
    await this.broadcastRoom(room);
    return results;
  }

  /** Invitations reçues (24 h), avec ce qui attend l'invité s'il accepte maintenant. */
  async received(me: string): Promise<ReceivedInvite[]> {
    const r = await this.pool.query<InviteRow & { from_pseudo: string }>(
      `SELECT i.*, u."displayUsername" AS from_pseudo FROM room_invites i
         JOIN "user" u ON u.id = i.inviter_id
        WHERE i.invitee_id = $1 AND i.dismissed_at IS NULL
          AND i.created_at > now() - make_interval(hours => $2)
          AND NOT EXISTS (SELECT 1 FROM user_blocks b
            WHERE (b.blocker_id = i.inviter_id AND b.blocked_id = i.invitee_id)
               OR (b.blocker_id = i.invitee_id AND b.blocked_id = i.inviter_id))
        ORDER BY i.created_at DESC LIMIT 50`,
      [me, INVITE_LIMITS.listForHours],
    );
    return r.rows.map((row) => ({
      id: row.id,
      fromPseudo: row.from_pseudo,
      game: row.game,
      code: row.room_code,
      state: this.effectiveState(row),
      expiresAt: row.expires_at.toISOString(),
      availability: this.availability(row),
    }));
  }

  /** Accepter : place réservée si la salle en a encore une, sinon « trop tard ». */
  async accept(me: string, id: string): Promise<{ code: string; game: 'chess' | 'ludo' }> {
    const row = await this.load(me, id);
    if (row.state !== 'pending') fail('not-pending');
    if (row.expires_at.getTime() <= Date.now()) {
      await this.setState(row, 'expired');
      fail('expired');
    }
    if (await this.friends.isBlockedEitherWay(me, row.inviter_id)) fail('blocked');
    const room = this.roomOf(row);
    if (!room) {
      await this.setState(row, 'expired');
      fail('room-gone');
    }
    const active = this.registry.activeRoomOf(me);
    if (active && active !== room) fail('already-playing');
    if (room?.isStarted || !room?.reserve(me, INVITE_LIMITS.reservationMs)) {
      await this.setState(row, 'too-late');
      if (room) await this.broadcastRoom(room);
      fail('too-late');
    }
    const live = room as Room;
    live.onReservationLost = (userId) => void this.reservationLost(live, userId);
    const rank = await this.pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM room_invites WHERE room_id = $1 AND state = 'accepted'`,
      [row.room_id],
    );
    await this.setState(row, 'accepted', (rank.rows[0]?.n ?? 0) + 1);
    await this.broadcastRoom(live);
    return { code: row.room_code, game: row.game };
  }

  async decline(me: string, id: string): Promise<void> {
    const row = await this.load(me, id);
    if (row.state !== 'pending') fail('not-pending');
    await this.setState(row, 'declined');
    const room = this.roomOf(row);
    if (room) await this.broadcastRoom(room);
  }

  /** Effacer une invitation de sa liste (expirée, refusée, salle disparue…). */
  async dismiss(me: string, id: string): Promise<void> {
    await this.pool.query(
      `UPDATE room_invites SET dismissed_at = now() WHERE id = $1 AND invitee_id = $2`,
      [id, me],
    );
  }

  /** Annulation par celui qui a invité. */
  async cancel(me: string, id: string): Promise<void> {
    const r = await this.pool.query<InviteRow>(
      `SELECT * FROM room_invites WHERE id = $1 AND inviter_id = $2`,
      [id, me],
    );
    const row = r.rows[0] ?? fail('not-found');
    if (row.state !== 'pending') fail('not-pending');
    await this.setState(row, 'cancelled');
    this.presence.notify(row.invitee_id, { type: 'invitations_changed' });
    const room = this.roomOf(row);
    if (room) await this.broadcastRoom(room);
  }

  /** Invitations d'une salle, pour ses membres (l'hôte voit la file). */
  async forRoom(me: string, code: string) {
    const room = this.registry.get(code) ?? fail('room-gone');
    if (!room.hasMember(me)) fail('not-member');
    return this.roomInvites(room);
  }

  // ------------------------------------------------------------------------------------------

  private async roomInvites(room: Room) {
    const r = await this.pool.query<InviteRow & { pseudo: string; accept_rank: number | null }>(
      `SELECT i.*, u."displayUsername" AS pseudo FROM room_invites i
         JOIN "user" u ON u.id = i.invitee_id
        WHERE i.room_id = $1 ORDER BY i.created_at LIMIT 50`,
      [room.roomId],
    );
    return r.rows.map((row) => ({
      id: row.id,
      pseudo: row.pseudo,
      state: this.effectiveState(row),
      rank: row.accept_rank,
    }));
  }

  private async broadcastRoom(room: Room): Promise<void> {
    const invites = await this.roomInvites(room);
    const message: ServerMessage = { type: 'room_invites', code: room.code, invites };
    room.notifyMembers(message);
  }

  private async load(me: string, id: string): Promise<InviteRow> {
    if (!/^[0-9a-f-]{36}$/.test(id)) fail('not-found');
    const r = await this.pool.query<InviteRow>(
      `SELECT * FROM room_invites WHERE id = $1 AND invitee_id = $2`,
      [id, me],
    );
    return r.rows[0] ?? fail('not-found');
  }

  private async setState(row: InviteRow, state: InviteState, rank?: number): Promise<void> {
    await this.pool.query(
      `UPDATE room_invites SET state = $2, responded_at = now(), accept_rank = COALESCE($3, accept_rank)
        WHERE id = $1`,
      [row.id, state, rank ?? null],
    );
    row.state = state;
    const t = this.timers.get(row.id);
    if (t && state !== 'pending') {
      clearTimeout(t);
      this.timers.delete(row.id);
    }
  }

  private roomOf(row: InviteRow): Room | null {
    const room = this.registry.get(row.room_code);
    return room && room.roomId === row.room_id ? room : null;
  }

  private effectiveState(row: InviteRow): InviteState {
    return row.state === 'pending' && row.expires_at.getTime() <= Date.now()
      ? 'expired'
      : row.state;
  }

  private availability(row: InviteRow): ReceivedInvite['availability'] {
    const state = this.effectiveState(row);
    if (state === 'expired') return 'expired';
    if (state !== 'pending') return 'answered';
    const room = this.roomOf(row);
    if (!room) return 'room-gone';
    if (room.isStarted) return 'started';
    if (room.seatsLeft() <= 0) return 'full';
    return 'open';
  }

  private scheduleExpiry(id: string, room: Room, invitee: string): void {
    const timer = setTimeout(() => {
      this.timers.delete(id);
      void (async () => {
        const r = await this.pool.query(
          `UPDATE room_invites SET state = 'expired', responded_at = now()
            WHERE id = $1 AND state = 'pending'`,
          [id],
        );
        if (!r.rowCount) return;
        this.presence.notify(invitee, { type: 'invitations_changed' });
        if (!room.disposed) await this.broadcastRoom(room);
      })().catch((err: unknown) => console.error(`[invitations] ${(err as Error).message}`));
    }, INVITE_LIMITS.ttlMs);
    timer.unref?.();
    this.timers.set(id, timer);
  }

  /** L'ami a accepté mais n'est pas arrivé à temps : sa place est rendue, l'hôte le voit. */
  private async reservationLost(room: Room, userId: string): Promise<void> {
    await this.pool.query(
      `UPDATE room_invites SET state = 'expired', responded_at = now()
        WHERE room_id = $1 AND invitee_id = $2 AND state = 'accepted'`,
      [room.roomId, userId],
    );
    await this.broadcastRoom(room);
  }

  /** Arrêt du serveur : plus de minuteries. */
  dispose(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }
}
