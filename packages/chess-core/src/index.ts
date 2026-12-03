/**
 * @jeux/chess-core — règles d'échecs pures (sans DOM ni Three.js).
 *
 * Wrapper typé autour de chess.js : chess.js reste la seule source de vérité
 * pour la légalité des coups et les fins de partie automatiques.
 */
export * from './types.js';
export {
  STANDARD_FEN,
  acceptDraw,
  aiColor,
  applyMove,
  canMate,
  createGame,
  declineDraw,
  defaultHotseatPlayers,
  flagFall,
  isGameOver,
  isPromotionMove,
  kingSquare,
  legalMoves,
  offerDraw,
  opposite,
  piecesOnBoard,
  readPgn,
  resign,
  setEngineStatus,
  toChess,
  undo,
  type CreateGameOptions,
} from './game.js';
export { restoreGame } from './serialize.js';
export { TEST_POSITIONS } from './positions.js';
