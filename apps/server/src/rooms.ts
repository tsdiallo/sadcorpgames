import { RoomChat, type ChatMessage } from './chat/room-chat.js';
import type { ChatReportStore } from './chat/reports.js';
import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  RESUME_CODE_LENGTH,
  TIMINGS,
  type ClientMessage,
  type ErrorCode,
  type InvalidReason,
  type Seat,
  type SeatInfo,
  type AiLevel,
  type NetLevel,
  type ServerMessage,
} from '@jeux/protocol';

import type { GameRecord, GameStore, RoomSnapshot } from './games/record.js';
import type { WaitingRecord, WaitingStore } from './games/waiting.js';
import { cleanGuestName, uniqueName } from './names.js';

/**
 * Salles en mémoire (éphémères). Une salle garde ses membres par `playerId` (aléatoire, attribué
 * par le serveur) ; un joueur CONNECTÉ à un compte y est en plus identifié par son compte : deux
 * onglets du même compte sont le même joueur (un seul siège ; le dernier onglet ouvert reprend le
 * siège, l'ancien est prévenu). Une partie terminée est enregistrée en base (`games`, G2). Un membre déconnecté garde son siège pendant
 * TIMINGS.seatGrace (3 min) ; au-delà, la salle applique sa règle (échecs : partie interrompue ;
 * Ludo : siège repris par l'IA). Une salle vide ou inactive depuis 15 min est détruite.
 */

export interface Connection {
  readonly id: number;
  readonly ip: string;
  /** Compte authentifié par ticket ; null pour un invité. */
  readonly account: {
    userId: string;
    pseudo: string;
    avatar?: string;
    cosmetics?: { chessSet?: string; ludoTokens?: string };
  } | null;
  /** Qualité réseau mesurée sur cette connexion (null : pas encore mesurée). */
  netLevel?(): NetLevel | null;
  /** Lot 3 : exclu de la salle par le créateur (prévenu puis détaché). */
  kicked?(): void;
  /** Décalage estimé de l'horloge du client (ms, client − serveur), ou null. */
  clockOffset?(): number | null;
  send(message: ServerMessage): void;
  /** Le siège a été repris par un autre onglet du même compte. */
  movedElsewhere(): void;
}

export interface Member {
  playerId: string;
  /** Compte du joueur, ou null pour un invité. */
  userId: string | null;
  /** Apparence visible des autres (G7) : set d'échecs, pions. */
  cosmetics?: { chessSet?: string; ludoTokens?: string };
  seat: Seat;
  displayName: string;
  conn: Connection | null;
  graceTimer: ReturnType<typeof setTimeout> | null;
  /** Début de la coupure en cours (ms), ou null si le joueur est connecté. */
  awaySince: number | null;
  /** Identifiants des dernières actions appliquées (au plus RECENT_ACTIONS). */
  actions: string[];
  /** Avatar du compte (liste du site) ; invité : aucun. */
  avatar?: string;
  /** Heure locale partagée par le joueur (décalage sur UTC en minutes), s'il l'a choisi. */
  utcOffset?: number;
  /**
   * Lot 2b, invité : empreinte (SHA-256) de son code de reprise en cours. Le code lui-même n'est
   * jamais gardé ; il ne sert qu'une fois.
   */
  resumeHash?: Buffer | undefined;
}

/** Alphabet du code de reprise : base 32 de Crockford (sans I, L, O ni U). */
const RESUME_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** Essais de code de reprise ratés tolérés par salle sur la fenêtre (au-delà : refus). */
export const RESUME_MAX_FAILURES = 5;
export const RESUME_FAILURE_WINDOW_MS = 10 * 60_000;

const resumeDigest = (code: string): Buffer => createHash('sha256').update(code).digest();

/** Nombre d'identifiants d'action gardés par joueur pour ignorer les renvois. */
const RECENT_ACTIONS = 64;

export type JoinResult = { ok: true; member: Member } | { ok: false; error: ErrorCode };

export type GameMessage = Exclude<ClientMessage, { type: 'create_room' | 'join_room' | 'pong' }>;

