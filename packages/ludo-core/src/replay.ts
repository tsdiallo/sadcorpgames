import { TOKENS_PER_PLAYER } from './board.js';
import type { LudoColor, LudoEvent, TokenPosition } from './types.js';

/**
 * Revisionnage (phase 3, G5) : positions des pions après les `count` premiers événements d'une
 * partie, en ne lisant QUE la file d'événements (aucune règle rejouée, aucun hasard) :
 * - `enter` : le pion sort de l'écurie vers sa case de départ ;
 * - `move` : il arrive sur la dernière case de son chemin (`to`) ;
 * - `capture` : les pions pris retournent à l'écurie ;
 * - `finish` : le pion est arrivé.
 * Avec la file COMPLÈTE (le serveur la garde en entier ; l'état n'en garde que les 200 dernières),
 * le résultat final est exactement l'état de la partie.
 */
export function tokensAfter(
  colors: readonly LudoColor[],
  events: readonly LudoEvent[],
  count: number = events.length,
): Partial<Record<LudoColor, TokenPosition[]>> {
  const tokens: Partial<Record<LudoColor, TokenPosition[]>> = {};
  for (const c of colors) tokens[c] = Array.from({ length: TOKENS_PER_PLAYER }, () => 'yard');
  const set = (color: LudoColor, token: number, pos: TokenPosition): void => {
    const list = tokens[color];
    if (list && token >= 0 && token < list.length) list[token] = pos;
  };
  for (const e of events.slice(0, Math.max(0, count))) {
    switch (e.type) {
      case 'enter':
        set(e.color, e.token, e.to);
        break;
      case 'move':
        set(e.color, e.token, e.to);
        break;
      case 'capture':
        for (const c of e.captured) set(c.color, c.token, 'yard');
        break;
      case 'finish':
        set(e.color, e.token, 'finished');
        break;
      default:
        break;
    }
  }
  return tokens;
}
