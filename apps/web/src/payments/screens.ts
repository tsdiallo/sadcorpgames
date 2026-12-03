import type { ScreenFactory } from '../router';
import { confirmDialog } from '../ui/dialogs';
import { h, replace } from '../ui/dom';
import { toast } from '../ui/toast';
import {
  DISPUTE_LABEL,
  STATE_LABEL,
  formatPrice,
  paymentsApi,
  type Purchase,
  type Receipt,
} from './api';

/**
 * Écrans des paiements (G8) : retour de la page de paiement, historique des achats, reçu, et
 * page de paiement simulée (développement). Aucun crédit côté client : le retour de page
 * demande au serveur de relire la session chez le prestataire (même chemin idempotent que le
 * webhook) et affiche le résultat.
 */
const dateFormat = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short' });
const fmtDate = (iso: string | null): string => (iso ? dateFormat.format(new Date(iso)) : '—');

const page = (title: string, back: { href: string; label: string }, ...body: (Node | null)[]) =>
  h(
    'div',
    { class: 'page account' },
    h(
      'header',
      { class: 'page-header' },
      h('a', { class: 'btn', href: back.href, 'data-link': true }, back.label),
      h('h1', {}, title),
    ),
    ...body,
  );

// ---------------------------------------------------------------------------------------------
// /achats/retour?session_id=… (succès) ou ?annule=<achat> (abandon)

export const returnScreen: ScreenFactory = (root, ctx) => {
  let disposed = false;
  const status = h('p', { class: 'panel-box', role: 'status' }, 'Confirmation du paiement…');
  replace(root, page('Paiement', { href: '/boutique', label: '← Boutique' }, status));
  const sessionId = ctx.params.get('session_id') ?? '';
  const cancelled = ctx.params.get('annule');

  void (async () => {
    if (cancelled) {
      await paymentsApi.cancel(cancelled);
      if (disposed) return;
      status.textContent = 'Paiement annulé : rien n’a été débité ni crédité.';
      return;
    }
    // Le paiement peut être confirmé quelques secondes après le retour : on relit un peu.
    for (let attempt = 0; attempt < 6 && !disposed; attempt++) {
      const r = await paymentsApi.returned(sessionId);
      if (disposed) return;
      if (!r.ok) {
        status.textContent = r.message;
        return;
      }
      if (r.data.purchase.state !== 'pending') {
        ctx.navigate(`/achats/${r.data.purchase.id}`);
        return;
      }
      status.textContent = 'Paiement en cours de confirmation par le prestataire…';
      await new Promise((res) => setTimeout(res, 1500));
    }
    if (!disposed) {
      replace(
        status,
        'La confirmation tarde. Aucun Éclat n’est crédité avant la confirmation ; elle arrivera automatiquement. Consulte ',
        h('a', { href: '/achats', 'data-link': true }, 'Mes achats'),
        ' dans un instant.',
      );
    }
  })();
  return { unmount: () => (disposed = true) };
};

// ---------------------------------------------------------------------------------------------
// /achats : historique, reçus, demande de remboursement

