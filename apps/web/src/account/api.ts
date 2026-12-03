/**
 * Accès HTTP aux comptes (phase 3, G1). Tout passe par le cookie de session HttpOnly posé par
 * le serveur : aucun jeton n'est lu ni rangé côté client (ni localStorage, ni sessionStorage).
 * Les routes /api/auth/* sont celles de Better Auth ; /api/account/* et /api/meta/* sont les
 * nôtres (sessions sans jeton, export, anonymisation).
 */

export interface AccountUser {
  id: string;
  email: string;
  emailVerified: boolean;
  name: string;
  displayUsername: string;
  birthYear: number;
  statusVisibility: 'everyone' | 'friends' | 'invisible';
  theme: 'dark' | 'light';
  reducedMotion: boolean;
  avatar: string;
}

export interface SessionInfo {
  id: string;
  current: boolean;
  createdAt: string;
  lastActiveAt: string;
  expiresAt: string;
  device: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Messages en français pour les codes d'erreur courants (Better Auth et les nôtres). */
const MESSAGES: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: 'E-mail ou mot de passe incorrect.',
  INVALID_USERNAME_OR_PASSWORD: 'Pseudo ou mot de passe incorrect.',
  USER_ALREADY_EXISTS: 'Un compte existe déjà avec cette adresse e-mail.',
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: 'Un compte existe déjà avec cette adresse e-mail.',
  USERNAME_IS_ALREADY_TAKEN: 'Ce pseudo est déjà pris.',
  USERNAME_TOO_SHORT: 'Pseudo trop court (3 caractères minimum).',
  USERNAME_TOO_LONG: 'Pseudo trop long (20 caractères maximum).',
  INVALID_USERNAME: 'Pseudo invalide : lettres, chiffres, « _ » ou « - ».',
  INVALID_DISPLAY_USERNAME: 'Pseudo invalide : lettres, chiffres, « _ » ou « - ».',
  PASSWORD_TOO_SHORT: 'Mot de passe trop court (10 caractères minimum).',
  PASSWORD_TOO_LONG: 'Mot de passe trop long (128 caractères maximum).',
  INVALID_EMAIL: 'Adresse e-mail invalide.',
  INVALID_TOKEN: 'Ce lien n’est plus valable. Demande-en un nouveau.',
  FAILED_TO_CREATE_SESSION: 'Connexion impossible pour ce compte.',
};

async function request<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      credentials: 'same-origin',
      headers: init.body === undefined ? {} : { 'content-type': 'application/json' },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Serveur injoignable. Vérifie ta connexion, puis réessaie.');
  }
  const text = await res.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const body = (data ?? {}) as { code?: string; message?: string };
    const code = body.code ?? String(res.status);
    const message =
      res.status === 429
        ? 'Trop d’essais. Réessaie dans quelques minutes.'
        : res.status === 502 || res.status === 503 || res.status === 504
          ? 'Serveur injoignable. Vérifie ta connexion, puis réessaie.'
          : (MESSAGES[code] ?? body.message ?? 'Action impossible. Réessaie.');
    throw new ApiError(res.status, code, message);
  }
  return data as T;
}

/**
 * Un compte est-il connecté ? Réponse gardée 10 s : les écrans en ligne la consultent avant
 * d'appeler une API réservée aux comptes (amis, invitations, ticket WebSocket), pour qu'un invité
 * n'envoie jamais de requête vouée au refus (401).
 */
let signedIn: { at: number; value: Promise<boolean> } | null = null;
/** Dernière réponse certaine du serveur (null : jamais su). */
let lastKnown: boolean | null = null;
const SIGNED_IN_TTL_MS = 10_000;

/**
 * Serveur injoignable (coupure, redémarrage) : on garde le dernier état connu, sans le mémoriser.
 * Sinon un joueur connecté se reconnecterait en invité pendant une mise à jour et perdrait l'accès
 * à son siège.
 */
export function isSignedIn(now = Date.now()): Promise<boolean> {
  if (signedIn && now - signedIn.at < SIGNED_IN_TTL_MS) return signedIn.value;
  const entry: { at: number; value: Promise<boolean> } = { at: now, value: Promise.resolve(false) };
  entry.value = request<{ user: AccountUser } | null>('/api/auth/get-session').then(
    (r) => {
      lastKnown = Boolean(r?.user);
      return lastKnown;
    },
    () => {
      if (signedIn === entry) signedIn = null;
      return lastKnown ?? false;
    },
  );
  signedIn = entry;
  return entry.value;
}

