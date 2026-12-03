/**
 * Libellés des mouvements du grand livre (écran « Succès », derniers mouvements). L'origine vient
 * du serveur ; un mouvement inconnu reste lisible (« Mouvement »), jamais « ? ».
 */
export interface LedgerEntry {
  currency: 'jetons' | 'eclats';
  amount: number;
  reason: string;
  /** earned, spent, purchased, refund, adjustment, admin (absent d'un serveur plus ancien). */
  origin?: string;
  achievement: string | null;
}

export function ledgerLabel(entry: LedgerEntry): string {
  switch (entry.origin) {
    case 'admin':
      return 'Crédit admin';
    case 'spent':
      return 'Achat en boutique';
    case 'purchased':
      return 'Achat d’Éclats';
    case 'refund':
      return 'Remboursement';
    case 'adjustment':
      return 'Ajustement';
    default:
      break;
  }
  if (entry.reason === 'game') return 'Partie';
  if (entry.achievement) return `Succès « ${entry.achievement} »`;
  return 'Mouvement';
}

/** Montant signé : « +40 Jetons », « −120 Éclats ». */
export function ledgerAmount(entry: Pick<LedgerEntry, 'amount' | 'currency'>): string {
  const unit = entry.currency === 'jetons' ? 'Jetons' : 'Éclats';
  const sign = entry.amount < 0 ? '−' : '+';
  return `${sign}${Math.abs(entry.amount)} ${unit}`;
}
