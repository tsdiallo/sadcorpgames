import { Chess, DEFAULT_POSITION, type Move } from 'chess.js';
import type {
  ChessGameState,
  Color,
  EndReason,
  EngineInfo,
  GameMode,
  GameStatus,
  MoveError,
  MoveInput,
  MoveRecord,
  PieceType,
  PlayerInfo,
  PromotionPiece,
  Result,
  Square,
} from './types.js';

export const STANDARD_FEN: string = DEFAULT_POSITION;

export interface CreateGameOptions {
  id: string;
  mode: GameMode;
  players?: [PlayerInfo, PlayerInfo];
  /** Position de départ. Réservé aux tests et aux positions documentées dans le README. */
  initialFen?: string;
  /** Mode 'ai' : moteur adverse (l'état démarre toujours à 'idle'). */
  engine?: Omit<EngineInfo, 'status'>;
}

/** Joueurs par défaut d'une partie sur le même appareil. */
export function defaultHotseatPlayers(): [PlayerInfo, PlayerInfo] {
  return [
    { color: 'w', type: 'human', displayName: 'Blancs' },
    { color: 'b', type: 'human', displayName: 'Noirs' },
  ];
}

export function createGame(options: CreateGameOptions): ChessGameState {
  const initialFen = options.initialFen ?? STANDARD_FEN;
  // Lève une erreur si la FEN est invalide : on ne crée jamais un état incohérent.
  const chess = new Chess(initialFen);
  return snapshot(chess, {
    schemaVersion: 1,
    id: options.id,
    mode: options.mode,
    initialFen,
    players: options.players ?? defaultHotseatPlayers(),
    moves: [],
    drawOfferBy: null,
    ...(options.engine ? { engine: { ...options.engine, status: 'idle' as const } } : {}),
  });
}

/** Mode 'ai' : passe le moteur en réflexion ou au repos (sans effet hors mode 'ai'). */
export function setEngineStatus(
  state: ChessGameState,
  status: EngineInfo['status'],
): ChessGameState {
  if (!state.engine || state.engine.status === status) return state;
  return { ...state, engine: { ...state.engine, status } };
}

/** Couleur jouée par l'IA (null hors mode 'ai'). */
export function aiColor(state: ChessGameState): Color | null {
  return state.players.find((p) => p.type === 'ai')?.color ?? null;
}

/**
 * Reconstruit une instance chess.js à partir de l'état (position initiale + coups).
 * C'est volontairement la seule façon d'obtenir un `Chess` : l'état JSON reste la source de vérité.
 */
export function toChess(state: Pick<ChessGameState, 'initialFen' | 'moves'>): Chess {
  const chess = new Chess(state.initialFen);
  if (state.initialFen !== STANDARD_FEN) {
    chess.setHeader('SetUp', '1');
    chess.setHeader('FEN', state.initialFen);
  }
  for (const m of state.moves) {
    chess.move(
      m.promotion ? { from: m.from, to: m.to, promotion: m.promotion } : { from: m.from, to: m.to },
    );
  }
  return chess;
}

/** Coups légaux, éventuellement filtrés par case de départ. Une promotion apparaît une fois par pièce possible. */
export function legalMoves(state: ChessGameState, from?: Square): MoveInput[] {
  if (state.status !== 'playing') return [];
  const chess = toChess(state);
  const list = from ? chess.moves({ verbose: true, square: from }) : chess.moves({ verbose: true });
  return list.map((m) => {
    const input: MoveInput = { from: m.from as Square, to: m.to as Square };
    if (m.promotion) input.promotion = m.promotion as PromotionPiece;
    return input;
  });
}

/** Indique si le coup from→to est une promotion (pour ouvrir le dialogue de choix). */
export function isPromotionMove(state: ChessGameState, from: Square, to: Square): boolean {
  return legalMoves(state, from).some((m) => m.to === to && m.promotion !== undefined);
}

/**
 * Applique un coup. Retourne un nouvel état (l'ancien n'est jamais modifié).
 * Rejette : partie terminée, coup illégal, promotion manquante ou superflue.
 */
