/**
 * Positions de test documentées (README, script de test manuel).
 * Chacune est une position « un coup avant » le cas à vérifier, pour pouvoir
 * le constater en jouant dans l'interface (route /chess?fen=…, voir README).
 */
export const TEST_POSITIONS = {
  /** Blancs jouent Df2-f7 : pat (le roi noir en h8 n'a aucun coup, sans être en échec). */
  stalemate: { fen: '7k/8/6K1/8/8/8/5Q2/8 w - - 0 1', move: { from: 'f2', to: 'f7' } },
  /** Blancs jouent Rxd2 : roi contre roi, nulle pour matériel insuffisant. */
  insufficientMaterial: { fen: '4k3/8/8/8/8/8/3p4/4K3 w - - 0 1', move: { from: 'e1', to: 'd2' } },
  /** Compteur de demi-coups à 99 : Ta2-a3 atteint 100 demi-coups, nulle des 50 coups. */
  fiftyMoves: { fen: '8/8/8/4k3/8/8/R7/4K3 w - - 99 60', move: { from: 'a2', to: 'a3' } },
  /** f1 attaquée par la tour noire : petit roque interdit, grand roque autorisé. */
  castleThroughAttack: { fen: '4k3/8/8/8/8/8/5r2/R3K2R w KQ - 0 1' },
  /** Pion blanc en c7 (promotion en c8) et pion noir en f2 (promotion en f1). */
  promotion: { fen: 'k7/2P5/8/8/8/8/5p2/K7 w - - 0 1' },
} as const;
