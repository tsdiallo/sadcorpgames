import type { Color } from '@jeux/chess-core';
import { COLOR_NAME } from './notation';

/**
 * Nature de la partie affichée, du point de vue de ce navigateur :
 * - `hotseat` : deux joueurs sur cet appareil ;
 * - `ai` : contre Stockfish, en local (rien n'est envoyé au serveur) ;
 * - `arbitrated` : contre Stockfish, partie arbitrée par le serveur (le moteur tourne ici) ;
 * - `online` : contre un autre humain, en ligne.
 */
export type ChessGameMode = 'hotseat' | 'ai' | 'arbitrated' | 'online';

/** L'adversaire est-il un ordinateur dont le moteur doit d'abord se charger dans ce navigateur ? */
export const hasEngineOpponent = (mode: ChessGameMode): boolean =>
  mode === 'ai' || mode === 'arbitrated';

/**
 * Plateau en attente de l'adversaire : grisé, touchers ignorés, « Chargement de l'adversaire… ».
 * Vrai tant que le moteur d'un adversaire ordinateur n'est pas prêt, que la partie soit locale
 * ou arbitrée.
 */
export const opponentLoading = (mode: ChessGameMode, engineReady: boolean): boolean =>
  hasEngineOpponent(mode) && !engineReady;

export interface GameHeading {
  title: string;
  /** Ligne d'information du menu (niveau, couleur, salle), ou null. */
  subtitle: string | null;
  /** « Proposer nulle » n'a de sens qu'entre deux humains. */
  canOfferDraw: boolean;
}

/** Titre et sous-titre de l'écran de partie. Une partie arbitrée n'est jamais « en ligne ». */
export function gameHeading(
  mode: ChessGameMode,
  options: { human: Color | null; levelLabel?: string | undefined; roomCode?: string | undefined },
): GameHeading {
  const side = options.human ? `Tu joues les ${COLOR_NAME[options.human]}.` : null;
  switch (mode) {
    case 'arbitrated':
      return {
        title: 'Échecs — contre l’IA',
        subtitle: [options.levelLabel ? `Niveau ${options.levelLabel}` : null, 'partie arbitrée']
          .filter(Boolean)
          .join(' · ')
          .concat(side ? `. ${side}` : '.'),
        canOfferDraw: false,
      };
    case 'ai':
      return {
        title: 'Échecs — contre l’IA',
        subtitle: options.levelLabel
          ? `Niveau ${options.levelLabel}.${side ? ` ${side}` : ''}`
          : side,
        canOfferDraw: false,
      };
    case 'online':
      return {
        title: 'Échecs — en ligne',
        subtitle: `Salle ${options.roomCode ?? '?'}.${side ? ` ${side}` : ''}`,
        canOfferDraw: true,
      };
    case 'hotseat':
      return { title: 'Échecs — 2 joueurs', subtitle: null, canOfferDraw: true };
  }
}
