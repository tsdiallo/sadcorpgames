import { availability as availabilityIn, type CatalogItem, type Slot } from '@jeux/cosmetics';
import { loadCatalog } from '@jeux/cosmetics/node';

/**
 * Catalogue cosmétique servi par le serveur (phase 3, G7 ; Lot 0). Les objets ne sont plus écrits
 * ici : un fichier JSON par objet dans `packages/cosmetics/manifests/`, validé au démarrage par le
 * schéma partagé. Un manifeste invalide est écarté et signalé dans les journaux, sans faire tomber
 * le serveur. Le client ne fait qu'afficher ce catalogue et équiper ce que le serveur autorise.
 *
 * Aucun objet n'a d'effet sur le jeu : règles, coups légaux, IA, gains et succès sont identiques
 * quel que soit l'équipement (testé). Jamais de boîte opaque : le contenu de chaque objet est
 * affiché.
 */
export const CATALOG_VERSION = 1;

export {
  SLOTS,
  type CatalogItem,
  type Look as Style,
  type MatStyle,
  type ParticleStyle,
  type Rarity,
  type Season,
  type Slot,
} from '@jeux/cosmetics';

const loaded = loadCatalog();
for (const r of loaded.rejected) {
  console.error(`[cosmétiques] manifeste refusé ${r.file} : ${r.errors.join(' ; ')}`);
}
if (loaded.items.length === 0) console.error('[cosmétiques] aucun objet chargé : boutique vide');

export const CATALOG: readonly CatalogItem[] = loaded.items;
export const SEASONS = loaded.seasons;

export function itemById(id: string): CatalogItem | undefined {
  return CATALOG.find((i) => i.id === id);
}

export function defaultItem(slot: Slot): CatalogItem | undefined {
  return CATALOG.find((i) => i.slot === slot && i.isDefault);
}

/** Disponibilité à l'achat aujourd'hui (les objets limités hors fenêtre restent VISIBLES). */
export function availability(
  item: CatalogItem,
  now: Date = new Date(),
): 'available' | 'past' | 'upcoming' | 'default' {
  return availabilityIn(item, SEASONS, now);
}
