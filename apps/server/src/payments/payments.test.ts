import { createHmac } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canPurchase } from '../accounts/rules.js';
import { CosmeticsService, ShopError } from '../cosmetics/service.js';
import { createTestDb, databaseAvailable, insertUser } from '../testing/db.js';
import { buildPacks, CONSENT_VERSION } from './catalog.js';
import { loadLegalIdentity, withdrawalForm } from './legal.js';
import { SimulatorProvider, StripeProvider, type ProviderEvent } from './provider.js';
import { loadPaymentsConfig } from './config.js';
import { handleWebhookRequest } from './routes.js';
import { PaymentError, PaymentsService } from './service.js';
import { SignatureError, signatureHeader, verifySignature } from './signature.js';

/** Paiements réels (G8). */

describe('signature des webhooks (corps brut)', () => {
  const secret = 'whsec_test_exemple';
  const body = Buffer.from('{"id":"evt_1","type":"x","data":{"object":{}}}');

  it('valide : en-tête calculé sur le corps brut exact', () => {
    expect(() => verifySignature(body, signatureHeader(secret, body), secret)).not.toThrow();
  });

  it('refus : absente, mal formée, mauvais secret, corps modifié, trop ancienne', () => {
    const now = Math.floor(Date.now() / 1000);
    expect(() => verifySignature(body, undefined, secret)).toThrow(SignatureError);
    expect(() => verifySignature(body, 'v1=abc', secret)).toThrow(SignatureError);
    expect(() => verifySignature(body, signatureHeader('whsec_autre', body), secret)).toThrow(
      SignatureError,
    );
    const tampered = Buffer.from(body.toString().replace('evt_1', 'evt_2'));
    expect(() => verifySignature(tampered, signatureHeader(secret, body), secret)).toThrow(
      SignatureError,
    );
    expect(() => verifySignature(body, signatureHeader(secret, body, now - 3600), secret)).toThrow(
      SignatureError,
    );
  });

  it('format Stripe : t=<horodatage>,v1=HMAC-SHA256(secret, « t.corps »)', () => {
    const header = signatureHeader('whsec_test', '{}', 1700000000);
    const expected = createHmac('sha256', 'whsec_test').update('1700000000.{}').digest('hex');
    expect(header).toBe(`t=1700000000,v1=${expected}`);
    // Plusieurs v1 (rotation du secret) : une seule valide suffit.
    const now = Math.floor(Date.now() / 1000);
    const good = signatureHeader('whsec_test', '{}', now).split(',')[1]!;
    expect(() =>
      verifySignature(Buffer.from('{}'), `t=${now},v1=${'0'.repeat(64)},${good}`, 'whsec_test'),
    ).not.toThrow();
  });
});

describe('règles', () => {
  it('âge : achats réels à partir de 18 ans (âge minimal possible selon l’année déclarée)', () => {
    const now = new Date('2026-12-03');
    expect(canPurchase(2007, now)).toBe(true); // 18 ou 19 ans
    expect(canPurchase(2008, now)).toBe(false); // 17 ou 18 ans : prudence
    expect(canPurchase(2010, now)).toBe(false); // 15–16 ans
  });

  it('lots : Éclats seulement, contenu et prix affichés', () => {
    const packs = buildPacks();
    expect(packs.map((p) => p.eclats)).toEqual([100, 400, 1000]);
    for (const p of packs) expect(p.priceCents).toBeGreaterThan(0);
    expect(JSON.stringify(packs)).not.toMatch(/jeton/i);
  });

  it('reçu : formulaire type de rétractation', () => {
    const form = withdrawalForm(loadLegalIdentity({}));
    expect(form).toContain('Modèle de formulaire de rétractation');
    expect(form).toContain('[Nom de l’éditeur]');
  });
});

