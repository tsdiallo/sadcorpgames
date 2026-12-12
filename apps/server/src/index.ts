import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { MAX_MESSAGE_BYTES, TIMINGS } from '@jeux/protocol';
import { WebSocketServer } from 'ws';
import { startAccounts } from './accounts/index.js';
import { ChessRoom } from './chess-room.js';
import { consumeTicket, sweepTickets } from './accounts/tickets.js';
import { ConfigError, clientIp, isOriginAllowed, loadAuthConfig, loadConfig } from './config.js';
import { createChatReportStore } from './chat/reports.js';
import { createGameStore } from './games/record.js';
import { restoreActiveGames } from './games/restore.js';
import { createWaitingStore, restoreWaitingRooms } from './games/waiting.js';
import { createGamesRoutes } from './games/routes.js';
import { createRewardsRoutes } from './rewards/routes.js';
import { createCosmeticsRoutes } from './cosmetics/routes.js';
import { CosmeticsService } from './cosmetics/service.js';
import { RewardsService } from './rewards/service.js';
import { buildPacks } from './payments/catalog.js';
import { createAdminRoutes } from './admin/routes.js';
import { AdminService } from './admin/service.js';
import { loadPaymentsConfig } from './payments/config.js';
import { loadLegalIdentity } from './payments/legal.js';
import { SimulatorProvider, StripeProvider, type PaymentProvider } from './payments/provider.js';
import { createPaymentsRoutes, handleWebhookRequest } from './payments/routes.js';
import { PaymentsService } from './payments/service.js';
import { PresenceHub } from './friends/presence.js';
import { createFriendsRoutes } from './friends/routes.js';
import { FriendsService } from './friends/service.js';
import { createInvitesRoutes } from './invites/routes.js';
import { InvitesService } from './invites/service.js';
import type { AccountHooks } from './accounts/hooks.js';
import { ClientConnection } from './connection.js';
import { createReadinessProbe, drainServer } from './lifecycle.js';
import { LudoRoom } from './ludo-room.js';
import { createGameLimiter, createRoomLimiter } from './rate-limit.js';
import { RoomRegistry } from './rooms.js';
import { SECURITY_HEADERS, createStaticHandler } from './static.js';
import { roomPreviewHtml } from './preview.js';

/**
 * Serveur de jeu en LAN (étape E) : un seul processus Node sert
 * - le build statique du front (si WEB_DIST est défini), avec repli SPA ;
 * - GET /health (processus), /ready (PostgreSQL et disponibilité du serveur) ;
 * - le WebSocket /ws (origine vérifiée, messages limités en taille et en débit) ;
 * - les comptes (phase 3) : /api/auth/* (Better Auth) et /api/account/*, sur PostgreSQL.
 * Les salles persistées sont restaurées avant l’ouverture du port.
 */
const config = loadConfig();
let authConfig;
try {
  authConfig = loadAuthConfig();
} catch (err) {
  if (err instanceof ConfigError) {
    console.error(`[config] ${err.message}`);
    process.exit(1);
  }
  throw err;
}
const hooks: AccountHooks = {};
let paymentsConfig;
try {
  paymentsConfig = loadPaymentsConfig(process.env, authConfig.baseUrl);
} catch (err) {
  if (err instanceof ConfigError) {
    console.error(`[config] ${err.message}`);
    process.exit(1);
  }
  throw err;
}
const accounts = await startAccounts(
  authConfig,
  config.allowedOrigins,
  config.trustProxy,
  hooks,
).catch((err: unknown) => {
  console.error(`[db] démarrage impossible : ${(err as Error).message}`);
  process.exit(1);
});
// Gains et succès (G6) : calculés à la fin de chaque partie arbitrée, puis notifiés au joueur.
const rewards = new RewardsService(accounts.pool, (userId, message) =>
  presence.notify(userId, message),
);
const gameStore = createGameStore(accounts.pool, (record) => rewards.processGame(record));
// Amis et présence (G3) : la présence lit dans le registre si un compte est en partie.
const friendsService = new FriendsService(accounts.pool);
const presence: PresenceHub = new PresenceHub(accounts.pool, friendsService, (userId) =>
  registry.activeGameOf(userId),
);
const waitingStore = createWaitingStore(accounts.pool);
const registry = new RoomRegistry(
  (code, game, options) =>
    game === 'chess' ? new ChessRoom(code, options) : new LudoRoom(code, options),
  gameStore,
  (userIds) => presence.changed(userIds),
  waitingStore,
);
// Chat (lot 4) : signalements gardés 30 jours au plus, purgés au démarrage puis toutes les 6 h.
const chatReports = createChatReportStore(accounts.pool);
registry.chatReports = chatReports;
const purgeReports = (): void => {
  chatReports.purge().then(
    (n) => n && console.log(`[signalements] ${n} signalement(s) expiré(s) effacé(s).`),
    (err: unknown) => console.error(`[signalements] purge impossible : ${(err as Error).message}`),
  );
};
purgeReports();
setInterval(purgeReports, 6 * 60 * 60_000).unref();
hooks.friends = createFriendsRoutes({ service: friendsService, presence });
hooks.onUserUpdated = (userId) => presence.changed([userId]);
// Parties entre amis (G4).
const invites = new InvitesService(accounts.pool, registry, presence, friendsService);
hooks.invites = createInvitesRoutes(invites);
hooks.games = createGamesRoutes(accounts.pool, registry);
hooks.rewards = createRewardsRoutes(rewards);
// Cosmétiques (G7) : boutique contre Jetons et Éclats gagnés, inventaire, équipement.
const cosmetics = new CosmeticsService(accounts.pool);
hooks.cosmetics = createCosmeticsRoutes(cosmetics, (userId) => rewards.balance(userId));
hooks.publicCatalog = () => cosmetics.catalog(null);
// Paiements réels (G8) : Stripe Checkout, ou le simulateur en développement.
const simulator =
  paymentsConfig.provider === 'simulator' ? new SimulatorProvider(paymentsConfig.publicUrl) : null;
