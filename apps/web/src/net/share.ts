/**
 * Partage du lien d'une salle (Lot 2b) : feuille de partage du système quand elle existe (Web
 * Share), sinon copie ; lien WhatsApp ; QR code pour un joueur assis à côté.
 *
 * Le lien ne porte que le code de la salle : jamais de jeton ni de code de reprise (l'aperçu du
 * lien, généré par les messageries, ne doit rien révéler d'autre).
 */

/** Texte d'invitation, sans pseudo d'invité ni code de reprise. */
export function inviteText(gameLabel: string): string {
  return `Rejoins ma partie de ${gameLabel} :`;
}

/** Lien « ouvrir dans WhatsApp » avec le message et le lien de la salle. */
export function whatsappUrl(text: string, link: string): string {
  return `https://wa.me/?text=${encodeURIComponent(`${text} ${link}`)}`;
}

export type ShareOutcome = 'shared' | 'copied' | 'cancelled' | 'failed';

/** Ce que l'on utilise du navigateur (remplaçable dans les tests). */
export interface ShareEnv {
  share?: ((data: ShareData) => Promise<void>) | undefined;
  canShare?: ((data: ShareData) => boolean) | undefined;
  writeText?: ((text: string) => Promise<void>) | undefined;
}

export function browserShareEnv(): ShareEnv {
  const nav = typeof navigator === 'undefined' ? undefined : navigator;
  return {
    share: typeof nav?.share === 'function' ? (d) => nav.share(d) : undefined,
    canShare: typeof nav?.canShare === 'function' ? (d) => nav.canShare(d) : undefined,
    writeText: nav?.clipboard?.writeText ? (t) => nav.clipboard.writeText(t) : undefined,
  };
}

/**
 * Partage natif, avec repli sur la copie du lien. Une annulation par le joueur (fermeture de la
 * feuille) n'est pas une erreur et ne déclenche pas la copie.
 */
export async function shareLink(
  data: { title: string; text: string; url: string },
  env: ShareEnv = browserShareEnv(),
): Promise<ShareOutcome> {
  if (env.share && (!env.canShare || env.canShare(data))) {
    try {
      await env.share(data);
      return 'shared';
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return 'cancelled';
      // Partage refusé (contexte non sécurisé, autorisation) : on copie.
    }
  }
  if (!env.writeText) return 'failed';
  try {
    await env.writeText(data.url);
    return 'copied';
  } catch {
    return 'failed';
  }
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * QR code d'un texte en SVG (modules noirs sur fond blanc, marge de 4 modules). La bibliothèque
 * (qrcode-generator, MIT) n'est chargée qu'au premier appel.
 */
export async function qrSvg(text: string, label: string): Promise<SVGSVGElement> {
  const { default: qrcode } = await import('qrcode-generator');
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const margin = 4;
  const size = n + margin * 2;
  let d = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.isDark(r, c)) d += `M${c + margin} ${r + margin}h1v1h-1z`;
    }
  }
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', label);
  svg.setAttribute('shape-rendering', 'crispEdges');
  const bg = document.createElementNS(SVG_NS, 'rect');
  bg.setAttribute('width', String(size));
  bg.setAttribute('height', String(size));
  bg.setAttribute('fill', '#ffffff');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', d);
  path.setAttribute('fill', '#000000');
  svg.append(bg, path);
  return svg;
}
