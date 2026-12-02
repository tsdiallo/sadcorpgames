/**
 * Règles de compte pures (sans base ni réseau), testées unitairement.
 *
 * Âge : on recueille seulement une ANNÉE de naissance déclarée (pas de preuve d'âge, pas de date
 * complète : collecte minimale). Une année ne fixe pas l'âge au jour près : né en Y, on a
 * (année courante − Y − 1) ou (année courante − Y) ans selon la date. On retient l'âge MINIMAL
 * possible, donc l'interprétation prudente :
 * - compte : âge minimal ≥ 15 ans ;
 * - paiement réel (G8) : âge minimal ≥ 18 ans.
 * Un joueur de 15 ans né en fin d'année peut donc devoir attendre le 1er janvier : choix
 * documenté, à revoir si le relecteur préfère demander aussi le mois.
 */
export const ACCOUNT_MIN_AGE = 15;
export const PURCHASE_MIN_AGE = 18;
export const OLDEST_BIRTH_YEAR = 1900;

export function minimumAge(birthYear: number, now: Date = new Date()): number {
  return now.getUTCFullYear() - birthYear - 1;
}

export function isValidBirthYear(value: unknown, now: Date = new Date()): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= OLDEST_BIRTH_YEAR &&
    value <= now.getUTCFullYear()
  );
}

export type AgeCheck = { ok: true } | { ok: false; reason: 'invalid' | 'too-young' };

export function checkAccountAge(birthYear: unknown, now: Date = new Date()): AgeCheck {
  if (!isValidBirthYear(birthYear, now)) return { ok: false, reason: 'invalid' };
  return minimumAge(birthYear, now) >= ACCOUNT_MIN_AGE
    ? { ok: true }
    : { ok: false, reason: 'too-young' };
}

export function canPurchase(birthYear: number, now: Date = new Date()): boolean {
  return minimumAge(birthYear, now) >= PURCHASE_MIN_AGE;
}

/**
 * Pseudo : 3 à 20 caractères, lettres (accents compris), chiffres, « _ » et « - » ; commence par
 * une lettre ou un chiffre. Unicité insensible à la casse (le plugin username stocke la forme en
 * minuscules et garde la casse d'affichage). Les préfixes réservés aux comptes anonymisés sont
 * refusés.
 */
export const PSEUDO_MIN = 3;
export const PSEUDO_MAX = 20;
const PSEUDO_RE = /^[\p{L}\p{N}][\p{L}\p{N}_-]*$/u;
export const RETIRED_PREFIX = 'retire_';
export const RETIRED_DISPLAY_NAME = 'Joueur retiré';

export function isValidPseudo(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const length = [...value].length;
  return (
    length >= PSEUDO_MIN &&
    length <= PSEUDO_MAX &&
    PSEUDO_RE.test(value) &&
    !value.toLowerCase().startsWith(RETIRED_PREFIX)
  );
}

/** Préférences de profil (aucune n'a d'effet sur le jeu). */
export const STATUS_VISIBILITY = ['everyone', 'friends', 'invisible'] as const;
export type StatusVisibility = (typeof STATUS_VISIBILITY)[number];
export const THEMES = ['dark', 'light'] as const;
/** Avatars proposés (liste fermée, pas d'envoi d'image au premier livrable). */
export const AVATARS = ['pion', 'cavalier', 'tour', 'fou', 'dame', 'roi', 'de', 'etoile'] as const;
