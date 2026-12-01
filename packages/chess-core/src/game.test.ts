import { describe, expect, it } from 'vitest';
import {
  TEST_POSITIONS,
  acceptDraw,
  applyMove,
  createGame,
  declineDraw,
  isPromotionMove,
  legalMoves,
  offerDraw,
  readPgn,
  resign,
  restoreGame,
  undo,
  type ChessGameState,
  type MoveInput,
  type PromotionPiece,
  type Square,
} from './index.js';

function play(state: ChessGameState, ...moves: (string | MoveInput)[]): ChessGameState {
  let s = state;
  for (const m of moves) {
    const input: MoveInput =
      typeof m === 'string' ? { from: m.slice(0, 2) as Square, to: m.slice(2, 4) as Square } : m;
    if (typeof m === 'string' && m.length === 5) input.promotion = m[4] as PromotionPiece;
    const res = applyMove(s, input);
    if (!res.ok) throw new Error(`Coup refusé ${JSON.stringify(m)} : ${res.error}`);
    s = res.value.state;
  }
  return s;
}

const newGame = (initialFen?: string) =>
  createGame(
    initialFen
      ? { id: 't', mode: 'local-hotseat', initialFen }
      : { id: 't', mode: 'local-hotseat' },
  );

describe('état initial', () => {
  it('position standard, Blancs au trait, 20 coups légaux', () => {
    const g = newGame();
    expect(g.schemaVersion).toBe(1);
    expect(g.turn).toBe('w');
    expect(g.status).toBe('playing');
    expect(legalMoves(g)).toHaveLength(20);
    expect(g.players.map((p) => p.displayName)).toEqual(['Blancs', 'Noirs']);
  });

  it("l'état est sérialisable en JSON sans perte", () => {
    const g = play(newGame(), 'e2e4', 'e7e5');
    expect(JSON.parse(JSON.stringify(g))).toEqual(g);
  });

  it("n'altère pas l'état précédent (immutabilité)", () => {
    const g = newGame();
    const frozen = JSON.stringify(g);
    play(g, 'e2e4');
    expect(JSON.stringify(g)).toBe(frozen);
  });
});

describe('légalité', () => {
  it('refuse un coup illégal et un coup du mauvais camp', () => {
    const g = newGame();
    expect(applyMove(g, { from: 'e2', to: 'e5' })).toEqual({ ok: false, error: 'illegal-move' });
    expect(applyMove(g, { from: 'e7', to: 'e5' })).toEqual({ ok: false, error: 'illegal-move' });
  });

  it('interdit de laisser son roi en échec (pièce clouée)', () => {
    // Le cavalier e2 est cloué par la tour e8 sur le roi e1.
    const g = newGame('4r1k1/8/8/8/8/8/4N3/4K3 w - - 0 1');
    expect(legalMoves(g, 'e2')).toEqual([]);
    expect(applyMove(g, { from: 'e2', to: 'c3' }).ok).toBe(false);
  });

  it('en échec, seuls les coups qui parent sont légaux', () => {
    const g = play(newGame(), 'e2e4', 'f7f6', 'd2d4', 'g7g5', 'd1h5');
    expect(g.inCheck).toBe(true);
    expect(g.status).toBe('checkmate'); // mat du fou : aucun coup ne pare
  });

  it('petit roque interdit si une case traversée est attaquée, grand roque autorisé', () => {
    const g = newGame(TEST_POSITIONS.castleThroughAttack.fen);
    const kingMoves = legalMoves(g, 'e1').map((m) => m.to);
    expect(kingMoves).not.toContain('g1');
    expect(kingMoves).toContain('c1');
    const after = play(g, 'e1c1');
    expect(after.lastMove?.castleRook).toEqual({ from: 'a1', to: 'd1' });
    expect(after.lastMove?.san).toBe('O-O-O');
  });

  it('roque interdit si le roi a déjà bougé', () => {
    const g = play(newGame('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1'), 'e1e2', 'a8b8', 'e2e1', 'b8a8');
    expect(legalMoves(g, 'e1').map((m) => m.to)).not.toContain('g1');
  });

  it('prise en passant seulement au coup qui suit l’avance double', () => {
    const base = play(newGame(), 'e2e4', 'a7a6', 'e4e5', 'd7d5');
    expect(legalMoves(base, 'e5').map((m) => m.to)).toContain('d6');
    const taken = play(base, 'e5d6');
    expect(taken.lastMove?.enPassantCapture).toBe('d5');
    expect(taken.lastMove?.captured).toBe('p');

    const late = play(base, 'h2h3', 'h7h6');
    expect(legalMoves(late, 'e5').map((m) => m.to)).not.toContain('d6');
  });
});

describe('promotion', () => {
  it.each(['q', 'r', 'b', 'n'] as const)('pion blanc en 8e rangée → %s', (piece) => {
    const g = newGame(TEST_POSITIONS.promotion.fen);
    expect(isPromotionMove(g, 'c7', 'c8')).toBe(true);
    expect(applyMove(g, { from: 'c7', to: 'c8' })).toEqual({
      ok: false,
      error: 'promotion-required',
    });
    const s = play(g, { from: 'c7', to: 'c8', promotion: piece });
    expect(s.lastMove?.promotion).toBe(piece);
    expect(s.fen.split(' ')[0]?.startsWith(`k1${piece.toUpperCase()}`)).toBe(true);
  });

  it.each(['q', 'r', 'b', 'n'] as const)('pion noir en 1re rangée → %s', (piece) => {
    const g = play(newGame(TEST_POSITIONS.promotion.fen), 'a1b1');
    const s = play(g, { from: 'f2', to: 'f1', promotion: piece });
    expect(s.lastMove?.promotion).toBe(piece);
    expect(s.fen.split(' ')[0]?.endsWith(`1K3${piece}2`)).toBe(true);
  });

  it('refuse une promotion sur un coup qui n’en est pas une', () => {
    expect(applyMove(newGame(), { from: 'e2', to: 'e4', promotion: 'q' })).toEqual({
      ok: false,
      error: 'unexpected-promotion',
    });
  });
});

