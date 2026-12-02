import type { IncomingMessage, ServerResponse } from 'node:http';
import { roomCodeSchema } from '@jeux/protocol';
import { RateLimiter } from '../rate-limit.js';
import type { JsonSender } from '../friends/routes.js';
import { InviteError, type InvitesService } from './service.js';

/**
 * Routes HTTP des invitations (session de compte obligatoire, vérifiée par l'appelant) :
 * - GET  /api/invites                      invitations reçues (24 h) et leur disponibilité ;
 * - POST /api/invites                      { code, userIds } : inviter des amis dans ma salle ;
 * - GET  /api/invites/room/:code           invitations de ma salle (file des sièges) ;
 * - POST /api/invites/:id/{accept,decline,dismiss,cancel}.
 */
export function createInvitesRoutes(service: InvitesService) {
  // Création : rafale de 10, puis 30 invitations par 10 minutes et par compte.
  const createLimiter = new RateLimiter(10, 30 / 600);
  const actionLimiter = new RateLimiter(20, 1);

  return async function handleInvites(
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
    userId: string,
    body: () => Promise<Record<string, unknown> | null>,
    sendJson: JsonSender,
  ): Promise<boolean> {
    const path = url.pathname;
    const tooMany = (): void =>
      sendJson(res, 429, {
        error: 'rate-limited',
        message: 'Trop d’invitations, patiente un peu.',
      });
    const guard = async (fn: () => Promise<unknown>): Promise<void> => {
      try {
        sendJson(res, 200, { ok: true, ...((await fn()) as object | undefined) });
      } catch (err) {
        if (!(err instanceof InviteError)) throw err;
        sendJson(res, err.code === 'not-found' ? 404 : 409, {
          error: err.code,
          message: err.message,
        });
      }
    };

    if (path === '/api/invites' && req.method === 'GET') {
      sendJson(res, 200, { received: await service.received(userId) });
      return true;
    }

    if (path === '/api/invites' && req.method === 'POST') {
      if (!createLimiter.take(userId)) return (tooMany(), true);
      const data = await body();
      const code = roomCodeSchema.safeParse(data?.['code']);
      const ids = Array.isArray(data?.['userIds'])
        ? (data['userIds'] as unknown[]).filter(
            (x): x is string => typeof x === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(x),
          )
        : [];
      if (!code.success || ids.length === 0) {
        sendJson(res, 400, { error: 'bad-request', message: 'Salle ou amis invalides.' });
        return true;
      }
      await guard(async () => ({ results: await service.create(userId, code.data, ids) }));
      return true;
    }

    const room = /^\/api\/invites\/room\/([A-Z0-9]{6})$/.exec(path);
    if (room?.[1] && req.method === 'GET') {
      const code = room[1];
      await guard(async () => ({ invites: await service.forRoom(userId, code) }));
      return true;
    }

    const action = /^\/api\/invites\/([0-9a-f-]{36})\/(accept|decline|dismiss|cancel)$/.exec(path);
    if (action?.[1] && action[2] && req.method === 'POST') {
      if (!actionLimiter.take(userId)) return (tooMany(), true);
      const id = action[1];
      const verb = action[2] as 'accept' | 'decline' | 'dismiss' | 'cancel';
      await guard(async () =>
        verb === 'accept' ? service.accept(userId, id) : service[verb](userId, id),
      );
      return true;
    }
    return false;
  };
}
