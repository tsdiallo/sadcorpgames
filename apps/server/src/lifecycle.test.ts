import { describe, expect, it, vi } from 'vitest';
import { createReadinessProbe, drainServer } from './lifecycle.js';

describe('disponibilité PostgreSQL', () => {
  it('réessaie après une erreur', async () => {
    const query = vi.fn().mockRejectedValueOnce(new Error('hors ligne')).mockResolvedValue({});
    const probe = createReadinessProbe(query);
    expect(await probe()).toBe(false);
    expect(await probe()).toBe(true);
  });

  it('borne la réponse et mutualise les sondes même après expiration', async () => {
    vi.useFakeTimers();
    try {
      let release!: () => void;
      const slow = new Promise<void>((resolve) => {
        release = resolve;
      });
      const query = vi.fn(() => slow);
      const probe = createReadinessProbe(query);
      const first = probe();
      await vi.advanceTimersByTimeAsync(2000);
      expect(await first).toBe(false);
      const second = probe();
      release();
      expect(await second).toBe(true);
      expect(query).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('arrêt ordonné', () => {
  it('attend les requêtes puis les deux écritures, même en cas d’erreur', async () => {
    const events: string[] = [];
    const network = Promise.resolve().then(() => {
      events.push('http');
    });
    const game = {
      async flush() {
        events.push('partie');
        throw new Error('écriture impossible');
      },
    };
    const waiting = {
      async flush() {
        await new Promise((resolve) => setImmediate(resolve));
        events.push('salle');
      },
    };
    const stop = drainServer([network], [game, waiting], async () => {
      events.push('base fermée');
    });
    await expect(stop).rejects.toThrow('écriture impossible');
    expect(events).toEqual(['http', 'partie', 'salle', 'base fermée']);
  });
});
