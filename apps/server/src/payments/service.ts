import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { Mailer } from '../accounts/mailer.js';
import { canPurchase } from '../accounts/rules.js';
import { CATALOG_VERSION } from '../cosmetics/catalog.js';
import { CONSENT_TEXT, CONSENT_VERSION, type Pack } from './catalog.js';
import { withdrawalForm, type LegalIdentity } from './legal.js';
import {
  toCheckoutSession,
  type CheckoutSession,
  type PaymentProvider,
  type ProviderEvent,
} from './provider.js';

/**
 * Paiements réels (G8) : lots d'Éclats via Stripe Checkout.
 *
 * Règles (cahier des charges 3.2, 4.1, 4.8) :
 * - le client ne confirme jamais un crédit : seuls le webhook SIGNÉ et le retour de page (avec
 *   relecture de la session chez le prestataire) mènent au crédit, par le MÊME chemin
 *   idempotent (`fulfil`), clé unique : l'identifiant de session Checkout ;
 * - un seul événement de fulfilment : checkout.session.completed (paiement par carte seulement,
 *   pas de méthode à notification différée, donc pas d'événement asynchrone à écouter) ;
 * - crédit dans une transaction, une seule fois (état conditionnel + index unique du grand livre) ;
 * - avant tout paiement : compte vérifié, âge déclaré ≥ 18 ans, case de consentement distincte
 *   journalisée, un seul paiement en attente ; chaque refus est journalisé ;
 * - remboursement (charge.refunded) : retrait idempotent des Éclats encore disponibles ;
 *   litige (charge.dispute.created / closed) : gel des Éclats du compte, puis ajustement.
 */
export type PaymentErrorCode =
  | 'disabled'
  | 'unknown-pack'
  | 'not-found'
  | 'too-young'
  | 'email-unverified'
  | 'no-consent'
  | 'pending-exists'
  | 'rate-limited'
  | 'not-refundable'
  | 'provider';

const MESSAGES: Record<PaymentErrorCode, string> = {
  disabled: 'Les paiements ne sont pas disponibles sur ce serveur.',
  'unknown-pack': 'Lot inconnu.',
  'not-found': 'Achat introuvable.',
  'too-young':
    'Les achats avec de l’argent réel sont réservés aux 18 ans et plus. Tu peux toujours obtenir des cosmétiques avec les Jetons gagnés en jouant.',
  'email-unverified':
    'Vérifie d’abord ton adresse e-mail (écran « Mon compte ») pour pouvoir payer.',
  'no-consent': 'Coche la case de consentement pour continuer.',
  'pending-exists':
    'Un paiement est déjà en cours. Termine-le ou annule-le, ou réessaie dans 30 minutes.',
  'rate-limited': 'Trop de tentatives de paiement : réessaie dans quelques minutes.',
  'not-refundable': 'Cet achat ne peut pas faire l’objet d’une demande de remboursement.',
  provider: 'Le prestataire de paiement ne répond pas. Réessaie plus tard ; rien n’a été débité.',
};

export class PaymentError extends Error {
  constructor(readonly code: PaymentErrorCode) {
    super(MESSAGES[code]);
    this.name = 'PaymentError';
  }
}

const SESSION_MINUTES = 30;

export interface PurchaseView {
  id: string;
  sku: string;
  eclats: number;
  amountCents: number;
  currency: string;
  state: string;
  receiptNumber: string | null;
  createdAt: string;
  fulfilledAt: string | null;
  refundRequestedAt: string | null;
  refundedCents: number;
  eclatsWithdrawn: number;
  disputeStatus: string | null;
}

interface PurchaseRow {
  id: string;
  user_id: string;
  sku: string;
  eclats: number;
  amount_cents: number;
  currency: string;
  state: string;
  receipt_number: string | null;
  created_at: Date;
  fulfilled_at: Date | null;
  refund_requested_at: Date | null;
  refunded_cents: number;
  eclats_withdrawn: number;
  eclats_unrecovered: number;
  dispute_status: string | null;
  external_id: string | null;
  expires_at: Date | null;
  consent_id: string | null;
}

