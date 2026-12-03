import { isSignedIn } from '../account/api';
import { parseServerMessage, type ClientMessage, type ServerMessage } from '@jeux/protocol';

/**
 * Connexion WebSocket au serveur de jeu (même origine, chemin /ws). Répond aux pings, se
 * reconnecte seule après une coupure (0,5 s, 1 s, 2 s… jusqu'à 30 s environ), et signale son
 * état. Les messages reçus sont validés par le schéma du protocole.
 *
 * Phase 3 (G2) : avant CHAQUE ouverture (première connexion comme reconnexion), le client demande
 * un ticket à usage unique (30 s) si un compte est connecté, et ouvre `/ws?ticket=…`. Sans compte,
 * il ouvre `/ws` comme invité (identité d'onglet de l'étape E).
 */
export type NetStatus = 'connecting' | 'open' | 'reconnecting' | 'failed' | 'closed';

const RETRY_DELAYS = [500, 1000, 2000, 4000, 8000, 15000];

export function defaultServerUrl(): string {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/ws`;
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
    return ticket ? `${base}?ticket=${encodeURIComponent(ticket)}` : base;
  } catch {
    return base; // API injoignable : le WebSocket dira lui-même si le serveur répond
  }
}

export class NetClient {
  private ws: WebSocket | null = null;
  private status: NetStatus = 'closed';
  private attempt = 0;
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
        this.send({ type: 'pong', t: parsed.message.t });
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
    const delay = RETRY_DELAYS[this.attempt];
    if (delay === undefined) {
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
