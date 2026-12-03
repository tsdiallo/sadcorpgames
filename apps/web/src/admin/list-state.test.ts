import { describe, expect, it } from 'vitest';
import { EMPTY_TEXT, listStatus } from './list-state';

describe('listes du panneau d’administration', () => {
  it('chargement, erreur, vide, rempli', () => {
    expect(listStatus(null, 0)).toBe('loading');
    expect(listStatus({ ok: false }, 0)).toBe('error');
    expect(listStatus({ ok: true }, 0)).toBe('empty');
    expect(listStatus({ ok: true }, 3)).toBe('ready');
  });

  it('chaque onglet a un état vide explicite', () => {
    for (const text of Object.values(EMPTY_TEXT)) expect(text.length).toBeGreaterThan(20);
    expect(EMPTY_TEXT.purchases).toContain('Aucun achat');
    expect(EMPTY_TEXT.actions).toContain('Aucune action journalisée');
  });
});
