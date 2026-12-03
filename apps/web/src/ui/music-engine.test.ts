import { describe, expect, it } from 'vitest';
import { MUSIC_MOODS } from '../persist/audio-settings';
import { MOODS, arpBar, arpPool, makeRng, midiToHz } from './music-engine';

describe('musique générative', () => {
  it('fréquences de référence', () => {
    expect(midiToHz(69)).toBeCloseTo(440, 6);
    expect(midiToHz(57)).toBeCloseTo(220, 6);
  });

  it('chaque ambiance a une grille complète et un tempo calme', () => {
    for (const mood of MUSIC_MOODS) {
      const plan = MOODS[mood];
      expect(plan.chords.length).toBeGreaterThanOrEqual(2);
      expect(plan.bpm).toBeGreaterThanOrEqual(50);
      expect(plan.bpm).toBeLessThanOrEqual(100);
    }
  });

  it('l’arpège ne joue que des notes de l’accord ou de couleur, jamais deux fois la même', () => {
    for (const mood of MUSIC_MOODS) {
      const plan = MOODS[mood];
      const rng = makeRng(7);
      let previous: number | null = null;
      for (let bar = 0; bar < 64; bar++) {
        const chord = bar % plan.chords.length;
        const pool = arpPool(plan, chord);
        for (const note of arpBar(plan, chord, rng, previous)) {
          if (note === null) continue;
          expect(pool).toContain(note);
          expect(note).not.toBe(previous);
          previous = note;
        }
      }
    }
  });

  it('jamais identique : deux graines donnent deux mélodies différentes', () => {
    const plan = MOODS.calme;
    const play = (seed: number) => {
      const rng = makeRng(seed);
      return Array.from({ length: 16 }, (_, bar) => arpBar(plan, bar % 4, rng)).flat();
    };
    expect(play(1)).toEqual(play(1));
    expect(play(1)).not.toEqual(play(2));
  });

  it('densité sobre : environ un tiers à la moitié des croches jouées', () => {
    const plan = MOODS.concentration;
    const rng = makeRng(3);
    const notes = Array.from({ length: 200 }, () => arpBar(plan, 0, rng)).flat();
    const share = notes.filter((n) => n !== null).length / notes.length;
    expect(share).toBeGreaterThan(0.3);
    expect(share).toBeLessThan(0.7);
  });
});