export abstract class Room {
  readonly members: Member[] = [];
  lastActivity = Date.now();
  disposed = false;
  protected started = false;
  private turnTimer: ReturnType<typeof setTimeout> | null = null;
  private warnTimer: ReturnType<typeof setTimeout> | null = null;
  /** Identité de la salle (un code peut resservir plus tard : les invitations s'y rattachent). */
  readonly roomId = randomUUID();
  /** Identifiant de la partie arbitrée (games.id), attribué au démarrage. */
  gameId: string | null = null;
  private startedAt: Date | null = null;
  /** Sièges au démarrage (un siège Ludo repris par l'IA garde ici son joueur d'origine). */
  private participants = new Map<Seat, { kind: 'human' | 'guest'; userId: string | null }>();
  /** Sièges dont le joueur est parti en cours de partie (nom gardé pour l'affichage). */
  private departed = new Map<Seat, string>();
  /** Diffusion groupée d'un changement mineur (réseau, heure locale). */
  private softTimer: ReturnType<typeof setTimeout> | null = null;
  /** Mesure de latence de l'action en cours de traitement (jointe à l'état diffusé). */
  private trace: { seat: Seat; t0: number; t1: number } | null = null;
  private recorded = false;
  /** Lot 3 : série de parties (revanches) dans la même salle. */
  private round = 1;
  /** Gagnant de chaque partie de la série (identité interne du membre, jamais diffusée). */
  private readonly winners: (string | null)[] = [];
  private endedAt: Date | null = null;
  private endMoves = 0;
  private readonly rematchVotes = new Set<Seat>();
  /** Lot 3 : salle verrouillée, et joueurs exclus (jeton d'onglet, compte) jusqu'à sa fin. */
  private locked = false;
  private readonly bannedPlayers = new Set<string>();
  private readonly bannedUsers = new Set<string>();
  /** Lot 3, présence vivante : joueurs qui l'acceptent, et horaires de leurs derniers signaux. */
  /** Lot 4 : chat de la salle (en mémoire seulement). */
  readonly chat = new RoomChat({
    where: () => ({ code: this.code, game: this.game }),
    members: () => this.members,
    humanSeats: () => this.capacity(),
    send: (m, message) => (m as Member).conn?.send(message),
    reject: (m, message) => this.reject(m as Member, 'not-allowed', message),
    changed: () => this.broadcastRoomState(),
  });
  private readonly liveVotes = new Set<Member>();
  private readonly liveSent = new WeakMap<Member, number[]>();
  /** Persistance de la partie (début, progression, fin) ; absente dans certains tests. */
  store: GameStore | null = null;
  /** Persistance de la salle tant que la partie n'a pas commencé (redémarrage du serveur). */
  waiting: WaitingStore | null = null;
  /** Partie abandonnée par tous (24 h sans personne) : terminée « aborted ». */
  private abandoned = false;
  /** Les comptes de cette salle ont peut-être changé de statut (en partie / plus en partie). */
  onPresence: ((userIds: string[]) => void) | null = null;
  /**
   * Sièges réservés à des amis qui ont accepté une invitation (G4) : compte → expiration. Un
   * siège réservé n'est pas proposé aux autres (code de salle compris) tant que l'invité n'est
   * pas arrivé ; sans arrivée dans le délai, la réservation tombe et `onReservationLost` prévient.
   */
  private readonly reservations = new Map<string, ReturnType<typeof setTimeout>>();
  onReservationLost: ((userId: string) => void) | null = null;

  constructor(
    readonly code: string,
    readonly game: 'chess' | 'ludo',
  ) {}

  /** Sièges que des humains peuvent occuper, dans l'ordre d'attribution. */
  protected abstract humanSeats(): Seat[];
  /** Nombre de joueurs humains attendus (Ludo en mode `host` : moins que de couleurs). */
  protected capacity(): number {
    return this.humanSeats().length;
  }
  /** Mode de démarrage : complet → partie (`auto`), ou bouton du créateur (`host`). */
  protected startMode(): 'auto' | 'host' {
    return 'auto';
  }
  /** Juste avant le lancement par le créateur : les sièges vides passent à l'ordinateur. */
  protected beforeLaunch(): void {}
  /** Résumé de fin : nombre de coups (échecs : demi-coups ; Ludo : lancers de dé). */
  protected summaryMoves(): number {
    return this.result().plies;
  }
  /** Revanche : nouvelle place de chaque membre (couleurs inversées, premier joueur suivant…). */
  protected abstract rematchSeats(): Map<Member, Seat>;
  /** Revanche : efface la partie finie (état, minuteurs) avant de relancer. */
  protected abstract resetMatch(): void;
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
  /** Un joueur absent revient (reconnexion, reprise par son jeton ou son compte). */
  protected onMemberBack(member: Member): void {
    void member;
  }
  /** Informations ajoutées à `opponent_disconnected` (délais propres au jeu). */
  protected awayInfo(member: Member): {
    claimAfterSeconds?: number;
    handOverAfterSeconds?: number;
  } {
    void member;
    return {};
  }
  /** Le siège est-il perdu à la fin du délai de grâce ? (Ludo : non, l'IA joue pour l'absent.) */
  protected losesSeatAfterGrace(): boolean {
    return true;
  }
  /** Champs ajoutés à la description d'un siège humain (Ludo : joué par l'ordinateur). */
  protected seatExtras(seat: Seat): Partial<SeatInfo> {
    void seat;
    return {};
  }
  abstract isOver(): boolean;
  /** Sièges tenus par l'IA (Ludo). */
  protected aiSeats(): Seat[] {
    return [];
  }
  /** Options de création à garder dans l'instantané (couleurs déjà tirées). */
  protected abstract snapshotOptions(): unknown;
  /** Recharge l'état de jeu d'un instantané (validé par chess-core / ludo-core). */
  protected abstract restoreState(snapshot: RoomSnapshot): boolean;
  /** Tous les événements depuis le début (Ludo), pour le revisionnage. */
  protected fullEvents(): unknown[] | undefined {
    return undefined;
  }
  /** Champs supplémentaires de room_state (échecs contre Stockfish : siège et niveau). */
  protected roomExtras(): { aiOpponent?: { seat: Seat; level: AiLevel } } {
    return {};
  }
  /** Informations de partie gardées avec le résultat (adversaire IA, nombre de joueurs). */
  protected resultMeta(): Record<string, unknown> {
    return {};
  }
  /** Résultat à enregistrer quand la partie est finie. */
  protected abstract result(): {
    status: string;
    winner: Seat | null;
    ranking: Seat[];
    plies: number;
  };

  // -------------------------------------------------------------------------
  // Membres

