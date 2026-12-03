import type { ChessLook } from '../chess/view3d';
import type { LudoLook } from '../ludo/view3d';
import { setSoundPack } from '../ui/sound';
import { myStyle, otherStyle } from './store';

/**
 * Traduit l'équipement en apparences de scène (G7). Choix documenté : chacun voit ses propres
 * cosmétiques en entier ; des autres joueurs, seulement le set d'échecs ou les pions (matériau),
 * jamais leurs particules ni leurs sons.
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
 */
export function chessLook(
  own: ChessColor[],
  others: Partial<Record<ChessColor, string | undefined>> = {},
): ChessLook {
  applyMySounds();
  const board = myStyle('chess-board');
  const mySet = myStyle('chess-set');
  const sets: ChessLook['sets'] = {};
  for (const c of ['w', 'b'] as const) {
    const set = own.includes(c) ? mySet : otherStyle('chess-set', others[c]);
    sets[c] = set ? (c === 'w' ? set.white : set.black) : null;
  }
  return {
    board: board
      ? { light: board.light, dark: board.dark, frame: board.frame, base: board.base }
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
): LudoLook {
  applyMySounds();
  const board = myStyle('ludo-board');
  const dice = myStyle('dice');
  const mine = myStyle('ludo-tokens');
  const tokens: LudoLook['tokens'] = {};
  for (const c of present) {
    const st = own.includes(c) ? mine : otherStyle('ludo-tokens', others[c]);
    tokens[c] = st ? st.mat : null;
  }
  return {
    board: board ? { paper: board.paper, base: board.base } : null,
    dice: dice
      ? { body: dice.body, pip: dice.pip, ...(dice.edge ? { edge: dice.edge } : {}) }
      : null,
    tokens,
    ownColors: own,
    ...effects(),
  };
}
