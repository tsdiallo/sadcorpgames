import type { LudoEvent } from '@jeux/ludo-core';
import { readJson, writeJson } from '../persist/storage';

/**
 * Journal des coups du Ludo : tous les joueurs, IA comprise, gardé sur l'appareil pour survivre
 * à un rechargement. Une entrée par événement de ludo-core (numéro `seq`, phrase en français).
 * Un journal par type de partie (locale, en ligne) ; une nouvelle partie remplace l'ancienne.
 */
export interface LogEntry {
  seq: number;
  text: string;
}

/** Au-delà, les entrées les plus anciennes sont oubliées. */
export const LOG_MAX = 600;

const key = (online: boolean): string => (online ? 'ludo-log:online' : 'ludo-log:local');

export function loadLog(online: boolean, gameId: string): LogEntry[] {
  const raw = readJson(key(online)) as { id?: unknown; entries?: unknown } | null;
  if (!raw || raw.id !== gameId || !Array.isArray(raw.entries)) return [];
  return raw.entries.filter(
    (e): e is LogEntry =>
      typeof e === 'object' &&
      e !== null &&
      Number.isInteger((e as LogEntry).seq) &&
      typeof (e as LogEntry).text === 'string',
  );
}

export function saveLog(online: boolean, gameId: string, entries: readonly LogEntry[]): void {
  writeJson(key(online), { id: gameId, entries });
}

/**
 * Ajoute les événements plus récents que la dernière entrée (le changement de tour, déjà dit par
 * le lancer qui suit, n'est pas noté). Rien n'est ajouté deux fois, même si l'état est reçu à
 * nouveau (reconnexion, rechargement).
 */
export function appendEvents(
  entries: readonly LogEntry[],
  events: readonly LudoEvent[],
  describe: (e: LudoEvent) => string | null,
): LogEntry[] {
  const last = entries.at(-1)?.seq ?? 0;
  const added: LogEntry[] = [];
  for (const e of events) {
    if (e.seq <= last || e.type === 'turn') continue;
    const text = describe(e);
    if (text) added.push({ seq: e.seq, text });
  }
  if (added.length === 0) return [...entries];
  const all = [...entries, ...added];
  return all.length > LOG_MAX ? all.slice(all.length - LOG_MAX) : all;
}
