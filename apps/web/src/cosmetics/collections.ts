import type { CatalogItem } from './store';

const names = new Map([
  ['afrique-ouest', 'Afrique de l’Ouest'],
  ['ete-2026', 'Été 2026'],
  ['fondation', 'Fondation'],
  ['japon', 'Japon'],
  ['solstice', 'Solstice'],
]);

type Entry = Pick<CatalogItem, 'owned' | 'included' | 'isDefault' | 'collection'>;

/** Les collections traversent les emplacements et les saisons, y compris les éditions passées. */
export function groupCollections<T extends Entry>(items: readonly T[]) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    if (!item.collection) continue;
    const group = groups.get(item.collection) ?? [];
    group.push(item);
    groups.set(item.collection, group);
  }
  return Array.from(groups, ([id, entries]) => ({
    id,
    name: names.get(id) ?? id.replaceAll('-', ' '),
    items: entries,
    owned: entries.filter((i) => i.owned || i.included || i.isDefault).length,
  })).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}
