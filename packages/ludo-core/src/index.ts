/**
 * @jeux/ludo-core — règles du Ludo (variante classique figée, section 3.2), pures et testées.
 * Aucun DOM, aucun Three.js : utilisable par le client, les tests et, à l'étape E, le serveur.
 */
export * from './types.js';
export * from './board.js';
export {
  DIE_SEED_MAX,
  EVENTS_KEPT,
  HUNTER_MAX_RANK,
  chooseToken,
  createLudoGame,
  finishedCount,
  hunterRank,
  isGameOver,
  legalMoves,
  movesFor,
  pathOf,
  playerOf,
  resignPlayer,
  roll,
  rollDie,
  tokensOf,
  type CreateLudoOptions,
  type SeatConfig,
} from './game.js';
export { LOW_GAIN, NEAR_ARRIVAL, chooseAiMove, isThreatened } from './ai.js';
export { restoreLudoGame } from './serialize.js';
export { tokensAfter } from './replay.js';
