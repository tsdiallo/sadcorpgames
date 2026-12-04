import {
  COLOR_NAMES_FR,
  STEPS_TO_FINISH,
  TOKENS_PER_PLAYER,
  colorsFor,
  isSafeSquare,
  positionAt,
  progressOf,
} from './board.js';
import type {
  LudoAiLevel,
  LudoColor,
  LudoError,
  LudoEventInput,
  LudoGameState,
  LudoMode,
  LudoMove,
  LudoPlayer,
  LudoPlayerType,
  Result,
  TokenPosition,
  TokenRef,
} from './types.js';

/** Taille maximale de la file d'événements conservée dans l'état (les numéros continuent). */
export const EVENTS_KEPT = 200;

/** Rang de chasseur le plus haut (3 prises et plus : forme évoluée). */
export const HUNTER_MAX_RANK = 3;

/** Rang de chasseur d'un pion (0 à HUNTER_MAX_RANK) : cosmétique, sans effet sur les règles. */
export function hunterRank(state: LudoGameState, color: LudoColor, token: number): number {
  return Math.min(HUNTER_MAX_RANK, state.hunts?.[color]?.[token] ?? 0);
}

/**
 * Compteurs après un coup : le pion qui prend gagne une prise (une par coup, même si plusieurs
 * pions étaient sur la case) ; chaque pion pris repart de zéro. Undefined : rien ne change.
 */
function nextHunts(
  state: LudoGameState,
  color: LudoColor,
  token: number,
  captures: readonly TokenRef[],
): LudoGameState['hunts'] | undefined {
  if (captures.length === 0) return undefined;
  const hunts: NonNullable<LudoGameState['hunts']> = {};
  for (const c of Object.keys(state.tokens) as LudoColor[]) {
    hunts[c] = [...(state.hunts?.[c] ?? Array.from({ length: TOKENS_PER_PLAYER }, () => 0))];
  }
  const own = hunts[color];
  if (own) own[token] = (own[token] ?? 0) + 1;
  for (const c of captures) {
    const list = hunts[c.color];
    if (list) list[c.token] = 0;
  }
  return hunts;
}

export interface SeatConfig {
  color: LudoColor;
  type: LudoPlayerType;
  aiLevel?: LudoAiLevel;
}

export interface CreateLudoOptions {
  id: string;
  mode?: LudoMode;
  playerCount: 2 | 3 | 4;
  /** Type de chaque couleur présente ; une couleur non précisée est humaine. */
  seats?: SeatConfig[];
  /** Jouer jusqu'au classement complet (défaut : arrêt au premier arrivé). */
  fullRanking?: boolean;
}

export function createLudoGame(options: CreateLudoOptions): LudoGameState {
  const colors = colorsFor(options.playerCount);
  const players: LudoPlayer[] = colors.map((color, order) => {
    const seat = options.seats?.find((s) => s.color === color);
    const player: LudoPlayer = {
      color,
      type: seat?.type ?? 'human',
      order,
      displayName: COLOR_NAMES_FR[color],
    };
    if (seat?.type === 'ai') player.aiLevel = seat.aiLevel ?? 'normal';
    return player;
  });
  const tokens: LudoGameState['tokens'] = {};
  for (const c of colors) tokens[c] = Array.from({ length: TOKENS_PER_PLAYER }, () => 'yard');
  const state: LudoGameState = {
    schemaVersion: 2,
    id: options.id,
    mode: options.mode ?? 'local',
    playerCount: options.playerCount,
    players,
    tokens,
    dice: { value: null, consecutiveSixes: 0, rollsRemaining: 1 },
    // Le premier joueur est toujours Rouge (pas de tirage au sort).
    currentPlayer: 'red',
    phase: 'rolling',
    winner: null,
    rank: [],
    events: [],
    nextSeq: 1,
    ...(options.fullRanking ? { fullRanking: true } : {}),
  };
  return withEvents(state, [
    { type: 'game-start', colors },
    { type: 'turn', color: 'red' },
  ]);
}

