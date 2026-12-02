import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';

/**
 * Service statique du build du front, avec repli SPA : une route sans fichier (/chess, /ludo,
 * /chess/room/ABC123…) renvoie index.html. Un fichier avec extension absent renvoie 404
 * (jamais index.html à la place d'un .wasm manquant).
 */
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

/** En-têtes communs : isolation cross-origin (Stockfish multi-threads) et durcissement de base. */
export const SECURITY_HEADERS: Record<string, string> = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

export function createStaticHandler(root: string) {
  const base = resolve(root);
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', 'http://local');
    let pathname: string;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      return send(res, 400, 'Requête invalide');
    }
    const target = resolve(base, '.' + normalize(pathname));
    if (target !== base && !target.startsWith(base + sep)) return send(res, 403, 'Interdit');

    const file = await fileOrNull(target);
    if (file) return serve(res, file, req.method === 'HEAD');
    if (extname(pathname)) return send(res, 404, 'Introuvable');
    const index = await fileOrNull(join(base, 'index.html'));
    return index ? serve(res, index, req.method === 'HEAD') : send(res, 404, 'Build absent');
  };
}

async function fileOrNull(path: string): Promise<string | null> {
  try {
    const s = await stat(path);
    if (s.isFile()) return path;
    if (s.isDirectory()) {
      const index = join(path, 'index.html');
      return (await stat(index)).isFile() ? index : null;
    }
  } catch {
    // inexistant
  }
  return null;
}

function serve(res: ServerResponse, path: string, headOnly: boolean): void {
  const ext = extname(path);
  const immutable = path.includes(`${sep}assets${sep}`);
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    'Content-Type': MIME[ext] ?? 'application/octet-stream',
    'Cache-Control':
      // index.html et le service worker (PWA) sont toujours revalidés : une nouvelle version
      // du site est prise en compte au chargement suivant.
      ext === '.html' || path.endsWith(`${sep}sw.js`)
        ? 'no-cache'
        : immutable
          ? 'public, max-age=31536000, immutable'
          : 'public, max-age=3600',
  });
  if (headOnly) {
    res.end();
    return;
  }
  createReadStream(path).pipe(res);
}

function send(res: ServerResponse, status: number, text: string): void {
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(text);
}
