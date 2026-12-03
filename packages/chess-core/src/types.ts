/**
 * Contrat d'état d'une partie d'échecs (section 2.3 du cahier des charges).
 *
 * Tout est sérialisable en JSON : aucune instance de classe, aucune fonction.
 * L'état ne contient pas d'objet chess.js ; chess.js est reconstruit à la demande
 * à partir de `initialFen` + `moves` (voir game.ts), ce qui garde l'historique
 * nécessaire à la détection de la triple répétition.
 */

export type Color = 'w' | 'b';
export type PieceType = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
export type PromotionPiece = 'q' | 'r' | 'b' | 'n';

/** Case en notation algébrique, de "a1" à "h8". */
export type Square =
  `${'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g' | 'h'}${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8}`;

export type GameMode = 'local-hotseat' | 'ai' | 'online';

export type GameStatus =
  | 'playing'
  | 'checkmate'
  | 'stalemate'
  | 'draw-fifty'
  | 'draw-threefold'
  | 'draw-material'
  | 'draw-agreement'
  | 'resigned'
  | 'aborted';

/**
 * Fin particulière d'une partie en ligne : `opponent-absent` (victoire réclamée contre un joueur
 * non revenu), `timeout` (pendule tombée ; nulle si l'autre camp ne peut plus mater).
 */
export type EndReason = 'opponent-absent' | 'timeout';

export type PlayerType = 'human' | 'ai' | 'remote';

/** Niveaux de l'IA d'échecs (réglages chiffrés côté client, voir apps/web/src/chess/engine/levels.ts). */
export type AiLevelId = 'very-easy' | 'beginner' | 'intermediate' | 'advanced' | 'expert';

export const AI_LEVEL_IDS: readonly AiLevelId[] = [
  'very-easy',
  'beginner',
  'intermediate',
  'advanced',
  'expert',
];

export interface PlayerInfo {
  color: Color;
  type: PlayerType;
  /** Surnom affiché (jamais d'e-mail ni de donnée personnelle). */
  displayName: string;
  /** Niveau, pour un joueur de type 'ai'. */
  aiLevel?: AiLevelId;
}

/**
 * Moteur adverse (mode 'ai') : niveau, limites de recherche et état.
 * `status` est remis à 'idle' à la restauration d'une sauvegarde.
 */
export interface EngineInfo {
  level: AiLevelId;
  movetimeMs: number;
  depth: number | null;
  status: 'idle' | 'thinking';
}

/** Intention de coup envoyée par l'UI (ou, plus tard, par un moteur / le réseau). */
export interface MoveInput {
  from: Square;
  to: Square;
  promotion?: PromotionPiece;
}

/** Coup validé, tel qu'enregistré dans l'historique. */
export interface MoveRecord {
  from: Square;
  to: Square;
  san: string;
  color: Color;
  piece: PieceType;
  captured?: PieceType;
  promotion?: PromotionPiece;
  /** Case du pion capturé en passant (différente de `to`). */
  enPassantCapture?: Square;
  /** Déplacement de la tour lors d'un roque. */
  castleRook?: { from: Square; to: Square };
  /** Le coup met le roi adverse en échec (ou mat). */
  check: boolean;
  /** FEN de la position après le coup. */
  fenAfter: string;
}

export interface ChessGameState {
  schemaVersion: 1;
  id: string;
  mode: GameMode;
  /** FEN de départ (position standard sauf positions de test). */
  initialFen: string;
  /** FEN de la position courante (dérivé de initialFen + moves). */
  fen: string;
  /** PGN complet, relisible par chess.js. */
  pgn: string;
  turn: Color;
  players: [PlayerInfo, PlayerInfo];
  status: GameStatus;
  /** Gagnant (mat ou abandon), null pour une nulle ou une partie en cours. */
  winner: Color | null;
  moves: MoveRecord[];
  lastMove: MoveRecord | null;
  /** Le camp au trait est en échec. */
  inCheck: boolean;
  /** Camp ayant proposé la nulle, en attente de réponse. */
  drawOfferBy: Color | null;
  /**
   * Fin par absence (partie en ligne) : l'adversaire n'est pas revenu après une coupure et le
   * gagnant a réclamé la victoire. Une coupure n'est jamais présentée comme un abandon.
   */
  endReason?: EndReason;
  /** Présent uniquement en mode 'ai'. */
  engine?: EngineInfo;
  /** Prévu pour plus tard (horloges), absent au MVP et jamais affiché. */
  clocks?: undefined;
}

export type MoveError =
  'game-over' | 'illegal-move' | 'promotion-required' | 'unexpected-promotion';

export type Result<T, E extends string> = { ok: true; value: T } | { ok: false; error: E };
