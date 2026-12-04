import type { ScreenFactory } from '../router';
import { audioControls } from '../ui/audio-controls';
import { h, replace } from '../ui/dom';
import { isSoundEnabled, setSoundEnabled } from '../ui/sound';
import { getTheme, toggleTheme } from '../ui/theme';

/**
 * Réglages (Lot 2bis) : thème, son et musique, au même endroit depuis la barre de navigation.
 * Les réglages propres à un jeu (vue de dessus, déplacements rapides…) restent dans sa partie.
 */
export const settingsScreen: ScreenFactory = (root) => {
  const theme = h('button', { class: 'btn', type: 'button' });
  const syncTheme = (): void => {
    const dark = getTheme() === 'dark';
    theme.textContent = dark ? '☀ Passer au thème clair' : '☾ Passer au thème sombre';
  };
  theme.addEventListener('click', () => {
    toggleTheme();
    syncTheme();
  });
  syncTheme();

  const sound = h('button', { class: 'btn', type: 'button' });
  const syncSound = (): void => {
    const on = isSoundEnabled();
    sound.textContent = on ? '🔊 Son : activé' : '🔇 Son : coupé';
    sound.setAttribute('aria-pressed', String(on));
  };
  sound.addEventListener('click', () => {
    setSoundEnabled(!isSoundEnabled());
    syncSound();
  });
  syncSound();

  replace(
    root,
    h(
      'div',
      { class: 'page' },
      h(
        'div',
        { class: 'page-header' },
        h('a', { class: 'btn btn-back', href: '/', 'data-link': true }, '← Accueil'),
        h('h1', {}, 'Réglages'),
      ),
      h('section', { class: 'panel-box' }, h('h2', {}, 'Affichage'), theme),
      h('section', { class: 'panel-box' }, h('h2', {}, 'Son et musique'), sound, audioControls()),
    ),
  );
  return { unmount: () => replace(root) };
};
