import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { Pool } from 'pg';
import { migrate } from '../db/migrate.js';
import { MIGRATIONS, type Migration } from '../db/migrations.js';

/**
 * Base PostgreSQL TEMPORAIRE pour les tests d'intégration : créée sur le serveur de DATABASE_URL
 * (lu dans le .env de la racine si besoin), migrée, puis supprimée par drop().
 */
const envFile = new URL('../../../../.env', import.meta.url);
if (!process.env['DATABASE_URL'] && existsSync(envFile)) process.loadEnvFile(envFile);
export const adminUrl = process.env['DATABASE_URL'] ?? '';

export async function databaseAvailable(): Promise<boolean> {
  if (!adminUrl) return false;
  const p = new Pool({ connectionString: adminUrl, connectionTimeoutMillis: 2000 });
  try {
    await p.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    await p.end();
  }
}

/** `migrations` : sous-ensemble à appliquer (base « d'avant » pour tester une migration). */
export async function createTestDb(migrations: readonly Migration[] = MIGRATIONS): Promise<{
  pool: Pool;
  url: string;
  drop: () => Promise<void>;
}> {
  const name = `jeux_test_${randomBytes(4).toString('hex')}`;
  const admin = new Pool({ connectionString: adminUrl });
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const pool = new Pool({ connectionString: url.toString() });
  await migrate(pool, migrations);
  return {
    pool,
    url: url.toString(),
    drop: async () => {
      await pool.end();
      // pool.end() rend la main avant que les sockets soient fermés : un DROP … WITH (FORCE)
      // immédiat coupe ces connexions, et pg lève une erreur non interceptée (57P01). On attend
      // donc qu'elles aient disparu (2 s au plus) avant de forcer en dernier recours.
      for (let i = 0; i < 40; i++) {
        const { rows } = await admin.query<{ n: number }>(
          'SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = $1',
          [name],
        );
        if (rows[0]?.n === 0) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await admin.end();
    },
  };
}

/** Crée un compte minimal directement en base (tests des amis, sans passer par l'inscription). */
export async function insertUser(
  pool: Pool,
  pseudo: string,
  extra: { statusVisibility?: 'everyone' | 'friends' | 'invisible' } = {},
): Promise<string> {
  const id = `u_${pseudo.toLowerCase()}_${randomBytes(3).toString('hex')}`;
  await pool.query(
    `INSERT INTO "user" (id, name, email, "emailVerified", username, "displayUsername", "birthYear", "statusVisibility")
     VALUES ($1, $2, $3, true, $4, $2, 1990, $5)`,
    [id, pseudo, `${id}@exemple.test`, pseudo.toLowerCase(), extra.statusVisibility ?? 'friends'],
  );
  return id;
}
