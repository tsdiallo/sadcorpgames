import { h } from './dom';
import { audioControls } from './audio-controls';
import { createDrawer } from './drawer';
import { fullscreenControl } from './fullscreen';

/**
 * Mise en page commune des écrans de partie (échecs, Ludo) : le plateau occupe tout l'écran.
 * Par-dessus, et rien d'autre en temps normal :
 * - une pastille d'état en haut à gauche (« À toi », « L'IA réfléchit… ») ;
 * - un bouton ☰ en haut à droite, qui ouvre le tiroir (historique, options, actions, accueil).
 * Les informations ponctuelles (résultat, connexion perdue, passage d'appareil, pions jouables)
 * flottent en bas, seulement quand elles existent.
 */
export interface GameLayoutParts {
  /** Titre du tiroir (« Échecs — contre l'IA »). */
  title: string;
  subtitle?: Node | null;
  stage: HTMLElement;
  /** Pastille d'état. */
  status: HTMLElement;
  /** Éléments posés sur le plateau (bouton du dé du Ludo…). */
  overlay?: (Node | null)[];
  /** Informations ponctuelles en bas du plateau (masquées quand elles sont vides). */
  float: (Node | null)[];
  /** Bouton « Recentrer » (affiché par la vue quand la caméra a bougé). */
  recenter: HTMLElement;
  /** Actions de la partie, en tête du tiroir (Annuler, Abandonner…). */
  actions: (HTMLElement | null)[];
  /** Sections du tiroir (historique, options, journal…). */
  sections: (Node | null)[];
  /** Bouton de sortie, en bas du tiroir. */
  home: HTMLElement;
}

export interface GameLayout {
  element: HTMLElement;
  /** Ferme le tiroir et retire les écouteurs (démontage de l'écran). */
  dispose(): void;
}

export function gameLayout(parts: GameLayoutParts): GameLayout {
  const fullscreen = fullscreenControl();
  const actions = parts.actions.filter((a): a is HTMLElement => a !== null);
  const drawer = createDrawer(parts.title, [
    parts.subtitle ?? null,
    actions.length ? h('div', { class: 'drawer-actions' }, ...actions) : null,
    h('div', { class: 'drawer-tools' }, parts.recenter, fullscreen.element),
    ...parts.sections,
    h('details', { class: 'drawer-audio' }, h('summary', {}, 'Son et musique'), audioControls()),
    h('div', { class: 'drawer-foot' }, parts.home),
  ]);

  parts.stage.append(
    h('div', { class: 'stage-status' }, parts.status),
    h('div', { class: 'stage-menu' }, drawer.trigger),
    ...(parts.overlay ?? []).filter((n): n is Node => n !== null),
    h('div', { class: 'stage-float' }, ...parts.float),
  );
  // En partie : jamais de flou au-dessus du plateau, fond figé (voir `.in-game` dans main.css).
  document.documentElement.classList.add('in-game');
  return {
    element: h('div', { class: 'game' }, parts.stage, drawer.dialog),
    dispose: () => {
      drawer.controller.close();
      fullscreen.dispose();
      document.documentElement.classList.remove('in-game');
    },
  };
}
