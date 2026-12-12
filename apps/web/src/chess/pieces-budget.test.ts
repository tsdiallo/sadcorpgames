import { describe, expect, it } from 'vitest';
import { createPieceGeometries } from './pieces';

// Budget du modèle de base partagé par tous les sets (plan du Lot 0, § 3).
const MAX_TRIANGLES = 3000;

describe('modèle de base des pièces', () => {
  it('chaque pièce tient dans le budget de triangles', () => {
    for (const [type, geo] of Object.entries(createPieceGeometries())) {
      const triangles = (geo.index ? geo.index.count : geo.getAttribute('position').count) / 3;
      expect(triangles, type).toBeLessThanOrEqual(MAX_TRIANGLES);
      geo.dispose();
    }
  });

  it('garde le cavalier orienté vers -X et les deux sculptures dans leur case', () => {
    const pieces = createPieceGeometries();
    try {
      for (const piece of [pieces.n, pieces.q]) {
        const bounds = piece.boundingBox!;
        expect(Math.max(-bounds.min.x, bounds.max.x, -bounds.min.z, bounds.max.z)).toBeLessThan(0.5);
        expect(bounds.min.y).toBe(0);
        expect(bounds.max.y).toBeGreaterThan(1);
      }
      const vertices = pieces.n.getAttribute('position');
      let front = 0;
      let back = 0;
      for (let i = 0; i < vertices.count; i++) {
        if (vertices.getY(i) < 0.55) continue;
        front = Math.min(front, vertices.getX(i));
        back = Math.max(back, vertices.getX(i));
      }
      expect(-front).toBeGreaterThan(back);
    } finally {
      for (const piece of Object.values(pieces)) piece.dispose();
    }
  });
});
