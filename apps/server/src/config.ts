/**
 * Configuration par variables d'environnement (voir .env.example ; aucun secret dans le dépôt).
 * - PORT, HOST : écoute HTTP + WebSocket (HOST=0.0.0.0 pour être joignable sur le LAN).
 * - WEB_DIST : dossier du build du front servi en statique (absent en développement).
 * - ALLOWED_ORIGINS : origines acceptées en plus de la même origine (WebSocket et API de compte),
 *   séparées par des virgules (ex. http://localhost:5173). Jamais « * ».
 * - TRUST_PROXY : « 1 » derrière le reverse proxy TLS (Caddy, G2) : l'adresse du client est lue
 *   dans le dernier élément de X-Forwarded-For, posé par le proxy. À n'activer QUE si le port du
 *   serveur n'est joignable que par le proxy (sinon un client pourrait choisir son adresse).
 *
 * Comptes (phase 3, G1) — voir loadAuthConfig :
 * - DATABASE_URL : PostgreSQL (obligatoire : les comptes ne vivent jamais en mémoire seule) ;
 * - BETTER_AUTH_SECRET : secret de signature (≥ 32 caractères), jamais dans git ;
 * - BETTER_AUTH_URL : adresse publique du site (liens des e-mails, retour OAuth) ;
 * - GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET : connexion Google (facultative) ;
 * - MAIL_TRANSPORT : « dev » (boîte de réception de développement) ou « none ».
 */
export interface ServerConfig {
  port: number;
  host: string;
  webDist: string | null;
  allowedOrigins: string[];
  trustProxy: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const port = Number(env['PORT'] ?? 8080);
  return {
    port: Number.isInteger(port) && port > 0 && port < 65536 ? port : 8080,
    host: env['HOST'] || '0.0.0.0',
    webDist: env['WEB_DIST'] || null,
    allowedOrigins: (env['ALLOWED_ORIGINS'] ?? '')
      .split(',')
      .map((o) => o.trim())
      .filter((o) => o.length > 0 && o !== '*'),
    trustProxy: env['TRUST_PROXY'] === '1' || env['TRUST_PROXY'] === 'true',
  };
}

/**
 * Adresse IP du client : celle de la connexion TCP, ou, derrière un proxy de confiance, le
 * dernier élément de X-Forwarded-For (ajouté par le proxy lui-même, donc non falsifiable).
 */
export function clientIp(
  req: { socket: { remoteAddress?: string | undefined }; headers: Record<string, unknown> },
  trustProxy: boolean,
): string {
  if (trustProxy) {
    const xff = req.headers['x-forwarded-for'];
    const raw = Array.isArray(xff) ? xff.join(',') : typeof xff === 'string' ? xff : '';
    const last = raw
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)
      .at(-1);
    if (last) return last;
  }
  return req.socket.remoteAddress ?? 'inconnue';
}

export interface AuthConfig {
  databaseUrl: string;
  secret: string;
  baseUrl: string;
  google: { clientId: string; clientSecret: string } | null;
  mailTransport: 'dev' | 'none';
  production: boolean;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

/** Configuration des comptes ; lève ConfigError (message en clair, sans valeur secrète). */
export function loadAuthConfig(env: NodeJS.ProcessEnv = process.env): AuthConfig {
  const databaseUrl = env['DATABASE_URL'] ?? '';
  if (!databaseUrl) {
    throw new ConfigError('DATABASE_URL manquant : PostgreSQL est requis (voir .env.example).');
  }
  const secret = env['BETTER_AUTH_SECRET'] ?? '';
  if (secret.length < 32) {
    throw new ConfigError(
      'BETTER_AUTH_SECRET manquant ou trop court (32 caractères minimum, voir .env.example).',
    );
  }
  const baseUrl = env['BETTER_AUTH_URL'] ?? '';
  try {
    new URL(baseUrl);
  } catch {
    throw new ConfigError('BETTER_AUTH_URL manquant ou invalide (ex. http://localhost:5173).');
  }
  const clientId = env['GOOGLE_CLIENT_ID'] ?? '';
  const clientSecret = env['GOOGLE_CLIENT_SECRET'] ?? '';
  const production = env['NODE_ENV'] === 'production';
  const mail = env['MAIL_TRANSPORT'] ?? (production ? 'none' : 'dev');
  if (mail !== 'dev' && mail !== 'none') {
    throw new ConfigError('MAIL_TRANSPORT doit valoir « dev » ou « none ».');
  }
  return {
    databaseUrl,
    secret,
    baseUrl: baseUrl.replace(/\/+$/, ''),
    google: clientId && clientSecret ? { clientId, clientSecret } : null,
    mailTransport: mail,
    production,
  };
}

/**
 * Origine autorisée : même hôte que la requête (cas normal, y compris une IP du LAN),
 * ou listée explicitement. Une requête sans en-tête Origin (client non navigateur) est refusée.
 */
export function isOriginAllowed(
  origin: string | undefined,
  hostHeader: string | undefined,
  allowed: readonly string[],
): boolean {
  if (!origin) return false;
  if (allowed.includes(origin)) return true;
  try {
    return hostHeader !== undefined && new URL(origin).host === hostHeader;
  } catch {
    return false;
  }
}
