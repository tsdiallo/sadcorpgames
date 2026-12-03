import type { Screen } from '../router';
import { h, replace } from '../ui/dom';
import { toast } from '../ui/toast';
import { isSignedIn } from '../account/api';
import { friendsApi } from '../account/friends-api';
import { statusText } from './presence';
import { INVITE_STATE_TEXT, invitesApi, type RoomInvite } from './invitations';
import type { OnlineSession } from './session';

/**
 * Salle d'attente commune (échecs, Ludo) : code à 6 caractères copiable, lien direct, sièges et
 * nombre de joueurs encore attendus. La partie démarre automatiquement côté serveur dès que la
 * salle est complète ; `onStarted` est alors appelé.
 */
export function lobbyScreen(
  root: HTMLElement,
  session: OnlineSession,
  options: { title: string; onStarted: () => void; onLeave: () => void },
): Screen {
  const link = `${location.origin}/${session.game}/room/${session.code}`;
  const seats = h('ul', { class: 'scores', 'aria-label': 'Joueurs de la salle' });
  const waiting = h('p', { class: 'muted', role: 'status' });
  const copy = (text: string, done: string): void => {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(
        () => toast(done),
        () => toast('Copie impossible : sélectionne le texte à la main.'),
      );
    } else toast('Copie impossible : sélectionne le texte à la main.');
  };

  // --- Inviter des amis (G4) : visible seulement avec un compte ; la salle reste privée,
  // joignable par son code ou par invitation.
  const friendList = h('ul', { class: 'plain-list' });
  const inviteState = h('ul', { class: 'plain-list', 'aria-live': 'polite' });
  const invitePanel = h(
    'section',
    { class: 'panel-box', 'aria-labelledby': 'invite-title', hidden: true },
    h('h2', { id: 'invite-title' }, 'Inviter des amis'),
    h(
      'p',
      { class: 'muted' },
      'Tes amis reçoivent l’invitation tout de suite s’ils sont connectés, sinon à leur retour. Le premier qui accepte prend la place libre ; les suivants sont prévenus que la salle est complète.',
    ),
    friendList,
    h('h3', {}, 'Invitations envoyées'),
    inviteState,
  );
  // Invité : aucun appel aux API des comptes, seulement une invitation à se connecter.
  const guestNote = h(
    'section',
    { class: 'panel-box', hidden: true },
    h('h2', {}, 'Inviter des amis'),
    h(
      'p',
      {},
      'Connecte-toi pour inviter des amis. ',
      h(
        'a',
        { href: '/compte', target: '_blank', rel: 'noopener' },
        'Se connecter (nouvel onglet)',
      ),
    ),
    h('p', { class: 'muted' }, 'En attendant, partage le lien ou le code de la salle.'),
  );
  const renderInvites = (invites: RoomInvite[]): void => {
    replace(
      inviteState,
      ...(invites.length
        ? invites.map((i) =>
            h(
              'li',
              { class: 'session-row' },
              h(
                'span',
                {},
                h('strong', {}, i.pseudo),
                ` — ${INVITE_STATE_TEXT[i.state]}${i.rank ? ` (n° ${i.rank})` : ''}`,
              ),
              i.state === 'pending'
                ? h(
                    'button',
                    {
                      class: 'btn',
                      type: 'button',
                      onclick: () => void invitesApi.cancel(i.id).catch(() => {}),
                    },
                    'Annuler',
                  )
                : null,
            ),
          )
        : [h('li', { class: 'muted' }, 'Aucune pour le moment.')]),
    );
  };
  const loadFriends = async (): Promise<void> => {
    let lists;
    try {
      lists = await friendsApi.lists();
    } catch {
      return; // sans compte : pas de panneau
    }
    invitePanel.hidden = false;
    if (!lists.friends.length) {
      replace(
        friendList,
        h(
          'li',
          { class: 'muted' },
          'Pas encore d’amis : ajoute-en depuis l’écran « Amis », ou donne le code de la salle.',
        ),
      );
      return;
    }
    replace(
      friendList,
      ...lists.friends.map((f) =>
        h(
          'li',
          { class: 'session-row' },
          h(
            'span',
            { class: 'friend-id' },
            h('strong', {}, f.pseudo),
            h('span', { class: `status status-${f.status}` }, statusText(f)),
          ),
          h(
            'button',
            {
              class: 'btn',
              type: 'button',
              onclick: (ev: Event) => {
                const btn = ev.currentTarget as HTMLButtonElement;
                btn.disabled = true;
                void invitesApi
                  .invite(session.code, [f.id])
                  .then(({ results }) => {
                    const r = results[0];
                    toast(
                      r?.ok
                        ? `Invitation envoyée à ${f.pseudo}.`
                        : (r?.message ?? 'Invitation impossible.'),
                    );
                    if (r?.ok) btn.textContent = 'Invité';
                    else btn.disabled = false;
                  })
                  .catch((err: unknown) => {
                    toast(err instanceof Error ? err.message : 'Invitation impossible.');
                    btn.disabled = false;
                  });
              },
            },
            'Inviter',
          ),
        ),
      ),
    );
  };

  const render = (): void => {
    const room = session.room;
    replace(
      seats,
      ...(room?.seats ?? []).map((s) =>
        h(
          'li',
          { class: s.seat === room?.you.seat ? 'is-active' : '' },
          s.displayName,
          ' — ',
          s.kind === 'ai'
            ? 'ordinateur'
            : s.kind === 'open'
              ? 'place libre'
              : s.seat === room?.you.seat
                ? 'toi'
                : s.connected
                  ? 'connecté'
                  : 'déconnecté',
        ),
      ),
    );
    const n = room?.waitingFor ?? 0;
    waiting.textContent =
      n > 0 ? `En attente de ${n} joueur${n > 1 ? 's' : ''}…` : 'La partie commence !';
  };

  replace(
    root,
    h(
      'div',
      { class: 'page' },
      h('div', { class: 'page-header' }, h('h1', {}, options.title)),
      h(
        'div',
        { class: 'panel-box' },
        h('p', { style: 'margin-top:0' }, 'Partage le lien de la partie :'),
        h('p', { class: 'muted', style: 'word-break:break-all;margin:0 0 8px' }, link),
        h(
          'div',
          { class: 'btn-row' },
          h(
            'button',
            { class: 'btn btn-primary', type: 'button', onclick: () => copy(link, 'Lien copié.') },
            'Copier le lien',
          ),
          // Feuille de partage du système (téléphones) quand le navigateur la propose.
          typeof navigator.share === 'function'
            ? h(
                'button',
                {
                  class: 'btn',
                  type: 'button',
                  onclick: () =>
                    void navigator
                      .share({ title: options.title, text: 'Rejoins ma partie :', url: link })
                      .catch(() => {}),
                },
                'Partager…',
              )
            : null,
        ),
        h('p', { class: 'muted', style: 'margin-bottom:0' }, 'Ou donne le code de la salle :'),
        h(
          'p',
          {
            class: 'room-code',
            'aria-label': `Code de la salle : ${session.code.split('').join(' ')}`,
          },
          session.code,
        ),
        h(
          'div',
          { class: 'btn-row' },
          h(
            'button',
            { class: 'btn', type: 'button', onclick: () => copy(session.code, 'Code copié.') },
            'Copier le code',
          ),
        ),
        waiting,
        seats,
        h(
          'button',
          { class: 'btn btn-danger', type: 'button', onclick: options.onLeave },
          'Quitter la salle',
        ),
      ),
      invitePanel,
      guestNote,
    ),
  );
  render();
  void isSignedIn().then((signed) => {
    if (!signed) {
      guestNote.hidden = false;
      return;
    }
    void loadFriends();
    invitesApi
      .forRoom(session.code)
      .then(renderInvites)
      .catch(() => {});
  });

  const off = session.on((e) => {
    if (e.kind === 'message' && e.message.type === 'room_invites') {
      renderInvites(e.message.invites);
      return;
    }
    if (e.kind === 'moved') {
      waiting.textContent =
        'Ta place a été reprise dans un autre onglet ou sur un autre appareil. Cet onglet ne joue plus : continue là-bas, ou recharge cette page pour revenir ici.';
      replace(seats);
      return;
    }
    if (e.kind === 'room') render();
    if (e.kind === 'state' || (e.kind === 'room' && e.room.started)) options.onStarted();
  });
  if (session.room?.started && session.state) queueMicrotask(options.onStarted);

  return {
    unmount() {
      off();
      replace(root);
    },
  };
}

