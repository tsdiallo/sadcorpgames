import type { IncomingMessage, ServerResponse } from 'node:http';
import type { JsonSender } from '../friends/routes.js';
import { RateLimiter } from '../rate-limit.js';
import { ProviderError, type SimulatorProvider } from './provider.js';
import { PaymentError, type PaymentsService } from './service.js';
import { SignatureError } from './signature.js';

/**
 * Routes des paiements (G8), session de compte obligatoire :
 * - GET  /api/payments                  configuration publique (lots, texte du consentement) ;
 * - POST /api/payments/checkout         { sku, consent: true } -> { url } (page du prestataire) ;
 * - POST /api/payments/return           { sessionId } : retour de page, même chemin que le webhook ;
 * - POST /api/payments/cancel           { purchaseId } : retour « annulé » ;
 * - GET  /api/payments/purchases        historique ; GET /api/payments/purchases/:id reçu ;
 * - POST /api/payments/purchases/:id/refund-request  demande de remboursement.
 * Simulateur (développement) : POST /api/payments/dev/:sessionId/pay, et refund / dispute.
 * Le webhook (/api/payments/webhook) est servi à part, SANS cookie (voir handleWebhookRequest).
 */
export function createPaymentsRoutes(
  service: PaymentsService,
  simulator: SimulatorProvider | null,
) {
  // Anti-fraude élémentaire : 5 créations de paiement par 10 minutes et par compte.
  const checkoutLimiter = new RateLimiter(5, 5 / 600);
  const limiter = new RateLimiter(30, 1);
  const fail = (res: ServerResponse, sendJson: JsonSender, err: unknown): boolean => {
    if (!(err instanceof PaymentError)) throw err;
    const status =
      err.code === 'not-found' || err.code === 'unknown-pack'
        ? 404
        : err.code === 'too-young' || err.code === 'email-unverified'
          ? 403
          : err.code === 'rate-limited'
            ? 429
            : err.code === 'provider'
              ? 502
              : err.code === 'disabled'
                ? 503
                : 409;
    sendJson(res, status, { error: err.code, message: err.message });
    return true;
  };

  return async function handlePayments(
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
    userId: string,
    body: () => Promise<Record<string, unknown> | null>,
    sendJson: JsonSender,
  ): Promise<boolean> {
    const path = url.pathname;
    try {
      if (path === '/api/payments' && req.method === 'GET') {
        sendJson(res, 200, service.publicConfig());
        return true;
      }
      if (!limiter.take(userId)) {
        sendJson(res, 429, {
          error: 'rate-limited',
          message: 'Trop de demandes, patiente un peu.',
        });
        return true;
      }
      if (path === '/api/payments/checkout' && req.method === 'POST') {
        const data = (await body()) ?? {};
        const sku = typeof data['sku'] === 'string' ? data['sku'] : '';
        if (!checkoutLimiter.take(userId)) {
          await service.logBlocked(userId, sku || null, 'rate-limited');
          throw new PaymentError('rate-limited');
        }
        sendJson(res, 200, await service.startCheckout(userId, sku, data['consent']));
        return true;
      }
      if (path === '/api/payments/return' && req.method === 'POST') {
        const data = (await body()) ?? {};
        const sessionId = typeof data['sessionId'] === 'string' ? data['sessionId'] : '';
        sendJson(res, 200, { purchase: await service.returnFromCheckout(userId, sessionId) });
        return true;
      }
      if (path === '/api/payments/cancel' && req.method === 'POST') {
        const data = (await body()) ?? {};
        await service.cancel(userId, String(data['purchaseId'] ?? ''));
        sendJson(res, 200, { ok: true });
        return true;
      }
      if (path === '/api/payments/purchases' && req.method === 'GET') {
        sendJson(res, 200, { purchases: await service.list(userId) });
        return true;
      }
      const one = /^\/api\/payments\/purchases\/(\d{1,18})(\/refund-request)?$/.exec(path);
      if (one?.[1] && !one[2] && req.method === 'GET') {
        const receipt = await service.receipt(userId, one[1]);
        if (!receipt) throw new PaymentError('not-found');
        sendJson(res, 200, receipt);
        return true;
      }
      if (one?.[1] && one[2] && req.method === 'POST') {
        sendJson(res, 200, { purchase: await service.requestRefund(userId, one[1]) });
        return true;
      }
      // Simulateur : « payer », « rembourser », « litige » (développement uniquement).
      const dev =
        /^\/api\/payments\/dev\/([A-Za-z0-9_]{1,80})\/(pay|refund|dispute-open|dispute-won|dispute-lost)$/.exec(
          path,
        );
      if (dev?.[1] && dev[2] && req.method === 'POST' && simulator) {
        // Une session (cs_sim_…) ou un numéro d'achat du compte (page du reçu).
        const sessionId = /^\d+$/.test(dev[1])
          ? ((await service.sessionOf(userId, dev[1])) ?? '')
          : dev[1];
        const session = simulator.session(sessionId);
        if (!session || session.metadata['accountId'] !== userId) {
          throw new PaymentError('not-found');
        }
        const intent = session.paymentIntent ?? '';
        if (dev[2] === 'pay') await simulator.pay(sessionId);
        else if (dev[2] === 'refund') await simulator.refund(intent);
        else if (dev[2] === 'dispute-open') await simulator.dispute(intent, 'created');
        else await simulator.dispute(intent, 'closed', dev[2] === 'dispute-won' ? 'won' : 'lost');
        sendJson(res, 200, { ok: true });
        return true;
      }
      return false;
    } catch (err) {
      return fail(res, sendJson, err);
    }
  };
}

/** Corps brut (pour la vérification de signature), plafonné. */
export async function readRawBody(req: IncomingMessage, limit = 512 * 1024): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const b = chunk as Buffer;
    size += b.length;
    if (size > limit) throw new SignatureError('corps trop volumineux');
    chunks.push(b);
  }
  return Buffer.concat(chunks);
}

/**
 * Webhook du prestataire : AUCUNE authentification par cookie (le prestataire ne présente pas
 * de session joueur) ; seule la signature, vérifiée sur le corps brut, fait foi. Réponse 400 si
 * elle est absente ou invalide : rien n'est crédité.
 */
export async function handleWebhookRequest(
  service: PaymentsService,
  req: IncomingMessage,
  res: ServerResponse,
  headers: Record<string, string>,
): Promise<void> {
  const reply = (status: number, body: unknown) => {
    res.writeHead(status, { ...headers, 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (req.method !== 'POST') return reply(405, { error: 'method-not-allowed' });
  if (!service.enabled) return reply(503, { error: 'disabled' });
  try {
    const raw = await readRawBody(req);
    const sig = req.headers['stripe-signature'];
    await service.handleWebhook(raw, Array.isArray(sig) ? sig[0] : sig);
    reply(200, { received: true });
  } catch (err) {
    if (
      err instanceof SignatureError ||
      err instanceof SyntaxError ||
      (err instanceof ProviderError && err.status === 400)
    ) {
      return reply(400, { error: 'invalid-signature' });
    }
    console.error('[paiements] webhook en échec :', (err as Error).message);
    reply(500, { error: 'webhook-failed' });
  }
}
