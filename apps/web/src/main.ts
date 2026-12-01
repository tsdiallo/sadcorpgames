import './styles/main.css';
import { hubScreen } from './hub/hub';
import { ludoWaitingScreen } from './hub/ludo-waiting';
import { notFoundScreen } from './hub/not-found';
import { Router } from './router';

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
      path: '/ludo',
      title: 'Ludo — Salle de jeux 3D',
      load: () => Promise.resolve(ludoWaitingScreen),
    },
  ],
  notFoundScreen,
);

void router.start();
