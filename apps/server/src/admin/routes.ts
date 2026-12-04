import type { IncomingMessage, ServerResponse } from 'node:http';
import type { JsonSender } from '../friends/routes.js';
import { RateLimiter } from '../rate-limit.js';
import { newAccountShopPreview } from '../cosmetics/service.js';
import { AdminError, type AdminService } from './service.js';

/**
 * Routes d'administration, session de compte obligatoire (origine vérifiée hors GET) :
 * - GET  /api/admin/me                         { admin: boolean } ;
 * - POST /api/admin/claim                      { token } : devient administrateur ;
 * le reste exige le rôle administrateur :
 * - GET  /api/admin/users?q=…                  comptes (pseudo, e-mail, soldes, objets) ;
 * - POST /api/admin/users/:id/credit           { jetons, eclats, note } ;
 * - POST /api/admin/users/:id/close            fermeture (anonymisation) ;
 * - GET  /api/admin/purchases                  achats récents ;
 * - POST /api/admin/purchases/:id/refund       remboursement chez le prestataire ;
 * - GET  /api/admin/actions                    journal des actions ;
 * - GET  /api/admin/shop-preview               boutique vue par un compte NEUF simulé, en
 *                                              lecture seule ; aucun paramètre accepté (pas
 *                                              d'identifiant de compte : jamais de « vue en tant
 *                                              que » sur un vrai joueur).
 */
export function createAdminRoutes(
  service: AdminService,
  shopPreview: () => object = newAccountShopPreview,
) {
  // Jeton : 5 essais par heure et par compte.
  const claims = new RateLimiter(5, 5 / 3600);
  const limiter = new RateLimiter(60, 2);

  return async function handleAdmin(
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
    userId: string,
    body: () => Promise<Record<string, unknown> | null>,
    sendJson: JsonSender,
  ): Promise<boolean> {
    const path = url.pathname;
    try {
      if (path === '/api/admin/me' && req.method === 'GET') {
        sendJson(res, 200, { admin: await service.isAdmin(userId) });
        return true;
      }
      if (path === '/api/admin/claim' && req.method === 'POST') {
        if (!claims.take(userId)) {
          sendJson(res, 429, {
            error: 'rate-limited',
            message: 'Trop d’essais, réessaie plus tard.',
          });
          return true;
        }
        const data = (await body()) ?? {};
        await service.claim(userId, data['token']);
        sendJson(res, 200, { admin: true });
        return true;
      }
      await service.requireAdmin(userId);
      if (!limiter.take(userId)) {
        sendJson(res, 429, { error: 'rate-limited', message: 'Trop de demandes.' });
        return true;
      }
      if (path === '/api/admin/users' && req.method === 'GET') {
        sendJson(res, 200, { users: await service.users(url.searchParams.get('q') ?? '') });
        return true;
      }
      const user = /^\/api\/admin\/users\/([A-Za-z0-9_-]{1,100})\/(credit|close)$/.exec(path);
      if (user?.[1] && user[2] && req.method === 'POST') {
        if (user[2] === 'credit') {
          const data = (await body()) ?? {};
          await service.credit(userId, user[1], data['jetons'], data['eclats'], data['note']);
        } else {
          await service.closeAccount(userId, user[1]);
        }
        sendJson(res, 200, { ok: true });
        return true;
      }
      if (path === '/api/admin/purchases' && req.method === 'GET') {
        sendJson(res, 200, { purchases: await service.purchases() });
        return true;
      }
      const refund = /^\/api\/admin\/purchases\/(\d{1,18})\/refund$/.exec(path);
      if (refund?.[1] && req.method === 'POST') {
        await service.refund(userId, refund[1]);
        sendJson(res, 200, { ok: true });
        return true;
      }
      if (path === '/api/admin/shop-preview' && req.method === 'GET') {
        if ([...url.searchParams.keys()].length > 0) {
          sendJson(res, 400, {
            error: 'invalid',
            message: 'La vue joueur simule un compte neuf : aucun paramètre accepté.',
          });
          return true;
        }
        sendJson(res, 200, shopPreview());
        return true;
      }
      if (path === '/api/admin/actions' && req.method === 'GET') {
        sendJson(res, 200, { actions: await service.actions() });
        return true;
      }
      return false;
    } catch (err) {
      if (!(err instanceof AdminError)) throw err;
      const status =
        err.code === 'forbidden' || err.code === 'bad-token'
          ? 403
          : err.code === 'not-found'
            ? 404
            : err.code === 'invalid'
              ? 400
              : err.code === 'disabled'
                ? 503
                : err.code === 'provider'
                  ? 502
                  : 409;
      sendJson(res, status, { error: err.code, message: err.message });
      return true;
    }
  };
}
