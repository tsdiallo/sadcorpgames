import { existsSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AuthConfig } from '../config.js';
import { migrate } from '../db/migrate.js';
import { createAuth } from './auth.js';
import { DevMailbox } from './mailer.js';
import { createAccountRoutes } from './routes.js';
import { saveGame } from '../games/record.js';
import { consumeTicket } from './tickets.js';

/**
 * Tests d'intégration des comptes contre un VRAI PostgreSQL (aucune base en mémoire).
 * Base : DATABASE_URL (fichier .env à la racine, ou variable d'environnement). Une base
 * temporaire jeux_test_… est créée pour la durée des tests puis supprimée.
 * Sans PostgreSQL joignable, ces tests sont ignorés (et le signalent).
 */
const envFile = new URL('../../../../.env', import.meta.url);
if (!process.env['DATABASE_URL'] && existsSync(envFile)) process.loadEnvFile(envFile);
const adminUrl = process.env['DATABASE_URL'] ?? '';
const dbAvailable = adminUrl ? await canConnect(adminUrl) : false;
if (!dbAvailable)
  console.warn('[tests comptes] PostgreSQL injoignable : tests d’intégration ignorés.');

async function canConnect(url: string): Promise<boolean> {
  const p = new Pool({ connectionString: url, connectionTimeoutMillis: 2000 });
  try {
    await p.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    await p.end();
  }
}

const PASSWORD = 'un mot de passe solide';

