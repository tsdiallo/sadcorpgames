import { ApiError } from './api';

/** Accès HTTP aux amis (phase 3, G3) ; même cookie de session que le compte. */
export interface FriendPlayer {
  id: string;
  pseudo: string;
  avatar: string;
}
export interface FriendStatusInfo {
  status: 'online' | 'offline' | 'in-game';
  game?: 'chess' | 'ludo' | undefined;
}
export type Relation =
  'self' | 'friend' | 'outgoing' | 'incoming' | 'blocked-by-me' | 'blocked-me' | 'none';

export interface FriendLists {
  friends: (FriendPlayer & FriendStatusInfo & { since: string })[];
  incoming: (FriendPlayer & { at: string })[];
  outgoing: (FriendPlayer & { at: string })[];
  blocked: FriendPlayer[];
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: body === undefined ? 'GET' : 'POST',
      credentials: 'same-origin',
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Serveur injoignable.');
  }
  const data = (await res.json().catch(() => null)) as
    (T & { error?: string; message?: string }) | null;
  if (!res.ok) {
    throw new ApiError(
      res.status,
      data?.error ?? String(res.status),
      res.status === 429
        ? 'Trop de demandes, patiente un peu.'
        : (data?.message ?? 'Action impossible. Réessaie.'),
    );
  }
  return data as T;
}

export type FriendAction =
  'request' | 'accept' | 'decline' | 'cancel' | 'remove' | 'block' | 'unblock';

export const friendsApi = {
  lists: () => call<FriendLists>('/api/friends'),
  search: (q: string) =>
    call<{ results: (FriendPlayer & FriendStatusInfo & { relation: Relation })[] }>(
      `/api/friends/search?q=${encodeURIComponent(q)}`,
    ),
  act: (action: FriendAction, userId: string) =>
    call<{ ok: true; result: string }>(`/api/friends/${action}`, { userId }),
};
