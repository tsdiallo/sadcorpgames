import { createHmac, randomBytes } from 'node:crypto';
import type { IceServer } from '@jeux/protocol';

/**
 * Serveurs ICE de la voix (lot 5).
 * - STUN : services publics gratuits (VOICE_STUN_URLS, sinon Cloudflare puis Google).
 * - TURN (facultatif) : relais à secret partagé (ExpressTURN, coturn…). VOICE_TURN_URLS donne les
 *   adresses, VOICE_TURN_SECRET la clé secrète. Le secret ne quitte jamais le serveur : chaque
 *   joueur reçoit un identifiant temporaire (« TURN REST API » : nom = échéance:aléa, mot de passe =
 *   HMAC-SHA1 du nom par le secret), valable VOICE_TURN_TTL secondes (6 h par défaut).
 * Sans VOICE_TURN_URLS ni VOICE_TURN_SECRET, la voix ne passe que par connexion directe.
 */
export interface IceConfig {
  stun: string[];
  turn: { urls: string[]; secret: string; ttlSeconds: number } | null;
}

const DEFAULT_STUN = ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'];

const list = (raw: string | undefined): string[] =>
  (raw ?? '')
    .split(',')
    .map((u) => u.trim())
    .filter((u) => /^(stun|turns?):/.test(u));

export function loadIceConfig(env: NodeJS.ProcessEnv = process.env): IceConfig {
  const stun = list(env['VOICE_STUN_URLS']);
  const turnUrls = list(env['VOICE_TURN_URLS']);
  const secret = env['VOICE_TURN_SECRET'] ?? '';
  const ttl = Number(env['VOICE_TURN_TTL'] ?? 6 * 3600);
  return {
    stun: stun.length ? stun : DEFAULT_STUN,
    turn:
      turnUrls.length && secret
        ? {
            urls: turnUrls,
            secret,
            ttlSeconds: Number.isInteger(ttl) && ttl >= 300 && ttl <= 86400 ? ttl : 6 * 3600,
          }
        : null,
  };
}

/** Serveurs à donner à un joueur qui rejoint la voix (identifiants TURN neufs à chaque fois). */
export function iceServersFor(
  config: IceConfig,
  now = Date.now(),
): { iceServers: IceServer[]; relay: boolean } {
  const iceServers: IceServer[] = [{ urls: config.stun.slice(0, 4) }];
  if (config.turn) {
    const expires = Math.floor(now / 1000) + config.turn.ttlSeconds;
    // Aucun identifiant de joueur dans le nom : seulement l'échéance et un aléa.
    const username = `${expires}:${randomBytes(6).toString('hex')}`;
    const credential = createHmac('sha1', config.turn.secret).update(username).digest('base64');
    iceServers.push({ urls: config.turn.urls.slice(0, 4), username, credential });
  }
  return { iceServers, relay: config.turn !== null };
}
