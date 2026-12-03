import type { LudoEvent } from '@jeux/ludo-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { describeEvent } from './describe';
import { LOG_MAX, appendEvents, loadLog, saveLog } from './move-log';

const events: LudoEvent[] = [
  { seq: 1, type: 'game-start', colors: ['red', 'green'] },
  { seq: 2, type: 'turn', color: 'red' },
  { seq: 3, type: 'roll', color: 'red', value: 3 },
  { seq: 4, type: 'skip', color: 'red', value: 3 },
  { seq: 5, type: 'turn', color: 'green' },
  { seq: 6, type: 'roll', color: 'green', value: 6 },
  { seq: 7, type: 'enter', color: 'green', token: 0, to: { track: 13 } },
];

describe('journal des coups', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('note tous les joueurs, IA comprise, sans les changements de tour', () => {
    const log = appendEvents([], events, describeEvent);
    expect(log.map((e) => e.seq)).toEqual([1, 3, 4, 6, 7]);
    expect(log.at(-1)?.text).toBe('Vert sort un pion de l’écurie.');
  });

  it('un état reçu à nouveau n’ajoute rien deux fois', () => {
    const once = appendEvents([], events, describeEvent);
    expect(appendEvents(once, events, describeEvent)).toEqual(once);
  });

  it('survit à un rechargement, pour la même partie seulement', () => {
    const log = appendEvents([], events, describeEvent);
    saveLog(true, 'partie-1', log);
    expect(loadLog(true, 'partie-1')).toEqual(log);
    expect(loadLog(true, 'partie-2')).toEqual([]);
    expect(loadLog(false, 'partie-1')).toEqual([]);
  });

  it('garde au plus LOG_MAX entrées, les plus récentes', () => {
    const many: LudoEvent[] = Array.from({ length: LOG_MAX + 10 }, (_, i) => ({
      seq: i + 1,
      type: 'roll',
      color: 'red',
      value: 2,
    }));
    const log = appendEvents([], many, describeEvent);
    expect(log).toHaveLength(LOG_MAX);
    expect(log[0]?.seq).toBe(11);
  });
});

describe('message de prise', () => {
  it('« Vert a pris un pion Rouge. »', () => {
    expect(
      describeEvent({
        seq: 9,
        type: 'capture',
        color: 'green',
        token: 0,
        at: 20,
        captured: [{ color: 'red', token: 2 }],
      }),
    ).toBe('Vert a pris un pion Rouge.');
  });
});
