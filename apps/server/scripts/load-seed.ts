// Prépare les comptes du test de charge (phase 3, G2) et leurs sessions, DIRECTEMENT dans le
// processus (API serveur de Better Auth) : cela évite les limites de débit HTTP de l'inscription
// et de la connexion, qui ne sont pas ce que l'on mesure (100 inscriptions depuis une seule IP
// seraient bloquées, à juste titre). Le test lui-même passe ensuite par le vrai chemin réseau :
// ticket HTTPS puis WebSocket sécurisé.
//
//   npx tsx --env-file=../../.env scripts/load-seed.ts [nombre] [https://localhost:8443]
//   npx tsx --env-file=../../.env scripts/load-seed.ts --cleanup
//
// Les comptes s'appellent charge_001… (e-mails @charge.test, domaine réservé aux tests) ; chacun
// est ami avec 20 autres (G3, diffusion des statuts).
// Les cookies de session sont écrits dans .loadtest/sessions.json (ignoré par git).
// --cleanup supprime ces comptes de test, leurs parties, gains et soldes.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { createAuth } from '../src/accounts/auth.js';
import { DevMailbox } from '../src/accounts/mailer.js';
import { loadAuthConfig } from '../src/config.js';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..', '..', '..', '.loadtest');
const args = process.argv.slice(2);
const config = loadAuthConfig();
const pool = new Pool({ connectionString: config.databaseUrl });

if (args[0] === '--cleanup') {
  const users = await pool.query<{ id: string }>(
    `SELECT id FROM "user" WHERE email LIKE '%@charge.test'`,
  );
  const ids = users.rows.map((r) => r.id);
  // Comptes de TEST uniquement (@charge.test) : leurs écritures au grand livre et leurs soldes
  // sont retirés d'abord (le grand livre interdit, à juste titre, de supprimer un vrai compte).
  await pool.query('DELETE FROM ledger WHERE user_id = ANY($1)', [ids]);
  await pool.query('DELETE FROM balances WHERE user_id = ANY($1)', [ids]);
  await pool.query(
    `DELETE FROM games WHERE id IN (SELECT game_id FROM game_players WHERE user_id = ANY($1))`,
    [ids],
  );
  await pool.query(`DELETE FROM "user" WHERE id = ANY($1)`, [ids]);
  console.log(`[charge] ${ids.length} comptes de test supprimés (et leurs parties).`);
  await pool.end();
  process.exit(0);
}

const count = Number(args[0] ?? 100);
const baseUrl = args[1] ?? config.baseUrl;
// Même secret que le serveur testé, et même adresse publique : les cookies produits portent le
// bon nom (préfixe __Secure- en https) et la bonne signature.
const auth = createAuth({
  config: { ...config, baseUrl },
  pool,
  mailer: new DevMailbox(),
  allowedOrigins: [],
});
const password = 'charge-mot-de-passe-de-test';
const sessions: { pseudo: string; cookie: string; userId: string }[] = [];

for (let i = 1; i <= count; i++) {
  const pseudo = `charge_${String(i).padStart(3, '0')}`;
  const email = `${pseudo}@charge.test`;
  const exists = await pool.query('SELECT 1 FROM "user" WHERE email = $1', [email]);
  if (!exists.rowCount) {
    await auth.api.signUpEmail({
      body: {
        email,
        password,
        name: pseudo,
        username: pseudo,
        displayUsername: pseudo,
        birthYear: 1990,
      },
    });
  }
  const res = await auth.api.signInEmail({ body: { email, password }, asResponse: true });
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0] ?? '')
    .filter((c) => c.includes('session_token='))
    .join('; ');
  if (!cookie) throw new Error(`Pas de cookie de session pour ${pseudo}`);
  const row = await pool.query<{ id: string }>('SELECT id FROM "user" WHERE email = $1', [email]);
  sessions.push({ pseudo, cookie, userId: row.rows[0]?.id ?? '' });
}

// Amitiés (G3) : chaque compte est ami avec les 10 suivants (en anneau), soit 20 amis chacun ;
// la diffusion des statuts d'amis est ainsi mesurée par le test de charge.
const FRIENDS_AHEAD = 10;
for (let i = 0; i < sessions.length; i++) {
  for (let k = 1; k <= FRIENDS_AHEAD && sessions.length > k; k++) {
    const a = sessions[i]?.userId ?? '';
    const b = sessions[(i + k) % sessions.length]?.userId ?? '';
    const [lo, hi] = a < b ? [a, b] : [b, a];
    await pool.query(
      `INSERT INTO friendships (user_low, user_high, requester_id, state, accepted_at)
       VALUES ($1, $2, $1, 'accepted', now()) ON CONFLICT DO NOTHING`,
      [lo, hi],
    );
  }
}

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'sessions.json'), JSON.stringify({ baseUrl, sessions }, null, 2));
console.log(`[charge] ${sessions.length} comptes prêts, sessions dans .loadtest/sessions.json`);
await pool.end();
