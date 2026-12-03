import { randomBytes } from 'node:crypto';
import { signatureHeader, verifySignature } from './signature.js';

/**
 * Prestataire de paiement isolé derrière une interface (cahier des charges, 3.2) : Stripe
 * Checkout sur le web ; un simulateur pour le développement local ; plus tard, si une app native
 * existait, un prestataire IAP / Play Billing derrière la même interface.
 *
 * Les secrets (sk_…, whsec_…) ne quittent jamais le serveur : ils ne sont ni journalisés, ni
 * renvoyés au client.
 */
export interface CheckoutInput {
  purchaseId: string;
  accountId: string;
  sku: string;
  label: string;
  amountCents: number;
  currency: string;
  catalogVersion: number;
  /** Clé d'idempotence de la requête de création (Idempotency-Key). */
  idempotencyKey: string;
  successUrl: string;
  cancelUrl: string;
  /** Expiration de la session (Stripe : 30 min minimum). */
  expiresAt: Date;
}

export interface CheckoutSession {
  id: string;
  /** open : en attente ; complete : terminée ; expired : abandonnée. */
  status: 'open' | 'complete' | 'expired';
  paymentStatus: 'paid' | 'unpaid' | 'no_payment_required';
  paymentIntent: string | null;
  amountTotal: number | null;
  currency: string | null;
  metadata: Record<string, string>;
}

/** Événement au format du prestataire (sous-ensemble utilisé). */
export interface ProviderEvent {
  id: string;
  type: string;
  data: { object: Record<string, unknown> };
}

export interface PaymentProvider {
  readonly name: 'stripe' | 'simulator';
  createCheckout(input: CheckoutInput): Promise<{ id: string; url: string }>;
  retrieveCheckout(id: string): Promise<CheckoutSession>;
  /** Vérifie la signature sur le corps brut puis l'analyse ; lève SignatureError sinon. */
  parseWebhook(rawBody: Buffer, signature: string | undefined): ProviderEvent;
  /** Remboursement (total si montant absent) ; ses effets arrivent par le webhook charge.refunded. */
  refund(paymentIntent: string, amountCents?: number): Promise<void>;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

/** Normalise une session Checkout (objet JSON du prestataire). */
export function toCheckoutSession(o: Record<string, unknown>): CheckoutSession {
  const status = o['status'];
  const paymentStatus = o['payment_status'];
  const intent = o['payment_intent'];
  return {
    id: String(o['id']),
    status: status === 'complete' || status === 'expired' ? status : 'open',
    paymentStatus:
      paymentStatus === 'paid' || paymentStatus === 'no_payment_required'
        ? paymentStatus
        : 'unpaid',
    paymentIntent:
      typeof intent === 'string'
        ? intent
        : intent &&
            typeof intent === 'object' &&
            typeof (intent as { id?: unknown }).id === 'string'
          ? (intent as { id: string }).id
          : null,
    amountTotal: typeof o['amount_total'] === 'number' ? o['amount_total'] : null,
    currency: typeof o['currency'] === 'string' ? o['currency'] : null,
    metadata: (o['metadata'] as Record<string, string> | undefined) ?? {},
  };
}

function parseEvent(rawBody: Buffer): ProviderEvent {
  const event = JSON.parse(rawBody.toString('utf8')) as ProviderEvent;
  if (typeof event?.id !== 'string' || typeof event.type !== 'string' || !event.data?.object) {
    throw new ProviderError('événement mal formé', 400);
  }
  return event;
}

// ---------------------------------------------------------------------------------------------
// Stripe Checkout (API REST, sans SDK : deux appels et une signature à vérifier).

export class StripeProvider implements PaymentProvider {
  readonly name = 'stripe' as const;

  constructor(
    private readonly secretKey: string,
    private readonly webhookSecret: string,
    private readonly apiBase = 'https://api.stripe.com',
  ) {}

  async createCheckout(input: CheckoutInput): Promise<{ id: string; url: string }> {
    const metadata = {
      accountId: input.accountId,
      sku: input.sku,
      catalogVersion: String(input.catalogVersion),
      purchaseId: input.purchaseId,
    };
    const form = new URLSearchParams();
    form.set('mode', 'payment');
    form.set('payment_method_types[0]', 'card');
    form.set('line_items[0][quantity]', '1');
    form.set('line_items[0][price_data][currency]', input.currency);
    form.set('line_items[0][price_data][unit_amount]', String(input.amountCents));
    form.set('line_items[0][price_data][product_data][name]', input.label);
    form.set('success_url', input.successUrl);
    form.set('cancel_url', input.cancelUrl);
    form.set('client_reference_id', input.purchaseId);
    form.set('expires_at', String(Math.floor(input.expiresAt.getTime() / 1000)));
    for (const [k, v] of Object.entries(metadata)) {
      form.set(`metadata[${k}]`, v);
      // Recopiées sur le paiement : un remboursement ou un litige se rattache à l'achat.
      form.set(`payment_intent_data[metadata][${k}]`, v);
    }
    const body = await this.call('POST', '/v1/checkout/sessions', form, input.idempotencyKey);
    const url = body['url'];
    if (typeof body['id'] !== 'string' || typeof url !== 'string') {
      throw new ProviderError('réponse inattendue du prestataire');
    }
    return { id: body['id'], url };
  }

  async retrieveCheckout(id: string): Promise<CheckoutSession> {
    if (!/^cs_[A-Za-z0-9_]+$/.test(id)) throw new ProviderError('session inconnue', 404);
    return toCheckoutSession(await this.call('GET', `/v1/checkout/sessions/${id}`));
  }

