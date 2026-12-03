import { createHash, randomBytes } from 'node:crypto';
import type { Pool } from 'pg';

import { AVATARS } from './rules.js';

/**
 * Tickets WebSocket (phase 3, G2). Après une session HTTP authentifiée, l'API délivre un ticket
 * à usage unique, valable 30 s, que le client présente à l'ouverture du WebSocket
 * (`/ws?ticket=…`). Le serveur le consomme de façon atomique : un ticket expiré, déjà utilisé ou
 * inconnu est refusé (l'ouverture du WebSocket échoue en 401). Ce n'est PAS le cookie de session :
 * il ne sert qu'à l'ouverture d'une connexion.
 *
 * Seule l'empreinte SHA-256 du ticket est stockée (une fuite de la table ne donne aucun ticket
 * utilisable). Les invités n'ont pas de ticket : ils gardent l'identité d'onglet de l'étape E.
 */
export const TICKET_TTL_SECONDS = 30;

export interface TicketOwner {
  userId: string;
  pseudo: string;
  /** Avatar choisi (liste du site), montré aux autres joueurs d'une salle. */
  avatar?: string;
}

const digest = (ticket: string): string => createHash('sha256').update(ticket).digest('hex');

export async function issueTicket(pool: Pool, userId: string): Promise<string> {
  const ticket = randomBytes(32).toString('base64url');
  await pool.query(
    `INSERT INTO ws_tickets (token_hash, user_id, expires_at)
     VALUES ($1, $2, now() + make_interval(secs => $3))`,
    [digest(ticket), userId, TICKET_TTL_SECONDS],
  );
  return ticket;
}

/** Consomme un ticket ; null s'il est absent, expiré, déjà utilisé ou si le compte n'est plus actif. */
export async function consumeTicket(pool: Pool, ticket: string): Promise<TicketOwner | null> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(ticket)) return null;
  const r = await pool.query<{ userId: string; pseudo: string; avatar: string | null }>(
    `UPDATE ws_tickets t SET consumed_at = now()
       FROM "user" u
      WHERE t.token_hash = $1 AND t.consumed_at IS NULL AND t.expires_at > now()
        AND u.id = t.user_id AND u."accountState" = 'active'
     RETURNING u.id AS "userId", u."displayUsername" AS pseudo, u."avatar" AS avatar`,
    [digest(ticket)],
  );
  const row = r.rows[0];
  if (!row) return null;
  return {
    userId: row.userId,
    pseudo: row.pseudo,
    ...(row.avatar && (AVATARS as readonly string[]).includes(row.avatar)
      ? { avatar: row.avatar }
      : {}),
  };
}

/** Supprime les tickets expirés depuis plus d'une heure (appelé périodiquement). */
export async function sweepTickets(pool: Pool): Promise<number> {
  const r = await pool.query(`DELETE FROM ws_tickets WHERE expires_at < now() - interval '1 hour'`);
  return r.rowCount ?? 0;
}