  join(conn: Connection, playerId?: string, guestName?: string): JoinResult {
    this.touch();
    if (
      (conn.account && this.bannedUsers.has(conn.account.userId)) ||
      (playerId && this.bannedPlayers.has(playerId))
    ) {
      return { ok: false, error: 'banned' };
    }
    if (conn.account) {
      // Compte : le siège suit le compte, quel que soit l'onglet. Le dernier onglet le reprend.
      const mine = this.members.find((m) => m.userId === conn.account?.userId);
      if (mine) {
        if (mine.conn && mine.conn.id !== conn.id) mine.conn.movedElsewhere();
        mine.conn = null;
        this.attach(mine, conn);
        return { ok: true, member: mine };
      }
    } else if (playerId) {
      // Invité : reprise par playerId (jamais le siège d'un compte).
      const existing = this.members.find((m) => m.playerId === playerId && m.userId === null);
      if (existing) {
        // Le jeton de reprise (playerId) vaut preuve : seul l'onglet qui l'a reçu le connaît. Une
        // connexion encore ouverte sur ce siège (onglet dupliqué, socket à demi fermée) est
        // déconnectée avec un message. Sans jeton, on n'obtient jamais un siège occupé.
        if (existing.conn && existing.conn.id !== conn.id) existing.conn.movedElsewhere();
        existing.conn = null;
        this.attach(existing, conn);
        return { ok: true, member: existing };
      }
    }
    // Verrouillée : les membres reviennent (plus haut), personne de nouveau n'entre.
    if (this.locked) return { ok: false, error: 'room-locked' };
    const free = this.freeSeats()[0];
    const mine = conn.account ? this.reservations.get(conn.account.userId) : undefined;
    // Sans réservation à son nom, on ne prend pas une place réservée à un ami invité.
    if (
      !free ||
      this.started ||
      this.members.length >= this.capacity() ||
      (!mine && this.seatsLeft() <= 0)
    ) {
      return { ok: false, error: 'room-full' };
    }
    if (mine && conn.account) {
      clearTimeout(mine);
      this.reservations.delete(conn.account.userId);
    }
    const member: Member = {
      playerId: randomBytes(16).toString('hex'),
      userId: conn.account?.userId ?? null,
      ...(conn.account?.cosmetics ? { cosmetics: conn.account.cosmetics } : {}),
      seat: free,
      displayName: conn.account?.pseudo ?? this.seatName(free),
      conn: null,
      graceTimer: null,
      awaySince: null,
      actions: [],
    };
    this.members.push(member);
    if (conn.account) this.renameGuestsLike(member);
    else if (guestName !== undefined) this.applyGuestName(member, guestName);
    this.attach(member, conn);
    // Mode `host` : le créateur lance la partie, sauf seul contre l'ordinateur (rien à attendre).
    const auto = this.startMode() === 'auto' || this.capacity() === 1;
    if (!this.started && auto && this.members.length === this.capacity()) this.launch();
    this.persistWaiting();
    return { ok: true, member };
  }

  // -------------------------------------------------------------------------
  // Code de reprise (Lot 2b)

  /** Échecs récents de code de reprise dans cette salle (heures, ms). */
  private resumeFailures: number[] = [];

  /**
   * Un invité demande son code de reprise : 20 caractères aléatoires (100 bits), lié à cette salle
   * et à son siège, envoyé à lui seul. Un nouveau code remplace le précédent.
   */
  issueResumeCode(member: Member): void {
    if (member.userId !== null) {
      member.conn?.send({
        type: 'invalid_action',
        reason: 'not-allowed',
        message: 'Avec un compte, tu reprends ta place en te connectant : pas besoin de code.',
      });
      return;
    }
    let code = '';
    for (let i = 0; i < RESUME_CODE_LENGTH; i++) code += RESUME_ALPHABET[randomInt(32)];
    member.resumeHash = resumeDigest(code);
    member.conn?.send({ type: 'resume_code', code });
  }

  /**
   * Reprise d'un siège d'invité par son code (autre appareil, navigation privée). Le code sert une
   * fois : il est effacé, le siège reçoit un nouvel identifiant (l'ancien onglet est déconnecté)
   * et les essais ratés sont comptés par salle.
   */
  resumeWithCode(conn: Connection, code: string, now = Date.now()): JoinResult {
    this.touch();
    this.resumeFailures = this.resumeFailures.filter((t) => now - t < RESUME_FAILURE_WINDOW_MS);
    if (this.resumeFailures.length >= RESUME_MAX_FAILURES)
      return { ok: false, error: 'rate-limited' };
    const digest = resumeDigest(code);
    const member = conn.account
      ? undefined
      : this.members.find(
          (m) =>
            m.userId === null &&
            m.resumeHash !== undefined &&
            m.resumeHash.length === digest.length &&
            timingSafeEqual(m.resumeHash, digest),
        );
    if (!member) {
      this.resumeFailures.push(now);
      return { ok: false, error: 'resume-invalid' };
    }
    member.resumeHash = undefined;
    if (member.conn && member.conn.id !== conn.id) member.conn.movedElsewhere();
    member.conn = null;
    member.playerId = randomBytes(16).toString('hex');
    this.attach(member, conn);
    return { ok: true, member };
  }

  /** Sièges humains encore libres (avant le lancement), dans l'ordre d'attribution. */
  freeSeats(): Seat[] {
    if (this.started) return [];
    const taken = new Set(this.members.map((m) => m.seat));
    return this.humanSeats().filter((s) => !taken.has(s));
  }

  // -------------------------------------------------------------------------
  // Noms, présence, réseau, heure locale

  /** Noms déjà pris pour `member` : les autres joueurs, les couleurs des autres sièges. */
  private takenNames(member: Member): string[] {
    const seats = new Set([...this.humanSeats(), ...this.aiSeats(), ...this.freeSeats()]);
    return [
      'Ordinateur',
      ...this.members.filter((m) => m !== member).map((m) => m.displayName),
      ...[...seats].filter((s) => s !== member.seat).map((s) => this.seatName(s)),
    ];
  }

  /** Nom choisi par un invité : nettoyé, puis rendu unique (vide : nom de sa couleur). */
  private applyGuestName(member: Member, raw: string): void {
    const wanted = cleanGuestName(raw) || this.seatName(member.seat);
    member.displayName = uniqueName(wanted, this.takenNames(member));
  }

  /** Un compte arrive : un invité qui portait déjà ce nom en change (« Nom 2 »). */
  private renameGuestsLike(account: Member): void {
    const k = account.displayName.toLocaleLowerCase('fr');
    for (const m of this.members) {
      if (m === account || m.userId !== null) continue;
      if (m.displayName.toLocaleLowerCase('fr') === k) {
        m.displayName = uniqueName(m.displayName, this.takenNames(m));
      }
    }
  }

