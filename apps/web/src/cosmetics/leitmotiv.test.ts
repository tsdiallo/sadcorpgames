import { describe, expect, it } from 'vitest';
import type { Leitmotiv, Slot } from '@jeux/cosmetics';
import { GameEventBus, type GameEvent } from '../game/game-events';
import {
  attachLeitmotiv,
  midiToFreq,
  MOTIF_MAX_S,
  motifNotes,
  pickLeitmotiv,
  type MotifVariant,
} from './leitmotiv';

const m: Leitmotiv = { notes: [60, 64, 67], wave: 'sine' };

describe('leitmotiv : variantes', () => {
  it('les trois variantes jouent le motif, dans l’ordre, et durent moins de 1,5 s', () => {
    for (const v of ['capture', 'rank-up', 'win'] as MotifVariant[]) {
      const notes = motifNotes(m, v);
      expect(notes.slice(0, 3).map((n) => n.freq)).toEqual([60, 64, 67].map(midiToFreq));
      const end = Math.max(...notes.map((n) => n.at + n.dur));
      expect(end).toBeLessThan(MOTIF_MAX_S);
    }
  });

  it('montée de rang : la dernière note revient une octave plus haut ; victoire : tenue avec sa quinte', () => {
    expect(motifNotes(m, 'rank-up').at(-1)?.freq).toBeCloseTo(midiToFreq(79));
    const win = motifNotes(m, 'win');
    expect(win.at(-1)?.freq).toBeCloseTo(midiToFreq(74));
    expect(win.at(-1)?.dur).toBeGreaterThan(motifNotes(m, 'capture')[2]?.dur ?? 1);
  });
});

describe('leitmotiv : quel objet chante', () => {
  const equip =
    (items: Partial<Record<Slot, Leitmotiv>>) =>
    (slot: Slot): { leitmotiv?: Leitmotiv } | null =>
      items[slot] ? { leitmotiv: items[slot] } : null;
  const aura: Leitmotiv = { notes: [62, 66, 69], wave: 'sine' };
  const tokens: Leitmotiv = { notes: [76, 79, 84], wave: 'sine' };
  const finisher: Leitmotiv = { notes: [64, 68, 71], wave: 'triangle' };

  it('prise : l’aura d’abord ; victoire : le finisher d’abord', () => {
    const e = equip({ aura, finisher, 'ludo-tokens': tokens });
    expect(pickLeitmotiv('capture', 'ludo', e)).toBe(aura);
    expect(pickLeitmotiv('win', 'ludo', e)).toBe(finisher);
    expect(pickLeitmotiv('rank-up', 'ludo', e)).toBe(tokens);
  });

  it('un objet d’un autre jeu ne chante pas ; aucun Légendaire : rien', () => {
    expect(pickLeitmotiv('capture', 'chess', equip({ 'ludo-tokens': tokens }))).toBeNull();
    expect(pickLeitmotiv('win', 'chess', equip({}))).toBeNull();
  });
});

describe('leitmotiv : branché sur la partie', () => {
  const aura: Leitmotiv = { notes: [62, 66, 69], wave: 'sine' };
  const set: Leitmotiv = { notes: [50, 53, 57], wave: 'triangle' };
  const run = async (events: GameEvent[]) => {
    const bus = new GameEventBus();
    const played: { first: number; wave: string; n: number }[] = [];
    attachLeitmotiv(bus, {
      equipped: (slot) =>
        slot === 'aura' ? { leitmotiv: aura } : slot === 'chess-set' ? { leitmotiv: set } : null,
      play: (notes, wave) => played.push({ first: notes[0]?.freq ?? 0, wave, n: notes.length }),
    });
    bus.emit(events);
    await Promise.resolve();
    return played;
  };
  const chess = (types: string[], mine: boolean): GameEvent[] =>
    types.map(
      (type) => ({ game: 'chess', type, seq: 3, mine, color: 'w', square: 'e5' }) as GameEvent,
    );

  it('ma prise joue le motif de mon aura ; mon mat, la victoire', async () => {
    expect(await run(chess(['move', 'capture'], true))).toEqual([
      { first: midiToFreq(62), wave: 'sine', n: 3 },
    ]);
    expect((await run(chess(['move', 'capture', 'mate'], true)))[0]?.n).toBe(4);
  });

  it('la prise d’un adversaire ne joue rien chez moi', async () => {
    expect(await run(chess(['move', 'capture'], false))).toEqual([]);
  });
});
