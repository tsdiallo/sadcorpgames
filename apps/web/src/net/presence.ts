import type { ServerMessage } from '@jeux/protocol';
import { NetClient, defaultServerUrl } from './client';

/**
 * Connexion de présence (phase 3, G3) : tant qu'un compte est connecté, l'application garde un
 * WebSocket ouvert (avec ticket), sur tous les écrans. C'est lui qui fait paraître le joueur « en
 * ligne » pour ses amis, et qui reçoit en temps réel le statut des amis (`presence`) et les
 * changements de la liste (`friends_changed`), ainsi que les invitations à jouer (G4).
 * Sans compte : aucune connexion de présence.
 */
export type FriendStatus = Extract<ServerMessage, { type: 'presence' }>;
type Relayed = Extract<
  ServerMessage,
  {
    type:
      | 'presence'
      | 'friends_changed'
      | 'invitation'
      | 'invitations_changed'
      | 'rewards'
      | 'game_summary';
  }
>;
type Listener = (m: Relayed) => void;

class Presence {
  private client: NetClient | null = null;
  private readonly listeners = new Set<Listener>();
  private syncing: Promise<void> | null = null;

  on(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /**
   * Aligne la connexion sur l'état du compte : ouverte si connecté, fermée sinon. `signedIn` évite
   * une requête quand l'appelant le sait déjà (après connexion, déconnexion, suppression).
   */
  sync(signedIn?: boolean): Promise<void> {
    this.syncing ??= this.doSync(signedIn).finally(() => (this.syncing = null));
    return this.syncing;
  }

  private async doSync(signedIn?: boolean): Promise<void> {
    const connected =
      signedIn ??
      (await fetch('/api/auth/get-session', { credentials: 'same-origin' })
        .then((r) => (r.ok ? (r.json() as Promise<{ user?: unknown } | null>) : null))
        .then((d) => Boolean(d?.user))
        .catch(() => false));
    if (!connected) {
      this.client?.close();
      this.client = null;
      return;
    }
    if (this.client) return;
    const client = new NetClient(presenceUrl);
    this.client = client;
    client.onMessage((m) => {
      if (
        m.type === 'presence' ||
        m.type === 'friends_changed' ||
        m.type === 'invitation' ||
        m.type === 'invitations_changed' ||
        m.type === 'rewards' ||
        m.type === 'game_summary'
      ) {
        for (const fn of [...this.listeners]) fn(m);
      }
    });
    // Après une reconnexion, la liste a pu changer : les écrans la relisent.
    client.onReopen(() => {
      for (const fn of [...this.listeners]) {
        fn({ type: 'friends_changed' });
        fn({ type: 'invitations_changed' });
      }
    });
    await client.connect().catch(() => {
      /* serveur absent : la reconnexion automatique de NetClient s'en occupe */
    });
  }
}

/** Adresse avec ticket ; sans compte (401), on n'ouvre PAS de connexion de présence invitée. */
async function presenceUrl(): Promise<string> {
  const res = await fetch('/api/account/ws-ticket', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  if (!res.ok) throw new Error('Pas de compte connecté');
  const { ticket } = (await res.json()) as { ticket: string };
  return `${defaultServerUrl()}?ticket=${encodeURIComponent(ticket)}`;
}

export const presence = new Presence();

export const STATUS_LABELS = {
  online: 'En ligne',
  offline: 'Hors ligne',
  'in-game': 'En partie',
} as const;

export function statusText(s: {
  status: keyof typeof STATUS_LABELS;
  game?: string | undefined;
}): string {
  if (s.status === 'in-game') return `En partie : ${s.game === 'ludo' ? 'Ludo' : 'échecs'}`;
  return STATUS_LABELS[s.status];
}