  /** Changer son nom (invité, avant le lancement) ou montrer son heure locale. */
  private profileAction(
    member: Member,
    message: Extract<GameMessage, { type: 'set_name' | 'share_local_time' }>,
  ): void {
    if (message.type === 'set_name') {
      if (member.userId !== null) {
        return this.reject(member, 'not-allowed', 'Ton pseudo se change depuis ton compte.');
      }
      if (this.started) return this.reject(member, 'not-allowed', 'La partie a déjà commencé.');
      this.applyGuestName(member, message.name);
      this.touch();
      this.broadcastRoomState();
      this.persistWaiting();
      return;
    }
    if (message.utcOffset === null) delete member.utcOffset;
    else member.utcOffset = message.utcOffset;
    this.softBroadcast();
  }

  /** Présence, réseau, avatar et heure locale d'un siège humain. */
  private presenceOf(seat: Seat, m: Member | undefined): Partial<SeatInfo> {
    if (!m) return this.departed.has(seat) ? { presence: 'gone' } : {};
    const presence = m.conn ? 'online' : this.departed.has(seat) ? 'gone' : 'reconnecting';
    const net = m.conn?.netLevel?.() ?? null;
    return {
      presence,
      ...(net ? { net } : {}),
      ...(m.avatar ? { avatar: m.avatar } : {}),
      ...(m.utcOffset !== undefined ? { utcOffset: m.utcOffset } : {}),
    };
  }

  /** La qualité réseau d'un membre a changé de niveau : diffusée (groupée). */
  netChanged(): void {
    this.softBroadcast();
  }

  /** room_state diffusé au plus une fois par seconde pour les changements mineurs. */
  private softBroadcast(): void {
    if (this.softTimer || this.disposed) return;
    this.softTimer = setTimeout(() => {
      this.softTimer = null;
      if (!this.disposed) this.broadcastRoomState();
    }, 1000);
  }

  /** Créateur de la salle : le premier membre (s'il part avant le lancement, le suivant). */
  /**
   * Aperçu du lien (lot 3) : nom de qui invite (le créateur), déjà nettoyé à l'entrée. Un invité
   * qui n'a pas choisi de nom (nom de sa place, « Blancs », « Rouge »…) : null, texte générique.
   */
  inviterName(): string | null {
    const m = this.members[0];
    if (!m) return null;
    if (!m.userId && m.displayName === this.seatName(m.seat)) return null;
    return m.displayName;
  }

  isHost(member: Member): boolean {
    return this.members[0] === member;
  }

  /** Démarre la partie avec les joueurs présents. */
  private launch(): void {
    this.started = true;
    this.gameId = randomUUID();
    this.startedAt = new Date();
    for (const m of this.members) {
      this.participants.set(m.seat, {
        kind: m.userId ? 'human' : 'guest',
        userId: m.userId,
      });
    }
    this.start();
    this.store?.started({
      id: this.gameId,
      kind: this.game,
      roomCode: this.code,
      startedAt: this.startedAt,
      players: this.playersRecord(),
      snapshot: this.snapshot(),
    });
    this.presenceChanged();
    this.broadcast({ type: 'game_started', code: this.code });
    this.broadcastRoomState();
    this.broadcastState();
    this.armTurnTimer();
    // Un joueur coupé juste avant le début garde sa place, comme en cours de partie.
    for (const m of this.members) {
      if (m.conn !== null) continue;
      if (m.graceTimer) clearTimeout(m.graceTimer);
      m.graceTimer = null;
      this.startGrace(m);
    }
  }

  /** Salle d'attente : changer de place, ou lancer la partie (créateur, mode `host`). */
  private lobbyAction(member: Member, message: GameMessage): void {
    if (this.started) return this.reject(member, 'not-allowed', 'La partie a déjà commencé.');
    if (message.type === 'choose_seat') {
      if (!this.freeSeats().includes(message.seat)) {
        return this.reject(member, 'not-allowed', 'Cette place n’est pas libre.');
      }
      // Un invité qui porte encore le nom de sa couleur prend le nom de la nouvelle.
      if (member.userId === null && member.displayName === this.seatName(member.seat)) {
        member.displayName = this.seatName(message.seat);
      }
      member.seat = message.seat;
      this.touch();
      this.broadcastRoomState();
      this.persistWaiting();
      return;
    }
    if (message.type === 'start_game') {
      if (!this.isHost(member)) {
        return this.reject(member, 'not-allowed', 'Seul le créateur de la salle lance la partie.');
      }
      // Les places réservées à des amis qui ne sont pas encore arrivés reviennent à l'ordinateur.
      for (const [userId, t] of this.reservations) {
        clearTimeout(t);
        this.reservations.delete(userId);
        this.onReservationLost?.(userId);
      }
      this.touch();
      this.beforeLaunch();
      this.launch();
      this.persistWaiting();
    }
  }

  private attach(member: Member, conn: Connection): void {
    const reconnect =
      member.conn === null && this.members.includes(member) && member.graceTimer !== null;
    if (member.graceTimer) clearTimeout(member.graceTimer);
    member.graceTimer = null;
    member.conn = conn;
    if (conn.account?.avatar) member.avatar = conn.account.avatar;
    this.departed.delete(member.seat);
    const wasAway = member.awaySince !== null;
    member.awaySince = null;
    if (this.started && (reconnect || wasAway))
      this.broadcast({ type: 'opponent_reconnected', seat: member.seat }, member);
    if (this.started && !this.isOver()) this.onMemberBack(member);
    this.broadcastRoomState();
    this.chat.sendHistory(member);
    if (this.started) {
      this.sendState(member);
      this.armTurnTimer(); // le délai d'inactivité reprend quand le joueur au trait revient
    }
  }

