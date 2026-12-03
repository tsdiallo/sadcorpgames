import { h } from '../ui/dom';
import { play } from '../ui/sound';
import type { OnlineSession } from './session';

/**
 * Alerte de tour (lot 3) quand l'onglet n'est pas au premier plan : titre « ● À toi », petit son
 * (sauf sourdine) et, si le joueur l'a choisi, une notification du navigateur. La permission n'est
 * demandée qu'au clic sur la case du menu, jamais d'office.
 */

const NOTIFY_KEY = 'jeux.turnNotify';
export const TURN_TITLE_MARK = '● À toi';

/** Faut-il alerter ? Seulement au moment où le tour passe au joueur, onglet caché. */
export function shouldAlert(wasMine: boolean, isMine: boolean, hidden: boolean): boolean {
  return isMine && !wasMine && hidden;
}

/** Titre d'onglet pendant l'alerte (le titre d'origine est remis au retour sur l'onglet). */
export function alertTitle(original: string): string {
  return `${TURN_TITLE_MARK} — ${original}`;
}

function notificationsSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

function notifyWanted(): boolean {
  return (
    notificationsSupported() &&
    Notification.permission === 'granted' &&
    localStorage.getItem(NOTIFY_KEY) === '1'
  );
}

/** Est-ce au joueur de cet onglet de jouer, d'après l'état brut du serveur ? */
export function isMyTurn(game: 'chess' | 'ludo', state: unknown, seat: string | null): boolean {
  if (!seat || typeof state !== 'object' || state === null) return false;
  const s = state as { status?: string; turn?: string; phase?: string; currentPlayer?: string };
  return game === 'chess'
    ? s.status === 'playing' && s.turn === seat
    : s.phase !== 'game-over' && s.currentPlayer === seat;
}

export function turnAlert(session: OnlineSession): { control: HTMLElement; dispose: () => void } {
  const isMine = (state: unknown): boolean => isMyTurn(session.game, state, session.mySeat);
  let wasMine = session.state !== null && isMine(session.state);
  let original: string | null = null;
  let note: Notification | null = null;

  const clear = (): void => {
    if (original !== null) document.title = original;
    original = null;
    note?.close();
    note = null;
  };

  const alert = (): void => {
    if (original === null) {
      original = document.title;
      document.title = alertTitle(original);
    }
    play('turn');
    if (!notifyWanted()) return;
    try {
      note = new Notification('À toi de jouer', {
        body:
          session.game === 'chess' ? 'Échecs : ton adversaire a joué.' : 'Ludo : c’est ton tour.',
        tag: 'jeux-turn',
        icon: '/favicon.svg',
      });
      note.onclick = () => {
        window.focus();
        note?.close();
      };
    } catch {
      // Certains navigateurs mobiles refusent `new Notification` hors service worker : le titre
      // et le son suffisent.
    }
  };

  const off = session.on((e) => {
    if (e.kind !== 'state') return;
    const mine = isMine(e.state);
    if (shouldAlert(wasMine, mine, document.hidden)) alert();
    if (!mine) clear();
    wasMine = mine;
  });
  const onVisible = (): void => {
    if (!document.hidden) clear();
  };
  document.addEventListener('visibilitychange', onVisible);

  // Case du menu : la demande de permission part de ce clic, et de lui seul.
  const box = h('input', { type: 'checkbox', checked: notifyWanted() });
  const hint = h('p', { class: 'muted small', style: 'margin:4px 0 0' });
  const setHint = (): void => {
    hint.textContent = !notificationsSupported()
      ? 'Ce navigateur ne propose pas les notifications : le titre de l’onglet et le son préviennent.'
      : Notification.permission === 'denied'
        ? 'Notifications bloquées dans les réglages du navigateur.'
        : 'Onglet en arrière-plan : le titre change et un petit son joue. La notification est en plus.';
  };
  setHint();
  box.disabled = !notificationsSupported() || Notification.permission === 'denied';
  box.addEventListener('change', () => {
    if (!box.checked) {
      localStorage.setItem(NOTIFY_KEY, '0');
      return;
    }
    if (Notification.permission === 'granted') {
      localStorage.setItem(NOTIFY_KEY, '1');
      return;
    }
    void Notification.requestPermission().then((p) => {
      box.checked = p === 'granted';
      localStorage.setItem(NOTIFY_KEY, box.checked ? '1' : '0');
      setHint();
    });
  });
  const control = h(
    'div',
    {},
    h('label', { class: 'check' }, box, h('span', {}, 'Notification quand c’est mon tour')),
    hint,
  );

  return {
    control,
    dispose: () => {
      off();
      document.removeEventListener('visibilitychange', onVisible);
      clear();
    },
  };
}
