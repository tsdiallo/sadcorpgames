import type { Seat, ServerMessage } from '@jeux/protocol';
import { h } from '../ui/dom';
import type { OnlineSession } from './session';

/**
 * Présence vivante (lot 3, désactivable) : aux échecs, une lueur discrète sur la pièce que
 * l'adversaire regarde ou touche ; au Ludo, sa main qui secoue le dé. Coupée par défaut : elle
 * n'est active que si tous les joueurs l'acceptent (le serveur en juge), jamais en pendule rapide,
 * et jamais en mode économie de données (on ne peut alors pas l'accepter, ni rien envoyer).
 */
export type LiveInfo = NonNullable<Extract<ServerMessage, { type: 'room_state' }>['livePresence']>;
export type LiveSignal = Extract<ServerMessage, { type: 'live_signal' }>;
type Kind = LiveSignal['kind'];

/** Mode économie de données du navigateur (Chrome, Android) : aucun signal de présence. */
export function saveDataOn(): boolean {
  const nav = navigator as Navigator & { connection?: { saveData?: boolean } };
  return nav.connection?.saveData === true;
}

/** Texte d'état sous la case à cocher. */
export function liveStatusText(
  info: LiveInfo,
  mySeat: Seat | null,
  names: Map<Seat, string>,
  saveData: boolean,
): string {
  if (saveData) return 'Indisponible en mode économie de données.';
  if (!info.allowed) return 'Indisponible avec une pendule rapide.';
  if (info.active) return 'Active : tout le monde l’a acceptée.';
  const mine = mySeat !== null && info.votes.includes(mySeat);
  const missing = [...names.keys()].filter((s) => !info.votes.includes(s) && s !== mySeat);
  if (!mine) {
    return info.votes.length
      ? 'Les autres l’ont acceptée : elle s’active si tu l’acceptes aussi.'
      : 'Coupée. Elle ne s’active que si tout le monde l’accepte.';
  }
  return missing.length
    ? `En attente de l’accord de ${missing.map((s) => names.get(s) ?? s).join(', ')}.`
    : 'En attente des autres joueurs.';
}

/** Couleur de la pièce posée sur une case, d'après la FEN (null : case vide). */
export function fenColorAt(fen: string, square: string): 'w' | 'b' | null {
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]);
  const row = (fen.split(' ')[0] ?? '').split('/')[8 - rank];
  if (row === undefined || file < 0 || file > 7) return null;
  let x = 0;
  for (const c of row) {
    if (c >= '1' && c <= '8') x += Number(c);
    else {
      if (x === file) return c === c.toUpperCase() ? 'w' : 'b';
      x++;
    }
    if (x > file) return null;
  }
  return null;
}

/**
 * Envoi limité en débit : au plus un signal toutes les `gap` ms ; le dernier signal demandé
 * pendant l'attente part à la fin (jamais perdu, jamais en rafale). Rien sans présence active.
 */
export function liveSender(
  session: OnlineSession,
  gap = 250,
): { send: (kind: Kind, square?: string | null) => void; dispose: () => void } {
  let last = 0;
  let pending: { kind: Kind; square?: string | null } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastSent = '';
  const active = (): boolean => session.room?.livePresence?.active === true && !saveDataOn();
  const flush = (): void => {
    timer = null;
    if (!pending || !active()) {
      pending = null;
      return;
    }
    const msg = pending;
    pending = null;
    const key = `${msg.kind}:${msg.square ?? ''}`;
    if (key === lastSent && msg.kind !== 'shake') return; // rien de neuf
    lastSent = key;
    last = Date.now();
    session.send(
      msg.square !== undefined
        ? { type: 'live_signal', kind: msg.kind, square: msg.square }
        : { type: 'live_signal', kind: msg.kind },
    );
  };
  return {
    send(kind, square) {
      if (!active()) return;
      pending = square === undefined ? { kind } : { kind, square };
      if (timer) return;
      const wait = Math.max(0, gap - (Date.now() - last));
      if (wait === 0) flush();
      else timer = setTimeout(flush, wait);
    },
    dispose() {
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}

/** Case à cocher « Présence vivante » et son état (masquée dans les salles à un seul humain). */
export function livePresenceControl(
  session: OnlineSession,
  game: 'chess' | 'ludo',
): { element: HTMLElement; dispose: () => void } {
  const box = h('input', { type: 'checkbox' });
  const label = h(
    'label',
    { class: 'check' },
    box,
    h(
      'span',
      {},
      game === 'chess'
        ? 'Présence vivante : montrer la pièce que je regarde'
        : 'Présence vivante : montrer ma main qui secoue le dé',
    ),
  );
  const status = h('p', { class: 'muted small', style: 'margin:4px 0 0', 'aria-live': 'polite' });
  const element = h('div', { class: 'live-control' }, label, status);
  box.addEventListener('change', () => session.send({ type: 'live_presence', on: box.checked }));
  const render = (): void => {
    const info = session.room?.livePresence;
    element.hidden = !info;
    if (!info) return;
    const saveData = saveDataOn();
    const me = session.mySeat;
    const mine = me !== null && info.votes.includes(me);
    // Économie de données activée après coup : on retire son accord.
    if (saveData && mine) session.send({ type: 'live_presence', on: false });
    box.checked = mine && !saveData;
    box.disabled = saveData || !info.allowed;
    const names = new Map<Seat, string>();
    for (const s of session.room?.seats ?? []) {
      if (s.kind === 'human') names.set(s.seat, s.displayName);
    }
    status.textContent = liveStatusText(info, me, names, saveData);
  };
  const off = session.on((e) => {
    if (e.kind === 'room') render();
  });
  render();
  return { element, dispose: off };
}

/** Signaux reçus des autres joueurs. */
export function onLiveSignal(session: OnlineSession, cb: (signal: LiveSignal) => void): () => void {
  return session.on((e) => {
    if (e.kind === 'message' && e.message.type === 'live_signal') cb(e.message);
  });
}
