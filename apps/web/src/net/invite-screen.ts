import type { Screen } from '../router';
import { h, replace } from '../ui/dom';
import { toast } from '../ui/toast';
import { inviteText, shareLink } from './share';

/**
 * « Inviter un ami » depuis l'accueil (Lot 2bis) : la salle n'est créée qu'au moment où le joueur
 * partage l'invitation (pas de salle fantôme pour un simple coup d'œil). Ensuite, salle d'attente.
 * Les réglages avancés (pendule…) restent repliés.
 */
export function inviteScreen(
  root: HTMLElement,
  options: {
    game: 'chess' | 'ludo';
    title: string;
    /** Crée la salle et rend son lien ; null si la création a échoué (message déjà affiché). */
    create: () => Promise<{ link: string; enter: () => void } | null>;
    onBack: () => void;
    advanced?: HTMLElement | null;
  },
): Screen {
  const gameLabel = options.game === 'chess' ? 'échecs' : 'Ludo';
  const status = h('p', { class: 'muted', role: 'status' });
  const share = h(
    'button',
    { class: 'btn btn-primary btn-large', type: 'button' },
    'Partager l’invitation',
  ) as HTMLButtonElement;
  share.addEventListener('click', () => {
    share.disabled = true;
    status.textContent = 'Création de la salle…';
    void options.create().then(async (room) => {
      if (!room) {
        share.disabled = false;
        status.textContent = '';
        return;
      }
      const res = await shareLink({
        title: options.title,
        text: inviteText(gameLabel),
        url: room.link,
      });
      if (res === 'copied') toast('Lien copié : envoie-le à ton ami.');
      room.enter();
    });
  });
  replace(
    root,
    h(
      'div',
      { class: 'page' },
      h(
        'div',
        { class: 'page-header' },
        h('button', { class: 'btn btn-back', type: 'button', onclick: options.onBack }, '← Retour'),
        h('h1', {}, options.title),
      ),
      h(
        'section',
        { class: 'panel-box invite-intro' },
        h('h2', {}, 'Joue avec un ami'),
        h(
          'p',
          {},
          'Envoie-lui le lien de la partie (WhatsApp, SMS…). Il n’a besoin ni de compte ni d’application : il ouvre le lien et vous jouez.',
        ),
        share,
        status,
        options.advanced
          ? h(
              'details',
              { class: 'advanced' },
              h('summary', {}, 'Réglages avancés'),
              options.advanced,
            )
          : null,
      ),
    ),
  );
  return { unmount: () => replace(root) };
}
