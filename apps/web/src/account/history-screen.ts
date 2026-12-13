import type { ScreenFactory } from '../router';
import { h, replace } from '../ui/dom';
import { accountApi } from './api';
import { gamesApi, outcomeText, type GameSummary } from './games-api';

/**
 * « Mes parties » (/parties), phase 3 G5 : les parties EN LIGNE du compte (arbitrées par le
 * serveur), les plus récentes d'abord, filtrables échecs / Ludo. Une partie en cours se reprend,
 * une partie terminée se revoit coup par coup. Les parties locales (contre l'ordinateur, à deux
 * sur un appareil) restent dans le navigateur et n'apparaissent pas ici.
 */
const dateFormat = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });

export const historyScreen: ScreenFactory = (root) => {
  let disposed = false;
  let kind: 'all' | 'chess' | 'ludo' = 'all';
  let next: string | null = null;
  const list = h('ul', { class: 'plain-list game-list' });
  const more = h('button', { class: 'btn', type: 'button', hidden: true }, 'Voir plus');
  const header = h(
    'header',
    { class: 'page-header' },
    h('a', { class: 'btn', href: '/', 'data-link': true }, '← Accueil'),
    h('h1', {}, 'Mes parties'),
  );

  const row = (g: GameSummary): HTMLElement => {
    const who = g.opponents.map((o) => o.name).join(', ') || '—';
    return h(
      'li',
      { class: 'session-row' },
      h(
        'div',
        {},
        h('strong', {}, g.kind === 'chess' ? 'Échecs' : 'Ludo'),
        h('span', {class:'badge history-'+g.outcome}, outcomeText(g)),
        h(
          'div',
          { class: 'muted' },
          `Contre ${who} · ${dateFormat.format(new Date(g.startedAt))}${
            g.plies
              ? ` · ${g.plies} ${g.kind === 'chess' ? 'demi-coup' : 'événement'}${g.plies > 1 ? 's' : ''}`
              : ''
          }`,
        ),
      ),
      g.resumeCode
        ? h(
            'a',
            {
              class: 'btn btn-primary',
              href: `/${g.kind}/room/${g.resumeCode}`,
              'data-link': true,
            },
            'Reprendre',
          )
        : h('a', { class: 'btn', href: `/parties/${g.id}`, 'data-link': true }, 'Revoir'),
    );
  };

  let request = 0;
  const load = async (append: boolean): Promise<void> => {
    const id = ++request;
    more.hidden = true;
    if (!append) replace(list, h('li', {role:'status'}, 'Chargement…'));
    const page = await gamesApi.list(kind, append ? (next ?? undefined) : undefined);
    if (disposed || id !== request) return;
    if (!page) {
      replace(
        list,
        h('li', { class: 'form-error' }, 'Historique indisponible (serveur injoignable).'),
      );
      return;
    }
    next = page.next;
    more.hidden = !next;
    const rows = page.games.map(row);
    if (append) list.append(...rows);
    else {
      replace(
        list,
        ...(rows.length
          ? rows
          : [h('li', { class: 'muted' }, 'Aucune partie en ligne pour le moment.')]),
      );
    }
  };
  more.addEventListener('click', () => void load(true));

  const tabs = (['all', 'chess', 'ludo'] as const).map((k) =>
    h(
      'button',
      {
        class: `btn${k === kind ? ' btn-primary' : ''}`,
        type: 'button',
        'aria-pressed': String(k === kind),
        onclick: () => {
          kind = k;
          tabs.forEach((t, i) => {
            const on = ['all', 'chess', 'ludo'][i] === k;
            t.className = `btn${on ? ' btn-primary' : ''}`;
            t.setAttribute('aria-pressed', String(on));
          });
          void load(false);
        },
      },
      k === 'all' ? 'Toutes' : k === 'chess' ? 'Échecs' : 'Ludo',
    ),
  );

  void (async () => {
    const user = await accountApi.me();
    if (disposed) return;
    if (!user) {
      replace(
        root,
        h(
          'div',
          { class: 'page' },
          header,
          h('p', { class: 'panel-box' }, 'L’historique des parties en ligne demande un compte.'),
          h('a', { class: 'btn btn-primary', href: '/compte', 'data-link': true }, 'Se connecter'),
        ),
      );
      return;
    }
    replace(
      root,
      h(
        'div',
        { class: 'page account' },
        header,
        h(
          'p',
          { class: 'muted' },
          'Tes parties en ligne. Les parties locales (contre l’ordinateur, à deux sur cet appareil) restent dans ce navigateur.',
        ),
        h('div', { class: 'btn-row', role: 'group', 'aria-label': 'Filtrer' }, ...tabs),
        h('section', { class: 'panel-box' }, list, more),
      ),
    );
    await load(false);
  })();

  return {
    unmount: () => {
      disposed = true;
      replace(root);
    },
  };
};
