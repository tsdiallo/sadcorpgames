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
import type {
  CatalogItem as ServedItem,
  Look as Style,
  Rarity,
  Season,
  Slot,
} from '@jeux/cosmetics';

/**
 * Types partagés avec le serveur : ils viennent du schéma des manifestes (paquet
 * @jeux/cosmetics, Lot 0) au lieu d'être recopiés ici. Import de types seulement : rien de plus
 * dans le code envoyé au navigateur.
 */
export type {
  BoardMotif,
  HunterStyle,
  Look as Style,
  MatStyle,
  ParticleStyle,
  Rarity,
  Season,
  Slot,
} from '@jeux/cosmetics';

/** Objet tel que le serveur le sert : le manifeste, plus sa disponibilité et sa possession. */
export interface CatalogItem extends ServedItem {
  availability: 'available' | 'past' | 'upcoming' | 'default';
  owned: boolean;
  /** Date d'obtention (ISO), pour un objet possédé hors objets de base (Lot 1.5). */
  acquiredAt?: string;
}

export interface CosmeticsState {
  catalogVersion: number;
  seasons: Season[];
  items: CatalogItem[];
  loadout: Partial<Record<Slot, string>>;
  balance: { jetons: number; eclats: number } | null;
  signedIn: boolean;
  unlockedAchievements?: string[];
}

let state: CosmeticsState | null = null;
let revision = 0;
export function resetCosmetics(): void {
  revision++;
  loading = null;
  state = null;
  trial = null;
}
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
  voice: 'Voix',
};

/** Charge (une fois) catalogue, inventaire et équipement. Ne lève jamais. */
export function loadCosmetics(force = false): Promise<CosmeticsState | null> {
  if (state && !force) return Promise.resolve(state);
  if (loading && !force) return loading;
  const current = ++revision;
  loading = (async () => {
    try {
      // Sans session, pas d'appel à /api/cosmetics (il répondrait 401) : catalogue public seul.
      const signedIn = (await accountApi.me()) !== null;
      const mine = signedIn ? await fetch('/api/cosmetics', { credentials: 'same-origin' }) : null;
      if (mine?.ok) {
        const data = (await mine.json()) as Omit<CosmeticsState, 'signedIn'>;
        if (revision !== current) return null;
        state = { ...data, signedIn: true };
        return state;
      }
      const pub = await fetch('/api/catalog', { credentials: 'same-origin' });
      if (!pub.ok) return null;
      const data = (await pub.json()) as Pick<
        CosmeticsState,
        'catalogVersion' | 'seasons' | 'items'
      >;
      if (revision !== current) return null;
      state = { ...data, loadout: {}, balance: null, signedIn: false };
      return state;
    } catch {
      return null;
    } finally {
      if (revision === current) loading = null;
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
  return (myItem(slot)?.style as Extract<Style, { slot: S }> | undefined) ?? null;
}

/** Mon objet équipé (essai et banc compris), hors objet de base : null sinon. */
export function myItem(slot: Slot): CatalogItem | null {
  if (!state) return null;
  // Essai en partie (Lot 1.3) : l'objet essayé remplace l'équipement de SON emplacement, ici
  // seulement (rien n'est équipé ni enregistré côté serveur).
  const tried = trial ? state.items.find((i) => i.id === trial) : undefined;
  if (tried && tried.slot === slot) return tried;
  if (BENCH === 'legendary') {
    // L'objet le plus rare de l'emplacement (légendaire s'il existe, sinon épique…).
    const order: Rarity[] = ['legendaire', 'epique', 'rare', 'commun'];
    for (const r of order) {
      const best = state.items.find((i) => i.slot === slot && i.rarity === r && !i.isDefault);
      if (best) return best;
    }
  }
  const item = state.items.find((i) => i.id === state?.loadout[slot]);
  if (!item || item.isDefault || item.slot !== slot) return null;
  return item;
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

// --- Essai en partie (Lot 1.3) -------------------------------------------------------------------
let trial: string | null = null;

/**
 * Essaie un objet du catalogue dans une partie locale, sans l'équiper : purement visuel (aucun
 * effet sur le jeu), jamais envoyé au serveur ; la partie d'essai n'est pas enregistrée.
 */
export function startTrial(itemId: string): CatalogItem | null {
  const item = state?.items.find((i) => i.id === itemId) ?? null;
  trial = item && trialGame(item) ? item.id : null;
  return trial ? item : null;
}

export function endTrial(): void {
  trial = null;
}

export function trialItem(): CatalogItem | null {
  return (trial && state?.items.find((i) => i.id === trial)) || null;
}

/** Jeu où essayer un objet (null : rien à voir en partie, comme un cadre de profil). */
export function trialGame(item: Pick<CatalogItem, 'slot'>): 'chess' | 'ludo' | null {
  switch (item.slot) {
    case 'ludo-board':
    case 'ludo-tokens':
    case 'dice':
      return 'ludo';
    case 'frame':
      return null;
    default:
      return 'chess';
  }
}

export function benchActive(): boolean {
  return BENCH === 'legendary';
}
