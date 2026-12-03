import {
  COLORS,
  COLOR_LETTERS,
  COLOR_NAMES_FR,
  createLudoGame,
  type LudoColor,
} from '@jeux/ludo-core';

/** Couleurs en jeu pour un nombre de joueurs (règle de ludo-core, jamais recopiée ici). */
export function presentColors(count: 2 | 3 | 4): LudoColor[] {
  return createLudoGame({ id: 'x', playerCount: count }).players.map((p) => p.color);
}

/** « Rouge (R) » : le nom et la lettre affichée sur les pions et les écuries. */
export const colorWithLetter = (c: LudoColor): string =>
  `${COLOR_NAMES_FR[c]} (${COLOR_LETTERS[c]})`;

/**
 * Texte d'aide des réglages : qui joue à 2 et à 3, avec les lettres du plateau. Tiré des mêmes
 * sources (`COLOR_LETTERS`, `COLOR_NAMES_FR`, règles de ludo-core) que le plateau et les pions.
 */
export function playerCountHelp(): string {
  const two = presentColors(2);
  const missingAt3 = COLORS.filter((c) => !presentColors(3).includes(c));
  const first = presentColors(4)[0] ?? 'red';
  const versus = two.map(colorWithLetter).join(' contre ');
  return `À 2 joueurs : ${versus}, face à face. À 3 : sans ${missingAt3.map(colorWithLetter).join(', ')}. ${COLOR_NAMES_FR[first]} commence toujours.`;
}
