import { h } from './dom';

/**
 * Mise en page commune des écrans de partie (échecs, Ludo) :
 * - le plateau prend tout l'espace ; la ligne d'état et « Recentrer la caméra » flottent dessus ;
 * - une barre d'au plus 3 actions (dont « Menu ») ;
 * - un panneau repliable (« Menu ») pour tout le reste : historique, PGN, options, navigation.
 *
 * Portrait : barre et panneau sous le plateau. Paysage et bureau : colonne latérale. Le panneau
 * est ouvert d'office sur grand écran, replié sur téléphone.
 */
export interface GameLayoutParts {
  title: string;
  stage: HTMLElement;
  /** Éléments flottant en haut du plateau (ligne d'état…). */
  overlay: (Node | null)[];
  /** Bouton « Recentrer la caméra » (affiché par la vue quand la caméra a bougé). */
  recenter: HTMLElement;
  /** Informations visibles en permanence sous la barre (bandeau réseau, résultat). */
  info: (Node | null)[];
  /** Actions principales, hors « Menu » (2 au maximum). */
  actions: (HTMLElement | null)[];
  /** Contenu du panneau « Menu ». */
  menu: (Node | null)[];
}

export function gameLayout(parts: GameLayoutParts): HTMLElement {
  const panelId = `game-menu-${Math.random().toString(36).slice(2, 8)}`;
  const wide = window.matchMedia('(min-width: 1024px) and (min-height: 601px)').matches;
  const panel = h(
    'div',
    { class: 'game-menu', id: panelId, hidden: !wide },
    h('h1', { class: 'game-title' }, parts.title),
    ...parts.menu,
  );
  const menuBtn = h(
    'button',
    {
      class: 'btn',
      type: 'button',
      'aria-expanded': String(wide),
      'aria-controls': panelId,
    },
    'Menu',
  ) as HTMLButtonElement;
  menuBtn.addEventListener('click', () => {
    const open = panel.hidden;
    panel.hidden = !open;
    menuBtn.setAttribute('aria-expanded', String(open));
  });

  parts.stage.append(
    h('div', { class: 'stage-overlay' }, ...parts.overlay),
    h('div', { class: 'stage-tools' }, parts.recenter),
  );
  const actions = parts.actions.filter((a): a is HTMLElement => a !== null);
  return h(
    'div',
    { class: 'game' },
    parts.stage,
    h(
      'aside',
      { class: 'side', 'aria-label': 'Commandes de la partie' },
      h(
        'div',
        {
          class: 'action-bar',
          role: 'toolbar',
          'aria-label': 'Actions principales',
        },
        ...actions,
        menuBtn,
      ),
      ...parts.info,
      panel,
    ),
  );
}
