/**
 * Packs de voix (Lot 5) : des répliques courtes déclenchées par les moments forts.
 *
 * Sources (zéro coût, aucun fichier tiers) :
 * - Commentateur, Griot, Robot : synthèse vocale DU NAVIGATEUR (`speechSynthesis`), produite sur
 *   l'appareil du joueur avec les voix installées sur son système. Aucun service distant, aucun
 *   fichier audio distribué par le site.
 * - Ma voix : les enregistrements du joueur lui-même, gardés sur son appareil (voice/my-voice.ts),
 *   jamais envoyés au serveur ni aux autres joueurs.
 *
 * Validation : chaque réplique porte `validated`. Une réplique non validée n'est JAMAIS dite ;
 * le pack retombe alors sur la réplique de base. Les cinq répliques de base sont celles du cahier
 * des charges, mot pour mot.
 */

export const VOICE_LINES = ['capture', 'check', 'well-played', 'combo', 'home'] as const;
export type VoiceLineId = (typeof VOICE_LINES)[number];

export const VOICE_PACKS = ['commentateur', 'griot', 'robot', 'ma-voix'] as const;
export type VoicePackId = (typeof VOICE_PACKS)[number];

export interface VoiceLine {
  text: string;
  /** Langue de la réplique ; le wolof est lu par une voix française (aucune voix wolof système). */
  lang: 'fr-FR' | 'en-US' | 'wo';
  /** Validée par le responsable du projet : seule une réplique validée peut être dite. */
  validated: boolean;
  /** Sens en français (répliques en wolof), affiché dans la boutique et pour la validation. */
  gloss?: string;
}

/** Répliques de base, données dans le cahier des charges du Lot 5 (validées). */
export const BASE_LINES: Record<VoiceLineId, VoiceLine> = {
  capture: { text: 'I got you!', lang: 'en-US', validated: true },
  check: { text: 'Échec !', lang: 'fr-FR', validated: true },
  'well-played': { text: 'Bien joué', lang: 'fr-FR', validated: true },
  combo: { text: 'Combo !', lang: 'fr-FR', validated: true },
  home: { text: 'On rentre !', lang: 'fr-FR', validated: true },
};

/**
 * Pack Griot : expressions en wolof, validées par le responsable du projet (Lot 5). Lues par une
 * voix française du navigateur (aucune voix wolof système). Une réplique repassée à `false`
 * retomberait sur la réplique de base.
 */
export const GRIOT_LINES: Record<VoiceLineId, VoiceLine> = {
  capture: { text: 'Jàpp naa la !', lang: 'wo', validated: true, gloss: 'Je t’ai attrapé !' },
  check: { text: 'Moytul sa buur !', lang: 'wo', validated: true, gloss: 'Attention à ton roi !' },
  'well-played': { text: 'Baax na lool !', lang: 'wo', validated: true, gloss: 'Très bien !' },
  combo: { text: 'Beneen !', lang: 'wo', validated: true, gloss: 'Encore un !' },
  home: {
    text: 'Ñu ngi dellu kër !',
    lang: 'wo',
    validated: true,
    gloss: 'On rentre à la maison !',
  },
};

/** Timbre de la synthèse : débit, hauteur, et un petit bip électronique avant (Robot). */
export interface VoiceStyle {
  rate: number;
  pitch: number;
  beep: boolean;
}

export const PACK_STYLE: Record<Exclude<VoicePackId, 'ma-voix'>, VoiceStyle> = {
  commentateur: { rate: 1.1, pitch: 1, beep: false },
  griot: { rate: 0.9, pitch: 0.8, beep: false },
  robot: { rate: 1.15, pitch: 0.1, beep: true },
};

/** Réplique qu'un pack dit pour un moment (jamais une réplique non validée). */
export function lineOf(pack: Exclude<VoicePackId, 'ma-voix'>, id: VoiceLineId): VoiceLine {
  if (pack === 'griot') {
    const line = GRIOT_LINES[id];
    if (line.validated) return line;
  }
  return BASE_LINES[id];
}

export function isVoicePack(value: unknown): value is VoicePackId {
  return typeof value === 'string' && (VOICE_PACKS as readonly string[]).includes(value);
}
