import type { ScreenFactory } from '../router';
import { h, replace } from '../ui/dom';

/** Page d'attente du Ludo (le jeu arrive à l'étape C). La route /ludo existe dès l'étape A. */
export const ludoWaitingScreen: ScreenFactory = (root) => {
  replace(
    root,
    h(
      'div',
      { class: 'page' },
      h(
        'div',
        { class: 'page-header' },
        h('a', { class: 'btn', href: '/', 'data-link': true }, '← Accueil'),
        h('h1', {}, 'Ludo'),
      ),
      h(
        'div',
        { class: 'panel-box' },
        h('p', {}, 'Le Ludo n’est pas encore disponible. Il arrivera dans une prochaine version.'),
        h('p', { class: 'muted' }, 'En attendant, tu peux lancer une partie d’échecs.'),
        h('a', { class: 'btn btn-primary', href: '/chess', 'data-link': true }, 'Jouer aux échecs'),
      ),
    ),
  );
  return { unmount: () => replace(root) };
};
