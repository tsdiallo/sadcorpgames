import { EngineError, type UciTransport } from './uci';

/**
 * Le moteur est chargé par `new Worker(...)` sur le fichier .js servi depuis public/stockfish/
 * (jamais importé dans le bundle). Le .js charge le .wasm voisin. URL relative au site.
 */
export const STOCKFISH_URL = `${import.meta.env.BASE_URL}stockfish/stockfish-19-lite-single.js`;

export const STOCKFISH_WASM_URL = STOCKFISH_URL.replace(/\.js$/, '.wasm');

/**
 * Vérification préalable du .wasm (requête HEAD). Sans elle, un fichier absent n'est détecté
 * qu'au bout du délai de poignée de main : l'échec de compilation WebAssembly a lieu dans le
 * Worker, sous forme de promesse rejetée qui ne déclenche pas l'événement « error » du Worker.
 * Un repli SPA renvoyant index.html (200, text/html) est aussi refusé grâce au type MIME.
 */
export async function checkEngineFiles(url: string = STOCKFISH_WASM_URL): Promise<void> {
  if (typeof WebAssembly !== 'object' || typeof Worker !== 'function') {
    throw new EngineError('load-failed', 'WebAssembly ou Web Workers indisponibles');
  }
  let res: Response;
  try {
    res = await fetch(url, { method: 'HEAD', cache: 'no-cache' });
  } catch {
    throw new EngineError('load-failed', 'Moteur injoignable');
  }
  const type = res.headers.get('content-type') ?? '';
  if (!res.ok || !type.includes('application/wasm')) {
    throw new EngineError('load-failed', `Fichier WASM indisponible (${res.status}, ${type})`);
  }
}

export function workerTransport(url: string = STOCKFISH_URL): UciTransport {
  let worker: Worker;
  try {
    worker = new Worker(url);
  } catch (err) {
    throw new EngineError(
      'load-failed',
      err instanceof Error ? err.message : 'Worker indisponible',
    );
  }
  const lineListeners: ((line: string) => void)[] = [];
  const errorListeners: ((error: Error) => void)[] = [];
  let closed = false;

  worker.addEventListener('message', (ev: MessageEvent<unknown>) => {
    if (closed || typeof ev.data !== 'string') return;
    for (const fn of lineListeners) fn(ev.data);
  });
  worker.addEventListener('error', (ev: ErrorEvent) => {
    ev.preventDefault(); // pas d'erreur non gérée dans la console : l'UI affiche un message
    if (closed) return;
    const error = new Error(ev.message || 'Le moteur a cessé de fonctionner');
    for (const fn of errorListeners) fn(error);
  });

  return {
    send(command) {
      if (!closed) worker.postMessage(command);
    },
    onLine: (fn) => lineListeners.push(fn),
    onError: (fn) => errorListeners.push(fn),
    close() {
      if (closed) return;
      closed = true;
      worker.terminate();
    },
  };
}