const provider: PaymentProvider | null =
  paymentsConfig.provider === 'stripe' && paymentsConfig.stripe
    ? new StripeProvider(
        paymentsConfig.stripe.secretKey,
        paymentsConfig.stripe.webhookSecret,
        paymentsConfig.stripe.apiBase,
      )
    : simulator;
const payments = new PaymentsService(
  accounts.pool,
  provider,
  buildPacks(paymentsConfig.pricesCents),
  paymentsConfig.publicUrl,
  loadLegalIdentity(),
  accounts.mailer,
);
// Le simulateur livre ses webhooks signés au même point d'entrée que Stripe.
if (simulator) simulator.deliver = (raw, sig) => payments.handleWebhook(raw, sig);
hooks.payments = createPaymentsRoutes(payments, simulator);
// Administration : jeton d'amorçage dans l'environnement seulement (jamais dans le dépôt).
const adminToken = process.env['ADMIN_BOOTSTRAP_TOKEN']?.trim() ?? '';
hooks.admin = createAdminRoutes(
  new AdminService(accounts.pool, adminToken.length >= 24 ? adminToken : null, provider),
);
if (adminToken && adminToken.length < 24) {
  console.warn('[admin] ADMIN_BOOTSTRAP_TOKEN ignoré : 24 caractères minimum.');
}
console.log(`[paiements] prestataire : ${provider?.name ?? 'aucun (désactivé)'}`);
// Reprise (G5) : les parties en cours persistées sont recréées ; leurs joueurs y reviennent.
const restored = await restoreActiveGames(accounts.pool, registry);
if (restored.restored || restored.closed) {
  console.log(
    `[parties] ${restored.restored} partie(s) en cours reprise(s), ${restored.closed} close(s) (plus de 24 h).`,
  );
}
// Salles d'attente (lot en ligne 1) : le lien partagé reste valable après un redémarrage.
const waitingRestored = await restoreWaitingRooms(accounts.pool, registry);
if (waitingRestored) console.log(`[salles] ${waitingRestored} salle(s) d'attente reprise(s).`);
const limits = { game: createGameLimiter(), rooms: createRoomLimiter() };
// Lot 3 : aperçu des liens d'invitation (Open Graph), sans jamais rejoindre la salle.
const previewLookup = {
  inviterName: (game: 'chess' | 'ludo', code: string) => {
    const room = registry.get(code);
    return room && room.game === game ? room.inviterName() : null;
  },
};
const serveStatic = config.webDist
  ? createStaticHandler(config.webDist, (html, pathname, req) =>
      roomPreviewHtml(html, pathname, req, previewLookup),
    )
  : null;
const startedAt = Date.now();
let shuttingDown = false;
const databaseReady = createReadinessProbe(() => accounts.pool.query('SELECT 1'));

const server = createServer((req, res) => {
  void route(req, res).catch((err: unknown) => {
    console.error('[http] erreur', (err as Error).message);
    if (!res.headersSent) {
      res.writeHead(500, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
    }
    res.end('Erreur interne');
  });
});

async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.url === '/ready' || shuttingDown) {
    const ready = !shuttingDown && (await databaseReady()) && !shuttingDown;
    res.writeHead(ready ? 200 : 503, {
      ...SECURITY_HEADERS,
      'Cache-Control': 'no-store',
      'Content-Type': 'application/json',
    });
    res.end(JSON.stringify({ status: ready ? 'ready' : 'unavailable' }));
    return;
  }
  // Webhook du prestataire : avant toute authentification par cookie (corps brut, signature).
  if (req.url === '/api/payments/webhook') {
    await handleWebhookRequest(payments, req, res, SECURITY_HEADERS);
    return;
  }
  // Identité de l'éditeur pour les pages légales (publique, sans compte).
  if (req.url === '/api/legal' && req.method === 'GET') {
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json' });
    res.end(JSON.stringify(payments.legalInfo()));
    return;
  }
  if (req.url?.startsWith('/api/')) {
    if (await accounts.handle(req, res)) return;
    res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'application/json' });
    res.end('{"error":"not-found"}');
    return;
  }
  if (req.url === '/health') {
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        status: 'ok',
        rooms: registry.size,
        uptime: Math.round((Date.now() - startedAt) / 1000),
      }),
    );
    return;
  }
  if (serveStatic && (req.method === 'GET' || req.method === 'HEAD')) {
    void serveStatic(req, res);
    return;
  }
  res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Introuvable');
}

