import type { Color, EndReason, GameStatus, MoveRecord, PieceType } from '@jeux/chess-core';

/**
 * Affichage en français. L'historique affiche la notation algébrique avec les initiales
 * françaises (R, D, T, F, C) ; l'export PGN reste en notation anglaise standard (chess.js).
 */

const FR_LETTERS: Record<string, string> = { K: 'R', Q: 'D', R: 'T', B: 'F', N: 'C' };

export function sanToFrench(san: string): string {
  return san
    .replace(/^[KQRBN]/, (l) => FR_LETTERS[l] ?? l)
    .replace(/=([QRBN])/, (_, l: string) => `=${FR_LETTERS[l] ?? l}`);
}

export const COLOR_NAME: Record<Color, string> = { w: 'Blancs', b: 'Noirs' };

export const PIECE_NAME: Record<PieceType, string> = {
  p: 'pion',
  n: 'cavalier',
  b: 'fou',
  r: 'tour',
  q: 'dame',
  k: 'roi',
};

/** Phrase lue par la région live après un coup. */
export function describeMove(move: MoveRecord): string {
  const who = COLOR_NAME[move.color];
  if (move.castleRook) {
    return `${who} : ${move.to[0] === 'g' ? 'petit roque' : 'grand roque'}.`;
  }
  let text = `${who} : ${PIECE_NAME[move.piece]} ${move.from} ${move.captured ? 'prend' : 'vers'} ${move.to}`;
  if (move.captured) text += ` (${PIECE_NAME[move.captured]})`;
  if (move.enPassantCapture) text += ', en passant';
  if (move.promotion) text += `, promotion en ${PIECE_NAME[move.promotion]}`;
  return `${text}.`;
}

/** Titre et détail du résultat (fins constatées par chess.js, pas une réclamation FIDE). */
export function describeResult(
  status: GameStatus,
  winner: Color | null,
  endReason?: EndReason,
): { title: string; detail: string } {
  if (endReason === 'timeout') {
    return status === 'resigned'
      ? { title: 'Temps écoulé', detail: `Les ${COLOR_NAME[winner ?? 'w']} gagnent au temps.` }
      : {
          title: 'Temps écoulé',
          detail: 'L’adversaire ne peut plus mater : partie nulle.',
        };
  }
  if (status === 'resigned' && endReason === 'opponent-absent') {
    return {
      title: 'Victoire par absence',
      detail: `Les ${COLOR_NAME[winner === 'w' ? 'b' : 'w']} ne sont pas revenus à temps : les ${COLOR_NAME[winner ?? 'w']} gagnent.`,
    };
  }
  switch (status) {
    case 'checkmate':
      return { title: 'Échec et mat', detail: `Les ${COLOR_NAME[winner ?? 'w']} gagnent.` };
    case 'resigned':
      return {
        title: 'Abandon',
        detail: `Les ${COLOR_NAME[winner === 'w' ? 'b' : 'w']} abandonnent : les ${COLOR_NAME[winner ?? 'w']} gagnent.`,
      };
    case 'stalemate':
      return { title: 'Pat', detail: 'Le camp au trait n’a aucun coup légal : partie nulle.' };
    case 'draw-material':
      return { title: 'Partie nulle', detail: 'Matériel insuffisant pour mater.' };
    case 'draw-threefold':
      return { title: 'Partie nulle', detail: 'La même position est apparue trois fois.' };
    case 'draw-fifty':
      return { title: 'Partie nulle', detail: 'Règle des 50 coups (sans prise ni coup de pion).' };
    case 'draw-agreement':
      return { title: 'Partie nulle', detail: 'Nulle acceptée d’un commun accord.' };
    case 'aborted':
      return { title: 'Partie interrompue', detail: '' };
    case 'playing':
      return { title: '', detail: '' };
  }
}
