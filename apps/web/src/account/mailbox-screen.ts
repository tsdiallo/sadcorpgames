import type { ScreenFactory } from '../router';
import { h, replace } from '../ui/dom';
import { accountApi } from './api';

/**
 * Boîte de réception de DÉVELOPPEMENT (/dev/mailbox) : tant qu'aucun prestataire d'e-mail n'est
 * choisi, les messages (confirmation, lien magique, réinitialisation) sont gardés en mémoire par
 * le serveur (MAIL_TRANSPORT=dev, jamais en production) et affichés ici pour les tests manuels.
 */
export const mailboxScreen: ScreenFactory = (root) => {
  const list = h('div', {}, h('p', { class: 'muted' }, 'Chargement…'));
  const load = (): void => {
    void accountApi
      .devMailbox()
      .then(({ messages }) => {
        if (!messages.length) {
          replace(list, h('p', { class: 'muted' }, 'Aucun message pour le moment.'));
          return;
        }
        replace(
          list,
          ...messages.map((m) =>
            h(
              'article',
              { class: 'panel-box' },
              h('h2', {}, m.subject),
              h('p', { class: 'muted' }, `À ${m.to} — ${new Date(m.at).toLocaleString('fr-FR')}`),
              h('a', { class: 'btn btn-primary', href: m.link }, 'Ouvrir le lien'),
            ),
          ),
        );
      })
      .catch(() =>
        replace(
          list,
          h(
            'p',
            { class: 'panel-box error-box' },
            'Boîte de développement indisponible (serveur arrêté, ou MAIL_TRANSPORT différent de « dev »).',
          ),
        ),
      );
  };
  load();
  replace(
    root,
    h(
      'div',
      { class: 'page' },
      h(
        'header',
        { class: 'page-header' },
        h('a', { class: 'btn', href: '/compte', 'data-link': true }, '← Mon compte'),
        h('h1', {}, 'Boîte de réception (développement)'),
      ),
      h(
        'p',
        { class: 'muted' },
        'Aucun e-mail réel n’est envoyé en développement. Les messages restent en mémoire du serveur et disparaissent à son redémarrage.',
      ),
      h(
        'div',
        { class: 'btn-row' },
        h('button', { class: 'btn', type: 'button', onclick: load }, 'Actualiser'),
      ),
      list,
    ),
  );
  return { unmount: () => replace(root) };
};