describe('fins de partie (constatées par chess.js)', () => {
  it('mat du berger : checkmate, gagnant Blancs, plus aucun coup accepté', () => {
    const g = play(newGame(), 'e2e4', 'e7e5', 'f1c4', 'b8c6', 'd1h5', 'g8f6', 'h5f7');
    expect(g.status).toBe('checkmate');
    expect(g.winner).toBe('w');
    expect(g.lastMove?.san).toBe('Qxf7#');
    expect(legalMoves(g)).toEqual([]);
    expect(applyMove(g, { from: 'a7', to: 'a6' })).toEqual({ ok: false, error: 'game-over' });
  });

  it('pat', () => {
    const { fen, move } = TEST_POSITIONS.stalemate;
    const g = play(newGame(fen), move.from + move.to);
    expect(g.status).toBe('stalemate');
    expect(g.winner).toBeNull();
    expect(g.inCheck).toBe(false);
  });

  it('matériel insuffisant', () => {
    const { fen, move } = TEST_POSITIONS.insufficientMaterial;
    expect(play(newGame(fen), move.from + move.to).status).toBe('draw-material');
  });

  it('règle des 50 coups', () => {
    const { fen, move } = TEST_POSITIONS.fiftyMoves;
    const g = newGame(fen);
    expect(g.status).toBe('playing');
    expect(play(g, move.from + move.to).status).toBe('draw-fifty');
  });

  it('triple répétition', () => {
    const g = play(newGame(), 'g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1');
    expect(g.status).toBe('playing');
    expect(play(g, 'f6g8').status).toBe('draw-threefold');
  });

  it('abandon : le camp adverse gagne', () => {
    const g = resign(play(newGame(), 'e2e4'), 'b');
    expect(g.status).toBe('resigned');
    expect(g.winner).toBe('w');
    expect(applyMove(g, { from: 'e7', to: 'e5' }).ok).toBe(false);
  });

  it('nulle par accord : proposée par un camp, acceptée par l’autre seulement', () => {
    const offered = offerDraw(newGame(), 'w');
    expect(acceptDraw(offered, 'w').status).toBe('playing');
    expect(declineDraw(offered).drawOfferBy).toBeNull();
    const agreed = acceptDraw(offered, 'b');
    expect(agreed.status).toBe('draw-agreement');
    expect(agreed.winner).toBeNull();
  });

  it('jouer un coup annule la proposition de nulle en attente', () => {
    const offered = offerDraw(newGame(), 'b');
    expect(play(offered, 'e2e4').drawOfferBy).toBeNull();
  });
});

describe('annulation locale', () => {
  it('annule un ou deux demi-coups', () => {
    const g = play(newGame(), 'e2e4', 'e7e5');
    expect(undo(g).moves).toHaveLength(1);
    expect(undo(g).turn).toBe('b');
    expect(undo(g, 2).fen).toBe(newGame().fen);
  });

  it('permet de revenir avant un mat constaté, pas avant un abandon', () => {
    const mate = play(newGame(), 'f2f3', 'e7e5', 'g2g4', 'd8h4');
    expect(mate.status).toBe('checkmate');
    expect(undo(mate).status).toBe('playing');
    expect(undo(resign(newGame(), 'w')).status).toBe('resigned');
  });
});

describe('PGN', () => {
  it('l’export est relisible par chess.js', () => {
    const g = play(newGame(), 'e2e4', 'e7e5', 'f1c4', 'b8c6', 'd1h5', 'g8f6', 'h5f7');
    const read = readPgn(g.pgn);
    expect(read.fen).toBe(g.fen);
    expect(read.sanMoves).toEqual(g.moves.map((m) => m.san));
  });

  it('inclut la FEN de départ pour une position non standard', () => {
    const g = play(newGame(TEST_POSITIONS.stalemate.fen), 'f2f7');
    expect(g.pgn).toContain('[FEN "7k/8/6K1/8/8/8/5Q2/8 w - - 0 1"]');
    expect(readPgn(g.pgn).fen).toBe(g.fen);
  });
});

describe('restauration d’une sauvegarde', () => {
  it('restaure une partie en cours à l’identique', () => {
    const g = offerDraw(play(newGame(), 'e2e4', 'e7e5'), 'w');
    expect(restoreGame(JSON.parse(JSON.stringify(g)))).toEqual(g);
  });

  it('restaure un abandon', () => {
    const g = resign(play(newGame(), 'd2d4'), 'w');
    expect(restoreGame(JSON.parse(JSON.stringify(g)))).toEqual(g);
  });

  it('rejette une sauvegarde corrompue ou d’une autre version', () => {
    const g = play(newGame(), 'e2e4');
    expect(restoreGame(null)).toBeNull();
    expect(restoreGame({ ...g, schemaVersion: 2 })).toBeNull();
    expect(restoreGame({ ...g, moves: [{ from: 'e2', to: 'e5' }] })).toBeNull();
    expect(restoreGame({ ...g, initialFen: 'pas une fen' })).toBeNull();
  });
});

describe('partie en ligne interrompue', () => {
  it('restaure le statut aborted envoyé par le serveur', () => {
    const g = { ...play(newGame(), 'e2e4'), status: 'aborted' as const, winner: null };
    const restored = restoreGame(JSON.parse(JSON.stringify(g)));
    expect(restored?.status).toBe('aborted');
    expect(restored?.moves).toHaveLength(1);
  });
});
