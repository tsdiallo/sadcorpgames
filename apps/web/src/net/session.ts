import type { ClientMessage, Seat, SeatInfo, ServerMessage } from '@jeux/protocol';
import { NetClient, type NetStatus } from './client';
import { clearIdentity, loadIdentity, releaseIdentity, saveIdentity } from './identity';

/**
 * Session en ligne côté client : une salle, une connexion. Garde le dernier état de salle et le
 * dernier état de jeu (brut, relu par l'écran avec chess-core / ludo-core), et rejoint la salle
 * automatiquement avec le même `playerId` après une reconnexion réseau.
 */
type RoomState = Extract<ServerMessage, { type: 'room_state' }>;

export type SessionEvent =
  | { kind: 'room'; room: RoomState }
  | { kind: 'state'; state: unknown }
  | { kind: 'message'; message: ServerMessage }
  | { kind: 'status'; status: NetStatus }
  /** La salle n'existe plus côté serveur (par exemple après un redémarrage). */
  | { kind: 'lost' }
  /** Ce siège a été repris dans un autre onglet (ou appareil) : cet onglet se déconnecte. */
  | { kind: 'moved' };

/**
 * Place voulue en rejoignant : `auto` reprend le siège de l'onglet s'il est libre (sinon erreur
 * `seat-elsewhere`), `mine` le reprend même s'il est ouvert ailleurs (l'autre onglet est alors
 * déconnecté), `other` demande une autre place libre.
 */
export type SeatChoice = 'auto' | 'mine' | 'other';

export class OnlineSession {
  room: RoomState | null = null;
  state: unknown = null;
  private readonly listeners = new Set<(e: SessionEvent) => void>();
  private readonly offs: (() => void)[] = [];
  private disposed = false;

  private constructor(
    readonly game: 'chess' | 'ludo',
    private readonly client: NetClient,
    public code: string,
    private playerId: string | null,
  ) {
    this.offs.push(
      client.onMessage((m) => this.receive(m)),
      client.onStatus((status) => this.emit({ kind: 'status', status })),
      client.onReopen(() => this.client.send(this.joinMessage())),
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
      () => client.send(create),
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
  ): Promise<OnlineSession> {
    const found = choice === 'other' ? null : await loadIdentity(code);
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
      () => client.send(session.joinMessage()),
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

  send(message: ClientMessage): boolean {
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
    return this.playerId
      ? { type: 'join_room', code: this.code, playerId: this.playerId }
      : { type: 'join_room', code: this.code };
  }

  private receive(m: ServerMessage): void {
    if (m.type === 'room_state') {
      this.room = m;
      this.playerId = m.you.playerId;
      saveIdentity(m.code, m.you.playerId);
      this.emit({ kind: 'room', room: m });
    } else if (m.type === 'game_state') {
      this.state = m.state;
      this.emit({ kind: 'state', state: m.state });
    } else if (m.type === 'error' && m.code === 'room-not-found') {
      clearIdentity(this.code);
      this.emit({ kind: 'lost' });
    } else if (m.type === 'error' && m.code === 'moved-elsewhere') {
      // Plus de reconnexion automatique : sinon les deux onglets se reprendraient le siège.
      releaseIdentity(this.code);
      this.client.close();
      this.emit({ kind: 'moved' });
    }
    this.emit({ kind: 'message', message: m });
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
