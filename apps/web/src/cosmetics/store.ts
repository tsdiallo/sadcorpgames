import { accountApi } from '../account/api';

/**
 * Cosmétiques côté client (phase 3, G7). Le client n'a AUCUNE autorité : il lit le catalogue, son
 * inventaire et son équipement au serveur, et applique les styles reçus. Équiper ou acheter passe
 * toujours par le serveur (qui refuse un objet non possédé).
 *
 * Ce que voit chacun (choix documenté, appliqué partout) :
 * - ses PROPRES cosmétiques en entier : plateau, set, pions, dé, sons, aura, traînée, finisher ;
 * - pour les AUTRES joueurs : seulement leur set d'échecs ou leurs pions (matériaux), sans aucune
 *   particule, traînée, finisher ni son — pour protéger les images par seconde de chacun.
 *
 * Sans compte ou sans serveur : objets de base, aucune requête bloquante.
 * Banc d'essai de performance : `?fxbench=legendary` équipe localement (aperçu, jamais côté
 * serveur) un légendaire dans chaque emplacement, pour mesurer les FPS avec `?debug=1`.
 */
export type Slot =
  | 'chess-board'
  | 'chess-set'
  | 'ludo-board'
  | 'ludo-tokens'
  | 'dice'
  | 'aura'
  | 'trail'
  | 'finisher'
  | 'sounds'
  | 'frame';

export interface MatStyle {
  color?: string;
  roughness: number;
  metalness: number;
  emissive?: string;
  emissiveIntensity?: number;
  /** Vernis (0–1) : couche brillante par-dessus la matière (laque, porcelaine, galet poli). */
  clearcoat?: number;
  /** Irisation (0–1) : reflets changeants de la nacre ou d'une bulle de savon. */
  iridescence?: number;
  /** Reflet satiné (0–1), couleur facultative : tissu, velours. */
  sheen?: number;
  sheenColor?: string;
  /** Force des reflets de l'environnement (défaut 1 dès qu'une finition en a besoin). */
  envIntensity?: number;
  /**
   * Pions sans couleur propre : mélange la couleur de l'équipe vers `color` (0–1), par exemple vers
   * un blanc nacré, sans perdre la couleur qui identifie le joueur.
   */
  tint?: { color: string; amount: number };
}

export interface ParticleStyle {
  color: string;
  count: number;
  size: number;
  spread: number;
  durationMs: number;
}

export type Style =
  | { slot: 'chess-board'; light: string; dark: string; frame: string; base: string }
  | { slot: 'chess-set'; white: MatStyle; black: MatStyle }
  | { slot: 'ludo-board'; paper: string; base: string }
  | { slot: 'ludo-tokens'; mat: MatStyle }
  | { slot: 'dice'; body: string; pip: string; edge?: string; glow?: string }
  | { slot: 'aura'; particles: ParticleStyle }
  | { slot: 'trail'; particles: ParticleStyle }
  | { slot: 'finisher'; particles: ParticleStyle }
  | { slot: 'sounds'; pitch: number; wave: 'sine' | 'triangle' | 'square' }
  | { slot: 'frame'; color: string; width: number };

export type Rarity = 'commun' | 'rare' | 'epique' | 'legendaire';

export interface CatalogItem {
  id: string;
  slot: Slot;
  name: string;
  description: string;
  rarity: Rarity;
  season: string;
  limited: boolean;
  payingOnly: boolean;
  priceJetons: number | null;
  priceEclats: number | null;
  isDefault?: boolean;
  style: Style;
  availability: 'available' | 'past' | 'upcoming' | 'default';
  owned: boolean;
}

export interface Season {
  id: string;
  name: string;
  year: number;
  from?: string;
  until?: string;
}

export interface CosmeticsState {
  catalogVersion: number;
  seasons: Season[];
  items: CatalogItem[];
  loadout: Partial<Record<Slot, string>>;
  balance: { jetons: number; eclats: number } | null;
  signedIn: boolean;
}

let state: CosmeticsState | null = null;
let loading: Promise<CosmeticsState | null> | null = null;
const BENCH =
  typeof location !== 'undefined' && new URLSearchParams(location.search).get('fxbench');

