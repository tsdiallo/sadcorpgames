/**
 * Contrat d'état d'une partie de Ludo (section 2.3 du cahier des charges).
 * Objet JSON versionné, sans champ d'animation : l'animation est un état d'UI côté client,
 * dérivé de la file `events`.
 */

export type LudoColor = 'red' | 'green' | 'yellow' | 'blue';

/**
 * Position d'un pion :
 * - 'yard' : dans l'écurie ;
 * - { track } : sur l'anneau principal, index 0 à 51 ;
 * - { homeColumn } : dans le couloir de sa couleur, index 0 à 4 ;
 * - 'finished' : arrivé, sorti du jeu.
 */
export type TokenPosition = 'yard' | 'finished' | { track: number } | { homeColumn: number };

export type LudoPlayerType = 'human' | 'ai' | 'remote';
export type LudoAiLevel = 'easy' | 'normal';
export type LudoMode = 'local' | 'online';

export interface LudoPlayer {
  color: LudoColor;
  type: LudoPlayerType;
  /** Pour type 'ai'. */
  aiLevel?: LudoAiLevel;
  /** Ordre de jeu (0 = premier, toujours Rouge). */
  order: number;
  /** Surnom affiché : par défaut le nom de la couleur. Jamais de donnée personnelle. */
  displayName: string;
}

export interface DiceState {
  /** Dernière valeur tirée (null avant le premier lancer du tour). */
  value: number | null;
  /** Nombre de 6 consécutifs dans le tour en cours. */
  consecutiveSixes: number;
  /** Lancers encore dus dans le tour (le lancer normal et les bonus accordés). */
  rollsRemaining: number;
}

export type LudoPhase = 'rolling' | 'choosing-token' | 'game-over';

/** Référence à un pion : couleur + index 0 à 3. */
export interface TokenRef {
  color: LudoColor;
  token: number;
}

/**
 * Événements, dans l'ordre chronologique, numérotés par `seq` (entier monotone, jamais remis à
 * zéro). L'UI, l'accessibilité et les animations consomment cette file.
 */
export type LudoEvent =
  | { seq: number; type: 'game-start'; colors: LudoColor[] }
  | { seq: number; type: 'turn'; color: LudoColor }
  | {
      seq: number;
      type: 'roll';
      color: LudoColor;
      value: number;
      /**
       * Graine de l'animation du dé, tirée avec la valeur (par le serveur en ligne) : chaque
       * appareil rejoue le même lancer, guidé vers la face déjà tirée. Absente des anciennes parties.
       */
      seed?: number;
    }
  | { seq: number; type: 'skip'; color: LudoColor; value: number }
  | { seq: number; type: 'enter'; color: LudoColor; token: number; to: TokenPosition }
  | {
      seq: number;
      type: 'move';
      color: LudoColor;
      token: number;
      from: TokenPosition;
      to: TokenPosition;
      /** Cases traversées, une par pas (la dernière est `to`). */
      path: TokenPosition[];
    }
  | {
      seq: number;
      type: 'capture';
      color: LudoColor;
      token: number;
      at: number;
      captured: TokenRef[];
    }
  | { seq: number; type: 'finish'; color: LudoColor; token: number }
  | { seq: number; type: 'extra-turn'; color: LudoColor; reason: 'six' | 'capture' }
  | { seq: number; type: 'third-six-cancelled'; color: LudoColor }
  | { seq: number; type: 'game-won'; color: LudoColor }
  /** Classement complet : un joueur suivant termine (place 2, 3…) ; le dernier est classé d'office. */
  | { seq: number; type: 'player-finished'; color: LudoColor; place: number }
  /** En ligne : le joueur abandonne ; il ne joue plus et n'est pas classé. */
  | { seq: number; type: 'player-resigned'; color: LudoColor };

/** Événement sans numéro, avant insertion dans la file. */
export type LudoEventInput = LudoEvent extends infer E
  ? E extends { seq: number }
    ? Omit<E, 'seq'>
    : never
  : never;

export interface LudoGameState {
  /** 2 : géométrie classique (départ en retrait, 50 pas jusqu’à l’entrée). */
  schemaVersion: 2;
  id: string;
  mode: LudoMode;
  playerCount: 2 | 3 | 4;
  /** Joueurs présents, triés par ordre de jeu. */
  players: LudoPlayer[];
  /** Pions des couleurs présentes uniquement (4 par couleur). */
  tokens: Partial<Record<LudoColor, TokenPosition[]>>;
  dice: DiceState;
  currentPlayer: LudoColor;
  phase: LudoPhase;
  winner: LudoColor | null;
  /** Ordre d'arrivée (le premier est le gagnant). */
  rank: LudoColor[];
  /** Joueurs qui ont abandonné : sautés au tour de jeu, jamais classés. */
  resigned?: LudoColor[];
  /**
   * Classement complet (bonus) : la partie continue après le premier arrivé jusqu'à ce qu'il ne
   * reste qu'un joueur. Absent ou false : la partie s'arrête au premier arrivé (règle du MVP).
   */
  fullRanking?: boolean;
  /**
   * Rang de chasseur (cosmétique, Lot 3) : prises de chaque pion depuis sa dernière sortie de
   * l'écurie, remis à 0 quand il est pris. Purement visuel : aucune règle ne le lit. Absent : 0
   * partout (parties antérieures).
   */
  hunts?: Partial<Record<LudoColor, number[]>>;
  /** Les EVENTS_KEPT événements les plus récents ; `nextSeq` continue sans jamais revenir à zéro. */
  events: LudoEvent[];
  nextSeq: number;
}

/** Coup légal pour la valeur de dé courante. */
export interface LudoMove {
  token: number;
  from: TokenPosition;
  to: TokenPosition;
  /** Le coup sort le pion de l'écurie. */
  enters: boolean;
  /** Pions adverses qui seraient renvoyés à l'écurie. */
  captures: TokenRef[];
}

export type LudoError = 'wrong-phase' | 'invalid-die' | 'illegal-move' | 'game-over';

export type Result<T, E extends string> = { ok: true; value: T } | { ok: false; error: E };
