import type { Leitmotiv, Slot } from '@jeux/cosmetics';
import type { GameEvent, GameEventBus } from '../game/game-events';

/**
 * Leitmotiv des Légendaires (Lot 5) : un motif de 3 notes par objet, décliné en trois variantes.
 * - prise : les trois notes, brèves et détachées ;
 * - montée de rang (Ludo) : les trois notes qui montent, puis la dernière une octave plus haut ;
 * - victoire : plus lent, la dernière note tenue avec sa quinte.
 *
 * Joué seulement pour le joueur qui a équipé l'objet (comme ses autres sons), sur le bus des
 * effets ; toujours sous 1,5 s, et rien ne l'attend.
 */

export type MotifVariant = 'capture' | 'rank-up' | 'win';

export interface MotifNote {
  freq: number;
  /** Départ (s) après le déclenchement. */
  at: number;
  /** Durée (s). */
  dur: number;
  gain: number;
}

export const MOTIF_MAX_S = 1.5;

export function midiToFreq(n: number): number {
  return 440 * 2 ** ((n - 69) / 12);
}

export function motifNotes(m: Leitmotiv, variant: MotifVariant): MotifNote[] {
  const [a, b, c] = m.notes;
  const f = midiToFreq;
  switch (variant) {
    case 'capture':
      return [a, b, c].map((n, i) => ({ freq: f(n), at: i * 0.07, dur: 0.12, gain: 0.07 }));
    case 'rank-up':
      return [
        ...[a, b, c].map((n, i) => ({ freq: f(n), at: i * 0.06, dur: 0.1, gain: 0.07 })),
        { freq: f(c + 12), at: 0.2, dur: 0.28, gain: 0.06 },
      ];
    case 'win':
      return [
        { freq: f(a), at: 0, dur: 0.3, gain: 0.08 },
        { freq: f(b), at: 0.2, dur: 0.3, gain: 0.08 },
        { freq: f(c), at: 0.4, dur: 0.9, gain: 0.09 },
        { freq: f(c + 7), at: 0.4, dur: 0.9, gain: 0.05 },
      ];
  }
}

/** Emplacements qui comptent pour chaque jeu (un set d'échecs ne chante pas au Ludo). */
const GAME_SLOTS: Record<'chess' | 'ludo', readonly Slot[]> = {
  chess: ['chess-set', 'chess-board', 'aura', 'trail', 'finisher', 'sounds', 'voice', 'frame'],
  ludo: [
    'ludo-tokens',
    'ludo-board',
    'dice',
    'aura',
    'trail',
    'finisher',
    'sounds',
    'voice',
    'frame',
  ],
};

/** Quel objet équipé chante, par variante : celui qui « porte » le moment d'abord. */
const PRIORITY: Record<MotifVariant, readonly Slot[]> = {
  capture: [
    'aura',
    'chess-set',
    'ludo-tokens',
    'trail',
    'chess-board',
    'ludo-board',
    'dice',
    'finisher',
  ],
  'rank-up': ['ludo-tokens', 'aura', 'trail', 'ludo-board', 'dice', 'finisher'],
  win: [
    'finisher',
    'chess-set',
    'ludo-tokens',
    'chess-board',
    'ludo-board',
    'dice',
    'aura',
    'trail',
  ],
};

/** Le leitmotiv à jouer pour ce moment (null : aucun Légendaire équipé qui convienne). */
export function pickLeitmotiv(
  variant: MotifVariant,
  game: 'chess' | 'ludo',
  equipped: (slot: Slot) => { leitmotiv?: Leitmotiv } | null,
): Leitmotiv | null {
  for (const slot of PRIORITY[variant]) {
    if (!GAME_SLOTS[game].includes(slot)) continue;
    const motif = equipped(slot)?.leitmotiv;
    if (motif) return motif;
  }
  return null;
}

/**
 * Abonne le leitmotiv au bus de la partie : mes prises, mes montées de rang (au Ludo, chaque prise
 * fait monter le pion d'un rang) et mes victoires. Les dépendances sont injectées (sons, équipement)
 * pour rester testable sans WebAudio.
 */
export function attachLeitmotiv(
  bus: GameEventBus,
  deps: {
    equipped: (slot: Slot) => { leitmotiv?: Leitmotiv } | null;
    play: (notes: MotifNote[], wave: OscillatorType, delaySeconds: number) => void;
  },
): () => void {
  let batch: GameEvent[] = [];
  const flush = (): void => {
    const events = batch;
    batch = [];
    const first = events[0];
    if (!first) return;
    const types = new Set(events.map((e) => e.type));
    let variant: MotifVariant | null = null;
    if (first.game === 'chess') {
      if (types.has('mate') && first.mine) variant = 'win';
      else if (types.has('capture') && first.mine) variant = 'capture';
    } else if (types.has('win') && first.mine) variant = 'win';
    else if (types.has('capture') && first.mine) variant = 'rank-up';
    if (!variant) return;
    const motif = pickLeitmotiv(variant, first.game, deps.equipped);
    // Juste après le bruit de la prise ou la fanfare de victoire, sans les couvrir.
    if (motif) deps.play(motifNotes(motif, variant), motif.wave, variant === 'win' ? 0.55 : 0.18);
  };
  return bus.on((e) => {
    if (batch.length === 0) queueMicrotask(flush);
    batch.push(e);
  });
}
