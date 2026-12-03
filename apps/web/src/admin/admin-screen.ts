import type { ScreenFactory } from '../router';
import { confirmDialog } from '../ui/dialogs';
import { h, replace } from '../ui/dom';
import { toast } from '../ui/toast';
import { formatPrice, STATE_LABEL } from '../payments/api';
import {
  EMPTY_TEXT,
  LOADING_TEXT,
  listStatus,
  type AdminList,
  type ListStatus,
} from './list-state';

/**
 * Administration (/admin). Le serveur décide de tout : ce module affiche et transmet.
 * Sans le rôle, l'écran propose de saisir le jeton d'administration (configuré dans
 * l'environnement du serveur, jamais stocké par le navigateur).
 */
interface AdminUser {
  id: string;
  pseudo: string | null;
  email: string;
  emailVerified: boolean;
  birthYear: number;
  role: string;
  accountState: string;
  createdAt: string;
  jetons: number;
  eclats: number;
  frozen: boolean;
  items: number;
}
interface AdminPurchase {
  id: string;
  userId: string;
  pseudo: string | null;
  sku: string;
  eclats: number;
  amountCents: number;
  state: string;
  receiptNumber: string | null;
  createdAt: string;
  refundRequestedAt: string | null;
}
interface AdminAction {
  id: string;
  action: string;
  target: string | null;
  targetPseudo: string | null;
  admin: string | null;
  details: Record<string, unknown>;
  createdAt: string;
}

type Res<T> = { ok: true; data: T } | { ok: false; status: number; message: string };
async function call<T>(path: string, body?: object): Promise<Res<T>> {
  try {
    const res = await fetch(path, {
      credentials: 'same-origin',
      ...(body
        ? {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          }
        : {}),
    });
    const data = (await res.json().catch(() => ({}))) as T & { message?: string };
    return res.ok
      ? { ok: true, data }
      : { ok: false, status: res.status, message: data.message ?? 'Refusé.' };
  } catch {
    return { ok: false, status: 0, message: 'Serveur injoignable.' };
  }
}

export const adminApi = {
  me: () => call<{ admin: boolean }>('/api/admin/me'),
};

const fmt = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
const date = (iso: string): string => fmt.format(new Date(iso));

