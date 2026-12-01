// Test de fumée d'un serveur lancé (local ou docker-compose), avec de vrais WebSockets :
//   node apps/server/scripts/smoke.mjs [http://localhost:8080]
// Deux clients créent / rejoignent une salle d'échecs, jouent, un coup illégal est refusé,
// et une origine étrangère est rejetée.
import WebSocket from 'ws';

const base = process.argv[2] ?? 'http://localhost:8080';
const wsUrl = base.replace(/^http/, 'ws') + '/ws';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function open(origin) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl, { origin });
    const msgs = [];
    ws.on('message', (d) => msgs.push(JSON.parse(String(d))));
    ws.on('open', () => resolve({ ws, msgs }));
    ws.on('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    ws.on('error', reject);
  });
}
const last = (c, type) => [...c.msgs].reverse().find((m) => m.type === type);
const send = (c, msg) => c.ws.send(JSON.stringify(msg));

let failures = 0;
const check = (label, ok) => {
  console.log(`${ok ? 'OK  ' : 'ÉCHEC'} ${label}`);
  if (!ok) failures++;
};

const health = await fetch(`${base}/health`).then((r) => r.json());
check(`/health répond (${JSON.stringify(health)})`, health.status === 'ok');

const a = await open(base);
send(a, { type: 'create_room', game: 'chess', options: {} });
await wait(200);
const code = last(a, 'room_created')?.code;
check(`salle créée (${code})`, typeof code === 'string');

const b = await open(base);
send(b, { type: 'join_room', code });
await wait(200);
check(
  'la partie démarre dès le 2ᵉ joueur',
  Boolean(last(a, 'game_started') && last(b, 'game_started')),
);

send(a, { type: 'chess_move', from: 'e2', to: 'e4' });
await wait(200);
send(b, { type: 'chess_move', from: 'e2', to: 'e4' }); // pièce blanche : refusé
await wait(200);
check('coup illégal refusé par le serveur', last(b, 'invalid_action')?.reason === 'illegal-move');
send(b, { type: 'chess_move', from: 'e7', to: 'e5' });
await wait(200);
const sanA = last(a, 'game_state')
  ?.state.moves.map((m) => m.san)
  .join(' ');
const sanB = last(b, 'game_state')
  ?.state.moves.map((m) => m.san)
  .join(' ');
check(`même partie chez les deux joueurs (${sanA})`, sanA === 'e4 e5' && sanA === sanB);

try {
  await open('http://intrus.example');
  check('origine étrangère refusée', false);
} catch {
  check('origine étrangère refusée', true);
}

a.ws.close();
b.ws.close();
console.log(failures ? `${failures} échec(s)` : 'Tout est bon.');
process.exit(failures ? 1 : 0);
