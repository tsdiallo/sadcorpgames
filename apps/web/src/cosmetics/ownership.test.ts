import { describe, expect, it } from 'vitest';
import { formatAcquired, ownershipLine } from './ownership';

/** Lot 1.5 : un objet possédé garde son prix, grisé, avec « Possédé » et sa date d'obtention. */
const base = {
  owned: false,
  availability: 'available' as const,
  priceJetons: 3000,
  priceEclats: 300,
};

describe('ligne de statut d’une carte', () => {
  it('en vente : disponibilité et prix normal', () => {
    expect(ownershipLine(base)).toEqual({
      status: 'En vente',
      price: '3000 Jetons ou 300 Éclats',
      priceMuted: false,
    });
  });

  it('possédé : « Possédé depuis le … » et prix grisé, pour mémoire', () => {
    const line = ownershipLine({ ...base, owned: true, acquiredAt: '2026-12-03T10:00:00.000Z' });
    expect(line.status).toBe('Possédé depuis le 3 décembre 2026');
    expect(line.price).toBe('Prix : 3000 Jetons ou 300 Éclats');
    expect(line.priceMuted).toBe(true);
  });

  it('possédé sans date connue : « Possédé » seul, prix toujours affiché', () => {
    const line = ownershipLine({ ...base, owned: true });
    expect(line.status).toBe('Possédé');
    expect(line.priceMuted).toBe(true);
  });

  it('objet payant uniquement : seul le prix en Éclats', () => {
    expect(ownershipLine({ ...base, priceJetons: null, owned: true }).price).toBe(
      'Prix : 300 Éclats',
    );
  });

  it('objet de base : « Inclus », sans prix', () => {
    expect(
      ownershipLine({ ...base, owned: true, isDefault: true, priceJetons: 0, priceEclats: null }),
    ).toEqual({ status: 'Inclus', price: null, priceMuted: false });
  });

  it('saison passée non possédée : plus en vente, prix pour information', () => {
    expect(ownershipLine({ ...base, availability: 'past' }).status).toBe(
      'Saison passée — plus en vente',
    );
  });

  it('date illisible : ignorée', () => {
    expect(formatAcquired('pas une date')).toBeNull();
  });
});