export const adminScreen: ScreenFactory = (root) => {
  let disposed = false;
  let tab: 'users' | 'purchases' | 'actions' = 'users';
  const header = h(
    'header',
    { class: 'page-header' },
    h('a', { class: 'btn', href: '/', 'data-link': true }, '← Accueil'),
    h('h1', {}, 'Administration'),
  );
  const content = h('div', {});
  const shell = (...body: (Node | null)[]) =>
    replace(root, h('div', { class: 'page account admin' }, header, ...body));
  shell(h('p', {}, 'Chargement…'));

  /** Ligne d'état d'une liste : chargement, erreur (avec « Réessayer ») ou liste vide. */
  const statusRow = (
    status: Exclude<ListStatus, 'ready'>,
    which: AdminList,
    retry: () => void,
    message = '',
  ): HTMLElement =>
    status === 'error'
      ? h(
          'li',
          { class: 'form-error', role: 'alert' },
          `${message} `,
          h('button', { class: 'btn btn-small', type: 'button', onclick: retry }, 'Réessayer'),
        )
      : h(
          'li',
          { class: 'muted', role: 'status' },
          status === 'loading' ? LOADING_TEXT : EMPTY_TEXT[which],
        );

  // --- Jeton d'administration -----------------------------------------------------------------
  const claimForm = (): HTMLElement => {
    const input = h('input', {
      class: 'input',
      type: 'password',
      autocomplete: 'off',
      'aria-label': 'Jeton d’administration',
    }) as HTMLInputElement;
    const error = h('p', { class: 'form-error', role: 'alert' });
    const form = h(
      'form',
      { class: 'panel-box' },
      h(
        'p',
        {},
        'Ce compte n’est pas administrateur. Saisis le jeton ADMIN_BOOTSTRAP_TOKEN défini dans les variables du serveur.',
      ),
      h('label', { class: 'field' }, 'Jeton', input),
      error,
      h('button', { class: 'btn btn-primary', type: 'submit' }, 'Devenir administrateur'),
    );
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      void call<{ admin: boolean }>('/api/admin/claim', { token: input.value }).then((r) => {
        input.value = '';
        if (r.ok) {
          toast('Compte administrateur activé : tous les cosmétiques et les soldes sont crédités.');
          void start();
        } else error.textContent = r.message;
      });
    });
    return form;
  };

  // --- Comptes ----------------------------------------------------------------------------------
  const usersTab = (): HTMLElement => {
    const search = h('input', {
      class: 'input',
      type: 'search',
      placeholder: 'Pseudo, e-mail ou identifiant',
      'aria-label': 'Rechercher un compte',
    }) as HTMLInputElement;
    const list = h('ul', { class: 'plain-list game-list' });
    const load = async (): Promise<void> => {
      replace(list, statusRow('loading', 'users', load));
      const r = await call<{ users: AdminUser[] }>(
        `/api/admin/users?q=${encodeURIComponent(search.value)}`,
      );
      if (disposed) return;
      if (!r.ok) return replace(list, statusRow('error', 'users', load, r.message));
      replace(
        list,
        ...(r.data.users.length
          ? r.data.users.map((u) => userRow(u, load))
          : [statusRow('empty', 'users', load)]),
      );
    };
    let timer: number | undefined;
    search.addEventListener('input', () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void load(), 250);
    });
    void load();
    return h('section', { class: 'panel-box' }, search, list);
  };

  const userRow = (u: AdminUser, reload: () => Promise<void>): HTMLElement => {
    const jetons = h('input', {
      class: 'input input-small',
      type: 'number',
      step: '1',
      value: '0',
      'aria-label': 'Jetons',
    }) as HTMLInputElement;
    const eclats = h('input', {
      class: 'input input-small',
      type: 'number',
      step: '1',
      value: '0',
      'aria-label': 'Éclats',
    }) as HTMLInputElement;
    const credit = h(
      'button',
      {
        class: 'btn btn-small',
        type: 'button',
        onclick: () =>
          void call(`/api/admin/users/${encodeURIComponent(u.id)}/credit`, {
            jetons: Number(jetons.value),
            eclats: Number(eclats.value),
            note: 'crédit administrateur',
          }).then((r) => {
            toast(r.ok ? 'Solde mis à jour.' : r.message);
            void reload();
          }),
      },
      'Créditer',
    );
    const close =
      u.role !== 'admin' && u.accountState === 'active'
        ? h(
            'button',
            {
              class: 'btn btn-small btn-danger',
              type: 'button',
              onclick: () =>
                void confirmDialog({
                  title: 'Fermer ce compte ?',
                  message: `Le compte ${u.pseudo ?? u.id} sera anonymisé : plus aucune connexion possible. Irréversible.`,
                  confirmLabel: 'Fermer le compte',
                  danger: true,
                }).then(async (ok) => {
                  if (!ok) return;
                  const r = await call(`/api/admin/users/${encodeURIComponent(u.id)}/close`, {});
                  toast(r.ok ? 'Compte fermé.' : r.message);
                  await reload();
                }),
            },
            'Fermer',
          )
        : null;
    return h(
      'li',
      { class: 'session-row admin-row' },
      h(
        'div',
        {},
        h(
          'strong',
          {},
          `${u.pseudo ?? '—'}${u.role === 'admin' ? ' 🛡' : ''}${
            u.accountState !== 'active' ? ' (fermé)' : ''
          }`,
        ),
        h(
          'div',
          { class: 'muted' },
          `${u.email} · ${u.emailVerified ? 'vérifié' : 'non vérifié'} · né(e) en ${u.birthYear} · inscrit le ${date(u.createdAt)}`,
        ),
        h(
          'div',
          { class: 'muted' },
          `${u.jetons} Jetons · ${u.eclats} Éclats${u.frozen ? ' (gelés)' : ''} · ${u.items} objets`,
        ),
      ),
      h('div', { class: 'btn-row' }, jetons, eclats, credit, close),
    );
  };

  // --- Achats -------------------------------------------------------------------------------------
  const purchasesTab = (): HTMLElement => {
    const list = h('ul', { class: 'plain-list game-list' });
    const load = async (): Promise<void> => {
      replace(list, statusRow('loading', 'purchases', load));
      const r = await call<{ purchases: AdminPurchase[] }>('/api/admin/purchases');
      if (disposed) return;
      if (!r.ok) return replace(list, statusRow('error', 'purchases', load, r.message));
      replace(
        list,
        ...(r.data.purchases.length
          ? r.data.purchases.map((p) =>
              h(
                'li',
                { class: 'session-row' },
                h(
                  'div',
                  {},
                  h(
                    'strong',
                    {},
                    `${p.pseudo ?? p.userId} — ${p.eclats} Éclats, ${formatPrice(p.amountCents)}`,
                  ),
                  h(
                    'div',
                    { class: 'muted' },
                    `${STATE_LABEL[p.state] ?? p.state} · ${date(p.createdAt)}${p.receiptNumber ? ` · ${p.receiptNumber}` : ''}`,
                  ),
                ),
                ['fulfilled', 'refund_requested', 'partially_refunded'].includes(p.state)
                  ? h(
                      'button',
                      {
                        class: 'btn btn-small',
                        type: 'button',
                        onclick: () =>
                          void confirmDialog({
                            title: 'Rembourser cet achat ?',
                            message: `Remboursement total de ${formatPrice(p.amountCents)} chez le prestataire ; les Éclats du lot encore disponibles seront retirés.`,
                            confirmLabel: 'Rembourser',
                            danger: true,
                          }).then(async (ok) => {
                            if (!ok) return;
                            const r2 = await call(`/api/admin/purchases/${p.id}/refund`, {});
                            toast(r2.ok ? 'Remboursement demandé au prestataire.' : r2.message);
                            await load();
                          }),
                      },
                      'Rembourser',
                    )
                  : null,
              ),
            )
          : [statusRow('empty', 'purchases', load)]),
      );
    };
    void load();
    return h('section', { class: 'panel-box' }, list);
  };

  // --- Journal ----------------------------------------------------------------------------------
  const actionsTab = (): HTMLElement => {
    const list = h('ul', { class: 'plain-list game-list' });
    const load = async (): Promise<void> => {
      replace(list, statusRow('loading', 'actions', load));
      const r = await call<{ actions: AdminAction[] }>('/api/admin/actions');
      if (disposed) return;
      if (!r.ok) return replace(list, statusRow('error', 'actions', load, r.message));
      if (listStatus(r, r.data.actions.length) === 'empty') {
        return replace(list, statusRow('empty', 'actions', load));
      }
      replace(
        list,
        ...r.data.actions.map((a) =>
          h(
            'li',
            {},
            h('strong', {}, a.action),
            ` · ${a.admin ?? '—'}${a.targetPseudo ? ` → ${a.targetPseudo}` : a.target ? ` → ${a.target}` : ''} · ${date(a.createdAt)}`,
            Object.keys(a.details).length
              ? h('span', { class: 'muted' }, ` ${JSON.stringify(a.details)}`)
              : null,
          ),
        ),
      );
    };
    void load();
    return h('section', { class: 'panel-box' }, list);
  };

  const renderAdmin = (): void => {
    const tabs = (
      [
        ['users', 'Comptes'],
        ['purchases', 'Achats'],
        ['actions', 'Journal'],
      ] as const
    ).map(([id, label]) =>
      h(
        'button',
        {
          class: `btn${id === tab ? ' btn-primary' : ''}`,
          type: 'button',
          'aria-pressed': String(id === tab),
          onclick: () => {
            tab = id;
            renderAdmin();
          },
        },
        label,
      ),
    );
    replace(
      content,
      tab === 'users' ? usersTab() : tab === 'purchases' ? purchasesTab() : actionsTab(),
    );
    shell(
      h(
        'p',
        { class: 'muted' },
        'Toutes les actions sont journalisées. Les crédits sont inscrits au grand livre (origine « admin »).',
      ),
      h('div', { class: 'btn-row', role: 'group', 'aria-label': 'Sections' }, ...tabs),
      content,
    );
  };

  const start = async (): Promise<void> => {
    const r = await adminApi.me();
    if (disposed) return;
    if (!r.ok) {
      shell(
        h(
          'p',
          { class: 'panel-box' },
          r.status === 401
            ? h('a', { href: '/compte', 'data-link': true }, 'Connecte-toi d’abord.')
            : r.message,
        ),
      );
      return;
    }
    if (r.data.admin) renderAdmin();
    else shell(claimForm());
  };
  void start();

  return {
    unmount: () => {
      disposed = true;
      replace(root);
    },
  };
};