  parseWebhook(rawBody: Buffer, signature: string | undefined): ProviderEvent {
    verifySignature(rawBody, signature, this.webhookSecret);
    return parseEvent(rawBody);
  }

  async refund(paymentIntent: string, amountCents?: number): Promise<void> {
    if (!/^pi_[A-Za-z0-9_]+$/.test(paymentIntent)) throw new ProviderError('paiement inconnu', 404);
    const form = new URLSearchParams();
    form.set('payment_intent', paymentIntent);
    if (amountCents !== undefined) form.set('amount', String(amountCents));
    await this.call('POST', '/v1/refunds', form, `refund-${paymentIntent}-${amountCents ?? 'all'}`);
  }

  private async call(
    method: 'GET' | 'POST',
    path: string,
    form?: URLSearchParams,
    idempotencyKey?: string,
  ): Promise<Record<string, unknown>> {
    const headers: Record<string, string> = { Authorization: `Bearer ${this.secretKey}` };
    if (form) headers['Content-Type'] = 'application/x-www-form-urlencoded';
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    const res = await fetch(`${this.apiBase}${path}`, {
      method,
      headers,
      ...(form ? { body: form.toString() } : {}),
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      // Jamais la clé ni le corps complet dans le message : seulement le type d'erreur.
      const err = json['error'] as { type?: string } | undefined;
      throw new ProviderError(`prestataire : ${err?.type ?? `HTTP ${res.status}`}`, res.status);
    }
    return json;
  }
}

// ---------------------------------------------------------------------------------------------
// Simulateur (développement uniquement, refusé en production) : imite Checkout et ses webhooks
// SIGNÉS, qui passent par exactement le même chemin que ceux de Stripe.

interface SimSession extends CheckoutSession {
  amountCents: number;
}

export class SimulatorProvider implements PaymentProvider {
  readonly name = 'simulator' as const;
  private readonly sessions = new Map<string, SimSession>();
  /** Livraison des webhooks (branchée sur le service de paiement au démarrage). */
  deliver: (rawBody: Buffer, signature: string) => Promise<void> = () => Promise.resolve();

  constructor(
    private readonly publicUrl: string,
    readonly webhookSecret = randomBytes(24).toString('hex'),
  ) {}

  createCheckout(input: CheckoutInput): Promise<{ id: string; url: string }> {
    const id = `cs_sim_${randomBytes(12).toString('hex')}`;
    this.sessions.set(id, {
      id,
      status: 'open',
      paymentStatus: 'unpaid',
      paymentIntent: null,
      amountTotal: input.amountCents,
      currency: input.currency,
      amountCents: input.amountCents,
      metadata: {
        accountId: input.accountId,
        sku: input.sku,
        catalogVersion: String(input.catalogVersion),
        purchaseId: input.purchaseId,
      },
    });
    return Promise.resolve({ id, url: `${this.publicUrl}/dev/paiement/${id}` });
  }

  retrieveCheckout(id: string): Promise<CheckoutSession> {
    const s = this.sessions.get(id);
    if (!s) return Promise.reject(new ProviderError('session inconnue', 404));
    return Promise.resolve({ ...s, metadata: { ...s.metadata } });
  }

  parseWebhook(rawBody: Buffer, signature: string | undefined): ProviderEvent {
    verifySignature(rawBody, signature, this.webhookSecret);
    return parseEvent(rawBody);
  }

  session(id: string): SimSession | undefined {
    return this.sessions.get(id);
  }

  /** « Payer » : la session est payée, puis le webhook signé est livré. */
  async pay(id: string): Promise<void> {
    const s = this.sessions.get(id);
    if (!s || s.status !== 'open') throw new ProviderError('session inconnue', 404);
    s.status = 'complete';
    s.paymentStatus = 'paid';
    s.paymentIntent = `pi_sim_${randomBytes(10).toString('hex')}`;
    await this.emit('checkout.session.completed', {
      id: s.id,
      object: 'checkout.session',
      status: s.status,
      payment_status: s.paymentStatus,
      payment_intent: s.paymentIntent,
      amount_total: s.amountTotal,
      currency: s.currency,
      metadata: s.metadata,
    });
  }

  /** Remboursement (total si amountCents absent), comme depuis le tableau de bord. */
  async refund(paymentIntent: string, amountCents?: number): Promise<void> {
    const s = [...this.sessions.values()].find((x) => x.paymentIntent === paymentIntent);
    if (!s) throw new ProviderError('paiement inconnu', 404);
    await this.emit('charge.refunded', {
      id: `ch_sim_${paymentIntent}`,
      object: 'charge',
      payment_intent: paymentIntent,
      amount: s.amountCents,
      amount_refunded: Math.min(s.amountCents, amountCents ?? s.amountCents),
      metadata: s.metadata,
    });
  }

  async dispute(
    paymentIntent: string,
    phase: 'created' | 'closed',
    status: 'needs_response' | 'won' | 'lost' | 'warning_closed' = 'needs_response',
  ): Promise<void> {
    await this.emit(`charge.dispute.${phase}`, {
      id: `dp_sim_${paymentIntent}`,
      object: 'dispute',
      charge: `ch_sim_${paymentIntent}`,
      payment_intent: paymentIntent,
      status,
    });
  }

  private async emit(type: string, object: Record<string, unknown>): Promise<void> {
    const raw = Buffer.from(
      JSON.stringify({ id: `evt_sim_${randomBytes(10).toString('hex')}`, type, data: { object } }),
    );
    await this.deliver(raw, signatureHeader(this.webhookSecret, raw));
  }
}