export function applyMove(
  state: ChessGameState,
  input: MoveInput,
): Result<{ state: ChessGameState; move: MoveRecord }, MoveError> {
  if (state.status !== 'playing') return { ok: false, error: 'game-over' };
  const candidates = legalMoves(state, input.from).filter((m) => m.to === input.to);
  if (candidates.length === 0) return { ok: false, error: 'illegal-move' };
  const needsPromotion = candidates.some((m) => m.promotion !== undefined);
  if (needsPromotion && !input.promotion) return { ok: false, error: 'promotion-required' };
  if (!needsPromotion && input.promotion) return { ok: false, error: 'unexpected-promotion' };

  const chess = toChess(state);
  let played: Move;
  try {
    played = chess.move(
      input.promotion
        ? { from: input.from, to: input.to, promotion: input.promotion }
        : { from: input.from, to: input.to },
    );
  } catch {
    return { ok: false, error: 'illegal-move' };
  }
  const record = toRecord(played, chess);
  const next = snapshot(chess, {
    ...baseOf(state),
    moves: [...state.moves, record],
    // Jouer un coup décline implicitement une proposition de nulle en attente.
    drawOfferBy: null,
  });
  return { ok: true, value: { state: next, move: record } };
}

/**
 * Fin de partie au profit de l'adversaire de `color`. `reason: 'opponent-absent'` : `color` ne
 * s'est pas reconnecté à temps (victoire réclamée), ce n'est pas un abandon volontaire.
 */
export function resign(state: ChessGameState, color: Color, reason?: EndReason): ChessGameState {
  if (state.status !== 'playing') return state;
  return {
    ...state,
    status: 'resigned',
    winner: opposite(color),
    drawOfferBy: null,
    ...(reason ? { endReason: reason } : {}),
  };
}

/**
 * Pendule tombée pour `color` : il perd au temps, sauf si l'adversaire n'a plus de quoi mater
 * (roi seul, ou roi et un seul fou ou cavalier) — alors la partie est nulle.
 */
export function flagFall(state: ChessGameState, color: Color): ChessGameState {
  if (state.status !== 'playing') return state;
  const other = opposite(color);
  if (!canMate(state.fen, other)) {
    return {
      ...state,
      status: 'draw-material',
      winner: null,
      drawOfferBy: null,
      endReason: 'timeout',
    };
  }
  return resign(state, color, 'timeout');
}

/** `color` a-t-il encore assez de matériel pour mater (règle de la chute du drapeau) ? */
export function canMate(fen: string, color: Color): boolean {
  const board = fen.split(' ')[0] ?? '';
  const mine = [...board].filter((c) => (color === 'w' ? /[PNBRQ]/.test(c) : /[pnbrq]/.test(c)));
  if (mine.length === 0) return false;
  if (mine.length === 1 && /[nbNB]/.test(mine[0] ?? '')) return false;
  return true;
}

export function offerDraw(state: ChessGameState, color: Color): ChessGameState {
  if (state.status !== 'playing') return state;
  return { ...state, drawOfferBy: color };
}

/** Accepte la nulle : seul le camp qui n'a pas proposé peut accepter. */
export function acceptDraw(state: ChessGameState, color: Color): ChessGameState {
  if (state.status !== 'playing' || state.drawOfferBy === null || state.drawOfferBy === color) {
    return state;
  }
  return { ...state, status: 'draw-agreement', winner: null, drawOfferBy: null };
}

export function declineDraw(state: ChessGameState): ChessGameState {
  return state.drawOfferBy === null ? state : { ...state, drawOfferBy: null };
}

/**
 * Annule les `plies` derniers demi-coups (usage local uniquement).
 * Permet aussi d'annuler après une fin de partie constatée par chess.js (mat, pat, nulle),
 * mais pas après un abandon ou une nulle par accord.
 */
export function undo(state: ChessGameState, plies = 1): ChessGameState {
  if (
    state.status === 'resigned' ||
    state.status === 'draw-agreement' ||
    state.status === 'aborted'
  ) {
    return state;
  }
  const count = Math.min(plies, state.moves.length);
  if (count <= 0) return state;
  const moves = state.moves.slice(0, state.moves.length - count);
  const chess = toChess({ initialFen: state.initialFen, moves });
  return snapshot(chess, { ...baseOf(state), moves, drawOfferBy: null });
}

