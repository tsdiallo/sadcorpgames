import { levelTitle, mastery, type ProfileProgress } from './titles';
import { loadCosmetics, myStyle, resetCosmetics } from '../cosmetics/store';
import { setAccountReducedMotion } from '../a11y/live';
import { presence } from '../net/presence';
import type { ScreenContext, ScreenFactory } from '../router';
import { confirmDialog } from '../ui/dialogs';
import { h, replace } from '../ui/dom';
import { applyTheme, getTheme } from '../ui/theme';
import { toast } from '../ui/toast';
import {
  AVATAR_CHOICES,
  ApiError,
  SECURITY_EVENT_LABELS,
  accountApi,
  type AccountUser,
} from './api';

/**
 * Écran « Mon compte » (/compte), phase 3 G1.
 * - Déconnecté : se connecter (e-mail + mot de passe, lien magique, Google si configuré,
 *   mot de passe oublié) ou créer un compte (pseudo, e-mail, mot de passe, année de naissance).
 * - Connecté : profil, préférences, sessions ouvertes, journal de sécurité, export de mes
 *   données, suppression (anonymisation) du compte.
 * Le jeu reste entièrement jouable sans compte.
 */
export const accountScreen: ScreenFactory = (root, ctx) => {
  let disposed = false;
  const page = h('div', { class: 'page account' });
  replace(root, page);

  const header = h(
    'header',
    { class: 'page-header' },
    h('a', { class: 'btn', href: '/', 'data-link': true }, '← Accueil'),
    h('h1', {}, 'Mon compte'),
  );

  const render = async (): Promise<void> => {
    replace(page, header, h('p', { class: 'muted' }, 'Chargement…'));
    const [user, meta] = await Promise.all([accountApi.me(), accountApi.meta().catch(() => null)]);
    if (disposed) return;
    if (!meta) {
      replace(
        page,
        header,
        h(
          'section',
          { class: 'panel-box error-box' },
          h('h2', {}, 'Serveur de comptes injoignable'),
          h(
            'p',
            {},
            'Les comptes demandent le serveur de jeu et sa base PostgreSQL (voir le README : « Comptes »). Tu peux jouer sans compte, en local ou avec un code de salle.',
          ),
        ),
      );
      return;
    }
    void presence.sync(Boolean(user));
    window.dispatchEvent(new Event('account:changed'));
    if (user) {
      setAccountReducedMotion(user.reducedMotion);
      replace(page, header, ...flash(ctx), ...signedIn(user, render, ctx));
    } else {
      resetCosmetics();
      replace(page, header, ...flash(ctx), ...signedOut(meta, render));
    }
  };

  void render();
  return {
    unmount: () => {
      disposed = true;
      replace(root);
    },
  };
};

