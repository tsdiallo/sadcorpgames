import type { ServerMessage } from '@jeux/protocol';
import { ApiError } from '../account/api';
import { h, replace } from '../ui/dom';
import { toast } from '../ui/toast';
import { presence } from './presence';

/**
 * Invitations entre amis côté client (phase 3, G4).
 * - Carte en temps réel : quand un ami m'invite, une carte s'affiche sur n'importe quel écran
 *   (Rejoindre / Refuser / Plus tard). Sans réponse, elle disparaît au bout de 2 minutes : l'invitation
 *   reste dans la cloche de l'accueil tant qu'elle est valable.
 * - API : liste, acceptation (place réservée puis entrée dans la salle), refus, effacement.
 */
export type Invitation = Extract<ServerMessage, { type: 'invitation' }>;

export interface ReceivedInvite {
  id: string;
  fromPseudo: string;
  game: 'chess' | 'ludo';
  code: string;
  state: 'pending' | 'accepted' | 'declined' | 'expired' | 'cancelled' | 'too-late';
  expiresAt: string;
  availability: 'open' | 'expired' | 'room-gone' | 'started' | 'full' | 'answered';
}

export const GAME_NAMES = { chess: 'd’échecs', ludo: 'de Ludo' } as const;

export const AVAILABILITY_TEXT: Record<ReceivedInvite['availability'], string> = {
  open: '',
  expired: 'Invitation expirée.',
  'room-gone': 'Cette salle n’existe plus.',
  started: 'La partie a déjà commencé sans toi.',
  full: 'La salle est complète.',
  answered: '',
};

async function post<T>(path: string, body: unknown = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Serveur injoignable.');
  }
  const data = (await res.json().catch(() => null)) as
    (T & { error?: string; message?: string }) | null;
  if (!res.ok) {
    throw new ApiError(
      res.status,
      data?.error ?? String(res.status),
      data?.message ?? 'Action impossible.',
    );
  }
  return data as T;
}

export const invitesApi = {
  async received(): Promise<ReceivedInvite[]> {
    const res = await fetch('/api/invites', { credentials: 'same-origin' });
    if (!res.ok) return [];
    return ((await res.json()) as { received: ReceivedInvite[] }).received;
  },
  accept: (id: string) =>
    post<{ code: string; game: 'chess' | 'ludo' }>(`/api/invites/${id}/accept`),
  decline: (id: string) => post(`/api/invites/${id}/decline`),
  dismiss: (id: string) => post(`/api/invites/${id}/dismiss`),
  cancel: (id: string) => post(`/api/invites/${id}/cancel`),
  invite: (code: string, userIds: string[]) =>
    post<{ results: { userId: string; ok: boolean; message?: string }[] }>('/api/invites', {
      code,
      userIds,
    }),
  async forRoom(code: string) {
    const res = await fetch(`/api/invites/room/${code}`, { credentials: 'same-origin' });
    if (!res.ok) return [];
    return ((await res.json()) as { invites: RoomInvite[] }).invites;
  },
};

export type RoomInvite = Extract<ServerMessage, { type: 'room_invites' }>['invites'][number];

/** Navigation interne (passe par le routeur, sans recharger la page). */
export function goTo(path: string): void {
  const a = h('a', { href: path, 'data-link': true, hidden: true });
  document.body.append(a);
  a.click();
  a.remove();
}

/** Accepte puis entre dans la salle ; un refus du serveur s'affiche tel quel. */
export async function acceptAndJoin(id: string): Promise<boolean> {
  try {
    const { code, game } = await invitesApi.accept(id);
    goTo(`/${game}/room/${code}`);
    return true;
  } catch (err) {
    toast(err instanceof ApiError ? err.message : 'Impossible de rejoindre.', 5000);
    return false;
  }
}

// --- Carte en temps réel -----------------------------------------------------------------

const CARD_MS = 2 * 60_000;

export function initInvitationCards(): void {
  const stack = h('div', { class: 'invite-stack', 'aria-live': 'polite' });
  document.body.append(stack);
  presence.on((m) => {
    if (m.type !== 'invitation') return;
    const close = (): void => {
      window.clearTimeout(timer);
      card.remove();
    };
    const card = h(
      'section',
      { class: 'invite-card', role: 'alertdialog', 'aria-label': 'Invitation à jouer' },
      h('p', {}, h('strong', {}, m.fromPseudo), ` t’invite à une partie ${GAME_NAMES[m.game]}.`),
    );
    const actions = h(
      'div',
      { class: 'btn-row' },
      h(
        'button',
        {
          class: 'btn btn-primary',
          type: 'button',
          onclick: () => void acceptAndJoin(m.id).then(close),
        },
        'Rejoindre',
      ),
      h(
        'button',
        {
          class: 'btn',
          type: 'button',
          onclick: () =>
            void invitesApi
              .decline(m.id)
              .then(() => toast('Invitation refusée.'))
              .catch(() => {})
              .finally(close),
        },
        'Refuser',
      ),
      h('button', { class: 'btn', type: 'button', onclick: close }, 'Plus tard'),
    );
    card.append(actions);
    stack.append(card);
    // Ignorée : la carte s'efface, l'invitation reste dans la cloche de l'accueil.
    const timer = window.setTimeout(close, CARD_MS);
  });
}

/** Liste des invitations reçues (cloche de l'accueil). */
export function renderInvitationList(
  list: HTMLElement,
  invites: ReceivedInvite[],
  reload: () => void,
): void {
  const visible = invites.filter((i) => i.state === 'pending' || i.availability !== 'answered');
  replace(
    list,
    ...visible.map((i) => {
      const reason =
        i.state === 'pending'
          ? AVAILABILITY_TEXT[i.availability]
          : AVAILABILITY_TEXT[i.availability] || 'Invitation close.';
      const usable = i.state === 'pending' && i.availability === 'open';
      return h(
        'li',
        { class: 'session-row' },
        h(
          'div',
          {},
          h('strong', {}, i.fromPseudo),
          ` t’invite à une partie ${GAME_NAMES[i.game]}.`,
          reason ? h('div', { class: 'muted' }, reason) : null,
        ),
        h(
          'div',
          { class: 'btn-row' },
          usable
            ? h(
                'button',
                {
                  class: 'btn btn-primary',
                  type: 'button',
                  onclick: () => void acceptAndJoin(i.id),
                },
                'Rejoindre',
              )
            : null,
          usable
            ? h(
                'button',
                {
                  class: 'btn',
                  type: 'button',
                  onclick: () => void invitesApi.decline(i.id).finally(reload),
                },
                'Refuser',
              )
            : h(
                'button',
                {
                  class: 'btn',
                  type: 'button',
                  onclick: () => void invitesApi.dismiss(i.id).finally(reload),
                },
                'Effacer',
              ),
        ),
      );
    }),
  );
}

export const INVITE_STATE_TEXT: Record<RoomInvite['state'], string> = {
  pending: 'en attente',
  accepted: 'a accepté',
  declined: 'a refusé',
  expired: 'sans réponse (expirée)',
  cancelled: 'annulée',
  'too-late': 'trop tard (salle complète)',
};
