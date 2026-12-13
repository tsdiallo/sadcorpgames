import { presence, statusText } from '../net/presence';
import type { ScreenFactory } from '../router';
import { confirmDialog } from '../ui/dialogs';
import { h, replace } from '../ui/dom';
import { toast } from '../ui/toast';
import { AVATAR_CHOICES, ApiError, accountApi } from './api';
import {
  friendsApi,
  type FriendAction,
  type FriendLists,
  type FriendPlayer,
  type FriendStatusInfo,
} from './friends-api';

/**
 * Écran « Amis » (/amis), phase 3 G3 : recherche par pseudo, demandes reçues et envoyées, liste
 * d'amis avec leur statut en temps réel, joueurs bloqués. Compte requis.
 */
export const friendsScreen: ScreenFactory = (root) => {
  let disposed = false;
  const page = h('div', { class: 'page account' });
  replace(root, page);
  const header = h(
    'header',
    { class: 'page-header' },
    h('a', { class: 'btn', href: '/', 'data-link': true }, '← Accueil'),
    h('h1', {}, 'Amis'),
  );

  const icon = (avatar: string): HTMLElement =>
    h(
      'span',
      { class: 'avatar avatar-sm', 'aria-hidden': 'true' },
      AVATAR_CHOICES.find((a) => a.id === avatar)?.icon ?? '♟',
    );
  const dot = (s: FriendStatusInfo): HTMLElement =>
    h('span', { class: `status status-${s.status}` }, statusText(s));

  /** Action sur un joueur ; les erreurs du serveur s'affichent telles quelles (en français). */
  const act = async (action: FriendAction, p: FriendPlayer, okText: string): Promise<void> => {
    try {
      const r = await friendsApi.act(action, p.id);
      toast(r.result === 'accepted' ? `Vous êtes maintenant amis avec ${p.pseudo}.` : okText);
      await loadLists();
      if (searchInput.value.trim().length >= 3) void runSearch();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Action impossible.', 4000);
    }
  };
  const button = (label: string, onclick: () => void, cls = 'btn'): HTMLElement =>
    h('button', { class: cls, type: 'button', onclick }, label);
  const confirmThen = (title: string, message: string, label: string, fn: () => void): void => {
    void confirmDialog({ title, message, confirmLabel: label, danger: true }).then((ok) => {
      if (ok) fn();
    });
  };
  const blockButton = (p: FriendPlayer): HTMLElement =>
    button('Bloquer', () =>
      confirmThen(
        `Bloquer ${p.pseudo} ?`,
        'Vous ne serez plus amis, il ne verra plus ton statut et aucun de vous deux ne pourra plus envoyer de demande à l’autre. Tu pourras le débloquer.',
        'Bloquer',
        () => void act('block', p, `${p.pseudo} est bloqué.`),
      ),
    );

  // --- Recherche
  const searchInput = h('input', {
    type: 'search',
    autocomplete: 'off',
    placeholder: 'Pseudo (3 caractères au moins)',
    'aria-label': 'Rechercher un joueur par son pseudo',
    maxlength: 20,
  });
  const searchResults = h('ul', { class: 'plain-list', 'aria-live': 'polite' });
  let searchTimer: number | undefined;
  const runSearch = async (): Promise<void> => {
    const q = searchInput.value.trim();
    if (q.length < 3) {
      replace(
        searchResults,
        q ? h('li', { class: 'muted' }, 'Tape au moins 3 caractères du pseudo.') : null,
      );
      return;
    }
    try {
      const { results } = await friendsApi.search(q);
      if (disposed) return;
      replace(
        searchResults,
        ...(results.length
          ? results.map((r) =>
              h(
                'li',
                { class: 'session-row' },
                h('div', { class: 'friend-id' }, icon(r.avatar), h('strong', {}, r.pseudo), dot(r)),
                h(
                  'div',
                  { class: 'btn-row' },
                  r.relation === 'none'
                    ? button(
                        'Demander en ami',
                        () => void act('request', r, `Demande envoyée à ${r.pseudo}.`),
                        'btn btn-primary',
                      )
                    : r.relation === 'incoming'
                      ? button(
                          'Accepter sa demande',
                          () => void act('accept', r, `Vous êtes amis.`),
                          'btn btn-primary',
                        )
                      : h(
                          'span',
                          { class: 'badge' },
                          r.relation === 'friend'
                            ? 'ami'
                            : r.relation === 'outgoing'
                              ? 'demande envoyée'
                              : r.relation === 'blocked-by-me'
                                ? 'bloqué'
                                : '',
                        ),
                  r.relation !== 'blocked-by-me' ? blockButton(r) : null,
                ),
              ),
            )
          : [h('li', { class: 'muted' }, 'Aucun joueur trouvé.')]),
      );
    } catch (err) {
      replace(
        searchResults,
        h(
          'li',
          { class: 'form-error' },
          err instanceof ApiError ? err.message : 'Recherche impossible.',
        ),
      );
    }
  };
  searchInput.addEventListener('input', () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => void runSearch(), 350);
  });

  // --- Listes
  const incomingList = h('ul', { class: 'plain-list' });
  const outgoingList = h('ul', { class: 'plain-list' });
  const friendsList = h('ul', { class: 'plain-list' });
  const blockedList = h('ul', { class: 'plain-list' });
  const friendRows = new Map<string, HTMLElement>();

  const empty = (text: string): HTMLElement => h('li', { class: 'muted' }, text);
  const renderLists = (lists: FriendLists): void => {
    replace(
      incomingList,
      ...(lists.incoming.length
        ? lists.incoming.map((p) =>
            h(
              'li',
              { class: 'session-row' },
              h('div', { class: 'friend-id' }, icon(p.avatar), h('strong', {}, p.pseudo)),
              h(
                'div',
                { class: 'btn-row' },
                button(
                  'Accepter',
                  () => void act('accept', p, 'Demande acceptée.'),
                  'btn btn-primary',
                ),
                button('Refuser', () => void act('decline', p, 'Demande refusée.')),
                blockButton(p),
              ),
            ),
          )
        : [empty('Aucune demande reçue.')]),
    );
    replace(
      outgoingList,
      ...(lists.outgoing.length
        ? lists.outgoing.map((p) =>
            h(
              'li',
              { class: 'session-row' },
              h('div', { class: 'friend-id' }, icon(p.avatar), h('strong', {}, p.pseudo)),
              button('Annuler', () => void act('cancel', p, 'Demande annulée.')),
            ),
          )
        : [empty('Aucune demande en attente.')]),
    );
    friendRows.clear();
    replace(
      friendsList,
      ...(lists.friends.length
        ? lists.friends.map((f) => {
            const status = dot(f);
            const row = h(
              'li',
              { class: 'session-row' },
              h('div', { class: 'friend-id' }, icon(f.avatar), h('strong', {}, f.pseudo), status),
              h(
                'div',
                { class: 'btn-row' },
                button('Retirer', () =>
                  confirmThen(
                    `Retirer ${f.pseudo} de tes amis ?`,
                    'Vous ne verrez plus le statut l’un de l’autre. Vous pourrez redevenir amis plus tard.',
                    'Retirer',
                    () => void act('remove', f, `${f.pseudo} n’est plus ton ami.`),
                  ),
                ),
                blockButton(f),
              ),
            );
            friendRows.set(f.id, status);
            return row;
          })
        : [empty('Pas encore d’amis : cherche un pseudo ci-dessus.')]),
    );
    replace(
      blockedList,
      ...(lists.blocked.length
        ? lists.blocked.map((p) =>
            h(
              'li',
              { class: 'session-row' },
              h('div', { class: 'friend-id' }, icon(p.avatar), h('strong', {}, p.pseudo)),
              button('Débloquer', () => void act('unblock', p, `${p.pseudo} est débloqué.`)),
            ),
          )
        : [empty('Personne.')]),
    );
  };

  const loadLists = async (): Promise<void> => {
    try {
      const lists = await friendsApi.lists();
      if (!disposed) renderLists(lists);
    } catch (err) {
      if (!disposed) {
        replace(
          friendsList,
          h(
            'li',
            { class: 'form-error' },
            err instanceof ApiError ? err.message : 'Chargement impossible.',
          ),
        );
      }
    }
  };

  // Mises à jour en temps réel : statut d'un ami, ou liste modifiée (par l'autre joueur).
  const off = presence.on((m) => {
    if (m.type === 'friends_changed') void loadLists();
    else if (m.type === 'presence') {
      const el = friendRows.get(m.userId);
      if (el) {
        const next = dot(m);
        el.replaceWith(next);
        friendRows.set(m.userId, next);
      }
    }
  });

  void (async () => {
    const user = await accountApi.me();
    if (disposed) return;
    if (!user) {
      replace(
        page,
        header,
        h(
          'section',
          { class: 'panel-box' },
          h('p', {}, 'Les amis demandent un compte (facultatif pour jouer).'),
          h(
            'a',
            { class: 'btn btn-primary', href: '/compte', 'data-link': true },
            'Se connecter ou créer un compte',
          ),
        ),
      );
      return;
    }
    void presence.sync(true);
    replace(
      page,
      header,
      h(
        'p',
        { class: 'muted' },
        `Ton statut est visible : ${
          user.statusVisibility === 'everyone'
            ? 'de tout le monde'
            : user.statusVisibility === 'invisible'
              ? 'de personne (invisible)'
              : 'de tes amis seulement'
        }. `,
        h('a', { href: '/compte', 'data-link': true }, 'Changer'),
      ),
      h('section', {class:'panel-box social-invite'},
        h('div', {}, h('h2', {}, 'Inviter un ami'), h('p', {class:'muted'}, 'Choisis un jeu pour partager un lien de partie.')),
        h('div', {class:'btn-row'},
          h('a', {class:'btn',href:'/chess?jouer=ami','data-link':true}, 'Échecs'),
          h('a', {class:'btn',href:'/ludo?jouer=ami','data-link':true}, 'Ludo'),
        ),
      ),
      h(
        'div',
        { class: 'account-grid' },
        h(
          'section',
          { class: 'panel-box', 'aria-labelledby': 'search-title' },
          h('h2', { id: 'search-title' }, 'Trouver un joueur'),
          h(
            'label',
            { class: 'field' },
            h('span', { class: 'field-label' }, 'Pseudo'),
            searchInput,
          ),
          searchResults,
        ),
        h(
          'section',
          { class: 'panel-box', 'aria-labelledby': 'incoming-title' },
          h('h2', { id: 'incoming-title' }, 'Demandes reçues'),
          incomingList,
          h('h3', {}, 'Demandes envoyées'),
          outgoingList,
        ),
        h(
          'section',
          { class: 'panel-box', 'aria-labelledby': 'friends-title' },
          h('h2', { id: 'friends-title' }, 'Mes amis'),
          friendsList,
        ),
        h(
          'section',
          { class: 'panel-box', 'aria-labelledby': 'blocked-title' },
          h('h2', { id: 'blocked-title' }, 'Joueurs bloqués'),
          blockedList,
        ),
      ),
    );
    await loadLists();
  })();

  return {
    unmount: () => {
      disposed = true;
      off();
      window.clearTimeout(searchTimer);
      replace(root);
    },
  };
};