export const RARITY_LABEL: Record<Rarity, string> = {
  commun: 'Commun',
  rare: 'Rare',
  epique: 'Épique',
  legendaire: 'Légendaire',
};

export const SLOT_LABEL: Record<Slot, string> = {
  'chess-board': 'Échiquier',
  'chess-set': 'Pièces d’échecs',
  'ludo-board': 'Plateau de Ludo',
  'ludo-tokens': 'Pions de Ludo',
  dice: 'Dé',
  aura: 'Aura de prise',
  trail: 'Traînée',
  finisher: 'Finisher (mat, arrivée)',
  sounds: 'Sons',
  frame: 'Cadre de profil',
};

/** Charge (une fois) catalogue, inventaire et équipement. Ne lève jamais. */
export function loadCosmetics(force = false): Promise<CosmeticsState | null> {
  if (state && !force) return Promise.resolve(state);
  if (loading && !force) return loading;
  loading = (async () => {
    try {
      // Sans session, pas d'appel à /api/cosmetics (il répondrait 401) : catalogue public seul.
      const signedIn = (await accountApi.me()) !== null;
      const mine = signedIn ? await fetch('/api/cosmetics', { credentials: 'same-origin' }) : null;
      if (mine?.ok) {
        const data = (await mine.json()) as Omit<CosmeticsState, 'signedIn'>;
        state = { ...data, signedIn: true };
        return state;
      }
      const pub = await fetch('/api/catalog', { credentials: 'same-origin' });
      if (!pub.ok) return null;
      const data = (await pub.json()) as Pick<
        CosmeticsState,
        'catalogVersion' | 'seasons' | 'items'
      >;
      state = { ...data, loadout: {}, balance: null, signedIn: false };
      return state;
    } catch {
      return null;
    } finally {
      loading = null;
    }
  })();
  return loading;
}

export function cosmeticsState(): CosmeticsState | null {
  return state;
}

/** Style d'un objet par son identifiant (pour les sets et pions des autres joueurs). */
export function styleOf(itemId: string | undefined): Style | null {
  if (!itemId || !state) return null;
  return state.items.find((i) => i.id === itemId)?.style ?? null;
}

/**
 * Mon style équipé dans un emplacement (ou, en banc d'essai, un légendaire partout). Null pour
 * l'objet de base : la scène garde alors exactement son apparence d'origine (v2).
 */
export function myStyle<S extends Slot>(slot: S): Extract<Style, { slot: S }> | null {
  if (!state) return null;
  if (BENCH === 'legendary') {
    // L'objet le plus rare de l'emplacement (légendaire s'il existe, sinon épique…).
    const order: Rarity[] = ['legendaire', 'epique', 'rare', 'commun'];
    for (const r of order) {
      const best = state.items.find((i) => i.slot === slot && i.rarity === r && !i.isDefault);
      if (best) return best.style as Extract<Style, { slot: S }>;
    }
  }
  const item = state.items.find((i) => i.id === state?.loadout[slot]);
  if (!item || item.isDefault || item.slot !== slot) return null;
  return item.style as Extract<Style, { slot: S }>;
}

/** Style d'un objet d'un AUTRE joueur, s'il est du bon emplacement (et pas l'objet de base). */
export function otherStyle<S extends Slot>(
  slot: S,
  itemId: string | undefined,
): Extract<Style, { slot: S }> | null {
  if (!itemId || !state) return null;
  const item = state.items.find((i) => i.id === itemId);
  if (!item || item.isDefault || item.slot !== slot) return null;
  return item.style as Extract<Style, { slot: S }>;
}

/**
 * Attend le catalogue au plus `ms` millisecondes avant d'ouvrir une partie : sans réponse, la
 * partie s'ouvre avec l'apparence de base (le jeu ne dépend jamais des cosmétiques).
 */
export function cosmeticsReady(ms = 1500): Promise<void> {
  return Promise.race([
    loadCosmetics().then(() => undefined),
    new Promise<void>((r) => setTimeout(r, ms)),
  ]);
}

export function applyEquip(loadout: Partial<Record<Slot, string>>): void {
  if (state) state = { ...state, loadout };
}

export function benchActive(): boolean {
  return BENCH === 'legendary';
}
