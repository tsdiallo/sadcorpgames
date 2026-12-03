/**
 * États d'une liste du panneau d'administration : jamais une zone vide sans explication.
 * - `loading` : requête en cours ;
 * - `error` : refus ou serveur injoignable (avec « Réessayer ») ;
 * - `empty` : réponse valide mais sans élément ;
 * - `ready` : éléments à afficher.
 */
export type AdminList = 'users' | 'purchases' | 'actions';
export type ListStatus = 'loading' | 'error' | 'empty' | 'ready';

export const LOADING_TEXT = 'Chargement…';

export const EMPTY_TEXT: Readonly<Record<AdminList, string>> = {
  users: 'Aucun compte ne correspond à cette recherche.',
  purchases: 'Aucun achat pour l’instant. Les achats d’Éclats apparaîtront ici.',
  actions:
    'Aucune action journalisée pour l’instant. Les crédits, octrois, fermetures de compte et remboursements apparaîtront ici.',
};

/** État à afficher : `result` est null tant que la requête n'a pas répondu. */
export function listStatus(result: { ok: boolean } | null, count: number): ListStatus {
  if (result === null) return 'loading';
  if (!result.ok) return 'error';
  return count === 0 ? 'empty' : 'ready';
}
