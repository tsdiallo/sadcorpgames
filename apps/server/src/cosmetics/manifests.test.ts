import { describe, expect, it } from 'vitest';
import { CATALOG, SEASONS } from './catalog.js';

/**
 * Lot 0 : le catalogue est lu dans les manifestes JSON (packages/cosmetics/manifests). Garde-fou
 * des comptes existants : identifiants, emplacements, raretés et prix figés (instantané) — un
 * inventaire ou un équipement en base désigne toujours le même objet, au même prix.
 */
describe('catalogue lu dans les manifestes', () => {
  it('identifiants, emplacements, raretés et prix inchangés', () => {
    expect(
      CATALOG.map((i) => ({
        id: i.id,
        slot: i.slot,
        rarity: i.rarity,
        season: i.season,
        limited: i.limited,
        payingOnly: i.payingOnly,
        priceJetons: i.priceJetons,
        priceEclats: i.priceEclats,
        isDefault: i.isDefault ?? false,
      })),
    ).toMatchSnapshot();
  });

  it('saisons inchangées', () => {
    expect(SEASONS).toMatchSnapshot();
  });
});