export const purchasesScreen: ScreenFactory = (root) => {
  let disposed = false;
  const list = h('ul', { class: 'plain-list game-list' });
  replace(
    root,
    page(
      'Mes achats',
      { href: '/boutique', label: '← Boutique' },
      h(
        'p',
        { class: 'muted' },
        'Achats de lots d’Éclats avec de l’argent réel. Les objets obtenus en Jetons ou en Éclats gagnés ne figurent pas ici.',
      ),
      h('section', { class: 'panel-box' }, list),
    ),
  );

  const row = (p: Purchase): HTMLElement => {
    const actions: HTMLElement[] = [];
    if (p.fulfilledAt) {
      actions.push(h('a', { class: 'btn', href: `/achats/${p.id}`, 'data-link': true }, 'Reçu'));
    }
    if (p.state === 'fulfilled') {
      actions.push(
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            onclick: () => void askRefund(p),
          },
          'Demander un remboursement',
        ),
      );
    }
    if (p.state === 'pending') {
      actions.push(
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            onclick: () => void paymentsApi.cancel(p.id).then(() => load()),
          },
          'Annuler',
        ),
      );
    }
    return h(
      'li',
      { class: 'session-row' },
      h(
        'div',
        {},
        h('strong', {}, `${p.eclats} Éclats — ${formatPrice(p.amountCents)}`),
        h(
          'div',
          { class: 'muted' },
          `${STATE_LABEL[p.state] ?? p.state} · ${fmtDate(p.createdAt)}${
            p.receiptNumber ? ` · reçu ${p.receiptNumber}` : ''
          }${p.disputeStatus ? ` · ${DISPUTE_LABEL[p.disputeStatus] ?? p.disputeStatus}` : ''}`,
        ),
      ),
      actions.length ? h('div', { class: 'btn-row' }, ...actions) : null,
    );
  };

  const askRefund = async (p: Purchase): Promise<void> => {
    const ok = await confirmDialog({
      title: 'Demander un remboursement',
      message: `Ta demande pour l’achat ${p.receiptNumber ?? p.id} sera examinée. Si elle est acceptée, le montant est rendu sur ta carte et les Éclats de ce lot encore disponibles sont retirés.`,
      confirmLabel: 'Envoyer la demande',
    });
    if (!ok) return;
    const r = await paymentsApi.requestRefund(p.id);
    toast(r.ok ? 'Demande de remboursement enregistrée.' : r.message);
    await load();
  };

  const load = async (): Promise<void> => {
    const r = await paymentsApi.list();
    if (disposed) return;
    if (!r.ok) {
      replace(
        list,
        h(
          'li',
          {},
          r.status === 401
            ? h('a', { href: '/compte', 'data-link': true }, 'Connecte-toi pour voir tes achats.')
            : r.message,
        ),
      );
      return;
    }
    const rows = r.data.purchases.map(row);
    replace(list, ...(rows.length ? rows : [h('li', { class: 'muted' }, 'Aucun achat.')]));
  };
  void load();
  return { unmount: () => (disposed = true) };
};

// ---------------------------------------------------------------------------------------------
// /achats/:id : reçu (consentement, formulaire de rétractation)

