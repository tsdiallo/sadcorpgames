import type { ChatEntry, ClientMessage, Seat, SeatInfo, ServerMessage } from '@jeux/protocol';
import { NetClient, type NetStatus } from './client';
import { clearIdentity, loadIdentity, releaseIdentity, saveIdentity } from './identity';
import { recordLatency } from './latency';
import { loadGuestName, loadShareLocalTime, localUtcOffset, saveShareLocalTime } from './profile';

/**
 * Session en ligne côté client : une salle, une connexion. Garde le dernier état de salle et le
 * dernier état de jeu (brut, relu par l'écran avec chess-core / ludo-core), et rejoint la salle
 * automatiquement avec le même `playerId` après une reconnexion réseau.
 */
type RoomState = Extract<ServerMessage, { type: 'room_state' }>;
/** Pendule ou minuteur reçu du serveur, avec l'heure locale de réception (pour décompter). */
export type ClockState = Extract<ServerMessage, { type: 'clock' }> & { at: number };
export type TurnTimerState = Extract<ServerMessage, { type: 'turn_timer' }> & { at: number };

export type SessionEvent =
  | { kind: 'room'; room: RoomState }
  | { kind: 'state'; state: unknown }
  | { kind: 'message'; message: ServerMessage }
  | { kind: 'status'; status: NetStatus }
  /** La salle n'existe plus côté serveur (par exemple après un redémarrage). */
  | { kind: 'lost' }
  /** Ce siège a été repris dans un autre onglet (ou appareil) : cet onglet se déconnecte. */
  | { kind: 'moved' }
  /** Lot 3 : exclu par le créateur de la salle (plus de reconnexion automatique). */
  | { kind: 'kicked' };

/**
 * Place voulue en rejoignant : `auto` reprend le siège de l'onglet s'il est libre (sinon erreur
 * `seat-elsewhere`), `mine` le reprend même s'il est ouvert ailleurs (l'autre onglet est alors
 * déconnecté), `other` demande une autre place libre.
 */
export type SeatChoice = 'auto' | 'mine' | 'other';

/** Actions de jeu : chacune porte un identifiant, pour que le serveur ne l'applique qu'une fois. */
const ACTIONS = new Set<ClientMessage['type']>([
  'chess_move',
  'ludo_roll',
  'ludo_choose_token',
  'resign',
  'offer_draw',
  'accept_draw',
  'decline_draw',
  'claim_victory',
  'resume_control',
  'hand_to_ai',
]);

