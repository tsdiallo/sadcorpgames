import { betterAuth } from 'better-auth';
import { APIError, getOAuthState } from 'better-auth/api';
import { magicLink, username } from 'better-auth/plugins';
import type { Pool } from 'pg';
import type { AuthConfig } from '../config.js';
import { recordSecurityEvent } from './audit.js';
import type { AccountHooks } from './hooks.js';
import type { Mailer, MailMessage } from './mailer.js';
import { hashPassword, verifyPassword } from './password.js';
import {
  AVATARS,
  PSEUDO_MAX,
  PSEUDO_MIN,
  STATUS_VISIBILITY,
  THEMES,
  checkAccountAge,
  isValidPseudo,
} from './rules.js';

/**
 * Authentification (phase 3, G1) : Better Auth 1.7.29 (licence MIT, notice dans
 * licenses/better-auth.LICENSE.md), sessions stockées dans PostgreSQL donc révocables.
 *
 * - E-mail + mot de passe (Argon2id, 10 caractères minimum), réinitialisation par lien à usage
 *   unique valable 1 h, qui révoque les autres sessions.
 * - Lien magique : connexion seulement (un lien magique ne crée jamais de compte, car il faut
 *   un pseudo et une déclaration d'âge), valable 10 min.
 * - Google (si configuré) : connexion d'un compte existant ; l'inscription passe par le
 *   formulaire du site, qui transmet pseudo et année de naissance avec la demande.
 * - Vérification d'adresse e-mail envoyée à l'inscription (exigée plus tard pour payer, pas
 *   pour jouer).
 * - Limitation de débit stockée en base (survit à un redémarrage).
 *
 * Le cookie de session est HttpOnly, SameSite=Lax (nécessaire au retour OAuth) et Secure dès que
 * BETTER_AUTH_URL est en https. Aucun jeton n'est rangé dans localStorage. Le cache de session
 * en cookie reste désactivé (défaut) : une session révoquée est refusée immédiatement.
 */
export const AUTH_BASE_PATH = '/api/auth';
/** En-tête posé par le serveur lui-même (jamais repris du client) : IP pour les limites de débit. */
export const CLIENT_IP_HEADER = 'x-jeux-client-ip';

export interface AuthDeps {
  config: AuthConfig;
  /** Extensions (présence : changement de visibilité du statut). */
  hooks?: AccountHooks;
  pool: Pool;
  mailer: Mailer;
  /** Origines supplémentaires acceptées (ALLOWED_ORIGINS). */
  allowedOrigins: readonly string[];
}

