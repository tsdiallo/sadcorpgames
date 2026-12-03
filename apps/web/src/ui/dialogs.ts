import { h } from './dom';

/**
 * Dialogues modaux basés sur <dialog> (piège de focus et touche Échap natifs).
 * Chaque fonction retourne une promesse résolue à la fermeture.
 */

let counter = 0;
const nextId = (): string => `dlg-${++counter}`;

function openDialog(content: HTMLElement[], labelId: string): HTMLDialogElement {
  const dialog = h('dialog', { 'aria-labelledby': labelId });
  dialog.append(...content);
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.showModal();
  return dialog;
}

/** Ferme tous les dialogues ouverts (changement d'écran). */
export function closeAllDialogs(): void {
  for (const d of document.querySelectorAll('dialog[open]')) (d as HTMLDialogElement).close();
}

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  /** Ferme le dialogue sans réponse (résolu à false) : question devenue sans objet. */
  signal?: AbortSignal;
}

export function confirmDialog(opts: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    const id = nextId();
    let result = false;
    const confirmBtn = h(
      'button',
      { class: opts.danger ? 'btn btn-danger' : 'btn btn-primary', type: 'button' },
      opts.confirmLabel,
    );
    const cancelBtn = h('button', { class: 'btn', type: 'button' }, opts.cancelLabel ?? 'Annuler');
    const dialog = openDialog(
      [
        h('h2', { id }, opts.title),
        h('p', {}, opts.message),
        h('div', { class: 'btn-row' }, cancelBtn, confirmBtn),
      ],
      id,
    );
    confirmBtn.addEventListener('click', () => {
      result = true;
      dialog.close();
    });
    cancelBtn.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => resolve(result), { once: true });
    opts.signal?.addEventListener('abort', () => dialog.close(), { once: true });
    cancelBtn.focus();
  });
}

/** Affiche un texte sélectionnable (repli quand le presse-papiers est indisponible). */
export function textDialog(title: string, message: string, text: string): Promise<void> {
  return new Promise((resolve) => {
    const id = nextId();
    const area = h('textarea', { readonly: true, rows: 8, style: 'width:100%;font:inherit' });
    area.value = text;
    const closeBtn = h('button', { class: 'btn btn-primary', type: 'button' }, 'Fermer');
    const dialog = openDialog(
      [h('h2', { id }, title), h('p', {}, message), area, h('div', { class: 'btn-row' }, closeBtn)],
      id,
    );
    closeBtn.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => resolve(), { once: true });
    area.focus();
    area.select();
  });
}

export interface Choice<T extends string> {
  value: T;
  label: string;
  glyph: string;
}

/**
 * Choix exclusif avec confirmation obligatoire (utilisé pour la promotion).
 * La première option est cochée par défaut. Retourne null si annulé.
 */
export function choiceDialog<T extends string>(opts: {
  title: string;
  message: string;
  choices: Choice<T>[];
  confirmLabel: string;
}): Promise<T | null> {
  return new Promise((resolve) => {
    const id = nextId();
    const name = `${id}-choice`;
    let result: T | null = null;
    const inputs = opts.choices.map((c, i) =>
      h('input', { type: 'radio', name, value: c.value, checked: i === 0 }),
    );
    const group = h(
      'div',
      { class: 'promo-choices', role: 'radiogroup', 'aria-label': opts.title },
      ...opts.choices.map((c, i) =>
        h(
          'label',
          {},
          inputs[i] ?? null,
          h('span', { class: 'glyph', 'aria-hidden': 'true' }, c.glyph),
          c.label,
        ),
      ),
    );
    const confirmBtn = h('button', { class: 'btn btn-primary', type: 'button' }, opts.confirmLabel);
    const cancelBtn = h('button', { class: 'btn', type: 'button' }, 'Annuler');
    const dialog = openDialog(
      [
        h('h2', { id }, opts.title),
        h('p', {}, opts.message),
        group,
        h('div', { class: 'btn-row' }, cancelBtn, confirmBtn),
      ],
      id,
    );
    confirmBtn.addEventListener('click', () => {
      const checked = inputs.find((i) => i.checked);
      result = (checked?.value as T | undefined) ?? null;
      dialog.close();
    });
    cancelBtn.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => resolve(result), { once: true });
    inputs[0]?.focus();
  });
}
