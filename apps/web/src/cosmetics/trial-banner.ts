import { h } from '../ui/dom';
import type { CatalogItem } from './store';

/**
 * Bandeau d'une partie d'essai (Lot 1.3) : rappelle que l'objet n'est pas équipé et que la partie
 * n'est pas enregistrée (la sauvegarde de la vraie partie en cours reste intacte).
 */
export function trialBanner(item: Pick<CatalogItem, 'name'>, back: () => void): HTMLElement {
  return h(
    'div',
    { class: 'player-view-banner trial-banner', role: 'status' },
    h('strong', {}, `Essai : ${item.name}.`),
    ' Non équipé, partie non enregistrée.',
    h('button', { class: 'btn btn-small', type: 'button', onclick: back }, 'Retour à la boutique'),
  );
}
