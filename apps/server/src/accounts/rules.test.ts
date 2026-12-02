import { describe, expect, it } from 'vitest';
import { ARGON2_PARAMS, hashPassword, verifyPassword } from './password.js';
import {
  canPurchase,
  checkAccountAge,
  isValidBirthYear,
  isValidPseudo,
  minimumAge,
} from './rules.js';

const NOW = new Date('2026-12-02T12:00:00Z');

describe('déclaration d’âge (année de naissance seule, interprétation prudente)', () => {
  it('âge minimal possible = année courante − année de naissance − 1', () => {
    expect(minimumAge(2010, NOW)).toBe(15);
    expect(minimumAge(2011, NOW)).toBe(14);
  });

  it('compte : 15 ans minimum ; plus jeune refusé avec un motif clair', () => {
    expect(checkAccountAge(2010, NOW)).toEqual({ ok: true });
    expect(checkAccountAge(1980, NOW)).toEqual({ ok: true });
    expect(checkAccountAge(2011, NOW)).toEqual({ ok: false, reason: 'too-young' });
    expect(checkAccountAge(2020, NOW)).toEqual({ ok: false, reason: 'too-young' });
  });

  it('année invalide refusée (hors bornes, non entière, absente)', () => {
    for (const bad of [1899, 2027, 2000.5, '2000', null, undefined]) {
      expect(isValidBirthYear(bad, NOW)).toBe(false);
      expect(checkAccountAge(bad, NOW)).toEqual({ ok: false, reason: 'invalid' });
    }
  });

  it('paiement réel (G8) : 18 ans minimum', () => {
    expect(canPurchase(2007, NOW)).toBe(true);
    expect(canPurchase(2008, NOW)).toBe(false);
    expect(canPurchase(2010, NOW)).toBe(false);
  });
});

describe('pseudo', () => {
  it('3 à 20 caractères, lettres (accents), chiffres, _ et -', () => {
    for (const ok of ['Léa', 'joueur_42', 'Cavalier-Noir', 'abc', 'a'.repeat(20)]) {
      expect(isValidPseudo(ok)).toBe(true);
    }
  });

  it('refusé : trop court / long, espace, symbole, début par _ , préfixe réservé', () => {
    for (const bad of [
      'ab',
      'a'.repeat(21),
      'deux mots',
      'x@y',
      '_abc',
      'retire_abc',
      'RETIRE_x1',
      42,
    ]) {
      expect(isValidPseudo(bad)).toBe(false);
    }
  });
});

describe('mot de passe (Argon2id)', () => {
  it('haché au format PHC argon2id, jamais en clair, vérifiable', async () => {
    const hash = await hashPassword('correct horse battery');
    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(hash).toContain(`m=${ARGON2_PARAMS.memoryCost},t=${ARGON2_PARAMS.timeCost},p=1`);
    expect(hash).not.toContain('correct horse');
    expect(await verifyPassword({ hash, password: 'correct horse battery' })).toBe(true);
    expect(await verifyPassword({ hash, password: 'mauvais' })).toBe(false);
    expect(await verifyPassword({ hash: 'illisible', password: 'x' })).toBe(false);
  });
});
