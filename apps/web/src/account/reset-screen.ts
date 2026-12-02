import type { ScreenFactory } from '../router';
import { h, replace } from '../ui/dom';
import { ApiError, accountApi } from './api';

/**
 * Choix d'un nouveau mot de passe (/compte/nouveau-mot-de-passe?token=…), ouvert depuis le lien
 * de réinitialisation (à usage unique, valable 1 h). Toutes les sessions sont ensuite fermées.
 */
export const resetScreen: ScreenFactory = (root, ctx) => {
  const token = ctx.params.get('token') ?? '';
  const header = h(
    'header',
    { class: 'page-header' },
    h('a', { class: 'btn', href: '/compte', 'data-link': true }, '← Mon compte'),
    h('h1', {}, 'Nouveau mot de passe'),
  );

  if (!token || ctx.params.get('error')) {
    replace(
      root,
      h(
        'div',
        { class: 'page' },
        header,
        h(
          'p',
          { class: 'panel-box error-box' },
          'Ce lien n’est plus valable (déjà utilisé ou expiré). Demande un nouveau lien depuis « Mon compte » → « Mot de passe oublié ».',
        ),
      ),
    );
    return { unmount: () => replace(root) };
  }

  const pass = h('input', {
    type: 'password',
    autocomplete: 'new-password',
    minlength: 10,
    required: true,
  });
  const again = h('input', { type: 'password', autocomplete: 'new-password', required: true });
  const error = h('p', { class: 'form-error', role: 'alert' });
  const submit = h(
    'button',
    { class: 'btn btn-primary', type: 'submit' },
    'Changer le mot de passe',
  );
  const form = h(
    'form',
    { class: 'panel-box form', novalidate: true },
    h(
      'label',
      { class: 'field' },
      h('span', { class: 'field-label' }, 'Nouveau mot de passe'),
      pass,
      h('span', { class: 'field-hint muted' }, '10 caractères minimum.'),
    ),
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Encore une fois'), again),
    error,
    h('div', { class: 'btn-row' }, submit),
  );
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    error.textContent = '';
    if (pass.value.length < 10) {
      error.textContent = 'Mot de passe trop court (10 caractères minimum).';
      return;
    }
    if (pass.value !== again.value) {
      error.textContent = 'Les deux mots de passe ne sont pas identiques.';
      return;
    }
    submit.disabled = true;
    accountApi
      .resetPassword(token, pass.value)
      .then(() => {
        replace(
          form,
          h(
            'p',
            { role: 'status' },
            'Mot de passe changé. Toutes tes sessions ont été fermées : reconnecte-toi.',
          ),
          h('a', { class: 'btn btn-primary', href: '/compte', 'data-link': true }, 'Se connecter'),
        );
      })
      .catch((err: unknown) => {
        error.textContent = err instanceof ApiError ? err.message : 'Action impossible. Réessaie.';
        submit.disabled = false;
      });
  });
  replace(root, h('div', { class: 'page' }, header, form));
  return { unmount: () => replace(root) };
};
