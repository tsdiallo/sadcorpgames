import type { Look, Manifest, Rarity, Slot } from './schema';

/** Objet tel que la boutique et le moteur le lisent aujourd'hui (forme de `catalog.ts`). */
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
  style: Look;
}

export function toCatalogItem(m: Manifest): CatalogItem {
  return {
    id: m.id,
    slot: m.category,
    name: m.name,
    description: m.description,
    rarity: m.rarity,
    season: m.season,
    ...(m.isDefault ? { isDefault: true } : {}),
    style: m.look,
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
