// Test de charge (phase 3, G2), par le vrai chemin réseau : pour chaque client, ticket demandé en
// HTTPS avec le cookie de session, puis WebSocket sécurisé (wss) avec ce ticket ; les clients
// jouent ensuite des parties d'échecs complètes deux à deux.
//
// Préalable : node … load-seed.ts 100 https://localhost:8443   (comptes et sessions)
// Lancement :
//   NODE_EXTRA_CA_CERTS=deploy/caddy-root.crt node apps/server/scripts/load-test.mjs \
//     [--clients 100] [--games 25] [--max-plies 60] [--think 250-750]
//
// --games : nombre de parties jouées (2 clients chacune) ; les autres clients restent connectés,
// sans jouer (ils répondent aux pings), comme des joueurs présents mais inactifs.
//
// Mesures : latence d'un coup (envoi → réception de l'état officiel qui le contient), p50 / p95 /
// p99 / max ; erreurs (tickets, ouvertures, coups refusés, messages d'erreur, fermetures
// inattendues) ; parties terminées ; parties enregistrées en base (si DATABASE_URL est défini) ;
// G3 : messages de statut d'amis reçus, et délai entre l'entrée dans une partie et la réception
// du statut « en partie » par les amis connectés (p50 / p95).
// Contrôles préalables : sans ticket = invité accepté ; ticket invalide ou réutilisé = refusé.
// Résultat : affiché, et écrit dans .loadtest/result-<date>.json.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { Chess } from 'chess.js';
import WebSocket from 'ws';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..', '..');
const outDir = join(root, '.loadtest');

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const { baseUrl, sessions: allSessions } = JSON.parse(
  readFileSync(join(outDir, 'sessions.json'), 'utf8'),
);
const clientsWanted = Number(arg('clients', allSessions.length));
const maxPlies = Number(arg('max-plies', 60));
// G6 : durée minimale d'une partie avant l'abandon final (secondes), pour qu'elle soit éligible
// aux gains et que les écritures au grand livre soient mesurées (seuil échecs : 2 min).
const holdSeconds = Number(arg('hold', 0));
let gamesStartedAt = 0;
const gamesWanted = Number(arg('games', Math.floor(clientsWanted / 2)));
const [thinkMin, thinkMax] = arg('think', '250-750').split('-').map(Number);
const sessions = allSessions.slice(0, clientsWanted - (clientsWanted % 2));
const origin = baseUrl;
const wsBase = baseUrl.replace(/^http/, 'ws') + '/ws';

const errors = {
  ticket: 0,
  open: 0,
  invalidAction: 0,
  errorMessage: 0,
  unexpectedClose: 0,
  timeout: 0,
};
const latencies = [];
// G3 : diffusion des statuts d'amis.
const presenceLatencies = [];
let presenceMessages = 0;
const joinSentAt = new Map(); // userId -> instant où sa partie a été rejointe
const seenInGame = new Set(); // `${destinataire}>${ami}` déjà mesuré
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const think = () => thinkMin + Math.random() * (thinkMax - thinkMin);

async function ticket(cookie) {
  const res = await fetch(`${baseUrl}/api/account/ws-ticket`, {
    method: 'POST',
    headers: { cookie, origin, 'content-type': 'application/json' },
    body: '{}',
  });
  if (!res.ok) throw new Error(`ticket ${res.status}`);
  return (await res.json()).ticket;
}

function openWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { origin });
    ws.once('open', () => resolve(ws));
    ws.once('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    ws.once('error', reject);
  });
}

// --- Contrôles préalables -----------------------------------------------------------------------
async function preflight() {
  const checks = [];
  const guest = await openWs(wsBase).then(
    (ws) => (ws.close(), true),
    () => false,
  );
  checks.push(['sans ticket : connexion invité acceptée', guest]);
  const bad = await openWs(`${wsBase}?ticket=ticket-invalide-ticket-invalide`).then(
    (ws) => (ws.close(), 'ouvert'),
    (e) => e.message,
  );
  checks.push(['ticket invalide refusé (401)', bad === 'HTTP 401']);
  const t = await ticket(sessions[0].cookie);
  const first = await openWs(`${wsBase}?ticket=${t}`).then(
    (ws) => (ws.close(), true),
    () => false,
  );
  const again = await openWs(`${wsBase}?ticket=${t}`).then(
    (ws) => (ws.close(), 'ouvert'),
    (e) => e.message,
  );
  checks.push(['ticket valide accepté', first]);
  checks.push(['ticket réutilisé refusé (401)', again === 'HTTP 401']);
  return checks;
}

