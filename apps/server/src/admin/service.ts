import { createHash, timingSafeEqual } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { anonymizeAccount } from '../accounts/routes.js';
import { CATALOG } from '../cosmetics/catalog.js';
import type { PaymentProvider } from '../payments/provider.js';

/**
 * Administration (déploiement de test). Un compte devient administrateur en présentant, une
 * fois connecté, le jeton ADMIN_BOOTSTRAP_TOKEN de l'environnement (jamais dans le dépôt) : pas
 * de promotion par adresse e-mail, puisqu'aucune adresse n'est prouvée tant qu'aucun prestataire
 * d'e-mail n'est branché.
 *
 * Un administrateur possède tous les cosmétiques et de gros soldes (octrois tracés au grand livre,
 * origine « admin ») : aucun avantage de partie n'existe, les règles restent celles du serveur.
 * Chaque action est journalisée dans admin_actions.
 */
export const ADMIN_JETONS = 1_000_000;
export const ADMIN_ECLATS = 100_000;
const MAX_CREDIT = 1_000_000;

export type AdminErrorCode =
  | 'forbidden'
  | 'bad-token'
  | 'disabled'
  | 'not-found'
  | 'invalid'
  | 'insufficient'
  | 'protected'
  | 'not-refundable'
  | 'provider';

const MESSAGES: Record<AdminErrorCode, string> = {
  forbidden: 'Réservé aux administrateurs.',
  'bad-token': 'Jeton d’administration incorrect.',
  disabled: 'Aucun jeton d’administration n’est configuré sur ce serveur.',
  'not-found': 'Introuvable.',
  invalid: 'Demande invalide.',
  insufficient: 'Le solde ne peut pas devenir négatif.',
  protected: 'Impossible sur un compte administrateur.',
  'not-refundable': 'Cet achat ne peut pas être remboursé.',
  provider: 'Le prestataire de paiement a refusé ou ne répond pas.',
};

export class AdminError extends Error {
  constructor(readonly code: AdminErrorCode) {
    super(MESSAGES[code]);
    this.name = 'AdminError';
  }
}

const digest = (s: string): Buffer => createHash('sha256').update(s).digest();

export class AdminService {
  constructor(
    private readonly pool: Pool,
    private readonly bootstrapToken: string | null,
    private readonly provider: PaymentProvider | null,
  ) {}

  async isAdmin(userId: string): Promise<boolean> {
    const r = await this.pool.query<{ role: string }>('SELECT "role" FROM "user" WHERE id = $1', [
      userId,
    ]);
    return r.rows[0]?.role === 'admin';
  }

  async requireAdmin(userId: string): Promise<void> {
    if (!(await this.isAdmin(userId))) throw new AdminError('forbidden');
  }

  /** Présentation du jeton : comparaison en temps constant, refus journalisé. */
  async claim(userId: string, token: unknown): Promise<void> {
    if (!this.bootstrapToken) throw new AdminError('disabled');
    const ok =
      typeof token === 'string' &&
      token.length > 0 &&
      timingSafeEqual(digest(token), digest(this.bootstrapToken));
    if (!ok) {
      await this.log(this.pool, userId, 'claim-refused', null, null, {});
      throw new AdminError('bad-token');
    }
    await this.promote(userId);
  }