  /** Départ volontaire : le siège est libéré comme après le délai de grâce. */
  leave(member: Member): void {
    this.touch();
    member.conn = null;
    if (!this.started || this.isOver()) {
      this.removeMember(member);
      this.broadcastRoomState();
      this.persistWaiting();
      return;
    }
    this.broadcast({ type: 'opponent_disconnected', seat: member.seat }, member);
    this.departed.set(member.seat, member.displayName);
    this.loseSeat(member, 'disconnected');
  }

  /**
   * Connexion perdue : siège gardé TIMINGS.seatGrace (3 min) pour un invité, et
   * TIMINGS.accountResume (24 h) pour un compte, qui peut reprendre sa partie plus tard.
   */
  disconnect(member: Member, conn?: Connection): void {
    if (member.conn === null) return;
    // Le siège a déjà été repris par une autre connexion (autre onglet du même compte).
    if (conn && member.conn !== conn) return;
    member.conn = null;
    if (!this.started) {
      // Salle d'attente : la place est gardée une minute (rechargement, réseau mobile).
      this.startWaitingGrace(member, TIMINGS.waitingGrace);
      this.broadcastRoomState();
      return;
    }
    if (this.isOver()) {
      this.broadcastRoomState();
      return;
    }
    this.startGrace(member);
  }

  private startWaitingGrace(member: Member, ms: number): void {
    if (member.graceTimer) clearTimeout(member.graceTimer);
    member.graceTimer = setTimeout(() => {
      member.graceTimer = null;
      if (member.conn !== null || this.disposed || this.started) return;
      this.removeMember(member);
      this.broadcastRoomState();
      this.persistWaiting();
    }, ms);
  }

  /** Salle d'attente : écrite en base pour survivre à un redémarrage ; oubliée au début. */
  protected persistWaiting(): void {
    if (!this.waiting || this.disposed) return;
    if (this.started || this.members.length === 0) {
      this.waiting.remove(this.code);
      return;
    }
    this.waiting.save(this.waitingRecord());
  }

  waitingRecord(): WaitingRecord {
    return {
      code: this.code,
      game: this.game,
      options: this.snapshotOptions(),
      members: this.members.map((m) => ({
        seat: m.seat,
        userId: m.userId,
        playerId: m.playerId,
        displayName: m.displayName,
      })),
    };
  }

  /**
   * Recrée une salle d'attente après un redémarrage : ses membres sont absents et gardent leur
   * place le temps de revenir (délai d'un siège en partie, le redémarrage lui-même en prend).
   */
  restoreWaiting(record: WaitingRecord): boolean {
    const seats = new Set(this.humanSeats());
    for (const m of record.members) {
      if (!seats.has(m.seat as Seat) || this.members.some((x) => x.seat === m.seat)) return false;
      const member: Member = {
        playerId: m.playerId,
        userId: m.userId,
        seat: m.seat as Seat,
        displayName: m.displayName,
        conn: null,
        graceTimer: null,
        awaySince: null,
        actions: [],
      };
      this.members.push(member);
      this.startWaitingGrace(member, TIMINGS.seatGrace);
    }
    this.touch();
    return this.members.length > 0;
  }

  /** La salle disparaît (balayage) : plus rien à reprendre. */
  forgetWaiting(): void {
    if (!this.started) this.waiting?.remove(this.code);
  }

  private graceFor(member: Member): number {
    return member.userId || this.longGame() ? TIMINGS.accountResume : TIMINGS.seatGrace;
  }

  /** Partie longue (échecs par correspondance) : places et salle gardées comme pour un compte. */
  protected longGame(): boolean {
    return false;
  }

  /** La salle attend ses joueurs jusqu'à 24 h (partie en cours avec un compte, ou longue). */
  keepsAlive(): boolean {
    return this.isActive() && (this.userIds().length > 0 || this.longGame());
  }

  private startGrace(member: Member, broadcast = true): void {
    const grace = this.graceFor(member);
    member.awaySince ??= Date.now();
    if (broadcast) {
      this.broadcast(
        {
          type: 'opponent_disconnected',
          seat: member.seat,
          graceSeconds: Math.round(grace / 1000),
          ...this.awayInfo(member),
        },
        member,
      );
      this.broadcastRoomState();
    }
    this.armTurnTimer();
    if (!this.losesSeatAfterGrace()) return;
    member.graceTimer = setTimeout(() => {
      member.graceTimer = null;
      if (member.conn === null && !this.disposed) {
        this.departed.set(member.seat, member.displayName);
        this.loseSeat(member, 'disconnected');
      }
    }, grace);
  }

  private loseSeat(member: Member, reason: 'disconnected' | 'inactive'): void {
    if (member.graceTimer) clearTimeout(member.graceTimer);
    member.graceTimer = null;
    this.onSeatLost(member, reason);
    this.broadcastRoomState();
    this.afterChange();
  }

  private playersRecord(): GameRecord['players'] {
    const human = new Set(this.humanSeats());
    const seats = [...new Set([...this.humanSeats(), ...this.aiSeats()])];
    return seats.map((seat) => {
      const p = human.has(seat) ? this.participants.get(seat) : undefined;
      return p ? { seat, kind: p.kind, userId: p.userId } : { seat, kind: 'ai', userId: null };
    });
  }

  /** Instantané complet de la salle (reprise après redémarrage, revisionnage). */
  snapshot(): RoomSnapshot {
    const events = this.fullEvents();
    return {
      v: 1,
      game: this.game,
      options: this.snapshotOptions(),
      members: this.members.map((m) => ({
        seat: m.seat,
        userId: m.userId,
        playerId: m.playerId,
        displayName: m.displayName,
        ...(m.actions.length ? { actions: [...m.actions] } : {}),
      })),
      state: this.gameState(),
      ...(events ? { events } : {}),
    };
  }

