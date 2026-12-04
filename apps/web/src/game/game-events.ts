import type { ChessGameState, Color } from '@jeux/chess-core';
import type { LudoColor, LudoEvent, LudoGameState } from '@jeux/ludo-core';

/**
 * Bus d'événements de jeu unique (Lot 0, étape 0.c). Effets, sons, voix, vibrations et annonces
 * s'y abonnent au lieu de comparer chacun deux états.
 *
 * Sources : les `events[]` du Ludo et leur `seq` ; aux échecs, l'historique `moves[]` (le numéro
 * du demi-coup tient lieu de `seq`). En ligne, la source n'est nourrie que par les `game_state`
 * du serveur : jamais par une prédiction locale.
 *
 * PAS DE REJEU : le premier état reçu (ouverture, reprise, reconnexion) avance le compteur sans
 * rien émettre ; un rattrapage (plusieurs coups d'un coup, trou dans la numérotation, autre
 * partie, onglet en arrière-plan) affiche l'état final SANS effets, sons ni voix. Seul le coup
 * suivant, en direct et à l'écran, émet.
 */

export type ChessEventType = 'move' | 'capture' | 'check' | 'promote' | 'castle' | 'mate' | 'draw';
export type LudoEventType = 'roll' | 'enter' | 'move' | 'capture' | 'home' | 'combo' | 'win';

export type GameEvent =
  | {
      game: 'chess';
      type: ChessEventType;
      /** Numéro du demi-coup (1 = premier coup). */
      seq: number;
      /** Le coup est celui d'un camp joué depuis cet appareil. */
      mine: boolean;
      color: Color;
      square: string;
    }
  | {
      game: 'ludo';
      type: LudoEventType;
      seq: number;
      mine: boolean;
      color: LudoColor;
      /** Valeur du dé (`roll`), pion concerné (`enter`, `move`, `capture`, `home`). */
      value?: number;
      token?: number;
    };

/** Décision pour un nouvel état : l'animer en direct, ou le recaler en silence. */
export type Feed = { live: true; events: GameEvent[] } | { live: false; events: [] };
const SILENT: Feed = { live: false, events: [] };

type Listener = (e: GameEvent) => void;

export class GameEventBus {
  private readonly listeners = new Set<Listener>();
  /** Événements émis depuis la création (diagnostic, tests). */
  emitted = 0;

  on(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(events: readonly GameEvent[]): void {
    for (const e of events) {
      this.emitted++;
      for (const l of this.listeners) {
        try {
          l(e);
        } catch (err) {
          console.error(err); // un abonné fautif ne bloque ni la partie ni les autres
        }
      }
    }
  }
}

/** Source des échecs : un demi-coup de plus, dans la même partie, est en direct. */
export class ChessEventSource {
  private gameId: string | null = null;
  private plies = 0;

  constructor(
    private readonly bus: GameEventBus,
    private readonly isMine: (color: Color) => boolean,
    /** Onglet en arrière-plan : les états reçus sont des rattrapages (rien n'est joué). */
    private readonly isHidden: () => boolean = () => false,
  ) {}

  feed(state: ChessGameState): Feed {
    const first = this.gameId !== state.id;
    const next = !first && state.moves.length === this.plies + 1;
    this.gameId = state.id;
    const before = this.plies;
    this.plies = state.moves.length;
    if (first || !next || before === state.moves.length || this.isHidden()) return SILENT;
    const move = state.moves.at(-1);
    if (!move) return SILENT;
    const base = {
      game: 'chess' as const,
      seq: state.moves.length,
      mine: this.isMine(move.color),
      color: move.color,
      square: move.to,
    };
    const types: ChessEventType[] = ['move'];
    if (move.captured) types.push('capture');
    if (move.castleRook) types.push('castle');
    if (move.promotion) types.push('promote');
    if (state.status === 'checkmate') types.push('mate');
    else if (move.check) types.push('check');
    if (state.status.startsWith('draw') || state.status === 'stalemate') types.push('draw');
    const events: GameEvent[] = types.map((type) => ({ ...base, type }));
    this.bus.emit(events);
    return { live: true, events };
  }
}

const LUDO_MAP: Partial<Record<LudoEvent['type'], LudoEventType>> = {
  roll: 'roll',
  enter: 'enter',
  move: 'move',
  capture: 'capture',
  finish: 'home',
  'extra-turn': 'combo',
  'game-won': 'win',
};

/**
 * Source du Ludo : un état est en direct s'il prolonge exactement le dernier `seq` vu et ne
 * contient qu'une action (au plus un lancer de dé). Sinon : rattrapage silencieux.
 */
export class LudoEventSource {
  private gameId: string | null = null;
  private lastSeq = 0;

  constructor(
    private readonly bus: GameEventBus,
    private readonly isMine: (color: LudoColor) => boolean,
    /** Onglet en arrière-plan : les états reçus sont des rattrapages (rien n'est joué). */
    private readonly isHidden: () => boolean = () => false,
  ) {}

  feed(state: LudoGameState): Feed {
    const first = this.gameId !== state.id;
    const before = this.lastSeq;
    this.gameId = state.id;
    this.lastSeq = first ? state.nextSeq - 1 : Math.max(before, state.nextSeq - 1);
    if (first) return SILENT;
    const fresh = state.events.filter((e) => e.seq > before);
    if (fresh.length === 0) return SILENT;
    const contiguous = fresh[0]?.seq === before + 1;
    const rolls = fresh.filter((e) => e.type === 'roll').length;
    if (!contiguous || rolls > 1 || this.isHidden()) return SILENT;
    const events: GameEvent[] = [];
    for (const e of fresh) {
      const type = LUDO_MAP[e.type];
      if (!type || !('color' in e)) continue;
      events.push({
        game: 'ludo',
        type,
        seq: e.seq,
        mine: this.isMine(e.color),
        color: e.color,
        ...(e.type === 'roll' ? { value: e.value } : {}),
        ...('token' in e ? { token: e.token } : {}),
      });
    }
    this.bus.emit(events);
    return { live: true, events };
  }
}
