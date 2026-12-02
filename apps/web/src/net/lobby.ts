import type { Screen } from '../router';
import { h, replace } from '../ui/dom';
import { toast } from '../ui/toast';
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
        h(
          'p',
          { style: 'margin-top:0' },
          'Donne ce code aux autres joueurs (même réseau Wi-Fi ou local) :',
        ),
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
            {
              class: 'btn btn-primary',
              type: 'button',
              onclick: () => copy(session.code, 'Code copié.'),
            },
            'Copier le code',
          ),
          h(
            'button',
            { class: 'btn', type: 'button', onclick: () => copy(link, 'Lien copié.') },
            'Copier le lien',
          ),
        ),
        h('p', { class: 'muted', style: 'word-break:break-all' }, link),
        waiting,
        seats,
        h(
          'button',
          { class: 'btn btn-danger', type: 'button', onclick: options.onLeave },
          'Quitter la salle',
        ),
      ),
    ),
  );
  render();

  const off = session.on((e) => {
    if (e.kind === 'moved') {
      waiting.textContent =
        'Cette salle est maintenant ouverte dans un autre onglet ou sur un autre appareil connecté à ton compte. Continue là-bas, ou recharge cette page pour la reprendre ici.';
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
        'Cette partie est maintenant ouverte dans un autre onglet ou sur un autre appareil connecté à ton compte. Continue là-bas, ou recharge cette page pour la reprendre ici.',
      );
    } else if (e.kind === 'lost') {
      show(
        'Cette salle n’existe plus (le serveur a sans doute redémarré). Reviens à l’accueil pour créer une nouvelle salle.',
      );
    } else if (e.kind === 'message') {
      const m = e.message;
      if (m.type === 'opponent_disconnected') {
        opponentAway = `${seatName(m.seat)} s’est déconnecté. Sa place est gardée 3 minutes.`;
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
