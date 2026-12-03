import type { IncomingMessage, ServerResponse } from 'node:http';
import type { JsonSender } from '../friends/routes.js';
import { RateLimiter } from '../rate-limit.js';
import { SLOTS, type Slot } from './catalog.js';
import { ShopError, type CosmeticsService } from './service.js';

/**
 * Routes des cosmétiques (phase 3, G7), session de compte obligatoire :
 * - GET  /api/cosmetics            catalogue (toutes saisons), possession, équipement, soldes ;
 * - POST /api/cosmetics/buy        { itemId, currency: 'jetons' | 'eclats' } ;
 * - POST /api/cosmetics/equip      { slot, itemId | null }.
 * Le catalogue seul (sans compte) est servi par GET /api/catalog (voir index).
 */
export function createCosmeticsRoutes(
  service: CosmeticsService,
  balance: (userId: string) => Promise<{ jetons: number; eclats: number }>,
) {
  const limiter = new RateLimiter(20, 1);
  return async function handleCosmetics(
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
    userId: string,
    body: () => Promise<Record<string, unknown> | null>,
    sendJson: JsonSender,
  ): Promise<boolean> {
    const path = url.pathname;
    if (path === '/api/cosmetics' && req.method === 'GET') {
      sendJson(res, 200, {
        ...(await service.catalog(userId)),
        loadout: await service.loadout(userId),
        balance: await balance(userId),
      });
      return true;
    }
    const action = /^\/api\/cosmetics\/(buy|equip)$/.exec(path)?.[1];
    if (!action || req.method !== 'POST') return false;
    if (!limiter.take(userId)) {
      sendJson(res, 429, { error: 'rate-limited', message: 'Trop de demandes, patiente un peu.' });
      return true;
    }
    const data = (await body()) ?? {};
    try {
      if (action === 'buy') {
        const currency =
          data['currency'] === 'eclats'
            ? 'eclats'
            : data['currency'] === 'jetons'
              ? 'jetons'
              : null;
        if (!currency || typeof data['itemId'] !== 'string') {
          sendJson(res, 400, { error: 'bad-request', message: 'Objet ou monnaie invalide.' });
          return true;
        }
        sendJson(res, 200, { ok: true, ...(await service.buy(userId, data['itemId'], currency)) });
        return true;
      }
      const slot = data['slot'] as Slot;
      const itemId = data['itemId'];
      if (!SLOTS.includes(slot) || (itemId !== null && typeof itemId !== 'string')) {
        sendJson(res, 400, { error: 'bad-request', message: 'Emplacement ou objet invalide.' });
        return true;
      }
      sendJson(res, 200, { ok: true, loadout: await service.equip(userId, slot, itemId) });
    } catch (err) {
      if (!(err instanceof ShopError)) throw err;
      sendJson(res, err.code === 'not-found' ? 404 : 409, {
        error: err.code,
        message: err.message,
      });
    }
    return true;
  };
}