function view(r: PurchaseRow): PurchaseView {
  return {
    id: String(r.id),
    sku: r.sku,
    eclats: r.eclats,
    amountCents: r.amount_cents,
    currency: r.currency,
    state: r.state,
    receiptNumber: r.receipt_number,
    createdAt: r.created_at.toISOString(),
    fulfilledAt: r.fulfilled_at?.toISOString() ?? null,
    refundRequestedAt: r.refund_requested_at?.toISOString() ?? null,
    refundedCents: r.refunded_cents,
    eclatsWithdrawn: r.eclats_withdrawn,
    disputeStatus: r.dispute_status,
  };
}

export class PaymentsService {
  constructor(
    private readonly pool: Pool,
    private readonly provider: PaymentProvider | null,
    private readonly packs: readonly Pack[],
    private readonly publicUrl: string,
    private readonly legal: LegalIdentity,
    private readonly mailer: Mailer | null = null,
  ) {}

  get enabled(): boolean {
    return this.provider !== null;
  }

  publicConfig() {
    return {
      enabled: this.enabled,
      provider: this.provider?.name ?? null,
      packs: this.packs,
      consent: { text: CONSENT_TEXT, version: CONSENT_VERSION },
    };
  }

  /** Pages légales : identité de l'éditeur (ou emplacements), lots et texte de consentement. */
  legalInfo() {
    return {
      seller: this.legal,
      packs: this.packs,
      consent: { text: CONSENT_TEXT, version: CONSENT_VERSION },
      withdrawalForm: withdrawalForm(this.legal),
    };
  }

  /** Session Checkout d'un achat du compte (actions du simulateur de développement). */
  async sessionOf(userId: string, purchaseId: string): Promise<string | null> {
    if (!/^\d{1,18}$/.test(purchaseId)) return null;
    const r = await this.pool.query<{ external_id: string | null }>(
      'SELECT external_id FROM purchases WHERE id = $1 AND user_id = $2',
      [purchaseId, userId],
    );
    return r.rows[0]?.external_id ?? null;
  }

  /** Journal des tentatives refusées avant paiement (aucune donnée carte). */
  async logBlocked(userId: string, sku: string | null, reason: string): Promise<void> {
    await this.pool.query(
      'INSERT INTO payment_attempts_blocked (user_id, sku, reason) VALUES ($1, $2, $3)',
      [userId, sku, reason],
    );
  }

  private async refuse(userId: string, sku: string | null, code: PaymentErrorCode): Promise<never> {
    await this.logBlocked(userId, sku, code);
    throw new PaymentError(code);
  }

