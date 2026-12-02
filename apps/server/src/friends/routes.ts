import type { IncomingMessage, ServerResponse } from 'node:http';
import { RateLimiter } from '../rate-limit.js';
import type { PresenceHub } from './presence.js';
import { FriendError, type FriendsService } from './service.js';

/**
 * Routes HTTP des amis (session de compte obligatoire, vérifiée par l'appelant) :
 * - GET  /api/friends                 amis (avec statut visible), demandes reçues et envoyées, bloqués ;
 * - GET  /api/friends/search?q=…      recherche par pseudo (3 caractères min., limitée en débit) ;
 * - POST /api/friends/{request,accept,decline,cancel,remove,block,unblock}  { userId }.
 */
export interface FriendsRoutesDeps {
  service: FriendsService;
  presence: PresenceHub;
}

export type JsonSender = (res: ServerResponse, status: number, body: unknown) => void;

const ACTIONS = ['request', 'accept', 'decline', 'cancel', 'remove', 'block', 'unblock'] as const;
type Action = (typeof ACTIONS)[number];

export function createFriendsRoutes({ service, presence }: FriendsRoutesDeps) {
  // Recherche : rafale de 5, puis 10 par minute et par compte.
  const searchLimiter = new RateLimiter(5, 10 / 60);
  // Actions (demandes, blocages…) : rafale de 20, puis 60 par minute et par compte.
  const actionLimiter = new RateLimiter(20, 1);

  return async function handleFriends(
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
    userId: string,
    body: () => Promise<Record<string, unknown> | null>,
    sendJson: JsonSender,
  ): Promise<boolean> {
    const path = url.pathname;
    const tooMany = (): void =>
      sendJson(res, 429, { error: 'rate-limited', message: 'Trop de demandes, patiente un peu.' });

    if (path === '/api/friends' && req.method === 'GET') {
      const lists = await service.lists(userId);
      const statuses = await presence.visibleToMany(
        userId,
        lists.friends.map((f) => f.id),
      );
      sendJson(res, 200, {
        ...lists,
        friends: lists.friends.map((f, i) => ({ ...f, ...statuses[i] })),
      });
      return true;
    }

    if (path === '/api/friends/search' && req.method === 'GET') {
      if (!searchLimiter.take(userId)) return (tooMany(), true);
      try {
        const results = await service.search(userId, url.searchParams.get('q') ?? '');
        const statuses = await presence.visibleToMany(
          userId,
          results.map((r) => r.id),
        );
        sendJson(res, 200, { results: results.map((r, i) => ({ ...r, ...statuses[i] })) });
      } catch (err) {
        if (!(err instanceof FriendError)) throw err;
        sendJson(res, 400, { error: err.code, message: err.message });
      }
      return true;
    }

    const action = /^\/api\/friends\/([a-z]+)$/.exec(path)?.[1] as Action | undefined;
    if (action && ACTIONS.includes(action) && req.method === 'POST') {
      if (!actionLimiter.take(userId)) return (tooMany(), true);
      const data = await body();
      const other = typeof data?.['userId'] === 'string' ? data['userId'] : '';
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(other)) {
        sendJson(res, 400, { error: 'bad-request', message: 'Joueur invalide.' });
        return true;
      }
      try {
        let result: string = 'ok';
        if (action === 'request') result = await service.request(userId, other);
        else await service[action](userId, other);
        presence.relationChanged(userId, other);
        sendJson(res, 200, { ok: true, result });
      } catch (err) {
        if (!(err instanceof FriendError)) throw err;
        sendJson(res, err.code === 'not-found' ? 404 : 400, {
          error: err.code,
          message: err.message,
        });
      }
      return true;
    }
    return false;
  };
}