describe('configuration', () => {
  const load = (env: Record<string, string>) => () => loadPaymentsConfig(env, 'http://site.test');
  it('désactivé par défaut ; simulateur interdit en production', () => {
    expect(load({})().provider).toBe('none');
    expect(load({ PAYMENTS_PROVIDER: 'simulator', NODE_ENV: 'production' })).toThrow(/production/);
  });
  it('Stripe : clés requises ; clé live refusée hors production ; prix de test par défaut', () => {
    expect(load({ PAYMENTS_PROVIDER: 'stripe' })).toThrow(/STRIPE_SECRET_KEY/);
    expect(
      load({
        PAYMENTS_PROVIDER: 'stripe',
        STRIPE_SECRET_KEY: 'sk_live_x',
        STRIPE_WEBHOOK_SECRET: 'whsec_x',
      }),
    ).toThrow(/production/);
    const ok = load({
      PAYMENTS_PROVIDER: 'stripe',
      STRIPE_SECRET_KEY: 'sk_test_x',
      STRIPE_WEBHOOK_SECRET: 'whsec_x',
    })();
    expect(ok.stripe?.apiBase).toBe('https://api.stripe.com');
    expect(ok.pricesCents).toEqual([199, 699, 1499]);
  });
});

describe('StripeProvider (fausse API locale)', () => {
  let server: Server;
  let base = '';
  const seen: { method: string; url: string; headers: IncomingMessage['headers']; body: string }[] =
    [];
  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (c: Buffer) => (body += c.toString()));
      req.on('end', () => {
        seen.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body });
        res.setHeader('Content-Type', 'application/json');
        if (req.method === 'POST') {
          res.end(
            JSON.stringify({ id: 'cs_test_123', url: 'https://checkout.example/cs_test_123' }),
          );
        } else {
          res.end(
            JSON.stringify({
              id: 'cs_test_123',
              status: 'complete',
              payment_status: 'paid',
              payment_intent: 'pi_123',
              amount_total: 199,
              currency: 'eur',
              metadata: { purchaseId: '7' },
            }),
          );
        }
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  it('création : Idempotency-Key, métadonnées { accountId, sku, catalogVersion }, carte seule', async () => {
    const p = new StripeProvider('sk_test_x', 'whsec_x', base);
    const out = await p.createCheckout({
      purchaseId: '7',
      accountId: 'u1',
      sku: 'eclats-100',
      label: '100 Éclats',
      amountCents: 199,
      currency: 'eur',
      catalogVersion: 1,
      idempotencyKey: 'idem-1',
      successUrl: 'https://site/achats/retour?session_id={CHECKOUT_SESSION_ID}',
      cancelUrl: 'https://site/achats/retour?annule=7',
      expiresAt: new Date(Date.now() + 1_800_000),
    });
    expect(out).toEqual({ id: 'cs_test_123', url: 'https://checkout.example/cs_test_123' });
    const req = seen[0]!;
    expect(req.url).toBe('/v1/checkout/sessions');
    expect(req.headers['idempotency-key']).toBe('idem-1');
    expect(req.headers['authorization']).toBe('Bearer sk_test_x');
    const form = new URLSearchParams(req.body);
    expect(form.get('mode')).toBe('payment');
    expect(form.get('payment_method_types[0]')).toBe('card');
    expect(form.get('metadata[accountId]')).toBe('u1');
    expect(form.get('metadata[sku]')).toBe('eclats-100');
    expect(form.get('metadata[catalogVersion]')).toBe('1');
    expect(form.get('payment_intent_data[metadata][purchaseId]')).toBe('7');
    expect(form.get('line_items[0][price_data][unit_amount]')).toBe('199');
  });

  it('relecture de session (retour de page)', async () => {
    const p = new StripeProvider('sk_test_x', 'whsec_x', base);
    const s = await p.retrieveCheckout('cs_test_123');
    expect(s).toMatchObject({ status: 'complete', paymentStatus: 'paid', paymentIntent: 'pi_123' });
  });
});

const dbAvailable = await databaseAvailable();
if (!dbAvailable) console.warn('[tests paiements] PostgreSQL injoignable : tests ignorés.');

