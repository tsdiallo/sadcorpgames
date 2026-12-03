import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fenColorAt, liveSender, liveStatusText } from './live-presence';
import type { OnlineSession } from './session';

const START = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1';

describe('fenColorAt', () => {
  it('lit la couleur de la pièce d’une case', () => {
    expect(fenColorAt(START, 'e1')).toBe('w');
    expect(fenColorAt(START, 'e4')).toBe('w');
    expect(fenColorAt(START, 'e2')).toBeNull();
    expect(fenColorAt(START, 'd8')).toBe('b');
    expect(fenColorAt(START, 'a5')).toBeNull();
  });
});

describe('liveStatusText', () => {
  const names = new Map([
    ['w', 'Camille'],
    ['b', 'Sami'],
  ] as const);
  const info = (votes: ('w' | 'b')[], allowed = true) => ({
    allowed,
    active: allowed && votes.length === 2,
    votes,
  });
  it('dit pourquoi elle est indisponible', () => {
    expect(liveStatusText(info([]), 'w', names, true)).toMatch(/économie de données/);
    expect(liveStatusText(info([], false), 'w', names, false)).toMatch(/pendule rapide/);
  });
  it('donne l’état de l’accord', () => {
    expect(liveStatusText(info([]), 'w', names, false)).toMatch(/Coupée/);
    expect(liveStatusText(info(['w']), 'w', names, false)).toBe('En attente de l’accord de Sami.');
    expect(liveStatusText(info(['b']), 'w', names, false)).toMatch(/si tu l’acceptes/);
    expect(liveStatusText(info(['w', 'b']), 'w', names, false)).toMatch(/Active/);
  });
});

describe('liveSender', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const fakeSession = (active: boolean) => {
    const sent: unknown[] = [];
    const session = {
      room: { livePresence: { allowed: true, active, votes: [] } },
      send: (m: unknown) => sent.push(m),
    } as unknown as OnlineSession;
    return { session, sent };
  };

  it('n’envoie rien sans présence active', () => {
    const { session, sent } = fakeSession(false);
    liveSender(session).send('look', 'e2');
    vi.advanceTimersByTime(1000);
    expect(sent).toHaveLength(0);
  });

  it('au plus un signal par intervalle ; le dernier demandé part à la fin', () => {
    const { session, sent } = fakeSession(true);
    const out = liveSender(session, 250);
    out.send('look', 'e2');
    out.send('look', 'd2');
    out.send('look', 'c2');
    expect(sent).toEqual([{ type: 'live_signal', kind: 'look', square: 'e2' }]);
    vi.advanceTimersByTime(250);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual({ type: 'live_signal', kind: 'look', square: 'c2' });
    // Même signal qu'avant : rien de neuf, rien d'envoyé.
    vi.advanceTimersByTime(300);
    out.send('look', 'c2');
    vi.advanceTimersByTime(300);
    expect(sent).toHaveLength(2);
  });
});