/**
 * Bandeau d'état réseau pour les parties en ligne : connexion perdue / rétablie, adversaire
 * déconnecté, avertissement d'inactivité, salle disparue.
 */
export function onlineBanner(
  session: OnlineSession,
  seatName: (seat: string) => string,
): {
  element: HTMLElement;
  dispose: () => void;
} {
  const element = h('div', { class: 'result net-banner', role: 'status', hidden: true });
  let opponentAway: string | null = null;
  const show = (text: string | null): void => {
    element.hidden = text === null;
    element.textContent = text ?? '';
  };
  const off = session.on((e) => {
    if (e.kind === 'status') {
      if (e.status === 'reconnecting') show('Connexion perdue — reconnexion en cours…');
      else if (e.status === 'failed')
        show('Impossible de joindre le serveur. Reviens à l’accueil et réessaie.');
      else if (e.status === 'open') show(opponentAway);
    } else if (e.kind === 'moved') {
      show(
        'Ta place a été reprise dans un autre onglet ou sur un autre appareil. Cet onglet ne joue plus : continue là-bas, ou recharge cette page pour revenir ici.',
      );
    } else if (e.kind === 'lost') {
      show(
        'Cette salle n’existe plus (le serveur a sans doute redémarré). Reviens à l’accueil pour créer une nouvelle salle.',
      );
    } else if (e.kind === 'message') {
      const m = e.message;
      if (m.type === 'opponent_disconnected') {
        // G5 : un compte garde sa place 24 h (il reprendra la partie), un invité 3 minutes.
        opponentAway =
          (m.graceSeconds ?? 180) >= 3600
            ? `${seatName(m.seat)} s’est déconnecté. Sa place est gardée ${Math.round((m.graceSeconds ?? 0) / 3600)} h : il pourra reprendre la partie plus tard.`
            : `${seatName(m.seat)} s’est déconnecté. Sa place est gardée 3 minutes.`;
        show(opponentAway);
      } else if (m.type === 'opponent_reconnected') {
        opponentAway = null;
        show(null);
        toast(`${seatName(m.seat)} est de retour.`);
      } else if (m.type === 'seat_replaced_by_ai') {
        opponentAway = null;
        show(null);
        toast(`${seatName(m.seat)} est remplacé par l’ordinateur.`);
      } else if (m.type === 'inactivity_warning') {
        toast(
          m.seat === session.mySeat
            ? `À toi de jouer : sans action dans ${m.secondsLeft} s, tu perds ta place.`
            : `${seatName(m.seat)} doit jouer dans ${m.secondsLeft} s.`,
          5000,
        );
      } else if (m.type === 'invalid_action' || m.type === 'error') {
        toast(m.message);
      }
    }
  });
  return { element, dispose: off };
}