/** Messages de retour (lien de vérification, retour de Google…). */
function flash(ctx: ScreenContext): HTMLElement[] {
  const out: HTMLElement[] = [];
  const note = (text: string, error = false): void => {
    out.push(h('p', { class: `panel-box${error ? ' error-box' : ''}`, role: 'status' }, text));
  };
  if (ctx.params.get('verifie') === '1') note('Ton adresse e-mail est confirmée. Merci !');
  if (ctx.params.get('bienvenue') === '1') note('Bienvenue ! Ton compte est créé.');
  const error = ctx.params.get('error');
  if (error) {
    note(
      error === 'signup_disabled'
        ? 'Aucun compte n’est encore associé à ce compte Google. Crée d’abord ton compte avec le bouton « Créer mon compte avec Google » (pseudo et année de naissance demandés).'
        : error === 'INVALID_TOKEN' || error === 'invalid_token'
          ? 'Ce lien n’est plus valable. Demande-en un nouveau.'
          : 'La connexion n’a pas abouti. Réessaie.',
      true,
    );
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Déconnecté

function field(
  label: string,
  input: HTMLInputElement | HTMLSelectElement,
  hint?: string,
): HTMLElement {
  return h(
    'label',
    { class: 'field' },
    h('span', { class: 'field-label' }, label),
    input,
    hint ? h('span', { class: 'field-hint muted' }, hint) : null,
  );
}

function errorLine(): HTMLElement {
  return h('p', { class: 'form-error', role: 'alert' });
}

function showError(el: HTMLElement, err: unknown): void {
  el.textContent = err instanceof ApiError ? err.message : 'Action impossible. Réessaie.';
}

function busy(button: HTMLButtonElement, on: boolean): void {
  button.disabled = on;
  button.setAttribute('aria-busy', String(on));
}

function signedOut(
  meta: { google: boolean; devMailbox: boolean },
  refresh: () => Promise<void>,
): (HTMLElement | null)[] {
  // --- Connexion
  const email = h('input', { type: 'email', autocomplete: 'email', required: true });
  const password = h('input', {
    type: 'password',
    autocomplete: 'current-password',
    required: true,
  });
  const signInError = errorLine();
  const signInBtn = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Se connecter');
  const signInForm = h(
    'form',
    { class: 'form', novalidate: true },
    field('Adresse e-mail', email),
    field('Mot de passe', password),
    signInError,
    h('div', { class: 'btn-row' }, signInBtn),
  );
  signInForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    signInError.textContent = '';
    busy(signInBtn, true);
    accountApi
      .signIn(email.value.trim(), password.value)
      .then(() => {
        toast('Connecté.');
        return refresh();
      })
      .catch((err: unknown) => showError(signInError, err))
      .finally(() => busy(signInBtn, false));
  });

  const linkInfo = h('p', { class: 'muted', role: 'status' });
  const needEmail = (): string | null => {
    const value = email.value.trim();
    if (!value || !email.checkValidity()) {
      signInError.textContent = 'Indique d’abord ton adresse e-mail ci-dessus.';
      email.focus();
      return null;
    }
    return value;
  };
  const sent = (what: string): void => {
    linkInfo.textContent = `Si un compte existe pour cette adresse, ${what} vient d’être envoyé.${
      meta.devMailbox ? ' (Développement : voir la boîte de réception de test.)' : ''
    }`;
  };
  const magicBtn = h(
    'button',
    {
      class: 'btn',
      type: 'button',
      onclick: () => {
        signInError.textContent = '';
        const value = needEmail();
        if (!value) return;
        accountApi
          .magicLink(value)
          .then(() => sent('un lien de connexion (valable 10 minutes)'))
          .catch((err: unknown) => showError(signInError, err));
      },
    },
    'Recevoir un lien de connexion',
  );
  const forgotBtn = h(
    'button',
    {
      class: 'btn',
      type: 'button',
      onclick: () => {
        signInError.textContent = '';
        const value = needEmail();
        if (!value) return;
        accountApi
          .requestReset(value)
          .then(() => sent('un lien de réinitialisation (valable 1 heure)'))
          .catch((err: unknown) => showError(signInError, err));
      },
    },
    'Mot de passe oublié',
  );
  const googleSignIn = meta.google
    ? h(
        'button',
        {
          class: 'btn',
          type: 'button',
          onclick: () =>
            void accountApi.google().catch((err: unknown) => showError(signInError, err)),
        },
        'Se connecter avec Google',
      )
    : null;

  // --- Inscription
  const pseudo = h('input', {
    type: 'text',
    autocomplete: 'username',
    minlength: 3,
    maxlength: 20,
    pattern: '[\\p{L}\\p{N}][\\p{L}\\p{N}_\\-]*',
    required: true,
  });
  const newEmail = h('input', { type: 'email', autocomplete: 'email', required: true });
  const newPassword = h('input', {
    type: 'password',
    autocomplete: 'new-password',
    minlength: 10,
    maxlength: 128,
    required: true,
  });
  const thisYear = new Date().getFullYear();
  const birthYear = h(
    'select',
    { required: true },
    h('option', { value: '' }, 'Choisir…'),
    ...Array.from({ length: 100 }, (_, i) => {
      const y = thisYear - i;
      return h('option', { value: String(y) }, String(y));
    }),
  );
  const signUpError = errorLine();
  const signUpBtn = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Créer mon compte');
  const readSignUp = (needPassword: boolean) => {
    signUpError.textContent = '';
    const year = Number(birthYear.value);
    const fields = needPassword ? [pseudo, newEmail, newPassword] : [pseudo];
    for (const input of fields) {
      if (!input.checkValidity()) {
        input.reportValidity();
        return null;
      }
    }
    if (!year) {
      signUpError.textContent = 'Indique ton année de naissance.';
      birthYear.focus();
      return null;
    }
    return { pseudo: pseudo.value.trim(), birthYear: year };
  };
  const signUpForm = h(
    'form',
    { class: 'form', novalidate: true },
    field(
      'Pseudo',
      pseudo,
      '3 à 20 caractères : lettres, chiffres, « _ » ou « - ». Visible des autres joueurs.',
    ),
    field('Adresse e-mail', newEmail, 'Jamais affichée aux autres joueurs.'),
    field('Mot de passe', newPassword, '10 caractères minimum.'),
    field(
      'Année de naissance',
      birthYear,
      'Il faut avoir au moins 15 ans. C’est une simple déclaration : aucune pièce justificative.',
    ),
    signUpError,
    h('div', { class: 'btn-row' }, signUpBtn),
    meta.google
      ? h(
          'button',
          {
            class: 'btn',
            type: 'button',
            onclick: () => {
              const input = readSignUp(false);
              if (input)
                void accountApi.google(input).catch((err: unknown) => showError(signUpError, err));
            },
          },
          'Créer mon compte avec Google',
        )
      : null,
  );
  signUpForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const input = readSignUp(true);
    if (!input) return;
    busy(signUpBtn, true);
    accountApi
      .signUp({ ...input, email: newEmail.value.trim(), password: newPassword.value })
      .then(() => {
        toast('Compte créé. Un e-mail de confirmation est parti.');
        return refresh();
      })
      .catch((err: unknown) => showError(signUpError, err))
      .finally(() => busy(signUpBtn, false));
  });

  return [
    h(
      'p',
      { class: 'muted' },
      'Un compte est facultatif : sans compte, tu peux jouer en local, contre l’ordinateur ou avec un code de salle.',
    ),
    h(
      'div',
      { class: 'account-grid' },
      h(
        'section',
        { class: 'panel-box', 'aria-labelledby': 'signin-title' },
        h('h2', { id: 'signin-title' }, 'Se connecter'),
        signInForm,
        h('div', { class: 'btn-row' }, magicBtn, forgotBtn, googleSignIn),
        linkInfo,
      ),
      h(
        'section',
        { class: 'panel-box', 'aria-labelledby': 'signup-title' },
        h('h2', { id: 'signup-title' }, 'Créer un compte'),
        signUpForm,
      ),
    ),
    meta.devMailbox
      ? h(
          'p',
          { class: 'muted' },
          'Développement : les e-mails (confirmation, lien magique, réinitialisation) ne partent pas ; ils arrivent dans la ',
          h('a', { href: '/dev/mailbox', 'data-link': true }, 'boîte de réception de test'),
          '.',
        )
      : null,
  ];
}

