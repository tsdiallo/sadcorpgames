import type { Leitmotiv, Look, Manifest, Rarity, Season, Slot } from './schema';

/** Objet tel que la boutique et le moteur le lisent aujourd'hui (forme de `catalog.ts`). */
export interface CatalogItem {
  id: string;
  slot: Slot;
  name: string;
  description: string;
  rarity: Rarity;
  season: string;
  collection?: string;
  limited: boolean;
  payingOnly: boolean;
  priceJetons: number | null;
  priceEclats: number | null;
  isDefault?: boolean;
  /** Inclus pour tous sans achat (pas l'objet de base). */
  included?: boolean;
  style: Look;
  /** Lot 5 : motif de 3 notes d'un Légendaire. */
  leitmotiv?: Leitmotiv;
}

export function toCatalogItem(m: Manifest): CatalogItem {
  return {
    id: m.id,
    slot: m.category,
    name: m.name,
    description: m.description,
    rarity: m.rarity,
    season: m.season,
    collection: m.collection,
    ...(m.isDefault ? { isDefault: true } : {}),
    ...(m.included ? { included: true } : {}),
    style: m.look,
    ...(m.leitmotiv ? { leitmotiv: m.leitmotiv } : {}),
    limited: m.limited,
    payingOnly: m.payingOnly,
    priceJetons: m.price.jetons,
    priceEclats: m.price.eclats,
  };
}

/** Catalogue ordonné à partir des manifestes valides. */
export function catalogFrom(manifests: readonly Manifest[]): CatalogItem[] {
  return [...manifests].sort((a, b) => a.order - b.order).map(toCatalogItem);
}

/** Disponibilité à l'achat aujourd'hui (les objets limités hors fenêtre restent VISIBLES). */
export function availability(
  item: Pick<CatalogItem, 'isDefault' | 'included' | 'limited' | 'season'>,
  seasons: readonly Season[],
  now: Date = new Date(),
): 'available' | 'past' | 'upcoming' | 'default' {
  if (item.isDefault || item.included) return 'default';
  if (!item.limited) return 'available';
  const season = seasons.find((s) => s.id === item.season);
  if (!season?.from || !season.until) return 'available';
  if (now < new Date(season.from)) return 'upcoming';
  if (now >= new Date(season.until)) return 'past';
  return 'available';
}
