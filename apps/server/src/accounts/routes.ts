import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fromNodeHeaders, toNodeHandler } from 'better-auth/node';
import type { Pool } from 'pg';
import { clientIp, isOriginAllowed } from '../config.js';
import { RateLimiter } from '../rate-limit.js';
import { SECURITY_HEADERS } from '../static.js';
import { listSecurityEvents, recordSecurityEvent } from './audit.js';
import { AUTH_BASE_PATH, CLIENT_IP_HEADER, type Auth } from './auth.js';
import { DevMailbox, type Mailer } from './mailer.js';
import { TICKET_TTL_SECONDS, issueTicket } from './tickets.js';
import type { AccountHooks } from './hooks.js';
import { RETIRED_DISPLAY_NAME, RETIRED_PREFIX } from './rules.js';

/**
 * Routes HTTP des comptes :
 * - /api/auth/*            Better Auth (inscription, connexion, sessions, réinitialisation…) ;
 * - GET  /api/account/export           « Mes données » : export JSON complet du compte ;
 * - GET  /api/meta/auth                moyens de connexion disponibles (Google, boîte de dev) ;
 * - POST /api/account/ws-ticket        ticket WebSocket à usage unique (30 s) ;
 * - GET  /api/account/sessions         sessions ouvertes (sans jeton ni adresse IP) ;
 * - POST /api/account/sessions/revoke  révoque une session par son identifiant ;
 * - GET  /api/account/security-events  journal de sécurité du compte ;
 * - POST /api/account/delete           suppression = anonymisation (voir anonymizeAccount) ;
 * - GET  /api/players/:id              profil public minimal (pseudo, avatar) ;
 * - /api/friends…                      amis (G3), voir friends/routes.ts ;
 * - /api/invites…                      invitations entre amis (G4), voir invites/routes.ts ;
 * - /api/games…                        historique, reprise, revisionnage (G5), games/routes.ts ;
 * - /api/rewards…                      soldes et succès (G6), rewards/routes.ts ;
 * - /api/cosmetics…, GET /api/catalog    boutique, inventaire, équipement (G7) ;
 * - GET  /api/dev/mailbox?to=…         boîte de réception de développement (MAIL_TRANSPORT=dev).
 */
export interface AccountRoutesDeps {
  auth: Auth;
  /** Connexion Google configurée (affiche le bouton côté client). */
  google?: boolean;
  pool: Pool;
  mailer: Mailer;
  allowedOrigins: readonly string[];
  /** Adresse lue derrière le proxy TLS (TRUST_PROXY). */
  trustProxy?: boolean;
  /** Extensions remplies au démarrage (routes des amis, G3). */
  hooks?: AccountHooks;
}

const JSON_LIMIT = 4096;

