// Affiche le SQL du schéma Better Auth (tables user, session, account, verification, rateLimit
// et colonnes des plugins) pour une base VIDE. Sert à écrire la migration versionnée
// src/db/migrations.ts ; ne modifie pas la base.
//   npx tsx --env-file=../../.env scripts/print-auth-schema.ts
import { getMigrations } from 'better-auth/db/migration';
import { Pool } from 'pg';
import { createAuth } from '../src/accounts/auth.js';
import { DevMailbox } from '../src/accounts/mailer.js';
import { loadAuthConfig } from '../src/config.js';

const config = loadAuthConfig();
const pool = new Pool({ connectionString: config.databaseUrl });
const auth = createAuth({ config, pool, mailer: new DevMailbox(), allowedOrigins: [] });
const { compileMigrations } = await getMigrations(auth.options);
console.log(await compileMigrations());
await pool.end();
