import { h } from './dom';

/**
 * Tiroir de la partie : un `<dialog>` modal, fermé par défaut. Feuille du bas en portrait,
 * panneau latéral en paysage et sur bureau (CSS). Le mode modal rend le reste de la page inerte
 * (focus piégé) ; Échap et un toucher hors du tiroir le ferment ; le focus revient au bouton ☰.
 */

/** Ce dont le contrôleur a besoin d'un `<dialog>` (remplaçable par un double dans les tests). */
export interface DialogLike {
  readonly open: boolean;
  showModal(): void;
  close(): void;
}

/** Le bouton qui ouvre le tiroir (☰). */
export interface DrawerTrigger {
  focus(): void;
  setAttribute(name: string, value: string): void;
}

export interface DrawerController {
  readonly isOpen: boolean;
  open(): void;
  close(): void;
  toggle(): void;
  /** À appeler sur l'événement `close` du dialogue (Échap, bouton, toucher dehors). */
  closed(): void;
  /** Clic reçu par le dialogue : `onBackdrop` vrai si le clic tombe hors du contenu. */
  click(onBackdrop: boolean): void;
}

export function drawerController(dialog: DialogLike, trigger: DrawerTrigger): DrawerController {
  trigger.setAttribute('aria-expanded', 'false');
  const ctl: DrawerController = {
    get isOpen() {
      return dialog.open;
    },
    open() {
      if (dialog.open) return;
      dialog.showModal();
      trigger.setAttribute('aria-expanded', 'true');
    },
    close() {
      if (dialog.open) dialog.close();
    },
    toggle() {
      if (dialog.open) ctl.close();
      else ctl.open();
    },
    closed() {
      trigger.setAttribute('aria-expanded', 'false');
      trigger.focus();
    },
    click(onBackdrop) {
      if (onBackdrop) ctl.close();
    },
  };
  return ctl;
}

export interface Drawer {
  /** Bouton ☰ à placer sur le plateau. */
  trigger: HTMLButtonElement;
  /** Le `<dialog>` à insérer dans l'écran. */
  dialog: HTMLDialogElement;
  controller: DrawerController;
}

let counter = 0;

/**
 * Construit le tiroir. Un bouton du contenu ferme le tiroir avant d'agir (phase de capture) :
 * un dialogue de confirmation ouvert par ce bouton garde ainsi le focus.
 */
export function createDrawer(title: string, content: (Node | null)[]): Drawer {
  const id = `drawer-${++counter}`;
  const trigger = h(
    'button',
    {
      class: 'menu-fab lg',
      type: 'button',
      'aria-label': 'Menu de la partie',
      'aria-haspopup': 'dialog',
      'aria-controls': id,
    },
    h('span', { 'aria-hidden': 'true' }, '☰'),
  ) as HTMLButtonElement;
  const closeBtn = h(
    'button',
    { class: 'btn drawer-close', type: 'button', 'aria-label': 'Fermer le menu' },
    '✕',
  );
  const body = h(
    'div',
    { class: 'drawer-body' },
    h('div', { class: 'drawer-head' }, h('h1', { id: `${id}-title` }, title), closeBtn),
    ...content,
  );
  const dialog = h(
    'dialog',
    { class: 'drawer', id, 'aria-labelledby': `${id}-title` },
    body,
  ) as HTMLDialogElement;
  const controller = drawerController(dialog, trigger);

  trigger.addEventListener('click', () => controller.toggle());
  dialog.addEventListener('close', () => controller.closed());
  // Le contenu remplit le dialogue : un clic dont la cible est le dialogue vient du fond.
  dialog.addEventListener('click', (ev) => controller.click(ev.target === dialog));
  body.addEventListener(
    'click',
    (ev) => {
      const button = (ev.target as Element | null)?.closest('button');
      if (button && !button.hasAttribute('data-keep-open')) controller.close();
    },
    true,
  );
  return { trigger, dialog, controller };
}