describe.skipIf(!dbAvailable)('comptes (PostgreSQL réel)', () => {
  const dbName = `jeux_test_${randomBytes(4).toString('hex')}`;
  let admin: Pool;
  let pool: Pool;
  let server: Server;
  let base = '';
  let mailbox: DevMailbox;
  let handler: (req: IncomingMessage, res: ServerResponse) => Promise<boolean>;
  let config: AuthConfig;

  /** Monte une instance complète (auth + routes) sur un pool donné : simule un (re)démarrage. */
  const boot = (p: Pool): void => {
    mailbox = new DevMailbox();
    const auth = createAuth({ config, pool: p, mailer: mailbox, allowedOrigins: [] });
    handler = createAccountRoutes({ auth, pool: p, mailer: mailbox, allowedOrigins: [] });
  };

  beforeAll(async () => {
    admin = new Pool({ connectionString: adminUrl });
    await admin.query(`CREATE DATABASE ${dbName}`);
    const url = new URL(adminUrl);
    url.pathname = `/${dbName}`;
    pool = new Pool({ connectionString: url.toString() });
    await migrate(pool);
    server = createServer((req, res) => {
      void handler(req, res).then((handled) => {
        if (!handled) res.writeHead(404).end();
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    config = {
      databaseUrl: url.toString(),
      secret: randomBytes(32).toString('base64url'),
      baseUrl: base,
      google: null,
      mailTransport: 'dev',
      production: false,
    };
    boot(pool);
  });

  afterAll(async () => {
    await new Promise((r) => server?.close(r));
    await pool?.end();
    // pg peut résoudre end() avant la fermeture effective des sockets.
    try {
      for (let i = 0; i < 40; i++) {
        const active = await admin.query('SELECT 1 FROM pg_stat_activity WHERE datname = $1', [dbName]);
        if (!active.rowCount) break;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      await admin.query(`DROP DATABASE IF EXISTS ${dbName}`);
    } finally {
      await admin.end();
    }
  });

  // Les limites de débit sont testées à part : on les remet à zéro entre deux tests.
  beforeEach(async () => {
    await pool.query('DELETE FROM "rateLimit"');
  });

  // --- Aides HTTP ------------------------------------------------------------------------------

  const call = (path: string, init: { method?: string; body?: unknown; cookie?: string } = {}) =>
    fetch(`${base}${path}`, {
      method: init.method ?? (init.body ? 'POST' : 'GET'),
      redirect: 'manual',
      headers: {
        origin: base,
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...(init.cookie ? { cookie: init.cookie } : {}),
      },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
    });

  const cookieOf = (res: Response): string =>
    res.headers
      .getSetCookie()
      .map((c) => c.split(';')[0] ?? '')
      .filter((c) => c.includes('session_token=') && !c.endsWith('='))
      .join('; ');

  let counter = 0;
  const signUp = async (overrides: Record<string, unknown> = {}) => {
    counter++;
    const pseudo = `Joueur${counter}${randomBytes(2).toString('hex')}`;
    const body = {
      email: `${pseudo.toLowerCase()}@exemple.test`,
      password: PASSWORD,
      name: pseudo,
      username: pseudo,
      displayUsername: pseudo,
      birthYear: 1990,
      ...overrides,
    };
    const res = await call('/api/auth/sign-up/email', { body });
    return { res, body, cookie: cookieOf(res) };
  };

  const signIn = async (email: string, password = PASSWORD) => {
    const res = await call('/api/auth/sign-in/email', { body: { email, password } });
    return { res, cookie: cookieOf(res) };
  };

  const me = async (cookie: string) => {
    const res = await call('/api/auth/get-session', { cookie });
    return (await res.json()) as {
      user: Record<string, unknown>;
      session: { token: string; id: string };
    } | null;
  };

  // --- Inscription -----------------------------------------------------------------------------

  it('inscription : pseudo, e-mail, mot de passe, année ; session ouverte ; mot de passe haché', async () => {
    const { res, body, cookie } = await signUp();
    expect(res.status).toBe(200);
    expect(cookie).toContain('jeux.session_token=');
    const session = await me(cookie);
    expect(session?.user['displayUsername']).toBe(body.displayUsername);
    expect(session?.user['name']).toBe(body.displayUsername);
    expect(session?.user['birthYear']).toBe(1990);
    expect(session?.user['statusVisibility']).toBe('friends');

    const stored = await pool.query<{ password: string }>(
      'SELECT a.password FROM account a JOIN "user" u ON u.id = a."userId" WHERE u.email = $1',
      [body.email],
    );
    expect(stored.rows[0]?.password.startsWith('$argon2id$')).toBe(true);
    const dump = JSON.stringify((await pool.query('SELECT * FROM account')).rows);
    expect(dump).not.toContain(PASSWORD);
    // Un e-mail de vérification est parti (boîte de développement).
    expect(mailbox.list(body.email)[0]?.link).toContain('/api/auth/verify-email');
  });

  it('âge déclaré sous 15 ans : refus clair, aucun compte créé', async () => {
    const year = new Date().getUTCFullYear() - 14;
    const { res, body } = await signUp({ birthYear: year });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { code: string }).code).toBe('TOO_YOUNG');
    const r = await pool.query('SELECT 1 FROM "user" WHERE email = $1', [body.email]);
    expect(r.rowCount).toBe(0);
  });

  it('année absente ou pseudo invalide : refus', async () => {
    const noYear = await signUp({ birthYear: undefined });
    expect(noYear.res.status).toBe(400);
    const badPseudo = await signUp({ username: 'a b', displayUsername: 'a b', name: 'a b' });
    expect(badPseudo.res.status).toBe(400);
  });

  it('pseudo unique, sans tenir compte de la casse', async () => {
    const first = await signUp();
    const again = await signUp({
      username: first.body.username.toUpperCase(),
      displayUsername: first.body.username.toUpperCase(),
    });
    expect(again.res.status).toBe(400);
  });

  // --- Sessions --------------------------------------------------------------------------------

  it('sessions en base : elles survivent à un redémarrage (nouvelle instance, nouveau pool)', async () => {
    const { cookie, body } = await signUp();
    const freshPool = new Pool({ connectionString: config.databaseUrl });
    try {
      boot(freshPool);
      expect((await me(cookie))?.user['email']).toBe(body.email);
    } finally {
      boot(pool);
      await freshPool.end();
    }
  });

  it('révocation d’une session : elle ne peut plus appeler d’API authentifiée', async () => {
    const { body } = await signUp();
    const a = await signIn(body.email);
    const b = await signIn(body.email);
    const listRes = await call('/api/account/sessions', { cookie: a.cookie });
    const listText = await listRes.text();
    const { sessions } = JSON.parse(listText) as {
      sessions: { id: string; current: boolean; device: string }[];
    };
    expect(sessions.length).toBeGreaterThanOrEqual(2);
    expect(sessions.filter((x) => x.current)).toHaveLength(1);
    // Ni jeton ni adresse IP dans la liste ; l'ancienne route par jeton est fermée.
    expect(listText).not.toContain(String((await me(b.cookie))?.session.token));
    expect(listText).not.toContain('127.0.0.1');
    expect((await call('/api/auth/list-sessions', { cookie: a.cookie })).status).toBe(404);
    const idB = (await me(b.cookie))?.session.id;
    const revoke = await call('/api/account/sessions/revoke', {
      body: { id: idB },
      cookie: a.cookie,
    });
    expect(revoke.status).toBe(200);
    // On ne peut pas révoquer la session d'un autre compte.
    const other = await signUp();
    const foreign = await call('/api/account/sessions/revoke', {
      body: { id: (await me(other.cookie))?.session.id },
      cookie: a.cookie,
    });
    expect(foreign.status).toBe(404);
    expect(await me(other.cookie)).not.toBeNull();
    expect(await me(b.cookie)).toBeNull();
    expect((await call('/api/account/security-events', { cookie: b.cookie })).status).toBe(401);
    expect((await call('/api/account/security-events', { cookie: a.cookie })).status).toBe(200);
  });

  it('déconnexion : la session est supprimée', async () => {
    const { cookie } = await signUp();
    expect((await call('/api/auth/sign-out', { body: {}, cookie })).status).toBe(200);
    expect(await me(cookie)).toBeNull();
  });

  // --- Lien magique, réinitialisation -------------------------------------------------------

  it('lien magique : connexion d’un compte existant ; jamais de création de compte', async () => {
    const { body } = await signUp();
    const ask = await call('/api/auth/sign-in/magic-link', {
      body: { email: body.email, callbackURL: '/' },
    });
    expect(ask.status).toBe(200);
    const link = mailbox.list(body.email).find((m) => m.link.includes('magic-link'))?.link;
    expect(link).toBeTruthy();
    const verify = await fetch(link as string, { redirect: 'manual' });
    expect((await me(cookieOf(verify)))?.user['email']).toBe(body.email);
    // Lien à usage unique.
    const again = await fetch(link as string, { redirect: 'manual' });
    expect(cookieOf(again)).toBe('');

    const stranger = 'inconnu-magique@exemple.test';
    await call('/api/auth/sign-in/magic-link', { body: { email: stranger, callbackURL: '/' } });
    const strangerLink = mailbox.list(stranger)[0]?.link;
    if (strangerLink) await fetch(strangerLink, { redirect: 'manual' });
    const created = await pool.query('SELECT 1 FROM "user" WHERE email = $1', [stranger]);
    expect(created.rowCount).toBe(0);
  });

  it('réinitialisation : lien à usage unique ; l’ancien mot de passe ne marche plus ; sessions révoquées', async () => {
    const { body, cookie } = await signUp();
    expect(
      (
        await call('/api/auth/request-password-reset', {
          body: { email: body.email, redirectTo: '/compte/nouveau-mot-de-passe' },
        })
      ).status,
    ).toBe(200);
    const link = mailbox.list(body.email).find((m) => m.link.includes('reset-password'))?.link;
    const token = /reset-password\/([^?]+)/.exec(link ?? '')?.[1];
    expect(token).toBeTruthy();
    const reset = await call('/api/auth/reset-password', {
      body: { token, newPassword: 'nouveau mot de passe' },
    });
    expect(reset.status).toBe(200);
    expect((await signIn(body.email)).res.status).toBe(401);
    expect((await signIn(body.email, 'nouveau mot de passe')).res.status).toBe(200);
    expect(await me(cookie)).toBeNull(); // ancienne session révoquée
    const reuse = await call('/api/auth/reset-password', {
      body: { token, newPassword: 'encore un autre' },
    });
    expect(reuse.status).toBe(400);
  });

  // --- Limites de débit ------------------------------------------------------------------------

  it('connexion : une rafale d’essais est limitée (429)', async () => {
    const { body } = await signUp();
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++)
      statuses.push((await signIn(body.email, 'faux mot de passe')).res.status);
    expect(statuses.slice(0, 5).every((s) => s === 401)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
  });

  it('réinitialisation : une rafale de demandes est limitée (429)', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      statuses.push(
        (
          await call('/api/auth/request-password-reset', {
            body: { email: 'quelquun@exemple.test', redirectTo: '/' },
          })
        ).status,
      );
    }
    expect(statuses.at(-1)).toBe(429);
  });

  // --- Mes données -----------------------------------------------------------------------------

  it('export JSON : profil, sessions, journal ; ni mot de passe ni jeton', async () => {
    const { cookie, body } = await signUp();
    const res = await call('/api/account/export', { cookie });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toContain('attachment');
    const text = await res.text();
    const data = JSON.parse(text) as {
      profile: { pseudo: string; email: string };
      securityEvents: { type: string }[];
      signInMethods: { method: string }[];
    };
    expect(data.profile.pseudo).toBe(body.displayUsername);
    expect(data.profile.email).toBe(body.email);
    expect(data.signInMethods.map((m) => m.method)).toEqual(['email-password']);
    expect(data.securityEvents.map((e) => e.type)).toEqual(
      expect.arrayContaining(['sign-up', 'sign-in', 'data-export']),
    );
    expect(text).not.toContain('$argon2id$');
    expect(text).not.toContain(PASSWORD);
    expect(text).not.toContain((await me(cookie))?.session.token ?? '§');
  });

  it('suppression : anonymisation ; plus de connexion ; « Joueur retiré » ; achats conservés', async () => {
    const { cookie, body } = await signUp();
    const id = String((await me(cookie))?.user['id']);
    await pool.query(
      `INSERT INTO purchases (user_id, sku, provider, amount_cents, currency, state, idempotency_key)
       VALUES ($1, 'test', 'test', 0, 'EUR', 'fulfilled', $2)`,
      [id, `test-${id}`],
    );

    const wrong = await call('/api/account/delete', { body: { confirm: 'pas le pseudo' }, cookie });
    expect(wrong.status).toBe(400);
    const ok = await call('/api/account/delete', {
      body: { confirm: body.displayUsername },
      cookie,
    });
    expect(ok.status).toBe(200);

    expect(await me(cookie)).toBeNull();
    expect((await signIn(body.email)).res.status).toBe(401);
    const magic = await call('/api/auth/sign-in/magic-link', {
      body: { email: body.email, callbackURL: '/' },
    });
    // Réponse neutre (pas d'indice sur l'existence d'un compte) ; le lien n'ouvre aucune session
    // et ne recrée aucun compte.
    expect(magic.status).toBe(200);
    const magicLink = mailbox.list(body.email).find((m) => m.link.includes('magic-link'))?.link;
    if (magicLink) expect(cookieOf(await fetch(magicLink, { redirect: 'manual' }))).toBe('');
    expect((await pool.query('SELECT 1 FROM "user" WHERE email = $1', [body.email])).rowCount).toBe(
      0,
    );

    const publicProfile = (await (await call(`/api/players/${id}`)).json()) as { pseudo: string };
    expect(publicProfile.pseudo).toBe('Joueur retiré');

    const row = (await pool.query('SELECT * FROM "user" WHERE id = $1', [id])).rows[0] as Record<
      string,
      unknown
    >;
    expect(row['accountState']).toBe('anonymized');
    expect(row['email']).not.toBe(body.email);
    expect(JSON.stringify(row)).not.toContain(body.username);
    expect((await pool.query('SELECT 1 FROM account WHERE "userId" = $1', [id])).rowCount).toBe(0);
    expect((await pool.query('SELECT 1 FROM purchases WHERE user_id = $1', [id])).rowCount).toBe(1);
    await expect(pool.query('DELETE FROM "user" WHERE id = $1', [id])).rejects.toThrow();
    // Le pseudo est de nouveau libre.
    const reuse = await signUp({ username: body.username, displayUsername: body.username });
    expect(reuse.res.status).toBe(200);
  });

  it('préférences : modifiables dans la liste fermée ; année de naissance non modifiable', async () => {
    const { cookie } = await signUp();
    const okUpdate = await call('/api/auth/update-user', {
      body: { statusVisibility: 'invisible', avatar: 'cavalier', reducedMotion: true },
      cookie,
    });
    expect(okUpdate.status).toBe(200);
    expect((await me(cookie))?.user['statusVisibility']).toBe('invisible');
    const badPref = await call('/api/auth/update-user', { body: { avatar: 'photo.png' }, cookie });
    expect(badPref.status).toBe(400);
    const badYear = await call('/api/auth/update-user', { body: { birthYear: 2015 }, cookie });
    expect(badYear.status).toBe(400);
  });

  it('origine étrangère refusée sur la suppression de compte', async () => {
    const { cookie, body } = await signUp();
    const res = await fetch(`${base}/api/account/delete`, {
      method: 'POST',
      headers: { origin: 'http://ailleurs.example', 'content-type': 'application/json', cookie },
      body: JSON.stringify({ confirm: body.displayUsername }),
    });
    expect(res.status).toBe(403);
  });

  // --- G2 : tickets WebSocket et parties enregistrées -----------------------------------------

  const ticketFor = async (cookie: string) => {
    const res = await call('/api/account/ws-ticket', { body: {}, cookie });
    return { res, ticket: res.ok ? ((await res.json()) as { ticket: string }).ticket : '' };
  };

  it('ticket WebSocket : délivré à une session, usage unique, expiré refusé, absent sans compte', async () => {
    expect((await call('/api/account/ws-ticket', { body: {} })).status).toBe(401);
    const { cookie, body } = await signUp();
    const { res, ticket } = await ticketFor(cookie);
    expect(res.status).toBe(200);
    // Seule l'empreinte est en base, jamais le ticket lui-même.
    const stored = await pool.query('SELECT token_hash FROM ws_tickets');
    expect(JSON.stringify(stored.rows)).not.toContain(ticket);

    expect(await consumeTicket(pool, ticket)).toEqual({
      userId: expect.any(String),
      pseudo: body.displayUsername,
      avatar: 'pion', // avatar par défaut, montré aux autres joueurs d'une salle
    });
    expect(await consumeTicket(pool, ticket)).toBeNull(); // déjà utilisé
    expect(await consumeTicket(pool, 'ticket-inconnu-ticket-inconnu')).toBeNull();
    expect(await consumeTicket(pool, '')).toBeNull();

    const late = await ticketFor(cookie);
    await pool.query(`UPDATE ws_tickets SET expires_at = now() - interval '1 second'
                       WHERE consumed_at IS NULL`);
    expect(await consumeTicket(pool, late.ticket)).toBeNull(); // expiré
  });

  it('ticket : origine étrangère refusée ; compte anonymisé refusé', async () => {
    const { cookie, body } = await signUp();
    const foreign = await fetch(`${base}/api/account/ws-ticket`, {
      method: 'POST',
      headers: { origin: 'http://ailleurs.example', 'content-type': 'application/json', cookie },
      body: '{}',
    });
    expect(foreign.status).toBe(403);
    const { ticket } = await ticketFor(cookie);
    await call('/api/account/delete', { body: { confirm: body.displayUsername }, cookie });
    expect(await consumeTicket(pool, ticket)).toBeNull();
  });

  it('partie enregistrée : games et game_players ; un compte ayant joué ne peut être supprimé physiquement', async () => {
    const { cookie } = await signUp();
    const userId = String((await me(cookie))?.user['id']);
    const id = crypto.randomUUID();
    await saveGame(pool, {
      id,
      kind: 'chess',
      roomCode: 'ABCDEF',
      status: 'checkmate',
      winner: 'w',
      ranking: [],
      plies: 4,
      startedAt: new Date(Date.now() - 60_000),
      endedAt: new Date(),
      players: [
        { seat: 'w', kind: 'human', userId },
        { seat: 'b', kind: 'guest', userId: null },
      ],
    });
    const rows = await pool.query(
      'SELECT seat, kind, user_id FROM game_players WHERE game_id = $1 ORDER BY seat',
      [id],
    );
    expect(rows.rows).toEqual([
      { seat: 'b', kind: 'guest', user_id: null },
      { seat: 'w', kind: 'human', user_id: userId },
    ]);
    const game = await pool.query('SELECT status, result FROM games WHERE id = $1', [id]);
    expect(game.rows[0]).toEqual({
      status: 'checkmate',
      result: { winner: 'w', ranking: [], plies: 4 },
    });
    await expect(pool.query('DELETE FROM "user" WHERE id = $1', [userId])).rejects.toThrow();
  });
});