/** Tirage équiprobable de 1 à 6 (l'aléa est injecté : serveur, client ou test). */
export function rollDie(random: () => number = Math.random): number {
  return Math.min(6, Math.floor(random() * 6) + 1);
}

export function tokensOf(state: LudoGameState, color: LudoColor): TokenPosition[] {
  return state.tokens[color] ?? [];
}

export function playerOf(state: LudoGameState, color: LudoColor): LudoPlayer | undefined {
  return state.players.find((p) => p.color === color);
}

/** Coups légaux du joueur courant pour le dé tiré (vide hors de la phase de choix). */
export function legalMoves(state: LudoGameState): LudoMove[] {
  if (state.phase !== 'choosing-token' || state.dice.value === null) return [];
  return movesFor(state, state.dice.value);
}

/** Coups possibles du joueur courant pour une valeur de dé donnée (utile à l'IA et aux tests). */
export function movesFor(state: LudoGameState, value: number): LudoMove[] {
  if (state.phase === 'game-over') return [];
  const color = state.currentPlayer;
  const moves: LudoMove[] = [];
  tokensOf(state, color).forEach((pos, token) => {
    if (pos === 'finished') return;
    if (pos === 'yard') {
      // Sortie d'écurie uniquement sur un 6 : le pion se pose sur sa case de départ.
      if (value !== 6) return;
      const to = positionAt(color, 0);
      moves.push({ token, from: pos, to, enters: true, captures: capturesAt(state, color, to) });
      return;
    }
    const target = progressOf(color, pos) + value;
    // Compte exact pour le couloir et l'arrivée : pas de dépassement.
    if (target > STEPS_TO_FINISH) return;
    const to = positionAt(color, target);
    moves.push({ token, from: pos, to, enters: false, captures: capturesAt(state, color, to) });
  });
  return moves;
}

/** Plus grande graine d'animation du dé (entier non signé sur 31 bits). */
export const DIE_SEED_MAX = 0x7fffffff;

/**
 * Lance le dé pour le joueur courant avec la valeur `value` (tirée hors du moteur de règles).
 * Gère le bonus du 6, l'annulation du 3ᵉ six consécutif et le passage de tour sans coup légal.
 * `seed` : graine de l'animation, recopiée dans l'événement `roll` (sans effet sur les règles).
 */
export function roll(
  state: LudoGameState,
  value: number,
  seed?: number,
): Result<LudoGameState, LudoError> {
  if (state.phase === 'game-over') return { ok: false, error: 'game-over' };
  if (state.phase !== 'rolling' || state.dice.rollsRemaining < 1) {
    return { ok: false, error: 'wrong-phase' };
  }
  if (!Number.isInteger(value) || value < 1 || value > 6) {
    return { ok: false, error: 'invalid-die' };
  }
  const color = state.currentPlayer;
  const sixes = value === 6 ? state.dice.consecutiveSixes + 1 : 0;
  const validSeed =
    seed !== undefined && Number.isInteger(seed) && seed >= 0 && seed <= DIE_SEED_MAX;
  const events: LudoEventInput[] = [
    validSeed ? { type: 'roll', color, value, seed } : { type: 'roll', color, value },
  ];

  // Troisième 6 d'affilée : ce lancer seul est annulé, aucun pion ne bouge, le tour se termine.
  // (Les coups et bonus des deux premiers 6 restent acquis ; un éventuel lancer encore dû est perdu.)
  if (sixes === 3) {
    events.push({ type: 'third-six-cancelled', color });
    const cancelled: LudoGameState = {
      ...state,
      dice: { value, consecutiveSixes: 0, rollsRemaining: 0 },
    };
    return { ok: true, value: endTurn(withEvents(cancelled, events)) };
  }

  let rollsRemaining = state.dice.rollsRemaining - 1;
  if (value === 6) {
    rollsRemaining += 1;
    events.push({ type: 'extra-turn', color, reason: 'six' });
  }
  const next: LudoGameState = {
    ...state,
    dice: { value, consecutiveSixes: sixes, rollsRemaining },
  };
  if (movesFor(next, value).length === 0) {
    events.push({ type: 'skip', color, value });
    const after = withEvents(next, events);
    return { ok: true, value: rollsRemaining > 0 ? after : endTurn(after) };
  }
  return { ok: true, value: withEvents({ ...next, phase: 'choosing-token' }, events) };
}

