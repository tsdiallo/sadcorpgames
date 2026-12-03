/**
 * Noms affichés dans une salle. Un invité choisit son nom : le serveur le nettoie (jamais de
 * balise, de caractère invisible ou de contrôle de direction du texte, 20 caractères au plus) et
 * le rend unique dans la salle, sans qu'il puisse se faire passer pour l'ordinateur ou une couleur.
 */

export const NAME_MAX = 20;

/** Plages de caractères invisibles, de contrôle ou d'inversion du sens du texte. */
const INVISIBLE: readonly (readonly [number, number])[] = [
  [0x0000, 0x001f],
  [0x007f, 0x009f],
  [0x00ad, 0x00ad],
  [0x061c, 0x061c],
  [0x115f, 0x1160],
  [0x17b4, 0x17b5],
  [0x180e, 0x180e],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x206f],
  [0x3164, 0x3164],
  [0xfe00, 0xfe0f],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
];
/** Signes de balisage ou d'échappement, jamais utiles dans un nom. */
const MARKUP = new Set(['<', '>', '&', '"', "'", '`', '\\']);

const allowed = (ch: string): boolean => {
  const cp = ch.codePointAt(0) ?? 0;
  return !MARKUP.has(ch) && !INVISIBLE.some(([a, b]) => cp >= a && cp <= b);
};

/** Nom d'invité nettoyé, ou chaîne vide s'il ne reste rien d'utilisable. */
export function cleanGuestName(raw: string): string {
  let s = raw.normalize('NFKC');
  s = s.replace(/<[^>]*>?/g, ' '); // balises (même non fermées)
  s = [...s].filter(allowed).join('');
  s = s.replace(/\(\s*ia\s*\)/giu, ''); // pas de faux « (IA) »
  s = s.replace(/\s+/gu, ' ').trim();
  return [...s].slice(0, NAME_MAX).join('').trim();
}

const key = (s: string): string => s.normalize('NFKC').toLocaleLowerCase('fr').trim();

/**
 * `wanted`, ou `wanted 2`, `wanted 3`… s'il est déjà pris (comparaison sans casse). Les noms
 * réservés (couleurs des autres sièges, « Ordinateur ») comptent comme pris.
 */
export function uniqueName(wanted: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map(key));
  if (!used.has(key(wanted))) return wanted;
  for (let n = 2; ; n++) {
    const suffix = ` ${n}`;
    const base = [...wanted]
      .slice(0, NAME_MAX - suffix.length)
      .join('')
      .trimEnd();
    const candidate = `${base}${suffix}`;
    if (!used.has(key(candidate))) return candidate;
  }
}
