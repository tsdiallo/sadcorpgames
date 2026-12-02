import { hash, verify } from '@node-rs/argon2';

/**
 * Hachage des mots de passe : Argon2id (recommandation OWASP Password Storage), branché sur les
 * fonctions `password.hash` / `password.verify` de Better Auth (son défaut est scrypt).
 *
 * Paramètres : 19 MiB de mémoire, 2 passes, 1 fil — la configuration minimale recommandée par
 * OWASP pour Argon2id. Le sel est aléatoire et tous les paramètres sont inclus dans la chaîne
 * PHC stockée (`$argon2id$v=19$m=19456,t=2,p=1$…`), ce qui permet de les relever plus tard sans
 * invalider les anciens hachés.
 */
export const ARGON2_PARAMS = {
  algorithm: 2, // Argon2id
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

export function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_PARAMS);
}

export async function verifyPassword(data: { hash: string; password: string }): Promise<boolean> {
  try {
    return await verify(data.hash, data.password);
  } catch {
    return false; // haché illisible : refus, jamais d'exception vers le client
  }
}