export function createAccountRoutes({
  auth,
  google = false,
  pool,
  mailer,
  allowedOrigins,
  trustProxy = false,
  hooks = {},
}: AccountRoutesDeps) {
  const authHandler = toNodeHandler(auth);
  const perUser = new RateLimiter(5, 5 / 3600); // export, suppression : 5 par heure
  const perIp = new RateLimiter(30, 30 / 60); // profils publics, boîte de dev : 30 par minute
  const tickets = new RateLimiter(30, 30 / 60); // tickets WebSocket : 30 par minute et par compte

  const sessionOf = async (req: IncomingMessage) =>
    auth.api.getSession({ headers: fromNodeHeaders(req.headers) });

  /** Retourne true si la requête a été prise en charge. */
  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const url = new URL(req.url ?? '/', 'http://local');
    const path = url.pathname;
    const ip = clientIp(req, trustProxy);

    if (path === AUTH_BASE_PATH || path.startsWith(`${AUTH_BASE_PATH}/`)) {
      // L'IP vue par les limites de débit de Better Auth est celle de la connexion TCP, posée
      // ici ; un en-tête du même nom envoyé par le client est écrasé.
      req.headers[CLIENT_IP_HEADER] = ip;
      await authHandler(req, res);
      return true;
    }

    if (path === '/api/dev/mailbox' && req.method === 'GET') {
      if (!(mailer instanceof DevMailbox)) return (notFound(res), true);
      if (!perIp.take(`mailbox:${ip}`)) return (tooMany(res), true);
      sendJson(res, 200, { messages: mailer.list(url.searchParams.get('to') ?? undefined) });
      return true;
    }

    if (path === '/api/catalog' && req.method === 'GET' && hooks.publicCatalog) {
      if (!perIp.take(`catalog:${ip}`)) return (tooMany(res), true);
      sendJson(res, 200, await hooks.publicCatalog());
      return true;
    }

    if (path === '/api/meta/auth' && req.method === 'GET') {
      sendJson(res, 200, { google, devMailbox: mailer instanceof DevMailbox });
      return true;
    }

    const player = /^\/api\/players\/([A-Za-z0-9_-]{1,64})$/.exec(path);
    if (player && req.method === 'GET') {
      if (!perIp.take(`players:${ip}`)) return (tooMany(res), true);
      const r = await pool.query<{ id: string; displayUsername: string; avatar: string }>(
        'SELECT "id", "displayUsername", "avatar" FROM "user" WHERE "id" = $1',
        [player[1]],
      );
      const row = r.rows[0];
      if (!row) return (notFound(res), true);
      sendJson(res, 200, { id: row.id, pseudo: row.displayUsername, avatar: row.avatar });
      return true;
    }

    const friendsPath = path === '/api/friends' || path.startsWith('/api/friends/');
    const invitesPath = path === '/api/invites' || path.startsWith('/api/invites/');
    const gamesPath = path === '/api/games' || path.startsWith('/api/games/');
    const rewardsPath = path === '/api/rewards' || path.startsWith('/api/rewards/');
    const cosmeticsPath = path === '/api/cosmetics' || path.startsWith('/api/cosmetics/');
    const paymentsPath = path === '/api/payments' || path.startsWith('/api/payments/');
    const adminPath = path.startsWith('/api/admin/');
    if (
      !path.startsWith('/api/account/') &&
      !friendsPath &&
      !invitesPath &&
      !gamesPath &&
      !rewardsPath &&
      !cosmeticsPath &&
      !paymentsPath &&
      !adminPath
    ) {
      return false;
    }

    const session = await sessionOf(req);
    if (!session) {
      sendJson(res, 401, { error: 'unauthenticated', message: 'Connexion requise.' });
      return true;
    }
    const userId = session.user.id;

    if (
      friendsPath ||
      invitesPath ||
      gamesPath ||
      rewardsPath ||
      cosmeticsPath ||
      paymentsPath ||
      adminPath
    ) {
      if (
        req.method !== 'GET' &&
        !isOriginAllowed(req.headers.origin, req.headers.host, allowedOrigins)
      ) {
        sendJson(res, 403, { error: 'forbidden-origin', message: 'Origine refusée.' });
        return true;
      }
      const handler = friendsPath
        ? hooks.friends
        : invitesPath
          ? hooks.invites
          : gamesPath
            ? hooks.games
            : rewardsPath
              ? hooks.rewards
              : cosmeticsPath
                ? hooks.cosmetics
                : paymentsPath
                  ? hooks.payments
                  : hooks.admin;
      if (handler && (await handler(req, res, url, userId, () => readJson(req), sendJson)))
        return true;
      return (notFound(res), true);
    }

    if (path === '/api/account/ws-ticket' && req.method === 'POST') {
      if (!isOriginAllowed(req.headers.origin, req.headers.host, allowedOrigins)) {
        sendJson(res, 403, { error: 'forbidden-origin', message: 'Origine refusée.' });
        return true;
      }
      if (!tickets.take(userId)) return (tooMany(res), true);
      sendJson(res, 200, {
        ticket: await issueTicket(pool, userId),
        expiresIn: TICKET_TTL_SECONDS,
      });
      return true;
    }

    if (path === '/api/account/sessions' && req.method === 'GET') {
      const r = await pool.query<{
        id: string;
        createdAt: Date;
        updatedAt: Date;
        expiresAt: Date;
        userAgent: string | null;
      }>(
        `SELECT "id", "createdAt", "updatedAt", "expiresAt", "userAgent" FROM "session"
          WHERE "userId" = $1 AND "expiresAt" > now() ORDER BY "updatedAt" DESC`,
        [userId],
      );
      sendJson(res, 200, {
        sessions: r.rows.map((row) => ({
          id: row.id,
          current: row.id === session.session.id,
          createdAt: row.createdAt.toISOString(),
          lastActiveAt: row.updatedAt.toISOString(),
          expiresAt: row.expiresAt.toISOString(),
          device: describeUserAgent(row.userAgent),
        })),
      });
      return true;
    }

    if (path === '/api/account/sessions/revoke' && req.method === 'POST') {
      if (!isOriginAllowed(req.headers.origin, req.headers.host, allowedOrigins)) {
        sendJson(res, 403, { error: 'forbidden-origin', message: 'Origine refusée.' });
        return true;
      }
      const body = await readJson(req);
      const id = typeof body?.['id'] === 'string' ? body['id'] : '';
      const r = await pool.query('DELETE FROM "session" WHERE "id" = $1 AND "userId" = $2', [
        id,
        userId,
      ]);
      if (!r.rowCount) return (notFound(res), true);
      await recordSecurityEvent(pool, userId, 'session-revoked');
      sendJson(res, 200, { ok: true, current: id === session.session.id });
      return true;
    }

    if (path === '/api/account/security-events' && req.method === 'GET') {
      sendJson(res, 200, { events: await listSecurityEvents(pool, userId) });
      return true;
    }

    if (path === '/api/account/export' && req.method === 'GET') {
      if (!perUser.take(`export:${userId}`)) return (tooMany(res), true);
      await recordSecurityEvent(pool, userId, 'data-export');
      const data = await exportAccount(pool, userId);
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="mes-donnees.json"',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify(data, null, 2));
      return true;
    }

    if (path === '/api/account/delete' && req.method === 'POST') {
      if (!isOriginAllowed(req.headers.origin, req.headers.host, allowedOrigins)) {
        sendJson(res, 403, { error: 'forbidden-origin', message: 'Origine refusée.' });
        return true;
      }
      if (!perUser.take(`delete:${userId}`)) return (tooMany(res), true);
      const body = await readJson(req);
      const pseudo = String(session.user['displayUsername'] ?? session.user.name);
      if (!body || body['confirm'] !== pseudo) {
        sendJson(res, 400, {
          error: 'confirmation',
          message: 'Pour confirmer, recopie exactement ton pseudo.',
        });
        return true;
      }
      await anonymizeAccount(pool, userId);
      // Efface le cookie de session côté navigateur (la session n'existe plus en base).
      res.setHeader('Set-Cookie', [
        'jeux.session_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax',
        '__Secure-jeux.session_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure',
      ]);
      sendJson(res, 200, { ok: true });
      return true;
    }

    notFound(res);
    return true;
  };
}