/** Joue le pion choisi avec la valeur de dé courante. */
export function chooseToken(state: LudoGameState, token: number): Result<LudoGameState, LudoError> {
  if (state.phase === 'game-over') return { ok: false, error: 'game-over' };
  if (state.phase !== 'choosing-token') return { ok: false, error: 'wrong-phase' };
  const move = legalMoves(state).find((m) => m.token === token);
  if (!move) return { ok: false, error: 'illegal-move' };

  const color = state.currentPlayer;
  const events: LudoEventInput[] = [];
  const tokens: LudoGameState['tokens'] = {};
  for (const [c, list] of Object.entries(state.tokens) as [LudoColor, TokenPosition[]][]) {
    tokens[c] = [...list];
  }
  const own = tokens[color] ?? [];
  own[token] = move.to;

  if (move.enters) {
    events.push({ type: 'enter', color, token, to: move.to });
  } else {
    events.push({
      type: 'move',
      color,
      token,
      from: move.from,
      to: move.to,
      path: pathOf(color, move),
    });
  }

  let rollsRemaining = state.dice.rollsRemaining;
  if (move.captures.length > 0 && typeof move.to === 'object' && 'track' in move.to) {
    for (const c of move.captures) {
      const list = tokens[c.color];
      if (list) list[c.token] = 'yard';
    }
    events.push({ type: 'capture', color, token, at: move.to.track, captured: move.captures });
    // Un seul bonus par prise, même si plusieurs pions adverses étaient sur la case.
    rollsRemaining += 1;
    events.push({ type: 'extra-turn', color, reason: 'capture' });
  }
  if (move.to === 'finished') events.push({ type: 'finish', color, token });
  const hunts = nextHunts(state, color, token, move.captures);

  let next: LudoGameState = {
    ...state,
    tokens,
    ...(hunts ? { hunts } : {}),
    dice: { ...state.dice, rollsRemaining },
    phase: 'rolling',
  };

  if (own.every((p) => p === 'finished')) {
    const rank = [...next.rank, color];
    events.push(
      rank.length === 1
        ? { type: 'game-won', color }
        : { type: 'player-finished', color, place: rank.length },
    );
    const out = next.resigned ?? [];
    const remaining = next.players
      .map((p) => p.color)
      .filter((c) => !rank.includes(c) && !out.includes(c));
    const over = !next.fullRanking || remaining.length <= 1;
    if (over && next.fullRanking) {
      // Classement complet : le dernier joueur restant est classé d'office.
      for (const c of remaining) {
        rank.push(c);
        events.push({ type: 'player-finished', color: c, place: rank.length });
      }
    }
    next = {
      ...next,
      rank,
      winner: rank[0] ?? color,
      // Le joueur arrivé quitte le tour : ses lancers bonus éventuels sont perdus.
      dice: { ...next.dice, rollsRemaining: 0 },
      ...(over ? { phase: 'game-over' as const } : {}),
    };
    next = withEvents(next, events);
    return { ok: true, value: over ? next : endTurn(next) };
  }

  next = withEvents(next, events);
  return { ok: true, value: rollsRemaining > 0 ? next : endTurn(next) };
}

/**
 * Abandon d'un joueur (en ligne, « Abandonner ») : il ne joue plus et n'est pas classé. S'il ne
 * reste qu'un joueur en course, il est classé à la suite et la partie se termine.
 */
