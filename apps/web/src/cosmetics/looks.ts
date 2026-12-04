import type { ChessLook } from '../chess/view3d';
import type { LudoLook } from '../ludo/view3d';
import { setSoundPack } from '../ui/sound';
import { myStyle, otherStyle } from './store';

/**
 * Traduit l'équipement en apparences de scène (G7). Choix documenté : chacun voit ses propres
 * cosmétiques en entier ; des autres joueurs, seulement le set d'échecs ou les pions (matériau),
 * jamais leurs particules ni leurs sons.
 *
 * Hors ligne (contre l'ordinateur, à deux sur un appareil), il n'y a pas d'autre compte : le set
 * équipé habille les DEUX camps et les pions de TOUTES les couleurs. Sans cela, on ne voyait que
 * la moitié de son set (le blanc d'un set peut être très proche du blanc de base). Les effets
 * (aura, traînée, finisher) restent réservés aux coups de `own`.
 */
type ChessColor = 'w' | 'b';
type LudoColor = 'red' | 'green' | 'yellow' | 'blue';

function effects() {
  return {
    aura: myStyle('aura')?.particles ?? null,
    trail: myStyle('trail')?.particles ?? null,
    finisher: myStyle('finisher')?.particles ?? null,
  };
}

/** Applique mon pack de sons (null : sons d'origine). */
export function applyMySounds(): void {
  const s = myStyle('sounds');
  setSoundPack(s ? { pitch: s.pitch, wave: s.wave } : null);
}

/**
 * @param own camps joués sur cet appareil par le titulaire du compte (en ligne : le sien ; contre
 *   l'ordinateur : le camp humain ; à deux sur un appareil : les deux).
 * @param others set équipé (identifiant) des adversaires en ligne, par camp.
 * @param online partie en ligne : chaque camp porte le set de son propre joueur.
 */
export function chessLook(
  own: ChessColor[],
  others: Partial<Record<ChessColor, string | undefined>> = {},
  online = false,
): ChessLook {
  applyMySounds();
  const board = myStyle('chess-board');
  const mySet = myStyle('chess-set');
  const sets: ChessLook['sets'] = {};
  for (const c of ['w', 'b'] as const) {
    const set = !online || own.includes(c) ? mySet : otherStyle('chess-set', others[c]);
    sets[c] = set ? (c === 'w' ? set.white : set.black) : null;
  }
  return {
    board: board
      ? {
          light: board.light,
          dark: board.dark,
          frame: board.frame,
          base: board.base,
          ...(board.motif ? { motif: board.motif } : {}),
        }
      : null,
    sets,
    ownColors: own,
    ...effects(),
  };
}

export function ludoLook(
  own: LudoColor[],
  present: readonly LudoColor[],
  others: Partial<Record<LudoColor, string | undefined>> = {},
  online = false,
): LudoLook {
  applyMySounds();
  const board = myStyle('ludo-board');
  const dice = myStyle('dice');
  const mine = myStyle('ludo-tokens');
  const tokens: LudoLook['tokens'] = {};
  const hunters: LudoLook['hunters'] = {};
  for (const c of present) {
    const st = !online || own.includes(c) ? mine : otherStyle('ludo-tokens', others[c]);
    tokens[c] = st ? st.mat : null;
    // Forme évoluée au rang 3 : celle du skin de chaque joueur, visible de tous comme ses pions.
    hunters[c] = st?.hunter ?? null;
  }
  return {
    board: board
      ? { paper: board.paper, base: board.base, ...(board.motif ? { motif: board.motif } : {}) }
      : null,
    dice: dice
      ? { body: dice.body, pip: dice.pip, ...(dice.edge ? { edge: dice.edge } : {}) }
      : null,
    tokens,
    hunters,
    ownColors: own,
    ...effects(),
  };
}