/**
 * Export « Mes données » : profil, préférences, sessions, moyens de connexion (sans mot de
 * passe ni jeton), journal de sécurité, écritures d'achat. Les rubriques des étapes suivantes
 * (amis, parties, inventaire, soldes) sont présentes et vides tant qu'elles n'existent pas.
 */
export async function exportAccount(pool: Pool, userId: string): Promise<Record<string, unknown>> {
  const user = (
    await pool.query(
      `SELECT "id", "displayUsername" AS pseudo, "email", "emailVerified", "birthYear",
              "statusVisibility", "theme", "reducedMotion", "avatar", "createdAt", "accountState"
         FROM "user" WHERE "id" = $1`,
      [userId],
    )
  ).rows[0] as Record<string, unknown> | undefined;
  const sessions = (
    await pool.query(
      `SELECT "createdAt", "expiresAt", "ipAddress", "userAgent" FROM "session"
        WHERE "userId" = $1 ORDER BY "createdAt" DESC`,
      [userId],
    )
  ).rows;
  const accounts = (
    await pool.query(
      `SELECT "providerId", "createdAt" FROM "account" WHERE "userId" = $1 ORDER BY "createdAt"`,
      [userId],
    )
  ).rows;
  const purchases = (
    await pool.query(
      `SELECT sku, provider, eclats, amount_cents, currency, state, receipt_number, created_at,
              fulfilled_at, refund_requested_at, refunded_cents, eclats_withdrawn, dispute_status
         FROM purchases WHERE user_id = $1 ORDER BY created_at`,
      [userId],
    )
  ).rows;
  return {
    exportedAt: new Date().toISOString(),
    format: 'salle-de-jeux-3d/export/v1',
    profile: user ?? null,
    sessions,
    signInMethods: accounts.map((a: { providerId: string; createdAt: Date }) => ({
      method: a.providerId === 'credential' ? 'email-password' : a.providerId,
      since: a.createdAt,
    })),
    securityEvents: await listSecurityEvents(pool, userId, 1000),
    purchases,
    // G8 : consentements journalisés et tentatives de paiement refusées (aucune donnée carte).
    paymentConsents: (
      await pool.query(
        `SELECT sku, text_version AS "textVersion", accepted_at AS "acceptedAt"
           FROM payment_consents WHERE user_id = $1 ORDER BY accepted_at`,
        [userId],
      )
    ).rows,
    paymentAttemptsBlocked: (
      await pool.query(
        `SELECT sku, reason, created_at AS "at" FROM payment_attempts_blocked
          WHERE user_id = $1 ORDER BY created_at`,
        [userId],
      )
    ).rows,
    friends: (
      await pool.query(
        `SELECT u."displayUsername" AS pseudo, f.state, f.created_at AS "requestedAt",
                f.accepted_at AS "acceptedAt", (f.requester_id = $1) AS "sentByMe"
           FROM friendships f JOIN "user" u
             ON u.id = CASE WHEN f.user_low = $1 THEN f.user_high ELSE f.user_low END
          WHERE f.user_low = $1 OR f.user_high = $1`,
        [userId],
      )
    ).rows,
    balances: (await pool.query('SELECT jetons, eclats FROM balances WHERE user_id = $1', [userId]))
      .rows[0] ?? { jetons: 0, eclats: 0 },
    progress: (await pool.query('SELECT xp FROM user_progress WHERE user_id = $1', [userId]))
      .rows[0] ?? { xp: 0 },
    ledger: (
      await pool.query(
        `SELECT currency, amount, reason, origin, game_id AS "gameId", achievement_id AS "achievementId",
                created_at AS "at" FROM ledger WHERE user_id = $1 ORDER BY id`,
        [userId],
      )
    ).rows,
    cosmetics: {
      inventory: (
        await pool.query(
          `SELECT item_id AS "itemId", source, acquired_at AS "acquiredAt" FROM inventories
            WHERE user_id = $1 ORDER BY acquired_at`,
          [userId],
        )
      ).rows,
      loadout: (
        await pool.query('SELECT slot, item_id AS "itemId" FROM loadouts WHERE user_id = $1', [
          userId,
        ])
      ).rows,
    },
    achievements: (
      await pool.query(
        `SELECT achievement_id AS id, unlocked_at AS "unlockedAt" FROM user_achievements
          WHERE user_id = $1 ORDER BY unlocked_at`,
        [userId],
      )
    ).rows,
    blockedPlayers: (
      await pool.query(
        `SELECT u."displayUsername" AS pseudo, b.created_at AS since FROM user_blocks b
           JOIN "user" u ON u.id = b.blocked_id WHERE b.blocker_id = $1`,
        [userId],
      )
    ).rows,
    games: [],
  };
}

