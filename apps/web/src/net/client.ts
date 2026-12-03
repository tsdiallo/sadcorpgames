import { isSignedIn } from '../account/api';
import {
  PROTOCOL_VERSION,
  parseServerMessage,
  type ClientMessage,
  type ServerMessage,
} from '@jeux/protocol';

/**
 * Connexion WebSocket au serveur de jeu (même origine, chemin /ws?v=<version du protocole>).
 * Répond aux pings, se reconnecte seule après une coupure (0,5 s, 1 s, 2 s… puis toutes les 15 s
 * environ, avec un écart aléatoire de ±30 % pour que tous les joueurs ne reviennent pas en même
 * temps après un redémarrage du serveur), pendant 3 min, et signale son état. Les messages reçus
 * sont validés par le schéma du protocole ; un type inconnu (serveur plus récent) est ignoré.
 *
 * Phase 3 (G2) : avant CHAQUE ouverture (première connexion comme reconnexion), le client demande
 * un ticket à usage unique (30 s) si un compte est connecté, et ouvre `/ws?ticket=…`. Sans compte,
 * il ouvre `/ws` comme invité (identité d'onglet de l'étape E).
 */
export type NetStatus = 'connecting' | 'open' | 'reconnecting' | 'failed' | 'closed';

/** Durée pendant laquelle on retente de se reconnecter (redémarrage du serveur compris). */
export const RETRY_WINDOW_MS = 3 * 60_000;
const RETRY_MAX_MS = 15_000;

/** Délai avant la tentative n° `attempt` (0, 1, 2…) : exponentiel plafonné, ±30 %. */
export function retryDelay(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(RETRY_MAX_MS, 500 * 2 ** attempt);
  return Math.round(base * (0.7 + 0.6 * random()));
}

/** Adresse du WebSocket, avec la version du protocole du client. */
export function defaultServerUrl(): string {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/ws?v=${PROTOCOL_VERSION}`;
}

/** Adresse du WebSocket avec un ticket de compte si l'on est connecté, sinon en invité. */
export async function ticketedServerUrl(): Promise<string> {
  const base = defaultServerUrl();
  if (!(await isSignedIn())) return base; // invité : pas de demande de ticket (elle serait refusée)
  try {
    const res = await fetch('/api/account/ws-ticket', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    if (!res.ok) return base; // 401 : pas de compte connecté → invité
    const { ticket } = (await res.json()) as { ticket?: string };
    return ticket ? `${base}&ticket=${encodeURIComponent(ticket)}` : base;
  } catch {
    return base; // API injoignable : le WebSocket dira lui-même si le serveur répond
  }
}

export class NetClient {
  private ws: WebSocket | null = null;
  /** Décalage de l'horloge locale sur celle du serveur (ms, local − serveur), estimé par lui. */
  clockOffset: number | null = null;
  private status: NetStatus = 'closed';
  private attempt = 0;
  /** Début de la série de tentatives de reconnexion en cours. */
  private retryStartedAt = 0;
  private retryTimer: number | undefined;
  private closedByUser = false;
  private readonly messageListeners = new Set<(m: ServerMessage) => void>();
  private readonly statusListeners = new Set<(s: NetStatus) => void>();
  private readonly reopenListeners = new Set<() => void>();

  constructor(private readonly url: () => Promise<string> = ticketedServerUrl) {}

  get currentStatus(): NetStatus {
    return this.status;
  }

  onMessage(fn: (m: ServerMessage) => void): () => void {
    this.messageListeners.add(fn);
    return () => this.messageListeners.delete(fn);
  }

  onStatus(fn: (s: NetStatus) => void): () => void {
    this.statusListeners.add(fn);
    return () => this.statusListeners.delete(fn);
  }

  /** Appelé après une reconnexion réussie (pour rejoindre à nouveau la salle). */
  onReopen(fn: () => void): () => void {
    this.reopenListeners.add(fn);
    return () => this.reopenListeners.delete(fn);
  }

  /** Première connexion : résolue à l'ouverture, rejetée si le serveur est injoignable. */
  connect(): Promise<void> {
    this.closedByUser = false;
    this.setStatus('connecting');
    return new Promise((resolve, reject) => {
      let settled = false;
      this.open(
        () => {
          settled = true;
          resolve();
        },
        () => {
          if (!settled) {
            settled = true;
            this.setStatus('failed');
            reject(new Error('Serveur injoignable'));
          }
        },
      );
    });
  }

  send(message: ClientMessage): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(message));
    return true;
  }

  close(): void {
    this.closedByUser = true;
    window.clearTimeout(this.retryTimer);
    this.ws?.close(1000);
    this.ws = null;
    this.setStatus('closed');
  }

  private open(onFirstOpen?: () => void, onFirstFail?: () => void): void {
    this.url().then(
      (url) => {
        if (this.closedByUser) return;
        this.openSocket(url, onFirstOpen, onFirstFail);
      },
      () => {
        // Adresse impossible à obtenir (ticket refusé, API absente) : comme un échec d'ouverture.
        if (this.closedByUser) return;
        if (onFirstFail) onFirstFail();
        else this.scheduleRetry();
      },
    );
  }

  private openSocket(url: string, onFirstOpen?: () => void, onFirstFail?: () => void): void {
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch {
      onFirstFail?.();
      return;
    }
    this.ws = ws;
    let opened = false;
    ws.addEventListener('open', () => {
      opened = true;
      const wasReconnect = this.attempt > 0;
      this.attempt = 0;
      this.setStatus('open');
      onFirstOpen?.();
      if (wasReconnect) for (const fn of this.reopenListeners) fn();
    });
    ws.addEventListener('message', (ev: MessageEvent<unknown>) => {
      if (typeof ev.data !== 'string') return;
      const parsed = parseServerMessage(ev.data);
      if (!parsed.ok) return;
      if (parsed.message.type === 'ping') {
        if (parsed.message.off !== undefined) this.clockOffset = parsed.message.off;
        this.send({ type: 'pong', t: parsed.message.t, c: Date.now() });
        return;
      }
      for (const fn of this.messageListeners) fn(parsed.message);
    });
    ws.addEventListener('close', () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.closedByUser) return;
      if (!opened && onFirstFail) {
        onFirstFail();
        return;
      }
      this.scheduleRetry();
    });
  }

  private scheduleRetry(): void {
    if (this.attempt === 0) this.retryStartedAt = Date.now();
    const delay = retryDelay(this.attempt);
    if (Date.now() + delay - this.retryStartedAt > RETRY_WINDOW_MS) {
      this.setStatus('failed');
      return;
    }
    this.attempt++;
    this.setStatus('reconnecting');
    this.retryTimer = window.setTimeout(() => this.open(), delay);
  }

  private setStatus(s: NetStatus): void {
    if (s === this.status) return;
    this.status = s;
    for (const fn of this.statusListeners) fn(s);
  }
}
