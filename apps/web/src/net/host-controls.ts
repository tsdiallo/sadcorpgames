import type { SeatInfo } from '@jeux/protocol';
import { confirmDialog } from '../ui/dialogs';
import { h } from '../ui/dom';
import type { OnlineSession } from './session';

/**
 * Outils du créateur de la salle (lot 3) : verrouiller la salle (plus personne de nouveau
 * n'entre) et exclure un joueur, bloqué ensuite pour cette salle. Le serveur vérifie que la
 * demande vient bien du créateur.
 */

export function isHost(session: OnlineSession): boolean {
  return session.room?.you.host === true;
}

/** Peut-on exclure ce joueur ? Un autre humain de la salle, et seulement par le créateur. */
export function canKick(session: OnlineSession, seat: SeatInfo): boolean {
  return isHost(session) && seat.kind === 'human' && seat.seat !== session.room?.you.seat;
}

/** Bouton « Exclure » avec confirmation. */
export function kickButton(session: OnlineSession, seat: SeatInfo, name: string): HTMLElement {
  return h(
    'button',
    {
      class: 'btn btn-small btn-danger',
      type: 'button',
      'aria-label': `Exclure ${name}`,
      onclick: () =>
        void confirmDialog({
          title: `Exclure ${name} ?`,
          message: session.room?.started
            ? 'Cette personne quitte la partie et ne pourra plus revenir dans cette salle.'
            : 'Cette personne quitte la salle et ne pourra plus y revenir.',
          confirmLabel: 'Exclure',
          danger: true,
        }).then((yes) => {
          if (yes) session.send({ type: 'kick', seat: seat.seat });
        }),
    },
    'Exclure',
  );
}

/** Case « Verrouiller la salle » (créateur) ; pour les autres, une simple mention. */
export function lockControl(session: OnlineSession): {
  element: HTMLElement;
  render: () => void;
} {
  const box = h('input', { type: 'checkbox' });
  box.addEventListener('change', () => session.send({ type: 'lock_room', locked: box.checked }));
  const toggle = h(
    'label',
    { class: 'check' },
    box,
    h('span', {}, 'Verrouiller la salle : plus personne de nouveau ne peut entrer'),
  );
  const note = h('p', { class: 'muted small', style: 'margin:4px 0 0' });
  const element = h('div', { class: 'lock-control' }, toggle, note);
  const render = (): void => {
    const locked = session.room?.locked === true;
    const host = isHost(session);
    toggle.hidden = !host;
    box.checked = locked;
    note.textContent = locked
      ? host
        ? 'Salle verrouillée : les joueurs déjà là peuvent revenir après une coupure.'
        : 'Salle verrouillée par son créateur.'
      : host
        ? 'Utile une fois tes amis arrivés : ceux déjà là pourront toujours revenir.'
        : '';
    element.hidden = !host && !locked;
  };
  render();
  return { element, render };
}
