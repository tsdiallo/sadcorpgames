import { describe, expect, it } from 'vitest';
import { ledgerAmount, ledgerLabel, type LedgerEntry } from './ledger-label';

const entry = (over: Partial<LedgerEntry>): LedgerEntry => ({
  currency: 'jetons',
  amount: 10,
  reason: 'game',
  origin: 'earned',
  achievement: null,
  ...over,
});

describe('libellés du grand livre', () => {
  it('un crédit admin s’affiche « Crédit admin », jamais « succès « ? » »', () => {
    const label = ledgerLabel(entry({ reason: 'Note libre', origin: 'admin' }));
    expect(label).toBe('Crédit admin');
    expect(label).not.toContain('?');
  });

  it('chaque origine a son libellé', () => {
    expect(ledgerLabel(entry({}))).toBe('Partie');
    expect(ledgerLabel(entry({ reason: 'achievement', achievement: 'Premier mat' }))).toBe(
      'Succès « Premier mat »',
    );
    expect(ledgerLabel(entry({ reason: 'item', origin: 'spent' }))).toBe('Achat en boutique');
    expect(ledgerLabel(entry({ reason: 'purchase', origin: 'purchased' }))).toBe('Achat d’Éclats');
    expect(ledgerLabel(entry({ reason: 'refund', origin: 'refund' }))).toBe('Remboursement');
    expect(ledgerLabel(entry({ reason: 'admin-grant', origin: 'admin' }))).toBe('Crédit admin');
  });

  it('un mouvement inconnu reste lisible', () => {
    // Réponse d'un serveur plus ancien : pas d'origine.
    const old: LedgerEntry = { currency: 'jetons', amount: 5, reason: 'autre', achievement: null };
    expect(ledgerLabel(old)).toBe('Mouvement');
  });

  it('le montant est signé', () => {
    expect(ledgerAmount({ amount: 40, currency: 'jetons' })).toBe('+40 Jetons');
    expect(ledgerAmount({ amount: -120, currency: 'eclats' })).toBe('−120 Éclats');
  });
});
