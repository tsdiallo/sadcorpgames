/**
 * Paiements réels (phase 3, G8) : lots d'Éclats, retour de paiement, achats, reçus.
 * Le client n'a aucune autorité : il ne crédite rien, il affiche ce que le serveur confirme.
 * Aucune donnée de carte ne transite ici (page de paiement du prestataire).
 */
export interface Pack {
  sku: string;
  eclats: number;
  priceCents: number;
  currency: string;
  label: string;
}

export interface PaymentsInfo {
  enabled: boolean;
  provider: 'stripe' | 'simulator' | null;
  packs: Pack[];
  consent: { text: string; version: string };
}

export interface Purchase {
  id: string;
  sku: string;
  eclats: number;
  amountCents: number;
  currency: string;
  state: string;
  receiptNumber: string | null;
  createdAt: string;
  fulfilledAt: string | null;
  refundRequestedAt: string | null;
  refundedCents: number;
  eclatsWithdrawn: number;
  disputeStatus: string | null;
}

export interface Seller {
  publisher: string;
  address: string;
  contactEmail: string;
  host: string;
}

export interface Receipt {
  purchase: Purchase;
  seller: Seller;
  consent: { text: string; version: string; acceptedAt: string | null };
  withdrawalForm: string;
  invoice: { number: null; amountExclTaxCents: null; taxRateBasisPoints: null };
}

export interface LegalInfo {
  seller: Seller;
  packs: Pack[];
  consent: { text: string; version: string };
  withdrawalForm: string;
}

export type Result<T> = { ok: true; data: T } | { ok: false; status: number; message: string };

async function call<T>(path: string, body?: object): Promise<Result<T>> {
  try {
    const res = await fetch(path, {
      credentials: 'same-origin',
      ...(body
        ? {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          }
        : {}),
    });
    const data = (await res.json().catch(() => ({}))) as T & { message?: string };
    if (res.ok) return { ok: true, data };
    return { ok: false, status: res.status, message: data.message ?? 'Demande refusée.' };
  } catch {
    return { ok: false, status: 0, message: 'Serveur injoignable.' };
  }
}

export const paymentsApi = {
  info: () => call<PaymentsInfo>('/api/payments'),
  legal: () => call<LegalInfo>('/api/legal'),
  checkout: (sku: string, consent: boolean) =>
    call<{ url: string }>('/api/payments/checkout', { sku, consent }),
  returned: (sessionId: string) =>
    call<{ purchase: Purchase }>('/api/payments/return', { sessionId }),
  cancel: (purchaseId: string) => call<{ ok: true }>('/api/payments/cancel', { purchaseId }),
  list: () => call<{ purchases: Purchase[] }>('/api/payments/purchases'),
  receipt: (id: string) => call<Receipt>(`/api/payments/purchases/${encodeURIComponent(id)}`),
  requestRefund: (id: string) =>
    call<{ purchase: Purchase }>(
      `/api/payments/purchases/${encodeURIComponent(id)}/refund-request`,
      {},
    ),
  /** Simulateur de développement uniquement (refusé par le serveur sinon). */
  dev: (ref: string, action: 'pay' | 'refund' | 'dispute-open' | 'dispute-won' | 'dispute-lost') =>
    call<{ ok: true }>(`/api/payments/dev/${encodeURIComponent(ref)}/${action}`, {}),
};

const money = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
export const formatPrice = (cents: number): string => money.format(cents / 100);

export const STATE_LABEL: Record<string, string> = {
  pending: 'Paiement en attente',
  fulfilled: 'Payé — Éclats crédités',
  expired: 'Abandonné',
  refund_requested: 'Remboursement demandé',
  refunded: 'Remboursé',
  partially_refunded: 'Remboursé en partie',
  disputed: 'Contestation en cours',
  failed: 'Échec',
};

export const DISPUTE_LABEL: Record<string, string> = {
  open: 'contestation ouverte (Éclats gelés)',
  won: 'contestation close en faveur du vendeur',
  lost: 'contestation perdue (Éclats retirés)',
  warning_closed: 'alerte close',
};
