import { accountApi } from '../account/api';
import { h, replace } from '../ui/dom';
import { formatPrice, paymentsApi, type Pack, type PaymentsInfo } from './api';

/**
 * Lots d'Éclats (G8), affichés dans la boutique. Contenu et prix affichés, pas de tirage au
 * sort, aucun avantage de jeu : un lot ne contient que des Éclats. Le serveur décide de tout
 * (âge, e-mail vérifié, consentement, un seul paiement en attente) ; ce module ne fait
 * qu'afficher et transmettre, puis ouvre la page de paiement du prestataire.
 */
const MIN_AGE = 18;

export function packsSection(): HTMLElement {
  const box = h('section', { class: 'panel-box packs', 'aria-labelledby': 'packs-title' });
  replace(
    box,
    h('h2', { id: 'packs-title' }, 'Lots d’Éclats'),
    h('p', { class: 'muted' }, 'Chargement…'),
  );
  void (async () => {
    const [info, me] = await Promise.all([paymentsApi.info(), accountApi.me()]);
    if (!info.ok || !me) {
      box.remove();
      return;
    }
    render(box, info.data, me);
  })();
  return box;
}

function render(
  box: HTMLElement,
  info: PaymentsInfo,
  me: { emailVerified: boolean; birthYear: number },
): void {
  const title = h('h2', { id: 'packs-title' }, 'Lots d’Éclats');
  const intro = h(
    'p',
    { class: 'muted' },
    'Les Éclats s’obtiennent aussi en jouant (succès). Un lot contient exactement le nombre d’Éclats affiché ; ils ne servent qu’aux cosmétiques et ne se convertissent pas en Jetons.',
  );
  const links = h(
    'p',
    { class: 'muted' },
    h('a', { href: '/achats', 'data-link': true }, 'Mes achats et reçus'),
    ' · ',
    h('a', { href: '/cgv', 'data-link': true }, 'Conditions de vente'),
  );
  if (!info.enabled) {
    replace(
      box,
      title,
      h('p', { class: 'muted' }, 'Les paiements ne sont pas ouverts sur ce serveur.'),
      links,
    );
    return;
  }
  // Indication seulement : le serveur refuse de toute façon (et journalise la tentative).
  const maybeMinor = new Date().getUTCFullYear() - me.birthYear - 1 < MIN_AGE;
  const notice = maybeMinor
    ? h(
        'p',
        { class: 'notice' },
        'Les achats avec de l’argent réel sont réservés aux 18 ans et plus. Les cosmétiques restent accessibles avec les Jetons gagnés en jouant.',
      )
    : !me.emailVerified
      ? h(
          'p',
          { class: 'notice' },
          'Vérifie d’abord ton adresse e-mail (',
          h('a', { href: '/compte', 'data-link': true }, 'Mon compte'),
          ') pour pouvoir payer.',
        )
      : null;
  const testNote =
    info.provider === 'simulator'
      ? h('p', { class: 'notice' }, 'Mode développement : paiements simulés, aucun débit réel.')
      : h(
          'p',
          { class: 'muted' },
          'Prix TTC. Paiement par carte sur la page sécurisée du prestataire.',
        );
  replace(
    box,
    title,
    intro,
    testNote,
    notice,
    h(
      'ul',
      { class: 'shop-grid' },
      ...info.packs.map((p) =>
        h(
          'li',
          { class: 'shop-item pack' },
          h('div', { class: 'pack-amount', 'aria-hidden': 'true' }, `✦ ${p.eclats}`),
          h('h3', {}, p.label),
          h('p', {}, formatPrice(p.priceCents)),
          h(
            'div',
            { class: 'btn-row' },
            h(
              'button',
              {
                class: 'btn btn-small btn-primary',
                type: 'button',
                onclick: () => buyDialog(p, info),
              },
              'Acheter',
            ),
          ),
        ),
      ),
    ),
    links,
  );
}

/** Récapitulatif + case de consentement distincte, NON cochée, puis page du prestataire. */
function buyDialog(pack: Pack, info: PaymentsInfo): void {
  const id = `buy-${pack.sku}`;
  const consent = h('input', { type: 'checkbox', id: `${id}-consent` }) as HTMLInputElement;
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const pay = h(
    'button',
    { class: 'btn btn-primary', type: 'button', disabled: true },
    `Payer ${formatPrice(pack.priceCents)}`,
  ) as HTMLButtonElement;
  const cancel = h('button', { class: 'btn', type: 'button' }, 'Annuler');
  consent.addEventListener('change', () => (pay.disabled = !consent.checked));
  const dialog = h(
    'dialog',
    { 'aria-labelledby': id },
    h('h2', { id }, `Acheter ${pack.label}`),
    h(
      'p',
      {},
      `Contenu : ${pack.eclats} Éclats (monnaie cosmétique, sans avantage de jeu). Prix : ${formatPrice(pack.priceCents)} TTC.`,
    ),
    h(
      'p',
      { class: 'muted' },
      'Les Éclats sont crédités seulement après la confirmation du paiement par le prestataire. Tu reçois un reçu avec le formulaire de rétractation.',
    ),
    h('label', { class: 'check consent', for: `${id}-consent` }, consent, ` ${info.consent.text}`),
    error,
    h('div', { class: 'btn-row' }, cancel, pay),
  ) as HTMLDialogElement;
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  cancel.addEventListener('click', () => dialog.close());
  pay.addEventListener('click', () => {
    pay.disabled = true;
    void paymentsApi.checkout(pack.sku, consent.checked).then((r) => {
      if (r.ok) {
        // Page de paiement du prestataire (ou du simulateur en développement).
        location.assign(r.data.url);
        return;
      }
      error.hidden = false;
      error.textContent = r.message;
      pay.disabled = !consent.checked;
    });
  });
  dialog.showModal();
  consent.focus();
}
