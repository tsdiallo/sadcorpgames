import { isSignedIn } from '../account/api';
import { h, replace } from '../ui/dom';
import { toast } from '../ui/toast';
import type { OnlineSession } from './session';

/**
 * Lot 2b : code de reprise d'un invité, montré à lui seul (jamais aux autres joueurs, jamais dans
 * le lien de la salle). Il remplace la copie du jeton d'onglet, impossible en navigation privée :
 * noté ou copié, il rend la place sur un autre appareil. Il ne sert qu'une fois ; en demander un
 * nouveau rend l'ancien inutilisable. Avec un compte, rien à montrer : on reprend en se connectant.
 */

/** « ABCDEFGHJK… » → « ABCDE-FGHJK-MNPQR-STVWX ». */
export function formatResumeCode(code: string): string {
  return code.match(/.{1,5}/g)?.join('-') ?? code;
}

export function resumeCodeControl(session: OnlineSession): {
  element: HTMLElement;
  dispose: () => void;
} {
  const out = h('div', { class: 'resume-code-out', 'aria-live': 'polite' });
  const button = h(
    'button',
    { class: 'btn', type: 'button' },
    'Afficher mon code de reprise',
  ) as HTMLButtonElement;
  button.addEventListener('click', () => {
    button.disabled = true;
    session.send({ type: 'resume_code_request' });
    window.setTimeout(() => (button.disabled = false), 2000);
  });
  const element = h(
    'section',
    { class: 'resume-code', hidden: true, 'aria-labelledby': 'resume-title' },
    h('h3', { id: 'resume-title' }, 'Changer d’appareil ?'),
    h(
      'p',
      { class: 'muted small' },
      'Ton code de reprise te rend ta place sur un autre appareil, ou après avoir fermé la navigation privée. Il ne sert qu’une fois. Ne le donne à personne.',
    ),
    button,
    out,
  );
  const off = session.on((e) => {
    if (e.kind !== 'message' || e.message.type !== 'resume_code') return;
    const code = formatResumeCode(e.message.code);
    button.textContent = 'Nouveau code (l’ancien ne marchera plus)';
    replace(
      out,
      h('code', { class: 'resume-code-value' }, code),
      h(
        'button',
        {
          class: 'btn btn-small',
          type: 'button',
          onclick: () =>
            void navigator.clipboard?.writeText(code).then(
              () => toast('Code copié. Garde-le pour toi.'),
              () => toast('Copie impossible : note le code à la main.'),
            ),
        },
        'Copier',
      ),
    );
  });
  // Invité seulement : un compte reprend sa place en se connectant.
  void isSignedIn().then((signed) => (element.hidden = signed));
  return { element, dispose: off };
}
