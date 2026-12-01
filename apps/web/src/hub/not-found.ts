import { errorScreen, type ScreenFactory } from '../router';

export const notFoundScreen: ScreenFactory = (root) =>
  errorScreen(root, 'Page introuvable', 'Cette adresse ne correspond à aucune page du jeu.');
