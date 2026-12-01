/**
 * Configuration par variables d'environnement (voir .env.example ; aucun secret).
 * - PORT, HOST : écoute HTTP + WebSocket (HOST=0.0.0.0 pour être joignable sur le LAN).
 * - WEB_DIST : dossier du build du front servi en statique (absent en développement).
 * - ALLOWED_ORIGINS : origines WebSocket acceptées en plus de la même origine, séparées par des
 *   virgules (ex. http://localhost:5173). Jamais « * ».
 */
export interface ServerConfig {
  port: number;
  host: string;
  webDist: string | null;
  allowedOrigins: string[];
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
  };
}

/**
 * Origine WebSocket autorisée : même hôte que la requête (cas normal, y compris une IP du LAN),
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
