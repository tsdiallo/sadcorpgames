import { catalogFrom } from '@jeux/cosmetics';
import { loadManifests, loadSeasons } from '@jeux/cosmetics/node';
import { describe, expect, it } from 'vitest';
import { CATALOG, SEASONS } from './catalog.js';

/**
 * Lot 0 (0.a) : les manifestes JSON générés depuis `catalog.ts` décrivent EXACTEMENT le même
 * catalogue (mêmes identifiants, prix, raretés et apparences, même ordre). Garde-fou de la bascule
 * de l'étape 0.b, où `catalog.ts` disparaîtra au profit des manifestes.
 */
describe('manifestes et catalogue', () => {
  it('les manifestes reproduisent le catalogue à l’identique', () => {
    const { manifests, rejected } = loadManifests();
    expect(rejected).toEqual([]);
    expect(catalogFrom(manifests)).toEqual(CATALOG);
  });

  it('les saisons sont les mêmes', () => {
    expect(loadSeasons()).toEqual(SEASONS);
  });
});
