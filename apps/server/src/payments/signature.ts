import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Signature des webhooks au format du prestataire (en-tête Stripe-Signature :
 * « t=<horodatage>,v1=<hex> », HMAC-SHA256 du texte « <t>.<corps brut> » avec le secret de
 * l'endpoint). La vérification porte sur le CORPS BRUT, avant tout analyse JSON.
 * Référence : https://docs.stripe.com/webhooks (vérification manuelle de la signature).
 */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

export class SignatureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SignatureError';
  }
}

function hmac(secret: string, timestamp: number, payload: Buffer | string): string {
  return createHmac('sha256', secret).update(`${timestamp}.`).update(payload).digest('hex');
}

/** En-tête signé (utilisé par le simulateur de développement et par les tests). */
export function signatureHeader(
  secret: string,
  payload: Buffer | string,
  timestamp = Math.floor(Date.now() / 1000),
): string {
  return `t=${timestamp},v1=${hmac(secret, timestamp, payload)}`;
}

/** Vérifie l'en-tête ; lève SignatureError si absent, mal formé, faux ou trop ancien. */
export function verifySignature(
  rawBody: Buffer,
  header: string | undefined,
  secret: string,
  now = Math.floor(Date.now() / 1000),
  tolerance = SIGNATURE_TOLERANCE_SECONDS,
): void {
  if (!header) throw new SignatureError('signature absente');
  let timestamp: number | null = null;
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const [key, value] = part.split('=', 2).map((x) => x.trim());
    if (key === 't' && value && /^\d+$/.test(value)) timestamp = Number(value);
    if (key === 'v1' && value) signatures.push(value);
  }
  if (timestamp === null || signatures.length === 0) {
    throw new SignatureError('signature mal formée');
  }
  if (Math.abs(now - timestamp) > tolerance) throw new SignatureError('signature trop ancienne');
  const expected = Buffer.from(hmac(secret, timestamp, rawBody), 'hex');
  const ok = signatures.some((sig) => {
    const given = Buffer.from(sig, 'hex');
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  if (!ok) throw new SignatureError('signature invalide');
}