/**
 * Suppression de compte = anonymisation, dans une transaction :
 * - pseudo remplacé par « Joueur retiré » (identifiant interne aléatoire « retire_… ») ;
 * - e-mail, année de naissance et préférences effacés ;
 * - tous les moyens de connexion (mot de passe, Google) et toutes les sessions supprimés,
 *   et le compte marqué « anonymized » : plus aucune connexion possible ;
 * - journal de sécurité purgé (il ne garde que la trace de l'anonymisation).
 * Conservé : la ligne du compte (les parties des adversaires et les écritures d'achat y
 * renvoient) et les écritures d'achat, dont la durée de conservation légale reste à confirmer.
 */
export async function anonymizeAccount(pool: Pool, userId: string): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const handle = `${RETIRED_PREFIX}${randomBytes(6).toString('hex')}`;
    await client.query(
      `UPDATE "user" SET "name" = $2, "displayUsername" = $2, "username" = $3,
              "email" = $4, "emailVerified" = false, "image" = NULL, "birthYear" = 0,
              "statusVisibility" = 'invisible', "theme" = 'dark', "reducedMotion" = false,
              "avatar" = 'pion', "accountState" = 'anonymized', "anonymizedAt" = now(),
              "updatedAt" = now()
        WHERE "id" = $1`,
      [userId, RETIRED_DISPLAY_NAME, handle, `${handle}@anonyme.invalid`],
    );
    await client.query('DELETE FROM "account" WHERE "userId" = $1', [userId]);
    await client.query('DELETE FROM "session" WHERE "userId" = $1', [userId]);
    await client.query('DELETE FROM audit_security WHERE user_id = $1', [userId]);
    // Amis, demandes, blocages et journal anti-spam : supprimés (ils n'ont plus d'objet).
    await client.query('DELETE FROM friendships WHERE user_low = $1 OR user_high = $1', [userId]);
    await client.query('DELETE FROM user_blocks WHERE blocker_id = $1 OR blocked_id = $1', [
      userId,
    ]);
    await client.query('DELETE FROM friend_request_log WHERE sender_id = $1 OR receiver_id = $1', [
      userId,
    ]);
    // Succès : effacés. Le grand livre et le solde sont conservés (écritures append-only, et
    // écritures d'achat légalement requises en G8).
    await client.query('DELETE FROM user_achievements WHERE user_id = $1', [userId]);
    await client.query('DELETE FROM room_invites WHERE inviter_id = $1 OR invitee_id = $1', [
      userId,
    ]);
    await client.query('DELETE FROM friend_refusals WHERE sender_id = $1 OR receiver_id = $1', [
      userId,
    ]);
    await recordSecurityEvent(client, userId, 'account-anonymized');
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Résumé lisible d'un agent utilisateur (navigateur et système), sans version précise. */
export function describeUserAgent(ua: string | null): string {
  if (!ua) return 'Appareil inconnu';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'Navigateur';
  const os = /Android/.test(ua)
    ? 'Android'
    : /iPhone|iPad/.test(ua)
      ? 'iOS'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Mac OS/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : 'système inconnu';
  return `${browser} sur ${os}`;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

function notFound(res: ServerResponse): void {
  sendJson(res, 404, { error: 'not-found' });
}

function tooMany(res: ServerResponse): void {
  sendJson(res, 429, { error: 'rate-limited', message: 'Trop de demandes, réessaie plus tard.' });
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > JSON_LIMIT) return null;
    chunks.push(chunk as Buffer);
  }
  try {
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
