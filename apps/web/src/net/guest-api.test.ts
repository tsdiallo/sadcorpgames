import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Un invité ne doit envoyer aucune requête aux API réservées aux comptes. */
describe('invité : pas d’appel aux API des comptes', () => {
  const calls: string[] = [];
  beforeEach(() => {
    calls.length = 0;
    vi.resetModules();
    vi.stubGlobal('location', { protocol: 'http:', host: 'localhost:5173' });
    vi.stubGlobal('fetch', (url: string) => {
      calls.push(url);
      // get-session répond « personne » ; tout le reste refuserait un invité.
      const body = url.includes('/api/auth/get-session') ? 'null' : '{"error":"unauthorized"}';
      const status = url.includes('/api/auth/get-session') ? 200 : 401;
      return Promise.resolve(new Response(body, { status }));
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('adresse du WebSocket : invité sans demande de ticket', async () => {
    const { ticketedServerUrl } = await import('./client');
    expect(await ticketedServerUrl()).toBe('ws://localhost:5173/ws?v=2');
    expect(calls.some((u) => u.includes('ws-ticket'))).toBe(false);
  });

  it('connexions répétées : une seule vérification de session (gardée 10 s)', async () => {
    const { ticketedServerUrl } = await import('./client');
    await ticketedServerUrl();
    await ticketedServerUrl();
    expect(calls.filter((u) => u.includes('get-session'))).toHaveLength(1);
  });

  it('compte connecté : le ticket est demandé', async () => {
    vi.stubGlobal('fetch', (url: string) => {
      calls.push(url);
      if (url.includes('get-session'))
        return Promise.resolve(new Response('{"user":{"id":"u1"}}', { status: 200 }));
      return Promise.resolve(new Response('{"ticket":"t-1"}', { status: 200 }));
    });
    const { ticketedServerUrl } = await import('./client');
    expect(await ticketedServerUrl()).toBe('ws://localhost:5173/ws?v=2&ticket=t-1');
  });

  it('serveur en redémarrage : un compte connecté reste un compte (pas de repli en invité)', async () => {
    let down = false;
    vi.stubGlobal('fetch', (url: string) => {
      calls.push(url);
      if (down) return Promise.resolve(new Response('Bad Gateway', { status: 502 }));
      if (url.includes('get-session'))
        return Promise.resolve(new Response('{"user":{"id":"u1"}}', { status: 200 }));
      return Promise.resolve(new Response('{"ticket":"t-1"}', { status: 200 }));
    });
    const { isSignedIn } = await import('../account/api');
    const t0 = 1_000_000;
    expect(await isSignedIn(t0)).toBe(true);
    down = true;
    expect(await isSignedIn(t0 + 11_000)).toBe(true); // dernier état connu
    down = false;
    // L'échec n'a pas été mémorisé : la vérification suivante interroge de nouveau le serveur.
    const before = calls.filter((u) => u.includes('get-session')).length;
    expect(await isSignedIn(t0 + 12_000)).toBe(true);
    expect(calls.filter((u) => u.includes('get-session')).length).toBe(before + 1);
  });
});
