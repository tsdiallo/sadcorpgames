import { randomBytes, randomInt } from 'node:crypto';
import {
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  TIMINGS,
  type ClientMessage,
  type ErrorCode,
  type InvalidReason,
  type Seat,
  type SeatInfo,
  type ServerMessage,
} from '@jeux/protocol';

/**
 * Salles en mémoire (aucune base : salles éphémères en LAN). Une salle garde ses membres par
 * `playerId` (aléatoire, attribué par le serveur). Un membre déconnecté garde son siège pendant
 * TIMINGS.seatGrace (3 min) ; au-delà, la salle applique sa règle (échecs : partie interrompue ;
 * Ludo : siège repris par l'IA). Une salle vide ou inactive depuis 15 min est détruite.
 */

export interface Connection {
  readonly id: number;
  readonly ip: string;
  send(message: ServerMessage): void;
}

export interface Member {
  playerId: string;
  seat: Seat;
  displayName: string;
  conn: Connection | null;
  graceTimer: ReturnType<typeof setTimeout> | null;
}

export type JoinResult = { ok: true; member: Member } | { ok: false; error: ErrorCode };

export type GameMessage = Exclude<ClientMessage, { type: 'create_room' | 'join_room' | 'pong' }>;

export abstract class Room {
  readonly members: Member[] = [];
  lastActivity = Date.now();
  disposed = false;
  protected started = false;
  private turnTimer: ReturnType<typeof setTimeout> | null = null;
  private warnTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    readonly code: string,
    readonly game: 'chess' | 'ludo',
  ) {}

  /** Sièges que des humains peuvent occuper, dans l'ordre d'attribution. */
  protected abstract humanSeats(): Seat[];
  protected abstract seatName(seat: Seat): string;
  /** Appelé quand tous les humains attendus sont là. */
  protected abstract start(): void;
  /** État de jeu à diffuser (null avant le démarrage). */
  protected abstract gameState(): unknown;
  /** Siège dont c'est le tour (null : personne / partie finie). */
  protected abstract seatToPlay(): Seat | null;
  abstract handle(member: Member, message: GameMessage): void;
  /** Un siège a dépassé le délai de grâce ou d'inactivité. */
  protected abstract onSeatLost(member: Member, reason: 'disconnected' | 'inactive'): void;
  abstract isOver(): boolean;
  /** Sièges tenus par l'IA (Ludo). */
  protected aiSeats(): Seat[] {
    return [];
  }

  // -------------------------------------------------------------------------
  // Membres

  join(conn: Connection, playerId?: string): JoinResult {
    this.touch();
    if (playerId) {
      const existing = this.members.find((m) => m.playerId === playerId);
      if (existing) {
        // Un siège encore tenu par une connexion active ne peut pas être repris (autre onglet).
        if (existing.conn && existing.conn.id !== conn.id)
          return { ok: false, error: 'seat-taken' };
        this.attach(existing, conn);
        return { ok: true, member: existing };
      }
    }
    const taken = new Set(this.members.map((m) => m.seat));
    const free = this.humanSeats().find((s) => !taken.has(s));
    if (!free || this.started) return { ok: false, error: 'room-full' };
    const member: Member = {
      playerId: randomBytes(16).toString('hex'),
      seat: free,
      displayName: this.seatName(free),
      conn: null,
      graceTimer: null,
    };
    this.members.push(member);
    this.attach(member, conn);
    if (!this.started && this.members.length === this.humanSeats().length) {
      this.started = true;
      this.start();
      this.broadcast({ type: 'game_started', code: this.code });
      this.broadcastRoomState();
      this.broadcastState();
      this.armTurnTimer();
    }
    return { ok: true, member };
  }

  private attach(member: Member, conn: Connection): void {
    const reconnect =
      member.conn === null && this.members.includes(member) && member.graceTimer !== null;
    if (member.graceTimer) clearTimeout(member.graceTimer);
    member.graceTimer = null;
    member.conn = conn;
    if (reconnect) this.broadcast({ type: 'opponent_reconnected', seat: member.seat }, member);
    this.broadcastRoomState();
    if (this.started) this.sendState(member);
  }

  /** Départ volontaire : le siège est libéré comme après le délai de grâce. */
  leave(member: Member): void {
    this.touch();
    member.conn = null;
    if (!this.started || this.isOver()) {
      this.removeMember(member);
      this.broadcastRoomState();
      return;
    }
    this.broadcast({ type: 'opponent_disconnected', seat: member.seat }, member);
    this.loseSeat(member, 'disconnected');
  }

  /** Connexion perdue : siège gardé TIMINGS.seatGrace. */
  disconnect(member: Member): void {
    if (member.conn === null) return;
    member.conn = null;
    if (!this.started) {
      this.removeMember(member);
      this.broadcastRoomState();
      return;
    }
    if (this.isOver()) {
      this.broadcastRoomState();
      return;
    }
    this.broadcast({ type: 'opponent_disconnected', seat: member.seat }, member);
    this.broadcastRoomState();
    member.graceTimer = setTimeout(() => {
      member.graceTimer = null;
      if (member.conn === null && !this.disposed) this.loseSeat(member, 'disconnected');
    }, TIMINGS.seatGrace);
  }

  private loseSeat(member: Member, reason: 'disconnected' | 'inactive'): void {
    if (member.graceTimer) clearTimeout(member.graceTimer);
    member.graceTimer = null;
    this.onSeatLost(member, reason);
    this.broadcastRoomState();
    this.afterChange();
  }

  protected removeMember(member: Member): void {
    if (member.graceTimer) clearTimeout(member.graceTimer);
    const i = this.members.indexOf(member);
    if (i >= 0) this.members.splice(i, 1);
  }

  get connectedCount(): number {
    return this.members.filter((m) => m.conn !== null).length;
  }

  // -------------------------------------------------------------------------
  // Diffusion

  protected broadcast(message: ServerMessage, except?: Member): void {
    for (const m of this.members) if (m !== except && m.conn) m.conn.send(message);
  }

  protected broadcastRoomState(): void {
    const taken = new Map(this.members.map((m) => [m.seat, m]));
    const seats: SeatInfo[] = [
      ...this.humanSeats().map((seat): SeatInfo => {
        const m = taken.get(seat);
        return {
          seat,
          kind: m ? 'human' : this.aiSeats().includes(seat) ? 'ai' : 'open',
          connected: Boolean(m?.conn),
          displayName: m?.displayName ?? this.seatName(seat),
        };
      }),
      ...this.aiSeats()
        .filter((s) => !this.humanSeats().includes(s))
        .map((seat): SeatInfo => ({
          seat,
          kind: 'ai',
          connected: true,
          displayName: `${this.seatName(seat)} (IA)`,
        })),
    ];
    const waitingFor = this.started ? 0 : this.humanSeats().length - this.members.length;
    for (const m of this.members) {
      m.conn?.send({
        type: 'room_state',
        code: this.code,
        game: this.game,
        you: { playerId: m.playerId, seat: m.seat },
        seats,
        started: this.started,
        waitingFor,
      });
    }
  }

  protected broadcastState(): void {
    const state = this.gameState();
    if (state === null) return;
    this.broadcast({ type: 'game_state', code: this.code, game: this.game, state });
  }

  protected sendState(member: Member): void {
    const state = this.gameState();
    if (state !== null)
      member.conn?.send({ type: 'game_state', code: this.code, game: this.game, state });
  }

  protected reject(member: Member, reason: InvalidReason, message: string): void {
    member.conn?.send({ type: 'invalid_action', reason, message });
    this.sendState(member); // l'état officiel, pour que le client reste cohérent
  }

  /** À appeler après chaque changement d'état validé. */
  protected afterChange(): void {
    this.touch();
    this.broadcastState();
    this.armTurnTimer();
  }

  protected touch(): void {
    this.lastActivity = Date.now();
  }

  // -------------------------------------------------------------------------
  // Inactivité du joueur au trait : avertissement, puis abandon (5 min sans jouer)

  protected armTurnTimer(): void {
    if (this.turnTimer) clearTimeout(this.turnTimer);
    if (this.warnTimer) clearTimeout(this.warnTimer);
    this.turnTimer = this.warnTimer = null;
    if (!this.started || this.isOver()) return;
    const seat = this.seatToPlay();
    const member = this.members.find((m) => m.seat === seat);
    if (!seat || !member) return;
    const warnAfter = TIMINGS.turnInactivity - TIMINGS.turnInactivityWarning;
    this.warnTimer = setTimeout(() => {
      this.broadcast({
        type: 'inactivity_warning',
        seat,
        secondsLeft: Math.round(TIMINGS.turnInactivityWarning / 1000),
      });
    }, warnAfter);
    this.turnTimer = setTimeout(() => {
      if (!this.disposed && this.seatToPlay() === seat) this.loseSeat(member, 'inactive');
    }, TIMINGS.turnInactivity);
  }

  dispose(): void {
    this.disposed = true;
    if (this.turnTimer) clearTimeout(this.turnTimer);
    if (this.warnTimer) clearTimeout(this.warnTimer);
    for (const m of this.members) if (m.graceTimer) clearTimeout(m.graceTimer);
  }
}

