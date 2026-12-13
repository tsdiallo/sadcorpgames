import './styles/main.css';
import './styles/club-shell.css';
import './styles/screens.css';
import { hubScreen } from './hub/hub';
import { notFoundScreen } from './hub/not-found';
import { Router } from './router';
import { cosmeticsReady } from './cosmetics/store';
import { initDebugOverlay } from './scene/debug';
import { initMusic } from './ui/music';
import { audioContext, onFirstGesture } from './ui/sound';
import { initTheme } from './ui/theme';
import { initAppNav } from './ui/app-nav';
import { initLiquidGlass } from './ui/liquid-glass';
import { settingsScreen } from './hub/settings-screen';

initTheme();
initLiquidGlass();
initAppNav();
initMusic({ onFirstGesture, audioContext });
void initDebugOverlay();

const root = document.getElementById('main');
if (!root) throw new Error('Élément #main introuvable');

const router = new Router(
  root,
  [
    { path: '/', title: 'Salle de jeux 3D', load: () => Promise.resolve(hubScreen) },
    {
      path: '/tournoi',
      title: 'Tournois',
      load: () => import('./hub/tournament-screen').then((m) => m.tournamentScreen),
    },
    {
      path: '/chess',
      title: 'Échecs — Salle de jeux 3D',
      // Code-splitting : Three.js et chess.js ne sont chargés qu'à l'entrée dans les échecs.
      load: () =>
        Promise.all([import('./chess/chess-screen'), cosmeticsReady()]).then(
          ([m]) => m.chessScreen,
        ),
    },
    {
      path: '/chess/room/:code',
      title: 'Échecs en ligne — Salle de jeux 3D',
      load: () =>
        Promise.all([import('./chess/chess-screen'), cosmeticsReady()]).then(
          ([m]) => m.chessScreen,
        ),
    },
    {
      path: '/ludo/room/:code',
      title: 'Ludo en ligne — Salle de jeux 3D',
      load: () =>
        Promise.all([import('./ludo/ludo-screen'), cosmeticsReady()]).then(([m]) => m.ludoScreen),
    },
    {
      path: '/reglages',
      title: 'Réglages — Salle de jeux 3D',
      load: () => Promise.resolve(settingsScreen),
    },
    {
      path: '/boutique',
      title: 'Boutique — Salle de jeux 3D',
      load: () => import('./cosmetics/shop-screen').then((m) => m.shopScreen),
    },
    {
      path: '/achats',
      title: 'Mes achats — Salle de jeux 3D',
      load: () => import('./payments/screens').then((m) => m.purchasesScreen),
    },
    {
      path: '/achats/retour',
      title: 'Paiement — Salle de jeux 3D',
      load: () => import('./payments/screens').then((m) => m.returnScreen),
    },
    {
      path: '/achats/:id',
      title: 'Reçu — Salle de jeux 3D',
      load: () => import('./payments/screens').then((m) => m.receiptScreen),
    },
    {
      path: '/dev/paiement/:id',
      title: 'Paiement simulé (développement) — Salle de jeux 3D',
      load: () => import('./payments/screens').then((m) => m.simulatorScreen),
    },
    {
      path: '/mentions-legales',
      title: 'Mentions légales — Salle de jeux 3D',
      load: () => import('./payments/legal-screen').then((m) => m.legalScreen('mentions')),
    },
    {
      path: '/cgv',
      title: 'CGV / CGU — Salle de jeux 3D',
      load: () => import('./payments/legal-screen').then((m) => m.legalScreen('cgv')),
    },
    {
      path: '/confidentialite',
      title: 'Confidentialité — Salle de jeux 3D',
      load: () => import('./payments/legal-screen').then((m) => m.legalScreen('confidentialite')),
    },
    {
      path: '/admin',
      title: 'Administration — Salle de jeux 3D',
      load: () => import('./admin/admin-screen').then((m) => m.adminScreen),
    },
    {
      path: '/compte',
      title: 'Mon compte — Salle de jeux 3D',
      load: () => import('./account/account-screen').then((m) => m.accountScreen),
    },
    {
      path: '/parties',
      title: 'Mes parties — Salle de jeux 3D',
      load: () => import('./account/history-screen').then((m) => m.historyScreen),
    },
    {
      path: '/parties/:id',
      title: 'Revoir une partie — Salle de jeux 3D',
      load: () => import('./account/replay-screen').then((m) => m.replayScreen),
    },
    {
      path: '/succes',
      title: 'Succès — Salle de jeux 3D',
      load: () => import('./account/achievements-screen').then((m) => m.achievementsScreen),
    },
    {
      path: '/amis',
      title: 'Amis — Salle de jeux 3D',
      load: () => import('./account/friends-screen').then((m) => m.friendsScreen),
    },
    {
      path: '/compte/nouveau-mot-de-passe',
      title: 'Nouveau mot de passe — Salle de jeux 3D',
      load: () => import('./account/reset-screen').then((m) => m.resetScreen),
    },
    {
      path: '/dev/mailbox',
      title: 'Boîte de réception (développement) — Salle de jeux 3D',
      load: () => import('./account/mailbox-screen').then((m) => m.mailboxScreen),
    },
    {
      path: '/ludo',
      title: 'Ludo — Salle de jeux 3D',
      // Code-splitting : ludo-core et la scène du Ludo ne sont chargés qu'à l'entrée dans le jeu.
      load: () =>
        Promise.all([import('./ludo/ludo-screen'), cosmeticsReady()]).then(([m]) => m.ludoScreen),
    },
  ],
  notFoundScreen,
);

void router.start();

// Présence (G3) : si un compte est connecté, une connexion WebSocket le fait paraître en ligne
// pour ses amis et reçoit leur statut en temps réel.
void import('./net/presence').then((m) => m.presence.sync());
// Invitations à jouer (G4) : carte affichée sur n'importe quel écran quand un ami invite.
void import('./net/invitations').then((m) => m.initInvitationCards());
// Gains et succès de fin de partie (G6).
void import('./net/rewards-toast').then((m) => m.initRewardsToasts());
// Écran de fin : résultat, XP et niveau, succès (lot 5a).
void Promise.all([import('./net/presence'), import('./ui/end-screen')]).then(([p, e]) =>
  e.initEndScreens(p.presence),
);

// PWA (bonus) : le service worker n'est enregistré qu'en production (pas de cache en développement).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err: unknown) => {
      console.warn('Service worker non enregistré', err);
    });
  });
}
