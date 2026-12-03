import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CATALOG } from '../cosmetics/catalog.js';
import { buildPacks } from '../payments/catalog.js';
import { loadLegalIdentity } from '../payments/legal.js';
import { SimulatorProvider } from '../payments/provider.js';
import { PaymentsService } from '../payments/service.js';
import { createTestDb, databaseAvailable, insertUser } from '../testing/db.js';
import { ADMIN_ECLATS, ADMIN_JETONS, AdminError, AdminService } from './service.js';

const dbAvailable = await databaseAvailable();
const TOKEN = 'jeton-de-test-assez-long-pour-etre-accepte';

describe.skipIf(!dbAvailable)('administration (PostgreSQL réel)', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>;
  let pool: Pool;
  let sim: SimulatorProvider;
  let pay: PaymentsService;
  let admin: AdminService;
  let n = 0;
  beforeAll(async () => {
    db = await createTestDb();
    pool = db.pool;
    sim = new SimulatorProvider('http://site.test');
    pay = new PaymentsService(pool, sim, buildPacks(), 'http://site.test', loadLegalIdentity({}));
    sim.deliver = (raw, sig) => pay.handleWebhook(raw, sig);
    admin = new AdminService(pool, TOKEN, sim);
  });
  afterAll(async () => db?.drop());

  const user = () => insertUser(pool, `Compte${++n}`);
  const code = async (p: Promise<unknown>) => {
    try {
      await p;
      return 'ok';
    } catch (err) {
      if (err instanceof AdminError) return err.code;
      throw err;
    }
  };
  const balance = async (u: string) =>
    (await pool.query('SELECT jetons, eclats FROM balances WHERE user_id = $1', [u])).rows[0];

  it('jeton faux : refusé et journalisé ; sans jeton configuré : désactivé', async () => {
    const u = await user();
    expect(await code(admin.claim(u, 'mauvais'))).toBe('bad-token');
    expect(await code(admin.claim(u, undefined))).toBe('bad-token');
    expect(await admin.isAdmin(u)).toBe(false);
    const log = await pool.query('SELECT action FROM admin_actions WHERE admin_id = $1', [u]);
    expect(log.rows.map((r: { action: string }) => r.action)).toEqual([
      'claim-refused',
      'claim-refused',
    ]);
    expect(await code(new AdminService(pool, null, null).claim(u, TOKEN))).toBe('disabled');
  });

  it('bon jeton : rôle, e-mail vérifié, tous les cosmétiques, soldes ; idempotent', async () => {
    const u = await user();
    await pool.query('UPDATE "user" SET "emailVerified" = false WHERE id = $1', [u]);
    await admin.claim(u, TOKEN);
    await admin.promote(u); // une seconde fois : rien de plus
    expect(await admin.isAdmin(u)).toBe(true);
    const verified = await pool.query('SELECT "emailVerified" FROM "user" WHERE id = $1', [u]);
    expect(verified.rows[0].emailVerified).toBe(true);
    const items = await pool.query(
      'SELECT count(*)::int AS n FROM inventories WHERE user_id = $1',
      [u],
    );
    expect(items.rows[0].n).toBe(CATALOG.filter((i) => !i.isDefault).length);
    expect(await balance(u)).toEqual({ jetons: ADMIN_JETONS, eclats: ADMIN_ECLATS });
    const ledger = await pool.query(
      `SELECT currency, sum(amount)::int AS total FROM ledger WHERE user_id = $1 AND origin = 'admin'
        GROUP BY currency ORDER BY currency`,
      [u],
    );
    expect(ledger.rows).toEqual([
      { currency: 'eclats', total: ADMIN_ECLATS },
      { currency: 'jetons', total: ADMIN_JETONS },
    ]);
  });

  it('un compte ordinaire n’a accès à rien', async () => {
    const u = await user();
    expect(await code(admin.requireAdmin(u))).toBe('forbidden');
  });

  it('crédit et débit tracés ; jamais de solde négatif', async () => {
    const a = await user();
    await admin.promote(a);
    const u = await user();
    await admin.credit(a, u, 500, 20, 'test');
    expect(await balance(u)).toEqual({ jetons: 500, eclats: 20 });
    await admin.credit(a, u, -100, 0, null);
    expect(await balance(u)).toEqual({ jetons: 400, eclats: 20 });
    expect(await code(admin.credit(a, u, -1000, 0, null))).toBe('insufficient');
    expect(await code(admin.credit(a, u, 0, 0, null))).toBe('invalid');
    expect(await code(admin.credit(a, u, 1.5, 0, null))).toBe('invalid');
    expect(await balance(u)).toEqual({ jetons: 400, eclats: 20 });
  });

  it('fermeture : anonymisation ; impossible sur soi ou un autre administrateur', async () => {
    const a = await user();
    const b = await user();
    await admin.promote(a);
    await admin.promote(b);
    const u = await user();
    expect(await code(admin.closeAccount(a, a))).toBe('protected');
    expect(await code(admin.closeAccount(a, b))).toBe('protected');
    await admin.closeAccount(a, u);
    const st = await pool.query('SELECT "accountState" FROM "user" WHERE id = $1', [u]);
    expect(st.rows[0].accountState).toBe('anonymized');
  });

  it('remboursement : demandé au prestataire, retrait par le webhook', async () => {
    const a = await user();
    await admin.promote(a);
    const u = await user();
    const { url } = await pay.startCheckout(u, 'eclats-400', true);
    await sim.pay(url.split('/').at(-1)!);
    const p = (await pay.list(u))[0]!;
    expect((await balance(u)).eclats).toBe(400);
    await admin.refund(a, p.id);
    expect((await balance(u)).eclats).toBe(0);
    expect((await pay.list(u))[0]!.state).toBe('refunded');
    expect(await code(admin.refund(a, p.id))).toBe('not-refundable');
  });
});
