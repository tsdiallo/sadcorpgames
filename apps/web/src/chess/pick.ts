import type { Square } from '@jeux/chess-core';

/**
 * Case visée par un tap. Les cases viennent toujours de l'état logique (la table case → pièce de
 * la vue), jamais de métadonnées attachées aux maillages, qui peuvent être périmées.
 *
 * - `planeSquare` : case du plateau sous le doigt (projection sur le plan du plateau) ;
 * - `hitSquares` : cases des pièces traversées par le rayon, de la plus proche à la plus lointaine ;
 * - `useful(case)` : la case sert à quelque chose maintenant (pièce jouable, case d'arrivée…).
 *
 * La zone de clic est la CASE (Lot 1 réactivité) : une pièce haute au premier plan (le roi en e1)
 * ne vole plus le tap destiné à la case de derrière (le pion en e2, ou la case e2 où l'on veut
 * jouer). Les pièces ne servent que de repli : un tap sur la tête d'une pièce, qui dépasse sur une
 * case sans intérêt (vide, ou hors du plateau), désigne cette pièce.
 */
export function pickSquare(
  hitSquares: readonly Square[],
  planeSquare: Square | null,
  useful: (square: Square) => boolean = () => true,
): Square | null {
  if (planeSquare && useful(planeSquare)) return planeSquare;
  const piece = hitSquares.find(useful);
  return piece ?? planeSquare;
}
