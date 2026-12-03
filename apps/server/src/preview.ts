import type { IncomingMessage } from 'node:http';

/**
 * Aperçu soigné des liens d'invitation (lot 3) : balises Open Graph ajoutées à index.html pour
 * /chess/room/CODE et /ludo/room/CODE. Le robot d'aperçu (messageries) ne lit que ce HTML : il ne
 * rejoint jamais la salle, ne prend aucun siège et ne reçoit aucun jeton. L'aperçu n'affiche ni
 * le code de la salle, ni un nom d'invité non nettoyé (les noms d'invités le sont à l'entrée).
 */
const ROOM_PATH = /^\/(chess|ludo)\/room\/([A-Za-z0-9]{6})\/?$/;

export interface PreviewLookup {
  /** Nom (déjà nettoyé) de qui invite, ou null : texte générique. Lecture seule. */
  inviterName(game: 'chess' | 'ludo', code: string): string | null;
}

/** Page de salle ? Rend le jeu et le code (le code ne sert qu'à la recherche, jamais affiché). */
export function roomPath(pathname: string): { game: 'chess' | 'ludo'; code: string } | null {
  const m = ROOM_PATH.exec(pathname);
  return m ? { game: m[1] as 'chess' | 'ludo', code: (m[2] ?? '').toUpperCase() } : null;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Origine publique pour l'URL absolue de l'image (en-têtes du proxy de Railway). */
export function publicOrigin(req: IncomingMessage): string | null {
  const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '').split(',')[0];
  const proto = String(req.headers['x-forwarded-proto'] ?? 'http')
    .split(',')[0]
    ?.trim();
  if (!host || !/^[a-z0-9.-]+(:\d{1,5})?$/i.test(host.trim())) return null;
  return `${proto === 'https' ? 'https' : 'http'}://${host.trim()}`;
}

export function previewTags(
  game: 'chess' | 'ludo',
  inviter: string | null,
  origin: string | null,
): string {
  const what = game === 'chess' ? 'une partie d’échecs' : 'une partie de Ludo';
  const title = inviter ? `${inviter} t’invite à ${what}` : `Invitation à ${what}`;
  const description =
    'Ouvre le lien pour rejoindre la partie : on joue dans le navigateur, sans installation.';
  const image = `${origin ?? ''}/og/${game === 'chess' ? 'echecs' : 'ludo'}.png`;
  const alt = game === 'chess' ? 'Échiquier en position de départ' : 'Plateau de Ludo';
  const meta = (attr: 'property' | 'name', key: string, value: string): string =>
    `<meta ${attr}="${key}" content="${escapeHtml(value)}" />`;
  return [
    `<title>${escapeHtml(title)}</title>`,
    meta('property', 'og:type', 'website'),
    meta('property', 'og:site_name', 'Salle de jeux 3D'),
    meta('property', 'og:title', title),
    meta('property', 'og:description', description),
    meta('property', 'og:image', image),
    meta('property', 'og:image:type', 'image/png'),
    meta('property', 'og:image:width', '1200'),
    meta('property', 'og:image:height', '630'),
    meta('property', 'og:image:alt', alt),
    meta('property', 'og:locale', 'fr_FR'),
    meta('name', 'twitter:card', 'summary_large_image'),
    meta('name', 'description', description),
  ].join('\n    ');
}

/** index.html avec l'aperçu : remplace le titre, et la description générique. */
export function injectPreview(html: string, tags: string): string {
  return html
    .replace(/\s*<meta name="description"[^>]*>/, '')
    .replace(/<title>[^<]*<\/title>/, tags);
}

/** HTML de la page de salle avec son aperçu, ou null hors page de salle. */
export function roomPreviewHtml(
  html: string,
  pathname: string,
  req: IncomingMessage,
  lookup: PreviewLookup,
): string | null {
  const room = roomPath(pathname);
  if (!room) return null;
  const inviter = lookup.inviterName(room.game, room.code);
  return injectPreview(html, previewTags(room.game, inviter, publicOrigin(req)));
}