// ---------------------------------------------------------------------------------------------
// Connecté

const dateFormat = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });
const formatDate = (iso: string): string => dateFormat.format(new Date(iso));

/** Avatar avec le cadre de profil équipé (G7, cosmétique). */
function framedAvatar(icon: string): HTMLElement {
  const el = h('span', { class: 'avatar', 'aria-hidden': 'true' }, icon);
  const apply = (): void => {
    const frame = myStyle('frame');
    el.style.boxShadow = frame ? `0 0 0 ${frame.width}px ${frame.color}` : '';
  };
  apply();
  void loadCosmetics(true).then(apply);
  return el;
}

function profileTitles(): HTMLElement {
  const panel = h('div', {class:'profile-progress'});
  const link = h('a', { href: '/succes', 'data-link': true }, 'Voir mes succès');
  panel.append(link);
  void (async () => {
    try {
      const response = await fetch('/api/rewards', { credentials: 'same-origin' });
      if (!response.ok) return;
      const data = (await response.json()) as ProfileProgress;
      if (!panel.isConnected) return;
      if (data.progress) {
        const { level } = data.progress;
        const { title } = levelTitle(level);
        panel.prepend(h('span', { class: 'badge' }, `Niveau ${level} · ${title}`));
      }
      const list = h('ul', { class: 'plain-list' });
      for (const game of ['chess', 'ludo'] as const) {
        const { done, total, title } = mastery(data.achievements, game);
        if (!total) continue;
        const name = game === 'chess' ? 'Échecs' : 'Ludo';
        list.append(h('li', {}, h('a', {href:'/succes?jeu=' + game, 'data-link':true},
          h('strong', {}, name), ` · ${title} · ${done}/${total} succès`,
          h('progress', {class:'achievement-progress', max:total, value:done, 'aria-label': `Succès ${name}`}),
        )));
      }
      link.before(list);
    } catch {
      // La gestion du compte reste disponible si le service de gains est inaccessible.
    }
  })();
  return panel;
}

