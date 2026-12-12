import { LatheGeometry, Vector2 } from 'three';
import type { MatStyle } from '../cosmetics/store';

// Même socle et même support d'étiquette pour préserver l'empilement et la visée.
const profiles = {
  classique: [[0.22, 0.12], [0.14, 0.3], [0.12, 0.42], [0.21, 0.5]],
  // Coque bombée avec une rainure centrale.
  cauris: [
    [0.19, 0.11],
    [0.26, 0.16],
    [0.33, 0.25],
    [0.34, 0.3],
    [0.29, 0.32],
    [0.34, 0.34],
    [0.31, 0.43],
    [0.25, 0.5],
  ],
  // Perle sur un col étroit.
  perles: [
    [0.15, 0.11],
    [0.12, 0.15],
    [0.21, 0.2],
    [0.26, 0.28],
    [0.28, 0.35],
    [0.26, 0.44],
    [0.21, 0.51],
  ],
  // Fût de bronze entre deux anneaux.
  patine: [
    [0.29, 0.12],
    [0.2, 0.14],
    [0.22, 0.19],
    [0.17, 0.2],
    [0.17, 0.41],
    [0.26, 0.43],
    [0.26, 0.49],
    [0.21, 0.51],
  ],
} as const;

export function tokenProfile(style?: MatStyle | null): keyof typeof profiles {
  const kind = style?.grain?.kind;
  return kind === 'cauris' || kind === 'perles' || kind === 'patine' ? kind : 'classique';
}

export function createTokenBodyGeometry(style?: MatStyle | null): LatheGeometry {
  const points = [
    new Vector2(0, 0),
    new Vector2(0.3, 0),
    new Vector2(0.3, 0.06),
    ...profiles[tokenProfile(style)].map(([r, y]) => new Vector2(r, y)),
    new Vector2(0.21, 0.56),
    new Vector2(0, 0.56),
  ];
  return new LatheGeometry(points, 24);
}
