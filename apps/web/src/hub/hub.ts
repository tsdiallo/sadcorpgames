import { hasChessSave, hasLudoSave } from '../persist/chess-save-peek';
import { readJson, writeJson } from '../persist/storage';
import { countUp } from '../ui/count-up';
import { AI_LEVELS } from '../chess/engine/levels';
import type { ScreenFactory } from '../router';
import { h, replace } from '../ui/dom';
import { invitesApi, renderInvitationList } from '../net/invitations';
import { presence } from '../net/presence';

/**
 * Écran d'accueil : le titre, deux grandes cartes illustrées (Échecs, Ludo) pour jouer en un tap,
 * et, pour un compte, une icône de menu (Amis, Mes parties, Succès ; Admin pour les
 * administrateurs). Profil, Boutique et Réglages sont dans la barre de navigation (Lot 2bis).
 * Reprises de partie et invitations s'affichent au besoin.
 */
export const hubScreen: ScreenFactory = (root) => {
  // Amis (G3) : visible une fois connecté, avec le nombre de demandes reçues.
  const friendsBadge = h('span', { class: 'count-badge', hidden: true });
  const friendsLink = h(
    'a',
    { class: 'btn', href: '/amis', 'data-link': true, hidden: true },
    '👥 Amis',
    friendsBadge,
  );
  // Mes parties (G5) : historique, et partie en ligne en cours à reprendre.
  const gamesLink = h(
    'a',
    { class: 'btn', href: '/parties', 'data-link': true, hidden: true },
    '📜 Mes parties',
  );
  const onlineResume = h('div', { class: 'resume-list' });
  // Soldes (G6) : deux monnaies distinctes, jamais converties ; noms de travail.
  const walletLink = h('a', {
    class: 'btn wallet',
    href: '/succes',
    'data-link': true,
    hidden: true,
  });
  // Administration : lien visible seulement pour un compte administrateur.
  const adminLink = h(
    'a',
    { class: 'btn', href: '/admin', 'data-link': true, hidden: true },
    '🛡 Admin',
  );
  const refreshAdmin = (): void => {
    void fetch('/api/admin/me', { credentials: 'same-origin' })
      .then((r) => (r.ok ? (r.json() as Promise<{ admin: boolean }>) : null))
      .then((d) => (adminLink.hidden = !d?.admin))
      .catch(() => undefined);
  };
  const refreshWallet = (): void => {
    void fetch('/api/rewards', { credentials: 'same-origin' })
      .then((r) =>
        r.ok ? (r.json() as Promise<{ balance: { jetons: number; eclats: number } }>) : null,
      )
      .then((data) => {
        if (!data) return;
        walletLink.hidden = false;
        // Lot 2bis-b : les soldes défilent depuis la dernière valeur vue sur cet appareil.
        const last = readJson('wallet:last') as { jetons?: number; eclats?: number } | null;
        const jetons = h('span', {});
        const eclats = h('span', {});
        replace(walletLink, '🏆 Succès · ', jetons, ' Jetons · ', eclats, ' Éclats');
        countUp(jetons, last?.jetons ?? data.balance.jetons, data.balance.jetons);
        countUp(eclats, last?.eclats ?? data.balance.eclats, data.balance.eclats);
        writeJson('wallet:last', data.balance);
        walletLink.setAttribute(
          'aria-label',
          `Succès et soldes : ${data.balance.jetons} Jetons, ${data.balance.eclats} Éclats`,
        );
      })
      .catch(() => {});
  };
  const refreshActive = (): void => {
    void fetch('/api/games/active', { credentials: 'same-origin' })
      .then((r) =>
        r.ok
          ? (r.json() as Promise<{ active: { code: string; game: 'chess' | 'ludo' } | null }>)
          : null,
      )
      .then((data) => {
        const a = data?.active;
        replace(
          onlineResume,
          a
            ? h(
                'section',
                { class: 'resume', 'aria-label': 'Partie en ligne en cours' },
                h(
                  'div',
                  {},
                  h(
                    'strong',
                    {},
                    `Une partie ${a.game === 'chess' ? 'd’échecs' : 'de Ludo'} en ligne t’attend.`,
                  ),
                  h(
                    'div',
                    { class: 'muted' },
                    'Ta place est gardée 24 heures : reprends-la sur cet appareil ou un autre.',
                  ),
                ),
                h(
                  'a',
                  {
                    class: 'btn btn-primary',
                    href: `/${a.game}/room/${a.code}`,
                    'data-link': true,
                  },
                  'Reprendre',
                ),
              )
            : null,
        );
      })
      .catch(() => {});
  };
  const refreshFriends = (): void => {
    void fetch('/api/friends', { credentials: 'same-origin' })
      .then((r) => (r.ok ? (r.json() as Promise<{ incoming: unknown[] }>) : null))
      .then((lists) => {
        const n = lists?.incoming.length ?? 0;
        friendsBadge.hidden = n === 0;
        friendsBadge.textContent = String(n);
        friendsLink.setAttribute(
          'aria-label',
          n ? `Amis : ${n} demande${n > 1 ? 's' : ''} reçue${n > 1 ? 's' : ''}` : 'Amis',
        );
      })
      .catch(() => {});
  };
  // Invitations reçues (G4) : la « cloche ». Un ami hors ligne retrouve ici les invitations
  // reçues pendant son absence, avec la raison si elles ne sont plus valables.
  const inviteList = h('ul', { class: 'plain-list' });
  const inviteBox = h(
    'section',
    { class: 'panel-box invite-box', 'aria-labelledby': 'invites-title', hidden: true },
    h('h2', { id: 'invites-title' }, '🔔 Invitations à jouer'),
    inviteList,
  );
  const refreshInvites = (): void => {
    void invitesApi.received().then((list) => {
      renderInvitationList(inviteList, list, refreshInvites);
      inviteBox.hidden = inviteList.childElementCount === 0;
    });
  };
  const offPresence = presence.on((m) => {
    if (m.type === 'friends_changed') refreshFriends();
    if (m.type === 'invitation' || m.type === 'invitations_changed') refreshInvites();
    if (m.type === 'rewards') refreshWallet();
  });
  void fetch('/api/auth/get-session', { credentials: 'same-origin' })
    .then((r) =>
      r.ok ? (r.json() as Promise<{ user?: { displayUsername?: string } } | null>) : null,
    )
    .then((data) => {
      const pseudo = data?.user?.displayUsername;
      friendsLink.hidden = !pseudo;
      gamesLink.hidden = !pseudo;
      menuButton.hidden = !pseudo;
      if (pseudo) {
        refreshFriends();
        refreshInvites();
        refreshActive();
        refreshWallet();
        refreshAdmin();
      }
      void presence.sync(Boolean(pseudo));
    })
    .catch(() => {
      /* serveur de comptes absent : le lien mène à un écran explicatif */
    });

  const resumeBox = (text: string, href: string): HTMLElement =>
    h(
      'section',
      { class: 'resume', 'aria-label': 'Partie en cours' },
      h(
        'div',
        {},
        h('strong', {}, text),
        h('div', { class: 'muted' }, 'Elle a été sauvegardée sur cet appareil.'),
      ),
      h('a', { class: 'btn btn-primary', href, 'data-link': true }, 'Reprendre la partie'),
    );
  const resume = h(
    'div',
    { class: 'resume-list' },
    hasChessSave() ? resumeBox('Une partie d’échecs est en cours.', '/chess?resume=1') : null,
    hasLudoSave() ? resumeBox('Une partie de Ludo est en cours.', '/ludo?resume=1') : null,
  );

  // Menu de l'accueil : liste verticale sous l'icône, fermée par Échap ou un clic à côté.
  const menuPanel = h(
    'nav',
    { class: 'hub-menu', id: 'hub-menu', 'aria-label': 'Menu', hidden: true },
    friendsLink,
    gamesLink,
    walletLink,
    adminLink,
  );
  const menuButton = h(
    'button',
    {
      class: 'btn btn-icon hub-menu-button',
      type: 'button',
      'aria-label': 'Menu',
      'aria-expanded': 'false',
      'aria-controls': 'hub-menu',
    },
    h('span', { 'aria-hidden': 'true' }, '☰'),
  );
  // Invité : rien dans ce menu (Profil, Boutique et Réglages sont dans la barre de navigation).
  menuButton.hidden = true;
  const setMenu = (open: boolean): void => {
    menuPanel.hidden = !open;
    menuButton.setAttribute('aria-expanded', String(open));
  };
  menuButton.addEventListener('click', () => setMenu(Boolean(menuPanel.hidden)));
  const onDocClick = (ev: MouseEvent): void => {
    const t = ev.target as Node;
    if (!menuPanel.hidden && !menuPanel.contains(t) && !menuButton.contains(t)) setMenu(false);
  };
  const onKey = (ev: KeyboardEvent): void => {
    if (ev.key === 'Escape' && !menuPanel.hidden) {
      setMenu(false);
      menuButton.focus();
    }
  };
  document.addEventListener('click', onDocClick);
  document.addEventListener('keydown', onKey);

  replace(
    root,
    h(
      'div',
      { class: 'hub' },
      h(
        'header',
        { class: 'hub-header' },
        h('h1', { class: 'hub-title' }, 'Salle de jeux 3D'),
        h('div', { class: 'hub-menu-wrap' }, menuButton, menuPanel),
      ),
      inviteBox,
      onlineResume,
      resume,
      h(
        'div',
        { class: 'hub-cards' },
        gameCard({
          game: 'chess',
          title: 'Échecs',
          image: '/cards/echecs.webp',
          alt: 'Échiquier en 3D, partie en cours',
          play: 'Jouer aux échecs',
          last: lastChessSettings(),
        }),
        gameCard({
          game: 'ludo',
          title: 'Ludo',
          image: '/cards/ludo.webp',
          alt: 'Plateau de Ludo en 3D, pions en course',
          play: 'Jouer au Ludo',
          last: lastLudoSettings(),
        }),
      ),
      h(
        'footer',
        { class: 'hub-footer' },
        h('a', { class: 'btn', href: '/tournoi', 'data-link': true }, 'Tournoi local'),
        h(
          'p',
          {},
          'Logiciel libre sous licence GNU GPL-3.0. Règles d’échecs : chess.js (licence BSD-2-Clause). Rendu 3D : Three.js (licence MIT). Le détail figure dans le fichier README du code source.',
        ),
        h(
          'p',
          {},
          h('a', { href: '/mentions-legales', 'data-link': true }, 'Mentions légales'),
          ' · ',
          h('a', { href: '/cgv', 'data-link': true }, 'CGV / CGU'),
          ' · ',
          h('a', { href: '/confidentialite', 'data-link': true }, 'Confidentialité'),
        ),
      ),
    ),
  );
  return {
    unmount: () => {
      offPresence();
      document.removeEventListener('click', onDocClick);
      document.removeEventListener('keydown', onKey);
      replace(root);
    },
  };
};