export function resignPlayer(
  state: LudoGameState,
  color: LudoColor,
): Result<LudoGameState, LudoError> {
  if (state.phase === 'game-over') return { ok: false, error: 'game-over' };
  const out = state.resigned ?? [];
  if (
    !state.players.some((p) => p.color === color) ||
    state.rank.includes(color) ||
    out.includes(color)
  ) {
    return { ok: false, error: 'illegal-move' };
  }
  const resigned = [...out, color];
  const events: LudoEventInput[] = [{ type: 'player-resigned', color }];
  const active = state.players
    .map((p) => p.color)
    .filter((c) => !state.rank.includes(c) && !resigned.includes(c));
  if (active.length <= 1) {
    const rank = [...state.rank];
    for (const c of active) {
      rank.push(c);
      events.push(
        rank.length === 1
          ? { type: 'game-won', color: c }
          : { type: 'player-finished', color: c, place: rank.length },
      );
    }
    const over: LudoGameState = {
      ...state,
      resigned,
      rank,
      winner: rank[0] ?? null,
      phase: 'game-over',
      dice: { ...state.dice, rollsRemaining: 0 },
    };
    return { ok: true, value: withEvents(over, events) };
  }
  const next = withEvents({ ...state, resigned }, events);
  return { ok: true, value: state.currentPlayer === color ? endTurn(next) : next };
}

/**
 * Cases traversées par un coup, une par pas (la dernière est l'arrivée). Une sortie d'écurie
 * n'a qu'une case : le départ. Sert aussi à l'aperçu du trajet côté client.
 */
export function pathOf(
  color: LudoColor,
  move: Pick<LudoMove, 'from' | 'to' | 'enters'>,
): TokenPosition[] {
  if (move.enters || move.from === 'yard') return [move.to];
  const start = progressOf(color, move.from);
  const end = progressOf(color, move.to);
  const path: TokenPosition[] = [];
  for (let p = start + 1; p <= end; p++) path.push(positionAt(color, p));
  return path;
}

export function isGameOver(state: LudoGameState): boolean {
  return state.phase === 'game-over';
}

export function finishedCount(state: LudoGameState, color: LudoColor): number {
  return tokensOf(state, color).filter((p) => p === 'finished').length;
}

// ---------------------------------------------------------------------------
// Interne

/** Pions adverses présents sur une case d'anneau non sûre (ils seraient pris). */
function capturesAt(state: LudoGameState, color: LudoColor, to: TokenPosition): TokenRef[] {
  if (typeof to !== 'object' || !('track' in to) || isSafeSquare(to.track)) return [];
  const captured: TokenRef[] = [];
  for (const [c, list] of Object.entries(state.tokens) as [LudoColor, TokenPosition[]][]) {
    if (c === color) continue;
    list.forEach((pos, token) => {
      if (typeof pos === 'object' && 'track' in pos && pos.track === to.track) {
        captured.push({ color: c, token });
      }
    });
  }
  return captured;
}

/** Joueur suivant dans l'ordre horaire, en sautant ceux qui ont terminé ou abandonné. */
function nextColor(state: LudoGameState): LudoColor {
  const order = state.players.map((p) => p.color);
  const idx = order.indexOf(state.currentPlayer);
  for (let step = 1; step <= order.length; step++) {
    const c = order[(idx + step) % order.length];
    if (c && !state.rank.includes(c) && !(state.resigned ?? []).includes(c)) return c;
  }
  return state.currentPlayer;
}

function endTurn(state: LudoGameState): LudoGameState {
  const color = nextColor(state);
  return withEvents(
    {
      ...state,
      currentPlayer: color,
      phase: 'rolling',
      dice: { value: state.dice.value, consecutiveSixes: 0, rollsRemaining: 1 },
    },
    [{ type: 'turn', color }],
  );
}

function withEvents(state: LudoGameState, inputs: LudoEventInput[]): LudoGameState {
  if (inputs.length === 0) return state;
  let seq = state.nextSeq;
  const added = inputs.map((e) => ({ ...e, seq: seq++ }) as LudoGameState['events'][number]);
  const events = [...state.events, ...added];
  return {
    ...state,
    events: events.length > EVENTS_KEPT ? events.slice(events.length - EVENTS_KEPT) : events,
    nextSeq: seq,
  };
}