  /** Enregistre la partie une seule fois, dès qu'elle est finie (ou abandonnée de tous). */
  private recordIfOver(): void {
    const over = this.isOver() || this.abandoned;
    if (this.recorded || !this.started || !over || !this.gameId || !this.startedAt) return;
    this.recorded = true;
    this.presenceChanged();
    const r = this.result();
    this.endedAt = new Date();
    this.endMoves = this.summaryMoves();
    const winner = this.isOver() && r.winner ? this.members.find((m) => m.seat === r.winner) : null;
    this.winners[this.round - 1] = winner ? winner.playerId : null;
    this.store?.finished({
      id: this.gameId,
      kind: this.game,
      roomCode: this.code,
      status: this.isOver() ? r.status : 'aborted',
      winner: this.isOver() ? r.winner : null,
      ranking: this.isOver() ? r.ranking : [],
      plies: r.plies,
      startedAt: this.startedAt,
      endedAt: new Date(),
      players: this.playersRecord(),
      snapshot: this.snapshot(),
      meta: this.resultMeta(),
    });
    // Fin de partie : heure de fin et « la belle » pour l'écran de résultat.
    if (!this.disposed) this.broadcastRoomState();
  }

  // -------------------------------------------------------------------------
  // Verrou et exclusion (lot 3, créateur seulement)

  private hostAction(
    member: Member,
    message: Extract<GameMessage, { type: 'lock_room' | 'kick' }>,
  ): void {
    if (!this.isHost(member)) {
      return this.reject(member, 'not-allowed', 'Seul le créateur de la salle peut faire cela.');
    }
    this.touch();
    if (message.type === 'lock_room') {
      this.locked = message.locked;
      this.broadcastRoomState();
      return;
    }
    const target = this.members.find((m) => m.seat === message.seat);
    if (!target || target === member) {
      return this.reject(member, 'not-allowed', 'Personne à exclure à cette place.');
    }
    // Bloqué pour cette salle : son jeton d'onglet et, s'il en a un, son compte.
    this.bannedPlayers.add(target.playerId);
    if (target.userId) {
      this.bannedUsers.add(target.userId);
      const held = this.reservations.get(target.userId);
      if (held) clearTimeout(held);
      this.reservations.delete(target.userId);
    }
    this.rematchVotes.delete(target.seat);
    const conn = target.conn;
    conn?.kicked?.();
    // Comme un départ volontaire : avant le lancement la place se libère ; en partie, échecs
    // interrompus (jamais une victoire), place reprise par l'ordinateur au Ludo.
    this.leave(target);
  }

  // -------------------------------------------------------------------------
  // Présence vivante (lot 3) : coupée par défaut, active si tous les humains l'acceptent

  /** Faux quand la partie ne s'y prête pas (pendule rapide aux échecs). */
  private chatState(m: Member): { chat?: NonNullable<ReturnType<RoomChat['info']>> } {
    const chat = this.chat.info(m);
    return chat ? { chat } : {};
  }

  protected livePresenceAllowed(): boolean {
    return true;
  }

  private livePresenceInfo(): { allowed: boolean; active: boolean; votes: Seat[] } | null {
    if (this.capacity() < 2) return null;
    const allowed = this.livePresenceAllowed();
    const votes = this.members.filter((m) => this.liveVotes.has(m)).map((m) => m.seat);
    const active = allowed && this.members.length >= 2 && votes.length === this.members.length;
    return { allowed, active, votes };
  }

  private livePresenceVote(member: Member, on: boolean): void {
    if (on) this.liveVotes.add(member);
    else this.liveVotes.delete(member);
    this.broadcastRoomState();
  }

  /** Relais aux autres joueurs, seulement si la présence est active ; au plus 5 signaux/s. */
  liveSignal(member: Member, message: Extract<GameMessage, { type: 'live_signal' }>): void {
    if (!this.started || this.isOver() || !this.livePresenceInfo()?.active) return;
    if ((this.game === 'chess') !== (message.kind !== 'shake')) return;
    const now = Date.now();
    const recent = (this.liveSent.get(member) ?? []).filter((t) => now - t < 1000);
    if (recent.length >= 5) return; // trop rapide : le signal est ignoré, sans pénalité
    recent.push(now);
    this.liveSent.set(member, recent);
    this.broadcast(
      {
        type: 'live_signal',
        seat: member.seat,
        kind: message.kind,
        ...(message.square !== undefined ? { square: message.square } : {}),
      },
      member,
    );
  }

  // -------------------------------------------------------------------------
  // Revanche (lot 3)

  /** Série en cours : manche, horaires, votes de revanche, « la belle ». */
  private seriesInfo() {
    if (!this.started || !this.startedAt) return null;
    const [first, second] = this.winners;
    return {
      round: this.round,
      startedAt: this.startedAt.getTime(),
      endedAt: this.endedAt ? this.endedAt.getTime() : null,
      votes: [...this.rematchVotes],
      // La revanche (2e partie) a été gagnée par un autre que la première : place à la belle.
      belle: this.round === 2 && Boolean(first && second && first !== second),
      ...(this.endedAt ? { moves: this.endMoves } : {}),
    };
  }

