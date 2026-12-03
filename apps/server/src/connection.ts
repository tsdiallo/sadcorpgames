import {
  MIN_CLIENT_PROTOCOL,
  PROTOCOL_VERSION,
  TIMINGS,
  parseClientMessage,
  type ServerMessage,
} from '@jeux/protocol';
import type { RateLimiter } from './rate-limit.js';
import type { Connection, Member, Room, RoomRegistry } from './rooms.js';

/**
 * Une connexion WebSocket côté serveur : valide chaque message (schéma zod, taille), applique la
 * limitation de débit (par compte, ou par IP pour un invité), et route vers la salle. Indépendant de la bibliothèque `ws` pour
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
    /** Compte authentifié par ticket (phase 3) ; null pour un invité. */
    readonly account: {
      userId: string;
      pseudo: string;
      cosmetics?: { chessSet?: string; ludoTokens?: string };
    } | null = null,
    /**
     * Version du protocole annoncée par le client (`?v=`), ou null pour un client d'avant le
     * versionnage. Un client trop ancien ne rejoint aucune salle : il est invité à recharger la
     * page, et son siège reste gardé comme pour une coupure.
     */
    readonly protocol: number | null = PROTOCOL_VERSION,
  ) {}

  /** Erreur à renvoyer à un client trop ancien, ou null s'il est à jour. */
  private outdated(): ServerMessage | null {
    // Un ancien client ne connaît pas le code `outdated-client` : il reçoit une erreur générique.
    if (this.protocol === null)
      return {
        type: 'error',
        code: 'server-error',
        message: 'Nouvelle version, recharge la page.',
      };
    if (this.protocol < MIN_CLIENT_PROTOCOL) {
      return {
        type: 'error',
        code: 'outdated-client',
        message: 'Une nouvelle version du jeu est disponible : recharge la page.',
      };
    }
    return null;
  }

  /** Le serveur va redémarrer (mise à jour) : la partie reprendra seule. */
  restarting(etaSeconds: number): void {
    this.send({ type: 'server_restarting', etaSeconds });
  }

  /**
   * Clé des limites de débit : le compte s'il y en a un (plusieurs joueurs peuvent partager une
   * adresse IP derrière un même routeur), sinon l'adresse IP.
   */
  get rateKey(): string {
    return this.account ? `u:${this.account.userId}` : `ip:${this.ip}`;
  }

  /** Le siège a été repris par un autre onglet (ou appareil) : on prévient puis on détache. */
  movedElsewhere(): void {
    this.room = null;
    this.member = null;
    this.send({
      type: 'error',
      code: 'moved-elsewhere',
      message: 'Ta place a été reprise dans un autre onglet ou sur un autre appareil.',
    });
  }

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
    const outdated = this.outdated();
    if (outdated) return this.send(outdated);

    if (message.type === 'create_room' || message.type === 'join_room') {
      if (!this.limits.rooms.take(this.rateKey)) {
        this.send({
          type: 'error',
          code: 'rate-limited',
          message: 'Trop de tentatives. Réessaie dans une minute.',
        });
        return this.penalize();
      }
      // Un compte n'occupe jamais deux sièges de parties en cours (G4) : il peut seulement
      // revenir dans la sienne.
      const active = this.account ? this.registry.activeRoomOf(this.account.userId) : null;
      if (active && (message.type === 'create_room' || message.code !== active.code)) {
        this.send({
          type: 'error',
          code: 'already-playing',
          message: `Tu as déjà une partie en cours (salle ${active.code}). Termine-la ou quitte-la d’abord.`,
        });
        return;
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
            ? 'Cette place est déjà prise.'
            : room.isStarted
              ? 'La partie a déjà commencé : il n’y a plus de place libre.'
              : 'Cette salle est complète.';
        this.send({ type: 'error', code: res.error, message: text });
        return;
      }
      this.room = room;
      this.member = res.member;
      return;
    }

    if (!this.limits.game.take(this.rateKey)) {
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
    this.room.dispatch(this.member, message);
  }

  /** Fermeture de la socket : le siège est gardé pendant le délai de grâce. */
  closed(): void {
    if (this.room && this.member) this.room.disconnect(this.member, this);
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
