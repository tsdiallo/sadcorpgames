import type { IncomingMessage, ServerResponse } from 'node:http';
import type { JsonSender } from '../friends/routes.js';
import { ANTI_FARM, ELIGIBILITY, GAME_GAINS } from './rules.js';
import type { RewardsService } from './service.js';

/**
 * Routes des gains (phase 3, G6), session de compte obligatoire, lecture seule :
 * - GET /api/rewards          soldes, succès (catalogue, progression), derniers mouvements ;
 * - GET /api/rewards/rules    barème et seuils publiés (transparence).
 * Aucune route ne crédite quoi que ce soit : seul le serveur, à la fin d'une partie qu'il a
 * arbitrée, inscrit des gains. Aucune conversion entre Jetons et Éclats n'existe.
 */
export function createRewardsRoutes(service: RewardsService) {
  return async function handleRewards(
    req: IncomingMessage,
    _res: ServerResponse,
    url: URL,
    userId: string,
    _body: () => Promise<Record<string, unknown> | null>,
    sendJson: JsonSender,
  ): Promise<boolean> {
    if (req.method !== 'GET') return false;
    if (url.pathname === '/api/rewards') {
      sendJson(_res, 200, await service.overview(userId));
      return true;
    }
    if (url.pathname === '/api/rewards/rules') {
      sendJson(_res, 200, { eligibility: ELIGIBILITY, gains: GAME_GAINS, antiFarm: ANTI_FARM });
      return true;
    }
    return false;
  };
}