/** Derniers réglages des échecs, en clair (lus sans charger le jeu). */
function lastChessSettings(): string {
  const raw = readJson('settings:chess') as { mode?: string; aiLevel?: string } | null;
  if (raw?.mode === 'ai') {
    const level = AI_LEVELS.find((l) => l.id === raw.aiLevel) ?? AI_LEVELS[0];
    return `Contre l’ordinateur · ${level?.label ?? ''}`;
  }
  if (raw?.mode === 'online') return 'En ligne avec un ami';
  return 'À deux sur cet appareil';
}

/** Derniers réglages du Ludo, en clair. */
function lastLudoSettings(): string {
  const raw = readJson('settings:ludo') as { playerCount?: number; online?: boolean } | null;
  if (raw?.online) return 'En ligne avec des amis';
  const n = raw?.playerCount === 3 || raw?.playerCount === 4 ? raw.playerCount : 2;
  return `${n} joueurs sur cet appareil`;
}

/**
 * Carte d'un jeu (Lot 2bis) : image du plateau, « Jouer » en un tap avec les derniers réglages,
 * puis « Contre l'ordinateur » et « Inviter un ami » ; les réglages complets sont à un tap de plus.
 */
function gameCard(o: {
  game: 'chess' | 'ludo';
  title: string;
  image: string;
  alt: string;
  play: string;
  last: string;
}): HTMLElement {
  const base = `/${o.game}`;
  return h(
    'section',
    { class: 'game-card', 'aria-labelledby': `card-${o.game}` },
    h('img', {
      class: 'game-card-img',
      src: o.image,
      alt: o.alt,
      width: '800',
      height: '450',
      decoding: 'async',
    }),
    h(
      'div',
      { class: 'game-card-body' },
      h('h2', { id: `card-${o.game}` }, o.title),
      h(
        'a',
        { class: 'btn btn-primary btn-large', href: `${base}?jouer=dernier`, 'data-link': true },
        o.play,
      ),
      h('p', { class: 'muted small game-card-last' }, o.last),
      h(
        'div',
        { class: 'btn-row' },
        h(
          'a',
          { class: 'btn', href: `${base}?jouer=ordi`, 'data-link': true },
          'Contre l’ordinateur',
        ),
        h('a', { class: 'btn', href: `${base}?jouer=ami`, 'data-link': true }, 'Inviter un ami'),
      ),
      h('a', { class: 'game-card-more', href: base, 'data-link': true }, 'Plus d’options'),
    ),
  );
}
