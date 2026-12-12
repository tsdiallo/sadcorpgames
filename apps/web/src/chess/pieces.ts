import type { BufferGeometry } from 'three';
import { BoxGeometry, ExtrudeGeometry, LatheGeometry, Shape, SphereGeometry, Vector2 } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { PieceType } from '@jeux/chess-core';

/**
 * Pièces d'échecs procédurales (aucun fichier binaire, donc aucune question de licence d'asset).
 * Chaque type a une silhouette distincte (accessibilité : la couleur n'est pas le seul indice) :
 * pion à boule, tour crénelée, fou à mitre pointue, dame à couronne, roi à croix, cavalier à tête.
 * Unité : une case mesure 1 × 1. Le cavalier est vu de profil depuis chaque camp : il regarde
 * vers -X par défaut (la vue 3D le retourne pour les Noirs).
 */

const SEGMENTS = 28;

type Profile = [radius: number, y: number][];

const BASE: Profile = [
  [0, 0],
  [0.38, 0],
  [0.38, 0.06],
  [0.33, 0.1],
  [0.33, 0.13],
  [0.27, 0.17],
];

function lathe(profile: Profile): BufferGeometry {
  return new LatheGeometry(
    profile.map(([r, y]) => new Vector2(r, y)),
    SEGMENTS,
  );
}

function sphere(radius: number, y: number, scaleY = 1): BufferGeometry {
  const g = new SphereGeometry(radius, 20, 14);
  g.scale(1, scaleY, 1);
  g.translate(0, y, 0);
  return g;
}

function box(w: number, hgt: number, d: number, x: number, y: number, z: number): BufferGeometry {
  const g = new BoxGeometry(w, hgt, d);
  g.translate(x, y, z);
  return g;
}

/** Fusionne en une géométrie unique (une seule draw call par pièce, raycast simple). */
function merge(parts: BufferGeometry[]): BufferGeometry {
  const flat = parts.map((p) => {
    const n = p.index ? p.toNonIndexed() : p;
    if (n !== p) p.dispose();
    for (const name of Object.keys(n.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') n.deleteAttribute(name);
    }
    n.clearGroups();
    return n;
  });
  const merged = mergeGeometries(flat, false);
  for (const f of flat) f.dispose();
  if (!merged) throw new Error('Fusion de géométrie impossible');
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

function pawn(): BufferGeometry {
  return merge([
    lathe([
      ...BASE,
      [0.2, 0.22],
      [0.14, 0.4],
      [0.12, 0.46],
      [0.2, 0.48],
      [0.2, 0.52],
      [0.1, 0.55],
      [0, 0.55],
    ]),
    sphere(0.15, 0.67),
  ]);
}

function rook(): BufferGeometry {
  const parts = [
    lathe([
      ...BASE,
      [0.25, 0.22],
      [0.22, 0.6],
      [0.29, 0.64],
      [0.29, 0.8],
      [0.2, 0.8],
      [0.2, 0.75],
      [0, 0.75],
    ]),
  ];
  // Créneaux : six merlons sur le pourtour.
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const g = box(0.12, 0.11, 0.09, 0, 0.855, 0);
    g.translate(0, 0, 0.245);
    g.rotateY(a);
    parts.push(g);
  }
  return merge(parts);
}

function bishop(): BufferGeometry {
  return merge([
    lathe([
      ...BASE,
      [0.22, 0.22],
      [0.14, 0.5],
      [0.12, 0.62],
      [0.21, 0.64],
      [0.21, 0.68],
      [0.1, 0.71],
      [0, 0.71],
    ]),
    sphere(0.16, 0.88, 1.45),
    sphere(0.055, 1.14),
  ]);
}

function queen(): BufferGeometry {
  const parts = [
    lathe([
      ...BASE,
      [0.25, 0.22],
      [0.15, 0.6],
      [0.13, 0.82],
      [0.23, 0.85],
      [0.23, 0.89],
      [0.14, 0.93],
      [0.24, 1.04],
      [0.17, 1.05],
      [0, 1.02],
    ]),
    sphere(0.08, 1.085),
  ];
  // Chaque petite perle utilise 120 triangles au lieu des 520 des grandes sphères.
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const bead = new SphereGeometry(0.045, 10, 7);
    parts.push(bead.translate(Math.sin(a) * 0.22, 1.06, Math.cos(a) * 0.22));
  }
  return merge(parts);
}

function king(): BufferGeometry {
  return merge([
    lathe([
      ...BASE,
      [0.26, 0.22],
      [0.16, 0.62],
      [0.14, 0.88],
      [0.24, 0.92],
      [0.24, 0.96],
      [0.15, 1.0],
      [0.22, 1.12],
      [0, 1.13],
    ]),
    box(0.08, 0.3, 0.08, 0, 1.27, 0),
    box(0.22, 0.08, 0.08, 0, 1.3, 0),
  ]);
}

/** Relief centré sur le plan XY. Le profil est dessiné directement vers -X. */
function relief(points: [number, number][], depth: number, bevel: number): BufferGeometry {
  const shape = new Shape(points.map(([x, y]) => new Vector2(x, y)));
  return new ExtrudeGeometry(shape, {
    depth,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 3,
  }).translate(0, 0, -depth / 2);
}

function knight(): BufferGeometry {
  // Museau incliné, ganache, creux de la gorge et oreille dressée.
  const head = relief(
    [
      [-0.19, 0.29],
      [-0.09, 0.49],
      [-0.06, 0.62],
      [-0.14, 0.63],
      [-0.26, 0.56],
      [-0.33, 0.59],
      [-0.34, 0.67],
      [-0.18, 0.82],
      [-0.13, 0.92],
      [-0.06, 0.94],
      [-0.04, 1.04],
      [0.02, 0.99],
      [0.04, 0.92],
      [0.13, 0.83],
      [0.2, 0.67],
      [0.22, 0.48],
      [0.19, 0.29],
    ],
    0.2,
    0.025,
  );
  // Crinière plus étroite que l'encolure pour garder le relief en vue plongeante.
  const mane = relief(
    [
      [0, 0.93],
      [0.1, 0.91],
      [0.23, 0.79],
      [0.18, 0.79],
      [0.28, 0.65],
      [0.23, 0.66],
      [0.3, 0.5],
      [0.25, 0.52],
      [0.27, 0.38],
      [0.18, 0.42],
      [0.12, 0.69],
    ],
    0.115,
    0.009,
  );
  const eyes = [-1, 1].map((side) =>
    new SphereGeometry(0.027, 8, 6).translate(-0.096, 0.836, side * 0.118),
  );
  return merge([lathe([...BASE, [0.25, 0.22], [0.23, 0.32], [0, 0.32]]), head, mane, ...eyes]);
}

const BUILDERS: Record<PieceType, () => BufferGeometry> = {
  p: pawn,
  r: rook,
  n: knight,
  b: bishop,
  q: queen,
  k: king,
};

/** Crée les six géométries (à libérer par l'appelant avec dispose()). */
export function createPieceGeometries(): Record<PieceType, BufferGeometry> {
  return {
    p: BUILDERS.p(),
    r: BUILDERS.r(),
    n: BUILDERS.n(),
    b: BUILDERS.b(),
    q: BUILDERS.q(),
    k: BUILDERS.k(),
  };
}