  /** Rôle, e-mail vérifié, tous les cosmétiques, soldes complétés. Idempotent. */
  async promote(userId: string): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const u = await client.query(
        `UPDATE "user" SET "role" = 'admin', "emailVerified" = true, "updatedAt" = now()
          WHERE id = $1 AND "accountState" <> 'anonymized' RETURNING id`,
        [userId],
      );
      if (!u.rowCount) throw new AdminError('not-found');
      const ids = CATALOG.filter((i) => !i.isDefault).map((i) => i.id);
      await client.query(
        `INSERT INTO inventories (user_id, item_id, source)
           SELECT $1, unnest($2::text[]), 'admin' ON CONFLICT DO NOTHING`,
        [userId, ids],
      );
      await client.query('INSERT INTO balances (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [
        userId,
      ]);
      const b = (
        await client.query<{ jetons: number; eclats: number }>(
          'SELECT jetons, eclats FROM balances WHERE user_id = $1 FOR UPDATE',
          [userId],
        )
      ).rows[0]!;
      await this.move(client, userId, Math.max(0, ADMIN_JETONS - b.jetons), 0, 'admin-grant');
      await this.move(client, userId, 0, Math.max(0, ADMIN_ECLATS - b.eclats), 'admin-grant');
      await this.log(client, userId, 'promote', userId, null, { items: ids.length });
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async users(query: string) {
    const q = `%${query.trim().replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    const r = await this.pool.query(
      `SELECT u.id, u."displayUsername" AS pseudo, u.email, u."emailVerified" AS "emailVerified",
              u."birthYear" AS "birthYear", u."role", u."accountState" AS "accountState",
              u."createdAt" AS "createdAt", coalesce(b.jetons, 0) AS jetons,
              coalesce(b.eclats, 0) AS eclats, coalesce(b.eclats_frozen, false) AS frozen,
              (SELECT count(*)::int FROM inventories i WHERE i.user_id = u.id) AS items
         FROM "user" u LEFT JOIN balances b ON b.user_id = u.id
        WHERE $1 = '%%' OR u."displayUsername" ILIKE $1 OR u.email ILIKE $1 OR u.id = $2
        ORDER BY u."createdAt" DESC LIMIT 50`,
      [q, query.trim()],
    );
    return r.rows;
  }

  async purchases() {
    const r = await this.pool.query(
      `SELECT p.id::text AS id, p.user_id AS "userId", u."displayUsername" AS pseudo, p.sku,
              p.eclats, p.amount_cents AS "amountCents", p.state, p.receipt_number AS "receiptNumber",
              p.created_at AS "createdAt", p.refund_requested_at AS "refundRequestedAt",
              p.refunded_cents AS "refundedCents", p.dispute_status AS "disputeStatus"
         FROM purchases p JOIN "user" u ON u.id = p.user_id
        ORDER BY p.created_at DESC LIMIT 100`,
    );
    return r.rows;
  }

  async actions() {
    const r = await this.pool.query(
      `SELECT a.id::text AS id, a.action, a.target, a.details, a.created_at AS "createdAt",
              ad."displayUsername" AS admin, t."displayUsername" AS "targetPseudo"
         FROM admin_actions a JOIN "user" ad ON ad.id = a.admin_id
         LEFT JOIN "user" t ON t.id = a.target_user_id
        ORDER BY a.created_at DESC LIMIT 100`,
    );
    return r.rows;
  }

  /** Crédit (ou débit) d'un compte, tracé au grand livre (origine « admin »). */
  async credit(adminId: string, userId: string, jetons: unknown, eclats: unknown, note: unknown) {
    const j = Number(jetons ?? 0);
    const e = Number(eclats ?? 0);
    if (
      !Number.isInteger(j) ||
      !Number.isInteger(e) ||
      Math.abs(j) > MAX_CREDIT ||
      Math.abs(e) > MAX_CREDIT ||
      (j === 0 && e === 0)
    ) {
      throw new AdminError('invalid');
    }
    const reason = typeof note === 'string' && note.trim() ? note.trim().slice(0, 200) : '';
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const exists = await client.query('SELECT 1 FROM "user" WHERE id = $1', [userId]);
      if (!exists.rowCount) throw new AdminError('not-found');
      await client.query('INSERT INTO balances (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [
        userId,
      ]);
      await this.move(client, userId, j, e, 'admin-credit');
      await this.log(client, adminId, 'credit', userId, null, {
        jetons: j,
        eclats: e,
        note: reason,
      });
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      if ((err as { code?: string }).code === '23514') throw new AdminError('insufficient');
      throw err;
    } finally {
      client.release();
    }
  }

  /** Fermeture = anonymisation (même chemin que la suppression demandée par le joueur). */
  async closeAccount(adminId: string, userId: string): Promise<void> {
    if (userId === adminId || (await this.isAdmin(userId))) throw new AdminError('protected');
    const exists = await this.pool.query('SELECT 1 FROM "user" WHERE id = $1', [userId]);
    if (!exists.rowCount) throw new AdminError('not-found');
    await anonymizeAccount(this.pool, userId);
    await this.log(this.pool, adminId, 'close-account', userId, null, {});
  }

  /** Remboursement chez le prestataire ; le retrait d'Éclats suit par le webhook charge.refunded. */
  async refund(adminId: string, purchaseId: string): Promise<void> {
    if (!/^\d{1,18}$/.test(purchaseId)) throw new AdminError('not-found');
    const r = await this.pool.query<{ payment_intent_id: string | null; state: string }>(
      'SELECT payment_intent_id, state FROM purchases WHERE id = $1',
      [purchaseId],
    );
    const p = r.rows[0];
    if (!p) throw new AdminError('not-found');
    if (
      !p.payment_intent_id ||
      !['fulfilled', 'refund_requested', 'partially_refunded'].includes(p.state)
    ) {
      throw new AdminError('not-refundable');
    }
    if (!this.provider) throw new AdminError('provider');
    try {
      await this.provider.refund(p.payment_intent_id);
    } catch (err) {
      console.error('[admin] remboursement refusé :', (err as Error).message);
      throw new AdminError('provider');
    }
    await this.log(this.pool, adminId, 'refund', null, `purchase:${purchaseId}`, {});
  }

  private async move(
    client: PoolClient,
    userId: string,
    jetons: number,
    eclats: number,
    reason: string,
  ): Promise<void> {
    for (const [currency, amount] of [
      ['jetons', jetons],
      ['eclats', eclats],
    ] as const) {
      if (amount === 0) continue;
      await client.query(
        `UPDATE balances SET ${currency} = ${currency} + $2, version = version + 1, updated_at = now()
          WHERE user_id = $1`,
        [userId, amount],
      );
      await client.query(
        `INSERT INTO ledger (user_id, currency, amount, reason, origin) VALUES ($1, $2, $3, $4, 'admin')`,
        [userId, currency, amount, reason],
      );
    }
  }

  private async log(
    db: Pool | PoolClient,
    adminId: string,
    action: string,
    targetUserId: string | null,
    target: string | null,
    details: object,
  ): Promise<void> {
    await db.query(
      'INSERT INTO admin_actions (admin_id, action, target_user_id, target, details) VALUES ($1, $2, $3, $4, $5)',
      [adminId, action, targetUserId, target, JSON.stringify(details)],
    );
  }
}
