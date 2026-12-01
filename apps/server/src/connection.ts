import { TIMINGS, parseClientMessage, type ServerMessage } from '@jeux/protocol';
import type { RateLimiter } from './rate-limit.js';
import type { Connection, Member, Room, RoomRegistry } from './rooms.js';

/**
 * Une connexion WebSocket côté serveur : valide chaque message (schéma zod, taille), applique la
 * limitation de débit par IP, et route vers la salle. Indépendant de la bibliothèque `ws` pour
 * être testé sans réseau.
 */
export interface Socket {
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export interface Limits {
  game: RateLimiter;
  rooms: RateLimiter;
}

let nextId = 1;

export class ClientConnection implements Connection {
  readonly id = nextId++;
  private room: Room | null = null;
  private member: Member | null = null;
  private lastPong = Date.now();
  private violations = 0;

  constructor(
    private readonly socket: Socket,
    readonly ip: string,
    private readonly registry: RoomRegistry,
    private readonly limits: Limits,
  ) {}

  send(message: ServerMessage): void {
    try {
      this.socket.send(JSON.stringify(message));
    } catch {
      // socket déjà fermée
    }
  }

  /** Ping applicatif régulier ; une connexion muette depuis 3 intervalles est fermée. */
  ping(now = Date.now()): void {
    if (now - this.lastPong > TIMINGS.pingInterval * 3) {
      this.socket.close(4000, 'Délai dépassé');
      return;
    }
    this.send({ type: 'ping', t: now });
  }

  receive(raw: string): void {
    const parsed = parseClientMessage(raw);
    if (!parsed.ok) {
      this.send({ type: 'error', code: 'bad-message', message: 'Message invalide.' });
      return this.penalize();
    }
    const message = parsed.message;
    if (message.type === 'pong') {
      this.lastPong = Date.now();
      return;
    }

    if (message.type === 'create_room' || message.type === 'join_room') {
      if (!this.limits.rooms.take(this.ip)) {
        this.send({
          type: 'error',
          code: 'rate-limited',
          message: 'Trop de tentatives. Réessaie dans une minute.',
        });
        return this.penalize();
      }
      this.leaveRoom();
      if (message.type === 'create_room') {
        const room = this.registry.create(message.game, message.options);
        const res = room.join(this);
        if (res.ok) {
          this.room = room;
          this.member = res.member;
          this.send({ type: 'room_created', code: room.code, playerId: res.member.playerId });
        }
        return;
      }
      const room = this.registry.get(message.code);
      if (!room) {
        this.send({
          type: 'error',
          code: 'room-not-found',
          message: 'Cette salle n’existe pas (ou plus).',
        });
        return;
      }
      const res = room.join(this, message.playerId);
      if (!res.ok) {
        const text =
          res.error === 'seat-taken'
            ? 'Ce siège est déjà utilisé dans un autre onglet.'
            : 'Cette salle est complète.';
        this.send({ type: 'error', code: res.error, message: text });
        return;
      }
      this.room = room;
      this.member = res.member;
      return;
    }

    if (!this.limits.game.take(this.ip)) {
      this.send({ type: 'error', code: 'rate-limited', message: 'Trop de messages.' });
      return this.penalize();
    }
    if (message.type === 'leave_room') {
      this.leaveRoom();
      return;
    }
    if (!this.room || !this.member) {
      this.send({
        type: 'invalid_action',
        reason: 'not-in-room',
        message: 'Tu n’es dans aucune salle.',
      });
      return;
    }
    this.room.handle(this.member, message);
  }

  /** Fermeture de la socket : le siège est gardé pendant le délai de grâce. */
  closed(): void {
    if (this.room && this.member) this.room.disconnect(this.member);
    this.room = null;
    this.member = null;
  }

  private leaveRoom(): void {
    if (this.room && this.member) this.room.leave(this.member);
    this.room = null;
    this.member = null;
  }

  /** Abus répétés : on ferme la connexion. */
  private penalize(): void {
    this.violations++;
    if (this.violations > 50) this.socket.close(1008, 'Abus');
  }
}
