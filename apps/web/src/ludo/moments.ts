import {
  COLORS,
  COLOR_NAMES_FR,
  STEPS_TO_FINISH,
  progressOf,
  type LudoColor,
  type LudoEvent,
  type LudoGameState,
} from '@jeux/ludo-core';
import type { ParticleStyle } from '../cosmetics/store';
import { LUDO_COLORS_ACTIVE } from './board-texture';

/**
 * Moments forts du Ludo (Lot 4), la partie testable sans scène : qui est sous tension, séries de
 * prises, et les effets du jeu de base (pour tous les joueurs, contrairement aux cosmétiques).
 * Tout est déduit de l'état et des événements validés par le serveur : rien n'est décidé ici.
 */

/**
 * Couleurs sous tension : il ne leur reste qu'un pion en jeu, à une case de la maison (tous les
 * autres sont arrivés). La tension tient à la course, jamais à un calcul de chances.
 */
export function tenseColors(state: LudoGameState): LudoColor[] {
  const out: LudoColor[] = [];
  for (const color of COLORS) {
    const tokens = state.tokens[color];
    if (!tokens || tokens.length === 0) continue;
    const playing = tokens.filter((p) => p !== 'finished');
    if (playing.length !== 1) continue;
    const last = playing[0];
    if (last !== undefined && progressOf(color, last) === STEPS_TO_FINISH - 1) out.push(color);
  }
  return out;
}

/**
 * Séries de prises : deux prises de suite (ou plus) par la même couleur, sans que la main passe à
 * une autre, font un « combo ». `see` renvoie la longueur de la série après une prise (0 sinon).
 */
export class ComboTracker {
  private color: LudoColor | null = null;
  private count = 0;

  see(event: LudoEvent): number {
    if (event.type === 'turn' && event.color !== this.color) {
      this.color = null;
      this.count = 0;
      return 0;
    }
    if (event.type !== 'capture') return 0;
    if (event.color === this.color) this.count++;
    else {
      this.color = event.color;
      this.count = 1;
    }
    return this.count;
  }

  reset(): void {
    this.color = null;
    this.count = 0;
  }
}

/** Texte de la bannière d'un combo (le sens est dans le texte, jamais dans la seule couleur). */
export function comboLabel(n: number): string {
  return `Combo ×${n}`;
}

// Une victoire par abandon ne suppose pas que les quatre pions soient arrivés.
export function finishLabel(color: LudoColor, count: number): string {
  return `${COLOR_NAMES_FR[color]} · ${count}/4 à la maison`;
}

export function winLabel(color: LudoColor): string {
  return `${COLOR_NAMES_FR[color]} gagne !`;
}

/** Éclats d'une prise, à la couleur du capteur. */
export function shardsStyle(color: LudoColor): ParticleStyle {
  return { color: LUDO_COLORS_ACTIVE[color], count: 46, size: 0.05, spread: 1.05, durationMs: 560 };
}

/** Feu d'artifice discret d'un pion qui rentre à la maison. */
export function fireworkStyle(color: LudoColor): ParticleStyle {
  return { color: LUDO_COLORS_ACTIVE[color], count: 34, size: 0.06, spread: 0.95, durationMs: 820 };
}

/** Finisher de victoire du jeu de base (quand le gagnant n'a pas de finisher cosmétique). */
export function victoryStyle(color: LudoColor): ParticleStyle {
  return { color: LUDO_COLORS_ACTIVE[color], count: 120, size: 0.08, spread: 2.2, durationMs: 950 };
}