// ---------------------------------------------------------------------------
// Registre

export class RoomRegistry {
  private readonly rooms = new Map<string, Room>();

  constructor(
    private readonly factory: (code: string, game: 'chess' | 'ludo', options: unknown) => Room,
  ) {}

  create(game: 'chess' | 'ludo', options: unknown): Room {
    let code = generateCode();
    while (this.rooms.has(code)) code = generateCode();
    const room = this.factory(code, game, options);
    this.rooms.set(code, room);
    return room;
  }

  get(code: string): Room | undefined {
    return this.rooms.get(code);
  }

  get size(): number {
    return this.rooms.size;
  }

  /** Détruit les salles vides ou inactives depuis TIMINGS.roomExpiry. */
  sweep(now = Date.now()): number {
    let removed = 0;
    for (const [code, room] of this.rooms) {
      // Inactive (aucun message, aucun coup) depuis 15 min — ce qui couvre une salle restée vide —,
      // ou plus aucun membre du tout (tous partis avant le début).
      const idle = now - room.lastActivity >= TIMINGS.roomExpiry;
      if (idle || room.members.length === 0) {
        room.dispose();
        this.rooms.delete(code);
        removed++;
      }
    }
    return removed;
  }

  disposeAll(): void {
    for (const room of this.rooms.values()) room.dispose();
    this.rooms.clear();
  }
}

export function generateCode(): string {
  let code = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
  }
  return code;
}
