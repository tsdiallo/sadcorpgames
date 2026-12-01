/**
 * Accès défensif à localStorage (mode privé, stockage plein ou bloqué : on ne plante jamais).
 * Toutes les clés sont préfixées et versionnées. Jamais de secret ni de donnée personnelle.
 */
export const STORAGE_PREFIX = 'boardgames:v1:';

export function readJson(key: string): unknown {
  try {
    const raw = window.localStorage.getItem(STORAGE_PREFIX + key);
    return raw === null ? null : (JSON.parse(raw) as unknown);
  } catch {
    return null;
  }
}

export function writeJson(key: string, value: unknown): boolean {
  try {
    window.localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function removeKey(key: string): void {
  try {
    window.localStorage.removeItem(STORAGE_PREFIX + key);
  } catch {
    // Stockage indisponible : rien à effacer.
  }
}