/** À appeler quand l'état du compte change (connexion, déconnexion, suppression). */
export function setSignedIn(value: boolean): void {
  lastKnown = value;
  signedIn = { at: Date.now(), value: Promise.resolve(value) };
}

export const accountApi = {
  meta: () => request<{ google: boolean; devMailbox: boolean }>('/api/meta/auth'),

  /** Session courante, ou null si personne n'est connecté (ou serveur absent). */
  async me(): Promise<AccountUser | null> {
    try {
      const r = await request<{ user: AccountUser } | null>('/api/auth/get-session');
      return r?.user ?? null;
    } catch {
      return null;
    }
  },

  signUp: (input: { pseudo: string; email: string; password: string; birthYear: number }) =>
    request('/api/auth/sign-up/email', {
      body: {
        email: input.email,
        password: input.password,
        name: input.pseudo,
        username: input.pseudo,
        displayUsername: input.pseudo,
        birthYear: input.birthYear,
        callbackURL: '/compte?verifie=1',
      },
    }),

  signIn: (email: string, password: string) =>
    request('/api/auth/sign-in/email', { body: { email, password } }),

  magicLink: (email: string) =>
    request('/api/auth/sign-in/magic-link', { body: { email, callbackURL: '/compte' } }),

  /** Google : connexion (compte existant) ou inscription (pseudo et année du formulaire). */
  async google(signUp?: { pseudo: string; birthYear: number }): Promise<void> {
    const r = await request<{ url?: string }>('/api/auth/sign-in/social', {
      body: {
        provider: 'google',
        callbackURL: '/compte',
        errorCallbackURL: '/compte',
        ...(signUp
          ? {
              requestSignUp: true,
              newUserCallbackURL: '/compte?bienvenue=1',
              additionalData: { pseudo: signUp.pseudo, birthYear: signUp.birthYear },
            }
          : {}),
      },
    });
    if (r.url) window.location.assign(r.url);
  },

  requestReset: (email: string) =>
    request('/api/auth/request-password-reset', {
      body: { email, redirectTo: '/compte/nouveau-mot-de-passe' },
    }),

  resetPassword: (token: string, newPassword: string) =>
    request('/api/auth/reset-password', { body: { token, newPassword } }),

  resendVerification: (email: string) =>
    request('/api/auth/send-verification-email', {
      body: { email, callbackURL: '/compte?verifie=1' },
    }),

  signOut: () => request('/api/auth/sign-out', { body: {} }),

  updatePreferences: (
    prefs: Partial<Pick<AccountUser, 'statusVisibility' | 'theme' | 'reducedMotion' | 'avatar'>>,
  ) => request('/api/auth/update-user', { body: prefs }),

  sessions: () => request<{ sessions: SessionInfo[] }>('/api/account/sessions'),

  revokeSession: (id: string) =>
    request<{ ok: true; current: boolean }>('/api/account/sessions/revoke', { body: { id } }),

  securityEvents: () =>
    request<{ events: { type: string; at: string }[] }>('/api/account/security-events'),

  deleteAccount: (confirm: string) => request('/api/account/delete', { body: { confirm } }),

  devMailbox: () =>
    request<{ messages: { to: string; subject: string; link: string; at: string }[] }>(
      '/api/dev/mailbox',
    ),
};

export const AVATAR_CHOICES: readonly { id: string; label: string; icon: string }[] = [
  { id: 'pion', label: 'Pion', icon: '♟' },
  { id: 'cavalier', label: 'Cavalier', icon: '♞' },
  { id: 'tour', label: 'Tour', icon: '♜' },
  { id: 'fou', label: 'Fou', icon: '♝' },
  { id: 'dame', label: 'Dame', icon: '♛' },
  { id: 'roi', label: 'Roi', icon: '♚' },
  { id: 'de', label: 'Dé', icon: '🎲' },
  { id: 'etoile', label: 'Étoile', icon: '★' },
];

export const SECURITY_EVENT_LABELS: Record<string, string> = {
  'sign-up': 'Création du compte',
  'sign-in': 'Connexion',
  'password-reset': 'Mot de passe réinitialisé',
  'session-revoked': 'Session révoquée',
  'data-export': 'Export de mes données',
  'account-anonymized': 'Compte supprimé',
};
