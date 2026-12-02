import type { Pool, PoolClient } from 'pg';

/**
 * Journal des événements de sécurité d'un compte (visible par le joueur dans « Mes données »).
 * Métadonnées minimales : type et date ; pas d'adresse IP, pas d'agent utilisateur.
 * Types de G1 : inscription, connexion, réinitialisation, anonymisation. Les tentatives de
 * paiement bloquées (âge) s'y ajouteront en G8.
 */
export type SecurityEventType =
  | 'sign-up'
  | 'sign-in'
  | 'password-reset'
  | 'session-revoked'
  | 'data-export'
  | 'account-anonymized';

export async function recordSecurityEvent(
  db: Pool | PoolClient,
  userId: string,
  type: SecurityEventType,
): Promise<void> {
  await db.query('INSERT INTO audit_security (user_id, type) VALUES ($1, $2)', [userId, type]);
}

export async function listSecurityEvents(
  db: Pool,
  userId: string,
  limit = 50,
): Promise<{ type: string; at: string }[]> {
  const r = await db.query<{ type: string; created_at: Date }>(
    'SELECT type, created_at FROM audit_security WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2',
    [userId, limit],
  );
  return r.rows.map((row) => ({ type: row.type, at: row.created_at.toISOString() }));
}
