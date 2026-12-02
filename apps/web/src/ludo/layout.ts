import type { LudoColor, TokenPosition } from '@jeux/ludo-core';

/**
 * Géométrie du plateau en croix (15 × 15 cases), sans aucune règle : traduit les positions
 * logiques de ludo-core en coordonnées de grille. Coordonnées continues : la case (x, y) a son
 * centre en (x + 0,5 ; y + 0,5) ; y croît vers le bas de l'écran (vers la caméra).
 *
 * Quartiers (écuries) : Rouge en haut à gauche, Vert en haut à droite, Jaune en bas à droite,
 * Bleu en bas à gauche — l'ordre horaire Rouge → Vert → Jaune → Bleu vu du dessus.
 */
export const GRID = 15;

type Cell = readonly [number, number];

function run(from: Cell, to: Cell): Cell[] {
  const cells: Cell[] = [];
  const dx = Math.sign(to[0] - from[0]);
  const dy = Math.sign(to[1] - from[1]);
  let [x, y] = from;
  for (;;) {
    cells.push([x, y]);
    if (x === to[0] && y === to[1]) break;
    x += dx;
    y += dy;
  }
  return cells;
}

/**
 * Les 52 cases de l'anneau, dans le sens horaire, index 0 = départ rouge (1, 6).
 * Géométrie classique : chaque départ est une case en retrait du bout de son bras, l'entrée de
 * couloir est la case du milieu du bout de bras (deux cases avant le départ).
 * Vérifiées par les tests : départs, étoiles et entrées tombent sur les cases attendues.
 */
export const TRACK_CELLS: readonly Cell[] = [
  ...run([1, 6], [5, 6]), // 0–4   bras gauche, rangée haute, vers la droite (0 = départ rouge)
  ...run([6, 5], [6, 0]), // 5–10  bras haut, colonne gauche, vers le haut (8 = étoile)
  [7, 0], //                 11    entrée verte
  ...run([8, 0], [8, 5]), // 12–17 bras haut, colonne droite, vers le bas (13 = départ vert)
  ...run([9, 6], [14, 6]), // 18–23 bras droit, rangée haute, vers la droite
  [14, 7], //                24    entrée jaune
  ...run([14, 8], [9, 8]), // 25–30 bras droit, rangée basse, vers la gauche (26 = départ jaune)
  ...run([8, 9], [8, 14]), // 31–36 bras bas, colonne droite, vers le bas
  [7, 14], //                37    entrée bleue
  ...run([6, 14], [6, 9]), // 38–43 bras bas, colonne gauche, vers le haut (39 = départ bleu)
  ...run([5, 8], [0, 8]), //  44–49 bras gauche, rangée basse, vers la gauche
  [0, 7], //                 50    entrée rouge
  [0, 6], //                 51    angle du bras gauche
];

/** Couloirs (homeColumn 0 à 4), du bord vers le centre. */
export const HOME_COLUMN_CELLS: Readonly<Record<LudoColor, readonly Cell[]>> = {
  red: run([1, 7], [5, 7]),
  green: run([7, 1], [7, 5]),
  yellow: run([13, 7], [9, 7]),
  blue: run([7, 13], [7, 9]),
};

/** Coin haut-gauche du quartier (6 × 6) de chaque écurie. */
export const YARD_ORIGIN: Readonly<Record<LudoColor, Cell>> = {
  red: [0, 0],
  green: [9, 0],
  yellow: [9, 9],
  blue: [0, 9],
};

const YARD_SPOTS: readonly Cell[] = [
  [1.75, 1.75],
  [4.25, 1.75],
  [1.75, 4.25],
  [4.25, 4.25],
];

/** Zone d'arrivée au centre, du côté de chaque couleur. */
const FINISH_POINT: Readonly<Record<LudoColor, Cell>> = {
  red: [6.55, 7.5],
  green: [7.5, 6.55],
  yellow: [8.45, 7.5],
  blue: [7.5, 8.45],
};

export interface GridPoint {
  x: number;
  y: number;
}

/** Point de grille (centre) d'un pion ; l'écurie dépend de l'index du pion. */
export function gridPointOf(color: LudoColor, token: number, pos: TokenPosition): GridPoint {
  if (pos === 'yard') {
    const [ox, oy] = YARD_ORIGIN[color];
    const [sx, sy] = YARD_SPOTS[token] ?? [3, 3];
    return { x: ox + sx, y: oy + sy };
  }
  if (pos === 'finished') {
    const [fx, fy] = FINISH_POINT[color];
    return { x: fx, y: fy };
  }
  const cell = 'track' in pos ? TRACK_CELLS[pos.track] : HOME_COLUMN_CELLS[color][pos.homeColumn];
  const [cx, cy] = cell ?? [7, 7];
  return { x: cx + 0.5, y: cy + 0.5 };
}

/** Clé de regroupement : les pions sur la même case partagent la même clé (empilement). */
export function cellKey(color: LudoColor, token: number, pos: TokenPosition): string {
  if (pos === 'yard') return `yard:${color}:${token}`;
  if (pos === 'finished') return `finished:${color}`;
  if ('track' in pos) return `track:${pos.track}`;
  return `home:${color}:${pos.homeColumn}`;
}

/** Conversion grille → monde 3D (une case = 1 unité, centre du plateau à l'origine). */
export function toWorld(p: GridPoint): { x: number; z: number } {
  return { x: p.x - GRID / 2, z: p.y - GRID / 2 };
}