export function createAuth({ config, pool, mailer, allowedOrigins, hooks = {} }: AuthDeps) {
  const send = async (message: MailMessage): Promise<void> => {
    try {
      await mailer.send(message);
    } catch {
      // Jamais d'adresse ni de lien dans les journaux ; la réponse au client reste neutre
      // (pas d'indice sur l'existence d'un compte).
      console.warn('[mail] message non envoyé : aucun prestataire d’e-mail configuré.');
    }
  };

  const pseudoTaken = async (pseudo: string): Promise<boolean> => {
    const r = await pool.query('SELECT 1 FROM "user" WHERE "username" = $1 LIMIT 1', [
      pseudo.toLowerCase(),
    ]);
    return (r.rowCount ?? 0) > 0;
  };

  return betterAuth({
    appName: 'Salle de jeux 3D',
    baseURL: config.baseUrl,
    basePath: AUTH_BASE_PATH,
    secret: config.secret,
    database: pool,
    // Aucune télémétrie vers un service tiers (déjà le défaut ; rendu explicite).
    telemetry: { enabled: false },
    // Même hôte que la requête (y compris une IP du réseau local) ou origine listée.
    trustedOrigins: (request) => {
      const host = request?.headers.get('host');
      return [
        config.baseUrl,
        ...allowedOrigins,
        ...(host ? [`http://${host}`, `https://${host}`] : []),
      ];
    },
    // Suppression de compte : remplacée par l'anonymisation (routes /api/account).
    // Changement d'e-mail : pas proposé au premier livrable.
    // Liste / révocation par jeton : remplacées par /api/account/sessions, qui n'expose jamais
    // les jetons de session au JavaScript de la page (le cookie HttpOnly garde son intérêt).
    disabledPaths: [
      '/delete-user',
      '/delete-user/callback',
      '/change-email',
      '/list-sessions',
      '/revoke-session',
    ],
    user: {
      additionalFields: {
        birthYear: { type: 'number', required: true, input: true },
        accountState: { type: 'string', required: false, defaultValue: 'active', input: false },
        statusVisibility: {
          type: 'string',
          required: false,
          defaultValue: 'friends',
          input: true,
        },
        theme: { type: 'string', required: false, defaultValue: 'dark', input: true },
        reducedMotion: { type: 'boolean', required: false, defaultValue: false, input: true },
        avatar: { type: 'string', required: false, defaultValue: 'pion', input: true },
      },
    },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 10,
      maxPasswordLength: 128,
      requireEmailVerification: false,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 60 * 60,
      password: { hash: hashPassword, verify: verifyPassword },
      sendResetPassword: ({ user, url }) =>
        send({
          to: user.email,
          subject: 'Réinitialiser ton mot de passe',
          text: `Pour choisir un nouveau mot de passe, ouvre ce lien (valable 1 heure, une seule fois) : ${url}\nSi tu n'as rien demandé, ignore ce message.`,
          link: url,
        }),
      onPasswordReset: async ({ user }) => {
        await recordSecurityEvent(pool, user.id, 'password-reset');
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      expiresIn: 24 * 60 * 60,
      sendVerificationEmail: ({ user, url }) =>
        send({
          to: user.email,
          subject: 'Confirme ton adresse e-mail',
          text: `Pour confirmer ton adresse, ouvre ce lien (valable 24 heures) : ${url}`,
          link: url,
        }),
    },
    ...(config.google
      ? {
          socialProviders: {
            google: {
              clientId: config.google.clientId,
              clientSecret: config.google.clientSecret,
              // Pas d'inscription implicite : un compte neuf passe par le formulaire du site
              // (signIn.social avec requestSignUp, pseudo et année de naissance).
              disableImplicitSignUp: true,
            },
          },
        }
      : {}),
    plugins: [
      username({
        minUsernameLength: PSEUDO_MIN,
        maxUsernameLength: PSEUDO_MAX,
        usernameValidator: (value) => isValidPseudo(value),
        displayUsernameValidator: (value) => isValidPseudo(value),
      }),
      magicLink({
        disableSignUp: true,
        expiresIn: 10 * 60,
        sendMagicLink: ({ email, url }) =>
          send({
            to: email,
            subject: 'Ton lien de connexion',
            text: `Pour te connecter, ouvre ce lien (valable 10 minutes, une seule fois) : ${url}`,
            link: url,
          }),
      }),
    ],
    rateLimit: {
      enabled: true,
      storage: 'database',
      window: 60,
      max: 100,
      customRules: {
        '/sign-in/email': { window: 60, max: 5 },
        '/sign-in/username': { window: 60, max: 5 },
        '/sign-up/email': { window: 60, max: 3 },
        '/sign-in/social': { window: 60, max: 10 },
        '/sign-in/magic-link': { window: 15 * 60, max: 3 },
        '/request-password-reset': { window: 15 * 60, max: 3 },
        '/reset-password': { window: 15 * 60, max: 5 },
        '/send-verification-email': { window: 15 * 60, max: 3 },
        '/is-username-available': { window: 60, max: 20 },
      },
    },
    advanced: {
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
      cookiePrefix: 'jeux',
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax' },
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            // Inscription par Google : pseudo et année viennent du formulaire, via l'état OAuth.
            const oauth = (await getOAuthState()) as Record<string, unknown> | null;
            const fromForm = (key: string): unknown =>
              user[key] ?? (oauth ? oauth[key] : undefined);
            const pseudo = String(user['displayUsername'] ?? fromForm('pseudo') ?? '');
            const birthYearRaw = fromForm('birthYear');
            const birthYear =
              typeof birthYearRaw === 'string' ? Number(birthYearRaw) : birthYearRaw;

            if (!isValidPseudo(pseudo)) {
              throw new APIError('BAD_REQUEST', {
                code: 'INVALID_PSEUDO',
                message: `Pseudo invalide : ${PSEUDO_MIN} à ${PSEUDO_MAX} caractères, lettres, chiffres, « _ » ou « - ».`,
              });
            }
            const age = checkAccountAge(birthYear);
            if (!age.ok) {
              throw new APIError('BAD_REQUEST', {
                code: age.reason === 'too-young' ? 'TOO_YOUNG' : 'INVALID_BIRTH_YEAR',
                message:
                  age.reason === 'too-young'
                    ? 'Il faut avoir au moins 15 ans pour créer un compte. Tu peux jouer sans compte.'
                    : 'Année de naissance invalide.',
              });
            }
            if (!user['username'] && (await pseudoTaken(pseudo))) {
              throw new APIError('BAD_REQUEST', {
                code: 'USERNAME_IS_ALREADY_TAKEN',
                message: 'Ce pseudo est déjà pris.',
              });
            }
            return {
              data: {
                ...user,
                // Le nom affiché est toujours le pseudo (jamais un nom réel venant de Google),
                // et aucune photo de profil externe n'est conservée.
                name: pseudo,
                username: pseudo.toLowerCase(),
                displayUsername: pseudo,
                image: null,
                birthYear,
                accountState: 'active',
              },
            };
          },
          after: async (user) => {
            await recordSecurityEvent(pool, user.id, 'sign-up');
          },
        },
        update: {
          before: async (data) => {
            if ('birthYear' in data || 'accountState' in data) {
              throw new APIError('BAD_REQUEST', {
                code: 'IMMUTABLE_FIELD',
                message: 'Ce champ ne peut pas être modifié.',
              });
            }
            const choice = (key: string, allowed: readonly string[]): void => {
              if (key in data && !allowed.includes(String(data[key]))) {
                throw new APIError('BAD_REQUEST', {
                  code: 'INVALID_PREFERENCE',
                  message: 'Préférence invalide.',
                });
              }
            };
            choice('statusVisibility', STATUS_VISIBILITY);
            choice('theme', THEMES);
            choice('avatar', AVATARS);
            // Le nom affiché suit le pseudo ; il ne se modifie pas seul.
            const next = { ...data };
            delete next['name'];
            delete next['image'];
            if (typeof data['displayUsername'] === 'string') next['name'] = data['displayUsername'];
            return { data: next };
          },
          after: async (user) => {
            hooks.onUserUpdated?.(user.id);
          },
        },
      },
      session: {
        create: {
          before: async (session) => {
            const r = await pool.query<{ accountState: string }>(
              'SELECT "accountState" FROM "user" WHERE "id" = $1',
              [session.userId],
            );
            // Un compte anonymisé ne peut plus ouvrir de session, par aucun moyen. (À
            // l'inscription, la ligne n'est pas encore visible hors de la transaction de
            // Better Auth : seule une ligne « anonymized » explicite bloque.)
            if (r.rows[0]?.accountState === 'anonymized') return false;
          },
          after: async (session) => {
            await recordSecurityEvent(pool, session.userId, 'sign-in');
          },
        },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
