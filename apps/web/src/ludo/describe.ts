import { COLOR_NAMES_FR, type LudoEvent, type TokenPosition } from '@jeux/ludo-core';

/**
 * Phrases françaises pour l'historique court du HUD et la région aria-live, à partir de la file
 * `events` de ludo-core. Retourne null pour les événements sans intérêt à l'écran.
 */
export function describeEvent(e: LudoEvent): string | null {
  switch (e.type) {
    case 'game-start':
      return 'La partie commence. Rouge joue en premier.';
    case 'turn':
      return `Au tour de ${COLOR_NAMES_FR[e.color]}.`;
    case 'roll':
      return `${COLOR_NAMES_FR[e.color]} lance le dé : ${e.value}.`;
    case 'skip':
      return `${COLOR_NAMES_FR[e.color]} ne peut pas jouer de ${e.value}.`;
    case 'enter':
      return `${COLOR_NAMES_FR[e.color]} sort un pion de l’écurie.`;
    case 'move':
      return `${COLOR_NAMES_FR[e.color]} avance un pion de ${e.path.length} case${e.path.length > 1 ? 's' : ''}${intoHome(e.from, e.to) ? ' et entre dans son couloir' : ''}.`;
    case 'capture':
      return describeCapture(e);
    case 'finish':
      return `Un pion ${COLOR_NAMES_FR[e.color].toLowerCase()} est arrivé.`;
    case 'extra-turn':
      return e.reason === 'six' ? 'Lancer bonus (6).' : 'Lancer bonus (prise).';
    case 'third-six-cancelled':
      return 'Troisième 6 d’affilée : lancer annulé, fin du tour.';
    case 'game-won':
      return `${COLOR_NAMES_FR[e.color]} a rentré ses 4 pions et gagne la partie !`;
    case 'player-finished':
      return `${COLOR_NAMES_FR[e.color]} termine ${e.place === 1 ? '1er' : `${e.place}e`}.`;
    case 'player-resigned':
      return `${COLOR_NAMES_FR[e.color]} abandonne la partie.`;
  }
}

/** Message bref d'une prise : « Vert a pris un pion Rouge. » */
export function describeCapture(e: Extract<LudoEvent, { type: 'capture' }>): string {
  const who = COLOR_NAMES_FR[e.color];
  const n = e.captured.length;
  if (n === 1) return `${who} a pris un pion ${COLOR_NAMES_FR[e.captured[0]?.color ?? e.color]}.`;
  const colors = [...new Set(e.captured.map((c) => COLOR_NAMES_FR[c.color]))];
  return `${who} a pris ${n} pions (${colors.join(', ')}).`;
}

function intoHome(from: TokenPosition, to: TokenPosition): boolean {
  const onTrack = typeof from === 'object' && 'track' in from;
  return onTrack && (to === 'finished' || (typeof to === 'object' && 'homeColumn' in to));
}
