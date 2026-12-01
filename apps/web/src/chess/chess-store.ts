import {
  acceptDraw,
  applyMove,
  declineDraw,
  offerDraw,
  resign,
  undo,
  type ChessGameState,
  type Color,
  type MoveError,
  type MoveInput,
} from '@jeux/chess-core';
import { createStore, type Store } from '../store';

/**
 * État client de l'écran d'échecs : la partie (sérialisable, sauvegardée) et la dernière
 * erreur de coup. La sélection en cours est un état d'UI éphémère, gardé hors du store.
 */
export interface ChessUiState {
  game: ChessGameState;
  lastError: MoveError | null;
}

export type ChessAction =
  | { type: 'move'; move: MoveInput }
  | { type: 'resign'; color: Color }
  | { type: 'offer-draw'; color: Color }
  | { type: 'accept-draw'; color: Color }
  | { type: 'decline-draw' }
  | { type: 'undo' }
  | { type: 'load'; game: ChessGameState };

export function chessReducer(state: ChessUiState, action: ChessAction): ChessUiState {
  switch (action.type) {
    case 'move': {
      const res = applyMove(state.game, action.move);
      return res.ok
        ? { game: res.value.state, lastError: null }
        : { ...state, lastError: res.error };
    }
    case 'resign':
      return withGame(state, resign(state.game, action.color));
    case 'offer-draw':
      return withGame(state, offerDraw(state.game, action.color));
    case 'accept-draw':
      return withGame(state, acceptDraw(state.game, action.color));
    case 'decline-draw':
      return withGame(state, declineDraw(state.game));
    case 'undo':
      return withGame(state, undo(state.game, 1));
    case 'load':
      return { game: action.game, lastError: null };
  }
}

function withGame(state: ChessUiState, game: ChessGameState): ChessUiState {
  return game === state.game ? state : { game, lastError: null };
}

export function createChessStore(game: ChessGameState): Store<ChessUiState, ChessAction> {
  return createStore(chessReducer, { game, lastError: null });
}
