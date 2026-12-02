import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import type { ServerMessage } from '@jeux/protocol';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createAuth } from '../accounts/auth.js';
import type { AccountHooks } from '../accounts/hooks.js';
import { DevMailbox } from '../accounts/mailer.js';
import { createAccountRoutes } from '../accounts/routes.js';
import { createTestDb, databaseAvailable, insertUser } from '../testing/db.js';
import { PresenceHub, canSee } from './presence.js';
import { createFriendsRoutes } from './routes.js';
import { FRIEND_LIMITS, FriendError, FriendsService } from './service.js';

/** Amis (phase 3, G3) : règles, blocages, confidentialité du statut, présence en temps réel. */
const dbAvailable = await databaseAvailable();
if (!dbAvailable) console.warn('[tests amis] PostgreSQL injoignable : tests ignorés.');

describe('confidentialité du statut (règle pure)', () => {
  it('tout le monde / amis seulement / invisible ; un blocage cache toujours', () => {
    expect(canSee('everyone', false, false)).toBe(true);
    expect(canSee('friends', false, false)).toBe(false);
    expect(canSee('friends', true, false)).toBe(true);
    expect(canSee('invisible', true, false)).toBe(false);
    expect(canSee('everyone', true, true)).toBe(false);
  });
});

describe.skipIf(!dbAvailable)('amis (PostgreSQL réel)', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>;
  let pool: Pool;
  let service: FriendsService;
  let inGame = new Map<string, 'chess' | 'ludo'>();
  let hub: PresenceHub;

  beforeAll(async () => {
    db = await createTestDb();
    pool = db.pool;
    service = new FriendsService(pool);
  });
  afterAll(async () => db?.drop());
  beforeEach(() => {
    inGame = new Map();
    hub = new PresenceHub(pool, service, (id) => inGame.get(id) ?? null);
  });

  const code = async (p: Promise<unknown>): Promise<string> => {
    try {
      await p;
      return 'ok';
    } catch (err) {
      if (err instanceof FriendError) return err.code;
      throw err;
    }
  };
  const users = async <N extends string[]>(...names: N) =>
    (await Promise.all(
      names.map((n) => insertUser(pool, `${n}${randomBytes(2).toString('hex')}`)),
    )) as { [K in keyof N]: string };

  it('demande, acceptation, retrait : cas nominaux', async () => {
    const [a, b] = await users('Ana', 'Ben');
    expect(await service.request(a, b)).toBe('requested');
    expect(await service.relation(a, b)).toBe('outgoing');
    expect(await service.relation(b, a)).toBe('incoming');
    expect((await service.lists(b)).incoming.map((x) => x.id)).toEqual([a]);
    await service.accept(b, a);
    expect(await service.relation(a, b)).toBe('friend');
    expect(await service.friendIds(a)).toEqual([b]);
    await service.remove(a, b);
    expect(await service.relation(a, b)).toBe('none');
  });

  it('demande croisée : demander à quelqu’un qui m’a déjà demandé accepte l’amitié', async () => {
    const [a, b] = await users('Cy', 'Do');
    await service.request(a, b);
    expect(await service.request(b, a)).toBe('accepted');
    expect(await service.relation(a, b)).toBe('friend');
  });

  it('refus : la demande disparaît ; pas de nouvelle demande pendant 7 jours', async () => {
    const [a, b] = await users('Eve', 'Fil');
    await service.request(a, b);
    await service.decline(b, a);
    expect(await service.relation(a, b)).toBe('none');
    expect(await code(service.request(a, b))).toBe('recently-refused');
    // Au-delà du délai, c'est de nouveau possible (et le délai « même joueur » est passé aussi).
    await pool.query(
      `UPDATE friend_refusals SET refused_at = now() - interval '8 days' WHERE sender_id = $1`,
      [a],
    );
    await pool.query(
      `UPDATE friend_request_log SET created_at = now() - interval '2 days' WHERE sender_id = $1`,
      [a],
    );
    expect(await service.request(a, b)).toBe('requested');
  });

  it('annulation, puis délai de 24 h avant de redemander le même joueur', async () => {
    const [a, b] = await users('Gus', 'Hal');
    await service.request(a, b);
    await service.cancel(a, b);
    expect(await service.relation(a, b)).toBe('none');
    expect(await code(service.request(a, b))).toBe('too-soon');
  });

  it('limites : doublon, soi-même, inconnu, plafond horaire', async () => {
    const [a, b] = await users('Ida', 'Jo');
    await service.request(a, b);
    expect(await code(service.request(a, b))).toBe('already-pending');
    expect(await code(service.request(a, a))).toBe('self');
    expect(await code(service.request(a, 'inconnu'))).toBe('not-found');
    const many = await Promise.all(
      Array.from({ length: FRIEND_LIMITS.requestsPerHour }, (_, i) =>
        insertUser(pool, `Lot${i}x${randomBytes(2).toString('hex')}`),
      ),
    );
    const results = [];
    for (const t of many) results.push(await code(service.request(a, t)));
    // 1 demande déjà envoyée + 19 acceptées = 20 dans l'heure ; la suivante est refusée.
    expect(results.filter((r) => r === 'ok')).toHaveLength(FRIEND_LIMITS.requestsPerHour - 1);
    expect(results.at(-1)).toBe('rate-limited');
  });

  it('blocage dans les deux sens : amitié coupée, plus de demande ni de statut, invisible en recherche', async () => {
    const [a, b] = await users('Kim', 'Lou');
    await service.request(a, b);
    await service.accept(b, a);
    await service.block(a, b);
    expect(await service.relation(a, b)).toBe('blocked-by-me');
    expect(await service.relation(b, a)).toBe('blocked-me');
    expect(await service.friendIds(a)).toEqual([]);
    expect(await code(service.request(a, b))).toBe('blocked');
    expect(await code(service.request(b, a))).toBe('blocked');
    // Le statut est caché, même avec une visibilité « tout le monde ».
    await pool.query(`UPDATE "user" SET "statusVisibility" = 'everyone' WHERE id = ANY($1)`, [
      [a, b],
    ]);
    hub.add(a, { send: () => {} });
    hub.add(b, { send: () => {} });
    expect(await hub.visibleTo(b, a)).toEqual({ status: 'offline' });
    expect(await hub.visibleTo(a, b)).toEqual({ status: 'offline' });
    // B ne trouve plus A en recherche (A l'a bloqué).
    const pseudoA = (await pool.query('SELECT username FROM "user" WHERE id = $1', [a])).rows[0]
      .username;
    expect((await service.search(b, pseudoA)).map((r) => r.id)).not.toContain(a);
    await service.unblock(a, b);
    expect(await service.relation(a, b)).toBe('none');
  });

  it('recherche : 3 caractères minimum, début de pseudo, insensible à la casse, jamais par e-mail', async () => {
    const [me] = await users('Moi');
    const tag = randomBytes(2).toString('hex');
    const target = await insertUser(pool, `Zelda${tag}`);
    expect(await code(service.search(me, 'ze'))).toBe('query-too-short');
    expect((await service.search(me, `ZELDA${tag}`)).map((r) => r.id)).toEqual([target]);
    expect((await service.search(me, 'zel')).map((r) => r.id)).toContain(target);
    const email = (await pool.query('SELECT email FROM "user" WHERE id = $1', [target])).rows[0]
      .email;
    expect(await service.search(me, email)).toEqual([]);
    expect(await service.search(me, '%%%')).toEqual([]); // caractères spéciaux neutralisés
  });

  it('statut : en ligne, en partie (jeu seulement), hors ligne ; invisible = hors ligne même en partie', async () => {
    const [a, b] = await users('Nia', 'Oto');
    await service.request(a, b);
    await service.accept(b, a);
    expect(await hub.visibleTo(b, a)).toEqual({ status: 'offline' });
    hub.add(a, { send: () => {} });
    expect(await hub.visibleTo(b, a)).toEqual({ status: 'online' });
    inGame.set(a, 'ludo');
    expect(await hub.visibleTo(b, a)).toEqual({ status: 'in-game', game: 'ludo' });
    await pool.query(`UPDATE "user" SET "statusVisibility" = 'invisible' WHERE id = $1`, [a]);
    expect(await hub.visibleTo(b, a)).toEqual({ status: 'offline' });
    // « Amis seulement » : un non-ami ne voit rien ; « tout le monde » : il voit.
    const [c] = await users('Pia');
    await pool.query(`UPDATE "user" SET "statusVisibility" = 'friends' WHERE id = $1`, [a]);
    expect(await hub.visibleTo(c, a)).toEqual({ status: 'offline' });
    await pool.query(`UPDATE "user" SET "statusVisibility" = 'everyone' WHERE id = $1`, [a]);
    expect(await hub.visibleTo(c, a)).toEqual({ status: 'in-game', game: 'ludo' });
  });

  it('diffusion en temps réel aux amis connectés, selon la confidentialité', async () => {
    const [a, b] = await users('Quy', 'Rex');
    await service.request(a, b);
    await service.accept(b, a);
    const got: ServerMessage[] = [];
    hub.add(b, { send: (m) => got.push(m) });
    const settle = () => new Promise((r) => setTimeout(r, 80));
    hub.add(a, { send: () => {} });
    await settle();
    expect(got.at(-1)).toEqual({ type: 'presence', userId: a, status: 'online' });
    inGame.set(a, 'chess');
    hub.changed([a]);
    await settle();
    expect(got.at(-1)).toEqual({ type: 'presence', userId: a, status: 'in-game', game: 'chess' });
    const before = got.length;
    hub.changed([a]); // rien de neuf : rien n'est renvoyé
    await settle();
    expect(got.length).toBe(before);
    await pool.query(`UPDATE "user" SET "statusVisibility" = 'invisible' WHERE id = $1`, [a]);
    hub.changed([a]);
    await settle();
    expect(got.at(-1)).toEqual({ type: 'presence', userId: a, status: 'offline' });
  });

  // --- HTTP ---------------------------------------------------------------------------------

  describe('routes HTTP', () => {
    let server: Server;
    let base = '';
    const hooks: AccountHooks = {};
    const cookies: string[] = [];

    beforeAll(async () => {
      server = createServer((req, res) => {
        void handler(req, res).then((ok) => {
          if (!ok) res.writeHead(404).end();
        });
      });
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const config = {
        databaseUrl: db.url,
        secret: randomBytes(32).toString('base64url'),
        baseUrl: base,
        google: null,
        mailTransport: 'dev' as const,
        production: false,
      };
      const mailer = new DevMailbox();
      const auth = createAuth({ config, pool, mailer, allowedOrigins: [], hooks });
      handler = createAccountRoutes({ auth, pool, mailer, allowedOrigins: [], hooks });
      hooks.friends = createFriendsRoutes({ service, presence: hub });
      for (const pseudo of ['Http1', 'Http2']) {
        const tag = randomBytes(2).toString('hex');
        const res = await fetch(`${base}/api/auth/sign-up/email`, {
          method: 'POST',
          headers: { origin: base, 'content-type': 'application/json' },
          body: JSON.stringify({
            email: `${pseudo}${tag}@exemple.test`.toLowerCase(),
            password: 'un mot de passe solide',
            name: `${pseudo}${tag}`,
            username: `${pseudo}${tag}`,
            displayUsername: `${pseudo}${tag}`,
            birthYear: 1990,
          }),
        });
        cookies.push(
          res.headers
            .getSetCookie()
            .map((c) => c.split(';')[0])
            .join('; '),
        );
      }
    });
    afterAll(async () => new Promise((r) => server?.close(r)));
    let handler: ReturnType<typeof createAccountRoutes>;

    const call = (path: string, cookie: string, body?: unknown) =>
      fetch(`${base}${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { origin: base, cookie, ...(body ? { 'content-type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });

    it('connexion requise ; recherche refusée sous 3 caractères ; rafale de recherches rejetée', async () => {
      expect((await call('/api/friends', '')).status).toBe(401);
      const me = cookies[0] as string;
      expect((await call('/api/friends/search?q=ab', me)).status).toBe(400);
      const statuses: number[] = [];
      for (let i = 0; i < 8; i++)
        statuses.push((await call('/api/friends/search?q=http', me)).status);
      expect(statuses.slice(0, 4).every((s) => s === 200)).toBe(true);
      expect(statuses.at(-1)).toBe(429);
    });

    it('demande puis acceptation par HTTP ; listes à jour', async () => {
      const [c1, c2] = cookies as [string, string];
      const me2 = (await (await call('/api/auth/get-session', c2)).json()) as {
        user: { id: string };
      };
      const me1 = (await (await call('/api/auth/get-session', c1)).json()) as {
        user: { id: string };
      };
      expect((await call('/api/friends/request', c1, { userId: me2.user.id })).status).toBe(200);
      const lists2 = (await (await call('/api/friends', c2)).json()) as {
        incoming: { id: string }[];
      };
      expect(lists2.incoming.map((x) => x.id)).toEqual([me1.user.id]);
      expect((await call('/api/friends/accept', c2, { userId: me1.user.id })).status).toBe(200);
      const lists1 = (await (await call('/api/friends', c1)).json()) as {
        friends: { id: string; status: string }[];
      };
      expect(lists1.friends).toEqual([
        expect.objectContaining({ id: me2.user.id, status: 'offline' }),
      ]);
      expect((await call('/api/friends/accept', c2, { userId: me1.user.id })).status).toBe(400);
    });
  });
});
