import type { SeatInfo } from '@jeux/protocol';
import { AVATAR_CHOICES } from '../account/api';

/**
 * Ce que les autres joueurs voient de toi en ligne (lot 3) : le nom choisi en invité, ton avatar,
 * et — seulement si tu le choisis — ton heure locale. Préférences gardées dans ce navigateur.
 */

const NAME_KEY = 'jeux.guestName';
const TIME_KEY = 'jeux.shareLocalTime';
export const GUEST_NAME_MAX = 20;

function store(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Nom d'invité retenu (le serveur le nettoie et le rend unique de toute façon). */
export function loadGuestName(): string {
  return (store()?.getItem(NAME_KEY) ?? '').slice(0, GUEST_NAME_MAX);
}

export function saveGuestName(name: string): void {
  const s = store();
  const v = name.trim().slice(0, GUEST_NAME_MAX);
  if (!s) return;
  if (v) s.setItem(NAME_KEY, v);
  else s.removeItem(NAME_KEY);
}

/** Montrer son heure locale aux autres : désactivé par défaut (elle révèle le fuseau horaire). */
export function loadShareLocalTime(): boolean {
  return store()?.getItem(TIME_KEY) === '1';
}

export function saveShareLocalTime(on: boolean): void {
  const s = store();
  if (!s) return;
  if (on) s.setItem(TIME_KEY, '1');
  else s.removeItem(TIME_KEY);
}

/** Décalage de l'heure locale sur UTC, en minutes (heure locale = UTC + décalage). */
export function localUtcOffset(now = new Date()): number {
  return -now.getTimezoneOffset();
}

/** Heure chez un joueur qui la partage : « 23 h 10 ». */
export function remoteTime(utcOffset: number, now = Date.now()): string {
  const d = new Date(now + utcOffset * 60_000);
  const hh = d.getUTCHours();
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh} h ${mm}`;
}

/** Avatar affiché : celui du compte, sinon l'initiale du nom sur une couleur tirée du nom. */
export function avatarOf(seat: Pick<SeatInfo, 'displayName' | 'avatar' | 'kind'>): {
  glyph: string;
  hue: number;
} {
  const hue = hueOf(seat.displayName);
  if (seat.kind === 'ai') return { glyph: '⚙', hue };
  const icon = seat.avatar ? AVATAR_CHOICES.find((a) => a.id === seat.avatar)?.icon : undefined;
  if (icon) return { glyph: icon, hue };
  const first = [...seat.displayName.trim()][0] ?? '?';
  return { glyph: first.toLocaleUpperCase('fr'), hue };
}

/** Teinte stable (0–359) tirée d'un nom. */
export function hueOf(name: string): number {
  let h = 0;
  for (const ch of name) h = (h * 31 + (ch.codePointAt(0) ?? 0)) % 360;
  return h;
}

export const NET_LABEL = { good: 'bonne', fair: 'moyenne', poor: 'faible' } as const;
export const PRESENCE_LABEL = {
  online: 'en ligne',
  reconnecting: 'reconnexion…',
  gone: 'a quitté la partie',
} as const;

/** Présence d'un siège (anciens serveurs : déduite de `connected`). */
export function presenceOf(seat: SeatInfo): keyof typeof PRESENCE_LABEL | null {
  if (seat.kind === 'open') return null;
  if (seat.presence) return seat.presence;
  if (seat.kind === 'ai') return null;
  return seat.connected ? 'online' : 'reconnecting';
}
