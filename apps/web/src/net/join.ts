import type { Screen } from '../router';
import { h, replace } from '../ui/dom';
import { OnlineError, OnlineSession, describeOnlineError, type SeatChoice } from './session';

/**
 * Rejoindre une salle depuis son lien, avec le choix à faire quand la place de cet onglet est
 * déjà ouverte dans un autre onglet du navigateur (onglet dupliqué) : prendre une autre place
 * libre, ou jouer ici (l'autre onglet est alors déconnecté, avec un message).
 */
/**
 * Robots d'aperçu et d'indexation (messageries, moteurs de recherche) : certains exécutent le
 * JavaScript de la page. Ils ne rejoignent jamais la salle (lot 3) : aucune place, aucun jeton.
 */
const PREVIEW_BOT =
  /bot|crawler|spider|preview|facebookexternalhit|whatsapp|telegrambot|slackbot|discordbot|twitterbot|linkedinbot|skypeuripreview|embedly|bingpreview|googlebot|applebot|headless/i;

export function isPreviewBot(userAgent: string): boolean {
  return PREVIEW_BOT.test(userAgent);
}

export function joinRoomFlow(options: {
  root: HTMLElement;
  game: 'chess' | 'ludo';
  code: string;
  show: (build: () => Screen) => void;
  loading: (text: string) => Screen;
  enter: (session: OnlineSession) => void;
}): void {
  const { root, game, code, show, loading, enter } = options;
  const attempt = (choice: SeatChoice): void => {
    show(() => loading('Connexion à la salle…'));
    OnlineSession.join(game, code, choice).then(enter, (err: unknown) => {
      if (err instanceof OnlineError && err.code === 'seat-elsewhere') {
        show(() => seatChoiceScreen(root, attempt));
        return;
      }
      const message =
        choice === 'other' && err instanceof OnlineError && err.code === 'room-full'
          ? 'Il n’y a pas d’autre place libre dans cette salle.'
          : describeOnlineError(err);
      show(() => joinErrorScreen(root, message));
    });
  };
  if (typeof navigator !== 'undefined' && isPreviewBot(navigator.userAgent)) {
    show(() =>
      joinErrorScreen(root, 'Ouvre ce lien dans ton navigateur pour rejoindre la partie.'),
    );
    return;
  }
  attempt('auto');
}

function seatChoiceScreen(root: HTMLElement, attempt: (choice: SeatChoice) => void): Screen {
  replace(
    root,
    h(
      'div',
      { class: 'page' },
      h(
        'div',
        { class: 'panel-box', role: 'alert' },
        h('h1', {}, 'Ta place est déjà ouverte ailleurs'),
        h(
          'p',
          {},
          'Cette salle est déjà ouverte dans un autre onglet de ce navigateur, à ta place. Si quelqu’un d’autre veut jouer depuis ce navigateur, prends une autre place libre.',
        ),
        h(
          'div',
          { class: 'btn-row' },
          h(
            'button',
            { class: 'btn btn-primary', type: 'button', onclick: () => attempt('other') },
            'Prendre une autre place libre',
          ),
          h(
            'button',
            { class: 'btn', type: 'button', onclick: () => attempt('mine') },
            'Jouer ici (l’autre onglet sera déconnecté)',
          ),
        ),
        h('a', { class: 'btn', href: '/', 'data-link': true }, 'Retour à l’accueil'),
      ),
    ),
  );
  return { unmount: () => replace(root) };
}

function joinErrorScreen(root: HTMLElement, message: string): Screen {
  replace(
    root,
    h(
      'div',
      { class: 'page' },
      h(
        'div',
        { class: 'panel-box error-box', role: 'alert' },
        h('h1', {}, 'Impossible de rejoindre la salle'),
        h('p', {}, message),
        h('a', { class: 'btn btn-primary', href: '/', 'data-link': true }, 'Retour à l’accueil'),
      ),
    ),
  );
  return { unmount: () => replace(root) };
}