  /** Ouvre une session de paiement pour un lot ; renvoie l'adresse de la page du prestataire. */
  async startCheckout(userId: string, sku: string, consent: unknown): Promise<{ url: string }> {
    const provider = this.provider ?? (await this.refuse(userId, sku, 'disabled'));
    const pack = this.packs.find((p) => p.sku === sku);
    if (!pack) return this.refuse(userId, null, 'unknown-pack');
    const user = (
      await this.pool.query<{ birthYear: number; emailVerified: boolean; accountState: string }>(
        'SELECT "birthYear", "emailVerified", "accountState" FROM "user" WHERE "id" = $1',
        [userId],
      )
    ).rows[0];
    if (!user || user.accountState !== 'active') return this.refuse(userId, sku, 'not-found');
    // Âge vérifié côté serveur, à chaque tentative (la déclaration peut avoir changé).
    if (!canPurchase(user.birthYear)) return this.refuse(userId, sku, 'too-young');
    if (!user.emailVerified) return this.refuse(userId, sku, 'email-unverified');
    if (consent !== true) return this.refuse(userId, sku, 'no-consent');

    // Un paiement en attente expiré (session abandonnée) ne bloque plus.
    await this.pool.query(
      `UPDATE purchases SET state = 'expired', updated_at = now()
        WHERE user_id = $1 AND state = 'pending' AND expires_at < now()`,
      [userId],
    );
    const expiresAt = new Date(Date.now() + SESSION_MINUTES * 60_000);
    const idempotencyKey = randomUUID();
    const client = await this.pool.connect();
    let purchaseId: string;
    try {
      await client.query('BEGIN');
      const c = await client.query<{ id: string }>(
        `INSERT INTO payment_consents (user_id, sku, text_version) VALUES ($1, $2, $3) RETURNING id`,
        [userId, sku, CONSENT_VERSION],
      );
      const p = await client.query<{ id: string }>(
        `INSERT INTO purchases (user_id, sku, provider, amount_cents, currency, state, idempotency_key,
                                eclats, consent_id, catalog_version, expires_at)
         VALUES ($1, $2, $3, $4, $5, 'pending', $6, $7, $8, $9, $10) RETURNING id`,
        [
          userId,
          sku,
          provider.name,
          pack.priceCents,
          pack.currency,
          idempotencyKey,
          pack.eclats,
          c.rows[0]?.id,
          CATALOG_VERSION,
          expiresAt,
        ],
      );
      purchaseId = String(p.rows[0]?.id);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      if ((err as { code?: string }).code === '23505') {
        return this.refuse(userId, sku, 'pending-exists');
      }
      throw err;
    } finally {
      client.release();
    }

    try {
      const session = await provider.createCheckout({
        purchaseId,
        accountId: userId,
        sku,
        label: pack.label,
        amountCents: pack.priceCents,
        currency: pack.currency,
        catalogVersion: CATALOG_VERSION,
        idempotencyKey,
        successUrl: `${this.publicUrl}/achats/retour?session_id={CHECKOUT_SESSION_ID}`,
        cancelUrl: `${this.publicUrl}/achats/retour?annule=${purchaseId}`,
        expiresAt,
      });
      await this.pool.query(
        'UPDATE purchases SET external_id = $2, updated_at = now() WHERE id = $1',
        [purchaseId, session.id],
      );
      return { url: session.url };
    } catch {
      await this.pool.query(
        `UPDATE purchases SET state = 'failed', updated_at = now() WHERE id = $1`,
        [purchaseId],
      );
      throw new PaymentError('provider');
    }
  }

