import { TIMINGS } from '@jeux/protocol';

/**
 * Identité de siège en ligne (section 2.5) — jamais l'état de la partie, qui vit sur le serveur.
 *
 * - sessionStorage (propre à l'onglet) : { playerId, roomCode }. C'est le jeton de reprise de
 *   l'onglet : un rechargement le retrouve, un autre onglet ne le voit pas.
 * - localStorage (partagé par tous les onglets) : seulement une copie courte, écrite quand la page
 *   se ferme ou se recharge (`pagehide`), valable 90 s et effacée dès qu'elle est lue. Elle sert
 *   au navigateur mobile qui aurait vidé sessionStorage ; elle n'est jamais rafraîchie pendant la
 *   partie, donc un deuxième onglet ouvert sur la même salle n'hérite pas du siège du premier.
 * - verrou par BroadcastChannel : l'onglet qui tient le siège répond « c'est le mien ». Un onglet
 *   dupliqué (qui a copié sessionStorage) apprend ainsi que la place est déjà ouverte ailleurs et
 *   propose une autre place libre, ou de reprendre la sienne en déconnectant l'autre onglet.
 */
const SESSION_KEY = 'boardgames:v1:online';
const localKey = (code: string): string => `boardgames:v1:online:${code}`;
const CHANNEL = 'boardgames-seat';
const LOCK_WAIT_MS = 300;

interface Stored {
  playerId: string;
  roomCode: string;
  issuedAt?: number;
}

/** Jeton trouvé pour une salle. `elsewhere` : un autre onglet ouvert tient encore ce siège. */
export interface FoundIdentity {
  playerId: string;
  elsewhere: boolean;
}

/** Ce dont le module a besoin du navigateur (remplaçable dans les tests). */
export interface IdentityEnv {
  session: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  local: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  channel: () => BroadcastChannel | null;
  /** Abonne `fn` à la fermeture / au rechargement de la page. */
  onPageHide: (fn: () => void) => void;
  now: () => number;
}

export interface IdentityStore {
  save(roomCode: string, playerId: string): void;
  load(roomCode: string): Promise<FoundIdentity | null>;
  /** Le siège a été repris ailleurs : cet onglet ne le revendique plus (jeton gardé). */
  release(roomCode: string): void;
  clear(roomCode: string): void;
  /** Simule la fermeture de la page (tests). */
  pageHide(): void;
  dispose(): void;
}

export function createIdentityStore(env: IdentityEnv): IdentityStore {
  let held: Stored | null = null;
  let channel: BroadcastChannel | null = null;
  let hideHooked = false;

  const getChannel = (): BroadcastChannel | null => {
    if (channel) return channel;
    channel = env.channel();
    channel?.addEventListener('message', (ev: MessageEvent<unknown>) => {
      const data = ev.data as { type?: string; playerId?: string } | null;
      if (data?.type === 'who' && held && data.playerId === held.playerId) {
        channel?.postMessage({ type: 'mine', playerId: held.playerId });
      }
    });
    return channel;
  };

  const pageHide = (): void => {
    if (!held) return;
    try {
      env.local?.setItem(
        localKey(held.roomCode),
        JSON.stringify({ ...held, issuedAt: env.now() } satisfies Stored),
      );
    } catch {
      // stockage indisponible : pas de copie de secours
    }
  };

  const fromSession = (roomCode: string): string | null => {
    try {
      const s = readJson(env.session?.getItem(SESSION_KEY) ?? null);
      return s?.roomCode === roomCode ? s.playerId : null;
    } catch {
      return null;
    }
  };

  /** Copie de secours : lue une seule fois (effacée aussitôt), valable 90 s. */
  const takeLocal = (roomCode: string): string | null => {
    try {
      const s = readJson(env.local?.getItem(localKey(roomCode)) ?? null);
      env.local?.removeItem(localKey(roomCode));
      if (!s || s.roomCode !== roomCode || !s.issuedAt) return null;
      if (env.now() - s.issuedAt > TIMINGS.identityFallback) return null;
      return s.playerId;
    } catch {
      return null;
    }
  };

  const heldElsewhere = (playerId: string): Promise<boolean> => {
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
  };

  return {
    save(roomCode, playerId) {
      held = { playerId, roomCode };
      getChannel();
      if (!hideHooked) {
        hideHooked = true;
        env.onPageHide(pageHide);
      }
      try {
        env.session?.setItem(SESSION_KEY, JSON.stringify(held));
      } catch {
        // stockage indisponible : la reconnexion après rechargement ne sera pas possible
      }
    },
    async load(roomCode) {
      const fromTab = fromSession(roomCode);
      // La copie partagée ne sert qu'à défaut du jeton de l'onglet ; elle est consommée dans
      // tous les cas, pour qu'aucun autre onglet ne la récupère ensuite.
      const fromCopy = takeLocal(roomCode);
      const playerId = fromTab ?? fromCopy;
      if (!playerId) return null;
      return { playerId, elsewhere: await heldElsewhere(playerId) };
    },
    release(roomCode) {
      if (held?.roomCode === roomCode) held = null;
    },
    clear(roomCode) {
      if (held?.roomCode === roomCode) held = null;
      try {
        const s = readJson(env.session?.getItem(SESSION_KEY) ?? null);
        if (s?.roomCode === roomCode) env.session?.removeItem(SESSION_KEY);
      } catch {
        // rien
      }
      try {
        env.local?.removeItem(localKey(roomCode));
      } catch {
        // rien
      }
    },
    pageHide,
    dispose() {
      held = null;
      channel?.close();
      channel = null;
    },
  };
}

function readJson(raw: string | null): Stored | null {
  if (!raw) return null;
  const v = JSON.parse(raw) as Partial<Stored> | null;
  return v && typeof v.playerId === 'string' && typeof v.roomCode === 'string'
    ? (v as Stored)
    : null;
}

function storage(kind: 'sessionStorage' | 'localStorage'): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window[kind];
  } catch {
    return null; // accès refusé (cookies bloqués)
  }
}

let store: IdentityStore | null = null;
function browserStore(): IdentityStore {
  store ??= createIdentityStore({
    session: storage('sessionStorage'),
    local: storage('localStorage'),
    channel: () => (typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL)),
    onPageHide: (fn) => window.addEventListener('pagehide', fn),
    now: () => Date.now(),
  });
  return store;
}

/** Enregistre l'identité de cet onglet pour une salle, et prend le verrou. */
export const saveIdentity = (roomCode: string, playerId: string): void =>
  browserStore().save(roomCode, playerId);

/** Jeton à réutiliser pour rejoindre `roomCode`, ou null (nouveau siège). */
export const loadIdentity = (roomCode: string): Promise<FoundIdentity | null> =>
  browserStore().load(roomCode);

/** Siège repris par un autre onglet : cet onglet ne répond plus « c'est le mien ». */
export const releaseIdentity = (roomCode: string): void => browserStore().release(roomCode);

/** Oublie l'identité (départ volontaire de la salle). */
export const clearIdentity = (roomCode: string): void => browserStore().clear(roomCode);
