import './styles/main.css';
import { hubScreen } from './hub/hub';
import { notFoundScreen } from './hub/not-found';
import { Router } from './router';
import { initDebugOverlay } from './scene/debug';
import { initTheme } from './ui/theme';

initTheme();
void initDebugOverlay();

const root = document.getElementById('main');
if (!root) throw new Error('Élément #main introuvable');

const router = new Router(
  root,
  [
    { path: '/', title: 'Salle de jeux 3D', load: () => Promise.resolve(hubScreen) },
    {
      path: '/chess',
      title: 'Échecs — Salle de jeux 3D',
      // Code-splitting : Three.js et chess.js ne sont chargés qu'à l'entrée dans les échecs.
      load: () => import('./chess/chess-screen').then((m) => m.chessScreen),
    },
    {
      path: '/chess/room/:code',
      title: 'Échecs en ligne — Salle de jeux 3D',
      load: () => import('./chess/chess-screen').then((m) => m.chessScreen),
    },
    {
      path: '/ludo/room/:code',
      title: 'Ludo en ligne — Salle de jeux 3D',
      load: () => import('./ludo/ludo-screen').then((m) => m.ludoScreen),
    },
    {
      path: '/ludo',
      title: 'Ludo — Salle de jeux 3D',
      // Code-splitting : ludo-core et la scène du Ludo ne sont chargés qu'à l'entrée dans le jeu.
      load: () => import('./ludo/ludo-screen').then((m) => m.ludoScreen),
    },
  ],
  notFoundScreen,
);

void router.start();

// PWA (bonus) : le service worker n'est enregistré qu'en production (pas de cache en développement).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err: unknown) => {
      console.warn('Service worker non enregistré', err);
    });
  });
}
