import type { Seat, ServerMessage } from '@jeux/protocol';
import { h } from '../ui/dom';
import type { OnlineSession } from './session';

/**
 * Fin de partie en ligne (lot 3) : résumé (coups, durée, classement) et bouton de revanche. Le
 * serveur compte les votes et relance la partie dans la même salle quand tous ont voté.
 */
export type Series = NonNullable<Extract<ServerMessage, { type: 'room_state' }>['series']>;

/** Durée lisible : « 45 s », « 4 min 12 s », « 1 h 05 ». */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m} min ${s % 60} s` : `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}

/** Libellé du bouton : revanche, belle, ou vote déjà donné. */
export function rematchLabel(series: Series, mySeat: Seat | null): string {
  if (mySeat && series.votes.includes(mySeat)) return 'Annuler ma demande';
  return series.belle ? 'Jouer la belle' : 'Revanche';
}

/** Ligne de résumé : « 23 coups · 8 min 40 s ». */
export function summaryLine(game: 'chess' | 'ludo', series: Series): string {
  const parts: string[] = [];
  if (series.moves !== undefined) {
    if (game === 'chess') {
      const full = Math.ceil(series.moves / 2);
      parts.push(`${full} coup${full > 1 ? 's' : ''}`);
    } else {
      parts.push(`${series.moves} lancer${series.moves > 1 ? 's' : ''} de dé`);
    }
  }
  if (series.endedAt !== null) parts.push(formatDuration(series.endedAt - series.startedAt));
  return parts.join(' · ');
}

/**
 * Bloc de fin : résumé, état des votes et bouton de revanche (masqué tant que la partie dure).
 * `extra` : boutons propres au jeu (PGN aux échecs).
 */
export function endPanel(
  session: OnlineSession,
  extra: HTMLElement[] = [],
): { element: HTMLElement; dispose: () => void } {
  const summary = h('p', { class: 'end-summary' });
  const votes = h('p', { class: 'muted small end-votes', 'aria-live': 'polite' });
  const btn = h('button', { class: 'btn btn-primary', type: 'button' }, 'Revanche');
  const element = h(
    'div',
    { class: 'end-panel', hidden: true },
    summary,
    h('div', { class: 'btn-row' }, btn, ...extra),
    votes,
  );

  const render = (): void => {
    const series = session.room?.series;
    if (!series || series.endedAt === null) {
      element.hidden = true;
      return;
    }
    element.hidden = false;
    const me = session.mySeat;
    summary.textContent = summaryLine(session.game, series);
    btn.textContent = rematchLabel(series, me);
    btn.classList.toggle('btn-primary', !(me && series.votes.includes(me)));
    // Qui a déjà demandé la revanche (nom affiché, jamais d'identifiant).
    const seats = session.room?.seats ?? [];
    const humans = seats.filter((s) => s.kind === 'human');
    const asked = humans.filter((s) => series.votes.includes(s.seat) && s.seat !== me);
    // Place redevenue libre après la fin : un joueur est parti, la revanche est impossible ici.
    const gone = seats.some((s) => s.kind === 'open' || s.presence === 'gone');
    votes.textContent = gone
      ? 'Un joueur a quitté la salle : pas de revanche ici.'
      : asked.length
        ? `${asked.map((s) => s.displayName).join(', ')} ${asked.length > 1 ? 'veulent' : 'veut'} la revanche.`
        : me && series.votes.includes(me)
          ? 'Demande envoyée : la partie repart quand tout le monde est d’accord.'
          : '';
    btn.disabled = gone;
  };
  btn.addEventListener('click', () => {
    const me = session.mySeat;
    const series = session.room?.series;
    const want = !(me && series?.votes.includes(me));
    session.send({ type: 'rematch', want });
  });
  const off = session.on((e) => {
    if (e.kind === 'room') render();
  });
  render();
  return { element, dispose: off };
}

/**
 * Nouvelle manche dans la même salle : appelle `onRound` quand le serveur relance la partie
 * (revanche), pour reconstruire l'écran avec la nouvelle place du joueur.
 */
export function watchRounds(session: OnlineSession, onRound: () => void): () => void {
  let round = session.room?.series?.round ?? 1;
  let pending = false;
  return session.on((e) => {
    if (e.kind === 'room') {
      const next = e.room.series?.round ?? 1;
      if (next > round) {
        round = next;
        pending = true; // le nouvel état de jeu suit l'état de la salle
      }
    } else if (e.kind === 'state' && pending) {
      pending = false;
      onRound();
    }
  });
}
