import { TIMINGS } from '@jeux/protocol';

/**
 * Identité de siège en ligne (section 2.5) — jamais l'état de la partie, qui vit sur le serveur.
 * - sessionStorage : { playerId, roomCode } de l'onglet (un rechargement le retrouve) ;
 * - localStorage : copie { playerId, roomCode, issuedAt } liée à la salle, valable 90 s, pour le
 *   cas où un navigateur mobile a vidé sessionStorage au réveil de l'onglet ;
 * - verrou par BroadcastChannel : un onglet qui tient le siège répond « c'est le mien » ; un
 *   nouvel onglet (ou un onglet dupliqué) ne réutilise donc jamais une identité encore active.
 */
const SESSION_KEY = 'boardgames:v1:online';
const localKey = (code: string): string => `boardgames:v1:online:${code}`;
const CHANNEL = 'boardgames-seat';
const LOCK_WAIT_MS = 200;

interface Stored {
  playerId: string;
  roomCode: string;
  issuedAt?: number;
}

let held: Stored | null = null;
let channel: BroadcastChannel | null = null;

function getChannel(): BroadcastChannel | null {
  if (channel || typeof BroadcastChannel === 'undefined') return channel;
  channel = new BroadcastChannel(CHANNEL);
  channel.addEventListener('message', (ev: MessageEvent<unknown>) => {
    const data = ev.data as { type?: string; playerId?: string } | null;
    if (data?.type === 'who' && held && data.playerId === held.playerId) {
      channel?.postMessage({ type: 'mine', playerId: held.playerId });
    }
  });
  return channel;
}

/** Enregistre (ou rafraîchit) l'identité de cet onglet pour une salle, et prend le verrou. */
export function saveIdentity(roomCode: string, playerId: string): void {
  held = { playerId, roomCode };
  getChannel();
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(held));
  } catch {
    // stockage indisponible : la reconnexion après rechargement ne sera pas possible
  }
  try {
    localStorage.setItem(localKey(roomCode), JSON.stringify({ ...held, issuedAt: Date.now() }));
  } catch {
    // idem
  }
}

/**
 * Identité à réutiliser pour rejoindre `roomCode`, ou null (nouveau siège).
 * Refusée si un autre onglet tient encore ce siège.
 */
export async function loadIdentity(roomCode: string): Promise<string | null> {
  const candidate = fromSession(roomCode) ?? fromLocal(roomCode);
  if (!candidate) return null;
  if (await heldElsewhere(candidate)) return null;
  return candidate;
}

/** Oublie l'identité (départ volontaire de la salle). */
export function clearIdentity(roomCode: string): void {
  if (held?.roomCode === roomCode) held = null;
  try {
    const s = readJson(sessionStorage.getItem(SESSION_KEY));
    if (s?.roomCode === roomCode) sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // rien
  }
  try {
    localStorage.removeItem(localKey(roomCode));
  } catch {
    // rien
  }
}

function fromSession(roomCode: string): string | null {
  try {
    const s = readJson(sessionStorage.getItem(SESSION_KEY));
    return s?.roomCode === roomCode ? s.playerId : null;
  } catch {
    return null;
  }
}

/** Copie de secours : valable 90 s, liée à la salle ; périmée, elle est effacée. */
function fromLocal(roomCode: string, now = Date.now()): string | null {
  try {
    const s = readJson(localStorage.getItem(localKey(roomCode)));
    if (!s) return null;
    if (s.roomCode !== roomCode || !s.issuedAt || now - s.issuedAt > TIMINGS.identityFallback) {
      localStorage.removeItem(localKey(roomCode));
      return null;
    }
    return s.playerId;
  } catch {
    return null;
  }
}

function heldElsewhere(playerId: string): Promise<boolean> {
  const ch = getChannel();
  if (!ch || held?.playerId === playerId) return Promise.resolve(false);
  return new Promise((resolve) => {
    const onMessage = (ev: MessageEvent<unknown>): void => {
      const data = ev.data as { type?: string; playerId?: string } | null;
      if (data?.type === 'mine' && data.playerId === playerId) finish(true);
    };
    const finish = (value: boolean): void => {
      ch.removeEventListener('message', onMessage);
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => finish(false), LOCK_WAIT_MS);
    ch.addEventListener('message', onMessage);
    ch.postMessage({ type: 'who', playerId });
  });
}

function readJson(raw: string | null): Stored | null {
  if (!raw) return null;
  const v = JSON.parse(raw) as Partial<Stored> | null;
  return v && typeof v.playerId === 'string' && typeof v.roomCode === 'string'
    ? (v as Stored)
    : null;
}

/** Pour les tests : réinitialise l'état du module. */
export function resetIdentityForTests(): void {
  held = null;
  channel?.close();
  channel = null;
}
