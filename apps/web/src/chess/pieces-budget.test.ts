import { describe, expect, it } from 'vitest';
import { createPieceGeometries } from './pieces';

/**
 * Budget du modèle de base partagé par tous les sets (plan du Lot 0, § 3) : 3 000 triangles par
 * pièce au plus. La dame (5 464) le dépasse aujourd'hui : exception connue, à alléger dans un lot
 * dédié ; le test interdit qu'elle grossisse et que les autres pièces dépassent.
 */
const MAX_TRIANGLES = 3000;
const KNOWN_OVER: Partial<Record<string, number>> = { q: 5464 };

describe('modèle de base des pièces', () => {
  it('chaque pièce tient dans le budget de triangles', () => {
    for (const [type, geo] of Object.entries(createPieceGeometries())) {
      const triangles = (geo.index ? geo.index.count : geo.getAttribute('position').count) / 3;
      expect(triangles, type).toBeLessThanOrEqual(KNOWN_OVER[type] ?? MAX_TRIANGLES);
      geo.dispose();
    }
  });
});
