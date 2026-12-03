import { ConfigError } from '../config.js';
import { DEFAULT_TEST_PRICES_CENTS } from './catalog.js';

/**
 * Configuration des paiements (G8), par l'environnement ; aucun secret dans le dépôt.
 * - PAYMENTS_PROVIDER : « stripe », « simulator » (développement seulement) ou « none » (défaut).
 * - STRIPE_SECRET_KEY (sk_test_… / sk_live_…) et STRIPE_WEBHOOK_SECRET (whsec_…) pour Stripe.
 * - Les retours de paiement pointent vers l'adresse publique du site (BETTER_AUTH_URL).
 * - PAYMENT_PACK_PRICES_CENTS : prix des trois lots en centimes, ex. « 199,699,1499 » (prix de
 *   test par défaut ; les prix réels sont un point ouvert).
 */
export interface PaymentsConfig {
  provider: 'stripe' | 'simulator' | 'none';
  stripe: { secretKey: string; webhookSecret: string; apiBase: string } | null;
  publicUrl: string;
  pricesCents: number[];
}

export function loadPaymentsConfig(env: NodeJS.ProcessEnv, fallbackUrl: string): PaymentsConfig {
  const production = env['NODE_ENV'] === 'production';
  const provider = (env['PAYMENTS_PROVIDER'] ?? 'none').trim();
  if (provider !== 'stripe' && provider !== 'simulator' && provider !== 'none') {
    throw new ConfigError('PAYMENTS_PROVIDER doit valoir « stripe », « simulator » ou « none ».');
  }
  if (provider === 'simulator' && production) {
    throw new ConfigError('PAYMENTS_PROVIDER=simulator est interdit en production.');
  }
  let stripe: PaymentsConfig['stripe'] = null;
  if (provider === 'stripe') {
    const secretKey = env['STRIPE_SECRET_KEY'] ?? '';
    const webhookSecret = env['STRIPE_WEBHOOK_SECRET'] ?? '';
    if (!/^(sk|rk)_(test|live)_/.test(secretKey) || !webhookSecret.startsWith('whsec_')) {
      throw new ConfigError(
        'Paiements Stripe : STRIPE_SECRET_KEY (sk_…) et STRIPE_WEBHOOK_SECRET (whsec_…) sont requis.',
      );
    }
    if (!production && secretKey.includes('_live_')) {
      throw new ConfigError(
        'Clé Stripe de production refusée hors production (utiliser sk_test_).',
      );
    }
    stripe = {
      secretKey,
      webhookSecret,
      apiBase: env['STRIPE_API_BASE'] || 'https://api.stripe.com',
    };
  }
  const prices = (env['PAYMENT_PACK_PRICES_CENTS'] ?? '')
    .split(',')
    .map((x) => Number(x.trim()))
    .filter((n) => Number.isInteger(n) && n > 0);
  return {
    provider,
    stripe,
    publicUrl: fallbackUrl.replace(/\/+$/, ''),
    pricesCents: prices.length === 3 ? prices : [...DEFAULT_TEST_PRICES_CENTS],
  };
}
