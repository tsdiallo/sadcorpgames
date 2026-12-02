import { Pool } from 'pg';
import type { AuthConfig } from '../config.js';
import { migrate } from '../db/migrate.js';
import { createAuth } from './auth.js';
import { createMailer } from './mailer.js';
import { createAccountRoutes } from './routes.js';

/** Démarre la couche comptes : connexion PostgreSQL, migrations, Better Auth, routes HTTP. */
export async function startAccounts(
  config: AuthConfig,
  allowedOrigins: readonly string[],
  trustProxy = false,
) {
  const pool = new Pool({ connectionString: config.databaseUrl, max: 10 });
  const applied = await migrate(pool);
  if (applied.length) console.log(`[db] migrations appliquées : ${applied.join(', ')}`);
  const mailer = createMailer(config.mailTransport, config.production);
  const auth = createAuth({ config, pool, mailer, allowedOrigins });
  const handle = createAccountRoutes({
    auth,
    google: config.google !== null,
    pool,
    mailer,
    allowedOrigins,
    trustProxy,
  });
  return { pool, auth, mailer, handle };
}