// --- Un joueur ----------------------------------------------------------------------------------
class Player {
  constructor(session) {
    this.session = session;
    this.ws = null;
    this.color = null;
    this.pending = null; // { plies, sentAt }
    this.done = false;
    this.over = null;
    this.closedByUs = false;
  }

  async connect() {
    let t;
    try {
      t = await ticket(this.session.cookie);
    } catch {
      errors.ticket++;
      throw new Error('ticket');
    }
    try {
      this.ws = await openWs(`${wsBase}?ticket=${encodeURIComponent(t)}`);
    } catch {
      errors.open++;
      throw new Error('open');
    }
    this.ws.on('message', (d) => this.onMessage(JSON.parse(String(d))));
    this.ws.on('close', () => {
      if (!this.closedByUs && !this.done) errors.unexpectedClose++;
    });
  }

  send(m) {
    this.ws.send(JSON.stringify(m));
  }

  waitFor(pred, ms = 15000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.ws.off('message', h);
        errors.timeout++;
        reject(new Error('timeout'));
      }, ms);
      const h = (d) => {
        const m = JSON.parse(String(d));
        if (pred(m)) {
          clearTimeout(timer);
          this.ws.off('message', h);
          resolve(m);
        }
      };
      this.ws.on('message', h);
    });
  }

  onMessage(m) {
    if (m.type === 'ping') return this.send({ type: 'pong', t: m.t });
    if (m.type === 'room_state') this.color = m.you.seat;
    if (m.type === 'invalid_action') errors.invalidAction++;
    if (m.type === 'error') errors.errorMessage++;
    if (m.type === 'game_over') {
      this.done = true;
      this.over = m.summary;
    }
    if (m.type === 'game_state') this.onState(m.state);
    if (m.type === 'presence') {
      presenceMessages++;
      const since = joinSentAt.get(m.userId);
      const key = `${this.session.userId}>${m.userId}`;
      if (m.status === 'in-game' && since !== undefined && !seenInGame.has(key)) {
        seenInGame.add(key);
        presenceLatencies.push(performance.now() - since);
      }
    }
  }

  onState(state) {
    if (this.pending && state.moves.length >= this.pending.plies) {
      latencies.push(performance.now() - this.pending.sentAt);
      this.pending = null;
    }
    if (state.status !== 'playing' || state.turn !== this.color || this.pending || this.scheduled)
      return;
    this.scheduled = true;
    setTimeout(() => {
      this.scheduled = false;
      if (this.done) return;
      if (state.moves.length >= maxPlies) {
        // Partie bornée : abandon après maxPlies demi-coups (après --hold secondes si demandé).
        const wait = Math.max(0, gamesStartedAt + holdSeconds * 1000 - performance.now());
        setTimeout(() => this.send({ type: 'resign' }), wait);
        return;
      }
      const chess = new Chess(state.fen);
      const moves = chess.moves({ verbose: true });
      const mv = moves[Math.floor(Math.random() * moves.length)];
      this.pending = { plies: state.moves.length + 1, sentAt: performance.now() };
      this.send({
        type: 'chess_move',
        from: mv.from,
        to: mv.to,
        ...(mv.promotion ? { promotion: mv.promotion } : {}),
      });
    }, think());
  }

  close() {
    this.closedByUs = true;
    this.ws?.close();
  }
}

// --- Déroulement --------------------------------------------------------------------------------
const startedAt = new Date();
console.log(
  `Test de charge : ${sessions.length} clients authentifiés, ${Math.min(gamesWanted, sessions.length / 2)} parties d'échecs, ${baseUrl}`,
);
const checks = await preflight();
for (const [label, ok] of checks) console.log(`${ok ? 'OK  ' : 'ÉCHEC'} ${label}`);

const players = sessions.map((s) => new Player(s));
// Retard de la boucle d'événements DU CLIENT de test : s'il est élevé, une partie de la latence
// mesurée vient de la machine de test (100 clients dans un seul processus), pas du serveur.
const loopDelay = monitorEventLoopDelay({ resolution: 10 });
loopDelay.enable();
const t0 = performance.now();
const connected = await Promise.allSettled(players.map((p) => p.connect()));
const connectMs = performance.now() - t0;
const live = players.filter((_, i) => connected[i].status === 'fulfilled');
console.log(
  `${live.length}/${players.length} connexions WSS ouvertes en ${Math.round(connectMs)} ms`,
);

