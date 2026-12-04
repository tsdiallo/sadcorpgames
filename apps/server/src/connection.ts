import {
  MIN_CLIENT_PROTOCOL,
  PROTOCOL_VERSION,
  type NetLevel,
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

/**
 * Niveaux de qualité réseau, d'après l'aller-retour du ping (moyenne glissante). Une marge évite
 * d'osciller entre deux niveaux autour d'un seuil.
 */
export const NET_THRESHOLDS = { fair: 150, poor: 400, margin: 30 } as const;

export function netLevelFor(rttMs: number, previous: NetLevel | null): NetLevel {
  const { fair, poor, margin } = NET_THRESHOLDS;
  // On ne remonte d'un niveau qu'une fois nettement sous le seuil.
  const up = (limit: number, from: NetLevel): boolean =>
    previous === from && rttMs > limit - margin;
  if (rttMs >= poor || up(poor, 'poor')) return 'poor';
  if (rttMs >= fair || up(fair, 'fair')) return 'fair';
  return 'good';
}

export class ClientConnection implements Connection {
  readonly id = nextId++;
  private room: Room | null = null;
  private member: Member | null = null;
  private lastPong = Date.now();
  private violations = 0;
  /** Aller-retour moyen du ping (ms), ou null avant la première mesure. */
  private rtt: number | null = null;
  private net: NetLevel | null = null;
  /** Décalage d'horloge (client − serveur) tiré des derniers aller-retours les plus courts. */
  private offsets: { rtt: number; off: number }[] = [];

  constructor(
    private readonly socket: Socket,
    readonly ip: string,
    private readonly registry: RoomRegistry,
    private readonly limits: Limits,
    /** Compte authentifié par ticket (phase 3) ; null pour un invité. */
    readonly account: {
      userId: string;
      pseudo: string;
      avatar?: string;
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

  /** Exclu par le créateur de la salle (lot 3) : on prévient puis on détache. */
  kicked(): void {
    this.room = null;
    this.member = null;
    this.send({
      type: 'error',
      code: 'kicked',
      message: 'Le créateur de la salle t’a exclu de la partie.',
    });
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
    // Un pong manqué : le réseau est au moins « faible » tant qu'il ne revient pas.
    if (this.rtt !== null && now - this.lastPong > TIMINGS.pingInterval * 1.5) this.setNet('poor');
    const off = this.clockOffset();
    this.send(off === null ? { type: 'ping', t: now } : { type: 'ping', t: now, off });
  }

  /**
   * Décalage estimé de l'horloge du client (ms, client − serveur), ou null sans mesure : pris sur
   * l'aller-retour le plus court des derniers pings (le moins brouillé par l'attente réseau).
   */
  clockOffset(): number | null {
    let best: { rtt: number; off: number } | null = null;
    for (const o of this.offsets) if (!best || o.rtt < best.rtt) best = o;
    return best ? Math.round(best.off) : null;
  }

  /** Qualité réseau de cette connexion (trois niveaux), ou null avant la première mesure. */
  netLevel(): NetLevel | null {
    return this.net;
  }

  /** Mesure d'aller-retour : `t` est l'heure du serveur renvoyée par le client. */
  private measured(t: number, now: number, clientAt?: number): void {
    const sample = now - t;
    if (!Number.isFinite(sample) || sample < 0 || sample > 60_000) return;
    if (clientAt !== undefined) {
      this.offsets.push({ rtt: sample, off: clientAt - (t + now) / 2 });
      if (this.offsets.length > 8) this.offsets.shift();
    }
    this.rtt = this.rtt === null ? sample : this.rtt * 0.7 + sample * 0.3;
    this.setNet(netLevelFor(this.rtt, this.net));
  }

  private setNet(level: NetLevel): void {
    if (level === this.net) return;
    this.net = level;
    this.room?.netChanged();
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
      this.measured(message.t, this.lastPong, message.c);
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
        const res = room.join(this, undefined, message.guestName);
        if (res.ok) {
          this.room = room;
          this.member = res.member;
          this.send({ type: 'room_created', code: room.code, playerId: res.member.playerId });
          this.ping(); // première mesure du réseau sans attendre le ping régulier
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
      const res = message.resumeCode
        ? room.resumeWithCode(this, message.resumeCode)
        : room.join(this, message.playerId, message.guestName);
      if (!res.ok) {
        const text =
          res.error === 'resume-invalid'
            ? 'Code de reprise inconnu ou déjà utilisé. Demande un nouveau code depuis ton ancien appareil, ou rejoins la salle comme nouveau joueur.'
            : res.error === 'rate-limited'
              ? 'Trop d’essais de code pour cette salle. Réessaie dans quelques minutes.'
              : res.error === 'seat-taken'
                ? 'Cette place est déjà prise.'
                : res.error === 'banned'
                  ? 'Le créateur de la salle t’a exclu : tu ne peux plus la rejoindre.'
                  : res.error === 'room-locked'
                    ? 'Cette salle est verrouillée par son créateur.'
                    : room.isStarted
                      ? 'La partie a déjà commencé : il n’y a plus de place libre.'
                      : 'Cette salle est complète.';
        this.send({ type: 'error', code: res.error, message: text });
        return;
      }
      this.room = room;
      this.member = res.member;
      this.ping();
      return;
    }

    // Présence vivante : débit limité par la salle (signaux en trop ignorés), hors du budget des
    // actions de jeu pour qu'un regard ne retarde jamais un coup.
    if (message.type === 'live_signal') {
      if (this.room && this.member) this.room.liveSignal(this.member, message);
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