  /**
   * LE chemin de crédit, commun au webhook et au retour de page. Crédite au plus une fois :
   * transition conditionnelle de l'achat + index unique du grand livre. Renvoie l'achat, ou
   * null si la session ne correspond à aucun achat payé.
   */
  async fulfil(session: CheckoutSession): Promise<PurchaseView | null> {
    if (!this.provider) return null;
    const found = await this.pool.query<PurchaseRow>(
      'SELECT * FROM purchases WHERE provider = $1 AND external_id = $2',
      [this.provider.name, session.id],
    );
    const purchase = found.rows[0];
    if (!purchase) return null;
    if (session.status !== 'complete' || session.paymentStatus !== 'paid') return view(purchase);
    // Contrôles de cohérence : l'achat, le montant et la devise sont ceux que le serveur a créés.
    if (
      session.metadata['purchaseId'] !== String(purchase.id) ||
      session.amountTotal !== purchase.amount_cents ||
      (session.currency ?? '').toLowerCase() !== purchase.currency ||
      purchase.consent_id === null
    ) {
      console.error(`[paiements] session incohérente pour l'achat ${purchase.id}`);
      return view(purchase);
    }
    const client = await this.pool.connect();
    let credited = false;
    try {
      await client.query('BEGIN');
      const up = await client.query<PurchaseRow>(
        `UPDATE purchases
            SET state = 'fulfilled', payment_intent_id = $2, fulfilled_at = now(), updated_at = now(),
                receipt_number = 'R' || to_char(now(), 'YYYY') || '-' || lpad(id::text, 6, '0')
          WHERE id = $1 AND state IN ('pending', 'expired', 'failed')
          RETURNING *`,
        [purchase.id, session.paymentIntent],
      );
      const row = up.rows[0];
      if (row) {
        await this.credit(client, row.user_id, row.eclats);
        const ledger = await client.query(
          `INSERT INTO ledger (user_id, currency, amount, reason, origin, purchase_id)
           VALUES ($1, 'eclats', $2, 'purchase', 'purchased', $3)
           ON CONFLICT DO NOTHING`,
          [row.user_id, row.eclats, row.id],
        );
        // Index unique : une seconde écriture est impossible ; si elle l'était, on annule tout.
        if (ledger.rowCount !== 1) throw new Error('crédit déjà inscrit');
        credited = true;
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    const now = await this.purchase(purchase.user_id, String(purchase.id));
    if (credited && now) void this.sendReceipt(purchase.user_id, now).catch(() => {});
    return now;
  }

  private async credit(client: PoolClient, userId: string, eclats: number): Promise<void> {
    await client.query(
      `INSERT INTO balances (user_id, eclats) VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE
         SET eclats = balances.eclats + EXCLUDED.eclats, version = balances.version + 1, updated_at = now()`,
      [userId, eclats],
    );
  }

  /** Retour de page après paiement : relecture chez le prestataire, puis le même chemin. */
  async returnFromCheckout(userId: string, sessionId: string): Promise<PurchaseView> {
    if (!this.provider) throw new PaymentError('disabled');
    const owned = await this.pool.query<{ id: string }>(
      'SELECT id FROM purchases WHERE user_id = $1 AND provider = $2 AND external_id = $3',
      [userId, this.provider.name, sessionId],
    );
    if (!owned.rowCount) throw new PaymentError('not-found');
    let session: CheckoutSession;
    try {
      session = await this.provider.retrieveCheckout(sessionId);
    } catch {
      throw new PaymentError('provider');
    }
    const result = await this.fulfil(session);
    if (!result) throw new PaymentError('not-found');
    return result;
  }

  /** Retour « annulé » : l'achat en attente est clos (rien n'a été payé). */
  async cancel(userId: string, purchaseId: string): Promise<void> {
    if (!/^\d+$/.test(purchaseId)) throw new PaymentError('not-found');
    const row = (
      await this.pool.query<PurchaseRow>(
        `SELECT * FROM purchases WHERE id = $1 AND user_id = $2 AND state = 'pending'`,
        [purchaseId, userId],
      )
    ).rows[0];
    if (!row) return;
    // Par prudence, on vérifie chez le prestataire qu'il n'a pas été payé entre-temps.
    if (row.external_id && this.provider) {
      const s = await this.provider.retrieveCheckout(row.external_id).catch(() => null);
      if (s?.status === 'complete') {
        await this.fulfil(s);
        return;
      }
    }
    await this.pool.query(
      `UPDATE purchases SET state = 'expired', updated_at = now() WHERE id = $1 AND state = 'pending'`,
      [purchaseId],
    );
  }

  // -------------------------------------------------------------------------------------------
  // Webhook (sans cookie ; signature vérifiée sur le corps brut par le prestataire)

  async handleWebhook(rawBody: Buffer, signature: string | undefined): Promise<void> {
    if (!this.provider) throw new PaymentError('disabled');
    const event = this.provider.parseWebhook(rawBody, signature); // lève SignatureError
    await this.handleEvent(event);
  }

  async handleEvent(event: ProviderEvent): Promise<void> {
    const object = event.data.object;
    switch (event.type) {
      case 'checkout.session.completed':
        await this.fulfil(toCheckoutSession(object));
        await this.markEvent(this.pool, event);
        return;
      case 'checkout.session.expired':
        if (this.provider) {
          await this.pool.query(
            `UPDATE purchases SET state = 'expired', updated_at = now()
              WHERE provider = $1 AND external_id = $2 AND state = 'pending'`,
            [this.provider.name, String(object['id'])],
          );
        }
        await this.markEvent(this.pool, event);
        return;
      case 'charge.refunded':
        await this.once(event, (client) =>
          this.withdraw(
            client,
            String(object['payment_intent'] ?? ''),
            Number(object['amount'] ?? 0),
            Number(object['amount_refunded'] ?? 0),
            'refund',
          ),
        );
        return;
      case 'charge.dispute.created':
        await this.once(event, (client) =>
          this.disputeOpened(client, String(object['payment_intent'] ?? '')),
        );
        return;
      case 'charge.dispute.closed':
        await this.once(event, (client) =>
          this.disputeClosed(
            client,
            String(object['payment_intent'] ?? ''),
            String(object['status'] ?? ''),
          ),
        );
        return;
      default:
        // Événement non utilisé : accusé de réception sans effet.
        return;
    }
  }

  private async markEvent(db: Pool | PoolClient, event: ProviderEvent): Promise<boolean> {
    const r = await db.query(
      'INSERT INTO payment_events (event_id, type) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [event.id, event.type],
    );
    return r.rowCount === 1;
  }

  /** Effet appliqué une seule fois par identifiant d'événement, dans une transaction. */
  private async once(
    event: ProviderEvent,
    effect: (client: PoolClient) => Promise<void>,
  ): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      if (await this.markEvent(client, event)) await effect(client);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Retrait des Éclats d'un achat remboursé (en proportion du montant remboursé, cumulatif) ou
   * d'un litige perdu. Seuls les Éclats encore disponibles sont retirés ; le reste est noté
   * « non récupéré » (la politique pour ce cas est un point ouvert, section 8).
   */
  private async withdraw(
    client: PoolClient,
    paymentIntent: string,
    amountCents: number,
    refundedCents: number,
    reason: 'refund' | 'dispute-lost',
  ): Promise<void> {
    const p = (
      await client.query<PurchaseRow>(
        'SELECT * FROM purchases WHERE payment_intent_id = $1 FOR UPDATE',
        [paymentIntent],
      )
    ).rows[0];
    if (!p || !p.fulfilled_at) return;
    const ratio = amountCents > 0 ? Math.min(1, refundedCents / amountCents) : 1;
    const target = Math.floor(p.eclats * ratio);
    const delta = target - p.eclats_withdrawn - p.eclats_unrecovered;
    let taken = 0;
    if (delta > 0) {
      const bal = await client.query<{ eclats: number }>(
        'SELECT eclats FROM balances WHERE user_id = $1 FOR UPDATE',
        [p.user_id],
      );
      taken = Math.min(delta, bal.rows[0]?.eclats ?? 0);
      if (taken > 0) {
        await client.query(
          `UPDATE balances SET eclats = eclats - $2, version = version + 1, updated_at = now()
            WHERE user_id = $1`,
          [p.user_id, taken],
        );
        await client.query(
          `INSERT INTO ledger (user_id, currency, amount, reason, origin, purchase_id)
           VALUES ($1, 'eclats', $2, $3, 'refund', $4)`,
          [p.user_id, -taken, reason, p.id],
        );
      }
    }
    const full = ratio >= 1;
    await client.query(
      `UPDATE purchases
          SET eclats_withdrawn = eclats_withdrawn + $2,
              eclats_unrecovered = eclats_unrecovered + $3,
              refunded_cents = GREATEST(refunded_cents, $4),
              state = CASE WHEN $6 = 'dispute-lost' THEN state
                           WHEN $5 THEN 'refunded' ELSE 'partially_refunded' END,
              updated_at = now()
        WHERE id = $1`,
      [
        p.id,
        taken,
        Math.max(0, delta - taken),
        reason === 'refund' ? refundedCents : 0,
        full,
        reason,
      ],
    );
  }

  private async disputeOpened(client: PoolClient, paymentIntent: string): Promise<void> {
    const r = await client.query<{ user_id: string }>(
      `UPDATE purchases SET dispute_status = 'open', updated_at = now()
        WHERE payment_intent_id = $1 RETURNING user_id`,
      [paymentIntent],
    );
    const userId = r.rows[0]?.user_id;
    if (!userId) return;
    await client.query(
      `INSERT INTO balances (user_id, eclats_frozen) VALUES ($1, true)
       ON CONFLICT (user_id) DO UPDATE SET eclats_frozen = true, updated_at = now()`,
      [userId],
    );
    console.warn(`[paiements] litige ouvert sur l'achat de ${userId} : Éclats gelés`);
  }

  private async disputeClosed(
    client: PoolClient,
    paymentIntent: string,
    status: string,
  ): Promise<void> {
    const p = (
      await client.query<PurchaseRow>(
        `UPDATE purchases SET dispute_status = $2, updated_at = now()
          WHERE payment_intent_id = $1 RETURNING *`,
        [paymentIntent, status || 'closed'],
      )
    ).rows[0];
    if (!p) return;
    // Litige perdu : les fonds sont repris par la banque, les Éclats encore là sont retirés.
    if (status === 'lost') {
      await this.withdraw(client, paymentIntent, p.amount_cents, p.amount_cents, 'dispute-lost');
    }
    // Gagné, clos avec avertissement ou perdu : le gel tombe s'il n'y a plus de litige ouvert.
    const open = await client.query(
      `SELECT 1 FROM purchases WHERE user_id = $1 AND dispute_status = 'open'`,
      [p.user_id],
    );
    if (!open.rowCount) {
      await client.query(
        'UPDATE balances SET eclats_frozen = false, updated_at = now() WHERE user_id = $1',
        [p.user_id],
      );
    }
    console.warn(`[paiements] litige clos (${status}) pour l'achat ${p.id}`);
  }

  // -------------------------------------------------------------------------------------------
  // Historique, reçu, demande de remboursement

  async list(userId: string): Promise<PurchaseView[]> {
    const r = await this.pool.query<PurchaseRow>(
      `SELECT * FROM purchases WHERE user_id = $1 AND state <> 'failed' ORDER BY created_at DESC LIMIT 100`,
      [userId],
    );
    return r.rows.map(view);
  }

  async purchase(userId: string, id: string): Promise<PurchaseView | null> {
    if (!/^\d+$/.test(id)) return null;
    const r = await this.pool.query<PurchaseRow>(
      'SELECT * FROM purchases WHERE id = $1 AND user_id = $2',
      [id, userId],
    );
    return r.rows[0] ? view(r.rows[0]) : null;
  }

  /** Reçu : achat, confirmation du consentement, formulaire de rétractation. */
  async receipt(userId: string, id: string) {
    const p = await this.purchase(userId, id);
    if (!p || !p.fulfilledAt) return null;
    const consent = (
      await this.pool.query<{ accepted_at: Date; text_version: string }>(
        `SELECT c.accepted_at, c.text_version FROM payment_consents c
           JOIN purchases p ON p.consent_id = c.id WHERE p.id = $1`,
        [id],
      )
    ).rows[0];
    return {
      purchase: p,
      seller: this.legal,
      consent: {
        text: CONSENT_TEXT,
        version: consent?.text_version ?? CONSENT_VERSION,
        acceptedAt: consent?.accepted_at.toISOString() ?? null,
      },
      withdrawalForm: withdrawalForm(this.legal),
      // Emplacements prévus pour la facture (numéro, HT, taux) : à remplir avec un conseil.
      invoice: { number: null, amountExclTaxCents: null, taxRateBasisPoints: null },
    };
  }

  async requestRefund(userId: string, id: string): Promise<PurchaseView> {
    if (!/^\d+$/.test(id)) throw new PaymentError('not-found');
    const r = await this.pool.query<PurchaseRow>(
      `UPDATE purchases SET refund_requested_at = now(), state = 'refund_requested', updated_at = now()
        WHERE id = $1 AND user_id = $2 AND state = 'fulfilled' AND refund_requested_at IS NULL
        RETURNING *`,
      [id, userId],
    );
    const row = r.rows[0];
    if (!row) throw new PaymentError('not-refundable');
    console.warn(`[paiements] demande de remboursement pour l'achat ${row.id}`);
    return view(row);
  }

  private async sendReceipt(userId: string, p: PurchaseView): Promise<void> {
    if (!this.mailer) return;
    const user = (
      await this.pool.query<{ email: string }>('SELECT "email" FROM "user" WHERE "id" = $1', [
        userId,
      ])
    ).rows[0];
    if (!user) return;
    const link = `${this.publicUrl}/achats/${p.id}`;
    const amount = (p.amountCents / 100).toFixed(2).replace('.', ',');
    await this.mailer.send({
      to: user.email,
      subject: `Reçu ${p.receiptNumber ?? ''} — ${p.eclats} Éclats`,
      link,
      text: [
        `Reçu n° ${p.receiptNumber ?? ''}`,
        `Vendeur : ${this.legal.publisher}, ${this.legal.address}, ${this.legal.contactEmail}`,
        `Achat : ${p.eclats} Éclats (contenu numérique), ${amount} ${p.currency.toUpperCase()}`,
        `Date : ${p.fulfilledAt ?? p.createdAt}`,
        '',
        'Confirmation de ton consentement :',
        CONSENT_TEXT,
        '',
        withdrawalForm(this.legal),
        '',
        `Reçu en ligne : ${link}`,
      ].join('\n'),
    });
  }
}
