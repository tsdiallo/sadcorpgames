/**
 * Squelette du plateau (Lot 2a) : remplace l'écran noir de l'entrée en partie. Un plateau en
 * aplat (damier des échecs ou croix du Ludo) et une barre de progression par étapes s'affichent
 * dès la création de la scène 3D, le temps que le moteur prépare ses matériaux (compilation des
 * shaders, longue sur un téléphone) ; ils s'effacent à la première vraie image.
 *
 * Pur DOM et CSS : aucun coût pour le GPU. Mouvement réduit : pas de pulsation ni de fondu.
 */
export type SkeletonGame = 'chess' | 'ludo';

export interface BoardSkeleton {
  readonly element: HTMLElement;
  /** Étape en cours : libellé et avancement (0 à 1). */
  step(label: string, progress: number): void;
  /** Fin : le squelette s'efface puis se retire. */
  done(): void;
}

export function boardSkeleton(game: SkeletonGame): BoardSkeleton {
  const el = document.createElement('div');
  el.className = 'board-skeleton';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  const board = document.createElement('div');
  board.className = `board-skeleton-board is-${game}`;
  board.setAttribute('aria-hidden', 'true');
  const progress = document.createElement('div');
  progress.className = 'board-skeleton-progress';
  const bar = document.createElement('div');
  bar.className = 'board-skeleton-bar';
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', '100');
  const fill = document.createElement('span');
  bar.append(fill);
  const label = document.createElement('p');
  label.className = 'board-skeleton-label';
  progress.append(bar, label);
  el.append(board, progress);

  let finished = false;
  const api: BoardSkeleton = {
    element: el,
    step(text, value) {
      if (finished) return;
      const pct = Math.round(Math.min(1, Math.max(0, value)) * 100);
      label.textContent = text;
      fill.style.width = `${pct}%`;
      bar.setAttribute('aria-valuenow', String(pct));
    },
    done() {
      if (finished) return;
      finished = true;
      el.classList.add('is-done');
      const reduced =
        typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reduced) el.remove();
      else window.setTimeout(() => el.remove(), 220);
    },
  };
  api.step('Ouverture du plateau…', 0.25);
  return api;
}
