import { afterEach, describe, expect, it } from 'vitest';
import { TIMINGS } from '@jeux/protocol';
import { createIdentityStore, type IdentityStore } from './identity';

/** Stockage en mémoire (sessionStorage d'un onglet, ou localStorage partagé). */
class MemoryStorage {
  readonly data = new Map<string, string>();
  getItem(k: string): string | null {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.data.set(k, v);
  }
  removeItem(k: string): void {
    this.data.delete(k);
  }
  copy(): MemoryStorage {
    const c = new MemoryStorage();
    for (const [k, v] of this.data) c.data.set(k, v);
    return c;
  }
}

/** Un navigateur : un localStorage et un canal partagés par tous ses onglets. */
function browser() {
  const local = new MemoryStorage();
  let clock = 1_000_000;
  const tabs: IdentityStore[] = [];
  const openTab = (session = new MemoryStorage()) => {
    const hides: (() => void)[] = [];
    const store = createIdentityStore({
      session,
      local,
      channel: () => new BroadcastChannel(`test-seat-${channelId}`),
      onPageHide: (fn) => hides.push(fn),
      now: () => clock,
    });
    tabs.push(store);
    return {
      store,
      session,
      /** Fermeture ou rechargement : pagehide puis l'onglet disparaît. */
      close() {
        for (const fn of hides) fn();
        store.dispose();
      },
    };
  };
  const channelId = Math.random().toString(36).slice(2);
  return {
    local,
    openTab,
    advance: (ms: number) => (clock += ms),
    dispose: () => tabs.forEach((t) => t.dispose()),
  };
}

let current: ReturnType<typeof browser> | null = null;
afterEach(() => {
  current?.dispose();
  current = null;
});

describe('identité de siège : deux onglets du même navigateur', () => {
  it('un deuxième onglet ouvert sur la même salle n’hérite pas du siège du premier', async () => {
    const b = (current = browser());
    const tab1 = b.openTab();
    tab1.store.save('ABC123', 'joueur-1');
    // Partie en cours : l'onglet 1 reçoit des room_state, son jeton est réenregistré.
    tab1.store.save('ABC123', 'joueur-1');
    const tab2 = b.openTab();
    expect(await tab2.store.load('ABC123')).toBeNull(); // nouveau siège, pas d'erreur
    expect(b.local.data.size).toBe(0); // aucune copie partagée tant que l'onglet 1 vit
  });

  it('rechargement : l’onglet retrouve son siège, et la copie partagée est consommée', async () => {
    const b = (current = browser());
    const session = new MemoryStorage();
    const tab1 = b.openTab(session);
    tab1.store.save('ABC123', 'joueur-1');
    tab1.close(); // rechargement
    const reloaded = b.openTab(session);
    expect(await reloaded.store.load('ABC123')).toEqual({ playerId: 'joueur-1', elsewhere: false });
    // Un autre onglet ouvert ensuite ne récupère pas la copie.
    expect(await b.openTab().store.load('ABC123')).toBeNull();
  });

  it('navigateur mobile qui a vidé sessionStorage : copie valable 90 s, une seule fois', async () => {
    const b = (current = browser());
    const tab1 = b.openTab();
    tab1.store.save('ABC123', 'joueur-1');
    tab1.close();
    b.advance(TIMINGS.identityFallback - 1000);
    expect((await b.openTab().store.load('ABC123'))?.playerId).toBe('joueur-1');
    expect(await b.openTab().store.load('ABC123')).toBeNull();
  });

  it('copie partagée périmée après 90 s', async () => {
    const b = (current = browser());
    const tab1 = b.openTab();
    tab1.store.save('ABC123', 'joueur-1');
    tab1.close();
    b.advance(TIMINGS.identityFallback + 1000);
    expect(await b.openTab().store.load('ABC123')).toBeNull();
  });

  it('onglet dupliqué (sessionStorage copié) : la place est signalée ouverte ailleurs', async () => {
    const b = (current = browser());
    const tab1 = b.openTab();
    tab1.store.save('ABC123', 'joueur-1');
    const duplicate = b.openTab(tab1.session.copy());
    expect(await duplicate.store.load('ABC123')).toEqual({ playerId: 'joueur-1', elsewhere: true });
  });

  it('après une reprise ailleurs, l’ancien onglet ne revendique plus le siège', async () => {
    const b = (current = browser());
    const tab1 = b.openTab();
    tab1.store.save('ABC123', 'joueur-1');
    const duplicate = b.openTab(tab1.session.copy());
    tab1.store.release('ABC123'); // reçu « moved-elsewhere »
    expect(await duplicate.store.load('ABC123')).toEqual({
      playerId: 'joueur-1',
      elsewhere: false,
    });
  });

  it('départ volontaire : plus de jeton', async () => {
    const b = (current = browser());
    const session = new MemoryStorage();
    const tab1 = b.openTab(session);
    tab1.store.save('ABC123', 'joueur-1');
    tab1.store.clear('ABC123');
    tab1.close();
    expect(await b.openTab(session).store.load('ABC123')).toBeNull();
  });
});
