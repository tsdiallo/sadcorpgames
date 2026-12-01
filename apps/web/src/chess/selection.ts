import {
  legalMoves,
  piecesOnBoard,
  type ChessGameState,
  type MoveInput,
  type Square,
} from '@jeux/chess-core';

/**
 * Logique de sélection au clic / tap, sans DOM ni 3D (testée unitairement).
 * - clic sur une de ses pièces : sélection et cases légales ;
 * - second clic sur une case légale : coup (ou demande de promotion) ;
 * - clic sur une autre de ses pièces : change la sélection ;
 * - clic ailleurs (ou sur la pièce sélectionnée) : annule la sélection.
 */

export type ClickOutcome =
  | { kind: 'select'; square: Square; targets: { square: Square; capture: boolean }[] }
  | { kind: 'clear' }
  | { kind: 'move'; move: MoveInput }
  | { kind: 'promotion'; from: Square; to: Square }
  | { kind: 'ignore' };

export function handleSquareClick(
  game: ChessGameState,
  selected: Square | null,
  clicked: Square | null,
): ClickOutcome {
  if (game.status !== 'playing') return selected ? { kind: 'clear' } : { kind: 'ignore' };
  if (clicked === null) return selected ? { kind: 'clear' } : { kind: 'ignore' };

  if (selected) {
    if (clicked === selected) return { kind: 'clear' };
    const candidates = legalMoves(game, selected).filter((m) => m.to === clicked);
    if (candidates.length > 0) {
      if (candidates.some((m) => m.promotion))
        return { kind: 'promotion', from: selected, to: clicked };
      return { kind: 'move', move: { from: selected, to: clicked } };
    }
  }

  const piece = piecesOnBoard(game.fen).find((p) => p.square === clicked);
  if (piece && piece.color === game.turn) {
    return { kind: 'select', square: clicked, targets: targetsFrom(game, clicked) };
  }
  return selected ? { kind: 'clear' } : { kind: 'ignore' };
}

/** Cases d'arrivée légales, avec indication de prise (y compris en passant). */
export function targetsFrom(
  game: ChessGameState,
  from: Square,
): { square: Square; capture: boolean }[] {
  const occupied = new Set(piecesOnBoard(game.fen).map((p) => p.square));
  const epSquare = game.fen.split(' ')[3];
  const seen = new Map<Square, boolean>();
  const movingPawn = piecesOnBoard(game.fen).find((p) => p.square === from)?.type === 'p';
  for (const m of legalMoves(game, from)) {
    const capture = occupied.has(m.to) || (movingPawn && m.to === epSquare);
    seen.set(m.to, capture);
  }
  return [...seen].map(([square, capture]) => ({ square, capture }));
}
