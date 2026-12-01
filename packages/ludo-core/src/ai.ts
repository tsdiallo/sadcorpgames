import { COLORS, STEPS_TO_ENTRY, TRACK_LENGTH, isSafeSquare, progressOf } from './board.js';
import { legalMoves, tokensOf } from './game.js';
import type { LudoAiLevel, LudoColor, LudoGameState, LudoMove, TokenPosition } from './types.js';

/**
 * IA heuristique, déterministe à aléa injecté, sans appel réseau (section 2.6).
 * Elle ne choisit qu'un pion parmi les coups légaux : le lancer du dé et l'application du coup
 * passent par les règles (`roll`, `chooseToken`), comme pour un humain.
 *
 * Niveau « normal », priorités dans cet ordre :
 * 1. Prise — sauf si le pion qui prend est presque arrivé (progression ≥ 45) et que la prise ne
 *    rapporte presque rien (pion le plus avancé renvoyé à l'écurie avec une progression < 10) :
 *    on ne risque pas un pion presque rentré pour un gain faible. Parmi les prises, celle qui
 *    renvoie le pion adverse le plus avancé. (Le lancer bonus d'une prise est simplement rejoué
 *    ensuite : aucune recherche en profondeur, donc aucune boucle.)
 * 2. Sortir un pion de l'écurie sur un 6.
 * 3. Terminer un pion (compte exact), sinon entrer dans le couloir.
 * 4. Avancer le pion le plus proche de l'arrivée, en évitant de s'arrêter sur une case non sûre
 *    qu'un adversaire peut atteindre au prochain lancer (un seul demi-coup adverse examiné).
 *
 * Niveau « facile » : une fois sur deux, un coup légal au hasard ; sinon comme « normal ».
 */

export const NEAR_ARRIVAL = 45;
export const LOW_GAIN = 10;

export function chooseAiMove(
  state: LudoGameState,
  level: LudoAiLevel,
  random: () => number = Math.random,
): LudoMove | null {
  const moves = legalMoves(state);
  if (moves.length === 0) return null;
  if (level === 'easy' && random() < 0.5) {
    return moves[Math.floor(random() * moves.length)] ?? null;
  }
  return chooseNormal(state, moves);
}

function chooseNormal(state: LudoGameState, legal: LudoMove[]): LudoMove {
  let moves = legal;
  const color = state.currentPlayer;
  const progress = (m: LudoMove): number => progressOf(color, m.from);

  // 1. Prises intéressantes.
  const captureValue = (m: LudoMove): number =>
    Math.max(
      ...m.captures.map((c) => progressOf(c.color, tokensOf(state, c.color)[c.token] ?? 'yard')),
    );
  const captures = moves.filter(
    (m) => m.captures.length > 0 && !(progress(m) >= NEAR_ARRIVAL && captureValue(m) < LOW_GAIN),
  );
  if (captures.length > 0) return maxBy(captures, captureValue);
  // Une prise écartée ci-dessus ne revient pas par les règles suivantes, s'il existe une autre option.
  const nonCapturing = moves.filter((m) => m.captures.length === 0);
  if (nonCapturing.length > 0) moves = nonCapturing;

  // 2. Sortie d'écurie.
  const entering = moves.find((m) => m.enters);
  if (entering) return entering;

  // 3. Arrivée, puis entrée dans le couloir.
  const finishing = moves.find((m) => m.to === 'finished');
  if (finishing) return finishing;
  const intoHome = moves.filter(
    (m) =>
      typeof m.to === 'object' &&
      'homeColumn' in m.to &&
      typeof m.from === 'object' &&
      'track' in m.from,
  );
  if (intoHome.length > 0) return maxBy(intoHome, progress);

  // 4. Le pion le plus avancé qui ne s'arrête pas sous la menace ; à défaut, le plus avancé.
  const safe = moves.filter((m) => !isThreatened(state, color, m.to));
  return maxBy(safe.length > 0 ? safe : moves, progress);
}

/**
 * Une case d'arrivée est menacée si elle est sur l'anneau, non sûre, et qu'un pion adverse
 * présent sur l'anneau peut l'atteindre avec un lancer de 1 à 6 sans bifurquer vers son couloir.
 */
export function isThreatened(state: LudoGameState, color: LudoColor, to: TokenPosition): boolean {
  if (typeof to !== 'object' || !('track' in to) || isSafeSquare(to.track)) return false;
  for (const other of COLORS) {
    if (other === color) continue;
    for (const pos of tokensOf(state, other)) {
      if (typeof pos !== 'object' || !('track' in pos)) continue;
      const distance = (to.track - pos.track + TRACK_LENGTH) % TRACK_LENGTH;
      const stillOnRing = progressOf(other, pos) + distance <= STEPS_TO_ENTRY;
      if (distance >= 1 && distance <= 6 && stillOnRing) return true;
    }
  }
  return false;
}

function maxBy<T>(items: T[], score: (t: T) => number): T {
  let best = items[0] as T;
  let bestScore = -Infinity;
  for (const item of items) {
    const s = score(item);
    if (s > bestScore) {
      bestScore = s;
      best = item;
    }
  }
  return best;
}
