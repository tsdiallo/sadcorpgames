import { impact } from './motion';
import type { TweenRunner } from './tween';

/**
 * Tension (Lot 4) : la lumière du plateau se resserre doucement (les lumières baissent un peu, un
 * vignettage assombrit les bords du cadre) quand le moment s'y prête :
 * - Ludo : le dernier pion d'un joueur est à une case de la maison ;
 * - échecs : le temps restant à la pendule devient critique. Jamais selon l'évaluation de la
 *   position ni l'écart de matériel : ce serait un indice.
 *
 * Lisibilité : le vignettage reste léger (au plus 30 % d'ombre dans les coins) et ne couvre
 * jamais le centre ; aucune case ni pièce n'est cachée. En mode réduit, le changement est
 * instantané (pas de fondu), mais il reste : ce n'est pas un mouvement.
 */

/** Ce que la tension demande à la scène (BoardStage, ou un double dans les tests). */
export interface TensionHost {
  readonly tweens: TweenRunner;
  readonly reducedMotion: boolean;
  overlay(): HTMLElement;
  markDirty(): void;
}

/** Baisse des lumières au plus fort de la tension (22 %). */
export const TENSION_DIM = 0.22;
export const TENSION_MS = 650;

export class StageTension {
  private level = 0;
  private target = 0;
  private vignette: HTMLElement | null = null;

  constructor(
    private readonly host: TensionHost,
    private readonly lights: readonly { light: { intensity: number }; base: number }[],
  ) {}

  get active(): boolean {
    return this.target > 0;
  }

  /** Niveau courant, de 0 (calme) à 1 (tension pleine). */
  get value(): number {
    return this.level;
  }

  /** Monte (true) ou relâche (false) la tension. Renvoie vrai si elle vient de commencer. */
  set(on: boolean): boolean {
    const next = on ? 1 : 0;
    if (next === this.target) return false;
    this.target = next;
    const from = this.level;
    const apply = (k: number): void => {
      this.level = from + (next - from) * k;
      for (const { light, base } of this.lights)
        light.intensity = base * (1 - TENSION_DIM * this.level);
      const v = this.overlayEl();
      v.style.opacity = String(this.level);
      this.host.markDirty();
    };
    void this.host.tweens.run(this.host.reducedMotion ? 0 : TENSION_MS, apply, (t) =>
      on ? impact(t) * 0.15 + t * 0.85 : t,
    );
    return on;
  }

  private overlayEl(): HTMLElement {
    if (this.vignette) return this.vignette;
    const el = document.createElement('div');
    el.className = 'stage-tension';
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText =
      'position:absolute;inset:0;opacity:0;pointer-events:none;' +
      'background:radial-gradient(ellipse at center, transparent 58%, rgba(0,0,0,0.3) 100%)';
    this.host.overlay().append(el);
    this.vignette = el;
    return el;
  }
}
