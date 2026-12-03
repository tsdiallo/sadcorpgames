import { hasChessSave, hasLudoSave } from '../persist/chess-save-peek';
import type { ScreenFactory } from '../router';
import { h, replace } from '../ui/dom';
import { invitesApi, renderInvitationList } from '../net/invitations';
import { presence } from '../net/presence';
import { audioControls } from '../ui/audio-controls';
import { isSoundEnabled, setSoundEnabled } from '../ui/sound';
import { getTheme, toggleTheme } from '../ui/theme';

/**
 * Écran d'accueil, minimaliste : le titre, deux grandes cartes (Échecs, Ludo) et une icône de menu
 * (Compte, Amis, Mes parties, Succès, Boutique, Son, Thème ; Admin pour les administrateurs, le
 * serveur gardant ses propres contrôles). Reprises de partie et invitations s'affichent au besoin.
 */
export const hubScreen: ScreenFactory = (root) => {
  // Bascule de thème clair / sombre (sombre par défaut, choix mémorisé).
  const themeButton = h('button', { class: 'btn', type: 'button' });
  const syncThemeButton = (): void => {
    const dark = getTheme() === 'dark';
    themeButton.textContent = dark ? '☀ Thème clair' : '☾ Thème sombre';
    themeButton.setAttribute(
      'aria-label',
      dark ? 'Passer au thème clair' : 'Passer au thème sombre',
    );
  };
  themeButton.addEventListener('click', () => {
    toggleTheme();
    syncThemeButton();
  });
  syncThemeButton();

  // Sourdine (bonus sons) : choix mémorisé ; par défaut coupé sur appareil tactile.
  const soundButton = h('button', { class: 'btn', type: 'button' });
  const syncSoundButton = (): void => {
    const on = isSoundEnabled();
    soundButton.textContent = on ? '🔊 Son : activé' : '🔇 Son : coupé';
    soundButton.setAttribute('aria-pressed', String(on));
    soundButton.setAttribute('aria-label', on ? 'Couper le son' : 'Activer le son');
  };
  soundButton.addEventListener('click', () => {
    setSoundEnabled(!isSoundEnabled());
    syncSoundButton();
  });
  syncSoundButton();

  // Compte (facultatif) : « Se connecter » ou le pseudo du joueur connecté.
  const accountLink = h('a', { class: 'btn', href: '/compte', 'data-link': true }, '👤 Compte');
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
  // Boutique (G7) : catalogue visible sans compte ; achat et équipement avec un compte.
  const shopLink = h('a', { class: 'btn', href: '/boutique', 'data-link': true }, '🛍 Boutique');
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
        const n = (v: number): string => v.toLocaleString('fr-FR');
        walletLink.textContent = `🏆 Succès · ${n(data.balance.jetons)} Jetons · ${n(data.balance.eclats)} Éclats`;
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
      accountLink.textContent = pseudo ? `👤 ${pseudo}` : '👤 Se connecter';
      friendsLink.hidden = !pseudo;
      gamesLink.hidden = !pseudo;
      if (pseudo) {
        refreshFriends();
        refreshInvites();
        refreshActive();
        refreshWallet();
        refreshAdmin();
      }
      void presence.sync(Boolean(pseudo));
      accountLink.setAttribute(
        'aria-label',
        pseudo ? `Mon compte (${pseudo})` : 'Se connecter ou créer un compte',
      );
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
    accountLink,
    friendsLink,
    gamesLink,
    walletLink,
    shopLink,
    adminLink,
    soundButton,
    themeButton,
    h('div', { class: 'hub-menu-audio' }, audioControls()),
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
        'nav',
        { class: 'hub-cards', 'aria-label': 'Jeux' },
        h(
          'a',
          { class: 'card', href: '/chess', 'data-link': true },
          h('span', { class: 'card-icon', 'aria-hidden': 'true' }, '♞'),
          h('h2', {}, 'Échecs'),
          h('p', {}, 'Contre l’ordinateur, à deux ou en ligne.'),
        ),
        h(
          'a',
          { class: 'card', href: '/ludo', 'data-link': true },
          h('span', { class: 'card-icon', 'aria-hidden': 'true' }, '🎲'),
          h('h2', {}, 'Ludo'),
          h('p', {}, 'De 2 à 4 joueurs.'),
        ),
      ),
      h(
        'footer',
        { class: 'hub-footer' },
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