gamesStartedAt = performance.now();
const games = [];
for (let i = 0; i + 1 < live.length && i / 2 < gamesWanted; i += 2) {
  const [host, guest] = [live[i], live[i + 1]];
  games.push(
    (async () => {
      const created = host.waitFor((m) => m.type === 'room_created');
      host.send({ type: 'create_room', game: 'chess', options: { hostColor: 'w' } });
      const { code } = await created;
      const now = performance.now();
      joinSentAt.set(host.session.userId, now);
      joinSentAt.set(guest.session.userId, now);
      guest.send({ type: 'join_room', code });
      await Promise.race([
        new Promise((resolve) => {
          const tick = setInterval(() => {
            if (host.done && guest.done) {
              clearInterval(tick);
              resolve();
            }
          }, 100);
        }),
        sleep(10 * 60_000),
      ]);
      return { code, over: host.over };
    })().catch((e) => ({ error: e.message })),
  );
}
const results = await Promise.all(games);
const durationS = (performance.now() - t0) / 1000;
loopDelay.disable();
for (const p of players) p.close();

latencies.sort((a, b) => a - b);
const pctOf = (arr, q) => arr[Math.min(arr.length - 1, Math.floor(q * arr.length))] ?? null;
const pct = (q) => pctOf(latencies, q);
presenceLatencies.sort((a, b) => a - b);
const finished = results.filter((r) => r.over).length;
const totalErrors = Object.values(errors).reduce((a, b) => a + b, 0);
const messagesSent = latencies.length;

let recorded = null;
let ledgerWrites = null;
if (process.env.DATABASE_URL) {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  await sleep(1000); // laisser finir les dernières écritures
  const r = await pool.query(
    `SELECT count(DISTINCT g.id)::int AS n FROM games g JOIN game_players p ON p.game_id = g.id
      JOIN "user" u ON u.id = p.user_id WHERE u.email LIKE '%@charge.test' AND g.started_at >= $1`,
    [startedAt],
  );
  recorded = r.rows[0].n;
  // G6 : écritures au grand livre pour ces parties (gains et succès).
  const l = await pool.query(
    `SELECT count(*)::int AS n, coalesce(sum(amount), 0)::int AS total FROM ledger l
      JOIN "user" u ON u.id = l.user_id WHERE u.email LIKE '%@charge.test' AND l.created_at >= $1`,
    [startedAt],
  );
  ledgerWrites = l.rows[0];
  await pool.end();
}

const report = {
  date: startedAt.toISOString(),
  target: baseUrl,
  clients: players.length,
  connected: live.length,
  connectMs: Math.round(connectMs),
  games: results.length,
  gamesFinished: finished,
  gamesRecordedInDb: recorded,
  ledgerWrites,
  moves: messagesSent,
  durationS: Math.round(durationS),
  movesPerSecond: Math.round((messagesSent / durationS) * 10) / 10,
  latencyMs: {
    p50: pct(0.5)?.toFixed(1),
    p95: pct(0.95)?.toFixed(1),
    p99: pct(0.99)?.toFixed(1),
    max: latencies.at(-1)?.toFixed(1),
  },
  friendStatus: {
    messagesReceived: presenceMessages,
    inGameNoticesMeasured: presenceLatencies.length,
    latencyMs: {
      p50: pctOf(presenceLatencies, 0.5)?.toFixed(1),
      p95: pctOf(presenceLatencies, 0.95)?.toFixed(1),
      max: presenceLatencies.at(-1)?.toFixed(1),
    },
  },
  idleConnectedClients: live.length - 2 * results.length,
  clientEventLoopDelayMs: {
    p50: (loopDelay.percentile(50) / 1e6).toFixed(1),
    p99: (loopDelay.percentile(99) / 1e6).toFixed(1),
    max: (loopDelay.max / 1e6).toFixed(1),
  },
  errors,
  errorRate: messagesSent ? totalErrors / (messagesSent + players.length) : null,
  preflight: Object.fromEntries(checks),
  settings: { maxPlies, holdSeconds, thinkMs: [thinkMin, thinkMax] },
};
console.log(JSON.stringify(report, null, 2));
mkdirSync(outDir, { recursive: true });
writeFileSync(
  join(outDir, `result-${startedAt.toISOString().replace(/[:.]/g, '-')}.json`),
  JSON.stringify(report, null, 2),
);
process.exit(checks.every(([, ok]) => ok) && finished === results.length ? 0 : 1);
