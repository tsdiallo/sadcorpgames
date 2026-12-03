/**
 * Lots d'Éclats vendus contre de l'argent réel (G8). Les paliers 100 / 400 / 1 000 sont une
 * structure de travail ; les PRIX EN EUROS sont un point ouvert du cahier des charges : les
 * valeurs ci-dessous sont des PRIX DE TEST (mode test du prestataire), à fixer avant toute mise
 * en ligne, et peuvent être remplacées par PAYMENT_PACK_PRICES_CENTS (voir .env.example).
 *
 * Conversion permise : argent réel -> Éclats. Jamais de Jetons vendus, jamais de conversion
 * entre soldes, aucun avantage de jeu : un lot ne contient que des Éclats, au contenu affiché.
 */
export interface Pack {
  sku: string;
  eclats: number;
  priceCents: number;
  currency: 'eur';
  label: string;
}

export const DEFAULT_TEST_PRICES_CENTS = [199, 699, 1499] as const;

export function buildPacks(pricesCents: readonly number[] = DEFAULT_TEST_PRICES_CENTS): Pack[] {
  const tiers = [100, 400, 1000];
  return tiers.map((eclats, i) => ({
    sku: `eclats-${eclats}`,
    eclats,
    priceCents: pricesCents[i] ?? DEFAULT_TEST_PRICES_CENTS[i] ?? 0,
    currency: 'eur',
    label: `${eclats} Éclats`,
  }));
}

/**
 * Case de consentement distincte, non pré-cochée (directive 2011/83/UE, art. 16 m ; code de la
 * consommation, art. L. 221-28 13° et L. 221-13). Le texte est versionné : la version acceptée
 * est journalisée avec l'achat. Toute modification du texte change la version.
 */
export const CONSENT_VERSION = '2026-12-03';
export const CONSENT_TEXT =
  'Je demande l’exécution immédiate du contrat : les Éclats sont crédités dès la confirmation du paiement. ' +
  'Je reconnais perdre ainsi mon droit de rétractation pour ce contenu numérique.';