function signedIn(
  user: AccountUser,
  refresh: () => Promise<void>,
  ctx: ScreenContext,
): HTMLElement[] {
  const avatarIcon = AVATAR_CHOICES.find((a) => a.id === user.avatar)?.icon ?? '♟';

  // --- Profil
  const verifyInfo = h('span', { role: 'status' });
  const profile = h(
    'section',
    { class: 'panel-box', 'aria-labelledby': 'profile-title' },
    h(
      'h2',
      { id: 'profile-title', class: 'profile-title' },
      framedAvatar(avatarIcon),
      user.displayUsername,
    ),
    profileTitles(),
    h('div', {class:'btn-row'},
      h('a', {class:'btn',href:'/amis','data-link':true}, 'Mes amis'),
      h('a', {class:'btn',href:'/parties','data-link':true}, 'Historique'),
      h('a', {class:'btn',href:'/reglages','data-link':true}, 'Réglages'),
    ),
    h(
      'p',
      {},
      user.email,
      ' — ',
      user.emailVerified
        ? h('span', { class: 'badge' }, 'adresse confirmée')
        : h('span', { class: 'badge badge-warn' }, 'adresse non confirmée'),
    ),
    user.emailVerified
      ? null
      : h(
          'p',
          { class: 'muted' },
          'Tu peux jouer sans confirmer ton adresse ; elle sera demandée pour les achats. ',
          h(
            'button',
            {
              class: 'btn',
              type: 'button',
              onclick: () =>
                void accountApi
                  .resendVerification(user.email)
                  .then(() => (verifyInfo.textContent = 'Lien de confirmation renvoyé.'))
                  .catch((err: unknown) => showError(verifyInfo, err)),
            },
            'Renvoyer le lien',
          ),
          ' ',
          verifyInfo,
        ),
    h(
      'div',
      { class: 'btn-row' },
      h(
        'button',
        {
          class: 'btn',
          type: 'button',
          onclick: () =>
            void accountApi.signOut().then(() => {
              toast('Déconnecté.');
              return refresh();
            }),
        },
        'Se déconnecter',
      ),
    ),
  );

  // --- Préférences
  const avatar = h(
    'select',
    {},
    ...AVATAR_CHOICES.map((a) =>
      h('option', { value: a.id, selected: a.id === user.avatar }, `${a.icon} ${a.label}`),
    ),
  );
  const statusChoices = [
    ['friends', 'Mes amis seulement'],
    ['everyone', 'Tout le monde'],
    ['invisible', 'Invisible (je parais hors ligne)'],
  ] as const;
  const statusInputs = statusChoices.map(([value]) =>
    h('input', {
      type: 'radio',
      name: 'status',
      value,
      checked: user.statusVisibility === value,
    }),
  );
  const themeInputs = (['dark', 'light'] as const).map((value) =>
    h('input', { type: 'radio', name: 'theme', value, checked: user.theme === value }),
  );
  const reduced = h('input', { type: 'checkbox', checked: user.reducedMotion });
  const prefsError = errorLine();
  const prefsBtn = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Enregistrer');
  const prefs = h(
    'form',
    { class: 'panel-box form', 'aria-labelledby': 'prefs-title' },
    h('h2', { id: 'prefs-title' }, 'Préférences'),
    field('Avatar', avatar),
    h(
      'fieldset',
      {},
      h('legend', {}, 'Qui voit si je suis en ligne'),
      ...statusChoices.map(([, label], i) =>
        h('label', { class: 'check' }, statusInputs[i] ?? null, label),
      ),
    ),
    h(
      'fieldset',
      {},
      h('legend', {}, 'Thème'),
      h('label', { class: 'check' }, themeInputs[0] ?? null, 'Sombre'),
      h('label', { class: 'check' }, themeInputs[1] ?? null, 'Clair'),
    ),
    h(
      'label',
      { class: 'check' },
      reduced,
      'Réduire les mouvements (animations quasi instantanées)',
    ),
    prefsError,
    h('div', { class: 'btn-row' }, prefsBtn),
  );
  prefs.addEventListener('submit', (ev) => {
    ev.preventDefault();
    prefsError.textContent = '';
    const statusVisibility = (statusInputs.find((i) => i.checked)?.value ??
      'friends') as AccountUser['statusVisibility'];
    const theme = (themeInputs.find((i) => i.checked)?.value ?? 'dark') as AccountUser['theme'];
    busy(prefsBtn, true);
    accountApi
      .updatePreferences({
        avatar: avatar.value,
        statusVisibility,
        theme,
        reducedMotion: reduced.checked,
      })
      .then(() => {
        if (getTheme() !== theme) applyTheme(theme);
        setAccountReducedMotion(reduced.checked);
        toast('Préférences enregistrées.');
        return refresh();
      })
      .catch((err: unknown) => showError(prefsError, err))
      .finally(() => busy(prefsBtn, false));
  });

  // --- Sessions
  const sessionList = h('ul', { class: 'plain-list' }, h('li', { class: 'muted' }, 'Chargement…'));
  const loadSessions = (): void => {
    void accountApi
      .sessions()
      .then(({ sessions }) => {
        replace(
          sessionList,
          ...sessions.map((s) =>
            h(
              'li',
              { class: 'session-row' },
              h(
                'div',
                {},
                h('strong', {}, s.device),
                s.current ? h('span', { class: 'badge' }, 'cette session') : null,
                h(
                  'div',
                  { class: 'muted' },
                  `Ouverte le ${formatDate(s.createdAt)} · active le ${formatDate(s.lastActiveAt)}`,
                ),
              ),
              h(
                'button',
                {
                  class: 'btn',
                  type: 'button',
                  onclick: () =>
                    void accountApi.revokeSession(s.id).then((r) => {
                      toast('Session révoquée.');
                      if (r.current) void refresh();
                      else loadSessions();
                    }),
                },
                s.current ? 'Me déconnecter ici' : 'Révoquer',
              ),
            ),
          ),
        );
      })
      .catch((err: unknown) => {
        replace(
          sessionList,
          h('li', { class: 'form-error' }, err instanceof Error ? err.message : ''),
        );
      });
  };
  loadSessions();
  const sessions = h(
    'section',
    { class: 'panel-box', 'aria-labelledby': 'sessions-title' },
    h('h2', { id: 'sessions-title' }, 'Sessions ouvertes'),
    h(
      'p',
      { class: 'muted' },
      'Chaque appareil connecté à ton compte. Révoquer une session la déconnecte immédiatement.',
    ),
    sessionList,
  );

  // --- Journal de sécurité
  const events = h('ul', { class: 'plain-list' }, h('li', { class: 'muted' }, 'Chargement…'));
  void accountApi
    .securityEvents()
    .then((r) =>
      replace(
        events,
        ...r.events.map((e) =>
          h(
            'li',
            {},
            h('strong', {}, SECURITY_EVENT_LABELS[e.type] ?? e.type),
            ' — ',
            formatDate(e.at),
          ),
        ),
      ),
    )
    .catch(() => replace(events));
  const journal = h(
    'section',
    { class: 'panel-box', 'aria-labelledby': 'journal-title' },
    h('h2', { id: 'journal-title' }, 'Activité de sécurité'),
    events,
  );

  // --- Mes données
  const confirmInput = h('input', {
    type: 'text',
    autocomplete: 'off',
    'aria-label': 'Ton pseudo',
  });
  const deleteError = errorLine();
  const deleteBtn = h(
    'button',
    { class: 'btn btn-danger', type: 'button' },
    'Supprimer mon compte',
  );
  deleteBtn.addEventListener('click', () => {
    deleteError.textContent = '';
    if (confirmInput.value !== user.displayUsername) {
      deleteError.textContent = 'Recopie exactement ton pseudo pour confirmer.';
      confirmInput.focus();
      return;
    }
    void confirmDialog({
      title: 'Supprimer définitivement le compte ?',
      message:
        'Ton profil sera anonymisé (« Joueur retiré »), ton e-mail et tes moyens de connexion effacés, et toutes tes sessions fermées. Cette action est irréversible.',
      confirmLabel: 'Supprimer',
      danger: true,
    }).then((ok) => {
      if (!ok) return;
      busy(deleteBtn, true);
      accountApi
        .deleteAccount(confirmInput.value)
        .then(() => {
          toast('Compte supprimé.');
          ctx.navigate('/');
        })
        .catch((err: unknown) => showError(deleteError, err))
        .finally(() => busy(deleteBtn, false));
    });
  });
  const data = h(
    'section',
    { class: 'panel-box', 'aria-labelledby': 'data-title' },
    h('h2', { id: 'data-title' }, 'Mes données'),
    h(
      'p',
      {},
      'Télécharge tout ce que le serveur garde sur toi (profil, préférences, sessions, activité de sécurité), au format JSON.',
    ),
    h(
      'div',
      { class: 'btn-row' },
      h(
        'a',
        { class: 'btn', href: '/api/account/export', download: 'mes-donnees.json' },
        'Télécharger mes données',
      ),
    ),
    h('h3', {}, 'Supprimer mon compte'),
    h(
      'p',
      { class: 'muted' },
      'Le compte est anonymisé : tes adversaires verront « Joueur retiré » dans les parties passées. Les éventuelles écritures d’achat sont conservées, comme la loi l’exige.',
    ),
    field(`Pour confirmer, recopie ton pseudo : ${user.displayUsername}`, confirmInput),
    deleteError,
    h('div', { class: 'btn-row' }, deleteBtn),
  );

  return [h('div', { class: 'account-grid' }, profile, prefs, sessions, journal, data)];
}
