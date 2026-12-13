import { BufferGeometry, Float32BufferAttribute } from 'three';
import type { Color, PieceType } from '@jeux/chess-core';
import type { StudioStyle } from '../scene/studio-style';

type Sculpture = Record<string, string>;
type Collection = Record<PieceType, Sculpture>;

// Les fichiers ne sont chargés qu'à l'ouverture d'un échiquier, selon les camps visibles.
export async function chessCollection(
  style: StudioStyle['pieces'],
  side: Color,
): Promise<Collection | null> {
  if (style === 'catalogue') return null;
  if (side === 'b') return (await import('./obsidienne.json')).default;
  if (style === 'celadon') return (await import('./celadon.json')).default;
  return (await import('./ivoire.json')).default;
}

/**
 * Sculptures Blender décimées, un seul maillage par pièce pour conserver le raycast,
 * les animations et la disparition des prises. Les couleurs RGB sont déjà linéaires.
 * Chaque surface contient le nombre de sommets (uint16 LE), les positions (3 octets
 * par sommet, axe vertical Y), puis les indices de triangles (uint16 LE).
 */
function decode(parts: Sculpture): BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  for (const [tint, encoded] of Object.entries(parts)) {
    const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
    const data = new DataView(bytes.buffer);
    const end = 2 + data.getUint16(0, true) * 3;
    const offset = positions.length / 3;
    const value = Number.parseInt(tint, 16);
    const r = (value >> 16) / 255;
    const g = ((value >> 8) & 255) / 255;
    const b = (value & 255) / 255;
    // 200 pas par unité Blender, avec un agrandissement de 15 % sur le plateau.
    const scale = 1.15 / 200;
    for (let i = 2; i < end; i += 3) {
      positions.push(
        (data.getUint8(i) - 128) * scale,
        data.getUint8(i + 1) * scale,
        (data.getUint8(i + 2) - 128) * scale,
      );
      colors.push(r, g, b);
    }
    for (let i = end; i < bytes.length; i += 2) indices.push(offset + data.getUint16(i, true));
  }
  const geo = new BufferGeometry();
  geo.setIndex(indices);
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

export function studioPieces(set: Collection): Record<PieceType, BufferGeometry> {
  return {
    p: decode(set.p),
    n: decode(set.n),
    b: decode(set.b),
    r: decode(set.r),
    q: decode(set.q),
    k: decode(set.k),
  };
}
