import type { CatalogItem } from './store';

/**
 * Ligne de statut d'une carte de la boutique (Lot 1.5). Un objet possédé garde son prix affiché,
 * grisé, pour qu'on sache ce qu'il vaut ; « Possédé » et la date d'obtention le disent en toutes
 * lettres (jamais la couleur seule).
 */
export const AVAILABILITY_LABEL: Record<CatalogItem['availability'], string> = {
  available: 'En vente',
  past: 'Saison passée — plus en vente',
  upcoming: 'À venir',
  default: 'Inclus',
};

export interface OwnershipLine {
  /** « Possédé depuis le 3 décembre 2026 », « Inclus », « En vente »… */
  status: string;
  /** Prix du catalogue (null : gratuit ou sans prix). */
  price: string | null;
  /** Le prix est affiché pour mémoire (objet possédé) : grisé, rien à payer. */
  priceMuted: boolean;
}

const DATE = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

export function formatAcquired(iso: string): string | null {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : DATE.format(new Date(t));
}

export function ownershipLine(
  item: Pick<
    CatalogItem,
    | 'owned'
    | 'isDefault'
    | 'included'
    | 'availability'
    | 'priceJetons'
    | 'priceEclats'
    | 'acquiredAt'
  >,
): OwnershipLine {
  const owned = item.owned || item.isDefault === true || item.included === true;
  const parts = [
    item.priceJetons ? `${item.priceJetons} Jetons` : null,
    item.priceEclats ? `${item.priceEclats} Éclats` : null,
  ].filter((x): x is string => x !== null);
  const prices = parts.length ? parts.join(' ou ') : null;
  if (!owned) {
    return { status: AVAILABILITY_LABEL[item.availability], price: prices, priceMuted: false };
  }
  if (item.isDefault || item.included) return { status: 'Inclus', price: null, priceMuted: false };
  const since = item.acquiredAt ? formatAcquired(item.acquiredAt) : null;
  return {
    status: since ? `Possédé depuis le ${since}` : 'Possédé',
    price: prices ? `Prix : ${prices}` : null,
    priceMuted: true,
  };
}
