import type { ScreenFactory } from '../router';
import {
  getStudioStyle,
  setStudioStyle,
  STUDIO_OPTIONS,
  type StudioStyle,
} from '../scene/studio-style';
import { audioControls } from '../ui/audio-controls';
import { h, replace } from '../ui/dom';
import { isSoundEnabled, setSoundEnabled } from '../ui/sound';
import { getTheme, toggleTheme } from '../ui/theme';

function studioPanel(): HTMLElement {
  const style = getStudioStyle();
  const status = h('p', { class: 'field-hint', role: 'status' });
  const field = <K extends keyof StudioStyle>(
    key: K,
    label: string,
    choices: readonly (readonly [StudioStyle[K], string])[],
  ): HTMLElement => {
    const select = h(
      'select',
      { 'aria-describedby': 'studio-info' },
      ...choices.map(([value, name]) =>
        h('option', { value, selected: value === style[key] }, name),
      ),
    );
    select.addEventListener('change', () => {
      const selected = choices[select.selectedIndex];
      if (!selected) return;
      style[key] = selected[0];
      status.textContent = setStudioStyle(style)
        ? 'Réglages 3D enregistrés sur cet appareil.'
        : 'Enregistrement impossible. Vérifie que le stockage local est autorisé.';
    });
    return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), select);
  };
  return h(
    'section',
    { class: 'panel-box', 'aria-labelledby': 'studio-title' },
    h('h2', { id: 'studio-title' }, 'Studio 3D'),
    h(
      'p',
      { class: 'muted', id: 'studio-info' },
      'Ces choix s’appliquent à la prochaine ouverture d’une partie. Les cosmétiques équipés restent prioritaires. L’éclairage Doux est fixe.',
    ),
    h(
      'div',
      { class: 'form' },
      field('chess', 'Échiquier', STUDIO_OPTIONS.chess),
      field('ludo', 'Plateau de Ludo', STUDIO_OPTIONS.ludo),
      field('token', 'Pions de Ludo', STUDIO_OPTIONS.token),
      field('angle', 'Angle de vue', STUDIO_OPTIONS.angle),
    ),
    status,
  );
}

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
      studioPanel(),
      h('section', { class: 'panel-box' }, h('h2', {}, 'Son et musique'), sound, audioControls()),
    ),
  );
  return { unmount: () => replace(root) };
};
