import type { Square } from '@jeux/chess-core';

/**
 * Case visée par un tap. Les cases viennent toujours de l'état logique (la table case → pièce de
 * la vue), jamais de métadonnées attachées aux maillages, qui peuvent être périmées.
 *
 * - `hitSquares` : cases des pièces traversées par le rayon, de la plus proche à la plus lointaine ;
 * - `planeSquare` : case du plateau sous le doigt (projection sur le plan du plateau).
 *
 * Une pièce haute au premier plan (le roi en e1) masque le pied de celle de derrière (le pion
 * en e2) : si le rayon traverse la pièce posée sur la case visée au sol, c'est elle que le joueur
 * désigne. Sinon, la première pièce touchée ; sans pièce, la case du plateau.
 */
export function pickSquare(
  hitSquares: readonly Square[],
  planeSquare: Square | null,
): Square | null {
  if (planeSquare && hitSquares.includes(planeSquare)) return planeSquare;
  return hitSquares[0] ?? planeSquare;
}