/** Identifiant d'action unique (8 à 64 caractères [A-Za-z0-9_-]). */
export function newActionId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export class OnlineSession {
  room: RoomState | null = null;
  state: unknown = null;
  /** Dernière pendule d'échecs reçue (lot 3), null sans pendule. */
  clock: ClockState | null = null;
  /** Dernier minuteur de tour au Ludo (lot 3), null sans minuteur. */
  turnTimer: TurnTimerState | null = null;
  /** Lot 4 : messages récents de la salle (en mémoire seulement, jamais enregistrés). */
  chatLog: ChatEntry[] = [];
  /** Dernier message lu (identifiant), pour le badge des non-lus. */
  chatSeen = 0;
  private readonly listeners = new Set<(e: SessionEvent) => void>();
  private readonly offs: (() => void)[] = [];
  private disposed = false;
  /** Actions envoyées sans accusé de réception : renvoyées (même identifiant) après reconnexion. */
  private readonly pending = new Map<string, ClientMessage>();
  private rejoining = false;
  /** Heure locale déjà annoncée sur cette connexion (renvoyée après chaque reconnexion). */
  private timeSent = false;

  private constructor(
    readonly game: 'chess' | 'ludo',
    private readonly client: NetClient,
    public code: string,
    private playerId: string | null,
  ) {
    this.offs.push(
      client.onMessage((m) => this.receive(m)),
      client.onStatus((status) => this.emit({ kind: 'status', status })),
      client.onReopen(() => {
        this.rejoining = true;
        this.timeSent = false;
        this.client.send(this.joinMessage());
      }),
    );
  }

  /** Crée une salle ; résolue quand le serveur a attribué le code et le siège. */
  static async create(
    game: 'chess' | 'ludo',
    create: Extract<ClientMessage, { type: 'create_room' }>,
  ): Promise<OnlineSession> {
    const client = new NetClient();
    await client.connect();
    const session = new OnlineSession(game, client, '', null);
    const created = await session.waitFor(
      (m) => m.type === 'room_created' || m.type === 'error',
      () => client.send(withGuestName(create)),
    );
    if (created.type !== 'room_created') {
      session.dispose();
      throw new OnlineError(created.type === 'error' ? created.message : 'Création impossible.');
    }
    session.code = created.code;
    session.playerId = created.playerId;
    saveIdentity(created.code, created.playerId);
    return session;
  }

  /** Rejoint une salle (en reprenant son siège si cet onglet en a un pour cette salle). */
  static async join(
    game: 'chess' | 'ludo',
    code: string,
    choice: SeatChoice = 'auto',
    resumeCode?: string,
  ): Promise<OnlineSession> {
    // Code de reprise (Lot 2b) : il remplace le jeton de l'onglet, qui n'existe pas ici.
    const found = choice === 'other' || resumeCode ? null : await loadIdentity(code);
    if (found?.elsewhere && choice === 'auto') {
      throw new OnlineError(
        'Ta place dans cette salle est déjà ouverte dans un autre onglet de ce navigateur.',
        'seat-elsewhere',
      );
    }
    const client = new NetClient();
    await client.connect();
    const session = new OnlineSession(game, client, code, found?.playerId ?? null);
    const answer = await session.waitFor(
      (m) => m.type === 'room_state' || m.type === 'error',
      () =>
        client.send(resumeCode ? { type: 'join_room', code, resumeCode } : session.joinMessage()),
    );
    if (answer.type === 'error') {
      session.dispose();
      throw new OnlineError(answer.message, answer.code);
    }
    if (answer.type === 'room_state' && answer.game !== game) {
      session.dispose();
      throw new OnlineError(
        `Cette salle est une partie de ${answer.game === 'chess' ? 'échecs' : 'Ludo'}.`,
      );
    }
    return session;
  }

  get mySeat(): Seat | null {
    return this.room?.you.seat ?? null;
  }

  get seats(): SeatInfo[] {
    return this.room?.seats ?? [];
  }

  get status(): NetStatus {
    return this.client.currentStatus;
  }

  on(fn: (e: SessionEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /**
   * Envoie un message. Une action de jeu reçoit un identifiant et reste en attente jusqu'à
   * l'accusé de réception : si la connexion tombe entre-temps, elle est renvoyée telle quelle
   * après la reconnexion, et le serveur ne l'applique pas deux fois.
   */
  send(message: ClientMessage): boolean {
    if (ACTIONS.has(message.type) && !('actionId' in message && message.actionId)) {
      const actionId = newActionId();
      const withId = { ...message, actionId, sentAt: Date.now() } as ClientMessage;
      this.pending.set(actionId, withId);
      return this.client.send(withId);
    }
    return this.client.send(message);
  }

  /** Départ volontaire : le serveur libère le siège et l'identité est oubliée. */
  leave(): void {
    this.client.send({ type: 'leave_room' });
    clearIdentity(this.code);
    this.dispose();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const off of this.offs) off();
    this.listeners.clear();
    this.client.close();
  }

  private joinMessage(): ClientMessage {
    return withGuestName(
      this.playerId
        ? { type: 'join_room', code: this.code, playerId: this.playerId }
        : { type: 'join_room', code: this.code },
    );
  }

  /** Montrer (ou cacher) son heure locale aux autres joueurs ; le choix est retenu. */
  setShareLocalTime(on: boolean): void {
    saveShareLocalTime(on);
    this.timeSent = on;
    this.client.send({ type: 'share_local_time', utcOffset: on ? localUtcOffset() : null });
  }

  private receive(m: ServerMessage): void {
    if (m.type === 'ack') {
      this.pending.delete(m.actionId);
    } else if (m.type === 'room_state') {
      this.room = m;
      this.playerId = m.you.playerId;
      saveIdentity(m.code, m.you.playerId);
      if (!this.timeSent && loadShareLocalTime()) {
        this.timeSent = true;
        this.client.send({ type: 'share_local_time', utcOffset: localUtcOffset() });
      }
      if (this.rejoining) {
        this.rejoining = false;
        for (const action of this.pending.values()) this.client.send(action);
      }
      this.emit({ kind: 'room', room: m });
    } else if (m.type === 'game_state') {
      this.state = m.state;
      this.emit({ kind: 'state', state: m.state });
      if (m.trace && m.trace.seat !== this.mySeat) this.measure(m.trace);
    } else if (m.type === 'clock') {
      this.clock = { ...m, at: performance.now() };
    } else if (m.type === 'turn_timer') {
      this.turnTimer = { ...m, at: performance.now() };
    } else if (m.type === 'chat_history') {
      this.chatLog = m.entries;
    } else if (m.type === 'chat') {
      this.chatLog = [...this.chatLog, m.entry].slice(-100);
    } else if (m.type === 'error' && m.code === 'room-not-found') {
      clearIdentity(this.code);
      this.emit({ kind: 'lost' });
    } else if (m.type === 'error' && m.code === 'kicked') {
      clearIdentity(this.code);
      this.client.close();
      this.emit({ kind: 'kicked' });
    } else if (m.type === 'error' && m.code === 'moved-elsewhere') {
      // Plus de reconnexion automatique : sinon les deux onglets se reprendraient le siège.
      releaseIdentity(this.code);
      this.client.close();
      this.emit({ kind: 'moved' });
    }
    this.emit({ kind: 'message', message: m });
  }

  /**
   * Coup d'un autre joueur : l'écran vient d'appliquer le nouvel état ; l'image est à l'écran au
   * début de l'image suivante (deux rafraîchissements). Heure ramenée à celle du serveur.
   */
  private measure(trace: { t0: number; t1: number; t2: number }): void {
    const off = this.client.clockOffset;
    if (off === null || typeof requestAnimationFrame !== 'function') return;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        recordLatency(trace, Date.now() - off);
      }),
    );
  }

  private emit(e: SessionEvent): void {
    for (const fn of [...this.listeners]) fn(e);
  }

  private waitFor(
    match: (m: ServerMessage) => boolean,
    trigger: () => void,
    timeoutMs = 8000,
  ): Promise<ServerMessage> {
    return new Promise((resolve, reject) => {
      const off = this.client.onMessage((m) => {
        if (!match(m)) return;
        off();
        window.clearTimeout(timer);
        resolve(m);
      });
      const timer = window.setTimeout(() => {
        off();
        reject(new OnlineError('Le serveur ne répond pas.'));
      }, timeoutMs);
      trigger();
    });
  }
}

/** Nom choisi en invité, joint à la création ou à l'arrivée (ignoré pour un compte). */
function withGuestName<T extends ClientMessage>(message: T): T {
  const name = loadGuestName();
  return name ? { ...message, guestName: name } : message;
}

export class OnlineError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'OnlineError';
  }
}

/** Message d'erreur lisible pour une erreur de connexion ou de salle. */
export function describeOnlineError(err: unknown): string {
  if (err instanceof OnlineError) return err.message;
  return 'Le serveur de jeu est injoignable. Vérifie ta connexion, puis réessaie dans un instant.';
}