export function isGameOver(state: ChessGameState): boolean {
  return state.status !== 'playing';
}

/** Lit un PGN avec chess.js. Utile pour vérifier qu'un export est relisible. */
export function readPgn(pgn: string): { fen: string; sanMoves: string[] } {
  const chess = new Chess();
  chess.loadPgn(pgn);
  return { fen: chess.fen(), sanMoves: chess.history() };
}

export function opposite(color: Color): Color {
  return color === 'w' ? 'b' : 'w';
}

/** Pièces présentes sur l'échiquier, utile au rendu (aucune règle ici). */
export function piecesOnBoard(fen: string): { square: Square; color: Color; type: PieceType }[] {
  const chess = new Chess(fen);
  const out: { square: Square; color: Color; type: PieceType }[] = [];
  for (const row of chess.board()) {
    for (const cell of row) {
      if (cell) out.push({ square: cell.square as Square, color: cell.color, type: cell.type });
    }
  }
  return out;
}

/** Case du roi d'une couleur (pour l'indicateur d'échec). */
export function kingSquare(fen: string, color: Color): Square | null {
  return piecesOnBoard(fen).find((p) => p.type === 'k' && p.color === color)?.square ?? null;
}

// ---------------------------------------------------------------------------
// Interne

type BaseFields = Pick<
  ChessGameState,
  'schemaVersion' | 'id' | 'mode' | 'initialFen' | 'players' | 'moves' | 'drawOfferBy' | 'engine'
>;

function baseOf(state: ChessGameState): BaseFields {
  return {
    schemaVersion: 1,
    id: state.id,
    mode: state.mode,
    initialFen: state.initialFen,
    players: state.players,
    moves: state.moves,
    drawOfferBy: state.drawOfferBy,
    ...(state.engine ? { engine: state.engine } : {}),
  };
}

/** Calcule les champs dérivés à partir de l'instance chess.js. */
function snapshot(chess: Chess, base: BaseFields): ChessGameState {
  const status = statusOf(chess);
  const turn = chess.turn();
  return {
    ...base,
    fen: chess.fen(),
    pgn: chess.pgn(),
    turn,
    status,
    // Au mat, le camp au trait a perdu.
    winner: status === 'checkmate' ? opposite(turn) : null,
    lastMove: base.moves.at(-1) ?? null,
    inCheck: chess.inCheck(),
    drawOfferBy: status === 'playing' ? base.drawOfferBy : null,
  };
}

/**
 * Fins de partie telles que constatées par chess.js (pas une réclamation FIDE).
 * Ordre : le mat prime sur toute nulle automatique.
 */
function statusOf(chess: Chess): GameStatus {
  if (chess.isCheckmate()) return 'checkmate';
  if (chess.isStalemate()) return 'stalemate';
  if (chess.isInsufficientMaterial()) return 'draw-material';
  if (chess.isThreefoldRepetition()) return 'draw-threefold';
  if (chess.isDrawByFiftyMoves()) return 'draw-fifty';
  return 'playing';
}

function toRecord(m: Move, chessAfter: Chess): MoveRecord {
  const record: MoveRecord = {
    from: m.from as Square,
    to: m.to as Square,
    san: m.san,
    color: m.color,
    piece: m.piece,
    check: chessAfter.inCheck(),
    fenAfter: m.after,
  };
  if (m.captured) record.captured = m.captured;
  if (m.promotion) record.promotion = m.promotion as PromotionPiece;
  if (m.isEnPassant()) {
    record.enPassantCapture = `${m.to[0]}${m.from[1]}` as Square;
  }
  if (m.isKingsideCastle() || m.isQueensideCastle()) {
    const rank = m.from[1];
    record.castleRook = m.isKingsideCastle()
      ? { from: `h${rank}` as Square, to: `f${rank}` as Square }
      : { from: `a${rank}` as Square, to: `d${rank}` as Square };
  }
  return record;
}
