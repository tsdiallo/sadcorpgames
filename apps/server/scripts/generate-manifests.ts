/**
 * Lot 0 (0.a) : génère un manifeste JSON par objet de `catalog.ts`, avec les MÊMES identifiants
 * (inventaires et équipements en base restent valables, aucune migration). À lancer une fois :
 *   npx tsx apps/server/scripts/generate-manifests.ts
 * Le test « manifestes identiques au catalogue » garantit l'équivalence.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Manifest } from '@jeux/cosmetics';
import { MANIFESTS_DIR } from '@jeux/cosmetics/node';
import { CATALOG, type CatalogItem } from '../src/cosmetics/catalog.js';

const COLLECTION: Record<string, string> = {
  fondation: 'fondation',
  'ete-2026': 'ete-2026',
  'hiver-2027': 'solstice',
};

function effectsOf(item: CatalogItem): Pick<Manifest, 'effects' | 'reduced' | 'budget'> {
  const zero = { triangles: 0, drawCalls: 0, textureKB: 0, gltfKB: 0, particles: 0 };
  const s = item.style;
  if (s.slot === 'aura') {
    return {
      effects: { onCapture: { preset: 'burst' } },
      reduced: { onCapture: 'none' },
      budget: { ...zero, triangles: 96, drawCalls: 2, textureKB: 16, particles: s.particles.count },
    };
  }
  if (s.slot === 'finisher') {
    return {
      effects: { onWin: { preset: 'burst', params: { kind: 'finisher' } } },
      reduced: { onWin: 'none' },
      budget: { ...zero, triangles: 96, drawCalls: 2, textureKB: 16, particles: s.particles.count },
    };
  }
  if (s.slot === 'trail') {
    return {
      effects: { onMove: { preset: 'trail' } },
      reduced: { onMove: 'none' },
      budget: { ...zero, drawCalls: 1, textureKB: 16, particles: s.particles.count },
    };
  }
  // Pièces, pions, plateaux, dés : le modèle de base partagé, recoloré (coût propre nul).
  return { effects: {}, reduced: {}, budget: zero };
}

mkdirSync(MANIFESTS_DIR, { recursive: true });
CATALOG.forEach((item, order) => {
  const m: Manifest = {
    id: item.id,
    category: item.slot,
    rarity: item.rarity,
    collection: COLLECTION[item.season] ?? item.season,
    season: item.season,
    order,
    name: item.name,
    description: item.description,
    ...(item.isDefault ? { isDefault: true } : {}),
    limited: item.limited,
    payingOnly: item.payingOnly,
    price: { jetons: item.priceJetons, eclats: item.priceEclats },
    look: item.style as Manifest['look'],
    assets: [],
    licence: { type: 'procedural', note: 'généré par le code du dépôt (GPL-3.0)' },
    ...effectsOf(item),
  };
  writeFileSync(join(MANIFESTS_DIR, `${item.id}.json`), JSON.stringify(m, null, 2) + '\n');
});
console.log(`${CATALOG.length} manifestes écrits dans ${MANIFESTS_DIR}`);