  /** Vote (ou retrait du vote) pour une revanche ; elle part quand tous les joueurs ont voté. */
  private rematchAction(member: Member, want: boolean): void {
    if (!this.started || !this.isOver() || !this.recorded) {
      return this.reject(member, 'not-allowed', 'La partie n’est pas finie.');
    }
    // Chaque joueur humain de la partie doit être encore là (sinon, nouvelle salle).
    const gone = [...this.participants.keys()].some(
      (seat) => !this.members.some((m) => m.seat === seat),
    );
    if (gone) {
      return this.reject(member, 'not-allowed', 'Un joueur a quitté la salle : pas de revanche.');
    }
    this.touch();
    if (want) this.rematchVotes.add(member.seat);
    else this.rematchVotes.delete(member.seat);
    if (this.members.every((m) => this.rematchVotes.has(m.seat))) this.startRematch();
    else this.broadcastRoomState();
  }

  private startRematch(): void {
    const next = this.rematchSeats();
    for (const [m, seat] of next) m.seat = seat;
    this.rematchVotes.clear();
    this.round++;
    this.recorded = false;
    this.abandoned = false;
    this.endedAt = null;
    this.departed.clear();
    this.participants.clear();
    this.resetMatch();
    this.started = false;
    this.launch();
  }

  /** Personne n'est revenu dans le délai : la partie est close, « interrompue ». */
  abandon(): void {
    if (!this.isActive()) return;
    this.abandoned = true;
    this.recordIfOver();
  }

  /**
   * Recrée une partie en cours depuis son instantané (démarrage du serveur). Les joueurs sont
   * absents : chacun retrouve son siège en revenant (compte : 24 h ; invité : 3 min).
   */
  restore(
    snapshot: RoomSnapshot,
    info: { gameId: string; startedAt: Date; players: GameRecord['players'] },
  ): boolean {
    if (!this.restoreState(snapshot)) return false;
    this.started = true;
    this.gameId = info.gameId;
    this.startedAt = info.startedAt;
    for (const p of info.players) {
      if (p.kind !== 'ai')
        this.participants.set(p.seat as Seat, { kind: p.kind, userId: p.userId });
    }
    for (const m of snapshot.members) {
      const member: Member = {
        playerId: m.playerId,
        userId: m.userId,
        seat: m.seat as Seat,
        displayName: m.displayName,
        conn: null,
        graceTimer: null,
        awaySince: null,
        actions: Array.isArray(m.actions) ? m.actions.slice(-RECENT_ACTIONS) : [],
      };
      this.members.push(member);
      this.startGrace(member, false);
    }
    this.touch();
    return true;
  }

  protected removeMember(member: Member): void {
    if (member.graceTimer) clearTimeout(member.graceTimer);
    this.rematchVotes.delete(member.seat);
    this.liveVotes.delete(member);
    const i = this.members.indexOf(member);
    if (i >= 0) this.members.splice(i, 1);
    if (member.userId) this.onPresence?.([member.userId]);
  }

  /** Comptes membres de la salle. */
  userIds(): string[] {
    return this.members.flatMap((m) => (m.userId ? [m.userId] : []));
  }

  protected presenceChanged(): void {
    const ids = this.userIds();
    if (ids.length) this.onPresence?.(ids);
  }

  /** Places humaines encore libres, places réservées déduites. */
  seatsLeft(): number {
    if (this.started) return 0;
    return this.capacity() - this.members.length - this.reservations.size;
  }

  get isStarted(): boolean {
    return this.started;
  }

  hasMember(userId: string): boolean {
    return this.members.some((m) => m.userId === userId);
  }

  /** Réserve une place à un ami qui accepte une invitation ; false s'il n'en reste plus. */
  reserve(userId: string, ms: number): boolean {
    if (this.reservations.has(userId) || this.hasMember(userId)) return true;
    if (this.seatsLeft() <= 0) return false;
    this.touch();
    this.reservations.set(
      userId,
      setTimeout(() => {
        this.reservations.delete(userId);
        if (!this.disposed) this.onReservationLost?.(userId);
      }, ms),
    );
    return true;
  }

  /** Message à tous les membres connectés (liste des invitations pour l'hôte, G4). */
  notifyMembers(message: ServerMessage): void {
    this.broadcast(message);
  }

  /** Partie commencée et pas encore terminée. */
  isActive(): boolean {
    return this.started && !this.isOver() && !this.disposed;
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
          displayName: m?.displayName ?? this.departed.get(seat) ?? this.seatName(seat),
          ...(m?.cosmetics ? { cosmetics: m.cosmetics } : {}),
          ...(m ? this.seatExtras(seat) : {}),
          ...this.presenceOf(seat, m),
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
    const waitingFor = this.started ? 0 : Math.max(0, this.capacity() - this.members.length);
    const mode = this.startMode();
    const free = this.freeSeats();
    const series = this.seriesInfo();
    const live = this.livePresenceInfo();
    for (const m of this.members) {
      m.conn?.send({
        type: 'room_state',
        code: this.code,
        game: this.game,
        you: { playerId: m.playerId, seat: m.seat, ...(this.isHost(m) ? { host: true } : {}) },
        seats,
        started: this.started,
        waitingFor,
        ...(mode === 'host' ? { startMode: mode } : {}),
        ...(this.locked ? { locked: true } : {}),
        ...(live ? { livePresence: live } : {}),
        ...this.chatState(m),
        ...(free.length ? { freeSeats: free } : {}),
        ...this.roomExtras(),
        ...(series ? { series } : {}),
      });
    }
  }

  protected broadcastState(): void {
    const state = this.gameState();
    if (state === null) return;
    const trace = this.trace ? { ...this.trace, t2: Date.now() } : undefined;
    this.broadcast({
      type: 'game_state',
      code: this.code,
      game: this.game,
      state,
      ...(trace ? { trace } : {}),
    });
  }

  protected sendState(member: Member): void {
    const state = this.gameState();
    if (state !== null)
      member.conn?.send({ type: 'game_state', code: this.code, game: this.game, state });
  }

