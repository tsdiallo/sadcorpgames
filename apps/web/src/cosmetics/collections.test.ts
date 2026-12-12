import { describe, expect, it } from 'vitest';
import { groupCollections } from './collections';

describe('collections de la boutique', () => {
  it('conserve les catégories seules si le serveur ne transmet pas les collections', () => {
    expect(groupCollections([{ owned: false }])).toEqual([]);
  });

  it('compte chaque objet inclus, de base ou acquis une seule fois', () => {
    const collection = 'afrique-ouest';
    const items = [
      { collection, owned: true, isDefault: true },
      { collection, owned: true },
      { collection, owned: false, included: true },
      { collection, owned: false, availability: 'past' },
    ];
    expect(groupCollections(items)).toEqual([
      { id: collection, name: 'Afrique de l’Ouest', items, owned: 3 },
    ]);
  });

  it('sépare les thèmes et accepte les nouveaux manifestes', () => {
    const groups = groupCollections([
      { collection: 'terre-rouge', owned: true },
      { collection: 'japon', owned: false },
    ]);
    expect(groups.map((g) => [g.name, g.owned])).toEqual([
      ['Japon', 0],
      ['terre rouge', 1],
    ]);
  });
});
