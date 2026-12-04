/**
 * Interpolations temporelles minimalistes, pilotées par la boucle de rendu de la vue.
 * `update(now)` doit être appelé à chaque image ; `active` indique s'il faut redessiner.
 */

export type Easing = (t: number) => number;

export const easeInOutCubic: Easing = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
export const easeOutCubic: Easing = (t) => 1 - (1 - t) ** 3;

interface Tween {
  start: number;
  duration: number;
  easing: Easing;
  onUpdate: (k: number) => void;
  resolve: () => void;
}

export class TweenRunner {
  private tweens: Tween[] = [];
  /**
   * Avance rapide (Lot 4, « passer d'un tap ») : tant qu'elle dure, toute nouvelle interpolation
   * applique directement son état final. La vue la lève (`resume`) quand sa file est vide.
   */
  private skipping = false;

  /** `clock` : heure de départ des interpolations (fixe pour un rendu figé et reproductible). */
  constructor(private readonly clock: () => number = () => performance.now()) {}

  get active(): boolean {
    return this.tweens.length > 0;
  }

  /** Lance une interpolation ; une durée nulle applique directement l'état final. */
  run(
    duration: number,
    onUpdate: (k: number) => void,
    easing: Easing = easeInOutCubic,
  ): Promise<void> {
    if (duration <= 0 || this.skipping) {
      onUpdate(1);
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.tweens.push({ start: this.clock(), duration, easing, onUpdate, resolve });
    });
  }

  update(now: number): void {
    if (this.tweens.length === 0) return;
    const done: Tween[] = [];
    for (const t of this.tweens) {
      const p = Math.min(1, (now - t.start) / t.duration);
      t.onUpdate(t.easing(p));
      if (p >= 1) done.push(t);
    }
    if (done.length) {
      this.tweens = this.tweens.filter((t) => !done.includes(t));
      for (const t of done) t.resolve();
    }
  }

  /** Attente qui suit l'horloge des animations (passée d'un tap comme le reste). */
  wait(ms: number): Promise<void> {
    return this.run(ms, () => {});
  }

  /** Passe les animations en cours et celles qui suivent, jusqu'à `resume`. */
  skip(): void {
    this.skipping = true;
    this.finishAll();
  }

  /** Fin de l'avance rapide : les animations suivantes reprennent leur durée. */
  resume(): void {
    this.skipping = false;
  }

  get skipped(): boolean {
    return this.skipping;
  }

  /** Termine immédiatement toutes les interpolations (état final appliqué). */
  finishAll(): void {
    const all = this.tweens;
    this.tweens = [];
    for (const t of all) {
      t.onUpdate(1);
      t.resolve();
    }
  }
}

export function delay(ms: number): Promise<void> {
  return new Promise((r) => window.setTimeout(r, ms));
}