export const receiptScreen: ScreenFactory = (root, ctx) => {
  let disposed = false;
  const id = ctx.route['id'] ?? '';
  replace(
    root,
    page('Reçu', { href: '/achats', label: '← Mes achats' }, h('p', {}, 'Chargement…')),
  );

  const render = (r: Receipt, simulator: boolean): void => {
    const p = r.purchase;
    const dev = simulator
      ? h(
          'section',
          { class: 'panel-box notice' },
          h('h2', {}, 'Simulateur (développement)'),
          h(
            'p',
            { class: 'muted' },
            'Événements signés envoyés au webhook, comme depuis le tableau de bord du prestataire.',
          ),
          h(
            'div',
            { class: 'btn-row' },
            ...(
              [
                ['refund', 'Rembourser'],
                ['dispute-open', 'Ouvrir une contestation'],
                ['dispute-won', 'Contestation gagnée'],
                ['dispute-lost', 'Contestation perdue'],
              ] as const
            ).map(([action, label]) =>
              h(
                'button',
                {
                  class: 'btn btn-small',
                  type: 'button',
                  onclick: () =>
                    void paymentsApi.dev(p.id, action).then((res) => {
                      toast(res.ok ? `${label} : événement envoyé.` : res.message);
                      void show();
                    }),
                },
                label,
              ),
            ),
          ),
        )
      : null;
    replace(
      root,
      page(
        `Reçu ${p.receiptNumber ?? ''}`,
        { href: '/achats', label: '← Mes achats' },
        h(
          'section',
          { class: 'panel-box receipt' },
          h(
            'dl',
            { class: 'receipt-grid' },
            h('dt', {}, 'Numéro'),
            h('dd', {}, p.receiptNumber ?? '—'),
            h('dt', {}, 'Date du paiement'),
            h('dd', {}, fmtDate(p.fulfilledAt)),
            h('dt', {}, 'Contenu'),
            h('dd', {}, `${p.eclats} Éclats (contenu numérique, cosmétique uniquement)`),
            h('dt', {}, 'Montant TTC'),
            h('dd', {}, formatPrice(p.amountCents)),
            h('dt', {}, 'État'),
            h('dd', {}, STATE_LABEL[p.state] ?? p.state),
            p.refundedCents ? h('dt', {}, 'Remboursé') : null,
            p.refundedCents
              ? h('dd', {}, `${formatPrice(p.refundedCents)} (${p.eclatsWithdrawn} Éclats retirés)`)
              : null,
            h('dt', {}, 'Vendeur'),
            h('dd', {}, `${r.seller.publisher}, ${r.seller.address} — ${r.seller.contactEmail}`),
            h('dt', {}, 'Facture'),
            h(
              'dd',
              { class: 'muted' },
              'Numéro de facture, montant HT et taux de TVA : à compléter.',
            ),
          ),
        ),
        h(
          'section',
          { class: 'panel-box' },
          h('h2', {}, 'Consentement'),
          h('p', {}, `« ${r.consent.text} »`),
          h(
            'p',
            { class: 'muted' },
            `Case cochée le ${fmtDate(r.consent.acceptedAt)} (texte version ${r.consent.version}).`,
          ),
        ),
        h(
          'section',
          { class: 'panel-box' },
          h('h2', {}, 'Formulaire de rétractation'),
          h('pre', { class: 'withdrawal-form' }, r.withdrawalForm),
        ),
        dev,
        h(
          'p',
          { class: 'btn-row' },
          h('button', { class: 'btn', type: 'button', onclick: () => window.print() }, 'Imprimer'),
        ),
      ),
    );
  };

  const show = async (): Promise<void> => {
    const [r, info] = await Promise.all([paymentsApi.receipt(id), paymentsApi.info()]);
    if (disposed) return;
    if (!r.ok) {
      replace(
        root,
        page(
          'Reçu',
          { href: '/achats', label: '← Mes achats' },
          h('p', { class: 'panel-box' }, r.message),
        ),
      );
      return;
    }
    render(r.data, info.ok && info.data.provider === 'simulator');
  };
  void show();
  return { unmount: () => (disposed = true) };
};

// ---------------------------------------------------------------------------------------------
// /dev/paiement/:id : page de paiement SIMULÉE (le serveur la refuse hors simulateur)

export const simulatorScreen: ScreenFactory = (root, ctx) => {
  const sessionId = ctx.route['id'] ?? '';
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const fail = (message: string): void => {
    error.hidden = false;
    error.textContent = message;
  };
  replace(
    root,
    page(
      'Paiement simulé',
      { href: '/boutique', label: '← Boutique' },
      h(
        'section',
        { class: 'panel-box notice' },
        h(
          'p',
          {},
          'Page de développement qui remplace la page de paiement du prestataire. Aucune carte, aucun débit. « Payer » envoie un webhook signé au serveur, exactement comme le prestataire.',
        ),
        h('p', { class: 'muted' }, `Session : ${sessionId}`),
        error,
        h(
          'div',
          { class: 'btn-row' },
          h(
            'button',
            {
              class: 'btn',
              type: 'button',
              onclick: () =>
                void paymentsApi.list().then((r) => {
                  const pending = r.ok ? r.data.purchases.find((p) => p.state === 'pending') : null;
                  ctx.navigate(`/achats/retour?annule=${pending?.id ?? ''}`);
                }),
            },
            'Annuler',
          ),
          h(
            'button',
            {
              class: 'btn btn-primary',
              type: 'button',
              onclick: () =>
                void paymentsApi.dev(sessionId, 'pay').then((r) => {
                  if (r.ok) {
                    ctx.navigate(`/achats/retour?session_id=${encodeURIComponent(sessionId)}`);
                  } else fail(r.message);
                }),
            },
            'Payer (simulé)',
          ),
        ),
      ),
    ),
  );
  return { unmount: () => replace(root) };
};