const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
const connections = new Set<ClientConnection>();

server.on('upgrade', (req: IncomingMessage, socket, head) => {
  void upgrade(req, socket, head).catch(() => refuse(socket, '500 Internal Server Error'));
});

function refuse(socket: Duplex, status: string): void {
  socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

/**
 * Ouverture d'un WebSocket. Sans paramètre `ticket` : invité (identité d'onglet de l'étape E).
 * Avec `ticket` : il doit être valide (usage unique, 30 s), sinon refus 401 — jamais de repli
 * silencieux en invité.
 */
async function upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
  if (shuttingDown) return refuse(socket, '503 Service Unavailable');
  const url = new URL(req.url ?? '/', 'http://local');
  if (
    url.pathname !== '/ws' ||
    !isOriginAllowed(req.headers.origin, req.headers.host, config.allowedOrigins)
  ) {
    return refuse(socket, '403 Forbidden');
  }
  const ticket = url.searchParams.get('ticket');
  // Version du protocole du client : absente pour un client d'avant le versionnage.
  const v = url.searchParams.get('v');
  const protocol = v !== null && /^\d{1,4}$/.test(v) ? Number(v) : null;
  let account: {
    userId: string;
    pseudo: string;
    avatar?: string;
    cosmetics?: { chessSet?: string; ludoTokens?: string };
  } | null = null;
  if (ticket !== null) {
    const owner = await consumeTicket(accounts.pool, ticket);
    if (!owner) return refuse(socket, '401 Unauthorized');
    // G7 : ce que les autres joueurs verront de lui (set, pions), lu une fois à la connexion.
    account = { ...owner, cosmetics: await cosmetics.publicCosmetics(owner.userId) };
  }
  if (shuttingDown) return refuse(socket, '503 Service Unavailable');
  wss.handleUpgrade(req, socket, head, (ws) => {
    const ip = clientIp(req, config.trustProxy);
    const conn = new ClientConnection(ws, ip, registry, limits, account, protocol);
    connections.add(conn);
    if (account) presence.add(account.userId, conn);
    ws.on('message', (data, isBinary) => {
      if (shuttingDown) return;
      if (isBinary) return ws.close(1003, 'Texte uniquement');
      conn.receive(data.toString());
    });
    ws.on('close', () => {
      connections.delete(conn);
      if (shuttingDown) return;
      conn.closed();
      if (account) presence.remove(account.userId, conn);
    });
    ws.on('error', () => ws.terminate());
  });
}

const pingTimer = setInterval(() => {
  for (const c of connections) c.ping();
}, TIMINGS.pingInterval);
const sweepTimer = setInterval(() => {
  registry.sweep();
  limits.game.sweep();
  limits.rooms.sweep();
  void sweepTickets(accounts.pool).catch(() => {});
  void friendsService.sweep().catch(() => {});
}, 30_000);

server.listen(config.port, config.host, () => {
  console.log(`Serveur de jeu prêt sur http://${config.host}:${config.port} (WebSocket : /ws)`);
  if (!config.webDist)
    console.log('WEB_DIST non défini : seul le WebSocket est servi (mode développement).');
});

function shutdown(): void {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(pingTimer);
  clearInterval(sweepTimer);
  // Mise à jour : chacun est prévenu, et son client se reconnectera seul au nouveau serveur.
  for (const c of connections) c.restarting(Math.round(TIMINGS.restartEta / 1000));
  const httpClosed = new Promise<void>((resolve) => server.close(() => resolve()));
  const socketsClosed = new Promise<void>((resolve) => wss.close(() => resolve()));
  for (const ws of wss.clients) ws.close(1012, 'Service Restart');
  // Un client hors ligne peut ne jamais confirmer la fermeture.
  setTimeout(() => {
    for (const ws of wss.clients) ws.terminate();
  }, 1000).unref();
  registry.disposeAll();
  invites.dispose();
  const configured = Number(process.env['SHUTDOWN_TIMEOUT_MS']);
  const timeout =
    Number.isInteger(configured) && configured >= 2000 && configured <= 120_000
      ? configured
      : 10_000;
  // Réserver la seconde moitié du délai aux écritures si une requête HTTP reste bloquée.
  setTimeout(() => server.closeAllConnections(), timeout / 2).unref();
  setTimeout(() => {
    console.error('[arrêt] délai dépassé, persistance non confirmée');
    process.exit(1);
  }, timeout);
  void drainServer([httpClosed, socketsClosed], [gameStore, waitingStore], () =>
    accounts.pool.end(),
  ).then(
    () => process.exit(0),
    (err: unknown) => {
      console.error("[arrêt] échec de l'arrêt ordonné", (err as Error).message);
      process.exit(1);
    },
  );
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