  /**
   * Action de jeu reçue d'un joueur. Avec un identifiant d'action : une action déjà vue (renvoyée
   * après une coupure) n'est pas rejouée — le serveur confirme (`ack`) et renvoie l'état officiel.
   */
  dispatch(member: Member, message: GameMessage): void {
    if (message.type === 'choose_seat' || message.type === 'start_game') {
      return this.lobbyAction(member, message);
    }
    if (message.type === 'set_name' || message.type === 'share_local_time') {
      return this.profileAction(member, message);
    }
    if (message.type === 'rematch') return this.rematchAction(member, message.want);
    if (message.type === 'resume_code_request') return this.issueResumeCode(member);
    if (message.type === 'lock_room' || message.type === 'kick') {
      return this.hostAction(member, message);
    }
    if (message.type.startsWith('chat_')) return this.chat.handle(member, message as ChatMessage);
    if (message.type === 'live_presence') return this.livePresenceVote(member, message.on);
    if (message.type === 'live_signal') return this.liveSignal(member, message);
    const id = 'actionId' in message ? message.actionId : undefined;
    if (id && member.actions.includes(id)) {
      member.conn?.send({ type: 'ack', actionId: id });
      this.sendState(member);
      return;
    }
    if (id) {
      member.actions.push(id);
      if (member.actions.length > RECENT_ACTIONS) member.actions.shift();
    }
    const off = member.conn?.clockOffset?.() ?? null;
    const sentAt = 'sentAt' in message ? message.sentAt : undefined;
    this.trace =
      sentAt !== undefined && off !== null
        ? { seat: member.seat, t0: sentAt - off, t1: Date.now() }
        : null;
    try {
      this.handle(member, message);
    } finally {
      this.trace = null;
    }
    if (id) member.conn?.send({ type: 'ack', actionId: id });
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
    if (this.started && !this.isOver() && this.gameId) {
      this.store?.progress(this.gameId, this.snapshot());
    }
    this.recordIfOver();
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
    // Joueur au trait absent : pas de délai d'inactivité, c'est le délai de reprise qui court.
    if (!seat || !member || member.conn === null) return;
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
    this.chat.clear();
    for (const t of this.reservations.values()) clearTimeout(t);
    this.reservations.clear();
    if (this.turnTimer) clearTimeout(this.turnTimer);
    if (this.warnTimer) clearTimeout(this.warnTimer);
    if (this.softTimer) clearTimeout(this.softTimer);
    for (const m of this.members) if (m.graceTimer) clearTimeout(m.graceTimer);
  }
}

// ---------------------------------------------------------------------------
// Registre

export class RoomRegistry {
  private readonly rooms = new Map<string, Room>();

  constructor(
    private readonly factory: (code: string, game: 'chess' | 'ludo', options: unknown) => Room,
    private readonly store: GameStore | null = null,
    private readonly onPresence: ((userIds: string[]) => void) | null = null,
    private readonly waiting: WaitingStore | null = null,
  ) {}

  /** Lot 4 : journal des signalements du chat (absent dans les tests sans base). */
  chatReports: ChatReportStore | null = null;

  /** Jeu d'une partie commencée et non terminée où ce compte a un siège, sinon null. */
  activeGameOf(userId: string): 'chess' | 'ludo' | null {
    return this.activeRoomOf(userId)?.game ?? null;
  }

  /** Salle de la partie en cours (commencée, non terminée) de ce compte, sinon null. */
  activeRoomOf(userId: string): Room | null {
    for (const room of this.rooms.values()) {
      if (room.isActive() && room.hasMember(userId)) return room;
    }
    return null;
  }

  create(game: 'chess' | 'ludo', options: unknown): Room {
    let code = generateCode();
    while (this.rooms.has(code)) code = generateCode();
    const room = this.factory(code, game, options);
    room.store = this.store;
    room.chat.reports = this.chatReports;
    room.waiting = this.waiting;
    room.onPresence = this.onPresence;
    this.rooms.set(code, room);
    return room;
  }

  /** Recrée au démarrage une salle d'attente persistée. */
  restoreWaiting(record: WaitingRecord): Room | null {
    if (this.rooms.has(record.code)) return null;
    let room: Room;
    try {
      room = this.factory(record.code, record.game, record.options);
    } catch {
      return null;
    }
    room.store = this.store;
    room.chat.reports = this.chatReports;
    room.waiting = this.waiting;
    room.onPresence = this.onPresence;
    if (!room.restoreWaiting(record)) {
      room.dispose();
      return null;
    }
    this.rooms.set(record.code, room);
    return room;
  }

  /** Recrée au démarrage une partie persistée « en cours ». */
  restore(
    code: string,
    snapshot: RoomSnapshot,
    info: { gameId: string; startedAt: Date; players: GameRecord['players'] },
  ): Room | null {
    if (this.rooms.has(code)) return null;
    let room: Room;
    try {
      room = this.factory(code, snapshot.game, snapshot.options);
    } catch {
      return null;
    }
    room.store = this.store;
    room.chat.reports = this.chatReports;
    room.waiting = this.waiting;
    room.onPresence = this.onPresence;
    if (!room.restore(snapshot, info)) return null;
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
      // Une partie en cours avec au moins un compte attend jusqu'à 24 h (reprise par compte).
      const resumable = room.keepsAlive();
      // Salle inutilisée (jamais lancée, le créateur seul) : elle part plus vite (Lot 2bis).
      const unused = !room.isStarted && room.members.length <= 1;
      const limit = resumable
        ? TIMINGS.accountResume
        : unused
          ? TIMINGS.unusedRoomExpiry
          : TIMINGS.roomExpiry;
      const idle = now - room.lastActivity >= limit;
      if (idle || room.members.length === 0) {
        const ids = room.userIds();
        room.abandon();
        room.forgetWaiting();
        room.dispose();
        this.rooms.delete(code);
        if (ids.length) this.onPresence?.(ids);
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
