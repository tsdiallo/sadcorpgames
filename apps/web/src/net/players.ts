import type { SeatInfo } from '@jeux/protocol';
import { h, replace } from '../ui/dom';
import type { OnlineSession } from './session';
import type { ChatUi } from './chat';
import { canKick, kickButton, lockControl } from './host-controls';
import {
  NET_LABEL,
  PRESENCE_LABEL,
  avatarOf,
  loadShareLocalTime,
  presenceOf,
  remoteTime,
} from './profile';

/**
 * Bandeau des joueurs d'une partie en ligne (lot 3) : avatar, nom, « IA » ou « Humain », présence
 * (en ligne, reconnexion, parti), qualité réseau en trois niveaux, et l'heure locale de ceux qui
 * la partagent. Une bande discrète sur le plateau, le détail dans le menu.
 */
export function playersPanel(
  session: OnlineSession,
  chat: ChatUi | null = null,
): {
  strip: HTMLElement;
  details: HTMLElement;
  dispose: () => void;
} {
  const strip = h('ul', { class: 'player-strip', 'aria-label': 'Joueurs' });
  const list = h('ul', { class: 'player-list' });
  const share = h('input', { type: 'checkbox', checked: loadShareLocalTime() });
  share.addEventListener('change', () => session.setShareLocalTime(share.checked));
  const lock = lockControl(session);
  const details = h(
    'div',
    {},
    h('p', { class: 'section-title' }, 'Joueurs'),
    list,
    lock.element,
    h('label', { class: 'check' }, share, h('span', {}, 'Montrer mon heure locale aux autres')),
    h(
      'p',
      { class: 'muted small', style: 'margin:4px 0 0' },
      'Désactivé par défaut : ton heure révèle ton fuseau horaire.',
    ),
  );

  const isMe = (s: SeatInfo): boolean => s.seat === session.room?.you.seat;
  /** Nom sans le « (IA) » du serveur : le badge le dit déjà. */
  const nameOf = (s: SeatInfo): string =>
    s.kind === 'ai' ? s.displayName.replace(/\s*\(IA\)$/, '') : s.displayName;

  const avatar = (s: SeatInfo): HTMLElement => {
    const a = avatarOf(s);
    const presence = presenceOf(s);
    return h(
      'span',
      {
        class: `p-avatar${s.kind === 'ai' ? ' is-ai' : ''}`,
        style: `--hue:${a.hue}`,
        'aria-hidden': 'true',
      },
      a.glyph,
      presence ? h('span', { class: `p-dot p-dot-${presence}` }) : null,
    );
  };

  const netBars = (s: SeatInfo): HTMLElement | null =>
    s.kind === 'human' && s.net && presenceOf(s) === 'online'
      ? h(
          'span',
          { class: `p-net p-net-${s.net}`, title: `Réseau : ${NET_LABEL[s.net]}` },
          h('i'),
          h('i'),
          h('i'),
        )
      : null;

  const badge = (s: SeatInfo): HTMLElement =>
    h(
      'span',
      { class: `p-badge${s.kind === 'ai' ? ' is-ai' : ''}` },
      s.kind === 'ai' ? 'IA' : 'Humain',
    );

  /** Phrase lue par les lecteurs d'écran pour un joueur. */
  const describe = (s: SeatInfo): string => {
    const parts = [isMe(s) ? `${s.displayName} (toi)` : nameOf(s)];
    parts.push(s.kind === 'ai' ? 'ordinateur' : 'humain');
    const p = presenceOf(s);
    if (p && s.kind !== 'ai') parts.push(PRESENCE_LABEL[p]);
    if (s.kind === 'ai' && p === 'gone')
      parts.push('a quitté la partie, l’ordinateur joue à sa place');
    if (s.net && p === 'online') parts.push(`réseau ${NET_LABEL[s.net]}`);
    if (s.utcOffset !== undefined && !isMe(s)) parts.push(`${remoteTime(s.utcOffset)} de son côté`);
    return parts.join(', ');
  };

  /** Boutons d'un joueur (couper, signaler, exclure), sur leur propre ligne sous la fiche. */
  const rowActions = (s: SeatInfo): HTMLElement | null => {
    const buttons = [
      chat?.rowActions(s, nameOf(s)) ?? null,
      canKick(session, s) ? kickButton(session, s, nameOf(s)) : null,
    ].filter((b): b is HTMLElement => b !== null);
    return buttons.length ? h('div', { class: 'p-row-actions' }, ...buttons) : null;
  };

  const render = (): void => {
    const seats = (session.room?.seats ?? []).filter((s) => s.kind !== 'open');
    replace(
      strip,
      ...seats.map((s) =>
        h(
          'li',
          { class: `p-chip${isMe(s) ? ' is-me' : ''}`, 'aria-label': describe(s) },
          avatar(s),
          h('span', { class: `seat-chip seat-${s.seat}`, 'aria-hidden': 'true' }),
          h('span', { class: 'p-name', 'aria-hidden': 'true' }, nameOf(s)),
          s.kind === 'ai'
            ? h('span', { class: 'p-badge is-ai', 'aria-hidden': 'true' }, 'IA')
            : null,
          netBars(s),
          s.utcOffset !== undefined && !isMe(s)
            ? h('span', { class: 'p-time', 'aria-hidden': 'true' }, remoteTime(s.utcOffset))
            : null,
          chat?.bubbleFor(s.seat) ?? null,
        ),
      ),
    );
    replace(
      list,
      ...seats.map((s) => {
        const p = presenceOf(s);
        const lines = [
          s.kind === 'ai' && p === 'gone'
            ? 'a quitté la partie : l’ordinateur joue à sa place'
            : p && s.kind !== 'ai'
              ? PRESENCE_LABEL[p]
              : 'ordinateur',
          s.net && p === 'online' ? `réseau ${NET_LABEL[s.net]}` : null,
          s.utcOffset !== undefined && !isMe(s) ? `${remoteTime(s.utcOffset)} de son côté` : null,
        ].filter((x): x is string => x !== null);
        return h(
          'li',
          { class: 'p-row' },
          avatar(s),
          h(
            'span',
            { class: 'p-row-text' },
            h(
              'span',
              { class: 'p-row-head' },
              h('span', { class: `seat-chip seat-${s.seat}`, 'aria-hidden': 'true' }),
              h('strong', {}, isMe(s) ? `${s.displayName} (toi)` : nameOf(s)),
              badge(s),
            ),
            h('span', { class: 'muted small' }, lines.join(' · ')),
          ),
          netBars(s),
          rowActions(s),
        );
      }),
    );
    lock.render();
  };

  render();
  const off = session.on((e) => {
    if (e.kind === 'room') render();
  });
  const offBubbles = chat?.onBubbles(render);
  // L'heure des autres avance : rafraîchie chaque minute.
  const clock = window.setInterval(render, 30_000);
  return {
    strip,
    details,
    dispose: () => {
      off();
      offBubbles?.();
      window.clearInterval(clock);
    },
  };
}