describe.skipIf(!dbAvailable)('paiements (PostgreSQL réel, simulateur signé)', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>;
  let pool: Pool;
  let sim: SimulatorProvider;
  let pay: PaymentsService;
  let n = 0;
  beforeAll(async () => {
    db = await createTestDb();
    pool = db.pool;
    sim = new SimulatorProvider('http://site.test');
    pay = new PaymentsService(pool, sim, buildPacks(), 'http://site.test', loadLegalIdentity({}));
    sim.deliver = (raw, sig) => pay.handleWebhook(raw, sig);
  });
  afterAll(async () => db?.drop());

  const adult = async (patch: Record<string, unknown> = {}) => {
    const id = await insertUser(pool, `Payeur${++n}`);
    for (const [k, v] of Object.entries(patch)) {
      await pool.query(`UPDATE "user" SET "${k}" = $2 WHERE id = $1`, [id, v]);
    }
    return id;
  };
  const eclats = async (u: string) =>
    (await pool.query('SELECT eclats FROM balances WHERE user_id = $1', [u])).rows[0]?.eclats ?? 0;
  const blocked = async (u: string) =>
    (
      await pool.query('SELECT reason FROM payment_attempts_blocked WHERE user_id = $1', [u])
    ).rows.map((r: { reason: string }) => r.reason);
  const code = async (p: Promise<unknown>) => {
    try {
      await p;
      return 'ok';
    } catch (err) {
      if (err instanceof PaymentError || err instanceof ShopError) return err.code;
      throw err;
    }
  };
  const sessionOf = (url: string) => url.split('/').at(-1)!;
  const checkout = async (u: string, sku = 'eclats-100') => {
    const { url } = await pay.startCheckout(u, sku, true);
    return sessionOf(url);
  };

  it('15–17 ans : refus côté serveur, message clair, tentative journalisée, aucun achat créé', async () => {
    const u = await adult({ birthYear: new Date().getUTCFullYear() - 16 });
    const err = await pay.startCheckout(u, 'eclats-100', true).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PaymentError);
    expect((err as PaymentError).code).toBe('too-young');
    expect((err as PaymentError).message).toMatch(/18 ans/);
    expect(await blocked(u)).toEqual(['too-young']);
    expect((await pool.query('SELECT 1 FROM purchases WHERE user_id = $1', [u])).rowCount).toBe(0);
  });

  it('e-mail non vérifié, ou case de consentement non cochée : refus journalisé', async () => {
    const u = await adult({ emailVerified: false });
    expect(await code(pay.startCheckout(u, 'eclats-100', true))).toBe('email-unverified');
    const v = await adult();
    expect(await code(pay.startCheckout(v, 'eclats-100', undefined))).toBe('no-consent');
    expect(await code(pay.startCheckout(v, 'eclats-100', 'true'))).toBe('no-consent');
    expect(await blocked(v)).toEqual(['no-consent', 'no-consent']);
  });

  it('consentement journalisé (qui, quand, quel lot, quelle version) ; un seul paiement en attente', async () => {
    const u = await adult();
    await checkout(u);
    const c = await pool.query(
      'SELECT sku, text_version FROM payment_consents WHERE user_id = $1',
      [u],
    );
    expect(c.rows).toEqual([{ sku: 'eclats-100', text_version: CONSENT_VERSION }]);
    expect(await code(pay.startCheckout(u, 'eclats-400', true))).toBe('pending-exists');
    expect(await eclats(u)).toBe(0); // rien avant la confirmation
  });

  it('crédit seulement après confirmation ; webhook non signé ou faux : rejeté, rien crédité', async () => {
    const u = await adult();
    const id = await checkout(u);
    // Retour de page AVANT paiement : rien.
    expect((await pay.returnFromCheckout(u, id)).state).toBe('pending');
    // Webhook forgé (même contenu qu'un vrai, sans signature valide).
    const forged = Buffer.from(
      JSON.stringify({
        id: 'evt_forge',
        type: 'checkout.session.completed',
        data: {
          object: {
            id,
            status: 'complete',
            payment_status: 'paid',
            amount_total: 199,
            currency: 'eur',
            metadata: sim.session(id)!.metadata,
          },
        },
      }),
    );
    await expect(pay.handleWebhook(forged, undefined)).rejects.toBeInstanceOf(SignatureError);
    await expect(
      pay.handleWebhook(forged, signatureHeader('whsec_faux', forged)),
    ).rejects.toBeInstanceOf(SignatureError);
    expect(await eclats(u)).toBe(0);
    await sim.pay(id); // paiement confirmé : webhook signé livré
    expect(await eclats(u)).toBe(100);
  });

  it('rejouer le webhook et le retour de page ne crédite qu’une fois', async () => {
    const u = await adult();
    const id = await checkout(u, 'eclats-400');
    let delivered: { raw: Buffer; sig: string } | null = null;
    sim.deliver = async (raw, sig) => {
      delivered = { raw, sig };
      await pay.handleWebhook(raw, sig);
    };
    await sim.pay(id);
    sim.deliver = (raw, sig) => pay.handleWebhook(raw, sig);
    const d = delivered as unknown as { raw: Buffer; sig: string };
    await pay.handleWebhook(d.raw, d.sig); // même événement, rejoué
    await pay.returnFromCheckout(u, id); // retour de page : même chemin
    await pay.returnFromCheckout(u, id);
    // Course : retour et webhook en même temps.
    await Promise.all([pay.returnFromCheckout(u, id), pay.handleWebhook(d.raw, d.sig)]);
    expect(await eclats(u)).toBe(400);
    const ledger = await pool.query(
      `SELECT amount, origin FROM ledger WHERE user_id = $1 AND currency = 'eclats'`,
      [u],
    );
    expect(ledger.rows).toEqual([{ amount: 400, origin: 'purchased' }]);
    const p = (await pay.list(u))[0]!;
    expect(p.state).toBe('fulfilled');
    expect(p.receiptNumber).toMatch(/^R\d{4}-\d{6}$/);
    const receipt = await pay.receipt(u, p.id);
    expect(receipt?.withdrawalForm).toContain('formulaire de rétractation');
    expect(receipt?.consent.acceptedAt).not.toBeNull();
  });

  it('un autre compte ne peut ni relire la session, ni voir le reçu', async () => {
    const u = await adult();
    const other = await adult();
    const id = await checkout(u);
    await sim.pay(id);
    expect(await code(pay.returnFromCheckout(other, id))).toBe('not-found');
    const p = (await pay.list(u))[0]!;
    expect(await pay.receipt(other, p.id)).toBeNull();
  });

  it('annulation : l’achat en attente est clos, un nouveau paiement est possible', async () => {
    const u = await adult();
    await checkout(u);
    const p = (await pay.list(u))[0]!;
    await pay.cancel(u, p.id);
    expect((await pay.list(u))[0]!.state).toBe('expired');
    expect(await code(checkout(u))).toBe('ok');
  });

  it('remboursement : demande suivie ; charge.refunded retire les Éclats disponibles, une fois', async () => {
    const u = await adult();
    const id = await checkout(u, 'eclats-400');
    await sim.pay(id);
    const p = (await pay.list(u))[0]!;
    expect((await pay.requestRefund(u, p.id)).state).toBe('refund_requested');
    expect(await code(pay.requestRefund(u, p.id))).toBe('not-refundable');
    // Il a déjà dépensé 300 Éclats sur les 400.
    await pool.query('UPDATE balances SET eclats = 100 WHERE user_id = $1', [u]);
    const intent = sim.session(id)!.paymentIntent!;
    const event: ProviderEvent = {
      id: 'evt_refund_1',
      type: 'charge.refunded',
      data: { object: { payment_intent: intent, amount: 699, amount_refunded: 699 } },
    };
    await pay.handleEvent(event);
    await pay.handleEvent(event); // rejoué
    expect(await eclats(u)).toBe(0);
    const after = (await pool.query('SELECT * FROM purchases WHERE id = $1', [p.id])).rows[0];
    expect(after).toMatchObject({
      state: 'refunded',
      refunded_cents: 699,
      eclats_withdrawn: 100,
      eclats_unrecovered: 300,
    });
  });

  it('remboursement partiel puis total (cumulatif)', async () => {
    const u = await adult();
    const id = await checkout(u, 'eclats-1000');
    await sim.pay(id);
    const intent = sim.session(id)!.paymentIntent!;
    await sim.refund(intent, 749); // environ la moitié
    expect(await eclats(u)).toBe(1000 - Math.floor((1000 * 749) / 1499));
    await sim.refund(intent); // total
    expect(await eclats(u)).toBe(0);
  });

  it('litige : gel des Éclats (dépense refusée), puis gagné (dégel) ou perdu (retrait)', async () => {
    const shop = new CosmeticsService(pool);
    const u = await adult();
    const id = await checkout(u, 'eclats-400');
    await sim.pay(id);
    const intent = sim.session(id)!.paymentIntent!;
    await sim.dispute(intent, 'created');
    expect(await code(shop.buy(u, 'board-jardin-nuit', 'eclats'))).toBe('frozen');
    await sim.dispute(intent, 'closed', 'won');
    expect(await code(shop.buy(u, 'board-jardin-nuit', 'eclats'))).toBe('ok');
    expect(await eclats(u)).toBe(100);

    const v = await adult();
    const id2 = await checkout(v, 'eclats-400');
    await sim.pay(id2);
    const intent2 = sim.session(id2)!.paymentIntent!;
    await sim.dispute(intent2, 'created');
    await sim.dispute(intent2, 'closed', 'lost');
    expect(await eclats(v)).toBe(0);
    const row = (
      await pool.query('SELECT dispute_status FROM purchases WHERE payment_intent_id = $1', [
        intent2,
      ])
    ).rows[0];
    expect(row.dispute_status).toBe('lost');
    expect(
      (await pool.query('SELECT eclats_frozen FROM balances WHERE user_id = $1', [v])).rows[0]
        .eclats_frozen,
    ).toBe(false);
  });

  it('objet payant uniquement : refuse les Jetons ; objet standard : s’obtient en Jetons', async () => {
    const shop = new CosmeticsService(pool);
    const u = await adult();
    await pool.query('INSERT INTO balances (user_id, jetons) VALUES ($1, 5000)', [u]);
    expect(await code(shop.buy(u, 'board-maitre', 'jetons'))).toBe('currency-not-accepted');
    expect(await code(shop.buy(u, 'board-marbre', 'jetons'))).toBe('ok');
  });

  it('paiements désactivés : refus propre, journalisé', async () => {
    const off = new PaymentsService(
      pool,
      null,
      buildPacks(),
      'http://site.test',
      loadLegalIdentity({}),
    );
    const u = await adult();
    expect(await code(off.startCheckout(u, 'eclats-100', true))).toBe('disabled');
    expect(await blocked(u)).toEqual(['disabled']);
  });

  it('route HTTP du webhook : sans cookie, signature sur le corps brut ; non signé → 400, rien crédité', async () => {
    const u = await adult();
    const id = await checkout(u);
    let captured: { raw: Buffer; sig: string } | null = null;
    sim.deliver = (raw, sig) => {
      captured = { raw, sig };
      return Promise.resolve();
    };
    await sim.pay(id); // le simulateur n'appelle pas le service : on POSTe nous-mêmes
    sim.deliver = (raw, sig) => pay.handleWebhook(raw, sig);
    const { raw, sig } = captured as unknown as { raw: Buffer; sig: string };
    const server = createServer((req, res) => void handleWebhookRequest(pay, req, res, {}));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/payments/webhook`;
    try {
      const unsigned = await fetch(url, { method: 'POST', body: raw });
      expect(unsigned.status).toBe(400);
      // Même contenu ré-encodé (espaces) : la signature du corps brut ne correspond plus.
      const reencoded = JSON.stringify(JSON.parse(raw.toString()), null, 2);
      const tampered = await fetch(url, {
        method: 'POST',
        body: reencoded,
        headers: { 'Stripe-Signature': sig },
      });
      expect(tampered.status).toBe(400);
      expect(await eclats(u)).toBe(0);
      const ok = await fetch(url, {
        method: 'POST',
        body: raw,
        headers: { 'Stripe-Signature': sig },
      });
      expect(ok.status).toBe(200);
      expect(await eclats(u)).toBe(100);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
