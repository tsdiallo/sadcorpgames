import './studio.css';
import {loadCosmetics} from '../cosmetics/store';
import type { ScreenFactory } from '../router';
import {
  getStudioStyle,
  setStudioStyle,
  studioRequirement,
  STUDIO_OPTIONS,
  type StudioStyle,
} from '../scene/studio-style';
import { audioControls } from '../ui/audio-controls';
import { h, replace } from '../ui/dom';
import { isSoundEnabled, setSoundEnabled } from '../ui/sound';
import { getTheme, toggleTheme, onThemeChange } from '../ui/theme';

function studioPanel(studioOnly:boolean): HTMLElement {
  const style = getStudioStyle();
  const status = h('p', { class: 'field-hint', role: 'status' });
  const save = (): void => {
    status.textContent = setStudioStyle(style)
      ? 'Réglages 3D enregistrés sur cet appareil.'
      : 'Enregistrement impossible. Vérifie que le stockage local est autorisé.';
  };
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
      save();
    });
    return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), select);
  };

  function collection<K extends 'pieces'|'die'|'chess'|'ludo'>(
    key: K,
    label: string,
    choices: readonly (readonly [StudioStyle[K], string])[],
  ) {
    const board = key === 'chess' || key === 'ludo';
    const group = h('div', {class: board ? 'studio-boards' : 'studio-choices', role:'group','aria-label': label});
    for (const [value,name] of choices) {
      const requirement = studioRequirement(value);
      const button = h('button', {
        type:'button', 'aria-pressed':String(style[key] === value), disabled: !!requirement
      },
        board && value !== 'catalogue' && h('img', { alt:'', loading:'lazy', src:'/studio/'+value+'.webp' }),
        h('strong',{},name),
        requirement && h('small',{},requirement)
      );
      button.addEventListener('click', () => {
        if (studioRequirement(value)) return;
        style[key] = value;
        for (const sibling of group.children) sibling.setAttribute('aria-pressed',String(sibling === button));
        save();
      });
      group.append(button);
    }
    return h('div', {class:'studio-group'},h('h3',{},label),
      !board && h('img', {
        class:'studio-gallery', loading:'lazy',
        src:key==='pieces'?'/studio/Echecs.webp':'/studio/Des-Ludo.webp',
        alt:key==='pieces'?'Rangées de pièces Ivoire, Obsidienne et Céladon':'Dés Ivoire, Astral, Bogolan et Météore'
      }),
      group
    );
  }
  const rewards = h('div', {class:'studio-grid'});
  const renderRewards = (): void => {
    replace(rewards,
      collection('pieces','Pièces d’échecs',STUDIO_OPTIONS.pieces),
      collection('die','Dés de Ludo',STUDIO_OPTIONS.die)
    );
  };
  renderRewards();
  void loadCosmetics(true).then((account)=>{
    if (!account || !rewards.isConnected) return;
    const saved = getStudioStyle();
    style.pieces = saved.pieces;
    style.die = saved.die;
    renderRewards();
  });
  return h(
    'section',
    { class: 'panel-box studio-panel', 'aria-labelledby': 'studio-title' },
    h('h2', { id: 'studio-title' }, studioOnly?'Mes collections':'Studio 3D'),
    h(
      'p',
      { class: 'muted', id: 'studio-info' },
      'Lumière douce · Les choix s’appliquent à la prochaine partie. Les articles équipés dans la ',
      h('a', {href:'/boutique', 'data-link':true},'boutique'),
      ' restent prioritaires.',
    ),
    h('div', {class:'studio-grid'},
      collection('chess','Échiquier',STUDIO_OPTIONS.chess),
      collection('ludo','Plateau de Ludo',STUDIO_OPTIONS.ludo),
      field('angle', 'Angle de vue', STUDIO_OPTIONS.angle),
      field('token', 'Pions de Ludo', STUDIO_OPTIONS.token)
    ),
    h('p',{class:'muted'}, 'Débloque des modèles en partie arbitrée avec ton compte. ',
      h('a',{href:'/succes','data-link':true},'Voir mes succès')),
    rewards,
    status,
  );
}
/**
 * Réglages (Lot 2bis) : thème, son et musique, au même endroit depuis la barre de navigation.
 * Les réglages propres à un jeu (vue de dessus, déplacements rapides…) restent dans sa partie.
 */
export const settingsScreen: ScreenFactory = (root,ctx) => {
  const studioOnly = ctx.params.has("studio");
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
  const stopTheme = onThemeChange(syncTheme);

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
      { class: 'page studio-page' },
      h(
        'div',
        { class: 'page-header' },
        h('a', { class: 'btn btn-back', href: '/', 'data-link': true }, '← Accueil'),
        h('h1', {}, studioOnly?'Studio 3D':'Réglages'),
      ),
      !studioOnly && h('section', { class: 'panel-box' }, h('h2', {}, 'Affichage'), theme),
      studioPanel(studioOnly),
      studioOnly && h('a', {class:'btn',href:'/reglages','data-link':true},'Tous les réglages'),
      !studioOnly && h('section', { class: 'panel-box' }, h('h2', {}, 'Son et musique'), sound, audioControls()),
    ),
  );
  return { unmount: () => { stopTheme(); replace(root); } };
};
