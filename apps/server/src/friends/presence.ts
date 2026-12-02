import type { Pool } from 'pg';
import type { ServerMessage } from '@jeux/protocol';
import type { FriendsService } from './service.js';

/**
 * Présence en temps réel (phase 3, G3), en mémoire (un seul processus Node, aucune base).
 *
 * Statut brut d'un compte : hors ligne (aucune connexion WebSocket), en ligne, ou en partie
 * (siège dans une partie commencée et non terminée ; on dit seulement « échecs » ou « Ludo »,
 * jamais le plateau). Ce que voit un autre joueur dépend de la confidentialité choisie :
 * - « everyone » : tout le monde (amis, et résultats de recherche) ;
 * - « friends » (défaut) : les amis seulement ;
 * - « invisible » : personne — le joueur paraît hors ligne, même en partie.
 * Un blocage, dans un sens ou dans l'autre, cache toujours le statut.
 *
 * Diffusion : à chaque changement de statut d'un compte, ses amis connectés reçoivent un message
 * `presence` (rien n'est envoyé si ce qu'ils voient ne change pas).
 */
export type RawStatus = 'offline' | 'online' | 'in-game';
export type Visibility = 'everyone' | 'friends' | 'invisible';
export interface VisibleStatus {
  status: RawStatus;
  game?: 'chess' | 'ludo';
}

export interface PresenceConn {
  send(message: ServerMessage): void;
}

export class PresenceHub {
  private readonly conns = new Map<string, Set<PresenceConn>>();
  /** Dernier statut visible envoyé à chaque ami : clé `${ami}>${compte}`. */
  private readonly sent = new Map<string, string>();
  /** Diffusions effectuées (mesure du test de charge). */
  broadcasts = 0;

  constructor(
    private readonly pool: Pool,
    private readonly friends: FriendsService,
    /** Partie en cours d'un compte (fournie par le registre des salles). */
    private readonly activeGameOf: (userId: string) => 'chess' | 'ludo' | null,
  ) {}

  add(userId: string, conn: PresenceConn): void {
    const set = this.conns.get(userId) ?? new Set();
    set.add(conn);
    this.conns.set(userId, set);
    if (set.size === 1) {
      // Il relit sa liste en HTTP en arrivant : on repart de zéro pour ce qu'il a reçu.
      this.forgetViewer(userId);
      this.changed([userId]);
    }
  }

  remove(userId: string, conn: PresenceConn): void {
    const set = this.conns.get(userId);
    if (!set?.delete(conn)) return;
    if (set.size === 0) {
      this.conns.delete(userId);
      this.forgetViewer(userId);
      this.changed([userId]);
    }
  }

  private forgetViewer(viewer: string): void {
    const prefix = `${viewer}>`;
    for (const k of this.sent.keys()) if (k.startsWith(prefix)) this.sent.delete(k);
  }

  isConnected(userId: string): boolean {
    return this.conns.has(userId);
  }

  raw(userId: string): VisibleStatus {
    if (!this.conns.has(userId)) return { status: 'offline' };
    const game = this.activeGameOf(userId);
    return game ? { status: 'in-game', game } : { status: 'online' };
  }

  /** Statut de `target` tel que le voit `viewer`. */
  async visibleTo(viewer: string, target: string): Promise<VisibleStatus> {
    const [map] = await this.visibleToMany(viewer, [target]);
    return map ?? { status: 'offline' };
  }

  async visibleToMany(viewer: string, targets: string[]): Promise<VisibleStatus[]> {
    if (targets.length === 0) return [];
    const r = await this.pool.query<{
      id: string;
      visibility: Visibility;
      friend: boolean;
      blocked: boolean;
    }>(
      `SELECT u.id, u."statusVisibility" AS visibility,
              EXISTS (SELECT 1 FROM friendships f WHERE f.state = 'accepted'
                AND ((f.user_low = $1 AND f.user_high = u.id) OR (f.user_high = $1 AND f.user_low = u.id))) AS friend,
              EXISTS (SELECT 1 FROM user_blocks b WHERE (b.blocker_id = $1 AND b.blocked_id = u.id)
                OR (b.blocker_id = u.id AND b.blocked_id = $1)) AS blocked
         FROM "user" u WHERE u.id = ANY($2)`,
      [viewer, targets],
    );
    const byId = new Map(r.rows.map((row) => [row.id, row]));
    return targets.map((t) => {
      const row = byId.get(t);
      if (!row || !canSee(row.visibility, row.friend, row.blocked)) return { status: 'offline' };
      return this.raw(t);
    });
  }

  /** Envoie un message à toutes les connexions d'un compte. */
  notify(userId: string, message: ServerMessage): void {
    for (const c of this.conns.get(userId) ?? []) c.send(message);
  }

  /**
   * Le statut (ou la confidentialité) de ces comptes a peut-être changé : chaque ami connecté
   * reçoit le nouveau statut visible, s'il diffère du dernier envoyé.
   */
  changed(userIds: string[]): void {
    for (const id of userIds) {
      void this.broadcast(id).catch((err: unknown) => {
        console.error(`[présence] diffusion impossible : ${(err as Error).message}`);
      });
    }
  }

  /** Une relation a changé (ami ajouté, retiré, bloqué) : chacun recalcule ce qu'il voit. */
  relationChanged(a: string, b: string): void {
    this.sent.delete(`${a}>${b}`);
    this.sent.delete(`${b}>${a}`);
    this.notify(a, { type: 'friends_changed' });
    this.notify(b, { type: 'friends_changed' });
    this.changed([a, b]);
  }

  private async broadcast(userId: string): Promise<void> {
    const friendIds = (await this.friends.friendIds(userId)).filter((f) => this.conns.has(f));
    if (friendIds.length === 0) return;
    const vis = await this.pool.query<{ visibility: Visibility }>(
      `SELECT "statusVisibility" AS visibility FROM "user" WHERE id = $1`,
      [userId],
    );
    const visibility = vis.rows[0]?.visibility ?? 'invisible';
    const status: VisibleStatus = canSee(visibility, true, false)
      ? this.raw(userId)
      : { status: 'offline' };
    const key = JSON.stringify(status);
    for (const friend of friendIds) {
      const k = `${friend}>${userId}`;
      if (this.sent.get(k) === key) continue;
      this.sent.set(k, key);
      this.broadcasts++;
      this.notify(friend, { type: 'presence', userId, ...status });
    }
  }
}

export function canSee(visibility: Visibility, friend: boolean, blocked: boolean): boolean {
  if (blocked || visibility === 'invisible') return false;
  return visibility === 'everyone' || friend;
}
