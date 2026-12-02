import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { MAX_MESSAGE_BYTES, TIMINGS } from '@jeux/protocol';
import { WebSocketServer } from 'ws';
import { startAccounts } from './accounts/index.js';
import { ChessRoom } from './chess-room.js';
import { ConfigError, isOriginAllowed, loadAuthConfig, loadConfig } from './config.js';
import { ClientConnection } from './connection.js';
import { LudoRoom } from './ludo-room.js';
import { createGameLimiter, createRoomLimiter } from './rate-limit.js';
import { RoomRegistry } from './rooms.js';
import { SECURITY_HEADERS, createStaticHandler } from './static.js';

/**
 * Serveur de jeu en LAN (étape E) : un seul processus Node sert
 * - le build statique du front (si WEB_DIST est défini), avec repli SPA ;
 * - GET /health ;
 * - le WebSocket /ws (origine vérifiée, messages limités en taille et en débit) ;
 * - les comptes (phase 3) : /api/auth/* (Better Auth) et /api/account/*, sur PostgreSQL.
 * Les salles vivent en mémoire : un redémarrage du serveur les efface. Les comptes et les
 * sessions sont en base : ils survivent à un redémarrage.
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
const accounts = await startAccounts(authConfig, config.allowedOrigins).catch((err: unknown) => {
  console.error(`[db] démarrage impossible : ${(err as Error).message}`);
  process.exit(1);
});
const registry = new RoomRegistry((code, game, options) =>
  game === 'chess' ? new ChessRoom(code, options) : new LudoRoom(code, options),
);
const limits = { game: createGameLimiter(), rooms: createRoomLimiter() };
const serveStatic = config.webDist ? createStaticHandler(config.webDist) : null;
const startedAt = Date.now();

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
  const path = new URL(req.url ?? '/', 'http://local').pathname;
  if (
    path !== '/ws' ||
    !isOriginAllowed(req.headers.origin, req.headers.host, config.allowedOrigins)
  ) {
    socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    const ip = req.socket.remoteAddress ?? 'inconnue';
    const conn = new ClientConnection(ws, ip, registry, limits);
    connections.add(conn);
    ws.on('message', (data, isBinary) => {
      if (isBinary) return ws.close(1003, 'Texte uniquement');
      conn.receive(data.toString());
    });
    ws.on('close', () => {
      connections.delete(conn);
      conn.closed();
    });
    ws.on('error', () => ws.terminate());
  });
});

const pingTimer = setInterval(() => {
  for (const c of connections) c.ping();
}, TIMINGS.pingInterval);
const sweepTimer = setInterval(() => {
  registry.sweep();
  limits.game.sweep();
  limits.rooms.sweep();
}, 30_000);

server.listen(config.port, config.host, () => {
  console.log(`Serveur de jeu prêt sur http://${config.host}:${config.port} (WebSocket : /ws)`);
  if (!config.webDist)
    console.log('WEB_DIST non défini : seul le WebSocket est servi (mode développement).');
});

function shutdown(): void {
  clearInterval(pingTimer);
  clearInterval(sweepTimer);
  registry.disposeAll();
  wss.close();
  void accounts.pool.end();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
