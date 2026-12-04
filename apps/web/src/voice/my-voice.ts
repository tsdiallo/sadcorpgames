import type { VoiceLineId } from './packs';

/**
 * Pack « Ma voix » (Lot 5) : les répliques enregistrées par le joueur. STRICTEMENT LOCAL en v1 :
 * - gardées dans l'IndexedDB de ce navigateur, sur cet appareil ;
 * - jamais envoyées au serveur (aucune requête réseau ici), jamais diffusées aux autres joueurs ;
 * - effaçables une par une, ou toutes d'un coup.
 */

export const MAX_CLIP_MS = 2500;
const DB = 'jeux-ma-voix';
const STORE = 'clips';

const cache = new Map<VoiceLineId, Blob>();
let loaded: Promise<void> | null = null;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB indisponible'));
  });
}

async function tx<T>(
  mode: IDBTransactionMode,
  run: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = run(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB'));
    });
  } finally {
    db.close();
  }
}

/** Charge les enregistrements en mémoire (une fois). Ne lève jamais. */
export function loadMyVoice(): Promise<void> {
  loaded ??= (async () => {
    if (typeof indexedDB === 'undefined') return;
    try {
      const db = await open();
      await new Promise<void>((resolve) => {
        const req = db.transaction(STORE, 'readonly').objectStore(STORE).openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) return resolve();
          if (cursor.value instanceof Blob) cache.set(cursor.key as VoiceLineId, cursor.value);
          cursor.continue();
        };
        req.onerror = () => resolve();
      });
      db.close();
    } catch {
      // navigation privée stricte, quota… : « Ma voix » reste simplement muette
    }
  })();
  return loaded;
}

export function myClip(line: VoiceLineId): Blob | null {
  return cache.get(line) ?? null;
}

export async function saveMyClip(line: VoiceLineId, clip: Blob): Promise<void> {
  cache.set(line, clip);
  await tx('readwrite', (s) => s.put(clip, line));
}

export async function deleteMyClip(line: VoiceLineId): Promise<void> {
  cache.delete(line);
  await tx('readwrite', (s) => s.delete(line));
}

export async function deleteAllMyClips(): Promise<void> {
  cache.clear();
  await tx('readwrite', (s) => s.clear());
}

/** Le navigateur sait-il enregistrer le micro ? */
export function canRecord(): boolean {
  return (
    typeof MediaRecorder !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getUserMedia === 'function'
  );
}

/**
 * Enregistre au plus MAX_CLIP_MS millisecondes au micro (autorisation demandée par le navigateur).
 * `stop()` arrête plus tôt. Le micro est relâché dès la fin.
 */
export async function recordClip(): Promise<{ done: Promise<Blob>; stop: () => void }> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const rec = new MediaRecorder(stream);
  const parts: Blob[] = [];
  rec.ondataavailable = (e) => {
    if (e.data.size > 0) parts.push(e.data);
  };
  const done = new Promise<Blob>((resolve) => {
    rec.onstop = () => {
      for (const t of stream.getTracks()) t.stop();
      resolve(new Blob(parts, { type: rec.mimeType || 'audio/webm' }));
    };
  });
  rec.start();
  const timer = setTimeout(() => rec.state !== 'inactive' && rec.stop(), MAX_CLIP_MS);
  return {
    done,
    stop: () => {
      clearTimeout(timer);
      if (rec.state !== 'inactive') rec.stop();
    },
  };
}
